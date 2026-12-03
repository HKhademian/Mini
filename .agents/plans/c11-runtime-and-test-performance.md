---
name: c11-runtime-and-test-performance
status: completed
created: 2026-12-03
completed: 2026-12-03
completed_commit: 55741ae
---

# Mini C11 Runtime, Static String Pool, Native Text Primitives & Test Parallelism Plan

Status: **Completed (`Stages P0–P4`, `Steps P0.1–P4.2`, `Gates P0–P4`), 2026-12-03 (through `55741ae`)**. This document specifies the staged performance plan running **after** the completed [Compiler Pipeline, MiniIR, MiniRT/MiniSTD, MiniVM, and Tooling Plan](compiler-pipeline-and-tooling.md) (`Stages 0–7`, v1 retired, JS `$mini_text` remediation landed at `18bf45d`) and the [Mini Website v2 Plan](site-docs-linkage-and-playground.md) (`Phases 1–3`).

> [!NOTE]
> **Plan Chain & Recognizable Stage/Step IDs:**
> 1. **Completed:** [`compiler-pipeline-and-tooling.md`](compiler-pipeline-and-tooling.md) — `Stages 0–7` (staged pipeline, `MiniIR`, freestanding `MiniRT`, `MiniCode`/`MiniVM`, v1 retirement, JS `$mini_text` cache fix).
> 2. **Completed:** [`site-docs-linkage-and-playground.md`](site-docs-linkage-and-playground.md) — `Phases 1–3` (`mini://` linkage, docs portal, module reference, online playground).
> 3. **Next (this plan):** [`c11-runtime-and-test-performance.md`](c11-runtime-and-test-performance.md) — **`Stages P0–P4`**, **`Steps P0.1–P4.2`**, **`Gates P0–P4`** (`P` prefix = *Performance*, preventing ID collisions with `Stages 0–7` and `Phases 1–3`).

Land every step in strict atomic commit order:
`P0.1 -> P0.2 -> P1.1 -> P1.2 -> P2.1 -> P2.2 -> P2.3 -> P3.1 -> P3.2 -> P3.3 -> P4.1 -> P4.2`.

---

## 1. Empirical Baseline & Root-Cause Diagnosis

Direct profiling on macOS arm64 (Node.js v26.14.0, `cc -std=c11 -O1`) at commit `2148883` isolated two independent bottlenecks behind the **143.13 s** full `node tools/c-bootstrap.ts` run, the **~75 s** standalone `./bin/mini test` run, and the **11.8× C11-vs-V8 self-compile gap**:

### 1.1 Test-Suite Serialization Bottleneck (`~65 s` standalone / `115 s` under 2× driver contention)
- All **531 non-tooling scenarios combined** take only **11.84 s**:
  - `cases/compiler/` (4 scenarios): `0.40 s`
  - `cases/language/` (351 scenarios): `6.17 s`
  - `cases/native/` (92 scenarios): `3.50 s`
  - `cases/showcase/` (84 scenarios): `1.77 s`
- The **71 `cases/tooling/` scenarios** take **~65 s standalone**, dominated by:
  - `tooling.release` (11 scenarios): **`40.15 s`**
  - `tooling.verify` (11 scenarios): **`8.91 s`**
  - `tooling.compile` (`4.15 s`), `tooling.check` (`3.46 s`), `tooling.test` (`2.95 s`), `tooling.format` (`2.60 s`)
- **Root causes:**
  1. [`libs/tools/test.mini`](../../libs/tools/test.mini) (lines 81–83) marks **every** `kind == "tool"` scenario `serial: true`, forcing all 71 tool scenarios to execute **one at a time on 1 CPU core**, even though [`libs/tools/cases.mini`](../../libs/tools/cases.mini) (lines 488–510) already clones workspace-mutating tool cases (`tooling.release`) into isolated per-scenario temp directories (`work`).
  2. [`tools/c-bootstrap.ts`](../../tools/c-bootstrap.ts) launches both the JS test driver and the C test driver in parallel without splitting `MINI_TEST_JOBS`, oversubscribing a 10-core CPU with 20 concurrent workers.

