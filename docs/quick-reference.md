# Mini quick reference

A one-page reference for mini's syntax, operators, collection semantics,
comments, CLI commands, and canonical `mini://` links. For the full normative
specification see [language.md](language.md); for a tutorial see
[beginners-guide.md](beginners-guide.md).

---

## 1. Lexical & comments

| Form | Meaning |
|---|---|
| `#!/usr/bin/env ...` | Optional shebang on line 1 |
| `// comment` | Single-line implementation comment (no `/* ... */` block comments) |
| `/// doc` | Documentation comment attached to the next declaration (or file doc when closed by `import` or `//`) |
| `"hello\n"` | UTF-8 text literal; escapes: `\"`, `\\`, `\n`, `\r`, `\t` |
| `0`, `42`, `-7` | Safe integer literals (`-9007199254740991` .. `9007199254740991`) |
| `true`, `false` | Boolean literals |

---

## 2. Values, bindings & strictness

Five value kinds — **no `null` or `undefined`**:
`number`, `text`, `boolean`, `list`, `map`. Check runtime kinds with
`value_kind(v)` or `value_is_number/text/boolean/list/map` (`core/value`).

```mini
x := 10;       // declare new binding (redeclaring in same scope is an error)
x = x + 1;     // reassign existing binding (assigning undeclared is an error)
```

| Operator | Operand kinds | Notes |
|---|---|---|
| `+` | `number + number` or `text + text` | Never coerces mixed kinds; use `number.to_text(n)` |
| `-` | `number - number` | Binary subtraction (`0 - x` to negate a variable) |
| `<`, `<=`, `>`, `>=` | `number` only | For text sorting use `list.sorted_text` (`core/list`) |
| `==`, `!=` | Same scalar kind (`number`, `text`, `boolean`) | No coercion; collections are not scalar-comparable |
| `!` | `boolean` only | Strict boolean negation |
| `&&`, `||` | `boolean` only | Short-circuiting |

More math (`number.mul`, `number.div`, `number.mod`, `number.floor`,
`number.pow`, `number.min`, `number.max`, `number.to_text`,
`number.from_text`) lives in `core/number`.

---

## 3. Control flow & functions

```mini
if cond {
    // cond must be boolean; braces required
} else if other_cond {
    // ...
} else {
    // ...
}

while i < n {
    i = i + 1;
}

fn add(a, b) {
    return a + b;
}
```

- Falling off the end of a function returns `0`.
- Omitted arguments default to `0`; extra arguments are accessible via
  `fn_args()` (which returns CLI args at top level).
- **Pass-by-sharing:** Rebinding a parameter stays local; mutating a list or
  map is visible to the caller ([parameter-passing.md](parameter-passing.md)).
- **`#intrinsic fn name(a, b);`** declares a bodyless host primitive (`hard`)
  or a host-overridable pure-Mini fallback (`soft`, with a `{ ... }` body).

---

## 4. Collection & lookup defaults (zero `null`)

| Operation | Module | Behavior on missing / out-of-range |
|---|---|---|
| `text.get(s, i)` | `core/text` | Returns `""` (Unicode scalar indexing) |
| `text.slice(s, a, b)` | `core/text` | Clamps bounds, supports negative indices, `""` if reversed |
| `list.get(xs, i)` | `core/list` | Returns `0`; supports negative indices (`-1` = last) |
| `list.set(xs, i, v)` | `core/list` | Grows list (gaps read as `0`); negative on empty is no-op |
| `map.get(m, k)` | `core/map` | Returns `0`; use `map.has(m, k)` to test key presence |
| `map.keys(m)` | `core/map` | Snapshot list of string keys |
| `json.text(v)` | `core/json` | Deterministic JSON with sorted object keys |

---

## 5. Imports & project manifest (`mini.json`)

All imports bind a purely compile-time local module alias (`alias.member`):

```mini
list := import "core/list";      // stdlib (core/, util/, extra/)
helpers := import "./helpers";   // relative file (./helpers.mini)
math := import "shared/math";    // package mapped in mini.json or --pkg shared=DIR
```

```json
{
  "name": "demo",
  "entry": "src/main.mini",
  "libs": ["src/lib"],
  "packages": { "shared": "../shared" },
  "target": "js"
}
```

---

## 6. CLI commands (`mini` router)

| Command | Purpose |
|---|---|
| `mini new NAME` | Scaffold standalone `mini.json` project |
| `mini run [--gas N] [SOURCE.mini] [ARG]...` | Run source in-process via `MiniVM` (hosted `MiniSTD`) |
| `mini run --ir [--gas N]` / `mini-run-ir` | Execute `.mir.json` from stdin (freestanding `MiniRT`) |
| `mini run --vm [--gas N]` / `mini-run-vm` | Execute `.mico` bytecode from stdin (freestanding `MiniRT`) |
| `mini repl [--gas N]` | Interactive `MiniVM` REPL (`:ir`, `:code`, `:gas`, `:reset`, `:quit`) |
| `mini check [SOURCE.mini \| - \| --docs]` | Check source/project (or repo-wide inside Mini checkout) |
| `mini fmt [--write \| --check] SOURCE.mini` | Canonical 120-col formatter (`mini-format`) |
| `mini test [--unit] [FILTER]` | Run project `test/*.test.mini` or repo suite |
| `mini compile [--target js\|c] [--library] [--export-fn F] [SRC] [OUT]` | Compile to JS, C11, or `--dump-tokens\|ast\|ir\|code [--binary] [--strip-debug] [--no-fuse]` |
| `mini doc [--json] [MODULE \| SYMBOL \| FILE.mini]` | Deterministic plain-text or JSON reference docs (`mini-document`) |
| `mini help [TOPIC]` | Offline lookup over commands, `docs/*.md`, headings, and stdlib (`mini-help`) |
| `mini lsp` / `mini-lang-server` | LSP 3.17 language server over stdio |
| `mini build [--check \| --native [--out DIR]]` | Build/verify JS tools or zero-Node native C11 CLI bundle |

---

## 7. Canonical `mini://` link scheme

| URI | Resolves to |
|---|---|
| `mini://docs/<slug>[#<heading>]` | Documentation page & heading anchor |
| `mini://module/<group>/<name>[#<symbol>]` | Public stdlib module & exported symbol |
| `mini://play[/<sample-id>]` | Online Playground (or specific catalog sample) |
| `mini://tool/<name>` | CLI tool reference anchor |
