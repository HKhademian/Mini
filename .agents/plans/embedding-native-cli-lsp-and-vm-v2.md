# Mini Next-Horizon Plan: Stateful C Embedding (`libminivm`), `.mico` v2 Debugger & Superinstructions, Multi-File LSP, Native CLI, and Final Contracts

Status: **Completed (`Stages S5–S9`, 2026-12-04, commits `e2d25fe` → `ee20c24` + final docs/verification).** All 5 stages implemented and verified: multi-instance zero-global C11 `libminivm` (`embed/minivm.h` + `host_ext_call`), `.mico` v2 debug line tables + 5 jump-safe VM superinstructions (`1.80×` loop speedup) + Playground breakpoints/source-sync/Download `.mico`, multi-file LSP (`documentSymbol`, `references`, cross-file hover/def, `rootUri`, live VFS), zero-Node native CLI toolchain (`mini build --native`, `6.7×` faster cold startup), accepted pass-by-sharing contract (**0 pending tests**), and `mini doc` + `mini help`. Builds directly on the completed `Stages S1–S4` foundation ([`runtime-opt-wasm-vm-and-projects.md`](runtime-opt-wasm-vm-and-projects.md), commits `584eeb1` → `2b3d01c`).

> [!NOTE]
> **Lean Architecture Guardrail:** Mini stays small (~8–9k core compiler LOC, strictly 3 backends: `JS`, `C11`, `MiniVM`, zero external runtime/build dependencies, deterministic JS + `-O3` C11 fixed points). Every stage below extends existing compiler/runtime/tooling modules instead of adding parallel parsers, 4th backends, or third-party packages.

---

## 1. Guiding Principles & Non-Negotiables

1. **Preserve the 3-backend & zero-dependency core:** No handwritten C parser/interpreter, no 4th backend, no npm runtime dependencies. WebAssembly embedding reuses freestanding C11 (`-ffreestanding -DMINI_FREESTANDING`) via `clang --target=wasm32`.
2. **Preserve single-file zero-manifest DX and JS snapshot stability:** Single-file `mini run script.mini` and golden `.expected.js` tests keep working unchanged.
3. **Every new capability is self-hosted in Mini first:** C ABI glue lives in `libs/mini/compiler/emit-c*` and tiny generated headers; VM logic, bytecode codec, LSP, `mini doc`, `mini help`, and native build orchestration live in `libs/` and `tools/`.
4. **Zero mutable global state in embeddable C11:** Every runtime instance owns its own `MINI_ID(context)` (variables, string buffer, lists, maps, UTF-8 cache, host vtable + `userdata`, and per-instance freestanding arena). Hosts can instantiate arbitrarily many isolated `mini_vm` / `mini_context` objects simultaneously — with independent callbacks, memory budgets, and lifecycles — and no file-scope mutable `static` state.
5. **Atomic commits & hard exit gates:** Each step lands as one clean commit after passing its gate checks (`./bin/bootstrap`, `./bin/mini check`, `./bin/mini test`, `node tools/c-bootstrap.ts --fast`, and stage-specific Node/C11 tests).

---

## 2. Execution Sequencing & Architecture Overview

```text
Stage S5 (Stateful libminivm C ABI + Custom Host Callbacks + WASM Proof)
  └─> Stage S6 (.mico v2 Debug Line Tables + VM Superinstructions + Playground Breakpoints/.mico Export)
        └─> Stage S7 (Multi-File LSP: Cross-File Def/Hover/Symbols/Refs + Workspace mini.json)
              └─> Stage S8 (Zero-Node Native CLI Build & Distribution via C11 Backend)
                    └─> Stage S9 (Finalize Parameter-Passing Contract + mini doc + mini help + Final Audit)
```

Dependencies between stages are deliberately light: `S5` and `S6` make `MiniVM` a production-grade Lua-like embeddable scripting engine; `S7` and `S8` make Mini a fast, zero-Node standalone developer toolchain; `S9` closes every remaining open contract in `docs/` (leaving **0 pending tests**).

---

## 3. Stage S5 — Multi-Instance Stateful C Embedding API (`libminivm`), Custom Host Callbacks & WASM Proof

Turn `MiniVM` from a one-shot stdin runner (`mini_run_program`) into a **multi-instance, zero-global-state**, re-entrant, Lua-like C embedding library capable of running arbitrarily many isolated script contexts simultaneously inside game loops, plugin hosts, and freestanding WebAssembly modules (`S5.1 -> S5.2 -> S5.3`).

