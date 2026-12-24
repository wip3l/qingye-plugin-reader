#!/usr/bin/env node
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { stripTypeScriptTypes } from 'node:module';
import { readEtsModule } from './lib/ets-module-staging.mjs';

const compile = (src) =>
  stripTypeScriptTypes(
    src.replace(/^import\s+[\s\S]*?from\s+['"][^'"]+['"];?\r?\n/gm, '').replace(/^export /gm, ''),
    { mode: 'strip' }
  );

const ctx = vm.createContext({ console });
vm.runInContext(
  compile(readEtsModule('spec/PluginManifest.ts')) +
    '\n' +
    compile(readEtsModule('host/PluginHostPort.ts')) +
    compile(readEtsModule('host/PluginFileCache.ts')) +
    compile(readEtsModule('host/PluginNetSessions.ts')) +
    '\n' +
    compile(readEtsModule('host/PluginCapabilityGuard.ts')) +
    '\nglobalThis.api = { validatePluginManifest, assertPluginCallPermitted, requiresWebParseGate, PluginHostDispatcher,' +
    ' resolveRedirectLocation, isPrivateOrLoopbackHost, isPrivateIpAddress, matchesDomainAllowlist };',
  ctx
);
const {
  validatePluginManifest,
  assertPluginCallPermitted,
  requiresWebParseGate,
  PluginHostDispatcher,
  resolveRedirectLocation,
  isPrivateOrLoopbackHost,
  isPrivateIpAddress,
  matchesDomainAllowlist
} = ctx.api;

const baseManifest = validatePluginManifest({
  format: 'qyplugin',
  formatVersion: 1,
  id: 'io.qingye.test.guard',
  name: 'Guard Test',
  version: '1.0.0',
  runtime: 'js',
  main: 'index.js',
  permissions: ['network', 'storage'],
  domains: ['api.dictionary.example.com', '*.sub.example.org'],
  contributes: {
    translation: { id: 't', name: 'T', handler: 'tr', languagePairs: [{ from: 'en', to: 'zh' }] }
  }
});

// 1. Declared permissions pass, undeclared permissions throw
assertPluginCallPermitted(baseManifest, 'kv.get', { key: 'a' }, false);
assertPluginCallPermitted(baseManifest, 'fs.writeText', { path: 'data/cache.json' }, false);
assert.throws(() => assertPluginCallPermitted(baseManifest, 'fs.writeText', { path: 'src/index.js' }, false));
assert.throws(() => assertPluginCallPermitted(baseManifest, 'secrets.get', { key: 'token' }, false));

// 2. Domain whitelist allows exact and subdomain matches, blocks others
assertPluginCallPermitted(
  baseManifest,
  'http.request',
  { url: 'https://api.dictionary.example.com/v1/query?q=hello' },
  false
);
assertPluginCallPermitted(
  baseManifest,
  'http.request',
  { url: 'https://dict.sub.example.org/lookup' },
  false
);
assert.throws(() =>
  assertPluginCallPermitted(baseManifest, 'http.request', { url: 'https://evil.example.net/steal' }, false)
);

// 3. SSRF protection blocks loopback, RFC1918 private IPs, link-local, and IPv6 local addresses
const wildcardManifest = validatePluginManifest({
  format: 'qyplugin',
  formatVersion: 1,
  id: 'io.qingye.test.wildcard',
  name: 'Wildcard Test',
  version: '1.0.0',
  runtime: 'js',
  main: 'index.js',
  permissions: ['network'],
  domains: ['*'],
  contributes: {
    translation: { id: 't', name: 'T', handler: 'tr', languagePairs: [{ from: 'en', to: 'zh' }] }
  }
});

for (const blockedUrl of [
  'http://localhost:8080/api',
  'http://127.0.0.1:25130/proxy',
  'http://10.0.0.5/internal',
  'http://172.16.12.1/admin',
  'http://192.168.1.1/router',
  'http://169.254.169.254/latest/meta-data/',
  'http://[::1]:3000/test',
  'http://[fe80::1]/link',
  'http://[fd00::1234]/ula',
  'file:///etc/passwd',
  // 宽松 IPv4 写法与 IPv4 映射的 IPv6
  'http://2130706433/',
  'http://0x7f.0.0.1/',
  'http://0177.0.0.1/',
  'http://127.1/',
  'http://0.0.0.0/',
  'http://100.64.1.2/cgnat',
  'http://[::ffff:127.0.0.1]/',
  'http://[::ffff:7f00:1]/',
  'http://[64:ff9b::a00:1]/',
  'http://[2002:c0a8:101::]/',
  // 专用主机名（含末尾的点）
  'http://foo.localhost/',
  'http://printer.local./',
  'http://localhost./',
  'http://db.internal/',
  // 解析不一致的写法
  'http://user:pw@public.example.com/',
  'http://public.example.com\\@127.0.0.1/',
  'http://public.example.com /x',
  'http:///nohost'
]) {
  assert.throws(
    () => assertPluginCallPermitted(wildcardManifest, 'http.request', { url: blockedUrl }, true),
    `Expected SSRF block for ${blockedUrl}`
  );
}

// 3b. 以 fc / fd 开头的普通域名不再被误判为 IPv6 唯一本地地址
for (const okUrl of ['https://fcdn.example.com/a', 'https://fd.example.org/', 'https://1e100.net/', 'https://[2001:db8::1]/']) {
  assertPluginCallPermitted(wildcardManifest, 'http.request', { url: okUrl }, true);
}
assert.equal(isPrivateOrLoopbackHost('fc00.example.com'), false);
assert.equal(isPrivateOrLoopbackHost('[fc00::1]:8080'), true);
assert.equal(isPrivateIpAddress('192.168.0.10'), true);
assert.equal(isPrivateIpAddress('fe80::1%wlan0'), true);
assert.equal(isPrivateIpAddress('8.8.8.8'), false);
assert.equal(isPrivateIpAddress('2606:4700::1111'), false);
assert.equal(matchesDomainAllowlist('api.dictionary.example.com.', baseManifest.domains), true);
assert.equal(matchesDomainAllowlist('API.Dictionary.Example.com:443', baseManifest.domains), true);
assert.equal(matchesDomainAllowlist('[::1]:8080', ['localhost:8080']), false);

