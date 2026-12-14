// Copyright (c) 2026 qingye-plugin-reader contributors
// SPDX-License-Identifier: GPL-3.0-or-later

#include "qjs_wasm.h"

#include <algorithm>
#include <cmath>
#include <cstring>
#include <limits>
#include <mutex>
#include <string>
#include <unordered_map>
#include <unordered_set>
#include <vector>

namespace qyplugin {

namespace {

constexpr size_t MAX_WASM_MODULE_BYTES = 32 * 1024 * 1024;
constexpr size_t MAX_EXTERN_REFS = 65536;

std::once_flag g_classIdsOnce;
JSClassID g_stateClassId = 0;
JSClassID g_moduleClassId = 0;
JSClassID g_instanceClassId = 0;
JSClassID g_memoryClassId = 0;
JSClassID g_tableClassId = 0;
JSClassID g_globalClassId = 0;
JSClassID g_funcClassId = 0;
JSClassID g_anchorClassId = 0;

void EnsureClassIdsAllocated()
{
    std::call_once(g_classIdsOnce, []() {
        JS_NewClassID(&g_stateClassId);
        JS_NewClassID(&g_moduleClassId);
        JS_NewClassID(&g_instanceClassId);
        JS_NewClassID(&g_memoryClassId);
        JS_NewClassID(&g_tableClassId);
        JS_NewClassID(&g_globalClassId);
        JS_NewClassID(&g_funcClassId);
        JS_NewClassID(&g_anchorClassId);
    });
}

struct QjsMemoryWrapper;
struct QjsInstanceWrapper;
struct QjsInstanceAnchor;

struct QjsWasmState {
    JSContext* ctx = nullptr;
    std::shared_ptr<WasmEngine> engine;

    JSValue moduleProto = JS_UNDEFINED;
    JSValue instanceProto = JS_UNDEFINED;
    JSValue memoryProto = JS_UNDEFINED;
    JSValue tableProto = JS_UNDEFINED;
    JSValue globalProto = JS_UNDEFINED;
    JSValue funcProto = JS_UNDEFINED;

    JSValue compileErrorCtor = JS_UNDEFINED;
    JSValue linkErrorCtor = JS_UNDEFINED;
    JSValue runtimeErrorCtor = JS_UNDEFINED;

    std::vector<QjsMemoryWrapper*> liveMemories;
    std::vector<QjsInstanceWrapper*> liveInstanceWrappers;
    std::vector<std::weak_ptr<WasmInstance>> liveInstances;
    /** Each live instance's anchor (non-owning; the anchor's finalizer removes its entry). */
    std::unordered_map<const WasmInstance*, QjsInstanceAnchor*> anchors;
    /** Function references that crossed into wasm with no instance to hold them; kept until shutdown. */
    std::vector<JSValue> pinnedFuncs;
    std::unordered_set<const void*> pinnedFuncPtrs;
    /** Instances whose anchor died while wasm was running; released once the outermost call returns. */
    std::vector<std::shared_ptr<WasmInstance>> deferredReleases;
    std::vector<JSValue> externRefs;

