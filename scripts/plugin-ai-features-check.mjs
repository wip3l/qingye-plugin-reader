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
import { packPluginDirectory, validatePluginDirectory } from '../tools/plugin-sdk/cli/qyplugin.mjs';

const compile = (src) =>
  stripTypeScriptTypes(
    src.replace(/^import\s+[\s\S]*?from\s+['"][^'"]+['"];?\r?\n/gm, '').replace(/^export /gm, ''),
    { mode: 'strip' }
  );

const OFFICIAL_AI_PLUGINS = [
  {
    dir: 'official-ai-super-resolution',
    id: 'io.qingye.aisuperres',
    label: 'AI 超分',
    perm: 'ai.superres.manage',
    storageKey: 'aiSuperResManagerEnabled',
    ns: 'aiSuperRes',
    validRoutes: ['ComicSettings', 'PdfSettings', 'TicketAlbum'],
    invalidRoute: 'AudioBookSettings',
    distName: 'io.qingye.aisuperres.qyplugin'
  },
  {
    dir: 'official-ai-colorization',
    id: 'io.qingye.aicolor',
    label: 'AI 着色',
    perm: 'ai.color.manage',
    storageKey: 'aiColorManagerEnabled',
    ns: 'aiColor',
    validRoutes: ['ComicSettings'],
    invalidRoute: 'PdfSettings',
    distName: 'io.qingye.aicolor.qyplugin'
  },
  {
    dir: 'official-ai-translation',
    id: 'io.qingye.aitranslate',
    label: 'AI 翻译',
    perm: 'ai.translate.manage',
    storageKey: 'aiTranslateManagerEnabled',
    ns: 'aiTranslate',
    validRoutes: ['ComicSettings'],
    invalidRoute: 'TicketAlbum',
    distName: 'io.qingye.aitranslate.qyplugin'
  },
  {
    dir: 'official-ai-subtitle',
    id: 'io.qingye.aisubtitle',
    label: 'AI 字幕',
    perm: 'ai.subtitle.manage',
    storageKey: 'aiSubtitleManagerEnabled',
    ns: 'aiSubtitle',
    validRoutes: ['AudioBookSettings'],
    invalidRoute: 'ComicSettings',
    distName: 'io.qingye.aisubtitle.qyplugin'
  },
  {
    dir: 'official-eye-turn',
    id: 'io.qingye.eyeturn',
    label: '眼动翻页',
    perm: 'ai.eyeturn.manage',
    storageKey: 'eyeTurnManagerEnabled',
    ns: 'eyeTurn',
    validRoutes: ['NovelSettings'],
    invalidRoute: 'ComicSettings',
    distName: 'io.qingye.eyeturn.qyplugin'
  }
];

let releasedColorWorkerCalls = 0;
let subtitleDisabledCalls = 0;
let lastRouterPush = null;
let memberSku = 'MONTHLY';

const aiBridgeSrc = fs.readFileSync(
  path.join(projectRoot, 'entry/src/main/ets/core/plugin/PluginAiFeaturesBridge.ets'),
  'utf8'
);
const appAiHostSrc = fs.readFileSync(
  path.join(projectRoot, 'entry/src/main/ets/utils/AppAiHost.ets'),
  'utf8'
);

