// Copyright (c) 2026 qingye-plugin-reader contributors
// SPDX-License-Identifier: GPL-3.0-or-later
//
// Included by py_guest.cpp (after pocketpy.h) because PocketPy v1.4.6 is a single-TU header.

#include "wasm_runtime.h"

#include <algorithm>
#include <cmath>
#include <cstring>
#include <exception>
#include <limits>
#include <memory>
#include <string>
#include <unordered_map>
#include <vector>

namespace qyplugin {

namespace {

constexpr size_t PY_MAX_WASM_BYTES = 32 * 1024 * 1024;
constexpr size_t PY_MAX_EXTERN_REFS = 65536;

template <typename T>
static T& PyObjGet(pkpy::PyVar obj)
{
    return reinterpret_cast<pkpy::Py_<T>*>(obj)->_value;
}

static void PyMarkObj(pkpy::PyVar obj)
{
    if (obj != nullptr && !pkpy::is_tagged(obj) && !obj->gc_marked) {
        obj->gc_marked = true;
        obj->_obj_gc_mark();
        if (obj->is_attr_valid()) {
            pkpy::_gc_mark_namedict(obj->_attr);
        }
    }
}

struct PyWasmCallbackBag {
    std::vector<pkpy::PyVar> callables;
};

struct PyWasmState {
    pkpy::VM* vm = nullptr;
    std::shared_ptr<WasmEngine> engine;
    std::vector<std::weak_ptr<WasmInstance>> liveInstances;
    std::unordered_map<const void*, std::weak_ptr<WasmInstance>> funcOwners;
    std::unordered_map<const WasmInstance*, std::weak_ptr<PyWasmCallbackBag>> instanceBags;
    pkpy::PyVar externRefsList = nullptr;
    pkpy::PyVar compileErrorCls = nullptr;
    pkpy::PyVar linkErrorCls = nullptr;
    pkpy::PyVar runtimeErrorCls = nullptr;
    std::exception_ptr pendingCppException;
    bool shuttingDown = false;

    void pruneExpired()
    {
        liveInstances.erase(
            std::remove_if(liveInstances.begin(), liveInstances.end(),
                [](const std::weak_ptr<WasmInstance>& wp) { return wp.expired(); }),
            liveInstances.end());
        for (auto it = funcOwners.begin(); it != funcOwners.end(); ) {
            if (it->second.expired()) it = funcOwners.erase(it);
            else ++it;
        }
        for (auto it = instanceBags.begin(); it != instanceBags.end(); ) {
            if (it->second.expired()) it = instanceBags.erase(it);
            else ++it;
        }
    }

    void shutdown()
    {
        if (shuttingDown) return;
        shuttingDown = true;
        for (const auto& wp : liveInstances) {
            if (auto inst = wp.lock()) {
                inst->clearHostCallbacks();
            }
        }
        liveInstances.clear();
        funcOwners.clear();
        instanceBags.clear();
        pendingCppException = nullptr;
        vm = nullptr;
    }
};

struct PyWasmHandle {
    enum class Kind { Module, Instance, Memory, Table, Global, Function };
    Kind kind = Kind::Module;
    std::shared_ptr<WasmModule> mod;
    std::shared_ptr<WasmInstance> inst;
    std::shared_ptr<WasmMemory> mem;
    std::shared_ptr<WasmTable> table;
    std::shared_ptr<WasmGlobal> glob;
    std::shared_ptr<WasmFunction> func;
    std::shared_ptr<PyWasmCallbackBag> cbBag;
    std::vector<std::shared_ptr<WasmInstance>> slotOwners;
    std::vector<std::shared_ptr<PyWasmCallbackBag>> slotBags;

