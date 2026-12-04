# Mini Runtime, IR Optimization, Direct WASM, VM Debugger & Standalone Projects Plan

Status: **Draft staged execution plan, 2026-12-04**. This document specifies the next staged roadmap (**`Stages S1–S5`**, **`Steps S1.1–S5.2`**, **`Gates S1–S5`**) building on Mini's completed v2 `MiniIR` / `MiniCode` / freestanding `MiniRT` / 3-tier `MiniVM` / `-O3` C11 foundation (documented in [`mir-and-bytecode.md`](../../docs/mir-and-bytecode.md), [`portable-vm-and-embedding.md`](../../docs/portable-vm-and-embedding.md), [`website-and-linkage.md`](../../docs/website-and-linkage.md), and [`benchmarks.md`](../../docs/benchmarks.md)).

---

## 1. Guiding Principles & Non-Negotiables

1. **Preserve Mini's small, readable, hackable identity:** Keep the language grammar and dynamic value model focused and approachable (see [`README.md`](../../README.md) and [`why-mini.md`](../../docs/why-mini.md)). Every improvement below strengthens the compiler, runtime, VM, or tooling without bloating the core language with complex static type machinery.
2. **Readable JavaScript stays first-class:** Direct WebAssembly (`Stage S4`) is an **additive** 4th target alongside JavaScript, C11, and `MiniVM`. Never regress JS readability, zero-package execution, or JS fixed-point self-hosting.
3. **Strict structured `MiniIR` invariant:** Keep `MiniIR` strictly structured (`if`/`else`, `while`, `return` — zero arbitrary `goto` CFG) so `MiniIR -> JS`, `MiniIR -> C11`, `MiniIR -> MiniCode`, and `MiniIR -> .wasm` remain simple 1-to-1 lowerings with zero Relooper/Stackifier.
4. **Dual fixed-point & parity discipline:** Every atomic commit keeps `./bin/bootstrap`, `./bin/mini check`, `./bin/mini test`, `node tools/c-bootstrap.ts --fast` (`-O3`), and `test/site-links.test.ts` green.
5. **Zero-manifest single-file workflows always work:** Optional `mini.json` project manifests (`Stage S5`) never break `./bin/mini run hello.mini` or standalone script execution anywhere on disk.

---

## 2. Execution Sequencing & Architecture Overview

```mermaid
flowchart LR
    SRC["Mini Source (.mini)"] --> FE["Lexer -> AST -> Check -> Modules (Early-Cutoff Cache, S5)"]
    FE --> LOWER["Lower -> MiniIR (Selective ANF)"]
    LOWER --> OPT["MiniIR Opt Pass: Fold + DCE + Temp Fold (S2)"]
    OPT --> JS["emit-js.mini -> Readable JS"]
    OPT --> C["emit-c.mini -> Freestanding C11: 16B SSO + SWAR + Demand MiniRT (S3)"]
    OPT --> WASM["emit-wasm.mini -> Direct .wasm / .wat (S4)"]
    OPT --> BC["bytecode.mini -> MICO v1 Binary"]
    BC --> VM["vm.mini -> MiniVM: Gas + Step Debugger + REPL + Playground Stepper (S1)"]
```

Atomic commit order across stages:
`S1.1 -> S1.2 -> S1.3 -> S2.1 -> S2.2 -> S3.1 -> S3.2 -> S3.3 -> S4.1 -> S4.2 -> S4.3 -> S5.1 -> S5.2`

---

## 3. Stage S1 — `MiniVM` Gas Metering, Single-Step Debugger & Interactive REPL

Add bounded execution, live stepping, and an interactive REPL on top of [`libs/compiler/vm.mini`](../../libs/compiler/vm.mini) with minimal code (~150 lines) so `MiniVM` becomes both a safe sandboxed companion runtime and an interactive teaching/debugging tool (`S1.1 -> S1.2 -> S1.3`).

### Step S1.1 — Resumable VM State, Gas Budgets & Breakpoints (`libs/compiler/vm.mini`)
- Refactor `minivm_exec_fn` and `minivm_run` in [`libs/compiler/vm.mini`](../../libs/compiler/vm.mini) around an explicit resumable execution state (`minivm_init(mod, program_args, options)`):
  - `minivm_step(vm)`: executes exactly one `MICO` opcode and returns `{ status, pc, fn_idx, steps, gas_left, value, error }`.
  - `minivm_run_budgeted(vm, gas_limit, breakpoints)`: runs until normal halt, breakpoint hit (`"paused"`), gas exhaustion (`"out_of_gas"`), or runtime error (`"error"`).
  - Keep existing `minivm_run(mod, program_args)` as a thin wrapper with unlimited gas (`gas = -1`) for 100% backward compatibility.
