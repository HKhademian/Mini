# Local Compile-Time Module Imports, Stdlib Flattening & Legacy Purge Plan (`group 0.8.0`)

Status: **Completed (`Stages M1–M5`, `group 0.8.0`).** Follows the tagged **`Mini 0.7.0 (v0.4.0-alpha.2)`** baseline (`ad5272a`) and completed roadmaps [`embedding-native-cli-lsp-and-vm-v2.md`](embedding-native-cli-lsp-and-vm-v2.md) and [`tooling-consolidation-and-docs-overhaul.md`](tooling-consolidation-and-docs-overhaul.md).

> [!NOTE]
> **Goal:** Eliminate global imports completely. Every import binds a **purely compile-time** local namespace alias (`io := import "core/io";`) with **zero runtime visibility** and **no exceptions**. Flatten the overlapping `libs/core/*` + `libs/util/*` modules, strip redundant `io_`/`list_`/`map_`/`text_` prefixes (`io.write_error`, `list.get`), preserve single-pass non-cyclic module resolution (keeping mutual imports like `list <-> text` safe), and purge all remaining legacy compatibility shims across the compiler and toolchain.

---

## 1. Normative Language & Compiler Contract

### 1.1 Syntax & Mandatory Rules (No Exceptions)
- **Import declaration (top-level only):**
  ```mini
  io := import "core/io";
  list := import "core/list";
  ast := import "./ast";
  ```
- **Bare imports forbidden:** `import "core/io";` is a hard compile-time syntax error (`import must bind a local alias: alias := import "path";`).
- **No barrel re-exports:** Importing `a := import "./a";` exposes only declarations defined directly in `./a`, never modules imported by `./a`.
- **No implicit globals:** Every cross-module call or constant reference must go through an explicit local import alias (`io.write_error(...)`, `ast.AST_PROGRAM`).

### 1.2 Compile-Time-Only Alias Semantics (Zero Runtime Visibility)
An import alias (`io`) is **not** a runtime value and has **no runtime representation at all**:
- **Valid only as the left-hand qualifier of `alias.member`** (`io.write_error(...)`, `ast.AST_PROGRAM`).
- **Forbidden everywhere else (compile-time errors):**
  - Value position: `x := io;`, `foo(io)`, `return io;`, `io + 1`, `list.of(io)` → `module alias 'io' is compile-time only and cannot be used as a value`.
  - Assignment / shadowing: `io = 1;`, local `io := 1;`, parameter `fn f(io)`, or top-level `fn io()` in the same module → compile error.
  - Non-alias dot access: `x.foo` when `x` is a normal variable → `'x' is not a module alias`.
  - Cross-module mutation: `mod.var = expr;` → `cannot mutate variable 'var' of imported module 'mod'` (module state is mutated only via functions inside that module).
  - Non-top-level import: `alias := import "..."` inside a function or block → compile error.

### 1.3 Single-Pass Non-Cyclic Symbol Resolution & Zero Runtime Cost
- **Per-module export tables (`modules.mini`):** `modules_load` continues to walk the import graph once, recording each module's own top-level functions and variables in `exports[canonical_module]` instead of merging into a global `DeclIndex`.
- **Mutual dependencies stay safe:** Because export tables are indexed per module before function bodies are checked, mutual imports such as `core/list` <-> `core/text` remain 100% valid without multi-pass fixpoint resolution, and top-level statement ordering / initialization executes identically to `0.7.0`.
- **Complete erasure in lowering (`lower.mini`):** Every `alias.member` is statically resolved during `check.mini` (`resolved_module`, `resolved_name`) and lowered to a flat mangled target symbol (preserving `main`, `--export-fn` symbols, and `logical_module::member` host intrinsics). **MiniIR, MiniCode (`MICO` v2), JS, C11 (`MiniRT`), and MiniVM incur `0%` runtime overhead and require no new value kind.**

---

## 2. Flattened Standard Library Layout

Flattening removes the four overlapping `libs/util/*` modules so common code binds one clean alias per domain (with zero collisions verified across every function):

