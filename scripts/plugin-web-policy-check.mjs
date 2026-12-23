#!/usr/bin/env node
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { stripTypeScriptTypes } from 'node:module';
import { projectRoot, readEtsModule } from './lib/ets-module-staging.mjs';

const compile = (src) =>
  stripTypeScriptTypes(
    src.replace(/^import\s+[\s\S]*?from\s+['"][^'"]+['"];?\r?\n/gm, '').replace(/^export /gm, ''),
    { mode: 'strip' }
  );

const ctx = vm.createContext({ console, URL, decodeURIComponent, encodeURIComponent });
vm.runInContext(
  compile(readEtsModule('spec/PluginManifest.ts')) +
    '\n' +
    compile(readEtsModule('core/plugin/PluginWebAssetPolicy.ts')) +
    '\nglobalThis.api = { PluginWebAssetPolicy };',
  ctx
);
const { PluginWebAssetPolicy } = ctx.api;

// 主题壁纸地址：独立虚拟源，只认 /wallpaper（可带查询），不与插件资源、图片代理混用。
{
  const wallpaperUrl = PluginWebAssetPolicy.themeWallpaperUrl('12.3.d.grid');
  assert.equal(wallpaperUrl, 'https://theme.qingye.local/wallpaper?v=12.3.d.grid');
  assert.ok(PluginWebAssetPolicy.isThemeWallpaperUrl(wallpaperUrl));
  assert.ok(PluginWebAssetPolicy.isThemeWallpaperUrl('https://theme.qingye.local/wallpaper'));
  assert.ok(!PluginWebAssetPolicy.isThemeWallpaperUrl('https://theme.qingye.local/wallpaper/../etc'));
  assert.ok(!PluginWebAssetPolicy.isThemeWallpaperUrl('https://theme.qingye.local/wallpaperx'));
  assert.ok(!PluginWebAssetPolicy.isThemeWallpaperUrl('https://theme.qingye.local.evil.com/wallpaper'));
  assert.ok(!PluginWebAssetPolicy.isThemeWallpaperUrl('https://plugin.qingye.local/wallpaper'));
  assert.equal(PluginWebAssetPolicy.resolveVirtualAsset(wallpaperUrl, 'io.qingye.sample.jsdict'), null,
    'the wallpaper origin must not resolve to plugin assets');
}

// 1. Virtual URL builder
const panelUrl = PluginWebAssetPolicy.buildPanelUrl('io.qingye.sample.jsdict', 'assets/card.html');
assert.equal(panelUrl, 'https://plugin.qingye.local/io.qingye.sample.jsdict/assets/card.html');

// 2. Valid same-plugin asset resolution under assets/ (including .wasm)
const okAsset = PluginWebAssetPolicy.resolveVirtualAsset(
  'https://plugin.qingye.local/io.qingye.sample.jsdict/assets/style.css?v=1',
  'io.qingye.sample.jsdict'
);
assert.ok(okAsset);
assert.equal(okAsset.relPath, 'assets/style.css');
assert.equal(okAsset.mimeType, 'text/css; charset=utf-8');

const wasmAsset = PluginWebAssetPolicy.resolveVirtualAsset(
  'https://plugin.qingye.local/io.qingye.sample.jsdict/assets/calc.wasm',
  'io.qingye.sample.jsdict'
);
assert.ok(wasmAsset);
assert.equal(wasmAsset.relPath, 'assets/calc.wasm');
assert.equal(wasmAsset.mimeType, 'application/wasm');
assert.equal(
  PluginWebAssetPolicy.resolveVirtualAsset(
    'https://plugin.qingye.local/io.qingye.sample.jsdict/src/calc.wasm',
    'io.qingye.sample.jsdict'
  ),
  null,
  'wasm outside assets/ must be rejected'
);

// 3. Reject cross-plugin origin spoofing, non-HTTPS, external hosts, src/data/manifest leaks, and URL-encoded traversal
for (const rejected of [
  'https://plugin.qingye.local/io.other.plugin/assets/card.html',
  'http://plugin.qingye.local/io.qingye.sample.jsdict/assets/card.html',
  'https://evil.example.com/io.qingye.sample.jsdict/assets/card.html',
  'https://plugin.qingye.local/io.qingye.sample.jsdict/assets/%2e%2e/%2e%2e/secrets.json',
  'https://plugin.qingye.local/io.qingye.sample.jsdict/src/index.js',
  'https://plugin.qingye.local/io.qingye.sample.jsdict/data/kv.json',
  'https://plugin.qingye.local/io.qingye.sample.jsdict/manifest.json',
  'file:///data/storage/el2/base/files/plugins/io.qingye.sample.jsdict/manifest.json'
]) {
  assert.equal(
    PluginWebAssetPolicy.resolveVirtualAsset(rejected, 'io.qingye.sample.jsdict'),
    null,
    `Expected null for ${rejected}`
  );
}

