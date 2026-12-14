// Copyright (c) 2026 qingye-plugin-reader contributors
// SPDX-License-Identifier: GPL-3.0-or-later

#ifndef PLUGIN_RUNTIME_WASM_RUNTIME_H
#define PLUGIN_RUNTIME_WASM_RUNTIME_H

#include "wasm_toywasm_c.h"

#include <atomic>
#include <cstddef>
#include <cstdint>
#include <functional>
#include <memory>
#include <string>
#include <unordered_map>
#include <unordered_set>
#include <vector>

namespace qyplugin {

enum class WasmInterruptStatus : int {
    None = 0,
    TimedOut = 1,
    Cancelled = 2
};

struct WasmImportInfo {
    std::string moduleName;
    std::string name;
    qy_wasm_extern_kind_t kind = QY_WASM_EXTERN_UNKNOWN;
    std::vector<qy_wasm_valtype_t> paramTypes;
    std::vector<qy_wasm_valtype_t> resultTypes;
    qy_wasm_valtype_t valType = QY_WASM_UNKNOWN;
    bool isMutable = false;
    uint32_t minLimit = 0;
    uint32_t maxLimit = 0;
    bool hasMax = false;
};

struct WasmExportInfo {
    std::string name;
    qy_wasm_extern_kind_t kind = QY_WASM_EXTERN_UNKNOWN;
    uint32_t index = 0;
};

struct WasmFuncSignature {
    std::vector<qy_wasm_valtype_t> paramTypes;
    std::vector<qy_wasm_valtype_t> resultTypes;
};

class WasmModule;
class WasmInstance;
class WasmMemory;
class WasmTable;
class WasmGlobal;
class WasmFunction;

class WasmEngine final : public std::enable_shared_from_this<WasmEngine> {
public:
    using InterruptChecker = std::function<WasmInterruptStatus()>;
    using AfterWasmStepHook = std::function<void()>;

    static constexpr uint32_t MAX_REENTRY_DEPTH = 32;

    WasmEngine(size_t memoryLimitBytes, InterruptChecker checker);
    ~WasmEngine();

    WasmEngine(const WasmEngine&) = delete;
    WasmEngine& operator=(const WasmEngine&) = delete;

    qy_wasm_memctx_t* memCtx() const { return mc_; }
    size_t memoryLimitBytes() const { return memoryLimitBytes_; }
    size_t memoryUsageBytes() const;

    bool reserveExtraBytes(size_t bytes);
    void releaseExtraBytes(size_t bytes);

    WasmInterruptStatus checkInterrupt() const;
    void setInterruptChecker(InterruptChecker checker) { checker_ = std::move(checker); }
    void setBeforeHostCallHook(AfterWasmStepHook hook) { beforeHostCallHook_ = std::move(hook); }
    void setAfterWasmExecHook(AfterWasmStepHook hook) { afterWasmExecHook_ = std::move(hook); }

    void notifyBeforeHostCall() const
    {
        if (beforeHostCallHook_) beforeHostCallHook_();
    }

    void notifyAfterWasmExec() const
    {
        if (afterWasmExecHook_) afterWasmExecHook_();
    }

    bool enterCall()
    {
        if (callDepth_ >= MAX_REENTRY_DEPTH) return false;
        ++callDepth_;
        return true;
    }

    void leaveCall()
    {
        if (callDepth_ > 0) --callDepth_;
    }

    bool inCall() const { return callDepth_ > 0; }

    static int CInterruptAdapter(void* userdata);

    /**
     * The live instance a function reference belongs to (wasm or host function), or null when the
     * owner is gone or still being destroyed. Covers functions that were never exported.
     */
    std::shared_ptr<WasmInstance> ownerOf(const void* funcinst) const;

private:
    friend class WasmInstance;
    friend class WasmTable;
    friend class WasmGlobal;

    void registerInstance(WasmInstance* inst, const std::vector<const void*>& keys);
    void unregisterInstance(WasmInstance* inst, const std::vector<const void*>& keys);
    /** Nulls every funcref, in every live table and global, that points into one of `keys`. */
    void scrubFuncrefs(const std::vector<const void*>& keys);

    std::unordered_map<const void*, WasmInstance*> funcOwnerKeys_;
    std::unordered_set<WasmInstance*> instances_;
    std::unordered_set<qy_wasm_table_t*> ownedTables_;
    std::unordered_set<qy_wasm_global_t*> ownedGlobals_;

    size_t memoryLimitBytes_ = 64 * 1024 * 1024;
    qy_wasm_memctx_t* mc_ = nullptr;
    std::atomic<size_t> extraBytes_ { 0 };
    uint32_t callDepth_ = 0;
    InterruptChecker checker_;
    AfterWasmStepHook beforeHostCallHook_;
    AfterWasmStepHook afterWasmExecHook_;
};

class WasmModule final : public std::enable_shared_from_this<WasmModule> {
public:
    ~WasmModule();

