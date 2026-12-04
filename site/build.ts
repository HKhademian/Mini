#!/usr/bin/env node
/// Build the static showcase into dist/site.
import { spawnSync } from "node:child_process";
import { highlight, type Token } from "./highlight.js";
import { groupSamples } from "./groups.ts";
import { loadResourceIndex, relativeSiteUrl, resolveMarkdownHref, resolveMiniUri, type IndexedDoc, type IndexedModule } from "./mini-uri.ts";
import { encodeShareRaw } from "./share.js";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

type PlaygroundEntry = {
    readonly id: string;
    readonly group: string;
    readonly label: string;
    readonly note: string;
    readonly args: readonly string[];
    readonly stdin: string;
    readonly status?: "planned" | "cli";
    readonly allowSilent?: boolean;
    readonly file?: string;
    readonly source?: string;
};

type Sample = {
    readonly id: string;
    readonly title: string;
    readonly note: string;
    readonly file: string;
    readonly args: readonly string[];
    readonly stdin: string;
};

type RenderedSample = Sample & {
    readonly source: string;
    readonly output: string;
};

type PlaygroundSample = {
    readonly id: string;
    readonly group: string;
    readonly label: string;
    readonly note: string;
    readonly source: string;
    readonly args: readonly string[];
    readonly stdin: string;
    readonly allowSilent?: boolean;
};

const root = dirname(import.meta.dirname);
function readRepositoryUrl(): string {
    const configured = process.env["GITHUB_REPOSITORY"]?.trim();
    if (configured !== undefined && configured !== "") {
        return `https://github.com/${configured}`;
    }
    const result = spawnSync("git", ["remote", "get-url", "github"], { cwd: root, encoding: "utf8" });
    if (result.status !== 0) return "";
    const match = result.stdout.trim().match(/(?:github\.com[:/])([^/]+\/[^/]+?)(?:\.git)?$/);
    return match === null ? "" : `https://github.com/${match[1]}`;
}
const repo = readRepositoryUrl();

/// Identify the exact source revision used for this site build.
function readSourceCommit(): string {
    const result = spawnSync("git", ["rev-parse", "HEAD"], { cwd: root, encoding: "utf8" });
    if (result.error !== undefined) {
        throw result.error;
    }
    if (result.status !== 0) {
        throw new Error("could not read the source commit");
    }
    return result.stdout.trim();
}

const sourceCommit = readSourceCommit();
const shortCommit = sourceCommit.slice(0, 12);

/// Load the generated compiler so pages highlight through the real lexer.
/// The CLI entry is stripped first; importing it directly would run main().
const compilerModule = await import(browserCompilerModule()) as {
    readonly lex_tokenize: (source: string, name: string, comments: boolean) => readonly Token[];
    readonly lex_expand_imports: (tokens: readonly Token[], base: string, seen: object) => readonly (Token & { readonly file?: string })[];
};

const lexTokenize = (source: string, name: string, comments: boolean): readonly Token[] => compilerModule.lex_tokenize(source, name, comments);
const resourceIndex = loadResourceIndex(root);
const output = join(root, "dist", "site");
const brandWordmark = readFileSync(join(root, "brand", "mini-wordmark.svg"), "utf8");
const playgroundSamples = JSON.parse(
    readFileSync(join(root, "site", "playground", "samples.json"), "utf8"),
) as readonly PlaygroundEntry[];

const heroSample: Sample = {
    id: "fibonacci",
    title: "Fibonacci",
    note: "Build and print a number sequence with a function and loop.",
    file: "samples/programs/fibonacci.mini",
    args: [],
    stdin: "",
};

const samples: readonly Sample[] = [
    {
        id: "lists",
        title: "Lists",
        note: "Join list items with a visible separator.",
        file: "samples/lists/list-join.mini",
        args: [],
        stdin: "",
    },
    {
        id: "arguments",
        title: "Program arguments",
        note: "Forward command-line arguments to the program.",
        file: "samples/lists/argument-list.mini",
        args: ["alpha", "beta", "gamma"],
        stdin: "",
    },
    {
        id: "text",
        title: "Text and stdin",
        note: "Normalize tabs and line endings from standard input.",
        file: "samples/text/normalize-whitespace.mini",
        args: [],
        stdin: "alpha\tbeta\ngamma",
    },
];

const whyCards: readonly (readonly [string, string])[] = [
    [
        "Three backends, one compiler",
        "Emit readable JavaScript, freestanding C11 (MiniRT), or compact MICO v2 bytecode for MiniVM — all verified for differential parity.",
    ],
    [
        "Self-hosting you can verify",
        "Every change must preserve both JavaScript and native -O3 C11 4-way SHA-256 bootstrap fixed points.",
    ],
    [
        "Embeddable & zero-dependency",
        "Embed arbitrarily many isolated MiniVM instances in C11 with custom callbacks and gas limits, or build a zero-Node native CLI bundle.",
    ],
];

const docs: readonly (readonly [string, string, string])[] = [
    [
        "Getting started",
        "Install, scaffold a project with mini new, run, compile to C11, or build a zero-Node native CLI.",
        "mini://docs/getting-started",
    ],
    [
        "Beginner's guide",
        "Learn {{name}} step by step with runnable examples covering bindings, functions, lists, maps, and modules.",
        "mini://docs/beginners-guide",
    ],
    [
        "How-to cookbook",
        "Practical recipes for mini.json projects, native C11 builds, multi-instance libminivm embedding, and LSP.",
        "mini://docs/how-to",
    ],
    [
        "Quick reference",
        "One-page syntax, operators, collection defaults, CLI commands, and mini:// URI cheatsheet.",
        "mini://docs/quick-reference",
    ],
    [
        "Tooling & architecture",
        "Complete guide to the mini router, mini-run / mini-run-ir / mini-run-vm, mini doc, mini help, and LSP.",
        "mini://docs/tooling",
    ],
    [
        "Portable VM & C11 embedding",
        "Freestanding MiniRT, 3-tier bytecode execution, and multi-instance zero-global libminivm.",
        "mini://docs/portable-vm-and-embedding",
    ],
];

/// Escape text for HTML element content.
function escapeHtml(text: string): string {
    return text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}

/// Escape text and replace the project-name token with the two-tone name.
function renderName(text: string): string {
    return escapeHtml(text).replaceAll("{{name}}", '<span class="name"><span class="name-m">m</span>ini</span>');
}

/// Run one sample and return its standard output.
function runSample(sample: Sample): string {
    const result = spawnSync(
        process.execPath,
        [join(root, "bin", "mini"), "run", sample.file, ...sample.args],
        { cwd: root, input: sample.stdin, encoding: "utf8", maxBuffer: 8 * 1024 * 1024 },
    );
    if (result.error !== undefined) {
        throw result.error;
    }
    if (result.status !== 0) {
        const detail = result.stderr.trim();
        throw new Error(`${sample.file} failed${detail === "" ? "" : `: ${detail}`}`);
    }
    return result.stdout;
}

/// Read one sample, run it, and return the rendered data.
function loadSample(sample: Sample): RenderedSample {
    return {
        ...sample,
        source: readFileSync(join(root, sample.file), "utf8").trimEnd(),
        output: runSample(sample),
    };
}

/// Render a fenced code block. Mini source is highlighted through the lexer.
function codeBlock(text: string, className: string): string {
    const body = className === "source" ? highlight(text, lexTokenize) : escapeHtml(text);
    return `<pre class="${className}"><code>${body}</code></pre>`;
}

/// Render the sample card for one sample.
function renderSampleCard(sample: RenderedSample): string {
    return `<article class="sample" id="sample-${sample.id}">
          <header class="sample-head">
            <div>
              <h3>${escapeHtml(sample.title)}</h3>
              <p>${escapeHtml(sample.note)}</p>
            </div>
            <code class="file">${escapeHtml(sample.file)}</code>
          </header>
          ${codeBlock(sample.source, "source")}
          <div class="output">
            <span class="label">output</span>
            ${codeBlock(sample.output, "stdout")}
          </div>
          <footer class="sample-foot">
            <a href="${escapeHtml(resolveMiniUri(resourceIndex, `mini://play/${sample.id}`, "index.html"))}">Open in playground &rarr;</a>
          </footer>
        </article>`;
}

/// Render the hero section.
function renderHero(sample: RenderedSample): string {
    return `<section class="hero">
        <div class="hero-copy">
          <p class="eyebrow">Alpha &middot; JS, C11 &amp; MiniVM &middot; Apache-2.0</p>
          <h1>Build your language on a compiler that grows with it.</h1>
          <p class="lede">${renderName("The compiler is written in {{name}} and targets readable JavaScript, freestanding C11, and a portable bytecode VM. Run standalone projects, embed MiniVM in C, or extend the language yourself.")}</p>
          <p class="actions">
            <a class="button" href="${escapeHtml(resolveMiniUri(resourceIndex, "mini://play", "index.html"))}">Try the playground</a>
            <a class="button ghost" href="${escapeHtml(resolveMiniUri(resourceIndex, "mini://docs/getting-started", "index.html"))}">Get started</a>
          </p>
        </div>
        <figure class="hero-code">
          <div class="card-head">
            <code>${escapeHtml(sample.file)}</code>
            <span class="badge">sample</span>
          </div>
          ${codeBlock(sample.source, "source")}
          <div class="output">
            <span class="label">output</span>
            ${codeBlock(sample.output, "stdout")}
          </div>
          <figcaption class="hero-open">
            <a href="${escapeHtml(resolveMiniUri(resourceIndex, `mini://play/${sample.id}`, "index.html"))}">Open in playground &rarr;</a>
          </figcaption>
        </figure>
      </section>`;
}

/// Render one "why" card.
function renderWhyCard(title: string, body: string): string {
    return `<article class="feature">
            <h3>${renderName(title)}</h3>
            <p>${renderName(body)}</p>
          </article>`;
}

/// Render the mini wordmark linked to one location.
function renderBrand(href: string): string {
    return `<a class="brand" href="${href}" aria-label="mini home"><span class="brand-logo" aria-hidden="true">${brandWordmark}</span></a>`;
}

/// Render a short revision link with the full commit in its destination.
function renderSourceRevision(): string {
    return `<p>Source commit: <a href="${repo}/commit/${sourceCommit}" title="${sourceCommit}"><code><strong>${shortCommit}</strong>${sourceCommit.slice(shortCommit.length)}</code></a></p>`;
}

/// Render one documentation link card.
function renderDocCard(title: string, body: string, href: string): string {
    return `<a class="doc" href="${href}">
            <h3>${renderName(title)}</h3>
            <p>${renderName(body)}</p>
          </a>`;
}

/// Render the complete page.
function renderPage(hero: RenderedSample, cards: readonly RenderedSample[]): string {
    return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>mini &mdash; a compiler foundation for your language</title>
  <meta name="description" content="Build your own language from a focused, self-hosted compiler foundation written in mini.">
  <meta name="theme-color" content="#0a0d12" media="(prefers-color-scheme: dark)">
  <meta name="theme-color" content="#f7f9fc" media="(prefers-color-scheme: light)">
  <link rel="icon" href="./favicon.svg" type="image/svg+xml">
  <link rel="stylesheet" href="./style.css">
</head>
<body>
  <a class="skip" href="#main">Skip to content</a>

  <header class="site-header">
    ${renderBrand("./")}
    <nav aria-label="Site">
      <a href="${escapeHtml(resolveMiniUri(resourceIndex, "mini://play", "index.html"))}">Playground</a>
      <a href="${escapeHtml(resolveMiniUri(resourceIndex, "mini://docs", "index.html"))}">Docs</a>
      <a href="${escapeHtml(resolveMiniUri(resourceIndex, "mini://module", "index.html"))}">Modules</a>
      <a href="#install">Install</a>
      <a href="#why">Why</a>
      <a href="#samples">Samples</a>
      <a href="${repo}">GitHub</a>
    </nav>
  </header>

  <main id="main">
    ${renderHero(hero)}

    <section class="section" id="why">
      <header class="section-head">
        <h2>A practical base for language builders</h2>
        <p>Start with a working compiler, then extend the language in small, verifiable steps.</p>
      </header>
      <div class="features">
        ${whyCards.map((card) => renderWhyCard(card[0], card[1])).join("\n        ")}
      </div>
    </section>

    <section class="section" id="install">
      <header class="section-head">
        <h2>Build and run</h2>
        <p>Node.js 22.18.0 or newer. The compiler installs no packages.</p>
      </header>
      <ol class="steps">
        <li class="step">
          <h3>Get the source</h3>
          ${codeBlock(`git clone ${repo}\ncd Mini`, "step-code")}
        </li>
        <li class="step">
          <h3>Build the generated tools</h3>
          ${codeBlock("./bin/bootstrap", "step-code")}
        </li>
        <li class="step">
          <h3>Run a sample</h3>
          ${codeBlock("./bin/mini run samples/lists/list-join.mini", "step-code")}
          <p class="step-note">prints <code>one | two | three</code></p>
        </li>
      </ol>
    </section>

    <section class="section" id="samples">
      <header class="section-head">
        <h2>Real samples, real output</h2>
        <p>Explore the language through runnable examples. <a href="./samples/">Browse all samples by topic.</a></p>
      </header>
      <div class="samples">
        ${cards.map(renderSampleCard).join("\n        ")}
      </div>
    </section>

    <section class="section" id="docs">
      <header class="section-head">
        <h2>Read more</h2>
        <p>Start with the language, then explore the compiler and release guides.</p>
      </header>
      <div class="docs">
        ${docs.map((entry) => renderDocCard(entry[0], entry[1], resolveMiniUri(resourceIndex, entry[2], "index.html"))).join("\n        ")}
      </div>
    </section>
  </main>

  <footer class="site-footer">
    <p>${renderName("{{name}} is alpha software.")} <a href="${repo}/blob/main/LICENSE">Apache-2.0</a> licensed.</p>
    ${renderSourceRevision()}
  </footer>
</body>
</html>
`;
}