### 1.2 Native C11 Compiler Runtime & Memory Bottlenecks (`2.49 s` & `333 MiB RSS` vs. V8 `0.21 s`)
Measuring native C11 `compiler` compiling `tools/compiler.mini` to JS via `/usr/bin/time -l`:
- Wall time: **`2.49 s`** (`2.29 s` user, `0.03 s` sys) — **11.8× slower** than Node V8 (`0.21 s`).
- Peak RSS: **`348,979,200 B` (`332.8 MiB`)** to compile ~250 KB of Mini source (**~1,300× memory amplification**).
- `Run native bootstrap` in `c-bootstrap.ts`: **`4.61 s`** (`-O1`) / **`4.00 s`** (`-O3`).
- **Root causes:**
  1. **Runtime string-literal arena bloat ([`libs/compiler/emit-c.mini`](../../libs/compiler/emit-c.mini), lines 649–660):** Every evaluation of a `MIR_CONST` string literal (`"node_kind"`, `"op"`, `"name"`, `"value"`, `" "`, etc.) appends a fresh copy to `context->buffer` and calls `MINI_ID(value_text)(...)`. Millions of AST/MIR map lookups copy static literals onto the heap, triggering repeated multi-hundred-MiB `realloc`/`memcpy` cycles and millions of redundant UTF-8 scans.
  2. **Double UTF-8 scan in `MINI_ID(value_text)` ([`libs/compiler/emit-c.mini`](../../libs/compiler/emit-c.mini), lines 580–598):** Every call to `value_text` walks the string **twice** — first decoding every byte in `text_scalar_length`, then looping over all bytes again to check `byte > 127` (`ascii`). Because UTF-8 has no header and ASCII is purely 8th-bit-clear (`(byte & 0x80) == 0`), a single 64-bit SWAR ASCII-first pass determines both `ascii` and `scalars` at 8 bytes/iteration, falling back to UTF-8 scalar counting only from the first byte `>= 0x80`.
  3. **Missing C11 host overrides for `text_find`, `text_find_from`, and `text_split` ([`libs/compiler/emit-c/text.mini`](../../libs/compiler/emit-c/text.mini)):** None of these three hot functions have C11 host implementations, so compiled C11 executes pure-Mini `text_get` character loops.
  4. **$O(N^2)$ non-ASCII scalar indexing ([`libs/compiler/emit-c/text.mini`](../../libs/compiler/emit-c/text.mini), lines 81–112):** For any string with even a single non-ASCII byte (such as `→` or `—` in `///` comments), `ascii == 0`, causing `text_scalar_offset` to scan from byte `0` on every `text_get(source, pos)` call.
  5. **Scalar byte-by-byte `MINI_ID(memcpy)` / `memcmp` / `memset` on hosted builds ([`libs/compiler/emit-c/freestanding.mini`](../../libs/compiler/emit-c/freestanding.mini), lines 40–76):** Hosted builds (where `<string.h>` is already included and `-O1` is used) currently run scalar byte loops instead of libc/SIMD `memcpy`/`memcmp`/`memset`/`memmove`/`strlen`, slowing `map_key_equal`, `text_compare`, `vec_append`, and `map_copy`.

---

## 2. Guiding Principles & Non-Negotiables