// 3c. Location 解析
assert.equal(resolveRedirectLocation('https://a.example.com/x/y?q=1', '/z'), 'https://a.example.com/z');
assert.equal(resolveRedirectLocation('https://a.example.com/x/y?q=1', 'z?k=2'), 'https://a.example.com/x/z?k=2');
assert.equal(resolveRedirectLocation('https://a.example.com/x/y/z', '../w'), 'https://a.example.com/x/w');
assert.equal(resolveRedirectLocation('https://a.example.com/x', '//b.example.com/p'), 'https://b.example.com/p');
assert.equal(resolveRedirectLocation('https://a.example.com/x/y', '?page=2'), 'https://a.example.com/x/y?page=2');
assert.equal(resolveRedirectLocation('https://a.example.com/x', 'http://c.example.com/'), 'http://c.example.com/');
assert.equal(resolveRedirectLocation('https://a.example.com/', '/../../etc'), 'https://a.example.com/etc');

// 4. Online web-parse gate enforces domains: ["*"], contentSource, and webview.verify
assert.equal(requiresWebParseGate(baseManifest), false);
assert.equal(requiresWebParseGate(wildcardManifest), true);
assert.throws(() =>
  assertPluginCallPermitted(wildcardManifest, 'http.request', { url: 'https://public.example.com/data' }, false)
);
assertPluginCallPermitted(wildcardManifest, 'http.request', { url: 'https://public.example.com/data' }, true);

// 5. PluginHostDispatcher supports keyBase64/keyHex HMAC and verifyWeb callbackUrlPrefix
{
  let capturedHmacKey = null;
  let capturedVerifySpec = null;
  const mockPort = {
    isWebParseEnabled: () => true,
    base64Decode: (b64) => new Uint8Array(Buffer.from(b64, 'base64')),
    hmacHex: async (_alg, keyBytes) => {
      capturedHmacKey = Array.from(keyBytes);
      return 'deadbeef';
    },
    openVerifyWeb: async (_pluginId, spec) => {
      capturedVerifySpec = spec;
      return 'http://localhost:9382/callback?code=ok123';
    }
  };
  const dispatcher = new PluginHostDispatcher(mockPort, () => ({}), async () => {});
  const oauthManifest = validatePluginManifest({
    format: 'qyplugin',
    formatVersion: 1,
    id: 'io.qingye.test.oauth',
    name: 'OAuth Test',
    version: '1.0.0',
    runtime: 'js',
    main: 'src/index.js',
    permissions: ['network', 'webview.verify', 'tts'],
    domains: ['oauth.example.com'],
    contributes: {
      tts: {
        id: 't1',
        name: 'TTS',
        outputFormat: 'mp3',
        concurrentRate: '3/1000',
        handler: 'synth',
        voices: [
          { id: 'pcm_v', name: 'PCM', lang: 'zh-CN', outputFormat: 'pcm16le', sampleRate: 16000, concurrentRate: '3/1000' },
          { id: 'mp3_v', name: 'MP3', lang: 'zh-CN', outputFormat: 'mp3' }
        ]
      }
    }
  });
  assert.equal(oauthManifest.contributes.tts.concurrentRate, '3/1000');
  assert.equal(oauthManifest.contributes.tts.voices[0].outputFormat, 'pcm16le');
  assert.equal(oauthManifest.contributes.tts.voices[0].sampleRate, 16000);
  assert.equal(oauthManifest.contributes.tts.voices[0].concurrentRate, '3/1000');

  const hmacRes = await dispatcher.dispatch(
    oauthManifest,
    '/tmp/plugin',
    'crypto.hmac',
    JSON.stringify({ algorithm: 'SHA256', keyBase64: Buffer.from([0x00, 0xff, 0x10]).toString('base64'), text: 'hi' })
  );
  assert.equal(JSON.parse(hmacRes.metaJson), 'deadbeef');
  assert.deepEqual(capturedHmacKey, [0x00, 0xff, 0x10]);

  const webRes = await dispatcher.dispatch(
    oauthManifest,
    '/tmp/plugin',
    'ui.verifyWeb',
    JSON.stringify({
      url: 'https://oauth.example.com/authorize',
      title: 'Login',
      callbackUrlPrefix: 'http://localhost:9382/callback'
    })
  );
  assert.equal(JSON.parse(webRes.metaJson), 'http://localhost:9382/callback?code=ok123');
  assert.equal(capturedVerifySpec.callbackUrlPrefix, 'http://localhost:9382/callback');

  await assert.rejects(
    () => dispatcher.dispatch(
      oauthManifest,
      '/tmp/plugin',
      'ui.verifyWeb',
      JSON.stringify({
        url: 'https://oauth.example.com/authorize',
        callbackUrlPrefix: 'javascript:alert(1)'
      })
    ),
    /callbackUrlPrefix/
  );
}

