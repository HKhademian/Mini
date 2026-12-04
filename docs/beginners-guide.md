# Beginner's guide to mini

Welcome to mini! This hands-on tutorial walks through the entire language from
first principles. Every code example below is valid mini you can copy into a
`.mini` file and run with `mini run` — or click **Run** directly on the
documentation website.

---

## 1. Your first program

Mini files end in `.mini`. Import what you need from the standard library at
the top of the file, and write statements terminated by `;`:

```mini
import "util/io";

io_write_line("Hello, mini!");
```

`util/io` provides `io_write_line(value)` (writes a value plus a newline). The
lower-level `core/io` module provides `io_write(...)`, `io_write_error(...)`,
and stdin readers.

---

## 2. Values and bindings

Mini has five runtime value kinds and **no `null` or `undefined`**:

| Kind | Examples |
|---|---|
| Number | `0`, `42`, `-7` (safe integers / IEEE-754 numbers) |
| Text | `"hello"`, `"line1\nline2"` (Unicode scalar strings) |
| Boolean | `true`, `false` |
| List | `list_of(1, 2, 3)` |
| Map | `map_of("host", "localhost", "port", 8080)` |

Use `:=` to **declare** a new binding and `=` to **reassign** an existing one:

```mini
import "util/io";

name := "mini";
count := 1;
count = count + 2;

io_write_line(name);
io_write_line(count);
```

- Declaring the same name twice in the same scope with `:=` is a compile error.
- Reassigning an undeclared name with `=` is also a compile error.
- Bindings are dynamically typed: a binding can hold any value kind, and
  reassignment can store a different kind if needed.

---

## 3. Operators and strictness

Mini never silently coerces between numbers, text, and booleans:

- **Numbers:** `+` and `-` are built-in operators (`a + b`, `a - b`, `-1`). For
  multiplication, division, modulo, powers, and formatting, import
  `core/number` (`number_mul`, `number_div`, `number_mod`, `number_to_text`,
  `number_from_text`).
- **Text concatenation:** `+` joins two text values (`"a" + "b"`). Mixing text
  and a number with `+` is rejected — convert explicitly with
  `number_to_text(n)`.
- **Ordering:** `<`, `<=`, `>`, `>=` compare numbers.
- **Equality:** `==` and `!=` compare scalar values of the same kind (number,
  text, or boolean).
- **Booleans:** `!`, `&&`, and `||` require boolean operands (`&&` and `||`
  short-circuit).

```mini
import "core/number";
import "util/io";

width := 6;
height := 7;
area := number_mul(width, height);
io_write_line("area = " + number_to_text(area));
```

---

## 4. Conditionals and loops

Conditions in `if` and `while` **must be booleans** (numbers and strings are
never truthy or falsy), and braces `{ ... }` are always required:

```mini
import "core/number";
import "util/io";

fn classify(n) {
    if n < 0 {
        return "negative";
    } else if n == 0 {
        return "zero";
    } else {
        return "positive";
    }
}

i := -1;
while i <= 1 {
    io_write_line(number_to_text(i) + ": " + classify(i));
    i = i + 1;
}
```

---

## 5. Functions and pass-by-sharing

Declare named functions at the top level with `fn`:

```mini
import "util/io";

fn greet(who, punctuation) {
    return "Hi, " + who + punctuation;
}

io_write_line(greet("Ada", "!"));
```

Key function rules:
- **Implicit return:** Falling off the end of a function returns `0`.
- **Omitted / extra arguments:** Missing arguments default to `0`; extra
  arguments are still accessible via `fn_args()`, which returns a list of every
  argument supplied to the current call (or CLI arguments at program top level).
- **Pass-by-sharing:** Rebinding a parameter inside a function never changes
  the caller's variable, while mutating a list or map passed into a function
  *is* visible to the caller (see [parameter passing](parameter-passing.md)).

