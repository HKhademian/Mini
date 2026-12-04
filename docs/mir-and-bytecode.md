# MiniIR and MiniCode Bytecode Reference

Mini compiles validated source programs through a single structured intermediate representation (**MiniIR**) that feeds every execution backend: JavaScript ([`libs/mini/compiler/emit-js.mini`](../libs/mini/compiler/emit-js.mini)), C11 ([`libs/mini/compiler/emit-c.mini`](../libs/mini/compiler/emit-c.mini)), and portable stack bytecode (**MiniCode**, [`libs/mini/vm/bytecode.mini`](../libs/mini/vm/bytecode.mini)).

```text
Source (.mini)
  -> MiniLex -> MiniAST -> MiniModules (Multi-Root + Early-Cutoff Cache) -> MiniCheck
  -> lower.mini (Selective Structured ANF) -> MiniIR (0.1.0-alpha.1)
  -> opt.mini (Constant Folding + Dead Branch/Post-Return DCE + Single-Use Temp Folding)
       +-> emit-js.mini  -> ES module (.js)
       +-> emit-c.mini   -> C11 executable or freestanding --library (.c / .h)
       +-> bytecode.mini -> MiniCode (MICO v2 .mico) -> vm.mini (MiniVM: gas + step + superinstructions)
```

---

## 1. MiniIR (`0.1.0-alpha.1`)

Implemented in [`libs/mini/compiler/mir.mini`](../libs/mini/compiler/mir.mini) and lowered in [`libs/mini/compiler/lower.mini`](../libs/mini/compiler/lower.mini).

### 1.1 Design Goals
- **Strictly structured control flow:** Only `if` (`MIR_IF`) and `while` (`MIR_WHILE`) — no flat basic-block CFG and no `goto` instructions. Both JavaScript and C11 emit directly from the tree without reconstructing loops.
- **Selective Structured ANF:** Pure expressions stay inline; only short-circuit `&&`/`||` conditions, `while` condition preludes, and side-effecting subexpressions with ordering hazards are lifted into temporary local slots.
- **Explicit host/intrinsic boundary:** Calls are resolved to either user-defined Mini functions or `#intrinsic` host functions (`is_host: true`) using the active target's override table (`emit_js_host_overrides` or `emit_c_host_overrides`), with `--reference` mode disabling soft intrinsic overrides so pure-Mini fallbacks execute verbatim.
- **Reachability pruning & hook preservation:** Dead library functions are pruned during lowering while preserving all entry-point module initializers, `app_run`, and Play host hooks (`canvas_on_init`, `canvas_on_update`, `canvas_on_key_down`, `canvas_on_key_up`, `canvas_on_pointer_move`, `canvas_on_pointer_down`, `canvas_on_pointer_up`, `canvas_get_width`, `canvas_get_height`, `canvas_get_title`, `canvas_get_pixels`, `audio_tone_drain`).

### 1.2 Program Shape

A MiniIR program map has the following top-level fields:

| Field | Type | Description |
|---|---|---|
| `mir_schema_version` | text | Schema version string (`"0.1.0-alpha.1"`). |
| `has_shebang` | boolean | Whether the entry module started with `#!...`. |
| `globals` | list | Ordered global slot descriptors (`{ id, name, needs_init_guard }`). |
| `host_calls` | list | Distinct host intrinsics referenced (`{ name, arity }`). |
| `functions` | list | Lowered functions (`{ name, is_init, params, param_count, local_count, body }`). |
| `init_order` | list | Topological postorder list of module initializer names (`$file_init_0`, ...). |

### 1.3 Statement Opcodes