    void _gc_mark() const
    {
        if (cbBag) {
            for (pkpy::PyVar v : cbBag->callables) {
                PyMarkObj(v);
            }
        }
        for (const auto& bag : slotBags) {
            if (bag) {
                for (pkpy::PyVar v : bag->callables) {
                    PyMarkObj(v);
                }
            }
        }
    }
};

static PyWasmState* RequirePyWasmState(pkpy::VM* vm, pkpy::ArgsView args)
{
    auto* st = pkpy::lambda_get_userdata<PyWasmState*>(args.begin());
    if (!st || !st->engine || st->shuttingDown) {
        vm->RuntimeError("WebAssembly runtime is not active");
    }
    return st;
}

static void RaisePyWasmError(pkpy::VM* vm, PyWasmState* st, pkpy::PyVar errCls, const std::string& msg)
{
    if (errCls != nullptr && errCls != vm->None) {
        pkpy::PyVar excObj = vm->call(errCls, pkpy::VAR(pkpy::Str(msg)));
        vm->_error(excObj);
    } else {
        vm->RuntimeError(msg);
    }
}

static void HandlePyWasmExecFailure(
    pkpy::VM* vm,
    PyWasmState* st,
    qy_wasm_exec_status_t status,
    const std::string& err)
{
    if (status == QY_WASM_ERR_HOST_EXCEPTION && st->pendingCppException) {
        std::exception_ptr ex = st->pendingCppException;
        st->pendingCppException = nullptr;
        std::rethrow_exception(ex);
    }
    if (status == QY_WASM_ERR_TIMED_OUT) {
        throw PyHardAbort { true, false, false };
    }
    if (status == QY_WASM_ERR_CANCELLED) {
        throw PyHardAbort { false, true, false };
    }
    if (status == QY_WASM_ERR_OOM) {
        vm->RuntimeError(err.empty() ? "WebAssembly memory limit exceeded" : err);
    }
    if (status == QY_WASM_ERR_LINK) {
        RaisePyWasmError(vm, st, st->linkErrorCls, err.empty() ? "WebAssembly link error" : err);
    }
    if (status == QY_WASM_ERR_COMPILE) {
        RaisePyWasmError(vm, st, st->compileErrorCls, err.empty() ? "WebAssembly compile error" : err);
    }
    RaisePyWasmError(vm, st, st->runtimeErrorCls, err.empty() ? "WebAssembly runtime error" : err);
}

static pkpy::PyVar MakePyBytes(pkpy::VM* vm, const uint8_t* data, size_t len)
{
    auto* copy = new unsigned char[len ? len : 1];
    if (len > 0 && data) {
        std::memcpy(copy, data, len);
    }
    return pkpy::VAR(pkpy::Bytes(copy, static_cast<int>(len)));
}

static bool ExtractPyBytes(pkpy::VM* vm, pkpy::PyVar obj, const uint8_t*& dataOut, size_t& lenOut)
{
    if (!pkpy::is_type(obj, pkpy::VM::tp_bytes)) {
        vm->TypeError("expected bytes for WebAssembly bytecode");
        return false;
    }
    pkpy::Bytes& b = pkpy::CAST(pkpy::Bytes&, obj);
    if (static_cast<size_t>(b.size()) > PY_MAX_WASM_BYTES) {
        vm->ValueError("WebAssembly bytecode exceeds 32 MiB limit");
        return false;
    }
    dataOut = b.size() > 0 ? reinterpret_cast<const uint8_t*>(b.data()) : nullptr;
    lenOut = static_cast<size_t>(b.size());
    return true;
}

static PyWasmHandle& ExpectHandle(pkpy::VM* vm, pkpy::PyVar obj, PyWasmHandle::Kind expectedKind, const char* name)
{
    if (!vm->is_user_type<PyWasmHandle>(obj)) {
        vm->TypeError(std::string("expected WebAssembly ") + name);
    }
    PyWasmHandle& h = PyObjGet<PyWasmHandle>(obj);
    if (h.kind != expectedKind) {
        vm->TypeError(std::string("expected WebAssembly ") + name);
    }
    return h;
}

static void* RegisterPyExternRef(pkpy::VM* vm, PyWasmState* st, pkpy::PyVar val)
{
    if (val == vm->None) return nullptr;
    pkpy::List& lst = pkpy::CAST(pkpy::List&, st->externRefsList);
    if (static_cast<size_t>(lst.size()) >= PY_MAX_EXTERN_REFS) {
        vm->RuntimeError("WebAssembly externref table limit exceeded");
    }
    lst.push_back(val);
    return reinterpret_cast<void*>(static_cast<uintptr_t>(lst.size()));
}

static pkpy::PyVar LookupPyExternRef(pkpy::VM* vm, PyWasmState* st, void* token)
{
    if (!token) return vm->None;
    uintptr_t idx1 = reinterpret_cast<uintptr_t>(token);
    pkpy::List& lst = pkpy::CAST(pkpy::List&, st->externRefsList);
    if (idx1 == 0 || idx1 > static_cast<uintptr_t>(lst.size())) {
        return vm->None;
    }
    return lst[static_cast<int>(idx1 - 1)];
}

static void PyToWasmVal(pkpy::VM* vm, PyWasmState* st, qy_wasm_valtype_t vt, pkpy::PyVar pyVal, qy_wasm_val_t& out)
{
    std::memset(&out, 0, sizeof(out));
    out.type = vt;
    switch (vt) {
        case QY_WASM_I32: {
            if (pkpy::is_int(pyVal)) {
                out.u.i32 = static_cast<int32_t>(pkpy::CAST(pkpy::i64, pyVal));
            } else if (pyVal == vm->True || pyVal == vm->False) {
                out.u.i32 = (pyVal == vm->True) ? 1 : 0;
            } else {
                vm->TypeError("expected int for WebAssembly i32");
            }
            return;
        }
        case QY_WASM_I64: {
            if (pkpy::is_int(pyVal)) {
                out.u.i64 = static_cast<int64_t>(pkpy::CAST(pkpy::i64, pyVal));
            } else if (pyVal == vm->True || pyVal == vm->False) {
                out.u.i64 = (pyVal == vm->True) ? 1 : 0;
            } else {
                vm->TypeError("expected int for WebAssembly i64");
            }
            return;
        }
        case QY_WASM_F32: {
            if (pkpy::is_float(pyVal)) {
                out.u.f32 = static_cast<float>(pkpy::CAST(pkpy::f64, pyVal));
            } else if (pkpy::is_int(pyVal)) {
                out.u.f32 = static_cast<float>(pkpy::CAST(pkpy::i64, pyVal));
            } else {
                vm->TypeError("expected float or int for WebAssembly f32");
            }
            return;
        }
        case QY_WASM_F64: {
            if (pkpy::is_float(pyVal)) {
                out.u.f64 = static_cast<double>(pkpy::CAST(pkpy::f64, pyVal));
            } else if (pkpy::is_int(pyVal)) {
                out.u.f64 = static_cast<double>(pkpy::CAST(pkpy::i64, pyVal));
            } else {
                vm->TypeError("expected float or int for WebAssembly f64");
            }
            return;
        }
        case QY_WASM_FUNCREF: {
            if (pyVal == vm->None) {
                out.u.funcref = nullptr;
                return;
            }
            PyWasmHandle& fh = ExpectHandle(vm, pyVal, PyWasmHandle::Kind::Function, "Function");
            out.u.funcref = fh.func ? fh.func->raw() : nullptr;
            return;
        }
        case QY_WASM_EXTERNREF: {
            out.u.externref = RegisterPyExternRef(vm, st, pyVal);
            return;
        }
        case QY_WASM_V128:
        default:
            vm->TypeError("v128 values cannot cross the Python/WebAssembly boundary");
            return;
    }
}

static pkpy::PyVar WasmValToPy(pkpy::VM* vm, PyWasmState* st, const qy_wasm_val_t& v)
{
    switch (v.type) {
        case QY_WASM_I32:
            return pkpy::VAR(static_cast<pkpy::i64>(v.u.i32));
        case QY_WASM_I64:
            return pkpy::VAR(static_cast<pkpy::i64>(v.u.i64));
        case QY_WASM_F32:
            return pkpy::VAR(static_cast<pkpy::f64>(v.u.f32));
        case QY_WASM_F64:
            return pkpy::VAR(static_cast<pkpy::f64>(v.u.f64));
        case QY_WASM_FUNCREF: {
            if (!v.u.funcref) return vm->None;
            std::shared_ptr<WasmInstance> owner;
            auto it = st->funcOwners.find(v.u.funcref);
            if (it != st->funcOwners.end()) {
                owner = it->second.lock();
            }
            std::shared_ptr<PyWasmCallbackBag> bag;
            if (owner) {
                auto bit = st->instanceBags.find(owner.get());
                if (bit != st->instanceBags.end()) {
                    bag = bit->second.lock();
                }
            }
            pkpy::PyVar handleObj = vm->new_user_object<PyWasmHandle>();
            PyWasmHandle& h = PyObjGet<PyWasmHandle>(handleObj);
            h.kind = PyWasmHandle::Kind::Function;
            h.func = std::make_shared<WasmFunction>(st->engine, std::move(owner), v.u.funcref);
            h.cbBag = std::move(bag);
            return handleObj;
        }
        case QY_WASM_EXTERNREF:
            return LookupPyExternRef(vm, st, v.u.externref);
        case QY_WASM_V128:
        default:
            vm->TypeError("v128 values cannot cross the Python/WebAssembly boundary");
            return vm->None;
    }
}

static pkpy::PyVar PyWasmRegisterErrors(pkpy::VM* vm, pkpy::ArgsView args)
{
    PyWasmState* st = RequirePyWasmState(vm, args);
    st->compileErrorCls = args[0];
    st->linkErrorCls = args[1];
    st->runtimeErrorCls = args[2];
    pkpy::PyVar mod = vm->_modules.try_get("__qingye_wasm_store__");
    if (mod != nullptr) {
        mod->attr().set("compile_err", args[0]);
        mod->attr().set("link_err", args[1]);
        mod->attr().set("runtime_err", args[2]);
    }
    return vm->None;
}

static pkpy::PyVar PyWasmValidate(pkpy::VM* vm, pkpy::ArgsView args)
{
    PyWasmState* st = RequirePyWasmState(vm, args);
    const uint8_t* data = nullptr;
    size_t len = 0;
    ExtractPyBytes(vm, args[0], data, len);
    return pkpy::VAR(WasmModule::validate(st->engine, data, len));
}

static pkpy::PyVar PyWasmCompile(pkpy::VM* vm, pkpy::ArgsView args)
{
    PyWasmState* st = RequirePyWasmState(vm, args);
    const uint8_t* data = nullptr;
    size_t len = 0;
    ExtractPyBytes(vm, args[0], data, len);
    std::string err;
    bool isOom = false;
    auto mod = WasmModule::compile(st->engine, data, len, err, isOom);
    if (!mod) {
        if (isOom) {
            vm->RuntimeError(err);
        }
        RaisePyWasmError(vm, st, st->compileErrorCls, err);
    }
    pkpy::PyVar obj = vm->new_user_object<PyWasmHandle>();
    PyWasmHandle& h = PyObjGet<PyWasmHandle>(obj);
    h.kind = PyWasmHandle::Kind::Module;
    h.mod = std::move(mod);
    return obj;
}

static pkpy::PyVar PyWasmModuleImports(pkpy::VM* vm, pkpy::ArgsView args)
{
    RequirePyWasmState(vm, args);
    PyWasmHandle& h = ExpectHandle(vm, args[0], PyWasmHandle::Kind::Module, "Module");
    pkpy::List out;
    for (const auto& imp : h.mod->imports()) {
        pkpy::Dict d(vm);
        d.set(pkpy::VAR(pkpy::Str("module")), pkpy::VAR(pkpy::Str(imp.moduleName)));
        d.set(pkpy::VAR(pkpy::Str("name")), pkpy::VAR(pkpy::Str(imp.name)));
        d.set(pkpy::VAR(pkpy::Str("kind")), pkpy::VAR(pkpy::Str(WasmExternKindName(imp.kind))));
        out.push_back(pkpy::VAR(std::move(d)));
    }
    return pkpy::VAR(std::move(out));
}

static pkpy::PyVar PyWasmModuleExports(pkpy::VM* vm, pkpy::ArgsView args)
{
    RequirePyWasmState(vm, args);
    PyWasmHandle& h = ExpectHandle(vm, args[0], PyWasmHandle::Kind::Module, "Module");
    pkpy::List out;
    for (const auto& ex : h.mod->exports()) {
        pkpy::Dict d(vm);
        d.set(pkpy::VAR(pkpy::Str("name")), pkpy::VAR(pkpy::Str(ex.name)));
        d.set(pkpy::VAR(pkpy::Str("kind")), pkpy::VAR(pkpy::Str(WasmExternKindName(ex.kind))));
        out.push_back(pkpy::VAR(std::move(d)));
    }
    return pkpy::VAR(std::move(out));
}

static pkpy::PyVar PyWasmModuleCustomSections(pkpy::VM* vm, pkpy::ArgsView args)
{
    RequirePyWasmState(vm, args);
    PyWasmHandle& h = ExpectHandle(vm, args[0], PyWasmHandle::Kind::Module, "Module");
    std::string target = pkpy::CAST(pkpy::Str&, args[1]).str();
    auto secs = h.mod->customSections(target);
    pkpy::List out;
    for (const auto& sec : secs) {
        out.push_back(MakePyBytes(vm, sec.empty() ? nullptr : sec.data(), sec.size()));
    }
    return pkpy::VAR(std::move(out));
}

static pkpy::PyVar PyWasmMemoryNew(pkpy::VM* vm, pkpy::ArgsView args)
{
    PyWasmState* st = RequirePyWasmState(vm, args);
    pkpy::i64 initVal = pkpy::CAST(pkpy::i64, args[0]);
    if (initVal < 0 || initVal > 65536) {
        vm->ValueError("Memory initial pages out of range (0..65536)");
    }
    bool hasMax = false;
    uint32_t maxPages = 65536;
    if (args[1] != vm->None) {
        pkpy::i64 maxVal = pkpy::CAST(pkpy::i64, args[1]);
        if (maxVal < 0 || maxVal > 65536) {
            vm->ValueError("Memory maximum pages out of range (0..65536)");
        }
        hasMax = true;
        maxPages = static_cast<uint32_t>(maxVal);
    }
    std::string err;
    bool isRangeErr = false;
    auto mem = WasmMemory::create(st->engine, static_cast<uint32_t>(initVal), hasMax, maxPages, err, isRangeErr);
    if (!mem) {
        if (isRangeErr) vm->ValueError(err);
        vm->RuntimeError(err);
    }
    pkpy::PyVar obj = vm->new_user_object<PyWasmHandle>();
    PyWasmHandle& h = PyObjGet<PyWasmHandle>(obj);
    h.kind = PyWasmHandle::Kind::Memory;
    h.mem = std::move(mem);
    return obj;
}

static pkpy::PyVar PyWasmMemorySize(pkpy::VM* vm, pkpy::ArgsView args)
{
    RequirePyWasmState(vm, args);
    PyWasmHandle& h = ExpectHandle(vm, args[0], PyWasmHandle::Kind::Memory, "Memory");
    return pkpy::VAR(static_cast<pkpy::i64>(h.mem->pageCount()));
}

static pkpy::PyVar PyWasmMemoryByteLength(pkpy::VM* vm, pkpy::ArgsView args)
{
    RequirePyWasmState(vm, args);
    PyWasmHandle& h = ExpectHandle(vm, args[0], PyWasmHandle::Kind::Memory, "Memory");
    return pkpy::VAR(static_cast<pkpy::i64>(h.mem->byteLength()));
}

static pkpy::PyVar PyWasmMemoryRead(pkpy::VM* vm, pkpy::ArgsView args)
{
    RequirePyWasmState(vm, args);
    PyWasmHandle& h = ExpectHandle(vm, args[0], PyWasmHandle::Kind::Memory, "Memory");
    pkpy::i64 offset = pkpy::CAST(pkpy::i64, args[1]);
    pkpy::i64 length = pkpy::CAST(pkpy::i64, args[2]);
    if (offset < 0 || length < 0) {
        vm->ValueError("Memory read offset and length must be non-negative");
    }
    uint8_t* data = nullptr;
    size_t byteLen = 0;
    uint32_t pages = 0;
    if (!h.mem->materialize(data, byteLen, pages)) {
        vm->RuntimeError("WebAssembly memory limit exceeded");
    }
    if (static_cast<size_t>(offset) > byteLen || static_cast<size_t>(length) > byteLen - static_cast<size_t>(offset)) {
        vm->IndexError("WebAssembly memory read out of bounds");
    }
    if (static_cast<size_t>(length) > PY_MAX_WASM_BYTES) {
        vm->ValueError("WebAssembly memory read exceeds 32 MiB limit");
    }
    return MakePyBytes(vm, length > 0 ? data + offset : nullptr, static_cast<size_t>(length));
}

static pkpy::PyVar PyWasmMemoryWrite(pkpy::VM* vm, pkpy::ArgsView args)
{
    RequirePyWasmState(vm, args);
    PyWasmHandle& h = ExpectHandle(vm, args[0], PyWasmHandle::Kind::Memory, "Memory");
    pkpy::i64 offset = pkpy::CAST(pkpy::i64, args[1]);
    if (offset < 0) {
        vm->ValueError("Memory write offset must be non-negative");
    }
    const uint8_t* src = nullptr;
    size_t srcLen = 0;
    ExtractPyBytes(vm, args[2], src, srcLen);
    uint8_t* data = nullptr;
    size_t byteLen = 0;
    uint32_t pages = 0;
    if (!h.mem->materialize(data, byteLen, pages)) {
        vm->RuntimeError("WebAssembly memory limit exceeded");
    }
    if (static_cast<size_t>(offset) > byteLen || srcLen > byteLen - static_cast<size_t>(offset)) {
        vm->IndexError("WebAssembly memory write out of bounds");
    }
    if (srcLen > 0) {
        std::memcpy(data + offset, src, srcLen);
    }
    return vm->None;
}

static pkpy::PyVar PyWasmMemoryGrow(pkpy::VM* vm, pkpy::ArgsView args)
{
    RequirePyWasmState(vm, args);
    PyWasmHandle& h = ExpectHandle(vm, args[0], PyWasmHandle::Kind::Memory, "Memory");
    pkpy::i64 delta = pkpy::CAST(pkpy::i64, args[1]);
    if (delta < 0 || delta > 65536) {
        vm->ValueError("Memory grow delta out of range");
    }
    uint32_t prev = 0;
    if (!h.mem->grow(static_cast<uint32_t>(delta), prev)) {
        vm->RuntimeError("Unable to grow WebAssembly Memory");
    }
    return pkpy::VAR(static_cast<pkpy::i64>(prev));
}

static pkpy::PyVar PyWasmTableNew(pkpy::VM* vm, pkpy::ArgsView args)
{
    PyWasmState* st = RequirePyWasmState(vm, args);
    std::string elemStr = pkpy::CAST(pkpy::Str&, args[0]).str();
    qy_wasm_valtype_t elemType = QY_WASM_UNKNOWN;
    if (!ParseWasmValTypeName(elemStr, elemType) ||
        (elemType != QY_WASM_FUNCREF && elemType != QY_WASM_EXTERNREF)) {
        vm->TypeError("Table element must be 'funcref', 'anyfunc', or 'externref'");
    }
    pkpy::i64 initVal = pkpy::CAST(pkpy::i64, args[1]);
    if (initVal < 0 || initVal > static_cast<pkpy::i64>(std::numeric_limits<uint32_t>::max())) {
        vm->ValueError("Table initial size out of range");
    }
    bool hasMax = false;
    uint32_t maxSize = std::numeric_limits<uint32_t>::max();
    if (args[2] != vm->None) {
        pkpy::i64 mv = pkpy::CAST(pkpy::i64, args[2]);
        if (mv < 0 || mv > static_cast<pkpy::i64>(std::numeric_limits<uint32_t>::max())) {
            vm->ValueError("Table maximum size out of range");
        }
        hasMax = true;
        maxSize = static_cast<uint32_t>(mv);
    }
    qy_wasm_val_t initElem {};
    initElem.type = elemType;
    const qy_wasm_val_t* initPtr = nullptr;
    if (args[3] != vm->None) {
        PyToWasmVal(vm, st, elemType, args[3], initElem);
        initPtr = &initElem;
    }
    std::string err;
    bool isRangeErr = false;
    auto tbl = WasmTable::create(
        st->engine, elemType, static_cast<uint32_t>(initVal), hasMax, maxSize, initPtr, err, isRangeErr);
    if (!tbl) {
        if (isRangeErr) vm->ValueError(err);
        vm->RuntimeError(err);
    }
    pkpy::PyVar obj = vm->new_user_object<PyWasmHandle>();
    PyWasmHandle& h = PyObjGet<PyWasmHandle>(obj);
    h.kind = PyWasmHandle::Kind::Table;
    h.table = std::move(tbl);
    if (elemType == QY_WASM_FUNCREF && args[3] != vm->None && vm->is_user_type<PyWasmHandle>(args[3])) {
        PyWasmHandle& fh = PyObjGet<PyWasmHandle>(args[3]);
        if (fh.kind == PyWasmHandle::Kind::Function && fh.func) {
            h.slotOwners.assign(static_cast<size_t>(initVal), fh.func->owner());
            h.slotBags.assign(static_cast<size_t>(initVal), fh.cbBag);
        }
    }
    return obj;
}

static pkpy::PyVar PyWasmTableLength(pkpy::VM* vm, pkpy::ArgsView args)
{
    RequirePyWasmState(vm, args);
    PyWasmHandle& h = ExpectHandle(vm, args[0], PyWasmHandle::Kind::Table, "Table");
    return pkpy::VAR(static_cast<pkpy::i64>(h.table->size()));
}

static pkpy::PyVar PyWasmTableGet(pkpy::VM* vm, pkpy::ArgsView args)
{
    PyWasmState* st = RequirePyWasmState(vm, args);
    PyWasmHandle& h = ExpectHandle(vm, args[0], PyWasmHandle::Kind::Table, "Table");
    pkpy::i64 idx = pkpy::CAST(pkpy::i64, args[1]);
    if (idx < 0 || static_cast<uint64_t>(idx) >= h.table->size()) {
        vm->IndexError("WebAssembly Table index out of bounds");
    }
    qy_wasm_val_t v {};
    if (!h.table->get(static_cast<uint32_t>(idx), v)) {
        vm->IndexError("WebAssembly Table index out of bounds");
    }
    return WasmValToPy(vm, st, v);
}

static pkpy::PyVar PyWasmTableSet(pkpy::VM* vm, pkpy::ArgsView args)
{
    PyWasmState* st = RequirePyWasmState(vm, args);
    PyWasmHandle& h = ExpectHandle(vm, args[0], PyWasmHandle::Kind::Table, "Table");
    pkpy::i64 idx = pkpy::CAST(pkpy::i64, args[1]);
    if (idx < 0 || static_cast<uint64_t>(idx) >= h.table->size()) {
        vm->IndexError("WebAssembly Table index out of bounds");
    }
    qy_wasm_val_t v {};
    PyToWasmVal(vm, st, h.table->elemType(), args[2], v);
    if (!h.table->set(static_cast<uint32_t>(idx), v)) {
        vm->IndexError("WebAssembly Table index out of bounds");
    }
    if (h.table->elemType() == QY_WASM_FUNCREF) {
        size_t pos = static_cast<size_t>(idx);
        if (pos >= h.slotOwners.size()) {
            h.slotOwners.resize(pos + 1);
            h.slotBags.resize(pos + 1);
        }
        if (args[2] != vm->None && vm->is_user_type<PyWasmHandle>(args[2])) {
            PyWasmHandle& fh = PyObjGet<PyWasmHandle>(args[2]);
            h.slotOwners[pos] = fh.func ? fh.func->owner() : nullptr;
            h.slotBags[pos] = fh.cbBag;
        } else {
            h.slotOwners[pos].reset();
            h.slotBags[pos].reset();
        }
    }
    return vm->None;
}

static pkpy::PyVar PyWasmTableGrow(pkpy::VM* vm, pkpy::ArgsView args)
{
    PyWasmState* st = RequirePyWasmState(vm, args);
    PyWasmHandle& h = ExpectHandle(vm, args[0], PyWasmHandle::Kind::Table, "Table");
    pkpy::i64 delta = pkpy::CAST(pkpy::i64, args[1]);
    if (delta < 0 || delta > static_cast<pkpy::i64>(std::numeric_limits<uint32_t>::max())) {
        vm->ValueError("Table grow delta out of range");
    }
    qy_wasm_val_t initVal {};
    initVal.type = h.table->elemType();
    const qy_wasm_val_t* initPtr = nullptr;
    if (args[2] != vm->None) {
        PyToWasmVal(vm, st, h.table->elemType(), args[2], initVal);
        initPtr = &initVal;
    }
    uint32_t prev = 0;
    if (!h.table->grow(static_cast<uint32_t>(delta), initPtr, prev)) {
        vm->RuntimeError("Unable to grow WebAssembly Table");
    }
    if (h.table->elemType() == QY_WASM_FUNCREF && delta > 0 &&
        args[2] != vm->None && vm->is_user_type<PyWasmHandle>(args[2])) {
        PyWasmHandle& fh = PyObjGet<PyWasmHandle>(args[2]);
        size_t newLen = static_cast<size_t>(prev) + static_cast<size_t>(delta);
        if (h.slotOwners.size() < newLen) {
            h.slotOwners.resize(newLen);
            h.slotBags.resize(newLen);
        }
        for (size_t i = static_cast<size_t>(prev); i < newLen; ++i) {
            h.slotOwners[i] = fh.func ? fh.func->owner() : nullptr;
            h.slotBags[i] = fh.cbBag;
        }
    }
    return pkpy::VAR(static_cast<pkpy::i64>(prev));
}

static pkpy::PyVar PyWasmGlobalNew(pkpy::VM* vm, pkpy::ArgsView args)
{
    PyWasmState* st = RequirePyWasmState(vm, args);
    std::string typeStr = pkpy::CAST(pkpy::Str&, args[0]).str();
    qy_wasm_valtype_t vt = QY_WASM_UNKNOWN;
    if (!ParseWasmValTypeName(typeStr, vt)) {
        vm->TypeError("Unsupported WebAssembly Global value type: " + typeStr);
    }
    bool isMutable = vm->py_bool(args[2]);
    qy_wasm_val_t initVal {};
    initVal.type = vt;
    if (args[1] != vm->None) {
        PyToWasmVal(vm, st, vt, args[1], initVal);
    }
    std::string err;
    auto glob = WasmGlobal::create(st->engine, vt, isMutable, initVal, err);
    if (!glob) {
        vm->RuntimeError(err);
    }
    pkpy::PyVar obj = vm->new_user_object<PyWasmHandle>();
    PyWasmHandle& h = PyObjGet<PyWasmHandle>(obj);
    h.kind = PyWasmHandle::Kind::Global;
    h.glob = std::move(glob);
    if (vt == QY_WASM_FUNCREF && args[1] != vm->None && vm->is_user_type<PyWasmHandle>(args[1])) {
        PyWasmHandle& fh = PyObjGet<PyWasmHandle>(args[1]);
        if (fh.kind == PyWasmHandle::Kind::Function && fh.func) {
            h.slotOwners = { fh.func->owner() };
            h.slotBags = { fh.cbBag };
        }
    }
    return obj;
}

static pkpy::PyVar PyWasmGlobalGet(pkpy::VM* vm, pkpy::ArgsView args)
{
    PyWasmState* st = RequirePyWasmState(vm, args);
    PyWasmHandle& h = ExpectHandle(vm, args[0], PyWasmHandle::Kind::Global, "Global");
    return WasmValToPy(vm, st, h.glob->get());
}

static pkpy::PyVar PyWasmGlobalSet(pkpy::VM* vm, pkpy::ArgsView args)
{
    PyWasmState* st = RequirePyWasmState(vm, args);
    PyWasmHandle& h = ExpectHandle(vm, args[0], PyWasmHandle::Kind::Global, "Global");
    if (!h.glob->isMutable()) {
        vm->TypeError("Cannot set value of immutable WebAssembly Global");
    }
    qy_wasm_val_t v {};
    PyToWasmVal(vm, st, h.glob->valType(), args[1], v);
    h.glob->set(v);
    if (h.glob->valType() == QY_WASM_FUNCREF) {
        if (args[1] != vm->None && vm->is_user_type<PyWasmHandle>(args[1])) {
            PyWasmHandle& fh = PyObjGet<PyWasmHandle>(args[1]);
            h.slotOwners = { fh.func ? fh.func->owner() : nullptr };
            h.slotBags = { fh.cbBag };
        } else {
            h.slotOwners.clear();
            h.slotBags.clear();
        }
    }
    return vm->None;
}

static pkpy::PyVar PyWasmGlobalInfo(pkpy::VM* vm, pkpy::ArgsView args)
{
    RequirePyWasmState(vm, args);
    PyWasmHandle& h = ExpectHandle(vm, args[0], PyWasmHandle::Kind::Global, "Global");
    return pkpy::VAR(pkpy::Tuple(
        pkpy::VAR(pkpy::Str(WasmValTypeName(h.glob->valType()))),
        pkpy::VAR(h.glob->isMutable())));
}

static pkpy::PyVar PyWasmInstantiate(pkpy::VM* vm, pkpy::ArgsView args)
{
    PyWasmState* st = RequirePyWasmState(vm, args);
    PyWasmHandle& modHandle = ExpectHandle(vm, args[0], PyWasmHandle::Kind::Module, "Module");
    pkpy::PyVar importsArg = args[1];

    const auto& expected = modHandle.mod->imports();
    if (!expected.empty() && !pkpy::is_type(importsArg, pkpy::VM::tp_dict)) {
        vm->TypeError("WebAssembly Instance requires an imports dict for modules with imports");
    }

    std::vector<WasmImportValue> resolved;
    resolved.reserve(expected.size());
    auto cbBag = std::make_shared<PyWasmCallbackBag>();

    for (const auto& imp : expected) {
        pkpy::Dict& topDict = pkpy::CAST(pkpy::Dict&, importsArg);
        pkpy::PyVar modNs = topDict.try_get(pkpy::VAR(pkpy::Str(imp.moduleName)));
        if (modNs == nullptr || !pkpy::is_type(modNs, pkpy::VM::tp_dict)) {
            RaisePyWasmError(vm, st, st->linkErrorCls, "Import dict missing module '" + imp.moduleName + "'");
        }
        pkpy::Dict& nsDict = pkpy::CAST(pkpy::Dict&, modNs);
        pkpy::PyVar val = nsDict.try_get(pkpy::VAR(pkpy::Str(imp.name)));
        if (val == nullptr) {
            RaisePyWasmError(vm, st, st->linkErrorCls,
                "Import dict missing '" + imp.moduleName + "." + imp.name + "'");
        }

        WasmImportValue binding;
        binding.kind = imp.kind;

        if (imp.kind == QY_WASM_EXTERN_FUNC) {
            if (vm->is_user_type<PyWasmHandle>(val) &&
                PyObjGet<PyWasmHandle>(val).kind == PyWasmHandle::Kind::Function) {
                binding.wasmFn = PyObjGet<PyWasmHandle>(val).func;
                if (PyObjGet<PyWasmHandle>(val).cbBag) {
                    for (pkpy::PyVar cv : PyObjGet<PyWasmHandle>(val).cbBag->callables) {
                        cbBag->callables.push_back(cv);
                    }
                }
            } else {
                if (!vm->py_callable(val)) {
                    RaisePyWasmError(vm, st, st->linkErrorCls,
                        "Import '" + imp.moduleName + "." + imp.name + "' must be callable");
                }
                pkpy::PyVar pyCallable = val;
                cbBag->callables.push_back(pyCallable);
                std::vector<qy_wasm_valtype_t> resTypes = imp.resultTypes;
                binding.hostFn = [st, pyCallable, resTypes](
                    const std::vector<qy_wasm_val_t>& params,
                    std::vector<qy_wasm_val_t>& results) -> bool {
                    pkpy::VM* vm = st->vm;
                    if (!vm) return false;
                    try {
                        std::vector<pkpy::PyVar> pyArgs;
                        pyArgs.reserve(params.size());
                        for (const auto& p : params) {
                            pyArgs.push_back(WasmValToPy(vm, st, p));
                        }
                        vm->s_data.push(pyCallable);
                        vm->s_data.push(pkpy::PY_NULL);
                        for (pkpy::PyVar a : pyArgs) {
                            vm->s_data.push(a);
                        }
                        pkpy::PyVar ret = vm->vectorcall(static_cast<int>(pyArgs.size()));
                        if (resTypes.empty()) {
                            return true;
                        }
                        if (resTypes.size() == 1) {
                            PyToWasmVal(vm, st, resTypes[0], ret, results[0]);
                            return true;
                        }
                        if (pkpy::is_type(ret, pkpy::VM::tp_tuple)) {
                            pkpy::Tuple& tup = pkpy::CAST(pkpy::Tuple&, ret);
                            if (static_cast<size_t>(tup.size()) != resTypes.size()) {
                                vm->ValueError("Multi-value host function return length mismatch");
                            }
                            for (size_t i = 0; i < resTypes.size(); ++i) {
                                PyToWasmVal(vm, st, resTypes[i], tup[static_cast<int>(i)], results[i]);
                            }
                            return true;
                        }
                        if (pkpy::is_type(ret, pkpy::VM::tp_list)) {
                            pkpy::List& lst = pkpy::CAST(pkpy::List&, ret);
                            if (static_cast<size_t>(lst.size()) != resTypes.size()) {
                                vm->ValueError("Multi-value host function return length mismatch");
                            }
                            for (size_t i = 0; i < resTypes.size(); ++i) {
                                PyToWasmVal(vm, st, resTypes[i], lst[static_cast<int>(i)], results[i]);
                            }
                            return true;
                        }
                        vm->TypeError("Multi-value WebAssembly host import must return a tuple or list");
                        return false;
                    } catch (...) {
                        st->pendingCppException = std::current_exception();
                        return false;
                    }
                };
            }
        } else if (imp.kind == QY_WASM_EXTERN_MEMORY) {
            if (!vm->is_user_type<PyWasmHandle>(val) ||
                PyObjGet<PyWasmHandle>(val).kind != PyWasmHandle::Kind::Memory) {
                RaisePyWasmError(vm, st, st->linkErrorCls,
                    "Import '" + imp.moduleName + "." + imp.name + "' must be a Memory");
            }
            binding.memory = PyObjGet<PyWasmHandle>(val).mem;
        } else if (imp.kind == QY_WASM_EXTERN_TABLE) {
            if (!vm->is_user_type<PyWasmHandle>(val) ||
                PyObjGet<PyWasmHandle>(val).kind != PyWasmHandle::Kind::Table) {
                RaisePyWasmError(vm, st, st->linkErrorCls,
                    "Import '" + imp.moduleName + "." + imp.name + "' must be a Table");
            }
            binding.table = PyObjGet<PyWasmHandle>(val).table;
        } else if (imp.kind == QY_WASM_EXTERN_GLOBAL) {
            if (vm->is_user_type<PyWasmHandle>(val) &&
                PyObjGet<PyWasmHandle>(val).kind == PyWasmHandle::Kind::Global) {
                binding.global = PyObjGet<PyWasmHandle>(val).glob;
            } else if (!imp.isMutable) {
                qy_wasm_val_t gv {};
                PyToWasmVal(vm, st, imp.valType, val, gv);
                std::string gerr;
                binding.global = WasmGlobal::create(st->engine, imp.valType, false, gv, gerr);
                if (!binding.global) {
                    RaisePyWasmError(vm, st, st->linkErrorCls, gerr);
                }
            } else {
                RaisePyWasmError(vm, st, st->linkErrorCls,
                    "Import '" + imp.moduleName + "." + imp.name + "' must be a Global");
            }
        }
        resolved.push_back(std::move(binding));
    }

    qy_wasm_exec_status_t status = QY_WASM_OK;
    std::string err;
    auto inst = WasmInstance::instantiate(modHandle.mod, resolved, status, err);
    if (!inst) {
        HandlePyWasmExecFailure(vm, st, status, err);
    }

    st->pruneExpired();

    pkpy::PyVar instObj = vm->new_user_object<PyWasmHandle>();
    PyWasmHandle& ih = PyObjGet<PyWasmHandle>(instObj);
    ih.kind = PyWasmHandle::Kind::Instance;
    ih.inst = inst;
    ih.cbBag = cbBag;
    st->liveInstances.push_back(inst);
    st->instanceBags[inst.get()] = cbBag;

    pkpy::List exportsList;
    for (const auto& ex : modHandle.mod->exports()) {
        pkpy::PyVar itemObj = vm->None;
        switch (ex.kind) {
            case QY_WASM_EXTERN_FUNC: {
                auto fn = inst->getExportedFunction(ex.index);
                if (fn) {
                    st->funcOwners[fn->raw()] = inst;
                    itemObj = vm->new_user_object<PyWasmHandle>();
                    PyWasmHandle& fh = PyObjGet<PyWasmHandle>(itemObj);
                    fh.kind = PyWasmHandle::Kind::Function;
                    fh.func = std::move(fn);
                    fh.cbBag = cbBag;
                }
                break;
            }
            case QY_WASM_EXTERN_MEMORY: {
                auto mem = inst->getExportedMemory(ex.index);
                if (mem) {
                    itemObj = vm->new_user_object<PyWasmHandle>();
                    PyWasmHandle& mh = PyObjGet<PyWasmHandle>(itemObj);
                    mh.kind = PyWasmHandle::Kind::Memory;
                    mh.mem = std::move(mem);
                }
                break;
            }
            case QY_WASM_EXTERN_TABLE: {
                auto tbl = inst->getExportedTable(ex.index);
                if (tbl) {
                    itemObj = vm->new_user_object<PyWasmHandle>();
                    PyWasmHandle& th = PyObjGet<PyWasmHandle>(itemObj);
                    th.kind = PyWasmHandle::Kind::Table;
                    th.table = std::move(tbl);
                }
                break;
            }
            case QY_WASM_EXTERN_GLOBAL: {
                auto glob = inst->getExportedGlobal(ex.index);
                if (glob) {
                    itemObj = vm->new_user_object<PyWasmHandle>();
                    PyWasmHandle& gh = PyObjGet<PyWasmHandle>(itemObj);
                    gh.kind = PyWasmHandle::Kind::Global;
                    gh.glob = std::move(glob);
                }
                break;
            }
            default:
                break;
        }
        exportsList.push_back(pkpy::VAR(pkpy::Tuple(
            pkpy::VAR(pkpy::Str(ex.name)),
            pkpy::VAR(pkpy::Str(WasmExternKindName(ex.kind))),
            itemObj)));
    }

    return pkpy::VAR(pkpy::Tuple(instObj, pkpy::VAR(std::move(exportsList))));
}

static pkpy::PyVar PyWasmFuncSignature(pkpy::VM* vm, pkpy::ArgsView args)
{
    RequirePyWasmState(vm, args);
    PyWasmHandle& h = ExpectHandle(vm, args[0], PyWasmHandle::Kind::Function, "Function");
    const auto& sig = h.func->signature();
    pkpy::List pList;
    for (qy_wasm_valtype_t vt : sig.paramTypes) {
        pList.push_back(pkpy::VAR(pkpy::Str(WasmValTypeName(vt))));
    }
    pkpy::List rList;
    for (qy_wasm_valtype_t vt : sig.resultTypes) {
        rList.push_back(pkpy::VAR(pkpy::Str(WasmValTypeName(vt))));
    }
    return pkpy::VAR(pkpy::Tuple(
        pkpy::VAR(pkpy::Tuple(std::move(pList))),
        pkpy::VAR(pkpy::Tuple(std::move(rList)))));
}

static pkpy::PyVar PyWasmFuncCall(pkpy::VM* vm, pkpy::ArgsView args)
{
    PyWasmState* st = RequirePyWasmState(vm, args);
    PyWasmHandle& h = ExpectHandle(vm, args[0], PyWasmHandle::Kind::Function, "Function");
    pkpy::Tuple& callArgs = pkpy::CAST(pkpy::Tuple&, args[1]);
    const auto& sig = h.func->signature();

    if (static_cast<size_t>(callArgs.size()) != sig.paramTypes.size()) {
        vm->TypeError("WebAssembly function expected " +
            std::to_string(sig.paramTypes.size()) + " argument(s), got " +
            std::to_string(callArgs.size()));
    }

    std::vector<qy_wasm_val_t> params(sig.paramTypes.size());
    for (size_t i = 0; i < sig.paramTypes.size(); ++i) {
        PyToWasmVal(vm, st, sig.paramTypes[i], callArgs[static_cast<int>(i)], params[i]);
    }

    std::vector<qy_wasm_val_t> results;
    std::string err;
    qy_wasm_exec_status_t status = h.func->call(params, results, err);
    if (status != QY_WASM_OK) {
        HandlePyWasmExecFailure(vm, st, status, err);
    }

    if (results.empty()) return vm->None;
    if (results.size() == 1) return WasmValToPy(vm, st, results[0]);
    pkpy::List out;
    for (const auto& r : results) {
        out.push_back(WasmValToPy(vm, st, r));
    }
    return pkpy::VAR(pkpy::Tuple(std::move(out)));
}

static const char* kPyWasmPrelude = R"PY(
import _qingye_wasm

class _WasmCompileError(Exception):
    pass

class _WasmLinkError(Exception):
    pass

class _WasmRuntimeError(Exception):
    pass

_qingye_wasm.register_errors(_WasmCompileError, _WasmLinkError, _WasmRuntimeError)

class _WasmMemory:
    def __init__(self, initial=0, maximum=None, _ref=None):
        if _ref is not None:
            self._ref = _ref
            return
        if isinstance(initial, dict):
            desc = initial
            init_pages = int(desc.get('initial', 0))
            max_pages = desc.get('maximum', None)
            if max_pages is not None:
                max_pages = int(max_pages)
            self._ref = _qingye_wasm.memory_new(init_pages, max_pages)
        else:
            max_pages = None if maximum is None else int(maximum)
            self._ref = _qingye_wasm.memory_new(int(initial), max_pages)

