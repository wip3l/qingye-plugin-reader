// Copyright (c) 2026 qingye-plugin-reader contributors
// SPDX-License-Identifier: GPL-3.0-or-later

#include "wasm_toywasm_c.h"

#include "cell.h"
#include "exec_context.h"
#include "host_instance.h"
#include "instance.h"
#include "load_context.h"
#include "mem.h"
#include "module.h"
#include "options.h"
#include "report.h"
#include "type.h"

#include <errno.h>
#include <stddef.h>
#include <stdatomic.h>
#include <stdlib.h>
#include <string.h>

#define QY_WASM_MAX_PAGES 65536u
#define QY_WASM_PAGE_BYTES 65536u
#define QY_WASM_MAX_FRAMES 512u
#define QY_WASM_MAX_STACK_CELLS 65536u

struct qy_wasm_memctx {
    struct mem_context mctx;
};

struct qy_wasm_hostfunc {
    struct host_instance base;
    struct funcinst finst;
    qy_wasm_host_cb_t cb;
    void* userdata;
};

static const atomic_uint g_always_interrupt = 1;

static char* DupString(const char* src)
{
    if (!src || !src[0]) return NULL;
    size_t len = strlen(src);
    char* copy = (char*)malloc(len + 1);
    if (!copy) return NULL;
    memcpy(copy, src, len + 1);
    return copy;
}

static qy_wasm_valtype_t FromToyValtype(enum valtype vt)
{
    switch (vt) {
        case TYPE_i32: return QY_WASM_I32;
        case TYPE_i64: return QY_WASM_I64;
        case TYPE_f32: return QY_WASM_F32;
        case TYPE_f64: return QY_WASM_F64;
        case TYPE_v128: return QY_WASM_V128;
        case TYPE_funcref: return QY_WASM_FUNCREF;
        case TYPE_externref: return QY_WASM_EXTERNREF;
        default: return QY_WASM_UNKNOWN;
    }
}

static bool ToToyValtype(qy_wasm_valtype_t vt, enum valtype* out)
{
    switch (vt) {
        case QY_WASM_I32: *out = TYPE_i32; return true;
        case QY_WASM_I64: *out = TYPE_i64; return true;
        case QY_WASM_F32: *out = TYPE_f32; return true;
        case QY_WASM_F64: *out = TYPE_f64; return true;
        case QY_WASM_V128: *out = TYPE_v128; return true;
        case QY_WASM_FUNCREF: *out = TYPE_funcref; return true;
        case QY_WASM_EXTERNREF: *out = TYPE_externref; return true;
        default: return false;
    }
}

static qy_wasm_extern_kind_t FromToyExterntype(enum externtype et)
{
    switch (et) {
        case EXTERNTYPE_FUNC: return QY_WASM_EXTERN_FUNC;
        case EXTERNTYPE_TABLE: return QY_WASM_EXTERN_TABLE;
        case EXTERNTYPE_MEMORY: return QY_WASM_EXTERN_MEMORY;
        case EXTERNTYPE_GLOBAL: return QY_WASM_EXTERN_GLOBAL;
        default: return QY_WASM_EXTERN_UNKNOWN;
    }
}

static void ValFromToy(enum valtype vt, const struct val* src, qy_wasm_val_t* dst)
{
    memset(dst, 0, sizeof(*dst));
    dst->type = FromToyValtype(vt);
    switch (vt) {
        case TYPE_i32:
            dst->u.i32 = (int32_t)src->u.i32;
            break;
        case TYPE_i64:
            dst->u.i64 = (int64_t)src->u.i64;
            break;
        case TYPE_f32:
            dst->u.f32 = src->u.f32;
            break;
        case TYPE_f64:
            dst->u.f64 = src->u.f64;
            break;
        case TYPE_v128:
            memcpy(dst->u.v128, src->u.v128.i8, 16);
            break;
        case TYPE_funcref:
            dst->u.funcref = src->u.funcref.func;
            break;
        case TYPE_externref:
            dst->u.externref = src->u.externref;
            break;
        default:
            break;
    }
}

static void ValToToy(enum valtype vt, const qy_wasm_val_t* src, struct val* dst)
{
    memset(dst, 0, sizeof(*dst));
    switch (vt) {
        case TYPE_i32:
            dst->u.i32 = (uint32_t)src->u.i32;
            break;
        case TYPE_i64:
            dst->u.i64 = (uint64_t)src->u.i64;
            break;
        case TYPE_f32:
            dst->u.f32 = src->u.f32;
            break;
        case TYPE_f64:
            dst->u.f64 = src->u.f64;
            break;
        case TYPE_v128:
            memcpy(dst->u.v128.i8, src->u.v128, 16);
            break;
        case TYPE_funcref:
            dst->u.funcref.func = (const struct funcinst*)src->u.funcref;
            break;
        case TYPE_externref:
            dst->u.externref = src->u.externref;
            break;
        default:
            break;
    }
}