| Flattened Module | Merged From | Clean Prefix-Stripped API (Examples) |
| :--- | :--- | :--- |
| `core/io` | `core/io` + `util/io` (`write_line`) | `io.read_all`, `io.read_bytes`, `io.read_line`, `io.write`, `io.write_line`, `io.write_error` |
| `core/list` | `core/list` + `util/list` (`join_from`, `push_back_list`, `push_front_list`, `text_compare`, `sorted_text`) | `list.new`, `list.get`, `list.set`, `list.length`, `list.push_back`, `list.join`, `list.join_from`, `list.sorted`, `list.sorted_text`, `list.of`, `list.rest`, … |
| `core/path` | `core/path` + `util/path` (`temp_file`, `join`, `parent`, `basename`, `normalize`, `resolve`, `is_absolute`, `directory_remove`) | `path.join`, `path.parent`, `path.basename`, `path.normalize`, `path.resolve`, `path.is_absolute`, `path.is_exists`, `path.is_file`, `path.is_directory`, `path.copy`, `path.remove`, `path.temp_directory`, `path.temp_file`, `path.directory_create`, `path.directory_list`, `path.directory_remove` |
| `core/file` | `core/file` + `util/path` (`file_remove` → `remove`) | `file.read`, `file.read_bytes`, `file.write`, `file.write_bytes`, `file.remove` |
| `core/process` | `core/process` + `util/process` (`capture`, `run`) | `process.panic`, `process.env`, `process.exec_path`, `process.exit`, `process.script_path`, `process.spawn`, `process.capture`, `process.run` |
| `core/map`, `core/text`, `core/number`, `core/value`, `core/json`, `core/hash`, `core/time`, `core/display`, `core/host` | *(prefix-stripped in place)* | `map.new`, `map.get`, `map.set`, `map.has`, `map.keys`, `text.length`, `text.get`, `text.slice`, `text.find`, `text.split`, `text.trim`, `number.from_text`, `number.to_text`, `value.kind`, `value.is_text`, `json.value`, `json.text`, `hash.sha256`, `time.now_ms`, … |
| `util/merge`, `util/native`, `util/project`, `util/result` | *(non-overlapping `util/` kept, prefix-stripped)* | `result.ok`, `result.fail`, `result.is_ok`, `result.get_value`, `project.root`, `merge.values`, `native.artifact_path` |
| `extra/audio`, `extra/board`, `extra/canvas` | *(prefix-stripped in place)* | `canvas.create`, `canvas.set_pixel`, `audio.tone`, `board.new`, … |

Deleted files: `libs/util/io.mini`, `libs/util/list.mini`, `libs/util/path.mini`, `libs/util/process.mini`.

---

## 3. Complete Legacy Support Purge Inventory

Every legacy shim found across the repository to remove in Stage M4:

1. **Legacy bare `import "path";` syntax** in `libs/mini/compiler/parser.mini` and `libs/mini/tools/format.mini`.
2. **Legacy flat global `DeclIndex` merging & unqualified cross-module lookup** in `libs/mini/compiler/modules.mini` and `libs/mini/compiler/check.mini`.
3. **Legacy bare-name `host_overrides` fallback** (`|| map_has(host_overrides, name)` in `libs/mini/compiler/lower.mini:44` and bare-name keys in `libs/mini/compiler/emit-js/registry.mini` and `libs/mini/compiler/emit-c/registry.mini` — strictly `logical_module::member` only).
4. **Legacy `lsp_core_functions()` unimported global-scope hover/completion fallback** in `libs/mini/tools/lang-server.mini:337-499` (unimported functions must no longer appear in bare completion/hover; `alias.` triggers module-scoped completion).
5. **Legacy split `libs/util/{io,list,path,process}.mini` modules** (including the self-import `import "util/io";` in `libs/util/io.mini:5`).
6. **Legacy `mini.generated.js` executable name check** in `libs/mini/tools/mini.mini:477` (leftover from the retired handwritten compiler).
7. **Legacy `emit_c_header(name)` wrapper** in `libs/mini/compiler/emit-c.mini:521` and `site/build.ts:430` (superseded by `emit_c_header_opts`).
8. **Legacy bare-import / global-prefix references** across `docs/`, `samples/`, `site/`, `test/`, and `editors/vscode/`.

