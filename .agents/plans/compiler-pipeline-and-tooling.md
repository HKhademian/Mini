---
name: compiler-pipeline-and-tooling
status: proposed
created: 2026-12-03
---

# Mini Compiler Pipeline, MiniIR, MiniRT/MiniSTD, MiniVM, and Tooling Plan

## Mission

Refactor Mini's compiler and developer tooling onto a clean, textbook, staged
pipeline — with one small additive `#intrinsic` v1 release in Stage 0.5 and
**zero language syntax or runtime semantic changes across Stages 1–7** — so
that:

1. **Compiler code size and complexity decrease** by removing duplicated
   lowering, reachability, temp plumbing, and subprocess glue.
2. **Mini becomes a stronger foundation for building new languages**:
   - New syntax in a forked language can be desugared once in `MiniIR` lowering
     without touching backends.
   - Static checking or an optional type system can replace/extend `MiniCheck`
     without touching `MiniLex`, `MiniAST`, or backends.
   - New backends (`MiniVM` or a future direct `emit-wasm` backend) consume ~12
     structured `MiniIR` operations instead of re-implementing Mini's AST
     semantics.
3. **Library-first compiler and tooling:** Every stage (`MiniLex`, `MiniAST`,
   `MiniModules`, `MiniCheck`, `MiniIR`, `emit-js`, `emit-c`, `MiniCode`,
   `MiniVM`, plus formatter and analysis queries) is designed first as a clean,
   composable library with structured return values (`{ok, value, diagnostics}`)
   and **no `process_exit` or hardcoded stdio/filesystem I/O** inside core
   passes. CLI commands under `tools/` become thin wrappers, while `LSP`,
   `Formatter`, `Checker`, browser playgrounds, and third-party Mini
   applications can import and call any stage directly in-process.
4. **Clean 3-layer runtime separation (Platform Edge / Freestanding `MiniRT` /
   Pure `MiniSTD`):**
   - **Layer 1 — Platform Edge (~6 C hooks + optional OS adapters):**
     `mini_host_write`, `mini_host_read`, `mini_host_exit`,
     `mini_host_clock_ms`, `mini_host_mem_grow`, plus `#if !defined(MINI_FREESTANDING)`
     OS adapters (`file_*`, `path_*`, `directory_*`, `process_*`).
   - **Layer 2 — Freestanding `MiniRT` Intrinsics:** Zero-`libc` C11 runtime
     substrate (tagged values, arena/freelist allocator, byte/UTF-8/integer
     primitives, core `list_*`/`map_*`/`text_*`, `value_kind`, `hash_sha256`,
     and fast-path overrides for `number_mul`/`div`/`mod`/`floor`). Hard
     primitives (no Mini fallback) are declared with `#intrinsic fn ...;` and
     soft `--reference`-bypassable fast overrides over real `MiniSTD` bodies
     are declared with `#intrinsic fn ... { ... }` right in
     `libs/core/*.mini` (landed first in Stage 0.5 as a clean v1 release).
     Shared by AOT `emit-c`, embedded `MiniVM`, and future `wasm32`.
   - **Layer 3 — Pure `MiniSTD`:** Ordinary Mini algorithms such as
     `list_copy` and `text_split` compile into user programs
     (`MiniIR` / `MiniCode`). `MiniVM` executes the resulting code.
5. **Portable 3-tier execution (`MiniEval` / `MiniIR` / `MiniCode`):**
   Developers get both ahead-of-time native speed (`emit-c`) and instant,
   zero-Node, zero-`cc` portable execution (`MiniVM`) across three tree-shaken
   deployment tiers, down to the smallest possible C11 VM footprint.

---

## Guiding Principles & Non-Negotiables

1. **Zero breaking language changes (one additive `#intrinsic` v1 release, then
   zero syntax changes across Stages 1–7):** Stage 0.5 adds `#intrinsic fn ...;`
   (hard primitive) and `#intrinsic fn ... { ... }` (soft fast override with
   pure-Mini fallback body) in v1 as a clean, additive tooling release
   (retiring dummy `process_panic` stubs in `libs/core/`). From Stage 1
   onward, every existing `.mini` program, case fixture under `cases/`, sample,
   playground example, and VS Code grammar keeps identical syntax and runtime
   semantics. (The 29 byte-for-byte `.expected.js` emission snapshots are
   intentionally refreshed once at Stage 6 cutover, consistent with
   `docs/language.md`.)
2. **Library-first, CLI-second:** Core compiler and tooling modules never call
   `process_exit`, `io_write`, or `file_read` directly (module loading accepts
   a source-map / host-reader adapter so in-memory buffers, LSP unsaved buffers,
   and browser playgrounds work identically to disk files). Every public entry
   point returns structured data + diagnostics; CLI scripts in `tools/` own
   argument parsing, file I/O, terminal rendering, and exit codes.
3. **Mini stays untyped and minimal:** Keep one tagged dynamic value model
   (`number | text | boolean | list | map`). Do not introduce generics,
   structs, ownership/ARC, or an SSA optimizer.
4. **Strict structured control flow in `MiniIR`:** Use structured `If` and
   `While` blocks only (never flat CFG / arbitrary `goto`). This guarantees a
   clean 1-to-1 mapping to C11, readable JS, a stack-based `MiniVM` (via a
   one-way `MiniIR -> MiniCode` pass), and a future direct `.wasm` emitter with
   **zero Relooper/Stackifier**.