static const char* TrapIdMessage(enum trapid id)
{
    switch (id) {
        case TRAP_DIV_BY_ZERO: return "integer divide by zero";
        case TRAP_INTEGER_OVERFLOW: return "integer overflow";
        case TRAP_OUT_OF_BOUNDS_MEMORY_ACCESS: return "out of bounds memory access";
        case TRAP_UNREACHABLE: return "unreachable";
        case TRAP_TOO_MANY_FRAMES: return "call stack exhausted";
        case TRAP_TOO_MANY_STACKCELLS: return "operand stack exhausted";
        case TRAP_CALL_INDIRECT_OUT_OF_BOUNDS_TABLE_ACCESS: return "undefined element";
        case TRAP_CALL_INDIRECT_NULL_FUNCREF: return "uninitialized element";
        case TRAP_CALL_INDIRECT_FUNCTYPE_MISMATCH: return "indirect call type mismatch";
        case TRAP_INVALID_CONVERSION_TO_INTEGER: return "invalid conversion to integer";
        case TRAP_OUT_OF_BOUNDS_DATA_ACCESS: return "out of bounds memory access";
        case TRAP_OUT_OF_BOUNDS_TABLE_ACCESS: return "out of bounds table access";
        case TRAP_OUT_OF_BOUNDS_ELEMENT_ACCESS: return "out of bounds table access";
        case TRAP_UNRESOLVED_IMPORTED_FUNC: return "unresolved imported function";
        case TRAP_MEMORY_NOT_FOUND: return "memory not found";
        default: return "wasm runtime trap";
    }
}

static int HostFuncTrampoline(
    struct exec_context* ctx,
    struct host_instance* hi,
    const struct functype* ft,
    const struct cell* params,
    struct cell* results)
{
    (void)ctx;
    struct qy_wasm_hostfunc* hf = (struct qy_wasm_hostfunc*)hi;
    if (!hf || !hf->cb) {
        return ECANCELED;
    }

    const uint32_t nparams = ft->parameter.ntypes;
    const uint32_t nresults = ft->result.ntypes;

    struct val stack_in[16];
    qy_wasm_val_t qy_in_stack[16];
    struct val* toy_in = stack_in;
    qy_wasm_val_t* qy_in = qy_in_stack;
    if (nparams > 16) {
        toy_in = (struct val*)calloc(nparams, sizeof(struct val));
        qy_in = (qy_wasm_val_t*)calloc(nparams, sizeof(qy_wasm_val_t));
        if (!toy_in || !qy_in) {
            free(toy_in);
            free(qy_in);
            return ENOMEM;
        }
    }

    struct val stack_out[8];
    qy_wasm_val_t qy_out_stack[8];
    struct val* toy_out = stack_out;
    qy_wasm_val_t* qy_out = qy_out_stack;
    if (nresults > 8) {
        toy_out = (struct val*)calloc(nresults, sizeof(struct val));
        qy_out = (qy_wasm_val_t*)calloc(nresults, sizeof(qy_wasm_val_t));
        if (!toy_out || !qy_out) {
            if (nparams > 16) {
                free(toy_in);
                free(qy_in);
            }
            free(toy_out);
            free(qy_out);
            return ENOMEM;
        }
    }

    /* Copy params out BEFORE invoking host callback because params & results alias on stack. */
    if (nparams > 0) {
        vals_from_cells(toy_in, params, &ft->parameter);
        for (uint32_t i = 0; i < nparams; ++i) {
            ValFromToy(ft->parameter.types[i], &toy_in[i], &qy_in[i]);
        }
    }
    for (uint32_t i = 0; i < nresults; ++i) {
        memset(&qy_out[i], 0, sizeof(qy_out[i]));
        qy_out[i].type = FromToyValtype(ft->result.types[i]);
    }

    int cb_rc = hf->cb(hf->userdata, nparams, qy_in, nresults, qy_out);
    if (cb_rc == 0 && nresults > 0) {
        for (uint32_t i = 0; i < nresults; ++i) {
            ValToToy(ft->result.types[i], &qy_out[i], &toy_out[i]);
        }
        vals_to_cells(toy_out, results, &ft->result);
    }

    if (nparams > 16) {
        free(toy_in);
        free(qy_in);
    }
    if (nresults > 8) {
        free(toy_out);
        free(qy_out);
    }

    return cb_rc == 0 ? 0 : ECANCELED;
}

static qy_wasm_exec_status_t RunWithInterruptLoop(
    struct exec_context* ectx,
    int initial_ret,
    qy_wasm_interrupt_cb_t intr_cb,
    void* intr_userdata,
    char** err_out)
{
    int ret = initial_ret;
    while (IS_RESTARTABLE(ret)) {
        if (ret == ETOYWASMUSERINTERRUPT && intr_cb != NULL) {
            int status = intr_cb(intr_userdata);
            if (status == 1) {
                if (err_out) *err_out = DupString("plugin CPU budget exceeded");
                return QY_WASM_ERR_TIMED_OUT;
            }
            if (status == 2) {
                if (err_out) *err_out = DupString("plugin execution cancelled");
                return QY_WASM_ERR_CANCELLED;
            }
        }
        ret = instance_execute_handle_restart_once(ectx, ret);
    }

    if (ret == 0) {
        return QY_WASM_OK;
    }
    if (ret == ECANCELED) {
        if (intr_cb != NULL) {
            int status = intr_cb(intr_userdata);
            if (status == 1) {
                if (err_out) *err_out = DupString("plugin CPU budget exceeded");
                return QY_WASM_ERR_TIMED_OUT;
            }
            if (status == 2) {
                if (err_out) *err_out = DupString("plugin execution cancelled");
                return QY_WASM_ERR_CANCELLED;
            }
        }
        return QY_WASM_ERR_HOST_EXCEPTION;
    }
    if (ret == ENOMEM) {
        if (err_out) *err_out = DupString("WebAssembly memory limit exceeded");
        return QY_WASM_ERR_OOM;
    }
    if (ret == ETOYWASMTRAP) {
        const char* msg = report_getmessage(ectx->report);
        if (!msg || !msg[0]) {
            msg = TrapIdMessage(ectx->trap.trapid);
        }
        if (err_out) *err_out = DupString(msg);
        return QY_WASM_ERR_TRAP;
    }

    const char* msg = report_getmessage(ectx->report);
    if (err_out) *err_out = DupString((msg && msg[0]) ? msg : "WebAssembly execution error");
    return QY_WASM_ERR_TRAP;
}