### Step S5.1 — Multi-Instance `MINI_ID(context)`, Per-Instance Arena/Host Vtable & Exported Functions
- Eliminate all mutable file-scope C globals from generated C11 runtime code ([`libs/mini/compiler/emit-c/freestanding.mini`](../../libs/mini/compiler/emit-c/freestanding.mini) and [`libs/mini/compiler/emit-c.mini`](../../libs/mini/compiler/emit-c.mini)) — keeping only read-only `static const` literal pools:
  - Move freestanding allocator heads (`free_head`, `all_head`, plus `mem_grow`/`exit`/`userdata` pointers) into a per-instance `MINI_ID(arena)` struct embedded inside `MINI_ID(context)`.
  - Attach `MINI_ID(arena) *arena;` to `MINI_ID(vec)` (set to `&ctx->arena` for all context-owned buffers, lists, and maps; `NULL` falls back to hosted `malloc`/`free` or Layer-1 `mini_host_mem_grow` so standalone C host tests like [`cases/native/value-constructors.c`](../../cases/native/value-constructors.c) keep working unchanged). Update the ~11 `MINI_ID(alloc)`/`calloc`/`realloc`/`free` call sites across `emit-c.mini`, `list.mini`, `map.mini`, and `display.mini` to route through `MINI_ID(arena_alloc)(arena, ...)` / `MINI_ID(arena_free)(arena, ...)`.
  - Keep a thin `mini_arena_reset(void)` compatibility shim for legacy single-instance freestanding hosts (via `run_program`), while exposing `void MINI_ID(context_reset_arena)(MINI_ID(context) *ctx)` for isolated per-instance reset.
  - Embed a per-instance `MINI_ID(host_ops)` vtable + `void *userdata` inside `MINI_ID(context)` so every instance can bind its own I/O, clock, allocator, exit/trap handler, and custom external host callback independently (defaulting to the standard Layer-1 / `libc` hooks when `NULL`):
    ```c
    typedef int (*MINI_ID(ext_fn))(MINI_ID(context) *ctx, const unsigned char *name, size_t name_len,
                                   MINI_ID(params) args, MINI_ID(value) *result, void *userdata);
    typedef struct {
        int64_t (*write)(int fd, const unsigned char *ptr, size_t len, void *userdata);
        int64_t (*read)(int fd, unsigned char *ptr, size_t cap, void *userdata);
        void    (*exit)(int code, void *userdata);
        int64_t (*clock_ms)(void *userdata);
        void   *(*mem_grow)(size_t bytes, void *userdata);
        MINI_ID(ext_fn) ext_call;
        void   *userdata;
    } MINI_ID(host_ops);
    ```
- Extend [`libs/mini/compiler/emit-c.mini`](../../libs/mini/compiler/emit-c.mini) and [`tools/compiler.mini`](../../tools/compiler.mini) with an explicit library export mode (`--library --export-fn <name>` repeatable flag):
  - Keep existing `int MINI_ID(run_program)(int argc, char **argv)` 100% backward compatible.
  - Add persistent, multi-instance context lifecycle functions to the generated `.h` / `.c` when `--library` is set:
    ```c
    typedef struct MINI_ID(context) MINI_ID(context);
    MINI_ID(context) *MINI_ID(context_new)(const MINI_ID(host_ops) *host);
    int  MINI_ID(context_init)(MINI_ID(context) *ctx, int argc, char **argv);
    void MINI_ID(context_reset_arena)(MINI_ID(context) *ctx);
    void MINI_ID(context_free)(MINI_ID(context) *ctx);
    ```
  - Emit a public C wrapper `int MINI_ID(call_<name>)(MINI_ID(context) *ctx, MINI_ID(params) params, MINI_ID(value) *result)` for each exported Mini function requested via `--export-fn <name>`.
- Add a clean external host-function bridge intrinsic in `libs/core/host.mini` (or a soft `#intrinsic` in [`libs/mini/vm/vm.mini`](../../libs/mini/vm/vm.mini) + C11 override in `libs/mini/compiler/emit-c/host-ext.mini`):
  - `#intrinsic fn host_ext_call(name, args);`
  - On C11, unwraps the Mini `args` list directly into a `MINI_ID(params)` slice and dispatches to `ctx->host.ext_call(ctx, name, len, ext_params, result, ctx->host.userdata)`.
  - Without a registered external handler (or on JS when no external host is attached), returns a structured error (`"unknown host function: <name>"`) instead of crashing.
