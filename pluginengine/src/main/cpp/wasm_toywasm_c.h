// Copyright (c) 2026 qingye-plugin-reader contributors
// SPDX-License-Identifier: GPL-3.0-or-later

#ifndef PLUGIN_RUNTIME_WASM_TOYWASM_C_H
#define PLUGIN_RUNTIME_WASM_TOYWASM_C_H

#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

typedef struct qy_wasm_memctx qy_wasm_memctx_t;
typedef struct module qy_wasm_module_t;
typedef struct instance qy_wasm_instance_t;
typedef struct meminst qy_wasm_mem_t;
typedef struct tableinst qy_wasm_table_t;
typedef struct globalinst qy_wasm_global_t;
typedef struct qy_wasm_hostfunc qy_wasm_hostfunc_t;

typedef enum qy_wasm_valtype {
    QY_WASM_I32 = 0,
    QY_WASM_I64 = 1,
    QY_WASM_F32 = 2,
    QY_WASM_F64 = 3,
    QY_WASM_V128 = 4,
    QY_WASM_FUNCREF = 5,
    QY_WASM_EXTERNREF = 6,
    QY_WASM_UNKNOWN = 255
} qy_wasm_valtype_t;

typedef enum qy_wasm_extern_kind {
    QY_WASM_EXTERN_FUNC = 0,
    QY_WASM_EXTERN_TABLE = 1,
    QY_WASM_EXTERN_MEMORY = 2,
    QY_WASM_EXTERN_GLOBAL = 3,
    QY_WASM_EXTERN_UNKNOWN = 255
} qy_wasm_extern_kind_t;

typedef enum qy_wasm_exec_status {
    QY_WASM_OK = 0,
    QY_WASM_ERR_COMPILE = 1,
    QY_WASM_ERR_LINK = 2,
    QY_WASM_ERR_TRAP = 3,
    QY_WASM_ERR_HOST_EXCEPTION = 4,
    QY_WASM_ERR_TIMED_OUT = 5,
    QY_WASM_ERR_CANCELLED = 6,
    QY_WASM_ERR_OOM = 7
} qy_wasm_exec_status_t;

typedef struct qy_wasm_val {
    qy_wasm_valtype_t type;
    union {
        int32_t i32;
        int64_t i64;
        float f32;
        double f64;
        uint8_t v128[16];
        const void* funcref;
        void* externref;
    } u;
} qy_wasm_val_t;

typedef struct qy_wasm_import_desc {
    const char* module_name;
    uint32_t module_name_len;
    const char* name;
    uint32_t name_len;
    qy_wasm_extern_kind_t kind;
    /* For FUNC */
    uint32_t nparams;
    uint32_t nresults;
    /* For GLOBAL */
    qy_wasm_valtype_t val_type;
    bool is_mutable;
    /* For MEMORY / TABLE */
    uint32_t min_limit;
    uint32_t max_limit;
    bool has_max;
} qy_wasm_import_desc_t;

typedef struct qy_wasm_export_desc {
    const char* name;
    uint32_t name_len;
    qy_wasm_extern_kind_t kind;
    uint32_t index;
} qy_wasm_export_desc_t;

/* Returns 0 on success, non-zero to unwind due to host exception / interrupt. */
typedef int (*qy_wasm_host_cb_t)(
    void* userdata,
    uint32_t nparams,
    const qy_wasm_val_t* params,
    uint32_t nresults,
    qy_wasm_val_t* results);

/* Returns 0 = continue, 1 = timedOut, 2 = cancelled. */
typedef int (*qy_wasm_interrupt_cb_t)(void* userdata);

typedef struct qy_wasm_import_binding {
    const char* module_name;
    uint32_t module_name_len;
    const char* name;
    uint32_t name_len;
    qy_wasm_extern_kind_t kind;
    const void* funcinst_ptr;
    qy_wasm_hostfunc_t* hostfunc;
    qy_wasm_mem_t* mem;
    qy_wasm_table_t* table;
    qy_wasm_global_t* global;
} qy_wasm_import_binding_t;

