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
    src
      .replace(/^import\s+[\s\S]*?from\s+['"][^'"]+['"];?\r?\n/gm, '')
      .replace(/^export\s+\{[^}]*\}(?:\s+from\s+['"][^'"]+['"])?;?\r?\n/gm, '')
      .replace(/^export /gm, ''),
    { mode: 'strip' }
  );

// 1. Load pluginengine + CastVoicePolicy + MimoPolicy + CastVoiceStore + PluginCastReadingBridge into isolated VM
const mimoPolicySrc = fs.readFileSync(
  path.join(projectRoot, 'entry/src/main/ets/core/mimo/MimoPolicy.ts'),
  'utf8'
);
const castPolicySrc = fs.readFileSync(
  path.join(projectRoot, 'entry/src/main/ets/core/mimo/CastVoicePolicy.ts'),
  'utf8'
);
const castStoreSrc = fs.readFileSync(
  path.join(projectRoot, 'entry/src/main/ets/utils/mimo/CastVoiceStore.ets'),
  'utf8'
);
const castBridgeSrc = fs.readFileSync(
  path.join(projectRoot, 'entry/src/main/ets/core/plugin/PluginCastReadingBridge.ets'),
  'utf8'
);

const memFiles = new Map();
let mimoDisabledCalls = 0;
let mimoStoppedCalls = 0;
let mimoPluginOn = false;

const fakeFs = {
  accessSync: (p) => memFiles.has(p),
  readTextSync: (p) => {
    if (!memFiles.has(p)) throw new Error('ENOENT: ' + p);
    return memFiles.get(p);
  }
};

const ctx = vm.createContext({
  console,
  fs: fakeFs,
  asset: {
    Tag: { ALIAS: 1, RETURN_TYPE: 2, SECRET: 3, ACCESSIBILITY: 4, SYNC_TYPE: 5, WRAP_TYPE: 6, CONFLICT_RESOLUTION: 7 },
    ReturnType: { ALL: 1 },
    Accessibility: { DEVICE_FIRST_UNLOCKED: 1 },
    SyncType: { NEVER: 1 },
    WrapType: { NEVER: 1 },
    ConflictResolution: { OVERWRITE: 1 },
    ErrorCode: { NOT_FOUND: 24000002 },
    query: async () => [],
    add: async () => {},
    remove: async () => {}
  },
  util: {
    TextEncoder: class { encodeInto(s) { return new TextEncoder().encode(s); } },
    TextDecoder: { create: () => ({ decodeWithStream: (b) => new TextDecoder().decode(b) }) }
  },
  AppStorage: {
    _map: new Map([
      ['appFilesDir', '/app'],
      ['mimoReadingManagerEnabled', false]
    ]),
    get(k) { return this._map.get(k); },
    setOrCreate(k, v) { this._map.set(k, v); }
  },
  router: {
    _lastUrl: '',
    async pushUrl(opts) { this._lastUrl = opts.url; }
  },
  LocalTtsModels: {
    STORAGE_INSTALLED: 'localTtsInstalledIds',
    MEMBER_REQUIRED: '仅会员可用',
    memberAllowed: () => true,
    selectableModels: () => [
      { id: 'v_narrator', name: '青溪', description: '男声 · 沉稳', dirName: 'pack1', pack: true }
    ]
  },
  TtsCustomVoices: {
    parse: () => []
  },
  MimoStore: {
    STORAGE_MIMO_MANAGER_ENABLED: 'mimoReadingManagerEnabled',
    root: () => '/app/mimo_private',
    write: (p, t) => { memFiles.set(p, t); },
    load: () => ({ enabled: false, analysisAvailable: false }),
    isPluginEnabled: () => mimoPluginOn,
    isConfigured: () => mimoPluginOn,
    setEnabled: (v) => { if (!v) mimoDisabledCalls++; },
    notifyPluginDisabled: () => { mimoStoppedCalls++; },
    castSummaries: () => [{ book: 'book://1', bookName: '测试书', characters: 3, updatedAt: Date.now() }]
  }
});