// 4. Controlled panel image proxy URL parsing & isolation
{
  const proxyUrl = PluginWebAssetPolicy.buildProxyImageUrl(
    'io.qingye.sample.jsdict',
    'https://img.example.com/cover.webp',
    { Referer: 'https://example.com/', Cookie: 'sid=forbidden-in-query', Host: 'evil', 'Sec-Fetch-Mode': 'x', 'Proxy-Authorization': 'x',
      constructor: 'x', 'bad name': 'x', Version: '2025.11.21', platform: '1', Webp: 1, 'X-A': 'a\r\nHost: b' }
  );
  assert.ok(proxyUrl.startsWith('https://plugin.qingye.local/io.qingye.sample.jsdict/__proxy_image?url='));
  const resolved = PluginWebAssetPolicy.resolveProxyImage(proxyUrl, 'io.qingye.sample.jsdict');
  assert.ok(resolved);
  assert.equal(resolved.targetUrl, 'https://img.example.com/cover.webp');
  assert.deepEqual({ ...resolved.headers },
    { Referer: 'https://example.com/', Version: '2025.11.21', platform: '1', Webp: '1', 'X-A': 'aHost: b' });

  // Cross-plugin, non-http, or navigation attempt must be rejected
  assert.equal(PluginWebAssetPolicy.resolveProxyImage(proxyUrl, 'io.other.plugin'), null);
  assert.equal(
    PluginWebAssetPolicy.resolveProxyImage(
      'https://plugin.qingye.local/io.qingye.sample.jsdict/__proxy_image?url=file%3A%2F%2F%2Fetc%2Fpasswd',
      'io.qingye.sample.jsdict'
    ),
    null
  );
  assert.equal(PluginWebAssetPolicy.allowsNavigation(proxyUrl, 'io.qingye.sample.jsdict'), false);

  // Image proxy / source cover endpoints must only accept real image requests (not fetch/XHR)
  assert.equal(PluginWebAssetPolicy.allowsImageProxyRequest('GET', 'image', 'image/webp,*/*'), true);
  assert.equal(PluginWebAssetPolicy.allowsImageProxyRequest('GET', '', 'image/avif,image/webp,image/*,*/*;q=0.8'), true);
  assert.equal(PluginWebAssetPolicy.allowsImageProxyRequest('GET', 'empty', '*/*'), false);
  assert.equal(PluginWebAssetPolicy.allowsImageProxyRequest('GET', 'empty', 'image/png'), false);
  assert.equal(PluginWebAssetPolicy.allowsImageProxyRequest('GET', 'script', 'image/png'), false);
  assert.equal(PluginWebAssetPolicy.allowsImageProxyRequest('POST', 'image', 'image/png'), false);
  assert.equal(PluginWebAssetPolicy.allowsImageProxyRequest('GET', '', '*/*'), false);
  assert.equal(PluginWebAssetPolicy.allowsImageProxyRequest('GET', '', ''), false);
}

