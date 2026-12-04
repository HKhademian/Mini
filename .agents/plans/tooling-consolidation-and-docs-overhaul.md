# Mini Tooling Consolidation & Documentation / UX Overhaul Plan

Status: **Completed (`Stages T1–T5`, 2026-12-04, commits `1842205` → `fa4cd9a` + Stage T5 final commit).** All 5 stages implemented and verified: unified execution family (`mini-run`, `mini-run-ir`, `mini-run-vm` + `yield_host_calls` + `host-std.mini` + `embed/libminivm.mini`), clean `tools/` vs. `tools/dev/` taxonomy + `mini lsp`, modernized `README.md` & `getting-started.md`, new `beginners-guide.md`, `how-to.md`, and `quick-reference.md`, overhauled `tooling.md` with complete tool inventory, parser `//` file-doc boundary fix + 100% stdlib `///` module coverage (26/26), curated `samples/README.md` tracks, and 5-track `/docs/index.html` website portal. Follows the completed `Stages S5–S9` roadmap ([`embedding-native-cli-lsp-and-vm-v2.md`](embedding-native-cli-lsp-and-vm-v2.md), commits `44f8f27` → `92f0fc9`).

> [!NOTE]
> **Goal:** Eliminate legacy/overlapping tools (`tools/run.mini`, `tools/mini-eval.mini`, flat repo scripts clashing with user tools), establish a crisp `cargo`/`rustup`-style CLI & directory taxonomy, and overhaul Mini's user-facing documentation, samples, stdlib `///` coverage, and `/docs/` website portal so newcomers and embedders have a cohesive, accurate, end-to-end experience.

---

## 1. Target Tool Architecture (`cargo` / `gradlew` / `rustup` Model)

```text
bin/mini (Router & Discovery: mini.json, stdlib, --pkg, native vs. Node, versions)
  ├── Execution family (unified, zero legacy temp-file Node wrapper)
  │     ├── tools/mini-run.mini       -> mini run [--gas N] [SOURCE.mini]   (Tier 1: in-process MiniVM + hosted MiniSTD)
  │     ├── tools/mini-run-ir.mini    -> mini run --ir  / mini-run-ir       (Tier 2: freestanding MiniRT-only .mir.json)
  │     └── tools/mini-run-vm.mini    -> mini run --vm  / mini-run-vm       (Tier 3: freestanding MiniRT-only .mico)
  │
  ├── User developer toolchain (tools/, shipped identically in JS and `mini build --native`)
  │     ├── tools/mini.mini           -> mini (dispatcher & router)
  │     ├── tools/compiler.mini       -> mini compile / minic
  │     ├── tools/check-source.mini   -> mini check [SOURCE.mini | -]
  │     ├── tools/format.mini         -> mini fmt / mini-format
  │     ├── tools/new.mini            -> mini new NAME
  │     ├── tools/repl.mini           -> mini repl [--gas N]
  │     ├── tools/doc.mini            -> mini doc / mini-document
  │     ├── tools/help.mini           -> mini help / mini-help
  │     └── tools/lang-server.mini    -> mini lsp / mini-lang-server
  │
  ├── C11 Embedding surface (embed/)
  │     ├── embed/minivm.h            -> single-header multi-instance zero-global C11 API
  │     └── embed/libminivm.mini      -> C11 --library entry point (moved from tools/libminivm.mini)
  │
  └── Repo-maintainer, CI & site plumbing (tools/dev/ — clearly separated from end-user tools)
        ├── tools/dev/bootstrap.mini  -> ./bin/bootstrap seed generator
        ├── tools/dev/build.mini      -> mini build [--check | --native]
        ├── tools/dev/check-repo.mini -> repo-wide `mini check [--docs]` (renamed from tools/check.mini)
        ├── tools/dev/site-docs.mini  -> site/link index & Markdown renderer (renamed from tools/docs.mini)
        ├── tools/dev/test.mini       -> repo case & unit suite runner
        ├── tools/dev/verify.mini     -> 4-gen JS bootstrap fixed-point verifier
        ├── tools/dev/bench.mini      -> case benchmark runner
        ├── tools/dev/release.mini    -> release tarball/VSIX/checksum packager
        ├── tools/dev/ci.mini         -> GitHub Actions task shell runner
        ├── tools/dev/test-pool.ts    -> async parallel test worker pool
        └── tools/dev/c-bootstrap.ts  -> 4-way C11 cross-bootstrap verifier
```

