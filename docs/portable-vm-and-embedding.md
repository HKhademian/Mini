# Portable VM, Freestanding MiniRT, and Embedding Guide

Mini programs can be deployed as standalone ahead-of-time (AOT) native C11 executables, embedded as freestanding C11 libraries (`--target c --library`), or executed dynamically as portable scripts via three self-hosted interpreter tiers built on **MiniRT** and **MiniVM**.

---

## 1. Runtime Layering: Layer 1, MiniRT (Layer 2), and MiniSTD (Layer 3)

Generated C11 code ([`libs/compiler/emit-c.mini`](../libs/compiler/emit-c.mini) and [`libs/compiler/emit-c/freestanding.mini`](../libs/compiler/emit-c/freestanding.mini)) is strictly partitioned into three layers:

### Layer 1 — Platform Edge (5 Host Hooks)
When compiled with `-ffreestanding -DMINI_FREESTANDING`, generated C11 includes **zero `libc` headers** (only freestanding ISO C11 `<stddef.h>`, `<stdint.h>`, `<limits.h>`, `<float.h>`) and requires the host to provide only five C symbols:

```c
int64_t mini_host_write(int fd, const unsigned char *ptr, size_t len);
int64_t mini_host_read(int fd, unsigned char *ptr, size_t cap);
void    mini_host_exit(int code);
int64_t mini_host_clock_ms(void);
void   *mini_host_mem_grow(size_t bytes);
```

In hosted builds (without `MINI_FREESTANDING`), default adapters delegate these five hooks to `<stdio.h>`, `<stdlib.h>`, and `<time.h>`, and `MINI_ID(mem*)` delegates directly to `<string.h>` for SIMD/NEON acceleration.

### Layer 2 — Freestanding `MiniRT` (Zero `libc`)
Always available in both hosted and `-ffreestanding -DMINI_FREESTANDING` builds:
- **64-bit word-fast memory & search primitives:** `memcpy`, `memmove`, `memset`, `memcmp`, `strlen`, SWAR `memchr`, and `memmem`.
- **Freelist allocator with zero-leak arena reset:** `MINI_ID(alloc)`, `MINI_ID(calloc)`, `MINI_ID(realloc)`, `MINI_ID(free)`, and public `void MINI_ID(arena_reset)(void)` to reclaim every block allocated across an invocation so repeated calls inside a game loop or server handler execute with zero heap growth.
- **Compile-time deduplicated static string literal pool (`MINI_ID(str_pool)`):** Every string literal is interned once at compile time with precomputed `{ offset, length, scalars, ascii }` metadata — zero runtime string copies for literals.
- **Single-pass 64-bit SWAR UTF-8 scanner & per-context cursor cache:** `MINI_ID(value_text)` validates ASCII at 8 bytes/iteration; `MINI_ID(text_scalar_offset)` uses a per-`context` 16-entry + MRU cache so sequential indexing on non-ASCII documents runs in $O(1)$ per character.
- **Pure-C11 math & formatting (zero `<math.h>` / `snprintf` / `strtod`):** `number_add/sub/mul/div/mod/min/max/floor/pow/to_text/from_text` using exact safe-integer decimal formatting (`i64_to_str` / `str_to_i64`).
- **Core collections, I/O, hashing, and timing:** `list_*`, `map_*` (with freestanding iterative heapsort for deterministic JSON key order), `text_*` (including native `text_find`, `text_find_from`, `text_split`), `value_*`, `json_*`, `io_write/read_*`, `hash_sha256`, `time_millis`, `process_exit`, `process_panic`.

### Layer 3 — Hosted `MiniSTD` (`#if !defined(MINI_FREESTANDING)`)
POSIX/OS-backed modules excluded automatically when `MINI_FREESTANDING` is defined:
- `core/file` (`file_read`, `file_write`, `file_read_bytes`, `file_write_bytes`)
- `core/path` (`directory_*`, `path_copy`, `path_remove`, `path_temp_directory`, etc.)
- `core/process` hosted extensions (`process_spawn`, `process_env`, `process_script_path`, `process_exec_path`)

---

## 2. Building a Freestanding C11 Library (`--library`)

Compile any `MiniRT`-only Mini program (including `tools/minivm.mini` or a game script) into an embeddable `.c` + `.h` pair with no `main()` function:

```text
# Emit demo.c and demo.h (exports mini_run_program + mini_arena_reset)
./bin/mini compile --target c --library demo.mini demo.c

# Compile strictly freestanding with zero libc headers
cc -std=c11 -O3 -Wall -Wextra -Werror -ffreestanding -DMINI_FREESTANDING -c demo.c -o demo.o

# Link against your host C/C++ application providing the 5 mini_host_* hooks
cc -std=c11 -O3 demo.o host.c -o my-app
```

Minimal host integration (`host.c`):

