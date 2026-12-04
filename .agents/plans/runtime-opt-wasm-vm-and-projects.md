# Mini Lean Runtime, IR Optimization, VM Debugger & Standalone Projects Plan

Status: **Completed, 2026-12-04** (`584eeb1` → `fc80390`, all 4 stages `S1–S4` and Gates `S1–S4` verified). This document specifies the lean 4-stage roadmap (**`Stages S1–S4`**, **`Steps S1.1–S4.2`**, **`Gates S1–S4`**) building on Mini's completed v2 `MiniIR` / `MiniCode` / freestanding `MiniRT` / 3-tier `MiniVM` / `-O3` C11 foundation (documented in [`mir-and-bytecode.md`](../../docs/mir-and-bytecode.md), [`portable-vm-and-embedding.md`](../../docs/portable-vm-and-embedding.md), [`website-and-linkage.md`](../../docs/website-and-linkage.md), and [`benchmarks.md`](../../docs/benchmarks.md)).

> [!NOTE]
> **Lean Scope Decision:** To keep Mini small (~7–8k core compiler lines, 3 clean backends: `JS`, `C11`, `MiniVM`), a hand-written raw-WASM emitter/linear-memory runtime and a custom freestanding IEEE-754 `f64_to_str` converter are intentionally excluded from this plan. Freestanding C11 output already compiles to WebAssembly via `clang --target=wasm32` when needed without maintaining a 4th backend or 2nd low-level runtime.

---

## 1. Guiding Principles & Non-Negotiables

1. **Preserve Mini's small, readable, hackable identity:** Keep the language grammar and dynamic value model focused and approachable (see [`README.md`](../../README.md) and [`why-mini.md`](../../docs/why-mini.md)).
2. **Keep 3 clean backends (`JS`, `C11`, `MiniVM`):** Never regress readable JS output, zero-package execution, freestanding C11 (`-ffreestanding -DMINI_FREESTANDING -Werror`), or 3-tier `MiniVM` compactness.
3. **Strict structured `MiniIR` invariant:** Keep `MiniIR` strictly structured (`if`/`else`, `while`, `return`) validated by `mir_validate` after optimization.
4. **Dual fixed-point & parity discipline:** Every atomic commit keeps `./bin/bootstrap`, `./bin/mini check`, `./bin/mini test`, `node tools/c-bootstrap.ts --fast` (`-O3`), and `node --test test/site-links.test.ts test/site-groups.test.ts` green.
5. **Zero-manifest single-file workflows always work:** Optional `mini.json` project manifests (`Stage S4`) never break `./bin/mini run hello.mini` or standalone script execution anywhere on disk.

---

## 2. Execution Sequencing & Architecture Overview

```mermaid
flowchart LR
    SRC["Mini Source (.mini)"] --> FE["Lexer -> AST -> Check -> Modules (Multi-Root + Early-Cutoff Cache, S4)"]
    FE --> LOWER["Lower -> MiniIR (Selective ANF)"]
    LOWER --> OPT["MiniIR Opt Pass: Fold + DCE + Single-Use Temp Fold (S2)"]
    OPT --> JS["emit-js.mini -> Readable JS"]
    OPT --> C["emit-c.mini -> C11: 16B SSO + SWAR UTF-8 + Demand MiniRT (S3)"]
    OPT --> BC["bytecode.mini -> MICO v1 Binary"]
    BC --> VM["vm.mini -> MiniVM: Gas + Step Debugger + REPL + Playground Stepper (S1)"]
```

Atomic commit order across stages:
`S1.1 -> S1.2 -> S1.3 -> S2.1 -> S2.2 -> S3.1 -> S3.2 -> S3.3 -> S4.1 -> S4.2`

---

## 3. Stage S1 — `MiniVM` Gas Metering, Single-Step Debugger & Interactive REPL

Add bounded execution, live stepping, and an interactive REPL on top of [`libs/mini/vm/vm.mini`](../../libs/mini/vm/vm.mini) so `MiniVM` becomes both a safe sandboxed companion runtime and an interactive teaching/debugging tool (`S1.1 -> S1.2 -> S1.3`).

### Step S1.1 — Resumable VM State, Gas Budgets & Breakpoints (`libs/mini/vm/vm.mini`)
- Refactor `minivm_exec_fn` and `minivm_run` in [`libs/mini/vm/vm.mini`](../../libs/mini/vm/vm.mini) around an explicit resumable execution state (`minivm_init(mod, program_args, options)`):
  - Explicit call-frame stack (`frames`) instead of host recursion so `minivm_step(vm)` can step **one `MICO` opcode at a time** across function calls and returns cleanly!
  - `minivm_step(vm)`: executes exactly one `MICO` opcode and returns `{ status, pc, fn_idx, steps, gas_left, value, error }` (`status` in `"running"`, `"halted"`, `"paused"`, `"out_of_gas"`, `"error"`).
  - `minivm_run_budgeted(vm, gas_limit, breakpoints)`: runs until halt, breakpoint hit, gas exhaustion, or runtime error.
  - `minivm_snapshot(vm)`: returns current function name, `pc`, opcode name, operand stack values, and active frame locals for debuggers.
  - Keep existing `minivm_run(mod, program_args)` as a thin wrapper with unlimited gas (`gas = -1`) for 100% backward compatibility.