### Non-Negotiables & Backward Compatibility
1. **Zero loss of freestanding purity:** `libs/mini/vm/vm.mini`, `tools/mini-run-ir.mini`, `tools/mini-run-vm.mini`, and `embed/libminivm.mini` remain strictly `MiniRT`-only (zero `core/file`, `core/path`, or `process_spawn`), passing `-ffreestanding -DMINI_FREESTANDING -DMINI_MULTI_INSTANCE -Werror`.
2. **All existing `bin/` commands keep working:** `bin/mini`, `bin/mini-run`, `bin/mini-check`, `bin/mini-format`, `bin/mini-compile`, `bin/minic`, `bin/mini-test`, `bin/mini-verify`, `bin/mini-bench`, `bin/mini-release`, `bin/mini-lang-server`, `bin/mini-document`, `bin/mini-help`, plus new `bin/mini-run-ir` and `bin/mini-run-vm`.
3. **Full hosted parity for `mini-run`:** `mini-run` executes 100% of Mini programs (including `file_*`, `path_*`, `directory_*`, `process_env`, `process_spawn`, `process_script_path`, `process_exec_path`) in-process on `MiniVM` — zero temp `.js` files, identical behavior in JS and native C11, and `--gas N` support everywhere.
4. **Zero external/predecessor project references** anywhere in docs, code, or plans.

---

## 2. Stage T1 — Unified Execution Family (`mini-run`, `mini-run-ir`, `mini-run-vm`, `embed/libminivm.mini`)

Retire legacy temp-file `tools/run.mini` + `libs/mini/tools/run.mini` and ad-hoc `tools/mini-eval.mini` in favor of one clean, 3-tier execution family (`T1.1 -> T1.2 -> T1.3 -> T1.4`).

### Step T1.1 — Cooperative Hosted Dispatch Hook in `MiniVM` (Preserving Freestanding Purity)
- **Step T1.1.a — Add `yield_host_calls` mode to `libs/mini/vm/vm.mini`:**
  - **Step T1.1.a.i:** Accept `yield_host_calls` boolean option in `minivm_init(module, args, options)` (defaults to `false`, preserving 100% backward compatibility).
  - **Step T1.1.a.ii:** In `OP_CALL_HOST` and `OP_CALL_HOST_POP`, when a host function is outside `MiniRT` and `yield_host_calls` is `true`, suspend execution without panicking and return `{ status: "host_call", host_name, host_args, discard_result }`.
  - **Step T1.1.a.iii:** Implement `minivm_resume_host(vm, value)` to push `value` onto the operand stack (unless `discard_result` is `true`), clear the pending host-call state, and resume `minivm_step`.
- **Step T1.1.b — Add `libs/mini/vm/host-std.mini` (hosted `MiniSTD` dispatcher):**
  - **Step T1.1.b.i:** Implement pure-Mini dispatch for all 16 hosted `MiniSTD` intrinsics: `file_read`, `file_read_bytes`, `file_write`, `file_write_bytes`, `directory_create`, `directory_list`, `path_copy`, `path_is_directory`, `path_is_exists`, `path_is_file`, `path_remove`, `path_temp_directory`, `process_env`, `process_exec_path`, `process_script_path`, and `process_spawn`.
  - **Step T1.1.b.ii:** Bind `process_script_path()` to return the resolved target `.mini` source path passed to `mini-run` (matching `samples/process/script-path`).
  - **Step T1.1.b.iii:** Keep `host-std.mini` imported exclusively by hosted `tools/mini-run.mini` — never by freestanding `vm.mini`, `mini-run-ir.mini`, `mini-run-vm.mini`, or `embed/libminivm.mini`.