    bool shuttingDown = false;
};

struct QjsModuleWrapper {
    QjsWasmState* state = nullptr;
    std::shared_ptr<WasmModule> mod;
};

struct QjsMemoryWrapper {
    QjsWasmState* state = nullptr;
    std::shared_ptr<WasmMemory> mem;
    JSValue cachedBuffer = JS_UNDEFINED;
    uint8_t* lastPtr = nullptr;
    uint32_t lastPages = 0;
    JSValue importsAnchor = JS_UNDEFINED;
};

struct QjsTableWrapper {
    QjsWasmState* state = nullptr;
    std::shared_ptr<WasmTable> table;
    std::unordered_map<const void*, JSValue> funcWrappers;
    JSValue importsAnchor = JS_UNDEFINED;
};

struct QjsGlobalWrapper {
    QjsWasmState* state = nullptr;
    std::shared_ptr<WasmGlobal> global;
    JSValue funcRefVal = JS_UNDEFINED;
    JSValue importsAnchor = JS_UNDEFINED;
};

struct QjsFuncWrapper {
    QjsWasmState* state = nullptr;
    std::shared_ptr<WasmFunction> func;
    JSValue importsAnchor = JS_UNDEFINED;
};

struct QjsInstanceWrapper {
    QjsWasmState* state = nullptr;
    std::shared_ptr<WasmInstance> inst;
    JSValue exportsObj = JS_UNDEFINED;
    JSValue importsAnchor = JS_UNDEFINED;
};

/**
 * 每个实例一个 anchor（各包装里的 importsAnchor 字段指向它）：强持有 C++ 实例、它的 import 脚本值，
 * 以及函数引用流进本实例的其他实例的 anchor。能执行到这个实例的脚本对象（Instance、各项导出、
 * 由 funcref 生成的函数包装）都引用它，全是 GC 看得见的边，脚本里的环照常回收。
 * 被回收时先清掉宿主回调：此后若只剩 C++ 侧还拿着这个实例，再调宿主 import 只会抛错，
 * 不会调到已释放的脚本函数。
 */
struct QjsInstanceAnchor {
    QjsWasmState* state = nullptr;
    JSValue self = JS_UNDEFINED; // 不加引用：anchor 对象本身，供按实例查找
    std::shared_ptr<WasmInstance> inst;
    std::vector<JSValue> values;
    std::unordered_set<const void*> retainedPtrs;
};

void MemoryArrayBufferFree(JSRuntime* /*rt*/, void* opaque, void* ptr)
{
    // QuickJS 会对同一个 ArrayBuffer 调两次 free_func：JS_DetachArrayBuffer 时传原 data，
    // 之后 js_array_buffer_finalizer 不看 detached 标志，再传一次已被置空的 data。
    // holder 只在第一次释放；这里的 ArrayBuffer 都是非空 data（零长走 JS_NewArrayBufferCopy）。
    if (!ptr) return;
    auto* holder = static_cast<std::shared_ptr<WasmMemory>*>(opaque);
    delete holder;
}

void SyncMemoryWrapper(QjsMemoryWrapper* w)
{
    if (!w || !w->state || !w->state->ctx || !w->mem) return;
    if (JS_IsUndefined(w->cachedBuffer)) return;
    uint8_t* curPtr = nullptr;
    size_t curLen = 0;
    uint32_t curPages = 0;
    w->mem->info(curPtr, curLen, curPages);
    if (curPtr != w->lastPtr || curPages != w->lastPages) {
        JS_DetachArrayBuffer(w->state->ctx, w->cachedBuffer);
        JS_FreeValue(w->state->ctx, w->cachedBuffer);
        w->cachedBuffer = JS_UNDEFINED;
        w->lastPtr = nullptr;
        w->lastPages = 0;
    }
}

void SyncAllMemories(QjsWasmState* state)
{
    if (!state || state->shuttingDown) return;
    for (QjsMemoryWrapper* w : state->liveMemories) {
        SyncMemoryWrapper(w);
    }
}

std::string JsToStdString(JSContext* ctx, JSValueConst v)
{
    size_t len = 0;
    const char* raw = JS_ToCStringLen(ctx, &len, v);
    if (!raw) return "";
    std::string out(raw, len);
    JS_FreeCString(ctx, raw);
    return out;
}

JSValue ThrowWasmError(JSContext* ctx, JSValueConst ctor, const std::string& msg)
{
    JSValue msgVal = JS_NewStringLen(ctx, msg.c_str(), msg.size());
    if (JS_IsException(msgVal)) return JS_EXCEPTION;
    JSValue errObj = JS_CallConstructor(ctx, ctor, 1, &msgVal);
    JS_FreeValue(ctx, msgVal);
    if (JS_IsException(errObj)) return JS_EXCEPTION;
    return JS_Throw(ctx, errObj);
}

JSValue ThrowExecError(QjsWasmState* state, qy_wasm_exec_status_t status, const std::string& msg)
{
    JSContext* ctx = state->ctx;
    switch (status) {
        case QY_WASM_ERR_HOST_EXCEPTION: {
            JSValue pending = JS_GetException(ctx);
            if (!JS_IsNull(pending) && !JS_IsUndefined(pending)) return JS_Throw(ctx, pending);
            // 宿主回调已被清掉（实例的 anchor 已回收或会话在关闭），没有脚本异常可抛。
            return ThrowWasmError(ctx, state->runtimeErrorCtor,
                "WebAssembly host import is no longer available");
        }
        case QY_WASM_ERR_TIMED_OUT:
        case QY_WASM_ERR_CANCELLED:
            return JS_ThrowInternalError(ctx, "%s", msg.empty() ? "interrupted" : msg.c_str());
        case QY_WASM_ERR_LINK:
            return ThrowWasmError(ctx, state->linkErrorCtor, msg.empty() ? "WebAssembly link error" : msg);
        case QY_WASM_ERR_COMPILE:
            return ThrowWasmError(ctx, state->compileErrorCtor, msg.empty() ? "WebAssembly compile error" : msg);
        case QY_WASM_ERR_OOM:
            return JS_ThrowRangeError(ctx, "%s", msg.empty() ? "WebAssembly memory limit exceeded" : msg.c_str());
        case QY_WASM_ERR_TRAP:
        default:
            return ThrowWasmError(ctx, state->runtimeErrorCtor, msg.empty() ? "WebAssembly runtime error" : msg);
    }
}

bool ExtractWasmBytes(JSContext* ctx, JSValueConst val, std::vector<uint8_t>& out, std::string& typeErrOut)
{
    size_t size = 0;
    uint8_t* ptr = JS_GetArrayBuffer(ctx, &size, val);
    if (ptr) {
        if (size > MAX_WASM_MODULE_BYTES) {
            typeErrOut = "WebAssembly bytecode exceeds 32 MiB limit";
            return false;
        }
        out.assign(ptr, ptr + size);
        return true;
    }
    {
        JSValue exc = JS_GetException(ctx);
        const bool emptyAb = (size == 0) && (JS_IsNull(exc) || JS_IsUndefined(exc));
        JS_FreeValue(ctx, exc);
        if (emptyAb) {
            out.clear();
            return true;
        }
    }

    /* TypedArray or DataView */
    size_t byteOffset = 0;
    size_t byteLen = 0;
    size_t elemSize = 0;
    JSValue backing = JS_GetTypedArrayBuffer(ctx, val, &byteOffset, &byteLen, &elemSize);
    if (!JS_IsException(backing)) {
        size_t bufSize = 0;
        uint8_t* bufPtr = JS_GetArrayBuffer(ctx, &bufSize, backing);
        if (!bufPtr) {
            JSValue exc = JS_GetException(ctx);
            const bool emptyView = (bufSize == 0) && (JS_IsNull(exc) || JS_IsUndefined(exc));
            JS_FreeValue(ctx, exc);
            if (!emptyView) {
                JS_FreeValue(ctx, backing);
                typeErrOut = "detached or invalid TypedArray buffer";
                return false;
            }
        }
        if (byteOffset > bufSize || byteLen > bufSize - byteOffset) {
            JS_FreeValue(ctx, backing);
            typeErrOut = "invalid TypedArray view bounds";
            return false;
        }
        if (byteLen > MAX_WASM_MODULE_BYTES) {
            JS_FreeValue(ctx, backing);
            typeErrOut = "WebAssembly bytecode exceeds 32 MiB limit";
            return false;
        }
        out.clear();
        if (byteLen > 0 && bufPtr) {
            out.assign(bufPtr + byteOffset, bufPtr + byteOffset + byteLen);
        }
        JS_FreeValue(ctx, backing);
        return true;
    }
    JSValue ignored = JS_GetException(ctx);
    JS_FreeValue(ctx, ignored);

    /* Fallback for DataView (ArrayBuffer.isView(val)) */
    if (JS_IsObject(val)) {
        JSValue bufProp = JS_GetPropertyStr(ctx, val, "buffer");
        if (!JS_IsException(bufProp) && JS_IsObject(bufProp)) {
            // 先跑完 byteOffset / byteLength 的取值（可能是脚本 getter，里面能 memory.grow 让线性内存
            // realloc），再取底层指针并立即拷贝，中间不再执行任何脚本。
            JSValue offProp = JS_GetPropertyStr(ctx, val, "byteOffset");
            JSValue lenProp = JS_GetPropertyStr(ctx, val, "byteLength");
            int64_t offI64 = 0;
            int64_t lenI64 = 0;
            const bool okOff = !JS_IsException(offProp) && JS_IsNumber(offProp) && JS_ToInt64(ctx, &offI64, offProp) == 0;
            const bool okLen = !JS_IsException(lenProp) && JS_IsNumber(lenProp) && JS_ToInt64(ctx, &lenI64, lenProp) == 0;
            JS_FreeValue(ctx, offProp);
            JS_FreeValue(ctx, lenProp);
            size_t bufSize = 0;
            uint8_t* bufPtr = JS_GetArrayBuffer(ctx, &bufSize, bufProp);
            bool isBuf = (bufPtr != nullptr);
            if (!isBuf) {
                JSValue exc = JS_GetException(ctx);
                isBuf = (bufSize == 0) && (JS_IsNull(exc) || JS_IsUndefined(exc));
                JS_FreeValue(ctx, exc);
            }
            if (isBuf && okOff && okLen && offI64 >= 0 && lenI64 >= 0 &&
                static_cast<size_t>(offI64) <= bufSize &&
                static_cast<size_t>(lenI64) <= bufSize - static_cast<size_t>(offI64)) {
                if (static_cast<size_t>(lenI64) > MAX_WASM_MODULE_BYTES) {
                    JS_FreeValue(ctx, bufProp);
                    typeErrOut = "WebAssembly bytecode exceeds 32 MiB limit";
                    return false;
                }
                out.clear();
                if (lenI64 > 0 && bufPtr) {
                    out.assign(bufPtr + offI64, bufPtr + offI64 + lenI64);
                }
                JS_FreeValue(ctx, bufProp);
                return true;
            }
        }
        JS_FreeValue(ctx, bufProp);
    }

    typeErrOut = "Argument must be an ArrayBuffer or ArrayBufferView";
    return false;
}

bool ParseOptionalU32Prop(
    JSContext* ctx,
    JSValueConst obj,
    const char* name,
    bool required,
    bool& presentOut,
    uint32_t& valOut)
{
    presentOut = false;
    JSValue v = JS_GetPropertyStr(ctx, obj, name);
    if (JS_IsException(v)) return false;
    if (JS_IsUndefined(v)) {
        JS_FreeValue(ctx, v);
        if (required) {
            JS_ThrowTypeError(ctx, "Missing required descriptor property '%s'", name);
            return false;
        }
        return true;
    }
    double d = 0;
    if (JS_ToFloat64(ctx, &d, v) < 0) {
        JS_FreeValue(ctx, v);
        return false;
    }
    JS_FreeValue(ctx, v);
    if (!std::isfinite(d) || d < 0 || d > static_cast<double>(std::numeric_limits<uint32_t>::max())) {
        JS_ThrowRangeError(ctx, "Descriptor property '%s' out of range", name);
        return false;
    }
    presentOut = true;
    valOut = static_cast<uint32_t>(d);
    return true;
}

void* RegisterExternRef(QjsWasmState* state, JSValueConst val)
{
    if (JS_IsNull(val) || JS_IsUndefined(val)) {
        return nullptr;
    }
    if (state->externRefs.size() >= MAX_EXTERN_REFS) {
        return nullptr;
    }
    state->externRefs.push_back(JS_DupValue(state->ctx, val));
    return reinterpret_cast<void*>(static_cast<uintptr_t>(state->externRefs.size()));
}

JSValue LookupExternRef(QjsWasmState* state, void* token)
{
    if (!token || !state) return JS_NULL;
    uintptr_t idx1 = reinterpret_cast<uintptr_t>(token);
    if (idx1 == 0 || idx1 > state->externRefs.size()) return JS_NULL;
    return JS_DupValue(state->ctx, state->externRefs[idx1 - 1]);
}

JSValue CreateFuncJsObject(QjsWasmState* state, std::shared_ptr<WasmFunction> fn, JSValueConst importsAnchor = JS_UNDEFINED);

/** inst 的 anchor（不加引用）；没有时为 JS_UNDEFINED。 */
JSValue AnchorOf(QjsWasmState* state, const WasmInstance* inst)
{
    if (!state || !inst) return JS_UNDEFINED;
    auto it = state->anchors.find(inst);
    if (it == state->anchors.end() || !it->second) return JS_UNDEFINED;
    return it->second->self;
}

/**
 * 一个 WebAssembly 函数（funcVal）的引用要流进 sink 实例（作为调用参数、宿主 import 的返回值，
 * 或写进 sink 导出的 table / global）：wasm 可能把它存起来以后再调，所以让 sink 的 anchor
 * 持有该函数所属实例的 anchor（没有 anchor 时持有函数包装本身），sink 活多久它就活多久。
 * sink 为空或没有 anchor（还在实例化中）时退回到会话级保留，直到会话关闭。
 */
void RetainFuncrefIn(QjsWasmState* state, const WasmInstance* sink, JSValueConst funcVal)
{
    if (!state || state->shuttingDown) return;
    auto* fw = static_cast<QjsFuncWrapper*>(JS_GetOpaque(funcVal, g_funcClassId));
    if (!fw || !fw->func) return;
    const WasmInstance* src = fw->func->owner().get();
    if (src && src == sink) return;
    JSValueConst keep = JS_IsUndefined(fw->importsAnchor) ? funcVal : static_cast<JSValueConst>(fw->importsAnchor);
    const void* key = JS_VALUE_GET_PTR(keep);
    auto it = sink ? state->anchors.find(sink) : state->anchors.end();
    if (it != state->anchors.end() && it->second) {
        QjsInstanceAnchor* a = it->second;
        if (a->retainedPtrs.insert(key).second) a->values.push_back(JS_DupValue(state->ctx, keep));
        return;
    }
    if (state->pinnedFuncPtrs.insert(key).second) state->pinnedFuncs.push_back(JS_DupValue(state->ctx, keep));
}

bool JsToWasmVal(QjsWasmState* state, qy_wasm_valtype_t vt, JSValueConst jsVal, qy_wasm_val_t& out)
{
    JSContext* ctx = state->ctx;
    std::memset(&out, 0, sizeof(out));
    out.type = vt;
    switch (vt) {
        case QY_WASM_I32: {
            int32_t v = 0;
            if (JS_ToInt32(ctx, &v, jsVal) < 0) return false;
            out.u.i32 = v;
            return true;
        }
        case QY_WASM_I64: {
            int64_t v = 0;
            if (JS_ToBigInt64(ctx, &v, jsVal) < 0) return false;
            out.u.i64 = v;
            return true;
        }
        case QY_WASM_F32: {
            double d = 0;
            if (JS_ToFloat64(ctx, &d, jsVal) < 0) return false;
            out.u.f32 = static_cast<float>(d);
            return true;
        }
        case QY_WASM_F64: {
            double d = 0;
            if (JS_ToFloat64(ctx, &d, jsVal) < 0) return false;
            out.u.f64 = d;
            return true;
        }
        case QY_WASM_FUNCREF: {
            if (JS_IsNull(jsVal) || JS_IsUndefined(jsVal)) {
                out.u.funcref = nullptr;
                return true;
            }
            auto* fw = static_cast<QjsFuncWrapper*>(JS_GetOpaque(jsVal, g_funcClassId));
            if (!fw || !fw->func) {
                JS_ThrowTypeError(ctx, "funcref value must be null or an exported WebAssembly function");
                return false;
            }
            out.u.funcref = fw->func->raw();
            return true;
        }
        case QY_WASM_EXTERNREF: {
            if (JS_IsNull(jsVal) || JS_IsUndefined(jsVal)) {
                out.u.externref = nullptr;
                return true;
            }
            void* tok = RegisterExternRef(state, jsVal);
            if (!tok) {
                JS_ThrowRangeError(ctx, "WebAssembly externref table limit exceeded");
                return false;
            }
            out.u.externref = tok;
            return true;
        }
        case QY_WASM_V128:
        default:
            JS_ThrowTypeError(ctx, "v128 values cannot cross the JS/WebAssembly boundary");
            return false;
    }
}

JSValue WasmValToJs(QjsWasmState* state, const qy_wasm_val_t& v)
{
    JSContext* ctx = state->ctx;
    switch (v.type) {
        case QY_WASM_I32:
            return JS_NewInt32(ctx, v.u.i32);
        case QY_WASM_I64:
            return JS_NewBigInt64(ctx, v.u.i64);
        case QY_WASM_F32:
            return JS_NewFloat64(ctx, static_cast<double>(v.u.f32));
        case QY_WASM_F64:
            return JS_NewFloat64(ctx, v.u.f64);
        case QY_WASM_FUNCREF: {
            if (!v.u.funcref) return JS_NULL;
            // 按函数实例反查所属实例（没导出的函数也查得到），包装同时引用它的 anchor：
            // 拿着这个函数就拿着实例和它的宿主 import。
            std::shared_ptr<WasmInstance> owner = state->engine->ownerOf(v.u.funcref);
            if (!owner) {
                return JS_ThrowTypeError(ctx, "funcref refers to a WebAssembly instance that is no longer available");
            }
            JSValue anchor = AnchorOf(state, owner.get());
            return CreateFuncJsObject(
                state, std::make_shared<WasmFunction>(state->engine, std::move(owner), v.u.funcref), anchor);
        }
        case QY_WASM_EXTERNREF:
            return LookupExternRef(state, v.u.externref);
        case QY_WASM_V128:
        default:
            return JS_ThrowTypeError(ctx, "v128 values cannot cross the JS/WebAssembly boundary");
    }
}

/* ==================== Finalizers & GC Mark ==================== */

void ModuleFinalizer(JSRuntime* /*rt*/, JSValue val)
{
    auto* w = static_cast<QjsModuleWrapper*>(JS_GetOpaque(val, g_moduleClassId));
    delete w;
}

void MemoryFinalizer(JSRuntime* rt, JSValue val)
{
    auto* w = static_cast<QjsMemoryWrapper*>(JS_GetOpaque(val, g_memoryClassId));
    if (!w) return;
    if (w->state) {
        auto& vec = w->state->liveMemories;
        vec.erase(std::remove(vec.begin(), vec.end(), w), vec.end());
    }
    if (!JS_IsUndefined(w->importsAnchor)) {
        JS_FreeValueRT(rt, w->importsAnchor);
        w->importsAnchor = JS_UNDEFINED;
    }
    if (!JS_IsUndefined(w->cachedBuffer)) {
        // 脚本还拿着 memory.buffer 而 Memory 对象先被回收时，这块 ArrayBuffer 出了 liveMemories，
        // 之后扩容（导出函数仍持有实例与线性内存）SyncAllMemories 管不到它，会指向 realloc 前的旧内存。
        // 这里先 detach。state 非空说明 shutdown 还没跑、ctx 仍有效；同一轮 GC 里 buffer 已先被
        // finalize 时其 class_id 已清零，detach 什么也不做。
        if (w->state && w->state->ctx) {
            JS_DetachArrayBuffer(w->state->ctx, w->cachedBuffer);
        }
        JS_FreeValueRT(rt, w->cachedBuffer);
        w->cachedBuffer = JS_UNDEFINED;
    }
    delete w;
}

void MemoryGcMark(JSRuntime* rt, JSValueConst val, JS_MarkFunc* markFunc)
{
    auto* w = static_cast<QjsMemoryWrapper*>(JS_GetOpaque(val, g_memoryClassId));
    if (w && !JS_IsUndefined(w->cachedBuffer)) {
        JS_MarkValue(rt, w->cachedBuffer, markFunc);
    }
    if (w && !JS_IsUndefined(w->importsAnchor)) {
        JS_MarkValue(rt, w->importsAnchor, markFunc);
    }
}

void TableFinalizer(JSRuntime* rt, JSValue val)
{
    auto* w = static_cast<QjsTableWrapper*>(JS_GetOpaque(val, g_tableClassId));
    if (!w) return;
    for (auto& kv : w->funcWrappers) {
        JS_FreeValueRT(rt, kv.second);
    }
    w->funcWrappers.clear();
    if (!JS_IsUndefined(w->importsAnchor)) {
        JS_FreeValueRT(rt, w->importsAnchor);
        w->importsAnchor = JS_UNDEFINED;
    }
    delete w;
}

void TableGcMark(JSRuntime* rt, JSValueConst val, JS_MarkFunc* markFunc)
{
    auto* w = static_cast<QjsTableWrapper*>(JS_GetOpaque(val, g_tableClassId));
    if (!w) return;
    for (const auto& kv : w->funcWrappers) {
        JS_MarkValue(rt, kv.second, markFunc);
    }
    if (!JS_IsUndefined(w->importsAnchor)) {
        JS_MarkValue(rt, w->importsAnchor, markFunc);
    }
}

void GlobalFinalizer(JSRuntime* rt, JSValue val)
{
    auto* w = static_cast<QjsGlobalWrapper*>(JS_GetOpaque(val, g_globalClassId));
    if (!w) return;
    if (!JS_IsUndefined(w->funcRefVal)) {
        JS_FreeValueRT(rt, w->funcRefVal);
        w->funcRefVal = JS_UNDEFINED;
    }
    if (!JS_IsUndefined(w->importsAnchor)) {
        JS_FreeValueRT(rt, w->importsAnchor);
        w->importsAnchor = JS_UNDEFINED;
    }
    delete w;
}

void GlobalGcMark(JSRuntime* rt, JSValueConst val, JS_MarkFunc* markFunc)
{
    auto* w = static_cast<QjsGlobalWrapper*>(JS_GetOpaque(val, g_globalClassId));
    if (w && !JS_IsUndefined(w->funcRefVal)) {
        JS_MarkValue(rt, w->funcRefVal, markFunc);
    }
    if (w && !JS_IsUndefined(w->importsAnchor)) {
        JS_MarkValue(rt, w->importsAnchor, markFunc);
    }
}

void AnchorFinalizer(JSRuntime* rt, JSValue val)
{
    auto* a = static_cast<QjsInstanceAnchor*>(JS_GetOpaque(val, g_anchorClassId));
    if (!a) return;
    if (a->state && a->inst) {
        auto it = a->state->anchors.find(a->inst.get());
        if (it != a->state->anchors.end() && it->second == a) a->state->anchors.erase(it);
    }
    if (a->inst) a->inst->clearHostCallbacks();
    for (JSValue v : a->values) JS_FreeValueRT(rt, v);
    a->values.clear();
    if (a->inst && a->state && !a->state->shuttingDown && a->state->engine && a->state->engine->inCall()) {
        // wasm 还在执行（GC 发生在宿主回调里）：实例可能正被调用，等最外层调用返回再释放。
        a->state->deferredReleases.push_back(std::move(a->inst));
    }
    a->inst.reset();
    delete a;
}

void AnchorGcMark(JSRuntime* rt, JSValueConst val, JS_MarkFunc* markFunc)
{
    auto* a = static_cast<QjsInstanceAnchor*>(JS_GetOpaque(val, g_anchorClassId));
    if (!a) return;
    for (JSValue v : a->values) JS_MarkValue(rt, v, markFunc);
}

void FuncFinalizer(JSRuntime* rt, JSValue val)
{
    auto* w = static_cast<QjsFuncWrapper*>(JS_GetOpaque(val, g_funcClassId));
    if (!w) return;
    if (!JS_IsUndefined(w->importsAnchor)) {
        JS_FreeValueRT(rt, w->importsAnchor);
        w->importsAnchor = JS_UNDEFINED;
    }
    delete w;
}

void FuncGcMark(JSRuntime* rt, JSValueConst val, JS_MarkFunc* markFunc)
{
    auto* w = static_cast<QjsFuncWrapper*>(JS_GetOpaque(val, g_funcClassId));
    if (w && !JS_IsUndefined(w->importsAnchor)) {
        JS_MarkValue(rt, w->importsAnchor, markFunc);
    }
}

void InstanceFinalizer(JSRuntime* rt, JSValue val)
{
    auto* w = static_cast<QjsInstanceWrapper*>(JS_GetOpaque(val, g_instanceClassId));
    if (!w) return;
    if (w->state) {
        auto& vec = w->state->liveInstanceWrappers;
        vec.erase(std::remove(vec.begin(), vec.end(), w), vec.end());
    }
    if (!JS_IsUndefined(w->exportsObj)) {
        JS_FreeValueRT(rt, w->exportsObj);
        w->exportsObj = JS_UNDEFINED;
    }
    if (!JS_IsUndefined(w->importsAnchor)) {
        JS_FreeValueRT(rt, w->importsAnchor);
        w->importsAnchor = JS_UNDEFINED;
    }
    delete w;
}

void InstanceGcMark(JSRuntime* rt, JSValueConst val, JS_MarkFunc* markFunc)
{
    auto* w = static_cast<QjsInstanceWrapper*>(JS_GetOpaque(val, g_instanceClassId));
    if (!w) return;
    if (!JS_IsUndefined(w->exportsObj)) {
        JS_MarkValue(rt, w->exportsObj, markFunc);
    }
    if (!JS_IsUndefined(w->importsAnchor)) {
        JS_MarkValue(rt, w->importsAnchor, markFunc);
    }
}

/* ==================== Object Creation Helpers ==================== */

JSValue WrapModule(QjsWasmState* state, std::shared_ptr<WasmModule> mod)
{
    JSValue obj = JS_NewObjectProtoClass(state->ctx, state->moduleProto, g_moduleClassId);
    if (JS_IsException(obj)) return obj;
    auto* w = new QjsModuleWrapper();
    w->state = state;
    w->mod = std::move(mod);
    JS_SetOpaque(obj, w);
    return obj;
}

JSValue WrapMemory(QjsWasmState* state, std::shared_ptr<WasmMemory> mem, JSValueConst importsAnchor = JS_UNDEFINED)
{
    JSValue obj = JS_NewObjectProtoClass(state->ctx, state->memoryProto, g_memoryClassId);
    if (JS_IsException(obj)) return obj;
    auto* w = new QjsMemoryWrapper();
    w->state = state;
    w->mem = std::move(mem);
    if (!JS_IsUndefined(importsAnchor)) {
        w->importsAnchor = JS_DupValue(state->ctx, importsAnchor);
    }
    state->liveMemories.push_back(w);
    JS_SetOpaque(obj, w);
    return obj;
}

JSValue WrapTable(QjsWasmState* state, std::shared_ptr<WasmTable> tbl, JSValueConst importsAnchor = JS_UNDEFINED)
{
    JSValue obj = JS_NewObjectProtoClass(state->ctx, state->tableProto, g_tableClassId);
    if (JS_IsException(obj)) return obj;
    auto* w = new QjsTableWrapper();
    w->state = state;
    w->table = std::move(tbl);
    if (!JS_IsUndefined(importsAnchor)) {
        w->importsAnchor = JS_DupValue(state->ctx, importsAnchor);
    }
    JS_SetOpaque(obj, w);
    return obj;
}

JSValue WrapGlobal(QjsWasmState* state, std::shared_ptr<WasmGlobal> glob, JSValueConst funcRefVal = JS_UNDEFINED,
    JSValueConst importsAnchor = JS_UNDEFINED)
{
    JSValue obj = JS_NewObjectProtoClass(state->ctx, state->globalProto, g_globalClassId);
    if (JS_IsException(obj)) return obj;
    auto* w = new QjsGlobalWrapper();
    w->state = state;
    w->global = std::move(glob);
    if (!JS_IsUndefined(funcRefVal)) {
        w->funcRefVal = JS_DupValue(state->ctx, funcRefVal);
    }
    if (!JS_IsUndefined(importsAnchor)) {
        w->importsAnchor = JS_DupValue(state->ctx, importsAnchor);
    }
    JS_SetOpaque(obj, w);
    return obj;
}

JSValue WasmExportedFuncCall(
    JSContext* ctx,
    JSValueConst funcObj,
    JSValueConst /*thisVal*/,
    int argc,
    JSValueConst* argv,
    int flags)
{
    if ((flags & JS_CALL_FLAG_CONSTRUCTOR) != 0) {
        return JS_ThrowTypeError(ctx, "WebAssembly exported function is not a constructor");
    }
    auto* fw = static_cast<QjsFuncWrapper*>(JS_GetOpaque(funcObj, g_funcClassId));
    if (!fw || !fw->state || !fw->func) {
        return JS_ThrowTypeError(ctx, "invalid WebAssembly function");
    }

    QjsWasmState* state = fw->state;
    const auto& sig = fw->func->signature();
    std::vector<qy_wasm_val_t> params(sig.paramTypes.size());
    for (size_t i = 0; i < sig.paramTypes.size(); ++i) {
        JSValueConst arg = (static_cast<int>(i) < argc) ? argv[i] : JS_UNDEFINED;
        if (!JsToWasmVal(state, sig.paramTypes[i], arg, params[i])) {
            return JS_EXCEPTION;
        }
        if (sig.paramTypes[i] == QY_WASM_FUNCREF && params[i].u.funcref) {
            RetainFuncrefIn(state, fw->func->owner().get(), arg);
        }
    }

    std::vector<qy_wasm_val_t> results;
    std::string err;
    qy_wasm_exec_status_t st = fw->func->call(params, results, err);
    if (st != QY_WASM_OK) {
        return ThrowExecError(state, st, err);
    }

    if (results.empty()) {
        return JS_UNDEFINED;
    }
    if (results.size() == 1) {
        return WasmValToJs(state, results[0]);
    }
    JSValue arr = JS_NewArray(ctx);
    if (JS_IsException(arr)) return JS_EXCEPTION;
    for (size_t i = 0; i < results.size(); ++i) {
        JSValue item = WasmValToJs(state, results[i]);
        if (JS_IsException(item)) {
            JS_FreeValue(ctx, arr);
            return JS_EXCEPTION;
        }
        JS_SetPropertyUint32(ctx, arr, static_cast<uint32_t>(i), item);
    }
    return arr;
}

JSValue CreateFuncJsObject(QjsWasmState* state, std::shared_ptr<WasmFunction> fn, JSValueConst importsAnchor)
{
    JSValue obj = JS_NewObjectProtoClass(state->ctx, state->funcProto, g_funcClassId);
    if (JS_IsException(obj)) return obj;
    auto* fw = new QjsFuncWrapper();
    fw->state = state;
    fw->func = std::move(fn);
    if (!JS_IsUndefined(importsAnchor)) {
        fw->importsAnchor = JS_DupValue(state->ctx, importsAnchor);
    }
    JS_SetOpaque(obj, fw);
    JS_DefinePropertyValueStr(
        state->ctx,
        obj,
        "length",
        JS_NewUint32(state->ctx, static_cast<uint32_t>(fw->func->signature().paramTypes.size())),
        JS_PROP_CONFIGURABLE);
    return obj;
}

/* ==================== WebAssembly.Module ==================== */

JSValue JsModuleCtor(JSContext* ctx, JSValueConst newTarget, int argc, JSValueConst* argv, int /*magic*/, JSValue* funcData)
{
    if (!JS_IsFunction(ctx, newTarget)) {
        return JS_ThrowTypeError(ctx, "WebAssembly.Module must be called with 'new'");
    }
    auto* state = static_cast<QjsWasmState*>(JS_GetOpaque(funcData[0], g_stateClassId));
    if (!state) return JS_ThrowInternalError(ctx, "WebAssembly state unavailable");
    if (argc < 1) {
        return JS_ThrowTypeError(ctx, "WebAssembly.Module requires a BufferSource argument");
    }
    std::vector<uint8_t> bytes;
    std::string typeErr;
    if (!ExtractWasmBytes(ctx, argv[0], bytes, typeErr)) {
        return JS_ThrowTypeError(ctx, "%s", typeErr.c_str());
    }
    std::string err;
    bool isOom = false;
    auto mod = WasmModule::compile(state->engine, bytes.empty() ? nullptr : bytes.data(), bytes.size(), err, isOom);
    if (!mod) {
        if (isOom) {
            return JS_ThrowRangeError(ctx, "%s", err.c_str());
        }
        return ThrowWasmError(ctx, state->compileErrorCtor, err);
    }
    return WrapModule(state, std::move(mod));
}

JSValue JsModuleExports(JSContext* ctx, JSValueConst /*thisVal*/, int argc, JSValueConst* argv)
{
    if (argc < 1) return JS_ThrowTypeError(ctx, "WebAssembly.Module.exports requires a Module");
    auto* mw = static_cast<QjsModuleWrapper*>(JS_GetOpaque2(ctx, argv[0], g_moduleClassId));
    if (!mw || !mw->mod) return JS_EXCEPTION;
    JSValue arr = JS_NewArray(ctx);
    if (JS_IsException(arr)) return JS_EXCEPTION;
    const auto& exps = mw->mod->exports();
    for (size_t i = 0; i < exps.size(); ++i) {
        JSValue item = JS_NewObject(ctx);
        JS_SetPropertyStr(ctx, item, "name", JS_NewStringLen(ctx, exps[i].name.c_str(), exps[i].name.size()));
        JS_SetPropertyStr(ctx, item, "kind", JS_NewString(ctx, WasmExternKindName(exps[i].kind)));
        JS_SetPropertyUint32(ctx, arr, static_cast<uint32_t>(i), item);
    }
    return arr;
}

JSValue JsModuleImports(JSContext* ctx, JSValueConst /*thisVal*/, int argc, JSValueConst* argv)
{
    if (argc < 1) return JS_ThrowTypeError(ctx, "WebAssembly.Module.imports requires a Module");
    auto* mw = static_cast<QjsModuleWrapper*>(JS_GetOpaque2(ctx, argv[0], g_moduleClassId));
    if (!mw || !mw->mod) return JS_EXCEPTION;
    JSValue arr = JS_NewArray(ctx);
    if (JS_IsException(arr)) return JS_EXCEPTION;
    const auto& imps = mw->mod->imports();
    for (size_t i = 0; i < imps.size(); ++i) {
        JSValue item = JS_NewObject(ctx);
        JS_SetPropertyStr(ctx, item, "module", JS_NewStringLen(ctx, imps[i].moduleName.c_str(), imps[i].moduleName.size()));
        JS_SetPropertyStr(ctx, item, "name", JS_NewStringLen(ctx, imps[i].name.c_str(), imps[i].name.size()));
        JS_SetPropertyStr(ctx, item, "kind", JS_NewString(ctx, WasmExternKindName(imps[i].kind)));
        JS_SetPropertyUint32(ctx, arr, static_cast<uint32_t>(i), item);
    }
    return arr;
}

JSValue JsModuleCustomSections(JSContext* ctx, JSValueConst /*thisVal*/, int argc, JSValueConst* argv)
{
    if (argc < 2) return JS_ThrowTypeError(ctx, "WebAssembly.Module.customSections requires (module, sectionName)");
    auto* mw = static_cast<QjsModuleWrapper*>(JS_GetOpaque2(ctx, argv[0], g_moduleClassId));
    if (!mw || !mw->mod) return JS_EXCEPTION;
    std::string target = JsToStdString(ctx, argv[1]);
    auto sections = mw->mod->customSections(target);
    JSValue arr = JS_NewArray(ctx);
    if (JS_IsException(arr)) return JS_EXCEPTION;
    for (size_t i = 0; i < sections.size(); ++i) {
        JSValue ab = JS_NewArrayBufferCopy(
            ctx,
            sections[i].empty() ? nullptr : sections[i].data(),
            sections[i].size());
        if (JS_IsException(ab)) {
            JS_FreeValue(ctx, arr);
            return JS_EXCEPTION;
        }
        JS_SetPropertyUint32(ctx, arr, static_cast<uint32_t>(i), ab);
    }
    return arr;
}

/* ==================== WebAssembly.Memory ==================== */

JSValue JsMemoryCtor(JSContext* ctx, JSValueConst newTarget, int argc, JSValueConst* argv, int /*magic*/, JSValue* funcData)
{
    if (!JS_IsFunction(ctx, newTarget)) {
        return JS_ThrowTypeError(ctx, "WebAssembly.Memory must be called with 'new'");
    }
    auto* state = static_cast<QjsWasmState*>(JS_GetOpaque(funcData[0], g_stateClassId));
    if (!state) return JS_ThrowInternalError(ctx, "WebAssembly state unavailable");
    if (argc < 1 || !JS_IsObject(argv[0])) {
        return JS_ThrowTypeError(ctx, "WebAssembly.Memory requires a descriptor object");
    }
    bool hasInit = false;
    uint32_t initPages = 0;
    if (!ParseOptionalU32Prop(ctx, argv[0], "initial", true, hasInit, initPages)) {
        return JS_EXCEPTION;
    }
    bool hasMax = false;
    uint32_t maxPages = 0;
    if (!ParseOptionalU32Prop(ctx, argv[0], "maximum", false, hasMax, maxPages)) {
        return JS_EXCEPTION;
    }
    JSValue sharedVal = JS_GetPropertyStr(ctx, argv[0], "shared");
    if (JS_IsException(sharedVal)) return JS_EXCEPTION;
    const bool isShared = JS_ToBool(ctx, sharedVal) > 0;
    JS_FreeValue(ctx, sharedVal);
    if (isShared) {
        return JS_ThrowTypeError(ctx, "Shared WebAssembly.Memory is not supported in plugin sandbox");
    }

    std::string err;
    bool isRangeErr = false;
    auto mem = WasmMemory::create(state->engine, initPages, hasMax, maxPages, err, isRangeErr);
    if (!mem) {
        if (isRangeErr) return JS_ThrowRangeError(ctx, "%s", err.c_str());
        return JS_ThrowTypeError(ctx, "%s", err.c_str());
    }
    return WrapMemory(state, std::move(mem));
}

JSValue JsMemoryBufferGetter(JSContext* ctx, JSValueConst thisVal, int /*argc*/, JSValueConst* /*argv*/)
{
    auto* w = static_cast<QjsMemoryWrapper*>(JS_GetOpaque2(ctx, thisVal, g_memoryClassId));
    if (!w || !w->mem) return JS_EXCEPTION;

    uint8_t* data = nullptr;
    size_t byteLen = 0;
    uint32_t pages = 0;
    if (!w->mem->materialize(data, byteLen, pages)) {
        return JS_ThrowRangeError(ctx, "WebAssembly memory limit exceeded");
    }

    if (!JS_IsUndefined(w->cachedBuffer)) {
        if (w->lastPtr == data && w->lastPages == pages) {
            return JS_DupValue(ctx, w->cachedBuffer);
        }
        JS_DetachArrayBuffer(ctx, w->cachedBuffer);
        JS_FreeValue(ctx, w->cachedBuffer);
        w->cachedBuffer = JS_UNDEFINED;
    }

    JSValue ab = JS_UNDEFINED;
    if (byteLen == 0) {
        ab = JS_NewArrayBufferCopy(ctx, nullptr, 0);
    } else {
        auto* holder = new std::shared_ptr<WasmMemory>(w->mem);
        ab = JS_NewArrayBuffer(ctx, data, byteLen, &MemoryArrayBufferFree, holder, 0);
        if (JS_IsException(ab)) {
            delete holder;
            return JS_EXCEPTION;
        }
    }
    w->cachedBuffer = ab;
    w->lastPtr = data;
    w->lastPages = pages;
    return JS_DupValue(ctx, ab);
}

JSValue JsMemoryGrow(JSContext* ctx, JSValueConst thisVal, int argc, JSValueConst* argv)
{
    auto* w = static_cast<QjsMemoryWrapper*>(JS_GetOpaque2(ctx, thisVal, g_memoryClassId));
    if (!w || !w->mem) return JS_EXCEPTION;
    if (argc < 1) return JS_ThrowTypeError(ctx, "Memory.prototype.grow requires delta argument");
    double d = 0;
    if (JS_ToFloat64(ctx, &d, argv[0]) < 0) return JS_EXCEPTION;
    if (!std::isfinite(d) || d < 0 || d > 65536.0) {
        return JS_ThrowRangeError(ctx, "WebAssembly.Memory.grow delta out of range");
    }
    uint32_t delta = static_cast<uint32_t>(d);
    uint32_t prevPages = 0;
    if (!w->mem->grow(delta, prevPages)) {
        return JS_ThrowRangeError(ctx, "Unable to grow WebAssembly.Memory");
    }
    SyncAllMemories(w->state);
    return JS_NewUint32(ctx, prevPages);
}

/* ==================== WebAssembly.Table ==================== */

JSValue JsTableCtor(JSContext* ctx, JSValueConst newTarget, int argc, JSValueConst* argv, int /*magic*/, JSValue* funcData)
{
    if (!JS_IsFunction(ctx, newTarget)) {
        return JS_ThrowTypeError(ctx, "WebAssembly.Table must be called with 'new'");
    }
    auto* state = static_cast<QjsWasmState*>(JS_GetOpaque(funcData[0], g_stateClassId));
    if (!state) return JS_ThrowInternalError(ctx, "WebAssembly state unavailable");
    if (argc < 1 || !JS_IsObject(argv[0])) {
        return JS_ThrowTypeError(ctx, "WebAssembly.Table requires a descriptor object");
    }
    JSValue elemProp = JS_GetPropertyStr(ctx, argv[0], "element");
    if (JS_IsException(elemProp)) return JS_EXCEPTION;
    std::string elemStr = JsToStdString(ctx, elemProp);
    JS_FreeValue(ctx, elemProp);
    qy_wasm_valtype_t elemType = QY_WASM_UNKNOWN;
    if (!ParseWasmValTypeName(elemStr, elemType) ||
        (elemType != QY_WASM_FUNCREF && elemType != QY_WASM_EXTERNREF)) {
        return JS_ThrowTypeError(ctx, "WebAssembly.Table element must be 'anyfunc', 'funcref', or 'externref'");
    }

    bool hasInit = false;
    uint32_t initSize = 0;
    if (!ParseOptionalU32Prop(ctx, argv[0], "initial", true, hasInit, initSize)) {
        return JS_EXCEPTION;
    }
    bool hasMax = false;
    uint32_t maxSize = 0;
    if (!ParseOptionalU32Prop(ctx, argv[0], "maximum", false, hasMax, maxSize)) {
        return JS_EXCEPTION;
    }

    qy_wasm_val_t initVal {};
    initVal.type = elemType;
    const qy_wasm_val_t* initValPtr = nullptr;
    if (argc >= 2 && !JS_IsUndefined(argv[1])) {
        if (!JsToWasmVal(state, elemType, argv[1], initVal)) {
            return JS_EXCEPTION;
        }
        initValPtr = &initVal;
    }

    std::string err;
    bool isRangeErr = false;
    auto tbl = WasmTable::create(state->engine, elemType, initSize, hasMax, maxSize, initValPtr, err, isRangeErr);
    if (!tbl) {
        if (isRangeErr) return JS_ThrowRangeError(ctx, "%s", err.c_str());
        return JS_ThrowTypeError(ctx, "%s", err.c_str());
    }
    JSValue obj = WrapTable(state, std::move(tbl));
    if (!JS_IsException(obj) && argc >= 2 && elemType == QY_WASM_FUNCREF && initVal.u.funcref != nullptr) {
        auto* tw = static_cast<QjsTableWrapper*>(JS_GetOpaque(obj, g_tableClassId));
        if (tw) {
            auto it = tw->funcWrappers.find(initVal.u.funcref);
            if (it == tw->funcWrappers.end()) {
                tw->funcWrappers[initVal.u.funcref] = JS_DupValue(ctx, argv[1]);
            }
        }
    }
    return obj;
}

JSValue JsTableLengthGetter(JSContext* ctx, JSValueConst thisVal, int /*argc*/, JSValueConst* /*argv*/)
{
    auto* w = static_cast<QjsTableWrapper*>(JS_GetOpaque2(ctx, thisVal, g_tableClassId));
    if (!w || !w->table) return JS_EXCEPTION;
    return JS_NewUint32(ctx, w->table->size());
}

JSValue JsTableGet(JSContext* ctx, JSValueConst thisVal, int argc, JSValueConst* argv)
{
    auto* w = static_cast<QjsTableWrapper*>(JS_GetOpaque2(ctx, thisVal, g_tableClassId));
    if (!w || !w->table) return JS_EXCEPTION;
    if (argc < 1) return JS_ThrowTypeError(ctx, "Table.prototype.get requires an index");
    double d = 0;
    if (JS_ToFloat64(ctx, &d, argv[0]) < 0) return JS_EXCEPTION;
    if (!std::isfinite(d) || d < 0 || d >= static_cast<double>(w->table->size())) {
        return JS_ThrowRangeError(ctx, "Table index out of bounds");
    }
    qy_wasm_val_t v {};
    if (!w->table->get(static_cast<uint32_t>(d), v)) {
        return JS_ThrowRangeError(ctx, "Table index out of bounds");
    }
    if (v.type == QY_WASM_FUNCREF && v.u.funcref != nullptr) {
        auto it = w->funcWrappers.find(v.u.funcref);
        if (it != w->funcWrappers.end()) {
            return JS_DupValue(ctx, it->second);
        }
    }
    return WasmValToJs(w->state, v);
}

JSValue JsTableSet(JSContext* ctx, JSValueConst thisVal, int argc, JSValueConst* argv)
{
    auto* w = static_cast<QjsTableWrapper*>(JS_GetOpaque2(ctx, thisVal, g_tableClassId));
    if (!w || !w->table) return JS_EXCEPTION;
    if (argc < 1) return JS_ThrowTypeError(ctx, "Table.prototype.set requires an index");
    double d = 0;
    if (JS_ToFloat64(ctx, &d, argv[0]) < 0) return JS_EXCEPTION;
    if (!std::isfinite(d) || d < 0 || d >= static_cast<double>(w->table->size())) {
        return JS_ThrowRangeError(ctx, "Table index out of bounds");
    }
    qy_wasm_val_t v {};
    const qy_wasm_valtype_t et = w->table->elemType();
    JSValueConst valArg = argc >= 2 ? argv[1] : JS_NULL;
    if (!JsToWasmVal(w->state, et, valArg, v)) {
        return JS_EXCEPTION;
    }
    if (!w->table->set(static_cast<uint32_t>(d), v)) {
        return JS_ThrowRangeError(ctx, "Table index out of bounds");
    }
    if (et == QY_WASM_FUNCREF && v.u.funcref != nullptr) {
        auto it = w->funcWrappers.find(v.u.funcref);
        if (it != w->funcWrappers.end()) {
            JS_FreeValue(ctx, it->second);
        }
        w->funcWrappers[v.u.funcref] = JS_DupValue(ctx, valArg);
        // 导出的表在脚本丢掉表包装后仍随实例存活，引用要挂到所属实例上。
        if (w->table->owner()) RetainFuncrefIn(w->state, w->table->owner().get(), valArg);
    }
    return JS_UNDEFINED;
}

JSValue JsTableGrow(JSContext* ctx, JSValueConst thisVal, int argc, JSValueConst* argv)
{
    auto* w = static_cast<QjsTableWrapper*>(JS_GetOpaque2(ctx, thisVal, g_tableClassId));
    if (!w || !w->table) return JS_EXCEPTION;
    if (argc < 1) return JS_ThrowTypeError(ctx, "Table.prototype.grow requires delta argument");
    double d = 0;
    if (JS_ToFloat64(ctx, &d, argv[0]) < 0) return JS_EXCEPTION;
    if (!std::isfinite(d) || d < 0 || d > static_cast<double>(std::numeric_limits<uint32_t>::max())) {
        return JS_ThrowRangeError(ctx, "Table.grow delta out of range");
    }
    qy_wasm_val_t initVal {};
    const qy_wasm_valtype_t et = w->table->elemType();
    const qy_wasm_val_t* initPtr = nullptr;
    if (argc >= 2 && !JS_IsUndefined(argv[1])) {
        if (!JsToWasmVal(w->state, et, argv[1], initVal)) {
            return JS_EXCEPTION;
        }
        initPtr = &initVal;
    }
    uint32_t prev = 0;
    if (!w->table->grow(static_cast<uint32_t>(d), initPtr, prev)) {
        return JS_ThrowRangeError(ctx, "Unable to grow WebAssembly.Table");
    }
    if (argc >= 2 && et == QY_WASM_FUNCREF && initVal.u.funcref != nullptr) {
        auto it = w->funcWrappers.find(initVal.u.funcref);
        if (it != w->funcWrappers.end()) {
            JS_FreeValue(ctx, it->second);
        }
        w->funcWrappers[initVal.u.funcref] = JS_DupValue(ctx, argv[1]);
        if (w->table->owner()) RetainFuncrefIn(w->state, w->table->owner().get(), argv[1]);
    }
    return JS_NewUint32(ctx, prev);
}

/* ==================== WebAssembly.Global ==================== */

JSValue JsGlobalCtor(JSContext* ctx, JSValueConst newTarget, int argc, JSValueConst* argv, int /*magic*/, JSValue* funcData)
{
    if (!JS_IsFunction(ctx, newTarget)) {
        return JS_ThrowTypeError(ctx, "WebAssembly.Global must be called with 'new'");
    }
    auto* state = static_cast<QjsWasmState*>(JS_GetOpaque(funcData[0], g_stateClassId));
    if (!state) return JS_ThrowInternalError(ctx, "WebAssembly state unavailable");
    if (argc < 1 || !JS_IsObject(argv[0])) {
        return JS_ThrowTypeError(ctx, "WebAssembly.Global requires a descriptor object");
    }
    JSValue typeProp = JS_GetPropertyStr(ctx, argv[0], "value");
    if (JS_IsException(typeProp)) return JS_EXCEPTION;
    std::string typeStr = JsToStdString(ctx, typeProp);
    JS_FreeValue(ctx, typeProp);
    qy_wasm_valtype_t vt = QY_WASM_UNKNOWN;
    if (!ParseWasmValTypeName(typeStr, vt)) {
        return JS_ThrowTypeError(ctx, "Unsupported WebAssembly.Global value type '%s'", typeStr.c_str());
    }
    JSValue mutProp = JS_GetPropertyStr(ctx, argv[0], "mutable");
    if (JS_IsException(mutProp)) return JS_EXCEPTION;
    const bool isMutable = JS_ToBool(ctx, mutProp) > 0;
    JS_FreeValue(ctx, mutProp);

    qy_wasm_val_t initVal {};
    initVal.type = vt;
    if (argc >= 2 && !JS_IsUndefined(argv[1])) {
        if (!JsToWasmVal(state, vt, argv[1], initVal)) {
            return JS_EXCEPTION;
        }
    }

    std::string err;
    auto glob = WasmGlobal::create(state->engine, vt, isMutable, initVal, err);
    if (!glob) {
        return JS_ThrowRangeError(ctx, "%s", err.c_str());
    }
    JSValueConst retainedRef = (vt == QY_WASM_FUNCREF && argc >= 2 && !JS_IsNull(argv[1]) && !JS_IsUndefined(argv[1]))
        ? argv[1]
        : JS_UNDEFINED;
    return WrapGlobal(state, std::move(glob), retainedRef);
}

JSValue JsGlobalValueGetter(JSContext* ctx, JSValueConst thisVal, int /*argc*/, JSValueConst* /*argv*/)
{
    auto* w = static_cast<QjsGlobalWrapper*>(JS_GetOpaque2(ctx, thisVal, g_globalClassId));
    if (!w || !w->global) return JS_EXCEPTION;
    qy_wasm_val_t v = w->global->get();
    if (v.type == QY_WASM_FUNCREF && v.u.funcref != nullptr && !JS_IsUndefined(w->funcRefVal)) {
        return JS_DupValue(ctx, w->funcRefVal);
    }
    return WasmValToJs(w->state, v);
}

JSValue JsGlobalValueSetter(JSContext* ctx, JSValueConst thisVal, int argc, JSValueConst* argv)
{
    auto* w = static_cast<QjsGlobalWrapper*>(JS_GetOpaque2(ctx, thisVal, g_globalClassId));
    if (!w || !w->global) return JS_EXCEPTION;
    if (!w->global->isMutable()) {
        return JS_ThrowTypeError(ctx, "Cannot set value of immutable WebAssembly.Global");
    }
    qy_wasm_val_t v {};
    JSValueConst valArg = argc >= 1 ? argv[0] : JS_UNDEFINED;
    if (!JsToWasmVal(w->state, w->global->valType(), valArg, v)) {
        return JS_EXCEPTION;
    }
    w->global->set(v);
    if (w->global->valType() == QY_WASM_FUNCREF) {
        if (!JS_IsUndefined(w->funcRefVal)) {
            JS_FreeValue(ctx, w->funcRefVal);
            w->funcRefVal = JS_UNDEFINED;
        }
        if (v.u.funcref != nullptr && !JS_IsNull(valArg) && !JS_IsUndefined(valArg)) {
            w->funcRefVal = JS_DupValue(ctx, valArg);
            if (w->global->owner()) RetainFuncrefIn(w->state, w->global->owner().get(), valArg);
        }
    }
    return JS_UNDEFINED;
}

JSValue JsGlobalValueOf(JSContext* ctx, JSValueConst thisVal, int argc, JSValueConst* argv)
{
    return JsGlobalValueGetter(ctx, thisVal, argc, argv);
}

/* ==================== WebAssembly.Instance ==================== */

JSValue InstantiateModuleInternal(
    QjsWasmState* state,
    const std::shared_ptr<WasmModule>& mod,
    JSValueConst importObj)
{
    JSContext* ctx = state->ctx;
    const auto& imps = mod->imports();
    if (!imps.empty() && !JS_IsObject(importObj)) {
        return JS_ThrowTypeError(ctx, "WebAssembly.Instance requires an importObject for modules with imports");
    }

    std::vector<WasmImportValue> resolvedImports;
    resolvedImports.reserve(imps.size());
    std::vector<JSValue> retainedJs;
    // 宿主 import 返回的 funcref 要挂到导入它的实例上；实例建好后才填（start 期间为空，走会话级保留）。
    auto sinkSlot = std::make_shared<const WasmInstance*>(nullptr);

    auto cleanupRetained = [&]() {
        for (JSValue v : retainedJs) {
            JS_FreeValue(ctx, v);
        }
        retainedJs.clear();
    };

    for (const auto& imp : imps) {
        JSAtom modAtom = JS_NewAtomLen(ctx, imp.moduleName.data(), imp.moduleName.size());
        JSValue modNs = JS_GetProperty(ctx, importObj, modAtom);
        JS_FreeAtom(ctx, modAtom);
        if (JS_IsException(modNs)) {
            cleanupRetained();
            return JS_EXCEPTION;
        }
        if (!JS_IsObject(modNs)) {
            JS_FreeValue(ctx, modNs);
            cleanupRetained();
            return ThrowWasmError(ctx, state->linkErrorCtor,
                "Import object missing module '" + imp.moduleName + "'");
        }

        JSAtom nameAtom = JS_NewAtomLen(ctx, imp.name.data(), imp.name.size());
        JSValue val = JS_GetProperty(ctx, modNs, nameAtom);
        JS_FreeAtom(ctx, nameAtom);
        JS_FreeValue(ctx, modNs);
        if (JS_IsException(val)) {
            cleanupRetained();
            return JS_EXCEPTION;
        }

        WasmImportValue binding;
        binding.kind = imp.kind;

        if (imp.kind == QY_WASM_EXTERN_FUNC) {
            auto* fw = static_cast<QjsFuncWrapper*>(JS_GetOpaque(val, g_funcClassId));
            if (fw && fw->func) {
                binding.wasmFn = fw->func;
                retainedJs.push_back(val);
            } else if (JS_IsFunction(ctx, val)) {
                retainedJs.push_back(val);
                JSValue rawFn = val;
                std::vector<qy_wasm_valtype_t> resTypes = imp.resultTypes;
                binding.hostFn = [state, rawFn, resTypes, sinkSlot](
                    const std::vector<qy_wasm_val_t>& params,
                    std::vector<qy_wasm_val_t>& results) -> bool {
                    JSContext* c = state->ctx;
                    std::vector<JSValue> jsArgs;
                    jsArgs.reserve(params.size());
                    for (const auto& p : params) {
                        JSValue jv = WasmValToJs(state, p);
                        if (JS_IsException(jv)) {
                            for (JSValue a : jsArgs) JS_FreeValue(c, a);
                            return false;
                        }
                        jsArgs.push_back(jv);
                    }
                    // rawFn 平时由实例的 anchor 持有；调用期间自己再持有一份，
                    // 回调里触发 GC 回收了 anchor 也不会让正在执行的函数被释放。
                    JSValue fnRef = JS_DupValue(c, rawFn);
                    JSValue ret = JS_Call(
                        c,
                        fnRef,
                        JS_UNDEFINED,
                        static_cast<int>(jsArgs.size()),
                        jsArgs.empty() ? nullptr : jsArgs.data());
                    JS_FreeValue(c, fnRef);
                    for (JSValue a : jsArgs) JS_FreeValue(c, a);
                    if (JS_IsException(ret)) {
                        return false;
                    }
                    if (resTypes.empty()) {
                        JS_FreeValue(c, ret);
                        return true;
                    }
                    if (resTypes.size() == 1) {
                        bool ok = JsToWasmVal(state, resTypes[0], ret, results[0]);
                        if (ok && resTypes[0] == QY_WASM_FUNCREF && results[0].u.funcref) {
                            RetainFuncrefIn(state, *sinkSlot, ret);
                        }
                        JS_FreeValue(c, ret);
                        return ok;
                    }
                    /* Multi-value JS import return: expects iterable/array */
                    if (!JS_IsObject(ret)) {
                        JS_FreeValue(c, ret);
                        JS_ThrowTypeError(c, "Multi-value WebAssembly host import must return an array");
                        return false;
                    }
                    for (size_t ri = 0; ri < resTypes.size(); ++ri) {
                        JSValue elem = JS_GetPropertyUint32(c, ret, static_cast<uint32_t>(ri));
                        if (JS_IsException(elem)) {
                            JS_FreeValue(c, ret);
                            return false;
                        }
                        bool ok = JsToWasmVal(state, resTypes[ri], elem, results[ri]);
                        if (ok && resTypes[ri] == QY_WASM_FUNCREF && results[ri].u.funcref) {
                            RetainFuncrefIn(state, *sinkSlot, elem);
                        }
                        JS_FreeValue(c, elem);
                        if (!ok) {
                            JS_FreeValue(c, ret);
                            return false;
                        }
                    }
                    JS_FreeValue(c, ret);
                    return true;
                };
            } else {
                JS_FreeValue(ctx, val);
                cleanupRetained();
                return ThrowWasmError(ctx, state->linkErrorCtor,
                    "Import '" + imp.moduleName + "." + imp.name + "' is not a function");
            }
        } else if (imp.kind == QY_WASM_EXTERN_MEMORY) {
            auto* mw = static_cast<QjsMemoryWrapper*>(JS_GetOpaque(val, g_memoryClassId));
            if (!mw || !mw->mem) {
                JS_FreeValue(ctx, val);
                cleanupRetained();
                return ThrowWasmError(ctx, state->linkErrorCtor,
                    "Import '" + imp.moduleName + "." + imp.name + "' is not a WebAssembly.Memory");
            }
            binding.memory = mw->mem;
            retainedJs.push_back(val);
        } else if (imp.kind == QY_WASM_EXTERN_TABLE) {
            auto* tw = static_cast<QjsTableWrapper*>(JS_GetOpaque(val, g_tableClassId));
            if (!tw || !tw->table) {
                JS_FreeValue(ctx, val);
                cleanupRetained();
                return ThrowWasmError(ctx, state->linkErrorCtor,
                    "Import '" + imp.moduleName + "." + imp.name + "' is not a WebAssembly.Table");
            }
            binding.table = tw->table;
            retainedJs.push_back(val);
        } else if (imp.kind == QY_WASM_EXTERN_GLOBAL) {
            auto* gw = static_cast<QjsGlobalWrapper*>(JS_GetOpaque(val, g_globalClassId));
            if (gw && gw->global) {
                binding.global = gw->global;
                retainedJs.push_back(val);
            } else if (!imp.isMutable && (JS_IsNumber(val) || JS_IsBigInt(ctx, val) || imp.valType == QY_WASM_EXTERNREF || imp.valType == QY_WASM_FUNCREF)) {
                qy_wasm_val_t gv {};
                if (!JsToWasmVal(state, imp.valType, val, gv)) {
                    JS_FreeValue(ctx, val);
                    cleanupRetained();
                    return JS_EXCEPTION;
                }
                // funcref 初值：函数包装随实例的 anchor 一起保留，所属实例不会先于本实例释放。
                if (imp.valType == QY_WASM_FUNCREF && gv.u.funcref) {
                    retainedJs.push_back(val);
                } else {
                    JS_FreeValue(ctx, val);
                }
                std::string gerr;
                binding.global = WasmGlobal::create(state->engine, imp.valType, false, gv, gerr);
                if (!binding.global) {
                    cleanupRetained();
                    return ThrowWasmError(ctx, state->linkErrorCtor, gerr);
                }
            } else {
                JS_FreeValue(ctx, val);
                cleanupRetained();
                return ThrowWasmError(ctx, state->linkErrorCtor,
                    "Import '" + imp.moduleName + "." + imp.name + "' is not a valid WebAssembly.Global");
            }
        } else {
            JS_FreeValue(ctx, val);
            cleanupRetained();
            return ThrowWasmError(ctx, state->linkErrorCtor,
                "Unsupported import kind for '" + imp.moduleName + "." + imp.name + "'");
        }
        resolvedImports.push_back(std::move(binding));
    }

    qy_wasm_exec_status_t status = QY_WASM_OK;
    std::string err;
    auto inst = WasmInstance::instantiate(mod, resolvedImports, status, err);
    if (!inst) {
        cleanupRetained();
        return ThrowExecError(state, status, err);
    }

    JSValue importsAnchor = JS_NewObjectClass(ctx, g_anchorClassId);
    if (JS_IsException(importsAnchor)) {
        inst->clearHostCallbacks();
        cleanupRetained();
        return JS_EXCEPTION;
    }
    {
        auto* anchor = new QjsInstanceAnchor();
        anchor->state = state;
        anchor->self = importsAnchor;
        anchor->inst = inst;
        anchor->values = std::move(retainedJs);
        retainedJs.clear();
        JS_SetOpaque(importsAnchor, anchor);
        state->anchors[inst.get()] = anchor;
        *sinkSlot = inst.get();
    }

    JSValue exportsObj = JS_NewObjectProto(ctx, JS_NULL);
    if (JS_IsException(exportsObj)) {
        inst->clearHostCallbacks();
        if (!JS_IsUndefined(importsAnchor)) JS_FreeValue(ctx, importsAnchor);
        return JS_EXCEPTION;
    }

    for (const auto& ex : mod->exports()) {
        JSValue exVal = JS_UNDEFINED;
        switch (ex.kind) {
            case QY_WASM_EXTERN_FUNC: {
                auto fn = inst->getExportedFunction(ex.index);
                if (fn) exVal = CreateFuncJsObject(state, std::move(fn), importsAnchor);
                break;
            }
            case QY_WASM_EXTERN_MEMORY: {
                auto mem = inst->getExportedMemory(ex.index);
                if (mem) exVal = WrapMemory(state, std::move(mem), importsAnchor);
                break;
            }
            case QY_WASM_EXTERN_TABLE: {
                auto tbl = inst->getExportedTable(ex.index);
                if (tbl) exVal = WrapTable(state, std::move(tbl), importsAnchor);
                break;
            }
            case QY_WASM_EXTERN_GLOBAL: {
                auto glob = inst->getExportedGlobal(ex.index);
                if (glob) exVal = WrapGlobal(state, std::move(glob), JS_UNDEFINED, importsAnchor);
                break;
            }
            default:
                break;
        }
        if (JS_IsException(exVal)) {
            JS_FreeValue(ctx, exportsObj);
            inst->clearHostCallbacks();
            if (!JS_IsUndefined(importsAnchor)) JS_FreeValue(ctx, importsAnchor);
            return JS_EXCEPTION;
        }
        JSAtom atom = JS_NewAtomLen(ctx, ex.name.data(), ex.name.size());
        JS_DefinePropertyValue(ctx, exportsObj, atom, exVal, JS_PROP_ENUMERABLE);
        JS_FreeAtom(ctx, atom);
    }
    JS_PreventExtensions(ctx, exportsObj);

    JSValue obj = JS_NewObjectProtoClass(ctx, state->instanceProto, g_instanceClassId);
    if (JS_IsException(obj)) {
        JS_FreeValue(ctx, exportsObj);
        inst->clearHostCallbacks();
        if (!JS_IsUndefined(importsAnchor)) JS_FreeValue(ctx, importsAnchor);
        return JS_EXCEPTION;
    }
    state->liveInstances.erase(
        std::remove_if(state->liveInstances.begin(), state->liveInstances.end(),
            [](const std::weak_ptr<WasmInstance>& wp) { return wp.expired(); }),
        state->liveInstances.end());
    state->liveInstances.push_back(inst);

    auto* iw = new QjsInstanceWrapper();
    iw->state = state;
    iw->inst = std::move(inst);
    iw->exportsObj = exportsObj;
    iw->importsAnchor = importsAnchor;
    state->liveInstanceWrappers.push_back(iw);
    JS_SetOpaque(obj, iw);
    return obj;
}

JSValue JsInstanceCtor(JSContext* ctx, JSValueConst newTarget, int argc, JSValueConst* argv, int /*magic*/, JSValue* funcData)
{
    if (!JS_IsFunction(ctx, newTarget)) {
        return JS_ThrowTypeError(ctx, "WebAssembly.Instance must be called with 'new'");
    }
    auto* state = static_cast<QjsWasmState*>(JS_GetOpaque(funcData[0], g_stateClassId));
    if (!state) return JS_ThrowInternalError(ctx, "WebAssembly state unavailable");
    if (argc < 1) {
        return JS_ThrowTypeError(ctx, "WebAssembly.Instance requires a WebAssembly.Module");
    }
    auto* mw = static_cast<QjsModuleWrapper*>(JS_GetOpaque2(ctx, argv[0], g_moduleClassId));
    if (!mw || !mw->mod) return JS_EXCEPTION;
    JSValueConst importObj = argc >= 2 ? argv[1] : JS_UNDEFINED;
    return InstantiateModuleInternal(state, mw->mod, importObj);
}

JSValue JsInstanceExportsGetter(JSContext* ctx, JSValueConst thisVal, int /*argc*/, JSValueConst* /*argv*/)
{
    auto* w = static_cast<QjsInstanceWrapper*>(JS_GetOpaque2(ctx, thisVal, g_instanceClassId));
    if (!w) return JS_EXCEPTION;
    return JS_DupValue(ctx, w->exportsObj);
}

/* ==================== WebAssembly Static Functions ==================== */

JSValue MakeSettledPromise(JSContext* ctx, bool fulfilled, JSValue val)
{
    JSValue funcs[2] { JS_UNDEFINED, JS_UNDEFINED };
    JSValue promise = JS_NewPromiseCapability(ctx, funcs);
    if (JS_IsException(promise)) {
        JS_FreeValue(ctx, val);
        return JS_EXCEPTION;
    }
    JSValue r = JS_Call(ctx, funcs[fulfilled ? 0 : 1], JS_UNDEFINED, 1, &val);
    JS_FreeValue(ctx, r);
    JS_FreeValue(ctx, val);
    JS_FreeValue(ctx, funcs[0]);
    JS_FreeValue(ctx, funcs[1]);
    return promise;
}

JSValue JsValidate(JSContext* ctx, JSValueConst /*thisVal*/, int argc, JSValueConst* argv, int /*magic*/, JSValue* funcData)
{
    auto* state = static_cast<QjsWasmState*>(JS_GetOpaque(funcData[0], g_stateClassId));
    if (!state) return JS_ThrowInternalError(ctx, "WebAssembly state unavailable");
    if (argc < 1) {
        return JS_ThrowTypeError(ctx, "WebAssembly.validate requires a BufferSource");
    }
    std::vector<uint8_t> bytes;
    std::string typeErr;
    if (!ExtractWasmBytes(ctx, argv[0], bytes, typeErr)) {
        return JS_ThrowTypeError(ctx, "%s", typeErr.c_str());
    }
    bool valid = WasmModule::validate(state->engine, bytes.empty() ? nullptr : bytes.data(), bytes.size());
    return JS_NewBool(ctx, valid);
}

JSValue JsCompile(JSContext* ctx, JSValueConst /*thisVal*/, int argc, JSValueConst* argv, int /*magic*/, JSValue* funcData)
{
    auto* state = static_cast<QjsWasmState*>(JS_GetOpaque(funcData[0], g_stateClassId));
    if (!state) return JS_ThrowInternalError(ctx, "WebAssembly state unavailable");
    if (argc < 1) {
        JSValue err = JS_ThrowTypeError(ctx, "WebAssembly.compile requires a BufferSource");
        (void)err;
        return MakeSettledPromise(ctx, false, JS_GetException(ctx));
    }
    std::vector<uint8_t> bytes;
    std::string typeErr;
    if (!ExtractWasmBytes(ctx, argv[0], bytes, typeErr)) {
        JS_ThrowTypeError(ctx, "%s", typeErr.c_str());
        return MakeSettledPromise(ctx, false, JS_GetException(ctx));
    }
    std::string err;
    bool isOom = false;
    auto mod = WasmModule::compile(state->engine, bytes.empty() ? nullptr : bytes.data(), bytes.size(), err, isOom);
    if (!mod) {
        if (isOom) {
            JS_ThrowRangeError(ctx, "%s", err.c_str());
        } else {
            ThrowWasmError(ctx, state->compileErrorCtor, err);
        }
        return MakeSettledPromise(ctx, false, JS_GetException(ctx));
    }
    JSValue modObj = WrapModule(state, std::move(mod));
    if (JS_IsException(modObj)) {
        return MakeSettledPromise(ctx, false, JS_GetException(ctx));
    }
    return MakeSettledPromise(ctx, true, modObj);
}

JSValue JsInstantiate(JSContext* ctx, JSValueConst /*thisVal*/, int argc, JSValueConst* argv, int /*magic*/, JSValue* funcData)
{
    auto* state = static_cast<QjsWasmState*>(JS_GetOpaque(funcData[0], g_stateClassId));
    if (!state) return JS_ThrowInternalError(ctx, "WebAssembly state unavailable");
    if (argc < 1) {
        JS_ThrowTypeError(ctx, "WebAssembly.instantiate requires a Module or BufferSource");
        return MakeSettledPromise(ctx, false, JS_GetException(ctx));
    }
    JSValueConst importObj = argc >= 2 ? argv[1] : JS_UNDEFINED;

    /* Overload 1: WebAssembly.instantiate(module, importObject?) -> Promise<Instance> */
    auto* existingMod = static_cast<QjsModuleWrapper*>(JS_GetOpaque(argv[0], g_moduleClassId));
    if (existingMod && existingMod->mod) {
        JSValue instObj = InstantiateModuleInternal(state, existingMod->mod, importObj);
        if (JS_IsException(instObj)) {
            if (state->engine->checkInterrupt() != WasmInterruptStatus::None) {
                return JS_EXCEPTION;
            }
            return MakeSettledPromise(ctx, false, JS_GetException(ctx));
        }
        return MakeSettledPromise(ctx, true, instObj);
    }

    /* Overload 2: WebAssembly.instantiate(bytes, importObject?) -> Promise<{ module, instance }> */
    std::vector<uint8_t> bytes;
    std::string typeErr;
    if (!ExtractWasmBytes(ctx, argv[0], bytes, typeErr)) {
        JS_ThrowTypeError(ctx, "%s", typeErr.c_str());
        return MakeSettledPromise(ctx, false, JS_GetException(ctx));
    }
    std::string err;
    bool isOom = false;
    auto mod = WasmModule::compile(state->engine, bytes.empty() ? nullptr : bytes.data(), bytes.size(), err, isOom);
    if (!mod) {
        if (isOom) {
            JS_ThrowRangeError(ctx, "%s", err.c_str());
        } else {
            ThrowWasmError(ctx, state->compileErrorCtor, err);
        }
        return MakeSettledPromise(ctx, false, JS_GetException(ctx));
    }
    JSValue instObj = InstantiateModuleInternal(state, mod, importObj);
    if (JS_IsException(instObj)) {
        if (state->engine->checkInterrupt() != WasmInterruptStatus::None) {
            return JS_EXCEPTION;
        }
        return MakeSettledPromise(ctx, false, JS_GetException(ctx));
    }
    JSValue modObj = WrapModule(state, std::move(mod));
    if (JS_IsException(modObj)) {
        JS_FreeValue(ctx, instObj);
        return MakeSettledPromise(ctx, false, JS_GetException(ctx));
    }
    JSValue pair = JS_NewObject(ctx);
    JS_SetPropertyStr(ctx, pair, "module", modObj);
    JS_SetPropertyStr(ctx, pair, "instance", instObj);
    return MakeSettledPromise(ctx, true, pair);
}

void DefineGetter(JSContext* ctx, JSValueConst proto, const char* name, JSCFunction* getter)
{
    JSAtom atom = JS_NewAtom(ctx, name);
    JSValue getFn = JS_NewCFunction(ctx, getter, name, 0);
    JS_DefinePropertyGetSet(ctx, proto, atom, getFn, JS_UNDEFINED, JS_PROP_CONFIGURABLE);
    JS_FreeAtom(ctx, atom);
}

void DefineGetterSetter(JSContext* ctx, JSValueConst proto, const char* name, JSCFunction* getter, JSCFunction* setter)
{
    JSAtom atom = JS_NewAtom(ctx, name);
    JSValue getFn = JS_NewCFunction(ctx, getter, name, 0);
    JSValue setFn = JS_NewCFunction(ctx, setter, name, 1);
    JS_DefinePropertyGetSet(ctx, proto, atom, getFn, setFn, JS_PROP_CONFIGURABLE);
    JS_FreeAtom(ctx, atom);
}

} // namespace

class QjsWasmContext {
public:
    QjsWasmState state;
    JSValue stateCarrier = JS_UNDEFINED;