1. **Zero language syntax or observable semantic changes:** Every `.mini` program, `cases/` fixture, `--reference` fallback, and JS/C11/Tier 1–3 differential test keeps identical stdout, stderr, and exit status.
2. **Strict freestanding `MiniRT` integrity (`-ffreestanding -DMINI_FREESTANDING -Werror`):** Zero `libc` headers or symbols may leak into `#if defined(MINI_FREESTANDING)` paths. Hosted optimizations (e.g., libc `memcpy`/`memcmp`) must stay strictly under `#if !defined(MINI_FREESTANDING)`, paired with fast 64-bit word-at-a-time ISO C11 implementations for freestanding builds.
3. **Zero test-coverage reduction:** Default `node tools/c-bootstrap.ts` continues running the complete 4-way JS/C compiler matrix, all 602 JS scenarios, all 602 C scenarios, byte-identical output comparison, native bootstrap, and `bin/mini verify`. Parallelization must preserve 100% deterministic output ordering and workspace isolation.
4. **Pure-Mini `--reference` parity preserved:** Every new C11 text host override (`text_find`, `text_find_from`, `text_split`) must match the exact edge-case behavior of [`libs/core/text.mini`](../../libs/core/text.mini) (invalid argument types, negative indices, empty needle/divider, surrogate-free UTF-8 scalar indexing, clamping).
5. **Self-hosting fixed point at every atomic commit:** Whenever compiler or tool sources change, promote `dist/compile.js` and `bin/bootstrap` cleanly and verify `./bin/bootstrap`, `./bin/mini check`, and C11 fixed points at every stage gate.

---

## 3. Agent Execution Guidelines & Plan-Deviation Protocol

Any agent executing this plan **must** follow this protocol strictly across sessions:

### 3.1 Strict Step Ordering & Atomic Commits
1. **Execute strictly in order:** `P0.1 -> P0.2 -> P1.1 -> P1.2 -> P2.1 -> P2.2 -> P2.3 -> P3.1 -> P3.2 -> P3.3 -> P4.1 -> P4.2`. Do not skip ahead or batch unrelated stages into one commit.
2. **One atomic commit per completed step (or tightly coupled sub-step pair):** Follow [`.agents/rules/atomic-commits.md`](../rules/atomic-commits.md). Every commit must leave `./bin/mini check` green and `git status` clean.
3. **Two-step bootstrap promotion rule:** Whenever an edit changes emitted JavaScript or C11 from `libs/compiler/` or tool behavior in `libs/tools/`:
   - Run `node dist/compile.js tools/compiler.mini dist/compile.js && node dist/compile.js tools/bootstrap.mini bin/bootstrap && chmod +x bin/bootstrap && ./bin/bootstrap` to verify `gen2 == gen3` fixed point.
   - If compiler output hashes change intentionally, refresh `cases/tooling/verify-bootstrap.stdout` via `./bin/mini verify > cases/tooling/verify-bootstrap.stdout` and verify `./bin/mini test verify` passes.
   - Never hand-edit `bin/bootstrap` or `dist/*.js`.
4. **Formatting hygiene:** Run `node dist/format.js --check` on every modified `.mini` file before committing (use `--write` if needed).

### 3.2 Mandatory Per-Step Reporting
After completing each step (and before starting the next stage), report concisely:
- **Step ID & Name:** e.g., `Stage P2 / Step P2.2 — Compile-Time Static String Literal Pool` + commit SHA.
- **Measured Delta:** key before/after metric for that step (e.g., C11 RSS, self-compile wall time, `c-bootstrap.ts` time).
- **Verification Commands & Results:** exact commands executed and pass/fail counts.
- **Next Step:** next step ID and remaining steps in the current stage.

### 3.3 Plan-Deviation & Blocker Protocol
Whenever the executor encounters an unplanned blocker, hidden bug, or necessary design deviation:
1. **Never silently absorb or work around it.** Report:
   - **Finding / Blocker:** exact root cause with `file:line` / symbol references.
   - **Immediate Resolution:** minimal fix applied (or proposed options if it alters a non-negotiable).
   - **Plan Impact:** whether follow-up cleanup is required or whether user sign-off is needed before deviating from any §2 non-negotiable.
2. **Prohibited shortcuts:**
   - Do **not** silence `-Wall -Wextra -Werror` warnings by dropping warning flags or adding unsafe UB casts.
   - Do **not** weaken `cases/` assertions, skip flaky parallel tests, or disable `MINI_FREESTANDING` tests.
   - Do **not** leave temporary `v2`/`perf`/`wip` filenames, debug prints, or `/tmp` benchmark artifacts in the repository.

