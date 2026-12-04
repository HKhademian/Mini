# Mini Compiler, Runtime, and Tooling Benchmarks

Authoritative performance record across Mini's pipeline evolution — from the retired v1 baseline (`7a94787`), through the staged v2 pipeline + JS `$mini_text` remediation (`18bf45d`), to `-O3` C11 self-compilation (`363878e`), Stages S1–S4 (`MiniVM` gas + stepping, `MiniIR` optimizer, demand-filtered `MiniRT`, 64-bit SWAR UTF-8 + 4-way size-protected cache, 24-byte 14B-SSO `mini_text`, early-cutoff AST caching), and Stages S5–S9 (multi-instance zero-global `libminivm`, MiniCode v2 debug + superinstructions, multi-file LSP, zero-Node native CLI toolchain, and `mini doc`/`mini help`).

All numbers below were measured on macOS arm64, Node.js v26.14.0, Apple Clang (`cc -std=c11`).

---

## 1. Compiler Architecture & Size (LOC)

| Area | v1 Baseline (`7a94787`) | Current Pipeline | Notes |
|---|---:|---:|---|
| Core compiler (`libs/mini/compiler/*.mini`) | 6 files / 2,759 LOC | 15 files / ~7,150 LOC | Typed `MiniAST`, `MiniModules` (multi-root + early-cutoff cache), `project-config`, `MiniCheck`, `MiniIR` + validator, `lower`, `opt`, `emit-js`, `emit-c`, `MiniCode`, `MiniVM` (gas + stepper) |
| JS host overrides (`libs/mini/compiler/emit-js/`) | 15 files / 1,304 LOC | 15 files / 1,439 LOC | Cached BMP/scalar `$mini_text` fast path + `#intrinsic` `text_find_from` |
| C11 host overrides (`libs/mini/compiler/emit-c/`) | 15 files / 3,598 LOC | 17 files / ~4,650 LOC | Pure-C11 `number.mini`, demand-filtered freestanding `MiniRT`, 24B 14B-SSO `mini_text`, 64-bit SWAR UTF-8 + 256-entry 4-way size-protected cursor cache |
| Tool libraries (`libs/mini/tools/`) | 15 files / 4,301 LOC | 17 files / ~5,930 LOC | Shared in-process v2 frontend for formatter/checker/LSP + `links.mini` & `docs.mini` |

---

## 2. Self-Compilation Speed, Optimization Levels & Binary Size (`tools/compiler.mini`)

Median of 5 runs comparing Node V8 (`dist/compile.js`) vs. native C11 compiler across optimization levels:

| Compiler Build | `cc` Build | Binary Size | `compiler -> JS` (wall / user) | `compiler -> C11` (wall / user) | Peak RSS (`-> JS` / `-> C11`) |
|---|---:|---:|---:|---:|---:|
| Pre-P0 C11 `-O2` (`2148883`) | 5.36 s | 1,281 KB | 2,491.0 ms (2.21 s) | 2,272.0 ms (2.19 s) | 333.0 MiB / 368.8 MiB |
| Current C11 `-O1` | 5.71 s | **991 KB** | **275.0 ms** (0.24 s) | **295.3 ms** (0.25 s) | 276.5 MiB / 305.2 MiB |
| Current C11 `-O2` | 7.21 s | **991 KB** | **264.5 ms** (0.22 s) | **273.1 ms** (0.23 s) | 276.6 MiB / 305.3 MiB |
| Pre-S3 C11 `-O3` (`363878e`) | 7.38 s | 1,007 KB | 246.2 ms (0.22 s) | 262.2 ms (0.22 s) | 276.4 MiB / 305.3 MiB |
| **Current C11 `-O3` (S2 `opt` + S3 SSO/SWAR/demand `MiniRT`)** | **4.94 s** | **~1,000 KB** | **~240–370 ms** | **~240 ms** (`0.24 s` in `c-bootstrap`) | — |
| Node V8 (`dist/compile.js`) | — | 465 KB (`.js`) | 200 ms | 240 ms | — |

