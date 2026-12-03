# Stage 6 & Remediation — v1 vs. v2 Compiler & Tooling Comparison

Complete side-by-side comparison between the Stage 0 v1 baseline ([v1-pipeline-baseline.md](v1-pipeline-baseline.md), commit `7a94787`), the initial v2 cutover (`98b0626`), and the remediated v2 pipeline (Node.js v26.14.0, macOS arm64, `cc -std=c11 -O2`).

## 1. Compiler & Tooling Size (LOC & File Count)

| Area | v1 Baseline (`7a94787`) | v2 Remediated | Delta | Notes |
|---|---:|---:|---:|---|
| Core compiler (`libs/compiler/*.mini`) | 6 files / 2,759 LOC | 13 files / 6,341 LOC | +129.8% | Adds typed `MiniAST`, `MiniModules`, `MiniCheck`, structured `MiniIR` + validator, `lower`, `--program-only=ast`, `MiniCode`, and `MiniVM` |
| JS host overrides (`libs/compiler/emit-js/`) | 15 files / 1,304 LOC | 15 files / 1,439 LOC | +10.4% | Adds cached BMP/scalar `$mini_text` fast path + `#intrinsic` `text_find_from` |
| C11 host overrides (`libs/compiler/emit-c/`) | 15 files / 3,598 LOC | 17 files / 4,125 LOC | +14.6% | Adds pure-C11 `number.mini` (zero `<math.h>`) + freestanding `MiniRT` with `mini_arena_reset()` |
| **Total `libs/compiler/`** | **36 files / 7,661 LOC** | **45 files / 11,905 LOC** | **+55.4%** | |
| `emit-c.mini` core emitter | 1,224 LOC | 1,118 LOC | −8.7% | Thin MIR emitter + `--library` + freestanding header/hooks |
| Tool libraries (`libs/tools/`) | 15 files / 4,301 LOC | 17 files / 5,927 LOC | +37.8% | Adds `links.mini`, `docs.mini`, and in-process LSP/formatter/checker |
| CLI drivers (`tools/`) | 14 files / 654 LOC | 18 files / 1,164 LOC | +78.0% | Adds `docs`, `mini-eval`, `mini-ir-run`, `minivm` |

## 2. Compile, C11 Build, Artifact Size & Bootstrap Speed

| Metric | v1 Baseline | v2 Pre-Fix (`98b0626`) | v2 Remediated | vs. v1 |
|---|---:|---:|---:|---:|
| `dist/compile.js tools/compiler.mini` → JS (median 5) | 172.7 ms | 787.4 ms | **212.7 ms** | +23.2% (on 2.3× core LOC) |
| `dist/compile.js --target c tools/compiler.mini` → C11 (median 5) | 215.1 ms | 768.1 ms | **229.2 ms** | +6.6% (on 2.3× core LOC) |
| `cc -std=c11 -O2 compiler.c -o compiler` (median 3) | 3,493.1 ms | 5,438.8 ms | **5,363.0 ms** | +53.5% |
| Full 4-way JS + C bootstrap (`node tools/c-bootstrap.ts`) | 173.3 s | 288.0 s | **194.0 s** | +11.9% |
| Generated `compiler.js` size | 298,137 B | 435,645 B | **458,958 B** | +53.9% |
| Generated `compiler.c` size | 2,240,555 B | 2,953,571 B | **3,108,533 B** | +38.7% |
| Generated `compiler.h` size | 2,789 B | 2,761 B | **2,832 B** | +1.5% (freestanding-safe) |
| Native `compiler` binary (`-O2`) | 927,360 B | 1,261,624 B | **1,311,640 B** | +41.4% |

## 3. Representative Sample Artifacts & Runtime

