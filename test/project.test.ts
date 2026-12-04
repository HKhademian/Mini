import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

const REPO_ROOT = process.cwd();
const MINI_BIN = path.join(REPO_ROOT, "bin", "mini");
const COMPILER = path.join(REPO_ROOT, "dist", "compile.js");
const STDLIB = path.join(REPO_ROOT, "libs");

test("Stage S4.1: standalone external project lifecycle outside Mini repo (new, check, test, run, compile --target c)", () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "mini-ext-project-"));
    try {
        // 1. Scaffold outside MiniLang checkout
        const created = execFileSync(MINI_BIN, ["new", "demo"], { cwd: tmp, encoding: "utf8" });
        assert.match(created, /Created Mini project in demo\//);

        const projDir = path.join(tmp, "demo");
        assert.ok(fs.existsSync(path.join(projDir, "mini.json")), "mini.json missing");
        assert.ok(fs.existsSync(path.join(projDir, "src", "main.mini")), "src/main.mini missing");
        assert.ok(fs.existsSync(path.join(projDir, "src", "lib", "greet.mini")), "src/lib/greet.mini missing");
        assert.ok(fs.existsSync(path.join(projDir, "test", "main.test.mini")), "test/main.test.mini missing");

        // 2. Zero-arg check
        execFileSync(MINI_BIN, ["check"], { cwd: projDir, stdio: "pipe" });

        // 3. Zero-arg test
        const testOut = execFileSync(MINI_BIN, ["test"], { cwd: projDir, encoding: "utf8" });
        assert.match(testOut, /ok: main\.test\.mini/);
        assert.match(testOut, /1\/1 project tests passed/);

        // 4. Zero-arg run
        const runOut = execFileSync(MINI_BIN, ["run"], { cwd: projDir, encoding: "utf8" });
        assert.equal(runOut.trim(), "Hello, demo!");

        // 5. Explicit --project from a different working directory
        const fromElsewhere = execFileSync(MINI_BIN, ["run", "--project", projDir], { cwd: tmp, encoding: "utf8" });
        assert.equal(fromElsewhere.trim(), "Hello, demo!");

        // 6. Zero-arg compile --target c -> native -O3 -Werror binary
        execFileSync(MINI_BIN, ["compile", "--target", "c"], { cwd: projDir, stdio: "pipe" });
        const cFile = path.join(projDir, "src", "main.mini.c");
        const binFile = path.join(projDir, "demo-native");
        assert.ok(fs.existsSync(cFile), "generated C file missing");
        execFileSync("cc", ["-std=c11", "-O3", "-Wall", "-Wextra", "-Werror", cFile, "-o", binFile], {
            stdio: "pipe",
        });
        const nativeOut = execFileSync(binFile, { encoding: "utf8" });
        assert.equal(nativeOut.trim(), "Hello, demo!");
    } finally {
        fs.rmSync(tmp, { recursive: true, force: true });
    }
});

test("Stage S4.1: zero-manifest single-file execution with --stdlib, MINI_STDLIB_DIR, and --pkg name=dir", () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "mini-ext-pkg-"));
    try {
        const pkgDir = path.join(tmp, "mymath");
        fs.mkdirSync(pkgDir, { recursive: true });
        fs.writeFileSync(
            path.join(pkgDir, "ops.mini"),
            [
                "fn triple(x) {",
                "    return x + x + x;",
                "}",
                "",
            ].join("\n"),
            "utf8"
        );
        const script = path.join(tmp, "calc.mini");
        fs.writeFileSync(
            script,
            [
                'io := import "core/io";',
                'ops := import "math/ops";',
                "io.write_line(ops.triple(14));",
                "",
            ].join("\n"),
            "utf8"
        );

        // Compile via --stdlib and --pkg outside repo
        const outJs = path.join(tmp, "calc.js");
        execFileSync(
            process.execPath,
            [COMPILER, "--stdlib", STDLIB, "--pkg", `math=${pkgDir}`, script, outJs],
            { cwd: tmp, stdio: "pipe" }
        );
        assert.equal(execFileSync(process.execPath, [outJs], { encoding: "utf8" }).trim(), "42");

        // Run via MINI_STDLIB_DIR env var + --pkg
        const runOut = execFileSync(
            MINI_BIN,
            ["run", "--pkg", `math=${pkgDir}`, script],
            { cwd: tmp, env: { ...process.env, MINI_STDLIB_DIR: STDLIB }, encoding: "utf8" }
        );
        assert.equal(runOut.trim(), "42");
    } finally {
        fs.rmSync(tmp, { recursive: true, force: true });
    }
});