/* ==================== Memory Context ==================== */

qy_wasm_memctx_t* qy_wasm_memctx_create(size_t limit_bytes)
{
    qy_wasm_memctx_t* mc = (qy_wasm_memctx_t*)calloc(1, sizeof(qy_wasm_memctx_t));
    if (!mc) return NULL;
    mem_context_init(&mc->mctx);
    if (mem_context_setlimit(&mc->mctx, limit_bytes) != 0) {
        free(mc);
        return NULL;
    }
    return mc;
}

void qy_wasm_memctx_destroy(qy_wasm_memctx_t* mc)
{
    if (!mc) return;
    /* Note: in release teardown avoid assert if leaked; callers free all objects first. */
    free(mc);
}

size_t qy_wasm_memctx_allocated(const qy_wasm_memctx_t* mc)
{
    if (!mc) return 0;
#if defined(TOYWASM_ENABLE_HEAP_TRACKING)
    return atomic_load(&((qy_wasm_memctx_t*)mc)->mctx.allocated);
#else
    return 0;
#endif
}

size_t qy_wasm_memctx_limit(const qy_wasm_memctx_t* mc)
{
    if (!mc) return 0;
#if defined(TOYWASM_ENABLE_HEAP_TRACKING)
    return mc->mctx.limit;
#else
    return 0;
#endif
}

void qy_wasm_free_error(char* err)
{
    free(err);
}

/* ==================== Module ==================== */

int qy_wasm_module_create(
    qy_wasm_memctx_t* mc,
    const uint8_t* bytes,
    size_t len,
    qy_wasm_module_t** out,
    char** err_out)
{
    if (!mc || !out || (!bytes && len > 0)) {
        if (err_out) *err_out = DupString("invalid module arguments");
        return EINVAL;
    }
    struct load_context lctx;
    load_context_init(&lctx, &mc->mctx);
    struct module* m = NULL;
    const uint8_t dummy = 0;
    const uint8_t* p = len > 0 ? bytes : &dummy;
    int ret = module_create(&m, p, p + len, &lctx);
    if (ret != 0) {
        const char* msg = report_getmessage(&lctx.report);
        if (err_out) {
            if (ret == ENOMEM) {
                *err_out = DupString("WebAssembly memory limit exceeded while compiling module");
            } else {
                *err_out = DupString((msg && msg[0]) ? msg : "WebAssembly module compilation failed");
            }
        }
        load_context_clear(&lctx);
        return ret;
    }
    load_context_clear(&lctx);
    *out = m;
    return 0;
}

void qy_wasm_module_destroy(qy_wasm_memctx_t* mc, qy_wasm_module_t* mod)
{
    if (!mc || !mod) return;
    module_destroy(&mc->mctx, mod);
}

uint32_t qy_wasm_module_import_count(const qy_wasm_module_t* mod)
{
    return mod ? mod->nimports : 0;
}

bool qy_wasm_module_get_import(
    const qy_wasm_module_t* mod,
    uint32_t idx,
    qy_wasm_import_desc_t* out)
{
    if (!mod || !out || idx >= mod->nimports) return false;
    memset(out, 0, sizeof(*out));
    const struct import* im = &mod->imports[idx];
    out->module_name = im->module_name.data;
    out->module_name_len = im->module_name.nbytes;
    out->name = im->name.data;
    out->name_len = im->name.nbytes;
    out->kind = FromToyExterntype(im->desc.type);
    switch (im->desc.type) {
        case EXTERNTYPE_FUNC: {
            const struct functype* ft = &mod->types[im->desc.u.typeidx];
            out->nparams = ft->parameter.ntypes;
            out->nresults = ft->result.ntypes;
            break;
        }
        case EXTERNTYPE_GLOBAL:
            out->val_type = FromToyValtype(im->desc.u.globaltype.t);
            out->is_mutable = im->desc.u.globaltype.mut == GLOBAL_VAR;
            break;
        case EXTERNTYPE_MEMORY:
            out->min_limit = im->desc.u.memtype.lim.min;
            out->max_limit = im->desc.u.memtype.lim.max;
            out->has_max = im->desc.u.memtype.lim.max < QY_WASM_MAX_PAGES;
            break;
        case EXTERNTYPE_TABLE:
            out->val_type = FromToyValtype(im->desc.u.tabletype.et);
            out->min_limit = im->desc.u.tabletype.lim.min;
            out->max_limit = im->desc.u.tabletype.lim.max;
            out->has_max = im->desc.u.tabletype.lim.max < UINT32_MAX;
            break;
        default:
            break;
    }
    return true;
}

bool qy_wasm_module_get_import_func_types(
    const qy_wasm_module_t* mod,
    uint32_t import_idx,
    qy_wasm_valtype_t* params_out,
    uint32_t params_cap,
    qy_wasm_valtype_t* results_out,
    uint32_t results_cap)
{
    if (!mod || import_idx >= mod->nimports) return false;
    const struct import* im = &mod->imports[import_idx];
    if (im->desc.type != EXTERNTYPE_FUNC) return false;
    const struct functype* ft = &mod->types[im->desc.u.typeidx];
    for (uint32_t i = 0; i < ft->parameter.ntypes && i < params_cap; ++i) {
        params_out[i] = FromToyValtype(ft->parameter.types[i]);
    }
    for (uint32_t i = 0; i < ft->result.ntypes && i < results_cap; ++i) {
        results_out[i] = FromToyValtype(ft->result.types[i]);
    }
    return true;
}