- Expose stack/locals inspection helper (`minivm_snapshot(vm)`) returning current function name, PC, decoded opcode text, operand stack values, and active frame locals.

### Step S1.2 — CLI `--gas`, Interactive `./bin/mini repl` & Playground Bytecode Stepper
- **CLI gas flags:** Add `--gas N` to [`tools/minivm.mini`](../../tools/minivm.mini), [`tools/mini-ir-run.mini`](../../tools/mini-ir-run.mini), and [`tools/mini-eval.mini`](../../tools/mini-eval.mini) (non-zero exit + clear diagnostic on budget exhaustion).
- **Interactive REPL (`tools/repl.mini` → `./bin/mini repl`):**
  - Read-eval-print loop over `MiniEval` / `MiniVM` supporting top-level expressions, persistent function/variable definitions across lines, and dot/colon commands (`:ir`, `:code`, `:reset`, `:help`, `:quit`).
  - Register in [`tools/mini-tools.json`](../../tools/mini-tools.json) and [`tools/mini.mini`](../../tools/mini.mini).
- **Browser Playground Live Stepper (`site/playground/worker.js` & `site/build.ts`):**
  - Add `Step`, `Continue`, `Reset`, and `Gas` controls in the `MiniCode` inspector tab so users can step opcode-by-opcode through compiled `MICO` v1 bytecode and watch the PC highlight, operand stack, and locals update live.

### Step S1.3 — Gas, Step-Trace & Host-Sandbox Verification
- Add focused unit tests in `test/unit/` and host integration tests verifying:
  - Infinite `while (true)` loop halts deterministically at exact `--gas` limit in both JS and native C11 `MiniVM`.
  - Opcode-by-opcode `minivm_step` produces identical stdout and return values to `minivm_run` across arithmetic, recursion, lists, maps, and closures.
  - Interactive REPL session test covering expressions, multi-line functions, `:ir`, `:code`, and `:reset`.

### Gate S1
- `./bin/mini test --unit`, `./bin/mini test`, `./bin/mini check`, `node test/tiers.test.ts`, and `node test/site-links.test.ts` pass 100%.
- Native `-O3` Tier 3 `minivm` binary size remains compact (`≤ 55 KB`) with `< 2 ms` startup and deterministic gas preemption.

---

## 4. Stage S2 — `MiniIR` Semantic Optimization Pass (`opt.mini`) & Single-Use Temp Folding

Add a compact, target-agnostic optimization pass over [`libs/compiler/mir.mini`](../../libs/compiler/mir.mini) once for all backends (`JS`, `C11`, `MiniCode`, and future `Direct .wasm`) (`S2.1 -> S2.2`).

### Step S2.1 — Target-Agnostic `libs/compiler/opt.mini` (`mir_optimize`)
- Create `libs/compiler/opt.mini` running strictly between [`libs/compiler/lower.mini`](../../libs/compiler/lower.mini) and `mir_validate`:
  1. **Constant folding & algebraic simplification:** Fold pure constant unary/binary ops (`+`, `-`, `*`, `/`, `%`, `==`, `!=`, `<`, `<=`, `>`, `>=`, `not`, constant text `+`) while preserving exact Mini division-by-zero / runtime error behavior (never fold faulting expressions).
  2. **Dead-branch & unreachable-statement elimination (DCE):** Simplify `if (true)` / `if (false)` to the taken branch, drop `while (false)`, and prune statements strictly following an unconditional `return` in the same block.
  3. **Single-use ANF temporary folding:** When a compiler-synthesized ANF temp `_tN` is initialized and read once immediately in the next pure position (with no intervening side effects or alias mutations), fold its expression inline — eliminating `_t0 = x; y = _t0;` chatter in generated JS, `-O0` C11, and `MiniCode` bytecode without violating left-to-right evaluation order.
- Normalize operator tags in [`libs/compiler/mir.mini`](../../libs/compiler/mir.mini) with fail-fast validation in `mir_validate` so unknown ops never silently fall through.

