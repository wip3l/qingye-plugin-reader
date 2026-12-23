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
import { SETTINGS_SEARCH_ENTRIES, searchSettings } from '../entry/src/main/ets/utils/SettingsSearchIndex.ts';

const compile = (src) =>
  stripTypeScriptTypes(
    src.replace(/^import\s+[\s\S]*?from\s+['"][^'"]+['"];?\r?\n/gm, '').replace(/^export /gm, ''),
    { mode: 'strip' }
  );

// 1. Load pluginengine + CloudSyncSettingsStore + PluginCloudSyncBridge into isolated VM
const syncSettingsSrc = fs.readFileSync(
  path.join(projectRoot, 'entry/src/main/ets/account/CloudSyncSettingsStore.ets'),
  'utf8'
);
const syncBridgeSrc = fs.readFileSync(
  path.join(projectRoot, 'entry/src/main/ets/core/plugin/PluginCloudSyncBridge.ets'),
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
    _lastUrl: '',
    async pushUrl(opts) { this._lastUrl = opts.url; }
  },
  preferences: { getPreferences: async () => ({ get: async (_, d) => d, put: async () => {}, flush: async () => {} }) },
  AccountSessionStore: {
    load: async () => {},
    isLoggedIn: () => true,
    isAccountPluginEnabled: () => true,
    account: () => ({ userId: 'u1' }),
    activeMembershipSku: () => 'SUPER_LIFETIME'
  },
  CloudSyncIssueStore: { load: async () => [] },
  CloudSyncCoordinator: {
    syncNow: async () => ({ uploaded: 2, downloaded: 1, conflicts: 0, skipped: 0, warning: '' })
  }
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
    compile(syncSettingsSrc) +
    '\n' +
    compile(syncBridgeSrc) +
    '\nglobalThis.api = { validatePluginManifest, inspectPluginZipBytes, PluginEngineHost, PluginRegistry, CloudSyncSettingsStore, PluginCloudSyncBridge, assertPluginCallPermitted, PluginHostDispatcher, requiresWebParseGate };',
  ctx
);

const {
  validatePluginManifest,
  inspectPluginZipBytes,
  PluginEngineHost,
  PluginRegistry,
  CloudSyncSettingsStore,
  PluginCloudSyncBridge,
  assertPluginCallPermitted,
  PluginHostDispatcher,
  requiresWebParseGate
} = ctx.api;