uint32_t qy_wasm_module_export_count(const qy_wasm_module_t* mod)
{
    return mod ? mod->nexports : 0;
}

bool qy_wasm_module_get_export(
    const qy_wasm_module_t* mod,
    uint32_t idx,
    qy_wasm_export_desc_t* out)
{
    if (!mod || !out || idx >= mod->nexports) return false;
    const struct wasm_export* ex = &mod->exports[idx];
    out->name = ex->name.data;
    out->name_len = ex->name.nbytes;
    out->kind = FromToyExterntype(ex->desc.type);
    out->index = ex->desc.idx;
    return true;
}

/* ==================== Memory ==================== */

int qy_wasm_mem_materialize(
    qy_wasm_mem_t* mem,
    uint8_t** data_out,
    size_t* byte_len_out,
    uint32_t* pages_out)
{
    if (!mem) return EINVAL;
    const uint32_t pages = atomic_load(&mem->size_in_pages);
    const uint32_t page_size = memtype_page_size(mem->type);
    const uint64_t need_u64 = (uint64_t)pages * (uint64_t)page_size;
    if (need_u64 > SIZE_MAX) {
        return EOVERFLOW;
    }
    const size_t need = (size_t)need_u64;
    if (need > mem->allocated) {
        void* np = mem_extend_zero(mem->mctx, mem->data, mem->allocated, need);
        if (!np) {
            return ENOMEM;
        }
        mem->data = (uint8_t*)np;
        mem->allocated = need;
    }
    if (data_out) *data_out = mem->data;
    if (byte_len_out) *byte_len_out = need;
    if (pages_out) *pages_out = pages;
    return 0;
}

void qy_wasm_mem_info(
    const qy_wasm_mem_t* mem,
    uint8_t** data_out,
    size_t* byte_len_out,
    uint32_t* pages_out)
{
    if (!mem) {
        if (data_out) *data_out = NULL;
        if (byte_len_out) *byte_len_out = 0;
        if (pages_out) *pages_out = 0;
        return;
    }
    const uint32_t pages = atomic_load(&((qy_wasm_mem_t*)mem)->size_in_pages);
    const uint32_t page_size = memtype_page_size(mem->type);
    if (data_out) *data_out = mem->data;
    if (byte_len_out) *byte_len_out = (size_t)pages * (size_t)page_size;
    if (pages_out) *pages_out = pages;
}

int qy_wasm_mem_create(
    qy_wasm_memctx_t* mc,
    uint32_t min_pages,
    bool has_max,
    uint32_t max_pages,
    qy_wasm_mem_t** out,
    char** err_out)
{
    if (!mc || !out) return EINVAL;
    if (min_pages > QY_WASM_MAX_PAGES || (has_max && (max_pages > QY_WASM_MAX_PAGES || min_pages > max_pages))) {
        if (err_out) *err_out = DupString("invalid WebAssembly.Memory limits");
        return ERANGE;
    }
    struct memtype* mt = (struct memtype*)mem_zalloc(&mc->mctx, sizeof(*mt));
    if (!mt) {
        if (err_out) *err_out = DupString("WebAssembly memory limit exceeded");
        return ENOMEM;
    }
    mt->lim.min = min_pages;
    mt->lim.max = has_max ? max_pages : QY_WASM_MAX_PAGES;
    mt->flags = 0;

    struct meminst* mi = NULL;
    int ret = memory_instance_create(&mc->mctx, &mi, mt);
    if (ret != 0) {
        mem_free(&mc->mctx, mt, sizeof(*mt));
        if (err_out) *err_out = DupString("WebAssembly memory allocation failed");
        return ret;
    }
    ret = qy_wasm_mem_materialize(mi, NULL, NULL, NULL);
    if (ret != 0) {
        memory_instance_destroy(&mc->mctx, mi);
        mem_free(&mc->mctx, mt, sizeof(*mt));
        if (err_out) *err_out = DupString("WebAssembly memory limit exceeded");
        return ret;
    }
    *out = mi;
    return 0;
}

void qy_wasm_mem_destroy(qy_wasm_memctx_t* mc, qy_wasm_mem_t* mem)
{
    if (!mc || !mem) return;
    const struct memtype* mt = mem->type;
    memory_instance_destroy(&mc->mctx, mem);
    if (mt) {
        mem_free(&mc->mctx, (void*)mt, sizeof(*mt));
    }
}

int qy_wasm_mem_grow(
    qy_wasm_mem_t* mem,
    uint32_t delta_pages,
    uint32_t* prev_pages_out)
{
    if (!mem) return -1;
    const uint32_t orig_pages = atomic_load(&mem->size_in_pages);
    if (delta_pages == 0) {
        if (prev_pages_out) *prev_pages_out = orig_pages;
        return 0;
    }
    if (delta_pages > QY_WASM_MAX_PAGES || orig_pages > QY_WASM_MAX_PAGES - delta_pages) {
        return -1;
    }
    const uint32_t target_pages = orig_pages + delta_pages;
    if (target_pages > mem->type->lim.max) {
        return -1;
    }
    const uint32_t page_size = memtype_page_size(mem->type);
    const uint64_t target_bytes = (uint64_t)target_pages * (uint64_t)page_size;
    if (target_bytes > SIZE_MAX) {
        return -1;
    }
    /* Eagerly check and materialize before committing size_in_pages for small memories (< 4 pages). */
#if defined(TOYWASM_ENABLE_HEAP_TRACKING)
    if (target_bytes > mem->allocated) {
        const size_t diff = (size_t)target_bytes - mem->allocated;
        const size_t cur_alloc = atomic_load(&mem->mctx->allocated);
        if (cur_alloc > mem->mctx->limit || mem->mctx->limit - cur_alloc < diff) {
            return -1;
        }
    }
#endif
    uint32_t prev = memory_grow(mem, delta_pages);
    if (prev == (uint32_t)-1) {
        return -1;
    }
    if (qy_wasm_mem_materialize(mem, NULL, NULL, NULL) != 0) {
        atomic_store(&mem->size_in_pages, prev);
        return -1;
    }
    if (prev_pages_out) *prev_pages_out = prev;
    return 0;
}