```mini
import "core/list";
import "util/io";

fn append_tag(items, tag) {
    list_push_back(items, tag);
    items = list_new(); // only rebinds the local parameter
    return 0;
}

tags := list_of("fast", "small");
append_tag(tags, "portable");
io_write_line(list_join(", ", tags));
```

---

## 6. Working with text, lists, maps, and JSON

Because mini has no `null`, out-of-range reads and missing keys return safe
default values (`""` for `text_get`, `0` for `list_get` and `map_get`). Always
check `map_has(m, key)` when you need to distinguish a missing key from a
stored `0`.

### Text (`core/text`)

```mini
import "core/list";
import "core/number";
import "core/text";
import "util/io";

csv := "alpha,beta,gamma";
parts := text_split(csv, ",");
io_write_line("count: " + number_to_text(list_length(parts)));
io_write_line("first: " + list_get(parts, 0));
io_write_line("slice: " + text_slice(csv, 0, 5));
```

### Lists (`core/list` and `util/list`)

Lists support dynamic growth, stack/queue operations (`list_push_back`,
`list_pop_back`, `list_push_front`, `list_pop_front`), negative indexing
(`list_get(xs, -1)`), shallow copies (`list_copy`), and sorting (`list_sorted`
for numbers, `list_sorted_text` in `util/list` for text):

```mini
import "core/list";
import "util/list";
import "util/io";

names := list_of("zeta", "alpha", "mu");
ordered := list_sorted_text(names);
io_write_line(list_join(" < ", ordered));
```

### Maps (`core/map`) and JSON (`core/json`)

Maps use text keys and serialize deterministically with sorted keys via
`json_text`:

```mini
import "core/json";
import "core/map";
import "util/io";

cfg := map_of("name", "mini", "backends", 3);
map_set(cfg, "self_hosted", true);
io_write_line(json_text(cfg));
```

---

## 7. Modules, imports, and `///` doc comments

Split larger programs across files using `import`:

- **Standard library imports:** `import "core/list";`, `import "util/path";`,
  `import "extra/canvas";`
- **Relative imports:** `import "./helpers";` (resolves `./helpers.mini`)
- **Project / package imports:** Configure `"libs"` and `"packages"` in
  `mini.json` (or pass `--pkg NAME=DIR`).

Document modules and declarations with `///` comments:

```mini
/// Small math helpers for the demo app.

import "core/number";
import "util/io";

/// Return the square of n.
fn square(n) {
    return number_mul(n, n);
}

io_write_line(square(9));
```

Run `mini doc path/to/helpers.mini` to extract deterministic documentation from
your `///` comments, and open the file in an editor connected to `mini lsp` to
see live hover docs and cross-file go-to-definition.

---

## 8. Putting it together: a mini word counter

```mini
import "core/list";
import "core/map";
import "core/number";
import "core/text";
import "util/list";
import "util/io";

/// Count space-separated words and return a map of word -> count.
fn count_words(line) {
    counts := map_new();
    words := text_split(line, " ");
    i := 0;
    while i < list_length(words) {
        w := list_get(words, i);
        if w != "" {
            prev := 0;
            if map_has(counts, w) {
                prev = map_get(counts, w);
            }
            map_set(counts, w, prev + 1);
        }
        i = i + 1;
    }
    return counts;
}

counts := count_words("mini runs on js c and mini vm");
keys := list_sorted_text(map_keys(counts));
k := 0;
while k < list_length(keys) {
    word := list_get(keys, k);
    io_write_line(word + ": " + number_to_text(map_get(counts, word)));
    k = k + 1;
}
```

---

## Where to go next

- Read the [How-to cookbook](how-to.md) for standalone `mini.json` projects,
  native C11 executables, zero-Node CLI bundles, and `libminivm` C embedding.
- Explore the full [language specification](language.md) and standard library
  reference (`mini doc` or [common functions](functions.md)).
- Browse runnable [samples](../samples/README.md) (including Canvas & Audio
  games).
