# Getting started

This guide takes you from zero to running, testing, formatting, and compiling
mini programs in five minutes.

---

## 1. Install mini

You can run mini from a git checkout (Node.js 22.18.0 or newer; zero `npm`
packages required) or from a release archive.

### Option A: From a git checkout

```text
git clone <repository-url>
cd Mini
./bin/bootstrap
./bin/mini --version
```

### Option B: From a release archive

Download `minilang-TAG.tar.gz` and `SHA256SUMS` from a release, verify the
checksums, and extract into an empty directory:

```text
sha256sum -c SHA256SUMS       # Linux
shasum -a 256 -c SHA256SUMS   # macOS

mkdir mini && tar -xzf minilang-TAG.tar.gz -C mini
cd mini
./bin/mini --version
./bin/mini check --docs
```

`check --docs` validates versions, documentation, `mini://` links, cases, and
the bootstrap fixed point without installing any npm packages.

### Option C: Zero-Node native C11 CLI bundle

If you have a C11 compiler (`cc`, `clang`, or `gcc`), you can compile mini's
developer toolchain into a relocatable native bundle that requires **no
Node.js at runtime**:

```text
./bin/mini build --native --out dist/native
./dist/native/bin/mini --version
```

Put `dist/native/bin` (or `Mini/bin`) on your `PATH` so you can run `mini` from
any folder.

---

## 2. Run a single file (no manifest required)

Create `hello.mini`:

```mini
io := import "core/io";

/// Return a greeting line.
fn greeting(name) {
    return "hello, " + name + "\n";
}

io.write(greeting("mini"));
```

Check, format, and run it:

```text
mini check hello.mini
mini fmt --write hello.mini
mini run hello.mini
```

Output:

```text
hello, mini
```

`mini run` compiles and executes `hello.mini` in-process on `MiniVM` (with full
file, path, and process support) and accepts an optional instruction budget
(`mini run --gas 50000 hello.mini`).

---

## 3. Create a standalone project (`mini new`)

For multi-file projects anywhere on disk, scaffold a `mini.json` workspace:

```text
mini new demo
cd demo
mini check
mini test
mini run
```

`mini new demo` creates:

```text
demo/
  mini.json           # project manifest (entry, libs, packages, target)
  src/main.mini       # entry point
  test/main.test.mini # runnable project test
```

---

## 4. Explore interactively (`mini repl`, `mini doc`, `mini help`)

- **Interactive bytecode REPL:**
  ```text
  mini repl
  ```
  Define bindings and functions across lines, or use `:ir`, `:code`, `:gas N`,
  `:reset`, and `:quit`.
- **Browse standard library reference docs:**
  ```text
  mini doc                  # list core, util, and extra modules
  mini doc core/list        # show module doc and every declaration
  mini doc list.join        # look up one symbol's signature and doc block
  ```
- **Offline topic help:**
  ```text
  mini help                 # list commands and docs/*.md guides
  mini help compile         # CLI command help
  mini help beginners-guide # doc guide overview and sections
  ```

---

## 5. Compile to JavaScript, C11, or `.mico` bytecode

```text
# Readable JavaScript ES module
mini compile hello.mini
node hello.mini.js

# Standalone native C11 executable
mini compile --target c hello.mini hello.c
cc -std=c11 -O3 hello.c -o hello
./hello

# Compact portable .mico bytecode executed on Tier 3 mini-run-vm
mini compile --dump-code --binary hello.mico hello.mini
mini run --vm < hello.mico
```

---

## Next steps

- Follow the [Beginner's guide](beginners-guide.md) to learn mini's syntax,
  data structures, modules, and error rules step by step.
- Browse task recipes in the [How-to cookbook](how-to.md) (multi-file
  projects, native C11 builds, multi-instance `libminivm` C embedding, LSP).
- Explore [samples](../samples/README.md) or try mini in the browser Playground.
- To contribute to mini itself, install locked dev dependencies and run the
  repository suite:

  ```text
  npm ci
  ./bin/bootstrap
  ./bin/mini check
  ./bin/mini test
  ```

See [contributing](../CONTRIBUTING.md), [tooling](tooling.md), and
[releases](releases.md).
