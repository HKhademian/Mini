---
name: host-override-and-emitter-issues
status: open
created: 2026-11-14
---

# Host override, inline lowering, and emitter issues to fix

## Context

Comparative review with LiteScript identified design flaws and backlog items in
MiniLang's host-override registries and JS/C emitters (`libs/compiler/emit-js/`
and `libs/compiler/emit-c/`). They are recorded here separately so MiniLang can
track and fix them independently without coupling to LiteScript.

## Open issues

### 1. Bare-name host override and inline-lowering collisions

- **Where:** `libs/compiler/emit-js/registry.mini` (`js_host_functions`,
  `emit_js_host_function_add`, `emit_js_host_lowering`),
  `libs/compiler/emit-js/host.mini` (`emit_js_host_function`),
  `libs/compiler/emit-js.mini` (`emit_js_function`, AST call lowering),
  `libs/compiler/emit-c/registry.mini` (`c_host_function_definitions`,
  `emit_c_host_function_add`, `emit_c_host_function_exists`), and
  `libs/compiler/emit-c.mini` (`emit_c_skip_host_definition`,
  `emit_c_mark_reachable`).
- **Problem:** Both backends key host overrides and inline lowerings solely by
  bare function `name` / `callee`. Because Mini currently shares a flat
  top-level namespace across imports (or if a program defines a prefixed or
  local helper whose resolved name matches a registered builtin name, or once
  module scoping/aliases are introduced), any same-named function outside the
  intended standard library module can be silently replaced or call-site lowered
  by the host registry.
- **Required direction:** Scope host replacements and call-site lowerings by
  both **canonical import source / module identity** and **function name** (for
  example distinguishing standard `libs/` modules from relative `./` or project
  modules), rather than matching bare function names globally.

### 2. Call-site inline lowering for hot arithmetic/list ops vs. unsafe `{0}` macro substitution

- **Where:** `libs/compiler/emit-js.mini` (`emit_js_replace_lowering`,
  `emit_js_apply_host_lowering`, `emit_js_lowering_uses_all`),
  `libs/compiler/emit-js/number.mini` (`number_add`, `number_sub`, `number_mul`,
  etc.), and `libs/compiler/emit-js/list.mini` (`({0}).length`).
- **Problem:**
  1. Hot primitives in `libs/compiler/emit-js/number.mini` (such as
     `number_add`, `number_sub`, `number_mul`) register empty lowering strings
     `""`, causing emitted JavaScript to emit full helper function calls on every
     arithmetic operation instead of call-site inline lowering (`a * b` / multi-arg
     or direct arithmetic when safe).
  2. Conversely, `emit_js_apply_host_lowering` performs raw textual replacement
     of `{0}`, `{1}`, and `{...}` placeholders. Any template that substitutes
     a placeholder multiple times or out of order can duplicate argument side
     effects or alter left-to-right evaluation order.
- **Required direction:** Keep/extend call-site inline lowering for hot ops
  like arithmetic (`number_mul`, `number_add`, etc.) instead of emitting per-op
  call wrappers, while enforcing single-evaluation / left-to-right rules for
  inline lowering (restricting textual templates to single in-order
  substitution, or binding non-trivial arguments to temporaries before expansion).

### 3. Separating minimal hard host primitives from soft performance overrides and host signatures

- **Where:** `libs/compiler/emit-js/registry.mini` (`keep_reference`),
  `libs/compiler/emit-js/host.mini`, `libs/compiler/emit-js.mini`
  (`emit_js_set_reference_mode`), and library stubs/definitions under `libs/core/`.
- **Problem:**
  1. `js_host_functions` mixes required host primitives (whose host
     implementation is the only real behavior, toggled via `keep_reference = true`)
     and optional performance overrides over pure Mini bodies (`keep_reference = false`)
     in a single mechanism.
  2. Host-implemented functions still benefit from explicit, minimal declarations
     in the language (similar to bodyless typed declarations such as Lite's
     `io.output(...)`) so callers get full static/call-site checking without
     requiring dummy bodies or trusting unchecked emitter substitutions, while
     keeping the required minimum host primitive surface as small as possible.
- **Required direction:** Distinguish host-only primitive declarations (where the
  host implementation *is* the reference behavior) from optional fast host
  overrides over pure Mini implementations, and evaluate minimal typed/checked
  bodyless host declarations for future Mini language/compiler versions.

### 4. Deterministic full-name ordering in emitted output

- **Where:** `libs/compiler/emit-js.mini` (`emit_js_program`) and
  `libs/compiler/emit-c/registry.mini` (`emit_c_host_function_definitions`) /
  `libs/compiler/emit-c.mini` (`emit_c_program`).
- **Problem:** `emit_js_program` emits functions in raw `program.body` AST
  traversal order, and `emit_c_host_function_definitions` emits host overrides
  in registry insertion order followed by reachable functions. Adding, removing,
  or tree-shaking a module or function can reorder unrelated generated output
  across the artifact.
- **Required direction:** Order emitted declarations deterministically by full
  canonical module identity + function name (preserving required dependency
  boundaries cleanly) so tree-shaking or module edits produce localized diffs.
