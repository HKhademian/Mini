/* Multi-instance ergonomic C11 embedding facade for MiniVM (zero global state).
 *
 * Usage:
 *   #include "libminivm.h"   // generated via: mini compile --target c --library --export-fn vm_api_load ...
 *   #include "embed/minivm.h"
 *
 * Each `mini_vm` owns an independent `MINI_ID(context)*`, its own per-instance host callbacks,
 * its own userdata pointer, and its own arena. Hosts may instantiate arbitrarily many `mini_vm`
 * objects simultaneously without any shared mutable C global state.
 */
#ifndef MINI_EMBED_MINIVM_H
#define MINI_EMBED_MINIVM_H

#include <stddef.h>
#include <stdint.h>

#ifndef MINI_VM_MAX_CALLBACKS
#define MINI_VM_MAX_CALLBACKS 64
#endif

typedef enum {
    MINI_VM_OK = 0,
    MINI_VM_ERROR = 1,
    MINI_VM_OUT_OF_GAS = 2
} mini_vm_status;

typedef struct mini_vm mini_vm;

typedef int (*mini_vm_callback)(mini_vm *vm, MINI_ID(params) args, MINI_ID(value) *result, void *userdata);

typedef struct {
    const char *name;
    size_t name_len;
    mini_vm_callback fn;
    void *userdata;
} mini_vm_cb_entry;

typedef struct {
    const unsigned char *data;
    size_t len;
    size_t pos;
} mini_vm_mem_reader;

struct mini_vm {
    MINI_ID(context) *ctx;
    MINI_ID(value) handle;
    MINI_ID(host_ops) user_host;
    mini_vm_cb_entry callbacks[MINI_VM_MAX_CALLBACKS];
    size_t callback_count;
    mini_vm_mem_reader *active_reader;
};

static inline size_t mini_vm_cstrlen(const char *s) {
    size_t n = 0;
    if (!s) return 0;
    while (s[n] != '\0') ++n;
    return n;
}

static inline int mini_vm_bytes_eq(const unsigned char *a, const char *b, size_t len) {
    for (size_t i = 0; i < len; ++i) {
        if (a[i] != (unsigned char)b[i]) return 0;
    }
    return 1;
}

static inline int64_t mini_vm_dispatch_write(int fd, const unsigned char *ptr, size_t len, void *ud) {
    mini_vm *vm = (mini_vm *)ud;
    if (vm && vm->user_host.write) {
        return vm->user_host.write(fd, ptr, len, vm->user_host.userdata);
    }
    return (int64_t)len;
}

static inline int64_t mini_vm_dispatch_read(int fd, unsigned char *ptr, size_t cap, void *ud) {
    mini_vm *vm = (mini_vm *)ud;
    if (vm && vm->active_reader) {
        mini_vm_mem_reader *r = vm->active_reader;
        size_t avail = r->len - r->pos;
        if (avail > cap) avail = cap;
        for (size_t i = 0; i < avail; ++i) {
            ptr[i] = r->data[r->pos + i];
        }
        r->pos += avail;
        return (int64_t)avail;
    }
    if (vm && vm->user_host.read) {
        return vm->user_host.read(fd, ptr, cap, vm->user_host.userdata);
    }
    return 0;
}

static inline void mini_vm_dispatch_exit(int code, void *ud) {
    mini_vm *vm = (mini_vm *)ud;
    if (vm && vm->user_host.exit) {
        vm->user_host.exit(code, vm->user_host.userdata);
    }
}

static inline int64_t mini_vm_dispatch_clock(void *ud) {
    mini_vm *vm = (mini_vm *)ud;
    if (vm && vm->user_host.clock_ms) {
        return vm->user_host.clock_ms(vm->user_host.userdata);
    }
    return 0;
}

static inline void *mini_vm_dispatch_mem_grow(size_t bytes, void *ud) {
    mini_vm *vm = (mini_vm *)ud;
    if (vm && vm->user_host.mem_grow) {
        return vm->user_host.mem_grow(bytes, vm->user_host.userdata);
    }
    return NULL;
}