### Step S1.2 — CLI `--gas`, Interactive `./bin/mini repl` & Playground Bytecode Stepper
- **CLI gas flags:** Add `--gas N` to `tools/minivm.mini`, `tools/mini-ir-run.mini`, and `tools/mini-eval.mini` (later consolidated into `tools/mini-run-vm.mini`, `tools/mini-run-ir.mini`, `tools/mini-run.mini`) (exit non-zero with a clear diagnostic on budget exhaustion).
- **Interactive REPL (`tools/repl.mini` → `./bin/mini repl`):**
  - Read-eval-print loop powered by `MiniEval` / `MiniVM` supporting expressions, statements, persistent top-level functions & variables across inputs, and commands (`:ir`, `:code`, `:reset`, `:help`, `:quit`).
  - Register in [`tools/mini-tools.json`](../../tools/mini-tools.json) and [`tools/mini.mini`](../../tools/mini.mini).
- **Browser Playground Live Stepper (`site/playground/worker.js` & `site/build.ts`):**
  - Add `Step`, `Continue`, `Reset`, and `Gas` controls in the `MiniCode` inspector tab so users can step opcode-by-opcode through compiled `MICO` v1 bytecode and watch the PC, operand stack, and active locals update live.

### Step S1.3 — Gas, Step-Trace & REPL Verification
- Add focused unit tests in `test/unit/` and host integration tests verifying:
  - Infinite `while (true)` loop halts deterministically at exact `--gas` limit in both JS and native C11 `MiniVM`.
  - Opcode-by-opcode `minivm_step` produces identical stdout and return values to `minivm_run` across arithmetic, recursion, lists, maps, and host calls.
  - Interactive REPL session test covering expressions, persistent functions/vars, `:ir`, `:code`, and `:reset`.

### Gate S1
- `./bin/mini test --unit`, `./bin/mini test`, `./bin/mini check`, `node test/tiers.test.ts`, and `node --test test/site-links.test.ts test/site-groups.test.ts` pass 100%.
- Native `-O3` Tier 3 `minivm` binary size remains compact (`≤ 60 KB`) with `< 2 ms` startup and deterministic gas preemption.

---

## 4. Stage S2 — `MiniIR` Semantic Optimization Pass (`opt.mini`) & Single-Use Temp Folding

Add a compact, target-agnostic optimization pass over [`libs/mini/compiler/mir.mini`](../../libs/mini/compiler/mir.mini) running once for all 3 backends (`JS`, `C11`, `MiniCode`) (`S2.1 -> S2.2`).

### Step S2.1 — Target-Agnostic `libs/mini/compiler/opt.mini` (`mir_optimize`)
- Create `libs/mini/compiler/opt.mini` running strictly between [`libs/mini/compiler/lower.mini`](../../libs/mini/compiler/lower.mini) and `mir_validate`:
  1. **Constant folding & algebraic simplification:** Fold pure constant unary/binary ops (`+`, `-`, `*`, `/`, `%`, `==`, `!=`, `<`, `<=`, `>`, `>=`, `not`, constant text `+`) while preserving exact Mini division-by-zero / type-error runtime behavior (never fold faulting expressions).
  2. **Dead-branch & unreachable-statement elimination (DCE):** Simplify `if (true)` / `if (false)` to the taken branch, drop `while (false)`, and prune statements strictly following an unconditional `return` in the same block.
  3. **Single-use ANF temporary folding:** When a compiler-synthesized ANF temp `_tN` is declared/assigned once and immediately consumed in the next statement's sole use with no intervening side effects or aliasing writes, fold its expression inline — eliminating redundant `_t0 = expr; x = _t0;` chatter in generated JS, `-O0` C11, and `MiniCode` bytecode while strictly preserving left-to-right evaluation order.

### Step S2.2 — CLI Inspection Flags, Differential Eval-Order Suite & Measurements
- Wire `--no-opt` and `--dump-ir=pre-opt` / `--dump-ir=post-opt` on [`tools/compiler.mini`](../../tools/compiler.mini) (default `--dump-ir` prints post-opt `MiniIR`; Playground `MiniIR` tab supports toggling `Post-Opt` / `Pre-Opt`).
- Add differential evaluation-order regression tests (`f(a(), b())`, short-circuit `and`/`or` side effects, loop-condition side effects, faulting constant division) verifying identical behavior across `--no-opt` and optimized builds on JS, C11, and `MiniVM`.
- Record pre- vs. post-opt `MiniCode` opcode count, JS/C11 size, and runtime impact in [`docs/benchmarks.md`](../../docs/benchmarks.md).

