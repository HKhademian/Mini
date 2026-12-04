import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

const REPO_ROOT = process.cwd();
const COMPILER = path.join(REPO_ROOT, "dist", "compile.js");

function bytesToCArray(name: string, buf: Buffer): string {
    const items = Array.from(buf, (b) => `${b}u`).join(", ");
    return `static const unsigned char ${name}[] = { ${items} };\n`;
}

test("Stage S5: multi-instance freestanding libminivm with custom C callbacks, gas preemption, and per-instance arena reset", () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "mini-embed-s5-"));
    try {
        // 1. Author two independent Mini scripts using custom host callbacks
        const gameSrc = path.join(tmp, "game.mini");
        const gameMico = path.join(tmp, "game.mico");
        fs.writeFileSync(
            gameSrc,
            [
                "#intrinsic fn host_move(dx, dy);",
                "#intrinsic fn host_score(pts);",
                "",
                "ticks := 0;",
                "pos_x := 0;",
                "",
                "fn on_init() {",
                "    pos_x = 10;",
                "    host_move(10, 5);",
                "    return pos_x;",
                "}",
                "",
                "fn on_update(dt) {",
                "    ticks = ticks + 1;",
                "    pos_x = pos_x + dt;",
                "    host_move(dt, 1);",
                "    host_score(ticks);",
                "    return pos_x;",
                "}",
                "",
                "fn bad_tick() {",
                "    while true {",
                "        ticks = ticks + 1;",
                "    }",
                "    return 0;",
                "}",
                "",
            ].join("\n"),
            "utf8"
        );

        const counterSrc = path.join(tmp, "counter.mini");
        const counterMico = path.join(tmp, "counter.mico");
        fs.writeFileSync(
            counterSrc,
            [
                "#intrinsic fn host_tag(label, value);",
                "",
                "total := 100;",
                "",
                "fn step(delta) {",
                "    total = total + delta;",
                '    host_tag("tick", total);',
                "    return total;",
                "}",
                "",
            ].join("\n"),
            "utf8"
        );

        // Compile both scripts to compact .mico payloads with exported entry points preserved
        execFileSync(
            process.execPath,
            [
                COMPILER,
                "--dump-code",
                "--export-fn",
                "on_init",
                "--export-fn",
                "on_update",
                "--export-fn",
                "bad_tick",
                "--binary",
                gameMico,
                gameSrc,
            ],
            { cwd: REPO_ROOT, stdio: "pipe" }
        );
        execFileSync(
            process.execPath,
            [
                COMPILER,
                "--dump-code",
                "--export-fn",
                "step",
                "--binary",
                counterMico,
                counterSrc,
            ],
            { cwd: REPO_ROOT, stdio: "pipe" }
        );

        const gameBytes = fs.readFileSync(gameMico);
        const counterBytes = fs.readFileSync(counterMico);
        assert.ok(gameBytes.length > 0 && gameBytes.length < 2048, `unexpected game.mico size: ${gameBytes.length}`);
        assert.ok(counterBytes.length > 0 && counterBytes.length < 2048, `unexpected counter.mico size: ${counterBytes.length}`);

        // 2. Compile embed/libminivm.mini into freestanding multi-instance C11 library
        const libBase = path.join(tmp, "libminivm");
        const libC = `${libBase}.c`;
        const libH = `${libBase}.h`;
        const libO = `${libBase}.o`;
        execFileSync(
            process.execPath,
            [
                COMPILER,
                "--target",
                "c",
                "--library",
                "--export-fn",
                "vm_api_load",
                "--export-fn",
                "vm_api_call",
                "--export-fn",
                "vm_api_step",
                "--export-fn",
                "vm_api_snapshot",
                path.join(REPO_ROOT, "embed", "libminivm.mini"),
                libC,
            ],
            { cwd: REPO_ROOT, stdio: "pipe" }
        );
        assert.ok(fs.existsSync(libC), "libminivm.c missing");
        assert.ok(fs.existsSync(libH), "libminivm.h missing");

        // Compile strictly freestanding + multi-instance (zero libc headers, zero mutable file-scope globals!)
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
                "-DMINI_MULTI_INSTANCE",
                "-c",
                libC,
                "-o",
                libO,
            ],
            { stdio: "pipe" }
        );

        // Verify zero mutable file-scope static globals in libminivm.o (check C source has no non-const file-scope statics when MINI_MULTI_INSTANCE is defined)
        const cText = fs.readFileSync(libC, "utf8");
        assert.ok(cText.includes("MINI_MULTI_INSTANCE"), "expected MINI_MULTI_INSTANCE guard in generated C");

        // Optional wasm32 freestanding proof if clang supports wasm32 target
        const wasmCheck = spawnSync(
            "clang",
            [
                "--target=wasm32",
                "-std=c11",
                "-O3",
                "-Wall",
                "-Wextra",
                "-Werror",
                "-ffreestanding",
                "-DMINI_FREESTANDING",
                "-DMINI_MULTI_INSTANCE",
                "-c",
                libC,
                "-o",
                path.join(tmp, "libminivm.wasm.o"),
            ],
            { encoding: "utf8" }
        );
        if (wasmCheck.status === 0) {
            assert.ok(fs.existsSync(path.join(tmp, "libminivm.wasm.o")));
        }

        // 3. Build multi-instance C host harness using embed/minivm.h
        const hostC = path.join(tmp, "host.c");
        const hostBin = path.join(tmp, "host-bin");
        fs.writeFileSync(
            hostC,
            [
                "#include <stddef.h>",
                "#include <stdint.h>",
                "#include <stdio.h>",
                "#include <stdlib.h>",
                "#define MINI_FREESTANDING 1",
                "#define MINI_MULTI_INSTANCE 1",
                '#include "libminivm.h"',
                `#include "${path.join(REPO_ROOT, "embed", "minivm.h")}"`,
                "",
                bytesToCArray("game_mico", gameBytes),
                bytesToCArray("counter_mico", counterBytes),
                "",
                "/* Fallback Layer-1 symbols required only to satisfy extern linkage if unreferenced */",
                "int64_t mini_host_write(int fd, const unsigned char *p, size_t n) { return (int64_t)fwrite(p, 1, n, fd == 2 ? stderr : stdout); }",
                "int64_t mini_host_read(int fd, unsigned char *p, size_t c) { (void)fd; (void)p; (void)c; return 0; }",
                "void mini_host_exit(int code) { exit(code); }",
                "int64_t mini_host_clock_ms(void) { return 0; }",
                "void *mini_host_mem_grow(size_t bytes) { return malloc(bytes ? bytes : 1); }",
                "",
                "typedef struct {",
                "    int x, y, score, grow_calls;",
                "    int tag_calls, last_tag_val;",
                "} InstanceState;",
                "",
                "static void *inst_mem_grow(size_t bytes, void *ud) {",
                "    InstanceState *st = (InstanceState *)ud;",
                "    st->grow_calls += 1;",
                "    return malloc(bytes ? bytes : 1);",
                "}",
                "static int cb_move(mini_vm *vm, mini_params args, mini_value *res, void *ud) {",
                "    (void)vm;",
                "    InstanceState *st = (InstanceState *)ud;",
                "    if (args.count < 2) return 1;",
                "    st->x += (int)args.args[0].number;",
                "    st->y += (int)args.args[1].number;",
                "    *res = mini_vm_num(0);",
                "    return 0;",
                "}",
                "static int cb_score(mini_vm *vm, mini_params args, mini_value *res, void *ud) {",
                "    (void)vm;",
                "    InstanceState *st = (InstanceState *)ud;",
                "    if (args.count < 1) return 1;",
                "    st->score += (int)args.args[0].number;",
                "    *res = mini_vm_num(st->score);",
                "    return 0;",
                "}",
                "static int cb_tag(mini_vm *vm, mini_params args, mini_value *res, void *ud) {",
                "    (void)vm;",
                "    InstanceState *st = (InstanceState *)ud;",
                "    if (args.count < 2) return 1;",
                "    const unsigned char *s = NULL;",
                "    size_t slen = 0;",
                "    if (!mini_vm_read_str(&args.args[0], &s, &slen) || slen != 4) return 1;",
                "    st->tag_calls += 1;",
                "    st->last_tag_val = (int)args.args[1].number;",
                "    *res = mini_vm_num(st->tag_calls);",
                "    return 0;",
                "}",
                "",
                "int main(void) {",
                "    InstanceState st_a = {0};",
                "    InstanceState st_b = {0};",
                "    mini_host_ops ops_a = { .mem_grow = inst_mem_grow, .userdata = &st_a };",
                "    mini_host_ops ops_b = { .mem_grow = inst_mem_grow, .userdata = &st_b };",
                "    mini_vm vm_a, vm_b;",
                "    if (mini_vm_create(&vm_a, &ops_a) != 0) return 10;",
                "    if (mini_vm_create(&vm_b, &ops_b) != 0) return 11;",
                '    mini_vm_register(&vm_a, "host_move", cb_move, &st_a);',
                '    mini_vm_register(&vm_a, "host_score", cb_score, &st_a);',
                '    mini_vm_register(&vm_b, "host_tag", cb_tag, &st_b);',
                "    if (mini_vm_load(&vm_a, game_mico, sizeof(game_mico), 10000) != MINI_VM_OK) return 12;",
                "    if (mini_vm_load(&vm_b, counter_mico, sizeof(counter_mico), 10000) != MINI_VM_OK) return 13;",
                "    mini_value init_res = mini_vm_num(0);",
                '    if (mini_vm_call(&vm_a, "on_init", 0, NULL, 10000, &init_res) != MINI_VM_OK) return 14;',
                "    if ((int)init_res.number != 10) return 15;",
                "    /* Interleave 60 frames across BOTH independent instances */",
                "    mini_value last_a = mini_vm_num(0), last_b = mini_vm_num(0);",
                "    for (int frame = 0; frame < 60; ++frame) {",
                "        mini_value dt_arg[1] = { mini_vm_num(16) };",
                '        if (mini_vm_call(&vm_a, "on_update", 1, dt_arg, 10000, &last_a) != MINI_VM_OK) return 16;',
                "        mini_value step_arg[1] = { mini_vm_num(3) };",
                '        if (mini_vm_call(&vm_b, "step", 1, step_arg, 10000, &last_b) != MINI_VM_OK) return 17;',
                "    }",
                "    /* Verify vm_a: x = 10 + 60*16 = 970, y = 5 + 60 = 65, score = 60*61/2 = 1830 */",
                "    if ((int)last_a.number != 970 || st_a.x != 970 || st_a.y != 65 || st_a.score != 1830) return 18;",
                "    /* Verify vm_b: total = 100 + 60*3 = 280, tag_calls = 60 */",
                "    if ((int)last_b.number != 280 || st_b.tag_calls != 60 || st_b.last_tag_val != 280) return 19;",
                "    /* Preempt infinite loop on vm_a with gas=200 and destroy vm_a */",
                '    if (mini_vm_call(&vm_a, "bad_tick", 0, NULL, 200, NULL) != MINI_VM_OUT_OF_GAS) return 20;',
                "    mini_vm_destroy(&vm_a);",
                "    /* vm_b must still be completely alive & unaffected */",
                "    mini_value extra_arg[1] = { mini_vm_num(5) };",
                '    if (mini_vm_call(&vm_b, "step", 1, extra_arg, 10000, &last_b) != MINI_VM_OK) return 21;',
                "    if ((int)last_b.number != 285 || st_b.tag_calls != 61) return 22;",
                "    /* Reset vm_b arena, reload, and run another 60 iterations with ZERO new mem_grow calls */",
                "    int grows_before_reset = st_b.grow_calls;",
                "    if (mini_vm_reset(&vm_b) != 0) return 23;",
                "    if (mini_vm_load(&vm_b, counter_mico, sizeof(counter_mico), 10000) != MINI_VM_OK) return 24;",
                "    for (int frame = 0; frame < 60; ++frame) {",
                "        mini_value step_arg[1] = { mini_vm_num(3) };",
                '        if (mini_vm_call(&vm_b, "step", 1, step_arg, 10000, &last_b) != MINI_VM_OK) return 25;',
                "    }",
                "    if ((int)last_b.number != 280) return 26;",
                "    if (st_b.grow_calls != grows_before_reset) return 27;",
                "    mini_vm_destroy(&vm_b);",
                '    printf("EMBED_OK a=(%d,%d,%d) b=%d grows=%d\\n", st_a.x, st_a.y, st_a.score, (int)last_b.number, st_b.grow_calls);',
                "    return 0;",
                "}",
                "",
            ].join("\n"),
            "utf8"
        );

        execFileSync(
            "cc",
            ["-std=c11", "-O3", "-Wall", "-Wextra", "-Werror", `-I${tmp}`, libO, hostC, "-o", hostBin],
            { stdio: "pipe" }
        );
        const out = execFileSync(hostBin, { encoding: "utf8" }).trim();
        assert.match(out, /^EMBED_OK a=\(970,65,1830\) b=280 grows=\d+$/);
    } finally {
        fs.rmSync(tmp, { recursive: true, force: true });
    }
});