- **Verification:** Add a unit check compiling a 2-function library with `--target c --library --export-fn add_one` under `-std=c11 -O3 -Wall -Wextra -Werror -ffreestanding -DMINI_FREESTANDING`, instantiating two independent contexts side by side, and verifying zero mutable `static` globals in the emitted `.c`.

### Step S5.2 — Multi-Instance `MiniVM` Re-Entrant Export Calls & `tools/libminivm.mini`
- Extend [`libs/mini/vm/vm.mini`](../../libs/mini/vm/vm.mini) with re-entrant named-function invocation on an already-initialized VM instance:
  - `minivm_call_function(vm, fn_name, args, gas_limit)` — pushes a fresh frame for `fn_name` on the existing VM's persistent globals/state, executes up to `gas_limit` steps (or unlimited if `-1`), and returns `{ ok, status, value, steps_executed, error }` without re-running module initializers!
  - In `OP_CALL_HOST`, if a host name is not one of the built-in `MiniRT` intrinsics and `vm` has external host dispatch enabled, route it through `host_ext_call(host_name, call_args)` (or JS `options["host_dispatch"]`).
  - Keep `minivm_run`, `minivm_run_with_options`, `minivm_init`, `minivm_step`, `minivm_snapshot` 100% backward compatible.
- Create `tools/libminivm.mini` (strictly `MiniRT`-only, compiles with `-ffreestanding -DMINI_FREESTANDING`, zero module-level mutable state) exporting 5 clean entry points via `--target c --library --export-fn`:
  - `vm_api_load(args)` → reads raw `.mico` bytes via `io_read_bytes(4096)` (reusing the exact same binary reader path as `tools/minivm.mini`, adding zero new `emit-c` byte-list helpers), decodes `.mico`, runs module initializers once, and returns the VM state value stored inside that instance's `MINI_ID(context)`.
  - `vm_api_call(vm, fn_name, args, gas)` → calls exported Mini function `fn_name` with gas budget.
  - `vm_api_step(vm, max_steps)` → advances resumable VM by `max_steps`.
  - `vm_api_snapshot(vm)` → returns `{ status, fn_name, pc, call_depth, steps, gas_remaining, error }`.
  - `vm_api_get_global(vm, name)` → reads a named global for host inspection.
- Provide a tiny, single-header ergonomic C facade `embed/minivm.h` wrapping `MINI_ID(context) *` + the exported `vm_api_*` calls into idiomatic multi-instance C helpers (`mini_vm_create(host_ops)`, `mini_vm_load(vm, bytes, len)`, `mini_vm_register`, `mini_vm_call`, `mini_vm_step`, `mini_vm_reset`, `mini_vm_destroy`) with convenient value constructors (`mini_num`, `mini_bool`, `mini_str`). `mini_vm_load` temporarily binds a tiny in-memory slice reader onto that instance's `ctx->host.read` while invoking `vm_api_load` (then restores the caller's `read` hook), so arbitrary binary `.mico` buffers load with zero new C emitter helpers. Each `mini_vm *` owns its own `MINI_ID(context) *`, host callback table, `userdata`, and arena — callers can create as many independent instances as they want.