### Step T1.2 — Create / Rename Execution Entry Points & Retire Legacy `run`
- **Step T1.2.a — Create `tools/mini-run.mini`:**
  - **Step T1.2.a.i:** Parse `[--gas N] [--stdlib DIR] [--project DIR] [--pkg NAME=DIR] [SOURCE.mini] [ARGS...]` (auto-discovering `mini.json` entry point when `SOURCE.mini` is omitted).
  - **Step T1.2.a.ii:** Run `modules_load` → `check_program` → `lower_program` → `mir_optimize` → `minicode_compile` → `minivm_init(..., { gas, yield_host_calls: true })` → loop `minivm_step` + `vm_host_std_dispatch` + `minivm_resume_host`.
  - **Step T1.2.a.iii:** Exit with code `124` on `gas_exhausted` and code `1` on compile/runtime errors with source-line diagnostics.
- **Step T1.2.b — Rename Tier 2 and Tier 3 freestanding runners:**
  - **Step T1.2.b.i:** Move `tools/mini-ir-run.mini` → `tools/mini-run-ir.mini` (`dist/mini-run-ir.js`, native `mini-run-ir`).
  - **Step T1.2.b.ii:** Move `tools/minivm.mini` → `tools/mini-run-vm.mini` (`dist/mini-run-vm.js`, native `mini-run-vm`).
- **Step T1.2.c — Relocate C11 embedding library entry point:**
  - **Step T1.2.c.i:** Move `tools/libminivm.mini` → `embed/libminivm.mini` right beside [`embed/minivm.h`](../../embed/minivm.h).
- **Step T1.2.d — Retire legacy wrappers:**
  - **Step T1.2.d.i:** Remove `tools/run.mini`, `libs/mini/tools/run.mini`, and `tools/mini-eval.mini`.

### Step T1.3 — Wire Router, Manifest, Native Build & Site References
- **Step T1.3.a — Update `libs/mini/tools/mini.mini`:**
  - **Step T1.3.a.i:** Route `mini run --ir ...` → `mini-run-ir`, `mini run --vm ...` → `mini-run-vm`, and `mini run ...` → `mini-run` (uniformly in both JS and native mode).
  - **Step T1.3.a.ii:** Route standalone `bin/mini-run`, `bin/mini-run-ir`, and `bin/mini-run-vm`.
  - **Step T1.3.a.iii:** Update `mini_run_project_tests` to invoke `mini-run` in both JS and native mode.
- **Step T1.3.b — Update `tools/mini-tools.json`, `libs/mini/tools/build.mini`, and `site/build.ts`:**
  - **Step T1.3.b.i:** Register `tools/mini-run.mini` → `dist/mini-run.js`, `tools/mini-run-ir.mini` → `dist/mini-run-ir.js`, `tools/mini-run-vm.mini` → `dist/mini-run-vm.js`, and launchers `mini-run`, `mini-run-ir`, `mini-run-vm` in `tools/mini-tools.json`.
  - **Step T1.3.b.ii:** Update `build_native` in `libs/mini/tools/build.mini` to build `mini-run`, `mini-run-ir`, and `mini-run-vm`.
  - **Step T1.3.b.iii:** Update `site/build.ts` to bundle `dist/mini-run-vm.js` into `playground/vm.js`.

### Step T1.4 — Update Tests & Verify Hosted + Freestanding Parity
- **Step T1.4.a:** Add `yield_host_calls` + `minivm_resume_host` unit tests in `test/minivm.test.mini`.
- **Step T1.4.b:** Update `test/tiers.test.ts` (`mini-run`, `mini-run-ir`, `mini-run-vm` + freestanding Tier 3 `--library`) and `test/embed.test.ts` (`embed/libminivm.mini`).
- **Step T1.4.c:** Verify `mini run` executes hosted `samples/files/*` and `samples/process/*` programs identically to AOT JS/C11, plus `--gas N` enforcement.

