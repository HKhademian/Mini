# How-to cookbook

Practical, task-oriented recipes for building projects, compiling native C11
binaries, embedding `MiniVM`, debugging bytecode, and extending mini.

---

## 1. Create and organize a standalone `mini.json` project

Scaffold a project anywhere outside the mini repository:

```text
mini new myapp
cd myapp
```

Edit `mini.json` to add local library roots or named packages:

```json
{
  "name": "myapp",
  "entry": "src/main.mini",
  "libs": ["src/lib"],
  "packages": {
    "shared": "../shared-mini"
  },
  "target": "js"
}
```

Now every CLI command discovers `mini.json` automatically:

```text
mini check              # check entry + all imports
mini test               # run test/*.test.mini
mini run                # run entry in-process on MiniVM
mini fmt --write src/main.mini
mini compile --target c # compile entry to src/main.mini.c + .h
```

For ad-hoc single files without a manifest, pass flags directly:

```text
mini run --stdlib /path/to/mini/libs --pkg util=/path/to/pkg script.mini arg1
```

---

## 2. Run scripts with instruction budgets (`--gas`) and portable tiers

`mini run` executes `.mini` source directly on `MiniVM` (Tier 1) and supports
deterministic instruction budgets (`--gas N`, exiting with status `124` when
exceeded):

```text
# Tier 1: run source directly with a 50,000-instruction budget
mini run --gas 50000 script.mini arg1

# Tier 2: serialize MiniIR JSON and run on freestanding mini-run-ir
mini compile --dump-ir --json script.mini | mini run --ir --gas 50000

# Tier 3: precompile compact .mico v2 bytecode and run on freestanding mini-run-vm
mini compile --dump-code --binary script.mico script.mini
mini run --vm --gas 50000 < script.mico
```

Strip debug line tables for minimal production `.mico` assets:

```text
mini compile --dump-code --binary --strip-debug script.mico script.mini
```

---

## 3. Compile a standalone native C11 executable

Emit C11 source and header with `--target c`, then compile with any C11
compiler (`cc`, `clang`, `gcc`):

```text
mini compile --target c samples/programs/fibonacci.mini /tmp/fib.c
cc -std=c11 -O3 -Wall -Wextra -Werror /tmp/fib.c -o /tmp/fib
/tmp/fib
```

Minimal programs compile with demand-filtered `MiniRT` (~52 KB native binary)
and run ~12× faster than Node V8.

---

## 4. Build a zero-Node native CLI bundle

Compile mini's entire developer toolchain (`mini`, `compile`, `mini-run`,
`mini-run-ir`, `mini-run-vm`, `check-source`, `format`, `repl`, `new`, `doc`,
`help`, `mini-lang-server`) plus `libs/`, `docs/`, and `config/versions.json`
into a self-contained directory that needs **zero Node.js**:

```text
./bin/mini build --native --out dist/native

# Verify with node absent from PATH
PATH=/usr/bin:/bin ./dist/native/bin/mini --version
PATH=/usr/bin:/bin ./dist/native/bin/mini doc list_join
PATH=/usr/bin:/bin ./dist/native/bin/mini help compile
```

You can move or copy `dist/native` anywhere on disk — stdlib discovery resolves
`<exec_dir>/../libs` automatically via `process_exec_path()`.

---

## 5. Embed multi-instance `libminivm` in a C/C++ game loop

Mini's embeddable C11 VM has **zero `libc` dependencies** and **zero mutable
file-scope globals** under `-ffreestanding -DMINI_FREESTANDING -DMINI_MULTI_INSTANCE`,
so you can run arbitrarily many isolated `mini_vm` instances side by side.

### Step 1: Compile `embed/libminivm.mini` once into `libminivm.o`

```text
./bin/mini compile --target c --library \
  --export-fn vm_api_load \
  --export-fn vm_api_call \
  --export-fn vm_api_step \
  --export-fn vm_api_snapshot \
  embed/libminivm.mini libminivm.c

cc -std=c11 -O3 -Wall -Wextra -Werror \
  -ffreestanding -DMINI_FREESTANDING -DMINI_MULTI_INSTANCE \
  -c libminivm.c -o libminivm.o
```