### Step S2.2 — CLI Inspection Flags, Differential Eval-Order Suite & Measurements
- Wire `--no-opt` and `--dump-ir=pre-opt` / `--dump-ir=post-opt` on [`tools/compiler.mini`](../../tools/compiler.mini) (default `--dump-ir` prints post-opt `MiniIR`; Playground `MiniIR` tab adds a quick `Pre-Opt` / `Post-Opt` toggle).
- Add differential evaluation-order regression cases (`f(a(), b())`, short-circuit `and`/`or` side effects, loop-condition side effects, faulting constant division) verifying identical behavior across `--no-opt` and optimized builds on JS, C11, and `MiniVM`.
- Record pre- vs. post-opt `MiniCode` opcode count, JS/C11 line count, and runtime impact in [`docs/benchmarks.md`](../../docs/benchmarks.md).

### Gate S2
- `mir_validate` passes on 100% of post-opt `MiniIR` modules across the entire compiler, tools, libraries, and test suite.
- `./bin/bootstrap`, `./bin/mini check`, `./bin/mini test`, and `node tools/c-bootstrap.ts --fast` pass byte-identical fixed points.

---

## 5. Stage S3 — 16-Byte SSO `mini_str`, 64-Bit SWAR UTF-8, Zero-`libc` Core & Demand-Filtered `MiniRT`

Upgrade the C11 runtime internals in [`libs/compiler/emit-c/`](../../libs/compiler/emit-c/) for major C11 throughput and footprint gains with zero changes to Mini's syntax or JS semantics (`S3.1 -> S3.2 -> S3.3`).

### Step S3.1 — 16-Byte Tagged-Union `mini_str` (14-Byte SSO + Static Pool)
- Upgrade `mini_string` in [`libs/compiler/emit-c/value.mini`](../../libs/compiler/emit-c/value.mini) and [`libs/compiler/emit-c/text.mini`](../../libs/compiler/emit-c/text.mini) to a 16-byte register-passed value layout (`sizeof(mini_str) == 16`, little-endian byte 15 bit 7 as SSO/external discriminator):
  - **SSO (`len <= 14`, bit 7 = `0`):** inline `char buf[15]` + `uint8_t tag` (low 4 bits = byte length, NUL-terminated) → **zero arena allocations** for single-char `text_at`, tokens, keywords, short map keys, and short slices.
  - **External / Static Pool (`len > 14`, bit 7 = `1`):** `const char *data; uint32_t byte_len; uint32_t meta;` (bit 31 = `1`, bits `0..30` = known `cp_len` or `0x7FFFFFFF` lazy).
  - **Fast paths:** 2-word `uint64_t` equality for SSO, 1-instruction SWAR ASCII check `((w0 | w1) & 0x8080808080808080ULL) == 0`, and compile-time `cp_len` stamped onto every static string pool literal.

### Step S3.2 — 64-Bit SWAR UTF-8 Engine, Size-Protected Cursor Cache & Zero-`libc` Core Formatting
- Add portable ISO C11 64-bit SWAR `mini_utf8_count_cps(const char *p, size_t n)` (8 bytes/iteration, pure-ASCII fast skip, branchless continuation-byte counting) in [`libs/compiler/emit-c/text.mini`](../../libs/compiler/emit-c/text.mini).
- Upgrade the 16-slot MRU cursor cache to a **size-protected 4-way set-associative cache** (protecting large `>= 4096 B` non-ASCII documents from eviction by tiny token slices and bypassing the cache for `< 64 B` / SSO strings).
- Add freestanding word-at-a-time `mini_memchr` / `mini_memmem` and freestanding `mini_i64_to_str`, `mini_f64_to_str`, and `mini_str_to_f64` in [`libs/compiler/emit-c/freestanding.mini`](../../libs/compiler/emit-c/freestanding.mini) and [`libs/compiler/emit-c/number.mini`](../../libs/compiler/emit-c/number.mini), eliminating `snprintf`, `strtod`, and `-lm` from core `MiniRT` so native and freestanding outputs are bit-for-bit deterministic across OSes.