### Gate T1
- `./bin/bootstrap` (+ sync `bin/bootstrap` + `cases/tooling/verify-bootstrap.stdout`)
- `./bin/mini check`
- `./bin/mini test --unit` & `./bin/mini test tooling.run`
- `node --test test/tiers.test.ts test/embed.test.ts test/freestanding.test.ts test/project.test.ts test/native-cli.test.ts`

---

## 3. Stage T2 — Clean Tool Taxonomy: User Toolchain (`tools/`) vs. Repo-Maintainer Scripts (`tools/dev/`)

Eliminate flat-directory sprawl and name collisions (`doc.mini` vs. `docs.mini`, `check.mini` vs. `check-source.mini`) by moving repo-internal scripts into `tools/dev/` (`T2.1 -> T2.2 -> T2.3`).

### Step T2.1 — Relocate Repo-Maintainer, CI & Site Scripts into `tools/dev/`
- **Step T2.1.a — Move Mini repo-internal `.mini` entry points:**
  - **Step T2.1.a.i:** `tools/bootstrap.mini` → `tools/dev/bootstrap.mini`
  - **Step T2.1.a.ii:** `tools/build.mini` → `tools/dev/build.mini`
  - **Step T2.1.a.iii:** `tools/check.mini` → `tools/dev/check-repo.mini`
  - **Step T2.1.a.iv:** `tools/docs.mini` → `tools/dev/site-docs.mini`
  - **Step T2.1.a.v:** `tools/test.mini` → `tools/dev/test.mini`
  - **Step T2.1.a.vi:** `tools/verify.mini` → `tools/dev/verify.mini`
  - **Step T2.1.a.vii:** `tools/bench.mini` → `tools/dev/bench.mini`
  - **Step T2.1.a.viii:** `tools/release.mini` → `tools/dev/release.mini`
  - **Step T2.1.a.ix:** `tools/ci.mini` → `tools/dev/ci.mini`
- **Step T2.1.b — Move TypeScript orchestration harnesses:**
  - **Step T2.1.b.i:** `tools/test-pool.ts` → `tools/dev/test-pool.ts`
  - **Step T2.1.b.ii:** `tools/c-bootstrap.ts` → `tools/dev/c-bootstrap.ts`

### Step T2.2 — Update Manifest, Bootstrap, CI, Site & Router Paths
- **Step T2.2.a:** Update `"source"` paths in `tools/mini-tools.json` (and rename `dist/docs.js` → `dist/site-docs.js`, updating `site/mini-uri.ts` and `site/build.ts` in lockstep).
- **Step T2.2.b:** Update internal path references in `libs/mini/tools/bootstrap.mini` (`tools/dev/build.mini`), `libs/mini/tools/test.mini` (`tools/dev/test-pool.ts`), `tools/dev/c-bootstrap.ts` (`tools/dev/bootstrap.mini`), and `.github/workflows/ci.yml` (`node tools/dev/c-bootstrap.ts`).
- **Step T2.2.c:** Update `libs/mini/tools/mini.mini` to add `mini lsp` routing (to `mini-lang-server` in native mode and `dist/lang-server.js` in JS mode) and refresh `mini_help()` + `cases/tooling/cli-help.stdout`.

### Step T2.3 — Refresh Bootstrap Seed & Verify Fixed Point
- **Step T2.3.a:** Run `./bin/bootstrap`, update tracked `bin/bootstrap` from `dist/bootstrap.js`, re-run `./bin/bootstrap`, and update `cases/tooling/verify-bootstrap.stdout`.
- **Step T2.3.b:** Verify `tools/` now contains strictly the 12 single-purpose user toolchain `.mini` files + `mini-tools.json`, `embed/` contains `minivm.h` + `libminivm.mini`, and `tools/dev/` contains the 11 repo-maintainer scripts.