---

## 4. Architecture & Sequencing Overview

```mermaid
flowchart LR
    P0["Stage P0: Baseline Snapshot & C11 Perf/Stress Test"] --> P1["Stage P1: Parallel Isolated Tool Tests + Balanced c-bootstrap"]
    P1 --> P2["Stage P2: Fast mem* + Static String Pool + SWAR value_text (C11)"]
    P2 --> P3["Stage P3: Native C11 text_find/find_from/split + Non-ASCII Cursor"]
    P3 --> P4["Stage P4: Full Benchmarks, Docs Update & Gate P4"]
```

Executing `Stage P1` before `Stages P2–P3` immediately cuts the test-suite feedback loop by ~3× for every subsequent verification gate in `P2–P4`.

---

## 5. Stage P0 — Baseline Snapshot & C11 Regression Harness

Capture exact pre-change C11 memory/latency metrics and lock in a repeatable C11 UTF-8 / string-pool / search stress test before modifying runtime code (`P0.1 -> P0.2`).

### Step P0.1 — Record Reproducible C11 & Test-Suite Baseline Metrics
- Run and record (in the working session log for `P4.1` comparison):
  - `/usr/bin/time -l` wall time, user/sys CPU, and peak RSS of native C11 `-O1` `compiler` compiling `tools/compiler.mini` → JS and → C11.
  - Standalone `./bin/mini test` wall time and per-category timings (`compiler`, `language`, `native`, `showcase`, `tooling.release`, `tooling.verify`).
  - `node tools/c-bootstrap.ts --fast` and full `node tools/c-bootstrap.ts` wall times.
  - Native C11 `-O2` runtimes of `samples/programs/fibonacci.mini`, `samples/programs/tokenizer.mini`, and `samples/programs/eml-play.mini`.

### Step P0.2 — Add C11 String-Pool, Text-Search & Non-ASCII Stress Test
- Add a focused test in [`test/freestanding.test.ts`](../../test/freestanding.test.ts) (or a dedicated `test/c11-text-perf.test.ts` included in verification gates) exercising both hosted and `-ffreestanding -DMINI_FREESTANDING` builds on:
  - Repeated string literal lookups in a 50,000-iteration map loop (verifying `mini_host_mem_grow` does not grow linearly with literal evaluations after `P2.2`).
  - `text_find`, `text_find_from` (hits, misses, negative/clamped starts, empty needle, repeated first bytes, multi-byte UTF-8 Persian/CJK/emoji), and `text_split` (empty divider, leading/trailing/consecutive dividers, UTF-8 dividers) with differential parity against Node JS output.
  - Sequential `text_get` / `text_to_code` / `text_slice` across a 20 KB non-ASCII document interleaved with short 4-byte token accesses (confirming linear scaling, zero $O(N^2)$ thrashing, and exact scalar parity with JS).

### Gate P0
- Baseline numbers recorded reproducibly.
- New C11 stress/parity test passes on both hosted and `-ffreestanding -DMINI_FREESTANDING -Wall -Wextra -Werror` builds.
- `./bin/mini check` passes cleanly.

---

## 6. Stage P1 — Parallel Isolated Tool Tests & Balanced `c-bootstrap.ts` Scheduling

Eliminate the artificial 1-core bottleneck on isolated tool tests while preserving deterministic test output and balanced CPU scheduling (`P1.1 -> P1.2`).

### Step P1.1 — Parallelize Isolated `kind == "tool"` Scenarios in `libs/tools/test.mini`
- Audit every `cases/tooling/*.case.json` manifest to verify isolation:
  - `tooling.release`: every scenario uses `"workspace": "clean"` or `"dirty"` → isolated temp directory via `case_tool_workspace` ([`libs/tools/cases.mini`](../../libs/tools/cases.mini)).
  - `tooling.verify`, `tooling.check`, `tooling.compile`, `tooling.format`, `tooling.cli`, `tooling.lsp`, `tooling.bench`, `tooling.run`, `tooling.run-alias`: read-only against `project_root` or write strictly inside per-scenario temp `work`.
  - `tooling.test`: spawns nested test runner invocations — keep `serial: true` (setting `MINI_TEST_JOBS=1` in [`tools/test-pool.ts`](../../tools/test-pool.ts)) **only** for `id == "tooling.test"`.
