#!/usr/bin/env node
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { projectRoot } from './lib/ets-module-staging.mjs';
import { packPluginDirectory, validatePluginDirectory } from '../tools/plugin-sdk/cli/qyplugin.mjs';

const readText = (rel) => fs.readFileSync(path.join(projectRoot, rel), 'utf8');

// 1. Native CMake & toywasm vendoring contract
const cmake = readText('pluginengine/src/main/cpp/CMakeLists.txt');
assert.ok(cmake.includes('add_library(toywasm_core STATIC'), 'CMake must define toywasm_core static library');
assert.ok(
  cmake.includes('target_include_directories(toywasm_core PRIVATE ${TOYWASM_DIR}'),
  'toywasm_core include dir must be PRIVATE to avoid shadowing system <endian.h>'
);
assert.ok(cmake.includes('wasm_toywasm_c.c'), 'CMake must build wasm_toywasm_c.c');
assert.ok(cmake.includes('wasm_runtime.cpp'), 'CMake must build wasm_runtime.cpp');
assert.ok(cmake.includes('qjs_wasm.cpp'), 'CMake must build qjs_wasm.cpp');
assert.ok(cmake.includes('toywasm_core'), 'plugin_runtime must link toywasm_core');

const toyCfg = readText('pluginengine/src/main/cpp/third_party/toywasm/toywasm_config.h');
assert.ok(toyCfg.includes('#define TOYWASM_ENABLE_WASM_SIMD'), 'toywasm SIMD must be enabled');
assert.ok(toyCfg.includes('#define TOYWASM_ENABLE_HEAP_TRACKING'), 'toywasm heap tracking must be enabled');
assert.ok(toyCfg.includes('/* #undef TOYWASM_USE_SHORT_ENUMS */'), 'short-enums must stay disabled for C/C++ ABI');
assert.ok(toyCfg.includes('/* #undef TOYWASM_ENABLE_WASM_THREADS */'), 'threads must stay disabled in sandbox');

// 2. QuickJS & PocketPy integration + uncatchable timeout guards
const qjsGuest = readText('pluginengine/src/main/cpp/qjs_guest.cpp');
assert.ok(qjsGuest.includes('InstallQuickJsWebAssembly'), 'qjs_guest must install global WebAssembly');
assert.ok(qjsGuest.includes('ShutdownQuickJsWebAssembly'), 'qjs_guest must cleanly tear down WebAssembly');
assert.ok(qjsGuest.includes('wasmEngine_->memoryUsageBytes()'), 'qjs_guest must account for Wasm memory usage');
assert.ok(qjsGuest.includes('JS_IsException(ret) || timedOut_ || cancelled_'), 'qjs_guest must prevent catching timeout/cancel');

const pyGuest = readText('pluginengine/src/main/cpp/py_guest.cpp');
assert.ok(pyGuest.includes('#include "py_wasm.inl"'), 'py_guest must include py_wasm.inl');
assert.ok(pyGuest.includes('InstallPocketPyWebAssembly'), 'py_guest must install qingye.wasm');
assert.ok(pyGuest.includes('wasmEngine_->memoryUsageBytes()'), 'py_guest must account for Wasm memory usage');

const pyWasm = readText('pluginengine/src/main/cpp/py_wasm.inl');
assert.ok(pyWasm.includes('void _gc_mark() const'), 'PyWasmHandle must implement PocketPy GC marking');
assert.ok(pyWasm.includes('vm->py_callable(val)'), 'PyWasmInstantiate must validate host callable imports');

const toyWrapper = readText('pluginengine/src/main/cpp/wasm_toywasm_c.c');
assert.ok(toyWrapper.includes('uint32_t prev = table_grow(tbl, &v, delta);'), 'table_grow return value must be checked against (uint32_t)-1');
assert.ok(toyWrapper.includes('if (prev == (uint32_t)-1)'), 'table_grow must detect failure sentinel (uint32_t)-1');

// 3. Panel CSP, MIME, and image proxy guards
const webPolicy = readText('entry/src/main/ets/core/plugin/PluginWebAssetPolicy.ts');
assert.ok(webPolicy.includes("['wasm', 'application/wasm']"), 'PluginWebAssetPolicy must map wasm -> application/wasm');
assert.ok(webPolicy.includes('allowsImageProxyRequest('), 'PluginWebAssetPolicy must expose allowsImageProxyRequest');

