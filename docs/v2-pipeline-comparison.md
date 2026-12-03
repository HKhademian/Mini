# Stage 6 — v1 vs. v2 Compiler & Tooling Comparison

Side-by-side comparison between the Stage 0 v1 baseline ([v1-pipeline-baseline.md](v1-pipeline-baseline.md), commit `7a94787`) and the promoted v2 pipeline (Node.js v26.14.0, macOS arm64, `cc -std=c11 -O2`).

## 1. Compiler Architecture & Size (LOC)

| Area | v1 Baseline | v2 Promoted | Notes |
|---|---:|---:|---|
| Core compiler (`libs/compiler/*.mini`) | 6 files / 2,759 LOC | 11 files / 4,825 LOC | Adds typed AST, module graph, semantic checker, structured MiniIR + validator, lowerer, thin JS/C11 emitters |
| JS host overrides (`libs/compiler/emit-js/*.mini`) | 15 files / 1,304 LOC | 15 files / 1,432 LOC | Adds BMP fast path + `#intrinsic` `text_find_from` |
| C11 host overrides (`libs/compiler/emit-c/*.mini`) | 15 files / 3,598 LOC | 17 files / 4,112 LOC | Adds pure-C11 `number.mini` (zero `<math.h>`) + freestanding `MiniRT` (`-ffreestanding -DMINI_FREESTANDING`) |
| `emit-c.mini` core emitter | 1,224 LOC | ~620 LOC | Thin MIR emitter (zero AST walking, zero condition hoisting) |

## 2. Generated Artifact Sizes & Runtime Speed

| Sample / Metric | v1 Baseline | v2 Promoted | Delta |
|---|---:|---:|---:|
| `samples/programs/fibonacci.mini` `.js` size | 13,922 B | **3,170 B** | **4.4x smaller** |
| `samples/programs/tokenizer.mini` `.js` size | 23,679 B | **4,088 B** | **5.8x smaller** |
| `samples/programs/eml-play.mini` `.js` size | 44,658 B | **30,788 B** | **31% smaller** |
| `samples/programs/eml-play.mini` `.c` size | 350,842 B | **318,525 B** | **9% smaller** |
| `samples/programs/fibonacci.mini` C11 runtime | 2.4 ms | **1.5 ms** | **38% faster** |
| `samples/programs/tokenizer.mini` C11 runtime | 3.0 ms | **1.7 ms** | **43% faster** |
| `samples/programs/eml-play.mini` C11 runtime | 233.7 ms | **177.5 ms** | **24% faster** |
| Self-hosted `compiler.h` | 2,789 B | **2,761 B** | Freestanding-safe (`<stddef.h>`, `<stdint.h>`, `<limits.h>`, `<float.h>`) |

## 3. Tooling Latency & Capabilities

| Tool / Action | v1 Baseline | v2 Promoted | Delta / Capability Gain |
|---|---:|---:|---|
| `dist/format.js --check tools/compiler.mini` (median 5) | 152.8 ms | **37.3 ms** | **4.1x faster** (single-file parse, no import expansion) |
| LSP suite (17 tests, `test/lang-server.test.ts`) | 2,784 ms | **~608 ms** | **4.6x faster** (zero subprocess spawns, in-process v2 frontend, multi-diagnostics) |
| Compiler `--check` / LSP diagnostics | 1 error (process exit) | **Multi-diagnostic** | Pure non-exiting library API (`modules_load` + `check_program`) |
| Browser playground compilation | `node:fs` shim + global state | **In-memory VFS** | Pure `modules_load(entry, vfs, { read_disk: false })` |
| Freestanding C11 (`-ffreestanding -DMINI_FREESTANDING`) | Not supported | **Zero libc headers** | Compiles cleanly with `-Wall -Wextra -Werror` over 5 Layer-1 host hooks |

## 4. Application Performance Suite (16x Scale, Warm Ratio vs. Handwritten JS)

| Application (16x) | v1 Warm Ratio | v2 Warm Ratio | Notes |
|---|---:|---:|---|
| `config-read` | 170.71x | **2.98x** | **~57x faster** via `#intrinsic` `text_find_from` + BMP fast path |
| `dependencies` | 1.56x | 2.14x | |
| `log-summary` | 1.63x | 2.41x | |
| `word-count` | 2.41x | 2.91x | |
| `csv-clean` | 1.98x | 3.41x | |
| `source-index` | 5.47x | 5.66x | |
| `expression-eval` | 4.39x | 5.92x | |
| `tokenize` | 4.50x | 6.06x | |
| `template-render` | 2.49x | 6.68x | |
| `compiler-pipeline` | 5.69x | 7.08x | |

## 5. Self-Hosting Verification

- **JS 3-generation fixed point**: `gen1 != gen2 == gen3` during v1 -> v2 cutover; `gen1 == gen2` in `./bin/bootstrap`.
- **4-way JS + C11 self-hosting fixed point (`node tools/c-bootstrap.ts`)**: passed (`JS->JS`, `JS->C`, `C->JS`, `C->C`, native test driver, native bootstrap, JS bootstrap — identical SHA-256).
- **Full test coverage**: 602/602 case scenarios, 10/10 Mini unit tests, 27/27 Node tests (LSP, release, site links/groups, browser VFS proof, freestanding C11).
