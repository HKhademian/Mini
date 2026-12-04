import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";

const root = join(import.meta.dirname, "..");

function loadPublicLibsVfs(): Record<string, string> {
    const files: Record<string, string> = {};
    for (const group of ["core", "util", "extra"]) {
        const dir = join(root, "libs", group);
        for (const entry of readdirSync(dir, { withFileTypes: true })) {
            if (entry.isFile() && entry.name.endsWith(".mini")) {
                files[`libs/${group}/${entry.name}`] = readFileSync(join(dir, entry.name), "utf8");
            }
        }
    }
    return files;
}

test("browser compiler artifact runs VFS CLI, Play canvas/audio (optimized), --reference, C11, and MiniIR", async () => {
    const work = mkdtempSync(join(tmpdir(), "mini-browser-proof-"));
    try {
        const raw = readFileSync(join(root, "dist", "compile.js"), "utf8");
        const stripped = raw.replace("    main(process.argv.slice(2));\n", "");
        const moduleSource = `${stripped}\nfunction mir_optimize(mir) { return mir_optimize_opts(mir, {}); }\nexport { lex_tokenize_opts, modules_load, check_program, lower_program, mir_optimize, emit_js_from_mir, emit_js_host_overrides, emit_c_from_mir, emit_c_header_opts, emit_c_host_overrides, mir_format, mir_validate };\n`;
        const modPath = join(work, "compiler-browser.mjs");
        writeFileSync(modPath, moduleSource);
        const compiler = await import(pathToFileURL(modPath).href) as {
            readonly modules_load: (entry: string, sources: Record<string, string>, opts: Record<string, unknown>) => { ok: boolean; program: unknown; diagnostics: unknown[] };
            readonly check_program: (program: unknown, opts: Record<string, unknown>) => { ok: boolean; checked: unknown; diagnostics: unknown[] };
            readonly lower_program: (checked: unknown, opts: Record<string, unknown>) => unknown;
            readonly mir_optimize: (mir: unknown) => unknown;
            readonly mir_validate: (mir: unknown) => { ok: boolean; errors: string[] };
            readonly mir_format: (mir: unknown) => string;
            readonly emit_js_host_overrides: (ref: boolean) => Record<string, boolean>;
            readonly emit_js_from_mir: (mir: unknown, opts: Record<string, unknown>) => string;
            readonly emit_c_host_overrides: () => Record<string, boolean>;
            readonly emit_c_from_mir: (mir: unknown, header: string, opts: Record<string, unknown>) => string[];
            readonly emit_c_header_opts: (header: string, exportFns: string[]) => string[];
        };

        const baseVfs = loadPublicLibsVfs();

        const compileInVfs = (entryPath: string, source: string, reference = false) => {
            const vfs = { ...baseVfs, [entryPath]: source };
            const loaded = compiler.modules_load(entryPath, vfs, { read_disk: false, libs_root: "libs", display_name: entryPath });
            assert.equal(loaded.ok, true, JSON.stringify(loaded.diagnostics));
            const checked = compiler.check_program(loaded.program, { warn: true });
            assert.equal(checked.ok, true, JSON.stringify(checked.diagnostics));
            const mirPre = compiler.lower_program(checked.checked, {
                reference,
                host_overrides: compiler.emit_js_host_overrides(reference),
                keep_all_functions: false,
            });
            const mir = compiler.mir_optimize(mirPre);
            assert.equal(compiler.mir_validate(mir).ok, true);
            const js = compiler.emit_js_from_mir(mir, { reference, program_only: false });
            const mirText = compiler.mir_format(mir);
            const cMir = compiler.mir_optimize(compiler.lower_program(checked.checked, {
                reference: false,
                host_overrides: compiler.emit_c_host_overrides(),
                keep_all_functions: false,
            }));
            const cSource = compiler.emit_c_from_mir(cMir, "prog.h", { library: true }).join("\n");
            return { js, mirText, cSource };
        };

        // 1. CLI sample (fibonacci) in pure VFS (normal + --reference)
        const fibSrc = readFileSync(join(root, "samples", "programs", "fibonacci.mini"), "utf8");
        const fibNormal = compileInVfs("fibonacci.mini", fibSrc, false);
        assert.ok(fibNormal.js.includes("function fib("));
        assert.ok(fibNormal.mirText.includes("fn fib(n)"));
        assert.ok(fibNormal.cSource.includes("int MINI_ID(run_program)"));
        assert.ok(!fibNormal.cSource.includes("int main("), "--library omits main()");

        const fibRef = compileInVfs("fibonacci.mini", fibSrc, true);
        assert.ok(fibRef.js.includes("function fib("));

        // 2. Execute EVERY Play/Audio/Still Playground sample through the exact worker.js bridge after mir_optimize
        const samplesList = JSON.parse(
            readFileSync(join(root, "site", "playground", "samples.json"), "utf8"),
        ) as { id: string; title: string; file: string }[];
        let playChecked = 0;
        let audioChecked = 0;
        let stillChecked = 0;
        for (const sample of samplesList) {
            const source = readFileSync(join(root, sample.file), "utf8");
            const play = source.includes('import "extra/canvas";') && /\.[A-Za-z_]*play\s*\(/.test(source);
            const still = !play && source.includes('import "extra/canvas";') && /\.[A-Za-z_]*draw\s*\(/.test(source);
            const audio = source.includes('import "extra/audio";');
            if (!play && !still && !audio) continue;

            const compiled = compileInVfs(`${sample.id}.mini`, source, false);
            const prelude = [
                'const readFileSync = () => "";',
                'const writeFileSync = () => {};',
                'const writeSync = () => {};',
            ].join("\n");
            const playBridge = play ? [
                "export const __play = {",
                "  frame: () => ({ width: canvas_get_width(), height: canvas_get_height(), title: canvas_get_title(), pixels: canvas_get_pixels() }),",
                '  init: typeof canvas_on_init === "function" ? canvas_on_init : null,',
                '  update: typeof canvas_on_update === "function" ? canvas_on_update : null,',
                '  keyDown: typeof canvas_on_key_down === "function" ? canvas_on_key_down : null,',
                '  keyUp: typeof canvas_on_key_up === "function" ? canvas_on_key_up : null,',
                '  pointerMove: typeof canvas_on_pointer_move === "function" ? canvas_on_pointer_move : null,',
                '  pointerDown: typeof canvas_on_pointer_down === "function" ? canvas_on_pointer_down : null,',
                '  pointerUp: typeof canvas_on_pointer_up === "function" ? canvas_on_pointer_up : null,',
                "};",
            ].join("\n") : "";
            const stillBridge = still ? "export const __canvas = { width: canvas_get_width(), height: canvas_get_height(), title: canvas_get_title(), pixels: canvas_get_pixels() };" : "";
            const audioBridge = audio ? "export const __audioDrain = audio_tone_drain;" : "";
            const runnable = (compiled.js + "\n" + playBridge + "\n" + stillBridge + "\n" + audioBridge)
                .replace(/^#![^\n]*\n/, "")
                .replace(/import \{[^}]*\} from "node:fs";\n/, prelude + "\n");
            const samplePath = join(work, `sample-${sample.id}.mjs`);
            writeFileSync(samplePath, runnable);
            const mod = await import(pathToFileURL(samplePath).href) as {
                __play?: {
                    frame: () => { width: number; height: number; title: string; pixels: unknown[] };
                    init: (() => unknown) | null;
                    update: ((dt: number) => unknown) | null;
                    keyDown: ((key: string) => unknown) | null;
                };
                __canvas?: { width: number; height: number; title: string; pixels: unknown[] };
                __audioDrain?: () => number[];
            };
            if (play) {
                assert.ok(mod.__play, `${sample.id}: missing play bridge`);
                if (mod.__play.init) mod.__play.init();
                if (mod.__play.update) mod.__play.update(0.1);
                if (sample.id === "pixel-chord-pad") {
                    assert.ok(mod.__play.keyDown, "pixel-chord-pad must expose canvas_on_key_down");
                    mod.__play.keyDown("1");
                    assert.ok(mod.__audioDrain, "pixel-chord-pad must expose audio_tone_drain");
                    const tones = mod.__audioDrain();
                    assert.equal(tones.length, 9, "pixel-chord-pad chord emits 3 tone triples");
                }
                const frame = mod.__play.frame();
                assert.ok(frame.width > 0 && frame.height > 0 && Array.isArray(frame.pixels), `${sample.id}: invalid play frame`);
                playChecked++;
            }
            if (still) {
                assert.ok(mod.__canvas && mod.__canvas.width > 0 && mod.__canvas.height > 0, `${sample.id}: invalid still canvas`);
                stillChecked++;
            }
            if (audio) {
                assert.ok(typeof mod.__audioDrain === "function", `${sample.id}: missing audio_tone_drain`);
                assert.ok(Array.isArray(mod.__audioDrain()), `${sample.id}: audio_tone_drain must return list`);
                audioChecked++;
            }
        }
        assert.ok(playChecked >= 20, `expected >= 20 play samples, got ${playChecked}`);
        assert.ok(stillChecked >= 5, `expected >= 5 still canvas samples, got ${stillChecked}`);
        assert.ok(audioChecked >= 4, `expected >= 4 audio samples, got ${audioChecked}`);
    } finally {
        rmSync(work, { recursive: true, force: true });
    }
});