### Gate S2
- `mir_validate` passes on 100% of post-opt `MiniIR` modules across the compiler, tools, libraries, and test suite.
- `./bin/bootstrap`, `./bin/mini check`, `./bin/mini test`, and `node tools/c-bootstrap.ts --fast` pass byte-identical fixed points.

---

## 5. Stage S3 — 16-Byte SSO `mini_str`, 64-Bit SWAR UTF-8, Size-Protected Cache & Demand-Filtered `MiniRT`

Upgrade the C11 runtime internals in [`libs/mini/compiler/emit-c/`](../../libs/mini/compiler/emit-c/) for faster C11 execution and dramatically smaller standalone C11 output with zero changes to Mini's syntax or JS semantics (`S3.1 -> S3.2 -> S3.3`).

### Step S3.1 — 16-Byte Tagged-Union `mini_str` (14-Byte SSO + Static Pool)
- Upgrade `mini_string` in [`libs/mini/compiler/emit-c/value.mini`](../../libs/mini/compiler/emit-c/value.mini) and [`libs/mini/compiler/emit-c/text.mini`](../../libs/mini/compiler/emit-c/text.mini) to a 16-byte register-passed value layout (`sizeof(mini_str) == 16`, little-endian byte 15 bit 7 as SSO/external discriminator):
  - **SSO (`len <= 14`, bit 7 = `0`):** inline `char buf[15]` + `uint8_t tag` (low 4 bits = byte length, NUL-terminated) → **zero arena allocations** for single-char `text_at`, tokens, keywords, short map keys, and short slices.
  - **External / Static Pool (`len > 14`, bit 7 = `1`):** `const char *data; uint32_t byte_len; uint32_t meta;` (bit 31 = `1`, bits `0..30` = known `cp_len` or `0x7FFFFFFF` lazy).
  - **Fast paths:** 2-word `uint64_t` equality for SSO, 1-instruction SWAR ASCII check `((w0 | w1) & 0x8080808080808080ULL) == 0`, and compile-time `cp_len` stamped onto every static string pool literal.

### Step S3.2 — 64-Bit SWAR UTF-8 Engine, Size-Protected Cursor Cache & Freestanding `mini_memchr`/`mini_memmem`
- Add portable ISO C11 64-bit SWAR `mini_utf8_count_cps(const char *p, size_t n)` (8 bytes/iteration, pure-ASCII fast skip, branchless continuation-byte counting) in [`libs/mini/compiler/emit-c/text.mini`](../../libs/mini/compiler/emit-c/text.mini).
- Upgrade the 16-slot MRU cursor cache to a **size-protected 4-way set-associative cache** (protecting large `>= 4096 B` non-ASCII documents from eviction by tiny token slices and bypassing the cache for `< 64 B` / SSO strings).
- Add freestanding word-at-a-time `mini_memchr` / `mini_memmem` and freestanding `mini_i64_to_str` in [`libs/mini/compiler/emit-c/freestanding.mini`](../../libs/mini/compiler/emit-c/freestanding.mini) for fast substring search and zero-`libc` integer formatting (retaining hosted `snprintf`/`strtod` only for floats where hosted `libc` is available).

### Step S3.3 — Demand-Filtered `MiniRT` Emission & Regression/Benchmark Gate
- Track used `MiniRT` helper groups in [`libs/mini/compiler/emit-c.mini`](../../libs/mini/compiler/emit-c.mini) and [`libs/mini/compiler/emit-c/registry.mini`](../../libs/mini/compiler/emit-c/registry.mini) so small programs and Tier 3 `minivm` omit unused runtime groups (file, process, path, time, display, map/list when unused), shrinking generated C11 by 40–70% on small programs.
- Add focused C11 regression tests covering SSO boundaries (`0, 1, 13, 14, 15, 16, 63, 64` bytes), multi-byte UTF-8 straddling 8-byte SWAR boundaries, large non-ASCII document + 10,000 tiny-slice interleaving (proving zero $O(N^2)$ thrashing), and `-ffreestanding -DMINI_FREESTANDING -Werror` in `test/freestanding.test.ts`.
- Benchmark C11 `-O3` self-compilation (`tools/compiler.mini` → JS and C11) and Tier 3 `MiniVM` before/after in [`docs/benchmarks.md`](../../docs/benchmarks.md).