### Step 2: Precompile your game script to `.mico`

```mini
host := import "core/host";
list := import "core/list";

score := 0;

fn on_update(dt) {
    host.ext_call("host_move", list.of(dt, 0));
    score = score + 1;
    return score;
}
```

```text
./bin/mini compile --dump-code --binary script.mico script.mini
```

### Step 3: Drive multiple VMs from C via `embed/minivm.h`

```c
#define MINI_FREESTANDING 1
#define MINI_MULTI_INSTANCE 1
#include "libminivm.h"
#include "embed/minivm.h"

mini_vm vm_a, vm_b;
mini_vm_init(&vm_a, &cfg_a);
mini_vm_init(&vm_b, &cfg_b);

mini_vm_register(&vm_a, "host_move", my_move_cb, &entity_a);
mini_vm_register(&vm_b, "host_move", my_move_cb, &entity_b);

mini_vm_load_mico(&vm_a, script_bytes, script_len);
mini_vm_load_mico(&vm_b, script_bytes, script_len);

mini_vm_value dt = mini_vm_num(16), out = mini_vm_num(0);
mini_vm_status st = mini_vm_call(&vm_a, "on_update", 1, &dt, &out, 10000);
if (st == MINI_VM_OUT_OF_GAS) {
    st = mini_vm_step(&vm_a, 10000, &out);
}

mini_vm_destroy(&vm_a);   /* vm_b keeps running unaffected */
mini_vm_reset(&vm_b);     /* reclaim arena with zero additional mem_grow */
```

See [portable VM and C11 embedding](portable-vm-and-embedding.md) and
[`test/embed.test.ts`](../test/embed.test.ts) for the complete working C host.

---

## 6. Debug with `mini repl`, IR/bytecode dumps, and Playground breakpoints

- **Inspect every compiler stage from the CLI:**
  ```text
  mini compile --dump-tokens script.mini
  mini compile --dump-ast script.mini
  mini compile --dump-ir=pre-opt script.mini
  mini compile --dump-ir script.mini            # post-opt MiniIR
  mini compile --dump-code script.mini          # MiniCode v2 + superinstructions
  mini compile --dump-code --no-fuse script.mini
  ```
- **Interactive REPL inspection:**
  Start `mini repl --gas 10000`, enter expressions or functions, and type `:ir`
  or `:code` to see the exact lowered IR or MiniCode v2 disassembly.
- **Visual breakpoint stepping in the Playground:**
  Open the **Inspect → MiniCode** tab in the browser Playground, click any
  instruction row to toggle a breakpoint, press **Run** or **Step**, watch the
  active `.mini` source line highlight in sync, and click **Download `.mico`**
  to export the compiled bytecode asset.

---

## 7. Set up VS Code and `mini lsp` (`mini-lang-server`)

Mini ships an LSP 3.17 language server (`mini lsp` / `bin/mini-lang-server`)
with cross-file hover, go-to-definition, `import "..."` jump-to-file,
`documentSymbol`, `references`, live unsaved cross-buffer VFS, and canonical
formatting.

See [`editors/vscode/README.md`](../editors/vscode/README.md) for installing
the VS Code extension, or point any LSP-capable editor (Neovim, Helix, Zed,
Emacs) at `bin/mini-lang-server` (or `<native-bundle>/bin/mini-lang-server`)
over stdio.

---

## 8. Extend mini without breaking self-hosting

When adding a language feature, stdlib helper, or `#intrinsic`:

1. Read [evolving-language.md](evolving-language.md) and
   [compiler.md](compiler.md) to plan a small, atomic increment.
2. Add focused tests under `cases/` or `test/`.
3. Update the compiler modules in `libs/mini/compiler/` (preserving parity across
   JS, C11, and `MiniVM`).
4. Rebuild and verify both JS and C11 fixed points:
   ```text
   ./bin/bootstrap
   ./bin/mini check
   ./bin/mini test --unit
   ./bin/mini test
   node tools/dev/c-bootstrap.ts --fast
   ```
