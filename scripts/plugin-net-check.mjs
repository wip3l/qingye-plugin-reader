#!/usr/bin/env node
// 插件网络：取消、流式读取、边到边取的批量、直接下载、WebSocket，以及应用侧传输层对系统网络库的用法。
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { stripTypeScriptTypes } from 'node:module';
import { readFileSync } from 'node:fs';
import { readEtsModule } from './lib/ets-module-staging.mjs';

const compile = (source) => stripTypeScriptTypes(source
  .replace(/^import\s+[\s\S]*?from\s+['"][^'"]+['"];?\r?\n/gm, '')
  .replace(/^export /gm, ''), { mode: 'strip' });
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const enc = (text) => new Uint8Array(Buffer.from(text, 'utf8'));

// ---- 系统网络库的替身 ----
const net = { clients: [], sockets: [], script: null };
class FakeHttp {
  constructor() { this.handlers = {}; this.destroyed = false; net.clients.push(this); }
  on(name, fn) { this.handlers[name] = fn; }
  off(name) { delete this.handlers[name]; }
  emit(name, value) { this.handlers[name]?.(value); }
  data(text) { const b = enc(text); this.emit('dataReceive', b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength)); }
  destroy() { this.destroyed = true; this.abort?.(Object.assign(new Error('Failed writing received data'), { code: 2300023 })); }
  run(url, options) {
    this.url = url; this.options = options;
    return new Promise((resolve, reject) => { this.abort = reject; net.script(this, resolve, reject); });
  }
  request(url, options) { return this.run(url, options); }
  requestInStream(url, options) { return this.run(url, options); }
}
class FakeSocket {
  constructor() { this.handlers = {}; this.sent = []; this.closed = 0; net.sockets.push(this); }
  on(name, fn) { this.handlers[name] = fn; }
  async connect(url, options) { this.url = url; this.options = options; net.socketScript(this); return true; }
  async send(data) { this.sent.push(data); return true; }
  async close() { this.closed++; return true; }
}
const cookies = [];
const http = {
  createHttp: () => new FakeHttp(),
  RequestMethod: { GET: 'GET', POST: 'POST', PUT: 'PUT', DELETE: 'DELETE', HEAD: 'HEAD' },
  HttpProtocol: { HTTP1_1: 'h1' }, HttpDataType: { ARRAY_BUFFER: 2 },
  InterceptorType: { REDIRECTION: 'REDIRECTION' },
  HttpInterceptorChain: class { addChain(list) { this.list = list; return true; } apply(client) { client.interceptors = this.list; return true; } }
};
const context = vm.createContext({
  console, setTimeout, clearTimeout, http,
  webSocket: { createWebSocket: () => new FakeSocket() },
  deviceInfo: { sdkApiVersion: 23 },
  util: { TextDecoder: { create: (label) => ({ decodeToString: (b) => new TextDecoder(label).decode(b) }) },
    TextEncoder: class { encodeInto(text) { return enc(text); } } },
  HttpClient: { DEFAULT_USER_AGENT: 'UA' },
  TlsTrustStore: { isTrustedUrl: () => false },
  CookieStore: { forSource: (source) => ({ getRequestCookie: () => `src=${source}`, setCookies: (url, value) => cookies.push([url, value]), saveAsync() {} }) }
});
// 跨上下文的 Uint8Array 会让 instanceof 失败：两边用同一份构造器。
for (const name of ['Uint8Array', 'ArrayBuffer', 'Error']) context[name] = globalThis[name];
vm.runInContext([
  'spec/PluginManifest.ts', 'host/PluginHostPort.ts', 'host/PluginFileCache.ts', 'host/PluginNetSessions.ts', 'host/PluginCapabilityGuard.ts',
  'runtime/PluginSessionPool.ts'
].map((file) => compile(readEtsModule(file))).join('\n') +
  `;{ ${compile(readEtsModule('core/plugin/PluginHttpTransport.ts'))}; globalThis.PluginHttpTransport = PluginHttpTransport; }
  globalThis.api = { validatePluginManifest, PluginHostDispatcher, PluginNetSessions, PluginBatchStream, PluginCancelToken, PluginHttpError, PluginSessionPool,
    Utf8StreamDecoder, SseParser, httpAccessSignal, webSocketCheckUrl };`, context);