/* ==================== Table ==================== */

int qy_wasm_table_create(
    qy_wasm_memctx_t* mc,
    qy_wasm_valtype_t elem_type,
    uint32_t min_size,
    bool has_max,
    uint32_t max_size,
    const qy_wasm_val_t* init_val,
    qy_wasm_table_t** out,
    char** err_out)
{
    if (!mc || !out) return EINVAL;
    if (elem_type != QY_WASM_FUNCREF && elem_type != QY_WASM_EXTERNREF) {
        if (err_out) *err_out = DupString("WebAssembly.Table element must be funcref or externref");
        return EINVAL;
    }
    if (has_max && min_size > max_size) {
        if (err_out) *err_out = DupString("invalid WebAssembly.Table limits");
        return ERANGE;
    }
    enum valtype toy_et = TYPE_funcref;
    ToToyValtype(elem_type, &toy_et);

    struct tabletype* tt = (struct tabletype*)mem_zalloc(&mc->mctx, sizeof(*tt));
    if (!tt) {
        if (err_out) *err_out = DupString("WebAssembly memory limit exceeded");
        return ENOMEM;
    }
    tt->et = toy_et;
    tt->lim.min = min_size;
    tt->lim.max = has_max ? max_size : UINT32_MAX;

    struct tableinst* ti = NULL;
    int ret = table_instance_create(&mc->mctx, &ti, tt);
    if (ret != 0) {
        mem_free(&mc->mctx, tt, sizeof(*tt));
        if (err_out) *err_out = DupString("WebAssembly.Table allocation failed");
        return ret;
    }
    if (init_val != NULL) {
        struct val v;
        ValToToy(toy_et, init_val, &v);
        for (uint32_t i = 0; i < min_size; ++i) {
            table_set(ti, i, &v);
        }
    }
    *out = ti;
    return 0;
}

void qy_wasm_table_destroy(qy_wasm_memctx_t* mc, qy_wasm_table_t* tbl)
{
    if (!mc || !tbl) return;
    const struct tabletype* tt = tbl->type;
    table_instance_destroy(&mc->mctx, tbl);
    if (tt) {
        mem_free(&mc->mctx, (void*)tt, sizeof(*tt));
    }
}

uint32_t qy_wasm_table_size(const qy_wasm_table_t* tbl)
{
    return tbl ? tbl->size : 0;
}

qy_wasm_valtype_t qy_wasm_table_elem_type(const qy_wasm_table_t* tbl)
{
    return tbl ? FromToyValtype(tbl->type->et) : QY_WASM_UNKNOWN;
}

int qy_wasm_table_get(const qy_wasm_table_t* tbl, uint32_t idx, qy_wasm_val_t* out)
{
    if (!tbl || !out || idx >= tbl->size) return ERANGE;
    struct val v;
    memset(&v, 0, sizeof(v));
    table_get((struct tableinst*)tbl, idx, &v);
    ValFromToy(tbl->type->et, &v, out);
    return 0;
}

int qy_wasm_table_set(qy_wasm_table_t* tbl, uint32_t idx, const qy_wasm_val_t* val)
{
    if (!tbl || !val || idx >= tbl->size) return ERANGE;
    struct val v;
    ValToToy(tbl->type->et, val, &v);
    table_set(tbl, idx, &v);
    return 0;
}

int qy_wasm_table_grow(
    qy_wasm_table_t* tbl,
    uint32_t delta,
    const qy_wasm_val_t* init_val,
    uint32_t* prev_size_out)
{
    if (!tbl) return -1;
    struct val v;
    memset(&v, 0, sizeof(v));
    if (init_val != NULL) {
        ValToToy(tbl->type->et, init_val, &v);
    }
    uint32_t prev = table_grow(tbl, &v, delta);
    if (prev == (uint32_t)-1) {
        return -1;
    }
    if (prev_size_out) *prev_size_out = prev;
    return 0;
}

/* ==================== Global ==================== */

int qy_wasm_global_create(
    qy_wasm_memctx_t* mc,
    qy_wasm_valtype_t val_type,
    bool is_mutable,
    const qy_wasm_val_t* init_val,
    qy_wasm_global_t** out,
    char** err_out)
{
    if (!mc || !out) return EINVAL;
    enum valtype toy_vt = TYPE_i32;
    if (!ToToyValtype(val_type, &toy_vt) || toy_vt == TYPE_v128) {
        if (err_out) *err_out = DupString("unsupported WebAssembly.Global value type");
        return EINVAL;
    }
    struct globaltype* gt = (struct globaltype*)mem_zalloc(&mc->mctx, sizeof(*gt));
    if (!gt) {
        if (err_out) *err_out = DupString("WebAssembly memory limit exceeded");
        return ENOMEM;
    }
    gt->t = toy_vt;
    gt->mut = is_mutable ? GLOBAL_VAR : GLOBAL_CONST;

    struct globalinst* gi = NULL;
    int ret = global_instance_create(&mc->mctx, &gi, gt);
    if (ret != 0) {
        mem_free(&mc->mctx, gt, sizeof(*gt));
        if (err_out) *err_out = DupString("WebAssembly.Global allocation failed");
        return ret;
    }
    if (init_val != NULL) {
        struct val v;
        ValToToy(toy_vt, init_val, &v);
        global_set(gi, &v);
    }
    *out = gi;
    return 0;
}

