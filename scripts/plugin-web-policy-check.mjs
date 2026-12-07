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

// 1. Virtual URL builder
const panelUrl = PluginWebAssetPolicy.buildPanelUrl('io.qingye.sample.jsdict', 'assets/card.html');
assert.equal(panelUrl, 'https://plugin.qingye.local/io.qingye.sample.jsdict/assets/card.html');

// 2. Valid same-plugin asset resolution under assets/
const okAsset = PluginWebAssetPolicy.resolveVirtualAsset(
  'https://plugin.qingye.local/io.qingye.sample.jsdict/assets/style.css?v=1',
  'io.qingye.sample.jsdict'
);
assert.ok(okAsset);
assert.equal(okAsset.relPath, 'assets/style.css');
assert.equal(okAsset.mimeType, 'text/css; charset=utf-8');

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
    { Referer: 'https://example.com/', Cookie: 'sid=forbidden-in-query' }
  );
  assert.ok(proxyUrl.startsWith('https://plugin.qingye.local/io.qingye.sample.jsdict/__proxy_image?url='));
  const resolved = PluginWebAssetPolicy.resolveProxyImage(proxyUrl, 'io.qingye.sample.jsdict');
  assert.ok(resolved);
  assert.equal(resolved.targetUrl, 'https://img.example.com/cover.webp');
  assert.deepEqual({ ...resolved.headers }, { Referer: 'https://example.com/' });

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
assert.ok(webViewSource.includes("connect-src 'none'"), 'PluginSandboxWebView must enforce CSP connect-src none');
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
  const renderedHtml = new Function(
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
    `return ${templateExpr.replace(/this\.darkMode/g, 'false')};`
  )(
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
    94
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
  const preambleCtx = vm.createContext({
    window: sandboxWindow,
    document: { documentElement: { setAttribute: (k, v) => { htmlAttrs[k] = v; } } },
    atob,
    btoa,
    encodeURIComponent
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

  // Navigation bridge: style attribute, setNavigation RPC, host-driven back / refresh / action events
  const ui = sandboxWindow.qingye.ui;
  assert.equal(htmlAttrs['data-qy-nav'], 'custom');
  assert.equal(ui.navigationStyle, 'custom');
  const sent = [];
  const fakePort = { postMessage: (wire) => sent.push(JSON.parse(wire)), onmessage: null };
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
  assert.ok(indexSource.includes('PluginHomeTabPage.dispatchActiveBack()'), 'home plugin tab must try the panel before leaving');
}

console.log('plugin-web-policy-check passed');
