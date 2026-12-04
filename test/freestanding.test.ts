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
                'io := import "core/io";',
                'list := import "core/list";',
                'map := import "core/map";',
                'number := import "core/number";',
                'text := import "core/text";',
                'hash := import "core/hash";',
                'time := import "core/time";',
                "",
                "xs := list.of(3, 1, 2);",
                "m := map.new();",
                'map.set(m, "b", number.from_text("42"));',
                'map.set(m, "a", number.to_text(number.mul(6, 7)));',
                'io.write_line("sum=", number.add(10, 32), " map=", m, " xs=", xs);',
                'io.write_line("sha=", text.slice(hash.sha256("mini"), 0, 12));',
                'io.write_line("clock=", time.millis(), " args=", fn_args());',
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
                "-O3",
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

        execFileSync("cc", ["-std=c11", "-O3", "-Wall", "-Wextra", "-Werror", objPath, hostPath, "-o", binPath], {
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
                'io := import "core/io";',
                'list := import "core/list";',
                'map := import "core/map";',
                'number := import "core/number";',
                'text := import "core/text";',
                "",
                "// 1. 50,000-iteration repeated string-literal map lookup loop",
                "m := map.new();",
                'map.set(m, "node_kind", 7);',
                'map.set(m, "operator", 11);',
                'map.set(m, "value", 13);',
                "acc := 0;",
                "i := 0;",
                "while i < 50000 {",
                '    acc = acc + map.get(m, "node_kind") + map.get(m, "operator") + map.get(m, "value");',
                "    i = i + 1;",
                "}",
                'io.write_line("loop=", acc);',
                "",
                "// 2. text.find / text.find_from / text.split edge cases + UTF-8 (Persian, CJK, emoji)",
                'sample := "aaaabaaab--سلام دنیا--日本語--🚀🎉🔥--end";',
                'io.write_line("f1=", text.find(sample, "aaab"), "|", text.find_from(sample, "aaab", 2), "|", text.find_from(sample, "aaab", -5));',
                'io.write_line("f2=", text.find(sample, "دنیا"), "|", text.find(sample, "日本語"), "|", text.find(sample, "🎉"));',
                'io.write_line("f3=", text.find_from(sample, "", 0), "|", text.find_from(sample, "", 10), "|", text.find_from(sample, "", 999), "|", text.find(sample, "missing"));',
                'io.write_line("f4=", text.find(123, "a"), "|", text.find("abc", 123), "|", text.find_from("abc", "b", "x"));',
                'io.write_line("s1=", text.split(",a,,b,", ","), "|", text.split("abc", ""), "|", text.split("a::b::", "::"));',
                'io.write_line("s2=", text.split("سلام—دنیا—🚀", "—"), "|", text.split(123, ","), "|", text.split("a", 123));',
                "",
                "// 3. ~20 KB non-ASCII document sequential text.get/text.to_code/text.slice interleaved with short tokens",
                'chunk := "line: سلام 世界 🚀 abcdefghijklmnopqrstuvwxyz0123456789\\n";',
                "parts := list.new();",
                "k := 0;",
                "while k < 320 {",
                "    list.push_back(parts, chunk);",
                "    k = k + 1;",
                "}",
                'doc := list.join("", parts);',
                "doc_len := text.length(doc);",
                "checksum := 0;",
                "pos := 0;",
                "short_tok := \"abcd\";",
                "while pos < 2000 && pos < doc_len {",
                "    ch := text.get(doc, pos);",
                "    code := text.to_code(doc, pos);",
                "    tok_ch := text.get(short_tok, number.mod(pos, 4));",
                '    if ch == "🚀" || tok_ch == "a" {',
                "        checksum = checksum + 1;",
                "    }",
                "    checksum = checksum + number.mod(code, 97);",
                "    pos = pos + 1;",
                "}",
                'mid := text.slice(doc, 1000, 1020);',
                'io.write_line("doc=", doc_len, "|", checksum, "|", text.length(mid), "|", text.find_from(doc, "🚀", 1500));',
                "",
            ].join("\n"),
            "utf8"
        );

        // Node JS reference output
        execFileSync(process.execPath, [COMPILER, srcPath, jsPath], { cwd: REPO_ROOT, stdio: "pipe" });
        const jsOut = execFileSync(process.execPath, [jsPath], { encoding: "utf8" });

        // Hosted C11 output
        execFileSync(process.execPath, [COMPILER, "--target", "c", srcPath, hostedC], { cwd: REPO_ROOT, stdio: "pipe" });
        execFileSync("cc", ["-std=c11", "-O3", "-Wall", "-Wextra", "-Werror", hostedC, "-o", hostedBin], { stdio: "pipe" });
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
                "-O3",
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
        execFileSync("cc", ["-std=c11", "-O3", "-Wall", "-Wextra", "-Werror", freeObj, hostPath, "-o", freeBin], {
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

test("Stage S3: 24-byte SSO boundaries, 8-byte SWAR UTF-8 straddling, and size-protected UTF-8 cache match JS", () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "mini-s3-sso-"));
    try {
        const srcPath = path.join(tmp, "sso.mini");
        const jsPath = path.join(tmp, "sso.js");
        const hostedC = path.join(tmp, "sso-hosted.c");
        const hostedBin = path.join(tmp, "sso-hosted");
        const freeBase = path.join(tmp, "sso-free");
        const freeC = `${freeBase}.c`;
        const freeObj = `${freeBase}.o`;
        const hostPath = path.join(tmp, "host.c");
        const freeBin = path.join(tmp, "sso-free-bin");

        fs.writeFileSync(
            srcPath,
            [
                'io := import "core/io";',
                'list := import "core/list";',
                'map := import "core/map";',
                'number := import "core/number";',
                'text := import "core/text";',
                'val := import "core/value";',
                "",
                "// 1. SSO boundary lengths: 0, 1, 13, 14 (inline max), 15 (heap min), 16, 63, 64",
                's0 := "";',
                's1 := "a";',
                's13 := "abcdefghijklm";',
                's14 := "abcdefghijklmn";',
                's15 := "abcdefghijklmno";',
                's16 := "abcdefghijklmnop";',
                's63 := "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcde";',
                's64 := s63 + "f";',
                "// Dynamic strings crossing 14 <-> 15 byte boundary",
                'd14 := s13 + "n";',
                'd15 := s14 + "o";',
                'sl14 := text.slice(s16, 0, 14);',
                'sl15 := text.slice(s16, 0, 15);',
                'io.write_line("eq=", s14 == d14, "|", s14 == sl14, "|", s15 == d15, "|", s15 == sl15, "|", d14 == sl14, "|", s14 == s15);',
                'io.write_line("len=", text.length(s0), "|", text.length(s1), "|", text.length(s13), "|", text.length(s14), "|", text.length(s15), "|", text.length(s16), "|", text.length(s63), "|", text.length(s64));',
                "",
                "// Map lookup parity between literal SSO keys, dynamic SSO keys, and 15+ byte heap keys",
                "m := map.new();",
                "map.set(m, s0, 0);",
                "map.set(m, s14, 14);",
                "map.set(m, s15, 15);",
                "map.set(m, s64, 64);",
                'io.write_line("map=", map.get(m, ""), "|", map.get(m, d14), "|", map.get(m, sl14), "|", map.get(m, d15), "|", map.get(m, sl15), "|", map.get(m, s63 + "f"));',
                "",
                "// Value kind, number.to_text, text.from_code (1/2/3/4-byte UTF-8) via SSO",
                'c1 := text.from_code(65);',
                'c2 := text.from_code(233);',
                'c3 := text.from_code(19990);',
                'c4 := text.from_code(128640);',
                'io.write_line("codes=", c1, "|", c2, "|", c3, "|", c4, "|", val.kind(c4), "|", number.to_text(-123456789));',
                "",
                "// 2. Multi-byte UTF-8 straddling 8-byte SWAR boundaries (pad 0..8 ASCII bytes before 2/3/4-byte chars)",
                'pad := "";',
                "swar_acc := 0;",
                "p := 0;",
                "while p <= 9 {",
                '    u := pad + "é" + "世" + "🚀" + pad + "سلام";',
                "    ul := text.length(u);",
                "    swar_acc = swar_acc + number.mul(ul, 31) + text.to_code(u, p) + text.to_code(u, p + 1) + text.to_code(u, p + 2);",
                '    sub := text.slice(u, p, p + 3);',
                '    if sub != "é世🚀" {',
                '        io.write_line("MISMATCH at p=", p, " got=", sub);',
                "    }",
                '    pad = pad + "x";',
                "    p = p + 1;",
                "}",
                'io.write_line("swar=", swar_acc);',
                "",
                "// 3. Large (> 4096 B) non-ASCII doc interleaved with 10,000 tiny slices (tests 4-way size-protected UTF-8 cache)",
                'row := "αβγδεζηθικλμνξοπ 🚀 世界 0123456789\\n";',
                "rows := list.new();",
                "r := 0;",
                "while r < 200 {",
                "    list.push_back(rows, row);",
                "    r = r + 1;",
                "}",
                'big := list.join("", rows);',
                'small := "سلام دنیا 🚀";',
                "big_len := text.length(big);",
                "cache_acc := 0;",
                "t := 0;",
                "while t < 2500 {",
                "    idx := number.mod(number.mul(t, 2), big_len - 4);",
                "    cache_acc = cache_acc + text.to_code(big, idx);",
                "    // 4 tiny-slice ops per big-doc lookup = 10,000 tiny slices",
                "    cache_acc = cache_acc + text.to_code(small, number.mod(t, 10));",
                "    cache_acc = cache_acc + text.length(text.slice(small, 0, 5));",
                "    cache_acc = cache_acc + text.length(text.slice(small, 2, 7));",
                "    cache_acc = cache_acc + text.length(text.slice(small, 4, 10));",
                "    t = t + 1;",
                "}",
                'io.write_line("cache=", big_len, "|", cache_acc);',
                "",
            ].join("\n"),
            "utf8"
        );

        // Node JS reference
        execFileSync(process.execPath, [COMPILER, srcPath, jsPath], { cwd: REPO_ROOT, stdio: "pipe" });
        const jsOut = execFileSync(process.execPath, [jsPath], { encoding: "utf8" });

        // Hosted C11
        execFileSync(process.execPath, [COMPILER, "--target", "c", srcPath, hostedC], { cwd: REPO_ROOT, stdio: "pipe" });
        execFileSync("cc", ["-std=c11", "-O3", "-Wall", "-Wextra", "-Werror", hostedC, "-o", hostedBin], { stdio: "pipe" });
        const hostedOut = execFileSync(hostedBin, { encoding: "utf8" });
        assert.equal(hostedOut, jsOut, "hosted C11 SSO/SWAR output must match JS");

        // Verify 24-byte SSO struct, 256-entry 4-way cache, and SWAR helper in generated C/H
        const hSource = fs.readFileSync(path.join(tmp, "sso-hosted.h"), "utf8");
        const cSource = fs.readFileSync(hostedC, "utf8");
        assert.ok(hSource.includes("unsigned char bytes[15]"), "expected 14-byte inline SSO storage in mini_text");
        assert.ok(hSource.includes("_Static_assert(sizeof(MINI_ID(text)) == 24"), "expected 24-byte _Static_assert on mini_text");
        assert.ok(hSource.includes("_Static_assert(sizeof(MINI_ID(value)) == 32"), "expected 32-byte _Static_assert on mini_value");
        assert.ok(cSource.includes("utf8_cache[256]"), "expected 256-entry 4-way UTF-8 cache in mini_context");
        assert.ok(cSource.includes("utf8_count_cps"), "expected SWAR utf8_count_cps helper");

        // Freestanding C11
        execFileSync(process.execPath, [COMPILER, "--target", "c", "--library", srcPath, freeC], {
            cwd: REPO_ROOT,
            stdio: "pipe",
        });
        execFileSync(
            "cc",
            [
                "-std=c11",
                "-O3",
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
                '#include "sso-free.h"',
                "",
                "int64_t mini_host_write(int fd, const unsigned char *ptr, size_t len) {",
                "    return (int64_t)fwrite(ptr, 1, len, fd == 2 ? stderr : stdout);",
                "}",
                "int64_t mini_host_read(int fd, unsigned char *ptr, size_t cap) {",
                "    (void)fd; (void)ptr; (void)cap; return 0;",
                "}",
                "void mini_host_exit(int code) { exit(code); }",
                "int64_t mini_host_clock_ms(void) { return 0; }",
                "void *mini_host_mem_grow(size_t bytes) { return malloc(bytes ? bytes : 1); }",
                "",
                "int main(int argc, char **argv) {",
                "    return mini_run_program(argc, argv);",
                "}",
                "",
            ].join("\n"),
            "utf8"
        );
        execFileSync("cc", ["-std=c11", "-O3", "-Wall", "-Wextra", "-Werror", freeObj, hostPath, "-o", freeBin], {
            stdio: "pipe",
        });
        const freeOut = execFileSync(freeBin, { encoding: "utf8" });
        assert.equal(freeOut, jsOut, "freestanding C11 SSO/SWAR output must match JS");
    } finally {
        fs.rmSync(tmp, { recursive: true, force: true });
    }
});