### Gate T2
- `./bin/mini check`
- `./bin/mini test --unit` (11/11)
- `./bin/mini test` (606/606 scenarios, 0 pending)
- `node --test test/embed.test.ts test/freestanding.test.ts test/tiers.test.ts test/project.test.ts test/lang-server.test.ts test/native-cli.test.ts test/doc-help.test.ts test/site-links.test.ts test/site-groups.test.ts test/release.test.ts`
- `node tools/dev/c-bootstrap.ts --fast` (4-way `-O3` SHA-256 fixed point)

---

## 4. Stage T3 — Start Here, Beginner's Guide & Task-Oriented How-To Cookbook

Give newcomers and practitioners a clear, modern, runnable onboarding path from minute 0 to standalone projects and C11 embedding (`T3.1 -> T3.2 -> T3.3 -> T3.4`).

### Step T3.1 — Modernize `README.md`
- **Step T3.1.a:** Update "What you get" to reflect all 3 backends (`JS`, `C11` + freestanding `MiniRT`, `MiniVM` / `MICO` v2 with debug lines + 5 superinstructions), multi-instance `libminivm`, the unified `mini` CLI (`new`, `run`, `run --ir`, `run --vm`, `repl`, `check`, `fmt`, `doc`, `help`, `lsp`, `compile`, `build --native`), and Playground breakpoints / `.mico` download.
- **Step T3.1.b:** Organize "Learn more" into clear user tracks: **Start Here**, **Learn & How-To**, **Reference**, **Compiler, VM & Embedding**, and **Contributing**.

### Step T3.2 — Modernize `docs/getting-started.md`
- **Step T3.2.a:** Cover both quickstart paths cleanly: cloning + `./bin/bootstrap` and extracting a verified release archive.
- **Step T3.2.b:** Walk through a 5-minute workflow: `mini new demo`, `mini run`, `mini test`, `mini repl`, `mini fmt`, `mini doc` / `mini help`, `mini compile --target c` + `cc -O3`, and `mini build --native` (zero-Node CLI).

### Step T3.3 — Write `docs/beginners-guide.md`
- **Step T3.3.a:** Author a progressive tutorial where every ` ```mini ` block is valid, self-contained, and runnable inline on the website (`docs-play.js`):
  - **Step T3.3.a.i:** First program (`import "util/io"`, `io_write_line`)
  - **Step T3.3.a.ii:** Values & bindings (`:=`, reassignment, numbers, text, booleans, no `null`)
  - **Step T3.3.a.iii:** Strict operators & why Mini rejects mixed types
  - **Step T3.3.a.iv:** Control flow (`if` / `else if` / `else`, `while`)
  - **Step T3.3.a.v:** Functions, omitted-arg `0`, `fn_args()`, and pass-by-sharing
  - **Step T3.3.a.vi:** Data structures (`core/text`, `core/list`, `core/map`, `core/json`)
  - **Step T3.3.a.vii:** Splitting files (`import`, `mini.json`, `///` doc comments)
  - **Step T3.3.a.viii:** Checking, formatting, testing, and debugging (`mini check`, `mini fmt`, `mini test`, `mini repl`)
  - **Step T3.3.a.ix:** Mini end-to-end project walkthrough