| Sample | Metric | v1 Baseline | v2 Remediated | Delta |
|---|---|---:|---:|---:|
| `samples/programs/fibonacci.mini` | `.js` / `.c` / Native bin | 13,922 / 111,172 / 74,736 B | **3,170** / 125,151 / 91,792 B | **4.4× smaller JS** / +13% `.c` / +23% bin |
| | Run C11 | 2.4 ms | **1.6 ms** | **33% faster** |
| `samples/programs/eml-play.mini` | `.js` / `.c` / Native bin | 44,658 / 350,842 / 143,616 B | **30,788** / **318,525** / 144,072 B | **−31% JS** / **−9% `.c`** |
| | Run C11 | 233.7 ms | **174.2 ms** | **25% faster** |
| `samples/programs/tokenizer.mini` | `.js` / `.c` / Native bin | 23,679 / 116,373 / 74,752 B | **4,088** / 127,640 / 91,800 B | **5.8× smaller JS** / +10% `.c` / +23% bin |
| | Run C11 | 3.0 ms | **2.6 ms** | **13% faster** |

## 4. Tooling Latency & `./bin/mini bench`

| Tool / Benchmark | v1 Baseline | v2 Pre-Fix | v2 Remediated | vs. v1 |
|---|---:|---:|---:|---:|
| `dist/format.js --check tools/compiler.mini` (median 5) | 152.8 ms | 44.7 ms | **39.3 ms** | **3.9× faster** |
| `dist/check-source.js tools/compiler.mini` (median 5) | 144.3 ms | 767.2 ms | **176.6 ms** | +22% (multi-diagnostic) |
| Repo sweep `format --check` (v1: 89 / v2: 104 files) | 5,650 ms (4 fails) | 4,142 ms (5 fails) | **3,345 ms (0 fails)** | **41% faster** |
| Repo sweep `check-source` (v1: 89 / v2: 104 files) | 5,344 ms (4 fails) | 13,477 ms (4 fails) | **5,842 ms (4 fails)** | +9% on 17% more files |
| `LSP` `didOpen`/`didChange` → `publishDiagnostics` | 65.7 ms | 4.72 ms | **4.72 ms** | **13.9× faster** |
| `LSP` `textDocument/formatting` | 101.2 ms | 3.91 ms | **3.91 ms** | **25.9× faster** |
| `bench: compiler.bindings-emission/default` | 28 ms | 33 ms | **32 ms** | +14% |
| `bench: tooling.check/check-docs` | 2,095 ms | 4,940 ms | **2,352 ms** | +12% (adds offline `mini://` checks) |
| `bench: tooling.check/check-source-valid` | 55 ms | 62 ms | **51 ms** | **7% faster** |
| `bench: tooling.check/check-source-invalid` | 56 ms | 58 ms | **52 ms** | **7% faster** |
| `bench: tooling.check/check-source-lexer` | 53 ms | 80 ms | **55 ms** | +4% |
| `bench: tooling.check/check-source-io-varargs` | 73 ms | 82 ms | **72 ms** | **1% faster** |

## 5. Application Performance Suite (`test/performance/application-performance.ts`, 16× Scale)

All 10 applications beat v1 after replacing the uncached regex BMP check in `emit-js/text.mini` with the MRU + bounded-Map `$mini_text` cache:

| Application (16×) | v1 Warm (Ratio) | v2 Pre-Fix (Ratio) | v2 Remediated (Ratio) | vs. v1 |
|---|---:|---:|---:|---:|
| `config-read` | 3,105.42 ms (170.71×) | 65.98 ms (3.27×) | **102.50 ms (6.32×)** | **30.3× faster** |
| `word-count` | 34.75 ms (2.41×) | 41.91 ms (2.45×) | **24.10 ms (1.78×)** | **1.44× faster** |
| `log-summary` | 6.50 ms (1.63×) | 9.61 ms (2.39×) | **4.81 ms (1.26×)** | **1.35× faster** |
| `csv-clean` | 8.98 ms (1.98×) | 14.35 ms (3.48×) | **6.13 ms (1.56×)** | **1.46× faster** |
| `dependencies` | 7.27 ms (1.56×) | 10.92 ms (2.11×) | **5.17 ms (1.22×)** | **1.41× faster** |
| `template-render` | 8.99 ms (2.49×) | 23.12 ms (5.80×) | **7.25 ms (2.27×)** | **1.24× faster** |
| `expression-eval` | 27.56 ms (4.39×) | 35.67 ms (5.14×) | **25.59 ms (3.99×)** | **1.08× faster** |
| `tokenize` | 80.99 ms (4.50×) | 121.88 ms (5.75×) | **54.79 ms (3.04×)** | **1.48× faster** |
| `source-index` | 90.07 ms (5.47×) | 114.59 ms (4.51×) | **56.80 ms (3.41×)** | **1.59× faster** |
| `compiler-pipeline` | 92.51 ms (5.69×) | 123.05 ms (6.56×) | **57.19 ms (3.42×)** | **1.62× faster** |