static inline int mini_vm_dispatch_ext(MINI_ID(context) *ctx, const unsigned char *name, size_t name_len,
                                       MINI_ID(params) args, MINI_ID(value) *result, void *ud) {
    (void)ctx;
    mini_vm *vm = (mini_vm *)ud;
    if (!vm) return 1;
    for (size_t i = 0; i < vm->callback_count; ++i) {
        if (vm->callbacks[i].name_len == name_len &&
            mini_vm_bytes_eq(name, vm->callbacks[i].name, name_len)) {
            return vm->callbacks[i].fn(vm, args, result, vm->callbacks[i].userdata);
        }
    }
    if (vm->user_host.ext_call) {
        return vm->user_host.ext_call(ctx, name, name_len, args, result, vm->user_host.userdata);
    }
    return 1;
}

static inline MINI_ID(host_ops) mini_vm_make_ops(mini_vm *vm) {
    MINI_ID(host_ops) ops;
    ops.write = vm->user_host.write ? mini_vm_dispatch_write : NULL;
    ops.read = mini_vm_dispatch_read;
    ops.exit = vm->user_host.exit ? mini_vm_dispatch_exit : NULL;
    ops.clock_ms = vm->user_host.clock_ms ? mini_vm_dispatch_clock : NULL;
    ops.mem_grow = vm->user_host.mem_grow ? mini_vm_dispatch_mem_grow : NULL;
    ops.ext_call = mini_vm_dispatch_ext;
    ops.userdata = vm;
    return ops;
}

static inline int mini_vm_create(mini_vm *vm, const MINI_ID(host_ops) *host) {
    if (!vm) return 1;
    vm->ctx = NULL;
    vm->handle = (MINI_ID(value))MINI_VALUE_NUMBER(0);
    vm->callback_count = 0;
    vm->active_reader = NULL;
    if (host) {
        vm->user_host = *host;
    } else {
        MINI_ID(host_ops) zero = {0};
        vm->user_host = zero;
    }
    MINI_ID(host_ops) ops = mini_vm_make_ops(vm);
    vm->ctx = MINI_ID(context_new)(&ops);
    if (!vm->ctx) return 1;
    return MINI_ID(context_init)(vm->ctx, 0, NULL);
}

static inline int mini_vm_register(mini_vm *vm, const char *name, mini_vm_callback fn, void *userdata) {
    if (!vm || !name || !fn) return 1;
    size_t len = mini_vm_cstrlen(name);
    for (size_t i = 0; i < vm->callback_count; ++i) {
        if (vm->callbacks[i].name_len == len &&
            mini_vm_bytes_eq((const unsigned char *)name, vm->callbacks[i].name, len)) {
            vm->callbacks[i].fn = fn;
            vm->callbacks[i].userdata = userdata;
            return 0;
        }
    }
    if (vm->callback_count >= MINI_VM_MAX_CALLBACKS) return 1;
    vm->callbacks[vm->callback_count].name = name;
    vm->callbacks[vm->callback_count].name_len = len;
    vm->callbacks[vm->callback_count].fn = fn;
    vm->callbacks[vm->callback_count].userdata = userdata;
    vm->callback_count += 1;
    return 0;
}

static inline MINI_ID(value) mini_vm_num(double v) {
    return (MINI_ID(value))MINI_VALUE_NUMBER(v);
}

static inline MINI_ID(value) mini_vm_bool(int b) {
    return (MINI_ID(value))MINI_VALUE_BOOLEAN(b);
}

static inline MINI_ID(value) mini_vm_str(mini_vm *vm, const char *s) {
    return MINI_ID(value_text_copy)(vm ? vm->ctx : NULL, (const unsigned char *)s, mini_vm_cstrlen(s));
}