// 6. http.request 由引擎逐跳跟随重定向，每一跳都核对白名单、局域网与 DNS
{
  const netManifest = validatePluginManifest({
    format: 'qyplugin',
    formatVersion: 1,
    id: 'io.qingye.test.redirect',
    name: 'Redirect Test',
    version: '1.0.0',
    runtime: 'js',
    main: 'index.js',
    permissions: ['network'],
    domains: ['api.example.com', 'cdn.example.com', 'rebind.example.com'],
    contributes: {
      translation: { id: 't', name: 'T', handler: 'tr', languagePairs: [{ from: 'en', to: 'zh' }] }
    }
  });
  const lanManifest = validatePluginManifest({
    format: 'qyplugin',
    formatVersion: 1,
    id: 'io.qingye.test.redirect.lan',
    name: 'Redirect LAN',
    version: '1.0.0',
    runtime: 'js',
    main: 'index.js',
    permissions: ['network', 'network.lan'],
    domains: ['rebind.example.com'],
    contributes: {
      translation: { id: 't', name: 'T', handler: 'tr', languagePairs: [{ from: 'en', to: 'zh' }] }
    }
  });

  const makeDispatcher = (routes, dns = {}) => {
    const calls = [];
    const port = {
      isWebParseEnabled: () => true,
      resolveHostAddresses: async (host) => {
        if (dns[host] instanceof Error) throw dns[host];
        return dns[host] || ['93.184.216.34'];
      },
      httpRequest: async (_id, req) => {
        calls.push({ ...req });
        const route = routes[req.url];
        if (!route) throw new Error(`unexpected request ${req.url}`);
        return { status: 200, headers: {}, text: '', finalUrl: '', ...route };
      }
    };
    return { dispatcher: new PluginHostDispatcher(port, () => ({}), async () => {}), calls };
  };
  const send = (dispatcher, manifest, meta) =>
    dispatcher.dispatch(manifest, '/tmp/plugin', 'http.request', JSON.stringify(meta));

  // 同域相对跳转：照常跟随，宿主每次都被要求不自动跟随
  {
    const { dispatcher, calls } = makeDispatcher({
      'https://api.example.com/a': { status: 302, headers: { Location: '/b' } },
      'https://api.example.com/b': { status: 200, text: 'ok' }
    });
    const res = JSON.parse((await send(dispatcher, netManifest, { url: 'https://api.example.com/a' })).metaJson);
    assert.equal(res.text, 'ok');
    assert.equal(calls.length, 2);
    assert.ok(calls.every((c) => c.followRedirects === false));
  }

  // 跳出白名单：拦截，且不发出第二个请求
  {
    const { dispatcher, calls } = makeDispatcher({
      'https://api.example.com/a': { status: 302, headers: { location: 'https://evil.example.net/steal' } }
    });
    await assert.rejects(() => send(dispatcher, netManifest, { url: 'https://api.example.com/a' }), /白名单/);
    assert.equal(calls.length, 1);
  }

  // 跳到本机地址：拦截
  {
    const { dispatcher, calls } = makeDispatcher({
      'https://api.example.com/a': { status: 307, headers: { location: 'http://127.0.0.1:8080/admin' } }
    });
    await assert.rejects(() => send(dispatcher, netManifest, { url: 'https://api.example.com/a' }));
    assert.equal(calls.length, 1);
  }

  // 跨域跳转去掉凭据头；POST 遇到 303 改成 GET 并丢弃请求体
  {
    const { dispatcher, calls } = makeDispatcher({
      'https://api.example.com/login': { status: 303, headers: { location: 'https://cdn.example.com/done' } },
      'https://cdn.example.com/done': { status: 200, text: 'done' }
    });
    await send(dispatcher, netManifest, {
      url: 'https://api.example.com/login',
      method: 'POST',
      headers: { Authorization: 'Bearer t', Cookie: 'sid=1', 'Content-Type': 'application/json', 'X-Trace': '7' },
      body: { user: 'a' }
    });
    assert.equal(calls[1].method, 'GET');
    assert.equal(calls[1].body, undefined);
    assert.deepEqual(Object.keys(calls[1].headers), ['X-Trace']);
  }

  // 同源 307 保留方法、请求体与凭据头
  {
    const { dispatcher, calls } = makeDispatcher({
      'https://api.example.com/v1': { status: 307, headers: { location: '/v2' } },
      'https://api.example.com/v2': { status: 200 }
    });
    await send(dispatcher, netManifest, {
      url: 'https://api.example.com/v1',
      method: 'POST',
      headers: { Authorization: 'Bearer t' },
      body: 'x=1'
    });
    assert.equal(calls[1].method, 'POST');
    assert.equal(calls[1].body, 'x=1');
    assert.equal(calls[1].headers.Authorization, 'Bearer t');
  }

  // 重定向循环与次数上限
  {
    const { dispatcher } = makeDispatcher({
      'https://api.example.com/a': { status: 302, headers: { location: '/b' } },
      'https://api.example.com/b': { status: 302, headers: { location: '/a' } }
    });
    await assert.rejects(() => send(dispatcher, netManifest, { url: 'https://api.example.com/a' }), /循环/);
    const chain = {};
    for (let i = 0; i < 7; i++) chain[`https://api.example.com/${i}`] = { status: 301, headers: { location: `/${i + 1}` } };
    const long = makeDispatcher(chain);
    await assert.rejects(() => send(long.dispatcher, netManifest, { url: 'https://api.example.com/0' }), /超过 5 次/);
    assert.equal(long.calls.length, 6);
  }

  // 宿主没能停在 3xx、自己跟到了白名单外：按 finalUrl 事后核对并丢弃响应
  {
    const { dispatcher } = makeDispatcher({
      'https://api.example.com/a': { status: 200, text: 'secret', finalUrl: 'http://192.168.1.1/' }
    });
    await assert.rejects(() => send(dispatcher, netManifest, { url: 'https://api.example.com/a' }), /丢弃响应/);
  }

  // 公网域名解析到内网：没有 network.lan 时拦截，声明后放行；解析失败交给请求本身
  {
    const dns = { 'rebind.example.com': ['93.184.216.34', '10.1.2.3'] };
    const routes = { 'https://rebind.example.com/x': { status: 200 } };
    const plain = makeDispatcher(routes, dns);
    await assert.rejects(() => send(plain.dispatcher, netManifest, { url: 'https://rebind.example.com/x' }), /10\.1\.2\.3/);
    assert.equal(plain.calls.length, 0);
    const lan = makeDispatcher(routes, dns);
    await send(lan.dispatcher, lanManifest, { url: 'https://rebind.example.com/x' });
    assert.equal(lan.calls.length, 1);
    const failing = makeDispatcher(routes, { 'rebind.example.com': new Error('no dns') });
    await send(failing.dispatcher, netManifest, { url: 'https://rebind.example.com/x' });
    assert.equal(failing.calls.length, 1);
  }
}

