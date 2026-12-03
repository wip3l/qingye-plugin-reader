#!/usr/bin/env node
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import zlib from 'node:zlib';
import { stripTypeScriptTypes } from 'node:module';
import { projectRoot, readEtsModule } from './lib/ets-module-staging.mjs';
import { packPluginDirectory } from '../tools/plugin-sdk/cli/qyplugin.mjs';
import { normalizeBookSourceJsonText } from '../tools/plugin-sdk/examples/online-booksource/src/normalizer.js';
import { SETTINGS_SEARCH_ENTRIES, searchSettings } from '../entry/src/main/ets/utils/SettingsSearchIndex.ts';

const compile = (src) =>
  stripTypeScriptTypes(
    src.replace(/^import\s+[\s\S]*?from\s+['"][^'"]+['"];?\r?\n/gm, '').replace(/^export /gm, ''),
    { mode: 'strip' }
  );

// 1. Load pluginengine modules + WebParseSettingsStore.computeEffectiveStates into isolated VM
const webParseStoreSrc = fs.readFileSync(
  path.join(projectRoot, 'entry/src/main/ets/utils/WebParseSettingsStore.ets'),
  'utf8'
);

const ctx = vm.createContext({
  console,
  AppStorage: {
    _map: new Map(),
    get(k) { return this._map.get(k); },
    setOrCreate(k, v) { this._map.set(k, v); }
  }
});

vm.runInContext(
  compile(readEtsModule('spec/PluginManifest.ts')) +
    '\n' +
    compile(readEtsModule('package/ZipArchivePrecheck.ts')) +
    '\n' +
    compile(readEtsModule('host/PluginHostPort.ts')) +
    '\n' +
    compile(readEtsModule('package/PluginSignature.ts')) +
    '\n' +
    compile(readEtsModule('package/PluginTrustPolicy.ts')) +
    '\n' +
    compile(readEtsModule('package/PluginPackageInstaller.ts')) +
    '\n' +
    compile(readEtsModule('host/PluginCapabilityGuard.ts')) +
    '\n' +
    compile(readEtsModule('runtime/PluginSessionPool.ts')) +
    '\n' +
    compile(readEtsModule('registry/PluginRegistry.ts')) +
    '\n' +
    compile(webParseStoreSrc) +
    '\nglobalThis.api = { validatePluginManifest, inspectPluginZipBytes, PluginEngineHost, PluginRegistry, WebParseSettingsStore, assertPluginCallPermitted, PluginHostDispatcher };',
  ctx
);

const {
  validatePluginManifest,
  inspectPluginZipBytes,
  PluginEngineHost,
  PluginRegistry,
  WebParseSettingsStore,
  assertPluginCallPermitted,
  PluginHostDispatcher
} = ctx.api;

// 2. Verify prebuilt dist/io.qingye.booksource.qyplugin archive integrity
const distPkgPath = path.join(projectRoot, 'tools/plugin-sdk/examples/dist/io.qingye.booksource.qyplugin');
assert.ok(fs.existsSync(distPkgPath), 'Missing prebuilt dist/io.qingye.booksource.qyplugin');
const distEntries = inspectPluginZipBytes(new Uint8Array(fs.readFileSync(distPkgPath)));
assert.ok(distEntries.some((e) => e.path === 'manifest.json'));
assert.ok(distEntries.some((e) => e.path === 'src/index.js'));
assert.ok(distEntries.some((e) => e.path === 'src/normalizer.js'));
assert.ok(distEntries.some((e) => e.path === 'assets/dashboard.html'));

// 3. Verify normalizer ES module (UTF-8 BOM, Markdown code fence, URL whitespace cleanup)
{
  const fenced = '\uFEFF```json\n[\n  { "bookSourceUrl": "  https://example.org  ", "bookSourceName": " 示例源 " }\n]\n```';
  const cleaned = normalizeBookSourceJsonText(fenced, { stripCodeFences: true, trimUrlFields: true });
  assert.equal(cleaned.itemCount, 1);
  const arr = JSON.parse(cleaned.text);
  assert.equal(arr[0].bookSourceUrl, 'https://example.org');
  assert.equal(arr[0].bookSourceName, '示例源');

  const wrapped = '{"value":[{"baseUrl":" https://native.example.org/ ","name":" 原生源 "}]}';
  const cleanedWrapped = normalizeBookSourceJsonText(wrapped, { stripCodeFences: true, trimUrlFields: true });
  assert.equal(cleanedWrapped.itemCount, 1);
  assert.equal(JSON.parse(cleanedWrapped.text).value[0].baseUrl, 'https://native.example.org/');
}

