#!/usr/bin/env node
// 插件存储与网络选项：KV 写入要么整个生效要么不留痕迹；卸载、恢复备份后不读到旧内容；批量接口；
// 文件缓存的淘汰、过期与重启恢复；http 的 Cookie 模式、错误码与 Fake-IP。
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
  ...['spec/PluginManifest.ts', 'host/PluginHostPort.ts', 'host/PluginFileCache.ts', 'host/PluginNetSessions.ts', 'host/PluginCapabilityGuard.ts']
    .map((file) => compile(readEtsModule(file))),
  'globalThis.api = { validatePluginManifest, PluginHostDispatcher, PluginFileCache, pluginHttpErrorCode, isBlockedResolvedAddress, isPrivateIpAddress };'
].join('\n'), context);
const { validatePluginManifest, PluginHostDispatcher, pluginHttpErrorCode, isBlockedResolvedAddress,
  isPrivateIpAddress } = context.api;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const manifest = validatePluginManifest({
  format: 'qyplugin', formatVersion: 1, id: 'io.test.storage', name: '存储测试', version: '1.0.0',
  runtime: 'js', main: 'index.js', permissions: ['storage', 'network'], domains: ['api.example.com', 'cdn.example.com'],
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

{
  // 批量 KV：只写一次盘，超额整批不生效。
  const port = memoryPort();
  const { call } = client(port);
  await call('kv.setMany', { entries: { a: 1, b: { x: 2 }, c: 3 }, ttlMs: 60000 });
  assert.equal(port.saves, 1);
  assert.deepEqual(await call('kv.getMany', { keys: ['a', 'b', 'zzz', '__qy_ttl_v1__'] }), { a: 1, b: { x: 2 } });
  await assert.rejects(call('kv.setMany', { entries: { a: 9, big: 'x'.repeat(9 * MIB) } }), /8 MiB/);
  assert.equal(await call('kv.get', { key: 'a' }), 1);
  assert.equal(await call('kv.deleteMany', { keys: ['a', 'b', 'none'] }), 2);
  assert.equal(port.saves, 2);
  assert.deepEqual(await call('kv.keys'), ['c']);
  await assert.rejects(call('kv.getMany', { keys: Array.from({ length: 501 }, (_, i) => `k${i}`) }), /500/);
  await assert.rejects(call('kv.setMany', { entries: { '': 1 } }), /键名无效/);
}

function filePort() {
  const files = new Map();
  return Object.assign(memoryPort(), {
    files,
    pluginCacheDir: (id) => `/cache/${id}`,
    mkdirs: async () => {},
    listDir: async (dir) => [...files.keys()].filter((p) => p.startsWith(`${dir}/`)).map((p) => p.slice(dir.length + 1)),
    exists: async (path) => [...files.keys()].some((p) => p === path || p.startsWith(`${path}/`)),
    readFileText: async (path) => { if (!files.has(path)) throw new Error('ENOENT'); return files.get(path); },
    writeFileText: async (path, text) => { files.set(path, text); },
    removePath: async (path) => { for (const p of [...files.keys()]) if (p === path || p.startsWith(`${path}/`)) files.delete(p); }
  });
}
{
  // 文件缓存：读写、过期、前缀清理、重启后从索引恢复、孤儿文件清理、文件被系统删掉。
  const port = filePort();
  const first = client(port);
  assert.equal(await first.call('cache.get', { key: 'a' }), null);
  await first.call('cache.set', { key: 'a', value: { n: 1 } });
  await first.call('cache.set', { key: 'a', value: { n: 2 } });
  await first.call('cache.setMany', { entries: { 'p:1': '一', 'p:2': '二', gone: 1 } });
  await first.call('cache.set', { key: 'ttl', value: 1, ttlMs: 10 });
  assert.deepEqual(await first.call('cache.getMany', { keys: ['a', 'p:1', 'no'] }), { a: { n: 2 }, 'p:1': '一' });
  assert.equal(port.files.size, 5, '改写后旧文件已删');
  await sleep(20);
  assert.equal(await first.call('cache.get', { key: 'ttl' }), null);
  await sleep(850);
  port.files.set('/cache/io.test.storage/orphan.json', '1');
  const second = client(port);
  assert.deepEqual(await second.call('cache.get', { key: 'a' }), { n: 2 });
  assert.equal(port.files.has('/cache/io.test.storage/orphan.json'), false);
  assert.equal(await second.call('cache.clear', { prefix: 'p:' }), 2);
  assert.equal(await second.call('cache.delete', { key: 'gone' }), true);
  assert.equal(await second.call('cache.delete', { key: 'gone' }), false);
  assert.equal((await second.call('cache.usage')).keyCount, 1);
  port.files.clear();
  assert.equal(await second.call('cache.get', { key: 'a' }), null, '文件被系统清掉按未命中处理');
  await second.call('cache.set', { key: 'a', value: 3 });
  await second.dispatcher.removePluginCache(manifest.id);
  await sleep(850);
  assert.equal(port.files.size, 0, '卸载后不再写回索引');
  assert.equal(await second.call('cache.get', { key: 'a' }), null);
  await assert.rejects(second.call('cache.set', { key: '', value: 1 }), /键名/);
}
{
  // 超出总量时淘汰最久没用的，刚读过的留下。
  const port = filePort();
  const { call } = client(port);
  const value = 'x'.repeat(7 * MIB);
  for (let i = 0; i < 9; i++) await call('cache.set', { key: `k${i}`, value });
  await call('cache.get', { key: 'k0' });
  await call('cache.set', { key: 'k9', value });
  assert.equal(await call('cache.get', { key: 'k1' }), null);
  assert.equal((await call('cache.get', { key: 'k0' })).length, value.length);
  const usage = await call('cache.usage');
  assert.ok(usage.bytes <= usage.limitBytes);
  assert.equal(usage.keyCount, 9);
  await assert.rejects(call('cache.set', { key: 'big', value: '字'.repeat(3 * MIB) }), /8 MiB/);
}
{
  // http：Cookie 模式、失败不抛、错误码、清 Cookie。
  const seen = [];
  const cleared = [];
  let addresses = ['93.184.216.34'];
  const port = Object.assign(memoryPort(), {
    resolveHostAddresses: async () => addresses,
    clearPluginCookies: async () => { cleared.push('*'); },
    clearPluginCookiesForUrl: async (_id, url) => { cleared.push(url); },
    httpRequest: async (_id, req) => {
      seen.push(req.useCookieJar);
      if (req.url.endsWith('/slow')) throw new Error('Operation timeout (2300028)');
      if (req.url.endsWith('/away')) return { status: 302, headers: { location: 'https://evil.test/' }, text: '', finalUrl: req.url };
      return { status: 503, headers: {}, text: 'busy', finalUrl: req.url };
    }
  });
  const { call } = client(port);
  const get = (path, extra = {}) => call('http.request', { url: `https://api.example.com${path}`, ...extra });
  assert.equal((await get('/a')).ok, undefined);
  await get('/a', { cookieMode: 'manual' });
  assert.deepEqual(seen, [undefined, false]);
  await assert.rejects(get('/a', { cookieMode: 'none' }), /cookieMode/);
  assert.equal((await get('/a', { throwOnError: false })).ok, true);
  await assert.rejects(get('/slow'), /2300028/);
  const slow = await get('/slow', { throwOnError: false });
  assert.deepEqual([slow.ok, slow.status, slow.errorCode], [false, 0, 'TIMEOUT']);
  assert.equal((await get('/away', { throwOnError: false })).errorCode, 'BLOCKED');
  await assert.rejects(call('http.request', { url: 'https://evil.test/', throwOnError: false }), /evil\.test|白名单|domains/);
  const batch = await call('http.batch', { requests: [{ url: 'https://api.example.com/slow' }, { url: 'https://api.example.com/a' }] });
  assert.deepEqual(batch.map((item) => [item.ok, item.errorCode]), [[false, 'TIMEOUT'], [true, undefined]]);
  await call('http.clearCookies');
  await call('http.clearCookies', { url: 'https://api.example.com/x' });
  assert.deepEqual(cleared, ['*', 'https://api.example.com/x']);
  await assert.rejects(call('http.clearCookies', { url: 'https://evil.test/' }));

  for (const [message, code] of [['Could not resolve host (2300006)', 'DNS'], ['Failed to connect (2300007)', 'CONNECT'],
    ['证书校验失败（证书主机：a）：SSL (2300060)', 'TLS'], ['请求总等待超时 (2300028)', 'TIMEOUT'], ['whatever', 'NETWORK']]) {
    assert.equal(pluginHttpErrorCode(new Error(message)), code, message);
  }

  // 代理的 Fake-IP 占位地址放行；同时带着真实内网地址、直接写占位地址都不放行。
  addresses = ['198.18.0.7'];
  assert.equal((await call('http.request', { url: 'https://cdn.example.com/a' })).status, 503);
  for (const address of ['198.18.0.1', '198.19.255.254', '::ffff:198.18.3.4']) {
    assert.equal(isBlockedResolvedAddress(address), false, address);
    assert.equal(isPrivateIpAddress(address), true, address);
  }
  for (const address of ['192.168.1.1', '127.0.0.1', '10.0.0.1', '::1', 'fd00::1', '::ffff:10.0.0.1']) {
    assert.equal(isBlockedResolvedAddress(address), true, address);
  }
  const mixed = client(Object.assign(memoryPort(), { ...port, resolveHostAddresses: async () => ['198.18.0.7', '192.168.1.2'] }));
  await assert.rejects(mixed.call('http.request', { url: 'https://cdn.example.com/a' }), /192\.168\.1\.2/);
  await assert.rejects(call('http.request', { url: 'http://198.18.0.7/' }));
}

{
  // 调试台的键名列表：大的在前，带占用和过期时刻，不含内容。
  const { call, dispatcher } = client(memoryPort());
  await call('kv.set', { key: 'small', value: 1 });
  await call('kv.set', { key: 'big', value: 'x'.repeat(100), ttlMs: 60000 });
  const listed = await dispatcher.listKvKeys(manifest.id);
  assert.deepEqual(plain(listed.map((item) => [item.key, item.size, item.expiresAt > Date.now()])), [['big', 102, true], ['small', 1, false]]);
  assert.ok(!JSON.stringify(listed).includes('xxx'));
}

console.log('plugin storage check passed');
