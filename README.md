# mini

[![CI](https://github.com/HKhademian/Mini/actions/workflows/ci.yml/badge.svg)](https://github.com/HKhademian/Mini/actions/workflows/ci.yml)
[![Pages](https://github.com/HKhademian/Mini/actions/workflows/pages.yml/badge.svg)](https://github.com/HKhademian/Mini/actions/workflows/pages.yml)

Build your own language from a working, self-hosted compiler.

mini is a small language, compiler, and portable runtime foundation for people
who want to shape a language around their own needs. Its compiler is written in
mini, targets readable JavaScript, freestanding C11, and a compact stack
bytecode VM (`MiniVM`), and verifies that it can rebuild itself cleanly across
both JS and native `-O3` C11 fixed points.

## Try it

The browser playground is published through GitHub Pages for this repository. It
lets you edit, format, run, inspect IR/bytecode, step with breakpoints, and
download `.mico` payloads without installing anything.

To run mini locally (Node.js 22.18.0 or newer; zero npm packages needed to run):

```text
git clone <repository-url>
cd Mini
./bin/bootstrap
./bin/mini run samples/lists/list-join.mini
```

Or scaffold a standalone project anywhere on disk:

```text
./bin/mini new demo
cd demo
../Mini/bin/mini run
../Mini/bin/mini test
```

You can also build a **zero-Node native C11 CLI bundle** (`./bin/mini build --native --out dist/native`)
that runs the full developer workflow with only a C compiler and no Node.js.

## What you get

- **Self-hosted 3-backend compiler:** Shared typed `MiniAST`, `MiniModules`
  (multi-root `mini.json` + early-cutoff AST cache), `MiniIR` optimizer, and
  **MiniCode (`MICO` v2)** bytecode (optional debug line tables + 5 jump-safe
  superinstructions) targeting readable JavaScript, freestanding C11 (`MiniRT`),
  and a 3-tier portable VM (`mini-run`, `mini-run-ir`, `mini-run-vm`).
- **Multi-instance zero-global C11 embedding (`libminivm`):** Freestanding
  `--target c --library --export-fn` + single-header [embed/minivm.h](embed/minivm.h)
  for embedding arbitrarily many isolated MiniVM contexts in game loops,
  plugins, or `wasm32` hosts with custom C callbacks (`host_ext_call`), gas
  preemption, and zero-leak arena reset.
- **Unified `mini` CLI router:** `mini new`, `mini run [--ir | --vm] [--gas N]`,
  `mini repl`, `mini check`, `mini fmt`, `mini test`, `mini compile`,
  `mini doc`, `mini help`, `mini lsp`, and `mini build --native`.
- **Multi-file LSP & VS Code support:** Cross-file hover, go-to-definition,
  `import "..."` jump-to-file, `documentSymbol`, `references`, live unsaved
  buffer VFS, and canonical formatting.
- **Online Playground:** Client-side compiler, formatter, live Output Inspector
  (JS, C11, MiniIR, MiniCode v2 with click-to-toggle breakpoints, source-line
  sync, and Download `.mico`), Canvas/Audio runner, and stateless `#share=` URLs.
- **Focused language:** Functions, control flow, pass-by-sharing collections
  (lists and maps), Unicode scalar text, safe-integer math, JSON, and zero `null`.

mini is alpha software, intended as a clean foundation to use or extend. Read
[why mini](docs/why-mini.md) for its goals and tradeoffs.

## Learn more

### Start here
- [Getting started](docs/getting-started.md): install, scaffold a project, run, compile to C11, or build a zero-Node native CLI.
- [Beginner's guide](docs/beginners-guide.md): learn mini step by step with runnable examples.
- [How-to cookbook](docs/how-to.md): task-focused recipes for projects, C11 builds, `libminivm` embedding, debugging, and LSP.
- [Samples](samples/README.md): curated runnable programs and interactive canvas/audio games.

### Language & tooling reference
- [Quick reference](docs/quick-reference.md): one-page syntax, operators, collection defaults, CLI flags, and `mini://` cheatsheet.
- [Language specification](docs/language.md): normative syntax, operators, and built-in contracts.
- [Parameter passing](docs/parameter-passing.md): accepted call-by-sharing contract across JS, C11, and MiniVM.
- [Common functions](docs/functions.md): standard library organization (`libs/core`, `libs/util`, `libs/extra`) and `mini doc`.
- [Tooling guide](docs/tooling.md): complete CLI architecture, router design, `tools/` vs. `tools/dev/` inventory, formatter, `mini doc`, `mini help`, native CLI, and LSP.
- [VS Code support](editors/vscode/README.md): syntax highlighting and language server setup.

### Compiler, VM & embedding
- [Growing a language](docs/evolving-language.md): add features while preserving self-hosting.
- [Compiler reference](docs/compiler.md): compiler pipeline, commands, flags, and backends.
- [MiniIR and MiniCode bytecode](docs/mir-and-bytecode.md): structured IR, optimizer, `MICO` v2 format, debug lines, and superinstructions.
- [Portable VM and C11 embedding](docs/portable-vm-and-embedding.md): freestanding `MiniRT`, 3-tier runners, and multi-instance `libminivm`.
- [C target and embedding design](docs/c-target-and-embedding.md): C11 target scope, memory ownership, and freestanding layers.
- [Website, linkage, and Playground](docs/website-and-linkage.md): canonical `mini://` URIs, offline verification, Mini Markdown renderer, and `#share=` URLs.

### Verification, benchmarks & releases
- [Bootstrap](docs/bootstrap.md): dual JS and native `-O3` C11 fixed-point verification.
- [Benchmarks](docs/benchmarks.md): C11 vs. Node V8, MiniVM superinstructions, native CLI startup, and LSP timings.
- [Releases](docs/releases.md): release artifacts, checksums, and verification.

For repository development, see [contributing](CONTRIBUTING.md). mini is
licensed under [Apache-2.0](LICENSE).