### Step S5.3 — Multi-Instance Game-Loop C Embedding E2E Test & Optional `wasm32` Freestanding Proof
- Create `test/embed.test.ts`:
  1. Compiles two Mini scripts (a game-logic script with `on_init()`, `on_update(dt)` calling custom host callbacks `host_move(dx, dy)` and `host_score(pts)` + an infinite-loop `bad_tick()`, and a second independent script) into compact `.mico` byte arrays.
  2. Compiles `tools/libminivm.mini` with `--target c --library --export-fn ...` and builds `libminivm.o` under strict `-std=c11 -O3 -Wall -Wextra -Werror -ffreestanding -DMINI_FREESTANDING`.
  3. Links a C host test harness using `embed/minivm.h` that:
     - Instantiates **multiple independent `mini_vm *` contexts simultaneously** (`vm_a` and `vm_b`), each with its own `GameState` `userdata`, its own host callbacks, and its own memory arena.
     - Loads `.mico` bytecode into each from C `const unsigned char[]` buffers (zero disk/stdin).
     - Interleaves `on_update(16)` calls across `vm_a` and `vm_b` for 60 frames with per-frame gas budgets (`gas = 10000`), verifying complete state isolation (`vm_a` and `vm_b` diverge independently with zero cross-talk!).
     - Preempts `bad_tick()` on `vm_a` (`gas = 200` → `gas_exhausted`) and destroys `vm_a`, proving `vm_b` continues running unaffected!
     - Resets `vm_b`'s arena (`mini_vm_reset(vm_b)`) and runs a second full 60-frame cycle with **zero additional `mem_grow` allocations**.
  4. **Optional `wasm32` proof:** If `clang --target=wasm32` (or `wasm-ld`) is detected on the host, also compiles `libminivm.c` to `libminivm.wasm.o` with `-ffreestanding -DMINI_FREESTANDING -nostdlib` to continuously verify zero-libc WebAssembly compatibility (skips cleanly with an explicit note when `wasm32` toolchain is absent).

### Gate S5
- `node --test test/embed.test.ts test/freestanding.test.ts test/tiers.test.ts` passes 100% under `-std=c11 -O3 -Wall -Wextra -Werror -ffreestanding -DMINI_FREESTANDING`.
- `./bin/bootstrap`, `./bin/mini check`, and `./bin/mini test --unit` pass 100%.
- Document `libminivm` C API & game-loop example in [`docs/portable-vm-and-embedding.md`](../../docs/portable-vm-and-embedding.md).

---

## 4. Stage S6 — `.mico` v2 Debug Line Tables, VM Superinstructions & Playground Interactive Debugger

Make `MiniVM` significantly faster for embedded scripts while giving developers source-level stack traces, click-to-toggle breakpoints, and direct `.mico` export from the Playground (`S6.1 -> S6.2 -> S6.3`).

### Step S6.1 — Source Span Preservation & Optional `.mico` v2 Debug Line Table
- Propagate lightweight `{ file_idx, line }` source metadata cleanly through the mid-end:
  - [`libs/mini/compiler/lower.mini`](../../libs/mini/compiler/lower.mini): record `file` table (`files: list<text>`) on the MiniIR program and optional `line` (and `file_idx`) integers on statement/call nodes (`MIR_DECL_LOCAL`, `MIR_SET_LOCAL`, `MIR_SET_GLOBAL`, `MIR_EXPR`, `MIR_IF`, `MIR_WHILE`, `MIR_RETURN`, `MIR_CALL`).
  - [`libs/mini/compiler/opt.mini`](../../libs/mini/compiler/opt.mini): preserve `line` / `file_idx` metadata when rewriting or folding statements/expressions.
  - [`libs/mini/compiler/mir.mini`](../../libs/mini/compiler/mir.mini): keep `mir_validate` backward-compatible with older `.mir.json` files that omit `files`/`line`.
- Upgrade [`libs/mini/vm/bytecode.mini`](../../libs/mini/vm/bytecode.mini) to **`MICO` v2 (backward-compatible decoder accepting both v1 and v2)**:
  - Add an optional `flags` byte after `version` in v2 (`bit 0 = has_debug_table`).
  - When `has_debug_table == 1`, append a compact delta-encoded line table per function: `(pc_delta, line_delta)` pairs encoded with existing arithmetic LEB128/zigzag varints + module `file_names` table + `fn.file_idx`.
  - Add `--strip-debug` flag to `--dump-code --binary` in [`tools/compiler.mini`](../../tools/compiler.mini) so production `.mico` payloads omit debug tables and stay byte-for-byte compact (`~224 B` for `fibonacci.mini`).
  - Add `minicode_lookup_line(module, fn_idx, pc)` helper returning `{ file, line }`.
- Enhance [`libs/mini/vm/vm.mini`](../../libs/mini/vm/vm.mini):
  - Include `file` and `line` in `minivm_snapshot(vm)` and format runtime panics / `--gas` exhaustion errors with a concise call stack (`at <fn> (<file>:<line>)`).