const ctx = vm.createContext({
  console,
  AppStorage: {
    _map: new Map(),
    get(k) { return this._map.get(k); },
    setOrCreate(k, v) { this._map.set(k, v); }
  },
  router: {
    async pushUrl(opts) { lastRouterPush = opts; }
  },
  AiRuntime: {
    _host: null,
    install(host) { this._host = host; }
  },
  AiAccessPolicy: {
    isAllowed(feature) {
      return memberSku !== '' && ['super-resolution', 'colorization', 'translation'].includes(feature);
    }
  },
  ReaderComicSuperResolution: {
    supported: () => true,
    access: () => (ctx.AppStorage.get('aiSuperResManagerEnabled') !== false && memberSku !== '' ? 'ready' : 'member')
  },
  ComicColorizer: {
    supported: () => true,
    memberAllowed: () => ctx.AppStorage.get('aiColorManagerEnabled') !== false && memberSku !== '',
    releaseIdleWorker: () => { releasedColorWorkerCalls++; }
  },
  ComicColorModels: {
    missingBytes: () => 0
  },
  ComicTextRecognizer: {
    supported: () => true
  },
  ComicChineseConverter: {
    access: () => (ctx.AppStorage.get('aiTranslateManagerEnabled') !== false && memberSku !== '' ? 'ready' : 'member')
  },
  ReaderComicSettingsStore: {
    load: async () => ({ superResolution: true, colorDefault: true, textConvertDefault: false })
  },
  ReaderPdfSettingsStore: {
    load: async () => ({ superResolution: false })
  },
  TicketAlbumStore: {
    load: async () => {},
    coverSuperResolution: () => true
  },
  SubtitleModelStore: {
    NONE: 'none',
    refresh: () => {},
    installed: () => true
  },
  AudioSubtitleService: {
    memberAllowed: () => ctx.AppStorage.get('aiSubtitleManagerEnabled') !== false && memberSku !== '',
    get: () => ({
      onPluginDisabled: () => { subtitleDisabledCalls++; }
    })
  },
  ReaderSettingsStore: {
    KEY_EYE_TURN_ENABLED: 'readerEyeTurnEnabled',
    KEY_EYE_TURN_MODEL_ENABLED: 'readerEyeTurnModelEnabled',
    KEY_EYE_TURN_PORTRAIT_CALIBRATION: 'readerEyeTurnPortraitCalibration',
    KEY_EYE_TURN_LANDSCAPE_CALIBRATION: 'readerEyeTurnLandscapeCalibration',
    KEY_EYE_TURN_MODEL_PORTRAIT_CALIBRATION: 'readerEyeTurnModelPortraitCalibration',
    KEY_EYE_TURN_MODEL_LANDSCAPE_CALIBRATION: 'readerEyeTurnModelLandscapeCalibration'
  },
  ReaderCacheCoordinator: { retainFile: () => () => {} },
  ReaderCacheBudget: { touchComicFile: () => {}, noteComicWrite: () => {} },
  ReaderComicImageExport: { downloadImage: async () => new Uint8Array() },
  ReaderImageMarker: { parse: () => ({ source: '' }), pendingRaw: () => '', failureReason: () => '' },
  ReaderImageResults: { current: () => '' },
  ComicColorModelDownload: { download: async () => {} },
  digestHashHex: () => '',
  worker: { ThreadWorker: class {} }
});

vm.runInContext(
  compile(readEtsModule('spec/PluginManifest.ts')) +
    '\n' +
    compile(readEtsModule('package/ZipArchivePrecheck.ts')) +
    '\n' +
    compile(readEtsModule('host/PluginHostPort.ts')) +
    compile(readEtsModule('host/PluginFileCache.ts')) +
    compile(readEtsModule('host/PluginNetSessions.ts')) +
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
    compile(appAiHostSrc) +
    '\n' +
    compile(aiBridgeSrc) +
    '\nglobalThis.api = { validatePluginManifest, inspectPluginZipBytes, PluginEngineHost, PluginRegistry, PluginAiFeaturesBridge, AppAiHost, assertPluginCallPermitted, PluginHostDispatcher, requiresWebParseGate };',
  ctx
);