/// Return the generated compiler with its CLI entry removed.
function browserCompilerSource(): string {
    const path = join(root, "dist", "compile.js");
    if (!existsSync(path)) {
        throw new Error("dist/compile.js is missing; run ./bin/bootstrap first");
    }
    const source = readFileSync(path, "utf8");
    if (!source.includes("    main(process.argv.slice(2));\n")) {
        throw new Error("compiler entry shape changed; update the playground build");
    }
    const required = [
        "function lex_tokenize_opts(",
        "function modules_load(",
        "function check_program(",
        "function check_hover_at(",
        "function diag_format_all(",
        "function diag_has_errors(",
        "function lower_program(",
        "function mir_optimize_opts(",
        "function mir_format(",
        "function minicode_compile_opts(",
        "function minicode_encode_opts(",
        "function minicode_format(",
        "function emit_js_host_overrides(",
        "function emit_js_from_mir(",
        "function emit_js_program_only_ast(",
        "function emit_c_host_overrides(",
        "function emit_c_from_mir(",
        "function emit_c_header_opts(",
    ];
    for (const name of required) {
        if (!source.includes(name)) {
            throw new Error(`compiler entry is missing ${name}; update the playground build`);
        }
    }
    return source
        .replace("    main(process.argv.slice(2));\n", "")
        + "\nfunction lex_tokenize(source, name, comments) { return lex_tokenize_opts(source, name, comments, false).tokens; }\n"
        + "function mir_optimize(mir) { return mir_optimize_opts(mir, {}); }\n"
        + "function minicode_compile(mir) { return minicode_compile_opts(mir, {}); }\n"
        + "function minicode_encode(mod) { return minicode_encode_opts(mod, true); }\n"
        + "export { lex_tokenize, lex_tokenize_opts, modules_load, check_program, check_hover_at, diag_format_all, diag_has_errors, lower_program, mir_optimize, mir_format, minicode_compile, minicode_encode, minicode_encode_opts, minicode_format, emit_js_host_overrides, emit_js_from_mir, emit_js_program_only_ast, emit_c_host_overrides, emit_c_from_mir, emit_c_header_opts };\n";
}

/// Return the generated formatter as a browser module exporting format_source and format_source_opts.
function buildBrowserFormatter(): string {
    const path = join(root, "dist", "format.js");
    if (!existsSync(path)) {
        throw new Error("dist/format.js is missing; run ./bin/bootstrap first");
    }
    const source = readFileSync(path, "utf8");
    if (!source.includes("    main(process.argv.slice(2));\n") || !source.includes("function format_source_opts(")) {
        throw new Error("formatter entry shape changed; update the playground build");
    }
    return source
        .replace("    main(process.argv.slice(2));\n", "")
        .replace('from "node:fs"', `from "./shim.js?rev=${sourceCommit}"`)
        + "\nfunction format_source(source, name) { return format_source_opts(source, name, 0); }\n"
        + "export { format_source, format_source_opts };\n";
}

/// Return the generated MiniVM runtime as a browser module for live bytecode stepping.
function buildBrowserVm(): string {
    const path = join(root, "dist", "mini-run-vm.js");
    if (!existsSync(path)) {
        throw new Error("dist/mini-run-vm.js is missing; run ./bin/bootstrap first");
    }
    const source = readFileSync(path, "utf8");
    if (!source.includes("    main(process.argv.slice(2));\n") || !source.includes("function minivm_init(")) {
        throw new Error("minivm entry shape changed; update the playground build");
    }
    return source
        .replace("    main(process.argv.slice(2));\n", "")
        .replace('from "node:fs"', `from "./shim.js?rev=${sourceCommit}"`)
        + "\nexport { minicode_decode, minivm_init, minivm_step, minivm_run_budgeted, minivm_snapshot };\n";
}

/// Return the generated compiler as a browser module.
function buildBrowserCompiler(): string {
    return browserCompilerSource()
        .replace('from "node:fs"', `from "./shim.js?rev=${sourceCommit}"`);
}

/// Return the browser worker pinned to this site's source revision.
function buildBrowserWorker(): string {
    const source = readFileSync(join(root, "site", "playground", "worker.js"), "utf8");
    const marker = 'const buildRevision = "";';
    if (!source.includes(marker)) {
        throw new Error("playground worker revision marker is missing");
    }
    return source.replace(marker, `const buildRevision = "${sourceCommit}";`);
}

/// Return public user-facing Mini library sources (core/, util/, extra/) for browser imports.
/// Compiler and tool implementation modules stay outside the browser source manifest.
function buildBrowserImports(): string {
    const files: Record<string, string> = {};
    for (const group of ["core", "util", "extra"]) {
        const dir = join(root, "libs", group);
        if (!existsSync(dir)) continue;
        for (const entry of readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
            if (entry.isFile() && entry.name.endsWith(".mini")) {
                files[`libs/${group}/${entry.name}`] = readFileSync(join(dir, entry.name), "utf8");
            }
        }
    }
    return `export const files = ${JSON.stringify(files).replaceAll("<", "\\u003c")};\n`;
}

/// Write a temporary module that exports the compiler without a CLI entry.
///
/// The import keeps node:fs so the build can expand imports from the tree; the
/// browser copy swaps in the shim separately.
function browserCompilerModule(): string {
    const path = join(tmpdir(), "mini-highlight-" + String(process.pid) + ".mjs");
    writeFileSync(path, browserCompilerSource());
    return path;
}

/// Read the playground samples.
/// Compile and run one playground entry, failing the build on a broken sample.
function verifyPlaygroundSample(sample: PlaygroundSample): void {
    const work = mkdtempSync(join(tmpdir(), "mini-playground-"));
    const file = join(work, "sample.mini");
    writeFileSync(file, sample.source + "\n");
    const result = spawnSync(
        process.execPath,
        [join(root, "bin", "mini"), "run", file, ...sample.args],
        { cwd: root, input: sample.stdin, encoding: "utf8", maxBuffer: 8 * 1024 * 1024 },
    );
    rmSync(work, { recursive: true, force: true });
    if (result.error !== undefined) {
        throw result.error;
    }
    if (result.status !== 0) {
        throw new Error(`${sample.id} failed:\n${result.stderr.trim()}`);
    }
    if (sample.allowSilent ? result.stdout !== "" : result.stdout.trim() === "") {
        throw new Error(`${sample.id} has unexpected output`);
    }
}

/// Load and verify every playground entry.
function loadPlaygroundSamples(): readonly PlaygroundSample[] {
    return playgroundSamples.filter((entry) => entry.status === undefined).map((entry) => {
        if ((entry.file === undefined) === (entry.source === undefined)) {
            throw new Error(`${entry.id} needs exactly one of file or source`);
        }
        const source = (entry.source ?? readFileSync(join(root, entry.file ?? ""), "utf8")).trim();
        const sample: PlaygroundSample = {
            id: entry.id,
            group: entry.group,
            label: entry.label,
            note: entry.note,
            source,
            args: entry.args,
            stdin: entry.stdin,
            allowSilent: entry.allowSilent,
        };
        verifyPlaygroundSample(sample);
        return sample;
    });
}

/// Read the declared compiler, language, and playground versions.
function readVersions(): { compiler: string; language: string; play: string } {
    const parsed = JSON.parse(readFileSync(join(root, "config", "versions.json"), "utf8")) as Record<string, unknown>;
    const compiler = typeof parsed["compiler"] === "string" ? parsed["compiler"] : "unassigned";
    const language = typeof parsed["language"] === "string" ? parsed["language"] : "unassigned";
    const play = typeof parsed["play"] === "string" ? parsed["play"] : "unassigned";
    return { compiler, language, play };
}

