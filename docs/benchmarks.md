# Mini Compiler, Runtime, and Tooling Benchmarks

Authoritative performance record across Mini's pipeline evolution — from the retired v1 baseline (`7a94787`), through the staged v2 pipeline + JS `$mini_text` remediation (`18bf45d`), to the C11 runtime, static string pool, native text primitives, UTF-8 cursor cache, test-suite parallelism, and `-O3` upgrades (`363878e`).

All numbers below were measured on macOS arm64, Node.js v26.14.0, Apple Clang (`cc -std=c11`).

---

## 1. Compiler Architecture & Size (LOC)

| Area | v1 Baseline (`7a94787`) | Current Pipeline | Notes |
|---|---:|---:|---|
| Core compiler (`libs/compiler/*.mini`) | 6 files / 2,759 LOC | 13 files / ~6,450 LOC | Typed `MiniAST`, `MiniModules` (VFS), `MiniCheck`, `MiniIR` + validator, `lower`, `emit-js`, `emit-c`, `MiniCode`, `MiniVM` |
| JS host overrides (`libs/compiler/emit-js/`) | 15 files / 1,304 LOC | 15 files / 1,439 LOC | Cached BMP/scalar `$mini_text` fast path + `#intrinsic` `text_find_from` |
| C11 host overrides (`libs/compiler/emit-c/`) | 15 files / 3,598 LOC | 17 files / ~4,400 LOC | Pure-C11 `number.mini` (zero `<math.h>`), freestanding `MiniRT`, 64-bit `mem*`/SWAR `memchr`/`memmem`, native `text_find`/`find_from`/`split`, non-ASCII cursor cache |
| Tool libraries (`libs/tools/`) | 15 files / 4,301 LOC | 17 files / ~5,930 LOC | Shared in-process v2 frontend for formatter/checker/LSP + `links.mini` & `docs.mini` |

---

## 2. Self-Compilation Speed, Optimization Levels & Binary Size (`tools/compiler.mini`)

Median of 5 runs comparing Node V8 (`dist/compile.js`) vs. native C11 compiler across optimization levels:

| Compiler Build | `cc` Build | Binary Size | `compiler -> JS` (wall / user) | `compiler -> C11` (wall / user) | Peak RSS (`-> JS` / `-> C11`) |
|---|---:|---:|---:|---:|---:|
| Pre-P0 C11 `-O2` (`2148883`) | 5.36 s | 1,281 KB | 2,491.0 ms (2.21 s) | 2,272.0 ms (2.19 s) | 333.0 MiB / 368.8 MiB |
| Current C11 `-O1` | 5.71 s | **991 KB** | **275.0 ms** (0.24 s) | **295.3 ms** (0.25 s) | 276.5 MiB / 305.2 MiB |
| Current C11 `-O2` | 7.21 s | **991 KB** | **264.5 ms** (0.22 s) | **273.1 ms** (0.23 s) | 276.6 MiB / 305.3 MiB |
| **Current C11 `-O3`** | 7.38 s | **1,007 KB** | **246.2 ms** (0.22 s) | **262.2 ms** (0.22 s) | 276.4 MiB / 305.3 MiB |
| Node V8 (`dist/compile.js`) | — | 459 KB (`.js`) | 201.6 ms | 225.9 ms | — |

Key gains:
- **10.1× faster** C11 `compiler -> JS` (`2,491 ms -> 246.2 ms`) and **8.7× faster** `compiler -> C11` (`2,272 ms -> 262.2 ms`), matching Node V8 on user CPU (`0.22 s`).
- **−23% smaller** native compiler binary (`1,312 KB -> 1,007 KB`) via compile-time deduplicated static string literal pooling (`context.buffer` dropped from `~150+ MB` to `4.2 MB`).

---

## 3. Representative Sample Artifacts & Runtimes (`-O3` vs. Node V8, median of 5)

| Sample | `.js` Size (v1 -> Current) | C11 `-O3` Binary | Node V8 Runtime | C11 `-O3` Runtime | C11 vs. v1 C11 / vs. V8 |
|---|---|---:|---:|---:|---|
| [`samples/programs/fibonacci.mini`](../samples/programs/fibonacci.mini) | 13,922 B -> **3,170 B** (4.4× smaller) | 106 KB | 25.38 ms | **2.06 ms** | **12.3× faster than V8** |
| [`samples/programs/tokenizer.mini`](../samples/programs/tokenizer.mini) | 23,679 B -> **4,088 B** (5.8× smaller) | 106 KB | 24.87 ms | **1.97 ms** | **12.6× faster than V8** |
| [`samples/programs/eml-play.mini`](../samples/programs/eml-play.mini) | 44,658 B -> **30,788 B** (−31%) | 157 KB | 47.46 ms | **141.94 ms** | **39% faster than v1 C11** (`233.7 ms`) |