    WasmModule(const WasmModule&) = delete;
    WasmModule& operator=(const WasmModule&) = delete;

    static bool validate(
        const std::shared_ptr<WasmEngine>& engine,
        const uint8_t* bytes,
        size_t len);

    static std::shared_ptr<WasmModule> compile(
        const std::shared_ptr<WasmEngine>& engine,
        const uint8_t* bytes,
        size_t len,
        std::string& errorOut,
        bool& isOomOut);

    const std::shared_ptr<WasmEngine>& engine() const { return engine_; }
    qy_wasm_module_t* raw() const { return raw_; }
    const std::vector<WasmImportInfo>& imports() const { return imports_; }
    const std::vector<WasmExportInfo>& exports() const { return exports_; }

    std::vector<std::vector<uint8_t>> customSections(const std::string& targetName) const;

private:
    WasmModule() = default;

    std::shared_ptr<WasmEngine> engine_;
    std::vector<uint8_t> bytecode_;
    size_t reservedBytecodeSize_ = 0;
    qy_wasm_module_t* raw_ = nullptr;
    std::vector<WasmImportInfo> imports_;
    std::vector<WasmExportInfo> exports_;
};

class WasmMemory final : public std::enable_shared_from_this<WasmMemory> {
public:
    ~WasmMemory();

    WasmMemory(const WasmMemory&) = delete;
    WasmMemory& operator=(const WasmMemory&) = delete;

    static std::shared_ptr<WasmMemory> create(
        const std::shared_ptr<WasmEngine>& engine,
        uint32_t initialPages,
        bool hasMax,
        uint32_t maxPages,
        std::string& errorOut,
        bool& isRangeErrorOut);

    static std::shared_ptr<WasmMemory> wrapBorrowed(
        const std::shared_ptr<WasmEngine>& engine,
        std::shared_ptr<WasmInstance> owner,
        qy_wasm_mem_t* raw);

    const std::shared_ptr<WasmEngine>& engine() const { return engine_; }
    qy_wasm_mem_t* raw() const { return raw_; }

    bool materialize(uint8_t*& dataOut, size_t& byteLenOut, uint32_t& pagesOut);
    void info(uint8_t*& dataOut, size_t& byteLenOut, uint32_t& pagesOut) const;
    bool grow(uint32_t deltaPages, uint32_t& prevPagesOut);
    uint32_t pageCount() const;
    size_t byteLength() const;

private:
    WasmMemory() = default;

    std::shared_ptr<WasmEngine> engine_;
    std::shared_ptr<WasmInstance> owner_;
    qy_wasm_mem_t* raw_ = nullptr;
    bool owned_ = false;
};

class WasmTable final : public std::enable_shared_from_this<WasmTable> {
public:
    ~WasmTable();

    WasmTable(const WasmTable&) = delete;
    WasmTable& operator=(const WasmTable&) = delete;

    static std::shared_ptr<WasmTable> create(
        const std::shared_ptr<WasmEngine>& engine,
        qy_wasm_valtype_t elemType,
        uint32_t initialSize,
        bool hasMax,
        uint32_t maxSize,
        const qy_wasm_val_t* initVal,
        std::string& errorOut,
        bool& isRangeErrorOut);

    static std::shared_ptr<WasmTable> wrapBorrowed(
        const std::shared_ptr<WasmEngine>& engine,
        std::shared_ptr<WasmInstance> owner,
        qy_wasm_table_t* raw);

    const std::shared_ptr<WasmEngine>& engine() const { return engine_; }
    qy_wasm_table_t* raw() const { return raw_; }
    /** The instance a borrowed (exported) table belongs to; null for tables created from script. */
    const std::shared_ptr<WasmInstance>& owner() const { return owner_; }

    uint32_t size() const;
    qy_wasm_valtype_t elemType() const;
    bool get(uint32_t idx, qy_wasm_val_t& out) const;
    bool set(uint32_t idx, const qy_wasm_val_t& val);
    bool grow(uint32_t delta, const qy_wasm_val_t* initVal, uint32_t& prevSizeOut);

private:
    WasmTable() = default;

    std::shared_ptr<WasmEngine> engine_;
    std::shared_ptr<WasmInstance> owner_;
    qy_wasm_table_t* raw_ = nullptr;
    bool owned_ = false;
};

class WasmGlobal final : public std::enable_shared_from_this<WasmGlobal> {
public:
    ~WasmGlobal();

    WasmGlobal(const WasmGlobal&) = delete;
    WasmGlobal& operator=(const WasmGlobal&) = delete;

    static std::shared_ptr<WasmGlobal> create(
        const std::shared_ptr<WasmEngine>& engine,
        qy_wasm_valtype_t valType,
        bool isMutable,
        const qy_wasm_val_t& initVal,
        std::string& errorOut);