const {
  validatePluginManifest,
  inspectPluginZipBytes,
  PluginEngineHost,
  PluginRegistry,
  PluginAiFeaturesBridge,
  AppAiHost,
  assertPluginCallPermitted,
  PluginHostDispatcher,
  requiresWebParseGate
} = ctx.api;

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

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'qyplugin-ai-features-test-'));
try {
  const pluginsRoot = path.join(tmpRoot, 'plugins').replaceAll('\\', '/');
  const tempRoot = path.join(tmpRoot, 'temp').replaceAll('\\', '/');
  fs.mkdirSync(pluginsRoot, { recursive: true });
  fs.mkdirSync(tempRoot, { recursive: true });

  let persistedRegistry = '';
  const mockPort = {
    pluginsRootDir: () => pluginsRoot,
    tempRootDir: () => tempRoot,
    platformName: () => 'node',
    isDarkMode: () => false,
    isWebParseEnabled: () => false,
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
    getAiSuperResSummary: async () => PluginAiFeaturesBridge.getAiSuperResSummary({}),
    openAiSuperResRoute: async (t) => PluginAiFeaturesBridge.openAiSuperResRoute(t),
    getAiColorSummary: async () => PluginAiFeaturesBridge.getAiColorSummary({}),
    openAiColorRoute: async (t) => PluginAiFeaturesBridge.openAiColorRoute(t),
    getAiTranslateSummary: async () => PluginAiFeaturesBridge.getAiTranslateSummary({}),
    openAiTranslateRoute: async (t) => PluginAiFeaturesBridge.openAiTranslateRoute(t),
    getAiSubtitleSummary: async () => PluginAiFeaturesBridge.getAiSubtitleSummary(),
    openAiSubtitleRoute: async (t) => PluginAiFeaturesBridge.openAiSubtitleRoute(t),
    getEyeTurnSummary: async () => PluginAiFeaturesBridge.getEyeTurnSummary(),
    openEyeTurnRoute: async (t) => PluginAiFeaturesBridge.openEyeTurnRoute(t)
  };

  PluginRegistry.resetForTests();
  PluginEngineHost.install(mockPort);
  PluginAiFeaturesBridge.install();
  AppAiHost.install();
  const reg = PluginRegistry.getInstance();
  await reg.ensureInitialized();
  const aiHost = ctx.AiRuntime._host;

  // Bare install: all 5 AI feature plugins are disabled even with active membership
  assert.equal(PluginAiFeaturesBridge.isSuperResEnabled(), false);
  assert.equal(PluginAiFeaturesBridge.isColorEnabled(), false);
  assert.equal(PluginAiFeaturesBridge.isTranslateEnabled(), false);
  assert.equal(PluginAiFeaturesBridge.isSubtitleEnabled(), false);
  assert.equal(PluginAiFeaturesBridge.isEyeTurnEnabled(), false);
  assert.equal(PluginAiFeaturesBridge.hasAnyVisualAiEnabled(), false);
  assert.equal(aiHost.isAllowed('super-resolution'), false);
  assert.equal(aiHost.isAllowed('colorization'), false);
  assert.equal(aiHost.isAllowed('translation'), false);

  const unprivileged = validatePluginManifest({
    format: 'qyplugin',
    formatVersion: 1,
    id: 'io.qingye.test.noaiperm',
    name: 'NoAiPerm',
    version: '1.0.0',
    runtime: 'js',
    main: 'index.js',
    permissions: ['storage', 'reader.content'],
    contributes: { contentProcessor: { id: 'cp', title: 'CP', handler: 'h' } }
  });

  const dispatcher = new PluginHostDispatcher(mockPort, () => ({}), async () => {});
  let closedPanelCount = 0;
  PluginAiFeaturesBridge.subscribePanelClose(() => { closedPanelCount++; });

  for (const spec of OFFICIAL_AI_PLUGINS) {
    const pluginDir = path.join(projectRoot, 'tools/plugin-sdk/examples', spec.dir);
    const cliCheck = validatePluginDirectory(pluginDir);
    assert.equal(cliCheck.valid, true, `${spec.dir} CLI validation failed: ${cliCheck.errors.join('; ')}`);

    // Check pre-built dist artifact exists and is valid zip
    const distFile = path.join(projectRoot, 'tools/plugin-sdk/examples/dist', spec.distName);
    assert.equal(fs.existsSync(distFile), true, `missing prebuilt dist package: ${spec.distName}`);

    const packedZip = path.join(tmpRoot, spec.distName).replaceAll('\\', '/');
    packPluginDirectory(pluginDir, packedZip);
    const entries = inspectPluginZipBytes(new Uint8Array(fs.readFileSync(packedZip)));
    assert.ok(entries.some((e) => e.path === 'manifest.json'));
    assert.ok(entries.some((e) => e.path === 'src/index.js'));
    assert.ok(entries.some((e) => e.path === 'assets/dashboard.html'));

    const preview = await reg.prepareInstall(packedZip);
    assert.equal(preview.requiresWebParse, false, `${spec.id} must not require web-parse notice`);
    assert.ok(preview.contributionLabels.some((l) => l.includes(spec.label)), `${spec.id} preview label missing`);
    assert.ok(preview.highRiskNotes.some((n) => n.includes(spec.perm)), `${spec.id} risk note missing ${spec.perm}`);

    await reg.commitInstall(preview);
    assert.equal(ctx.AppStorage.get(spec.storageKey), true, `${spec.id} should enable ${spec.storageKey}`);

    // Unprivileged plugin blocked from calling this AI namespace
    assert.throws(
      () => assertPluginCallPermitted(unprivileged, `${spec.ns}.getSummary`, {}, false),
      new RegExp(spec.perm.replaceAll('.', '\\.'))
    );
    assert.throws(
      () => assertPluginCallPermitted(unprivileged, `${spec.ns}.openRoute`, { target: spec.validRoutes[0] }, false),
      new RegExp(spec.perm.replaceAll('.', '\\.'))
    );

    const manifest = reg.getPlugin(spec.id).manifest;
    assert.equal(requiresWebParseGate(manifest), false);

    const summary = JSON.parse((await dispatcher.dispatch(manifest, pluginsRoot, `${spec.ns}.getSummary`, '{}')).metaJson);
    assert.equal(typeof summary, 'object');

    for (const target of spec.validRoutes) {
      lastRouterPush = null;
      const res = await dispatcher.dispatch(manifest, pluginsRoot, `${spec.ns}.openRoute`, JSON.stringify({ target }));
      assert.equal(res.metaJson, 'true');
      assert.ok(lastRouterPush && typeof lastRouterPush.url === 'string');
    }
    await assert.rejects(
      () => dispatcher.dispatch(manifest, pluginsRoot, `${spec.ns}.openRoute`, JSON.stringify({ target: spec.invalidRoute })),
      /不支持的.*目标页面/
    );
  }
  assert.ok(closedPanelCount >= OFFICIAL_AI_PLUGINS.length);

  // With all 5 plugins enabled AND active membership -> allowed
  assert.equal(aiHost.isAllowed('super-resolution'), true);
  assert.equal(aiHost.isAllowed('colorization'), true);
  assert.equal(aiHost.isAllowed('translation'), true);

  // Membership still enforced even when plugins are enabled
  memberSku = '';
  assert.equal(aiHost.isAllowed('super-resolution'), false);
  assert.equal(aiHost.isAllowed('colorization'), false);
  assert.equal(aiHost.isAllowed('translation'), false);
  memberSku = 'MONTHLY';

  // External translation provider bypasses official translation plugin gate
  await reg.setPluginEnabled('io.qingye.aitranslate', false);
  assert.equal(aiHost.isAllowed('translation'), false);
  AppAiHost.hasExternalTranslationProvider = () => true;
  assert.equal(aiHost.isAllowed('translation'), true);
  AppAiHost.hasExternalTranslationProvider = null;

  // Disabling AI color & AI subtitle triggers runtime cleanup hooks
  await reg.setPluginEnabled('io.qingye.aicolor', false);
  assert.equal(releasedColorWorkerCalls, 1);
  assert.equal(aiHost.isAllowed('colorization'), false);
  await reg.setPluginEnabled('io.qingye.aisubtitle', false);
  assert.equal(subtitleDisabledCalls, 1);
  assert.equal(PluginAiFeaturesBridge.isSubtitleEnabled(), false);

  // Disabling AI super-res and eye-turn disables them independently
  await reg.setPluginEnabled('io.qingye.aisuperres', false);
  assert.equal(aiHost.isAllowed('super-resolution'), false);
  assert.equal(PluginAiFeaturesBridge.hasAnyVisualAiEnabled(), false);
  await reg.setPluginEnabled('io.qingye.eyeturn', false);
  assert.equal(PluginAiFeaturesBridge.isEyeTurnEnabled(), false);
} finally {
  fs.rmSync(tmpRoot, { recursive: true, force: true });
}

