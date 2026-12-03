# mini

Build your own language from a working, self-hosted compiler.

mini is a small language and compiler foundation for people who want to shape a
language around their own needs. Its compiler is written in mini, compiles to
readable JavaScript, and verifies that it can rebuild itself after changes.

## Try it

The browser playground is published through GitHub Pages for this repository. It lets you edit and run mini programs without installing anything.

To run mini locally, use Node.js 22.18.0 or newer:

```text
git clone <repository-url>
cd Mini
./bin/bootstrap
./bin/mini run samples/lists/list-join.mini
```

The sample builds a list and prints `one | two | three`. The compiler and
runtime use Node's built-in modules; no packages are needed to run the generated
tools.

## What you get

- A self-hosted compiler written in mini with a shared **MiniIR** and **MiniCode**
  (`MICO` v1) bytecode pipeline targeting readable JavaScript, freestanding C11
  (`MiniRT`), and a 3-tier portable VM (`MiniVM`).
- A command-line tool (`./bin/mini`) to check, format, compile, inspect IR/bytecode,
  run, and test programs.
- A browser playground with an in-browser VFS, live Output Inspector (Tokens, AST,
  MiniIR, MiniCode, JS, C11, C Header), canvas/audio runner, and stateless `#share=` links.
- Dual JS and native C11 (`-O3`) fixed-point bootstrap verification.
- A focused language with functions, control flow, text, lists, maps, and JSON.

mini is alpha software, intended as a foundation to extend rather than a
general-purpose application language. Read [why mini](docs/why-mini.md) for its
goals and tradeoffs.

## Learn more

- [Getting started](docs/getting-started.md): install a release and run a program.
- [Language draft](docs/language.md): current syntax and built-in contracts.
- [Samples](samples/README.md): small programs with expected results.
- [Growing a language](docs/evolving-language.md): add features while preserving self-hosting.
- [Compiler reference](docs/compiler.md): compiler commands, flags, and backends.
- [MiniIR and MiniCode bytecode](docs/mir-and-bytecode.md): shared IR, `MICO` v1
  bytecode format, 23-opcode ISA, and `--dump-ir`/`--dump-code` inspection.
- [Portable VM and C11 embedding](docs/portable-vm-and-embedding.md): freestanding
  `MiniRT`, 3-tier VM (`MiniEval` / `MiniIR Runner` / `MiniVM`), `--library` C embedding,
  and Lua-like scripting companions.
- [C target and embedding design](docs/c-target-and-embedding.md): C11 target scope,
  ownership model, and embedding boundaries.
- [Website, linkage, and Playground](docs/website-and-linkage.md): canonical
  `mini://` URIs, offline verification, Mini Markdown renderer, and `#share=` URLs.
- [Benchmarks](docs/benchmarks.md): C11 vs. Node V8, 3-tier VM sizes, tooling timings,
  and JS runtime/application suites.
- [Bootstrap](docs/bootstrap.md): JS and native C11 fixed-point verification.
- [Tooling](docs/tooling.md): CLI, formatter, language server, and version registry.
- [Releases](docs/releases.md): artifacts and verification.
- [VS Code support](editors/vscode/README.md): syntax support and language server.

For repository development, see [contributing](CONTRIBUTING.md). mini is
licensed under [Apache-2.0](LICENSE).