    ~QjsWasmContext()
    {
        shutdown();
    }

    void shutdown()
    {
        if (state.shuttingDown) return;
        state.shuttingDown = true;

        JSContext* ctx = state.ctx;
        if (state.engine) {
            state.engine->setBeforeHostCallHook(nullptr);
            state.engine->setAfterWasmExecHook(nullptr);
        }

        for (const auto& wp : state.liveInstances) {
            if (auto inst = wp.lock()) {
                inst->clearHostCallbacks();
            }
        }
        state.liveInstances.clear();

        // anchor 之后由 JS_FreeContext 的 GC 回收：先断开它们与 state 的联系。
        for (auto& kv : state.anchors) {
            if (kv.second) kv.second->state = nullptr;
        }
        state.anchors.clear();
        state.deferredReleases.clear();
        if (ctx) {
            for (JSValue v : state.pinnedFuncs) JS_FreeValue(ctx, v);
        }
        state.pinnedFuncs.clear();
        state.pinnedFuncPtrs.clear();

        // 释放 exports / imports 可能连带回收还没轮到的其他 Instance 包装（finalizer 会 delete 它），
        // 所以先把要释放的值全部取出、包装断开 state，再统一释放，释放期间不再碰任何包装。
        std::vector<JSValue> instanceValues;
        for (QjsInstanceWrapper* iw : state.liveInstanceWrappers) {
            if (!iw) continue;
            if (!JS_IsUndefined(iw->exportsObj)) instanceValues.push_back(iw->exportsObj);
            if (!JS_IsUndefined(iw->importsAnchor)) instanceValues.push_back(iw->importsAnchor);
            iw->exportsObj = JS_UNDEFINED;
            iw->importsAnchor = JS_UNDEFINED;
            iw->state = nullptr;
        }
        state.liveInstanceWrappers.clear();
        if (ctx) {
            for (JSValue v : instanceValues) JS_FreeValue(ctx, v);
        }

        for (QjsMemoryWrapper* mw : state.liveMemories) {
            if (!mw) continue;
            if (ctx && !JS_IsUndefined(mw->cachedBuffer)) {
                JS_DetachArrayBuffer(ctx, mw->cachedBuffer);
                JS_FreeValue(ctx, mw->cachedBuffer);
                mw->cachedBuffer = JS_UNDEFINED;
            }
            mw->state = nullptr;
        }
        state.liveMemories.clear();

        if (ctx) {
            for (JSValue v : state.externRefs) {
                JS_FreeValue(ctx, v);
            }
            state.externRefs.clear();

            auto freeVal = [ctx](JSValue& v) {
                if (!JS_IsUndefined(v)) {
                    JS_FreeValue(ctx, v);
                    v = JS_UNDEFINED;
                }
            };
            if (!JS_IsUndefined(stateCarrier)) {
                JS_SetOpaque(stateCarrier, nullptr);
                JS_FreeValue(ctx, stateCarrier);
                stateCarrier = JS_UNDEFINED;
            }
            freeVal(state.moduleProto);
            freeVal(state.instanceProto);
            freeVal(state.memoryProto);
            freeVal(state.tableProto);
            freeVal(state.globalProto);
            freeVal(state.funcProto);
            freeVal(state.compileErrorCtor);
            freeVal(state.linkErrorCtor);
            freeVal(state.runtimeErrorCtor);
        }
        state.ctx = nullptr;
    }
};

void QjsWasmContextDeleter::operator()(QjsWasmContext* ptr) const
{
    delete ptr;
}

QjsWasmContextPtr InstallQuickJsWebAssembly(
    JSContext* ctx,
    std::shared_ptr<WasmEngine> engine)
{
    EnsureClassIdsAllocated();
    JSRuntime* rt = JS_GetRuntime(ctx);

    static const JSClassDef kStateDef = { "WebAssembly.State", nullptr, nullptr, nullptr, nullptr };
    static const JSClassDef kModuleDef = { "WebAssembly.Module", &ModuleFinalizer, nullptr, nullptr, nullptr };
    static const JSClassDef kInstanceDef = { "WebAssembly.Instance", &InstanceFinalizer, &InstanceGcMark, nullptr, nullptr };
    static const JSClassDef kMemoryDef = { "WebAssembly.Memory", &MemoryFinalizer, &MemoryGcMark, nullptr, nullptr };
    static const JSClassDef kTableDef = { "WebAssembly.Table", &TableFinalizer, &TableGcMark, nullptr, nullptr };
    static const JSClassDef kGlobalDef = { "WebAssembly.Global", &GlobalFinalizer, &GlobalGcMark, nullptr, nullptr };
    static const JSClassDef kFuncDef = { "WebAssembly.Function", &FuncFinalizer, &FuncGcMark, &WasmExportedFuncCall, nullptr };
    static const JSClassDef kAnchorDef = { "WebAssembly.InstanceAnchor", &AnchorFinalizer, &AnchorGcMark, nullptr, nullptr };

    JS_NewClass(rt, g_stateClassId, &kStateDef);
    JS_NewClass(rt, g_moduleClassId, &kModuleDef);
    JS_NewClass(rt, g_instanceClassId, &kInstanceDef);
    JS_NewClass(rt, g_memoryClassId, &kMemoryDef);
    JS_NewClass(rt, g_tableClassId, &kTableDef);
    JS_NewClass(rt, g_globalClassId, &kGlobalDef);
    JS_NewClass(rt, g_funcClassId, &kFuncDef);
    JS_NewClass(rt, g_anchorClassId, &kAnchorDef);

    QjsWasmContextPtr holder(new QjsWasmContext());
    QjsWasmState* st = &holder->state;
    st->ctx = ctx;
    st->engine = std::move(engine);

    st->engine->setBeforeHostCallHook([st]() { SyncAllMemories(st); });
    st->engine->setAfterWasmExecHook([st]() {
        SyncAllMemories(st);
        if (!st->deferredReleases.empty() && !st->engine->inCall()) {
            auto released = std::move(st->deferredReleases);
            st->deferredReleases.clear();
        }
    });

    /* State carrier object passed via JS_NewCFunctionData. */
    holder->stateCarrier = JS_NewObjectClass(ctx, g_stateClassId);
    JS_SetOpaque(holder->stateCarrier, st);
    JSValue carrier = holder->stateCarrier;

    /* Prototypes */
    st->moduleProto = JS_NewObject(ctx);
    st->instanceProto = JS_NewObject(ctx);
    DefineGetter(ctx, st->instanceProto, "exports", &JsInstanceExportsGetter);

    st->memoryProto = JS_NewObject(ctx);
    DefineGetter(ctx, st->memoryProto, "buffer", &JsMemoryBufferGetter);
    JS_SetPropertyStr(ctx, st->memoryProto, "grow", JS_NewCFunction(ctx, &JsMemoryGrow, "grow", 1));

    st->tableProto = JS_NewObject(ctx);
    DefineGetter(ctx, st->tableProto, "length", &JsTableLengthGetter);
    JS_SetPropertyStr(ctx, st->tableProto, "get", JS_NewCFunction(ctx, &JsTableGet, "get", 1));
    JS_SetPropertyStr(ctx, st->tableProto, "set", JS_NewCFunction(ctx, &JsTableSet, "set", 2));
    JS_SetPropertyStr(ctx, st->tableProto, "grow", JS_NewCFunction(ctx, &JsTableGrow, "grow", 1));

    st->globalProto = JS_NewObject(ctx);
    DefineGetterSetter(ctx, st->globalProto, "value", &JsGlobalValueGetter, &JsGlobalValueSetter);
    JS_SetPropertyStr(ctx, st->globalProto, "valueOf", JS_NewCFunction(ctx, &JsGlobalValueOf, "valueOf", 0));

    JSValue globalObj = JS_GetGlobalObject(ctx);
    JSValue fnCtor = JS_GetPropertyStr(ctx, globalObj, "Function");
    st->funcProto = JS_GetPropertyStr(ctx, fnCtor, "prototype");
    JS_FreeValue(ctx, fnCtor);

    JS_SetClassProto(ctx, g_moduleClassId, JS_DupValue(ctx, st->moduleProto));
    JS_SetClassProto(ctx, g_instanceClassId, JS_DupValue(ctx, st->instanceProto));
    JS_SetClassProto(ctx, g_memoryClassId, JS_DupValue(ctx, st->memoryProto));
    JS_SetClassProto(ctx, g_tableClassId, JS_DupValue(ctx, st->tableProto));
    JS_SetClassProto(ctx, g_globalClassId, JS_DupValue(ctx, st->globalProto));
    JS_SetClassProto(ctx, g_funcClassId, JS_DupValue(ctx, st->funcProto));

    /* Standard Error subclasses */
    const char* kErrInit = R"JS(
(function() {
  class CompileError extends Error {
    constructor(msg) { super(msg); this.name = 'CompileError'; }
  }
  class LinkError extends Error {
    constructor(msg) { super(msg); this.name = 'LinkError'; }
  }
  class RuntimeError extends Error {
    constructor(msg) { super(msg); this.name = 'RuntimeError'; }
  }
  return { CompileError, LinkError, RuntimeError };
})();
)JS";
    JSValue errCtors = JS_Eval(ctx, kErrInit, std::strlen(kErrInit), "<wasm-errors>", JS_EVAL_TYPE_GLOBAL);
    if (!JS_IsException(errCtors)) {
        st->compileErrorCtor = JS_GetPropertyStr(ctx, errCtors, "CompileError");
        st->linkErrorCtor = JS_GetPropertyStr(ctx, errCtors, "LinkError");
        st->runtimeErrorCtor = JS_GetPropertyStr(ctx, errCtors, "RuntimeError");
        JS_FreeValue(ctx, errCtors);
    }