// Static UI & service gating checks
const readEntry = (rel) => fs.readFileSync(path.join(projectRoot, 'entry/src/main/ets', rel), 'utf8');

assert.ok(readEntry('pages/ComicSettings.ets').includes('this.aiSuperResManagerEnabled'));
assert.ok(readEntry('pages/ComicSettings.ets').includes('this.aiColorManagerEnabled'));
assert.ok(readEntry('pages/ComicSettings.ets').includes('this.aiTranslateManagerEnabled'));
assert.ok(readEntry('pages/PdfSettings.ets').includes('this.aiSuperResManagerEnabled'));
assert.ok(readEntry('pages/AudioBookSettings.ets').includes('this.aiSubtitleManagerEnabled'));
assert.ok(readEntry('pages/Settings.ets').includes('this.eyeTurnManagerEnabled'));
assert.ok(readEntry('pages/Settings.ets').includes('this.hasAnyVisualAiPlugin()'));
assert.ok(readEntry('pages/ComicColor.ets').includes('PluginAiFeaturesBridge.isColorEnabled()'));
assert.ok(readEntry('pages/ComicText.ets').includes('PluginAiFeaturesBridge.isTranslateEnabled()'));
assert.ok(readEntry('core/reader/ReaderComicImageActions.ets').includes('this.host.canTranslate'));
assert.ok(readEntry('core/reader/ReaderComicImageActions.ets').includes('this.host.canColor'));
assert.ok(readEntry('pages/ReadBook.ets').includes('canTranslate: (): boolean => this.aiTranslateManagerEnabled'));
assert.ok(readEntry('pages/ReadBook.ets').includes('canColor: (): boolean => this.aiColorManagerEnabled'));
assert.ok(readEntry('components/reader/ReaderComicSettingsPanels.ets').includes('this.aiSuperResManagerEnabled'));
assert.ok(readEntry('components/reader/PdfReaderControls.ets').includes('this.aiSuperResManagerEnabled'));
assert.ok(readEntry('pages/PdfReadBook.ets').includes('this.aiSuperResManagerEnabled'));
assert.ok(readEntry('pages/TicketDetail.ets').includes('this.aiSuperResManagerEnabled'));
assert.ok(readEntry('components/ticket/ReadingTicketCard.ets').includes('this.aiSuperResManagerEnabled'));
assert.ok(readEntry('components/ReaderTtsPlayerPanel.ets').includes('this.aiSubtitleManagerEnabled'));
assert.ok(readEntry('pages/ReadBook.ets').includes('this.eyeTurnManagerEnabled'));
assert.ok(readEntry('pages/PluginManager.ets').includes('PluginAiFeaturesBridge.subscribePanelClose'));
assert.ok(readEntry('components/home/SettingsSearchLayer.ets').includes('entry.requiresAiSuperResManager'));
assert.ok(readEntry('components/home/SettingsSearchLayer.ets').includes('entry.requiresEyeTurnManager'));

const pyGuestSrc = fs.readFileSync(path.join(projectRoot, 'pluginengine/src/main/cpp/py_guest.cpp'), 'utf8');
const pyExportBlock = /for\s*\(\s*const char\*\s*attrName\s*:\s*\{([\s\S]*?)\}\s*\)/.exec(pyGuestSrc);
assert.ok(pyExportBlock, 'PocketPy qyMod export list not found');
for (const attr of [
  'aiSuperRes', 'ai_super_res',
  'aiColor', 'ai_color',
  'aiTranslate', 'ai_translate',
  'aiSubtitle', 'ai_subtitle',
  'eyeTurn', 'eye_turn'
]) {
  assert.ok(pyExportBlock[1].includes(`"${attr}"`), `PocketPy qyMod export list missing "${attr}"`);
}

console.log('plugin-ai-features-check passed');