void qy_wasm_global_destroy(qy_wasm_memctx_t* mc, qy_wasm_global_t* glob)
{
    if (!mc || !glob) return;
    const struct globaltype* gt = glob->type;
    global_instance_destroy(&mc->mctx, glob);
    if (gt) {
        mem_free(&mc->mctx, (void*)gt, sizeof(*gt));
    }
}

void qy_wasm_global_type(
    const qy_wasm_global_t* glob,
    qy_wasm_valtype_t* type_out,
    bool* mutable_out)
{
    if (!glob) {
        if (type_out) *type_out = QY_WASM_UNKNOWN;
        if (mutable_out) *mutable_out = false;
        return;
    }
    if (type_out) *type_out = FromToyValtype(glob->type->t);
    if (mutable_out) *mutable_out = glob->type->mut == GLOBAL_VAR;
}

void qy_wasm_global_get(const qy_wasm_global_t* glob, qy_wasm_val_t* out)
{
    if (!glob || !out) return;
    struct val v;
    memset(&v, 0, sizeof(v));
    global_get((struct globalinst*)glob, &v);
    ValFromToy(glob->type->t, &v, out);
}

int qy_wasm_global_set(qy_wasm_global_t* glob, const qy_wasm_val_t* val)
{
    if (!glob || !val) return EINVAL;
    if (glob->type->mut != GLOBAL_VAR) return EPERM;
    struct val v;
    ValToToy(glob->type->t, val, &v);
    global_set(glob, &v);
    return 0;
}

/* ==================== Host Function ==================== */

int qy_wasm_hostfunc_create(
    qy_wasm_memctx_t* mc,
    const qy_wasm_module_t* mod,
    uint32_t import_idx,
    qy_wasm_host_cb_t cb,
    void* userdata,
    qy_wasm_hostfunc_t** out)
{
    if (!mc || !mod || !cb || !out || import_idx >= mod->nimports) return EINVAL;
    const struct import* im = &mod->imports[import_idx];
    if (im->desc.type != EXTERNTYPE_FUNC) return EINVAL;
    struct qy_wasm_hostfunc* hf = (struct qy_wasm_hostfunc*)mem_zalloc(&mc->mctx, sizeof(*hf));
    if (!hf) return ENOMEM;
    hf->cb = cb;
    hf->userdata = userdata;
    hf->finst.is_host = true;
    hf->finst.u.host.instance = &hf->base;
    hf->finst.u.host.type = &mod->types[im->desc.u.typeidx];
    hf->finst.u.host.func = &HostFuncTrampoline;
    *out = hf;
    return 0;
}

void qy_wasm_hostfunc_destroy(qy_wasm_memctx_t* mc, qy_wasm_hostfunc_t* hf)
{
    if (!mc || !hf) return;
    mem_free(&mc->mctx, hf, sizeof(*hf));
}

const void* qy_wasm_hostfunc_ptr(const qy_wasm_hostfunc_t* hf)
{
    return hf ? &hf->finst : NULL;
}

/* ==================== Instance ==================== */

qy_wasm_exec_status_t qy_wasm_instance_link(
    qy_wasm_memctx_t* mc,
    const qy_wasm_module_t* mod,
    size_t nbindings,
    const qy_wasm_import_binding_t* bindings,
    qy_wasm_instance_t** out,
    char** err_out)
{
    if (!mc || !mod || !out) {
        if (err_out) *err_out = DupString("invalid instance arguments");
        return QY_WASM_ERR_LINK;
    }

    struct import_object* imp = NULL;
    struct name* mod_names = NULL;
    struct name* item_names = NULL;
    if (nbindings > 0) {
        int aret = import_object_alloc(&mc->mctx, nbindings, &imp);
        if (aret != 0) {
            if (err_out) *err_out = DupString("WebAssembly memory limit exceeded");
            return QY_WASM_ERR_OOM;
        }
        mod_names = (struct name*)calloc(nbindings, sizeof(struct name));
        item_names = (struct name*)calloc(nbindings, sizeof(struct name));
        if (!mod_names || !item_names) {
            free(mod_names);
            free(item_names);
            import_object_destroy(&mc->mctx, imp);
            if (err_out) *err_out = DupString("out of memory");
            return QY_WASM_ERR_OOM;
        }
        for (size_t i = 0; i < nbindings; ++i) {
            mod_names[i].data = bindings[i].module_name;
            mod_names[i].nbytes = bindings[i].module_name_len;
            item_names[i].data = bindings[i].name;
            item_names[i].nbytes = bindings[i].name_len;
            struct import_object_entry* e = &imp->entries[i];
            e->module_name = &mod_names[i];
            e->name = &item_names[i];
            switch (bindings[i].kind) {
                case QY_WASM_EXTERN_FUNC:
                    e->type = EXTERNTYPE_FUNC;
                    e->u.func = bindings[i].hostfunc
                        ? &bindings[i].hostfunc->finst
                        : (struct funcinst*)bindings[i].funcinst_ptr;
                    break;
                case QY_WASM_EXTERN_MEMORY:
                    e->type = EXTERNTYPE_MEMORY;
                    e->u.mem = bindings[i].mem;
                    break;
                case QY_WASM_EXTERN_TABLE:
                    e->type = EXTERNTYPE_TABLE;
                    e->u.table = bindings[i].table;
                    break;
                case QY_WASM_EXTERN_GLOBAL:
                    e->type = EXTERNTYPE_GLOBAL;
                    e->u.global = bindings[i].global;
                    break;
                default:
                    e->type = EXTERNTYPE_FUNC;
                    e->u.func = NULL;
                    break;
            }
        }
    }

    struct report rep;
    report_init(&rep);
    struct instance* inst = NULL;
    int ret = instance_create_no_init(&mc->mctx, mod, &inst, imp, &rep);
    free(mod_names);
    free(item_names);
    if (imp) {
        import_object_destroy(&mc->mctx, imp);
    }

    if (ret != 0) {
        const char* msg = report_getmessage(&rep);
        if (ret == ENOMEM) {
            if (err_out) *err_out = DupString("WebAssembly memory limit exceeded");
            report_clear(&rep);
            return QY_WASM_ERR_OOM;
        }
        if (err_out) *err_out = DupString((msg && msg[0]) ? msg : "WebAssembly link error");
        report_clear(&rep);
        return QY_WASM_ERR_LINK;
    }

    /* Validate & materialize module-owned linear memories upfront so memory-bomb modules fail cleanly. */
    for (uint32_t i = mod->nimportedmems; i < inst->mems.lsize; ++i) {
        struct meminst* mi = VEC_ELEM(inst->mems, i);
        if (qy_wasm_mem_materialize(mi, NULL, NULL, NULL) != 0) {
            instance_destroy(inst);
            report_clear(&rep);
            if (err_out) *err_out = DupString("WebAssembly initial linear memory exceeds session limit");
            return QY_WASM_ERR_OOM;
        }
    }

    report_clear(&rep);
    *out = inst;
    return QY_WASM_OK;
}