// 2. Validate official-cloud-sync plugin directory and pack archive
const pluginDir = path.join(projectRoot, 'tools/plugin-sdk/examples/official-cloud-sync');
const cliCheck = validatePluginDirectory(pluginDir);
assert.equal(cliCheck.valid, true, `official-cloud-sync CLI validation failed: ${cliCheck.errors.join('; ')}`);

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

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'qyplugin-cloudsync-test-'));
try {
  const pluginsRoot = path.join(tmpRoot, 'plugins').replaceAll('\\', '/');
  const tempRoot = path.join(tmpRoot, 'temp').replaceAll('\\', '/');
  fs.mkdirSync(pluginsRoot, { recursive: true });
  fs.mkdirSync(tempRoot, { recursive: true });

  let persistedRegistry = '';
  let lastOpenedRoute = '';
  let syncNowCalls = 0;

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
    getSyncSummary: async () => ({
      loggedIn: true,
      enabled: true,
      fileSyncEnabled: PluginCloudSyncBridge.isFileSyncEnabled(),
      isSuperMember: true,
      status: 'synced',
      statusText: '已同步 · 刚刚',
      lastSuccessAt: 1700000000000,
      pendingCount: 0,
      issueCount: 0,
      autoSyncEnabled: true,
      wifiOnly: false,
      foregroundSyncEnabled: false
    }),
    openSyncRoute: async (target) => {
      lastOpenedRoute = target;
      return true;
    },
    triggerSyncNow: async () => {
      syncNowCalls++;
      return { uploaded: 3, downloaded: 1, conflicts: 0, skipped: 0, warning: '' };
    }
  };

  PluginRegistry.resetForTests();
  PluginEngineHost.install(mockPort);
  PluginCloudSyncBridge.install();
  const reg = PluginRegistry.getInstance();
  await reg.ensureInitialized();

  // Bare install: official cloud sync is completely off
  assert.equal(CloudSyncSettingsStore.isSyncPluginEnabled(), false);
  assert.equal(CloudSyncSettingsStore.isFileSyncPluginEnabled(), false);
  assert.equal(PluginCloudSyncBridge.isEnabled(), false);

  // Pack & install io.qingye.cloudsync
  const packedZip = path.join(tmpRoot, 'io.qingye.cloudsync.qyplugin').replaceAll('\\', '/');
  packPluginDirectory(pluginDir, packedZip);
  const zipEntries = inspectPluginZipBytes(new Uint8Array(fs.readFileSync(packedZip)));
  assert.ok(zipEntries.some((e) => e.path === 'manifest.json'));
  assert.ok(zipEntries.some((e) => e.path === 'src/index.js'));
  assert.ok(zipEntries.some((e) => e.path === 'assets/dashboard.html'));

  const preview = await reg.prepareInstall(packedZip);
  assert.equal(preview.requiresWebParse, false, 'official cloud sync must not require web-parse notice');
  assert.ok(preview.contributionLabels.some((l) => l.includes('官方云同步')));
  assert.ok(preview.highRiskNotes.some((n) => n.includes('sync.manage')));

  // Commit install -> immediately activates syncManager & fileSyncManager without web-parse gate
  await reg.commitInstall(preview);
  assert.equal(CloudSyncSettingsStore.isSyncPluginEnabled(), true);
  assert.equal(CloudSyncSettingsStore.isFileSyncPluginEnabled(), true);
  assert.equal(reg.getSyncManagers().length, 1);

  // Verify capability guard & dispatcher for sync.*
  const unprivileged = validatePluginManifest({
    format: 'qyplugin',
    formatVersion: 1,
    id: 'io.qingye.test.nosyncperm',
    name: 'NoSyncPerm',
    version: '1.0.0',
    runtime: 'js',
    main: 'index.js',
    permissions: ['storage', 'reader.content'],
    contributes: {
      contentProcessor: { id: 'cp', title: 'CP', handler: 'h' }
    }
  });
  assert.throws(() => assertPluginCallPermitted(unprivileged, 'sync.getSummary', {}, false), /sync\.manage/);
  assert.throws(() => assertPluginCallPermitted(unprivileged, 'sync.openRoute', { target: 'DataSync' }, false), /sync\.manage/);
  assert.throws(() => assertPluginCallPermitted(unprivileged, 'sync.syncNow', {}, false), /sync\.manage/);

  const dispatcher = new PluginHostDispatcher(mockPort, () => ({}), async () => {});
  const syncManifest = reg.getPlugin('io.qingye.cloudsync').manifest;
  assert.equal(requiresWebParseGate(syncManifest), false);

  const summaryRes = await dispatcher.dispatch(syncManifest, pluginsRoot, 'sync.getSummary', '{}');
  assert.equal(JSON.parse(summaryRes.metaJson).status, 'synced');

  for (const routeTarget of ['DataSync', 'CloudFiles', 'SyncDevices', 'SyncIssues', 'SyncSettingsHistory', 'AccountCenter']) {
    const routeRes = await dispatcher.dispatch(
      syncManifest,
      pluginsRoot,
      'sync.openRoute',
      JSON.stringify({ target: routeTarget })
    );
    assert.equal(routeRes.metaJson, 'true');
    assert.equal(lastOpenedRoute, routeTarget);
  }

  await assert.rejects(
    () => dispatcher.dispatch(syncManifest, pluginsRoot, 'sync.openRoute', JSON.stringify({ target: 'BookSource' })),
    /不支持的云同步目标页面/
  );

  const runRes = await dispatcher.dispatch(syncManifest, pluginsRoot, 'sync.syncNow', '{}');
  assert.equal(syncNowCalls, 1);
  assert.equal(JSON.parse(runRes.metaJson).uploaded, 3);

  // Disabling plugin turns off both sync flags and clears cached remote fonts
  ctx.AppStorage.setOrCreate('cloudRemoteFontsRaw', '[{"id":"f1"}]');
  await reg.setPluginEnabled('io.qingye.cloudsync', false);
  assert.equal(CloudSyncSettingsStore.isSyncPluginEnabled(), false);
  assert.equal(CloudSyncSettingsStore.isFileSyncPluginEnabled(), false);
  assert.equal(ctx.AppStorage.get('cloudRemoteFontsRaw'), '');

  // Metadata-only syncManager plugin (enableFileSync: false) enables syncManager but keeps fileSyncManager off
  const metaOnlyDir = path.join(tmpRoot, 'meta-sync-plugin');
  fs.mkdirSync(path.join(metaOnlyDir, 'src'), { recursive: true });
  fs.writeFileSync(
    path.join(metaOnlyDir, 'manifest.json'),
    JSON.stringify({
      format: 'qyplugin',
      formatVersion: 1,
      id: 'io.qingye.test.metasync',
      name: 'MetaSync',
      version: '1.0.0',
      runtime: 'js',
      main: 'src/index.js',
      permissions: ['sync.manage'],
      contributes: {
        syncManager: { id: 'meta', title: '仅数据同步', enableFileSync: false }
      }
    }),
    'utf8'
  );
  fs.writeFileSync(path.join(metaOnlyDir, 'src', 'index.js'), 'export function noop() {}\n', 'utf8');
  const metaZip = path.join(tmpRoot, 'meta-sync.qyplugin').replaceAll('\\', '/');
  packPluginDirectory(metaOnlyDir, metaZip);
  const metaPreview = await reg.prepareInstall(metaZip);
  await reg.commitInstall(metaPreview);
  assert.equal(CloudSyncSettingsStore.isSyncPluginEnabled(), true);
  assert.equal(CloudSyncSettingsStore.isFileSyncPluginEnabled(), false);
} finally {
  fs.rmSync(tmpRoot, { recursive: true, force: true });
}

