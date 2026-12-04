# Tooling guide and architecture

Status: all developer CLI tools are implemented in mini and ship identically in
both JavaScript (`dist/*.js`) and zero-Node native C11 bundles
(`mini build --native`).

Mini's tooling follows a **`cargo`/`rustup`-style layered architecture**:
1. **Top-level router & environment discovery (`mini`):** Discovers `mini.json`,
   standard library roots (`libs/`, `MINI_STDLIB_DIR`, `--stdlib`, `<exec_dir>/../libs`),
   named `--pkg` packages, native vs. Node execution mode, and component
   versions, then forwards subcommands cleanly.
2. **Unified 3-tier execution family (`mini-run`, `mini-run-ir`, `mini-run-vm`):**
   Consistent execution commands with `--gas N` budgets and zero legacy
   temp-file JS wrappers.
3. **Single-purpose user developer tools (`tools/`):** `compile`, `check-source`,
   `format`, `new`, `repl`, `doc`, `help`, and `lang-server`.
4. **C11 embedding entry point (`embed/`) & repo-maintainer scripts (`tools/dev/`):**
   Cleanly separated from end-user CLI tools so repo plumbing (`check-repo`,
   `site-docs`, `bootstrap`, `build`, `verify`, `bench`, `release`, `ci`) never
   clashes with end-user commands (`check`, `doc`, `help`).

---

## Complete tool inventory

### 1. User developer toolchain (`tools/`)

Every file directly under `tools/` is a single-purpose user-facing entry point
(plus [`tools/mini-tools.json`](../tools/mini-tools.json)). All 12 ship in
`mini build --native`:

| Source | Command / Aliases | Implementation library | Role & why it exists separately |
|---|---|---|---|
| [`tools/mini.mini`](../tools/mini.mini) | `mini` (router) | [`libs/mini/mini.mini`](../libs/mini/mini.mini) | Top-level CLI router, version/project discovery, and native vs. Node dispatch. |
| [`tools/compiler.mini`](../tools/compiler.mini) | `mini compile`, `mini-compile`, `minic` | `libs/mini/compiler/*` | Self-hosted compiler (`--target js\|c`, `--library`, `--export-fn`, `--dump-*`, `--export-docs`). |
| [`tools/mini-run.mini`](../tools/mini-run.mini) | `mini run`, `mini-run` | [`libs/mini/vm/vm.mini`](../libs/mini/vm/vm.mini) + [`host-std.mini`](../libs/mini/vm/host-std.mini) | **Tier 1** hosted runner: compiles `.mini` → `.mico` in-process and runs on `MiniVM` with full `MiniSTD` (`file_*`, `path_*`, `process_*`) and `--gas N`. |
| [`tools/mini-run-ir.mini`](../tools/mini-run-ir.mini) | `mini run --ir`, `mini-run-ir` | [`libs/mini/compiler/mir.mini`](../libs/mini/compiler/mir.mini) + [`vm.mini`](../libs/mini/vm/vm.mini) | **Tier 2** freestanding `MiniRT`-only runner executing `.mir.json` from stdin. |
| [`tools/mini-run-vm.mini`](../tools/mini-run-vm.mini) | `mini run --vm`, `mini-run-vm` | [`libs/mini/vm/bytecode.mini`](../libs/mini/vm/bytecode.mini) + [`vm.mini`](../libs/mini/vm/vm.mini) | **Tier 3** freestanding `MiniRT`-only bytecode VM executing `.mico` from stdin (also bundled into the browser Playground stepper). |
| [`tools/check-source.mini`](../tools/check-source.mini) | `mini check SRC`, `mini-check SRC` | `libs/mini/compiler/*` | Fast end-user single-file / stdin / `mini.json` checker (zero repo/git/TypeScript dependencies). |
| [`tools/format.mini`](../tools/format.mini) | `mini fmt`, `mini-format` | [`libs/mini/format.mini`](../libs/mini/format.mini) | Configurable formatter (`--write`, `--check`, directories, `mini.json`, stdin `-`). |
| [`tools/new.mini`](../tools/new.mini) | `mini new NAME` | [`libs/mini/project/config.mini`](../libs/mini/project/config.mini) | Scaffolds standalone `mini.json` projects (`src/main.mini`, `test/main.test.mini`). |
| [`tools/repl.mini`](../tools/repl.mini) | `mini repl [--gas N]` | `libs/mini/compiler/*` | Interactive `MiniVM` REPL with persistent bindings/functions, `:ir`, `:code`, `:gas`, `:reset`. |
| [`tools/doc.mini`](../tools/doc.mini) | `mini doc`, `mini-document` | [`libs/mini/doc.mini`](../libs/mini/doc.mini) | Deterministic plain-text & `--json` reference generator from `///` comments. |
| [`tools/help.mini`](../tools/help.mini) | `mini help`, `mini-help` | [`libs/mini/doc.mini`](../libs/mini/doc.mini) | Offline topic lookup over CLI commands, `docs/*.md` guides/sections, and stdlib symbols. |
| [`tools/lang-server.mini`](../tools/lang-server.mini) | `mini lsp`, `mini-lang-server` | [`libs/mini/lang-server.mini`](../libs/mini/lang-server.mini) | Multi-file LSP 3.17 server over stdio (hover, go-to-def, `documentSymbol`, `references`, formatting). |