test("Stage S4.2: per-module early-cutoff AST cache skips unchanged imports and records body-only cutoffs", () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "mini-ast-cache-"));
    try {
        const driver = path.join(tmp, "cache_check.mini");
        const outJs = path.join(tmp, "cache_check.js");
        fs.writeFileSync(
            driver,
            [
                'map := import "core/map";',
                'io := import "core/io";',
                'modules := import "mini/compiler/modules";',
                "",
                "cache := modules.modules_cache_new();",
                "sources := map.new();",
                'map.set(sources, "/virt/lib.mini", "fn helper(x) { return x + 1; }\\n");',
                'map.set(sources, "/virt/main.mini", "lib := import \\"./lib\\";\\nfn run() { return lib.helper(41); }\\n");',
                "opts := map.new();",
                'map.set(opts, "read_disk", false);',
                'map.set(opts, "module_cache", cache);',
                "",
                "// 1. Cold load: 2 misses, 0 hits",
                'r1 := modules.modules_load("/virt/main.mini", sources, opts);',
                'io.write_line("r1=", map.get(r1, "ok"), "|", map.get(r1, "cache_hits"), "|", map.get(r1, "cache_misses"), "|", map.get(r1, "cache_cutoffs"));',
                "",
                "// 2. Warm reload (no edits): 2 hits, 0 misses",
                'r2 := modules.modules_load("/virt/main.mini", sources, opts);',
                'io.write_line("r2=", map.get(r2, "ok"), "|", map.get(r2, "cache_hits"), "|", map.get(r2, "cache_misses"), "|", map.get(r2, "cache_cutoffs"));',
                "",
                "// 3. Body-only edit to lib.mini: 1 hit (main), 1 miss (lib), 1 early cutoff (signature unchanged)",
                'map.set(sources, "/virt/lib.mini", "fn helper(x) { return x + 2; }\\n");',
                'r3 := modules.modules_load("/virt/main.mini", sources, opts);',
                'io.write_line("r3=", map.get(r3, "ok"), "|", map.get(r3, "cache_hits"), "|", map.get(r3, "cache_misses"), "|", map.get(r3, "cache_cutoffs"));',
                "",
                "// 4. Export-signature edit to lib.mini (extra param): 1 hit (main), 1 miss (lib), 0 cutoffs",
                'map.set(sources, "/virt/lib.mini", "fn helper(x, y) { return x + y; }\\n");',
                'r4 := modules.modules_load("/virt/main.mini", sources, opts);',
                'io.write_line("r4=", map.get(r4, "ok"), "|", map.get(r4, "cache_hits"), "|", map.get(r4, "cache_misses"), "|", map.get(r4, "cache_cutoffs"));',
                "",
            ].join("\n"),
            "utf8"
        );

        execFileSync(process.execPath, [COMPILER, "--stdlib", STDLIB, driver, outJs], {
            cwd: REPO_ROOT,
            stdio: "pipe",
        });
        const out = execFileSync(process.execPath, [outJs], { encoding: "utf8" }).trim().split("\n");
        assert.deepEqual(out, [
            "r1=true|0|2|0",
            "r2=true|2|0|0",
            "r3=true|1|1|1",
            "r4=true|1|1|0",
        ]);
    } finally {
        fs.rmSync(tmp, { recursive: true, force: true });
    }
});