// Seed persisted CastVoice library on disk (enabled, with a verified custom OpenAI-compatible endpoint & narrator voice)
memFiles.set(
  '/app/mimo_private/cast_voices.json',
  JSON.stringify({
    revision: 1,
    enabled: true,
    schemeId: 'default',
    schemes: [
      {
        id: 'default',
        name: '默认方案',
        narrator: { kind: 'local', id: 'v_narrator', name: '青溪' },
        maleLead: { kind: '', id: '', name: '' },
        femaleLead: { kind: '', id: '', name: '' },
        malePool: [],
        femalePool: [],
        unknown: { kind: '', id: '', name: '' }
      }
    ],
    tags: [],
    undecodable: [],
    analysis: {
      activeId: 'ep_custom',
      endpoints: [
        {
          id: 'ep_custom',
          name: 'DeepSeek',
          url: 'https://api.example.com/v1/chat/completions',
          model: 'deepseek-chat',
          verified: true
        }
      ]
    }
  })
);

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
    compile(mimoPolicySrc) +
    '\n' +
    compile(castPolicySrc) +
    '\n' +
    compile(castStoreSrc) +
    '\n' +
    compile(castBridgeSrc) +
    '\nglobalThis.api = { validatePluginManifest, inspectPluginZipBytes, PluginEngineHost, PluginRegistry, CastVoiceStore, PluginCastReadingBridge, assertPluginCallPermitted, PluginHostDispatcher, requiresWebParseGate };',
  ctx
);

const {
  validatePluginManifest,
  inspectPluginZipBytes,
  PluginEngineHost,
  PluginRegistry,
  CastVoiceStore,
  PluginCastReadingBridge,
  assertPluginCallPermitted,
  PluginHostDispatcher,
  requiresWebParseGate
} = ctx.api;