const { validatePluginManifest, PluginHostDispatcher, PluginNetSessions, PluginSessionPool, PluginCancelToken, Utf8StreamDecoder, SseParser,
  httpAccessSignal, webSocketCheckUrl } = context.api;
const { PluginHttpTransport } = context;
const plain = (value) => JSON.parse(JSON.stringify(value));

// ---- 解码与 SSE：任意切分结果都一样 ----
{
  const text = '\ufeffAé中😀\u0000尾';
  const bytes = enc(text);
  for (let size = 1; size <= bytes.length; size++) {
    const decoder = new Utf8StreamDecoder();
    let out = '';
    for (let i = 0; i < bytes.length; i += size) out += decoder.push(bytes.slice(i, i + size));
    out += decoder.push(new Uint8Array(0), true);
    assert.equal(out.replace(/^\ufeff/, ''), text.slice(1), `chunk ${size}`);
  }
  for (const bad of [[0xff, 0x41], [0xe4, 0xb8], [0xc0, 0x80], [0xf5, 0x41], [0xe4, 0x41]]) {
    assert.equal(new Utf8StreamDecoder().push(new Uint8Array(bad), true), new TextDecoder().decode(new Uint8Array(bad)), String(bad));
  }
  // 单独的代理码位不是合法 UTF-8：不能漏成半个字符。
  assert.match(new Utf8StreamDecoder().push(new Uint8Array([0xed, 0xa0, 0x80]), true), /^\ufffd+$/);
  const source = ': 注释\r\nevent: delta\r\ndata: {"a":1}\r\ndata: 第二行\r\nid: 7\r\n\r\ndata:无空格\n\n\n\rdata: [DONE]';
  const expected = [{ event: 'delta', data: '{"a":1}\n第二行', id: '7' }, { event: 'message', data: '无空格', id: '7' },
    { event: 'message', data: '[DONE]', id: '7' }];
  for (let size = 1; size <= source.length; size++) {
    const parser = new SseParser();
    const events = [];
    for (let i = 0; i < source.length; i += size) events.push(...parser.push(source.slice(i, i + size)));
    events.push(...parser.push('', true));
    assert.deepEqual(plain(events), expected, `sse chunk ${size}`);
  }
}

// ---- 句柄：数量上限、归属、空闲关闭 ----
{
  const sessions = new PluginNetSessions();
  const first = sessions.reserve('a', 'batch');
  sessions.reserve('a', 'batch');
  assert.throws(() => sessions.reserve('a', 'batch'), /最多 2 个/);
  sessions.reserve('b', 'batch');
  sessions.attach(first, { n: 1 });
  await assert.rejects(() => sessions.use('b', first.id, 'batch', async () => 1), /不存在/);
  await assert.rejects(() => sessions.use('a', first.id, 'stream', async () => 1), /不存在/);
  assert.equal(sessions.close('b', first.id), false);
  sessions.closePlugin('a');
  assert.equal(first.token.cancelled, true);
  assert.throws(() => sessions.attach(first, {}), /取消/);
  sessions.closePlugin('b');
}