### Step S3.3 — Demand-Filtered `MiniRT` Emission & Regression/Benchmark Gate
- Track used `MiniRT` helper groups in [`libs/compiler/emit-c.mini`](../../libs/compiler/emit-c.mini) and [`libs/compiler/emit-c/registry.mini`](../../libs/compiler/emit-c/registry.mini) so small programs and Tier 3 `minivm` omit unused runtime sections (e.g., JSON, process, file, map/list when unused).
- Add focused C11 regression tests covering SSO boundaries (`0, 1, 13, 14, 15, 16, 63, 64` bytes), multi-byte UTF-8 straddling 8-byte SWAR boundaries, large non-ASCII document + 10,000 tiny-slice interleaving (proving zero $O(N^2)$ thrashing), and freestanding `-ffreestanding -DMINI_FREESTANDING -Werror` compilation in `test/freestanding.test.ts`.
- Benchmark C11 `-O3` self-compilation (`tools/compiler.mini` → JS and C11) and Tier 3 `MiniVM` before/after in [`docs/benchmarks.md`](../../docs/benchmarks.md).

### Gate S3
- `node test/freestanding.test.ts`, `node test/tiers.test.ts`, and `node tools/c-bootstrap.ts` (full C bootstrap + native test suite at `-O3`) pass 100% with zero `libc`/`libm` warnings under `-std=c11 -Wall -Wextra -Werror`.
- Measurable C11 speedup and smaller generated C11 size recorded in [`docs/benchmarks.md`](../../docs/benchmarks.md).

---

## 6. Stage S4 — Direct `MiniIR -> .wasm` (+ `--emit wat`) Additive Backend

Add a compact, zero-dependency WebAssembly backend directly from strict structured `MiniIR` — requiring zero `clang`, `wasm-ld`, or Emscripten (`S4.1 -> S4.2 -> S4.3`).

### Step S4.1 — Zero-Dependency `libs/compiler/emit-wasm.mini` & Linear-Memory `MiniRT`
- Create `libs/compiler/emit-wasm.mini` emitting standard `wasm32` binary modules (Type, Import, Function, Memory, Global, Export, Code, Data sections) plus readable WebAssembly Text (`.wat`) directly from post-opt `MiniIR`:
  - Reuse the clean LEB128/zigzag encoding discipline proven in [`libs/compiler/bytecode.mini`](../../libs/compiler/bytecode.mini).
  - Lower structured `MiniIR` (`if`/`else`, `while`, `return`) 1-to-1 to WASM structured control flow (`if`/`else`/`end`, `block`/`loop`/`br`/`br_if`, `return`).
  - Represent `MiniVal` uniformly in linear memory / WASM locals with a compact freestanding linear-memory allocator (`memory.grow`), SSO/linear-memory strings, dynamic lists, and maps.
  - Keep the host import table minimal (`mini_host_write`, `mini_host_read`, `mini_host_exit`, `mini_host_panic`, `mini_host_clock_ms`) so the same `.wasm` runs in Node.js, browsers, and WASI/Wasmtime.