- Update [`libs/tools/test.mini`](../../libs/tools/test.mini) (lines 81–83) from:
  ```mini
  if map_get(definition, "kind") == "tool" {
      map_set(task, "serial", true);
  }
  ```
  to:
  ```mini
  if map_get(definition, "id") == "tooling.test" {
      map_set(task, "serial", true);
  }
  ```
- Re-bootstrap (`./bin/bootstrap`) so `dist/test.js` picks up the change.
- Run `./bin/mini test` 3 consecutive times to verify zero flakiness, zero temp-dir collisions, and identical deterministic scenario ordering.

### Step P1.2 — Balance Worker Concurrency in `tools/c-bootstrap.ts`
- In [`tools/c-bootstrap.ts`](../../tools/c-bootstrap.ts), compute `const halfJobs = String(Math.max(1, Math.floor(availableParallelism() / 2)));` and pass `MINI_TEST_JOBS: halfJobs` to both parallel `Run JS test driver and workers` and `Run C test driver and workers` so the two drivers share cores cleanly without 2× oversubscription.
- Verify that `equal('test scenario results', jsResults, cResults)` still matches byte-for-byte across all 602 scenarios.

### Gate P1
- Standalone `./bin/mini test` passes **602/602** scenarios in **< 30 s** (down from ~75 s), with `tooling.release` dropping from **40.15 s → ~14–16 s**.
- Full `node tools/c-bootstrap.ts` passes with byte-identical JS/C driver output in **< 80 s** (down from 143.13 s).
- `./bin/mini check` and `./bin/mini test --unit` pass cleanly.

---

## 7. Stage P2 — Fast `MINI_ID(mem*)`, Static String Literal Pool & Single-Pass SWAR `value_text`

Eliminate the 333 MiB RSS amplification and redundant per-string scans in the C11 backend while preserving strict freestanding C11 compliance (`P2.1 -> P2.2 -> P2.3`).

### Step P2.1 — Hosted `libc` Delegation & 64-Bit Word-Fast Freestanding `MINI_ID(mem*)`
- In [`libs/compiler/emit-c/freestanding.mini`](../../libs/compiler/emit-c/freestanding.mini):
  - Under `#if !defined(MINI_FREESTANDING)`: delegate `MINI_ID(memcpy)`, `MINI_ID(memmove)`, `MINI_ID(memset)`, `MINI_ID(memcmp)`, `MINI_ID(strlen)`, and `MINI_ID(memchr)` directly to `<string.h>` (`memcpy`, `memmove`, `memset`, `memcmp`, `strlen`, `memchr`) so `-O1`/`-O2` hosted builds get full hardware SIMD/NEON acceleration.
  - Under `#if defined(MINI_FREESTANDING)`:
    - Use `__builtin_memcpy` / `__builtin_memmove` / `__builtin_memset` when `#if defined(__GNUC__) || defined(__clang__)` (or 64-bit `uint64_t` aligned word-at-a-time loops with scalar head/tail in portable ISO C11 — zero `libc` calls).
    - Implement freestanding word-fast `MINI_ID(memchr)` (using the `0x0101010101010101ULL` / `0x8080808080808080ULL` byte-match mask) and freestanding `MINI_ID(memmem)` (first-byte `MINI_ID(memchr)` scan + `MINI_ID(memcmp)` verification) for `Stage P3`.
- Keep all helper signatures strictly `static` and clean under `-std=c11 -Wall -Wextra -Werror -ffreestanding -DMINI_FREESTANDING`.