    static std::shared_ptr<WasmGlobal> wrapBorrowed(
        const std::shared_ptr<WasmEngine>& engine,
        std::shared_ptr<WasmInstance> owner,
        qy_wasm_global_t* raw);

    const std::shared_ptr<WasmEngine>& engine() const { return engine_; }
    qy_wasm_global_t* raw() const { return raw_; }
    /** The instance a borrowed (exported) global belongs to; null for globals created from script. */
    const std::shared_ptr<WasmInstance>& owner() const { return owner_; }

    qy_wasm_valtype_t valType() const;
    bool isMutable() const;
    qy_wasm_val_t get() const;
    bool set(const qy_wasm_val_t& val);

private:
    WasmGlobal() = default;

    std::shared_ptr<WasmEngine> engine_;
    std::shared_ptr<WasmInstance> owner_;
    qy_wasm_global_t* raw_ = nullptr;
    bool owned_ = false;
};

class WasmFunction final : public std::enable_shared_from_this<WasmFunction> {
public:
    WasmFunction(
        std::shared_ptr<WasmEngine> engine,
        std::shared_ptr<WasmInstance> owner,
        const void* funcInstPtr);

    const std::shared_ptr<WasmEngine>& engine() const { return engine_; }
    const std::shared_ptr<WasmInstance>& owner() const { return owner_; }
    const void* raw() const { return funcInstPtr_; }
    const WasmFuncSignature& signature() const { return sig_; }

    qy_wasm_exec_status_t call(
        const std::vector<qy_wasm_val_t>& params,
        std::vector<qy_wasm_val_t>& resultsOut,
        std::string& errorOut) const;

private:
    std::shared_ptr<WasmEngine> engine_;
    std::shared_ptr<WasmInstance> owner_;
    const void* funcInstPtr_ = nullptr;
    WasmFuncSignature sig_;
};

using WasmHostFn = std::function<bool(
    const std::vector<qy_wasm_val_t>& params,
    std::vector<qy_wasm_val_t>& results)>;

struct WasmImportValue {
    qy_wasm_extern_kind_t kind = QY_WASM_EXTERN_UNKNOWN;
    WasmHostFn hostFn;
    std::shared_ptr<WasmFunction> wasmFn;
    std::shared_ptr<WasmMemory> memory;
    std::shared_ptr<WasmTable> table;
    std::shared_ptr<WasmGlobal> global;
};

class WasmInstance final : public std::enable_shared_from_this<WasmInstance> {
public:
    ~WasmInstance();

    WasmInstance(const WasmInstance&) = delete;
    WasmInstance& operator=(const WasmInstance&) = delete;

    static std::shared_ptr<WasmInstance> instantiate(
        const std::shared_ptr<WasmModule>& module,
        const std::vector<WasmImportValue>& imports,
        qy_wasm_exec_status_t& statusOut,
        std::string& errorOut);

    const std::shared_ptr<WasmEngine>& engine() const { return engine_; }
    const std::shared_ptr<WasmModule>& module() const { return module_; }
    qy_wasm_instance_t* raw() const { return raw_; }

    std::shared_ptr<WasmFunction> getExportedFunction(uint32_t funcIdx);
    std::shared_ptr<WasmMemory> getExportedMemory(uint32_t memIdx);
    std::shared_ptr<WasmTable> getExportedTable(uint32_t tableIdx);
    std::shared_ptr<WasmGlobal> getExportedGlobal(uint32_t globalIdx);

    void clearHostCallbacks();

private:
    /** Identities qy_wasm_func_owner() reports for this instance's functions (instance + host funcs). */
    std::vector<const void*> ownerKeys() const;

    struct HostBinding {
        WasmEngine* engine = nullptr;
        qy_wasm_hostfunc_t* raw = nullptr;
        WasmHostFn fn;
    };

    WasmInstance() = default;

    static int CHostAdapter(
        void* userdata,
        uint32_t nparams,
        const qy_wasm_val_t* params,
        uint32_t nresults,
        qy_wasm_val_t* results);

    std::shared_ptr<WasmEngine> engine_;
    std::shared_ptr<WasmModule> module_;
    std::vector<std::shared_ptr<WasmMemory>> retainedMems_;
    std::vector<std::shared_ptr<WasmTable>> retainedTables_;
    std::vector<std::shared_ptr<WasmGlobal>> retainedGlobals_;
    std::vector<std::shared_ptr<WasmInstance>> retainedInstances_;
    std::vector<std::unique_ptr<HostBinding>> hostBindings_;
    qy_wasm_instance_t* raw_ = nullptr;
    bool registered_ = false;
};

const char* WasmValTypeName(qy_wasm_valtype_t vt);
const char* WasmExternKindName(qy_wasm_extern_kind_t kind);
bool ParseWasmValTypeName(const std::string& name, qy_wasm_valtype_t& out);

} // namespace qyplugin

#endif // PLUGIN_RUNTIME_WASM_RUNTIME_H