// 7. Phase 1/2: ui.saveFile, ui.share, ui.copyText, and reader bookmark/deleteAnnotation guards
{
  let savedSpec = null;
  let sharedSpec = null;
  let copiedText = '';
  let deletedAnnId = '';
  let addedBookmark = null;
  const exportManifest = validatePluginManifest({
    format: 'qyplugin',
    formatVersion: 1,
    id: 'io.qingye.test.export',
    name: 'Export Guard',
    version: '1.0.0',
    runtime: 'js',
    main: 'src/index.js',
    permissions: ['file.export', 'clipboard.write', 'storage', 'annotations.read', 'annotations.write'],
    contributes: {
      exporters: [{ id: 'txt', name: 'TXT', extensions: ['txt'], handler: 'exportTxt' }]
    }
  });
  const noStorageExportManifest = validatePluginManifest({
    format: 'qyplugin',
    formatVersion: 1,
    id: 'io.qingye.test.export.nostorage',
    name: 'Export NoStorage',
    version: '1.0.0',
    runtime: 'js',
    main: 'src/index.js',
    permissions: ['file.export'],
    contributes: {
      exporters: [{ id: 'txt', name: 'TXT', extensions: ['txt'], handler: 'exportTxt' }]
    }
  });
  const mockPort = {
    isWebParseEnabled: () => true,
    saveExportFile: async (_id, spec) => { savedSpec = spec; return true; },
    shareContent: async (_id, spec) => { sharedSpec = spec; return true; },
    copyToClipboard: async (text) => { copiedText = text; return true; },
    deleteBookAnnotation: async (id) => { deletedAnnId = id; return true; },
    getBookBookmarks: async () => [{ id: '1', chapterIndex: 2, chapterTitle: '第二章', pageIndex: 0, startPos: 0, endPos: 0, content: '摘录', createdAt: 100 }],
    addBookBookmark: async (spec) => { addedBookmark = spec; return true; }
  };
  const dispatcher = new PluginHostDispatcher(mockPort, () => ({}), async () => {});

  // Background pipeline cannot invoke ui.saveFile / ui.share
  await assert.rejects(
    () => dispatcher.dispatch(exportManifest, '/tmp/p', 'ui.saveFile', JSON.stringify({ fileName: 'a.txt', text: 'hi' }), undefined, { interactive: false }),
    /前台交互/
  );
  await assert.rejects(
    () => dispatcher.dispatch(exportManifest, '/tmp/p', 'ui.share', JSON.stringify({ text: 'hi' }), undefined, { interactive: false }),
    /前台交互/
  );

  // Foreground ui.saveFile sanitizes fileName and resolves dataPath
  const saveRes = await dispatcher.dispatch(
    exportManifest,
    '/tmp/p',
    'ui.saveFile',
    JSON.stringify({ fileName: '../bad:name?.txt', dataPath: 'data/out/book.txt' }),
    undefined,
    { interactive: true }
  );
  assert.equal(JSON.parse(saveRes.metaJson), true);
  assert.equal(savedSpec.fileName, '_bad_name_.txt');
  assert.equal(savedSpec.sourceAbsPath, '/tmp/p/data/out/book.txt');

  // dataPath outside data/ or without storage permission must fail
  await assert.rejects(
    () => dispatcher.dispatch(exportManifest, '/tmp/p', 'ui.saveFile', JSON.stringify({ fileName: 'a.txt', dataPath: 'assets/secret.txt' })),
    /data\//
  );
  await assert.rejects(
    () => dispatcher.dispatch(noStorageExportManifest, '/tmp/p', 'ui.saveFile', JSON.stringify({ fileName: 'a.txt', dataPath: 'data/a.txt' })),
    /storage/
  );

  // ui.share & ui.copyText
  const shareRes = await dispatcher.dispatch(exportManifest, '/tmp/p', 'ui.share', JSON.stringify({ title: '书摘', text: 'hello' }));
  assert.equal(JSON.parse(shareRes.metaJson), true);
  assert.equal(sharedSpec.title, '书摘');
  const copyRes = await dispatcher.dispatch(exportManifest, '/tmp/p', 'ui.copyText', JSON.stringify({ text: 'copied!' }));
  assert.equal(JSON.parse(copyRes.metaJson), true);
  assert.equal(copiedText, 'copied!');
  await assert.rejects(
    () => dispatcher.dispatch(noStorageExportManifest, '/tmp/p', 'ui.copyText', JSON.stringify({ text: 'no perm' })),
    /clipboard\.write/
  );

  // Bookmarks & deleteAnnotation
  const bmList = JSON.parse((await dispatcher.dispatch(exportManifest, '/tmp/p', 'reader.getBookmarks', '{}')).metaJson);
  assert.equal(bmList.length, 1);
  assert.equal(JSON.parse((await dispatcher.dispatch(exportManifest, '/tmp/p', 'reader.addBookmark', JSON.stringify({ chapterIndex: 3, content: '标记' }))).metaJson), true);
  assert.equal(addedBookmark.chapterIndex, 3);
  assert.equal(JSON.parse((await dispatcher.dispatch(exportManifest, '/tmp/p', 'reader.deleteAnnotation', JSON.stringify({ id: '42' }))).metaJson), true);
  assert.equal(deletedAnnId, '42');
}