    /* Constructors */
    JSValue modCtor = JS_NewCFunctionData(ctx, &JsModuleCtor, 1, 0, 1, &carrier);
    JS_SetConstructorBit(ctx, modCtor, 1);
    JS_SetConstructor(ctx, modCtor, st->moduleProto);
    JS_SetPropertyStr(ctx, modCtor, "exports", JS_NewCFunction(ctx, &JsModuleExports, "exports", 1));
    JS_SetPropertyStr(ctx, modCtor, "imports", JS_NewCFunction(ctx, &JsModuleImports, "imports", 1));
    JS_SetPropertyStr(ctx, modCtor, "customSections", JS_NewCFunction(ctx, &JsModuleCustomSections, "customSections", 2));

    JSValue instCtor = JS_NewCFunctionData(ctx, &JsInstanceCtor, 1, 0, 1, &carrier);
    JS_SetConstructorBit(ctx, instCtor, 1);
    JS_SetConstructor(ctx, instCtor, st->instanceProto);

    JSValue memCtor = JS_NewCFunctionData(ctx, &JsMemoryCtor, 1, 0, 1, &carrier);
    JS_SetConstructorBit(ctx, memCtor, 1);
    JS_SetConstructor(ctx, memCtor, st->memoryProto);

    JSValue tblCtor = JS_NewCFunctionData(ctx, &JsTableCtor, 1, 0, 1, &carrier);
    JS_SetConstructorBit(ctx, tblCtor, 1);
    JS_SetConstructor(ctx, tblCtor, st->tableProto);