/// Render the playground page.
function renderPlayground(data: readonly PlaygroundSample[]): string {
    const options = groupSamples(data).map(({ name, entries }) =>
        `<optgroup label="${escapeHtml(name)}">${entries.map(({ sample, index }) =>
            `<option value="${index}">${escapeHtml(sample.label)}</option>`).join("")}</optgroup>`
    ).join("");
    const serialized = JSON.stringify(data).replaceAll("<", "\\u003c");
    const versions = readVersions();
    return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>mini playground</title>
  <meta name="description" content="Edit mini programs, run them in your browser, and inspect the generated JavaScript.">
  <meta name="theme-color" content="#0a0d12" media="(prefers-color-scheme: dark)">
  <meta name="theme-color" content="#f7f9fc" media="(prefers-color-scheme: light)">
  <link rel="icon" href="../favicon.svg" type="image/svg+xml">
  <link rel="stylesheet" href="../style.css?rev=${sourceCommit}">
  <link rel="stylesheet" href="./playground.css?rev=${sourceCommit}">
</head>
<body class="playground-page">
  <a class="skip" href="#main">Skip to content</a>

  <header class="site-header playground-header">
    <div class="playground-brand">
      ${renderBrand("../")}
      <h1>Playground</h1>
    </div>
    <nav aria-label="Site">
      <a href="../">Home</a>
      <a href="${escapeHtml(resolveMiniUri(resourceIndex, "mini://docs", "playground/index.html"))}">Docs</a>
      <a href="${escapeHtml(resolveMiniUri(resourceIndex, "mini://module", "playground/index.html"))}">Modules</a>
      <a href="../samples/">Samples</a>
    </nav>
  </header>

  <main id="main" class="playground">
    <div class="workbench">
      <section class="pane" aria-label="Editor">
        <div class="pane-head">
          <div class="sample-picker">
            <select id="samples" aria-label="Sample">${options}</select>
            <button id="format" class="ghost" type="button" title="Format source">Format</button>
            <button id="save-sketch" class="ghost" type="button" title="Save sketch locally">Save</button>
            <button id="reset" class="ghost" type="button">Reset</button>
            <button id="share" class="ghost" type="button">Share</button>
          </div>
          <span id="status" role="status" aria-live="polite" data-kind="ok">ready</span>
        </div>
        <p class="sample-meta" id="sample-meta" hidden></p>
        <div class="source-editor">
          <pre id="source-highlight" aria-hidden="true"><code></code></pre>
          <textarea id="source" wrap="off" spellcheck="false" autocapitalize="off" autocomplete="off" aria-label="mini source"></textarea>
        </div>
        <div class="controls">
          <div id="hover-bar" class="hover-bar" aria-live="polite"></div>
          <span class="hint">Ctrl/&#8984; + Enter</span>
        </div>
      </section>

      <div id="split-divider" class="split-divider" role="separator" aria-orientation="vertical" aria-label="Resize panes" tabindex="0"></div>

      <section class="pane" aria-label="Output">
        <div class="pane-head output-head">
          <div class="tabs" role="tablist" aria-label="Output">
            <button id="tab-output" type="button" role="tab" aria-selected="true" aria-controls="panel-output">Output</button>
            <button id="tab-canvas" type="button" role="tab" aria-selected="false" aria-controls="panel-canvas" hidden>Canvas</button>
            <button id="tab-code" type="button" role="tab" aria-selected="false" aria-controls="panel-code" disabled>Inspect</button>
          </div>
          <div class="pane-actions">
            <button id="run" class="action-button primary" type="button"><span aria-hidden="true">▶</span> Play</button>
            <button id="compile" class="action-button secondary" type="button">Compile only</button>
          </div>
        </div>
        <div id="panel-output" class="tab-panel" role="tabpanel" aria-labelledby="tab-output">
          <ul id="diagnostics-list" class="diagnostics-list" hidden aria-label="Diagnostics"></ul>
          <pre id="stdout">(no output)</pre>
          <pre id="stderr" hidden></pre>
          <pre id="diagnostic" hidden></pre>
        </div>
        <div id="panel-canvas" class="tab-panel canvas-panel" role="tabpanel" aria-labelledby="tab-canvas" hidden>
          <div class="play-toolbar">
            <h2 id="play-title"></h2>
            <div class="play-controls">
              <span id="play-dims" class="play-dims"></span>
              <button id="play-pause" class="ghost" type="button" hidden>Pause</button>
              <button id="play-mute" class="ghost" type="button" aria-pressed="false">Mute</button>
            </div>
          </div>
          <div class="canvas-stage">
            <canvas id="play-canvas" tabindex="0" aria-label="Mini Play board"></canvas>
          </div>
          <p id="play-status" role="status">Ready</p>
        </div>
        <div id="panel-code" class="tab-panel" role="tabpanel" aria-labelledby="tab-code" hidden>
          <div class="code-modes" role="group" aria-label="Compiler Output Inspector">
            <button id="mode-program" type="button" data-mode="program" aria-pressed="true">JS Program (AST)</button>
            <button id="mode-program-ir" type="button" data-mode="program-ir" aria-pressed="false">JS Lowered (IR)</button>
            <button id="mode-full" type="button" data-mode="full" aria-pressed="false">JS Full</button>
            <button id="mode-reference" type="button" data-mode="reference" aria-pressed="false">JS Reference</button>
            <button id="mode-c" type="button" data-mode="c" aria-pressed="false">C11 (.c + .h)</button>
            <button id="mode-mir" type="button" data-mode="mir" aria-pressed="false">MiniIR</button>
            <button id="mode-mir-pre" type="button" data-mode="mir-pre" aria-pressed="false">MiniIR (Pre-Opt)</button>
            <button id="mode-minicode" type="button" data-mode="minicode" aria-pressed="false">MiniCode</button>
          </div>
          <div id="vm-stepper" class="vm-stepper" hidden>
            <div class="vm-stepper-controls">
              <button id="vm-init" type="button">Reset VM</button>
              <button id="vm-step" type="button">Step</button>
              <button id="vm-continue" type="button">Continue</button>
              <button id="vm-download" type="button">Download .mico</button>
              <label class="vm-gas-label" for="vm-gas">Gas <input id="vm-gas" type="number" min="1" value="10000" aria-label="MiniVM gas budget"></label>
            </div>
            <pre id="vm-state" class="vm-state">Click Step or Continue to execute MiniCode live on MiniVM.</pre>
          </div>
          <pre id="code"></pre>
        </div>
      </section>
    </div>

  </main>

  <footer class="site-footer playground-footer">
    <p>Runs in your browser. Filesystem, process, and network access are unavailable.</p>
    <p>compiler ${escapeHtml(versions.compiler)} &middot; language ${escapeHtml(versions.language)} &middot; playground ${escapeHtml(versions.play)}</p>
    ${renderSourceRevision()}
  </footer>

  <script type="module">
    import { highlight, highlightJavaScript } from "../highlight.js";
    import { lex_tokenize, modules_load, check_program, check_hover_at } from "../playground/compiler.js";
    import { format_source } from "../playground/format.js";
    import { encodeSharePayload, decodeSharePayload } from "../share.js";
    const samples = ${serialized};
    const source = document.getElementById("source");
    const sourceHighlight = document.querySelector("#source-highlight code");
    const sourceHighlightPane = document.getElementById("source-highlight");
    const select = document.getElementById("samples");
    const runButton = document.getElementById("run");
    const formatButton = document.getElementById("format");
    const saveSketchButton = document.getElementById("save-sketch");
    const resetButton = document.getElementById("reset");
    const shareButton = document.getElementById("share");
    const status = document.getElementById("status");
    const stdout = document.getElementById("stdout");
    const stderr = document.getElementById("stderr");
    const diagnostic = document.getElementById("diagnostic");
    const diagnosticsList = document.getElementById("diagnostics-list");
    const tabOutput = document.getElementById("tab-output");
    const tabCanvas = document.getElementById("tab-canvas");
    const tabCode = document.getElementById("tab-code");
    const panelOutput = document.getElementById("panel-output");
    const panelCanvas = document.getElementById("panel-canvas");
    const panelCode = document.getElementById("panel-code");
    const playTitle = document.getElementById("play-title");
    const playDims = document.getElementById("play-dims");
    const playPauseButton = document.getElementById("play-pause");
    const playMuteButton = document.getElementById("play-mute");
    const playCanvas = document.getElementById("play-canvas");
    const playStatus = document.getElementById("play-status");
    const playContext = playCanvas.getContext("2d");
    const code = document.getElementById("code");
    const meta = document.getElementById("sample-meta");
    const modeButtons = Array.prototype.slice.call(document.querySelectorAll(".code-modes button"));
    let playPaused = false;
    let audioMuted = false;
    let mode = "program";
    let latestCode = null;
    let activeWorker = null;
    let activeCanvas = false;
    let activePlay = false;
    let playFrame = 0;
    let playInFlight = false;
    let lastPlayStepAt = 0;
    let previousPlayTimestamp = 0;
    const maxPlayFramesPerSecond = 60;
    const minPlayFrameMs = 1000 / maxPlayFramesPerSecond;
    let audioContext = null;

    function showTab(name) {
      const active = name === "code" && !tabCode.disabled ? "code" : name === "canvas" && !tabCanvas.hidden ? "canvas" : "output";
      tabOutput.setAttribute("aria-selected", String(active === "output"));
      tabCanvas.setAttribute("aria-selected", String(active === "canvas"));
      tabCode.setAttribute("aria-selected", String(active === "code"));
      panelOutput.hidden = active !== "output";
      panelCanvas.hidden = active !== "canvas";
      panelCode.hidden = active !== "code";
    }

    function stopPlay() {
      if (playFrame) cancelAnimationFrame(playFrame);
      playFrame = 0;
      playInFlight = false;
      lastPlayStepAt = 0;
      previousPlayTimestamp = 0;
      activePlay = false;
      activeCanvas = false;
      if (activeWorker) {
        activeWorker.postMessage({ action: "stop" });
        activeWorker.terminate();
        activeWorker = null;
      }
      tabCanvas.hidden = true;
      if (!panelCanvas.hidden) showTab("output");
    }

    function drawPlayFrame(pixels) {
      if (playCanvas.width < 1 || playCanvas.height < 1) return;
      const image = playContext.createImageData(playCanvas.width, playCanvas.height);
      const count = Math.min(pixels.length, playCanvas.width * playCanvas.height);
      for (let index = 0; index < count; index += 1) {
        const color = Number(pixels[index]) >>> 0;
        const offset = index * 4;
        image.data[offset] = (color >>> 16) & 255;
        image.data[offset + 1] = (color >>> 8) & 255;
        image.data[offset + 2] = color & 255;
        image.data[offset + 3] = 255;
      }
      playContext.putImageData(image, 0, 0);
    }

    function applyPlayFrame(frame) {
      if (!frame) return;
      if (frame.width > 0 && frame.height > 0) {
        if (playCanvas.width !== frame.width) playCanvas.width = frame.width;
        if (playCanvas.height !== frame.height) playCanvas.height = frame.height;
        playDims.textContent = frame.width + " × " + frame.height;
      }
      if (typeof frame.title === "string") {
        playCanvas.title = frame.title;
        playTitle.textContent = frame.title;
      }
      drawPlayFrame(frame.pixels);
    }

    function unlockAudio() {
      const AudioContextType = window.AudioContext || window.webkitAudioContext;
      if (!AudioContextType) return;
      if (!audioContext) audioContext = new AudioContextType();
      if (audioContext.state === "suspended") {
        const resume = audioContext.resume();
        if (resume && resume.catch) resume.catch(function () {});
      }
    }

    function playToneEvents(values) {
      if (audioMuted || !audioContext || !Array.isArray(values)) return;
      let index = 0;
      while (index + 2 < values.length) {
        const frequency = Number(values[index]);
        const durationMs = Number(values[index + 1]);
        const volumePercent = Number(values[index + 2]);
        index += 3;
        if (!Number.isFinite(frequency) || frequency < 20 || frequency > 20000
          || !Number.isFinite(durationMs) || durationMs <= 0 || durationMs > 3000
          || !Number.isFinite(volumePercent) || volumePercent <= 0 || volumePercent > 100) continue;
        const duration = durationMs / 1000;
        const volume = volumePercent / 100;
        const oscillator = audioContext.createOscillator();
        const gain = audioContext.createGain();
        const startAt = audioContext.currentTime;
        const ramp = Math.min(duration / 4, 0.01);
        oscillator.frequency.setValueAtTime(frequency, startAt);
        gain.gain.setValueAtTime(0, startAt);
        gain.gain.linearRampToValueAtTime(volume, startAt + ramp);
        gain.gain.setValueAtTime(volume, startAt + duration - ramp);
        gain.gain.linearRampToValueAtTime(0, startAt + duration);
        oscillator.connect(gain);
        gain.connect(audioContext.destination);
        oscillator.start(startAt);
        oscillator.stop(startAt + duration);
      }
    }

    function requestPlayStep(timestamp) {
      if (!activePlay || playPaused || !activeWorker || playInFlight) return;
      if (lastPlayStepAt !== 0 && timestamp - lastPlayStepAt < minPlayFrameMs) {
        playFrame = requestAnimationFrame(requestPlayStep);
        return;
      }
      lastPlayStepAt = timestamp;
      playInFlight = true;
      const dt = previousPlayTimestamp === 0 ? 1 / maxPlayFramesPerSecond : Math.min((timestamp - previousPlayTimestamp) / 1000, 0.1);
      previousPlayTimestamp = timestamp;
      activeWorker.postMessage({ action: "update", dt: dt });
    }

    function setStatus(text, kind) {
      status.textContent = text;
      status.dataset.kind = kind || "";
    }

    function describeSample(sample) {
      const parts = [sample.note];
      if (sample.args.length > 0) parts.push("args: " + sample.args.join(" "));
      if (sample.stdin !== "") parts.push("stdin: " + JSON.stringify(sample.stdin));
      meta.textContent = parts.join("  ·  ");
      meta.hidden = false;
    }

    function syncSourceHighlightScroll() {
      sourceHighlightPane.scrollTop = source.scrollTop;
      sourceHighlightPane.scrollLeft = source.scrollLeft;
    }

    function updateSourceHighlight() {
      sourceHighlight.innerHTML = highlight(source.value, lex_tokenize);
      syncSourceHighlightScroll();
    }

    function fail(text, keepCodeTab) {
      diagnostic.textContent = text;
      diagnostic.hidden = false;
      setStatus("failed", "error");
      if (keepCodeTab) code.textContent = text;
      else showTab("output");
    }

    function setMode(next) {
      mode = next;
      modeButtons.forEach(function (button) {
        button.setAttribute("aria-pressed", String(button.dataset.mode === mode));
      });
      renderCode();
    }

    modeButtons.forEach(function (button) {
      button.addEventListener("click", function () { setMode(button.dataset.mode); });
    });

    function jumpToLineCol(line, col) {
      const lines = source.value.split("\\n");
      let offset = 0;
      const targetLine = Math.max(1, Math.min(line || 1, lines.length));
      for (let i = 0; i < targetLine - 1; i += 1) offset += lines[i].length + 1;
      offset += Math.max(0, (col || 1) - 1);
      source.focus();
      source.setSelectionRange(offset, offset);
      source.scrollTop = Math.max(0, (targetLine - 3) * 20);
      syncSourceHighlightScroll();
    }

    function renderDiagnostics(items) {
      diagnosticsList.innerHTML = "";
      if (!Array.isArray(items) || items.length === 0) {
        diagnosticsList.hidden = true;
        return;
      }
      items.forEach(function (d) {
        const li = document.createElement("li");
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "diag-item diag-" + (d.severity || "error");
        const badge = document.createElement("span");
        badge.className = "diag-badge";
        badge.textContent = d.severity || "error";
        const loc = document.createElement("span");
        loc.className = "diag-loc";
        loc.textContent = (d.source || "playground.mini") + ":" + (d.line || 1) + ":" + (d.column || 1);
        const msg = document.createElement("span");
        msg.className = "diag-msg";
        msg.textContent = d.message || "";
        btn.appendChild(badge);
        btn.appendChild(loc);
        btn.appendChild(msg);
        btn.addEventListener("click", function () { jumpToLineCol(d.line, d.column); });
        li.appendChild(btn);
        diagnosticsList.appendChild(li);
      });
      diagnosticsList.hidden = false;
    }

    function renderCode() {
      if (latestCode === null) return;
      if (mode === "program") {
        code.innerHTML = highlightJavaScript(latestCode.programAst || latestCode.program || "");
      } else if (mode === "program-ir") {
        code.innerHTML = highlightJavaScript(latestCode.program || "");
      } else if (mode === "full") {
        code.innerHTML = highlightJavaScript(latestCode.code || "");
      } else if (mode === "reference") {
        code.innerHTML = highlightJavaScript(latestCode.reference || "");
      } else if (mode === "c") {
        code.textContent = latestCode.cSource || "";
      } else if (mode === "mir") {
        code.textContent = latestCode.mir || "";
      } else if (mode === "mir-pre") {
        code.textContent = latestCode.mirPreOpt || latestCode.mir || "";
      } else if (mode === "minicode") {
        renderMinicodeListing();
      }
      if (vmStepper) {
        vmStepper.hidden = mode !== "minicode";
      }
      updateDownloadLabel();
    }

    // Live MiniVM bytecode stepper inside the MiniCode inspector tab
    const vmStepper = document.getElementById("vm-stepper");
    const vmInitButton = document.getElementById("vm-init");
    const vmStepButton = document.getElementById("vm-step");
    const vmContinueButton = document.getElementById("vm-continue");
    const vmDownloadButton = document.getElementById("vm-download");
    const vmGasInput = document.getElementById("vm-gas");
    const vmStateEl = document.getElementById("vm-state");
    const vmBreakpoints = new Set();
    let vmActiveSnap = null;
    let vmWorker = null;
    let vmReady = false;
    function updateDownloadLabel() {
      if (!vmDownloadButton) return;
      const bytes = Array.isArray(latestCode.micoBytes) ? latestCode.micoBytes : [];
      vmDownloadButton.textContent = bytes.length > 0 ? "Download .mico (" + bytes.length + " B)" : "Download .mico";
      vmDownloadButton.disabled = bytes.length === 0;
    }
    function renderMinicodeListing() {
      const listing = latestCode.minicode || "";
      code.textContent = "";
      if (!listing) return;
      const lines = listing.split("\\n");
      let curFn = -1;
      const activeKey = vmActiveSnap && vmActiveSnap.fn_idx >= 0 ? (vmActiveSnap.fn_idx + ":" + vmActiveSnap.pc) : "";
      const frag = document.createDocumentFragment();
      for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        const fnMatch = /^fn #(\\d+)\\s/.exec(line);
        if (fnMatch) curFn = Number(fnMatch[1]);
        const pcMatch = curFn >= 0 ? /^\\s+(\\d+):\\s/.exec(line) : null;
        const row = document.createElement("div");
        row.className = "mc-line";
        if (pcMatch) {
          const bpKey = curFn + ":" + Number(pcMatch[1]);
          row.dataset.bp = bpKey;
          row.classList.add("mc-inst");
          if (vmBreakpoints.has(bpKey)) row.classList.add("mc-bp");
          if (bpKey === activeKey) row.classList.add("mc-active");
          row.title = "Click to toggle breakpoint at " + bpKey;
        }
        row.textContent = line || " ";
        frag.appendChild(row);
      }
      code.appendChild(frag);
    }
    code.addEventListener("click", function (event) {
      if (mode !== "minicode") return;
      const row = event.target && event.target.closest ? event.target.closest(".mc-inst") : null;
      if (!row || !row.dataset.bp) return;
      const bpKey = row.dataset.bp;
      if (vmBreakpoints.has(bpKey)) {
        vmBreakpoints.delete(bpKey);
      } else {
        vmBreakpoints.add(bpKey);
      }
      renderMinicodeListing();
    });
    function highlightSourceLine(lineNo) {
      if (!lineNo || lineNo <= 0 || !source) return;
      const lines = source.value.split("\\n");
      if (lineNo > lines.length) return;
      let start = 0;
      for (let i = 0; i < lineNo - 1; i++) start += lines[i].length + 1;
      const end = start + lines[lineNo - 1].length;
      if (document.activeElement !== source) {
        source.setSelectionRange(start, end);
      }
    }
    function readVmBreakpoints() {
      return Array.from(vmBreakpoints);
    }
    function ensureVmWorker() {
      if (vmWorker) return vmWorker;
      vmWorker = new Worker("./worker.js?rev=${sourceCommit}", { type: "module" });
      vmWorker.onmessage = function (event) {
        const d = event.data;
        if (!d || d.action !== "vm_state") return;
        if (!d.ok) {
          vmStateEl.textContent = "MiniVM error: " + (d.error || "unknown error");
          return;
        }
        const snap = d.snapshot || {};
        vmActiveSnap = snap;
        vmReady = snap.status === "running" || snap.status === "paused";
        const stackText = JSON.stringify(snap.stack || []);
        const localsText = JSON.stringify(snap.locals || []);
        const lineInfo = snap.line > 0 ? ("  line=" + snap.line) : "";
        const lines = [
          "status=" + snap.status + "  steps=" + snap.steps + "  gas_left=" + snap.gas_left + "  depth=" + snap.depth + lineInfo,
          "frame=" + (snap.fn_name || "(none)") + "  pc=" + snap.pc + "  next=" + (snap.op_name || "HALT"),
          "stack=" + stackText + "  locals=" + localsText,
        ];
        if (d.output) lines.push("stdout=" + JSON.stringify(d.output));
        if (snap.error) lines.push("error=" + snap.error);
        vmStateEl.textContent = lines.join("\\n");
        if (mode === "minicode") renderMinicodeListing();
        if (snap.line > 0) highlightSourceLine(snap.line);
      };
      return vmWorker;
    }
    function readVmGas() {
      const n = Number(vmGasInput ? vmGasInput.value : 10000);
      return Number.isFinite(n) && n >= 0 ? Math.floor(n) : 10000;
    }
    if (vmInitButton) {
      vmInitButton.addEventListener("click", function () {
        const w = ensureVmWorker();
        vmReady = false;
        vmActiveSnap = null;
        w.postMessage({ action: "vm_init", source: source.value, gas: readVmGas(), breakpoints: readVmBreakpoints() });
      });
    }
    if (vmStepButton) {
      vmStepButton.addEventListener("click", function () {
        const w = ensureVmWorker();
        if (!vmReady) {
          w.postMessage({ action: "vm_init", source: source.value, gas: readVmGas(), breakpoints: readVmBreakpoints(), autoStep: true });
        } else {
          w.postMessage({ action: "vm_step", breakpoints: readVmBreakpoints() });
        }
      });
    }
    if (vmContinueButton) {
      vmContinueButton.addEventListener("click", function () {
        const w = ensureVmWorker();
        if (!vmReady) {
          w.postMessage({ action: "vm_init", source: source.value, gas: readVmGas(), breakpoints: readVmBreakpoints(), autoContinue: true });
        } else {
          w.postMessage({ action: "vm_continue", gas: readVmGas(), breakpoints: readVmBreakpoints() });
        }
      });
    }
    if (vmDownloadButton) {
      vmDownloadButton.addEventListener("click", function () {
        const bytes = Array.isArray(latestCode.micoBytes) ? latestCode.micoBytes : [];
        if (bytes.length === 0) return;
        const blob = new Blob([new Uint8Array(bytes)], { type: "application/octet-stream" });
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = "program.mico";
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
      });
    }

    // Hover info via in-process check_hover_at (debounced on cursor move)
    const hoverBar = document.getElementById("hover-bar");
    let hoverVfsPromise = null;
    let hoverTimer = null;
    function getHoverVfs() {
      if (!hoverVfsPromise) {
        hoverVfsPromise = fetch("../playground/sources.json").then(function (r) { return r.ok ? r.json() : {}; }).catch(function () { return {}; });
      }
      return hoverVfsPromise;
    }
    function scheduleHover() {
      if (!hoverBar) return;
      if (hoverTimer) clearTimeout(hoverTimer);
      hoverTimer = setTimeout(async function () {
        try {
          const base = await getHoverVfs();
          const vfs = Object.assign({}, base, { "playground.mini": source.value });
          const loaded = modules_load("playground.mini", vfs, { read_disk: false, libs_root: "libs", display_name: "playground.mini" });
          if (!loaded || !loaded.ok) { hoverBar.textContent = ""; return; }
          const checked = check_program(loaded.program, { warn: false });
          const info = check_hover_at(checked.checked, "playground.mini", source.selectionStart || 0);
          if (!info || !info.name) { hoverBar.textContent = ""; return; }
          hoverBar.textContent = "";
          const sig = document.createElement("code");
          sig.textContent = info.signature || info.name;
          hoverBar.appendChild(sig);
          if (info.doc) {
            const docSpan = document.createElement("span");
            docSpan.className = "hover-doc";
            docSpan.textContent = " — " + String(info.doc).split("\\n")[0];
            hoverBar.appendChild(docSpan);
          }
          const mod = info.logical_module || "";
          if (mod && (mod.startsWith("core/") || mod.startsWith("util/") || mod.startsWith("extra/"))) {
            const link = document.createElement("a");
            link.className = "hover-link";
            link.href = "../modules/" + mod + ".html#" + encodeURIComponent(info.name);
            link.textContent = mod;
            hoverBar.appendChild(link);
          }
        } catch {
          hoverBar.textContent = "";
        }
      }, 180);
    }
    source.addEventListener("click", scheduleHover);
    source.addEventListener("keyup", scheduleHover);

    // Desktop draggable split divider
    const splitDivider = document.getElementById("split-divider");
    const workbench = document.querySelector(".workbench");
    if (splitDivider && workbench) {
      let dragging = false;
      function applySplit(clientX) {
        const rect = workbench.getBoundingClientRect();
        if (rect.width <= 0) return;
        const pct = Math.max(25, Math.min(75, ((clientX - rect.left) / rect.width) * 100));
        workbench.style.gridTemplateColumns = "minmax(0, " + pct.toFixed(1) + "fr) 6px minmax(0, " + (100 - pct).toFixed(1) + "fr)";
      }
      splitDivider.addEventListener("pointerdown", function (event) {
        dragging = true;
        splitDivider.setPointerCapture(event.pointerId);
      });
      splitDivider.addEventListener("pointermove", function (event) {
        if (dragging) applySplit(event.clientX);
      });
      splitDivider.addEventListener("pointerup", function () { dragging = false; });
      splitDivider.addEventListener("dblclick", function () { workbench.style.gridTemplateColumns = ""; });
    }

    let activeInput = { stdin: "", args: [], label: "" };
    function compile(compileOnly) {
      stopPlay();
      const sample = samples[Number(select.value)];
      latestCode = null;
      code.textContent = "";
      tabCode.disabled = !compileOnly;
      if (!compileOnly) {
        stdout.textContent = "(no output)";
        stderr.textContent = "";
        stderr.hidden = true;
        diagnostic.textContent = "";
        diagnostic.hidden = true;
        renderDiagnostics([]);
        showTab("output");
      }
      setStatus(compileOnly ? "compiling…" : "playing…");
      const started = performance.now();
      const worker = new Worker("./worker.js?rev=${sourceCommit}", { type: "module" });
      let done = false;
      const timer = setTimeout(function () {
        if (done) return;
        done = true;
        worker.terminate();
        fail("The program did not finish within 5 seconds.");
      }, 5000);
      worker.onmessage = function (event) {
        const data = event.data;
        if (data.tones) playToneEvents(data.tones);
        if (data.action === "step") {
          playInFlight = false;
          if (!activePlay) return;
          applyPlayFrame(data);
          if (data.status === 0) {
            playFrame = requestAnimationFrame(requestPlayStep);
          } else {
            activePlay = false;
            playStatus.textContent = "Stopped with status " + data.status;
            setStatus("stopped", "ok");
          }
          return;
        }
        if (["keydown", "keyup", "pointermove", "pointerdown", "pointerup"].includes(data.action)) {
          if (activeCanvas && data.pixels) applyPlayFrame(data);
          return;
        }
        if (data.action === "failure") {
          activePlay = false;
          playStatus.textContent = data.diagnostic;
          setStatus("failed", "error");
          return;
        }
        if (data.action === "keydown") return;
        if (done) return;
        done = true;
        clearTimeout(timer);
        if (!data.play) worker.terminate();
        if (!compileOnly && data.output) stdout.textContent = data.output;
        if (data.stderr) {
          stderr.textContent = data.stderr;
          stderr.hidden = false;
        }
        if (Array.isArray(data.diagnostics)) {
          renderDiagnostics(data.diagnostics);
        }
        if (data.code) {
          latestCode = data;
          renderCode();
          tabCode.disabled = false;
        }
        const canvasFrame = data.play || data.canvas;
        if (!compileOnly && canvasFrame) {
          applyPlayFrame(canvasFrame);
          playStatus.textContent = data.play ? data.play.hasUpdate ? "Playing · arrows or WASD" : "Canvas ready" : "One-time render";
          tabCanvas.hidden = false;
          showTab("canvas");
          if (data.play) playCanvas.focus({ preventScroll: true });
          if (data.play && data.play.hasUpdate && data.play.status === 0) {
            activeWorker = worker;
            activeCanvas = true;
            activePlay = true;
            playPaused = false;
            playPauseButton.hidden = false;
            playPauseButton.textContent = "Pause";
            lastPlayStepAt = 0;
            previousPlayTimestamp = 0;
            playFrame = requestAnimationFrame(requestPlayStep);
          } else if (data.play) {
            playPauseButton.hidden = true;
            activeWorker = worker;
            activeCanvas = true;
            activePlay = false;
            if (data.play.hasUpdate) playStatus.textContent = "Stopped with status " + data.play.status;
          }
        }
        if (data.diagnostic) {
          fail(data.diagnostic, compileOnly);
        } else {
          setStatus(data.play ? !data.play.hasUpdate ? "ready" : data.play.status === 0 ? "playing" : "stopped" : (data.canvas ? "rendered in " : compileOnly ? "compiled in " : "played in ") + Math.round(performance.now() - started) + " ms", "ok");
        }
      };
      worker.onerror = function () {
        if (activeWorker === worker) {
          activePlay = false;
          activeCanvas = false;
          playStatus.textContent = "The game worker stopped unexpectedly.";
          setStatus("failed", "error");
          return;
        }
        if (done) return;
        done = true;
        clearTimeout(timer);
        worker.terminate();
        fail("The playground worker failed to start.");
      };
      worker.postMessage({ source: source.value, stdin: activeInput.stdin, args: activeInput.args, title: activeInput.label || sample.label, portable: mode === "portable", compileOnly: compileOnly });
    }

    function run() {
      compile(false);
    }

    function compileOnly() {
      tabCode.disabled = false;
      showTab("code");
      compile(true);
    }

    const SKETCH_KEY = "mini.playground.sketches.v1";
    function readSketches() {
      try {
        const raw = localStorage.getItem(SKETCH_KEY);
        const parsed = raw ? JSON.parse(raw) : {};
        return parsed && typeof parsed === "object" ? parsed : {};
      } catch {
        return {};
      }
    }
    function writeSketches(sketches) {
      try { localStorage.setItem(SKETCH_KEY, JSON.stringify(sketches)); } catch {}
    }
    function refreshSketchOptions() {
      const existing = document.getElementById("sketches-group");
      if (existing) existing.remove();
      const sketches = readSketches();
      const ids = Object.keys(sketches);
      if (ids.length === 0) return;
      const group = document.createElement("optgroup");
      group.id = "sketches-group";
      group.label = "Saved sketches";
      ids.forEach(function (id) {
        const opt = document.createElement("option");
        opt.value = "sketch:" + id;
        opt.textContent = sketches[id].title || id;
        group.appendChild(opt);
      });
      select.appendChild(group);
    }
    refreshSketchOptions();

    formatButton.addEventListener("click", function () {
      const scrollTop = source.scrollTop;
      const selStart = source.selectionStart;
      const res = format_source(source.value, "playground.mini");
      if (res && res.ok && typeof res.output === "string") {
        source.value = res.output;
        source.setSelectionRange(Math.min(selStart, source.value.length), Math.min(selStart, source.value.length));
        source.scrollTop = scrollTop;
        updateSourceHighlight();
        setStatus("formatted", "ok");
      } else {
        setStatus("format failed (syntax error)", "error");
      }
    });

    saveSketchButton.addEventListener("click", function () {
      const name = prompt("Sketch name:", activeInput.label || "my-sketch");
      if (!name) return;
      const id = name.toLowerCase().replace(/[^a-z0-9_-]+/g, "-").replace(/^-+|-+$/g, "") || "sketch";
      const sketches = readSketches();
      sketches[id] = { title: name, source: source.value, stdin: activeInput.stdin, args: activeInput.args };
      writeSketches(sketches);
      refreshSketchOptions();
      select.value = "sketch:" + id;
      history.replaceState(null, "", "?sketch=" + encodeURIComponent(id));
      setStatus("saved sketch: " + name, "ok");
    });

    playPauseButton.addEventListener("click", function () {
      if (!activePlay) return;
      playPaused = !playPaused;
      playPauseButton.textContent = playPaused ? "Resume" : "Pause";
      if (playPaused) {
        if (playFrame) cancelAnimationFrame(playFrame);
        playFrame = 0;
        playStatus.textContent = "Paused";
        setStatus("paused", "ok");
      } else {
        previousPlayTimestamp = 0;
        playStatus.textContent = "Playing · arrows or WASD";
        setStatus("playing", "ok");
        playFrame = requestAnimationFrame(requestPlayStep);
      }
    });

    playMuteButton.addEventListener("click", function () {
      audioMuted = !audioMuted;
      playMuteButton.setAttribute("aria-pressed", String(audioMuted));
      playMuteButton.textContent = audioMuted ? "Unmute" : "Mute";
    });

    function showSample() {
      if (String(select.value).startsWith("sketch:")) {
        const id = String(select.value).slice(7);
        const sketches = readSketches();
        const sk = sketches[id];
        if (sk) {
          source.value = sk.source;
          activeInput = { stdin: sk.stdin || "", args: sk.args || [], label: sk.title || id };
          updateSourceHighlight();
          meta.textContent = "Local sketch: " + (sk.title || id);
          meta.hidden = false;
          history.replaceState(null, "", "?sketch=" + encodeURIComponent(id));
          run();
          return;
        }
      }
      const sample = samples[Number(select.value)];
      source.value = sample.source;
      activeInput = { stdin: sample.stdin, args: sample.args, label: sample.label };
      updateSourceHighlight();
      describeSample(sample);
      history.replaceState(null, "", "?sample=" + encodeURIComponent(sample.id));
      run();
    }

    shareButton.addEventListener("click", async function () {
      const payload = await encodeSharePayload({
        source: source.value,
        stdin: activeInput.stdin,
        args: activeInput.args,
        title: activeInput.label,
      });
      const url = new URL("#share=" + payload, location.origin + location.pathname).href;
      history.replaceState(null, "", "#share=" + payload);
      const original = shareButton.textContent;
      const done = function () {
        shareButton.textContent = "Copied";
        setTimeout(function () { shareButton.textContent = original; }, 1400);
      };
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(url).then(done, done);
      } else {
        done();
      }
    });

    select.addEventListener("change", function () {
      unlockAudio();
      showSample();
    });
    source.addEventListener("input", function () {
      stopPlay();
      updateSourceHighlight();
    });
    source.addEventListener("scroll", syncSourceHighlightScroll);
    resetButton.addEventListener("click", showSample);
    runButton.addEventListener("click", function () {
      unlockAudio();
      run();
    });
    document.getElementById("compile").addEventListener("click", compileOnly);
    tabOutput.addEventListener("click", function () { showTab("output"); });
    tabCanvas.addEventListener("click", function () {
      showTab("canvas");
      playCanvas.focus({ preventScroll: true });
    });
    tabCode.addEventListener("click", function () { showTab("code"); });
    playCanvas.addEventListener("keydown", function (event) {
      if (!activeCanvas || !activeWorker) return;
      unlockAudio();
      if (["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", " "].includes(event.key)) event.preventDefault();
      activeWorker.postMessage({ action: "keydown", key: event.key });
    });
    playCanvas.addEventListener("keyup", function (event) {
      if (!activeCanvas || !activeWorker) return;
      activeWorker.postMessage({ action: "keyup", key: event.key });
    });
    playCanvas.addEventListener("pointermove", function (event) {
      if (!activeCanvas || !activeWorker) return;
      const bounds = playCanvas.getBoundingClientRect();
      const x = Math.floor((event.clientX - bounds.left) * playCanvas.width / bounds.width);
      const y = Math.floor((event.clientY - bounds.top) * playCanvas.height / bounds.height);
      if (x >= 0 && x < playCanvas.width && y >= 0 && y < playCanvas.height) {
        activeWorker.postMessage({ action: "pointermove", x: x, y: y });
      }
    });
    playCanvas.addEventListener("pointerdown", function (event) {
      if (!activeCanvas || !activeWorker) return;
      unlockAudio();
      playCanvas.focus({ preventScroll: true });
      const point = playPoint(event);
      if (point) activeWorker.postMessage({ action: "pointerdown", x: point.x, y: point.y, button: event.button });
    });
    playCanvas.addEventListener("pointerup", function (event) {
      if (!activeCanvas || !activeWorker) return;
      const point = playPoint(event);
      if (point) activeWorker.postMessage({ action: "pointerup", x: point.x, y: point.y, button: event.button });
    });
    function playPoint(event) {
      const bounds = playCanvas.getBoundingClientRect();
      const x = Math.floor((event.clientX - bounds.left) * playCanvas.width / bounds.width);
      const y = Math.floor((event.clientY - bounds.top) * playCanvas.height / bounds.height);
      return x >= 0 && x < playCanvas.width && y >= 0 && y < playCanvas.height ? { x: x, y: y } : null;
    }
    function tabKey(event) {
      if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
      event.preventDefault();
      const tabs = [tabOutput, tabCanvas, tabCode].filter(function (tab) {
        return !tab.hidden && !tab.disabled;
      });
      const current = tabs.findIndex(function (tab) { return tab.getAttribute("aria-selected") === "true"; });
      const delta = event.key === "ArrowRight" ? 1 : -1;
      const next = tabs[(current + delta + tabs.length) % tabs.length];
      showTab(next === tabCanvas ? "canvas" : next === tabCode ? "code" : "output");
      next.focus();
    }
    tabOutput.addEventListener("keydown", tabKey);
    tabCanvas.addEventListener("keydown", tabKey);
    tabCode.addEventListener("keydown", tabKey);
    source.addEventListener("keydown", function (event) {
      if (event.key === "Tab") {
        event.preventDefault();
        const start = source.selectionStart;
        const end = source.selectionEnd;
        source.setRangeText("    ", start, end, "end");
        updateSourceHighlight();
      }
      if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
        event.preventDefault();
        run();
      }
    });

    async function loadInitialProgram() {
      const hash = location.hash || "";
      if (hash.startsWith("#share=")) {
        try {
          const decoded = await decodeSharePayload(hash.slice(7));
          source.value = decoded.source;
          activeInput = { stdin: decoded.stdin || "", args: decoded.args || [], label: decoded.title || "Shared snippet" };
          updateSourceHighlight();
          meta.textContent = (decoded.title ? decoded.title + " · " : "") + "Loaded from shared URL fragment";
          meta.hidden = false;
          run();
          return;
        } catch (err) {
          fail("Invalid share link: " + (err && err.message ? err.message : String(err)), false);
        }
      }
      const params = new URLSearchParams(location.search);
      const snippetId = params.get("snippet");
      if (snippetId) {
        try {
          const response = await fetch("./snippets.json?rev=${sourceCommit}");
          if (response.ok) {
            const manifest = await response.json();
            const entry = manifest[snippetId];
            if (entry && typeof entry.source === "string") {
              source.value = entry.source;
              activeInput = { stdin: entry.stdin || "", args: entry.args || [], label: entry.title || snippetId };
              updateSourceHighlight();
              meta.textContent = "Snippet: " + (entry.title || snippetId) + (entry.sourcePath ? " (" + entry.sourcePath + ")" : "");
              meta.hidden = false;
              run();
              return;
            }
          }
        } catch {
          // Fall through to sample loader
        }
      }
      const sketchId = params.get("sketch");
      if (sketchId) {
        const sketches = readSketches();
        if (sketches[sketchId]) {
          select.value = "sketch:" + sketchId;
          showSample();
          return;
        }
      }
      const requested = params.get("sample");
      const found = samples.findIndex(function (sample) { return sample.id === requested; });
      const initial = found >= 0 ? found : 0;
      select.value = String(initial);
      source.value = samples[initial].source;
      activeInput = { stdin: samples[initial].stdin, args: samples[initial].args, label: samples[initial].label };
      updateSourceHighlight();
      describeSample(samples[initial]);
      history.replaceState(null, "", "?sample=" + encodeURIComponent(samples[initial].id));
      run();
    }
    loadInitialProgram();
  </script>