    @property
    def size(self):
        return _qingye_wasm.memory_size(self._ref)

    @property
    def byte_length(self):
        return _qingye_wasm.memory_byte_length(self._ref)

    @property
    def byteLength(self):
        return _qingye_wasm.memory_byte_length(self._ref)

    def read(self, offset, length):
        return _qingye_wasm.memory_read(self._ref, int(offset), int(length))

    def write(self, offset, data):
        if not isinstance(data, bytes):
            data = bytes(data)
        _qingye_wasm.memory_write(self._ref, int(offset), data)

    def grow(self, delta):
        return _qingye_wasm.memory_grow(self._ref, int(delta))

class _WasmFunction:
    def __init__(self, _ref):
        self._ref = _ref
        sig = _qingye_wasm.func_signature(_ref)
        self.params = sig[0]
        self.results = sig[1]

    def __call__(self, *args):
        return _qingye_wasm.func_call(self._ref, args)

class _WasmTable:
    def __init__(self, element='funcref', initial=None, maximum=None, value=None, _ref=None):
        if _ref is not None:
            self._ref = _ref
            return
        if isinstance(element, dict):
            desc = element
            el = str(desc.get('element', 'funcref'))
            init_sz = int(desc.get('initial', 0))
            max_sz = desc.get('maximum', None)
            if max_sz is not None:
                max_sz = int(max_sz)
            init_elem = value if value is not None else initial
            raw_v = init_elem._ref if isinstance(init_elem, _WasmFunction) else init_elem
            self._ref = _qingye_wasm.table_new(el, init_sz, max_sz, raw_v)
        else:
            init_sz = 0 if initial is None else int(initial)
            max_sz = None if maximum is None else int(maximum)
            raw_v = value._ref if isinstance(value, _WasmFunction) else value
            self._ref = _qingye_wasm.table_new(str(element), init_sz, max_sz, raw_v)

