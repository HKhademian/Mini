---
name: text-and-scanner-performance
status: open
created: 2026-11-14
---

# Text Search Host Backing and Scanner Performance Improvements

## Context

Profiling a generated-TypeScript/JavaScript documentation checker and CLI tools
over ~819 Markdown files (`~1.88 s` JS CPU / `~2.6 s` wall-clock) showed where
migrated tools lose 4x-11x against handwritten host scripts:

1. **55.6% of CPU** went to Unicode-scalar character indexing (`at` / `length` /
   `isBmp` checks + `Array.from(...)` point caching when files held non-BMP
   scalars and evicted a 64-entry cache).
2. **Pure char-by-char `indexOfText` + scanning loops** stepped every character
   one scalar at a time instead of delegating substring search to native host
   `String.prototype.indexOf` and jumping between delimiters.
3. **Invariant checks inside inner loops** (repeated platform detection per
   path character) added avoidable per-character work.

## Verified Fix Pattern and Measured Impact

Applying the following three changes cut `docs --check` (819 files) from
`2597.7 ms` to `430.5 ms` (**6.0x** faster CLI, **7.0x** direct node `2449.9 ms`
to `349.9 ms`, CPU samples `9384` to `1509`), `docs --json` from `738.3 ms` to
`303.7 ms` (`min 249.6 ms`), and full repo `doctor` from `2929.3 ms` to
`883.4 ms`:

1. **Native host offset-search primitive (`indexOf(source, needle, start)`)**
   - Exposed `indexOf` on the typed core text host module and routed public
     `indexOfText` directly to it (keeping pure C targets cleanly rejected when
     text builtins are not supported on C).
   - Emitted helper fast paths:
     - **BMP fast path:** `source.indexOf(needle, Number(start))` directly in
       native engine code (zero loops, zero array allocation).
     - **Non-BMP path:** Early `if (source.indexOf(needle) < 0) return -1`
       before scanning the cached scalar array, while preserving exact
       `start < 0`, `start > length`, and empty-`needle` semantics.
   - Emitted only when referenced, keeping unrelated corpus outputs unchanged.
2. **Delimiter-jumping and whole-document fast exits in scanners**
   - Replaced char-by-char `findLineEnd` loops with `indexOfText(source, "\n", start)`.
   - Added early exits before line-by-line or inline-code parsing:
     - Skip fence parsing when neither ``"```"`` nor `"~~~"` exists.
     - Skip heading extraction when `"#"` is absent.
     - Skip inline-code stripping and link extraction when the link delimiter `"]" + "("` is absent.
     - Skip HTML anchor scanning when neither `"id="` nor `"name="` exists.
   - Replaced char-by-char loops (`stripInlineCode`, `extractLinkTargets`,
     `stripHtmlTags`, HTML `id=`/`name=` matching) with `indexOfText` jumps to
     the next marker character (``"`"``, `"["`, `"]"`, `"\n"`, `"<"`, `"="`).
3. **Hoist loop-invariant host queries in path helpers**
   - Evaluated `isWin32()` once per `normalize` call instead of calling
     `proc.platform()` on every character via `isSep`, and jumped between `"/"`
     (and `"\\"` on Windows) using `indexOfText`.

## Concrete Improvements to Apply in MiniLang

This complements
[compiler-playground-ci-improvements.md](compiler-playground-ci-improvements.md)
and depends cleanly on scoped host overrides from
[host-override-and-emitter-issues.md](host-override-and-emitter-issues.md).

### 1. Host-backed `text_find_from` and BMP fast path in `text_find`

- **Where:** `libs/core/text.mini` (`text_find_from`, `text_find`),
  `libs/compiler/emit-js/text.mini` (`text_find`, `text_length`, `text_get`,
  `text_slice`), and matching C runtime helpers when native text builtins are
  supported.
- **Current issue:**
  - `text_find_from(text, needle, start)` in `libs/core/text.mini` runs a nested
    char-by-char `while` loop calling `text_get` and has **no** JS host override.
  - Meanwhile `text_find(source, needle)` in `libs/compiler/emit-js/text.mini`
    overrides only offset `0` and unconditionally executes
    `Array.from(source.slice(0, found)).length` even on ASCII/BMP strings.
- **Change to make:**
  - Register a scoped JS host override for `text_find_from(source, needle, start)`
    (and route `text_find(source, needle)` through it or the same fast path):
    - On BMP strings (`no UTF-16 surrogates`), return `source.indexOf(needle, start)`
      directly without `Array.from(...)`.
    - On non-BMP strings, check `if (!source.includes(needle)) return -1;`
      first before mapping UTF-16 or scalar offsets via the cached point list.
    - Preserve boundary contracts (`start < 0`, `start > text_length(source)`,
      and `needle == ""`).

### 2. Avoid `Array.from` cache churn on BMP text helpers

- **Where:** `libs/compiler/emit-js/text.mini` (`text_length`, `text_get`,
  `text_to_code`, `text_slice`).
- **Current issue:** Every `text_length`, `text_get`, `text_to_code`, and
  `text_slice` call materializes `Array.from(source)` into a 64-entry `Map` that
  calls `cache.clear()` globally once full.
- **Change to make:** Add a BMP check fast path so ASCII/BMP strings use
  `source.length`, `source[index]`, `source.charCodeAt(index)`, and
  `source.slice(start, end)` directly without building or evicting `Array.from`
  point arrays.

### 3. Remove `check_find_from` tail-slicing and add scanner fast exits

- **Where:** `libs/tools/check.mini` (`check_find_from`, `check_document`,
  `check_is_url`) and `libs/util/path.mini` (`path_parent`, `path_basename`,
  `path_normalize`).
- **Current issue:**
  - `check_find_from(text, needle, offset)` works around missing host
    `text_find_from` by executing `text_find(text_slice(text, offset, text_length(text)), needle)`,
    copying the tail substring and forcing full `Array.from` caching on every
    match step.
  - `check_document` calls `text_split_lines(text)` unconditionally for every
    Markdown file even when neither fences (``"```"``) nor link delimiters (`"]" + "("`) exist.
- **Change to make:**
  - Replace `check_find_from` callers with direct `text_find_from`.
  - In `check_document`, add fast-path checks (`text_find_from` / `text_find` for
    ``"```"`` and `"]" + "("`) to skip splitting/scanning prose in documents without
    fences or links, and scan delimiters cleanly with `text_find_from`.
  - In `libs/util/path.mini` and `check_is_url`, replace per-character
    `text_get` loops with `text_find_from` separator jumps and hoisted
    invariants where applicable.
