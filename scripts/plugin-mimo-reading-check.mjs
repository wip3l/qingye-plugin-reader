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

// 1. Load pluginengine + MimoPolicy + MimoVoicePolicy + MimoStore + PluginMimoReadingBridge into isolated VM
const mimoPolicySrc = fs.readFileSync(
  path.join(projectRoot, 'entry/src/main/ets/core/mimo/MimoPolicy.ts'),
  'utf8'
);
const mimoVoicePolicySrc = fs.readFileSync(
  path.join(projectRoot, 'entry/src/main/ets/core/mimo/MimoVoicePolicy.ts'),
  'utf8'
);
const mimoStoreSrc = fs.readFileSync(
  path.join(projectRoot, 'entry/src/main/ets/utils/mimo/MimoStore.ets'),
  'utf8'
);
const mimoBridgeSrc = fs.readFileSync(
  path.join(projectRoot, 'entry/src/main/ets/core/plugin/PluginMimoReadingBridge.ets'),
  'utf8'
);

const memFiles = new Map();
let savedSecret = 'sk-secret-do-not-leak';
let castDisabledCalls = 0;
let clearCacheCalls = 0;

const fakeFs = {
  accessSync: (p) => memFiles.has(p) || p.endsWith('/mimo_private'),
  mkdirSync: () => {},
  readTextSync: (p) => {
    if (!memFiles.has(p)) throw new Error('ENOENT: ' + p);
    return memFiles.get(p);
  },
  listFileSync: (dir) => {
    const prefix = dir + '/';
    return [...memFiles.keys()].filter((k) => k.startsWith(prefix)).map((k) => k.slice(prefix.length));
  },
  statSync: () => ({ mtime: Math.floor(Date.now() / 1000) }),
  openSync: (p) => ({ fd: p }),
  OpenMode: { CREATE: 1, WRITE_ONLY: 2, TRUNC: 4, READ_ONLY: 8 },
  writeSync: (fd, text) => { memFiles.set(fd, String(text)); },
  closeSync: () => {},
  renameSync: (a, b) => {
    memFiles.set(b, memFiles.get(a));
    memFiles.delete(a);
  },
  unlinkSync: (p) => { memFiles.delete(p); }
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
    query: async () => (savedSecret ? [new Map([[3, new TextEncoder().encode(savedSecret)]])] : []),
    add: async (attrs) => {
      savedSecret = new TextDecoder().decode(attrs.get(3));
    },
    remove: async () => { savedSecret = ''; }
  },
  util: {
    TextEncoder: class { encodeInto(s) { return new TextEncoder().encode(s); } },
    TextDecoder: { create: () => ({ decodeWithStream: (b) => new TextDecoder().decode(b) }) },
    generateRandomUUID: () => 'uuid-test-1'
  },
  cryptoFramework: {
    createMd: () => {
      let data = Buffer.alloc(0);
      return {
        updateSync: ({ data: d }) => { data = Buffer.concat([data, Buffer.from(d)]); },
        digestSync: () => ({ data: crypto.createHash('sha256').update(data).digest() })
      };
    }
  },
  AppStorage: {
    _map: new Map([['appFilesDir', '/app']]),
    get(k) { return this._map.get(k); },
    setOrCreate(k, v) { this._map.set(k, v); }
  },
  router: {
    _lastUrl: '',
    _lastParams: null,
    async pushUrl(opts) {
      this._lastUrl = opts.url;
      this._lastParams = opts.params || null;
    }
  },
  CastVoiceStore: {
    setEnabled: (v) => { if (!v) castDisabledCalls++; }
  },
  MimoReadingSession: {
    clearCache: () => { clearCacheCalls++; }
  }
});