    JSValue globCtor = JS_NewCFunctionData(ctx, &JsGlobalCtor, 1, 0, 1, &carrier);
    JS_SetConstructorBit(ctx, globCtor, 1);
    JS_SetConstructor(ctx, globCtor, st->globalProto);

    /* WebAssembly namespace object */
    JSValue wasmNs = JS_NewObject(ctx);
    JS_SetPropertyStr(ctx, wasmNs, "Module", modCtor);
    JS_SetPropertyStr(ctx, wasmNs, "Instance", instCtor);
    JS_SetPropertyStr(ctx, wasmNs, "Memory", memCtor);
    JS_SetPropertyStr(ctx, wasmNs, "Table", tblCtor);
    JS_SetPropertyStr(ctx, wasmNs, "Global", globCtor);
    JS_SetPropertyStr(ctx, wasmNs, "CompileError", JS_DupValue(ctx, st->compileErrorCtor));
    JS_SetPropertyStr(ctx, wasmNs, "LinkError", JS_DupValue(ctx, st->linkErrorCtor));
    JS_SetPropertyStr(ctx, wasmNs, "RuntimeError", JS_DupValue(ctx, st->runtimeErrorCtor));
    JS_SetPropertyStr(ctx, wasmNs, "validate", JS_NewCFunctionData(ctx, &JsValidate, 1, 0, 1, &carrier));
    JS_SetPropertyStr(ctx, wasmNs, "compile", JS_NewCFunctionData(ctx, &JsCompile, 1, 0, 1, &carrier));
    JS_SetPropertyStr(ctx, wasmNs, "instantiate", JS_NewCFunctionData(ctx, &JsInstantiate, 1, 0, 1, &carrier));

    JS_SetPropertyStr(ctx, globalObj, "WebAssembly", wasmNs);
    JS_FreeValue(ctx, globalObj);

    return holder;
}

void ShutdownQuickJsWebAssembly(QjsWasmContext* wasmCtx)
{
    if (wasmCtx) {
        wasmCtx->shutdown();
    }
}

} // namespace qyplugin
