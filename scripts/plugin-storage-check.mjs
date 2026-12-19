#!/usr/bin/env node
// 插件存储：KV 写入要么整个生效要么不留痕迹；卸载、恢复备份后不读到旧内容。
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { stripTypeScriptTypes } from 'node:module';
import { readEtsModule } from './lib/ets-module-staging.mjs';

const compile = (source) => stripTypeScriptTypes(source
  .replace(/^import\s+[\s\S]*?from\s+['"][^'"]+['"];?\r?\n/gm, '')
  .replace(/^export \* .*$/gm, '')
  .replace(/^export /gm, ''), { mode: 'strip' });

const context = vm.createContext({ console, setTimeout, clearTimeout, TextEncoder, TextDecoder });
vm.runInContext([
  ...['spec/PluginManifest.ts', 'host/PluginHostPort.ts', 'host/PluginCapabilityGuard.ts']
    .map((file) => compile(readEtsModule(file))),
  'globalThis.api = { validatePluginManifest, PluginHostDispatcher };'
].join('\n'), context);
const { validatePluginManifest, PluginHostDispatcher } = context.api;

const manifest = validatePluginManifest({
  format: 'qyplugin', formatVersion: 1, id: 'io.test.storage', name: '存储测试', version: '1.0.0',
  runtime: 'js', main: 'index.js', permissions: ['storage'], domains: [],
  contributes: { translation: { id: 't', name: 'T', handler: 'tr', languagePairs: [{ from: 'en', to: 'zh' }] } }
});
const plain = (value) => JSON.parse(JSON.stringify(value));

function memoryPort(initial = '') {
  const port = {
    saved: initial, saves: 0, loads: 0, loadDelay: 0,
    isWebParseEnabled: () => true,
    platformName: () => 'node',
    isDarkMode: () => false,
    loadPluginKvJson: async () => {
      port.loads++;
      const value = port.saved;
      if (port.loadDelay) await new Promise((resolve) => setTimeout(resolve, port.loadDelay));
      return value;
    },
    savePluginKvJson: async (_id, json) => { port.saved = json; port.saves++; }
  };
  return port;
}
function client(port) {
  const dispatcher = new PluginHostDispatcher(port, () => ({}), async () => {});
  const call = async (method, meta = {}) =>
    JSON.parse((await dispatcher.dispatch(manifest, '/plugin', method, JSON.stringify(meta))).metaJson);
  return { dispatcher, call };
}

const MIB = 1024 * 1024;

{
  // 超额写入报错，但不影响已有内容，也不影响之后的读写。
  const port = memoryPort();
  const { call } = client(port);
  await call('kv.set', { key: 'big', value: '字'.repeat(Math.floor(7.5 * MIB)) });
  const usage = await call('kv.usage');
  const onDisk = port.saved;
  await assert.rejects(call('kv.set', { key: 'over', value: 'x'.repeat(MIB), ttlMs: 60000 }), /8 MiB/);
  assert.equal(await call('kv.get', { key: 'over' }), null);
  assert.deepEqual(await call('kv.usage'), usage);
  assert.equal(port.saved, onDisk);
  assert.equal(await call('kv.set', { key: 'status', value: 1 }), true);
  assert.equal(await call('kv.get', { key: 'status' }), 1);
  // 覆盖已有的键超额时保留原值。
  await assert.rejects(call('kv.set', { key: 'status', value: 'x'.repeat(MIB) }), /8 MiB/);
  assert.equal(await call('kv.get', { key: 'status' }), 1);
}
{
  // 旧版本可能已经把超额内容写进了磁盘：改小、删除必须可用。
  const port = memoryPort(JSON.stringify({ a: 'x'.repeat(5 * MIB), b: 'y'.repeat(5 * MIB), c: 1 }));
  const { call } = client(port);
  await assert.rejects(call('kv.set', { key: 'd', value: 1 }), /8 MiB/);
  await call('kv.delete', { key: 'c' });
  await call('kv.delete', { key: 'a' });
  assert.equal(await call('kv.set', { key: 'd', value: 1 }), true);
  assert.deepEqual(await call('kv.keys'), ['b', 'd']);
}
{
  // 并发的首次访问只加载一次，互相不覆盖。
  const port = memoryPort(JSON.stringify({ old: 1 }));
  port.loadDelay = 5;
  const { call } = client(port);
  await Promise.all(Array.from({ length: 12 }, (_, i) => call('kv.set', { key: `k${i}`, value: i })));
  assert.equal(port.loads, 1);
  assert.equal(Object.keys(JSON.parse(port.saved)).length, 13);
}
{
  // 过期：到期即消失并落盘；改写时去掉过期时间。
  const port = memoryPort();
  const { call } = client(port);
  await call('kv.set', { key: 'ttl', value: 1, ttlMs: 15 });
  await call('kv.set', { key: 'kept', value: 2, ttlMs: 15 });
  await call('kv.set', { key: 'kept', value: 3 });
  await new Promise((resolve) => setTimeout(resolve, 30));
  assert.equal(await call('kv.get', { key: 'ttl' }), null);
  assert.equal(await call('kv.get', { key: 'kept' }), 3);
  assert.deepEqual(plain(JSON.parse(port.saved)), { kept: 3 });
  const saves = port.saves;
  await call('kv.get', { key: 'kept' });
  await call('kv.delete', { key: 'missing' });
  assert.equal(port.saves, saves, '没有改动不落盘');
}
{
  // 卸载后重装、恢复备份后不再看到内存里的旧内容。
  const port = memoryPort();
  const { dispatcher, call } = client(port);
  await call('kv.set', { key: 'a', value: 1 });
  port.saved = '';
  dispatcher.forgetPlugin(manifest.id);
  assert.deepEqual(await call('kv.keys'), []);
  await call('kv.set', { key: 'a', value: 1 });
  port.saved = JSON.stringify({ restored: true });
  dispatcher.forgetAllKv();
  assert.equal(await call('kv.get', { key: 'restored' }), true);
}

console.log('plugin storage check passed');
