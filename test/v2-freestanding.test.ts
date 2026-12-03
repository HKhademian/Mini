import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

const REPO_ROOT = process.cwd();
const COMPILER_V2 = path.join(REPO_ROOT, "dist", "compile-v2.js");

test("Stage 5: freestanding MiniRT compiles with -ffreestanding -DMINI_FREESTANDING -Werror and links with 5-hook host", () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "mini-freestanding-"));
    try {
        const srcPath = path.join(tmp, "demo.mini");
        const outBase = path.join(tmp, "demo");
        const cPath = `${outBase}.c`;
        const objPath = `${outBase}.o`;
        const hostPath = path.join(tmp, "host.c");
        const binPath = path.join(tmp, "demo-bin");

        fs.writeFileSync(
            srcPath,
            [
                'import "util/io";',
                'import "core/list";',
                'import "core/map";',
                'import "core/number";',
                'import "core/text";',
                'import "core/hash";',
                'import "core/time";',
                'import "core/process";',
                "",
                "xs := list_of(3, 1, 2);",
                "m := map_new();",
                'map_set(m, "b", number_from_text("42"));',
                'map_set(m, "a", number_to_text(number_mul(6, 7)));',
                'io_write_line("sum=", number_add(10, 32), " map=", m, " xs=", xs);',
                'io_write_line("sha=", text_slice(hash_sha256("mini"), 0, 12));',
                'io_write_line("clock=", time_millis(), " args=", fn_args());',
                "",
            ].join("\n"),
            "utf8"
        );

        // Compile to C11 library (.c + .h) via v2 compiler
        execFileSync(process.execPath, [COMPILER_V2, "--target", "c", "--library", srcPath, cPath], {
            cwd: REPO_ROOT,
            stdio: "pipe",
        });

        assert.ok(fs.existsSync(cPath), "generated .c missing");
        assert.ok(fs.existsSync(`${outBase}.h`), "generated .h missing");

        // Compile generated C with strict freestanding flags — zero libc headers!
        execFileSync(
            "cc",
            [
                "-std=c11",
                "-O2",
                "-Wall",
                "-Wextra",
                "-Werror",
                "-ffreestanding",
                "-DMINI_FREESTANDING",
                "-c",
                cPath,
                "-o",
                objPath,
            ],
            { stdio: "pipe" }
        );

        // Tiny Layer-1 host providing only the 5 platform hooks
        fs.writeFileSync(
            hostPath,
            [
                "#include <stdint.h>",
                "#include <stddef.h>",
                "#include <stdio.h>",
                "#include <stdlib.h>",
                '#include "demo.h"',
                "",
                "int64_t mini_host_write(int fd, const unsigned char *ptr, size_t len) {",
                "    return (int64_t)fwrite(ptr, 1, len, fd == 2 ? stderr : stdout);",
                "}",
                "int64_t mini_host_read(int fd, unsigned char *ptr, size_t cap) {",
                "    (void)fd; (void)ptr; (void)cap; return 0;",
                "}",
                "void mini_host_exit(int code) { exit(code); }",
                "int64_t mini_host_clock_ms(void) { return 123456; }",
                "void *mini_host_mem_grow(size_t bytes) { return malloc(bytes ? bytes : 1); }",
                "",
                "int main(int argc, char **argv) {",
                "    return mini_run_program(argc, argv);",
                "}",
                "",
            ].join("\n"),
            "utf8"
        );

        execFileSync("cc", ["-std=c11", "-O2", "-Wall", "-Wextra", "-Werror", objPath, hostPath, "-o", binPath], {
            stdio: "pipe",
        });

        const output = execFileSync(binPath, ["hello", "world"], { encoding: "utf8" });
        const lines = output.trim().split("\n");
        assert.equal(lines[0], 'sum=42 map={"a":"42","b":42} xs=[3,1,2]');
        assert.match(lines[1] ?? "", /^sha=[0-9a-f]{12}$/);
        assert.equal(lines[2], 'clock=123456 args=["hello","world"]');
    } finally {
        fs.rmSync(tmp, { recursive: true, force: true });
    }
});
