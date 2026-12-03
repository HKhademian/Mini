import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

const REPO_ROOT = process.cwd();
const COMPILER = path.join(REPO_ROOT, "dist", "compile.js");

test("Stage 5: freestanding MiniRT compiles with -ffreestanding -DMINI_FREESTANDING -Werror and links with 5-hook host + arena reset", () => {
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

        // Compile to C11 library (.c + .h) via compiler
        execFileSync(process.execPath, [COMPILER, "--target", "c", "--library", srcPath, cPath], {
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
                "#define MINI_FREESTANDING 1",
                '#include "demo.h"',
                "",
                "static int grow_calls = 0;",
                "int64_t mini_host_write(int fd, const unsigned char *ptr, size_t len) {",
                "    return (int64_t)fwrite(ptr, 1, len, fd == 2 ? stderr : stdout);",
                "}",
                "int64_t mini_host_read(int fd, unsigned char *ptr, size_t cap) {",
                "    (void)fd; (void)ptr; (void)cap; return 0;",
                "}",
                "void mini_host_exit(int code) { exit(code); }",
                "int64_t mini_host_clock_ms(void) { return 123456; }",
                "void *mini_host_mem_grow(size_t bytes) { grow_calls++; return malloc(bytes ? bytes : 1); }",
                "",
                "int main(int argc, char **argv) {",
                "    int s1 = mini_run_program(argc, argv);",
                "    int after_first = grow_calls;",
                "    mini_arena_reset();",
                "    int s2 = mini_run_program(argc, argv);",
                "    if (grow_calls != after_first) return 99;",
                "    return s1 || s2;",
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
        assert.equal(lines.length, 6, "expected 2 invocations of 3 lines each");
        assert.equal(lines[0], 'sum=42 map={"a":"42","b":42} xs=[3,1,2]');
        assert.match(lines[1] ?? "", /^sha=[0-9a-f]{12}$/);
        assert.equal(lines[2], 'clock=123456 args=["hello","world"]');
        assert.equal(lines[3], lines[0]);
        assert.equal(lines[4], lines[1]);
        assert.equal(lines[5], lines[2]);
    } finally {
        fs.rmSync(tmp, { recursive: true, force: true });
    }
});

test("Stage P0.2: hosted and freestanding C11 match JS on string-literal loops, text_find/find_from/split, and 20KB non-ASCII indexing", () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "mini-c11-text-"));
    try {
        const srcPath = path.join(tmp, "stress.mini");
        const jsPath = path.join(tmp, "stress.js");
        const hostedC = path.join(tmp, "stress-hosted.c");
        const hostedBin = path.join(tmp, "stress-hosted");
        const freeBase = path.join(tmp, "stress-free");
        const freeC = `${freeBase}.c`;
        const freeObj = `${freeBase}.o`;
        const hostPath = path.join(tmp, "host.c");
        const freeBin = path.join(tmp, "stress-free-bin");

        fs.writeFileSync(
            srcPath,
            [
                'import "util/io";',
                'import "core/list";',
                'import "core/map";',
                'import "core/number";',
                'import "core/text";',
                "",
                "// 1. 50,000-iteration repeated string-literal map lookup loop",
                "m := map_new();",
                'map_set(m, "node_kind", 7);',
                'map_set(m, "operator", 11);',
                'map_set(m, "value", 13);',
                "acc := 0;",
                "i := 0;",
                "while i < 50000 {",
                '    acc = acc + map_get(m, "node_kind") + map_get(m, "operator") + map_get(m, "value");',
                "    i = i + 1;",
                "}",
                'io_write_line("loop=", acc);',
                "",
                "// 2. text_find / text_find_from / text_split edge cases + UTF-8 (Persian, CJK, emoji)",
                'sample := "aaaabaaab--سلام دنیا--日本語--🚀🎉🔥--end";',
                'io_write_line("f1=", text_find(sample, "aaab"), "|", text_find_from(sample, "aaab", 2), "|", text_find_from(sample, "aaab", -5));',
                'io_write_line("f2=", text_find(sample, "دنیا"), "|", text_find(sample, "日本語"), "|", text_find(sample, "🎉"));',
                'io_write_line("f3=", text_find_from(sample, "", 0), "|", text_find_from(sample, "", 10), "|", text_find_from(sample, "", 999), "|", text_find(sample, "missing"));',
                'io_write_line("f4=", text_find(123, "a"), "|", text_find("abc", 123), "|", text_find_from("abc", "b", "x"));',
                'io_write_line("s1=", text_split(",a,,b,", ","), "|", text_split("abc", ""), "|", text_split("a::b::", "::"));',
                'io_write_line("s2=", text_split("سلام—دنیا—🚀", "—"), "|", text_split(123, ","), "|", text_split("a", 123));',
                "",
                "// 3. ~20 KB non-ASCII document sequential text_get/text_to_code/text_slice interleaved with short tokens",
                'chunk := "line: سلام 世界 🚀 abcdefghijklmnopqrstuvwxyz0123456789\\n";',
                "parts := list_new();",
                "k := 0;",
                "while k < 320 {",
                "    list_push_back(parts, chunk);",
                "    k = k + 1;",
                "}",
                'doc := list_join("", parts);',
                "doc_len := text_length(doc);",
                "checksum := 0;",
                "pos := 0;",
                "short_tok := \"abcd\";",
                "while pos < 2000 && pos < doc_len {",
                "    ch := text_get(doc, pos);",
                "    code := text_to_code(doc, pos);",
                "    tok_ch := text_get(short_tok, number_mod(pos, 4));",
                '    if ch == "🚀" || tok_ch == "a" {',
                "        checksum = checksum + 1;",
                "    }",
                "    checksum = checksum + number_mod(code, 97);",
                "    pos = pos + 1;",
                "}",
                'mid := text_slice(doc, 1000, 1020);',
                'io_write_line("doc=", doc_len, "|", checksum, "|", text_length(mid), "|", text_find_from(doc, "🚀", 1500));',
                "",
            ].join("\n"),
            "utf8"
        );

        // Node JS reference output
        execFileSync(process.execPath, [COMPILER, srcPath, jsPath], { cwd: REPO_ROOT, stdio: "pipe" });
        const jsOut = execFileSync(process.execPath, [jsPath], { encoding: "utf8" });

        // Hosted C11 output
        execFileSync(process.execPath, [COMPILER, "--target", "c", srcPath, hostedC], { cwd: REPO_ROOT, stdio: "pipe" });
        execFileSync("cc", ["-std=c11", "-O2", "-Wall", "-Wextra", "-Werror", hostedC, "-o", hostedBin], { stdio: "pipe" });
        const hostedOut = execFileSync(hostedBin, { encoding: "utf8" });
        assert.equal(hostedOut, jsOut, "hosted C11 output must match JS");

        // Freestanding C11 output + grow-bytes measurement
        execFileSync(process.execPath, [COMPILER, "--target", "c", "--library", srcPath, freeC], {
            cwd: REPO_ROOT,
            stdio: "pipe",
        });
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
                freeC,
                "-o",
                freeObj,
            ],
            { stdio: "pipe" }
        );
        fs.writeFileSync(
            hostPath,
            [
                "#include <stdint.h>",
                "#include <stddef.h>",
                "#include <stdio.h>",
                "#include <stdlib.h>",
                "#define MINI_FREESTANDING 1",
                '#include "stress-free.h"',
                "",
                "static size_t grow_bytes = 0;",
                "int64_t mini_host_write(int fd, const unsigned char *ptr, size_t len) {",
                "    return (int64_t)fwrite(ptr, 1, len, fd == 2 ? stderr : stdout);",
                "}",
                "int64_t mini_host_read(int fd, unsigned char *ptr, size_t cap) {",
                "    (void)fd; (void)ptr; (void)cap; return 0;",
                "}",
                "void mini_host_exit(int code) { exit(code); }",
                "int64_t mini_host_clock_ms(void) { return 0; }",
                "void *mini_host_mem_grow(size_t bytes) { grow_bytes += bytes; return malloc(bytes ? bytes : 1); }",
                "",
                "int main(int argc, char **argv) {",
                "    int s = mini_run_program(argc, argv);",
                '    fprintf(stderr, "GROW_BYTES=%zu\\n", grow_bytes);',
                "    return s;",
                "}",
                "",
            ].join("\n"),
            "utf8"
        );
        execFileSync("cc", ["-std=c11", "-O2", "-Wall", "-Wextra", "-Werror", freeObj, hostPath, "-o", freeBin], {
            stdio: "pipe",
        });
        const freeRun = execFileSync(freeBin, { encoding: "utf8", stdio: ["pipe", "pipe", "pipe"] });
        assert.equal(freeRun, jsOut, "freestanding C11 output must match JS");
        // Verify 50,000-iteration literal loop does not linearly grow heap via mini_host_mem_grow
        const growRun = execFileSync("/bin/sh", ["-c", `${JSON.stringify(freeBin)} 2>&1 >/dev/null`], {
            encoding: "utf8",
        });
        const growMatch = growRun.match(/GROW_BYTES=(\d+)/);
        assert.ok(growMatch, "expected GROW_BYTES diagnostic from freestanding host");
        const growBytes = Number(growMatch[1]);
        assert.ok(growBytes < 256 * 1024, `expected < 256 KiB freestanding heap growth, got ${growBytes} bytes`);
    } finally {
        fs.rmSync(tmp, { recursive: true, force: true });
    }
});
