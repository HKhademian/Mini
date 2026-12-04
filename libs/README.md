# Mini libraries

- `core/` — low-level filesystem host, text, list, JSON, process, numeric, and value APIs.
  `process.mini` defines the core process calls.
- `util/` — general reusable helpers (`assert`, `merge`, `native`, `result`).
- `extra/` — optional Mini Play audio, canvas, and pixel-board helpers.
- `mini/` — Mini-specific language, compiler, VM, project, and developer tooling libraries:
  - `mini/compiler/` — lexer, parser, AST, module loader, checker, linter, MiniIR, optimizer, JS & C11 emitters, and `type/` records.
  - `mini/vm/` — portable MiniCode bytecode, MiniVM runtime, hosted stdlib dispatch, and `type/vm`.
  - `mini/project/` — project/manifest config (`mini.json`), repo root discovery, and `type/config`.
  - `mini/*.mini` & `mini/type/` — behavior libraries and typed records for command entries under `tools/`.