/* Memory context (byte-level quota & tracking) */
qy_wasm_memctx_t* qy_wasm_memctx_create(size_t limit_bytes);
void qy_wasm_memctx_destroy(qy_wasm_memctx_t* mc);
size_t qy_wasm_memctx_allocated(const qy_wasm_memctx_t* mc);
size_t qy_wasm_memctx_limit(const qy_wasm_memctx_t* mc);

/* Error string free */
void qy_wasm_free_error(char* err);

/* Module */
int qy_wasm_module_create(
    qy_wasm_memctx_t* mc,
    const uint8_t* bytes,
    size_t len,
    qy_wasm_module_t** out,
    char** err_out);
void qy_wasm_module_destroy(qy_wasm_memctx_t* mc, qy_wasm_module_t* mod);
uint32_t qy_wasm_module_import_count(const qy_wasm_module_t* mod);
bool qy_wasm_module_get_import(
    const qy_wasm_module_t* mod,
    uint32_t idx,
    qy_wasm_import_desc_t* out);
bool qy_wasm_module_get_import_func_types(
    const qy_wasm_module_t* mod,
    uint32_t import_idx,
    qy_wasm_valtype_t* params_out,
    uint32_t params_cap,
    qy_wasm_valtype_t* results_out,
    uint32_t results_cap);
uint32_t qy_wasm_module_export_count(const qy_wasm_module_t* mod);
bool qy_wasm_module_get_export(
    const qy_wasm_module_t* mod,
    uint32_t idx,
    qy_wasm_export_desc_t* out);

/* Standalone Memory */
int qy_wasm_mem_create(
    qy_wasm_memctx_t* mc,
    uint32_t min_pages,
    bool has_max,
    uint32_t max_pages,
    qy_wasm_mem_t** out,
    char** err_out);
void qy_wasm_mem_destroy(qy_wasm_memctx_t* mc, qy_wasm_mem_t* mem);
int qy_wasm_mem_materialize(
    qy_wasm_mem_t* mem,
    uint8_t** data_out,
    size_t* byte_len_out,
    uint32_t* pages_out);
void qy_wasm_mem_info(
    const qy_wasm_mem_t* mem,
    uint8_t** data_out,
    size_t* byte_len_out,
    uint32_t* pages_out);
int qy_wasm_mem_grow(
    qy_wasm_mem_t* mem,
    uint32_t delta_pages,
    uint32_t* prev_pages_out);

/* Standalone / Borrowed Table */
int qy_wasm_table_create(
    qy_wasm_memctx_t* mc,
    qy_wasm_valtype_t elem_type,
    uint32_t min_size,
    bool has_max,
    uint32_t max_size,
    const qy_wasm_val_t* init_val,
    qy_wasm_table_t** out,
    char** err_out);
void qy_wasm_table_destroy(qy_wasm_memctx_t* mc, qy_wasm_table_t* tbl);
uint32_t qy_wasm_table_size(const qy_wasm_table_t* tbl);
qy_wasm_valtype_t qy_wasm_table_elem_type(const qy_wasm_table_t* tbl);
int qy_wasm_table_get(const qy_wasm_table_t* tbl, uint32_t idx, qy_wasm_val_t* out);
int qy_wasm_table_set(qy_wasm_table_t* tbl, uint32_t idx, const qy_wasm_val_t* val);
int qy_wasm_table_grow(
    qy_wasm_table_t* tbl,
    uint32_t delta,
    const qy_wasm_val_t* init_val,
    uint32_t* prev_size_out);

/* Standalone / Borrowed Global */
int qy_wasm_global_create(
    qy_wasm_memctx_t* mc,
    qy_wasm_valtype_t val_type,
    bool is_mutable,
    const qy_wasm_val_t* init_val,
    qy_wasm_global_t** out,
    char** err_out);
void qy_wasm_global_destroy(qy_wasm_memctx_t* mc, qy_wasm_global_t* glob);
void qy_wasm_global_type(
    const qy_wasm_global_t* glob,
    qy_wasm_valtype_t* type_out,
    bool* mutable_out);