// 2. Validate official-cast-reading plugin directory
const pluginDir = path.join(projectRoot, 'tools/plugin-sdk/examples/official-cast-reading');
const cliCheck = validatePluginDirectory(pluginDir);
assert.equal(cliCheck.valid, true, `official-cast-reading CLI validation failed: ${cliCheck.errors.join('; ')}`);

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

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'qyplugin-cast-test-'));
try {
  const pluginsRoot = path.join(tmpRoot, 'plugins').replaceAll('\\', '/');
  const tempRoot = path.join(tmpRoot, 'temp').replaceAll('\\', '/');
  fs.mkdirSync(pluginsRoot, { recursive: true });
  fs.mkdirSync(tempRoot, { recursive: true });

  let persistedRegistry = '';
  let lastOpenedRoute = '';
  let panelClosedCount = 0;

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
    getCastSummary: async () => PluginCastReadingBridge.getCastSummary(),
    openCastRoute: async (target) => {
      lastOpenedRoute = target;
      return PluginCastReadingBridge.openCastRoute(target);
    },
    setCastEnabled: async (enabled) => PluginCastReadingBridge.setCastEnabled(enabled)
  };

  PluginRegistry.resetForTests();
  PluginEngineHost.install(mockPort);
  PluginCastReadingBridge.install();
  PluginCastReadingBridge.subscribePanelClose(() => { panelClosedCount++; });
  const reg = PluginRegistry.getInstance();
  await reg.ensureInitialized();
  CastVoiceStore.library();

  // Bare install: multi-role reading is disabled even though disk cast_voices.json has enabled:true
  assert.equal(CastVoiceStore.isPluginEnabled(), false);
  assert.equal(PluginCastReadingBridge.isEnabled(), false);
  assert.equal(CastVoiceStore.enabled(), false);
  assert.equal(ctx.AppStorage.get('castVoiceEnabled'), false);

  // Pack & install io.qingye.castreading
  const packedZip = path.join(tmpRoot, 'io.qingye.castreading.qyplugin').replaceAll('\\', '/');
  packPluginDirectory(pluginDir, packedZip);
  const zipEntries = inspectPluginZipBytes(new Uint8Array(fs.readFileSync(packedZip)));
  assert.ok(zipEntries.some((e) => e.path === 'manifest.json'));
  assert.ok(zipEntries.some((e) => e.path === 'src/index.js'));
  assert.ok(zipEntries.some((e) => e.path === 'assets/dashboard.html'));

  const preview = await reg.prepareInstall(packedZip);
  assert.equal(preview.requiresWebParse, false, 'Cast reading plugin must not require web-parse notice');
  assert.ok(preview.contributionLabels.some((l) => l.includes('多角色朗读')));
  assert.ok(preview.highRiskNotes.some((n) => n.includes('cast.manage')));

  // Commit install -> activates castManager independently even without MiMo plugin
  await reg.commitInstall(preview);
  assert.equal(CastVoiceStore.isPluginEnabled(), true);
  assert.equal(CastVoiceStore.enabled(), true);
  assert.equal(ctx.AppStorage.get('castVoiceEnabled'), true);
  assert.equal(reg.getCastManagers().length, 1);

  // Verify capability guard & dispatcher for cast.*
  const unprivileged = validatePluginManifest({
    format: 'qyplugin',
    formatVersion: 1,
    id: 'io.qingye.test.nocastperm',
    name: 'NoCastPerm',
    version: '1.0.0',
    runtime: 'js',
    main: 'index.js',
    permissions: ['storage', 'reader.content'],
    contributes: {
      contentProcessor: { id: 'cp', title: 'CP', handler: 'h' }
    }
  });
  assert.throws(() => assertPluginCallPermitted(unprivileged, 'cast.getSummary', {}, false), /cast\.manage/);
  assert.throws(() => assertPluginCallPermitted(unprivileged, 'cast.openRoute', { target: 'CastReading' }, false), /cast\.manage/);
  assert.throws(() => assertPluginCallPermitted(unprivileged, 'cast.setEnabled', { enabled: true }, false), /cast\.manage/);

  const dispatcher = new PluginHostDispatcher(mockPort, () => ({}), async () => {});
  const castManifest = reg.getPlugin('io.qingye.castreading').manifest;
  assert.equal(requiresWebParseGate(castManifest), false);

  const summary = JSON.parse((await dispatcher.dispatch(castManifest, pluginsRoot, 'cast.getSummary', '{}')).metaJson);
  assert.equal(summary.enabled, true);
  assert.equal(summary.analysisReady, true);
  assert.equal(summary.usesCustomAnalysis, true);
  assert.equal(summary.analysisTitle, 'DeepSeek');
  assert.equal(summary.activeSchemeName, '默认方案');
  assert.equal(summary.endpointCount, 1);
  assert.equal(summary.castBookCount, 1);
  assert.equal(summary.mimoPluginEnabled, false);
  assert.equal('apiKey' in summary, false, 'summary must never expose analysis API key');

  for (const routeTarget of ['CastReading', 'CastAnalysisModel', 'CastVoiceTags', 'CastBookRoles', 'MimoBooks']) {
    const res = await dispatcher.dispatch(
      castManifest,
      pluginsRoot,
      'cast.openRoute',
      JSON.stringify({ target: routeTarget })
    );
    assert.equal(res.metaJson, 'true');
    assert.equal(lastOpenedRoute, routeTarget);
  }
  assert.equal(panelClosedCount, 5);

  await assert.rejects(
    () => dispatcher.dispatch(castManifest, pluginsRoot, 'cast.openRoute', JSON.stringify({ target: 'MimoSettings' })),
    /不支持的多角色朗读目标页面/
  );

  await dispatcher.dispatch(castManifest, pluginsRoot, 'cast.setEnabled', JSON.stringify({ enabled: false }));
  assert.equal(CastVoiceStore.enabled(), false);
  await dispatcher.dispatch(castManifest, pluginsRoot, 'cast.setEnabled', JSON.stringify({ enabled: true }));
  assert.equal(CastVoiceStore.enabled(), true);

  // When switching back to MiMo analysis while MiMo plugin is NOT enabled, analysisTitle clarifies plugin status
  CastVoiceStore.useMimoAnalysis();
  assert.equal(CastVoiceStore.analysisReady(), false);
  assert.match(CastVoiceStore.analysisTitle(), /未启用插件/);
  // Re-select custom endpoint & re-enable
  CastVoiceStore.useEndpoint('ep_custom');
  CastVoiceStore.setEnabled(true);
  assert.equal(CastVoiceStore.enabled(), true);

  // Disabling plugin stops active session & hides cast state while keeping disk library intact; re-enabling restores it
  const stopBefore = mimoStoppedCalls;
  await reg.setPluginEnabled('io.qingye.castreading', false);
  assert.equal(CastVoiceStore.isPluginEnabled(), false);
  assert.equal(CastVoiceStore.enabled(), false);
  assert.equal(ctx.AppStorage.get('castVoiceEnabled'), false);
  assert.ok(mimoStoppedCalls > stopBefore, 'disabling Cast plugin must stop active cast sessions');
  assert.equal(JSON.parse(memFiles.get('/app/mimo_private/cast_voices.json')).enabled, true, 'disk preference preserved');

  await reg.setPluginEnabled('io.qingye.castreading', true);
  assert.equal(CastVoiceStore.isPluginEnabled(), true);
  assert.equal(CastVoiceStore.enabled(), true);
  assert.equal(ctx.AppStorage.get('castVoiceEnabled'), true);
} finally {
  fs.rmSync(tmpRoot, { recursive: true, force: true });
}

