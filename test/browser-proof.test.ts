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

test("browser compiler artifact runs VFS CLI, Play canvas/audio, --reference, C11, and MiniIR", async () => {
    const work = mkdtempSync(join(tmpdir(), "mini-browser-proof-"));
    try {
        const raw = readFileSync(join(root, "dist", "compile.js"), "utf8");
        const stripped = raw.replace("    main(process.argv.slice(2));\n", "");
        const moduleSource = `${stripped}\nexport { lex_tokenize_result, modules_load, check_program, lower_program, emit_js_from_mir, emit_js_host_overrides, emit_c_from_mir, emit_c_header_opts, emit_c_host_overrides, mir_format, mir_validate };\n`;
        const modPath = join(work, "compiler-browser.mjs");
        writeFileSync(modPath, moduleSource);
        const compiler = await import(pathToFileURL(modPath).href) as {
            readonly modules_load: (entry: string, sources: Record<string, string>, opts: Record<string, unknown>) => { ok: boolean; program: unknown; diagnostics: unknown[] };
            readonly check_program: (program: unknown, opts: Record<string, unknown>) => { ok: boolean; checked: unknown; diagnostics: unknown[] };
            readonly lower_program: (checked: unknown, opts: Record<string, unknown>) => unknown;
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
            const mir = compiler.lower_program(checked.checked, {
                reference,
                host_overrides: compiler.emit_js_host_overrides(reference),
                keep_all_functions: false,
            });
            assert.equal(compiler.mir_validate(mir).ok, true);
            const js = compiler.emit_js_from_mir(mir, { reference, program_only: false });
            const mirText = compiler.mir_format(mir);
            const cMir = compiler.lower_program(checked.checked, {
                reference: false,
                host_overrides: compiler.emit_c_host_overrides(),
                keep_all_functions: false,
            });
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

        // 2. Play canvas sample (pixel-blink) preserves canvas_on_update() and canvas_get_pixels()
        const blinkSrc = readFileSync(join(root, "samples", "graphics", "animation", "pixel-blink.mini"), "utf8");
        const blink = compileInVfs("pixel-blink.mini", blinkSrc, false);
        assert.ok(blink.js.includes("function canvas_on_update("));
        assert.ok(blink.js.includes("function canvas_get_pixels("));

        // 3. Play audio sample (pixel-tone) preserves audio_tone_drain()
        const toneSrc = readFileSync(join(root, "samples", "graphics", "audio", "pixel-tone.mini"), "utf8");
        const tone = compileInVfs("pixel-tone.mini", toneSrc, false);
        assert.ok(tone.js.includes("function audio_tone_drain("));
    } finally {
        rmSync(work, { recursive: true, force: true });
    }
});