// ---- 引擎：用真的传输层接系统库替身 ----
const manifest = validatePluginManifest({
  format: 'qyplugin', formatVersion: 1, id: 'io.test.net', name: 'Net', version: '1.0.0', runtime: 'js', main: 'index.js',
  permissions: ['network', 'storage'], domains: ['api.example.com', 'cdn.example.com'],
  contributes: { translation: { id: 't', name: 'T', handler: 'tr', languagePairs: [{ from: 'en', to: 'zh' }] } }
});
const files = new Map();
const plainRequests = [];
const port = {
  isWebParseEnabled: () => true, platformName: () => 'node', isDarkMode: () => false,
  resolveHostAddresses: async () => ['93.184.216.34'],
  base64Encode: (b) => Buffer.from(b).toString('base64'),
  mkdirs: async () => {}, removePath: async (path) => { files.delete(path); },
  statPath: async (path) => path === '/p/data/books' ? { exists: true, isDirectory: true, size: 0, mtimeMs: 0 } : null,
  renamePath: async (from, to) => { if (port.renameFails) throw new Error('rename'); files.set(to, files.get(from)); files.delete(from); },
  writeFileBytes: async (path, data) => { files.set(path, Buffer.from(data)); },
  appendFileBytes: async (path, data) => { files.set(path, Buffer.concat([files.get(path) || Buffer.alloc(0), Buffer.from(data)])); },
  openHttpStream: (id, req) => PluginHttpTransport.open(id, req),
  openWebSocket: (id, spec) => PluginHttpTransport.openSocket(id, spec),
  httpRequest: async (id, req) => {
    if (PluginHttpTransport.handles(req)) return await PluginHttpTransport.request(id, req);
    plainRequests.push(req.url);
    return { status: 200, headers: {}, text: 'plain', finalUrl: req.url };
  }
};
const dispatcher = new PluginHostDispatcher(port, () => ({}), async () => {});
const call = async (method, meta, bytes, as = manifest) => {
  const res = await dispatcher.dispatch(as, '/p', method, JSON.stringify(meta), bytes);
  const out = JSON.parse(res.metaJson);
  if (res.bytes) out.bytes = Buffer.from(res.bytes);
  return out;
};
const buffer = (text) => { const b = enc(text); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength); };

// SSE：边到边读；短超时返回 timedOut；读完句柄收回。
{
  let client;
  net.script = (c, resolve) => {
    client = c;
    c.resolve = resolve;
    setTimeout(() => c.emit('headersReceive', { 'Content-Type': 'text/event-stream', 'Set-Cookie': ['a=1', 'b=2'] }), 5);
  };
  const started = Date.now();
  const head = await call('http.open', { url: 'https://api.example.com/v1', method: 'POST', body: { stream: true }, mode: 'sse', cancelKey: 'ai' });
  assert.ok(Date.now() - started < 120, 'SSE 收到响应头就返回');
  assert.equal(head.status, 0);
  assert.equal(client.options.header.Accept, 'text/event-stream');
  assert.equal(client.options.header['Content-Type'], 'application/json; charset=utf-8');
  assert.equal(client.options.header.Cookie, 'src=plugin://io.test.net');
  assert.equal(client.options.extraData, '{"stream":true}');
  assert.equal(client.options.maxRedirects, 0);
  assert.equal(client.options.usingCache, false);
  assert.equal(client.interceptors.length, 1);
  assert.deepEqual(cookies.pop(), ['https://api.example.com/v1', 'a=1, b=2']);
  assert.deepEqual(await call('http.read', { id: head.id, timeoutMs: 20 }), { done: false, timedOut: true, events: [] });
  const reading = call('http.read', { id: head.id, timeoutMs: 2000 });
  client.data('data: 你');
  await wait(10);
  client.data('好\n\n');
  assert.deepEqual(await reading, { done: false, timedOut: false, events: [{ event: 'message', data: '你好' }] });
  client.data('data: 完\n\n');
  client.resolve(200);
  const tail = await call('http.read', { id: head.id });
  assert.equal(tail.events[0].data, '完');
  assert.deepEqual(await call('http.read', { id: head.id }), { done: true, timedOut: false, status: 200, events: [] });
  await assert.rejects(() => call('http.read', { id: head.id }), /已经关闭/);
  assert.equal(client.destroyed, true);
}

