---
name: site-docs-linkage-and-playground
status: proposed
created: 2026-12-03
---

# Mini Website v2: Canonical `mini://` Linkage, Docs Portal, and Online Playground Plan

## Mission

Evolve the [static showcase](online-showcase.md) into a linked documentation
portal, module reference, and browser playground. Prioritize canonical
`mini://resPath#subPath` addresses. Every Mini code block opens in Playground
and can be shared. Browser-runnable examples can also run inline.

Keep the site static, with no third-party build or runtime dependencies.
Generate deterministic output in `dist/site/` from the repository docs, user-facing
libraries, and samples. Use relative POSIX URLs that work at the site root and
under `/Mini/`. Keep ordinary Markdown links usable on GitHub.

## Implementation Order

1. **Phase 1 — Linkage.** Start on v1 after [Compiler Stage 0](compiler-pipeline-and-tooling.md#stage-0--baseline-benchmark--metrics-snapshot-before-v2)
   records the baseline. Add docs, heading, and catalog targets first.
2. **Phase 2 — Docs and playable snippets.** Ship the docs portal and snippet
   loader on v1. Add module API pages and symbol links when the separate
   [Stage 1 frontend](compiler-pipeline-and-tooling.md#13-per-file-minimodules-libscompilerv2modulesmini)
   can export declaration metadata at build time.
3. **Compiler Stages 4 and 6 — Browser compiler and runtime.** Prove the VFS
   and browser runner in the
   [Stage 4 build](compiler-pipeline-and-tooling.md#43-browser-compiler-and-runtime-proof).
   Switch the live playground and verify parity in
   [Stage 6](compiler-pipeline-and-tooling.md#61-cut-over-tooling-bootstrap--browser-playground-to-v2).
4. **Phase 3 — Playground follow-ups.** Ship richer editor tooling, output
   views, local sketches, and Play controls after cutover. Add MiniCode
   inspection when Compiler Stage 7 delivers `minicode_format`.

## Phase 1 — Canonical Linkage and Offline Verification

### 1.1 URI Grammar and Namespaces

Use `mini://<namespace>[/<resPath>][#<subPath>]` as the canonical spelling.
Accept `mini:/...` as an alternate input. Reject path traversal and ambiguous
segments before resolving a target.

| Namespace | Example | Target | Available |
|---|---|---|---|
| `docs` | `mini://docs/language#bindings` | Doc and heading | Phase 1 |
| `play` | `mini://play/fibonacci` | `playground/?sample=fibonacci` | Phase 1 |
| `tool` | `mini://tool/format` | Command heading in tooling docs | Phase 2 |
| `brand` | `mini://brand/name#decision` | Published brand doc or asset | Phase 2 |
| `repo` | `mini://repo/config/versions.json` | Repository file with a commit-pinned web URL | Phase 2 |
| `play/snippet` | `mini://play/snippet/language-binding` | `playground/?snippet=language-binding` | Phase 2 |
| `play/share` | `mini://play/share#<payload>` | `playground/#share=<payload>` | Phase 2 |
| `module` | `mini://module/core/list#list_join` | Module page and symbol keyed by logical import path | Phase 2 with Stage 1 metadata |
| `play/sketch` | `mini://play/sketch/<id>` | `playground/?sketch=<id>` on the originating browser | Phase 3 |

### 1.2 Shared Resource Index and Resolver

- Build the resource index and resolver in Mini. Record source locations and
  output routes together. Reuse the same heading index for checking,
  rendering, and search. Extend the index with snippets and module symbols as
  their routes become available.
- In `libs/tools/check.mini`, pass the full `mini://` or `mini:/` target to the
  resolver before stripping fragments or calling `check_is_url`. Check
  Markdown, then add `///` links as compiler metadata becomes available.
  Report invalid syntax, missing targets, and missing fragments with file and
  line information.
- Consume the resolved targets in `site/build.ts` to rewrite links relative
  to each output page. Publish the initial docs routes and heading anchors
  and add the `?sample=<id>` loader when catalog links ship. Include normal
  relative Markdown links in the index. Use resolved docs links and actual
  Mini imports for bidirectional *Used in Samples & Docs* links on module pages.
- In LSP hover, use the same resolver for `///` links. Map resolved headings
  and symbols to workspace locations using the editor's supported link format.

### Phase 1 Verification Gate

Verify offline that valid doc, heading, and catalog targets resolve and that
invalid syntax, missing targets and fragments, and traversal fail
`./bin/mini check`. Exercise the emitted links at the site root and at `/Mini/`.
Add cases for each new target kind when its route ships.

## Phase 2 — Docs Portal, Module Reference, and Playable Snippets

### 2.1 Markdown and Search

- Use `libs/tools/docs.mini` and `tools/docs.mini` for a deterministic
  controlled-Markdown renderer. Support headings, a TOC, paragraphs, lists,
  tables, blockquotes, inline code and links, and fenced code blocks.
- Render `docs/*.md` into `/docs/`. Generate a static `search.json` for docs,
  samples, and module symbols as their index becomes available.

### 2.2 Module Reference and Browser Sources

- Export Stage 1 `MiniAST` and `DeclIndex` metadata at build time from a
  separate v2 entry point. Keep v1 and v2 compiler imports in separate
  compilation units. Generate signatures, `///` prose, declaration locations,
  and hard/soft intrinsic markers. Surface host requirements where relevant.
- Index the public modules from `core/`, `util/`, and `extra/` by logical
  import path. For example, `core/list` yields
  `mini://module/core/list#list_join` and `modules/core/list.html#list_join`
  regardless of the physical source location.
- Use this inventory and the modules' dependencies to build the
  revision-matched browser source manifest. Include Play libraries and their
  dependencies. Keep compiler and tool implementation modules outside the
  browser source manifest. Use the same compiler import resolution in the
  v2 browser and CLI. The independently versioned `std/` library follows the
  [separate standard library milestone](compiler-pipeline-and-tooling.md#separate-standard-library-milestone).

### 2.3 Snippet Entry Modes and Sharing

- Highlight every Mini fence and offer **Copy**, **Open in Playground**, and
  **Copy share link**. Use explicit stable IDs for published snippet targets
  so inserting a fence does not retarget an existing link. Every fence can
  open with its exact source, using a manifest entry or an encoded payload.
- Ship `?snippet=<id>` and `#share=<payload>` handlers alongside the first
  playable docs. Reuse the Phase 1 sample loader. The snippet manifest carries
  exact source, entry path, companion files, stdin, args, and expected outcome
  when applicable.
- Use a versioned base64url share payload for source and optional entry path,
  companion files, stdin, args, title, and mode. Distinguish compressed
  deflate-raw and raw UTF-8 payloads explicitly. Store the payload in the URL
  fragment so the initial static page request carries no source.
- Show **Run inline** for browser-runnable examples through the shared worker
  with timeout protection. Show expected diagnostics for rejection examples,
  and explain what is needed for illustrative or host-dependent examples.
  Open in Playground remains available for all of them.

### Phase 2 Verification Gate

Build twice from the same revision and compare output. Validate generated
links and fragments, and round-trip sample, snippet, and share entries.
Compare declared terminal examples against CLI stdout, stderr, and exit
status. Verify expected diagnostics for rejection examples and use browser
smoke cases for Play canvas and audio.

## Phase 3 — Playground Follow-ups

### 3.1 Structured Diagnostics and Editor Tools

- Show lexer, parser, and checker diagnostics using the compiler's structured
  source identities and spans. Convert positions at the editor boundary and
  link diagnostics to the relevant file in multi-file programs.
- Add **Format** with `format_source`, preserving cursor and scroll position,
  and hover with `check_hover_at`, using the shared module index for links.

### 3.2 Output Inspector

- **JavaScript:** Program only (AST), Lowered JS (IR), Runtime + program, and
  Reference. Keep Program only as the entry-file view and resolve imports
  against the whole program.
- **C11:** Generated source and header through `emit_c_from_mir`.
- **MiniIR:** Readable `mir_format` output.
- **MiniCode:** Disassembly via `minicode_format` once Compiler Stage 7 ships it.

### 3.3 Local Sketches and Play Controls

- Add local sketches with browser storage and `?sketch=<id>`. Use the
  stateless share format when a sketch needs to open on another browser.
- Deliver the relevant [Playground UX backlog](compiler-playground-ci-improvements.md)
  in independent checkpoints. Cover per-run input reset, safe worker and canvas
  state initialization, pause/resume, canvas dimensions, mute, and the desktop
  split divider with a stacked mobile layout.
- Keep the worker interface usable by the current JS runner. A future MiniVM
  or WASM runner needs a browser host adapter and its own parity checks.

### Phase 3 Verification Gate

Use site tests and browser smoke cases for each shipped feature, covering
diagnostic navigation, format and hover, inspector output, sketch persistence,
and Canvas and Audio controls. Keep the Phase 2 link and example checks in
the site workflow.