</body>
</html>
`;
}

/// Render the catalog of runnable and planned samples, grouped by topic.
function renderSamplesIndex(): string {
    const sections = groupSamples(playgroundSamples).map(({ name, entries }) =>
        `<section class="section sample-index-group"><div class="section-head"><h2>${escapeHtml(name)}</h2></div><div class="docs">${entries.map(({ sample }) => {
            const planned = sample.status === "planned";
            const title = planned ? sample.label.replace(/\s*[—-]\s*planned$/i, "") : sample.label;
            let action = `<a href="../playground/?sample=${encodeURIComponent(sample.id)}">Open in playground &rarr;</a>`;
            if (planned) action = `<span class="badge">Planned</span>`;
            if (sample.status === "cli") {
                if (!sample.file || !existsSync(join(root, sample.file))) throw new Error(`${sample.id} needs a local source`);
                action = `<span class="badge">CLI only</span> <a href="${repo}/blob/${sourceCommit}/${escapeHtml(sample.file)}">View source &rarr;</a>`;
            }
            return `<article class="doc sample-index-card"><h3>${escapeHtml(title)}</h3><p>${escapeHtml(sample.note)}</p><footer>${action}</footer></article>`;
        }).join("")}</div></section>`
    ).join("");
    return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>mini — samples</title>
  <meta name="description" content="Mini samples grouped by topic.">
  <link rel="icon" href="../favicon.svg" type="image/svg+xml">
  <link rel="stylesheet" href="../style.css?rev=${sourceCommit}">
</head>
<body>
  <a class="skip" href="#main">Skip to content</a>
  <header class="site-header">${renderBrand("../")}<nav aria-label="Site"><a href="${escapeHtml(resolveMiniUri(resourceIndex, "mini://play", "samples/index.html"))}">Playground</a><a href="${escapeHtml(resolveMiniUri(resourceIndex, "mini://docs", "samples/index.html"))}">Docs</a><a href="${escapeHtml(resolveMiniUri(resourceIndex, "mini://module", "samples/index.html"))}">Modules</a><a href="../">Home</a></nav></header>
  <main id="main">
    <section class="section"><div class="section-head"><h1>Samples</h1><p>Browse examples by topic. Open browser-ready samples in the playground; CLI-only samples need local host access.</p></div></section>
    ${sections}
  </main>
  <footer class="site-footer"><p>${renderName("{{name}} is alpha software.")} <a href="${repo}/blob/main/LICENSE">Apache-2.0</a> licensed.</p>${renderSourceRevision()}</footer>
</body>
</html>`;
}