### Step P2.2 — Compile-Time Deduplicated Static String Literal Pool in `emit-c.mini`
- In [`libs/compiler/emit-c.mini`](../../libs/compiler/emit-c.mini):
  - Add a string-pool builder table on the emission context (`pool_map`: `raw_text -> { offset, length, scalars, ascii }`, `pool_bytes`: flat byte list, initialized with a single sentinel byte `0` when empty so `static unsigned char MINI_ID(str_pool_data)[]` is always valid ISO C11 with length ≥ 1).
  - For every `MIR_CONST` of kind `"text"`:
    - Intern the string once at compile time: compute `bytes = text_to_bytes(v)`, `length = list_length(bytes)`, `scalars = text_length(v)`, and `ascii = (length == scalars ? 1 : 0)`.
    - Emit **one** pure value initializer — zero `text_buffer_append`, zero error branch, zero runtime `value_text` call:
      ```c
      dest = (MINI_ID(value)) { .kind = MINI_ID(kind_text), .text = {
          .buffer = &MINI_ID(str_pool),
          .offset = <off>u,
          .length = <len>u,
          .scalars = <scalars>u,
          .scalars_known = 1,
          .ascii = <ascii>,
          .ascii_known = 1
      } };
      ```
  - Emit the single module-level static pool buffer before function definitions:
    ```c
    static unsigned char MINI_ID(str_pool_data)[] = { ... };
    static MINI_ID(text_buffer) MINI_ID(str_pool) = {
        .items = MINI_ID(str_pool_data),
        .count = <total_bytes>u,
        .capacity = <total_bytes>u,
        .item_size = 1u
    };
    ```
  - Safety invariant: `MINI_ID(str_pool)` is strictly read-only — no runtime path ever appends to or frees a `text.buffer` other than `context->buffer` (`text_merge`, `text_join`, `file_read`, `io_read_*` all append to `&context->buffer`). Verify no runtime helper mutates `arg.text.buffer`.

### Step P2.3 — Single-Pass 64-Bit SWAR ASCII-First `MINI_ID(value_text)`
- Replace the two separate loops in `MINI_ID(value_text)` ([`libs/compiler/emit-c.mini`](../../libs/compiler/emit-c.mini), lines 580–598) with a single ASCII-first 64-bit SWAR pass:
  1. Scan `data[0..length)` in 8-byte `uint64_t` chunks via `MINI_ID(memcpy)(&w, data + i, 8)` (strict-aliasing & unaligned-safe in ISO C11) checking `(w & 0x8080808080808080ULL) == 0`.
  2. Scan remaining `< 8` tail bytes checking `(data[i] & 0x80u) == 0`.
  3. **ASCII fast path (99%+ of strings):** if all bytes have bit 7 clear, set `ascii = 1`, `ascii_known = 1`, `scalars = length`, `scalars_known = 1` in **one pass** with zero `text_decode` calls.
  4. **Non-ASCII fallback:** on the first chunk/byte with bit 7 set at byte offset `pos`, set `ascii = 0`, `ascii_known = 1`, start `scalars = pos`, and decode UTF-8 scalars only across the remaining tail `data[pos..length)` (setting `scalars_known = 1` if valid UTF-8).

### Gate P2
- Native C11 `-O1` `compiler` peak RSS compiling `tools/compiler.mini` drops from **333 MiB → < 60 MiB** (verified via `/usr/bin/time -l`).
- `test/freestanding.test.ts` (including the `P0.2` 50,000-iteration literal loop asserting zero `mini_host_mem_grow` growth) passes under `-std=c11 -O2 -Wall -Wextra -Werror -ffreestanding -DMINI_FREESTANDING`.
- `./bin/mini test native` (92/92), `./bin/mini check`, `test/tiers.test.ts`, and `node tools/c-bootstrap.ts --fast` all pass with identical SHA-256 across all 4 compiler generations.

---

## 8. Stage P3 — Native C11 `text_find`, `text_find_from`, `text_split` & Non-ASCII Cursor Cache

Eliminate pure-Mini character loops in C11 text operations and $O(N^2)$ UTF-8 indexing on non-ASCII documents (`P3.1 -> P3.2 -> P3.3`).