    @property
    def length(self):
        return _qingye_wasm.table_length(self._ref)

    def get(self, index):
        val = _qingye_wasm.table_get(self._ref, int(index))
        if isinstance(val, _qingye_wasm._WasmHandle):
            return _WasmFunction(val)
        return val

    def set(self, index, value):
        raw_v = value._ref if isinstance(value, _WasmFunction) else value
        _qingye_wasm.table_set(self._ref, int(index), raw_v)

    def grow(self, delta, value=None):
        raw_v = value._ref if isinstance(value, _WasmFunction) else value
        return _qingye_wasm.table_grow(self._ref, int(delta), raw_v)

class _WasmGlobal:
    def __init__(self, value_type='i32', value=None, mutable=False, _ref=None):
        if _ref is not None:
            self._ref = _ref
            info = _qingye_wasm.global_info(_ref)
            self.value_type = info[0]
            self.mutable = info[1]
            return
        if isinstance(value_type, dict):
            desc = value_type
            vt = str(desc.get('value', 'i32'))
            mut = bool(desc.get('mutable', False))
            raw_v = value._ref if isinstance(value, _WasmFunction) else value
            self._ref = _qingye_wasm.global_new(vt, raw_v, mut)
            self.value_type = vt
            self.mutable = mut
        else:
            vt = str(value_type)
            mut = bool(mutable)
            raw_v = value._ref if isinstance(value, _WasmFunction) else value
            self._ref = _qingye_wasm.global_new(vt, raw_v, mut)
            self.value_type = vt
            self.mutable = mut