| Opcode | Constant | Fields | Semantics |
|---|---|---|---|
| `decl_local` | `MIR_DECL_LOCAL` | `slot`, `name`, `init` | Declare and initialize a local slot. |
| `set_local` | `MIR_SET_LOCAL` | `slot`, `value` | Assign to an existing local slot. |
| `set_global` | `MIR_SET_GLOBAL` | `global_id`, `value` | Assign to a module-global slot (marking it initialized if guarded). |
| `expr` | `MIR_EXPR` | `expr` | Evaluate an expression and discard its result. |
| `if` | `MIR_IF` | `cond`, `cond_hint`, `then_body`, `else_body` | Structured conditional branch (requires boolean `cond`). |
| `while` | `MIR_WHILE` | `cond_prelude`, `cond`, `cond_hint`, `body` | Structured loop: run `cond_prelude` statements before evaluating `cond` on every iteration. |
| `return` | `MIR_RETURN` | `value` | Return `value` from the current function. |

### 1.4 Expression Opcodes

| Opcode | Constant | Fields | Semantics |
|---|---|---|---|
| `const` | `MIR_CONST` | `kind`, `value` | Literal constant (`"number"`, `"boolean"`, `"text"`). |
| `local` | `MIR_LOCAL` | `slot` | Read a local slot (`0..local_count - 1`). |
| `global` | `MIR_GLOBAL` | `global_id`, `check_init` | Read a global slot; fail if `check_init` is `true` and uninitialized. |
| `fn_args` | `MIR_FN_ARGS` | `captures` | Return a fresh list of all arguments passed to the current function (or CLI args at top level). |
| `unary` | `MIR_UNARY` | `operator`, `operand`, `kind_hint` | Boolean negation (`"!"`). |
| `binary` | `MIR_BINARY` | `operator`, `left`, `right`, `left_hint`, `right_hint`, `result_hint` | Strict binary operators (`+`, `-`, `==`, `!=`, `<`, `<=`, `>`, `>=`). Short-circuit `&&` and `||` are already lowered into `MIR_IF` + `MIR_CHECK_BOOL`. |
| `check_bool` | `MIR_CHECK_BOOL` | `expr` | Runtime boolean assertion (panics/throws `"condition must be boolean"` if non-boolean). |
| `call` | `MIR_CALL` | `callee`, `module`, `args`, `is_host` | Direct call to a user function or host intrinsic. |

### 1.5 Semantic MiniIR Optimizer (`opt.mini`), Validation, and CLI Inspection

Implemented in [`libs/mini/compiler/opt.mini`](../libs/mini/compiler/opt.mini), `mir_optimize(mir_prog)` runs a stack-safe, evaluation-order-preserving pass over structured MiniIR before validation and code generation:
- **Constant folding:** Evaluates pure safe-integer arithmetic (`+`, `-`), comparisons (`==`, `!=`, `<`, `<=`, `>`, `>=`), text concatenation (`+`), boolean negation (`!`), and `check_bool` on known boolean constants while preserving faulting non-boolean conditions verbatim.
- **Dead-branch & post-`return` DCE:** Eliminates statically dead `if true` / `if false` branches, `while false` loops (when `cond_prelude` is empty), unreachable statements after `return`, and pure unused expression statements.
- **Single-use `$tN` temp folding:** Inlines pure compiler-generated ANF temporaries (`$t0`, `$t1`, ...) that are read once in the immediately following statement without crossing any intervening side effect.

`mir_optimize` runs by default for `--target c`, `--dump-ir`, `--dump-code`, and `MiniVM`, and is opt-in via `--opt` on `--target js` (keeping default JS output readable and snapshot-stable; pass `--no-opt` on any target to disable).

`mir_validate(mir_prog)` verifies schema version, valid opcodes, slot bounds, global ID bounds, function references, and `init_order` integrity before any backend runs.

```text
# Human-readable MiniIR listing (optimized post-opt by default)
./bin/mini compile --dump-ir samples/programs/fibonacci.mini

# Compare pre-opt vs. post-opt MiniIR
./bin/mini compile --dump-ir=pre-opt samples/programs/fibonacci.mini
./bin/mini compile --dump-ir=post-opt samples/programs/fibonacci.mini

# Machine-readable JSON MiniIR (input to Tier 2 mini-ir-run)
./bin/mini compile --dump-ir --json samples/programs/fibonacci.mini > fib.mir.json

# Pure-Mini reference IR (soft intrinsics lowered as Mini functions)
./bin/mini compile --dump-ir --reference samples/programs/fibonacci.mini
```