- **Step T3.3.b:** Smoke-run every ` ```mini ` snippet in `docs/beginners-guide.md` through `./bin/mini run` to guarantee 100% accuracy.

### Step T3.4 — Write `docs/how-to.md`
- **Step T3.4.a:** Write concise, copy-pasteable recipes:
  - **Step T3.4.a.i:** Create and organize a multi-file `mini.json` project (with local `libs` and `--pkg NAME=DIR`)
  - **Step T3.4.a.ii:** Run scripts with instruction budgets (`mini run --gas N`, `mini run --vm`, `mini run --ir`)
  - **Step T3.4.a.iii:** Compile a standalone native C11 executable (`mini compile --target c` + `cc -std=c11 -O3`)
  - **Step T3.4.a.iv:** Build and distribute a zero-Node native CLI bundle (`mini build --native --out DIR`)
  - **Step T3.4.a.v:** Embed multi-instance `libminivm` in a C/C++ game loop (`embed/libminivm.mini` + `embed/minivm.h` + `host_ext_call` + gas preemption + `mini_vm_reset`)
  - **Step T3.4.a.vi:** Debug bytecode with `mini repl`, Playground breakpoints, `.mico` v2 debug lines, and `--strip-debug`
  - **Step T3.4.a.vii:** Connect VS Code / editors to `mini lsp` (`mini-lang-server`)
  - **Step T3.4.a.viii:** Extend Mini safely with new syntax or `#intrinsic` functions while preserving JS + C11 bootstrap fixed points

### Gate T3
- `./bin/mini check --docs` passes with 0 link errors.
- Every ` ```mini ` code block in `docs/beginners-guide.md` executes cleanly via `./bin/mini run`.
- `./bin/mini help beginners-guide` and `./bin/mini help how-to` render cleanly.

---

## 5. Stage T4 — Quick Reference, Complete Tooling Guide, Stdlib `///` Docs & Stale-Doc Audit

Eliminate every stale/contradictory claim across `docs/`, fill all missing stdlib module docs, and provide a crisp 1-page reference card plus complete `tools/` architecture guide (`T4.1 -> T4.2 -> T4.3 -> T4.4`).

### Step T4.1 — Write `docs/quick-reference.md`
- **Step T4.1.a:** Concise 1-page cheatsheet covering syntax & comments (`//`, `///`, `#!`), value kinds & truthiness, operators & strictness, control flow, functions & pass-by-sharing, `#intrinsic`, collection default-on-missing rules, CLI commands & flags table, and `mini://` URI forms.

### Step T4.2 — Overhaul `docs/tooling.md`
- **Step T4.2.a:** Replace the stale top-of-file Status paragraph (lines 3–5) and pre-v2 Implementation Boundaries (lines 306–322).
- **Step T4.2.b:** Add the **Tool Architecture & Complete Inventory** section explaining the 4-layer model (`mini` router → unified `mini-run` / `mini-run-ir` / `mini-run-vm` family → single-purpose user tools in `tools/` → `embed/` → `tools/dev/` repo-maintainer scripts) with a complete table mapping every file to its role, why it exists, how it is invoked, and which `libs/` module implements it.

### Step T4.3 — Complete Stdlib `///` Module Doc Coverage (100%)
- **Step T4.3.a:** Add accurate top-level `///` module doc comments to the 5 stdlib modules missing them:
  - **Step T4.3.a.i:** `libs/core/display.mini`
  - **Step T4.3.a.ii:** `libs/core/json.mini`
  - **Step T4.3.a.iii:** `libs/core/number.mini`
  - **Step T4.3.a.iv:** `libs/core/text.mini`
  - **Step T4.3.a.v:** `libs/util/merge.mini`
- **Step T4.3.b:** Verify `./bin/mini doc` prints a non-empty summary for **every** `core/`, `util/`, and `extra/` module.

### Step T4.4 — Repository-Wide Stale-Doc Consistency Pass
- **Step T4.4.a:** `docs/language.md`: fix stale line 63 (`mini doc` is implemented) and add a concise top signpost pointing newcomers to `beginners-guide.md` and `quick-reference.md`.
- **Step T4.4.b:** `docs/compiler.md`: fix stale line 30 (script interpreter & embedding API are implemented) and sync `mini-run` / `mini-run-ir` / `mini-run-vm` / `tools/dev/` paths.
- **Step T4.4.c:** `docs/functions.md`: replace stale future `std/` guidance with `libs/core`, `libs/util`, `libs/extra`, `mini doc`, and `/modules/`.
- **Step T4.4.d:** `docs/parameter-passing.md`: remove residual "proposed" / "under review" wording in lines 23, 40, 63, 129.
- **Step T4.4.e:** Sync updated paths (`mini-run`, `mini-run-ir`, `mini-run-vm`, `embed/libminivm.mini`, `tools/dev/c-bootstrap.ts`, `tools/dev/site-docs.mini`) across `docs/c-target-and-embedding.md`, `docs/portable-vm-and-embedding.md`, `docs/bootstrap.md`, `docs/benchmarks.md`, and `docs/website-and-linkage.md`.