// 很短的报错响应：等到真实状态码再返回。
{
  net.script = (c, resolve) => {
    c.emit('headersReceive', { 'content-length': '20', 'cf-mitigated': 'challenge' });
    setTimeout(() => { c.data('{"error":"x"}'); resolve(403); }, 20);
  };
  const head = await call('http.open', { url: 'https://api.example.com/v1' });
  assert.equal(head.status, 403);
  assert.equal(head.accessSignal, 'challenge_required');
  assert.equal((await call('http.read', { id: head.id })).text, '{"error":"x"}');
  assert.equal(await call('http.close', { id: head.id }), true);
  assert.equal(await call('http.close', { id: head.id }), false);
}

// 重定向逐跳核对：白名单外不发第二个请求；系统用“超过次数”报错时也能认出来。
{
  const before = net.clients.length;
  net.script = (c, resolve, reject) => {
    c.emit('headersReceive', { Location: c.url.includes('/evil') ? 'https://evil.example.net/x' : 'https://cdn.example.com/ok' });
    if (c.url.includes('cdn')) { c.handlers.headersReceive({ 'content-length': '2' }); c.data('ok'); resolve(200); return; }
    reject(Object.assign(new Error('Number of redirects hit maximum amount'), { code: 2300047 }));
  };
  await assert.rejects(() => call('http.open', { url: 'https://api.example.com/evil' }), /白名单/);
  assert.equal(net.clients.length, before + 1);
  net.script = (c, resolve, reject) => {
    if (c.url.includes('cdn')) { c.emit('headersReceive', { 'content-length': '2' }); c.data('ok'); resolve(200); return; }
    c.emit('headersReceive', { Location: 'https://cdn.example.com/ok' });
    reject(Object.assign(new Error('Number of redirects hit maximum amount'), { code: 2300047 }));
  };
  const head = await call('http.open', { url: 'https://api.example.com/go', headers: { Authorization: 'k' }, mode: 'bytes' });
  assert.equal(head.finalUrl, 'https://cdn.example.com/ok');
  assert.equal(net.clients.at(-1).options.header.Authorization, undefined, '跨域跳转不带凭据');
  assert.equal(String((await call('http.read', { id: head.id })).bytes), 'ok');
  await call('http.close', { id: head.id });
  await assert.rejects(() => call('http.open', { url: 'https://other.example.com/' }), /白名单/);
}

// 取消：普通请求、流、批量都能按名字叫停，连接真的断开。
{
  net.script = () => {};
  const pending = call('http.request', { url: 'https://api.example.com/slow', cancelKey: 'k', throwOnError: false, cache: 'no-store' });
  const other = call('http.request', { url: 'https://api.example.com/slow2', cancelKey: 'k2', cache: 'no-store' });
  await wait(20);
  const [a, b] = net.clients.slice(-2);
  assert.equal(await call('http.cancel', { cancelKey: 'k' }), 1);
  assert.equal((await pending).errorCode, 'CANCELLED');
  assert.equal(a.destroyed, true);
  assert.equal(b.destroyed, false);
  assert.equal(await call('http.cancel', { cancelKey: 'k' }), 0);
  dispatcher.releaseConnections('io.test.net');
  await assert.rejects(() => other, /取消/);
  assert.equal(b.destroyed, true);
  assert.equal((await call('http.request', { url: 'https://api.example.com/x' })).text, 'plain');
  assert.deepEqual(plainRequests.splice(0), ['https://api.example.com/x'], '没用新选项的请求仍走原通道');
}

// 传输选项
{
  net.script = (c, resolve) => resolve({ responseCode: 200, header: { 'content-type': 'text/html; charset=gbk' }, result: new Uint8Array([0xc4, 0xe3]).buffer });
  const res = await call('http.request', { url: 'https://api.example.com/a', httpVersion: '1.1', proxy: 'direct', cache: 'no-store', cookieMode: 'manual' });
  assert.equal(res.text, '你');
  const { options } = net.clients.at(-1);
  assert.deepEqual([options.usingProtocol, options.usingProxy, options.usingCache, options.header.Cookie], ['h1', false, false, undefined]);
  for (const bad of [{ httpVersion: '2' }, { proxy: 'http://x' }, { cache: 'x' }]) {
    await assert.rejects(() => call('http.request', { url: 'https://api.example.com/a', ...bad }), /只能是/);
  }
}