// Seed persisted MiMo settings & one cast file on disk before startup
memFiles.set(
  '/app/mimo_private/settings.json',
  JSON.stringify({
    enabled: true,
    multi: true,
    analysisAvailable: true,
    voice: '白桦',
    namespace: 'ns-secret-123'
  })
);
const bookHash = crypto.createHash('sha256').update('book://demo').digest('hex');
memFiles.set(
  `/app/mimo_private/cast_${bookHash}.json`,
  JSON.stringify({
    roles: [{ id: 'narrator', name: '旁白', voice: '白桦', aliases: [] }],
    corrections: [],
    emotion: '自然',
    revision: 1,
    book: 'book://demo',
    bookName: '示例书',
    updatedAt: Date.now()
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
    compile(mimoVoicePolicySrc) +
    '\n' +
    compile(mimoStoreSrc) +
    '\n' +
    compile(mimoBridgeSrc) +
    '\nglobalThis.api = { validatePluginManifest, inspectPluginZipBytes, PluginEngineHost, PluginRegistry, MimoStore, PluginMimoReadingBridge, assertPluginCallPermitted, PluginHostDispatcher, requiresWebParseGate };',
  ctx
);

const {
  validatePluginManifest,
  inspectPluginZipBytes,
  PluginEngineHost,
  PluginRegistry,
  MimoStore,
  PluginMimoReadingBridge,
  assertPluginCallPermitted,
  PluginHostDispatcher,
  requiresWebParseGate
} = ctx.api;

// 2. Validate official-mimo-reading plugin directory
const pluginDir = path.join(projectRoot, 'tools/plugin-sdk/examples/official-mimo-reading');
const cliCheck = validatePluginDirectory(pluginDir);
assert.equal(cliCheck.valid, true, `official-mimo-reading CLI validation failed: ${cliCheck.errors.join('; ')}`);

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

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'qyplugin-mimo-test-'));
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
    getMimoSummary: async () => PluginMimoReadingBridge.getMimoSummary(),
    openMimoRoute: async (target) => {
      lastOpenedRoute = target;
      return PluginMimoReadingBridge.openMimoRoute(target);
    },
    setMimoEnabled: async (enabled) => PluginMimoReadingBridge.setMimoEnabled(enabled),
    clearMimoCache: async () => PluginMimoReadingBridge.clearMimoCache()
  };

  PluginRegistry.resetForTests();
  PluginEngineHost.install(mockPort);
  PluginMimoReadingBridge.install();
  PluginMimoReadingBridge.subscribePanelClose(() => { panelClosedCount++; });
  const reg = PluginRegistry.getInstance();
  await reg.ensureInitialized();
  MimoStore.load();

  // Bare install: MiMo is disabled even though disk settings.json has enabled:true & key saved
  assert.equal(MimoStore.isPluginEnabled(), false);
  assert.equal(PluginMimoReadingBridge.isEnabled(), false);
  assert.equal(MimoStore.isEnabled(), false);
  assert.equal(MimoStore.isConfigured(), false);
  assert.equal(ctx.AppStorage.get('mimoEnabled'), false);
  assert.equal(ctx.AppStorage.get('mimoConfigured'), false);

  // Pack & install io.qingye.mimo
  const packedZip = path.join(tmpRoot, 'io.qingye.mimo.qyplugin').replaceAll('\\', '/');
  packPluginDirectory(pluginDir, packedZip);
  const zipEntries = inspectPluginZipBytes(new Uint8Array(fs.readFileSync(packedZip)));
  assert.ok(zipEntries.some((e) => e.path === 'manifest.json'));
  assert.ok(zipEntries.some((e) => e.path === 'src/index.js'));
  assert.ok(zipEntries.some((e) => e.path === 'assets/dashboard.html'));

  const preview = await reg.prepareInstall(packedZip);
  assert.equal(preview.requiresWebParse, false, 'MiMo plugin must not require web-parse notice');
  assert.ok(preview.contributionLabels.some((l) => l.includes('MiMo 朗读')));
  assert.ok(preview.highRiskNotes.some((n) => n.includes('mimo.manage')));

  let stoppedByDisable = 0;
  MimoStore.onCredentialsChanged.push(() => { stoppedByDisable++; });

  // Commit install -> activates mimoManager and restores preserved settings & key seamlessly
  await reg.commitInstall(preview);
  assert.equal(MimoStore.isPluginEnabled(), true);
  assert.equal(MimoStore.isEnabled(), true);
  assert.equal(MimoStore.isConfigured(), true);
  assert.equal(ctx.AppStorage.get('mimoEnabled'), true);
  assert.equal(ctx.AppStorage.get('mimoMulti'), true);
  assert.equal(reg.getMimoManagers().length, 1);

  // Verify capability guard & dispatcher for mimo.*
  const unprivileged = validatePluginManifest({
    format: 'qyplugin',
    formatVersion: 1,
    id: 'io.qingye.test.nomimoperm',
    name: 'NoMimoPerm',
    version: '1.0.0',
    runtime: 'js',
    main: 'index.js',
    permissions: ['storage', 'reader.content'],
    contributes: {
      contentProcessor: { id: 'cp', title: 'CP', handler: 'h' }
    }
  });
  assert.throws(() => assertPluginCallPermitted(unprivileged, 'mimo.getSummary', {}, false), /mimo\.manage/);
  assert.throws(() => assertPluginCallPermitted(unprivileged, 'mimo.openRoute', { target: 'MimoSettings' }, false), /mimo\.manage/);
  assert.throws(() => assertPluginCallPermitted(unprivileged, 'mimo.setEnabled', { enabled: true }, false), /mimo\.manage/);
  assert.throws(() => assertPluginCallPermitted(unprivileged, 'mimo.clearCache', {}, false), /mimo\.manage/);

  const dispatcher = new PluginHostDispatcher(mockPort, () => ({}), async () => {});
  const mimoManifest = reg.getPlugin('io.qingye.mimo').manifest;
  assert.equal(requiresWebParseGate(mimoManifest), false);

  const summary = JSON.parse((await dispatcher.dispatch(mimoManifest, pluginsRoot, 'mimo.getSummary', '{}')).metaJson);
  assert.equal(summary.enabled, true);
  assert.equal(summary.configured, true);
  assert.equal(summary.multi, true);
  assert.equal(summary.castBookCount, 1);
  assert.equal('key' in summary, false, 'summary must never expose API key');
  assert.equal('apiKey' in summary, false, 'summary must never expose API key');
  assert.equal('namespace' in summary, false, 'summary must never expose private namespace');

  for (const routeTarget of ['MimoSettings', 'MimoVoices', 'MimoSchemes', 'MimoDefaultVoice', 'MimoBooks', 'MimoBookRoles']) {
    const res = await dispatcher.dispatch(
      mimoManifest,
      pluginsRoot,
      'mimo.openRoute',
      JSON.stringify({ target: routeTarget })
    );
    assert.equal(res.metaJson, 'true');
    assert.equal(lastOpenedRoute, routeTarget);
  }
  assert.equal(panelClosedCount, 6);

  await assert.rejects(
    () => dispatcher.dispatch(mimoManifest, pluginsRoot, 'mimo.openRoute', JSON.stringify({ target: 'CastReading' })),
    /不支持的 MiMo 朗读目标页面/
  );

  await dispatcher.dispatch(mimoManifest, pluginsRoot, 'mimo.setEnabled', JSON.stringify({ enabled: false }));
  assert.equal(MimoStore.isEnabled(), false);
  await dispatcher.dispatch(mimoManifest, pluginsRoot, 'mimo.setEnabled', JSON.stringify({ enabled: true }));
  assert.equal(MimoStore.isEnabled(), true);
  assert.equal(castDisabledCalls, 1, 'enabling MiMo disables cast reading');

  await dispatcher.dispatch(mimoManifest, pluginsRoot, 'mimo.clearCache', '{}');
  assert.equal(clearCacheCalls, 1);

  // Disabling plugin stops active playback & hides MiMo state while keeping disk settings intact; re-enabling restores it
  const stopBefore = stoppedByDisable;
  await reg.setPluginEnabled('io.qingye.mimo', false);
  assert.equal(MimoStore.isPluginEnabled(), false);
  assert.equal(MimoStore.isEnabled(), false);
  assert.equal(ctx.AppStorage.get('mimoEnabled'), false);
  assert.ok(stoppedByDisable > stopBefore, 'disabling MiMo plugin must stop active MiMo sessions');
  assert.equal(JSON.parse(memFiles.get('/app/mimo_private/settings.json')).enabled, true, 'disk preference preserved');

  await reg.setPluginEnabled('io.qingye.mimo', true);
  assert.equal(MimoStore.isPluginEnabled(), true);
  assert.equal(MimoStore.isEnabled(), true);
  assert.equal(ctx.AppStorage.get('mimoEnabled'), true);
} finally {
  fs.rmSync(tmpRoot, { recursive: true, force: true });
}