static inline int mini_vm_read_str(const MINI_ID(value) *v, const unsigned char **data, size_t *len) {
    return MINI_ID(value_text_read)(v, data, len);
}

static inline mini_vm_status mini_vm_parse_status(MINI_ID(value) map) {
    MINI_ID(value) ok_val = MINI_ID(context_map_get)(map, (const unsigned char *)"ok", 2);
    if (ok_val.kind == MINI_ID(kind_boolean) && ok_val.boolean) {
        return MINI_VM_OK;
    }
    MINI_ID(value) st_val = MINI_ID(context_map_get)(map, (const unsigned char *)"status", 6);
    const unsigned char *sdata = NULL;
    size_t slen = 0;
    if (MINI_ID(value_text_read)(&st_val, &sdata, &slen) && slen == 10 &&
        mini_vm_bytes_eq(sdata, "out_of_gas", 10)) {
        return MINI_VM_OUT_OF_GAS;
    }
    return MINI_VM_ERROR;
}

static inline mini_vm_status mini_vm_load(mini_vm *vm, const unsigned char *mico_bytes, size_t mico_len,
                                          int64_t init_gas) {
    if (!vm || !vm->ctx || !mico_bytes || mico_len == 0) return MINI_VM_ERROR;
    mini_vm_mem_reader reader = { .data = mico_bytes, .len = mico_len, .pos = 0 };
    vm->active_reader = &reader;
    MINI_ID(value) empty_args = MINI_ID(context_list_new)(vm->ctx);
    MINI_ID(value) load_args[2] = { mini_vm_num((double)init_gas), empty_args };
    MINI_ID(value) res = (MINI_ID(value))MINI_VALUE_NUMBER(0);
    int call_err = MINI_ID(call_vm_api_load)(vm->ctx, (MINI_ID(params))MINI_PARAMS(2, load_args), &res);
    vm->active_reader = NULL;
    if (call_err != 0) return MINI_VM_ERROR;
    mini_vm_status st = mini_vm_parse_status(res);
    vm->handle = MINI_ID(context_map_get)(res, (const unsigned char *)"vm", 2);
    return st;
}

static inline mini_vm_status mini_vm_call(mini_vm *vm, const char *fn_name, size_t argc,
                                          const MINI_ID(value) *argv, int64_t gas_limit,
                                          MINI_ID(value) *out_result) {
    if (!vm || !vm->ctx || !fn_name) return MINI_VM_ERROR;
    MINI_ID(value) arg_list = MINI_ID(context_list_new)(vm->ctx);
    for (size_t i = 0; i < argc; ++i) {
        MINI_ID(context_list_push)(arg_list, argv[i]);
    }
    MINI_ID(value) call_args[4] = {
        vm->handle,
        mini_vm_str(vm, fn_name),
        arg_list,
        mini_vm_num((double)gas_limit)
    };
    MINI_ID(value) res = (MINI_ID(value))MINI_VALUE_NUMBER(0);
    int call_err = MINI_ID(call_vm_api_call)(vm->ctx, (MINI_ID(params))MINI_PARAMS(4, call_args), &res);
    if (call_err != 0) return MINI_VM_ERROR;
    if (out_result) {
        *out_result = MINI_ID(context_map_get)(res, (const unsigned char *)"result", 6);
    }
    return mini_vm_parse_status(res);
}

static inline int mini_vm_reset(mini_vm *vm) {
    if (!vm || !vm->ctx) return 1;
    vm->handle = (MINI_ID(value))MINI_VALUE_NUMBER(0);
    MINI_ID(context_reset_arena)(vm->ctx);
    return MINI_ID(context_init)(vm->ctx, 0, NULL);
}

static inline void mini_vm_destroy(mini_vm *vm) {
    if (!vm || !vm->ctx) return;
    MINI_ID(context_free)(vm->ctx);
    vm->ctx = NULL;
    vm->handle = (MINI_ID(value))MINI_VALUE_NUMBER(0);
}

#endif