qy_wasm_exec_status_t qy_wasm_instance_run_init(
    qy_wasm_memctx_t* mc,
    qy_wasm_instance_t* inst,
    qy_wasm_interrupt_cb_t intr_cb,
    void* intr_userdata,
    char** err_out)
{
    if (!mc || !inst) {
        if (err_out) *err_out = DupString("invalid instance arguments");
        return QY_WASM_ERR_LINK;
    }
    struct report rep;
    report_init(&rep);
    struct exec_context ectx;
    exec_context_init(&ectx, inst, &mc->mctx);
    ectx.report = &rep;
    ectx.options.max_frames = QY_WASM_MAX_FRAMES;
    ectx.options.max_stackcells = QY_WASM_MAX_STACK_CELLS;
    if (intr_cb != NULL) {
        ectx.intrp = &g_always_interrupt;
    }

    int init_ret = instance_execute_init(&ectx);
    qy_wasm_exec_status_t status = RunWithInterruptLoop(&ectx, init_ret, intr_cb, intr_userdata, err_out);
    exec_context_clear(&ectx);
    report_clear(&rep);
    return status;
}

qy_wasm_exec_status_t qy_wasm_instance_create(
    qy_wasm_memctx_t* mc,
    const qy_wasm_module_t* mod,
    size_t nbindings,
    const qy_wasm_import_binding_t* bindings,
    qy_wasm_interrupt_cb_t intr_cb,
    void* intr_userdata,
    qy_wasm_instance_t** out,
    char** err_out)
{
    qy_wasm_instance_t* inst = NULL;
    qy_wasm_exec_status_t status = qy_wasm_instance_link(mc, mod, nbindings, bindings, &inst, err_out);
    if (status != QY_WASM_OK) return status;
    status = qy_wasm_instance_run_init(mc, inst, intr_cb, intr_userdata, err_out);
    if (status != QY_WASM_OK) {
        instance_destroy(inst);
        return status;
    }
    *out = inst;
    return QY_WASM_OK;
}

uint32_t qy_wasm_instance_table_count(const qy_wasm_instance_t* inst)
{
    return inst ? inst->tables.lsize : 0;
}

uint32_t qy_wasm_instance_global_count(const qy_wasm_instance_t* inst)
{
    return inst ? inst->globals.lsize : 0;
}

const void* qy_wasm_func_owner(const void* funcinst_ptr)
{
    if (!funcinst_ptr) return NULL;
    const struct funcinst* fi = (const struct funcinst*)funcinst_ptr;
    if (fi->is_host) {
        /* Host functions are only created by qy_wasm_hostfunc_create: base is the first member. */
        return (const void*)((const char*)fi->u.host.instance - offsetof(struct qy_wasm_hostfunc, base));
    }
    return fi->u.wasm.instance;
}

void qy_wasm_global_clear_funcref(qy_wasm_global_t* glob)
{
    if (!glob || glob->type->t != TYPE_funcref) return;
    struct val v;
    memset(&v, 0, sizeof(v));
    v.u.funcref.func = NULL;
    global_set(glob, &v);
}

void qy_wasm_instance_destroy(qy_wasm_instance_t* inst)
{
    if (!inst) return;
    instance_destroy(inst);
}

const void* qy_wasm_instance_get_func(qy_wasm_instance_t* inst, uint32_t funcidx)
{
    if (!inst || funcidx >= inst->funcs.lsize) return NULL;
    return VEC_ELEM(inst->funcs, funcidx);
}

qy_wasm_mem_t* qy_wasm_instance_get_mem(qy_wasm_instance_t* inst, uint32_t memidx)
{
    if (!inst || memidx >= inst->mems.lsize) return NULL;
    return VEC_ELEM(inst->mems, memidx);
}

qy_wasm_table_t* qy_wasm_instance_get_table(qy_wasm_instance_t* inst, uint32_t tableidx)
{
    if (!inst || tableidx >= inst->tables.lsize) return NULL;
    return VEC_ELEM(inst->tables, tableidx);
}