---

## 2. MiniCode Bytecode (`MICO` v2)

Implemented in [`libs/mini/vm/bytecode.mini`](../libs/mini/vm/bytecode.mini). MiniCode compiles structured MiniIR into a compact, portable stack-machine bytecode with a deterministic binary encoding, jump-safe peephole superinstructions, optional debug line tables, and a human-readable disassembler.

### 2.1 Instruction Set Architecture (23 Core Opcodes + 5 Peephole Superinstructions)

Every instruction is encoded as an opcode integer followed by 0, 1, 2, or 3 integer operands:

| Code | Mnemonic | Operands | Stack Effect | Semantics |
|---:|---|---|---|---|
| `1` | `PUSH_CONST` | `const_idx` | `-> v` | Push constant `constants[const_idx]`. |
| `2` | `LOAD_LOCAL` | `slot` | `-> v` | Push `locals[slot]`. |
| `3` | `STORE_LOCAL` | `slot` | `v ->` | Pop `v` into `locals[slot]`. |
| `4` | `LOAD_GLOBAL` | `global_id` | `-> v` | Push `globals[global_id]`. |
| `5` | `LOAD_GLOBAL_CHECKED` | `global_id` | `-> v` | Panic if uninitialized, else push `globals[global_id]`. |
| `6` | `STORE_GLOBAL` | `global_id` | `v ->` | Pop `v` into `globals[global_id]` and mark initialized. |
| `7` | `ADD` | — | `a, b -> a + b` | Numeric addition or text concatenation. |
| `8` | `SUB` | — | `a, b -> a - b` | Numeric subtraction. |
| `9` | `EQ` | — | `a, b -> a == b` | Value equality. |
| `10` | `NEQ` | — | `a, b -> a != b` | Value inequality. |
| `11` | `LT` | — | `a, b -> a < b` | Numeric `<`. |
| `12` | `LTE` | — | `a, b -> a <= b` | Numeric `<=`. |
| `13` | `GT` | — | `a, b -> a > b` | Numeric `>`. |
| `14` | `GTE` | — | `a, b -> a >= b` | Numeric `>=`. |
| `15` | `NOT` | — | `a -> !a` | Strict boolean negation. |
| `16` | `CHECK_BOOL` | — | `a -> a` | Panic if `a` is not boolean; leave `a` on stack. |
| `17` | `JUMP` | `pc` | `->` | Unconditional jump to instruction offset `pc`. |
| `18` | `JUMP_IF_FALSE` | `pc` | `cond ->` | Panic if `cond` is not boolean; jump to `pc` if `false`. |
| `19` | `CALL` | `fn_idx`, `argc` | `arg0..argN -> res` | Call Mini function `functions[fn_idx]` with `argc` args (missing params padded with `0`). |
| `20` | `CALL_HOST` | `host_idx`, `argc` | `arg0..argN -> res` | Dispatch `MiniRT` host intrinsic `host_names[host_idx]`. |
| `21` | `FN_ARGS` | — | `-> args_list` | Push a fresh copy of the current frame's argument list. |
| `22` | `RETURN` | — | `v ->` | Return `v` (or `0` if stack empty) from current frame. |
| `23` | `POP` | — | `v ->` | Discard top of stack. |
| `24` | `ADD_ASSIGN_LOCAL` | `slot`, `const_idx` | `->` | Fused `locals[slot] = locals[slot] + constants[const_idx]` (polymorphic number/text `+`, jump-safe). |
| `25` | `ADD_LOCAL_CONST` | `slot`, `const_idx` | `-> v` | Fused push `locals[slot] + constants[const_idx]` (polymorphic number/text `+`). |
| `26` | `LT_LOCAL_CONST_JF` | `slot`, `const_idx`, `pc` | `->` | Fused `if !(locals[slot] < constants[const_idx]) jump pc`. |
| `27` | `LT_LOCAL_LOCAL_JF` | `slot_a`, `slot_b`, `pc` | `->` | Fused `if !(locals[slot_a] < locals[slot_b]) jump pc`. |
| `28` | `CALL_HOST_POP` | `host_idx`, `argc` | `arg0..argN ->` | Fused `CALL_HOST` discarding its return value without pushing onto the operand stack. |