### 2. C11 embedding surface (`embed/`)

| Source | Role |
|---|---|
| [`embed/libminivm.mini`](../embed/libminivm.mini) | Freestanding multi-instance C11 `--library` entry point exporting `vm_api_*` functions. |
| [`embed/minivm.h`](../embed/minivm.h) | Single-header zero-global C11 embedding facade (`mini_vm_init`, `mini_vm_register`, `mini_vm_load_mico`, `mini_vm_call`, `mini_vm_step`, `mini_vm_reset`, `mini_vm_destroy`). |

### 3. Repository maintainer, CI & website plumbing (`tools/dev/`)

Scripts under `tools/dev/` maintain, verify, benchmark, package, and publish the
Mini repository itself (distinct from end-user developer tools):

| Source | Command / Invoker | Implementation library | Role |
|---|---|---|---|
| [`tools/dev/bootstrap.mini`](../tools/dev/bootstrap.mini) | `./bin/bootstrap` | [`libs/mini/bootstrap.mini`](../libs/mini/bootstrap.mini) | Zero-setup bootstrapper: compiles `tools/compiler.mini` → `dist/compile.js`, then builds manifest tools and `bin/` launchers. |
| [`tools/dev/build.mini`](../tools/dev/build.mini) | `mini build [--check \| --native]` | [`libs/mini/build.mini`](../libs/mini/build.mini) | Regenerates or verifies `mini-tools.json` JS artifacts, or compiles the zero-Node C11 native CLI bundle. |
| [`tools/dev/check-repo.mini`](../tools/dev/check-repo.mini) | `mini check [--docs]` (in repo) | [`libs/mini/check.mini`](../libs/mini/check.mini) | Repo-wide check: `tsc`, `build --check`, seed match, versions, cases, docs, `mini://` links, portable paths, and bootstrap fixed point. |
| [`tools/dev/site-docs.mini`](../tools/dev/site-docs.mini) | `node dist/site-docs.js ...` | [`libs/mini/links.mini`](../libs/mini/links.mini) + [`docs.mini`](../libs/mini/docs.mini) | Website & link-checker plumbing (`index`, `resolve`, `check-links`, `render`) consumed by [`site/build.ts`](../site/build.ts). |
| [`tools/dev/test.mini`](../tools/dev/test.mini) | `mini test [--unit]`, `mini-test` | [`libs/mini/test.mini`](../libs/mini/test.mini) | Runs language/tooling JSON cases and `--unit` tests (delegates parallel execution to `test-pool.ts`). |
| [`tools/dev/verify.mini`](../tools/dev/verify.mini) | `mini verify`, `mini-verify` | [`libs/mini/verify.mini`](../libs/mini/verify.mini) | 4-generation JS bootstrap fixed-point and case verifier. |
| [`tools/dev/bench.mini`](../tools/dev/bench.mini) | `mini bench`, `mini-bench` | [`libs/mini/bench.mini`](../libs/mini/bench.mini) | Case-based timing benchmark harness. |
| [`tools/dev/release.mini`](../tools/dev/release.mini) | `mini release`, `mini-release` | [`libs/mini/release.mini`](../libs/mini/release.mini) | Packages clean committed revisions into tarballs, VSIX, `RELEASE.json`, release notes, and `SHA256SUMS`. |
| [`tools/dev/ci.mini`](../tools/dev/ci.mini) | `shell: node dist/ci.js {0}` | [`libs/mini/ci.mini`](../libs/mini/ci.mini) | GitHub Actions workflow task runner (`install`, `check`, `test`, `bench`, `package`, `publish`). |
| [`tools/dev/test-pool.ts`](../tools/dev/test-pool.ts) | Spawned by `dist/test.js` | Node TypeScript | Non-blocking parallel worker pool with bounded heavy-release concurrency (`maxHeavy`). |
| [`tools/dev/c-bootstrap.ts`](../tools/dev/c-bootstrap.ts) | `node tools/dev/c-bootstrap.ts` | Node TypeScript | 4-way cross-compiler C11 `-O3` fixed-point verifier (`JS→JS == JS→C == C→JS == C→C`). |

