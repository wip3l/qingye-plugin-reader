// Copyright (c) 2026 qingye-plugin-reader contributors
// SPDX-License-Identifier: GPL-3.0-or-later

#ifndef PLUGIN_RUNTIME_QJS_WASM_H
#define PLUGIN_RUNTIME_QJS_WASM_H

#include "wasm_runtime.h"

extern "C" {
#include "quickjs.h"
}

#include <memory>

namespace qyplugin {

class QjsWasmContext;

struct QjsWasmContextDeleter {
    void operator()(QjsWasmContext* ptr) const;
};

using QjsWasmContextPtr = std::unique_ptr<QjsWasmContext, QjsWasmContextDeleter>;

QjsWasmContextPtr InstallQuickJsWebAssembly(
    JSContext* ctx,
    std::shared_ptr<WasmEngine> engine);

void ShutdownQuickJsWebAssembly(QjsWasmContext* wasmCtx);

} // namespace qyplugin

#endif // PLUGIN_RUNTIME_QJS_WASM_H