void qy_wasm_global_get(const qy_wasm_global_t* glob, qy_wasm_val_t* out);
int qy_wasm_global_set(qy_wasm_global_t* glob, const qy_wasm_val_t* val);

/* Host Function */
int qy_wasm_hostfunc_create(
    qy_wasm_memctx_t* mc,
    const qy_wasm_module_t* mod,
    uint32_t import_idx,
    qy_wasm_host_cb_t cb,
    void* userdata,
    qy_wasm_hostfunc_t** out);
void qy_wasm_hostfunc_destroy(qy_wasm_memctx_t* mc, qy_wasm_hostfunc_t* hf);
const void* qy_wasm_hostfunc_ptr(const qy_wasm_hostfunc_t* hf);

/* Instance */
qy_wasm_exec_status_t qy_wasm_instance_create(
    qy_wasm_memctx_t* mc,
    const qy_wasm_module_t* mod,
    size_t nbindings,
    const qy_wasm_import_binding_t* bindings,
    qy_wasm_interrupt_cb_t intr_cb,
    void* intr_userdata,
    qy_wasm_instance_t** out,
    char** err_out);
void qy_wasm_instance_destroy(qy_wasm_instance_t* inst);

/*
 * Two-step instantiation: link (resolve imports, allocate, materialize memories) without running
 * element/data initialization or the start function, then run them. Lets the embedder register the
 * instance before any of its code runs. On run_init failure the instance is NOT destroyed.
 */
qy_wasm_exec_status_t qy_wasm_instance_link(
    qy_wasm_memctx_t* mc,
    const qy_wasm_module_t* mod,
    size_t nbindings,
    const qy_wasm_import_binding_t* bindings,
    qy_wasm_instance_t** out,
    char** err_out);
qy_wasm_exec_status_t qy_wasm_instance_run_init(
    qy_wasm_memctx_t* mc,
    qy_wasm_instance_t* inst,
    qy_wasm_interrupt_cb_t intr_cb,
    void* intr_userdata,
    char** err_out);

uint32_t qy_wasm_instance_table_count(const qy_wasm_instance_t* inst);
uint32_t qy_wasm_instance_global_count(const qy_wasm_instance_t* inst);

/*
 * Identity of whatever owns a function instance: the toywasm instance for wasm functions, the
 * qy_wasm_hostfunc_t for host functions. NULL for NULL.
 */
const void* qy_wasm_func_owner(const void* funcinst_ptr);

/* Sets a funcref global to null regardless of mutability (used to drop dangling references). */
void qy_wasm_global_clear_funcref(qy_wasm_global_t* glob);

const void* qy_wasm_instance_get_func(qy_wasm_instance_t* inst, uint32_t funcidx);
qy_wasm_mem_t* qy_wasm_instance_get_mem(qy_wasm_instance_t* inst, uint32_t memidx);
qy_wasm_table_t* qy_wasm_instance_get_table(qy_wasm_instance_t* inst, uint32_t tableidx);
qy_wasm_global_t* qy_wasm_instance_get_global(qy_wasm_instance_t* inst, uint32_t globalidx);

/* Function inspection & execution */
bool qy_wasm_func_signature(
    const void* funcinst_ptr,
    uint32_t* nparams_out,
    qy_wasm_valtype_t* params_out,
    uint32_t params_cap,
    uint32_t* nresults_out,
    qy_wasm_valtype_t* results_out,
    uint32_t results_cap);

qy_wasm_exec_status_t qy_wasm_func_call(
    qy_wasm_memctx_t* mc,
    const void* funcinst_ptr,
    uint32_t nparams,
    const qy_wasm_val_t* params,
    uint32_t nresults,
    qy_wasm_val_t* results,
    qy_wasm_interrupt_cb_t intr_cb,
    void* intr_userdata,
    char** err_out);

#ifdef __cplusplus
}
#endif

#endif // PLUGIN_RUNTIME_WASM_TOYWASM_C_H