// 3. Static UI & service gating checks
const readEntry = (rel) => fs.readFileSync(path.join(projectRoot, 'entry/src/main/ets', rel), 'utf8');

assert.ok(readEntry('pages/TtsSettings.ets').includes('this.castReadingManagerEnabled'),
  'TtsSettings must gate multi-role reading entry behind castReadingManagerEnabled');
assert.ok(readEntry('pages/CastReading.ets').includes('CastVoiceStore.isPluginEnabled()'),
  'CastReading must guard direct route entry');
assert.ok(readEntry('pages/CastAnalysisModel.ets').includes('CastVoiceStore.isPluginEnabled()'),
  'CastAnalysisModel must guard direct route entry');
assert.ok(readEntry('pages/CastAnalysisEndpointEdit.ets').includes('CastVoiceStore.isPluginEnabled()'),
  'CastAnalysisEndpointEdit must guard direct route entry');
assert.ok(readEntry('pages/CastSchemeEdit.ets').includes('CastVoiceStore.isPluginEnabled()'),
  'CastSchemeEdit must guard direct route entry');
assert.ok(readEntry('pages/CastVoiceTags.ets').includes('CastVoiceStore.isPluginEnabled()'),
  'CastVoiceTags must guard direct route entry');
assert.ok(readEntry('pages/CastBookRoles.ets').includes('CastVoiceStore.isPluginEnabled()'),
  'CastBookRoles must guard direct route entry');
assert.ok(readEntry('pages/CustomTtsVoiceManager.ets').includes('this.castReadingManagerEnabled'),
  'CustomTtsVoiceManager must gate voice tag action behind castReadingManagerEnabled');
assert.ok(readEntry('utils/mimo/MimoReadingSession.ets').includes("'castReadingManagerEnabled'"),
  'MimoReadingSession must gate cast reading behind castReadingManagerEnabled');
assert.ok(readEntry('components/home/SettingsSearchLayer.ets').includes('entry.requiresCastReadingManager'),
  'SettingsSearchLayer must gate cast reading search entries');
assert.ok(readEntry('pages/PluginManager.ets').includes('PluginCastReadingBridge.subscribePanelClose'),
  'PluginManager must subscribe to PluginCastReadingBridge panel close events');

console.log('plugin-cast-reading-check passed');