---

## 4. Portable 3-Tier Execution (`fibonacci.mini`, C11)

| Tier / Artifact | `.c` Size | Native Binary | Payload Size | Runtime (median 5) |
|---|---:|---:|---:|---:|
| **AOT C11** (`emit-c`) | 125 KB | 92–106 KB | — | **1.6–2.1 ms** |
| **Tier 3 — `MiniVM`** (`tools/minivm.mini`, freestanding) | 556 KB | **~210 KB** | **224 B** (`.mico`) | **3.5 ms** |
| **Tier 2 — `MiniIR Runner`** (`tools/mini-ir-run.mini`, freestanding) | 610 KB | ~227 KB | 4,612 B (`.mir.json`) | **4.3 ms** |
| **Tier 1 — `MiniEval`** (`tools/mini-eval.mini`) | 1,444 KB | ~546 KB | source (`.mini`) | **13.9 ms** |

---

## 5. Developer Tooling, Test Suite & 4-Way C Bootstrap Speed

| Tool / Gate | Baseline | Current | Improvement |
|---|---:|---:|---:|
| `dist/format.js --check tools/compiler.mini` (median 5) | 152.8 ms (v1) | **39.3 ms** | **3.9× faster** |
| LSP `didOpen`/`didChange` -> `publishDiagnostics` | 65.7 ms (v1) | **4.72 ms** | **13.9× faster** (zero subprocesses) |
| LSP `textDocument/formatting` | 101.2 ms (v1) | **3.91 ms** | **25.9× faster** |
| `tooling.release` (11 isolated workspace scenarios) | 40.15 s | **18.17 s** | **2.2× faster** |
| `tooling.verify` (11 scenarios) | 8.91 s | **3.52 s** | **2.5× faster** |
| Standalone `./bin/mini test` (602 scenarios) | ~75 s | **36.24 s** | **2.1× faster** |
| `Run native bootstrap` (`c-bootstrap.ts`) | 4.61 s | **2.05 s** | **2.2× faster** |
| `node tools/c-bootstrap.ts --fast` (`-O3`, 4-way SHA-256) | 27.06 s | **23.78 s** | **−3.3 s** (now built at `-O3`) |
| Full `node tools/c-bootstrap.ts` (1,204 scenarios + 4-way matrix) | 194.0 s (`18bf45d`) / 143.1 s (`2148883`) | **83.43 s** | **2.3× faster** vs. `18bf45d` |

---

## 6. JavaScript Application & Runtime Suites (16× Scale)

Every application in [`test/performance/application-performance.ts`](../test/performance/application-performance.ts) beats v1 after the MRU + bounded-Map `$mini_text` cache:

| Application (16×) | v1 Warm (Ratio vs. Handwritten) | Current Warm (Ratio) | vs. v1 |
|---|---:|---:|---:|
| `config-read` | 3,105.42 ms (170.71×) | **102.50 ms (6.32×)** | **30.3× faster** |
| `compiler-pipeline` | 92.51 ms (5.69×) | **57.19 ms (3.42×)** | **1.62× faster** |
| `source-index` | 90.07 ms (5.47×) | **56.80 ms (3.41×)** | **1.59× faster** |
| `tokenize` | 80.99 ms (4.50×) | **54.79 ms (3.04×)** | **1.48× faster** |
| `csv-clean` | 8.98 ms (1.98×) | **6.13 ms (1.56×)** | **1.46× faster** |
| `word-count` | 34.75 ms (2.41×) | **24.10 ms (1.78×)** | **1.44× faster** |
| `dependencies` | 7.27 ms (1.56×) | **5.17 ms (1.22×)** | **1.41× faster** |
| `log-summary` | 6.50 ms (1.63×) | **4.81 ms (1.26×)** | **1.35× faster** |
| `template-render` | 8.99 ms (2.49×) | **7.25 ms (2.27×)** | **1.24× faster** |
| `expression-eval` | 27.56 ms (4.39×) | **25.59 ms (3.99×)** | **1.08× faster** |

Micro-benchmarks in [`test/performance/runtime-performance.ts`](../test/performance/runtime-performance.ts) (16× scale): `scalar` **6.51 ms** (0.95×), `text` **1.05 ms** (36% faster than v1), `slices` **1.10 ms** (42% faster than v1), `tokens` **37.25 ms**, `scopes` **3.75 ms**.

---

## Reproducing Measurements

```text
./bin/mini check
./bin/mini test
./bin/mini test --unit
node tools/c-bootstrap.ts --fast
node tools/c-bootstrap.ts
node --test test/freestanding.test.ts test/tiers.test.ts
node test/performance/application-performance.ts .cache/app-perf.json
node test/performance/runtime-performance.ts .cache/runtime-perf.json
```