test("Stage S4.2: LSP incremental didChange + hover stays fast with early-cutoff module caching", async () => {
    const child = spawn(process.execPath, [path.join(REPO_ROOT, "bin", "mini-lang-server")], {
        cwd: REPO_ROOT,
        stdio: ["pipe", "pipe", "pipe"],
    });
    let buffer = Buffer.alloc(0);
    const queue: any[] = [];
    const waiters: (() => void)[] = [];
    child.stdout.on("data", (chunk: Buffer) => {
        buffer = Buffer.concat([buffer, chunk]);
        while (true) {
            const end = buffer.indexOf("\r\n\r\n");
            if (end === -1) return;
            const header = buffer.subarray(0, end).toString("ascii");
            const m = /Content-Length: *(\d+)/i.exec(header);
            if (!m) return;
            const len = Number(m[1]);
            const start = end + 4;
            if (buffer.length < start + len) return;
            const body = buffer.subarray(start, start + len).toString("utf8");
            buffer = buffer.subarray(start + len);
            queue.push(JSON.parse(body));
            waiters.shift()?.();
        }
    });
    const send = (msg: any) => {
        const body = Buffer.from(JSON.stringify(msg));
        child.stdin.write(Buffer.concat([Buffer.from(`Content-Length: ${body.length}\r\n\r\n`), body]));
    };
    const next = async () => {
        if (queue.length > 0) return queue.shift();
        await new Promise<void>((resolve) => waiters.push(resolve));
        return queue.shift();
    };
    try {
        send({ jsonrpc: "2.0", id: 1, method: "initialize", params: {} });
        await next();

        const uri = "file:///workspace/lsp_cache_bench.mini";
        const baseDoc = [
            'list := import "core/list";',
            'map := import "core/map";',
            'text := import "core/text";',
            'io := import "core/io";',
            "/// Add one.",
            "fn inc(x) { return x + 1; }",
            "io.write_line(inc(41));",
            "",
        ].join("\n");

        const tColdStart = performance.now();
        send({
            jsonrpc: "2.0",
            method: "textDocument/didOpen",
            params: { textDocument: { uri, languageId: "mini", text: baseDoc, version: 1 } },
        });
        const d1 = await next();
        const coldMs = performance.now() - tColdStart;
        assert.equal(d1.method, "textDocument/publishDiagnostics");
        assert.equal(d1.params.diagnostics.length, 0);

        // Warm edit: body-only change (all 4 stdlib imports hit LSP_MODULE_CACHE)
        const tWarmStart = performance.now();
        for (let v = 2; v <= 6; v++) {
            send({
                jsonrpc: "2.0",
                method: "textDocument/didChange",
                params: {
                    textDocument: { uri, version: v },
                    contentChanges: [{ text: baseDoc.replace("inc(41)", `inc(${40 + v})`) }],
                },
            });
            const dn = await next();
            assert.equal(dn.params.diagnostics.length, 0);
        }
        const warmAvgMs = (performance.now() - tWarmStart) / 5;

        // Cached hover on unchanged document
        const tHoverStart = performance.now();
        for (let h = 0; h < 5; h++) {
            send({
                jsonrpc: "2.0",
                id: 10 + h,
                method: "textDocument/hover",
                params: { textDocument: { uri }, position: { line: 6, character: 15 } },
            });
            const hr = await next();
            assert.ok(hr.result, "expected hover result");
        }
        const hoverAvgMs = (performance.now() - tHoverStart) / 5;

        // Warm didChange + hover must be fast (cold parses all stdlib; warm hits cache)
        assert.ok(warmAvgMs < 200, `expected warm didChange < 200ms, got ${warmAvgMs.toFixed(1)}ms`);
        assert.ok(hoverAvgMs < 50, `expected cached hover < 50ms, got ${hoverAvgMs.toFixed(1)}ms`);
        console.log(
            `LSP latency: cold didOpen=${coldMs.toFixed(1)}ms, warm didChange avg=${warmAvgMs.toFixed(1)}ms, cached hover avg=${hoverAvgMs.toFixed(2)}ms`
        );

        send({ jsonrpc: "2.0", id: 99, method: "shutdown" });
        await next();
        send({ jsonrpc: "2.0", method: "exit" });
    } finally {
        child.kill();
    }
});
