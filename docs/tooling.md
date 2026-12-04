# Tooling direction

Status: source checking, single-file formatting, and language-server diagnostics
and formatting are implemented. Document and help commands remain future and are
not implemented, installed aliases, or assigned release versions. Their initial
input/output contracts and focused cases accompany each implementation. They do
not add language syntax.

Existing tools cover compilation, checking, single-file formatting, language-server
diagnostics and formatting, cases, bootstrap verification, benchmarks, and
releases. See the [README](../README.md) for current commands. The CLI provides
basic usage through `mini --help`; the editor has syntax highlighting and
pairing, and can connect to the standalone language server.
The `mini` dispatcher forwards command arguments to the owning tool. Each tool
consumes its own options and passes remaining program arguments onward. The
compile adapter also supplies a default output path and sets executable mode
for generated scripts with a shebang.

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

### mini-format / mini fmt

Status: implemented with the format and cli streams. The standalone command is
`mini-format`; the dispatcher form is `mini fmt`. The command is a generated
mini tool ([tools/format.mini](../tools/format.mini)) composed with compiler
the compiler source through `import`; the language server runs as a generated
mini tool.

Its job is consistent indentation, spacing, and line breaks for accepted mini
syntax. Preserve program meaning, literal values, evaluation order, and `//`
and `///` comment text. Reformatting already formatted source produces identical
bytes. The formatter wraps at 120 columns, prints long calls vertically with
one argument per line, and preserves calls intentionally split across source
lines while normalizing their indentation. Long operator chains break at
operator boundaries when needed.

```text
mini fmt SOURCE.mini
mini fmt -
mini fmt --write SOURCE.mini
mini fmt --check SOURCE.mini
mini-format SOURCE.mini
```

The default writes the formatted source to standard output; `-` reads standard
input. `--write` requires one file and replaces it only after successful
formatting; an unchanged file is left untouched. `--check` writes no source and
reports noncanonical input on standard error as `SOURCE: not formatted` (or
`<stdin>: not formatted`), exiting 1. `--write` and `--check` are mutually
exclusive, and `--write -` is invalid. Successful formatting and writes exit 0.

Invalid source is rejected before any output is written or any file is replaced.
It prints the compiler's first diagnostic on standard error and exits 1. The
formatter initially accepts only compiler-valid input; it does not perform error
recovery. Source paths use `.mini`; standard input has no extension requirement.
The tool does no file discovery and reads no configuration.

Style is fixed for this milestone:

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
shared helpers in [`libs/tools/doc.mini`](../libs/tools/doc.mini)) and included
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
[`libs/compiler/project-config.mini`](../libs/compiler/project-config.mini)).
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
[`libs/tools/build.mini`](../libs/tools/build.mini), and
[`libs/tools/mini.mini`](../libs/tools/mini.mini)). Compiles the core developer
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
`process_exec_path()` ([`libs/compiler/project-config.mini`](../libs/compiler/project-config.mini)),
making the bundle relocatable anywhere on disk (~`7.8 ms` cold `mini check` vs.
`52.3 ms` on Node — **6.7× faster**).

### mini-lang-server

Status: implemented with the lsp stream as a standalone command and a generated
mini tool ([tools/lang-server.mini](../tools/lang-server.mini),
[`libs/tools/lang-server.mini`](../libs/tools/lang-server.mini)). The language
server uses `modules_cache_new()` (early-cutoff per-module AST caching in
[`libs/compiler/modules.mini`](../libs/compiler/modules.mini)) plus per-document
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
(`libs/core/text.mini`, `libs/tools/cases.mini`, and per-tool libraries such as
`libs/tools/format.mini`); generated artifacts live in `dist/` named by command, for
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

Self-hosting remains a requirement for the compiler path only. These tools may
start and remain in direct Node TypeScript. A language server's protocol code,
for example, need not be expressible in the first mini subset.

After bootstrap replacement, authoritative parsing, checking, and emission
behavior must live in mini. Tool integration reuses that behavior through the
active compiler's `tokens --comments` and `compile` commands; the language server
does not import handwritten compiler modules. Common-function signatures for
hover and completion come from declarations in `libs/core`.
The compiler parser now returns a shared AST with source spans and semantic
kinds; the JavaScript emitter consumes it. AST dumps and LSP analysis can use
the same representation. A formatter also needs source text and token/trivia
because the AST does not encode comments or whitespace. No persistent compiler
service is implied by this shared representation.

Follow the existing layout: extensionless Node commands in `bin/`, tool
implementations in `tools/`, mini library source in `std/` when introduced, and
verification sources/manifests/streams in `cases/`. Create files and directories
when implementation begins, without empty placeholders.

Each tool gets its own version stream and annotated release tags when it has a
verified implementation. Future stream names must be registered in the version
registry, release selector, packaging, and checks together; this guide does not
reserve working tags or change the registry. The dispatcher changes under its
own CLI version. See [versioning](versioning.md) and [releases](releases.md).

The [version inventory](versioning.md#current-inventory) also records proposed
stream names. The browser playground is implemented in the showcase under
`site/`; its `play` product stream and version remain unassigned. It pins the
compiler/language/library selection used by shared programs. Docs and help
content identify the versions they describe separately from the tools that
generate or present them.

Implement and verify each tool independently. Useful initial checks are formatter
idempotence and unchanged execution, exact generated documentation/help output,
and a small language-server session with edited source and updated diagnostics.
Tool changes must preserve the [bootstrap fixed point](bootstrap.md).