---

## Command contracts

### mini check SOURCE.mini

Status: implemented with the check and cli streams. Repository checking remains
`mini check` and `mini check --docs` and is a generated mini tool
([tools/dev/check-repo.mini](../tools/dev/check-repo.mini)). Source checking uses `mini check
SOURCE.mini`; `mini check -` reads standard input. `mini-check` accepts the same
forms. Source checking is a generated mini tool
([tools/check-source.mini](../tools/check-source.mini)) composed with compiler
the compiler source through `import`; `--docs` skips strict TypeScript checking.

On success, source checking prints nothing and exits 0. On a mini source failure,
it prints one compiler diagnostic on standard error and exits 1. The diagnostic
is the compiler's first error and must agree with `mini compile`. A file argument
uses the path as given; standard input uses the display name `<stdin>`. A missing
file or invalid argument is a command error, not a source diagnostic. Checking
never writes a `.mini.js` file.

The checker accepts exactly one source argument and rejects `--docs` combined
with a source. Empty input is valid. CRLF and tabs follow the compiler's input
behavior. Diagnostics, offsets, and ranges use the
[analysis contract](compiler.md#analysis-interface).

Configurable function-size and documentation warnings are supported on
`mini check`, `mini compile`, and `mini-lang-server` (precedence: CLI flags >
`mini.json` `"lint"` > tool defaults):

- `--max-fn-lines N` / `--max-fn-lines=N` — warn when a function exceeds `N` lines (`0` disables; default `100` in `mini check` and LSP, `0` in `mini compile`).
- `--max-fn-symbols N` / `--max-fn-symbols=N` — warn when a function exceeds `N` lexical tokens (`0` disables; default `500` in `mini check` and LSP, `0` in `mini compile`).
- `--warn-undocumented` — warn when a function has no `///` doc comment.
- `--warn-all` — apply function lint warnings across imported modules as well as the entry file.
- `--no-warn` — suppress all warnings.
- `--deny-warnings` — exit 1 if any warning is emitted.

In `mini.json`, set project-wide defaults under `"lint"`:

```json
{
  "lint": {
    "max_fn_lines": 100,
    "max_fn_symbols": 500,
    "undocumented": false,
    "all_modules": false
  }
}
```

### mini-format / mini fmt

Status: implemented with the format and cli streams. The standalone command is
`mini-format`; the dispatcher form is `mini fmt`. The command is a generated
mini tool ([tools/format.mini](../tools/format.mini)) composed with compiler
the compiler source through `import`; the language server runs as a generated
mini tool.

Its job is consistent indentation, spacing, import layout, and line breaks for accepted mini
syntax. Preserve program meaning, literal values, evaluation order, and `//`
and `///` comment text (including both header and footer module documentation). Reformatting already formatted source produces identical
bytes. By default the formatter wraps at 100 columns with 4-space indentation, prints long calls vertically with
one argument per line, preserves calls intentionally split across source
lines while normalizing their indentation, and sorts contiguous top-level import blocks (`libs/*`, then absolute, then relative, alphabetically). Long operator chains break at
operator boundaries when needed.

```text
mini fmt SOURCE.mini
mini fmt -
mini fmt --write SOURCE.mini
mini fmt --check libs tools
mini fmt --write --imports bottom .
mini-format [OPTIONS] PATH...
```

The default writes one formatted source to standard output; `-` reads standard
input. `--write` and `--check` accept individual `.mini` files, multiple paths,
or directories walked recursively in sorted order. `--write` replaces a file
only after successful formatting; an unchanged file is left untouched. `--check`
writes no source and reports noncanonical input on standard error as
`SOURCE: not formatted` (or `<stdin>: not formatted`), exiting 1. `--write` and
`--check` are mutually exclusive, and `--write -` is invalid. Successful
formatting and writes exit 0.

Invalid source is rejected before any output is written or any file is replaced.
It prints the compiler's first diagnostic on standard error and exits 1. The
formatter accepts only compiler-valid input; it does not perform error
recovery. Source paths use `.mini`; standard input has no extension requirement.

Both `mini fmt` and LSP document formatting read the optional `"format"` section
from the nearest `mini.json` (or `--project DIR`), with CLI flags overriding
manifest settings:

```json
{
  "format": {
    "imports": "preserve",
    "file_doc": "preserve",
    "sort_imports": true,
    "line_width": 100,
    "indent_width": 4,
    "exclude": ["generated"]
  }
}
```

- `--imports preserve|top|bottom` (`"imports"`): keep import blocks where written (`preserve`, default), gather them at the top after any leading file doc block (`top`), or gather them at the bottom before any trailing footer doc block (`bottom`, Jai-style).
- `--file-doc preserve|header|footer` (`"file_doc"`): keep file-level `///` documentation where written (`preserve`, default), place it at the top (`header`), or place it at the very end after bottom imports (`footer`).
- `--sort-imports` / `--no-sort-imports` (`"sort_imports"`): enable or disable canonical import sorting (default `true`).
- `--line-width N` (`"line_width"`): maximum line width (default `100`).
- `--indent-width N` (`"indent_width"`): indentation width in spaces (default `4`).
- `--exclude DIR` (`"exclude"`): additional directory names or paths to skip during recursive directory formatting (hidden directories, `.git`, `node_modules`, `dist`, `.cache`, `build`, and `out` are skipped by default).

Default style rules:

- Four-space indentation, LF line endings, no trailing whitespace, and exactly one
  final LF for nonempty output. Empty or whitespace-only input becomes empty output.
  A comment-only source is nonempty and keeps its comments plus one final LF.
- Statements go on separate lines, blocks keep their braces, and `} else {` stays
  together. Preserve at most one source blank line between constructs; never add
  a blank line.
- Preserve every token's spelling, order, literal bytes, and explicit parentheses.
  Do not add or remove parentheses, statements, or tokens.
- Preserve comment tokens in source order. A comment on the same source line as
  the preceding token stays on that line after one space; other comments go on
  their own line at the current indentation. A comment between `}` and `else` is
  emitted after the opening brace of the else block so `} else {` stays together.
  Trailing whitespace at the end of a comment line is removed with the general
  no-trailing-whitespace rule.
- CRLF input becomes LF output. CR and LF inside text literals are not accepted
  by the compiler; comment tokens exclude their line ending.

For example:

```mini
value := 1;// keep
if(value==1){io_write("ok");}else{io_write("no");}
```

becomes:

```mini
value := 1; // keep
if value == 1 {
    io_write("ok");
} else {
    io_write("no");
}
```

A file containing only `/// docs` becomes `/// docs` followed by one LF. A
whitespace-only file becomes a zero-byte file.

No line-width setting, project discovery, configuration file, or new comment
syntax is added. Formatter output need not equal the compiler's generated
JavaScript.

### mini-document / mini doc

Status: implemented as a generated mini tool ([tools/doc.mini](../tools/doc.mini),
shared helpers in [`libs/mini/doc.mini`](../libs/mini/doc.mini)) and included
in zero-Node native CLI bundles. The standalone command is `mini-document`; the
dispatcher form is `mini doc`.

It extracts deterministic plain-text or structured JSON (`--json`) reference
material directly from `///` doc comments via `modules_export_library_docs`:
- `mini doc` — list all public stdlib modules grouped by `core`, `util`, and `extra`
- `mini doc core/list` — show module doc, imports, and every exported declaration signature + `///` block
- `mini doc list_join` — show one symbol's signature, module, source location, and `///` doc block
- `mini doc path/to/file.mini` — extract and render docs from any local `.mini` source file
- `mini doc --json [TARGET]` — emit deterministic JSON metadata

### mini-help / mini help

Status: implemented as a generated mini tool ([tools/help.mini](../tools/help.mini))
and included in zero-Node native CLI bundles. The standalone command is
`mini-help`; the dispatcher form is `mini help`.

It provides deterministic, offline topic lookup over maintained project material
with zero duplicated doc strings:
- CLI subcommands (`mini help compile`, `mini help build`, `mini help repl`, ...)
- Maintained Markdown guides (`mini help parameter-passing`) and exact `#section` extraction (`mini help parameter-passing#accepted-rule`)
- Public stdlib modules and symbols (`mini help core/list`, `mini help list_join`), reusing `modules_export_library_docs`
- Cross-document Markdown heading search (`mini help superinstructions`)
- Unknown topics print closest matching topics and exit with status `1`. Command usage remains available through `mini --help`.

### mini repl

Status: implemented as a generated mini tool
([tools/repl.mini](../tools/repl.mini)). Launches an interactive MiniVM-backed
read-eval-print loop with persistent `import`, `fn`, and `:=` session state,
multi-line brace accumulation, and built-in commands:
- `:help` — show REPL commands
- `:ir` — dump optimized MiniIR of the current session
- `:code` — dump MiniCode disassembly of the current session
- `:gas N` — set per-evaluation instruction budget (`--gas N` CLI flag also accepted; `-1` for unlimited)
- `:reset` — clear accumulated session state
- `:quit` — exit the REPL

### mini new & standalone `mini.json` projects

Status: implemented ([tools/new.mini](../tools/new.mini) and
[`libs/mini/project/config.mini`](../libs/mini/project/config.mini)).
Mini supports standalone projects anywhere on disk without requiring a Mini
repository checkout, while keeping single-file zero-manifest execution (`mini
run script.mini`) 100% intact.

```text
# Scaffold a standalone project anywhere on disk
mini new demo
cd demo
mini check              # checks mini.json entry + imports
mini test               # runs test/*.test.mini
mini run                # runs mini.json entry
mini compile --target c # compiles entry to C11 (.c + .h)
```

Optional `mini.json` manifest:

```json
{
  "name": "demo",
  "entry": "src/main.mini",
  "libs": ["src/lib"],
  "target": "js"
}
```

Multi-root import flags accepted by `mini compile`, `mini run`, `mini check`,
and `mini-eval`:
- `--stdlib DIR` (or `MINI_STDLIB_DIR` environment variable) — explicit standard library root
- `--project DIR` — explicit project directory containing `mini.json`
- `--pkg NAME=DIR` — map a named package prefix (`import "NAME/mod";`) to `DIR`

### mini build --native (zero-Node native CLI toolchain)

Status: implemented ([tools/dev/build.mini](../tools/dev/build.mini),
[`libs/mini/build.mini`](../libs/mini/build.mini), and
[`libs/mini/mini.mini`](../libs/mini/mini.mini)). Compiles the core developer
CLI (`mini`, `compile`, `check-source`, `format`, `repl`, `new`, `minivm`,
`mini-eval`, `doc`, `help`, `mini-lang-server`) via `--target c` + `cc -std=c11 -O3`
into a self-contained, relocatable bundle (`bin/`, `libs/`, `docs/`, `config/versions.json`):

```text
# Build a standalone zero-Node native CLI bundle (default: dist/native)
./bin/mini build --native --out dist/native

# Run full project workflows with zero Node.js installed
PATH=/usr/bin:/bin ./dist/native/bin/mini new app
```

Stdlib discovery resolves `<exec_dir>/libs` and `<exec_dir>/../libs` via
`process_exec_path()` ([`libs/mini/project/config.mini`](../libs/mini/project/config.mini)),
making the bundle relocatable anywhere on disk (~`7.8 ms` cold `mini check` vs.
`52.3 ms` on Node — **6.7× faster**).

### mini-lang-server

Status: implemented with the lsp stream as a standalone command and a generated
mini tool ([tools/lang-server.mini](../tools/lang-server.mini),
[`libs/mini/lang-server.mini`](../libs/mini/lang-server.mini)). The language
server uses `modules_cache_new()` (early-cutoff per-module AST caching in
[`libs/mini/compiler/modules.mini`](../libs/mini/compiler/modules.mini)) plus per-document
cached analysis outcomes so warm `didChange` and `hover` requests skip
re-lexing/re-parsing unchanged standard library and project imports. It speaks
LSP 3.17 over standard input and standard output.

The server implements `initialize` (capturing `rootUri` / `workspaceFolders` for
`mini.json` discovery), `initialized`, `shutdown`, and `exit`. It advertises full
document synchronization with open/close notifications, whole-document formatting,
cross-file hover, completion, cross-file go-to-definition, `textDocument/documentSymbol`,
and workspace/module-graph `textDocument/references`, using UTF-16 positions.
Unknown requests receive the protocol error; unknown notifications are ignored.

Hover on a local or imported function/variable shows its declaration signature,
originating module, and `///` documentation comments (with `mini://` links
rewritten to clickable workspace `file://...#L<line>` URIs). Go-to-definition
jumps to local declarations, imported stdlib/project declarations via `DeclIndex`,
and target files when the cursor is on an `import "..."` string literal.
`textDocument/documentSymbol` returns the file outline (`Function` and `Variable`
symbols), and `textDocument/references` locates references across the current
module graph (honoring live unsaved editor buffers via the in-memory VFS overlay).

Documents are keyed by URI and retain the latest text and version. `didOpen`,
`didChange`, and `didClose` update or remove that state and bump the server's
live VFS epoch so cross-file edits propagate immediately across open buffers
without writing to disk. Diagnostics use the same compiler errors as `mini check`
and `mini compile`, pushed with `publishDiagnostics` carrying the document
version and cleared after a fix or close.

Formatting returns one whole-document edit from the same formatter as `mini fmt`.
It returns no edit when the document is already canonical and no edit when the
source is invalid.

Standard output carries only protocol frames. Standard error carries logs and
startup failures. `Content-Length` counts UTF-8 bytes, not characters. The server
supports `--version` for its independent `lsp` stream and otherwise runs until
shutdown.

## Generated tools

Tool source is mini. Entries live in `tools/`; reusable logic lives in `libs/`
(`libs/core/text.mini`, `libs/mini/cases.mini`, and per-tool libraries such as
`libs/mini/format.mini`); generated artifacts live in `dist/` named by command, for
example `dist/format.js` and `dist/mini.js`, produced from the active compiler
and excluded from the strict TypeScript check.

[tools/mini-tools.json](../tools/mini-tools.json) maps each mini source to its
generated JavaScript file and declares the `bin/` launchers:

```json
{
  "tools": [
    { "source": "tools/check-source.mini", "generated": "dist/check-source.js" }
  ],
  "launchers": [
    { "name": "mini" },
    { "name": "mini-lang-server", "tool": "dist/lang-server.js" }
  ]
}
```

Each tool source declares its dependencies with mini `import` directives, for
example `import "core/text";`. The build helper compiles the
source directly with the tracked bootstrap; import expansion is part of the
compiler.

```text
node dist/build.js           regenerate every generated tool and launcher
node dist/build.js --check   reject stale generated artifacts
node dist/check.js --docs    run repository checks directly
node dist/mini.js check      run through the dispatcher
```

`mini check` rebuilds every manifest entry and fails when a tracked generated
tool differs. A generated tool is self-contained and runs with Node alone.

## Implementation boundaries

All user-facing developer tools and nearly all repository tools are self-hosted
in mini, importing the shared v2 compiler libraries (`libs/mini/compiler/*`) directly
in-process rather than spawning subprocesses for parsing, checking, formatting,
or hover/definition queries. Only two async/cross-toolchain orchestration
harnesses remain in Node TypeScript ([`tools/dev/test-pool.ts`](../tools/dev/test-pool.ts)
and [`tools/dev/c-bootstrap.ts`](../tools/dev/c-bootstrap.ts)).

Follow the established layout:
- `bin/` — generated extensionless launchers (`bin/bootstrap` is the only tracked seed)
- `tools/` — end-user developer CLI entry points + `mini-tools.json`
- `tools/dev/` — repository maintenance, CI, and website plumbing scripts
- `embed/` — multi-instance C11 embedding header (`minivm.h`) and library entry point (`libminivm.mini`)
- `libs/` — reusable mini libraries (`core/`, `util/`, `extra/`, `compiler/`, `tools/`)
- `cases/` & `test/` — verification cases, unit tests, and integration tests

Each versioned product stream uses grouped release tags (`COMPONENT-vGROUP-vPRODUCT`).
See [versioning](versioning.md), [releases](releases.md), and the
[bootstrap fixed point](bootstrap.md).