### Gate S3
- `node test/freestanding.test.ts`, `node test/tiers.test.ts`, and `node tools/c-bootstrap.ts` (full C bootstrap + native test suite at `-O3`) pass 100% under `-std=c11 -Wall -Wextra -Werror`.
- Measurable C11 speedup and smaller generated C11 size recorded in [`docs/benchmarks.md`](../../docs/benchmarks.md).

---

## 6. Stage S4 — Standalone Multi-Root Projects (`mini.json`), `./bin/mini new` & Early-Cutoff Module Cache

Make Mini effortless to use outside its own repository checkout and faster during iterative editing/LSP sessions (`S4.1 -> S4.2`).

### Step S4.1 — Explicit Multi-Root Resolution, Optional `mini.json` & `./bin/mini new`
- Upgrade [`libs/mini/compiler/modules.mini`](../../libs/mini/compiler/modules.mini) and [`tools/compiler.mini`](../../tools/compiler.mini) to accept explicit roots (`--stdlib <dir>`, `--project <dir>`, `--pkg name=dir`, plus `MINI_STDLIB_DIR` env var) instead of assuming repository-relative `libs/` layout.
- Add optional `mini.json` project manifest discovery (parsed with Mini's built-in [`libs/core/json.mini`](../../libs/core/json.mini) — zero new parsers):
  ```json
  {
    "name": "my-app",
    "entry": "src/main.mini",
    "libs": ["src/lib"],
    "target": "js"
  }
  ```
- Support zero-arg project commands (`mini run`, `mini check`, `mini test`, `mini compile`) when `mini.json` is present while preserving 100% compatibility with single-file `mini run script.mini`.
- Add `./bin/mini new <name>` (`tools/new.mini`) scaffolding a runnable standalone project (`mini.json`, `src/main.mini`, `test/main.test.mini`).

### Step S4.2 — Per-Module Early-Cutoff AST Cache & SDK Documentation
- Add a per-module source-hash + export-signature ("early cutoff") AST cache in [`libs/mini/compiler/modules.mini`](../../libs/mini/compiler/modules.mini) so repeated checks and [`tools/lang-server.mini`](../../tools/lang-server.mini) (LSP) sessions skip re-lexing and re-parsing unchanged `libs/core/*` imports.
- Add an isolated external-directory integration test (`/tmp/mini-ext-demo` outside the Mini checkout) verifying `mini new` → `mini check` → `mini test` → `mini run` → `mini compile --target c`.
- Document the project manifest, multi-root flags, REPL, `--gas`, `--no-opt`, and programmatic `libs/mini/compiler/*` SDK usage across [`docs/tooling.md`](../../docs/tooling.md), [`docs/compiler.md`](../../docs/compiler.md), [`docs/mir-and-bytecode.md`](../../docs/mir-and-bytecode.md), [`docs/portable-vm-and-embedding.md`](../../docs/portable-vm-and-embedding.md), and [`docs/benchmarks.md`](../../docs/benchmarks.md).

### Gate S4
- External isolated-directory project test passes cleanly outside the Mini repository.
- LSP incremental hover/diagnostic latency improves measurably with early-cutoff module caching.
- `./bin/bootstrap`, `./bin/mini check`, `./bin/mini test`, `node tools/c-bootstrap.ts --fast`, `node test/freestanding.test.ts`, `node test/tiers.test.ts`, and `node --test test/site-links.test.ts test/site-groups.test.ts` all pass 100%.

---

## 7. Milestone Summary

| Stage | Steps | Primary Deliverable | Key Outcome | Exit Gate |
|---|---|---|---|---|
| **Stage S1** | `S1.1–S1.3` | `MiniVM` gas + `minivm_step` + `./bin/mini repl` + Playground Stepper | Safe sandboxed VM scripting, interactive REPL, live browser opcode stepper | **Gate S1:** Gas/step/REPL tests green; Tier 3 `minivm ≤ 60 KB` |
| **Stage S2** | `S2.1–S2.2` | `libs/mini/compiler/opt.mini` (fold + DCE + single-use temp fold) | Cleaner, smaller JS/C11/`MiniCode` output across all 3 backends | **Gate S2:** `mir_validate`, eval-order parity, JS+C11 fixed points green |
| **Stage S3** | `S3.1–S3.3` | 16-byte SSO `mini_str` + 64-bit SWAR + size-protected cache + demand `MiniRT` | Faster C11 self-compile & UTF-8 scanning, 40–70% smaller standalone C11 output | **Gate S3:** Freestanding `-Werror`, full `-O3` C bootstrap, benchmarks updated |
| **Stage S4** | `S4.1–S4.2` | Multi-root imports, optional `mini.json`, `mini new`, early-cutoff cache | Standalone projects anywhere on disk + faster incremental check/LSP | **Gate S4:** Isolated external project e2e test + full check/bootstrap green |