    @property
    def value(self):
        val = _qingye_wasm.global_get(self._ref)
        if isinstance(val, _qingye_wasm._WasmHandle):
            return _WasmFunction(val)
        return val

    @value.setter
    def value(self, v):
        raw_v = v._ref if isinstance(v, _WasmFunction) else v
        _qingye_wasm.global_set(self._ref, raw_v)

class _WasmModule:
    def __init__(self, data):
        if not isinstance(data, bytes):
            data = bytes(data)
        self._ref = _qingye_wasm.compile(data)

    def imports(self):
        return _qingye_wasm.module_imports(self._ref)

    def exports(self):
        return _qingye_wasm.module_exports(self._ref)

    def custom_sections(self, name):
        return _qingye_wasm.module_custom_sections(self._ref, str(name))

    customSections = custom_sections

class _WasmExports:
    def __init__(self, items):
        self._map = {}
        for name, val in items:
            self._map[name] = val
            setattr(self, name, val)

    def __getitem__(self, key):
        return self._map[key]

    def __contains__(self, key):
        return key in self._map

    def __len__(self):
        return len(self._map)

    def __iter__(self):
        return iter(self._map)

    def keys(self):
        return list(self._map.keys())

    def items(self):
        return list(self._map.items())

    def get(self, key, default=None):
        return self._map.get(key, default)

def _unwrap_import_value(v):
    if isinstance(v, _WasmMemory) or isinstance(v, _WasmTable) or isinstance(v, _WasmGlobal) or isinstance(v, _WasmFunction):
        return v._ref
    return v

class _WasmInstance:
    def __init__(self, module, imports=None):
        if isinstance(module, _WasmModule):
            mod = module
        else:
            mod = _WasmModule(module)
        self.module = mod
        self._retained_imports = imports
        resolved = None
        if imports is not None:
            resolved = {}
            for mod_name in imports:
                ns = imports[mod_name]
                if isinstance(ns, dict):
                    inner = {}
                    for k in ns:
                        inner[k] = _unwrap_import_value(ns[k])
                    resolved[mod_name] = inner
                else:
                    resolved[mod_name] = ns
        self._retained_resolved = resolved
        inst_ref, raw_exports = _qingye_wasm.instantiate(mod._ref, resolved)
        self._ref = inst_ref
        wrapped = []
        for ex_name, ex_kind, ex_ref in raw_exports:
            if ex_kind == 'function':
                wrapped.append((ex_name, _WasmFunction(ex_ref)))
            elif ex_kind == 'memory':
                wrapped.append((ex_name, _WasmMemory(_ref=ex_ref)))
            elif ex_kind == 'table':
                wrapped.append((ex_name, _WasmTable(_ref=ex_ref)))
            elif ex_kind == 'global':
                wrapped.append((ex_name, _WasmGlobal(_ref=ex_ref)))
        self.exports = _WasmExports(wrapped)

class _WasmNamespace:
    CompileError = _WasmCompileError
    LinkError = _WasmLinkError
    RuntimeError = _WasmRuntimeError
    Module = _WasmModule
    Instance = _WasmInstance
    Memory = _WasmMemory
    Table = _WasmTable
    Global = _WasmGlobal
    Function = _WasmFunction

