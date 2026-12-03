---
name: compiler-pipeline-and-tooling
status: proposed
created: 2026-12-03
---

# Mini Compiler Pipeline, MiniIR, MiniRT/MiniSTD, MiniVM, and Tooling Plan

## Mission

Refactor Mini's compiler and developer tooling onto a clean, textbook, staged
pipeline — **without changing Mini's language syntax or runtime semantics** —
so that:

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
4. **Clean `MiniSTD` vs. Freestanding `MiniRT` separation:**
   - **`MiniSTD`** (`libs/core/`, `libs/util/`) is pure Mini code compiled
     directly into user programs (`MiniIR` / `MiniCode`) — never bundled inside
     `MiniVM`.
   - **`MiniRT`** is the tiny **freestanding** C11 runtime substrate (zero
     system `libc`: tagged values, arena allocator, byte/UTF-8/integer
     primitives) plus ~6 thin `mini_host_*` edge hooks — shared by AOT `emit-c`,
     embedded `MiniVM`, and future `wasm32`.
5. **Portable 3-tier execution (`MiniEval` / `MiniIR` / `MiniCode`):**
   Developers get both ahead-of-time native speed (`emit-c`) and instant,
   zero-Node, zero-`cc` portable execution (`MiniVM`) across three tree-shaken
   deployment tiers, down to the smallest possible C11 VM footprint.

---

## Guiding Principles & Non-Negotiables

1. **Zero language syntax or semantic changes:** Every existing `.mini`
   program, case fixture under `cases/`, sample, playground example, and VS Code
   grammar continues to work identically.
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
7. **Parallel `v2` track until full parity (zero broken commits):** Build the
   new compiler pipeline in parallel under `libs/compiler/v2/` (selectable via
   `--v2` / dedicated v2 entry points) while keeping the existing v1 compiler,
   CLI tools, and browser playground untouched and 100% green. Only after
   `minic v2` generates both JS and C11 with full test parity and 3-generation
   self-hosting fixed points do we cut over tooling and the browser playground,
   compare before/after benchmarks, and retire the entire legacy v1 compiler.
8. **Measured before/after benchmarks:** Record a reproducible baseline before
   Stage 1 and compare against v2 across compiler complexity/LOC, compile and
   bootstrap speed, generated artifact size, Mini app runtime performance (JS
   and C11), and tooling latency (`LSP`, `format`, `check`).
9. **Self-hosting fixed point at every atomic commit:** Never revive a
   handwritten compiler; regenerate bootstrap artifacts from Mini sources and
   verify `./bin/mini check`, `./bin/mini test`, and C bootstrap parity at every
   stage boundary.

---

## Target Architecture (Parallel `libs/compiler/v2/` Track -> Full Cutover)

During Stages 1–5, all new compiler modules live under `libs/compiler/v2/`
while legacy `libs/compiler/*.mini` remains frozen as the active baseline. In
Stage 6, v2 is promoted to `libs/compiler/` and legacy v1 is removed.