// 4. Verify PluginRegistry + WebParseSettingsStore dual-layer state lifecycle
function extractPureZip(zipBuf, destDir) {
  let eocdPos = -1;
  for (let i = zipBuf.length - 22; i >= 0; i--) {
    if (zipBuf.readUInt32LE(i) === 0x06054b50) {
      eocdPos = i;
      break;
    }
  }
  const total = zipBuf.readUInt16LE(eocdPos + 10);
  let cdOffset = zipBuf.readUInt32LE(eocdPos + 16);
  for (let idx = 0; idx < total; idx++) {
    const method = zipBuf.readUInt16LE(cdOffset + 10);
    const compSize = zipBuf.readUInt32LE(cdOffset + 20);
    const nameLen = zipBuf.readUInt16LE(cdOffset + 28);
    const extraLen = zipBuf.readUInt16LE(cdOffset + 30);
    const commentLen = zipBuf.readUInt16LE(cdOffset + 32);
    const lfhOffset = zipBuf.readUInt32LE(cdOffset + 42);
    const name = zipBuf.subarray(cdOffset + 46, cdOffset + 46 + nameLen).toString('utf8');
    cdOffset += 46 + nameLen + extraLen + commentLen;
    if (name.endsWith('/')) continue;
    const lfhNameLen = zipBuf.readUInt16LE(lfhOffset + 26);
    const lfhExtraLen = zipBuf.readUInt16LE(lfhOffset + 28);
    const dataStart = lfhOffset + 30 + lfhNameLen + lfhExtraLen;
    const compData = zipBuf.subarray(dataStart, dataStart + compSize);
    const raw = method === 0 ? compData : zlib.inflateRawSync(compData);
    const outFile = path.join(destDir, name);
    fs.mkdirSync(path.dirname(outFile), { recursive: true });
    fs.writeFileSync(outFile, raw);
  }
}

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'qyplugin-online-test-'));
try {
  const pluginsRoot = path.join(tmpRoot, 'plugins').replaceAll('\\', '/');
  const tempRoot = path.join(tmpRoot, 'temp').replaceAll('\\', '/');
  fs.mkdirSync(pluginsRoot, { recursive: true });
  fs.mkdirSync(tempRoot, { recursive: true });

  let persistedRegistry = '';
  let lastOpenedRoute = '';
  let lastSearchKeyword = '';

  const mockPort = {
    pluginsRootDir: () => pluginsRoot,
    tempRootDir: () => tempRoot,
    platformName: () => 'node',
    isDarkMode: () => false,
    isWebParseEnabled: () => WebParseSettingsStore.isNoticeAccepted(),
    readFileBytes: async (p) => new Uint8Array(fs.readFileSync(p)),
    readFileText: async (p) => fs.readFileSync(p, 'utf8'),
    writeFileBytes: async (p, d) => {
      fs.mkdirSync(path.dirname(p), { recursive: true });
      fs.writeFileSync(p, Buffer.from(d));
    },
    writeFileText: async (p, t) => {
      fs.mkdirSync(path.dirname(p), { recursive: true });
      fs.writeFileSync(p, t, 'utf8');
    },
    listDir: async (p) => fs.readdirSync(p),
    exists: async (p) => fs.existsSync(p),
    mkdirs: async (p) => fs.mkdirSync(p, { recursive: true }),
    removePath: async (p) => fs.rmSync(p, { recursive: true, force: true }),
    renamePath: async (a, b) => fs.renameSync(a, b),
    extractZip: async (z, d) => extractPureZip(fs.readFileSync(z), d),
    sha256Hex: async (d) => crypto.createHash('sha256').update(d).digest('hex'),
    loadRegistryJson: async () => persistedRegistry,
    saveRegistryJson: async (j) => { persistedRegistry = j; },
    loadPluginKvJson: async () => '',
    savePluginKvJson: async () => {},
    getSecret: async () => '',
    setSecret: async () => {},
    clearPluginSecrets: async () => {},
    syncShadowBookSource: async () => {},
    removeShadowBookSource: async () => {},
    getSourceSummary: async () => ({
      totalSources: 12,
      enabledSources: 10,
      nativeSources: 8,
      compatSources: 3,
      pluginSources: 1,
      groupCount: 2,
      onlineBooks: 5
    }),
    openSourceRoute: async (target) => {
      lastOpenedRoute = target;
      return true;
    },
    openGlobalSearch: async (keyword) => {
      lastSearchKeyword = keyword;
      return true;
    }
  };

  PluginRegistry.resetForTests();
  PluginEngineHost.install(mockPort);
  const reg = PluginRegistry.getInstance();
  reg.subscribe(() => {
    WebParseSettingsStore.syncFromPlugins();
  });
  await reg.ensureInitialized();

  // Bare install: 100% pure local reader
  let state = WebParseSettingsStore.syncFromPlugins();
  assert.equal(state.webParseEnabled, false);
  assert.equal(state.sourceManagerEnabled, false);
  assert.equal(state.noticePending, false);

  // Pack & install io.qingye.booksource
  const packedZip = path.join(tmpRoot, 'booksource.qyplugin').replaceAll('\\', '/');
  packPluginDirectory(path.join(projectRoot, 'tools/plugin-sdk/examples/online-booksource'), packedZip);
  const preview = await reg.prepareInstall(packedZip);
  assert.equal(preview.requiresWebParse, true);
  assert.ok(preview.contributionLabels.some((l) => l.includes('书源管理与在线阅读')));

  // Before notice accepted -> noticePending = true, capabilities still gated
  await reg.commitInstall(preview);
  assert.equal(WebParseSettingsStore.enabled(), false);
  assert.equal(WebParseSettingsStore.sourceManagerEnabled(), false);
  assert.equal(ctx.AppStorage.get('webParseNoticePending'), true);

  // Simulate accepting notice -> both webParseEnabled and sourceManagerEnabled turn true!
  WebParseSettingsStore.noticeAcceptedCached = true;
  state = WebParseSettingsStore.syncFromPlugins();
  assert.equal(state.webParseEnabled, true);
  assert.equal(state.sourceManagerEnabled, true);
  assert.equal(state.noticePending, false);
  assert.equal(reg.getSourceManagers().length, 1);

  // Verify single-site contentSource alone sets webParseEnabled=true, sourceManagerEnabled=false
  const contentOnlyState = WebParseSettingsStore.computeEffectiveStates(true, false, true);
  assert.equal(contentOnlyState.webParseEnabled, true);
  assert.equal(contentOnlyState.sourceManagerEnabled, false);

  // Verify capability guard & host dispatcher for source.getSummary / source.openRoute
  const unprivileged = validatePluginManifest({
    format: 'qyplugin',
    formatVersion: 1,
    id: 'io.qingye.test.nosrcperm',
    name: 'NoSourcePerm',
    version: '1.0.0',
    runtime: 'js',
    main: 'index.js',
    permissions: ['storage', 'reader.content'],
    contributes: {
      contentProcessor: { id: 'cp', title: 'CP', handler: 'h' }
    }
  });
  assert.throws(() => assertPluginCallPermitted(unprivileged, 'source.getSummary', {}, true), /source\.manage/);

  const dispatcher = new PluginHostDispatcher(mockPort, () => ({}), async () => {});
  const booksourceManifest = reg.getPlugin('io.qingye.booksource').manifest;
  const summaryRes = await dispatcher.dispatch(booksourceManifest, pluginsRoot, 'source.getSummary', '{}');
  assert.equal(JSON.parse(summaryRes.metaJson).totalSources, 12);

  const routeRes = await dispatcher.dispatch(
    booksourceManifest,
    pluginsRoot,
    'source.openRoute',
    JSON.stringify({ target: 'BookSource' })
  );
  assert.equal(routeRes.metaJson, 'true');
  assert.equal(lastOpenedRoute, 'BookSource');

  await assert.rejects(
    () => dispatcher.dispatch(booksourceManifest, pluginsRoot, 'source.openRoute', JSON.stringify({ target: 'Settings' })),
    /不支持的书源管理目标页面/
  );

  // source.openSearch：无需权限，只跳转宿主搜索页；关键词清洗，空词/超长/后台管道调用一律拦截
  assert.doesNotThrow(() => assertPluginCallPermitted(unprivileged, 'source.openSearch', { keyword: '庆余年' }, true));
  const searchRes = await dispatcher.dispatch(
    unprivileged,
    pluginsRoot,
    'source.openSearch',
    JSON.stringify({ keyword: '  请勿高考时\n渡劫\u0000 ' }),
    undefined,
    { interactive: true }
  );
  assert.equal(searchRes.metaJson, 'true');
  assert.equal(lastSearchKeyword, '请勿高考时 渡劫');
  await assert.rejects(
    () => dispatcher.dispatch(unprivileged, pluginsRoot, 'source.openSearch', JSON.stringify({ keyword: '   ' })),
    /关键词不能为空/
  );
  await assert.rejects(
    () => dispatcher.dispatch(unprivileged, pluginsRoot, 'source.openSearch', JSON.stringify({ keyword: 'a'.repeat(101) })),
    /最多 100 个字符/
  );
  lastSearchKeyword = '';
  await assert.rejects(
    () => dispatcher.dispatch(
      unprivileged,
      pluginsRoot,
      'source.openSearch',
      JSON.stringify({ keyword: '庆余年' }),
      undefined,
      { interactive: false }
    ),
    /前台交互/
  );
  assert.equal(lastSearchKeyword, '');

  // Disabling plugin automatically hides online reading & book source manager
  await reg.setPluginEnabled('io.qingye.booksource', false);
  assert.equal(WebParseSettingsStore.enabled(), false);
  assert.equal(WebParseSettingsStore.sourceManagerEnabled(), false);

  // Verify standalone TTS plugin with webview.verify (e.g. OAuth login) works once notice is accepted
  // WITHOUT requiring an online booksource/contentSource plugin, while keeping app in pure local reader mode.
  const ttsDir = path.join(tmpRoot, 'tts-oauth-plugin');
  fs.mkdirSync(path.join(ttsDir, 'src'), { recursive: true });
  fs.writeFileSync(
    path.join(ttsDir, 'manifest.json'),
    JSON.stringify({
      format: 'qyplugin',
      formatVersion: 1,
      id: 'io.qingye.test.tts_oauth',
      name: 'OAuth TTS',
      version: '1.0.0',
      runtime: 'js',
      main: 'src/index.js',
      permissions: ['network', 'webview.verify', 'tts'],
      domains: ['oauth.example.com'],
      contributes: {
        tts: {
          id: 'oauth-tts',
          name: 'OAuth TTS',
          outputFormat: 'mp3',
          handler: 'synth',
          voices: [{ id: 'v1', name: 'Voice 1', lang: 'zh-CN' }]
        }
      }
    }),
    'utf8'
  );
  fs.writeFileSync(path.join(ttsDir, 'src', 'index.js'), 'export function synth() { return {}; }\n', 'utf8');
  const ttsZip = path.join(tmpRoot, 'tts-oauth.qyplugin').replaceAll('\\', '/');
  packPluginDirectory(ttsDir, ttsZip);

  WebParseSettingsStore.noticeAcceptedCached = false;
  WebParseSettingsStore.syncFromPlugins();

  const ttsPreview = await reg.prepareInstall(ttsZip);
  assert.equal(ttsPreview.requiresWebParse, true);
  await reg.commitInstall(ttsPreview);

  // Before notice consent: gated TTS is hidden and noticePending=true
  assert.equal(WebParseSettingsStore.enabled(), false);
  assert.equal(WebParseSettingsStore.sourceManagerEnabled(), false);
  assert.equal(ctx.AppStorage.get('webParseNoticePending'), true);
  assert.equal(reg.getTtsProviders().length, 0);
  const ttsManifest = reg.getPlugin('io.qingye.test.tts_oauth').manifest;
  assert.throws(
    () => assertPluginCallPermitted(ttsManifest, 'ui.verifyWeb', { url: 'https://oauth.example.com/auth' }, mockPort.isWebParseEnabled()),
    /使用须知/
  );

  // After notice consent: TTS is active & ui.verifyWeb permitted, yet online reading UI remains hidden (pure local reader)
  WebParseSettingsStore.noticeAcceptedCached = true;
  state = WebParseSettingsStore.syncFromPlugins();
  assert.equal(state.webParseEnabled, false);
  assert.equal(state.sourceManagerEnabled, false);
  assert.equal(state.noticePending, false);
  assert.equal(reg.getTtsProviders().length, 1);
  assertPluginCallPermitted(ttsManifest, 'ui.verifyWeb', { url: 'https://oauth.example.com/auth' }, mockPort.isWebParseEnabled());

  // Disabling TTS removes it from active providers
  await reg.setPluginEnabled('io.qingye.test.tts_oauth', false);
  assert.equal(reg.getTtsProviders().length, 0);

  // Verify single-plugin multi-form contentSources activates online reading and triggers shadow source sync/removal
  const multiSyncCalls = [];
  const multiRemoveCalls = [];
  mockPort.syncShadowBookSource = async (m, en) => {
    multiSyncCalls.push({ id: m.id, enabled: en, count: (m.contributes.contentSources || []).length });
  };
  mockPort.removeShadowBookSource = async (id) => {
    multiRemoveCalls.push(id);
  };
  const multiDir = path.join(tmpRoot, 'multi-cs-plugin');
  fs.mkdirSync(path.join(multiDir, 'src'), { recursive: true });
  fs.writeFileSync(
    path.join(multiDir, 'manifest.json'),
    JSON.stringify({
      format: 'qyplugin',
      formatVersion: 1,
      id: 'io.qingye.test.multics',
      name: 'MultiCS',
      version: '1.0.0',
      runtime: 'js',
      main: 'src/index.js',
      permissions: ['network'],
      domains: ['api.example.com'],
      contributes: {
        contentSources: [
          { id: 'text', name: '多形态小说', mediaType: 'text', hasExplore: true, handlers: { search: 's', explore: 'e', detail: 'd', toc: 't', content: 'c' } },
          { id: 'comic', name: '多形态漫画', mediaType: 'comic', hasExplore: true, handlers: { search: 's', explore: 'e', detail: 'd', toc: 't', content: 'c', decodeImage: 'dec' } }
        ]
      }
    }),
    'utf8'
  );
  fs.writeFileSync(path.join(multiDir, 'src', 'index.js'), 'export function s() { return []; }\n', 'utf8');
  const multiZip = path.join(tmpRoot, 'multi-cs.qyplugin').replaceAll('\\', '/');
  packPluginDirectory(multiDir, multiZip);

  const multiPreview = await reg.prepareInstall(multiZip);
  assert.equal(multiPreview.requiresWebParse, true);
  assert.ok(multiPreview.contributionLabels.some((l) => l.includes('多形态小说') && l.includes('多形态漫画')));
  await reg.commitInstall(multiPreview);
  assert.equal(WebParseSettingsStore.enabled(), true);
  assert.equal(WebParseSettingsStore.sourceManagerEnabled(), false);
  assert.deepEqual(multiSyncCalls[multiSyncCalls.length - 1], { id: 'io.qingye.test.multics', enabled: true, count: 2 });

  await reg.setPluginEnabled('io.qingye.test.multics', false);
  assert.equal(WebParseSettingsStore.enabled(), false);
  assert.deepEqual(multiSyncCalls[multiSyncCalls.length - 1], { id: 'io.qingye.test.multics', enabled: false, count: 2 });

  await reg.uninstallPlugin('io.qingye.test.multics');
  assert.ok(multiRemoveCalls.includes('io.qingye.test.multics'));
} finally {
  fs.rmSync(tmpRoot, { recursive: true, force: true });
}