// 5. Verify PluginSandboxWebView.ets enforces hard offline & file isolation
const webViewSource = fs.readFileSync(
  path.join(projectRoot, 'entry', 'src', 'main', 'ets', 'components', 'plugin', 'PluginSandboxWebView.ets'),
  'utf8'
);
assert.ok(webViewSource.includes('.fileAccess(false)'), 'PluginSandboxWebView must disable fileAccess');
assert.ok(webViewSource.includes('.blockNetwork(true)'), 'PluginSandboxWebView must enable blockNetwork(true)');
assert.ok(webViewSource.includes('RTCPeerConnection = undefined'), 'PluginSandboxWebView must disable WebRTC');
assert.ok(webViewSource.includes('--qy-page-bg:'), 'PluginSandboxWebView must inject --qy-* theme variables');
assert.ok(
  webViewSource.includes("script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval'"),
  'PluginSandboxWebView must allow wasm-unsafe-eval without enabling JS eval'
);
assert.ok(
  !webViewSource.includes("'unsafe-eval'"),
  'PluginSandboxWebView must never allow JS unsafe-eval'
);
assert.ok(webViewSource.includes("connect-src 'self'"), 'PluginSandboxWebView must restrict connect-src to self');
assert.ok(
  webViewSource.includes('allowsImageProxyRequest'),
  'PluginSandboxWebView must restrict image/cover proxies to image requests'
);
assert.ok(
  webViewSource.includes("pureMime === 'application/wasm'"),
  'PluginSandboxWebView must emit Content-Type header for application/wasm'
);
assert.ok(webViewSource.includes('MAX_PANEL_RPC_CHARS'), 'PluginSandboxWebView must enforce panel RPC payload limit');
assert.ok(webViewSource.includes('serveProxiedImage'), 'PluginSandboxWebView must support controlled image proxy');
assert.ok(webViewSource.includes('proxyImageUrl:'), 'window.qingye.ui must expose proxyImageUrl');
// onlineImageAccess(false) makes ArkWeb defer every <img> (assets, __proxy_image, data:) forever;
// external images are refused by onInterceptRequest + blockNetwork + CSP instead.
assert.ok(!/\.(online)?[iI]mageAccess\(\s*false\s*\)/.test(webViewSource), 'PluginSandboxWebView must not disable image loading');
assert.ok(webViewSource.includes('.onlineImageAccess(true)'), 'PluginSandboxWebView must keep onlineImageAccess enabled');
assert.match(
  webViewSource,
  /if\s*\(\s*!this\.attached\s*\|\|\s*!this\.blankReady/,
  'PluginSandboxWebView must wait for initial about:blank before loading panel URL'
);
assert.match(
  webViewSource,
  /onPageEnd\([\s\S]*?this\.blankReady\s*=\s*true;\s*this\.navigateToPanel\(\)/,
  'PluginSandboxWebView must trigger panel navigation once about:blank finishes'
);

// 6. Verify injected preamble <script> actually parses and initializes window.qingye cleanly
{
  const preambleStart = webViewSource.indexOf('return `<meta');
  assert.ok(preambleStart >= 0, 'buildInjectedPreamble template literal must exist');
  const preambleEnd = webViewSource.indexOf('</script>`;', preambleStart);
  assert.ok(preambleEnd > preambleStart, 'buildInjectedPreamble must terminate with </script>`');
  const templateExpr = webViewSource.slice(preambleStart + 'return '.length, preambleEnd + '</script>`'.length);
  // backgroundStyle 相关的局部变量：先按默认不透明渲染，下面再单独渲染一次透明面板。
  const renderBackground = (transparent, hostBackdrop) => new Function(
    'rootColorScheme', 'backgroundRule', 'pageBackground', 'transparent',
    'THEME_WALLPAPER_ORIGIN', 'hasWallpaper', 'wallpaperValue',
    'pageBg', 'cardBg', 'textPrimary', 'textSub', 'accent', 'divider', 'safeBottom', 'safeBottomRule', 'initJson',
    'proxyBase', 'navStyle', 'safeTop', 'navHeight', 'capsuleInset', 'hostCapsuleInset', 'capsuleHideable',
    `return ${templateExpr.replace(/this\.darkMode/g, 'true').replace(/this\.hostBackdrop/g, String(hostBackdrop))};`
  )(
    transparent ? '' : '\n  color-scheme: dark;',
    transparent ? 'html, body {\n  background-color: transparent;\n}\nbody {\n  color-scheme: dark;\n}\n' : '',
    transparent ? 'transparent' : 'var(--qy-page-bg)',
    transparent,
    'https://theme.qingye.local', transparent, transparent ? 'url("https://theme.qingye.local/wallpaper?v=7.0.d.grid")' : 'none',
    '#111111', '#222222', '#EEEEEE', '#999999', '#0A59F7', '#333333', 0, '', '{}',
    'https://plugin.qingye.local/io.demo/__proxy_image', 'default', 0, 52, 0, 0, false
  );
  {
    const opaque = renderBackground(false, false);
    assert.match(opaque, /:root \{\n  color-scheme: dark;/, 'opaque panels keep color-scheme on :root');
    assert.match(opaque, /body \{\n  background-color: var\(--qy-page-bg\);/, 'opaque panels paint --qy-page-bg');
    assert.ok(opaque.includes('const backgroundStyle = "opaque";') && opaque.includes('const hasBackdrop = false;'));
    const clear = renderBackground(true, true);
    assert.ok(!/:root \{\n  color-scheme/.test(clear), 'transparent panels must not set color-scheme on :root');
    assert.match(clear, /html, body \{\n  background-color: transparent;/, 'transparent panels clear html/body');
    assert.match(clear, /body \{\n  background-color: transparent;/, 'transparent panels do not paint --qy-page-bg');
    assert.ok(clear.includes('const backgroundStyle = "transparent";') && clear.includes('const hasBackdrop = true;'));
    assert.ok(renderBackground(true, false).includes('const hasBackdrop = false;'));
    // 方案 B：主题壁纸变量。有壁纸时给跨源地址，没有时为 none；CSP 只多放行壁纸源，不放开其他外部图片。
    assert.ok(opaque.includes('--qy-wallpaper-url: none;') && opaque.includes("setAttribute('data-qy-wallpaper', '0')"));
    assert.ok(clear.includes('--qy-wallpaper-url: url("https://theme.qingye.local/wallpaper?v=7.0.d.grid");'));
    assert.ok(clear.includes("setAttribute('data-qy-wallpaper', '1')"));
    for (const html of [opaque, clear]) {
      assert.ok(html.includes("img-src 'self' data: https://theme.qingye.local;"), 'CSP must allow only the wallpaper origin');
      assert.ok(html.includes('--qy-wallpaper-aspect: 1080 / 1350;') && html.includes('--qy-wallpaper-blur: 0px;') &&
        html.includes('--qy-wallpaper-dim: 0;'));
    }
  }
  const renderedHtml = new Function(
    'rootColorScheme', 'backgroundRule', 'pageBackground', 'transparent',
    'THEME_WALLPAPER_ORIGIN', 'hasWallpaper', 'wallpaperValue',
    'pageBg',
    'cardBg',
    'textPrimary',
    'textSub',
    'accent',
    'divider',
    'safeBottom',
    'safeBottomRule',
    'initJson',
    'proxyBase',
    'navStyle',
    'safeTop',
    'navHeight',
    'capsuleInset',
    'hostCapsuleInset',
    'capsuleHideable',
    `return ${templateExpr.replace(/this\.darkMode/g, 'false').replace(/this\.hostBackdrop/g, 'false')};`
  )(
    '\n  color-scheme: light;',
    '',
    'var(--qy-page-bg)',
    false,
    'https://theme.qingye.local', false, 'none',
    '#FFFFFF',
    '#F5F5F5',
    '#111111',
    '#666666',
    '#0A59F7',
    '#E5E5E5',
    0,
    '',
    '{"summary":{"loggedIn":false}}',
    'https://plugin.qingye.local/io.qingye.account/__proxy_image',
    'custom',
    38,
    52,
    94,
    94,
    true
  );
  assert.ok(renderedHtml.includes('--qy-safe-top: 38px;'), 'preamble must inject --qy-safe-top');
  assert.ok(renderedHtml.includes('--qy-nav-height: 52px;'), 'preamble must inject --qy-nav-height');
  assert.ok(renderedHtml.includes('--qy-capsule-inset: 94px;'), 'preamble must inject --qy-capsule-inset');
  assert.ok(
    /html\[data-qy-nav="host"\] \[data-qy-nav-hide\]/.test(renderedHtml),
    'preamble must hide [data-qy-nav-hide] when the host draws the title bar'
  );
  const scriptMatch = renderedHtml.match(/<script>([\s\S]*?)<\/script>/);
  assert.ok(scriptMatch, 'Injected preamble must contain a <script> block');
  let messageListener = null;
  const windowListeners = {};
  const historyEntries = [];
  const sandboxWindow = {
    addEventListener: (type, fn) => {
      if (type === 'message') messageListener = fn;
      (windowListeners[type] = windowListeners[type] || []).push(fn);
    },
    history: { pushState(state) { historyEntries.push(state); } }
  };
  const htmlAttrs = {};
  const htmlStyle = {};
  const preambleCtx = vm.createContext({
    window: sandboxWindow,
    document: { addEventListener() {}, documentElement: {
      setAttribute: (k, v) => { htmlAttrs[k] = v; },
      style: { setProperty: (k, v) => { htmlStyle[k] = v; } }
    } },
    atob,
    btoa,
    encodeURIComponent,
    ArrayBuffer,
    Uint8Array
  });
  vm.runInContext(scriptMatch[1], preambleCtx);
  assert.ok(sandboxWindow.qingye, 'Injected preamble must initialize window.qingye');
  assert.equal(typeof sandboxWindow.qingye.account.getSummary, 'function');
  assert.equal(typeof sandboxWindow.qingye.sync.getSummary, 'function');
  assert.equal(sandboxWindow.qingye.initData.summary.loggedIn, false);
  assert.equal(
    sandboxWindow.qingye.ui.proxyImageUrl('https://img.example.com/a.webp'),
    'https://plugin.qingye.local/io.qingye.account/__proxy_image?url=https%3A%2F%2Fimg.example.com%2Fa.webp'
  );
  assert.equal(sandboxWindow.qingye.ui.proxyImageUrl('file:///etc/passwd'), '');
  {
    const ui0 = sandboxWindow.qingye.ui;
    const proxied = ui0.proxyImageUrl('https://img.example.com/a.webp');
    assert.equal(ui0.proxyImageUrl(proxied), proxied, 'an already-proxied url is returned unchanged, not double-wrapped');
    assert.deepEqual(JSON.parse(JSON.stringify(ui0.proxyImageUrls(['https://img.example.com/a.webp', proxied, 'data:x', null],
      { Referer: 'https://site.example/' }))), [
      'https://plugin.qingye.local/io.qingye.account/__proxy_image?url=https%3A%2F%2Fimg.example.com%2Fa.webp&headers=' +
        encodeURIComponent(JSON.stringify({ Referer: 'https://site.example/' })),
      proxied, '', ''
    ]);
    assert.deepEqual(JSON.parse(JSON.stringify(ui0.proxyImageUrls('nope'))), []);
    assert.equal(ui0.proxyImageUrl('https://plugin.qingye.local/other.plugin/__proxy_image?url=x').startsWith(
      'https://plugin.qingye.local/io.qingye.account/__proxy_image?url=https%3A%2F%2Fplugin.qingye.local'), true,
      "another plugin's proxy url is not passed through as this plugin's");
  }

  // Gesture-gated methods: the check must hold for the raw qingye.invoke too, and must read the native
  // userActivation getters captured before plugin scripts run, so overriding them later does not help.
  {
    let gestureActive = false;
    class UserActivation {
      get isActive() {
        if (!(this instanceof UserActivation)) throw new TypeError('Illegal invocation');
        return gestureActive;
      }
    }
    const realActivation = new UserActivation();
    class Navigator {
      get userActivation() {
        if (!(this instanceof Navigator)) throw new TypeError('Illegal invocation');
        return realActivation;
      }
    }
    let gestureListener = null;
    const captureListeners = {};
    let fakeNow = 1000000;
    const gestureWindow = {
      addEventListener: (type, fn, capture) => {
        if (type === 'message') gestureListener = fn;
        else if (capture === true) captureListeners[type] = fn;
      },
      history: {}
    };
    vm.runInContext(scriptMatch[1], vm.createContext({
      window: gestureWindow,
      document: { addEventListener() {}, documentElement: { setAttribute: () => {} } },
      navigator: new Navigator(),
      Navigator,
      UserActivation,
      Date: { now: () => fakeNow },
      atob, btoa, encodeURIComponent, ArrayBuffer, Uint8Array
    }));
    const gestureSent = [];
    const gesturePayloads = [];
    gestureListener({ data: '__qingye_init_port__', ports: [{ postMessage: (wire) => {
      if (typeof wire === 'string') {
        const msg = JSON.parse(wire);
        gestureSent.push(msg.method);
        gesturePayloads.push(msg.payload);
      }
    }, onmessage: null }] });
    const q = gestureWindow.qingye;
    await assert.rejects(q.invoke('source.openBook', { itemId: 'x' }), /用户点击/, 'raw invoke must be gesture-gated');
    await assert.rejects(q.source.openBook('x'), /用户点击/, 'wrapper must be gesture-gated');
    await assert.rejects(q.invoke('ui.pickFile', {}), /用户点击/);
    Object.defineProperty(Navigator.prototype, 'userActivation', { get() { return { isActive: true }; } });
    Object.defineProperty(UserActivation.prototype, 'isActive', { get() { return true; } });
    await assert.rejects(q.invoke('source.openSearch', { keyword: 'k' }), /用户点击/,
      'overriding userActivation after the preamble must not pass the gesture check');
    q.invoke('env.info', {});
    assert.equal(gestureSent[gestureSent.length - 1], 'env.info', 'ungated methods must not need a gesture');
    // source.invalidate 不要求点击：登录回调、定时刷新 token 后都要能通知宿主丢缓存。
    q.source.invalidate();
    assert.equal(gestureSent[gestureSent.length - 1], 'source.invalidate', 'source.invalidate must not need a gesture');
    assert.equal(JSON.stringify(gesturePayloads[gesturePayloads.length - 1]), '{}');
    q.source.invalidate('book');
    assert.equal(JSON.stringify(gesturePayloads[gesturePayloads.length - 1]), '{"sourceId":"book"}');
    // 只有浏览器的瞬时激活、没有真实点按记录：不放行（插件不能靠别处残留的激活连续打开）。
    gestureActive = true;
    await assert.rejects(q.invoke('source.openBook', { itemId: 'x' }), /用户点击/, 'activation alone (no recorded tap) is not enough');
    gestureActive = false;
    assert.ok(!gestureSent.includes('source.openSearch'), 'rejected calls must not reach the host');
    assert.ok(!gestureSent.includes('source.openBook'), 'rejected calls must not reach the host');

    for (const type of ['pointerdown', 'pointerup', 'pointercancel', 'click', 'keydown']) {
      assert.equal(typeof captureListeners[type], 'function', `preamble must record trusted ${type} in the capture phase`);
    }
    assert.equal(captureListeners.touchend, undefined, 'touchend (fires after every scroll) must not count as a tap');
    const sentCount = () => gestureSent.length;
    const tapAt = (x, y, dx = 0, dy = 0) => {
      captureListeners.pointerdown({ type: 'pointerdown', isTrusted: true, clientX: x, clientY: y });
      captureListeners.pointerup({ type: 'pointerup', isTrusted: true, clientX: x + dx, clientY: y + dy });
    };

    // 合成事件不算
    captureListeners.click({ type: 'click', isTrusted: false });
    await assert.rejects(q.source.openBook('x'), /用户点击/, 'synthetic (untrusted) clicks must not grant a gesture');

    // 一次点击一次：同步也好、宽限期内也好，用掉就没了
    captureListeners.click({ type: 'click', isTrusted: true });
    let before = sentCount();
    q.source.openBook('x');
    assert.equal(sentCount(), before + 1, 'a trusted click lets one gated call through');
    await assert.rejects(q.source.openBook('y'), /用户点击/, 'one click grants a single gated call');

    // 点击后 6 秒：浏览器激活已过期，打开类仍可用；安装 / 外链要求当下激活，被拒时不消耗这次点按
    captureListeners.click({ type: 'click', isTrusted: true });
    fakeNow += 6000;
    await assert.rejects(q.plugin.install({}), /用户点击/, 'install still needs a live gesture');
    await assert.rejects(q.invoke('ui.openUrl', { url: 'https://example.com' }), /用户点击/, 'openUrl still needs a live gesture');
    before = sentCount();
    q.source.openBook('x');
    assert.equal(sentCount(), before + 1, 'openBook within the grace window after a trusted click must go through');
    await assert.rejects(q.source.openBook('y'), /用户点击/, 'one click grants a single deferred open');

    // 同一次点按 pointerup 之后的 click 不再补发一张票
    tapAt(100, 200);
    before = sentCount();
    q.invoke('ui.openPanel', { panel: 'assets/a.html' });
    assert.equal(sentCount(), before + 1, 'a still pointer tap grants a gesture');
    captureListeners.click({ type: 'click', isTrusted: true });
    await assert.rejects(q.source.openBook('again'), /用户点击/, 'the click that follows the same tap must not grant a second open');

    // 滑动、被浏览器接管成滚动（pointercancel）都不算点按
    fakeNow += 2000;
    tapAt(100, 200, 0, 80);
    await assert.rejects(q.source.openBook('swipe'), /用户点击/, 'a pointer that moved (scroll / swipe) is not a tap');
    captureListeners.pointerdown({ type: 'pointerdown', isTrusted: true, clientX: 10, clientY: 10 });
    captureListeners.pointercancel({ type: 'pointercancel', isTrusted: true });
    captureListeners.pointerup({ type: 'pointerup', isTrusted: true, clientX: 10, clientY: 10 });
    await assert.rejects(q.source.openBook('cancel'), /用户点击/, 'a cancelled pointer is not a tap');

    // 键盘：字母、连发的 Enter 不算；Enter 算
    captureListeners.keydown({ type: 'keydown', key: 'a', isTrusted: true });
    await assert.rejects(q.source.openSearch('k'), /用户点击/, 'typing must not grant a gesture');
    captureListeners.keydown({ type: 'keydown', key: 'Enter', repeat: true, isTrusted: true });
    await assert.rejects(q.source.openSearch('k'), /用户点击/, 'auto-repeat keys must not grant a gesture');
    captureListeners.keydown({ type: 'keydown', key: 'Enter', isTrusted: true });
    before = sentCount();
    q.source.openSearch('k');
    assert.equal(sentCount(), before + 1, 'Enter counts as a gesture');

    // 宽限期 10 秒
    captureListeners.click({ type: 'click', isTrusted: true });
    fakeNow += 10001;
    await assert.rejects(q.source.openBook('z'), /用户点击/, 'the grace window expires after 10s');

    // 当下的点击 + 浏览器激活：安装类放行并消耗
    captureListeners.click({ type: 'click', isTrusted: true });
    gestureActive = true;
    q.plugin.install({ url: 'https://example.com/a.qyplugin' });
    assert.equal(gestureSent[gestureSent.length - 1], 'plugin.install', 'install with a live tap goes through');
    await assert.rejects(q.source.openBook('again'), /用户点击/, 'a live-gesture call also spends the tap');
    gestureActive = false;

    // callPlugin：最近点按过才标 interactive，且不消耗那次点按
    fakeNow += 20000;
    q.callPlugin('load', {});
    assert.equal(gestureSent[gestureSent.length - 1], 'plugin.call');
    assert.equal(gesturePayloads[gesturePayloads.length - 1].interactive, false, 'callPlugin without a recent tap runs as background');
    captureListeners.click({ type: 'click', isTrusted: true });
    q.callPlugin('save', {});
    assert.equal(gesturePayloads[gesturePayloads.length - 1].interactive, true, 'callPlugin right after a tap runs as interactive');
    before = sentCount();
    q.source.openBook('after-call');
    assert.equal(sentCount(), before + 1, 'callPlugin does not spend the tap');
  }

  // 前导注入位置：CSP 与门禁脚本在 <!DOCTYPE> 之后、插件任何标记之前；主题样式仍在 </head> 前。
  {
    const webSrcForInject = fs.readFileSync(path.join(projectRoot, 'entry/src/main/ets/components/plugin/PluginSandboxWebView.ets'), 'utf8');
    const fnMatch = webSrcForInject.replace(/\r\n/g, '\n').match(/export function injectPanelPreamble[\s\S]*?\n}\n/);
    assert.ok(fnMatch, 'injectPanelPreamble must exist');
    const inject = vm.runInNewContext(`(${stripTypeScriptTypes(fnMatch[0].replace(/^export /, '')).replace(/^function injectPanelPreamble/, 'function')})`);
    const pre = '<meta http-equiv="Content-Security-Policy" content="x">\n<style id="qingye-theme-tokens">\n:root{}\n</style>\n<script>\nGATE\n</script>';
    const page = '<!-- c -->\n<!doctype html>\n<html><head><script>EVIL</script><link rel="stylesheet" href="a.css"></head><body>x</body></html>';
    const out = inject(page, pre);
    assert.ok(out.startsWith('<!-- c -->\n<!doctype html><meta http-equiv="Content-Security-Policy"'), 'CSP goes right after the doctype');
    assert.ok(out.indexOf('GATE') < out.indexOf('EVIL'), 'the gate script runs before any plugin script');
    assert.ok(out.indexOf('<style id="qingye-theme-tokens">') > out.indexOf('a.css') &&
      out.indexOf('<style id="qingye-theme-tokens">') < out.indexOf('</head>'), 'theme tokens keep their place at the end of <head>');
    const bare = inject('<script>EVIL</script><p>hi</p>', pre);
    assert.ok(bare.startsWith('<!DOCTYPE html><meta'), 'pages without a doctype get one (standards mode) before the preamble');
    assert.ok(bare.indexOf('GATE') < bare.indexOf('EVIL'));
  }

  // Navigation bridge: style attribute, setNavigation RPC, host-driven back / refresh / action events
  const ui = sandboxWindow.qingye.ui;
  assert.equal(htmlAttrs['data-qy-nav'], 'custom');
  assert.equal(ui.navigationStyle, 'custom');
  const sent = [];
  const fakePort = { postMessage: (wire) => sent.push(typeof wire === 'string' ? JSON.parse(wire) : wire), onmessage: null };
  messageListener({ data: '__qingye_init_port__', ports: [fakePort] });
  ui.setNavigation({ title: '完整榜单', canGoBack: true, actions: [{ id: 'discover', label: '发现', icon: 'discover' }] });
  let last = sent[sent.length - 1];
  assert.equal(last.method, 'ui.setNavigation');
  assert.deepEqual(last.payload, {
    title: '完整榜单',
    canGoBack: true,
    handlesRefresh: false,
    actions: [{ id: 'discover', label: '发现', icon: 'discover' }]
  });
  ui.setTitle('榜单');
  last = sent[sent.length - 1];
  assert.equal(last.payload.title, '榜单');
  assert.equal(last.payload.canGoBack, true, 'setTitle must keep previously reported fields');
  assert.equal('capsule' in last.payload, false, 'capsule is only reported once the panel sets it');
  assert.equal('statusBar' in last.payload, false, 'statusBar is only reported once the panel sets it');

  // Immersive panel: hide the capsule (inset follows live) and pick the status bar style
  ui.setNavigation({ capsule: false, statusBar: 'light' });
  last = sent[sent.length - 1];
  assert.equal(last.payload.capsule, false);
  assert.equal(last.payload.statusBar, 'light');
  assert.equal(htmlStyle['--qy-capsule-inset'], '0px', 'hiding the capsule must zero --qy-capsule-inset');
  ui.setNavigation({ statusBar: 'bogus' });
  last = sent[sent.length - 1];
  assert.equal(last.payload.statusBar, 'light', 'unknown status bar styles must be ignored');
  assert.equal(last.payload.capsule, false, 'capsule must stay as previously reported');
  ui.setNavigation({ capsule: true, statusBar: 'auto' });
  last = sent[sent.length - 1];
  assert.equal(last.payload.capsule, true);
  assert.equal(htmlStyle['--qy-capsule-inset'], '94px', 'showing the capsule must restore the host inset');

  let refreshed = 0;
  const offRefresh = ui.onRefresh(() => { refreshed++; });
  assert.equal(sent[sent.length - 1].payload.handlesRefresh, true, 'onRefresh must report handlesRefresh');
  let backs = 0;
  ui.onBack(() => { backs++; });
  let actionId = '';
  ui.onAction((id) => { actionId = id; });
  fakePort.onmessage({ data: JSON.stringify({ kind: 'navBack', payload: null }) });
  fakePort.onmessage({ data: JSON.stringify({ kind: 'navRefresh', payload: null }) });
  fakePort.onmessage({ data: JSON.stringify({ kind: 'navAction', payload: { id: 'discover' } }) });
  assert.equal(backs, 1);
  assert.equal(refreshed, 1);
  assert.equal(actionId, 'discover');
  offRefresh();
  assert.equal(sent[sent.length - 1].payload.handlesRefresh, false, 'removing the last onRefresh must restore host reload');

  // In-page navigation (pushState / popstate / hashchange) asks the host to re-measure WebView history,
  // so system back can step back through pushState entries instead of closing the panel.
  const before = sent.length;
  sandboxWindow.history.pushState({ dir: 'a' }, '', '#a');
  assert.deepEqual(historyEntries, [{ dir: 'a' }], 'the wrapped pushState must still push the entry');
  assert.equal(sent[sent.length - 1].method, 'ui.historyChanged', 'pushState must report ui.historyChanged');
  for (const type of ['popstate', 'hashchange']) {
    assert.equal((windowListeners[type] || []).length, 1, `${type} must be observed`);
    windowListeners[type][0]({});
    assert.equal(sent[sent.length - 1].method, 'ui.historyChanged', `${type} must report ui.historyChanged`);
  }
  assert.equal(sent.length - before, 3);

  // Binary wire: bytes never ride inside JSON as Base64. A JSON header declares bytesFollow and the
  // ArrayBuffer follows on the same port, in both directions (the Base64 copies of large payloads were
  // what pushed the host past its memory limit in the crash log).
  const q = sandboxWindow.qingye;
  const reply = (id, metaJson, bytesFollow = 0) =>
    fakePort.onmessage({ data: JSON.stringify({ kind: 'rpcReply', id, ok: true, metaJson, error: '', bytesFollow }) });
  let n0 = sent.length;
  const writeP = q.fs.writeBytes('data/a.bin', new Uint8Array([9, 1, 2, 3, 9]).subarray(1, 4));
  assert.equal(sent.length - n0, 2, 'binary request must send a JSON header and then the buffer');
  const header = sent[n0];
  assert.equal(header.method, 'fs.writeBytes');
  assert.equal(header.bytesFollow, 3);
  assert.ok(!JSON.stringify(header).includes('Base64'), 'request header must not carry Base64');
  assert.ok(sent[n0 + 1] instanceof ArrayBuffer, 'request bytes must be sent as an ArrayBuffer');
  assert.deepEqual([...new Uint8Array(sent[n0 + 1])], [1, 2, 3], 'a subarray view must send only its own bytes');
  reply(header.id, 'true');
  assert.equal(await writeP, true);

  n0 = sent.length;
  q.fs.writeBytes('data/empty.bin', new Uint8Array(0));
  assert.equal(sent.length - n0, 1, 'empty bytes send no buffer');
  assert.equal(sent[n0].bytesFollow, undefined);

  const readP = q.fs.readBytes('data/a.bin');
  reply(sent.at(-1).id, '{"size":4}', 4);
  fakePort.onmessage({ data: new Uint8Array([5, 6, 7, 8]).buffer });
  const read = await readP;
  assert.equal(read.size, 4);
  assert.deepEqual([...read.bytes], [5, 6, 7, 8], 'reply bytes must arrive as .bytes');

  const badP = q.fs.readBytes('data/b.bin');
  reply(sent.at(-1).id, '{}', 4);
  fakePort.onmessage({ data: new Uint8Array([1, 2]).buffer });
  await assert.rejects(badP, /长度不符/, 'a buffer of the wrong length must reject');

  const batchP = q.http.batch(['https://a.example/1', 'https://a.example/2', 'https://a.example/3']);
  reply(sent.at(-1).id, JSON.stringify([
    { ok: true, status: 200, text: '', bytesOffset: 0, bytesLength: 2 },
    { ok: true, status: 200, text: 'hi' },
    { ok: true, status: 200, text: '', bytesOffset: 2, bytesLength: 3 }
  ]), 5);
  fakePort.onmessage({ data: new Uint8Array([1, 2, 3, 4, 5]).buffer });
  const batch = await batchP;
  assert.deepEqual([...batch[0].bytes], [1, 2]);
  assert.equal(batch[1].bytes, undefined);
  assert.equal(batch[1].text, 'hi');
  assert.deepEqual([...batch[2].bytes], [3, 4, 5]);
  assert.ok(!('bytesOffset' in batch[0]) && !('bytesLength' in batch[2]), 'batch items must drop wire offsets');
  assert.equal(batch.bytes, undefined, 'batch result must not expose the packed block');

  const legacyP = q.http.batch(['https://a.example/1']);
  reply(sent.at(-1).id, JSON.stringify([{ ok: true, status: 200, text: '', bytesBase64: 'AQI=' }]));
  const legacy = await legacyP;
  assert.deepEqual([...legacy[0].bytes], [1, 2], 'batch must still accept bytesBase64');
  assert.ok(!('bytesBase64' in legacy[0]));
}

// 6b. Host side of the binary wire
{
  const wireCtx = vm.createContext({});
  vm.runInContext(compile(readEtsModule('core/plugin/PluginPanelWire.ts')) +
    '\nglobalThis.api = { packBatchBinaries };', wireCtx);
  const { packBatchBinaries } = wireCtx.api;
  const decode = (text) => new Uint8Array(Buffer.from(text, 'base64'));
  const packed = packBatchBinaries(JSON.stringify([
    { ok: true, bytesBase64: 'AQI=' },
    { ok: false, error: 'x' },
    { ok: true, bytesBase64: '' },
    { ok: true, bytesBase64: 'AwQF' }
  ]), decode);
  assert.deepEqual([...packed.bytes], [1, 2, 3, 4, 5], 'batch binaries must be packed into one block');
  assert.ok(!packed.metaJson.includes('bytesBase64'), 'packed batch JSON must not carry Base64');
  const items = JSON.parse(packed.metaJson);
  assert.deepEqual([items[0].bytesOffset, items[0].bytesLength], [0, 2]);
  assert.equal(items[1].bytesOffset, undefined);
  assert.equal(items[2].bytesOffset, undefined, 'empty binaries take no slot');
  assert.deepEqual([items[3].bytesOffset, items[3].bytesLength], [2, 3]);
  const plain = '[{"ok":true,"text":"a"}]';
  assert.equal(packBatchBinaries(plain, decode).metaJson, plain, 'text-only batches pass through untouched');
  assert.equal(packBatchBinaries(plain, decode).bytes, undefined);

  assert.ok(/MAX_PANEL_RPC_BYTES: number = 32 \* 1024 \* 1024/.test(webViewSource), 'panel binary payload must be capped');
  assert.ok(/MAX_PANEL_RPC_IN_FLIGHT: number = 6/.test(webViewSource), 'panel host calls in flight must be capped');
  assert.ok(/this\.withRpcSlot\(/.test(webViewSource), 'panel host calls must go through the in-flight limiter');
  assert.ok(webViewSource.includes('result instanceof ArrayBuffer'), 'host must accept ArrayBuffer messages from the page');
  assert.ok(webViewSource.includes('packBatchBinaries(res.metaJson)'), 'host must pack http.batch binaries before replying');
  assert.ok(!webViewSource.includes('Base64Helper'), 'host must not Base64 panel payloads any more');
  assert.ok(!webViewSource.includes('function encodeBase64'), 'preamble must not Base64 request bytes any more');
}

// 7. Host side: navigation state is sanitized and routed through PluginPanelNavController
{
  // Back order: panel-declared canGoBack → WebView history → close (false).
  const navCtx = vm.createContext({});
  vm.runInContext(compile(readEtsModule('core/plugin/PluginPanelNav.ets')) +
    '\nglobalThis.api = { PluginPanelNavController, PluginPanelNavState };', navCtx);
  const { PluginPanelNavController, PluginPanelNavState } = navCtx.api;
  const nav = new PluginPanelNavController();
  const events = [];
  let webBacks = 0, webCanBack = true;
  nav.bind((kind) => events.push(kind));
  nav.bindHistoryBack(() => { if (!webCanBack) return false; webBacks++; return true; });
  assert.equal(nav.dispatchBack(), true, 'pushState history must consume back');
  assert.equal(webBacks, 1);
  assert.deepEqual(events, []);
  const declared = PluginPanelNavState.fromPayload({ canGoBack: true });
  nav.setState(declared);
  assert.equal(nav.dispatchBack(), true);
  assert.deepEqual(events, ['navBack'], 'declared canGoBack goes to onBack first');
  assert.equal(webBacks, 1);
  nav.setState(PluginPanelNavState.fromPayload({}));
  webCanBack = false;
  assert.equal(nav.dispatchBack(), false, 'no panel page and no history closes the panel');
  // History flag survives page-reported state and is reset by a full page load.
  assert.equal(nav.setHistoryCanGoBack(true), true);
  assert.equal(nav.setHistoryCanGoBack(true), false, 'unchanged history must not re-render the host');
  const reported = PluginPanelNavState.fromPayload({ title: 'x' });
  nav.setState(reported);
  assert.equal(nav.currentState().historyCanGoBack, true);
  assert.equal(nav.currentState().showsBack(), true, 'host header shows back when WebView can go back');
  assert.equal(nav.resetState().historyCanGoBack, false);
  nav.unbind();
  assert.equal(nav.dispatchBack(), false, 'unbound controller never steps WebView history');

  const navSource = fs.readFileSync(path.join(projectRoot, 'entry/src/main/ets/core/plugin/PluginPanelNav.ets'), 'utf8');
  assert.ok(webViewSource.includes("method === 'ui.setNavigation'"), 'PluginSandboxWebView must handle ui.setNavigation');
  assert.ok(/MAX_NAV_ACTIONS: number = 6/.test(navSource), 'navigation actions must be capped');
  assert.ok(/NAV_ACTION_ID_PATTERN/.test(navSource), 'navigation action ids must be validated');
  for (const rel of [
    'entry/src/main/ets/pages/PluginMiniAppPage.ets',
    'entry/src/main/ets/components/plugin/PluginMiniAppSheet.ets',
    'entry/src/main/ets/components/home/PluginHomeTabPage.ets'
  ]) {
    const src = fs.readFileSync(path.join(projectRoot, rel), 'utf8');
    assert.ok(src.includes('navController: this.navController'), `${rel} must pass its nav controller to the sandbox`);
    assert.ok(/isCustomNav\(\)/.test(src), `${rel} must switch between host title bar and floating capsule`);
    assert.ok(!src.includes('navState.canGoBack'), `${rel} must show its back button via navState.showsBack()`);
  }
  assert.ok(webViewSource.includes("method === 'ui.historyChanged'"), 'PluginSandboxWebView must handle ui.historyChanged');
  assert.ok(/bindHistoryBack\(/.test(webViewSource) && /accessBackward\(\)/.test(webViewSource),
    'PluginSandboxWebView must offer WebView history to the nav controller');
  const sheetSource = fs.readFileSync(path.join(projectRoot, 'entry/src/main/ets/components/plugin/PluginMiniAppSheet.ets'), 'utf8');
  assert.ok(/DismissReason\.PRESS_BACK && PluginMiniAppSheet\.dispatchActiveBack\(\)/.test(sheetSource),
    'sheet back gesture must try the panel before dismissing');
  const indexSource = fs.readFileSync(path.join(projectRoot, 'entry/src/main/ets/pages/Index.ets'), 'utf8');
  assert.ok(indexSource.includes('PluginHomeTabPage.dispatchActiveBack('), 'home plugin tab must try the panel before leaving');
  for (const gestureMethod of ['ui.openUrl', 'ui.readText', 'plugin.openRoute', 'plugin.install', 'video.player.play', 'ui.tabs.openSettings']) {
    assert.ok(webViewSource.includes(`'${gestureMethod}': 1`), `GESTURE_METHODS must guard ${gestureMethod}`);
  }
}

{
  const sandboxSrc = fs.readFileSync(path.join(projectRoot, 'entry/src/main/ets/components/plugin/PluginSandboxWebView.ets'), 'utf8');
  const wallpaperSrc = fs.readFileSync(path.join(projectRoot, 'entry/src/main/ets/core/plugin/PluginThemeWallpaper.ets'), 'utf8');
  assert.match(sandboxSrc, /if \(!isMainFrame\) \{\s*const wallpaper = this\.serveThemeWallpaper\(url, event\?\.request\);/,
    'wallpaper is only served to subresource requests');
  assert.match(sandboxSrc, /private serveThemeWallpaper[\s\S]{0,300}if \(!PluginSandboxWebView\.allowsImageRequest\(req\)\)/,
    'wallpaper route answers image requests only');
  assert.ok(!/serveThemeWallpaper[\s\S]{0,1500}Access-Control-Allow-Origin/.test(sandboxSrc),
    'wallpaper responses must not carry CORS headers (keeps pixels unreadable to plugin scripts)');
  assert.ok(wallpaperSrc.includes('if (ThemeRuntime.homeBackdropFill(darkMode, layout)) return null;') &&
    wallpaperSrc.includes('return ThemeRuntime.homeBackdrop(darkMode, layout);'),
    'wallpaper follows the home theme backdrop, not the shelf custom backdrop');
  assert.ok(!wallpaperSrc.includes('ShelfBackdropStore'), 'the shelf custom backdrop (user photo) is never exposed');
}

console.log('plugin-web-policy-check passed');