// 批量：先到先得、够用就停、没发的不再发。
{
  const resolvers = new Map();
  net.script = (c, resolve) => resolvers.set(c.url, () => resolve({ responseCode: 200, header: {}, result: buffer(c.url) }));
  const requests = Array.from({ length: 20 }, (_, i) => ({ url: `https://api.example.com/${i}`, cache: 'no-store', responseType: i === 2 ? 'bytes' : 'text' }));
  const head = await call('http.batchOpen', { requests, concurrency: 3 });
  assert.equal(head.total, 20);
  await wait(20);
  assert.deepEqual([...resolvers.keys()].length, 3);
  assert.deepEqual(await call('http.batchNext', { id: head.id, timeoutMs: 10 }), { item: null, pending: 20, done: false });
  resolvers.get('https://api.example.com/2')();
  const first = await call('http.batchNext', { id: head.id });
  assert.deepEqual([first.item.index, String(first.bytes), first.pending], [2, 'https://api.example.com/2', 19]);
  await wait(20);
  assert.equal(resolvers.size, 4);
  const inflight = net.clients.slice(-3);
  assert.equal(await call('http.close', { id: head.id }), true);
  await wait(10);
  assert.ok(inflight.every((c) => c.destroyed));
  assert.equal(resolvers.size, 4);

  net.script = (c, resolve) => resolve({ responseCode: 200, header: {}, result: buffer('x') });
  const small = await call('http.batchOpen', { requests: requests.slice(0, 2) });
  const got = [await call('http.batchNext', { id: small.id }), await call('http.batchNext', { id: small.id })];
  assert.deepEqual(got.map((step) => step.item.index).sort(), [0, 1]);
  assert.equal(got[1].pending, 0);
  await assert.rejects(() => call('http.batchOpen', { requests: Array(257).fill({ url: 'https://api.example.com/' }) }), /256/);
  await assert.rejects(() => call('http.batchOpen', { requests: [{ url: 'https://evil.example.net/' }] }), /白名单/);
}