// 5. Static UI & Search Index Purity Checks (no built-in WebParse toggle leaks)
const appPluginHostSrc = fs.readFileSync(
  path.join(projectRoot, 'entry/src/main/ets/core/plugin/AppPluginHost.ets'),
  'utf8'
);
assert.match(
  appPluginHostSrc,
  /isWebParseEnabled\(\):\s*boolean\s*\{[\s\S]*?return\s+WebParseSettingsStore\.isNoticeAccepted\(\)/,
  'AppPluginHost.isWebParseEnabled must check WebParseSettingsStore.isNoticeAccepted()'
);
const settingsTab = fs.readFileSync(
  path.join(projectRoot, 'entry/src/main/ets/components/home/SettingsTabPage.ets'),
  'utf8'
);
assert.ok(!settingsTab.includes('pages/WebParseSettings'), 'SettingsTabPage must not expose built-in WebParseSettings switch');
assert.ok(settingsTab.includes('this.sourceManagerEnabled'), 'SettingsTabPage must gate BookSource behind sourceManagerEnabled');

const pluginMgr = fs.readFileSync(
  path.join(projectRoot, 'entry/src/main/ets/pages/PluginManager.ets'),
  'utf8'
);
assert.ok(!pluginMgr.includes('我的 › 在线阅读'), 'PluginManager must not require manual built-in online switch');
assert.ok(pluginMgr.includes('WebParseSettingsStore.NOTICE_CHECK_LABEL'), 'PluginManager preview must embed notice consent');

assert.ok(
  SETTINGS_SEARCH_ENTRIES.every((e) => e.page.url !== 'pages/WebParseSettings'),
  'SettingsSearchIndex must not index WebParseSettings'
);
const sourceMgrEntry = searchSettings('书源管理')[0];
assert.equal(sourceMgrEntry?.title, '书源管理');
assert.equal(sourceMgrEntry?.requiresSourceManager, true);

console.log('plugin-online-reading-check passed');
