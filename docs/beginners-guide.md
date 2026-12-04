# Beginner's guide to mini

Welcome to mini! This hands-on tutorial walks through the entire language from
first principles. Every code example below is valid mini you can copy into a
`.mini` file and run with `mini run` — or click **Run** directly on the
documentation website.

---

## 1. Your first program

Mini files end in `.mini`. Bind the modules you need at the top of the file as
compile-time local aliases (`io := import "core/io";`), call members with `.`,
and terminate statements with `;`:

```mini
io := import "core/io";

io.write_line("Hello, mini!");
```

`core/io` provides `io.write_line(...)`, `io.write(...)`, `io.write_error(...)`,
and standard input readers (`io.read_line`, `io.read_all`, `io.read_bytes`).

---

## 2. Values and bindings

Mini has five runtime value kinds and **no `null` or `undefined`**:

| Kind | Examples |
|---|---|
| Number | `0`, `42`, `-7` (safe integers / IEEE-754 numbers) |
| Text | `"hello"`, `"line1\nline2"` (Unicode scalar strings) |
| Boolean | `true`, `false` |
| List | `list.of(1, 2, 3)` |
| Map | `map.of("host", "localhost", "port", 8080)` |

Use `:=` to **declare** a new binding and `=` to **reassign** an existing one:

```mini
io := import "core/io";

name := "mini";
count := 1;
count = count + 2;

io.write_line(name);
io.write_line(count);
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
  `core/number` (`number.mul`, `number.div`, `number.mod`, `number.to_text`,
  `number.from_text`).
- **Text concatenation:** `+` joins two text values (`"a" + "b"`). Mixing text
  and a number with `+` is rejected — convert explicitly with
  `number.to_text(n)`.
- **Ordering:** `<`, `<=`, `>`, `>=` compare numbers.
- **Equality:** `==` and `!=` compare scalar values of the same kind (number,
  text, or boolean).
- **Booleans:** `!`, `&&`, and `||` require boolean operands (`&&` and `||`
  short-circuit).

```mini
io := import "core/io";
number := import "core/number";

width := 6;
height := 7;
area := number.mul(width, height);
io.write_line("area = " + number.to_text(area));
```

---

## 4. Conditionals and loops

Conditions in `if` and `while` **must be booleans** (numbers and strings are
never truthy or falsy), and braces `{ ... }` are always required:

```mini
io := import "core/io";
number := import "core/number";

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
    io.write_line(number.to_text(i) + ": " + classify(i));
    i = i + 1;
}
```

---

## 5. Functions and pass-by-sharing

Declare named functions at the top level with `fn`:

```mini
io := import "core/io";

fn greet(who, punctuation) {
    return "Hi, " + who + punctuation;
}

io.write_line(greet("Ada", "!"));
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
io := import "core/io";
list := import "core/list";

fn append_tag(items, tag) {
    list.push_back(items, tag);
    items = list.new(); // only rebinds the local parameter
    return 0;
}

tags := list.of("fast", "small");
append_tag(tags, "portable");
io.write_line(list.join(", ", tags));
```

---

## 6. Working with text, lists, maps, and JSON

Because mini has no `null`, out-of-range reads and missing keys return safe
default values (`""` for `text.get`, `0` for `list.get` and `map.get`). Always
check `map.has(m, key)` when you need to distinguish a missing key from a
stored `0`.

### Text (`core/text`)

```mini
io := import "core/io";
list := import "core/list";
number := import "core/number";
text := import "core/text";

csv := "alpha,beta,gamma";
parts := text.split(csv, ",");
io.write_line("count: " + number.to_text(list.length(parts)));
io.write_line("first: " + list.get(parts, 0));
io.write_line("slice: " + text.slice(csv, 0, 5));
```

### Lists (`core/list`)

Lists support dynamic growth, stack/queue operations (`list.push_back`,
`list.pop_back`, `list.push_front`, `list.pop_front`), negative indexing
(`list.get(xs, -1)`), shallow copies (`list.copy`), and sorting (`list.sorted`
for numbers, `list.sorted_text` for text):

```mini
io := import "core/io";
list := import "core/list";

names := list.of("zeta", "alpha", "mu");
ordered := list.sorted_text(names);
io.write_line(list.join(" < ", ordered));
```

### Maps (`core/map`) and JSON (`core/json`)

Maps use text keys and serialize deterministically with sorted keys via
`json.text`:

```mini
io := import "core/io";
json := import "core/json";
map := import "core/map";

cfg := map.of("name", "mini", "backends", 3);
map.set(cfg, "self_hosted", true);
io.write_line(json.text(cfg));
```

---

## 7. Modules, imports, and `///` doc comments

Split larger programs across files using local compile-time `import` aliases:

- **Standard library imports:** `list := import "core/list";`,
  `path := import "core/path";`, `canvas := import "extra/canvas";`
- **Relative imports:** `helpers := import "./helpers";` (resolves `./helpers.mini`)
- **Project / package imports:** Configure `"libs"` and `"packages"` in
  `mini.json` (or pass `--pkg NAME=DIR`).

Import aliases exist only at compile time — they are never runtime values, and
imports are never transitive. Document modules and declarations with `///` comments:

```mini
/// Small math helpers for the demo app.

io := import "core/io";
number := import "core/number";

/// Return the square of n.
fn square(n) {
    return number.mul(n, n);
}

io.write_line(square(9));
```

Run `mini doc path/to/helpers.mini` to extract deterministic documentation from
your `///` comments, and open the file in an editor connected to `mini lsp` to
see live hover docs, `alias.` completion, and cross-file go-to-definition.

---

## 8. Putting it together: a mini word counter

```mini
io := import "core/io";
list := import "core/list";
map := import "core/map";
number := import "core/number";
text := import "core/text";

/// Count space-separated words and return a map of word -> count.
fn count_words(line) {
    counts := map.new();
    words := text.split(line, " ");
    i := 0;
    while i < list.length(words) {
        w := list.get(words, i);
        if w != "" {
            prev := 0;
            if map.has(counts, w) {
                prev = map.get(counts, w);
            }
            map.set(counts, w, prev + 1);
        }
        i = i + 1;
    }
    return counts;
}

counts := count_words("mini runs on js c and mini vm");
keys := list.sorted_text(map.keys(counts));
k := 0;
while k < list.length(keys) {
    word := list.get(keys, k);
    io.write_line(word + ": " + number.to_text(map.get(counts, word)));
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