## 6. Runtime Performance Suite (`test/performance/runtime-performance.ts`, 16× Scale)

| Workload | v1 Generated (Ratio) | v2 Remediated (Ratio) | vs. v1 |
|---|---:|---:|---:|
| `scalar` (16,000,000) | 6.56 ms (0.92×) | **6.51 ms (0.95×)** | +1% faster |
| `list` (160,000) | 0.57 ms (1.33×) | **0.61 ms (1.45×)** | −7% |
| `state` (1,600,000) | 17.97 ms (2.25×) | **19.46 ms (2.41×)** | −8% |
| `tokens` (160,000) | 37.32 ms (1.66×) | **37.25 ms (1.70×)** | ~parity |
| `text` (160,000) | 1.65 ms (2.10×) | **1.05 ms (1.30×)** | **36% faster** |
| `slices` (160,000) | 1.89 ms (2.16×) | **1.10 ms (1.25×)** | **42% faster** |
| `scopes` (1,600) | 3.78 ms (2.26×) | **3.75 ms (2.27×)** | ~parity |

Compiler stress probes (median of 3 fresh runs): `statements/16000` **221.8 ms** (v1: 244.3 ms, 9% faster), `long-text/160000` passes, `expression/4000` compiles cleanly without compiler stack overflow (fails only in V8 `ModuleWrap` parser stack depth, matching v1 baseline).

## 7. Stage 7 Portable 3-Tier Execution (`fibonacci.mini`, C11 `-O2`)

| Tier / Artifact | `.c` Size | Native Binary | Payload Size | Runtime (median 5) |
|---|---:|---:|---:|---:|
| **AOT C11** (`emit-c`) | 125,151 B | 91,792 B | — | **1.6 ms** |
| **Tier 3 — `MiniVM`** (`tools/minivm.mini`) | 555,654 B | 209,752 B | 224 B (`.mbc`) | **3.5 ms** |
| **Tier 2 — `MiniIR` Runner** (`tools/mini-ir-run.mini`) | 610,239 B | 226,656 B | 4,612 B (`.mir`) | **4.3 ms** |
| **Tier 1 — `MiniEval`** (`tools/mini-eval.mini`) | 1,443,944 B | 546,328 B | source (`.mini`) | **13.9 ms** |

## 8. Stages P0–P4 — C11 Runtime, Static String Pool, Native Text & Test Parallelism

Measured on macOS arm64 (Node.js v26.14.0, `cc -std=c11`) comparing the pre-`P0` baseline (`2148883`) against the completed `P0–P4` pipeline (`1a2a88d` + bounded heavy test-pool scheduling):