### Step S4.2 — CLI `--target wasm|wat`, Node Runner & Playground Integration
- Wire `--target wasm` and `--target wat` into [`tools/compiler.mini`](../../tools/compiler.mini) and [`tools/run.mini`](../../tools/run.mini) (executing `.wasm` via Node's built-in `WebAssembly` with a tiny ~80-line host import adapter — zero external packages).
- Add a **`WAT`** view to the browser Playground Output Inspector ([`site/build.ts`](../../site/build.ts), [`site/playground/worker.js`](../../site/playground/worker.js)) and an optional **Run on WASM** toggle alongside JS and `MiniVM`.

### Step S4.3 — 4-Way Cross-Backend Parity & Performance Suite
- Add `test/wasm.test.ts` verifying identical stdout, stderr, and exit codes across all 4 execution targets (`JS`, `C11`, `MiniVM`, and `Direct .wasm`) on arithmetic, recursion, UTF-8 text, lists, maps, JSON, and error paths.
- Measure `.wasm` binary size and runtime speed on representative workloads (`fib`, `sieve`, `strings`, `maps`) and add a WebAssembly section to [`docs/benchmarks.md`](../../docs/benchmarks.md).

### Gate S4
- `node test/wasm.test.ts`, `./bin/mini test`, `node test/site-links.test.ts`, and `node tools/c-bootstrap.ts --fast` pass 100%.
- Zero regression to JS, C11, or `MiniVM` fixed points and test suites.

---

## 7. Stage S5 — Standalone Multi-Root Projects (`mini.json`), Early-Cutoff Module Cache & Library-First SDK

Make Mini effortless to use outside its own repository checkout and faster during iterative editing/LSP sessions (`S5.1 -> S5.2`).

### Step S5.1 — Explicit Multi-Root Resolution, Optional `mini.json` & `./bin/mini new`
- Upgrade [`libs/compiler/modules.mini`](../../libs/compiler/modules.mini) and [`tools/compiler.mini`](../../tools/compiler.mini) to accept explicit roots (`--stdlib <dir>`, `--project <dir>`, `--pkg name=dir`, plus `MINI_STDLIB_DIR` env var) instead of assuming repository-relative `libs/` layout.
- Add optional `mini.json` project manifest discovery (parsed with Mini's built-in [`libs/core/json.mini`](../../libs/core/json.mini) — zero new parsers):
  ```json
  {
    "name": "my-app",
    "entry": "src/main.mini",
    "libs": ["src/lib"],
    "target": "js"
  }
  ```
- Support zero-arg project commands (`mini run`, `mini check`, `mini test`, `mini build`) when `mini.json` is present while preserving 100% compatibility with single-file `mini run script.mini`.
- Add `./bin/mini new <name>` scaffolding a runnable standalone project (`mini.json`, `src/main.mini`, `test/main.test.mini`).

### Step S5.2 — Per-Module Early-Cutoff AST Cache & Library-First SDK Docs
- Add a per-module source-hash + public-signature ("early cutoff") AST cache in [`libs/compiler/modules.mini`](../../libs/compiler/modules.mini) so repeated checks and [`tools/lang-server.mini`](../../tools/lang-server.mini) (LSP) sessions skip re-lexing and re-parsing unchanged `libs/core/*` imports.
- Verify an isolated external project test (`/tmp/mini-ext-demo` completely outside the Mini repo) passes `mini check`, `mini test`, `mini run`, and `mini compile --target c` / `--target wasm`.
- Document the project manifest, multi-root flags, and programmatic `libs/compiler/*` SDK usage in [`docs/tooling.md`](../../docs/tooling.md) and [`docs/compiler.md`](../../docs/compiler.md).

### Gate S5
- External isolated-directory project test (`mini new` → `check` → `test` → `run` → `compile`) passes cleanly outside the Mini repository.
- LSP incremental hover/diagnostic latency improves measurably with early-cutoff module caching.
- `./bin/bootstrap`, `./bin/mini check`, `./bin/mini test`, `node tools/c-bootstrap.ts --fast`, and `node --test test/site-links.test.ts test/site-groups.test.ts` all pass 100%.

---

## 8. Milestone Summary

| Stage | Steps | Primary Deliverable | Key Outcome | Exit Gate |
|---|---|---|---|---|
| **Stage S1** | `S1.1–S1.3` | `MiniVM` gas + `minivm_step` + `./bin/mini repl` + Playground Stepper | Safe sandboxed VM scripting, interactive REPL, live browser opcode stepper | **Gate S1:** Gas/step/REPL tests green; Tier 3 `minivm ≤ 55 KB` |
| **Stage S2** | `S2.1–S2.2` | `libs/compiler/opt.mini` (fold + DCE + single-use temp fold) | Cleaner JS/C11/`MiniCode` output and faster VM/runtime across all backends | **Gate S2:** `mir_validate`, eval-order parity, JS+C11 fixed points green |
| **Stage S3** | `S3.1–S3.3` | 16-byte SSO `mini_str` + 64-bit SWAR + zero-`libc` core + demand `MiniRT` | Faster C11 self-compile & UTF-8 scanning, smaller standalone C11 output | **Gate S3:** Freestanding `-Werror`, full `-O3` C bootstrap, benchmarks updated |
| **Stage S4** | `S4.1–S4.3` | Direct `MiniIR -> .wasm` / `.wat` + linear-memory `MiniRT` | Zero-dependency WebAssembly target in CLI & Playground alongside JS/C11/VM | **Gate S4:** 4-way parity (`JS`/`C11`/`MiniVM`/`.wasm`) & site tests green |
| **Stage S5** | `S5.1–S5.2` | Multi-root imports, optional `mini.json`, `mini new`, early-cutoff cache | Standalone projects anywhere on disk + faster incremental check/LSP | **Gate S5:** Isolated external project e2e test + full check/bootstrap green |