    def validate(self, data):
        if not isinstance(data, bytes):
            data = bytes(data)
        return _qingye_wasm.validate(data)

    def compile(self, data):
        return _WasmModule(data)

    def instantiate(self, module_or_bytes, imports=None):
        return _WasmInstance(module_or_bytes, imports)
)PY";

static std::unique_ptr<PyWasmState> InstallPocketPyWebAssembly(
    pkpy::VM* vm,
    std::shared_ptr<WasmEngine> engine)
{
    auto st = std::make_unique<PyWasmState>();
    st->vm = vm;
    st->engine = std::move(engine);

    pkpy::PyVar storeMod = vm->new_module("__qingye_wasm_store__");
    st->externRefsList = pkpy::VAR(pkpy::List());
    storeMod->attr().set("extern_refs", st->externRefsList);

    pkpy::PyVar wasmMod = vm->new_module("_qingye_wasm");
    vm->register_user_class<PyWasmHandle>(
        wasmMod,
        "_WasmHandle",
        [](pkpy::VM*, pkpy::PyVar, pkpy::PyVar) {});

    PyWasmState* rawSt = st.get();
    vm->bind_func(wasmMod, "register_errors", 3, &PyWasmRegisterErrors, rawSt);
    vm->bind_func(wasmMod, "validate", 1, &PyWasmValidate, rawSt);
    vm->bind_func(wasmMod, "compile", 1, &PyWasmCompile, rawSt);
    vm->bind_func(wasmMod, "module_imports", 1, &PyWasmModuleImports, rawSt);
    vm->bind_func(wasmMod, "module_exports", 1, &PyWasmModuleExports, rawSt);
    vm->bind_func(wasmMod, "module_custom_sections", 2, &PyWasmModuleCustomSections, rawSt);
    vm->bind_func(wasmMod, "memory_new", 2, &PyWasmMemoryNew, rawSt);
    vm->bind_func(wasmMod, "memory_size", 1, &PyWasmMemorySize, rawSt);
    vm->bind_func(wasmMod, "memory_byte_length", 1, &PyWasmMemoryByteLength, rawSt);
    vm->bind_func(wasmMod, "memory_read", 3, &PyWasmMemoryRead, rawSt);
    vm->bind_func(wasmMod, "memory_write", 3, &PyWasmMemoryWrite, rawSt);
    vm->bind_func(wasmMod, "memory_grow", 2, &PyWasmMemoryGrow, rawSt);
    vm->bind_func(wasmMod, "table_new", 4, &PyWasmTableNew, rawSt);
    vm->bind_func(wasmMod, "table_length", 1, &PyWasmTableLength, rawSt);
    vm->bind_func(wasmMod, "table_get", 2, &PyWasmTableGet, rawSt);
    vm->bind_func(wasmMod, "table_set", 3, &PyWasmTableSet, rawSt);
    vm->bind_func(wasmMod, "table_grow", 3, &PyWasmTableGrow, rawSt);
    vm->bind_func(wasmMod, "global_new", 3, &PyWasmGlobalNew, rawSt);
    vm->bind_func(wasmMod, "global_get", 1, &PyWasmGlobalGet, rawSt);
    vm->bind_func(wasmMod, "global_set", 2, &PyWasmGlobalSet, rawSt);
    vm->bind_func(wasmMod, "global_info", 1, &PyWasmGlobalInfo, rawSt);
    vm->bind_func(wasmMod, "instantiate", 2, &PyWasmInstantiate, rawSt);
    vm->bind_func(wasmMod, "func_signature", 1, &PyWasmFuncSignature, rawSt);
    vm->bind_func(wasmMod, "func_call", 2, &PyWasmFuncCall, rawSt);

    pkpy::CodeObject_ wasmCo = vm->compile(kPyWasmPrelude, "<qingye-py-wasm>", pkpy::EXEC_MODE);
    vm->_exec(wasmCo, vm->_main);

    return st;
}

} // namespace

} // namespace qyplugin