5. **Selective Structured ANF once during `MiniAST -> MiniIR`:** Flatten
   side-effecting calls, short-circuit `&&`/`||`, and checked operations into
   sequential temporary bindings in exact left-to-right order once, while
   keeping pure leaves inline so generated JS and C stay readable.
6. **Delegate low-level SSA optimization downstream:** Let `cc -O3`/`-Os`, V8
   JIT, or optional `wasm-opt` handle SSA/register/inlining optimizations.
7. **Parallel `v2` track in a separate entry point (zero namespace collisions):**
   Because Mini has a single flat top-level namespace across imports, v1 and v2
   must **never** be imported into the same compilation unit. Keep v2 in
   `libs/compiler/v2/` with its own entry point `tools/compiler-v2.mini`
   (dispatched by `libs/tools/mini.mini` when `--v2` is passed) while legacy v1
   remains the production compiler for CLI tools and the playground. Website
   linkage and docs can ship on v1 after the baseline is recorded. Cut over
   tooling and the playground after `minic v2` passes all JS + C11 tests and
   3-generation self-hosting fixed points. Compare benchmarks and retire v1 with
   a clean directory move (zero temporary `v2_` symbol prefixes).
8. **Fold in open compiler quality backlog from day 1:** Incorporate key fixes
   from `.agents/plans/host-override-and-emitter-issues.md` (key overrides by
   `(canonical_module, name)` instead of bare names; safe single-evaluation
   inline lowering; deterministic declaration ordering),
   `.agents/plans/text-and-scanner-performance.md` (BMP fast path + host-backed
   `text_find_from`), and `.agents/plans/compiler-playground-ci-improvements.md`
   (avoiding quadratic loops; clean playground stdin reset).
9. **Measured before/after benchmarks:** Record a reproducible baseline before
   Stage 1 and compare against v2 across compiler complexity/LOC, compile and
   bootstrap speed, generated artifact size, Mini app runtime performance (JS
   and C11), and tooling latency (`LSP`, `format`, `check-source`).
10. **Self-hosting fixed point at every atomic commit:** Never revive a
    handwritten compiler; regenerate bootstrap artifacts from Mini sources and
    verify `./bin/mini check`, `./bin/mini test`, and C bootstrap parity at
    every stage boundary.

---

## Target Architecture (Parallel `libs/compiler/v2/` Track -> Full Cutover)

During Stages 1–5, all new compiler modules live under `libs/compiler/v2/`
driven by `tools/compiler-v2.mini` while legacy `libs/compiler/*.mini` and
`tools/compiler.mini` remain frozen as the active baseline. In Stage 6, v2 is
promoted to `libs/compiler/` and `tools/compiler.mini`, and legacy v1 is
removed.