### Step S6.2 — High-Impact Bytecode Peephole Superinstructions
- Add a small, strictly opt-in/verifiable peephole pass `minicode_peephole(code, line_map)` in [`libs/mini/vm/bytecode.mini`](../../libs/mini/vm/bytecode.mini) and corresponding handlers in [`libs/mini/vm/vm.mini`](../../libs/mini/vm/vm.mini) (opcodes `24..28`):
  1. `OP_ADD_ASSIGN_LOCAL (slot, const_idx)` — fuses `LOAD_LOCAL slot; PUSH_CONST k; ADD; STORE_LOCAL slot` (accelerates both numeric loop counters `i = i + 1` and string appends `s = s + "x"` using Mini's own polymorphic `+` operator directly — zero extra type checks needed).
  2. `OP_ADD_LOCAL_CONST (slot, const_idx)` — fuses `LOAD_LOCAL slot; PUSH_CONST k; ADD` (likewise delegates directly to Mini's `+`).
  3. `OP_LT_LOCAL_CONST_JF (slot, const_idx, pc)` — fuses `LOAD_LOCAL slot; PUSH_CONST k; LT; JUMP_IF_FALSE pc` (hot `while i < N` loop headers!).
  4. `OP_LT_LOCAL_LOCAL_JF (slot_a, slot_b, pc)` — fuses `LOAD_LOCAL a; LOAD_LOCAL b; LT; JUMP_IF_FALSE pc` (`while i < n`).
  5. `OP_CALL_HOST_POP (host_idx, argc)` — fuses `CALL_HOST host_idx, argc; POP` (void host statements like `io_write_line(...)`, `list_push_back(...)`, `map_set(...)`).
- Respect jump targets and breakpoints strictly: never fuse across any instruction offset that is a branch target (`JUMP` / `JUMP_IF_FALSE` destination), and preserve exact `line_map` entries and deterministic gas accounting (each fused instruction charges 1 deterministic step — documented explicitly and enforced in tests).
- Add `--no-fuse` option to `minicode_compile_opts` so [`test/minivm.test.mini`](../../test/minivm.test.mini) can run differential parity tests asserting **identical output and snapshot semantics** between fused and unfused bytecode!

### Step S6.3 — Playground Interactive Breakpoints, Source-Line Sync & `.mico` Download
- Update [`site/playground/worker.js`](../../site/playground/worker.js), [`site/build.ts`](../../site/build.ts), and [`site/playground/playground.css`](../../site/playground/playground.css):
  - **Click-to-toggle breakpoints:** Clicking any instruction line in the `MiniCode` disassembly pane toggles a red breakpoint dot (`"<fn_idx>:<pc>"`) passed directly into `minivm_init` / `minivm_step`.
  - **Live `.mini` source-line highlight:** Use `snapshot.line` from `.mico` v2 debug metadata to highlight the currently executing source line in the editor gutter/status bar alongside the `MiniCode` `pc` highlight.
  - **Download `.mico` button:** Encodes the active program via `minicode_encode` into a `Uint8Array` blob and triggers a `<name>.mico` file download (showing exact byte size badge, e.g., `224 B`), letting users author scripts in the browser and drop `.mico` assets straight into a `libminivm` host!

### Gate S6
- `./bin/mini test --unit` passes with new v1/v2 codec round-trip, line-table lookup, stack-trace formatting, and fused-vs-unfused VM parity tests in [`test/minivm.test.mini`](../../test/minivm.test.mini).
- `node --test test/tiers.test.ts test/site-links.test.ts test/site-groups.test.ts` passes 100%.
- Measured `MiniVM` loop benchmark (e.g., `fibonacci` / tight `while` counter loop on native `minivm`) shows a **>= 1.5×–2.5× speedup** from superinstructions, recorded in [`docs/benchmarks.md`](../../docs/benchmarks.md).

---

## 5. Stage S7 — Multi-File LSP IDE Upgrade & Workspace `mini.json` Support

Elevate [`libs/mini/tools/lang-server.mini`](../../libs/mini/tools/lang-server.mini) from single-file token lookup to a full multi-file language server powered directly by `modules_load` + `check_program` + `DeclIndex` + `LSP_MODULE_CACHE` (`S7.1 -> S7.2`).

### Step S7.1 — Cross-File Hover, Go-to-Definition, Document Symbols & References
- Extend `lsp_analyze` in [`libs/mini/tools/lang-server.mini`](../../libs/mini/tools/lang-server.mini) to retain `checked` (from `check_program`) and `program` (from `modules_load`) inside the per-document cached analysis outcome (`cached_outcome`), at zero extra parse cost.
- **Cross-file Hover (`textDocument/hover`):**
  - Query `check_hover_at(checked, entry_path, offset)` first so hovering any call to an imported project function (`greet_message`), `--pkg` function, or stdlib function (`list_join`) returns its authoritative signature, `///` doc comments (with `mini://` links rewritten to workspace `file://` URIs), and defining module path — falling back to local token hover when the buffer has syntax errors.
- **Cross-file Go-to-Definition (`textDocument/definition`):**
  - Look up identifier under cursor in `checked` / `program["decl_index"]`:
    - Local/file declarations return the current document URI + range.
    - Imported functions/globals return `file://<canonical_module>` + exact declaration `line`/`column` range (jumping directly into `src/lib/*.mini` or `libs/core/*.mini`!).
    - Clicking an `import "..."` string literal jumps directly to line 1 of the resolved target `.mini` file!
- **Document Symbols (`textDocument/documentSymbol`):**
  - Advertise `documentSymbolProvider: true` in `initialize` capabilities.
  - Return structured LSP `DocumentSymbol` / `SymbolInformation` entries for all top-level functions (`kind: 12`) and bindings (`kind: 13`) in the active file with exact ranges.
- **Find References (`textDocument/references`):**
  - Advertise `referencesProvider: true` and scan loaded project modules (excluding stdlib unless cursor is in stdlib) for all identifier occurrences matching the target declaration name/scope.

### Step S7.2 — Workspace Root Discovery (`rootUri` / `mini.json`) & Multi-File LSP Test Suite
- Capture `params.rootUri` (and `params.workspaceFolders[0].uri`) during `initialize` in [`libs/mini/tools/lang-server.mini`](../../libs/mini/tools/lang-server.mini), storing `workspace_root` in server state so `project_discover_dir(workspace_root, entry)` resolves `mini.json` (`libs`, `packages`) even for unsaved or deeply nested files (`src/sub/foo.mini`).
- Also pass all currently open unsaved buffers from `documents` into `modules_load`'s `sources` map! That way, editing `src/lib/greet.mini` unsaved in the editor **immediately updates diagnostics, hover, and completions in `src/main.mini`** without hitting Save!
- Expand [`test/lang-server.test.ts`](../../test/lang-server.test.ts) and [`test/project.test.ts`](../../test/project.test.ts) with tests for:
  - Cross-file `textDocument/definition` (from `src/main.mini` → `src/lib/greet.mini` and into `libs/core/*.mini`) and `import "..."` jump-to-file.
  - Cross-file `textDocument/hover` on an unsaved edited library buffer (proving live cross-buffer VFS propagation!).
  - `textDocument/documentSymbol` and `textDocument/references`.
  - Latency guard: warm `didChange` remains `< 5 ms` avg and cached `hover` `< 1 ms` avg.

### Gate S7
- `node --test test/lang-server.test.ts test/project.test.ts` passes 100%.
- `./bin/bootstrap`, `./bin/mini check`, and `./bin/mini test --unit` pass 100%.
- Update LSP capabilities documentation in [`docs/tooling.md`](../../docs/tooling.md).

---

## 6. Stage S8 — Zero-Node Native CLI Toolchain & Standalone Distribution

Leverage Mini's `-O3` C11 self-compilation (`0.24s`) so users can build and run the entire `mini` developer CLI (`compile`, `check`, `fmt`, `run`, `repl`, `new`, `minivm`, `lang-server`) with **zero Node.js dependency** and ~2 ms startup latency (`S8.1 -> S8.2`).

### Step S8.1 — `./bin/mini build --native` & Native-Aware `mini` Dispatcher
- Extend [`libs/mini/project/config.mini`](../../libs/mini/project/config.mini) (`project_resolve_stdlib`) to also check `<exec_dir>/libs` and `<exec_dir>/../libs` (via `process_exec_path()`) so relocatable native bundles find stdlib cleanly from any install location.
- Extend [`libs/mini/tools/build.mini`](../../libs/mini/tools/build.mini) and `tools/dev/build.mini` to support `--native [--out DIR]` (default output `dist/native/`), keeping `dist/build.js --check` strictly unchanged:
  - Compiles core CLI tools (`compiler.mini`, `check-source.mini`, `format.mini`, `repl.mini`, `new.mini`, `minivm.mini`, `mini-eval.mini`, `lang-server.mini`, `mini.mini`) via `--target c` + `cc -std=c11 -O3` into `dist/native/` binaries (skipping unchanged builds when source hashes match, or building cleanly in parallel).
  - Keeps existing JS `dist/*.js` and `./bin/bootstrap` 100% untouched as the portable seed.
- Make [`libs/mini/tools/mini.mini`](../../libs/mini/tools/mini.mini) & `libs/mini/tools/run.mini` runtime-aware:
  - Detect whether the dispatcher itself is running as a native binary (no `.js` suffix / `process_exec_path()` equals `process_script_path()` or sibling `dist/native/compile` exists next to executable):
    - In **JS mode** (default `./bin/mini`): spawns `node dist/<tool>.js` (unchanged!).
    - In **Native mode** (`dist/native/mini`): spawns sibling native binaries (`<dir>/compile`, `<dir>/check-source`, `<dir>/format`, `<dir>/repl`, `<dir>/new`, `<dir>/mini-eval`, `<dir>/minivm`) directly with zero `node` invocation!
    - For `mini run` in Native mode: executes the script via native `mini-eval` (fast ~5–10 ms cold start via `MiniVM`, zero `cc` or `node` needed!) or `--native-aot` (`compile --target c` + `cc`) when requested.

### Step S8.2 — Native Release Bundle & Zero-Node Isolation Test
- Extend `tools/dev/release.mini` (or add `--native` flag) to bundle a self-contained native distribution directory containing `bin/mini` + native tool binaries + `libs/` stdlib (automatically discovered relative to `process_exec_path()`!).
- Add `test/native-cli.test.ts`:
  1. Runs `./bin/mini build --native --out <tmp>/native-dist`.
  2. Executes `<tmp>/native-dist/mini` inside a temp project directory with a **stripped `PATH` containing NO `node` binary**:
     - `mini new app`
     - `mini check`
     - `mini test`
     - `mini run` (verifies `Hello, app!`)
     - `mini fmt --check src/main.mini`
     - `mini compile --target c`
  3. Measures and prints cold-startup comparison (`native mini check` vs `node dist/mini.js check`).

### Gate S8
- `node --test test/native-cli.test.ts` passes 100% with `node` absent from child `PATH`.
- `./bin/bootstrap`, `./bin/mini check`, `./bin/mini test`, and `node tools/c-bootstrap.ts --fast` pass 100%.
- Cold startup & native CLI build times recorded in [`docs/benchmarks.md`](../../docs/benchmarks.md).

---

## 7. Stage S9 — Close Open Language & Tooling Contracts (`parameter-passing`, `mini doc`, `mini help`)

Eliminate the last 4 pending tests in the repository and deliver the final two planned CLI tools documented in [`docs/tooling.md`](../../docs/tooling.md) (`S9.1 -> S9.2`).

### Step S9.1 — Finalize Pass-by-Sharing Parameter Contract (0 Pending Tests)
- Review and verify all 4 pending parameter-passing cases across JS, C11, and MiniVM:
  - [`cases/language/028-001-parameter-local.case.json`](../../cases/language/028-001-parameter-local.case.json)
  - [`cases/language/028-002-parameter-repeated-argument.case.json`](../../cases/language/028-002-parameter-repeated-argument.case.json)
  - [`cases/language/028-003-parameter-map-sharing.case.json`](../../cases/language/028-003-parameter-map-sharing.case.json)
  - [`cases/language/028-004-parameter-list-sharing.case.json`](../../cases/language/028-004-parameter-list-sharing.case.json)
- Confirm identical pass-by-sharing semantics (local parameter rebinding never mutates caller binding; list/map mutations are visible through all aliases) across `emit-js`, `emit-c`, and `vm.mini`; fix any edge discrepancy if found.
- Remove `"pending"` status from those 4 `.case.json` files, add corresponding C11 native coverage if not already enabled, and update [`docs/parameter-passing.md`](../../docs/parameter-passing.md) + [`docs/language.md`](../../docs/language.md) from "under review" to accepted normative behavior.

### Step S9.2 — Implement `mini doc` & `mini help` + Full Final Verification
- Implement `tools/doc.mini` (`./bin/mini doc [MODULE | SYMBOL | --json]`):
  - Reuses `modules_export_library_docs` (and optionally inspects the active `mini.json` project's local `libs`!) to render clean, deterministic plain-text or Markdown documentation directly in the terminal:
    - `mini doc` → lists public module groups (`core`, `util`, `extra`) + project modules.
    - `mini doc core/list` → lists all exported functions, signatures, `#intrinsic` markers, and `///` docs in `core/list`.
    - `mini doc list_join` → prints the exact signature, module, and doc block for `list_join`.
  - Zero invented types and zero duplicated doc strings (single source of truth = `///` comments in `.mini` files).
- Implement `tools/help.mini` (`./bin/mini help [TOPIC]`):
  - Deterministic offline topic lookup over `docs/*.md` headings/sections, CLI subcommands, and stdlib symbols (delegating symbol lookups to `doc.mini` logic so descriptions never diverge!).
  - Unknown topics suggest closest matching topics and exit with status `1`.
- Register `tools/doc.mini` and `tools/help.mini` in [`tools/mini-tools.json`](../../tools/mini-tools.json), [`libs/mini/tools/mini.mini`](../../libs/mini/tools/mini.mini), and [`cases/tooling/cli-help.stdout`](../../cases/tooling/cli-help.stdout); add focused CLI cases under `cases/tooling/`.
- Refresh living docs ([`docs/tooling.md`](../../docs/tooling.md), [`docs/portable-vm-and-embedding.md`](../../docs/portable-vm-and-embedding.md), [`docs/mir-and-bytecode.md`](../../docs/mir-and-bytecode.md), [`docs/website-and-linkage.md`](../../docs/website-and-linkage.md), [`docs/benchmarks.md`](../../docs/benchmarks.md)) and verify zero external references.

### Gate S9 (Final Release-Ready Verification)
- `./bin/bootstrap` passes (clean fixed point).
- `./bin/mini check` passes (all docs, `mini://` links, tools, versions, and seed verified).
- `./bin/mini test --unit` passes 100%.
- `./bin/mini test` passes **606+/606+ scenarios with 0 pending**.
- `node --test test/embed.test.ts test/freestanding.test.ts test/tiers.test.ts test/project.test.ts test/lang-server.test.ts test/native-cli.test.ts test/site-links.test.ts test/site-groups.test.ts` passes 100%.
- `node tools/c-bootstrap.ts --fast` (`-O3`, 4-way SHA-256 fixed point) passes 100%.

---

## 8. Milestone Summary

| Stage | Steps | Primary Deliverable | Key Outcome | Exit Gate |
|---|---|---|---|---|
| **Stage S5** | `S5.1–S5.3` | Multi-instance `MINI_ID(context)` (per-instance arena + `host_ops`), `--library --export-fn`, `tools/libminivm.mini`, `embed/minivm.h` | Zero-global-state, multi-instance C/WASM embedding API with per-instance callbacks & arenas | **Gate S5:** Multi-instance `test/embed.test.ts` + freestanding `-Werror` + optional `wasm32` proof green |
| **Stage S6** | `S6.1–S6.3` | `.mico` v2 optional debug line table, 5 VM superinstructions, Playground click-breakpoints & `.mico` download | Source-line stack traces/stepping, 1.5–2.5× faster `MiniVM`, browser-to-engine `.mico` export | **Gate S6:** Fused/unfused VM parity, v1/v2 codec tests, site tests, VM benchmark recorded |
| **Stage S7** | `S7.1–S7.2` | Cross-file LSP Hover/Def/Symbols/Refs + `rootUri` `mini.json` + unsaved cross-buffer VFS | Full multi-file IDE experience with `< 5 ms` warm `didChange` & `< 1 ms` hover | **Gate S7:** Expanded `test/lang-server.test.ts` + `test/project.test.ts` green |
| **Stage S8** | `S8.1–S8.2` | `./bin/mini build --native`, native-mode dispatcher, standalone native tarball | Zero-Node `mini` CLI with ~2 ms cold startup | **Gate S8:** `test/native-cli.test.ts` passes with `node` removed from `PATH` |
| **Stage S9** | `S9.1–S9.2` | Accept pass-by-sharing contract, `tools/doc.mini`, `tools/help.mini`, final doc/bench refresh | 0 pending language tests; every planned CLI tool in `docs/tooling.md` delivered | **Gate S9:** Full repo check, 606+/606+ cases (0 pending), all Node/C11 suites & C bootstrap green |