// 3. Static UI & Search Index gating checks
const settingsTab = fs.readFileSync(
  path.join(projectRoot, 'entry/src/main/ets/components/home/SettingsTabPage.ets'),
  'utf8'
);
assert.ok(settingsTab.includes('this.syncManagerEnabled'), 'SettingsTabPage must gate DataSync behind syncManagerEnabled');

const searchLayer = fs.readFileSync(
  path.join(projectRoot, 'entry/src/main/ets/components/home/SettingsSearchLayer.ets'),
  'utf8'
);
assert.ok(searchLayer.includes('entry.requiresSyncManager'), 'SettingsSearchLayer must block requiresSyncManager entries');

const dataSyncPage = fs.readFileSync(
  path.join(projectRoot, 'entry/src/main/ets/pages/DataSync.ets'),
  'utf8'
);
assert.ok(dataSyncPage.includes('CloudSyncSettingsStore.isSyncPluginEnabled()'), 'DataSync must guard direct route entry');

const cloudFilesPage = fs.readFileSync(
  path.join(projectRoot, 'entry/src/main/ets/pages/CloudFiles.ets'),
  'utf8'
);
assert.ok(cloudFilesPage.includes('AccountSessionStore.isAccountPluginEnabled()'), 'CloudFiles must guard direct route entry behind account plugin');

const dataSyncHasFileSyncGate = dataSyncPage.includes('this.fileSyncManagerEnabled');
assert.ok(dataSyncHasFileSyncGate, 'DataSync must still gate auto file-sync switches behind fileSyncManagerEnabled');

const cloudSpaceEntry = searchSettings('我的云空间')[0];
assert.equal(cloudSpaceEntry?.title, '我的云空间');
assert.equal(cloudSpaceEntry?.requiresAccountManager, true, '我的云空间 search entry must require account plugin');
assert.notEqual(cloudSpaceEntry?.requiresSyncManager, true, '我的云空间 search entry must not require sync plugin');

// “数据与存储”页同时放云同步、备份与迁移和存储空间：页面本身不随同步插件隐藏，只有云同步那几项要求插件。
const storageEntry = searchSettings('数据与存储')[0];
assert.equal(storageEntry?.title, '数据与存储');
assert.notEqual(storageEntry?.requiresSyncManager, true, '数据与存储 entry must stay visible without the sync plugin');

const cloudSyncRow = searchSettings('云同步')[0];
assert.equal(cloudSyncRow?.title, '云同步');
assert.equal(cloudSyncRow?.requiresSyncManager, true);

const dataSyncEntries = SETTINGS_SEARCH_ENTRIES.filter((e) => e.page.url === 'pages/DataSync');
assert.ok(
  dataSyncEntries.filter((e) => e.section === '同步设置' || e.section === '同步内容')
    .every((e) => e.requiresSyncManager === true),
  'Cloud sync search entries must require syncManager'
);
assert.ok(
  dataSyncEntries.filter((e) => e.section === '备份与迁移' || e.section === '存储空间')
    .every((e) => e.requiresSyncManager !== true),
  'Backup and storage search entries must not require syncManager'
);

console.log('plugin-cloud-sync-check passed');