type RenderedFence = {
    readonly index: number;
    readonly lang: string;
    readonly snippet_id: string;
    readonly line: number;
    readonly code: string;
};

type MiniRenderedMarkdown = {
    readonly html: string;
    readonly headings: readonly { readonly level: number; readonly text: string; readonly slug: string; readonly line: number }[];
    readonly fences: readonly RenderedFence[];
};

type SnippetEntry = {
    readonly id: string;
    readonly title: string;
    readonly source: string;
    readonly sourcePath: string;
    readonly line: number;
    readonly runnable: boolean;
    readonly note: string;
    readonly stdin: string;
    readonly args: readonly string[];
};

type SearchEntry = {
    readonly kind: "doc" | "heading" | "module" | "symbol" | "sample";
    readonly title: string;
    readonly subtitle: string;
    readonly route: string;
    readonly keywords: string;
};

const snippetsManifest: Record<string, SnippetEntry> = {};
const docModuleMentions = new Map<string, Set<string>>();

/// Decode HTML entities inside an attribute extracted from Mini-rendered HTML.
function unescapeHtmlAttr(value: string): string {
    return value
        .replaceAll("&quot;", '"')
        .replaceAll("&gt;", ">")
        .replaceAll("&lt;", "<")
        .replaceAll("&amp;", "&");
}