### 2.2 Jump-Safe Peephole Superinstructions

The peephole pass in [`libs/mini/vm/bytecode.mini`](../libs/mini/vm/bytecode.mini) fuses hot loop and host-call sequences (`ADD_ASSIGN_LOCAL`, `ADD_LOCAL_CONST`, `LT_LOCAL_CONST_JF`, `LT_LOCAL_LOCAL_JF`, `CALL_HOST_POP`) while preserving exact Mini semantics:
- **Jump-target safety:** Every `JUMP` / `JUMP_IF_FALSE` target is collected before fusion so no fused sequence ever crosses an interior jump target, and all jump targets and debug line PCs are remapped cleanly after fusion.
- **Polymorphic `+`:** `ADD_ASSIGN_LOCAL` and `ADD_LOCAL_CONST` delegate directly to Mini's own `+` operator so both numeric addition and text concatenation (with full type checks) behave identically to unfused bytecode.
- Pass `--no-fuse` to disable superinstruction fusion for comparison or debugging. On a tight loop (`20,000` iterations on native C11 `minivm`), superinstructions cut runtime from `64.58 ms` to **`35.96 ms` (`1.80×` faster)** while also shrinking `.mico` bytecode size.

### 2.3 Binary Wire Format (`.mico` v2) & Optional Debug Line Tables

MiniCode uses a bitwise-free LEB128 unsigned varint (`number_div(v, 128)` / `number_mod(v, 128)`) and zigzag signed varint encoding so the encoder and decoder run natively in Mini without bitwise language operators:

```text
Header:      "MICO" (bytes 0x4D 0x49 0x43 0x4F)
Version:     uvarint (2; decoder remains backward-compatible with v1)
Flags:       uvarint (bit 0 = has_debug_lines; present in v2+)
Globals:     uvarint (global_count)
Constants:   uvarint (count) + count entries:
               tag 0: number  -> svarint (signed safe integer)
               tag 1: boolean -> 1 byte (0 or 1)
               tag 2: text    -> uvarint(byte_len) + UTF-8 bytes
HostNames:   uvarint (count) + count length-prefixed UTF-8 strings
Functions:   uvarint (count) + count entries:
               name (string) + param_count (uvarint) + local_count (uvarint)
               + code_len (uvarint) + code_len uvarint words
InitOrder:   uvarint (count) + count function indices (uvarint)
Debug (opt): present iff v2 and (flags & 1) != 0:
               per function: file (string) + run_count (uvarint)
               + run_count RLE pairs (pc_delta: uvarint, line_delta: svarint)
```

When debug lines are present, `MiniVM` runtime errors, gas exhaustion diagnostics, and `minivm_snapshot(vm)` automatically include the originating `file` and source `line` number. Pass `--strip-debug` to emit minimal production `.mico` payloads without the debug section (`flags = 0`).

### 2.4 CLI Disassembly and Binary Export

```text
# Human-readable MiniCode v2 disassembly (with source line annotations & superinstructions)
./bin/mini compile --dump-code samples/programs/fibonacci.mini

# Disable superinstruction fusion
./bin/mini compile --dump-code --no-fuse samples/programs/fibonacci.mini

# Precompile to a portable binary .mico v2 payload (with debug line tables)
./bin/mini compile --dump-code --binary fib.mico samples/programs/fibonacci.mini

# Emit minimal production .mico payload with debug tables stripped
./bin/mini compile --dump-code --binary --strip-debug fib.mico samples/programs/fibonacci.mini
```

See [Portable VM and Embedding](portable-vm-and-embedding.md) for executing `.mir.json` and `.mico` payloads across the 3 portable runtime tiers and embedding them into native C/C++/WASM host applications.
