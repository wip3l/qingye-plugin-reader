#!/usr/bin/env node
/**
 * 综合自动化检查：覆盖四大批次新增插件能力与安全边界
 * - Batch 1: audio.player 实时包络电平、http.request 有界流式切片、ui.openUrl、ui.readText (PasteButton)
 * - Batch 2: plugin.manage (getSummary / openRoute / install / onChange / self_upgrade_forbidden)
 * - Batch 3: video.playback (video.player.* / contributes.videoRefresh / CENC / 字幕 / 归属隔离)
 * - Batch 4: 可定制底栏与 ui.tabs (只读查询 / openSettings / homeTabs.slot / 无写入 API)
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { stripTypeScriptTypes } from 'node:module';
import { projectRoot, readEtsModule } from './lib/ets-module-staging.mjs';
import { validatePluginDirectory } from '../tools/plugin-sdk/cli/qyplugin.mjs';

const readFile = (rel) => fs.readFileSync(path.join(projectRoot, rel), 'utf8');
const compile = (src) =>
  stripTypeScriptTypes(
    src.replace(/^import\s+[\s\S]*?from\s+['"][^'"]+['"];?\r?\n/gm, '').replace(/^export\s+/gm, ''),
    { mode: 'strip' }
  );

// Stage pluginengine modules into a shared VM
// 节流测试会故意排出几十秒的等待：长计时器 unref，免得脚本跑完后还要干等它们到点。
const checkSetTimeout = (fn, ms, ...args) => {
  const timer = setTimeout(fn, ms, ...args);
  if (ms > 1000 && timer && typeof timer.unref === 'function') timer.unref();
  return timer;
};
const ctx = vm.createContext({ console, TextEncoder, TextDecoder, URL, setTimeout: checkSetTimeout });
vm.runInContext(
  compile(readEtsModule('spec/PluginManifest.ts')) +
    '\n' +
    compile(readEtsModule('host/PluginHostPort.ts')) +
    compile(readEtsModule('host/PluginFileCache.ts')) +
    compile(readEtsModule('host/PluginNetSessions.ts')) +
    '\n' +
    compile(readEtsModule('host/PluginCapabilityGuard.ts')) +
    '\nglobalThis.api = {' +
    ' validatePluginManifest, assertPluginCallPermitted, PluginHostDispatcher,' +
    ' classifyPluginInstallError, validateAndParseVideoSource, KNOWN_PLUGIN_PERMISSIONS,' +
    ' normalizeHttpMinInterval, normalizePluginSleepMs, normalizeGrantableDomain, MAX_PLUGIN_DOMAIN_GRANTS,' +
    ' sanitizeUrlForTrace, sanitizeHeadersForTrace, normalizeLoginWebRequest' +
    '};',
  ctx
);

const {
  validatePluginManifest,
  assertPluginCallPermitted,
  PluginHostDispatcher,
  classifyPluginInstallError,
  validateAndParseVideoSource,
  KNOWN_PLUGIN_PERMISSIONS,
  normalizeHttpMinInterval,
  normalizePluginSleepMs,
  normalizeGrantableDomain,
  MAX_PLUGIN_DOMAIN_GRANTS,
  sanitizeUrlForTrace,
  sanitizeHeadersForTrace,
  normalizeLoginWebRequest
} = ctx.api;

// ==================== 0. Permissions & Manifest Validation ====================
for (const perm of ['ui.openUrl', 'clipboard.read', 'plugin.manage', 'video.playback', 'ui.tabs']) {
  assert.ok(KNOWN_PLUGIN_PERMISSIONS.has(perm), `KNOWN_PLUGIN_PERMISSIONS missing ${perm}`);
}

// videoRefresh requires video.playback and is forbidden on html/declarative
assert.throws(() =>
  validatePluginManifest({
    format: 'qyplugin',
    formatVersion: 1,
    id: 'io.qingye.test.vrefresh.noperm',
    name: 'NoPerm',
    version: '1.0.0',
    runtime: 'js',
    main: 'index.js',
    permissions: [],
    contributes: { videoRefresh: { handler: 'refreshUrl' } }
  })
);
assert.throws(() =>
  validatePluginManifest({
    format: 'qyplugin',
    formatVersion: 1,
    id: 'io.qingye.test.vrefresh.html',
    name: 'HtmlRefresh',
    version: '1.0.0',
    runtime: 'html',
    permissions: ['video.playback'],
    contributes: {
      homeTabs: [{ id: 't', title: 'T', panel: 'assets/index.html' }],
      videoRefresh: { handler: 'refreshUrl' }
    }
  })
);
const validVideoManifest = validatePluginManifest({
  format: 'qyplugin',
  formatVersion: 1,
  id: 'io.qingye.test.video',
  name: 'Video Plugin',
  version: '1.0.0',
  runtime: 'js',
  main: 'src/index.js',
  permissions: ['video.playback', 'network', 'storage'],
  domains: ['cdn.video.example.com', 'subs.video.example.com'],
  contributes: {
    videoRefresh: { handler: 'refreshVideo' },
    homeTabs: [{ id: 'vtab', title: '视频', panel: 'assets/index.html', slot: 'toolsOnly' }]
  }
});
assert.equal(validVideoManifest.contributes.videoRefresh.handler, 'refreshVideo');
assert.equal(validVideoManifest.contributes.homeTabs[0].slot, 'toolsOnly');

// ==================== 1. Batch 1: ui.openUrl, ui.readText, http slice, audio level ====================
const batch1Manifest = validatePluginManifest({
  format: 'qyplugin',
  formatVersion: 1,
  id: 'io.qingye.test.batch1',
  name: 'Batch1 Plugin',
  version: '1.0.0',
  runtime: 'js',
  main: 'src/index.js',
  permissions: ['ui.openUrl', 'clipboard.read', 'network', 'audio.playback'],
  domains: ['stream.example.com'],
  contributes: {
    tools: [{ id: 'tool1', title: 'Tool', panel: 'assets/index.html' }]
  }
});

const batch1Minimal = validatePluginManifest({
  format: 'qyplugin',
  formatVersion: 1,
  id: 'io.qingye.test.batch1.min',
  name: 'Batch1 Minimal',
  version: '1.0.0',
  runtime: 'html',
  permissions: [],
  contributes: {
    tools: [{ id: 'tool1', title: 'Tool', panel: 'assets/index.html' }]
  }
});

let openedUrlSpec = null;
let readClipSpec = null;
let capturedHttpReq = null;
let capturedLevelSampling = null;

const batch1Port = {
  isWebParseEnabled: () => true,
  pluginsRootDir: () => '/sandbox/plugins',
  resolveHostAddresses: async () => ['93.184.216.34'],
  openExternalUrl: async (_pid, spec) => {
    openedUrlSpec = spec;
    return true;
  },
  readFromClipboard: async (_pid, spec) => {
    readClipSpec = spec;
    return 'pasted-content-123';
  },
  httpRequest: async (_pid, req) => {
    capturedHttpReq = req;
    return {
      status: 200,
      headers: { 'content-type': 'audio/mpeg', 'icy-name': 'Test FM' },
      text: '',
      finalUrl: req.url,
      bytes: new Uint8Array([1, 2, 3, 4]),
      truncated: true,
      bytesRead: 4,
      timedOut: false
    };
  },
  audioPlayerSetLevelSampling: async (_pid, enabled, intervalMs) => {
    capturedLevelSampling = { enabled, intervalMs };
    return true;
  }
};

const batch1Dispatcher = new PluginHostDispatcher(
  batch1Port,
  () => ({}),
  async () => {}
);

// ui.openUrl: allowed without domains; blocked without permission / non-interactive / bad schemes
assert.throws(() => assertPluginCallPermitted(batch1Minimal, 'ui.openUrl', { url: 'https://example.org' }, true, { interactive: true }));
assert.throws(() => assertPluginCallPermitted(batch1Manifest, 'ui.openUrl', { url: 'https://example.org' }, true, { interactive: false }));
for (const badUrl of ['javascript:alert(1)', 'weixin://dl/business', 'file:///etc/passwd', 'https://user:pass@example.org', 'https://example.org/' + 'a'.repeat(2100)]) {
  await assert.rejects(() =>
    batch1Dispatcher.dispatch(batch1Manifest, '/sandbox/plugins/io.qingye.test.batch1', 'ui.openUrl', JSON.stringify({ url: badUrl }), undefined, { interactive: true })
  );
}
const openUrlRes = await batch1Dispatcher.dispatch(
  batch1Manifest,
  '/sandbox/plugins/io.qingye.test.batch1',
  'ui.openUrl',
  JSON.stringify({ url: 'https://outside-domains.example.org/docs', title: '查看文档' }),
  undefined,
  { interactive: true }
);
assert.equal(JSON.parse(openUrlRes.metaJson), true);
assert.equal(openedUrlSpec.url, 'https://outside-domains.example.org/docs');
assert.equal(openedUrlSpec.title, '查看文档');
assert.equal(openedUrlSpec.pluginName, 'Batch1 Plugin');

// ui.readText: requires clipboard.read + interactive
assert.throws(() => assertPluginCallPermitted(batch1Minimal, 'ui.readText', {}, true, { interactive: true }));
assert.throws(() => assertPluginCallPermitted(batch1Manifest, 'ui.readText', {}, true, { interactive: false }));
const clipRes = await batch1Dispatcher.dispatch(
  batch1Manifest,
  '/sandbox/plugins/io.qingye.test.batch1',
  'ui.readText',
  JSON.stringify({ reason: '导入订阅链接' }),
  undefined,
  { interactive: true }
);
assert.equal(JSON.parse(clipRes.metaJson), 'pasted-content-123');
assert.equal(readClipSpec.reason, '导入订阅链接');

// Ensure READ_PASTEBOARD is NOT declared in module.json5 and PasteButton is used in ThemedDialog.ets
const moduleJson = readFile('entry/src/main/module.json5');
assert.ok(!moduleJson.includes('READ_PASTEBOARD'), 'App must NOT declare restricted ohos.permission.READ_PASTEBOARD');
const themedDialog = readFile('entry/src/main/ets/utils/ThemedDialog.ets');
assert.ok(themedDialog.includes('PasteButton') && themedDialog.includes('showPasteConfirm'), 'ThemedDialog must use PasteButton security component');

// http.request bounded stream slice
const sliceRes = await batch1Dispatcher.dispatch(
  batch1Manifest,
  '/sandbox/plugins/io.qingye.test.batch1',
  'http.request',
  JSON.stringify({
    url: 'https://stream.example.com/live.mp3',
    responseType: 'bytes',
    maxBytes: 32768,
    truncateOnLimit: true,
    returnPartialOnTimeout: true,
    timeoutMs: 8000
  }),
  undefined,
  { interactive: true }
);
const sliceMeta = JSON.parse(sliceRes.metaJson);
assert.equal(capturedHttpReq.maxBytes, 32768);
assert.equal(capturedHttpReq.truncateOnLimit, true);
assert.equal(capturedHttpReq.returnPartialOnTimeout, true);
assert.equal(sliceMeta.truncated, true);
assert.equal(sliceMeta.bytesRead, 4);
assert.equal(sliceMeta.timedOut, false);
assert.equal(sliceRes.bytes.byteLength, 4);

// Reject out-of-range maxBytes (0 and >16MiB)
await assert.rejects(() =>
  batch1Dispatcher.dispatch(
    batch1Manifest,
    '/sandbox/plugins/io.qingye.test.batch1',
    'http.request',
    JSON.stringify({ url: 'https://stream.example.com/live.mp3', maxBytes: 0 }),
    undefined,
    { interactive: true }
  )
);
await assert.rejects(() =>
  batch1Dispatcher.dispatch(
    batch1Manifest,
    '/sandbox/plugins/io.qingye.test.batch1',
    'http.request',
    JSON.stringify({ url: 'https://stream.example.com/live.mp3', maxBytes: 32 * 1024 * 1024 }),
    undefined,
    { interactive: true }
  )
);

// audio.player.setLevelSampling clamps intervalMs [60..1000]
assert.throws(() => assertPluginCallPermitted(batch1Minimal, 'audio.player.setLevelSampling', { enabled: true }, true, { interactive: true }));
await batch1Dispatcher.dispatch(
  batch1Manifest,
  '/sandbox/plugins/io.qingye.test.batch1',
  'audio.player.setLevelSampling',
  JSON.stringify({ enabled: true, intervalMs: 15 }),
  undefined,
  { interactive: true }
);
assert.deepEqual(capturedLevelSampling, { enabled: true, intervalMs: 60 });
await batch1Dispatcher.dispatch(
  batch1Manifest,
  '/sandbox/plugins/io.qingye.test.batch1',
  'audio.player.setLevelSampling',
  JSON.stringify({ enabled: false }),
  undefined,
  { interactive: true }
);
assert.equal(capturedLevelSampling.enabled, false);

// ==================== 2. Batch 2: plugin.manage ====================
const batch2Manifest = validatePluginManifest({
  format: 'qyplugin',
  formatVersion: 1,
  id: 'io.qingye.test.store',
  name: 'Plugin Store',
  version: '1.0.0',
  runtime: 'js',
  main: 'src/index.js',
  permissions: ['plugin.manage', 'network', 'storage'],
  domains: ['plugins.example.com'],
  contributes: {
    homeTabs: [{ id: 'store', title: '商店', panel: 'assets/index.html' }]
  }
});

let capturedRouteCall = null;
let capturedInstallReq = null;
const batch2Port = {
  isWebParseEnabled: () => true,
  pluginsRootDir: () => '/sandbox/plugins',
  resolveHostAddresses: async () => ['93.184.216.34'],
  getPluginSummary: async () => ({
    totalPlugins: 2,
    enabledPlugins: 1,
    disabledPlugins: 1,
    plugins: [
      {
        id: 'io.qingye.sample.pomodoro',
        name: '番茄钟',
        version: '1.0.0',
        author: 'Qingye',
        enabled: true,
        signed: false,
        signerFingerprint: '',
        runtime: 'html',
        installedAt: 1000,
        updatedAt: 1000
      }
    ]
  }),
  openPluginManagerRoute: async (callerId, callerName, target, opts) => {
    capturedRouteCall = { callerId, callerName, target, opts };
    return true;
  },
  requestPluginInstall: async (req) => {
    capturedInstallReq = req;
    return { status: 'installed', pluginId: 'io.qingye.other', name: 'Other', version: '1.2.0', isUpgrade: false };
  }
};
const batch2Dispatcher = new PluginHostDispatcher(batch2Port, () => ({}), async () => {});

// Summary is readable with plugin.manage even non-interactively
const sumRes = await batch2Dispatcher.dispatch(
  batch2Manifest,
  '/sandbox/plugins/io.qingye.test.store',
  'plugin.getSummary',
  '{}',
  undefined,
  { interactive: false }
);
assert.equal(JSON.parse(sumRes.metaJson).totalPlugins, 2);

// openRoute requires interactive + valid target + pluginId for PluginSettings + domain check on installUrl
assert.throws(() => assertPluginCallPermitted(batch2Manifest, 'plugin.openRoute', { target: 'PluginManager' }, true, { interactive: false }));
await assert.rejects(() =>
  batch2Dispatcher.dispatch(batch2Manifest, '/sandbox/plugins/io.qingye.test.store', 'plugin.openRoute', JSON.stringify({ target: 'PluginSettings' }), undefined, { interactive: true })
);
await assert.rejects(() =>
  batch2Dispatcher.dispatch(
    batch2Manifest,
    '/sandbox/plugins/io.qingye.test.store',
    'plugin.openRoute',
    JSON.stringify({ target: 'PluginInstall', installUrl: 'https://evil.example.net/a.qyplugin' }),
    undefined,
    { interactive: true }
  )
);
await batch2Dispatcher.dispatch(
  batch2Manifest,
  '/sandbox/plugins/io.qingye.test.store',
  'plugin.openRoute',
  JSON.stringify({ target: 'PluginInstall', installUrl: 'https://plugins.example.com/a.qyplugin', sourceLabel: '官方合集' }),
  undefined,
  { interactive: true }
);
assert.equal(capturedRouteCall.target, 'PluginInstall');
assert.equal(capturedRouteCall.opts.installUrl, 'https://plugins.example.com/a.qyplugin');
assert.equal(capturedRouteCall.opts.sourceLabel, '官方合集');

// plugin.install enforces single source, domains/SSRF on url, data/ sandbox on dataPath, interactive guard
assert.throws(() => assertPluginCallPermitted(batch2Manifest, 'plugin.install', { url: 'https://plugins.example.com/a.qyplugin' }, true, { interactive: false }));
await assert.rejects(() =>
  batch2Dispatcher.dispatch(
    batch2Manifest,
    '/sandbox/plugins/io.qingye.test.store',
    'plugin.install',
    JSON.stringify({ dataPath: '../escape.qyplugin' }),
    undefined,
    { interactive: true }
  )
);
await assert.rejects(() =>
  batch2Dispatcher.dispatch(
    batch2Manifest,
    '/sandbox/plugins/io.qingye.test.store',
    'plugin.install',
    JSON.stringify({ url: 'https://evil.example.net/a.qyplugin' }),
    undefined,
    { interactive: true }
  )
);
const instRes = await batch2Dispatcher.dispatch(
  batch2Manifest,
  '/sandbox/plugins/io.qingye.test.store',
  'plugin.install',
  JSON.stringify({ url: 'https://plugins.example.com/other.qyplugin', sourceLabel: '推荐市场' }),
  undefined,
  { interactive: true }
);
assert.equal(JSON.parse(instRes.metaJson).status, 'installed');
assert.equal(capturedInstallReq.kind, 'url');
assert.equal(capturedInstallReq.callerPluginId, 'io.qingye.test.store');

// classifyPluginInstallError mapping
assert.equal(classifyPluginInstallError('插件不允许通过安装接口自行升级'), 'self_upgrade_forbidden');
assert.equal(classifyPluginInstallError('签名验证失败：指纹不一致'), 'signature_mismatch');
assert.equal(classifyPluginInstallError('不允许降级安装旧版本'), 'downgrade_forbidden');
assert.equal(classifyPluginInstallError('压缩包体积超过 64 MiB 上限'), 'quota_exceeded');
assert.equal(classifyPluginInstallError('域名不在白名单中'), 'network_blocked');

// ==================== 3. Batch 3: video.playback ====================
let capturedVideoPlay = null;
let capturedVideoUpdate = null;
const fakeVideoState = {
  active: true,
  isOwner: true,
  ownerPluginId: validVideoManifest.id,
  ownerPluginName: validVideoManifest.name,
  state: 'playing',
  index: 0,
  trackCount: 1,
  currentTrack: { id: 'v1', title: 'Demo Video', artist: '', album: '', durationMs: 60000 },
  positionMs: 1000,
  durationMs: 60000,
  bufferedMs: 12000,
  speed: 1,
  muted: false,
  presentation: 'fullscreen',
  subtitleLang: 'zh',
  expiring: false,
  error: '',
  errorCode: ''
};
const batch3Port = {
  isWebParseEnabled: () => true,
  pluginsRootDir: () => '/sandbox/plugins',
  resolveHostAddresses: async () => ['93.184.216.34'],
  videoPlayerPlay: async (_pid, spec) => {
    capturedVideoPlay = spec;
    return fakeVideoState;
  },
  videoPlayerUpdateTrackSource: async (_pid, index, upd) => {
    capturedVideoUpdate = { index, upd };
    return fakeVideoState;
  },
  videoPlayerGetState: async () => fakeVideoState,
  videoPlayerSetMuted: async (_pid, muted) => ({ ...fakeVideoState, muted }),
  videoPlayerSetSubtitles: async (_pid, lang) => ({ ...fakeVideoState, subtitleLang: lang })
};
const batch3Dispatcher = new PluginHostDispatcher(batch3Port, () => ({}), async () => {});

// video.player.play requires interactive + video.playback + domains + valid DRM/subtitles
assert.throws(() => assertPluginCallPermitted(validVideoManifest, 'video.player.play', {}, true, { interactive: false }));
await assert.rejects(() =>
  batch3Dispatcher.dispatch(
    validVideoManifest,
    '/sandbox/plugins/io.qingye.test.video',
    'video.player.play',
    JSON.stringify({
      track: { title: 'Bad DRM', url: 'https://cdn.video.example.com/a.mp4', drm: { algorithm: 'cenc', keyHex: 'short' } }
    }),
    undefined,
    { interactive: true }
  )
);
await assert.rejects(() =>
  batch3Dispatcher.dispatch(
    validVideoManifest,
    '/sandbox/plugins/io.qingye.test.video',
    'video.player.play',
    JSON.stringify({
      track: {
        title: 'Bad Sub Domain',
        url: 'https://cdn.video.example.com/a.mp4',
        subtitles: [{ lang: 'zh', url: 'https://evil.example.net/sub.srt' }]
      }
    }),
    undefined,
    { interactive: true }
  )
);
const videoRes = await batch3Dispatcher.dispatch(
  validVideoManifest,
  '/sandbox/plugins/io.qingye.test.video',
  'video.player.play',
  JSON.stringify({
    keepAlive: true,
    startMuted: true,
    speed: 1.5,
    track: {
      id: 'ep1',
      title: '测试剧集',
      url: 'https://cdn.video.example.com/ep1.m3u8',
      headers: { Referer: 'https://cdn.video.example.com/', Host: 'evil.com', 'X-Token': 'abc' },
      drm: { algorithm: 'cenc', keyHex: '0123456789abcdef0123456789abcdef' },
      expiresAt: 1900000000,
      subtitles: [{ lang: 'zh', label: '中文', url: 'https://subs.video.example.com/ep1.vtt' }]
    }
  }),
  undefined,
  { interactive: true }
);
assert.equal(JSON.parse(videoRes.metaJson).state, 'playing');
assert.equal(capturedVideoPlay.keepAlive, true);
assert.equal(capturedVideoPlay.startMuted, true);
assert.equal(capturedVideoPlay.tracks[0].source.headers['Host'], undefined, 'Host header must be stripped');
assert.equal(capturedVideoPlay.tracks[0].source.headers['Referer'], 'https://cdn.video.example.com/');
assert.equal(capturedVideoPlay.tracks[0].expiresAt, 1900000000 * 1000, 'seconds timestamp normalized to ms');
assert.equal(capturedVideoPlay.tracks[0].subtitles.length, 1);

await batch3Dispatcher.dispatch(
  validVideoManifest,
  '/sandbox/plugins/io.qingye.test.video',
  'video.player.updateTrackSource',
  JSON.stringify({ index: 0, url: 'https://cdn.video.example.com/ep1-refreshed.m3u8', expiresAt: 1900003600 }),
  undefined,
  { interactive: false }
);
assert.equal(capturedVideoUpdate.index, 0);
assert.equal(capturedVideoUpdate.upd.source.location, 'https://cdn.video.example.com/ep1-refreshed.m3u8');

// ==================== 4. Batch 4: ui.tabs read-only & openSettings ====================
const batch4Manifest = validatePluginManifest({
  format: 'qyplugin',
  formatVersion: 1,
  id: 'io.qingye.test.tabs',
  name: 'Tabs Reader',
  version: '1.0.0',
  runtime: 'html',
  permissions: ['ui.tabs'],
  contributes: {
    homeTabs: [{ id: 'main', title: '主页', panel: 'assets/index.html', slot: 'bottomBar' }]
  }
});

let settingsOpened = false;
const batch4Port = {
  isWebParseEnabled: () => true,
  getBottomBarState: async () => ({
    locked: [
      { id: 'bookshelf', title: '书架' },
      { id: 'mine', title: '我的' }
    ],
    maxItems: 3,
    items: [{ id: 'explore', title: '发现', visible: true, mounted: true }],
    available: [{ id: 'plugin:io.qingye.test.tabs:main', title: '主页', pluginId: 'io.qingye.test.tabs', pluginName: 'Tabs Reader' }]
  }),
  isBottomBarTabMounted: async (pid, tabId) => pid === 'io.qingye.test.tabs' && tabId === 'main',
  openBottomBarSettings: async () => {
    settingsOpened = true;
    return true;
  }
};
const batch4Dispatcher = new PluginHostDispatcher(batch4Port, () => ({}), async () => {});

const barRes = await batch4Dispatcher.dispatch(batch4Manifest, '/sandbox/plugins/io.qingye.test.tabs', 'ui.tabs.getBottomBar', '{}', undefined, { interactive: false });
assert.equal(JSON.parse(barRes.metaJson).maxItems, 3);
const mountedRes = await batch4Dispatcher.dispatch(
  batch4Manifest,
  '/sandbox/plugins/io.qingye.test.tabs',
  'ui.tabs.isMounted',
  JSON.stringify({ tabId: 'main' }),
  undefined,
  { interactive: false }
);
assert.equal(JSON.parse(mountedRes.metaJson), true);

// openSettings requires interactive; write APIs must not exist
assert.throws(() => assertPluginCallPermitted(batch4Manifest, 'ui.tabs.openSettings', {}, true, { interactive: false }));
await batch4Dispatcher.dispatch(batch4Manifest, '/sandbox/plugins/io.qingye.test.tabs', 'ui.tabs.openSettings', '{}', undefined, { interactive: true });
assert.equal(settingsOpened, true);
await assert.rejects(() =>
  batch4Dispatcher.dispatch(batch4Manifest, '/sandbox/plugins/io.qingye.test.tabs', 'ui.tabs.setBottomBar', '{}', undefined, { interactive: true })
);

// ==================== 5. CLI Validator parity for videoRefresh & new permissions ====================
const tmpCli = fs.mkdtempSync(path.join(os.tmpdir(), 'qyplugin-batches-'));
try {
  fs.mkdirSync(path.join(tmpCli, 'src'), { recursive: true });
  fs.mkdirSync(path.join(tmpCli, 'assets'), { recursive: true });
  fs.writeFileSync(path.join(tmpCli, 'src/index.js'), 'export function refresh() { return {}; }');
  fs.writeFileSync(path.join(tmpCli, 'assets/index.html'), '<html></html>');
  fs.writeFileSync(
    path.join(tmpCli, 'manifest.json'),
    JSON.stringify({
      format: 'qyplugin',
      formatVersion: 1,
      id: 'io.qingye.test.allperms',
      name: 'All Perms',
      version: '1.0.0',
      runtime: 'js',
      main: 'src/index.js',
      permissions: ['ui.openUrl', 'clipboard.read', 'plugin.manage', 'video.playback', 'ui.tabs'],
      contributes: {
        homeTabs: [{ id: 'main', title: '主页', panel: 'assets/index.html', slot: 'bottomBar' }],
        videoRefresh: { handler: 'refresh' }
      }
    })
  );
  const resOk = validatePluginDirectory(tmpCli);
  assert.equal(resOk.valid, true, resOk.errors.join('; '));

  // Missing video.playback fails CLI validate
  const badM = JSON.parse(fs.readFileSync(path.join(tmpCli, 'manifest.json'), 'utf8'));
  badM.permissions = ['ui.openUrl'];
  fs.writeFileSync(path.join(tmpCli, 'manifest.json'), JSON.stringify(badM));
  const resFail = validatePluginDirectory(tmpCli);
  assert.equal(resFail.valid, false);
  assert.ok(resFail.errors.some((e) => e.includes('video.playback')));
} finally {
  fs.rmSync(tmpCli, { recursive: true, force: true });
}

// ==================== 6. Cross-runtime wiring parity checks ====================
const qjs = readFile('pluginengine/src/main/cpp/qjs_guest.cpp');
const py = readFile('pluginengine/src/main/cpp/py_guest.cpp');
const webview = readFile('entry/src/main/ets/components/plugin/PluginSandboxWebView.ets');
const dts = readFile('tools/plugin-sdk/types/qingye.d.ts');
const pyi = readFile('tools/plugin-sdk/stubs/qingye.pyi');
const doc = readFile('docs/plugin-development.md');
const httpClient = readFile('harmony-book-source-engine/sourceengine/src/main/ets/core/http/HttpClient.ts');
const remoteAudio = readFile('entry/src/main/ets/utils/RemoteAudioPlayback.ets');
const pluginManagerBridge = readFile('entry/src/main/ets/core/plugin/PluginManagerBridge.ets');
const pluginVideoSession = readFile('entry/src/main/ets/utils/PluginVideoSession.ets');
const videoPlayerPage = readFile('entry/src/main/ets/pages/VideoPlayer.ets');

for (const token of ['ui.openUrl', 'ui.readText', 'audio.player.setLevelSampling', 'plugin.install', 'video.player.play', 'ui.tabs.getBottomBar', 'ui.tabs.openSettings']) {
  assert.ok(qjs.includes(token), `qjs_guest.cpp missing ${token}`);
  assert.ok(py.includes(token), `py_guest.cpp missing ${token}`);
  assert.ok(webview.includes(token), `PluginSandboxWebView.ets missing ${token}`);
}
const pyExportListMatch = py.match(/for\s*\(\s*const\s+char\*\s+attrName\s*:\s*\{([\s\S]*?)\}\s*\)/);
assert.ok(pyExportListMatch, 'py_guest.cpp missing qingye module attrName export list');
for (const exportedAttr of ['"plugin"', '"video"', '"audio"', '"ui"']) {
  assert.ok(pyExportListMatch[1].includes(exportedAttr), `py_guest.cpp qingye module missing exported attr ${exportedAttr}`);
}
assert.ok(/def is_mounted\(self,\s*tab_id\s*=/.test(py), 'py_guest.cpp is_mounted must default tab_id');
assert.ok(httpClient.includes('requestInStream') && httpClient.includes('executeStreamSlice'), 'HttpClient must implement stream slice');
assert.ok(remoteAudio.includes("amplitudeUpdate") && remoteAudio.includes('setAmplitudeListenerEnabled'), 'RemoteAudioPlayback must wire amplitudeUpdate');
assert.ok(pluginManagerBridge.includes('self_upgrade_forbidden'), 'PluginManagerBridge must block self-upgrade');
assert.ok(pluginVideoSession.includes('keepAlive') && videoPlayerPage.includes('pluginMode'), 'VideoPlayer must support pluginMode & keepAlive');
for (const sym of ['QingyeAudioLevelFrame', 'QingyePluginInstallResult', 'QingyeVideoPlayerState', 'QingyeBottomBarState']) {
  assert.ok(dts.includes(sym), `qingye.d.ts missing ${sym}`);
}
for (const sym of ['_PluginNamespace', '_VideoPlayerNamespace', '_UiTabsNamespace', 'set_level_sampling', 'read_text', 'open_url']) {
  assert.ok(pyi.includes(sym), `qingye.pyi missing ${sym}`);
}
for (const sym of ['ui.openUrl', 'clipboard.read', 'plugin.manage', 'video.playback', 'ui.tabs', 'videoRefresh', 'maxBytes']) {
  assert.ok(doc.includes(sym), `docs/plugin-development.md missing ${sym}`);
}

// 2026-12-10 插件作者反馈的小修批次：search 三参写法、explore 分页、面板 openPanel、工具 Sheet 返回、http 耗时。
{
  const start = webview.indexOf('search: function(keyword, opts) {');
  const endToken = "return invoke('source.search', meta);";
  const end = webview.indexOf(endToken, start);
  assert.ok(start > 0 && end > start, 'PluginSandboxWebView must define source.search shim');
  const body = webview.slice(start + 'search: function(keyword, opts) {'.length, end + endToken.length);
  const calls = [];
  const search = new Function('invoke', `return function(keyword, opts) {${body}};`)(
    (method, meta) => { calls.push({ method, meta }); return meta; }
  );
  assert.deepEqual(search('海贼', { sourceIds: ['s1'], page: 2 }), { keyword: '海贼', sourceIds: ['s1'], page: 2 });
  assert.deepEqual(search('src01', '海贼', 3), { keyword: '海贼', sourceIds: ['src01'], page: 3 });
  assert.deepEqual(search('src01', '海贼', { limit: 5 }), { keyword: '海贼', sourceIds: ['src01'], limit: 5 });
  assert.deepEqual(search('海贼', 2), { keyword: '海贼', page: 2 });
  assert.ok(calls.every((c) => c.method === 'source.search'));
}
{
  const guardSrc = readFile('pluginengine/src/main/ets/host/PluginCapabilityGuard.ts');
  const accessBridge = readFile('entry/src/main/ets/core/plugin/PluginSourceAccessBridge.ets');
  const searchCoordinator = readFile('entry/src/main/ets/core/book/SearchCoordinator.ts');
  const exploreCoordinator = readFile('entry/src/main/ets/core/book/ExploreCoordinator.ts');
  const appHost = readFile('entry/src/main/ets/core/plugin/AppPluginHost.ets');
  const pluginManager = readFile('entry/src/main/ets/pages/PluginManager.ets');
  const miniAppPage = readFile('entry/src/main/ets/pages/PluginMiniAppPage.ets');
  assert.ok(searchCoordinator.includes('getRelevanceFilteredCount'), 'SearchCoordinator must count relevance-filtered books');
  assert.ok(accessBridge.includes('getRelevanceFilteredCount()'), 'source.search must explain fully filtered results');
  assert.ok(exploreCoordinator.includes('exploreWithMeta') && exploreCoordinator.includes('pageInfo'),
    'ExploreCoordinator must keep plugin paging hints');
  assert.ok(accessBridge.includes('hasMore: PluginSourceAccessBridge.exploreHasMore('), 'source.explore must return hasMore');
  assert.ok(webview.includes("'ui.openPanel': 1") && webview.includes('openPanel: function(spec)'),
    'HTML panels must expose gesture-gated ui.openPanel');
  assert.ok(appHost.includes("url: 'pages/PluginMiniAppPage'") && appHost.includes('fn(spec) !== false'),
    'ui.openPanel must fall back to a full-page panel when nobody handles it');
  assert.ok(miniAppPage.includes('directInitialDataJson'), 'PluginMiniAppPage direct mode must accept initial data');
  assert.ok(pluginManager.includes('this.toolPanelNav.dispatchBack()') && pluginManager.includes('if (!this.pageVisible) return false;'),
    'PluginManager tool sheet must route back gestures into the panel and decline opens while hidden');
  assert.ok((guardSrc.match(/durationMs: Date\.now\(\) - startedAt/g) || []).length >= 3,
    'http.request / http.batch results must carry durationMs');
  assert.ok(dts.includes('durationMs?: number') && dts.includes('hasMore?: boolean') && dts.includes('openPanel(spec: QingyePanelOpenSpec): Promise<boolean>'),
    'qingye.d.ts must document durationMs / hasMore / panel openPanel');
}

// ==================== Issue 16：按主机节流 minIntervalMs 与 qingye.sleep ====================
{
  const throttleManifest = validatePluginManifest({
    format: 'qyplugin', formatVersion: 1, id: 'io.qingye.test.throttle', name: 'Throttle', version: '1.0.0',
    runtime: 'js', main: 'src/index.js', permissions: ['network'], domains: ['api.example.com', 'cdn.example.com']
  });
  const sentAt = [];
  const throttlePort = {
    isWebParseEnabled: () => true,
    pluginsRootDir: () => '/sandbox/plugins',
    resolveHostAddresses: async () => ['93.184.216.34'],
    base64Encode: () => '',
    httpRequest: async (_pid, req) => {
      sentAt.push({ url: req.url, at: Date.now() });
      return { status: 200, headers: {}, text: 'ok', finalUrl: req.url };
    }
  };
  const dispatcher = new PluginHostDispatcher(throttlePort, () => ({}), async () => {});
  const call = (method, meta) => dispatcher.dispatch(throttleManifest, '/sandbox/plugins', method, JSON.stringify(meta));

  // 参数校验
  assert.equal(normalizeHttpMinInterval(undefined, 'x'), 0);
  assert.equal(normalizeHttpMinInterval(250.7, 'x'), 250);
  for (const bad of [-1, 30001, 'abc', true, Infinity]) {
    assert.throws(() => normalizeHttpMinInterval(bad, 'http.request 的 minIntervalMs'), /0-30000/, String(bad));
  }
  assert.equal(normalizePluginSleepMs(0), 0);
  for (const bad of [undefined, -5, 10001, 'x', false]) {
    assert.throws(() => normalizePluginSleepMs(bad), /0-10000/, String(bad));
  }
  assert.throws(() => assertPluginCallPermitted(throttleManifest, 'http.request',
    { url: 'https://api.example.com/a', minIntervalMs: 60000 }, true), /minIntervalMs/);
  assert.throws(() => assertPluginCallPermitted(throttleManifest, 'http.batch',
    { requests: [{ url: 'https://api.example.com/a', minIntervalMs: -1 }] }, true), /requests\[0\] 的 minIntervalMs/);
  assert.throws(() => assertPluginCallPermitted(throttleManifest, 'env.sleep', { ms: 20000 }, true), /0-10000/);

  // 同一主机的请求按发出时刻至少隔 minIntervalMs；不同主机互不影响
  const INTERVAL = 80;
  const results = await Promise.all([
    call('http.request', { url: 'https://api.example.com/1', minIntervalMs: INTERVAL }),
    call('http.request', { url: 'https://api.example.com/2', minIntervalMs: INTERVAL }),
    call('http.request', { url: 'https://API.example.com/3', minIntervalMs: INTERVAL }),
    call('http.request', { url: 'https://cdn.example.com/x', minIntervalMs: INTERVAL })
  ]);
  const apiTimes = sentAt.filter((s) => /api\.example\.com/i.test(s.url)).map((s) => s.at);
  assert.equal(apiTimes.length, 3);
  for (let i = 1; i < apiTimes.length; i++) {
    assert.ok(apiTimes[i] - apiTimes[i - 1] >= INTERVAL - 5, `same-host requests must be spaced (${apiTimes[i] - apiTimes[i - 1]}ms)`);
  }
  const cdn = sentAt.find((s) => s.url.includes('cdn.example.com'));
  assert.ok(cdn.at - apiTimes[0] < INTERVAL, 'a different host is not held back');
  const metas = results.map((r) => JSON.parse(r.metaJson));
  assert.equal(metas[0].queuedMs, undefined, 'the first request does not queue');
  assert.ok(metas[2].queuedMs >= INTERVAL, 'queuedMs reports the throttle wait');

  // 不带间隔的请求不等，但会记为「上一个请求」
  sentAt.length = 0;
  await call('http.request', { url: 'https://cdn.example.com/free' });
  await call('http.request', { url: 'https://cdn.example.com/after', minIntervalMs: INTERVAL });
  assert.ok(sentAt[1].at - sentAt[0].at >= INTERVAL - 5, 'unthrottled requests still count as the previous request');

  // http.batch：批量级默认间隔，单项可覆盖为 0
  sentAt.length = 0;
  const batchRes = await call('http.batch', {
    concurrency: 4, minIntervalMs: INTERVAL,
    requests: [{ url: 'https://api.example.com/b1' }, { url: 'https://api.example.com/b2' }, { url: 'https://api.example.com/b3' }]
  });
  const bt = sentAt.map((s) => s.at);
  assert.ok(bt[1] - bt[0] >= INTERVAL - 5 && bt[2] - bt[1] >= INTERVAL - 5, 'batch items to one host go out one interval apart');
  const batchItems = JSON.parse(batchRes.metaJson);
  assert.ok(batchItems.every((it) => it.ok), 'throttled batch items succeed');
  assert.ok(batchItems[2].queuedMs > 0);

  // 排队过长直接报错，而不是卡住调用方
  const flood = [];
  for (let i = 0; i < 6; i++) {
    flood.push(call('http.request', { url: 'https://api.example.com/flood' + i, minIntervalMs: 30000 }).then(() => 'ok', (e) => e.message));
  }
  const floodOutcome = await Promise.race([
    Promise.all(flood.slice(5)),
    new Promise((resolve) => setTimeout(() => resolve(['timeout']), 1000))
  ]);
  assert.match(floodOutcome[0], /排队已超过 50 秒/, 'an over-long queue must fail fast');

  // qingye.sleep：宿主侧等待
  const t0 = Date.now();
  const sleepRes = await call('env.sleep', { ms: 60 });
  assert.equal(sleepRes.metaJson, 'true');
  assert.ok(Date.now() - t0 >= 55, 'env.sleep waits on the host');

  const qjsSrc = fs.readFileSync(path.join(projectRoot, 'pluginengine/src/main/cpp/qjs_guest.cpp'), 'utf8');
  const pySrc = fs.readFileSync(path.join(projectRoot, 'pluginengine/src/main/cpp/py_guest.cpp'), 'utf8');
  const webSrc = fs.readFileSync(path.join(projectRoot, 'entry/src/main/ets/components/plugin/PluginSandboxWebView.ets'), 'utf8');
  assert.ok(qjsSrc.includes("const sleep = (ms) => { call('env.sleep', { ms: Number(ms) }); };") && qjsSrc.includes('meta.minIntervalMs = options.minIntervalMs;'));
  assert.ok(pySrc.includes("_raw_call('env.sleep', {'ms': ms})") && pySrc.includes('"raw_call", "sleep", "env"') &&
    pySrc.includes("opts['minIntervalMs'] = opts.pop('min_interval_ms')"));
  assert.ok(webSrc.includes('sleep: function(ms) {') && webSrc.includes('meta.minIntervalMs = opts.minIntervalMs;'));
  const dts2 = fs.readFileSync(path.join(projectRoot, 'tools/plugin-sdk/types/qingye.d.ts'), 'utf8');
  assert.ok(dts2.includes('minIntervalMs?: number;') && dts2.includes('sleep(ms: number): void;') && dts2.includes('queuedMs?: number;'));
}

// ==================== Issue 9：运行时授权域名 network.requestDomain ====================
{
  // 规范化：完整网址取主机，保留端口；拒绝通配、IP、本机 / 局域网（无 network.lan 时）
  assert.equal(normalizeGrantableDomain('https://Mirror.Example.org/path?q=1', false), 'mirror.example.org');
  assert.equal(normalizeGrantableDomain('mirror.example.org:8443', false), 'mirror.example.org:8443');
  assert.equal(normalizeGrantableDomain(' mirror.example.org. ', false), 'mirror.example.org');
  for (const bad of ['', '*.example.org', '*', 'mirror', 'a b.com', 'evil.com/path', 'user@evil.com', '-bad.example.org',
    '93.184.216.34', 'localhost', '192.168.1.10', 'nas.local', 'mirror.example.org:99999']) {
    assert.throws(() => normalizeGrantableDomain(bad, false), /./, `must reject ${JSON.stringify(bad)}`);
  }
  assert.equal(normalizeGrantableDomain('192.168.1.10:8080', true), '192.168.1.10:8080', 'network.lan may grant LAN hosts');

  const grantManifest = validatePluginManifest({
    format: 'qyplugin', formatVersion: 1, id: 'io.qingye.test.mirror', name: 'Mirror', version: '1.0.0',
    runtime: 'js', main: 'src/index.js', permissions: ['network'], domains: ['api.example.com', '*.cdn.example.com']
  });
  const grants = new Map();
  const confirmCalls = [];
  let confirmAnswer = false;
  const requested = [];
  const grantPort = {
    isWebParseEnabled: () => false,   // 只声明精确域名：运行时授权不触发在线内容须知
    pluginsRootDir: () => '/sandbox/plugins',
    resolveHostAddresses: async () => ['93.184.216.34'],
    getPluginDomainGrants: (pid) => (grants.get(pid) || []).slice(),
    setPluginDomainGrants: async (pid, hosts) => { grants.set(pid, hosts.slice()); },
    confirmPluginDomainGrant: async (spec) => { confirmCalls.push(spec); return confirmAnswer; },
    httpRequest: async (_pid, req) => {
      requested.push(req.url);
      return { status: 200, headers: {}, text: 'ok', finalUrl: req.url };
    }
  };
  const d = new PluginHostDispatcher(grantPort, () => ({}), async () => {});
  const fg = { interactive: true };
  const call = (method, meta, opts = fg) => d.dispatch(grantManifest, '/sandbox/plugins/io.qingye.test.mirror', method, JSON.stringify(meta), undefined, opts);

  await assert.rejects(call('http.request', { url: 'https://mirror.example.org/a' }), /domains 白名单/);
  await assert.rejects(call('network.requestDomain', { host: 'mirror.example.org' }, { interactive: false }), /前台交互/);
  assert.throws(() => assertPluginCallPermitted(validatePluginManifest({
    format: 'qyplugin', formatVersion: 1, id: 'io.qingye.test.nonet', name: 'NoNet', version: '1.0.0', runtime: 'js', main: 'src/index.js'
  }), 'network.requestDomain', { host: 'mirror.example.org' }, true, fg), /network/);

  // 用户拒绝：不授权
  confirmAnswer = false;
  assert.equal(JSON.parse((await call('network.requestDomain', { host: 'mirror.example.org', reason: '你填写的\n镜像站' })).metaJson), false);
  assert.equal(confirmCalls.length, 1);
  assert.equal(confirmCalls[0].host, 'mirror.example.org');
  assert.equal(confirmCalls[0].pluginName, 'Mirror');
  assert.ok(!confirmCalls[0].reason.includes('\n'), 'reason is sanitized for the dialog');
  await assert.rejects(call('http.request', { url: 'https://mirror.example.org/a' }), /domains 白名单/);

  // 用户同意：加入白名单，请求放行；再次请求不再弹窗
  confirmAnswer = true;
  assert.equal(JSON.parse((await call('network.requestDomain', { host: 'https://mirror.example.org/x' })).metaJson), true);
  assert.deepEqual(grants.get('io.qingye.test.mirror'), ['mirror.example.org']);
  await call('http.request', { url: 'https://mirror.example.org/a' });
  assert.equal(requested.at(-1), 'https://mirror.example.org/a');
  await call('network.requestDomain', { host: 'mirror.example.org' });
  await call('network.requestDomain', { host: 'api.example.com' });
  await call('network.requestDomain', { host: 'img.cdn.example.com' });
  assert.equal(confirmCalls.length, 2, 'already-allowed hosts (granted, declared or wildcard-declared) need no dialog');
  // 授权是精确主机：子域名不算；不带端口的授权与清单 domains 一样不限端口
  await assert.rejects(call('http.request', { url: 'https://sub.mirror.example.org/a' }), /domains 白名单/);
  await call('http.request', { url: 'https://mirror.example.org:8443/a' });

  assert.deepEqual(JSON.parse((await call('network.grantedDomains', {})).metaJson), ['mirror.example.org']);
  assert.equal(JSON.parse((await call('network.revokeDomain', { host: 'mirror.example.org' })).metaJson), true);
  assert.equal(JSON.parse((await call('network.revokeDomain', { host: 'mirror.example.org' })).metaJson), false);
  await assert.rejects(call('http.request', { url: 'https://mirror.example.org/a' }), /domains 白名单/, 'revoked hosts are blocked again');

  // 上限
  grants.set('io.qingye.test.mirror', Array.from({ length: MAX_PLUGIN_DOMAIN_GRANTS }, (_, i) => `m${i}.example.net`));
  await assert.rejects(call('network.requestDomain', { host: 'one-more.example.net' }), /上限 32/);
  grants.set('io.qingye.test.mirror', []);

  const guardSrc2 = fs.readFileSync(path.join(projectRoot, 'pluginengine/src/main/ets/host/PluginCapabilityGuard.ts'), 'utf8');
  assert.ok(guardSrc2.includes('const manifest = this.effectiveManifest(declaredManifest);'),
    'every host call must see the effective (declared + granted) allowlist');
  const registrySrc = fs.readFileSync(path.join(projectRoot, 'pluginengine/src/main/ets/registry/PluginRegistry.ts'), 'utf8');
  assert.ok(registrySrc.includes('await port.setPluginDomainGrants(pluginId, [])'), 'uninstall clears domain grants');
  const hostSrc = fs.readFileSync(path.join(projectRoot, 'entry/src/main/ets/core/plugin/AppPluginHost.ets'), 'utf8');
  assert.ok(hostSrc.includes('async confirmPluginDomainGrant(spec: PluginDomainGrantRequest)') &&
    hostSrc.includes('PluginDomainGrants.effectiveDomains(rec.manifest)'));
  const catalogSrc = fs.readFileSync(path.join(projectRoot, 'entry/src/main/ets/core/plugin/PluginCatalogBridge.ets'), 'utf8');
  assert.ok(catalogSrc.includes('manifestWithDomains(conn.plugin.manifest, PluginDomainGrants.list(conn.plugin.manifest.id))'));
  const settingsSrc = fs.readFileSync(path.join(projectRoot, 'entry/src/main/ets/pages/PluginSettings.ets'), 'utf8');
  assert.ok(settingsSrc.includes('PluginDomainGrants.revoke(this.pluginId, host)'), 'plugin settings lets the user revoke grants');
  const webSrc2 = fs.readFileSync(path.join(projectRoot, 'entry/src/main/ets/components/plugin/PluginSandboxWebView.ets'), 'utf8');
  assert.ok(webSrc2.includes("if (!takeGesture('network.requestDomain')) {"), 'panel requestDomain is gesture-gated');
  assert.equal((webSrc2.match(/'network\.requestDomain': 1/g) || []).length, 2, 'requestDomain is in both gesture tables');
  const qjsSrc2 = fs.readFileSync(path.join(projectRoot, 'pluginengine/src/main/cpp/qjs_guest.cpp'), 'utf8');
  const pySrc2 = fs.readFileSync(path.join(projectRoot, 'pluginengine/src/main/cpp/py_guest.cpp'), 'utf8');
  assert.ok(qjsSrc2.includes("call('network.requestDomain', meta)") && pySrc2.includes('"network", "parser"'));
}

// ==================== Issue 17：网络轨迹（重定向逐跳、响应头、宿主代发请求） ====================
{
  // 脱敏：凭据类参数去值，普通参数（搜索词）保留；去掉内嵌账号与片段
  assert.equal(sanitizeUrlForTrace('https://user:pw@api.example.com/s?q=%E6%96%97&token=abc&page=2#frag'),
    'https://api.example.com/s?q=%E6%96%97&token=[REDACTED]&page=2');
  assert.equal(sanitizeUrlForTrace('https://a.example.com/?Sign=1&access_token=x&key=word'),
    'https://a.example.com/?Sign=[REDACTED]&access_token=[REDACTED]&key=[REDACTED]');
  // 名字按子串认：各种写法的 token / 签名 / 会话都遮住；普通参数保留；路径里的 ;jsessionid= 与 ; 分隔也认
  assert.equal(sanitizeUrlForTrace('https://a.example.com/p;jsessionid=abc?auth_token=1&authToken=2&oauth_token=3' +
    '&api-key=4&X-Amz-Signature=5&X-Amz-Credential=6&PHPSESSID=7&uid=8&q=hello&wd=%E4%B9%A6;token=9'),
    'https://a.example.com/p;jsessionid=[REDACTED]?auth_token=[REDACTED]&authToken=[REDACTED]&oauth_token=[REDACTED]' +
    '&api-key=[REDACTED]&X-Amz-Signature=[REDACTED]&X-Amz-Credential=[REDACTED]&PHPSESSID=[REDACTED]&uid=[REDACTED]&q=hello&wd=%E4%B9%A6;token=[REDACTED]');
  const hdr2 = sanitizeHeadersForTrace({
    'x-access-key': 'k', 'Authentication-Info': 'nextnonce=1', 'Refresh': '0; url=https://c.example.com/?token=z&q=1',
    'Link': '<https://c.example.com/next?sig=1>; rel="next"', 'Content-Location': 'https://c.example.com/a?session=s'
  });
  assert.equal(hdr2['x-access-key'], '[REDACTED]');
  assert.equal(hdr2['Authentication-Info'], '[REDACTED]');
  assert.equal(hdr2['Refresh'], '0; url=https://c.example.com/?token=[REDACTED]&q=1');
  assert.equal(hdr2['Link'], '<https://c.example.com/next?sig=[REDACTED]>; rel="next"');
  assert.equal(hdr2['Content-Location'], 'https://c.example.com/a?session=[REDACTED]');
  assert.ok(sanitizeUrlForTrace(`https://a.example.com/?q=${'x'.repeat(3000)}`).length <= 1025);
  const hdr = sanitizeHeadersForTrace({
    'Content-Type': 'text/html', 'Set-Cookie': 'sid=abc; Path=/, theme=dark; Path=/',
    'Authorization': 'Bearer x', 'Location': 'https://b.example.com/x?token=t&q=1', 'X-Long': 'v'.repeat(600)
  });
  assert.equal(hdr['Content-Type'], 'text/html');
  assert.equal(hdr['Set-Cookie'], 'sid=[REDACTED], theme=[REDACTED]');
  assert.equal(hdr['Authorization'], '[REDACTED]');
  assert.equal(hdr['Location'], 'https://b.example.com/x?token=[REDACTED]&q=1');
  assert.ok(hdr['X-Long'].length <= 257);

  const traceManifest = validatePluginManifest({
    format: 'qyplugin', formatVersion: 1, id: 'io.qingye.test.trace', name: 'Trace', version: '1.0.0',
    runtime: 'js', main: 'src/index.js', permissions: ['network'], domains: ['a.example.com', 'b.example.com']
  });
  const routes = {
    'https://a.example.com/start': { status: 302, headers: { Location: '/next?token=t1', 'Set-Cookie': 'k=v' } },
    'https://a.example.com/next?token=t1': { status: 301, headers: { location: 'https://b.example.com/final' } },
    'https://b.example.com/final': { status: 200, headers: { 'content-type': 'application/json' } },
    'https://a.example.com/escape': { status: 302, headers: { Location: 'https://evil.example.net/x' } }
  };
  const tracePort = {
    isWebParseEnabled: () => false,
    pluginsRootDir: () => '/sandbox/plugins',
    resolveHostAddresses: async () => ['93.184.216.34'],
    httpRequest: async (_pid, req) => {
      const route = routes[req.url];
      if (!route) throw new Error('connect ECONNREFUSED');
      return { status: route.status, headers: route.headers, text: '', finalUrl: req.url };
    }
  };
  const td = new PluginHostDispatcher(tracePort, () => ({}), async () => {});
  const tcall = (meta) => td.dispatch(traceManifest, '/sandbox/plugins/io.qingye.test.trace', 'http.request', JSON.stringify(meta), undefined, { interactive: true });
  await tcall({ url: 'https://a.example.com/start' });
  let traces = td.getNetworkTraces('io.qingye.test.trace');
  assert.equal(traces.length, 3, 'one trace per redirect hop');
  assert.equal(traces[0].hop, undefined);
  assert.equal(traces[0].location, 'https://a.example.com/next?token=[REDACTED]');
  assert.equal(traces[0].responseHeaders['Set-Cookie'], 'k=[REDACTED]');
  assert.equal(traces[1].hop, 1);
  assert.equal(traces[1].url, 'https://a.example.com/next?token=[REDACTED]');
  assert.equal(traces[2].hop, 2);
  assert.equal(traces[2].status, 200);
  assert.equal(traces[2].responseHeaders['content-type'], 'application/json');

  await assert.rejects(tcall({ url: 'https://a.example.com/escape' }), /白名单/);
  traces = td.getNetworkTraces('io.qingye.test.trace');
  assert.equal(traces.at(-1).url, 'https://evil.example.net/x');
  assert.equal(traces.at(-1).hop, 1);
  assert.match(traces.at(-1).error, /白名单/, 'the blocked redirect hop is visible in the trace');

  await assert.rejects(tcall({ url: 'https://a.example.com/down' }), /ECONNREFUSED/);
  assert.match(td.getNetworkTraces('io.qingye.test.trace').at(-1).error, /ECONNREFUSED/);

  // 宿主代发：统一脱敏、标来源
  td.recordHostTraces('io.qingye.test.trace', [{
    timestamp: 1, method: 'GET', url: 'https://book.example.org/search?wd=斗破&sign=zzz', status: 200, durationMs: 12,
    via: 'source.search', note: '某书源', transport: 'HTTP', finalUrl: 'https://m.book.example.org/s?wd=斗破',
    responseHeaders: { 'Set-Cookie': 'PHPSESSID=1', 'Content-Type': 'text/html' }
  }, {
    timestamp: 2, method: 'GET', url: 'https://book.example.org/s2', status: 0, durationMs: 5000, via: 'source.search', transport: 'WebView', error: '超时'
  }]);
  traces = td.getNetworkTraces('io.qingye.test.trace');
  const hostTrace = traces.at(-2);
  assert.equal(hostTrace.via, 'source.search');
  assert.equal(hostTrace.url, 'https://book.example.org/search?wd=斗破&sign=[REDACTED]');
  assert.equal(hostTrace.finalUrl, 'https://m.book.example.org/s?wd=斗破');
  assert.equal(hostTrace.responseHeaders['Set-Cookie'], 'PHPSESSID=[REDACTED]');
  assert.equal(traces.at(-1).transport, 'WebView');
  assert.equal(traces.at(-1).error, '超时');

  const bridgeSrc = fs.readFileSync(path.join(projectRoot, 'entry/src/main/ets/core/plugin/PluginSourceAccessBridge.ets'), 'utf8');
  assert.ok(bridgeSrc.includes('debugContext: debug') &&
    bridgeSrc.includes("recordEngineTraces(context, pluginId, 'source.search', debug, targets, true)") &&
    bridgeSrc.includes("recordEngineTraces(context, pluginId, 'source.explore', debug, [source], false)"),
    'source.search / source.explore hand engine requests to the plugin trace');
  assert.ok(bridgeSrc.includes('sources = await db.getBookSourceSummaries();') &&
    !/recordEngineTraces[\s\S]{0,1200}enabledSources\(context\)/.test(bridgeSrc),
    'naming traces must not load every book source with parsed rules');
  assert.ok(bridgeSrc.includes('if (requests.length >= MAX_ENGINE_TRACES_PER_CALL) break;') &&
    bridgeSrc.includes('startedAts.push(step.startedAt'), 'engine traces are capped per call and use their own step time');

  // 复查修正：后台 openPanel 不推页且不套娃；plugin.call 的 interactive 由面板决定；授权域名覆盖安装包与视频刷新
  const hostSrc4 = fs.readFileSync(path.join(projectRoot, 'entry/src/main/ets/core/plugin/AppPluginHost.ets'), 'utf8');
  assert.ok(hostSrc4.includes('if (spec.background === true) {') && hostSrc4.includes('AppPluginHost.panelOpening.has(spec.pluginId)'));
  const guardSrc4 = fs.readFileSync(path.join(projectRoot, 'pluginengine/src/main/ets/host/PluginCapabilityGuard.ts'), 'utf8');
  assert.ok(guardSrc4.includes("spec.background = options !== undefined && options.interactive === false"));
  assert.ok(/fetchProtectedBinaryForPlugin\([\s\S]{0,300}const manifest = this\.effectiveManifest\(declaredManifest\);/.test(guardSrc4),
    'package downloads honor runtime domain grants');
  const registrySrc4 = fs.readFileSync(path.join(projectRoot, 'pluginengine/src/main/ets/registry/PluginRegistry.ts'), 'utf8');
  assert.ok(registrySrc4.includes("const interactive = parsed['interactive'] !== false;"));
  const videoSrc4 = fs.readFileSync(path.join(projectRoot, 'entry/src/main/ets/core/plugin/PluginVideoBridge.ets'), 'utf8');
  assert.ok(videoSrc4.includes('manifestWithDomains(rec.manifest, PluginDomainGrants.list(pluginId))'), 'video refresh honors runtime domain grants');
  const bookSourceSrc4 = fs.readFileSync(path.join(projectRoot, 'entry/src/main/ets/pages/BookSource.ets'), 'utf8');
  assert.ok(bookSourceSrc4.includes('if (enabled && !PluginContentSourceBridge.discoverAllowed(source)) continue;'),
    'batch "enable discover" must not put hasExplore:false plugin sources into the discover page');
  assert.ok(bridgeSrc.includes("via: 'source.cover'"), 'failed cover proxies are traced');
  assert.match(bridgeSrc, /logSummary\(pluginId,\s+`source\.search「/, 'source.search logs a summary line');
  const debugSrc = fs.readFileSync(path.join(projectRoot, 'entry/src/main/ets/pages/PluginDebug.ets'), 'utf8');
  assert.ok(debugSrc.includes('this.traceHeaderText(t)') && debugSrc.includes('lines.push(`    < ${key}: ${t.responseHeaders[key]}`)'),
    'debug console shows and exports response headers');
  assert.ok(!/join\('\r?\n/.test(debugSrc) && !/split\('\r?\n/.test(debugSrc), 'no raw newlines inside string literals');
}

// ==================== Issue 15：ui.loginWeb 取回点名的 Cookie / 存储值 ====================
{
  const loginManifest = validatePluginManifest({
    format: 'qyplugin', formatVersion: 1, id: 'io.qingye.test.login', name: 'Login', version: '1.0.0',
    runtime: 'js', main: 'src/index.js', permissions: ['network', 'webview.verify'],
    domains: ['passport.example.com', 'api.example.com']
  });
  // 参数校验
  assert.throws(() => normalizeLoginWebRequest(loginManifest, { url: 'https://passport.example.com/login' }), /cookieNames 或 storageKeys/);
  assert.throws(() => normalizeLoginWebRequest(loginManifest, { url: 'https://evil.example.net/', cookieNames: ['a'] }), /白名单/);
  assert.throws(() => normalizeLoginWebRequest(loginManifest, { url: 'https://passport.example.com/', cookieUrl: 'https://evil.example.net/', cookieNames: ['a'] }), /白名单/);
  assert.throws(() => normalizeLoginWebRequest(loginManifest, { url: 'https://passport.example.com/', cookieNames: ['a b'] }), /无效名称/);
  assert.throws(() => normalizeLoginWebRequest(loginManifest, { url: 'https://passport.example.com/', cookieNames: Array.from({ length: 21 }, (_, i) => `c${i}`) }), /最多 20/);
  assert.throws(() => normalizeLoginWebRequest(loginManifest, { url: 'https://passport.example.com/', storageKeys: ['k'], callbackUrlPrefix: 'javascript:alert(1)' }), /callbackUrlPrefix/);
  const norm = normalizeLoginWebRequest(loginManifest, { url: 'https://passport.example.com/login', cookieNames: 'SESSDATA', storageKeys: ['token', 'token'] });
  assert.deepEqual(JSON.parse(JSON.stringify(norm)), {
    url: 'https://passport.example.com/login', cookieUrl: 'https://passport.example.com/login',
    cookieNames: ['SESSDATA'], storageKeys: ['token'], callbackUrlPrefix: ''
  });
  assert.throws(() => assertPluginCallPermitted(validatePluginManifest({
    format: 'qyplugin', formatVersion: 1, id: 'io.qingye.test.nologin', name: 'N', version: '1.0.0', runtime: 'js', main: 'src/index.js',
    permissions: ['network'], domains: ['passport.example.com']
  }), 'ui.loginWeb', { url: 'https://passport.example.com/', cookieNames: ['a'] }, true, { interactive: true }), /webview\.verify/);
  assert.throws(() => assertPluginCallPermitted(loginManifest, 'ui.loginWeb',
    { url: 'https://passport.example.com/', cookieNames: ['a'] }, true, { interactive: false }), /前台交互/);

  let hostResult = null;
  const specs = [];
  const loginPort = {
    isWebParseEnabled: () => true,
    pluginsRootDir: () => '/sandbox/plugins',
    openVerifyWeb: async () => '',
    openLoginWeb: async (_pid, spec) => { specs.push(spec); return hostResult; }
  };
  const ld = new PluginHostDispatcher(loginPort, () => ({}), async () => {});
  const lcall = (meta) => ld.dispatch(loginManifest, '/sandbox/plugins/io.qingye.test.login', 'ui.loginWeb', JSON.stringify(meta), undefined, { interactive: true });

  // 宿主多给的 Cookie / 存储值一律丢掉，只留点名的
  hostResult = {
    completed: true, finalUrl: 'https://passport.example.com/home',
    cookies: { SESSDATA: 's1', other_session: 'x', bili_jct: 'csrf' },
    storage: { access_token: 'tok', unrelated: 'y' }, storageUrl: 'https://passport.example.com/home'
  };
  let out = JSON.parse((await lcall({ url: 'https://passport.example.com/login', title: '登录\n某站', cookieNames: ['SESSDATA', 'missing'], storageKeys: ['access_token'] })).metaJson);
  assert.deepEqual(out, { completed: true, cookies: { SESSDATA: 's1' }, storage: { access_token: 'tok' }, url: 'https://passport.example.com/home',
    cookieNamesSeen: ['SESSDATA', 'other_session', 'bili_jct'] }, '没点名的只给名字，不给值');
  assert.equal(specs[0].title, '登录 某站');
  assert.equal(specs[0].pluginName, 'Login');
  assert.deepEqual(JSON.parse(JSON.stringify(specs[0].cookieNames)), ['SESSDATA', 'missing']);
  const loginLog = ld.getLogs('io.qingye.test.login').at(-1).message;
  assert.equal(loginLog, 'ui.loginWeb 完成：取回 Cookie SESSDATA；存储 access_token', 'log names, never values');

  // 结束页跑出白名单：存储值不给、url 不给；Cookie 仍按 cookieUrl（白名单内）给
  hostResult = {
    completed: true, finalUrl: 'https://evil.example.net/', cookies: { SESSDATA: 's2' },
    storage: { access_token: 'leak' }, storageUrl: 'https://evil.example.net/'
  };
  out = JSON.parse((await lcall({ url: 'https://passport.example.com/login', cookieNames: ['SESSDATA'], storageKeys: ['access_token'] })).metaJson);
  assert.deepEqual(out, { completed: true, cookies: { SESSDATA: 's2' }, storage: {}, cookieNamesSeen: ['SESSDATA'] });
  assert.equal(specs.at(-1).title, '登录 · Login', 'host-composed default title');

  // 用户关窗口：completed false，带上错误与已有 Cookie；超长值截断
  hostResult = { completed: false, finalUrl: '', cookies: { SESSDATA: 'v'.repeat(9000) }, storage: {}, storageUrl: '', error: '网页操作已取消' };
  out = JSON.parse((await lcall({ url: 'https://passport.example.com/login', cookieNames: ['SESSDATA'], cookieUrl: 'https://api.example.com/' })).metaJson);
  assert.equal(out.completed, false);
  assert.equal(out.error, '网页操作已取消');
  assert.equal(out.cookies.SESSDATA.length, 8192);
  assert.equal(specs.at(-1).cookieUrl, 'https://api.example.com/');

  const verifySrc = fs.readFileSync(path.join(projectRoot, 'entry/src/main/ets/pages/VerifyWeb.ets'), 'utf8');
  assert.ok(verifySrc.includes('await this.captureLoginStorage();') && !verifySrc.includes('this.captureLoginStorage().finally('),
    'storage is read only when the user taps 完成, never on a (possibly site-triggered) callback redirect');
  assert.ok(verifySrc.includes("AppStorage.setOrCreate('pendingPluginLoginStorageKeys', '');"), 'login keys are one-shot');
  const hostSrc3 = fs.readFileSync(path.join(projectRoot, 'entry/src/main/ets/core/plugin/AppPluginHost.ets'), 'utf8');
  assert.ok(hostSrc3.includes('async openLoginWeb(pluginId: string, spec: PluginLoginWebSpec)') &&
    hostSrc3.includes('const changed = imported.get(cookieTarget);'), 'loginWeb returns only cookies changed in its window');
  const webSrc3 = fs.readFileSync(path.join(projectRoot, 'entry/src/main/ets/components/plugin/PluginSandboxWebView.ets'), 'utf8');
  assert.ok(webSrc3.includes("if (!takeGesture('ui.loginWeb')) {"));
  assert.equal((webSrc3.match(/'ui\.loginWeb': 1/g) || []).length, 2);
  const qjsSrc3 = fs.readFileSync(path.join(projectRoot, 'pluginengine/src/main/cpp/qjs_guest.cpp'), 'utf8');
  const pySrc3 = fs.readFileSync(path.join(projectRoot, 'pluginengine/src/main/cpp/py_guest.cpp'), 'utf8');
  assert.ok(qjsSrc3.includes("loginWeb: (spec) => call('ui.loginWeb', spec || {})") && pySrc3.includes("return _raw_call('ui.loginWeb', meta)"));
}

console.log('plugin-api-batches-check passed');