/// Classify whether a Mini doc code fence is safe to run inline in the browser worker.
function classifyMiniFence(code: string): { readonly runnable: boolean; readonly note: string } {
    if (code.includes("...")) {
        return { runnable: false, note: "Illustrative snippet — open in Playground to complete" };
    }
    if (/import\s+"core\/(file|path|process)"/.test(code)) {
        return { runnable: false, note: "Requires local CLI host (file/path/process) — inspect in Playground" };
    }
    try {
        lexTokenize(code, "snippet.mini", false);
    } catch {
        return { runnable: false, note: "Syntax/rejection illustration — open in Playground to inspect diagnostic" };
    }
    return { runnable: true, note: "" };
}

/// Render one Markdown file via the deterministic Mini renderer dist/site-docs.js.
function renderMarkdownWithMini(doc: IndexedDoc, fromRoute: string): string {
    const tool = join(root, "dist", "site-docs.js");
    const fullPath = join(root, doc.source_path);
    const result = spawnSync(process.execPath, [tool, "render", fullPath], {
        cwd: root,
        encoding: "utf8",
        maxBuffer: 16 * 1024 * 1024,
    });
    if (result.error !== undefined) throw result.error;
    if (result.status !== 0) {
        throw new Error(`dist/site-docs.js render ${doc.source_path} failed: ${result.stderr.trim()}`);
    }
    const rendered = JSON.parse(result.stdout) as MiniRenderedMarkdown;

    // Rewrite every data-md-href link using our shared canonical resolver and track module crosslinks.
    let html = rendered.html.replace(
        /<a data-md-href="([^"]*)" href="[^"]*">/g,
        (_match, encodedTarget: string) => {
            const rawTarget = unescapeHtmlAttr(encodedTarget);
            if (rawTarget.startsWith("mini://module/") || rawTarget.startsWith("mini:/module/")) {
                const modKey = rawTarget.replace(/^mini:\/\/?module\//, "").split("#")[0] ?? "";
                if (modKey !== "") {
                    const set = docModuleMentions.get(modKey) ?? new Set<string>();
                    set.add(doc.slug);
                    docModuleMentions.set(modKey, set);
                }
            }
            const resolvedHref = resolveMarkdownHref(resourceIndex, rawTarget, doc.source_path, fromRoute, repo, sourceCommit);
            return `<a href="${escapeHtml(resolvedHref)}">`;
        },
    );

    // Replace fence placeholders with highlighted / playable code blocks.
    const playBase = relativeSiteUrl(fromRoute, "playground/index.html");
    for (const fence of rendered.fences) {
        const placeholder = `<!--MINI_FENCE_${fence.index}-->`;
        let replacement: string;
        if (fence.lang === "mini") {
            const snippetId = fence.snippet_id !== "" ? fence.snippet_id : `${doc.slug}-${fence.index + 1}`;
            const status = classifyMiniFence(fence.code);
            snippetsManifest[snippetId] = {
                id: snippetId,
                title: `${doc.title} (${snippetId})`,
                source: fence.code,
                sourcePath: doc.source_path,
                line: fence.line,
                runnable: status.runnable,
                note: status.note,
                stdin: "",
                args: [],
            };
            const highlighted = highlight(fence.code, lexTokenize);
            const openHref = fence.snippet_id !== ""
                ? `${playBase}?snippet=${encodeURIComponent(snippetId)}`
                : `${playBase}#share=${encodeShareRaw({ source: fence.code, title: doc.title })}`;
            const runBtn = status.runnable
                ? `<button type="button" class="fence-btn primary" data-action="run">&#9654; Run inline</button>`
                : `<span class="fence-note">${escapeHtml(status.note)}</span>`;
            replacement = `<div class="mini-fence" data-snippet-id="${escapeHtml(snippetId)}" data-source="${escapeHtml(fence.code).replaceAll('"', "&quot;")}">
  <div class="fence-bar">
    <span class="badge">mini</span>
    <div class="fence-actions">
      ${runBtn}
      <a class="fence-btn" href="${escapeHtml(openHref)}">Open in Playground</a>
      <button type="button" class="fence-btn" data-action="copy">Copy</button>
      <button type="button" class="fence-btn" data-action="share">Copy share link</button>
    </div>
  </div>
  <pre class="doc-code" data-lang="mini"><code>${highlighted}</code></pre>
  <pre class="fence-output" hidden></pre>
</div>`;
        } else {
            replacement = `<pre class="doc-code" data-lang="${escapeHtml(fence.lang || "text")}"><code>${escapeHtml(fence.code)}</code></pre>`;
        }
        html = html.replace(placeholder, () => replacement);
    }

    // Track doc prose references to libs/{core,util,extra}/*.mini for bidirectional module crosslinks.
    const rawMarkdown = readFileSync(fullPath, "utf8");
    for (const modPath of resourceIndex.moduleOrder) {
        if (rawMarkdown.includes(modPath)) {
            const set = docModuleMentions.get(modPath) ?? new Set<string>();
            set.add(doc.slug);
            docModuleMentions.set(modPath, set);
        }
    }

    return html;
}