// 下载：直接进 data/；失败、超限、取消都不留文件。
{
  net.script = (c, resolve) => { c.emit('headersReceive', { 'content-type': 'x' }); c.data('abc'); setTimeout(() => { c.data('def'); resolve(200); }, 5); };
  const ok = await call('http.download', { url: 'https://cdn.example.com/f', path: 'data/a/b.bin' });
  assert.deepEqual([ok.ok, ok.size, ok.path], [true, 6, 'data/a/b.bin']);
  assert.equal(String(files.get('/p/data/a/b.bin')), 'abcdef');
  assert.equal(files.size, 1);
  await assert.rejects(() => call('http.download', { url: 'https://cdn.example.com/f', path: 'data/a/b.bin', maxBytes: 4 }), /上限/);
  assert.equal(String(files.get('/p/data/a/b.bin')), 'abcdef', '失败不动原来的文件');
  port.renameFails = true;
  await assert.rejects(() => call('http.download', { url: 'https://cdn.example.com/f', path: 'data/a/b.bin' }), /rename/);
  port.renameFails = false;
  assert.equal(String(files.get('/p/data/a/b.bin')), 'abcdef', '换名失败也不动');
  await assert.rejects(() => call('http.download', { url: 'https://cdn.example.com/f', path: 'data/books' }), /文件夹/);
  net.script = (c, resolve) => { c.emit('headersReceive', { 'content-length': '3' }); c.data('404'); resolve(404); };
  const missing = await call('http.download', { url: 'https://cdn.example.com/f', path: 'data/c.bin' });
  assert.deepEqual([missing.ok, missing.status, missing.path], [false, 404, undefined]);
  net.script = (c) => { c.emit('headersReceive', {}); c.data('abc'); };
  const cancelled = call('http.download', { url: 'https://cdn.example.com/f', path: 'data/c.bin', cancelKey: 'dl' });
  await wait(200);
  assert.equal(await call('http.cancel', { cancelKey: 'dl' }), 1);
  await assert.rejects(() => cancelled, /取消/);
  assert.deepEqual([...files.keys()], ['/p/data/a/b.bin']);
  await assert.rejects(() => call('http.download', { url: 'https://cdn.example.com/f', path: 'assets/c.bin' }), /data\//);
  const noStorage = { ...manifest, permissions: ['network'] };
  await assert.rejects(() => call('http.download', { url: 'https://cdn.example.com/f', path: 'data/c.bin' }, undefined, noStorage), /storage/);
  await call('fs.appendBytes', { path: 'data/log' }, enc('1'));
  await call('fs.appendBytes', { path: 'data/log' }, enc('2'));
  assert.equal(String(files.get('/p/data/log')), '12');
}

// WebSocket
{
  assert.equal(webSocketCheckUrl('wss://a.b/c'), 'https://a.b/c');
  assert.throws(() => webSocketCheckUrl('https://a.b/c'), /ws:/);
  net.socketScript = (s) => setTimeout(() => s.handlers.open({ code: 0 }, {}), 2);
  const { id } = await call('ws.open', { url: 'wss://api.example.com/tts', headers: { 'X-K': '1' }, protocols: ['a', 'b c'], proxy: 'direct' });
  const socket = net.sockets.at(-1);
  assert.deepEqual([socket.options.header['X-K'], socket.options.header.Cookie, socket.options.protocol, socket.options.proxy],
    ['1', 'src=plugin://io.test.net', 'a', 'no-proxy']);
  await call('ws.send', { id, text: 'hi' });
  await call('ws.send', { id }, enc('bin'));
  assert.equal(socket.sent[0], 'hi');
  assert.equal(Buffer.from(socket.sent[1]).toString(), 'bin');
  assert.deepEqual(await call('ws.read', { id, timeoutMs: 10 }), { frames: [], closed: false });
  const reading = call('ws.read', { id });
  socket.handlers.message(null, '{"t":1}');
  assert.deepEqual((await reading).frames, [{ text: '{"t":1}' }]);
  socket.handlers.message(null, buffer('AB'));
  socket.handlers.message(null, 't');
  socket.handlers.message(null, buffer('C'));
  const frames = await call('ws.read', { id });
  assert.deepEqual(frames.frames, [{ offset: 0, length: 2 }, { text: 't' }, { offset: 2, length: 1 }]);
  assert.equal(String(frames.bytes), 'ABC');
  socket.handlers.close(null, { code: 1000, reason: 'bye' });
  assert.deepEqual(await call('ws.read', { id }), { frames: [], closed: true, code: 1000, reason: 'bye' });
  await assert.rejects(() => call('ws.read', { id }), /已经关闭/);
  await assert.rejects(() => call('ws.open', { url: 'wss://evil.example.net/' }), /白名单/);
  await assert.rejects(() => call('ws.open', { url: 'ws://127.0.0.1/' }), /白名单/);
  net.socketScript = (s) => setTimeout(() => s.handlers.error({ code: 200, message: 'refused' }), 2);
  await assert.rejects(() => call('ws.open', { url: 'wss://api.example.com/' }), /refused/);
}

// 验证信号：只认明确的验证页。
assert.equal(httpAccessSignal(403, { Server: 'cloudflare' }, '<script src="/cdn-cgi/challenge-platform/x"></script>'), 'challenge_required');
assert.equal(httpAccessSignal(403, { Server: 'cloudflare' }, '{"error":"forbidden"}'), '');
assert.equal(httpAccessSignal(403, { Server: 'nginx' }, '_cf_chl_opt'), '');
assert.equal(httpAccessSignal(200, { 'cf-mitigated': 'challenge' }, ''), '');

// 脚本调用被取消或超时：正在等的网络调用立即失败、连接断开，脚本照常收尾；别的调用不受影响。
{
  const run = { id: 'r', deadlineAt: Date.now() + 5000, cancel: new PluginCancelToken() };
  const inRun = (method, meta) => dispatcher.dispatch(manifest, '/p', method, JSON.stringify(meta), undefined, { interactive: false, run })
    .then((res) => JSON.parse(res.metaJson));
  net.script = (c) => { if (c.url.includes('sse')) c.emit('headersReceive', { 'content-type': 'text/event-stream' }); };
  const info = await inRun('env.run', {});
  assert.equal(info.runId, 'r');
  assert.ok(info.remainingMs > 4000 && !info.cancelled);
  assert.equal(await call('env.run', {}), null);
  const stream = await inRun('http.open', { url: 'https://api.example.com/sse', mode: 'sse' });
  const waits = [inRun('http.request', { url: 'https://api.example.com/1', cache: 'no-store' }), inRun('http.read', { id: stream.id }),
    inRun('http.download', { url: 'https://api.example.com/2', path: 'data/z' }), inRun('env.sleep', { ms: 5000 }),
    inRun('http.batch', { requests: [{ url: 'https://api.example.com/3', cache: 'no-store' }] })];
  await wait(20);
  const clients = net.clients.slice(-3);
  run.cancel.cancel();
  const settled = await Promise.allSettled(waits);
  assert.deepEqual(settled.map((item) => item.status), ['rejected', 'rejected', 'rejected', 'rejected', 'fulfilled']);
  assert.equal(settled[4].value[0].errorCode, 'CANCELLED');
  assert.ok(clients.every((c) => c.destroyed));
  assert.equal((await inRun('env.run', {})).cancelled, true);
  await assert.rejects(() => inRun('http.request', { url: 'https://api.example.com/4', cache: 'no-store' }), /取消/);
  assert.equal(await inRun('fs.appendBytes', { path: 'data/keep' }), true, '取消后仍能存进度');
  assert.deepEqual(await call('http.read', { id: stream.id, timeoutMs: 0 }), { done: false, timedOut: true, events: [] }, '流不随调用结束而关');
}
{
  const seen = [];
  let hostCall = null;
  let finish = null;
  PluginSessionPool.setDriver({
    sessionCreate: (...args) => { hostCall = args[5]; return 1; },
    sessionLoadEntry: async () => ({ success: true }),
    sessionInvoke: () => new Promise((resolve) => { finish = resolve; }),
    sessionResolve: (_id, _call, ok, meta) => { seen.push([ok, meta]); return true; },
    sessionCancel: () => finish({ success: false, error: 'cancelled', cancelled: true, timedOut: false }),
    sessionRelease() {}
  });
  const pool = new PluginSessionPool(dispatcher);
  net.script = () => {};
  const timed = pool.invoke(manifest, '/p', 'h', {}, { wallTimeoutMs: 1000 });
  await wait(20);
  hostCall(1, 'http.request', JSON.stringify({ url: 'https://api.example.com/w', cache: 'no-store' }));
  await wait(20);
  const client = net.clients.at(-1);
  await assert.rejects(() => timed, /没有完成，已中止/);
  await wait(5);
  assert.equal(client.destroyed, true, '超时后不再等响应');
  assert.equal(seen[0][0], false);
  const token = new PluginCancelToken();
  const soft = pool.invoke(manifest, '/p', 'h', {}, { cancel: token });
  await wait(5);
  token.cancel();
  hostCall(2, 'env.run', '{}');
  await wait(5);
  assert.equal(JSON.parse(seen.at(-1)[1]).cancelled, true);
  finish({ success: true, metaJson: '"saved"' });
  assert.equal((await soft).data, 'saved', '取消不强行中止脚本');
  await assert.rejects(() => pool.invoke(manifest, '/p', 'h', {}, { cancel: token }), /取消/);
  assert.equal(pool.getInvocations('io.test.net').length, 3);
  pool.releasePlugin('io.test.net');
}

// 令牌：先取消后登记也会立即回调；输掉的一方稍后失败不算未处理的拒绝。
{
  const token = new PluginCancelToken();
  const race = token.race(wait(5).then(() => { throw new Error('late'); }));
  token.cancel();
  await assert.rejects(() => race, /取消/);
  let hit = 0;
  token.onCancel(() => hit++);
  assert.equal(hit, 1);
  await wait(20);
}
// 后台脚本里的包装：参数、二进制与读完之后的行为。
{
  const cpp = readFileSync(new URL('../pluginengine/src/main/cpp/qjs_guest.cpp', import.meta.url), 'utf8');
  const prelude = /R"JS\(([\s\S]*?)\)JS"/.exec(cpp)[1];
  const log = [];
  const answers = [];
  const guest = vm.createContext({ console });
  for (const name of ['Uint8Array', 'ArrayBuffer']) guest[name] = globalThis[name];
  guest.__host = (method, meta, bytes) => {
    log.push({ method, meta: JSON.parse(meta), bytes });
    const [value, binary] = answers.shift();
    return { meta: JSON.stringify(value), bytes: binary };
  };
  vm.runInContext(prelude.replace(/^[\s\S]*?const rawHost = [^;]+;/, (head) => head.replace(/const rawHost = [^;]+;/, 'const rawHost = globalThis.__host;')), guest);
  const { qingye } = guest;
  answers.push([{ id: 's', status: 0, headers: {}, finalUrl: 'u' }], [{ done: false, timedOut: false, text: 'a' }],
    [{ done: true, timedOut: false, status: 200, text: 'b' }]);
  const stream = qingye.http.stream('https://a/', { body: enc('xy'), method: 'POST', cancelKey: 'k' });
  assert.deepEqual([log[0].method, log[0].meta.body, Buffer.from(log[0].bytes).toString()], ['http.open', undefined, 'xy']);
  assert.equal(stream.read(5).text, 'a');
  assert.deepEqual(log[1].meta, { id: 's', timeoutMs: 5 });
  assert.equal(stream.read({ timeoutMs: 6 }).done, true);
  assert.deepEqual(plain(stream.read()), { done: true, timedOut: false, status: 200, text: '' });
  answers.push([{ id: 's', status: 0, headers: {}, finalUrl: 'u' }], [{ done: false, timedOut: true }]);
  const json = qingye.http.stream('https://a/', { body: { a: 1 }, mode: 'bytes' });
  assert.deepEqual(log.at(-1).meta.body, { a: 1 });
  assert.equal(json.read().bytes.length, 0);
  answers.push([{ id: 'b', total: 1 }], [{ item: { index: 0 }, pending: 0, done: false }, enc('z').buffer.slice(0)]);
  const batch = qingye.http.batchStream(['https://a/'], { concurrency: 2 });
  assert.deepEqual(log.at(-1).meta, { concurrency: 2, requests: [{ url: 'https://a/', method: 'GET' }] });
  assert.equal(Buffer.from(batch.next().item.bytes).toString()[0], 'z');
  assert.equal(batch.next().done, true);
  answers.push([{ id: 'w' }], [true], [{ frames: [{ offset: 0, length: 1 }, { text: 't' }], closed: true, code: 1000 }, new Uint8Array([65]).buffer]);
  const socket = qingye.ws.open('wss://a/');
  socket.send('x');
  const got = socket.read();
  assert.deepEqual([Buffer.from(got.frames[0].bytes).toString(), got.frames[1].text, got.closed, got.code], ['A', 't', true, 1000]);
}
dispatcher.releaseConnections('io.test.net');
console.log('plugin-net-check passed');
