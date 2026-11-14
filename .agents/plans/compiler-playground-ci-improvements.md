---
name: compiler-playground-ci-improvements
status: open
created: 2026-11-14
---

# Compiler, Runtime, Playground, and CI Improvements Backlog

## Context

This plan records concrete performance, control-flow, Play/Playground, and
CI/release engineering improvements to evaluate and apply across Mini's codebase
over upcoming milestones, complementing
[host-override-and-emitter-issues.md](host-override-and-emitter-issues.md). Each
language item should be weighed against Mini's minimal-core goal in
[the project direction](../../README.md) before implementation.

## Open improvements

### 1. Compiler and runtime performance

- **Eliminate quadratic scans and slice-copy loops in compiler passes**
  - **Where:** `libs/compiler/lexer.mini`, `libs/compiler/parser.mini`,
    `libs/compiler/emit-js.mini` (`emit_js_replace_lowering`, declaration
    collection), and `libs/tools/check.mini` (`check_find_from`).
  - **Goal:** Replace $O(N^2)$ linear item/declaration walks and repeated
    AST/statement rewrites with indexed appends, map-based lookups, early
    comment/fence guards, and hoisted prefix/substring scans. Avoid slicing the
    remaining string on every search step inside tight substitution loops.
- **Unicode / UTF-8 fast paths and non-churning text cache**
  - **Where:** `libs/core/text.mini` (`text_to_codes`, `text_to_chars`,
    `text_slice`, `text_find`), `libs/compiler/emit-js/text.mini`
    (`text_length`, `text_get`, `text_to_code`, `text_find`), and
    `libs/compiler/text.mini`.
  - **Goal:** Eliminate per-character linear loops and blind full-string slicing
    where offset-based indexing works. Replace `text_length.cache.clear()` at
    64 entries and unconditional `Array.from(...)` conversions (including
    `Array.from(source.slice(0, found)).length` in `text_find`) with an
    ASCII/BMP fast path and non-churning bounded/LRU scalar-index caching.
- **Warm in-process compiler reuse and memoized build selection**
  - **Where:** `libs/tools/bootstrap.mini`, `libs/tools/test.mini`,
    `tools/test-pool.ts`, `tools/c-bootstrap.ts`, and `libs/tools/cases.mini`.
  - **Goal:** Reuse warm loaded compiler modules in-process and memoize
    bootstrap/build selection state across independent test scenarios instead of
    spawning cold subprocesses or re-checking unchanged artifacts repeatedly.
- **Clean per-run runtime input state reset**
  - **Where:** `site/playground/worker.js` and generated JS host runtime I/O
    (`libs/compiler/emit-js/io.mini`).
  - **Goal:** Ensure buffered stdin/cursor state resets cleanly between runs in
    long-lived workers and reused hosts.

### 2. Module isolation and structured control flow

- **Path-slug module ordering and scope-local runtime names**
  - **Where:** `libs/compiler/lexer.mini`, `libs/compiler/parser.mini`,
    `libs/compiler/emit-js.mini`, and `libs/compiler/emit-c.mini`.
  - **Goal:** Complement items 1 and 4 in
    [host-override-and-emitter-issues.md](host-override-and-emitter-issues.md)
    by ordering modules cleanly by canonical path and scoping generated runtime
    helper/symbol names per module so imports never collide or shift
    unrelated generated output.
- **Evaluate tagged control flow, conditional/loop values, and cleanup unwinding**
  - **Where:** `libs/compiler/ast.mini`, `libs/compiler/parser.mini`,
    `libs/compiler/emit-js.mini`, and `libs/compiler/emit-c.mini`.
  - **Goal:** Assess whether Mini benefits from structured labeled scopes (`@tag`)
    with targeted non-local exits, value-producing conditional (`then`) / loop
    constructs, and construct-level cleanup (`finally`) that preserves abrupt
    control-flow transfers and exact line/column diagnostic offsets across both
    JavaScript and C11 backends (specifically checking C emitter output prefixes
    and multi-line span positions).

### 3. Play graphics, Playground UX, and showcase polish

- **RGBA alpha compositing and midpoint circle drawing**
  - **Where:** `libs/extra/canvas.mini` and `libs/extra/board.mini`.
  - **Goal:** Extend packed color helpers beyond `pixel_rgb` to support RGBA
    packed values with alpha blending, and add a midpoint circle helper
    (`pixel_board_draw_circle` / `draw_circle`) in `libs/extra/board.mini`.
- **Playground controls, state safety, and responsive layout**
  - **Where:** `site/build.ts`, `site/playground/worker.js`, and
    `site/playground/playground.css`.
  - **Goal:**
    - Hoist Playground canvas and worker state declarations cleanly above handler
      wiring to eliminate startup temporal dead zone (TDZ) risks.
    - Add a unified Status / Pause / Resume toggle for live canvas animation and
      event emission without discarding rendered state.
    - Display live canvas pixel dimensions (`W x H`) cleanly in the status bar
      to the left of the audio toggle.
    - Render the audio mute toggle with a crossed-line speaker icon when muted.
    - Support a draggable split divider between editor and output/preview panels
      on desktop while preserving stacked mobile layout.
- **Readable generated-JS Program view without identifier collisions**
  - **Where:** `site/build.ts` and `test/`.
  - **Goal:** Expand the generated-JS stripping step in `site/build.ts` into a
    tested, collision-free simplification pass for the Playground Program view so
    internal runtime scaffolding stays hidden while user identifiers remain
    unambiguous.

### 4. CI, verification baselines, and release artifacts

- **Consistent CI caching, archive checks, and full suite coverage**
  - **Where:** `.github/workflows/ci.yml`, `.github/workflows/release.yml`,
    `tools/ci.mini`, and `libs/tools/ci.mini`.
  - **Goal:** Verify every `actions/setup-node` step (`cache: npm`, lockfile
    paths, tool installs) works across all jobs, ensure formatter, CLI `run`,
    site build/stripping, and VS Code extension build + tests run consistently
    in both push CI and component release gates (including extracted source
    archives without `.git` metadata).
- **Rich release descriptions and packaging tests**
  - **Where:** `libs/tools/release.mini` (`release_notes`, `release_prepare`)
    and `test/`.
  - **Goal:** Include accurate per-profile readiness framing (distinguishing
    tool snapshots vs. compiler previews vs. full language releases), exact
    component versions, packaged archive/VSIX SHA-256 digests, bootstrap and
    corpus verification counts when available, and `SHA256SUMS` verification
    commands in `RELEASE-NOTES.md`. Add automated tests covering `manifest.json`,
    `RELEASE-NOTES.md`, `SHA256SUMS`, tarball extraction smoke execution, and
    VSIX output.