qy_wasm_global_t* qy_wasm_instance_get_global(qy_wasm_instance_t* inst, uint32_t globalidx)
{
    if (!inst || globalidx >= inst->globals.lsize) return NULL;
    return VEC_ELEM(inst->globals, globalidx);
}

/* ==================== Function Inspection & Invocation ==================== */

bool qy_wasm_func_signature(
    const void* funcinst_ptr,
    uint32_t* nparams_out,
    qy_wasm_valtype_t* params_out,
    uint32_t params_cap,
    uint32_t* nresults_out,
    qy_wasm_valtype_t* results_out,
    uint32_t results_cap)
{
    if (!funcinst_ptr) return false;
    const struct funcinst* fi = (const struct funcinst*)funcinst_ptr;
    const struct functype* ft = funcinst_functype(fi);
    if (!ft) return false;
    if (nparams_out) *nparams_out = ft->parameter.ntypes;
    if (nresults_out) *nresults_out = ft->result.ntypes;
    if (params_out) {
        for (uint32_t i = 0; i < ft->parameter.ntypes && i < params_cap; ++i) {
            params_out[i] = FromToyValtype(ft->parameter.types[i]);
        }
    }
    if (results_out) {
        for (uint32_t i = 0; i < ft->result.ntypes && i < results_cap; ++i) {
            results_out[i] = FromToyValtype(ft->result.types[i]);
        }
    }
    return true;
}

qy_wasm_exec_status_t qy_wasm_func_call(
    qy_wasm_memctx_t* mc,
    const void* funcinst_ptr,
    uint32_t nparams,
    const qy_wasm_val_t* params,
    uint32_t nresults,
    qy_wasm_val_t* results,
    qy_wasm_interrupt_cb_t intr_cb,
    void* intr_userdata,
    char** err_out)
{
    if (!mc || !funcinst_ptr) {
        if (err_out) *err_out = DupString("invalid wasm function handle");
        return QY_WASM_ERR_TRAP;
    }
    const struct funcinst* fi = (const struct funcinst*)funcinst_ptr;
    const struct functype* ft = funcinst_functype(fi);
    if (!ft || nparams != ft->parameter.ntypes || nresults != ft->result.ntypes) {
        if (err_out) *err_out = DupString("wasm function arity mismatch");
        return QY_WASM_ERR_TRAP;
    }

    if (fi->is_host) {
        struct qy_wasm_hostfunc* hf = (struct qy_wasm_hostfunc*)fi->u.host.instance;
        if (!hf || !hf->cb) {
            if (err_out) *err_out = DupString("invalid host function");
            return QY_WASM_ERR_TRAP;
        }
        int cb_rc = hf->cb(hf->userdata, nparams, params, nresults, results);
        if (cb_rc != 0) {
            if (intr_cb != NULL) {
                int st = intr_cb(intr_userdata);
                if (st == 1) {
                    if (err_out) *err_out = DupString("plugin CPU budget exceeded");
                    return QY_WASM_ERR_TIMED_OUT;
                }
                if (st == 2) {
                    if (err_out) *err_out = DupString("plugin execution cancelled");
                    return QY_WASM_ERR_CANCELLED;
                }
            }
            return QY_WASM_ERR_HOST_EXCEPTION;
        }
        return QY_WASM_OK;
    }

    struct instance* inst = fi->u.wasm.instance;
    const uint32_t funcidx = fi->u.wasm.funcidx;

    struct exec_context ectx;
    exec_context_init(&ectx, inst, &mc->mctx);
    ectx.options.max_frames = QY_WASM_MAX_FRAMES;
    ectx.options.max_stackcells = QY_WASM_MAX_STACK_CELLS;
    if (intr_cb != NULL) {
        ectx.intrp = &g_always_interrupt;
    }

    struct val stack_in[16];
    struct val* toy_in = stack_in;
    if (nparams > 16) {
        toy_in = (struct val*)calloc(nparams, sizeof(struct val));
        if (!toy_in) {
            exec_context_clear(&ectx);
            if (err_out) *err_out = DupString("out of memory");
            return QY_WASM_ERR_OOM;
        }
    }
    for (uint32_t i = 0; i < nparams; ++i) {
        ValToToy(ft->parameter.types[i], &params[i], &toy_in[i]);
    }
    if (nparams > 0) {
        int push_ret = exec_push_vals(&ectx, &ft->parameter, toy_in);
        if (nparams > 16) free(toy_in);
        if (push_ret != 0) {
            exec_context_clear(&ectx);
            if (err_out) *err_out = DupString("WebAssembly stack allocation failed");
            return QY_WASM_ERR_OOM;
        }
    }

    int call_ret = instance_execute_func(&ectx, funcidx, &ft->parameter, &ft->result);
    qy_wasm_exec_status_t status = RunWithInterruptLoop(&ectx, call_ret, intr_cb, intr_userdata, err_out);

    if (status == QY_WASM_OK && nresults > 0) {
        struct val stack_out[8];
        struct val* toy_out = stack_out;
        if (nresults > 8) {
            toy_out = (struct val*)calloc(nresults, sizeof(struct val));
            if (!toy_out) {
                exec_context_clear(&ectx);
                if (err_out) *err_out = DupString("out of memory");
                return QY_WASM_ERR_OOM;
            }
        }
        exec_pop_vals(&ectx, &ft->result, toy_out);
        for (uint32_t i = 0; i < nresults; ++i) {
            ValFromToy(ft->result.types[i], &toy_out[i], &results[i]);
        }
        if (nresults > 8) free(toy_out);
    }

    exec_context_clear(&ectx);
    return status;
}