// 3. Static UI & service gating checks
const readEntry = (rel) => fs.readFileSync(path.join(projectRoot, 'entry/src/main/ets', rel), 'utf8');

assert.ok(readEntry('pages/TtsSettings.ets').includes('this.mimoReadingManagerEnabled'),
  'TtsSettings must gate MiMo reading entry behind mimoReadingManagerEnabled');
assert.ok(readEntry('pages/MimoSettings.ets').includes('MimoStore.isPluginEnabled()'),
  'MimoSettings must guard direct route entry');
assert.ok(readEntry('pages/MimoVoices.ets').includes('MimoStore.isPluginEnabled()'),
  'MimoVoices must guard direct route entry');
assert.ok(readEntry('pages/MimoBookRoles.ets').includes('MimoStore.isPluginEnabled()'),
  'MimoBookRoles must guard direct route entry');
assert.ok(readEntry('pages/MimoBooks.ets').includes('MimoStore.isPluginEnabled()'),
  'MimoBooks must guard direct route entry');
assert.ok(readEntry('utils/mimo/MimoReadingSession.ets').includes("'mimoReadingManagerEnabled'"),
  'MimoReadingSession must gate MiMo playback behind mimoReadingManagerEnabled');
assert.ok(readEntry('components/home/SettingsSearchLayer.ets').includes('entry.requiresMimoReadingManager'),
  'SettingsSearchLayer must gate MiMo search entries');
assert.ok(readEntry('pages/PluginManager.ets').includes('PluginMimoReadingBridge.subscribePanelClose'),
  'PluginManager must subscribe to PluginMimoReadingBridge panel close events');

console.log('plugin-mimo-reading-check passed');