*(Verified non-legacy features explicitly preserved: `--tokens` used by `cases/tooling/lexer*.case.json`, and `--program-only=ast` / `emit_js_program_only_ast` used by the Playground's JS Program view.)*

---

## 4. Staged Implementation Plan

Each stage ends with a clean commit, green `./bin/bootstrap`, and passing tests.

### Stage M1 — Dual-Syntax Compiler, Compile-Time Alias Checking & Bootstrap Promotion
- **Lexer (`libs/mini/compiler/lexer.mini`):** Add `TOK_DOT` (`.`) without affecting decimal number lexing (`3.14`).
- **AST (`libs/mini/compiler/ast.mini`):** Add `AST_MEMBER` (`object`, `member`, span) and extend `AST_IMPORT` with `alias` (and `alias_span`).
- **Parser (`libs/mini/compiler/parser.mini`):**
  - Parse top-level `IDENT := import STRING;` into `AST_IMPORT` with `alias`.
  - Parse postfix member access `expr.IDENT` (and `expr.IDENT(args...)`) into `AST_MEMBER` / call on `AST_MEMBER`.
  - Temporarily retain bare `import STRING;` parsing *only* until Stage M4 so existing sources compile during migration.
- **Modules (`libs/mini/compiler/modules.mini`):**
  - Build per-module export tables (`exports` map per module: `functions` + `globals`) alongside temporary legacy flat index.
  - Record each module's `imports` with `{ alias, path, canonical_module, alias_span, path_span }`.
  - Update early-cutoff signature hashing to hash per-module exports cleanly.
- **Checker (`libs/mini/compiler/check.mini`):**
  - Enforce all §1.2 compile-time-only rules on every aliased import (`alias` never allowed as a value, never reassigned/shadowed, `non_alias.member` rejected, `alias.var = ...` rejected, `alias.missing` rejected).
  - Resolve `alias.member` against `exports[target_canonical]` and tag AST nodes with `resolved_module` + `resolved_name`.
- **Lowering (`libs/mini/compiler/lower.mini`):**
  - Lower `AST_MEMBER` (variable read) and `AST_CALL(AST_MEMBER)` using `(resolved_module, resolved_name)` with deterministic module-qualified mangling when names collide across modules, preserving `main`, `--export-fn`, and `logical_module::name` host intrinsics.
- **Formatter (`libs/mini/tools/format.mini`):** Format `alias := import "path";` and `alias.member` canonically.
- **Bootstrap & Gate:** Run `./bin/bootstrap`, `./bin/mini check`, `./bin/mini test`, and add initial Stage M1 unit/case tests for local-import dot access.

### Stage M2 — Migrate All Usages to Local `alias := import` + Dot Access (Pre-Flattening)
> Every call site moves to `alias := import "...";` + `alias.old_name` **before** any function renaming or stdlib flattening, keeping every step 100% unambiguous and verifiable.

- Write a temporary AST-driven migration script (`tools/dev/migrate-local-imports.ts`, deleted before completion) powered by the promoted M1 `dist/compile.js` (`modules_load` + token/AST spans):
  - Assign deterministic local aliases per imported module (`io`, `list`, `map`, `text`, `path`, `file`, `process`, `ast`, `lexer`, `parser`, `diag`, etc.; temporary distinct aliases like `uio`, `ulist`, `upath`, `uprocess` for `util/{io,list,path,process}` until Stage M3).
  - Rewrite all `1,921` imports across all `634` `.mini` files (`libs/`, `tools/`, `embed/`, `samples/`, `cases/`, `test/`) and inline Mini snippets in `test/*.ts` and `site/`.
  - Rewrite every cross-module function call and top-level constant reference to `alias.name`.
- Format all migrated `.mini` files (`mini fmt --write`).
- Promote bootstrap (`./bin/bootstrap`) — the compiler is now **100% self-hosted in local-import dot-access syntax**!
- Refresh affected golden fixtures in `cases/` and verify `./bin/mini check`, `./bin/mini test --unit`, `./bin/mini test`, and `node --test test/*.test.ts`.

### Stage M3 — Flatten `core/*` + `util/*`, Strip Prefixes & Upgrade All Tooling
- **Flatten stdlib:** Move `util/io`, `util/list`, `util/path`, `util/process` functions into `core/io`, `core/list`, `core/path`, `core/file`, `core/process` per §2; delete the 4 obsolete `libs/util/` files.
- **Strip redundant prefixes:** Run a second AST-driven pass renaming `io.io_write_error` → `io.write_error`, `list.list_get` → `list.get`, `map.map_set` → `map.set`, `text.text_slice` → `text.slice`, etc., across declarations and all dot-qualified call sites (plus internal calls inside each module).
- **Update host registries & VM dispatch:**
  - `libs/mini/compiler/emit-js/*.mini` + `libs/mini/compiler/emit-c/*.mini`: update all host override registrations to `logical_module::member` (e.g., `core/io::write_error`, `core/list::get`, `core/path::join`).
  - `libs/mini/vm/vm.mini` & `libs/mini/vm/host-std.mini`: dispatch host calls on canonical `logical_module::member` names (matching `lower.mini`).
  - `embed/libminivm.mini` & `embed/minivm.h` tests (`test/embed.test.ts`, `test/freestanding.test.ts`, `test/tiers.test.ts`).
- **Upgrade developer tooling & docs:**
  - **LSP (`libs/mini/tools/lang-server.mini`):** `alias.` member completion, hover & go-to-definition on both `alias` (jumps to imported file) and `member` (jumps to declaration in target module), cross-file `references` for qualified symbols, and `alias := import "..."` string-path jump.
  - **`mini doc` (`libs/mini/tools/doc.mini`) & `mini help` (`tools/help.mini`):** Render module-qualified signatures (`io.write_error(...)`) and lookup by both `core/io` and `io.write_error`.
  - **`mini repl` (`tools/repl.mini`):** Support persistent `alias := import "...";` bindings across REPL lines.
  - **`mini new` (`tools/new.mini`):** Emit modern `io := import "core/io";` templates in scaffolded projects.
  - **VS Code (`editors/vscode/syntaxes/mini.tmLanguage.json` + tests):** Highlight `alias := import "..."` and `alias.member`.
  - **Playground & Docs (`site/`, `README.md`, `docs/*.md`, `samples/README.md`):** Update all examples, Playground starter sketches, `docs/language.md`, `docs/functions.md`, `docs/quick-reference.md`, `docs/beginners-guide.md`, `docs/how-to.md`.
- Promote bootstrap and verify all suites pass.

### Stage M4 — Lockdown ("No Exception") & Complete Legacy Purge
- Delete every item in §3 (bare `import "..."` syntax, flat global `DeclIndex`, bare-name `host_overrides` fallback, `lsp_core_functions()` global fallback, `mini.generated.js`, `emit_c_header` wrapper, temporary codemod script).
- Add dedicated language verification cases in `cases/language/`:
  - Reject bare `import "core/io";`.
  - Reject compile-time alias used as value (`x := io`, `foo(io)`, `return io`, `io + 1`, `io = 1`).
  - Reject shadowing an import alias (`io := 1`, `fn f(io)`).
  - Reject `x.foo` on non-module variable and `mod.var = 1` cross-module mutation.
  - Verify zero transitive import leakage (`a -> b -> c` cannot access `c` from `a`).
  - Verify mutual dependency (`a <-> b`) resolves cleanly in a single pass.
- Bump `config/versions.json` for **`group 0.8.0`** (`language 0.7.0-alpha.1`, `ast 0.3.0-alpha.1`, `std 0.2.0-alpha.1`, `compiler 0.7.0-alpha.1`, `bootstrap 0.5.0-alpha.1`, `vm 0.2.0-alpha.1`, `cli 0.3.0-alpha.1`, `lsp 0.3.0-alpha.1`, `format 0.2.0-alpha.1`, `vscode 0.4.0`, etc.) and update `docs/versioning.md`, `CHANGELOG.md`, and tooling version fixtures.

### Stage M5 — End-to-End Verification Gates
1. `./bin/bootstrap && ./bin/mini check && ./bin/mini verify` (4-gen JS fixed point + docs/links/versions check).
2. `./bin/mini test --unit` and `./bin/mini test` (100% passing, `0` pending).
3. `node --test test/*.test.ts` (all Node integration tests: LSP, native CLI, freestanding, multi-instance `libminivm`, 5-way tier parity, project lifecycle, doc/help, browser-proof, site-links, release VSIX).
4. Native `-O3` C11 cross-bootstrap with **both** Clang (`node tools/dev/c-bootstrap.ts`) and GCC-16 (`CC=/opt/homebrew/bin/gcc-16 node tools/dev/c-bootstrap.ts --fast`).
5. `node site/build.ts --check` and local `./bin/mini release` dry-run.

---

## 5. Risk Register & Mitigations

- **Bootstrap break mid-migration:** Mitigated by keeping Stage M1 dual-syntax and promoting `./bin/bootstrap` between M1 → M2 → M3 → M4. Every stage is an independently green, revertible commit.
- **Name collisions in C11 / JS / MiniVM after prefix stripping:** E.g. `core/list::get`, `core/map::get`, `core/text::get` all share the short name `get`. Mitigated in M1 by deterministic module-qualified symbol mangling in `lower.mini` (e.g., `core__list__get`, `core__map__get`, `core__text__get`) while keeping `main` and `--export-fn` unmangled.
- **Golden fixture churn (`cases/` hashes):** Mitigated by keeping the AST codemod deterministic and running `./bin/mini test` + a targeted hash refresh helper after M2 and M3 so zero manual hash errors slip through.
- **Playground / VS Code drift:** Mitigated by updating `site/build.ts`, `site/playground/samples.json`, `editors/vscode/`, and running `test/browser-proof.test.ts`, `test/site-links.test.ts`, and `editors/vscode/test/grammar.test.ts` in M3 & M5.