| Metric | Pre-`P0` Baseline (`2148883`) | After `P0–P4` | Delta |
|---|---:|---:|---:|
| Native C11 `-O1` `compiler` → JS (wall / user) | 2.63 s / 2.29 s | **0.42–0.48 s / 0.26 s** | **5.5–6.3× faster** |
| Native C11 `-O1` `compiler` → C11 (wall / user) | 2.47 s / 2.34 s | **0.31–0.37 s / 0.28 s** | **6.6–8.0× faster** |
| Native C11 `-O2` `compiler` → JS (wall / user) | 2.49 s / 2.21 s | **0.42 s / 0.22 s** | **6.0× faster** (matches V8 `0.21 s`) |
| Native C11 `-O2` `compiler` → C11 (wall / user) | 2.27 s / 2.19 s | **0.28 s / 0.23 s** | **8.1× faster** (matches V8 `0.23 s`) |
| Native C11 `compiler` binary (`-O1` / `-O2`) | 1,278 KB / 1,312 KB | **1,015 KB / 1,015 KB** | **−21% / −23% smaller** |
| Native C11 self-compile RSS (`context.buffer` / peak RSS) | ~150+ MB / 332.8 MiB | **4.2 MB / 276.7 MiB** | **−56 MiB peak RSS** (string arena eliminated; remaining RSS is AST/MIR `map`/`list` struct tables) |
| `Run native bootstrap` (`c-bootstrap.ts`) | 4.61 s | **2.09–2.41 s** | **~2.0× faster** |
| `samples/programs/fibonacci.mini` (C11 `-O2` median 5) | 2.81 ms | **1.73 ms** | **38% faster** |
| `samples/programs/tokenizer.mini` (C11 `-O2` median 5) | 2.86 ms | **1.56 ms** | **45% faster** |
| `samples/programs/eml-play.mini` (C11 `-O2` median 5) | 170.41 ms | **167.16 ms** | **2% faster** |
| `tooling.release` (11 scenarios) | 40.15 s | **18.17 s** | **2.2× faster** |
| `tooling.verify` (11 scenarios) | 8.91 s | **3.52 s** | **2.5× faster** |
| Standalone `./bin/mini test` (602 scenarios) | ~75 s | **36.24 s** | **2.1× faster** |
| `node tools/c-bootstrap.ts --fast` | 27.06 s | **21.87 s** | **−5.2 s (19% faster)** |
| Full `node tools/c-bootstrap.ts` (1,204 scenarios) | 143.13 s (194.0 s at `18bf45d`) | **83.43 s** | **−59.7 s (42% faster; 2.3× vs. `18bf45d`)** |

Key engineering changes behind the `P0–P4` gains:
- **Test parallelism (`P1.1–P1.2`):** Isolated `kind == "tool"` scenarios now run in parallel (keeping `serial: true` only for nested `tooling.test`), heavy `tooling.release/` clones use bounded concurrency (`maxHeavy`) to avoid 30 s I/O stampedes, and `c-bootstrap.ts` balances `MINI_TEST_JOBS` across parallel JS and C drivers.
- **C11 memory & string pool (`P2.1–P2.3`):** Hosted builds delegate `MINI_ID(mem*)` to `<string.h>` SIMD/libc while freestanding builds use 64-bit aligned word-at-a-time loops + SWAR `memchr`/`memmem`; `MIR_CONST` strings intern into a single deduplicated read-only static pool (`MINI_ID(str_pool)`); `MINI_ID(value_text)` uses a single-pass 64-bit SWAR ASCII fast path.
- **Native C11 text primitives & UTF-8 cursor (`P3.1–P3.3`):** Freestanding C11 overrides for `text_find`, `text_find_from`, and `text_split` plus a per-`context` 16-entry + MRU non-ASCII UTF-8 cursor cache eliminate ~30M redundant `text_scalar_offset` scans during self-compilation.

## 9. Self-Hosting & Verification

- **4-way JS + C11 self-hosting fixed point (`node tools/c-bootstrap.ts`)**: passed in **83.43 s** (`JS->JS`, `JS->C`, `C->JS`, `C->C`, 602/602 JS tests, 602/602 C11 tests, native bootstrap, JS bootstrap — identical SHA-256).
- **Unit & Node suites**: 11/11 Mini unit tests (`./bin/mini test --unit`), plus 29/29 Node tests across `test/lang-server.test.ts`, `test/release.test.ts`, `test/site-links.test.ts`, `test/site-groups.test.ts`, `test/browser-proof.test.ts`, `test/freestanding.test.ts` (including `mini_arena_reset()` and `P0.2` hosted/freestanding stress parity), and `test/tiers.test.ts` (5-way parity across 25+ `cases/language/` programs + freestanding Tier 3).
