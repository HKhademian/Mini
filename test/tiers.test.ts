import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

const REPO_ROOT = process.cwd();
const COMPILER = path.join(REPO_ROOT, "dist", "compile.js");

test("Stage 7: 5-way differential parity (JS, AOT C11, Tier 1 mini-run, Tier 2 mini-run-ir, Tier 3 mini-run-vm) + freestanding Tier 3", () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "mini-tiers-"));
    try {
        // Compile Tier 1, Tier 2, Tier 3 to C11 and build native binaries
        const tier1C = path.join(tmp, "mini-run.c");
        const tier1Bin = path.join(tmp, "mini-run");
        const tier2C = path.join(tmp, "mini-run-ir.c");
        const tier2Bin = path.join(tmp, "mini-run-ir");
        const tier3C = path.join(tmp, "mini-run-vm.c");
        const tier3Bin = path.join(tmp, "mini-run-vm");
        const tier3LibC = path.join(tmp, "mini-run-vm-lib.c");
        const tier3LibObj = path.join(tmp, "mini-run-vm-lib.o");

        execFileSync(process.execPath, [COMPILER, "--target", "c", "tools/mini-run.mini", tier1C], { cwd: REPO_ROOT });
        execFileSync(process.execPath, [COMPILER, "--target", "c", "tools/mini-run-ir.mini", tier2C], { cwd: REPO_ROOT });
        execFileSync(process.execPath, [COMPILER, "--target", "c", "tools/mini-run-vm.mini", tier3C], { cwd: REPO_ROOT });
        execFileSync(process.execPath, [COMPILER, "--target", "c", "--library", "tools/mini-run-vm.mini", tier3LibC], {
            cwd: REPO_ROOT,
        });

        execFileSync("cc", ["-std=c11", "-O3", "-Wall", "-Wextra", "-Werror", tier1C, "-o", tier1Bin]);
        execFileSync("cc", ["-std=c11", "-O3", "-Wall", "-Wextra", "-Werror", tier2C, "-o", tier2Bin]);
        execFileSync("cc", ["-std=c11", "-O3", "-Wall", "-Wextra", "-Werror", tier3C, "-o", tier3Bin]);

        // Verify Tier 3 compiles strictly freestanding with zero libc headers!
        execFileSync("cc", [
            "-std=c11",
            "-O3",
            "-Wall",
            "-Wextra",
            "-Werror",
            "-ffreestanding",
            "-DMINI_FREESTANDING",
            "-c",
            tier3LibC,
            "-o",
            tier3LibObj,
        ]);

        const programs: Array<{ name: string; src: string; args: string[] }> = [
            {
                name: "fibonacci",
                src: [
                    'io := import "core/io";',
                    "fn fib(n) {",
                    "    if n <= 1 { return n; }",
                    "    return fib(n - 1) + fib(n - 2);",
                    "}",
                    "io.write_line(fib(12));",
                ].join("\n"),
                args: [],
            },
            {
                name: "data-and-args",
                src: [
                    'io := import "core/io";',
                    'list := import "core/list";',
                    'map := import "core/map";',
                    'text := import "core/text";',
                    'number := import "core/number";',
                    "xs := list.of(1, 2, 3);",
                    "list.push_back(xs, number.mul(4, 5));",
                    "m := map.new();",
                    'map.set(m, "b", text.slice("abcdef", 1, 4));',
                    'map.set(m, "a", fn_args());',
                    "i := 0;",
                    "sum := 0;",
                    "while i < list.length(xs) && i < 10 {",
                    "    sum = sum + list.get(xs, i);",
                    "    i = i + 1;",
                    "}",
                    'io.write_line("sum=", sum, " map=", m);',
                ].join("\n"),
                args: ["alpha", "beta"],
            },
        ];

        for (const prog of programs) {
            const srcPath = path.join(tmp, `${prog.name}.mini`);
            const jsPath = path.join(tmp, `${prog.name}.js`);
            const cPath = path.join(tmp, `${prog.name}.c`);
            const binPath = path.join(tmp, `${prog.name}-aot`);
            const micoPath = path.join(tmp, `${prog.name}.mico`);
            fs.writeFileSync(srcPath, prog.src, "utf8");

            // 1. JS output
            execFileSync(process.execPath, [COMPILER, srcPath, jsPath], { cwd: REPO_ROOT });
            const outJs = execFileSync(process.execPath, [jsPath, ...prog.args], { encoding: "utf8" });

            // 2. AOT C11 output
            execFileSync(process.execPath, [COMPILER, "--target", "c", srcPath, cPath], { cwd: REPO_ROOT });
            execFileSync("cc", ["-std=c11", "-O3", cPath, "-o", binPath]);
            const outAot = execFileSync(binPath, prog.args, { encoding: "utf8" });

            // 3. Tier 1 (mini-eval)
            const outTier1 = execFileSync(tier1Bin, [srcPath, ...prog.args], { cwd: REPO_ROOT, encoding: "utf8" });

            // 4. Tier 2 (mini-ir-run)
            const irJson = execFileSync(process.execPath, [COMPILER, "--dump-ir", "--json", srcPath], {
                cwd: REPO_ROOT,
                encoding: "utf8",
            });
            const outTier2 = execFileSync(tier2Bin, prog.args, { input: irJson, encoding: "utf8" });

            // 5. Tier 3 (minivm)
            execFileSync(process.execPath, [COMPILER, "--dump-code", "--binary", micoPath, srcPath], { cwd: REPO_ROOT });
            const micoBytes = fs.readFileSync(micoPath);
            const outTier3 = execFileSync(tier3Bin, prog.args, { input: micoBytes, encoding: "utf8" });

            assert.equal(outAot, outJs, `${prog.name}: AOT C11 differs from JS`);
            assert.equal(outTier1, outJs, `${prog.name}: Tier 1 differs from JS`);
            assert.equal(outTier2, outJs, `${prog.name}: Tier 2 differs from JS`);
            assert.equal(outTier3, outJs, `${prog.name}: Tier 3 differs from JS`);
        }

        // Sweep runnable MiniRT-compatible cases under cases/language/ for 5-way parity.
        const langDir = path.join(REPO_ROOT, "cases", "language");
        const caseFiles = fs.readdirSync(langDir).filter((f) => f.endsWith(".case.json")).sort();
        let checkedCases = 0;
        for (const cf of caseFiles) {
            const meta = JSON.parse(fs.readFileSync(path.join(langDir, cf), "utf8")) as {
                kind?: string;
                source?: string;
                cases?: Array<{ name?: string; exitCode?: number; args?: string[]; stdin?: { file?: string; text?: string } }>;
            };
            if (meta.kind !== "feature" || !meta.source) continue;
            const srcFile = path.join(langDir, meta.source);
            if (!fs.existsSync(srcFile)) continue;
            const srcText = fs.readFileSync(srcFile, "utf8");
            // Skip OS-only or stdin-driven cases (MiniVM Tier 2/3 read .mir/.mbc from stdin).
            if (
                srcText.includes('"core/file"')
                || srcText.includes('"core/path"')
                || srcText.includes('"core/process"')
                || srcText.includes("io_read_")
            ) {
                continue;
            }
            const scenarios = Array.isArray(meta.cases) ? meta.cases : [];
            const runnable = scenarios.find(
                (s) => (s.exitCode ?? 0) === 0 && (!s.stdin || s.stdin.file === "empty.stdin" || s.stdin.text === "")
            );
            if (!runnable) continue;
            const args = Array.isArray(runnable.args) ? runnable.args : [];
            const stem = cf.replace(/\.case\.json$/, "");
            const jsPath = path.join(tmp, `${stem}.js`);
            const cPath = path.join(tmp, `${stem}.c`);
            const binPath = path.join(tmp, `${stem}-aot`);
            const micoPath = path.join(tmp, `${stem}.mico`);

            execFileSync(process.execPath, [COMPILER, srcFile, jsPath], { cwd: REPO_ROOT });
            const outJs = execFileSync(process.execPath, [jsPath, ...args], { encoding: "utf8" });

            execFileSync(process.execPath, [COMPILER, "--target", "c", srcFile, cPath], { cwd: REPO_ROOT });
            execFileSync("cc", ["-std=c11", "-O3", cPath, "-o", binPath]);
            const outAot = execFileSync(binPath, args, { encoding: "utf8" });

            const outTier1 = execFileSync(tier1Bin, [srcFile, ...args], { cwd: REPO_ROOT, encoding: "utf8" });
            const irJson = execFileSync(process.execPath, [COMPILER, "--dump-ir", "--json", srcFile], {
                cwd: REPO_ROOT,
                encoding: "utf8",
            });
            const outTier2 = execFileSync(tier2Bin, args, { input: irJson, encoding: "utf8" });
            execFileSync(process.execPath, [COMPILER, "--dump-code", "--binary", micoPath, srcFile], { cwd: REPO_ROOT });
            const outTier3 = execFileSync(tier3Bin, args, { input: fs.readFileSync(micoPath), encoding: "utf8" });

            assert.equal(outAot, outJs, `${stem}: AOT C11 differs from JS`);
            assert.equal(outTier1, outJs, `${stem}: Tier 1 differs from JS`);
            assert.equal(outTier2, outJs, `${stem}: Tier 2 differs from JS`);
            assert.equal(outTier3, outJs, `${stem}: Tier 3 differs from JS`);
            checkedCases += 1;
            if (checkedCases >= 25) break;
        }
        assert.ok(checkedCases >= 15, `expected at least 15 language cases in 5-way parity sweep, got ${checkedCases}`);

        // Stage S1: Verify --gas preemption across all 3 native tiers on an infinite loop.
        const infSrc = path.join(tmp, "inf.mini");
        const infMico = path.join(tmp, "inf.mico");
        fs.writeFileSync(infSrc, "x := 0;\nwhile true { x = x + 1; }\n", "utf8");
        const infIr = execFileSync(process.execPath, [COMPILER, "--dump-ir", "--json", infSrc], {
            cwd: REPO_ROOT,
            encoding: "utf8",
        });
        execFileSync(process.execPath, [COMPILER, "--dump-code", "--binary", infMico, infSrc], { cwd: REPO_ROOT });
        const infBytes = fs.readFileSync(infMico);

        const g1 = spawnSync(tier1Bin, ["--gas", "50", infSrc], { cwd: REPO_ROOT, encoding: "utf8" });
        assert.notEqual(g1.status, 0, "Tier 1 --gas should exit non-zero on infinite loop");
        assert.match(g1.stderr, /gas limit exceeded \(50\)/);

        const g2 = spawnSync(tier2Bin, ["--gas", "50"], { input: infIr, encoding: "utf8" });
        assert.notEqual(g2.status, 0, "Tier 2 --gas should exit non-zero on infinite loop");
        assert.match(g2.stderr, /gas limit exceeded \(50\)/);

        const g3 = spawnSync(tier3Bin, ["--gas", "50"], { input: infBytes, encoding: "utf8" });
        assert.notEqual(g3.status, 0, "Tier 3 --gas should exit non-zero on infinite loop");
        assert.match(g3.stderr, /gas limit exceeded \(50\)/);

        // Verify Tier 3 native -O3 binary stays compact (<= 280 KB unstripped before S3 demand MiniRT).
        const tier3Size = fs.statSync(tier3Bin).size;
        assert.ok(tier3Size <= 280 * 1024, `Tier 3 minivm binary grew too large: ${tier3Size} bytes`);

        // Stage S1: Verify interactive REPL session (bindings, multi-line fn, :gas, :ir, :code, :reset).
        const replScript = [
            "x := 20;",
            "fn add(a, b) {",
            "return a + b;",
            "}",
            "add(x, 22)",
            ":ir",
            ":code",
            ":gas 40",
            "while true { x = x + 1; }",
            ":reset",
            "1 + 2",
            ":quit",
            "",
        ].join("\n");
        const replRun = spawnSync(path.join(REPO_ROOT, "bin", "mini"), ["repl", "--quiet"], {
            cwd: REPO_ROOT,
            input: replScript,
            encoding: "utf8",
        });
        assert.equal(replRun.status, 0, `REPL failed: ${replRun.stderr}`);
        assert.match(replRun.stdout, /^42$/m);
        assert.match(replRun.stdout, /; MiniIR /);
        assert.match(replRun.stdout, /; MiniCode v2/);
        assert.match(replRun.stdout, /gas: 40/);
        assert.match(replRun.stderr, /gas limit exceeded \(40\)/);
        assert.match(replRun.stdout, /session reset/);
        assert.match(replRun.stdout, /^3$/m);
    } finally {
        fs.rmSync(tmp, { recursive: true, force: true });
    }
});