Key gains:
- **9.5×–10× faster** C11 self-compilation vs. pre-P0 (`2,272 ms -> 240 ms` `compiler -> C11`), matching Node V8 while also building the native compiler 33% faster (`7.38 s -> 4.94 s`) thanks to demand-filtered `MiniRT` and `MiniIR` optimization.
- **24-byte `mini_text` / 32-byte `mini_value`** (`_Static_assert`-verified) with 14-byte inline SSO (`buffer == NULL`) eliminates arena allocations for short strings, single characters, and small map keys.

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
| **Minimal AOT C11 (`hello.mini`, demand `MiniRT`)** | **49 KB** | **51.7 KB** | — | **~1.5 ms** |
| **AOT C11** (`emit-c`, `fibonacci.mini`) | ~70 KB | ~85–106 KB | — | **1.6–2.1 ms** |
| **Tier 3 — `mini-run-vm`** (`tools/mini-run-vm.mini`, freestanding + gas/step) | 563 KB | **174 KB** (−23% vs. 227 KB) | **224 B** (`.mico`) | **3.5 ms** |
| **Tier 2 — `mini-run-ir`** (`tools/mini-run-ir.mini`, freestanding) | 610 KB | ~227 KB | 4,612 B (`.mir.json`) | **4.3 ms** |
| **Tier 1 — `mini-run`** (`tools/mini-run.mini`, hosted `MiniSTD`) | 1,444 KB | ~546 KB | source (`.mini`) | **13.9 ms** |

---

## 5. Developer Tooling, Test Suite & 4-Way C Bootstrap Speed

| Tool / Gate | Baseline | Current | Improvement |
|---|---:|---:|---:|
| **Tier 3 — `MiniVM` loop(20k) (`--no-fuse` vs. v2 superinstructions)** | `64.58 ms` (`313 B` `.mico`) | **`35.96 ms`** (`301 B` `.mico`) | **1.80× faster** (−4% bytecode) |
| **Native CLI cold startup (`mini check`, zero Node vs. Node `bin/mini`)** | `52.3 ms` (Node V8) | **`7.8 ms`** (C11 `-O3`) | **6.7× faster** |
| `dist/format.js --check tools/compiler.mini` (median 5) | 152.8 ms (v1) | **39.3 ms** | **3.9× faster** |
| LSP `didChange` -> `publishDiagnostics` (warm early-cutoff AST cache, multi-file VFS) | 65.7 ms (v1) / 14.8 ms (cold) | **1.1 ms** | **59.7× faster vs. v1** (`13.5×` vs. cold) |
| LSP `textDocument/hover` (cached document outcome) | ~65 ms (v1) | **0.17 ms** | **~380× faster** |
| LSP `textDocument/formatting` | 101.2 ms (v1) | **3.91 ms** | **25.9× faster** |
| `tooling.release` (11 isolated workspace scenarios) | 40.15 s | **18.17 s** | **2.2× faster** |
| `tooling.verify` (11 scenarios) | 8.91 s | **3.52 s** | **2.5× faster** |
| Standalone `./bin/mini test` (606 scenarios, **0 pending**) | ~75 s | **~36 s** | **2.1× faster** |
| `Run native bootstrap` (`c-bootstrap.ts`) | 4.61 s | **2.30 s** | **2.0× faster** |
| `node tools/dev/c-bootstrap.ts --fast` (`-O3`, 4-way SHA-256) | 27.06 s | **~21 s** | **−6 s** (demand `MiniRT` + `-O3`) |
| Full `node tools/dev/c-bootstrap.ts` (1,204 scenarios + 4-way matrix) | 194.0 s (`18bf45d`) / 143.1 s (`2148883`) | **73.80 s** | **2.6× faster** vs. `18bf45d` (C workers `52.74 s` beat JS `53.71 s`) |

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
node tools/dev/c-bootstrap.ts --fast
node tools/dev/c-bootstrap.ts
node --test test/embed.test.ts test/freestanding.test.ts test/tiers.test.ts test/project.test.ts test/lang-server.test.ts test/native-cli.test.ts test/doc-help.test.ts test/site-links.test.ts test/site-groups.test.ts
node test/performance/application-performance.ts .cache/app-perf.json
node test/performance/runtime-performance.ts .cache/runtime-perf.json
```