/// Render one published documentation or brand Markdown page.
function renderDocPage(doc: IndexedDoc, sectionLabel = "Docs", sectionRoute = "docs/index.html"): string {
    const body = renderMarkdownWithMini(doc, doc.route);
    const tocItems = doc.headings
        .filter((heading) => heading.level === 2 || heading.level === 3)
        .map((heading) => `<li class="toc-depth-${heading.level}"><a href="#${escapeHtml(heading.slug)}">${escapeHtml(heading.text)}</a></li>`)
        .join("\n          ");
    const toc = tocItems === "" ? "" : `<aside class="doc-toc" aria-label="On this page"><h2>On this page</h2><ul>${tocItems}</ul></aside>`;
    const playUrl = relativeSiteUrl(doc.route, "playground/index.html");
    const docsUrl = relativeSiteUrl(doc.route, "docs/index.html");
    const modsUrl = relativeSiteUrl(doc.route, "modules/index.html");
    const samplesUrl = relativeSiteUrl(doc.route, "samples/index.html");
    const homeUrl = relativeSiteUrl(doc.route, "index.html");
    const styleUrl = relativeSiteUrl(doc.route, "style.css");
    const faviconUrl = relativeSiteUrl(doc.route, "favicon.svg");
    const playScriptUrl = relativeSiteUrl(doc.route, "docs-play.js");
    const workerUrl = relativeSiteUrl(doc.route, "playground/worker.js");
    const sectionHref = relativeSiteUrl(doc.route, sectionRoute);
    return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${escapeHtml(doc.title)} &mdash; mini docs</title>
  <link rel="icon" href="${escapeHtml(faviconUrl)}" type="image/svg+xml">
  <link rel="stylesheet" href="${escapeHtml(styleUrl)}?rev=${sourceCommit}">
</head>
<body>
  <a class="skip" href="#main">Skip to content</a>
  <header class="site-header">
    ${renderBrand(homeUrl)}
    <nav aria-label="Site">
      <a href="${escapeHtml(playUrl)}">Playground</a>
      <a href="${escapeHtml(docsUrl)}">Docs</a>
      <a href="${escapeHtml(modsUrl)}">Modules</a>
      <a href="${escapeHtml(samplesUrl)}">Samples</a>
      <a href="${escapeHtml(homeUrl)}">Home</a>
    </nav>
  </header>
  <main id="main">
    <div class="doc-layout">
      <article class="doc-article">
        <p class="doc-breadcrumb"><a href="${escapeHtml(sectionHref)}">${escapeHtml(sectionLabel)}</a> / <code>${escapeHtml(doc.source_path)}</code></p>
        ${body}
      </article>
      ${toc}
    </div>
  </main>
  <footer class="site-footer">
    <p>${renderName("{{name}} is alpha software.")} <a href="${repo}/blob/main/LICENSE">Apache-2.0</a> licensed.</p>
    ${renderSourceRevision()}
  </footer>
  <script type="module" src="${escapeHtml(playScriptUrl)}?rev=${sourceCommit}" data-playground-base="${escapeHtml(playUrl)}" data-worker-url="${escapeHtml(workerUrl)}?rev=${sourceCommit}"></script>
</body>
</html>`;
}

/// Curated documentation tracks and concise card summaries for /docs/index.html.
const docDescriptions: Readonly<Record<string, string>> = {
    "getting-started": "Install mini, scaffold a project with mini new, run, compile to C11, or build a zero-Node native CLI.",
    "beginners-guide": "Hands-on tutorial covering values, bindings, control flow, functions, collections, modules, and a mini project.",
    "why-mini": "Project goals, target audience, and foundational design tradeoffs.",
    "how-to": "Copy-pasteable recipes for mini.json projects, --gas budgets, C11 binaries, libminivm embedding, debugging, and LSP.",
    "evolving-language": "Step-by-step workflow for adding language features while preserving self-hosting.",
    "website-and-linkage": "Canonical mini:// URIs, offline link verification, Mini Markdown renderer, #share= URLs, and Playground.",
    "quick-reference": "One-page cheatsheet for mini syntax, strict operators, collection defaults, CLI flags, and mini:// URIs.",
    "language": "Normative language specification covering syntax, semantics, and accepted contracts.",
    "functions": "Standard library organization (libs/core, libs/util, libs/extra), #intrinsic rules, and mini doc.",
    "parameter-passing": "Accepted call-by-sharing contract enforced identically across JavaScript, C11, and MiniVM.",
    "tooling": "Complete CLI architecture (mini router, mini-run family, formatter, doc, help, native CLI, LSP) and tools/ inventory.",
    "compiler": "Self-hosted compiler pipeline, commands, flags, shared AST/MiniIR mid-end, and backends.",
    "ast": "Versioned MiniAST schema (0.2.0-alpha.1), node kinds, spans, and #intrinsic metadata.",
    "parser": "Pure syntactic per-file recursive-descent parser and /// doc-comment attachment rules.",
    "mir-and-bytecode": "Structured MiniIR, optimizer, MICO v2 binary format, debug line tables, and 5 peephole superinstructions.",
    "c-target-and-embedding": "C11 backend scope, memory ownership, demand-filtered MiniRT, and freestanding layers.",
    "portable-vm-and-embedding": "3-tier portable runners (mini-run, mini-run-ir, mini-run-vm) and multi-instance zero-global libminivm.",
    "runtime": "Host runtime requirements for Node.js, native C11 toolchains, and freestanding targets.",
    "benchmarks": "Measured C11 vs. V8, MiniVM superinstruction, native CLI startup, LSP, and bootstrap timings.",
    "bootstrap": "Dual JavaScript and native -O3 C11 4-way SHA-256 fixed-point verification.",
    "cases": "JSON test case schema, language/tooling fixtures, and verification conventions.",
    "releases": "Official release cycle, tarball/VSIX packaging, manifest format, and SHA256SUMS verification.",
    "versioning": "Independent grouped product version streams and tag conventions.",
    "self-containment": "Function/emitter self-containment rules and target fallback invariants.",
    "application-performance": "Paired 10-application JavaScript performance suite methodology and results.",
    "runtime-performance": "Low-level runtime micro-benchmark audit and representation analysis.",
};

const docTracks: readonly { readonly title: string; readonly subtitle: string; readonly slugs: readonly string[] }[] = [
    {
        title: "Start here",
        subtitle: "Install mini, run your first program, and learn the language step by step.",
        slugs: ["getting-started", "beginners-guide", "why-mini"],
    },
    {
        title: "How-to & workflows",
        subtitle: "Task-oriented recipes for projects, C11 builds, embedding, debugging, and extending mini.",
        slugs: ["how-to", "evolving-language", "website-and-linkage"],
    },
    {
        title: "Language & tooling reference",
        subtitle: "Quick cheatsheet, normative specification, standard library, and complete CLI/LSP guide.",
        slugs: ["quick-reference", "language", "functions", "parameter-passing", "tooling"],
    },
    {
        title: "Compiler, VM & embedding",
        subtitle: "Pipeline architecture, MiniIR, MiniCode v2 bytecode, freestanding C11, and multi-instance libminivm.",
        slugs: ["compiler", "ast", "parser", "mir-and-bytecode", "c-target-and-embedding", "portable-vm-and-embedding", "runtime"],
    },
    {
        title: "Benchmarks, verification & releases",
        subtitle: "Performance records, dual JS/C11 bootstrap fixed points, test cases, and release engineering.",
        slugs: ["benchmarks", "bootstrap", "cases", "releases", "versioning", "self-containment", "application-performance", "runtime-performance"],
    },
];

/// Render the documentation index page at dist/site/docs/index.html with curated tracks and static search.
function renderDocsIndex(): string {
    const renderedSlugs = new Set<string>();
    const renderCard = (slug: string): string => {
        const doc = resourceIndex.docs.get(slug);
        if (doc === undefined) return "";
        renderedSlugs.add(slug);
        const href = resolveMiniUri(resourceIndex, `mini://docs/${slug}`, "docs/index.html");
        const summary = docDescriptions[slug] ?? doc.source_path;
        return `<a class="doc" href="${escapeHtml(href)}"><h3>${escapeHtml(doc.title)}</h3><p>${escapeHtml(summary)}</p></a>`;
    };
    const trackSections = docTracks.map((track) => {
        const cards = track.slugs.map(renderCard).filter((c) => c !== "").join("\n        ");
        if (cards === "") return "";
        return `<section class="section">
      <div class="section-head">
        <h2>${escapeHtml(track.title)}</h2>
        <p>${escapeHtml(track.subtitle)}</p>
      </div>
      <div class="docs">
        ${cards}
      </div>
    </section>`;
    }).filter((s) => s !== "");

    const extraCards = resourceIndex.docOrder
        .filter((slug) => !renderedSlugs.has(slug))
        .map(renderCard)
        .filter((c) => c !== "");
    if (extraCards.length > 0) {
        trackSections.push(`<section class="section">
      <div class="section-head">
        <h2>Additional guides</h2>
        <p>More documentation pages from <code>docs/*.md</code>.</p>
      </div>
      <div class="docs">
        ${extraCards.join("\n        ")}
      </div>
    </section>`);
    }

    return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>mini &mdash; docs</title>
  <meta name="description" content="Mini language, compiler, runtime, embedding, and tooling documentation.">
  <link rel="icon" href="../favicon.svg" type="image/svg+xml">
  <link rel="stylesheet" href="../style.css?rev=${sourceCommit}">