// 8. ui.pickFile: file.import permission, foreground-only, accept/as/saveTo validation and result shapes
{
  let pickSpec = null;
  let pickResult = null;
  const mk = (id, permissions) => validatePluginManifest({
    format: 'qyplugin',
    formatVersion: 1,
    id,
    name: id,
    version: '1.0.0',
    runtime: 'html',
    main: 'index.html',
    permissions
  });
  const importManifest = mk('io.qingye.test.import', ['file.import', 'storage']);
  const importNoStorage = mk('io.qingye.test.import.nostorage', ['file.import']);
  const noImport = mk('io.qingye.test.noimport', ['file.export']);
  const mockPort = {
    isWebParseEnabled: () => true,
    pickImportFile: async (_id, spec) => { pickSpec = spec; return pickResult; }
  };
  const dispatcher = new PluginHostDispatcher(mockPort, () => ({}), async () => {});
  const pick = (manifest, meta, options = { interactive: true }) =>
    dispatcher.dispatch(manifest, '/tmp/p', 'ui.pickFile', JSON.stringify(meta), undefined, options);

  await assert.rejects(() => pick(noImport, {}), /file\.import/);
  await assert.rejects(() => pick(importManifest, {}, { interactive: false }), /前台交互/);
  await assert.rejects(() => pick(importManifest, { accept: '.json' }), /accept/);
  await assert.rejects(() => pick(importManifest, { accept: ['../x'] }), /accept/);
  await assert.rejects(() => pick(importManifest, { accept: ['application/json'] }), /accept/);
  await assert.rejects(() => pick(importManifest, { accept: ['video/*'] }), /accept/);
  await assert.rejects(() => pick(importManifest, { source: 'gallery' }), /source/);
  await assert.rejects(() => pick(importManifest, { source: 'image', as: 'text' }), /source/);
  await assert.rejects(() => pick(importManifest, { source: 'camera', accept: ['.png', '.json'] }), /不是图片/);
  await assert.rejects(() => pick(importManifest, { as: 'base64' }), /as/);
  await assert.rejects(() => pick(importManifest, { saveTo: 'assets/x.bin' }), /data\//);
  await assert.rejects(() => pick(importManifest, { saveTo: 'data/../../etc/x' }));
  await assert.rejects(() => pick(importManifest, { saveTo: '' }), /saveTo/);
  await assert.rejects(() => pick(importNoStorage, { saveTo: 'data/x.bin' }), /storage/);

  // Cancel → null
  pickResult = null;
  const cancelled = await pick(importManifest, {});
  assert.equal(cancelled.metaJson, 'null');
  assert.equal(cancelled.bytes, undefined);

  // Default bytes: accept normalized, inline limit applied, bytes passed through
  pickResult = { name: 'a.qytheme', size: 3, bytes: new Uint8Array([1, 2, 3]) };
  const bytesRes = await pick(importManifest, { accept: ['.QyTheme', 'zip', '*.zip'] });
  assert.deepEqual([...pickSpec.extensions], ['qytheme', 'zip']);
  assert.equal(pickSpec.as, 'bytes');
  assert.equal(pickSpec.maxBytes, 10 * 1024 * 1024);
  assert.equal(pickSpec.destAbsPath, undefined);
  assert.deepEqual(JSON.parse(bytesRes.metaJson), { name: 'a.qytheme', size: 3 });
  assert.deepEqual([...bytesRes.bytes], [1, 2, 3]);

  assert.equal(pickSpec.source, 'file', 'non-image accept uses the document picker');

  // Image MIME accept expands to extensions; all-image accept without source lets the user choose
  pickResult = { name: 'IMG_1.jpg', size: 1, bytes: new Uint8Array([9]) };
  await pick(importManifest, { accept: ['image/*'] });
  assert.deepEqual([...pickSpec.extensions], ['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp']);
  assert.equal(pickSpec.source, 'ask', 'all-image accept offers gallery / camera / file');
  await pick(importManifest, { accept: ['image/jpeg', '.PNG', 'image/heic'] });
  assert.deepEqual([...pickSpec.extensions], ['jpg', 'jpeg', 'png', 'heic']);
  assert.equal(pickSpec.source, 'ask');
  await pick(importManifest, { accept: ['.png', '.json'] });
  assert.equal(pickSpec.source, 'file', 'mixed accept stays on the document picker');
  await pick(importManifest, {});
  assert.equal(pickSpec.source, 'file', 'unrestricted accept stays on the document picker');
  for (const source of ['image', 'camera', 'file']) {
    await pick(importManifest, { accept: ['.png'], source });
    assert.equal(pickSpec.source, source, `explicit source ${source} is passed through`);
  }
  await pick(importManifest, { accept: ['image/*'], source: 'FILE' });
  assert.equal(pickSpec.source, 'file');

  // Text mode
  pickResult = { name: 'a.json', size: 2, text: '{}' };
  const textRes = await pick(importManifest, { as: 'text' });
  assert.equal(pickSpec.as, 'text');
  await pick(importManifest, { as: 'text', accept: ['.png'] });
  assert.equal(pickSpec.source, 'file', 'text mode never opens the gallery or camera');
  assert.deepEqual(JSON.parse(textRes.metaJson), { name: 'a.json', size: 2, text: '{}' });
  assert.equal(textRes.bytes, undefined);

  // saveTo copies into data/ with the larger limit and returns dataPath only
  pickResult = { name: 'big.zip', size: 20 };
  const saveRes = await pick(importManifest, { saveTo: 'data/imports/./big.zip' });
  assert.equal(pickSpec.destAbsPath, '/tmp/p/data/imports/big.zip');
  assert.equal(pickSpec.maxBytes, 64 * 1024 * 1024);
  assert.deepEqual(JSON.parse(saveRes.metaJson), { name: 'big.zip', size: 20, dataPath: 'data/imports/big.zip' });
  assert.equal(saveRes.bytes, undefined);

  // Only one system picker/export dialog at a time
  let release;
  mockPort.pickImportFile = () => new Promise((resolve) => { release = resolve; });
  const first = pick(importManifest, {});
  await assert.rejects(() => pick(importManifest, {}), /稍后再试/);
  release(null);
  await first;
}

// 9. http.batch concurrency, partial failure isolation, and SSRF/domain enforcement
{
  let inFlight = 0;
  let peakInFlight = 0;
  const mockPort = {
    isWebParseEnabled: () => true,
    base64Encode: (u8) => Buffer.from(u8).toString('base64'),
    httpRequest: async (_pluginId, req) => {
      inFlight++;
      peakInFlight = Math.max(peakInFlight, inFlight);
      await new Promise((r) => setTimeout(r, 15));
      inFlight--;
      if (req.url.includes('/fail')) {
        throw new Error('simulated network timeout');
      }
      if (req.responseType === 'bytes') {
        return { status: 200, headers: { 'content-type': 'image/png' }, text: '', bytes: new Uint8Array([1, 2, 3, 4]), finalUrl: req.url };
      }
      return { status: 200, headers: {}, text: `ok:${req.url}`, finalUrl: req.url };
    }
  };
  const dispatcher = new PluginHostDispatcher(mockPort, () => ({}), async () => {});

  // Policy enforcement: disallowed domain and >16 requests rejected upfront
  await assert.rejects(
    () => dispatcher.dispatch(baseManifest, '/tmp/p', 'http.batch', JSON.stringify({
      requests: [{ url: 'https://api.dictionary.example.com/a' }, { url: 'https://evil.example.net/b' }]
    })),
    /白名单/
  );
  await assert.rejects(
    () => dispatcher.dispatch(baseManifest, '/tmp/p', 'http.batch', JSON.stringify({
      requests: Array.from({ length: 17 }, (_, i) => ({ url: `https://api.dictionary.example.com/${i}` }))
    })),
    /16/
  );

  // Bounded concurrency (requested 2) + order preservation + per-item failure isolation + bytesBase64
  const batchRes = JSON.parse((await dispatcher.dispatch(baseManifest, '/tmp/p', 'http.batch', JSON.stringify({
    concurrency: 2,
    requests: [
      { url: 'https://api.dictionary.example.com/1' },
      { url: 'https://api.dictionary.example.com/fail' },
      { url: 'https://api.dictionary.example.com/3', responseType: 'bytes' },
      { url: 'https://api.dictionary.example.com/4' }
    ]
  }))).metaJson);
  assert.equal(batchRes.length, 4);
  assert.ok(peakInFlight <= 2, `Expected peak concurrency <= 2, got ${peakInFlight}`);
  assert.equal(batchRes[0].ok, true);
  assert.equal(batchRes[0].text, 'ok:https://api.dictionary.example.com/1');
  assert.equal(batchRes[1].ok, false);
  assert.match(batchRes[1].error, /timeout/);
  assert.equal(batchRes[2].ok, true);
  assert.equal(batchRes[2].bytesBase64, Buffer.from([1, 2, 3, 4]).toString('base64'));
  assert.equal(batchRes[3].ok, true);
  assert.equal(batchRes[3].text, 'ok:https://api.dictionary.example.com/4');
}

// 10. kv TTL / deletePrefix / usage & fs stat / mkdir / rename / recursive list
{
  let kvBlob = '';
  const files = new Map([
    ['/tmp/p/data/cache/a.txt', 'hello'],
    ['/tmp/p/data/cache/sub/b.txt', 'world']
  ]);
  const dirs = new Set(['/tmp/p/data', '/tmp/p/data/cache', '/tmp/p/data/cache/sub']);
  const mockPort = {
    isWebParseEnabled: () => true,
    loadPluginKvJson: async () => kvBlob,
    savePluginKvJson: async (_id, raw) => { kvBlob = raw; },
    exists: async (p) => files.has(p) || dirs.has(p),
    statPath: async (p) => {
      if (files.has(p)) return { exists: true, isDirectory: false, size: files.get(p).length, mtimeMs: 1700000000000 };
      if (dirs.has(p)) return { exists: true, isDirectory: true, size: 0, mtimeMs: 1700000000000 };
      return null;
    },
    mkdirs: async (p) => { dirs.add(p); },
    renamePath: async (from, to) => {
      if (files.has(from)) {
        files.set(to, files.get(from));
        files.delete(from);
      }
    },
    listDir: async (p) => {
      const out = new Set();
      const prefix = `${p}/`;
      for (const k of [...files.keys(), ...dirs]) {
        if (k.startsWith(prefix)) {
          const rest = k.slice(prefix.length);
          const first = rest.split('/')[0];
          if (first) out.add(first);
        }
      }
      return Array.from(out).sort();
    }
  };
  const dispatcher = new PluginHostDispatcher(mockPort, () => ({}), async () => {});

  // KV TTL + deletePrefix + usage
  await dispatcher.dispatch(baseManifest, '/tmp/p', 'kv.set', JSON.stringify({ key: 'cache:1', value: 'v1', ttlMs: 25 }));
  await dispatcher.dispatch(baseManifest, '/tmp/p', 'kv.set', JSON.stringify({ key: 'cache:2', value: 'v2' }));
  await dispatcher.dispatch(baseManifest, '/tmp/p', 'kv.set', JSON.stringify({ key: 'keep:1', value: 'v3' }));
  const usage1 = JSON.parse((await dispatcher.dispatch(baseManifest, '/tmp/p', 'kv.usage', '{}')).metaJson);
  assert.equal(usage1.keyCount, 3);
  assert.equal(usage1.limitBytes, 8 * 1024 * 1024);
  assert.ok(usage1.bytes > 0);
  await new Promise((r) => setTimeout(r, 40));
  assert.equal(JSON.parse((await dispatcher.dispatch(baseManifest, '/tmp/p', 'kv.get', JSON.stringify({ key: 'cache:1' }))).metaJson), null);
  const removed = JSON.parse((await dispatcher.dispatch(baseManifest, '/tmp/p', 'kv.deletePrefix', JSON.stringify({ prefix: 'cache:' }))).metaJson);
  assert.equal(removed, 1);
  assert.deepEqual(JSON.parse((await dispatcher.dispatch(baseManifest, '/tmp/p', 'kv.keys', '{}')).metaJson), ['keep:1']);

  // FS stat / mkdir / rename / recursive list & path sandbox
  const st = JSON.parse((await dispatcher.dispatch(baseManifest, '/tmp/p', 'fs.stat', JSON.stringify({ path: 'data/cache/a.txt' }))).metaJson);
  assert.equal(st.exists, true);
  assert.equal(st.isDirectory, false);
  assert.equal(st.size, 5);

  const recList = JSON.parse((await dispatcher.dispatch(baseManifest, '/tmp/p', 'fs.list', JSON.stringify({ path: 'data/cache', recursive: true }))).metaJson);
  assert.deepEqual(recList, ['a.txt', 'sub/b.txt']);

  await dispatcher.dispatch(baseManifest, '/tmp/p', 'fs.mkdir', JSON.stringify({ path: 'data/newdir' }));
  assert.equal(dirs.has('/tmp/p/data/newdir'), true);

  await dispatcher.dispatch(baseManifest, '/tmp/p', 'fs.rename', JSON.stringify({ from: 'data/cache/a.txt', to: 'data/newdir/a2.txt' }));
  assert.equal(files.has('/tmp/p/data/newdir/a2.txt'), true);
  assert.equal(files.has('/tmp/p/data/cache/a.txt'), false);

  await assert.rejects(
    () => dispatcher.dispatch(baseManifest, '/tmp/p', 'fs.rename', JSON.stringify({ from: 'data/newdir/a2.txt', to: 'assets/evil.txt' })),
    /data\//
  );
  await assert.rejects(
    () => dispatcher.dispatch(baseManifest, '/tmp/p', 'fs.mkdir', JSON.stringify({ path: 'src/evil' })),
    /data\//
  );
}

const mockPortBase = () => ({ isWebParseEnabled: () => true, platformName: () => 'node', isDarkMode: () => false });

// 11. PluginSessionPool concurrency cap & FIFO queueing
{
  const poolCtx = vm.createContext({ console, setTimeout, clearTimeout });
  vm.runInContext(
    compile(readEtsModule('host/PluginHostPort.ts')) + compile(readEtsModule('runtime/PluginSessionPool.ts')) + '\nglobalThis.PluginSessionPool = PluginSessionPool;',
    poolCtx
  );
  const { PluginSessionPool } = poolCtx;
  let nextSid = 1;
  let activeCalls = 0;
  let maxActiveCalls = 0;
  const mockDriver = {
    sessionCreate: () => nextSid++,
    sessionLoadEntry: async () => ({ success: true, metaJson: '', error: '', timedOut: false, cancelled: false, cpuMs: 1, wallMs: 1, hostWaitMs: 0, hostCalls: 0, memoryBytes: 1024 }),
    sessionInvoke: async (_sid, _name, metaJson) => {
      activeCalls++;
      maxActiveCalls = Math.max(maxActiveCalls, activeCalls);
      await new Promise((r) => setTimeout(r, 20));
      activeCalls--;
      return { success: true, metaJson, error: '', timedOut: false, cancelled: false, cpuMs: 2, wallMs: 20, hostWaitMs: 0, hostCalls: 0, memoryBytes: 2048 };
    },
    sessionResolve: () => true,
    sessionCancel: () => {},
    sessionRelease: () => {}
  };
  PluginSessionPool.setDriver(mockDriver);
  const pool = new PluginSessionPool({ dispatch: async () => ({ metaJson: 'null' }) }, 2, 3);
  const results = await Promise.all([1, 2, 3, 4, 5].map((n) => pool.invoke(baseManifest, '/tmp/p', 'fn', { n })));
  assert.equal(results.length, 5);
  assert.ok(maxActiveCalls <= 2, `Expected per-plugin concurrency <= 2, got ${maxActiveCalls}`);
  pool.releasePlugin(baseManifest.id);
  // 调用记录：函数名、排队、失败与超时原因；旧记录按上限丢弃。
  assert.equal(Array.from(pool.getInvocations(baseManifest.id), (item) => item.handler).join(), 'fn,fn,fn,fn,fn');
  assert.ok(pool.getInvocations(baseManifest.id).some((item) => item.queuedMs > 0));
  const seen = [];
  let hostCall = null;
  mockDriver.sessionCreate = (_kind, _dir, _mem, _stack, _timeout, onHostCall) => { hostCall = onHostCall; return nextSid++; };
  mockDriver.sessionInvoke = async (_sid, name) => {
    hostCall(1, 'reader.invalidateContent', '{}');
    if (name === 'hang') await new Promise((resolve) => { mockDriver.sessionCancel = resolve; });
    const ok = name === 'fine';
    return { success: ok, metaJson: 'null', error: ok ? '' : 'plugin execution cancelled', timedOut: false, cancelled: !ok,
      cpuMs: 1, wallMs: 1, hostWaitMs: 0, hostCalls: 1, memoryBytes: 1 };
  };
  const traced = new PluginSessionPool({
    dispatch: async (_m, _d, method, _j, _b, options) => { seen.push(JSON.stringify([method, options.interactive, options.contentPipeline])); return { metaJson: 'null' }; }
  });
  await traced.invoke(baseManifest, '/tmp/p', 'fine', {}, { contentPipeline: true, interactive: false });
  await traced.invoke(baseManifest, '/tmp/p', 'fine', {});
  assert.deepEqual(seen, [
    '["reader.invalidateContent",false,true]',
    '["reader.invalidateContent",true,false]'
  ]);
  await assert.rejects(traced.invoke(baseManifest, '/tmp/p', 'hang', {}, { wallTimeoutMs: 1000 }), /hang 超过 1 秒没有完成/);
  const last = traced.getInvocations(baseManifest.id).pop();
  assert.equal(last.timedOut, true);
  assert.match(last.error, /超过 1 秒/);
  traced.clearInvocations(baseManifest.id);
  assert.equal(traced.getInvocations(baseManifest.id).length, 0);
  traced.releasePlugin(baseManifest.id);
}

// 12. reader.invalidateContent：权限、正文处理链内禁用、参数、限流
{
  const requested = [];
  const port = { ...mockPortBase(), invalidateReaderContent: async (index, _id, loaded) => { requested.push(loaded ? 'loaded' : index); return index < 10; } };
  const dispatcher = new PluginHostDispatcher(port, () => ({}), async () => {});
  const processorManifest = validatePluginManifest({
    format: 'qyplugin', formatVersion: 1, id: 'io.test.processor', name: 'P', version: '1.0.0', runtime: 'js', main: 'index.js',
    permissions: ['reader.content'], domains: [], contributes: { contentProcessor: { id: 'p', title: 'P', handler: 'run' } }
  });
  const run = async (meta, options, manifest = processorManifest) => JSON.parse(
    (await dispatcher.dispatch(manifest, '/tmp/p', 'reader.invalidateContent', JSON.stringify(meta), undefined, options)).metaJson);
  assert.equal(await run({}), true);
  assert.equal(await run({ chapterIndex: 3 }), true);
  assert.equal(await run({ chapterIndex: 30 }), false);
  assert.equal(await run({ scope: 'loaded' }), true);
  assert.deepEqual(requested, [-1, 3, 30, 'loaded']);
  await assert.rejects(run({ scope: 'all' }), /scope/);
  await assert.rejects(run({}, { contentPipeline: true }), /deferred/);
  await assert.rejects(run({ chapterIndex: 1.5 }), /非负整数/);
  await assert.rejects(run({}, undefined, baseManifest), /reader\.content/);
  for (let i = 0; i < 16; i++) await run({});
  await assert.rejects(run({}), /每分钟最多 20 次/);
}

// 13. reader.setStyleRules：权限、整组检查、正文处理链内禁用
{
  const saved = [];
  const port = { ...mockPortBase(), setPluginStyleRules: async (id, bookUrl, rules) => { saved.push([id, bookUrl, rules]); return { active: true, reason: '', rules: [] }; },
    getPluginStyleState: async () => ({ active: false, reason: 'noBook', rules: [] }) };
  const dispatcher = new PluginHostDispatcher(port, () => ({}), async () => {});
  const manifest = validatePluginManifest({
    format: 'qyplugin', formatVersion: 1, id: 'io.test.style', name: 'S', version: '1.0.0', runtime: 'js', main: 'index.js',
    permissions: ['reader.style'], domains: [], contributes: { tools: [{ id: 't', title: 'T', panel: 'assets/t.html' }] }
  });
  const run = async (method, meta, options, target = manifest) => JSON.parse(
    (await dispatcher.dispatch(target, '/tmp/p', method, JSON.stringify(meta), undefined, options)).metaJson);
  const good = { id: 'a', pattern: '【.+?】', weight: 600, color: '#aabbcc', colorDark: '#112233' };
  assert.equal((await run('reader.setStyleRules', { rules: [good, { id: 'b', pattern: '^信', indent: 0 }], bookUrl: 'book://1' })).active, true);
  assert.deepEqual([saved[0][0], saved[0][1], saved[0][2][0].color, saved[0][2][1].indent], ['io.test.style', 'book://1', '#AABBCC', 0]);
  await run('reader.setStyleRules', { rules: [] });
  assert.deepEqual([saved[1][1], saved[1][2].length], ['', 0]);
  // 不写 pattern 的规则只给 styleRanges 用；写了空的仍算漏填
  await run('reader.setStyleRules', { rules: [{ id: 'sign', align: 'right' }] });
  assert.deepEqual([saved[2][2][0].pattern, saved[2][2][0].align], ['', 'right']);
  saved.pop();
  for (const key of ['styleRuleAlign', 'styleRanges']) assert.equal((await run('env.info', {})).capabilities[key], true);
  for (const [rules, expected] of [['x', /规则数组/], [[{ ...good, pattern: ' ' }], /pattern 不能为空/], [[{ ...good, align: 'justify' }], /align/], [[good, good], /重复/], [[{ ...good, id: '中' }], /id 只能/],
    [[{ ...good, pattern: '(' }], /正则写错/], [[{ ...good, pattern: 'a'.repeat(301) }], /最多 300/], [[{ ...good, weight: 50 }], /weight/],
    [[{ ...good, sizeScale: 3 }], /sizeScale/], [[{ ...good, color: 'red' }], /#RRGGBB/], [[{ id: 'a', pattern: 'x' }], /没有写任何样式/],
    [[{ id: 'a', pattern: 'x', weight: 600, colorDark: '#112233' }], /浅色/], [Array.from({ length: 21 }, (_, i) => ({ ...good, id: `r${i}` })), /最多 20 条/]]) {
    await assert.rejects(run('reader.setStyleRules', { rules }), expected);
  }
  assert.equal(saved.length, 2, '有一条不对就整组不存');
  await assert.rejects(run('reader.setStyleRules', { rules: [good] }, { contentPipeline: true }), /正文处理函数/);
  await assert.rejects(run('reader.setStyleRules', { rules: [good] }, undefined, baseManifest), /reader\.style/);
  assert.equal((await run('reader.getStyleRules', {})).reason, 'noBook');

  // 选字体：须用户点击，同一时间一个弹窗；规则里的 fontId 只收选出来的那种标识，空串等于没写
  await assert.rejects(run('reader.pickFont', {}), /不支持选择字体/);
  assert.equal((await run('env.info', {})).capabilities.styleRuleFont, false);
  const asked = [];
  let answer = { fontId: 'font_1', name: '行楷' };
  port.pickPluginFont = async (spec) => { asked.push(spec); await Promise.resolve(); return answer; };
  assert.equal((await run('env.info', {})).capabilities.styleRuleFont, true);
  assert.deepEqual(await run('reader.pickFont', { label: ' 诗\n句 ' }), answer);
  assert.deepEqual({ ...asked[0] }, { pluginId: 'io.test.style', pluginName: 'S', label: '诗 句' });
  const first = run('reader.pickFont', {});
  await assert.rejects(run('reader.pickFont', {}), /已有正在进行/);
  await first;
  answer = null;
  assert.equal(await run('reader.pickFont', {}), null);
  await assert.rejects(run('reader.pickFont', {}, { interactive: false }), /前台交互/);
  await assert.rejects(run('reader.pickFont', {}, undefined, baseManifest), /reader\.style/);
  await run('reader.setStyleRules', { rules: [{ id: 'a', pattern: 'x', fontId: 'font_1' }, { id: 'b', pattern: 'y', fontId: '' }] });
  assert.deepEqual(Array.from(saved.at(-1)[2], (rule) => rule.fontId), ['font_1', undefined]);
  for (const fontId of ['/data/a.ttf', 7, 'a'.repeat(65)]) {
    await assert.rejects(run('reader.setStyleRules', { rules: [{ ...good, fontId }] }), /fontId/);
  }
}

console.log('plugin-capability-guard-check passed');