const sandboxWeb = readText('entry/src/main/ets/components/plugin/PluginSandboxWebView.ets');
assert.ok(sandboxWeb.includes("script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval'"), 'Panel CSP must allow wasm-unsafe-eval');
assert.ok(!sandboxWeb.includes("'unsafe-eval'"), 'Panel CSP must never allow JS unsafe-eval');
assert.ok(sandboxWeb.includes("connect-src 'self'"), 'Panel CSP must restrict connect-src to self');
assert.ok(sandboxWeb.includes('allowsImageRequest(req)'), 'Panel must guard image proxy endpoints');

// 4. Third-party license attribution
const notices = readText('THIRD_PARTY_NOTICES.md');
assert.ok(notices.includes('toywasm') && notices.includes('BSD-2-Clause'), 'THIRD_PARTY_NOTICES must attribute toywasm');
const rawLicenses = readText('entry/src/main/resources/rawfile/licenses/THIRD_PARTY_LICENSES.txt');
assert.ok(rawLicenses.includes('toywasm') && rawLicenses.includes('YAMAMOTO Takashi'), 'rawfile license notice must include toywasm BSD-2-Clause');

// 5. SDK stubs, TypeScript declarations, and documentation
const pyi = readText('tools/plugin-sdk/stubs/qingye.pyi');
assert.ok(pyi.includes('class _WasmNamespace:') && pyi.includes('wasm: _WasmNamespace'), 'qingye.pyi must declare qingye.wasm');
const dts = readText('tools/plugin-sdk/types/qingye.d.ts');
assert.ok(dts.includes('WebAssembly'), 'qingye.d.ts must document global WebAssembly support');
const devDoc = readText('docs/plugin-development.md');
assert.ok(devDoc.includes('qingye.wasm') && devDoc.includes("'wasm-unsafe-eval'"), 'plugin-development.md must document background & panel Wasm');

// 6. CLI validate & pack smoke test with a real minimal .wasm asset
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'qyplugin-wasm-check-'));
try {
  fs.mkdirSync(path.join(tmpDir, 'src'), { recursive: true });
  fs.mkdirSync(path.join(tmpDir, 'assets'), { recursive: true });
  // Minimal valid empty Wasm module: \0asm\1\0\0\0
  const minimalWasm = Buffer.from([0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00]);
  assert.equal(WebAssembly.validate(minimalWasm), true);
  fs.writeFileSync(path.join(tmpDir, 'assets/demo.wasm'), minimalWasm);
  fs.writeFileSync(
    path.join(tmpDir, 'src/index.js'),
    'export function run() { return WebAssembly.validate(qingye.fs.readBytes("assets/demo.wasm")); }\n'
  );
  fs.writeFileSync(
    path.join(tmpDir, 'assets/panel.html'),
    '<!doctype html><html><head><meta charset="utf-8"></head><body>ok</body></html>\n'
  );
  fs.writeFileSync(
    path.join(tmpDir, 'manifest.json'),
    JSON.stringify({
      format: 'qyplugin',
      formatVersion: 1,
      id: 'com.test.wasmcheck',
      name: 'Wasm Check',
      version: '1.0.0',
      runtime: 'js',
      main: 'src/index.js',
      contributes: {
        tools: [{ id: 't1', title: 'Tool', panel: 'assets/panel.html', handler: 'run' }]
      }
    }, null, 2)
  );
  const valRes = validatePluginDirectory(tmpDir);
  assert.equal(valRes.valid, true, `validatePluginDirectory failed: ${valRes.errors.join('; ')}`);
  assert.ok(valRes.files.some((f) => f.relPath === 'assets/demo.wasm'), 'validated file list must include assets/demo.wasm');
  const outPkg = path.join(tmpDir, 'out.qyplugin');
  const packRes = packPluginDirectory(tmpDir, outPkg);
  assert.ok(fs.existsSync(outPkg) && packRes.sizeBytes > 0, 'packed .qyplugin must exist');
  assert.ok(fs.readFileSync(outPkg).includes(Buffer.from('assets/demo.wasm')), 'packed ZIP must contain assets/demo.wasm');
} finally {
  fs.rmSync(tmpDir, { recursive: true, force: true });
}

console.log('plugin-wasm-check passed');