### Gate T4
- `./bin/bootstrap` (+ sync `bin/bootstrap` if comment edits affect compiled output)
- `./bin/mini check`
- `./bin/mini doc` shows non-empty summaries for 100% of public stdlib modules; `./bin/mini help quick-reference` works.

---

## 6. Stage T5 — Curated Samples Guide, Website `/docs/` Tracks & Full Verification

Polish `samples/README.md` and the static website (`site/build.ts`) so visitors land on guided tracks instead of flat file lists (`T5.1 -> T5.2 -> T5.3`).

### Step T5.1 — Upgrade `samples/README.md`
- **Step T5.1.a:** Add a curated **Guided Learning Tracks** section at the top ("First 5 Minutes", "Text, Lists, Maps & JSON", "Algorithms & Parsers", "Interactive Canvas & Audio Games") with runnable `./bin/mini run ...` commands and Playground links, keeping the complete topic index below.

### Step T5.2 — Upgrade `site/build.ts` Homepage & `/docs/` Portal
- **Step T5.2.a — Refresh homepage copy & cards:**
  - Update hero lede, install commands (`mini new` + `mini run`), "Why mini" cards, and featured doc cards to reflect JS + C11 + `MiniVM`, zero-Node native CLI, multi-instance `libminivm`, `mini doc`/`help`, and Playground debugger.
- **Step T5.2.b — Group `/docs/index.html` into 5 curated user tracks with real descriptions:**
  - **Start Here:** `getting-started`, `beginners-guide`, `why-mini`
  - **How-To & Samples:** `how-to`, `evolving-language`, `website-and-linkage`
  - **Language & Reference:** `quick-reference`, `language`, `functions`, `parameter-passing`, `tooling`
  - **Compiler, VM & Embedding:** `compiler`, `ast`, `parser`, `mir-and-bytecode`, `c-target-and-embedding`, `portable-vm-and-embedding`, `runtime`
  - **Performance, Releases & Internals:** `benchmarks`, `bootstrap`, `cases`, `releases`, `versioning`, `self-containment`, `application-performance`, `runtime-performance`
  - Preserve client-side static search across all tracks and fall back any future uncategorized doc into an "Additional Guides" section so nothing is ever hidden.

### Step T5.3 — Full Release-Ready Verification (Gate T5)
- **Step T5.3.a:** `./bin/bootstrap`
- **Step T5.3.b:** `./bin/mini check` (strict TypeScript, `build --check`, seed check, versions, cases, docs, `mini://` links, portable paths, bootstrap fixed point)
- **Step T5.3.c:** `./bin/mini test --unit` (11/11) and `./bin/mini test` (606+/606+ scenarios, 0 pending)
- **Step T5.3.d:** `node --test test/embed.test.ts test/freestanding.test.ts test/tiers.test.ts test/project.test.ts test/lang-server.test.ts test/native-cli.test.ts test/doc-help.test.ts test/site-links.test.ts test/site-groups.test.ts test/release.test.ts`
- **Step T5.3.e:** `node tools/dev/c-bootstrap.ts --fast` (4-way `-O3` C11 SHA-256 fixed point)
- **Step T5.3.f:** Self-containment audit across `docs/`, `libs/`, `tools/`, `test/`, `embed/`, `.agents/plans/`, `site/`, and `README.md` → zero external/predecessor references, clean `git status -s`.