```c
#include <stddef.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#define MINI_FREESTANDING 1
#include "demo.h"

int64_t mini_host_write(int fd, const unsigned char *ptr, size_t len) {
    return (int64_t)fwrite(ptr, 1, len, fd == 2 ? stderr : stdout);
}
int64_t mini_host_read(int fd, unsigned char *ptr, size_t cap) {
    (void)fd;
    return (int64_t)fread(ptr, 1, cap, stdin);
}
void mini_host_exit(int code) { exit(code); }
int64_t mini_host_clock_ms(void) { return 0; }
void *mini_host_mem_grow(size_t bytes) { return malloc(bytes ? bytes : 1); }

int main(int argc, char **argv) {
    int status = mini_run_program(argc, argv);
    mini_arena_reset(); /* Reclaim all MiniRT allocations for the next run/frame */
    return status;
}
```

Customize the C symbol prefix to embed multiple independent Mini modules in the same binary by compiling with `-DMINI_ID(name)=myscript_##name`.

---

## 3. Portable 3-Tier Execution (`MiniEval`, `MiniIR Runner`, `MiniVM`)

Instead of AOT-compiling every script to C11, Mini ships three self-hosted portable runners implemented in Mini itself — all verified for 5-way differential parity (`emit-js == AOT C11 == Tier 1 == Tier 2 == Tier 3`) in [`test/tiers.test.ts`](../test/tiers.test.ts):

| Tier | Entry Point | Input | Freestanding `--library`? | Typical Native Binary (`-O3`) | Ideal Use Case |
|---|---|---|---|---:|---|
| **Tier 3 — `MiniVM`** | [`tools/minivm.mini`](../tools/minivm.mini) | Precompiled `.mico` bytecode (stdin) | **Yes** (`MiniRT`-only) | **~210 KB** | Embedded scripting, Lua-like game logic, mods, plugins, WASM/MCU targets |
| **Tier 2 — `MiniIR Runner`** | [`tools/mini-ir-run.mini`](../tools/mini-ir-run.mini) | Serialized `.mir.json` (stdin) | **Yes** (`MiniRT`-only) | **~227 KB** | Cross-version IR execution, inspector pipelines, hybrid AOT/VM tooling |
| **Tier 1 — `MiniEval`** | [`tools/mini-eval.mini`](../tools/mini-eval.mini) | Raw `.mini` source file + imports | Hosted (`core/file`) | **~546 KB** | Live source evaluation, REPLs, rapid scripting without C toolchain |

### Running Each Tier

```text
# Build Tier 3 MiniVM once as a native C11 binary
./bin/mini compile --target c tools/minivm.mini /tmp/minivm.c
cc -std=c11 -O3 /tmp/minivm.c -o /tmp/minivm

# Precompile a Mini script into a tiny portable .mico payload (224 B for fibonacci)
./bin/mini compile --dump-code --binary /tmp/fib.mico samples/programs/fibonacci.mini

# Execute the portable .mico payload on MiniVM (passing script arguments after binary)
/tmp/minivm < /tmp/fib.mico

# Or execute MiniIR JSON via Tier 2
./bin/mini compile --target c tools/mini-ir-run.mini /tmp/mini-ir-run.c
cc -std=c11 -O3 /tmp/mini-ir-run.c -o /tmp/mini-ir-run
./bin/mini compile --dump-ir --json samples/programs/fibonacci.mini | /tmp/mini-ir-run
```

---

## 4. Embedding MiniVM as a Lua-Like Game Logic Companion

Because [`libs/compiler/vm.mini`](../libs/compiler/vm.mini) depends strictly on `MiniRT` and compiles cleanly to a freestanding C11 `--library`, a game engine or native host can use Mini as a deterministic, sandboxed scripting companion:

1. **Link `minivm.o` once into the engine:** Provide the 5 Layer-1 hooks (`mini_host_write` routed to the engine console/logger, `mini_host_clock_ms` routed to frame/engine time, `mini_host_mem_grow` backed by a fixed game scratch slab, etc.) and register any game-specific `#intrinsic` host functions (e.g., `canvas_*`, `audio_*`, `entity_*`, `input_*`).
2. **Ship precompiled `.mico` bytecode assets (not the compiler):** Author game scripts in `.mini` (locally or in the online [Playground](website-and-linkage.md#4-online-playground)), inspect their MiniIR and MiniCode live, and export compact `.mico` bytecode blobs as game assets or mods.
3. **Zero-leak frame execution:** Call `mini_arena_reset()` between reloads or stateless script invocations so memory remains strictly bounded with zero garbage-collection pauses.
4. **Cross-platform determinism:** Safe-integer arithmetic, canonical UTF-8 scalar indexing, deterministic map key ordering, and identical semantics across browser JS, native AOT C11, and freestanding MiniVM ensure game logic behaves identically across web previews, desktop builds, and embedded hosts.
