import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

const REPO_ROOT = process.cwd();
const MINI_BIN = path.join(REPO_ROOT, "bin", "mini");

test("Stage S8: zero-Node native CLI bundle builds and runs full project workflow with node absent from PATH", () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "mini-native-cli-"));
    try {
        const bundleDir = path.join(tmp, "bundle");
        const workDir = path.join(tmp, "work");
        fs.mkdirSync(workDir, { recursive: true });

        // 1. Build standalone native CLI bundle
        const buildOut = execFileSync(MINI_BIN, ["build", "--native", "--out", bundleDir], {
            cwd: REPO_ROOT,
            encoding: "utf8",
        });
        assert.match(buildOut, /Native CLI built in/);

        const nativeMini = path.join(bundleDir, "bin", "mini");
        assert.ok(fs.existsSync(nativeMini), "native bin/mini missing");
        assert.ok(fs.existsSync(path.join(bundleDir, "libs", "core", "list.mini")), "bundled libs/ missing");

        // 2. Build a stripped PATH containing zero `node` binary
        const strippedPath = "/usr/bin:/bin";
        const noNodeEnv = { PATH: strippedPath, HOME: os.homedir() };
        const nodeProbe = spawnSync("node", ["--version"], { env: noNodeEnv });
        assert.notEqual(nodeProbe.status, 0, "expected node to be unavailable in stripped PATH");

        // 3. Execute full standalone project workflow with zero Node.js!
        const verOut = execFileSync(nativeMini, ["--version"], { cwd: workDir, env: noNodeEnv, encoding: "utf8" });
        assert.match(verOut, /mini-v/);

        const newOut = execFileSync(nativeMini, ["new", "app"], { cwd: workDir, env: noNodeEnv, encoding: "utf8" });
        assert.match(newOut, /Created Mini project in app\//);

        const appDir = path.join(workDir, "app");
        execFileSync(nativeMini, ["check"], { cwd: appDir, env: noNodeEnv, stdio: "pipe" });

        const testOut = execFileSync(nativeMini, ["test"], { cwd: appDir, env: noNodeEnv, encoding: "utf8" });
        assert.match(testOut, /1\/1 project tests passed/);

        const runOut = execFileSync(nativeMini, ["run"], { cwd: appDir, env: noNodeEnv, encoding: "utf8" });
        assert.equal(runOut.trim(), "Hello, app!");

        execFileSync(nativeMini, ["fmt", "--check", "src/main.mini"], { cwd: appDir, env: noNodeEnv, stdio: "pipe" });

        const docOut = execFileSync(nativeMini, ["doc", "list.join"], { cwd: appDir, env: noNodeEnv, encoding: "utf8" });
        assert.match(docOut, /module: core\/list/);

        const helpOut = execFileSync(nativeMini, ["help", "parameter-passing"], { cwd: appDir, env: noNodeEnv, encoding: "utf8" });
        assert.match(helpOut, /Parameter passing contract/);

        execFileSync(nativeMini, ["compile", "--target", "c"], { cwd: appDir, env: noNodeEnv, stdio: "pipe" });
        const cFile = path.join(appDir, "src", "main.mini.c");
        const binFile = path.join(appDir, "app-bin");
        assert.ok(fs.existsSync(cFile), "native mini compile did not emit C file");
        execFileSync("cc", ["-std=c11", "-O3", "-Wall", "-Wextra", "-Werror", cFile, "-o", binFile], {
            env: noNodeEnv,
            stdio: "pipe",
        });
        assert.equal(execFileSync(binFile, { env: noNodeEnv, encoding: "utf8" }).trim(), "Hello, app!");

        // 4. Cold-startup comparison: native mini check vs. Node bin/mini check
        const measure = (cmd: string, args: string[], env: Record<string, string>) => {
            const runs: number[] = [];
            for (let i = 0; i < 5; i++) {
                const t0 = performance.now();
                execFileSync(cmd, args, { cwd: appDir, env, stdio: "pipe" });
                runs.push(performance.now() - t0);
            }
            runs.sort((a, b) => a - b);
            return runs[2]!;
        };
        const nativeMs = measure(nativeMini, ["check"], noNodeEnv);
        const nodeMs = measure(MINI_BIN, ["check"], process.env as Record<string, string>);
        console.log(
            `Cold CLI startup (mini check): native=${nativeMs.toFixed(1)}ms, node=${nodeMs.toFixed(1)}ms (${(nodeMs / nativeMs).toFixed(1)}x faster)`
        );
    } finally {
        fs.rmSync(tmp, { recursive: true, force: true });
    }
});