```text
Source (.mini) + MiniSTD (libs/core/, pure Mini)
  │
  ▼
MiniLex        libs/compiler/v2/lexer.mini      (tokens, source spans, trivia/comments)
  │
  ▼
MiniAST        libs/compiler/v2/ast.mini        (pure syntactic AST, per-file)
               libs/compiler/v2/parser.mini     (recursive descent only; zero checking)
  │
  ▼
MiniModules    libs/compiler/v2/modules.mini    (import graph, DeclIndex, postorder init)
  │
  ▼
MiniCheck      libs/compiler/v2/check.mini      (scopes, arity, read-before-init,
  │                                              shallow value kinds, multi-diagnostics)
  ├───────────────► Tooling (in-process): LSP, Formatter, Checker, --dump-ast
  ▼
MiniIR         libs/compiler/v2/mir.mini        (tiny structured untyped IR + validator + .mir)
               libs/compiler/v2/lower.mini      (AST -> MiniIR: Selective ANF, reachability,
  │                                              short-circuiting, init guards, kind hints)
  ├───────────────► --dump-ir
  ├───► emit-js.mini        (thin readable JS printer)
  ├───► emit-c.mini         (thin C11 printer + freestanding MiniRT)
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
- `MiniIR` (`compiler/v2/mir`, `compiler/v2/lower`): `lower_program(checked)`,
  `mir_validate(mir)`, `mir_serialize(mir)`, `mir_deserialize(text)`,
  `mir_format(mir)`
- `Backends` (`compiler/v2/emit-js`, `compiler/v2/emit-c`): `emit_js_from_mir(mir)`,
  `emit_c_from_mir(mir, header_name)`
- `MiniCode` & `MiniVM` (`compiler/v2/bytecode`, `compiler/v2/vm`):
  `minicode_compile(mir)`, `minicode_encode(code)`, `minicode_decode(bytes)`,
  `minivm_run(code, host_adapter)`
- `Tooling Engines` (`tools/format`, `tools/lang-server`, `tools/check`):
  importable library functions (`format_source(text, name)`,
  `lsp_analyze_document(uri, text, workspace_cache)`) wrapped by thin CLI
  drivers in `tools/*.mini`.

---

## Stage 0 — Baseline Benchmark & Metrics Snapshot (Before v2)

Before writing v2 code, capture a reproducible baseline of the current v1
compiler, tooling, and Mini apps so every improvement (or regression) is
measured objectively before retiring v1.

### 0.1 Benchmark Suite & Metrics to Record
- **Existing benchmark harness:** Run `./bin/mini bench` and save the baseline
  JSON report (covers benchmark cases under `cases/`).
- **Compiler & tooling size/complexity:** Record file counts and LOC across
  `libs/compiler/`, `libs/tools/`, and `tools/`.
- **Compile & bootstrap speed:**
  - Time to compile `tools/compiler.mini` to JS and to C11.
  - Time to compile generated C11 with `cc -std=c11 -O2` and full JS + C
    3-generation self-hosting bootstrap time.
- **Generated artifact size & Mini app runtime:**
  - Byte sizes of generated `.js`, `.c`, `.h`, and native binaries for
    `tools/compiler.mini` and representative Mini samples/apps.
  - Wall-clock runtime of Mini apps under both Node JS and native C11.
- **Tooling latency & capabilities:**
  - `LSP` single-document analysis latency (currently subprocess `node
    dist/compile.js` + temp files, 1 diagnostic max).
  - `format` and `check` latency on `tools/compiler.mini` and the full repo.
  - Memory footprint / peak RSS where relevant.

### Stage 0 Verification Gate
- Baseline report saved with exact reproducible commands so Stage 6 can re-run
  the identical suite on v2.

---

## Stage 1 — Pure Library-First Frontend (`MiniLex` / `MiniAST` / `MiniModules` / `MiniCheck`)

Build the separated frontend in `libs/compiler/v2/` while keeping v1 untouched.

### 1.1 Pure Non-Exiting `MiniLex` (`libs/compiler/v2/lexer.mini`)
- Tokenize one source string into tokens with spans and optional comment trivia,
  returning `{ok, tokens, diagnostics}` with zero `process_exit` calls.

### 1.2 Pure Syntactic `MiniAST` & `parser.mini` (`libs/compiler/v2/ast.mini`, `parser.mini`)
- Parse one file's token stream into a pure syntactic `MiniAST` with zero scope
  maps, zero shallow `value_kind` checks, zero `fn_args()` capture tracking,
  zero file-order sorting, and zero raw-token pre-scanning.
- Return `{ok, ast, diagnostics}` with error recovery where practical.

### 1.3 Per-File `MiniModules` (`libs/compiler/v2/modules.mini`)
- Replace `lex_expand_imports` token-list splicing with per-file parsing: each
  imported file is lexed and parsed once into its own `MiniAST`.
- Accept an in-memory source-map / reader adapter (no hardcoded `file_read`).
- Build a lightweight `DeclIndex` (top-level `fn` signatures, top-level
  bindings, file order) and postorder initialization list without scanning raw
  tokens.

### 1.4 Standalone `MiniCheck` (`libs/compiler/v2/check.mini`)
- Perform all semantic validation over `MiniModules`:
  - Top-level and block scope resolution, shadowing, and duplicate checks.
  - Function arity and call checks, `fn_args()` capture detection.
  - Shallow `value_kind` propagation (`number`, `text`, `boolean`, `list`,
    `map`, `unknown`) and operator kind diagnostics.
  - Static unconditional read-before-init detection (shared across all targets).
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

## Stage 2 — Unified In-Process Tooling Libraries (`LSP`, `Formatter`, `Checker`, CLI Dumps)

Build library-first tooling engines backed by v2 (`MiniLex -> MiniAST ->
MiniModules -> MiniCheck`) and wire opt-in CLI inspection flags.

### 2.1 In-Process `LSP` Engine
- Replace temporary-file creation, `node dist/compile.js` subprocess spawning,
  and stderr text parsing with direct in-process calls to `MiniLex`, `MiniAST`,
  `MiniModules` (with in-memory open-document overrides + file cache), and
  `MiniCheck`.
- Surface **all** diagnostics (errors + warnings) in one pass; power
  go-to-definition, hover docs (`///` comments attached via token spans), and
  completion from `DeclIndex` + `MiniAST`.

### 2.2 Single-Pass `Formatter` Library
- Expose pure `format_source(text, name)` returning `{ok, text, diagnostics}`.
- Validate input syntax with `parser_parse_file` on the single file instead of
  re-lexing and expanding all imports.

### 2.3 CLI Inspection Flags
- Expose `--v2`, `--dump-tokens`, `--dump-ast`, and (after Stage 3) `--dump-ir`
  as clean JSON/text inspection modes for debugging, teaching, and
  language-builder workflows.

### Stage 2 Verification Gate
- Tooling parity tests confirm v2 LSP and formatter match or exceed v1 behavior
  with zero compiler subprocess spawns.

---

## Stage 3 — Tiny Structured `MiniIR` (`mir.mini` + `lower.mini`)

Introduce a small, untyped, strictly structured mid-level IR (~250–350 lines of
Mini) that owns all target-neutral lowering once.

### 3.1 `MiniIR` Schema & Portable `.mir` Format (`libs/compiler/v2/mir.mini`)
- **Program:**
  - `globals`: ordered list of top-level global slot descriptors (`id`, `name`,
    `file_order`, `needs_init_guard`).
  - `functions`: reachable user + `MiniSTD` functions (`name`, `params`,
    `captures_args`, `body` statements) + synthesized `file_init_N` functions +
    `entry` call order.
  - `host_calls`: set of referenced low-level runtime/host primitives (so
    backends only emit needed `MiniRT` / host fragments).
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
    functions).
  - Short-circuit `&&` and `||` desugaring into structured `MIR_IF` + temp
    binding.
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

### 4.2 `libs/compiler/v2/emit-js.mini`
- Emit readable JavaScript directly from `MiniIR` (Selective ANF keeps pure
  expressions nested and human-readable).
- Keep `--program-only` for the browser playground clean.

### Stage 4 Verification Gate
- `minic v2` passes 100% of `cases/` (JS + native C11) and reaches
  3-generation self-hosting fixed points on both JS and C11.

---

## Stage 5 — Freestanding `MiniRT` (No-`libc` Core Runtime) & Pure `MiniSTD`

Separate low-level runtime storage/primitives (`MiniRT`) from pure-Mini
standard-library functions (`MiniSTD`) and remove `libc` from the core runtime.

### 5.1 Freestanding `MiniRT` Core + Thin Host Edge
- **Freestanding `MiniRT` (compiler headers only: `<stdint.h>`, `<stdbool.h>`,
  `<stddef.h>`, `<limits.h>`):**
  - Memory & byte ops: `mini_memcpy`, `mini_memmove`, `mini_memset`,
    `mini_memcmp`, `mini_strlen`.
  - Bump/freelist arena allocator backing `MINI_ID(vec)`, `text_buffer`,
    `list`, and `map` (growing via `mini_host_mem_grow` instead of scattered
    `malloc`/`realloc`/`free`).
  - Deterministic safe-integer decimal formatting/parsing (`mini_i64_to_str`,
    `mini_str_to_i64`), UTF-8 scalar-value ops, and JSON serialization — zero
    `snprintf`, `strtod`, or locale-dependent `libc` calls.
- **Thin platform edge (~6 primitives, guarded for hosted OS builds):**
  1. `mini_host_write(fd, ptr, len)` (stdout / stderr)
  2. `mini_host_read(fd, ptr, cap)` (stdin)
  3. `mini_host_exit(code)`
  4. `mini_host_clock_ms()`
  5. `mini_host_mem_grow(bytes)`
  6. Optional hosted OS adapters (`file`, `path`, `process`, `exec-path`)
     isolated behind `#if !defined(MINI_FREESTANDING)`.

### 5.2 Pure `MiniSTD` (`libs/core/`) & `#intrinsic` Primitive Marking
- Keep algorithmic library functions (`list_contains`, `list_reverse`,
  `text_split`, JSON helpers, etc.) as pure Mini compiled through `MiniIR` so
  compiled `.mir` / `.mbc` artifacts are self-contained and require zero
  `MiniSTD` inside `MiniVM`.
- **Co-located primitive marker (`/// #intrinsic` doc-comment bridge):** Mark
  required `MiniRT` / host primitive declarations right inside their `///`
  doc-comment block in `libs/core/*.mini` as a standalone single-line directive
  (at the start, middle, or end of the `///` block):
  ```mini
  /// Read all standard input as UTF-8 text.
  /// #intrinsic
  fn io_read_all() {
      return process_panic("io_read_all requires a host implementation");
  }
  ```
  - **v1 compatibility:** Legacy v1 treats `/// #intrinsic` as part of the
    ordinary `///` doc comment without breaking doc-comment attachment (zero
    syntax change during Stages 1–6).
  - **v2 single source of truth:** `MiniAST` / `MiniModules` extracts
    standalone `/// #intrinsic` lines from the declaration's doc block (and
    strips them from LSP hover prose), so required primitives live beside their
    declarations instead of in a drifting central magic-name list, and
    `MiniIR` / `MiniCode` lower them cleanly to `MIR_CALL(..., is_host)` /
    `CALL_HOST(id)`.
  - **Post-v1 promotion (after Stage 6):** Once v1 is retired, promote it into
    bodyless function header syntax as a dedicated, versioned language
    increment following `docs/evolving-language.md`:
    ```mini
    #intrinsic fn io_read_all();
    ```

### Stage 5 Verification Gate
- Core `MiniRT` compiles cleanly with `-std=c11 -Wall -Wextra -Werror` and
  `-ffreestanding` (excluding hosted file/process adapters).
- All native cases and C bootstrap parity pass identically on v2.

---

## Stage 6 — Tooling & Playground Cutover, Benchmark Comparison, and Legacy v1 Retirement

Execute only after `minic v2` passes 100% of `cases/` (JS + native C11) and
reaches 3-generation self-hosting fixed points on both JS and C11.

### 6.1 Cut Over Tooling & Browser Playground to v2
- Switch `tools/compiler.mini`, `libs/tools/lang-server.mini`,
  `libs/tools/format.mini`, `libs/tools/check.mini`, and the browser playground
  (`site/`) to use the v2 compiler and tooling libraries by default.
- Regenerate `dist/` bootstrap artifacts from v2 and verify 3-generation fixed
  points on both JS and C11.

### 6.2 Before vs. After Benchmark & Metrics Comparison
- Re-run the exact Stage 0 benchmark suite on v2 and publish a side-by-side
  before/after comparison covering:
  - Compiler & tooling LOC / file count.
  - Compile speed (JS & C11) and full self-hosting bootstrap time.
  - Generated `.js` / `.c` / binary sizes and Mini app runtime performance.
  - Tooling latency (`LSP`, `format`, `check`) and diagnostic quality.

### 6.3 Retire Legacy v1 Codebase
- Promote `libs/compiler/v2/*` into `libs/compiler/` (updating imports cleanly)
  and remove the entire legacy v1 compiler implementation and temporary `--v2`
  bridge flags.
- Update `docs/compiler.md`, `docs/ast.md`, `docs/parser.md`, and
  `config/compiler.json` to reflect the unified pipeline.

### Stage 6 Verification Gate
- Zero legacy v1 compiler files or bridge flags remain.
- `./bin/mini check`, `./bin/mini test`, `./bin/mini test native`, browser
  playground checks, and 3-generation JS + C bootstrap fixed points all pass.

---

## Stage 7 — Portable 3-Tier Execution (`MiniCode` & `MiniVM`)

Build a compact, portable bytecode stack VM written in Mini and compiled via
`emit-c` so developers can execute Mini without Node.js or a C compiler across
three footprint tiers (superseding the runner design in
`.agents/plans/c-target-and-embedding.md`).

### 7.1 `MiniCode` Bytecode Compiler (`libs/compiler/bytecode.mini`)
- One-way lowering (~80–120 lines) from structured `MiniIR` to a compact ~20-opcode
  stack bytecode (`.mbc`):
  `PUSH_CONST`, `LOAD_LOCAL`, `STORE_LOCAL`, `LOAD_GLOBAL`, `STORE_GLOBAL`,
  `ADD_NUM`, `ADD_TEXT`, `ADD_DYN`, `SUB`, `EQ`, `LT`, `LE`, `GT`, `GE`, `NOT`,
  `JMP`, `JMP_IF_FALSE`, `CALL`, `CALL_HOST`, `FN_ARGS`, `POP`, `RET`.
- Reachable `MiniSTD` functions are already compiled into `.mbc`, so `.mbc` is
  completely self-contained.

### 7.2 `MiniVM` Engine (`libs/compiler/vm.mini`)
- Compact stack-machine interpreter written in Mini executing `MiniCode` over
  freestanding `MiniRT` + ~6 host hooks.
- Zero `MiniSTD`, zero lexer/parser/AST/checker, and zero `libc` inside `MiniVM`.

### 7.3 Three Tree-Shaken Deployment Tiers (Compiled via `emit-c`)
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

## Future Direction (Out of Scope Today, Enabled by Construction)

- **Direct `MiniIR -> .wasm` (`emit-wasm.mini`):**
  - `MiniIR`'s strict structured `MIR_IF` / `MIR_WHILE` maps 1-to-1 to
    WebAssembly `if`/`else`/`loop`/`block`/`br`/`br_if` with **zero
    Relooper/Stackifier**.
  - Freestanding `MiniRT` + the ~6 `mini_host_*` edge hooks run directly on
    `wasm32-unknown-unknown` (browser playground without JS codegen) or
    `wasm32-wasi` (CLI), with optional `wasm-opt` for downstream SSA
    optimization.
