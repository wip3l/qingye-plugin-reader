// Copyright (c) 2026 qingye-plugin-reader contributors
// SPDX-License-Identifier: GPL-3.0-or-later

#include "wasm_runtime.h"

#include <cerrno>
#include <cstring>

namespace qyplugin {

namespace {

std::string TakeCError(char* raw, const char* fallback)
{
    if (!raw) return fallback ? fallback : "";
    std::string out(raw);
    qy_wasm_free_error(raw);
    return out.empty() && fallback ? std::string(fallback) : out;
}

bool ReadU32Leb128(const uint8_t*& p, const uint8_t* ep, uint32_t& out)
{
    uint32_t result = 0;
    uint32_t shift = 0;
    while (p < ep) {
        uint8_t byte = *p++;
        result |= static_cast<uint32_t>(byte & 0x7f) << shift;
        if ((byte & 0x80) == 0) {
            out = result;
            return true;
        }
        shift += 7;
        if (shift >= 35) return false;
    }
    return false;
}

} // namespace

/* ==================== WasmEngine ==================== */

WasmEngine::WasmEngine(size_t memoryLimitBytes, InterruptChecker checker)
    : memoryLimitBytes_(memoryLimitBytes),
      mc_(qy_wasm_memctx_create(memoryLimitBytes)),
      checker_(std::move(checker))
{
}

std::shared_ptr<WasmInstance> WasmEngine::ownerOf(const void* funcinst) const
{
    if (!funcinst) return nullptr;
    auto it = funcOwnerKeys_.find(qy_wasm_func_owner(funcinst));
    if (it == funcOwnerKeys_.end() || !it->second) return nullptr;
    return it->second->weak_from_this().lock();
}

void WasmEngine::registerInstance(WasmInstance* inst, const std::vector<const void*>& keys)
{
    instances_.insert(inst);
    for (const void* k : keys) funcOwnerKeys_[k] = inst;
}

void WasmEngine::unregisterInstance(WasmInstance* inst, const std::vector<const void*>& keys)
{
    instances_.erase(inst);
    for (const void* k : keys) {
        auto it = funcOwnerKeys_.find(k);
        if (it != funcOwnerKeys_.end() && it->second == inst) funcOwnerKeys_.erase(it);
    }
}

void WasmEngine::scrubFuncrefs(const std::vector<const void*>& keys)
{
    if (keys.empty()) return;
    const std::unordered_set<const void*> dying(keys.begin(), keys.end());
    std::unordered_set<qy_wasm_table_t*> tables(ownedTables_.begin(), ownedTables_.end());
    std::unordered_set<qy_wasm_global_t*> globals(ownedGlobals_.begin(), ownedGlobals_.end());
    for (WasmInstance* inst : instances_) {
        if (!inst || !inst->raw()) continue;
        const uint32_t nt = qy_wasm_instance_table_count(inst->raw());
        for (uint32_t i = 0; i < nt; ++i) {
            if (auto* t = qy_wasm_instance_get_table(inst->raw(), i)) tables.insert(t);
        }
        const uint32_t ng = qy_wasm_instance_global_count(inst->raw());
        for (uint32_t i = 0; i < ng; ++i) {
            if (auto* g = qy_wasm_instance_get_global(inst->raw(), i)) globals.insert(g);
        }
    }
    for (qy_wasm_table_t* t : tables) {
        if (qy_wasm_table_elem_type(t) != QY_WASM_FUNCREF) continue;
        const uint32_t n = qy_wasm_table_size(t);
        for (uint32_t i = 0; i < n; ++i) {
            qy_wasm_val_t v {};
            if (qy_wasm_table_get(t, i, &v) != 0 || !v.u.funcref) continue;
            if (dying.count(qy_wasm_func_owner(v.u.funcref)) == 0) continue;
            qy_wasm_val_t nullRef {};
            nullRef.type = QY_WASM_FUNCREF;
            qy_wasm_table_set(t, i, &nullRef);
        }
    }
    for (qy_wasm_global_t* g : globals) {
        qy_wasm_valtype_t vt = QY_WASM_UNKNOWN;
        bool mut = false;
        qy_wasm_global_type(g, &vt, &mut);
        if (vt != QY_WASM_FUNCREF) continue;
        qy_wasm_val_t v {};
        qy_wasm_global_get(g, &v);
        if (v.u.funcref && dying.count(qy_wasm_func_owner(v.u.funcref)) != 0) {
            qy_wasm_global_clear_funcref(g);
        }
    }
}

WasmEngine::~WasmEngine()
{
    if (mc_) {
        qy_wasm_memctx_destroy(mc_);
        mc_ = nullptr;
    }
}

size_t WasmEngine::memoryUsageBytes() const
{
    return qy_wasm_memctx_allocated(mc_) + extraBytes_.load();
}

bool WasmEngine::reserveExtraBytes(size_t bytes)
{
    if (bytes == 0) return true;
    const size_t currentTotal = memoryUsageBytes();
    if (currentTotal > memoryLimitBytes_ || memoryLimitBytes_ - currentTotal < bytes) {
        return false;
    }
    extraBytes_.fetch_add(bytes);
    return true;
}

void WasmEngine::releaseExtraBytes(size_t bytes)
{
    if (bytes == 0) return;
    size_t cur = extraBytes_.load();
    while (cur > 0) {
        size_t next = cur >= bytes ? cur - bytes : 0;
        if (extraBytes_.compare_exchange_weak(cur, next)) break;
    }
}

WasmInterruptStatus WasmEngine::checkInterrupt() const
{
    return checker_ ? checker_() : WasmInterruptStatus::None;
}

int WasmEngine::CInterruptAdapter(void* userdata)
{
    auto* self = static_cast<const WasmEngine*>(userdata);
    return self ? static_cast<int>(self->checkInterrupt()) : 0;
}

/* ==================== WasmModule ==================== */

WasmModule::~WasmModule()
{
    if (raw_ && engine_) {
        qy_wasm_module_destroy(engine_->memCtx(), raw_);
        raw_ = nullptr;
    }
    bytecode_.clear();
    if (engine_ && reservedBytecodeSize_ > 0) {
        engine_->releaseExtraBytes(reservedBytecodeSize_);
        reservedBytecodeSize_ = 0;
    }
}

bool WasmModule::validate(
    const std::shared_ptr<WasmEngine>& engine,
    const uint8_t* bytes,
    size_t len)
{
    if (!engine || !engine->memCtx()) return false;
    if (len > 0 && !bytes) return false;
    qy_wasm_module_t* raw = nullptr;
    char* err = nullptr;
    int rc = qy_wasm_module_create(engine->memCtx(), bytes, len, &raw, &err);
    qy_wasm_free_error(err);
    if (rc != 0 || !raw) {
        return false;
    }
    qy_wasm_module_destroy(engine->memCtx(), raw);
    return true;
}

std::shared_ptr<WasmModule> WasmModule::compile(
    const std::shared_ptr<WasmEngine>& engine,
    const uint8_t* bytes,
    size_t len,
    std::string& errorOut,
    bool& isOomOut)
{
    isOomOut = false;
    if (!engine || !engine->memCtx()) {
        errorOut = "WebAssembly engine not initialized";
        return nullptr;
    }
    if (len > 0 && !bytes) {
        errorOut = "invalid WebAssembly bytecode buffer";
        return nullptr;
    }
    if (!engine->reserveExtraBytes(len)) {
        isOomOut = true;
        errorOut = "WebAssembly bytecode exceeds session memory limit";
        return nullptr;
    }

    auto mod = std::shared_ptr<WasmModule>(new WasmModule());
    mod->engine_ = engine;
    mod->reservedBytecodeSize_ = len;
    if (len > 0) {
        mod->bytecode_.assign(bytes, bytes + len);
    }

    char* err = nullptr;
    int rc = qy_wasm_module_create(
        engine->memCtx(),
        mod->bytecode_.empty() ? nullptr : mod->bytecode_.data(),
        mod->bytecode_.size(),
        &mod->raw_,
        &err);
    if (rc != 0 || !mod->raw_) {
        isOomOut = (rc == ENOMEM);
        errorOut = TakeCError(err, "WebAssembly module compilation failed");
        return nullptr;
    }

    const uint32_t nimports = qy_wasm_module_import_count(mod->raw_);
    mod->imports_.reserve(nimports);
    for (uint32_t i = 0; i < nimports; ++i) {
        qy_wasm_import_desc_t desc {};
        if (!qy_wasm_module_get_import(mod->raw_, i, &desc)) continue;
        WasmImportInfo info;
        if (desc.module_name && desc.module_name_len > 0) {
            info.moduleName.assign(desc.module_name, desc.module_name_len);
        }
        if (desc.name && desc.name_len > 0) {
            info.name.assign(desc.name, desc.name_len);
        }
        info.kind = desc.kind;
        info.valType = desc.val_type;
        info.isMutable = desc.is_mutable;
        info.minLimit = desc.min_limit;
        info.maxLimit = desc.max_limit;
        info.hasMax = desc.has_max;
        if (desc.kind == QY_WASM_EXTERN_FUNC) {
            info.paramTypes.resize(desc.nparams);
            info.resultTypes.resize(desc.nresults);
            qy_wasm_module_get_import_func_types(
                mod->raw_,
                i,
                info.paramTypes.empty() ? nullptr : info.paramTypes.data(),
                desc.nparams,
                info.resultTypes.empty() ? nullptr : info.resultTypes.data(),
                desc.nresults);
        }
        mod->imports_.push_back(std::move(info));
    }

    const uint32_t nexports = qy_wasm_module_export_count(mod->raw_);
    mod->exports_.reserve(nexports);
    for (uint32_t i = 0; i < nexports; ++i) {
        qy_wasm_export_desc_t desc {};
        if (!qy_wasm_module_get_export(mod->raw_, i, &desc)) continue;
        WasmExportInfo info;
        if (desc.name && desc.name_len > 0) {
            info.name.assign(desc.name, desc.name_len);
        }
        info.kind = desc.kind;
        info.index = desc.index;
        mod->exports_.push_back(std::move(info));
    }

    return mod;
}

std::vector<std::vector<uint8_t>> WasmModule::customSections(const std::string& targetName) const
{
    std::vector<std::vector<uint8_t>> out;
    if (bytecode_.size() < 8) return out;
    const uint8_t* p = bytecode_.data() + 8;
    const uint8_t* ep = bytecode_.data() + bytecode_.size();
    while (p < ep) {
        uint8_t sectionId = *p++;
        uint32_t sectionSize = 0;
        if (!ReadU32Leb128(p, ep, sectionSize)) break;
        if (sectionSize > static_cast<size_t>(ep - p)) break;
        const uint8_t* secEnd = p + sectionSize;
        if (sectionId == 0) {
            const uint8_t* sp = p;
            uint32_t nameLen = 0;
            if (ReadU32Leb128(sp, secEnd, nameLen) && nameLen <= static_cast<size_t>(secEnd - sp)) {
                if (nameLen == targetName.size() &&
                    (nameLen == 0 || std::memcmp(sp, targetName.data(), nameLen) == 0)) {
                    const uint8_t* payload = sp + nameLen;
                    out.emplace_back(payload, secEnd);
                }
            }
        }
        p = secEnd;
    }
    return out;
}

/* ==================== WasmMemory ==================== */

WasmMemory::~WasmMemory()
{
    if (owned_ && raw_ && engine_) {
        qy_wasm_mem_destroy(engine_->memCtx(), raw_);
    }
    raw_ = nullptr;
}

std::shared_ptr<WasmMemory> WasmMemory::create(
    const std::shared_ptr<WasmEngine>& engine,
    uint32_t initialPages,
    bool hasMax,
    uint32_t maxPages,
    std::string& errorOut,
    bool& isRangeErrorOut)
{
    isRangeErrorOut = false;
    if (!engine || !engine->memCtx()) {
        errorOut = "WebAssembly engine not initialized";
        return nullptr;
    }
    qy_wasm_mem_t* raw = nullptr;
    char* err = nullptr;
    int rc = qy_wasm_mem_create(engine->memCtx(), initialPages, hasMax, maxPages, &raw, &err);
    if (rc != 0 || !raw) {
        isRangeErrorOut = (rc == ERANGE || rc == ENOMEM || rc == EOVERFLOW);
        errorOut = TakeCError(err, "failed to create WebAssembly.Memory");
        return nullptr;
    }
    auto mem = std::shared_ptr<WasmMemory>(new WasmMemory());
    mem->engine_ = engine;
    mem->raw_ = raw;
    mem->owned_ = true;
    return mem;
}

std::shared_ptr<WasmMemory> WasmMemory::wrapBorrowed(
    const std::shared_ptr<WasmEngine>& engine,
    std::shared_ptr<WasmInstance> owner,
    qy_wasm_mem_t* raw)
{
    if (!engine || !raw) return nullptr;
    auto mem = std::shared_ptr<WasmMemory>(new WasmMemory());
    mem->engine_ = engine;
    mem->owner_ = std::move(owner);
    mem->raw_ = raw;
    mem->owned_ = false;
    return mem;
}

bool WasmMemory::materialize(uint8_t*& dataOut, size_t& byteLenOut, uint32_t& pagesOut)
{
    return qy_wasm_mem_materialize(raw_, &dataOut, &byteLenOut, &pagesOut) == 0;
}

void WasmMemory::info(uint8_t*& dataOut, size_t& byteLenOut, uint32_t& pagesOut) const
{
    qy_wasm_mem_info(raw_, &dataOut, &byteLenOut, &pagesOut);
}

bool WasmMemory::grow(uint32_t deltaPages, uint32_t& prevPagesOut)
{
    return qy_wasm_mem_grow(raw_, deltaPages, &prevPagesOut) == 0;
}

uint32_t WasmMemory::pageCount() const
{
    uint32_t pages = 0;
    qy_wasm_mem_info(raw_, nullptr, nullptr, &pages);
    return pages;
}

size_t WasmMemory::byteLength() const
{
    size_t len = 0;
    qy_wasm_mem_info(raw_, nullptr, &len, nullptr);
    return len;
}

/* ==================== WasmTable ==================== */

WasmTable::~WasmTable()
{
    if (owned_ && raw_ && engine_) {
        engine_->ownedTables_.erase(raw_);
        qy_wasm_table_destroy(engine_->memCtx(), raw_);
    }
    raw_ = nullptr;
}

std::shared_ptr<WasmTable> WasmTable::create(
    const std::shared_ptr<WasmEngine>& engine,
    qy_wasm_valtype_t elemType,
    uint32_t initialSize,
    bool hasMax,
    uint32_t maxSize,
    const qy_wasm_val_t* initVal,
    std::string& errorOut,
    bool& isRangeErrorOut)
{
    isRangeErrorOut = false;
    if (!engine || !engine->memCtx()) {
        errorOut = "WebAssembly engine not initialized";
        return nullptr;
    }
    qy_wasm_table_t* raw = nullptr;
    char* err = nullptr;
    int rc = qy_wasm_table_create(
        engine->memCtx(), elemType, initialSize, hasMax, maxSize, initVal, &raw, &err);
    if (rc != 0 || !raw) {
        isRangeErrorOut = (rc == ERANGE || rc == ENOMEM || rc == EOVERFLOW);
        errorOut = TakeCError(err, "failed to create WebAssembly.Table");
        return nullptr;
    }
    auto tbl = std::shared_ptr<WasmTable>(new WasmTable());
    tbl->engine_ = engine;
    tbl->raw_ = raw;
    tbl->owned_ = true;
    engine->ownedTables_.insert(raw);
    return tbl;
}

std::shared_ptr<WasmTable> WasmTable::wrapBorrowed(
    const std::shared_ptr<WasmEngine>& engine,
    std::shared_ptr<WasmInstance> owner,
    qy_wasm_table_t* raw)
{
    if (!engine || !raw) return nullptr;
    auto tbl = std::shared_ptr<WasmTable>(new WasmTable());
    tbl->engine_ = engine;
    tbl->owner_ = std::move(owner);
    tbl->raw_ = raw;
    tbl->owned_ = false;
    return tbl;
}

uint32_t WasmTable::size() const
{
    return qy_wasm_table_size(raw_);
}

qy_wasm_valtype_t WasmTable::elemType() const
{
    return qy_wasm_table_elem_type(raw_);
}

bool WasmTable::get(uint32_t idx, qy_wasm_val_t& out) const
{
    return qy_wasm_table_get(raw_, idx, &out) == 0;
}

bool WasmTable::set(uint32_t idx, const qy_wasm_val_t& val)
{
    return qy_wasm_table_set(raw_, idx, &val) == 0;
}

bool WasmTable::grow(uint32_t delta, const qy_wasm_val_t* initVal, uint32_t& prevSizeOut)
{
    return qy_wasm_table_grow(raw_, delta, initVal, &prevSizeOut) == 0;
}

/* ==================== WasmGlobal ==================== */

WasmGlobal::~WasmGlobal()
{
    if (owned_ && raw_ && engine_) {
        engine_->ownedGlobals_.erase(raw_);
        qy_wasm_global_destroy(engine_->memCtx(), raw_);
    }
    raw_ = nullptr;
}

std::shared_ptr<WasmGlobal> WasmGlobal::create(
    const std::shared_ptr<WasmEngine>& engine,
    qy_wasm_valtype_t valType,
    bool isMutable,
    const qy_wasm_val_t& initVal,
    std::string& errorOut)
{
    if (!engine || !engine->memCtx()) {
        errorOut = "WebAssembly engine not initialized";
        return nullptr;
    }
    qy_wasm_global_t* raw = nullptr;
    char* err = nullptr;
    int rc = qy_wasm_global_create(engine->memCtx(), valType, isMutable, &initVal, &raw, &err);
    if (rc != 0 || !raw) {
        errorOut = TakeCError(err, "failed to create WebAssembly.Global");
        return nullptr;
    }
    auto glob = std::shared_ptr<WasmGlobal>(new WasmGlobal());
    glob->engine_ = engine;
    glob->raw_ = raw;
    glob->owned_ = true;
    engine->ownedGlobals_.insert(raw);
    return glob;
}

std::shared_ptr<WasmGlobal> WasmGlobal::wrapBorrowed(
    const std::shared_ptr<WasmEngine>& engine,
    std::shared_ptr<WasmInstance> owner,
    qy_wasm_global_t* raw)
{
    if (!engine || !raw) return nullptr;
    auto glob = std::shared_ptr<WasmGlobal>(new WasmGlobal());
    glob->engine_ = engine;
    glob->owner_ = std::move(owner);
    glob->raw_ = raw;
    glob->owned_ = false;
    return glob;
}

qy_wasm_valtype_t WasmGlobal::valType() const
{
    qy_wasm_valtype_t vt = QY_WASM_UNKNOWN;
    qy_wasm_global_type(raw_, &vt, nullptr);
    return vt;
}

bool WasmGlobal::isMutable() const
{
    bool mut = false;
    qy_wasm_global_type(raw_, nullptr, &mut);
    return mut;
}

qy_wasm_val_t WasmGlobal::get() const
{
    qy_wasm_val_t val {};
    qy_wasm_global_get(raw_, &val);
    return val;
}

bool WasmGlobal::set(const qy_wasm_val_t& val)
{
    return qy_wasm_global_set(raw_, &val) == 0;
}

/* ==================== WasmFunction ==================== */

WasmFunction::WasmFunction(
    std::shared_ptr<WasmEngine> engine,
    std::shared_ptr<WasmInstance> owner,
    const void* funcInstPtr)
    : engine_(std::move(engine)),
      owner_(std::move(owner)),
      funcInstPtr_(funcInstPtr)
{
    uint32_t np = 0;
    uint32_t nr = 0;
    if (qy_wasm_func_signature(funcInstPtr_, &np, nullptr, 0, &nr, nullptr, 0)) {
        sig_.paramTypes.resize(np);
        sig_.resultTypes.resize(nr);
        qy_wasm_func_signature(
            funcInstPtr_,
            &np,
            sig_.paramTypes.empty() ? nullptr : sig_.paramTypes.data(),
            np,
            &nr,
            sig_.resultTypes.empty() ? nullptr : sig_.resultTypes.data(),
            nr);
    }
}

qy_wasm_exec_status_t WasmFunction::call(
    const std::vector<qy_wasm_val_t>& params,
    std::vector<qy_wasm_val_t>& resultsOut,
    std::string& errorOut) const
{
    if (!engine_ || !funcInstPtr_) {
        errorOut = "invalid wasm function";
        return QY_WASM_ERR_TRAP;
    }
    WasmInterruptStatus pre = engine_->checkInterrupt();
    if (pre == WasmInterruptStatus::TimedOut) {
        errorOut = "plugin CPU budget exceeded";
        return QY_WASM_ERR_TIMED_OUT;
    }
    if (pre == WasmInterruptStatus::Cancelled) {
        errorOut = "plugin execution cancelled";
        return QY_WASM_ERR_CANCELLED;
    }
    if (!engine_->enterCall()) {
        errorOut = "call stack exhausted (re-entrant WebAssembly depth limit exceeded)";
        return QY_WASM_ERR_TRAP;
    }

    struct DepthReset {
        WasmEngine* e;
        ~DepthReset()
        {
            e->leaveCall();
            e->notifyAfterWasmExec();
        }
    } guard { engine_.get() };

    resultsOut.assign(sig_.resultTypes.size(), qy_wasm_val_t {});
    for (size_t i = 0; i < sig_.resultTypes.size(); ++i) {
        resultsOut[i].type = sig_.resultTypes[i];
    }

    char* err = nullptr;
    qy_wasm_exec_status_t st = qy_wasm_func_call(
        engine_->memCtx(),
        funcInstPtr_,
        static_cast<uint32_t>(params.size()),
        params.empty() ? nullptr : params.data(),
        static_cast<uint32_t>(resultsOut.size()),
        resultsOut.empty() ? nullptr : resultsOut.data(),
        &WasmEngine::CInterruptAdapter,
        engine_.get(),
        &err);
    if (st != QY_WASM_OK && st != QY_WASM_ERR_HOST_EXCEPTION) {
        errorOut = TakeCError(err, "WebAssembly execution trap");
    } else {
        qy_wasm_free_error(err);
    }
    return st;
}

/* ==================== WasmInstance ==================== */

std::vector<const void*> WasmInstance::ownerKeys() const
{
    std::vector<const void*> keys;
    if (raw_) keys.push_back(raw_);
    for (const auto& hb : hostBindings_) {
        if (hb && hb->raw) keys.push_back(hb->raw);
    }
    return keys;
}

WasmInstance::~WasmInstance()
{
    if (registered_ && engine_) {
        // 先摘掉登记，再把别处 table / global 里指向本实例函数的 funcref 清成 null：
        // 它们之后若被调用只会 trap，不会跑进已释放的函数实例。
        const auto keys = ownerKeys();
        engine_->unregisterInstance(this, keys);
        engine_->scrubFuncrefs(keys);
        registered_ = false;
    }
    if (raw_) {
        qy_wasm_instance_destroy(raw_);
        raw_ = nullptr;
    }
    if (engine_) {
        for (auto& hb : hostBindings_) {
            if (hb && hb->raw) {
                qy_wasm_hostfunc_destroy(engine_->memCtx(), hb->raw);
                hb->raw = nullptr;
            }
        }
    }
    hostBindings_.clear();
    retainedInstances_.clear();
    retainedGlobals_.clear();
    retainedTables_.clear();
    retainedMems_.clear();
}

void WasmInstance::clearHostCallbacks()
{
    for (auto& hb : hostBindings_) {
        if (hb) {
            hb->fn = nullptr;
        }
    }
}

int WasmInstance::CHostAdapter(
    void* userdata,
    uint32_t nparams,
    const qy_wasm_val_t* params,
    uint32_t nresults,
    qy_wasm_val_t* results)
{
    auto* hb = static_cast<HostBinding*>(userdata);
    if (!hb || !hb->fn) return 1;
    if (hb->engine) {
        hb->engine->notifyBeforeHostCall();
    }
    std::vector<qy_wasm_val_t> inVec;
    if (nparams > 0 && params) {
        inVec.assign(params, params + nparams);
    }
    std::vector<qy_wasm_val_t> outVec(nresults);
    for (uint32_t i = 0; i < nresults; ++i) {
        outVec[i] = results[i];
    }
    // 回调里的脚本可能触发 GC 让本实例的宿主回调被清掉（clearHostCallbacks），先拷一份再调用，
    // 不在执行中的 std::function 上原地析构。
    WasmHostFn fn = hb->fn;
    bool ok = fn(inVec, outVec);
    if (!ok) {
        return 1;
    }
    for (uint32_t i = 0; i < nresults && i < outVec.size(); ++i) {
        results[i] = outVec[i];
    }
    return 0;
}

std::shared_ptr<WasmInstance> WasmInstance::instantiate(
    const std::shared_ptr<WasmModule>& module,
    const std::vector<WasmImportValue>& imports,
    qy_wasm_exec_status_t& statusOut,
    std::string& errorOut)
{
    if (!module || !module->engine() || !module->raw()) {
        statusOut = QY_WASM_ERR_LINK;
        errorOut = "invalid WebAssembly.Module";
        return nullptr;
    }
    const auto& engine = module->engine();
    const auto& expected = module->imports();
    if (imports.size() != expected.size()) {
        statusOut = QY_WASM_ERR_LINK;
        errorOut = "WebAssembly import count mismatch";
        return nullptr;
    }

    if (!engine->enterCall()) {
        statusOut = QY_WASM_ERR_TRAP;
        errorOut = "call stack exhausted while instantiating WebAssembly module";
        return nullptr;
    }
    struct DepthReset {
        WasmEngine* e;
        ~DepthReset()
        {
            e->leaveCall();
            e->notifyAfterWasmExec();
        }
    } guard { engine.get() };

    auto inst = std::shared_ptr<WasmInstance>(new WasmInstance());
    inst->engine_ = engine;
    inst->module_ = module;

    std::vector<qy_wasm_import_binding_t> cBindings;
    cBindings.reserve(expected.size());

    for (size_t i = 0; i < expected.size(); ++i) {
        const auto& exp = expected[i];
        const auto& val = imports[i];
        qy_wasm_import_binding_t b {};
        b.module_name = exp.moduleName.data();
        b.module_name_len = static_cast<uint32_t>(exp.moduleName.size());
        b.name = exp.name.data();
        b.name_len = static_cast<uint32_t>(exp.name.size());
        b.kind = val.kind;

        if (val.kind == QY_WASM_EXTERN_FUNC) {
            if (val.wasmFn) {
                b.funcinst_ptr = val.wasmFn->raw();
                if (val.wasmFn->owner()) {
                    inst->retainedInstances_.push_back(val.wasmFn->owner());
                }
            } else if (val.hostFn) {
                auto hb = std::make_unique<HostBinding>();
                hb->engine = engine.get();
                hb->fn = val.hostFn;
                int rc = qy_wasm_hostfunc_create(
                    engine->memCtx(),
                    module->raw(),
                    static_cast<uint32_t>(i),
                    &WasmInstance::CHostAdapter,
                    hb.get(),
                    &hb->raw);
                if (rc != 0 || !hb->raw) {
                    statusOut = (rc == ENOMEM) ? QY_WASM_ERR_OOM : QY_WASM_ERR_LINK;
                    errorOut = "failed to bind host import function " + exp.moduleName + "." + exp.name;
                    return nullptr;
                }
                b.hostfunc = hb->raw;
                inst->hostBindings_.push_back(std::move(hb));
            } else {
                statusOut = QY_WASM_ERR_LINK;
                errorOut = "missing function import " + exp.moduleName + "." + exp.name;
                return nullptr;
            }
        } else if (val.kind == QY_WASM_EXTERN_MEMORY) {
            if (!val.memory) {
                statusOut = QY_WASM_ERR_LINK;
                errorOut = "missing memory import " + exp.moduleName + "." + exp.name;
                return nullptr;
            }
            b.mem = val.memory->raw();
            inst->retainedMems_.push_back(val.memory);
        } else if (val.kind == QY_WASM_EXTERN_TABLE) {
            if (!val.table) {
                statusOut = QY_WASM_ERR_LINK;
                errorOut = "missing table import " + exp.moduleName + "." + exp.name;
                return nullptr;
            }
            b.table = val.table->raw();
            inst->retainedTables_.push_back(val.table);
        } else if (val.kind == QY_WASM_EXTERN_GLOBAL) {
            if (!val.global) {
                statusOut = QY_WASM_ERR_LINK;
                errorOut = "missing global import " + exp.moduleName + "." + exp.name;
                return nullptr;
            }
            b.global = val.global->raw();
            inst->retainedGlobals_.push_back(val.global);
        } else {
            statusOut = QY_WASM_ERR_LINK;
            errorOut = "incompatible import " + exp.moduleName + "." + exp.name;
            return nullptr;
        }
        cBindings.push_back(b);
    }

    char* err = nullptr;
    statusOut = qy_wasm_instance_link(
        engine->memCtx(),
        module->raw(),
        cBindings.size(),
        cBindings.empty() ? nullptr : cBindings.data(),
        &inst->raw_,
        &err);
    if (statusOut != QY_WASM_OK || !inst->raw_) {
        errorOut = TakeCError(err, "WebAssembly instantiation failed");
        return nullptr;
    }
    qy_wasm_free_error(err);
    err = nullptr;
    // 先登记再跑元素段初始化与 start 函数：期间流出的 funcref 也能查到所属实例。
    // start 失败时由析构统一摘登记、清理别处的 funcref 并销毁。
    engine->registerInstance(inst.get(), inst->ownerKeys());
    inst->registered_ = true;
    statusOut = qy_wasm_instance_run_init(
        engine->memCtx(), inst->raw_, &WasmEngine::CInterruptAdapter, engine.get(), &err);
    if (statusOut != QY_WASM_OK) {
        if (statusOut != QY_WASM_ERR_HOST_EXCEPTION) {
            errorOut = TakeCError(err, "WebAssembly instantiation failed");
        } else {
            qy_wasm_free_error(err);
        }
        return nullptr;
    }
    qy_wasm_free_error(err);
    return inst;
}

std::shared_ptr<WasmFunction> WasmInstance::getExportedFunction(uint32_t funcIdx)
{
    const void* ptr = qy_wasm_instance_get_func(raw_, funcIdx);
    if (!ptr) return nullptr;
    return std::make_shared<WasmFunction>(engine_, shared_from_this(), ptr);
}

std::shared_ptr<WasmMemory> WasmInstance::getExportedMemory(uint32_t memIdx)
{
    qy_wasm_mem_t* ptr = qy_wasm_instance_get_mem(raw_, memIdx);
    if (!ptr) return nullptr;
    return WasmMemory::wrapBorrowed(engine_, shared_from_this(), ptr);
}

std::shared_ptr<WasmTable> WasmInstance::getExportedTable(uint32_t tableIdx)
{
    qy_wasm_table_t* ptr = qy_wasm_instance_get_table(raw_, tableIdx);
    if (!ptr) return nullptr;
    return WasmTable::wrapBorrowed(engine_, shared_from_this(), ptr);
}

std::shared_ptr<WasmGlobal> WasmInstance::getExportedGlobal(uint32_t globalIdx)
{
    qy_wasm_global_t* ptr = qy_wasm_instance_get_global(raw_, globalIdx);
    if (!ptr) return nullptr;
    return WasmGlobal::wrapBorrowed(engine_, shared_from_this(), ptr);
}

/* ==================== Type Name Helpers ==================== */

const char* WasmValTypeName(qy_wasm_valtype_t vt)
{
    switch (vt) {
        case QY_WASM_I32: return "i32";
        case QY_WASM_I64: return "i64";
        case QY_WASM_F32: return "f32";
        case QY_WASM_F64: return "f64";
        case QY_WASM_V128: return "v128";
        case QY_WASM_FUNCREF: return "funcref";
        case QY_WASM_EXTERNREF: return "externref";
        default: return "unknown";
    }
}

const char* WasmExternKindName(qy_wasm_extern_kind_t kind)
{
    switch (kind) {
        case QY_WASM_EXTERN_FUNC: return "function";
        case QY_WASM_EXTERN_TABLE: return "table";
        case QY_WASM_EXTERN_MEMORY: return "memory";
        case QY_WASM_EXTERN_GLOBAL: return "global";
        default: return "unknown";
    }
}

bool ParseWasmValTypeName(const std::string& name, qy_wasm_valtype_t& out)
{
    if (name == "i32") { out = QY_WASM_I32; return true; }
    if (name == "i64") { out = QY_WASM_I64; return true; }
    if (name == "f32") { out = QY_WASM_F32; return true; }
    if (name == "f64") { out = QY_WASM_F64; return true; }
    if (name == "funcref" || name == "anyfunc") { out = QY_WASM_FUNCREF; return true; }
    if (name == "externref") { out = QY_WASM_EXTERNREF; return true; }
    return false;
}

} // namespace qyplugin