The [website plan](site-docs-linkage-and-playground.md#implementation-order)
can start on v1 after Stage 0. Stage 1 supplies module reference data and Stage 2
supplies formatter and hover APIs. Stage 4 proves the browser integration in a
separate v2 build. Stage 6 switches the production browser compiler and runner.

```text
Source (.mini) + imported libraries (Mini bodies and intrinsic declarations)
  │
  ▼
MiniLex        libs/compiler/v2/lexer.mini      (tokens, source spans, trivia/comments)
  │
  ▼
MiniAST        libs/compiler/v2/ast.mini        (pure syntactic AST, per-file)
               libs/compiler/v2/parser.mini     (recursive descent only; zero checking)
  │
  ▼
MiniModules    libs/compiler/v2/modules.mini    (import graph, DeclIndex, postorder init,
  │                                              #intrinsic hard/soft index)
  ▼
MiniCheck      libs/compiler/v2/check.mini      (scopes, callee/fn_args checks,
  │                                              read-before-init, condition-paren warnings,
  │                                              shallow value kinds, multi-diagnostics)
  ├───────────────► Tooling (in-process): LSP, Formatter, Check-Source, --dump-ast
  ├───────────────► emit-js --program-only (clean source-shape JS for playground)
  ▼
MiniIR         libs/compiler/v2/mir.mini        (tiny structured untyped IR + validator + .mir)
               libs/compiler/v2/lower.mini      (AST -> MiniIR: Selective ANF, reachability,
  │                                              short-circuiting, init guards, kind hints,
  │                                              --reference mode)
  ├───────────────► --dump-ir
  ├───► emit-js.mini        (thin readable JS printer; supports --reference)
  ├───► emit-c.mini         (thin C11 printer + --library/#ifndef MINI_NO_MAIN + MiniRT)
  ├───► bytecode.mini       (MiniIR -> flat MiniCode .mbc, ~20 stack opcodes)
  │       └─► vm.mini       (MiniVM + freestanding MiniRT: Tiers 1 / 2 / 3)
  └───► [future] emit-wasm  (direct structured wasm32 from MiniIR + freestanding MiniRT)
```

### Public Library Entry Points (Importable by Tooling & Applications)

Every stage exposes pure, non-exiting library APIs (returning
`{ok, value, diagnostics}` or structured data) under `libs/compiler/v2/`
(promoted to `libs/compiler/` at Stage 6):

- `MiniLex` (`compiler/v2/lexer`): `lex_tokenize_result(source, name, comments)`
- `MiniAST` (`compiler/v2/parser`, `compiler/v2/ast`): `parser_parse_file(tokens)`
- `MiniModules` (`compiler/v2/modules`): `modules_load(entry_path, sources_map)`
  (works with in-memory virtual files or a disk-backed loader adapter)
- `MiniCheck` (`compiler/v2/check`): `check_program(modules)` + query helpers
  (`check_symbols`, `check_definition_at`, `check_hover_at`)
- `MiniIR` (`compiler/v2/mir`, `compiler/v2/lower`): `lower_program(checked, options)`,
  `mir_validate(mir)`, `mir_serialize(mir)`, `mir_deserialize(text)`,
  `mir_format(mir)`
- `Backends` (`compiler/v2/emit-js`, `compiler/v2/emit-c`): `emit_js_from_mir(mir)`,
  `emit_js_program_only_ast(ast)`, `emit_js_program_only_mir(mir)`,
  `emit_c_from_mir(mir, header_name, options)`
- `MiniCode` & `MiniVM` (`compiler/v2/bytecode`, `compiler/v2/vm`):
  `minicode_compile(mir)`, `minicode_encode(code)`, `minicode_decode(bytes)`,
  `minicode_format(code)`, `minivm_run(code, host_adapter)`
- `Tooling Engines` (`libs/tools/format.mini`, `libs/tools/lang-server.mini`,
  `libs/tools/check-source.mini`): importable library functions
  (`format_source(text, name)`, `lsp_analyze_document(uri, text, workspace_cache)`,
  `check_source_text(text, name, sources_map)`) wrapped by thin CLI drivers in
  `tools/*.mini`.

---

## Stage 0 — Baseline Benchmark & Metrics Snapshot (Before v2)

Before writing v2 code, capture a reproducible baseline of the current v1
compiler, tooling, and Mini apps so every improvement (or regression) is
measured objectively before retiring v1.

### 0.1 Benchmark Suite & Metrics to Record
- **Existing benchmark & performance suites:**
  - Run `./bin/mini bench <baseline-report.json>` (explicit non-existent output
    path covering benchmark-configured manifests under `cases/`).
  - Run `test/performance/application-performance.ts` and
    `test/performance/runtime-performance.ts` to capture real Mini app and
    runtime throughput.
- **Compiler & tooling size/complexity:** Record file counts and LOC across
  `libs/compiler/` (core + `emit-js/` + `emit-c/`), `libs/tools/`, and `tools/`.
- **Compile & bootstrap speed:**
  - Time to compile `tools/compiler.mini` to JS and to C11.
  - Time to compile generated C11 with `cc -std=c11 -O2` and full 4-way JS + C
    self-hosting bootstrap time (`node tools/c-bootstrap.ts`).
- **Generated artifact size & Mini app runtime:**
  - Byte sizes of generated `.js`, `.c`, `.h`, and native binaries for
    `tools/compiler.mini` and representative Mini samples/apps.
  - Wall-clock runtime of Mini apps under both Node JS and native C11.
- **Tooling latency & capabilities:**
  - `LSP` single-document analysis latency (currently subprocess `node
    dist/compile.js` + temp files, 1 diagnostic max) and `LSP` format latency
    (currently subprocess `node dist/format.js`).
  - `format` and `check-source` latency on `tools/compiler.mini` and the full
    repo.

### Stage 0 Verification Gate
- Baseline report saved with exact reproducible commands so Stage 6 can re-run
  the identical suite on v2.

---

## Stage 0.5 — `#intrinsic` Declarations in v1 + v1 Tooling Release

Land explicit, co-located `#intrinsic` declarations in v1 first so both v1 and
v2 share the exact same minimal syntax with zero comment-bridge hacks and zero
dummy `process_panic("... requires a host implementation")` bodies in
`libs/core/`.

### 0.5.1 Syntax & Semantics (Additive, Non-Breaking)
One marker (`#intrinsic`), with presence or absence of a body distinguishing
hard primitives from soft fast-path overrides:
- **Hard primitive (`;`, bodyless — must be supplied by `MiniRT`/host; cannot
  run pure Mini under `--reference`):**
  ```mini
  /// Read all standard input as UTF-8 text.
  #intrinsic fn io_read_all();
  ```
- **Soft fast-path override (`{ ... }`, real pure-Mini fallback body — used
  under `--reference`, eligible for backend fast-path replacement otherwise):**
  ```mini
  /// Total numeric multiply by repeated addition.
  #intrinsic fn number_mul(a, b) {
      ...
  }
  ```
- **Lexing rule:** Lex `#intrinsic` as a single token only when `#` is
  immediately followed by the identifier `intrinsic` (never make bare `#` a
  punctuation token, so non-offset-0 `#!` and bare `#` continue rejecting with
  `unexpected character "#"`).
- **Rejections:** `#intrinsic` inside blocks (must be top-level), `#intrinsic`
  not followed by `fn`, or a bodyless `fn ...;` without `#intrinsic`.

### 0.5.2 Indexed Cases, Two-Step Bootstrap & Core Migration
- Add indexed `cases/` covering valid forms, rejections, and `--reference`
  interactions before compiler edits.
- **Step A (support before adoption):** Update v1 `libs/compiler/lexer.mini`,
  `ast.mini`, `parser.mini`, `emit-js.mini`, `emit-c.mini`,
  `libs/tools/format.mini`, `libs/tools/lang-server.mini`, `docs/language.md`,
  `site/highlight.js`, and VS Code syntax (`editors/vscode/`), then promote
  `#intrinsic`-capable `dist/compile.js` and verify fixed points.
- **Step B (adopt in `libs/core/`):** Migrate `libs/core/*.mini` declarations
  with required runtime implementations to `#intrinsic fn ...;`. Use
  `#intrinsic fn ... { ... }` for existing overrides with a working Mini
  fallback. Preserve import paths, function signatures, and ordinary call
  resolution. Re-verify self-hosting fixed points and JS/C11 behavior,
  including soft overrides under `--reference`.

### Stage 0.5 Verification Gate
- `./bin/mini check`, `./bin/mini test`, `./bin/mini test native`, and 4-way
  JS/C bootstrap (`node tools/c-bootstrap.ts`) all pass.
- Cut a clean, tagged v1 compiler + tooling + VS Code release before starting
  Stage 1 (`libs/compiler/v2/`).

---

## Stage 1 — Pure Library-First Frontend (`MiniLex` / `MiniAST` / `MiniModules` / `MiniCheck`)

Build the separated frontend in `libs/compiler/v2/` while keeping v1 untouched.

### 1.1 Pure Non-Exiting `MiniLex` (`libs/compiler/v2/lexer.mini`)
- Tokenize one source string into tokens with spans and comment trivia,
  returning `{ok, tokens, diagnostics}` with zero `process_exit` calls.
- Preserve `///` doc-comment trivia during normal compilation so `MiniAST`
  attaches doc blocks directly to declarations for LSP hover docs.

### 1.2 Pure Syntactic `MiniAST` & `parser.mini` (`libs/compiler/v2/ast.mini`, `parser.mini`)
- Parse one file's token stream into a pure syntactic `MiniAST` with zero scope
  maps, zero shallow `value_kind` checks, zero `fn_args()` capture tracking,
  zero file-order sorting, and zero raw-token pre-scanning.
- Parse `#intrinsic fn name(params);` (hard, bodyless) and
  `#intrinsic fn name(params) { ... }` (soft fast override with fallback body)
  as first-class `AST_FUNCTION` declaration forms (with `intrinsic_kind`:
  `"none" | "hard" | "soft"`), attaching leading `///` doc-comment blocks
  directly as clean prose for LSP.
- Parse `import "path";` contextually as a top-level AST item (supporting
  interleaved imports between top-level statements and rejecting block-level
  imports with `"import must be top-level"`).
- Retain `AST_GROUP` (or a `parenthesized` flag on `If`/`While` conditions) so
  `MiniCheck` can emit `warning: unnecessary condition parentheses` without
  rescanning tokens.
- Return `{ok, ast, diagnostics}` with error recovery where practical.

### 1.3 Per-File `MiniModules` (`libs/compiler/v2/modules.mini`)
- Replace `lex_expand_imports` token-list splicing with per-file parsing: each
  imported file is lexed and parsed once into its own `MiniAST` by walking
  parsed `AST_IMPORT` items.
- Accept an in-memory source-map / reader adapter (no hardcoded `file_read`).
- Build a lightweight `DeclIndex` (canonical module path, top-level `fn`
  declarations with `intrinsic_kind`, top-level bindings, and file order) and
  postorder initialization list without scanning raw tokens.
- Expose declaration names, signatures, source spans, and attached doc comments
  from `DeclIndex` and `MiniAST` for the website's module index. The website
  addresses these declarations by logical import path.

### 1.4 Standalone `MiniCheck` (`libs/compiler/v2/check.mini`)
- Perform all semantic validation over `MiniModules`:
  - Top-level and block scope resolution, shadowing, and duplicate checks.
  - Unknown-callee checks and `fn_args()` argument rejection (Mini does **not**
    reject mismatched user-function arity: missing arguments default to `0` in
    the callee prologue, and `fn_args()` receives **all** actually supplied
    arguments, both named and extras, excluding missing-parameter `0`
    defaults).
  - `fn_args()` capture detection and `warning: unnecessary condition
    parentheses`.
  - Shallow `value_kind` propagation (`number`, `text`, `boolean`, `list`,
    `map`, `unknown`) and operator kind diagnostics.
  - Static unconditional read-before-init detection (preserving dependency-file
    initialization of globals declared in a later file, and keeping diagnostic
    phrasing aligned with existing native cases or documenting updates at Stage
    6 cutover).
- Collect **all** diagnostics into a list
  `[{message, source, start, end, line, column, context, severity}]` rather than
  aborting on the first error.
- Expose query helpers (`check_symbols`, `check_definition_at`,
  `check_hover_at`) for LSP and third-party tools.

### Stage 1 Verification Gate
- v2 frontend parses and checks 100% of `cases/`, `libs/`, `tools/`, and
  `samples/` with parity against v1 diagnostics on every accepted and rejected
  case.
- Legacy v1 tests and JS/C bootstrap fixed points remain 100% green.

---

## Stage 2 — Unified In-Process Tooling Libraries (`LSP`, `Formatter`, `Check-Source`, CLI Dumps)

Build library-first tooling engines backed by v2 (`MiniLex -> MiniAST ->
MiniModules -> MiniCheck`) and wire opt-in CLI inspection flags.

### 2.1 In-Process `LSP` Engine
- Replace temporary-file creation, `node dist/compile.js` subprocess spawning,
  `node dist/format.js` subprocess spawning (`lsp_format_text`), and stderr text
  parsing with direct in-process calls to `MiniLex`, `MiniAST`, `MiniModules`
  (with in-memory open-document overrides + file cache), `MiniCheck`, and
  `format_source`.
- Surface **all** diagnostics (errors + warnings) in one pass; power
  go-to-definition, hover docs (directly from `MiniAST` `///` doc blocks), and
  completion from `DeclIndex` + `MiniAST`.

### 2.2 Single-Pass `Formatter` & `Check-Source` Libraries
- Expose pure `format_source(text, name)` returning `{ok, text, diagnostics}`,
  validating single-file syntax with `parser_parse_file` instead of re-lexing
  and expanding all imports.
- Expose pure `check_source_text(text, name, sources_map)` in
  `libs/tools/check-source.mini` and make `tools/check-source.mini` a thin
  wrapper around it (retiring its inline `lex_tokenize`/`parser_ast` calls).

### 2.3 CLI Inspection Flags & Dispatcher (`tools/compiler-v2.mini` + `libs/tools/mini.mini`)
- Wire `--v2` dispatch in `libs/tools/mini.mini` to invoke `compiler-v2`
  without mixing v1 and v2 imports.
- Expose `--dump-tokens` (reconciled with existing `--tokens` / `tokens`),
  `--dump-ast`, and (after Stage 3) `--dump-ir` in both `tools/compiler-v2.mini`
  and `libs/tools/mini.mini`.

### Stage 2 Verification Gate
- Tooling parity tests confirm v2 LSP, formatter, and check-source match or
  exceed v1 behavior with **zero** compiler or formatter subprocess spawns.

---

## Stage 3 — Tiny Structured `MiniIR` (`mir.mini` + `lower.mini`)

Introduce a small, untyped, strictly structured mid-level IR (~250–350 lines of
Mini) that owns all target-neutral lowering once.

### 3.1 `MiniIR` Schema & Portable `.mir` Format (`libs/compiler/v2/mir.mini`)
- **Program:**
  - `globals`: ordered list of depth-0 top-level global slot descriptors (`id`,
    `name`, `file_order`, `needs_init_guard`). Block-scoped `:=` bindings inside
    top-level `if`/`while` lower to `MIR_DECL_LOCAL` inside `file_init_N` and
    never pollute `globals`.
  - `functions`: reachable user + `MiniSTD` functions (`name`, `params`,
    `captures_args`, `body` statements) + synthesized `file_init_N` functions +
    `entry` call order. Missing parameter `0`-padding is normalized in the
    **callee prologue** so `fn_args()` always sees the exact supplied argument
    list.
  - `host_calls`: set of referenced `(canonical_module, name)` `MiniRT`/host
    intrinsics (keyed by module + name so user functions cannot collide with
    runtime overrides, and backends only emit needed `MiniRT` / host fragments).
- **Statements (strictly structured):**
  - `MIR_DECL_LOCAL(slot, init_expr)`
  - `MIR_SET_LOCAL(slot, value_expr)`
  - `MIR_SET_GLOBAL(global_id, value_expr)`
  - `MIR_EXPR(expr)`
  - `MIR_IF(cond_expr, then_stmts, else_stmts)` (with `cond_kind_hint`)
  - `MIR_WHILE(cond_prelude_stmts, cond_expr, body_stmts)` (keeps loop
    condition evaluation structured with zero `condition_N` helper functions)
  - `MIR_RETURN(value_expr)` (explicit fallthrough `return 0` normalized here)
- **Expressions (Selective Structured ANF):**
  - Pure leaves stay inline: `MIR_CONST` (`number` / `text` / `boolean`),
    `MIR_LOCAL(slot)`, `MIR_GLOBAL(global_id, check_init)`, `MIR_FN_ARGS(captures)`.
  - Operations: `MIR_UNARY(op, operand, kind_hint)`,
    `MIR_BINARY(op, left, right, kind_hint)`,
    `MIR_CHECK_BOOL(expr)` (preserves runtime boolean kind check on evaluated
    `&&`/`||` RHS when `dyn`),
    `MIR_CALL(callee, args, is_host)`.
  - **Selective ANF rule:** Any sub-expression with side effects, calls,
    short-circuiting, or runtime failure checks is hoisted into a preceding
    `MIR_DECL_LOCAL(tmp, ...)` in exact left-to-right evaluation order. Pure
    leaf expressions remain inline.
  - **Kind hints from `MiniCheck`:** Optional specialization tags
    (`num`, `text`, `bool`, `dyn`) allow backends to omit redundant runtime
    `.kind` checks when statically known.
- **Portable serialization:** `mir_serialize` / `mir_deserialize` so `.mir`
  files can be inspected (`--dump-ir`) or executed directly by Tier 2.

### 3.2 Single Lowering Pass (`libs/compiler/v2/lower.mini`) & Validator
- Perform once for all backends:
  - Reachability / dead-function pruning (including reachable `MiniSTD`
    functions) in deterministic declaration order.
  - `--reference` option: when enabled, lower soft-override `MiniSTD` functions
    (`number_add`, `number_mul`, `list_copy`, etc.) using their pure Mini bodies
    instead of backend fast-path overrides.
  - Short-circuit `&&` and `||` desugaring into structured `MIR_IF` + temp
    binding + `MIR_CHECK_BOOL` on `dyn` RHS.
  - Left-to-right Selective ANF flattening of call arguments and binary
    operands.
  - `MIR_WHILE` condition prelude lowering (eliminating `emit-c`'s
    `MINI_ID(condition_N)` helper hoisting).
  - Global `check_init` elision when statically proven initialized before read.
  - Explicit `return 0` normalization on function fallthrough.
- Add `mir_validate(program)` verifying structured nesting, valid local/global
  slot references, and balanced operands.

### Stage 3 Verification Gate
- `--dump-ir` produces valid, deterministic `MiniIR` across 100% of `cases/`
  and `tools/`, passing `mir_validate` and `.mir` round-trip serialization.

---

## Stage 4 — Thin Backends on `MiniIR` (`emit-c.mini` & `emit-js.mini`)

### 4.1 `libs/compiler/v2/emit-c.mini`
- Lower `MiniIR` mechanically to C11 — no AST walking, no reachability pass, no
  `c_guard_depth`, no `binding_orders`, and no `MINI_ID(condition_N)` helper
  hoisting.
- `MIR_WHILE(prelude, cond, body)` lowers cleanly to:
  ```c
  for (;;) {
      /* prelude */
      if (!cond.boolean) break;
      /* body */
  }
  ```
- Use `MiniIR` kind hints to skip redundant `.kind != MINI_ID(kind_*)` checks
  where statically known.
- **Callee-prologue `0`-padding in C host wrappers:** Ensure all `MiniRT` / C
  host intrinsic wrappers read missing arguments (`params.count <= i`) as
  numeric `0` rather than failing with `return 1` (preserving cases such as
  `024-002-list-at-missing-index.mini`).
- **Embeddable C library mode (`--library` / `#ifndef MINI_NO_MAIN`):** Support
  emitting generated C without `int main(int argc, char **argv)` plus a clean
  C-callable entry API in the companion `.h` so Stage 7.3 can produce real
  embeddable `minivm.c/.h`, `mini-ir-run.c/.h`, and `mini-eval.c/.h` libraries.

### 4.2 `libs/compiler/v2/emit-js.mini`
- Emit readable JavaScript directly from `MiniIR` (Selective ANF keeps pure
  expressions nested; emit clean `while (cond)` when `cond_prelude_stmts` is
  empty; support `--reference` mode and safe single-evaluation inline lowering).
- **Callee-prologue `0`-padding in JS:** Emit JS default parameters
  (`function f(a = 0, b = 0)`) and default missing arguments to `0` in JS host
  wrappers — preserving exact `arguments.length` for `fn_args()`.
- Support **both** `--program-only` output modes via flags for CLI and browser
  playground inspection:
  - `--program-only` / `--program-only=ast`: emits clean source-shape JS
    directly from `MiniAST` (no `$mini_file_0` wrappers, no ANF temps).
  - `--program-only=ir`: emits the lowered entry-file JS from `MiniIR` (showing
    ANF flattening, short-circuit lowering, and kind-hinted ops).
- Resolve names against the full import graph in both views. Display only
  entry-file output.

### 4.3 Browser Compiler and Runtime Proof

- Produce an importable browser JS compiler artifact from a dedicated v2
  library entry. Use `modules_load` with an in-memory source map. Exercise the
  compiler without patching generated CLI source or installing Node globals.
- Provide a browser runtime adapter for emitted programs. Specify stdin, args,
  stdout, stderr, exit status, canvas, and audio. Report unavailable host
  operations through the same runner interface.
- Use a separate v2 build to smoke-test compilation, multi-file imports, terminal
  execution, and Play rendering. The live site continues to use v1 through
  Stage 5.

### Stage 4 Verification Gate
- `minic v2` passes 100% of `cases/` (JS + native C11, including
  `test/reference.test.mini`) and reaches 3-generation self-hosting fixed points
  on both JS and C11.
- The separate v2 browser build passes the compiler and runner smoke cases
  from Stage 4.3.

---

## Stage 5 — Freestanding `MiniRT` (No-`libc` Core Runtime) & Pure `MiniSTD`

Separate the 3 runtime layers cleanly and remove system `libc` from the core
runtime.

### 5.1 Freestanding `MiniRT` Core + Thin Platform Edge
- **Freestanding C11 headers only:** `<stdint.h>`, `<stdbool.h>`, `<stddef.h>`,
  `<limits.h>`, and `<float.h>` (preserving `MINI_ID(number)` as IEEE-754
  `double` with `_Static_assert(FLT_RADIX == 2 && DBL_MANT_DIG >= 53, ...)` for
  fractional values such as Play `dt` and `number_floor`).
- **Freestanding `MiniRT` core (zero `libc`):**
  - Memory & byte ops: `mini_memcpy`, `mini_memmove`, `mini_memset`,
    `mini_memcmp`, `mini_strlen`.
  - Freelist / size-class allocator over `mini_host_mem_grow` (with optional
    per-invocation or per-frame arena reset so long-lived `LSP` and 60 FPS
    `MiniVM` hosts do not leak unboundedly) backing `MINI_ID(vec)`,
    `text_buffer`, `list`, and `map`.
  - Deterministic safe-integer decimal formatting/parsing (`mini_i64_to_str`,
    `mini_str_to_i64`), freestanding in-place sort (replacing `qsort` in map
    JSON serialization), UTF-8 scalar-value ops, and JSON serialization — zero
    `snprintf`, `strtod`, `qsort`, `abort`, or locale-dependent `libc` calls.
  - Buffered output wrapper over `mini_host_write` (flushed on normal exit,
    error exit, and before `process_spawn`).
- **Layer 1 — Thin platform edge (~6 primitives, guarded for hosted builds):**
  1. `mini_host_write(fd, ptr, len)` (stdout / stderr)
  2. `mini_host_read(fd, ptr, cap)` (stdin)
  3. `mini_host_exit(code)` (also replaces `abort()` traps)
  4. `mini_host_clock_ms()`
  5. `mini_host_mem_grow(bytes)`
  6. Optional hosted OS adapters (`file_*`, `path_*`, `directory_*`,
     `process_*`) isolated behind `#if !defined(MINI_FREESTANDING)`.
- **Layer 2 — Freestanding `MiniRT` Intrinsics (`CALL_HOST` table):**
  Explicit runtime primitives that cannot be written in pure Mini (or require
  native performance): `value_kind`, core `list_*` (including sparse-gap
  inspection for JSON), core `map_*`, core `text_*` (including `text_find_from`
  / `text_slice`), `hash_sha256`, and fast `number_mul`/`div`/`mod`/`floor`
  (avoiding $O(|b|)$ repeated-addition loops in `MiniVM`/`emit-c`, while
  `--reference` retains `libs/core/number.mini`).

### 5.2 `MiniSTD` and `#intrinsic` Boundary Verification
- Keep algorithmic library functions (`list_contains`, `list_reverse`,
  `text_split`, JSON helpers, etc.) as pure Mini compiled through `MiniIR` so
  compiled `.mir` / `.mbc` artifacts are self-contained and require zero
  `MiniSTD` inside `MiniVM`.
- Verify that every `#intrinsic fn ...;` in `libs/core/*.mini` maps to a
  freestanding `MiniRT` intrinsic or Layer-1 host hook (keyed by
  `(canonical_module, name)`), and every `#intrinsic fn ... { ... }` runs its
  pure-Mini body under `--reference` and its fast override otherwise.
- Check the same observable library behavior on JS and C11, including
  `--reference` where a fallback exists. Exercise hosted primitives on targets
  that provide their host hooks.

### Stage 5 Verification Gate
- Core `MiniRT` compiles cleanly with `-std=c11 -Wall -Wextra -Werror` and
  `-ffreestanding` (excluding hosted file/process adapters).
- All native cases and C bootstrap parity pass identically on v2.

---

## Stage 6 — Tooling & Playground Cutover, Benchmark Comparison, and Legacy v1 Retirement

Execute only after `minic v2` passes 100% of `cases/` (JS + native C11) and
reaches 3-generation self-hosting fixed points on both JS and C11.

### 6.1 Cut Over Tooling, Bootstrap & Browser Playground to v2
- Switch all v1 compiler consumers onto v2:
  - `tools/compiler.mini` and `libs/tools/bootstrap.mini`
  - `libs/tools/lang-server.mini`, `libs/tools/format.mini`,
    `libs/tools/check-source.mini`, and `libs/tools/mini.mini`
  - `site/build.ts` and `site/playground/worker.js` use the Stage 4 browser
    compiler artifact, in-memory sources, and browser runtime adapter. Remove
    the generated-source rewrites and Node shims.
  - `test/ast.test.mini` and `config/versions.json` (`ast` schema version bump)
  - Refresh the 29 `.expected.js` fixtures (and any target-neutralized native
    `.stderr` diagnostics) intentionally as part of cutover.
- **Bootstrap fixed-point transition (`gen1 != gen2 == gen3`):** Because
  emitted JS changes at cutover, `gen1` (built by v1) will differ from `gen2`
  (built by v2); promote `gen2`, then verify `gen2 == gen3` via
  `libs/tools/verify.mini` and `node tools/c-bootstrap.ts` (4-way JS/C matrix).

### 6.2 Before vs. After Benchmark & Metrics Comparison
- Re-run the exact Stage 0 benchmark suite (`./bin/mini bench`,
  `application-performance.ts`, `runtime-performance.ts`, `c-bootstrap.ts`,
  LOC/sizes, and `LSP`/`format`/`check-source` latency) on v2 and publish a
  side-by-side before/after comparison.

### 6.3 Retire Legacy v1 Codebase
- Verify existing browser behavior and published links on the v2 build before
  removing v1. Website tooling, inspector, and UX upgrades can ship after
  cutover.
- Promote `libs/compiler/v2/*` into `libs/compiler/` (updating imports cleanly)
  and remove the entire legacy v1 compiler implementation, `tools/compiler-v2.mini`,
  and temporary `--v2` dispatch flags.
- Update `docs/compiler.md`, `docs/ast.md`, `docs/parser.md`, and
  `config/versions.json` to reflect the unified pipeline.

### Stage 6 Verification Gate
- Zero legacy v1 compiler files or `--v2` bridge flags remain.
- `./bin/mini check`, `./bin/mini test`, `./bin/mini test native`, browser
  playground / site tests, and 3-generation JS + C bootstrap fixed points all
  pass.
- Verify terminal streams and exit status and Play canvas and audio at both
  the site root and `/Mini/`. Exercise every link mode already shipped at
  cutover, including docs, module, sample, snippet, and share links where
  available.

---

## Stage 7 — Portable 3-Tier Execution (`MiniCode` & `MiniVM`)

Build a compact, portable bytecode stack VM written in Mini and compiled via
`emit-c --library` so developers can execute Mini without Node.js or a C
compiler across three footprint tiers (superseding the runner design in
`.agents/plans/c-target-and-embedding.md`).

### 7.1 `MiniCode` Bytecode Compiler (`libs/compiler/bytecode.mini`)
- One-way lowering (~80–120 lines) from structured `MiniIR` to a compact ~20-opcode
  stack bytecode (`.mbc`):
  `PUSH_CONST`, `LOAD_LOCAL`, `STORE_LOCAL`, `LOAD_GLOBAL`,
  `LOAD_GLOBAL_CHECKED` (enforcing `check_init` parity with `MiniIR` on
  conditionally executed global reads), `STORE_GLOBAL`, `ADD_NUM`, `ADD_TEXT`,
  `ADD_DYN`, `SUB`, `EQ`, `NEQ` (or `EQ` + `NOT`), `LT`, `LE`, `GT`, `GE`,
  `NOT`, `CHECK_BOOL`, `JMP`, `JMP_IF_FALSE`, `CALL`, `CALL_HOST`, `FN_ARGS`,
  `POP`, `RET`.
- Use a bitwise-free binary/byte-list framing format (div/mod varint encoding
  using fast `MiniRT` integer ops) since Mini has no bitwise operators.
- Reachable `MiniSTD` functions are already compiled into `.mbc`, so `.mbc` is
  completely self-contained.
- Expose `--dump-code` (via `minicode_format(code)`) alongside `--dump-tokens`,
  `--dump-ast`, and `--dump-ir` for readable `MiniCode` bytecode disassembly.

### 7.2 `MiniVM` Engine (`libs/compiler/vm.mini`)
- Compact stack-machine interpreter written in Mini executing `MiniCode` over
  freestanding `MiniRT` + ~6 host hooks.
- **Strict purity constraint:** `vm.mini` calls only `MiniRT` primitives (never
  `MiniSTD` helpers like `list_pop_back` or `text_slice`), so `emit-c`
  reachability pruning keeps `minivm.c` free of `MiniSTD`, frontend code, and
  `libc`.

### 7.3 Three Tree-Shaken Deployment Tiers (Compiled via `emit-c --library`)
Because `emit-c` prunes unreachable functions, three thin entry points produce
three exact-sized native/embeddable C11 artifacts from the same codebase:

1. **Tier 3 — `MiniVM` Only (`minivm.c + minivm.h`, smallest C footprint):**
   Executes precompiled `.mbc` (`MiniCode`) directly. Contains only the VM loop
   + freestanding `MiniRT` + ~6 host hooks.
2. **Tier 2 — `MiniIR` Runner (`mini-ir-run.c + .h`):**
   Loads portable `.mir`, compiles `MiniIR -> MiniCode`, and executes in
   `MiniVM` (no lexer, parser, AST, or checker).
3. **Tier 1 — `MiniEval` / Portable `mini run` (`mini-eval.c + .h`):**
   Parses `.mini` source in-place (`MiniLex -> MiniAST -> MiniModules ->
   MiniCheck -> MiniIR -> MiniCode -> MiniVM`) with zero Node.js and zero `cc`.

### Stage 7 Verification Gate
- Differential parity suite confirms identical stdout/stderr/exit status across
  `emit-js`, AOT `emit-c`, Tier 1 `MiniEval`, Tier 2 `MiniIR` runner, and
  Tier 3 `MiniCode` (`MiniVM`) on all `cases/`.
- Measure and document binary sizes and startup/runtime benchmarks across AOT
  C11 vs. Tiers 1–3.

---

## Separate Standard Library Milestone

The compiler stages preserve the existing `core/…`, `util/…`, and `extra/…`
imports under `libs/`. Here `MiniSTD` describes portable Mini implementations.
The [standard library release](../../docs/functions.md) has its own `std`
version, currently unassigned, and its source belongs under `std/`.

Before the first `std` release, select its public modules and functions,
including the primitives and host capabilities they depend on. Plan how
existing imports resolve to a single module identity if their source moves.
Verify that resolution in the CLI, browser, and bootstrap, preserve module
links by logical import path, and ship the matching library source with each
compiler and website build that uses it. Keep the relocation and first
release separate from Stage 6.

## Future Direction (Out of Scope Today, Enabled by Construction)

- **Direct `MiniIR -> .wasm` (`emit-wasm.mini`):**
  - `MiniIR`'s strict structured `MIR_IF` / `MIR_WHILE` maps 1-to-1 to
    WebAssembly `if`/`else`/`loop`/`block`/`br`/`br_if` with **zero
    Relooper/Stackifier**.
  - Freestanding `MiniRT` + the ~6 `mini_host_*` edge hooks run directly on
    `wasm32-unknown-unknown` (browser playground without JS codegen) or
    `wasm32-wasi` (CLI), with optional `wasm-opt` for downstream SSA
    optimization.