### Step P3.1 — Freestanding C11 Host Overrides for `text_find` & `text_find_from`
- Add `MINI_ID(fn_text_find)` and `MINI_ID(fn_text_find_from)` in [`libs/compiler/emit-c/text.mini`](../../libs/compiler/emit-c/text.mini) and register `"core/text"` bindings in [`libs/compiler/emit-c/registry.mini`](../../libs/compiler/emit-c/registry.mini).
- Semantics (exact parity with [`libs/core/text.mini`](../../libs/core/text.mini) & [`libs/compiler/emit-js/text.mini`](../../libs/compiler/emit-js/text.mini)):
  - Non-text `source`/`needle` (or non-integer `start` in `text_find_from`): return `-1`.
  - Clamp negative `start < 0` to `0`.
  - Compute `start_byte`: if `source.ascii_known && source.ascii`, `start_byte = start` ($O(1)$); if `start > source.length`, return `-1`. Otherwise use `text_scalar_offset(context, source, start, &start_byte)`.
  - Empty `needle` (`needle.length == 0`): return `start` (clamped check `start <= total_scalars`, else `-1`).
  - Search `data + start_byte` of length `source.length - start_byte` using freestanding `MINI_ID(memmem)` (using `MINI_ID(memchr)` fast path when `needle.length == 1`).
  - **Miss short-circuit:** if not found, return `-1` immediately with **zero** UTF-8 scalar counting.
  - **Hit:** if `source.ascii_known && source.ascii`, return `(double)found_byte` directly ($O(1)$); otherwise count UTF-8 scalars only across `[start_byte, found_byte)` and return `(double)(start + delta_scalars)`.

### Step P3.2 — Freestanding C11 Host Override for `text_split`
- Add `MINI_ID(fn_text_split)` in [`libs/compiler/emit-c/text.mini`](../../libs/compiler/emit-c/text.mini) and register `"core/text"` in [`libs/compiler/emit-c/registry.mini`](../../libs/compiler/emit-c/registry.mini).
- Semantics:
  - Non-text `source` or `divider`: return empty list `[]`.
  - Empty `divider` (`divider.length == 0`): return 1-element list `[source]`.
  - Repeatedly locate `divider` with `MINI_ID(memmem)` and push zero-copy slice views into `source.buffer` (propagating `ascii = 1, ascii_known = 1, scalars = slice_len, scalars_known = 1` in $O(1)$ whenever `source.ascii_known && source.ascii`, avoiding `value_text` rescans on every token!).

### Step P3.3 — Per-Context Non-ASCII UTF-8 Cursor Cache (`text_scalar_offset`)
- Add a compact 16-entry direct-mapped + 1-slot MRU cursor cache on `MINI_ID(context)` in [`libs/compiler/emit-c.mini`](../../libs/compiler/emit-c.mini):
  ```c
  typedef struct {
      const MINI_ID(text_buffer) *buffer;
      size_t offset;
      size_t length;
      size_t last_scalar;
      size_t last_byte;
  } MINI_ID(utf8_cursor);
  ```
- In `MINI_ID(text_scalar_offset)(context, text, position, &byte_offset)`:
  1. **ASCII fast path:** `if (text.ascii_known && text.ascii)` → `byte_offset = position` in $O(1)$ (never touches cache).
  2. **Short-string bypass (`text.length < 64`):** decode directly without polluting the cursor cache (so short tokens/keys never evict large source files).
  3. **Cache hit (MRU first, then 16-entry slot hashed by `(buffer, offset, length)`):**
     - If `position >= cur->last_scalar`, step **forward** from `(cur->last_scalar, cur->last_byte)` instead of byte `0` (for sequential `pos = 0, 1, 2, ...`, this decodes exactly **1 scalar** per call → **$O(1)$**!).
     - If `position < cur->last_scalar` and `cur->last_scalar - position < position`, step **backward** over UTF-8 lead bytes (`(b & 0xC0u) != 0x80u`); otherwise scan forward from `0`.
     - Update the slot and MRU pointer.