</head>
<body>
  <a class="skip" href="#main">Skip to content</a>
  <header class="site-header">
    ${renderBrand("../")}
    <nav aria-label="Site">
      <a href="${escapeHtml(resolveMiniUri(resourceIndex, "mini://play", "docs/index.html"))}">Playground</a>
      <a href="${escapeHtml(resolveMiniUri(resourceIndex, "mini://module", "docs/index.html"))}">Modules</a>
      <a href="../samples/">Samples</a>
      <a href="../">Home</a>
    </nav>
  </header>
  <main id="main">
    <section class="section">
      <div class="section-head">
        <h1>Documentation</h1>
        <p>Guides, tutorials, how-to recipes, and compiler references built directly from <code>docs/*.md</code> with verified <code>mini://</code> links and playable snippets.</p>
      </div>
      <div class="site-search">
        <input id="site-search-input" type="search" placeholder="Search docs, modules, symbols, and samples…" aria-label="Search documentation" data-search-url="../search.json?rev=${sourceCommit}" data-root-prefix="../">
        <div id="site-search-results" class="search-results" hidden></div>
      </div>
    </section>
    ${trackSections.join("\n    ")}
  </main>
  <footer class="site-footer">
    <p>${renderName("{{name}} is alpha software.")} <a href="${repo}/blob/main/LICENSE">Apache-2.0</a> licensed.</p>
    ${renderSourceRevision()}
  </footer>
  <script type="module" src="../docs-play.js?rev=${sourceCommit}" data-playground-base="../playground/" data-worker-url="../playground/worker.js?rev=${sourceCommit}"></script>
</body>
</html>`;
}

/// Collect which runnable samples import each logical module path.
function collectSampleModuleUsage(): ReadonlyMap<string, readonly { readonly id: string; readonly label: string }[]> {
    const usage = new Map<string, { readonly id: string; readonly label: string }[]>();
    for (const entry of playgroundSamples) {
        if (entry.status !== undefined || entry.file === undefined) continue;
        const full = join(root, entry.file);
        if (!existsSync(full)) continue;
        const src = readFileSync(full, "utf8");
        const seen = new Set<string>();
        for (const match of src.matchAll(/^import\s+"([^"]+)";/gm)) {
            const spec = match[1];
            if (spec === undefined || seen.has(spec) || !resourceIndex.modules.has(spec)) continue;
            seen.add(spec);
            const list = usage.get(spec) ?? [];
            list.push({ id: entry.id, label: entry.label });
            usage.set(spec, list);
        }
    }
    return usage;
}

/// Render inline prose from /// doc lines, rewriting mini:// links relative to fromRoute.
function renderDocProse(lines: readonly string[], sourcePath: string, fromRoute: string): string {
    if (lines.length === 0) return "";
    const text = lines.join(" ");
    let out = "";
    let i = 0;
    while (i < text.length) {
        if (text[i] === "`") {
            const end = text.indexOf("`", i + 1);
            if (end > i + 1) {
                out += `<code>${escapeHtml(text.slice(i + 1, end))}</code>`;
                i = end + 1;
                continue;
            }
        }
        if (text[i] === "[") {
            const closeB = text.indexOf("]", i + 1);
            if (closeB > i && text[closeB + 1] === "(") {
                const closeP = text.indexOf(")", closeB + 2);
                if (closeP > closeB + 1) {
                    const label = text.slice(i + 1, closeB);
                    const rawTarget = text.slice(closeB + 2, closeP).trim();
                    const href = resolveMarkdownHref(resourceIndex, rawTarget, sourcePath, fromRoute, repo, sourceCommit);
                    out += `<a href="${escapeHtml(href)}">${escapeHtml(label)}</a>`;
                    i = closeP + 1;
                    continue;
                }
            }
        }
        out += escapeHtml(text[i] ?? "");
        i += 1;
    }
    return `<p>${out}</p>`;
}

/// Render one /modules/<group>/<name>.html API reference page from Stage 1 metadata.
function renderModulePage(
    mod: IndexedModule,
    sampleUsage: ReadonlyMap<string, readonly { readonly id: string; readonly label: string }[]>,
): string {
    const playUrl = relativeSiteUrl(mod.route, "playground/index.html");
    const docsUrl = relativeSiteUrl(mod.route, "docs/index.html");
    const modsUrl = relativeSiteUrl(mod.route, "modules/index.html");
    const samplesUrl = relativeSiteUrl(mod.route, "samples/index.html");
    const homeUrl = relativeSiteUrl(mod.route, "index.html");
    const styleUrl = relativeSiteUrl(mod.route, "style.css");
    const faviconUrl = relativeSiteUrl(mod.route, "favicon.svg");

    const depsHtml = mod.imports.length === 0
        ? ""
        : `<p><strong>Imports:</strong> ${mod.imports.map((dep) => {
            if (resourceIndex.modules.has(dep)) {
                const href = resolveMiniUri(resourceIndex, `mini://module/${dep}`, mod.route);
                return `<a href="${escapeHtml(href)}"><code>${escapeHtml(dep)}</code></a>`;
            }
            return `<code>${escapeHtml(dep)}</code>`;
        }).join(", ")}</p>`;

    const declCards = mod.declarations.map((decl) => {
        const badge = decl.intrinsic_kind === "hard"
            ? '<span class="badge badge-hard">hard #intrinsic · host required</span>'
            : decl.intrinsic_kind === "soft"
            ? '<span class="badge badge-soft">soft #intrinsic · pure Mini fallback</span>'
            : '<span class="badge">pure Mini</span>';
        const srcHref = repo !== "" ? `${repo}/blob/${sourceCommit}/${mod.source_path}#L${decl.line}` : "";
        const srcLink = srcHref !== "" ? `<a href="${escapeHtml(srcHref)}">L${decl.line}</a>` : `L${decl.line}`;
        const prose = renderDocProse(decl.doc, mod.source_path, mod.route);
        return `<section class="module-decl" id="${escapeHtml(decl.name)}">
          <div class="module-decl-head">
            <code>${highlight(decl.signature, lexTokenize)}</code>
            <div class="module-badges">${badge} ${srcLink}</div>
          </div>
          ${prose}
        </section>`;
    }).join("\n        ");

    const tocItems = mod.declarations
        .map((decl) => `<li><a href="#${escapeHtml(decl.name)}"><code>${escapeHtml(decl.name)}</code></a></li>`)
        .join("\n          ");

    const usedInSamples = sampleUsage.get(mod.logical_path) ?? [];
    const usedInDocs = [...(docModuleMentions.get(mod.logical_path) ?? [])].sort();
    const crosslinkParts: string[] = [];
    if (usedInSamples.length > 0) {
        crosslinkParts.push(
            `<h3>Samples</h3><ul>${usedInSamples.map((s) =>
                `<li><a href="${escapeHtml(resolveMiniUri(resourceIndex, `mini://play/${s.id}`, mod.route))}">${escapeHtml(s.label)}</a></li>`
            ).join("")}</ul>`,
        );
    }
    if (usedInDocs.length > 0) {
        crosslinkParts.push(
            `<h3>Documentation</h3><ul>${usedInDocs.map((slug) => {
                const d = resourceIndex.docs.get(slug);
                const href = resolveMiniUri(resourceIndex, `mini://docs/${slug}`, mod.route);
                return `<li><a href="${escapeHtml(href)}">${escapeHtml(d?.title ?? slug)}</a></li>`;
            }).join("")}</ul>`,
        );
    }
    const crosslinksHtml = crosslinkParts.length === 0
        ? ""
        : `<section id="used-in"><h2>Used in Samples &amp; Docs</h2>${crosslinkParts.join("\n")}</section>`;

    return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${escapeHtml(mod.logical_path)} &mdash; mini modules</title>
  <link rel="icon" href="${escapeHtml(faviconUrl)}" type="image/svg+xml">
  <link rel="stylesheet" href="${escapeHtml(styleUrl)}?rev=${sourceCommit}">
</head>
<body>
  <a class="skip" href="#main">Skip to content</a>
  <header class="site-header">
    ${renderBrand(homeUrl)}
    <nav aria-label="Site">
      <a href="${escapeHtml(playUrl)}">Playground</a>
      <a href="${escapeHtml(docsUrl)}">Docs</a>
      <a href="${escapeHtml(modsUrl)}">Modules</a>
      <a href="${escapeHtml(samplesUrl)}">Samples</a>
      <a href="${escapeHtml(homeUrl)}">Home</a>
    </nav>
  </header>
  <main id="main">
    <div class="doc-layout">
      <article class="doc-article">
        <p class="doc-breadcrumb"><a href="${escapeHtml(modsUrl)}">Modules</a> / <code>${escapeHtml(mod.logical_path)}</code></p>
        <h1><code>${escapeHtml(mod.logical_path)}</code></h1>
        ${renderDocProse(mod.doc, mod.source_path, mod.route)}
        <pre class="doc-code" data-lang="mini"><code>${highlight(`${mod.logical_path.split("/").pop() || "mod"} := import "${mod.logical_path}";`, lexTokenize)}</code></pre>
        ${depsHtml}
        <h2 id="declarations">Declarations (${mod.declarations.length})</h2>
        ${declCards}
        ${crosslinksHtml}
      </article>
      <aside class="doc-toc" aria-label="Symbols"><h2>Symbols</h2><ul>${tocItems}</ul></aside>
    </div>
  </main>
  <footer class="site-footer">
    <p>${renderName("{{name}} is alpha software.")} <a href="${repo}/blob/main/LICENSE">Apache-2.0</a> licensed.</p>
    ${renderSourceRevision()}
  </footer>
</body>
</html>`;
}

/// Render /modules/index.html grouped by logical library namespace (core, util, extra).
function renderModulesIndex(): string {
    const groups = ["core", "util", "extra"];
    const sections = groups.map((group) => {
        const mods = resourceIndex.moduleOrder
            .map((key) => resourceIndex.modules.get(key))
            .filter((m): m is IndexedModule => m !== undefined && m.group === group);
        if (mods.length === 0) return "";
        const cards = mods.map((mod) => {
            const href = resolveMiniUri(resourceIndex, `mini://module/${mod.logical_path}`, "modules/index.html");
            const summary = mod.doc[0] ?? `${mod.declarations.length} declarations`;
            return `<a class="doc" href="${escapeHtml(href)}"><h3><code>${escapeHtml(mod.logical_path)}</code></h3><p>${escapeHtml(summary)}</p></a>`;
        }).join("\n        ");
        return `<section class="section"><div class="section-head"><h2>${escapeHtml(group)}/</h2></div><div class="docs">${cards}</div></section>`;
    }).join("\n    ");
    return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>mini &mdash; modules</title>
  <meta name="description" content="Mini core, util, and extra module API reference generated from compiler AST metadata.">
  <link rel="icon" href="../favicon.svg" type="image/svg+xml">
  <link rel="stylesheet" href="../style.css?rev=${sourceCommit}">
</head>
<body>
  <a class="skip" href="#main">Skip to content</a>
  <header class="site-header">
    ${renderBrand("../")}
    <nav aria-label="Site">
      <a href="${escapeHtml(resolveMiniUri(resourceIndex, "mini://play", "modules/index.html"))}">Playground</a>
      <a href="${escapeHtml(resolveMiniUri(resourceIndex, "mini://docs", "modules/index.html"))}">Docs</a>
      <a href="../samples/">Samples</a>
      <a href="../">Home</a>
    </nav>
  </header>
  <main id="main">
    <section class="section">
      <div class="section-head">
        <h1>Module Reference</h1>
        <p>Public modules indexed by logical import path from Stage 1 compiler AST and <code>DeclIndex</code> metadata.</p>
      </div>
      <div class="site-search">
        <input id="site-search-input" type="search" placeholder="Search docs, modules, symbols, and samples…" aria-label="Search modules" data-search-url="../search.json?rev=${sourceCommit}" data-root-prefix="../">
        <div id="site-search-results" class="search-results" hidden></div>
      </div>
    </section>
    ${sections}
  </main>
  <footer class="site-footer">
    <p>${renderName("{{name}} is alpha software.")} <a href="${repo}/blob/main/LICENSE">Apache-2.0</a> licensed.</p>
    ${renderSourceRevision()}
  </footer>
  <script type="module" src="../docs-play.js?rev=${sourceCommit}" data-playground-base="../playground/" data-worker-url="../playground/worker.js?rev=${sourceCommit}"></script>
</body>
</html>`;
}

/// Build static search.json covering docs, headings, modules, symbols, and samples.
function buildSearchIndex(): readonly SearchEntry[] {
    const entries: SearchEntry[] = [];
    for (const slug of resourceIndex.docOrder) {
        const doc = resourceIndex.docs.get(slug);
        if (doc === undefined) continue;
        entries.push({
            kind: "doc",
            title: doc.title,
            subtitle: doc.source_path,
            route: doc.route,
            keywords: `${slug} ${doc.source_path}`,
        });
        for (const h of doc.headings) {
            if (h.level === 2 || h.level === 3) {
                entries.push({
                    kind: "heading",
                    title: h.text,
                    subtitle: doc.title,
                    route: `${doc.route}#${h.slug}`,
                    keywords: `${slug} ${h.slug}`,
                });
            }
        }
    }
    for (const modPath of resourceIndex.moduleOrder) {
        const mod = resourceIndex.modules.get(modPath);
        if (mod === undefined) continue;
        entries.push({
            kind: "module",
            title: mod.logical_path,
            subtitle: mod.doc[0] ?? mod.source_path,
            route: mod.route,
            keywords: `${mod.group} ${mod.source_path}`,
        });
        for (const decl of mod.declarations) {
            entries.push({
                kind: "symbol",
                title: decl.name,
                subtitle: `${mod.logical_path} · ${decl.signature}`,
                route: `${mod.route}#${decl.name}`,
                keywords: `${mod.logical_path} ${decl.intrinsic_kind} ${decl.doc.join(" ")}`,
            });
        }
    }
    for (const id of resourceIndex.sampleOrder) {
        const sample = resourceIndex.samples.get(id);
        if (sample === undefined || sample.status !== "") continue;
        entries.push({
            kind: "sample",
            title: sample.label,
            subtitle: sample.group,
            route: sample.route,
            keywords: `${sample.id} ${sample.group} ${sample.file}`,
        });
    }
    return entries;
}

/// Build every site asset and print the written page.
function main(): void {
    const hero = loadSample(heroSample);
    const cards = samples.map(loadSample);
    rmSync(output, { recursive: true, force: true });
    mkdirSync(output, { recursive: true });
    writeFileSync(join(output, "index.html"), renderPage(hero, cards));
    writeFileSync(join(output, "build.json"), JSON.stringify({ commit: sourceCommit, shortCommit }) + "\n");
    writeFileSync(join(output, "style.css"), readFileSync(join(root, "site", "style.css")));
    cpSync(join(root, "site", "highlight.js"), join(output, "highlight.js"));
    cpSync(join(root, "site", "share.js"), join(output, "share.js"));
    cpSync(join(root, "site", "docs-play.js"), join(output, "docs-play.js"));
    cpSync(join(root, "brand", "mini-favicon.svg"), join(output, "favicon.svg"));

    // Docs portal
    const docsOutput = join(output, "docs");
    mkdirSync(docsOutput, { recursive: true });
    writeFileSync(join(docsOutput, "index.html"), renderDocsIndex());
    for (const slug of resourceIndex.docOrder) {
        const doc = resourceIndex.docs.get(slug);
        if (doc !== undefined) {
            writeFileSync(join(docsOutput, `${slug}.html`), renderDocPage(doc));
        }
    }

    // Brand docs and static assets
    const brandOutput = join(output, "brand");
    mkdirSync(brandOutput, { recursive: true });
    for (const slug of resourceIndex.brandOrder) {
        const bdoc = resourceIndex.brandDocs.get(slug);
        if (bdoc !== undefined) {
            writeFileSync(join(brandOutput, `${slug}.html`), renderDocPage(bdoc, "Brand", "brand/README.html"));
        }
    }
    for (const asset of resourceIndex.brandAssets.values()) {
        cpSync(join(root, asset.source_path), join(brandOutput, asset.name));
    }

    // Modules API reference (after docs so bidirectional doc crosslinks are populated)
    const sampleUsage = collectSampleModuleUsage();
    const modulesOutput = join(output, "modules");
    mkdirSync(modulesOutput, { recursive: true });
    writeFileSync(join(modulesOutput, "index.html"), renderModulesIndex());
    for (const modPath of resourceIndex.moduleOrder) {
        const mod = resourceIndex.modules.get(modPath);
        if (mod !== undefined) {
            const target = join(output, mod.route);
            mkdirSync(dirname(target), { recursive: true });
            writeFileSync(target, renderModulePage(mod, sampleUsage));
        }
    }

    // Static search index
    writeFileSync(join(output, "search.json"), JSON.stringify(buildSearchIndex()) + "\n");

    // Playground & snippets manifest
    const playground = join(output, "playground");
    mkdirSync(playground, { recursive: true });
    writeFileSync(join(playground, "compiler.js"), buildBrowserCompiler());
    writeFileSync(join(playground, "format.js"), buildBrowserFormatter());
    writeFileSync(join(playground, "vm.js"), buildBrowserVm());
    writeFileSync(join(playground, "imports.js"), buildBrowserImports());
    writeFileSync(join(playground, "snippets.json"), JSON.stringify(snippetsManifest) + "\n");
    writeFileSync(join(playground, "index.html"), renderPlayground(loadPlaygroundSamples()));

    const graphicalIndex = join(output, "samples");
    mkdirSync(graphicalIndex, { recursive: true });
    writeFileSync(join(graphicalIndex, "index.html"), renderSamplesIndex());
    cpSync(join(root, "site", "playground", "shim.js"), join(playground, "shim.js"));
    writeFileSync(join(playground, "worker.js"), buildBrowserWorker());
    cpSync(join(root, "site", "playground", "playground.css"), join(playground, "playground.css"));
    process.stdout.write(`wrote ${join(output, "index.html")}\n`);
}

try {
    main();
} catch (error) {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exit(1);
}
