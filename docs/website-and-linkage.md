# Website, Canonical `mini://` Linkage, and Online Playground

Mini's static website ([`site/build.ts`](../site/build.ts)) publishes the documentation portal, generated library API reference (`/modules/`), sample gallery, and interactive browser Playground with zero third-party build or runtime dependencies.

---

## 1. Canonical `mini://resPath#subPath` Linkage

Internal links across `docs/*.md`, `///` library doc comments, LSP hover tooltips, and the website use one canonical URI scheme parsed and resolved by [`libs/mini/tools/links.mini`](../libs/mini/tools/links.mini) (CLI driver [`tools/dev/site-docs.mini`](../tools/dev/site-docs.mini)) and mirrored by [`site/mini-uri.ts`](../site/mini-uri.ts).

Both `mini://resPath#subPath` (canonical) and `mini:/resPath#subPath` (shorthand) are accepted. Path traversal (`..`, `.`, `%2e`), duplicate `#` fragments, empty fragments, and trailing slashes are rejected.

### Supported Namespaces

| URI Form | Target | Example |
|---|---|---|
| `mini://docs` | Documentation index (`/docs/`) | `mini://docs` |
| `mini://docs/<slug>[#<heading>]` | Any `docs/<slug>.md` page and GitHub-compatible heading slug | `mini://docs/language#accepted-form-intrinsic-declarations` |
| `mini://module` | Public standard library module index (`/modules/`) | `mini://module` |
| `mini://module/<group>/<name>[#<symbol>]` | Public `core/`, `util/`, or `extra/` module and exported function | `mini://module/core/list#list_join` |
| `mini://play` | Online Playground root | `mini://play` |
| `mini://play/<sample-id>` | Catalog sample loaded in Playground | `mini://play/fibonacci` |
| `mini://play/snippet/<snippet-id>` | Explicit named code fence (` ```mini snippet=<id> `) | `mini://play/snippet/hello-world` |
| `mini://play/share/<payload>` | Stateless `#share=` encoded snippet | `mini://play/share/v1r....` |
| `mini://tool/<name>` | CLI tool documentation anchor (`check`, `format`, `fmt`, `doc`, `docs`, `help`, `lsp`, `compile`, `run`, `test`, `verify`, `bench`, `release`) | `mini://tool/format` |
| `mini://brand/<asset>` | Published site brand asset | `mini://brand/logo.svg` |
| `mini://repo/<path>` | Repository file link | `mini://repo/LICENSE` |

### Offline Verification and Editor Hover Integration
- **`./bin/mini check`** ([`libs/mini/tools/check.mini`](../libs/mini/tools/check.mini)) validates every `mini://` link in `docs/*.md` and `///` doc comments across `libs/` offline, failing on unknown pages, missing headings, missing symbols, or invalid syntax.
- **LSP Hover** ([`libs/mini/tools/lang-server.mini`](../libs/mini/tools/lang-server.mini)) rewrites `mini://` links inside `///` documentation comments directly into clickable workspace `file://...#L<line>` URIs.
- **Relative Deployment Roots:** `site/build.ts` emits strictly relative POSIX URLs (`./`, `../`), verified by [`test/site-links.test.ts`](../test/site-links.test.ts) under both `/` and `/Mini/` deployment prefixes.

---

## 2. Deterministic Mini Markdown Renderer & `/modules/` Reference

- **Renderer ([`libs/mini/tools/docs.mini`](../libs/mini/tools/docs.mini)):** Pure-Mini controlled Markdown-to-HTML renderer invoked via `node dist/site-docs.js render` with deterministic heading slug generation, syntax-highlighted Mini code blocks, tables, lists, callouts, and resolved `mini://` anchors.
- **Module API Reference (`/modules/`):** Generated from `./bin/mini compile --export-docs` (compiler-owned AST + `///` doc-comment metadata):
  - Covers public `core/`, `util/`, and `extra/` modules only (compiler and tool internals stay excluded from browser imports).
  - Displays function signatures, `#intrinsic` badges (hard vs. soft), doc comments, and bidirectional **"Used in Samples & Docs"** crosslinks.
- **Playable Doc Snippets ([`site/docs-play.js`](../site/docs-play.js)):** Every ` ```mini ` code block in `/docs/` and `/modules/` gets inline **Run** (in-browser worker), **Open in Playground** (`?snippet=` or `#share=`), **Copy**, and **Copy share link** controls.

---

## 3. Stateless `#share=<payload>` Codec

Implemented in [`site/share.js`](../site/share.js) (zero backend storage required):
- Encodes `{ source, stdin, args, title }` JSON into URL-safe base64url fragments:
  - `v1r.<base64url>` — raw UTF-8 payload (small snippets).
  - `v1z.<base64url>` — `deflate-raw` compressed payload via standard browser `CompressionStream` / `DecompressionStream` (larger programs).
- Round-trip tested in [`test/site-links.test.ts`](../test/site-links.test.ts).

---

## 4. Online Playground

The browser Playground compiles and executes Mini entirely client-side inside a Web Worker ([`site/playground/worker.js`](../site/playground/worker.js)) using the real self-hosted compiler (`playground/compiler.js`) and formatter (`playground/format.js`) over an in-memory virtual filesystem (`modules_load(entry, vfs, { read_disk: false })`).

### Features
- **Structured Multi-Diagnostics:** Displays all lexer, parser, module, and semantic errors/warnings with severity badges (`error` / `warning`), `file:line:column` locations, and click-to-jump editor navigation.
- **In-Browser Formatter (`Format`):** Calls `format_source` directly from `playground/format.js`, preserving cursor position and scroll offset.
- **Live Output Inspector (`Inspect` tab):** Inspect every compiler representation of the active program live:
  - **JS Program** (user code only)
  - **JS Full** (runtime + program)
  - **JS Reference** (`--reference` pure-Mini fallback)
  - **C11 (`.c` + `.h`)** (full generated C11 header + source)
  - **MiniIR** (optimized structured ANF intermediate representation)
  - **MiniIR (Pre-Opt)** (unoptimized MiniIR before `opt.mini` folding/DCE)
  - **MiniCode** (human-readable MiniCode v2 stack bytecode disassembly with an interactive **Live Stepper** powered by `playground/vm.js` — click-to-toggle breakpoints on instruction rows, synced `.mini` source-line highlighting via `.mico` v2 debug line tables, Step, Step 10, Run/Pause, Reset, Gas Limit input, live PC highlight, operand stack, locals, call-depth panel, and a **Download `.mico`** button showing exact byte size)
- **Local Sketches & Sharing:** Save named sketches to `localStorage` (`?sketch=<id>`), load catalog samples (`?sample=<id>`) or doc snippets (`?snippet=<id>`), and export stateless `#share=` URLs.
- **Interactive Play Canvas & Audio:** Supports `extra/canvas` (`canvas_draw` stills and `canvas_play` interactive 60 FPS loops with keyboard/pointer events), `extra/audio` Web Audio tone playback, live `W × H` resolution badge, **Pause / Resume**, **Mute / Unmute**, and clean per-run stdin/state reset.

### Building and Verifying the Site Locally

```text
# Build into dist/site/
node site/build.ts

# Run site link, codec, catalog, and dual-root (/ and /Mini/) tests
node --test test/site-links.test.ts test/site-groups.test.ts test/browser-proof.test.ts
```