- Note: `mini_arena_reset()` under `#if defined(MINI_FREESTANDING)` clears any global cache state if needed (keeping the cursor inside `MINI_ID(context)` means per-invocation `MINI_ID(context) context = {0};` resets it automatically with zero stale-pointer risk!).

### Gate P3
- Native C11 `-O1` `compiler` compiling `tools/compiler.mini` → JS drops from **2.49 s → < 0.45 s** (target `~0.15–0.35 s`, approaching Node V8's `0.21 s`).
- `Run native bootstrap` in `c-bootstrap.ts` drops from **4.61 s → < 1.2 s**.
- `P0.2` non-ASCII 20 KB document + 10,000 tiny-slice test passes in linear time on both hosted and freestanding C11 builds.
- `./bin/mini test native` (92/92), `./bin/mini test --unit` (11/11, including `reference.test.mini`), `test/freestanding.test.ts`, and `test/tiers.test.ts` all pass.

---

## 9. Stage P4 — Full Matrix Verification, Benchmark Report & Final Sign-Off

Re-measure the full benchmark suite, update repository documentation with verified before/after numbers, and close all verification gates (`P4.1 -> P4.2`).

### Step P4.1 — Re-Run Full Benchmarks & Update `docs/v2-pipeline-comparison.md`
- Re-run all `Stage P0` measurements on the final promoted compiler:
  - `/usr/bin/time -l` native C11 `-O1` & `-O2` self-compile (`tools/compiler.mini` → JS and → C11) wall time and peak RSS.
  - Standalone `./bin/mini test` (602 scenarios) and per-category timings (`tooling.release`, `tooling.verify`).
  - `node tools/c-bootstrap.ts --fast` and full `node tools/c-bootstrap.ts` (1,204 scenarios).
  - Native C11 `-O2` sample runtimes (`fibonacci`, `tokenizer`, `eml-play`) and generated `compiler.c` / binary sizes.
- Add a dedicated before/after C11 runtime & test-parallelism table to [`docs/v2-pipeline-comparison.md`](../../docs/v2-pipeline-comparison.md).

### Step P4.2 — Final End-to-End Verification & Plan Closure
- Mark this plan's frontmatter `status: completed` with commit hash and date.
- Confirm clean working tree (`git status -s` empty) and all gates green.

### Gate P4 (Final Acceptance Gate)
All of the following must pass on the final commit:
- `./bin/mini check` (repo checks, offline `mini://` links, and JS bootstrap fixed point)
- `./bin/mini test` (**602/602** scenarios passed)
- `./bin/mini test --unit` (**11/11** unit tests passed)
- `node tools/c-bootstrap.ts --test-comparison`
- `node tools/c-bootstrap.ts --fast` (**target < 18 s**, 4-way JS/C SHA-256 identical)
- `node tools/c-bootstrap.ts` (**target < 65 s**, full 1,204-scenario JS/C parity + native bootstrap + `bin/mini verify`)
- `node --test test/lang-server.test.ts test/release.test.ts test/site-links.test.ts test/site-groups.test.ts test/browser-proof.test.ts test/freestanding.test.ts test/tiers.test.ts` (all passed)

---

## 10. Projected Impact Summary

| Metric | Baseline (`2148883`) | Target After `P0–P4` |
|---|---:|---:|
| Native C11 self-compile (`compiler` → JS, `-O1`) | 2.49 s / 333 MiB RSS | **~0.15–0.35 s / < 50 MiB RSS** |
| `Run native bootstrap` (`c-bootstrap.ts`) | 4.61 s | **< 1.2 s** |
| `tooling.release` (11 scenarios) | 40.15 s | **~14–16 s** |
| Standalone `./bin/mini test` (602 scenarios) | ~75 s | **~20–28 s** |
| `node tools/c-bootstrap.ts --fast` | 27.06 s | **~14–18 s** |
| `node tools/c-bootstrap.ts` (full 1,204 scenarios) | 143.13 s | **~50–65 s** |
