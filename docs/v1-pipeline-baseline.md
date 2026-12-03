# Stage 0 — v1 Compiler & Tooling Baseline Snapshot

Recorded at commit `7a94787` (Node.js v26.14.0, macOS arm64, `cc -std=c11 -O2`) before Stage 0.5 (`#intrinsic`) and v2 pipeline implementation, per [compiler-pipeline-and-tooling.md](../.agents/plans/compiler-pipeline-and-tooling.md).

## 1. Compiler & Tooling Size (LOC & File Count)

| Area | Files | Lines |
|---|---:|---:|
| Core compiler (`libs/compiler/*.mini`) | 6 | 2,759 |
| JS host overrides (`libs/compiler/emit-js/*.mini`) | 15 | 1,304 |
| C11 host overrides (`libs/compiler/emit-c/*.mini`) | 15 | 3,598 |
| **Total compiler (`libs/compiler/`)** | **36** | **7,661** |
| Tool libraries (`libs/tools/*.mini`) | 15 | 4,301 |
| CLI drivers (`tools/*.mini`) | 14 | 654 |

## 2. Compile, C11 Build, Artifact Size & Bootstrap Speed

| Metric | v1 Baseline |
|---|---:|
| `dist/compile.js tools/compiler.mini` -> JS (median, 5 runs) | 172.7 ms |
| `dist/compile.js --target c tools/compiler.mini` -> C11 (median, 5 runs) | 215.1 ms |
| `cc -std=c11 -O2 compiler.c -o compiler` (median, 3 runs) | 3,493.1 ms |
| Full 4-way JS + C self-hosting bootstrap (`node tools/c-bootstrap.ts`) | 173,271.4 ms (173.3 s) |
| Generated `compiler.js` size | 298,137 B |
| Generated `compiler.c` size | 2,240,555 B |
| Generated `compiler.h` size | 2,789 B |
| Native `compiler` binary (`-O2`) | 927,360 B |

## 3. Representative Sample/App Artifacts & Wall-Clock Runtime

| App | Compile JS | Compile C | `cc -O2` | `.js` Size | `.c` Size | Native Bin | Run JS | Run C11 |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| `samples/programs/fibonacci.mini` | 36.5 ms | 37.3 ms | 318.5 ms | 13,922 B | 111,172 B | 74,736 B | 24.4 ms | 2.4 ms |
| `samples/programs/eml-play.mini` | 67.6 ms | 67.2 ms | 685.7 ms | 44,658 B | 350,842 B | 143,616 B | 46.9 ms | 233.7 ms |
| `samples/programs/tokenizer.mini` | 46.5 ms | 47.5 ms | 348.1 ms | 23,679 B | 116,373 B | 74,752 B | 24.1 ms | 3.0 ms |

Note: `eml-play.mini` runs ~5x slower in v1 C11 than Node JS because `libs/core/number.mini` executes `number_mul`/`number_div`/`number_mod` via repeated addition/subtraction loops with no native C11 intrinsic overrides in v1.

## 4. Tooling Latency & Capabilities

| Tool / Action | v1 Baseline | Notes |
|---|---:|---|
| `dist/format.js --check tools/compiler.mini` (median, 5 runs) | 152.8 ms | Re-lexes & expands all imports |
| `dist/check-source.js tools/compiler.mini` (median, 5 runs) | 144.3 ms | Aborts on first error |
| Repo sweep (`libs/` + `tools/`, 89 `.mini` files): `format --check` | 5,650 ms | Fails on 4 `emit-c/*` files missing direct import of `emit_c_join_lines` |
| Repo sweep (`libs/` + `tools/`, 89 `.mini` files): `check-source` | 5,344 ms | Same 4 `emit-c/*` cross-file helper failures |
| `LSP` `didOpen`/`didChange` -> `publishDiagnostics` (`fibonacci.mini`, median 5) | 65.7 ms | Spawns 2 `node dist/compile.js` subprocesses + temp files, 1 diagnostic max |
| `LSP` `textDocument/formatting` (`fibonacci.mini`, median 5) | 101.2 ms | Spawns `node dist/compile.js` + `node dist/format.js` |

## 5. `./bin/mini bench` Medians

| Case / Scenario | Median |
|---|---:|
| `compiler.bindings-emission/default` | 28 ms |
| `tooling.check/check-version-file` | 28 ms |
| `tooling.check/check-version-text` | 26 ms |
| `tooling.check/check-version-bytes` | 25 ms |
| `tooling.check/check-docs` | 2,095 ms |
| `tooling.check/check-source-valid` | 55 ms |
| `tooling.check/check-source-invalid` | 56 ms |
| `tooling.check/check-source-lexer` | 53 ms |
| `tooling.check/check-source-io-varargs` | 73 ms |
| `tooling.check/check-source-stdin` | 55 ms |
| `tooling.check/check-source-crlf-stdin` | 55 ms |
| `tooling.check/check-source-empty-stdin` | 55 ms |
| `tooling.check/check-source-missing` | 53 ms |
| `tooling.check/check-source-usage` | 55 ms |

## 6. Application & Runtime Performance Suites (16x Scale Medians)

### Application Suite (`node test/performance/application-performance.ts`)

| Application (16x) | Warm Generated | Ratio vs. Handwritten | Cold Generated |
|---|---:|---:|---:|
| `word-count` | 34.75 ms | 2.41x | 108.9 ms |
| `log-summary` | 6.50 ms | 1.63x | 69.2 ms |
| `csv-clean` | 8.98 ms | 1.98x | 69.7 ms |
| `config-read` | 3,105.42 ms | 170.71x | 2,403.3 ms |
| `dependencies` | 7.27 ms | 1.56x | 66.4 ms |
| `template-render` | 8.99 ms | 2.49x | 69.7 ms |
| `expression-eval` | 27.56 ms | 4.39x | 85.2 ms |
| `tokenize` | 80.99 ms | 4.50x | 188.4 ms |
| `source-index` | 90.07 ms | 5.47x | 154.5 ms |
| `compiler-pipeline` | 92.51 ms | 5.69x | 151.1 ms |

### Runtime Suite (`node test/performance/runtime-performance.ts`, 16x Scale)

| Workload | Generated | Direct | Ratio |
|---|---:|---:|---:|
| `scalar` (16,000,000) | 6.56 ms | 7.10 ms | 0.92x |
| `list` (160,000) | 0.57 ms | 0.43 ms | 1.33x |
| `state` (1,600,000) | 17.97 ms | 8.00 ms | 2.25x |
| `tokens` (160,000) | 37.32 ms | 22.46 ms | 1.66x |
| `text` (160,000) | 1.65 ms | 0.78 ms | 2.10x |
| `slices` (160,000) | 1.89 ms | 0.87 ms | 2.16x |
| `scopes` (1,600) | 3.78 ms | 1.68 ms | 2.26x |

Compiler stress probes (median of 3 fresh runs): `statements/16000` 244.3 ms, `long-text/160000` 58.3 ms, `expression/1000` 33.8 ms (`expression/4000` fails V8 parser stack depth, matching prior baseline).

## Reproducible Commands (Stage 6 Re-Run)

```text
./bin/bootstrap
./bin/mini bench .cache/bench.json
node test/performance/application-performance.ts .cache/app-perf.json
node test/performance/runtime-performance.ts .cache/runtime-perf.json
node tools/c-bootstrap.ts
```
