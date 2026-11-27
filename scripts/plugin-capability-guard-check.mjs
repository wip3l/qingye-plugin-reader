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

console.log('plugin-capability-guard-check passed');
