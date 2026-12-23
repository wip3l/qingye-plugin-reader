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

// 1. Load pluginengine + AccountCommerceModels + AccountSessionStore + PluginAccountBridge into isolated VM
const themeModelsSrc = fs.readFileSync(
  path.join(projectRoot, 'entry/src/main/ets/theme/ThemeModels.ets'),
  'utf8'
);
const commerceModelsSrc = fs.readFileSync(
  path.join(projectRoot, 'entry/src/main/ets/account/AccountCommerceModels.ets'),
  'utf8'
);
const sessionStoreSrc = fs.readFileSync(
  path.join(projectRoot, 'entry/src/main/ets/account/AccountSessionStore.ets'),
  'utf8'
);
const accountBridgeSrc = fs.readFileSync(
  path.join(projectRoot, 'entry/src/main/ets/core/plugin/PluginAccountBridge.ets'),
  'utf8'
);

const prefsMap = new Map();
let lastOwnerId = '';
let logoutCalls = 0;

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
  readStatsTracker: {
    setOwnerId(id) { lastOwnerId = id; }
  },
  preferences: {
    getPreferences: async () => ({
      get: async (k, d) => (prefsMap.has(k) ? prefsMap.get(k) : d),
      put: async (k, v) => { prefsMap.set(k, v); },
      delete: async (k) => { prefsMap.delete(k); },
      flush: async () => {}
    })
  },
  AccountCommerceConfig: {
    isServerConfigured: () => true
  },
  HuaweiAccountService: {
    logout: async () => { logoutCalls++; }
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
    compile(themeModelsSrc) +
    '\n' +
    compile(commerceModelsSrc) +
    '\n' +
    compile(sessionStoreSrc) +
    '\n' +
    compile(accountBridgeSrc) +
    '\nglobalThis.api = { validatePluginManifest, inspectPluginZipBytes, PluginEngineHost, PluginRegistry, AccountSessionStore, PluginAccountBridge, assertPluginCallPermitted, PluginHostDispatcher, requiresWebParseGate };',
  ctx
);

const {
  validatePluginManifest,
  inspectPluginZipBytes,
  PluginEngineHost,
  PluginRegistry,
  AccountSessionStore,
  PluginAccountBridge,
  assertPluginCallPermitted,
  PluginHostDispatcher,
  requiresWebParseGate
} = ctx.api;

// 2. Validate official-account-login plugin directory
const pluginDir = path.join(projectRoot, 'tools/plugin-sdk/examples/official-account-login');
const cliCheck = validatePluginDirectory(pluginDir);
assert.equal(cliCheck.valid, true, `official-account-login CLI validation failed: ${cliCheck.errors.join('; ')}`);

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

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'qyplugin-account-test-'));
try {
  const pluginsRoot = path.join(tmpRoot, 'plugins').replaceAll('\\', '/');
  const tempRoot = path.join(tmpRoot, 'temp').replaceAll('\\', '/');
  fs.mkdirSync(pluginsRoot, { recursive: true });
  fs.mkdirSync(tempRoot, { recursive: true });

  let persistedRegistry = '';
  let lastOpenedRoute = '';
  let portLogoutCalls = 0;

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
    getAccountSummary: async () => PluginAccountBridge.getAccountSummary({}),
    openAccountRoute: async (target) => {
      lastOpenedRoute = target;
      return true;
    },
    logoutAccount: async () => {
      portLogoutCalls++;
      return true;
    }
  };

  // Seed persisted login session on disk before startup
  prefsMap.set('session_token', 'tok_saved_123');
  prefsMap.set(
    'account_snapshot',
    JSON.stringify({
      userId: 'u_001',
      displayName: '读者甲',
      points: 320
    })
  );

  PluginRegistry.resetForTests();
  PluginEngineHost.install(mockPort);
  PluginAccountBridge.install();
  const reg = PluginRegistry.getInstance();
  await reg.ensureInitialized();
  await AccountSessionStore.load({});

  // Bare install: account login is disabled even if local disk still has a saved session
  assert.equal(AccountSessionStore.isAccountPluginEnabled(), false);
  assert.equal(PluginAccountBridge.isEnabled(), false);
  assert.equal(AccountSessionStore.isLoggedIn(), false);
  assert.equal(ctx.AppStorage.get('accountLoggedIn'), false);
  assert.equal(ctx.AppStorage.get('accountDisplayName'), '');
  assert.equal(lastOwnerId, '');

  // Pack & install io.qingye.account
  const packedZip = path.join(tmpRoot, 'io.qingye.account.qyplugin').replaceAll('\\', '/');
  packPluginDirectory(pluginDir, packedZip);
  const zipEntries = inspectPluginZipBytes(new Uint8Array(fs.readFileSync(packedZip)));
  assert.ok(zipEntries.some((e) => e.path === 'manifest.json'));
  assert.ok(zipEntries.some((e) => e.path === 'src/index.js'));
  assert.ok(zipEntries.some((e) => e.path === 'assets/dashboard.html'));

  const preview = await reg.prepareInstall(packedZip);
  assert.equal(preview.requiresWebParse, false, 'account plugin must not require web-parse notice');
  assert.ok(preview.contributionLabels.some((l) => l.includes('账号登录')));
  assert.ok(preview.highRiskNotes.some((n) => n.includes('account.manage')));

  // Commit install -> activates accountManager and restores preserved session seamlessly
  await reg.commitInstall(preview);
  assert.equal(AccountSessionStore.isAccountPluginEnabled(), true);
  assert.equal(AccountSessionStore.isLoggedIn(), true);
  assert.equal(ctx.AppStorage.get('accountLoggedIn'), true);
  assert.equal(ctx.AppStorage.get('accountDisplayName'), '读者甲');
  assert.equal(lastOwnerId, 'u_001');
  assert.equal(reg.getAccountManagers().length, 1);

  // Verify capability guard & dispatcher for account.*
  const unprivileged = validatePluginManifest({
    format: 'qyplugin',
    formatVersion: 1,
    id: 'io.qingye.test.noaccountperm',
    name: 'NoAccountPerm',
    version: '1.0.0',
    runtime: 'js',
    main: 'index.js',
    permissions: ['storage', 'reader.content'],
    contributes: {
      contentProcessor: { id: 'cp', title: 'CP', handler: 'h' }
    }
  });
  assert.throws(() => assertPluginCallPermitted(unprivileged, 'account.getSummary', {}, false), /account\.manage/);
  assert.throws(() => assertPluginCallPermitted(unprivileged, 'account.openRoute', { target: 'AccountCenter' }, false), /account\.manage/);
  assert.throws(() => assertPluginCallPermitted(unprivileged, 'account.logout', {}, false), /account\.manage/);

  const dispatcher = new PluginHostDispatcher(mockPort, () => ({}), async () => {});
  const accountManifest = reg.getPlugin('io.qingye.account').manifest;
  assert.equal(requiresWebParseGate(accountManifest), false);

  const summary = JSON.parse((await dispatcher.dispatch(accountManifest, pluginsRoot, 'account.getSummary', '{}')).metaJson);
  assert.equal(summary.loggedIn, true);
  assert.equal(summary.displayName, '读者甲');
  assert.equal(summary.points, 320);
  assert.equal('sessionToken' in summary, false, 'summary must never expose sessionToken');
  assert.equal('userId' in summary, false, 'summary must never expose raw userId');

  for (const routeTarget of ['AccountCenter', 'AccountPasswordLogin', 'AccountSecurity', 'CloudFiles']) {
    const res = await dispatcher.dispatch(
      accountManifest,
      pluginsRoot,
      'account.openRoute',
      JSON.stringify({ target: routeTarget })
    );
    assert.equal(res.metaJson, 'true');
    assert.equal(lastOpenedRoute, routeTarget);
  }

  await assert.rejects(
    () => dispatcher.dispatch(accountManifest, pluginsRoot, 'account.openRoute', JSON.stringify({ target: 'DataSync' })),
    /不支持的账号管理目标页面/
  );

  const logoutRes = await dispatcher.dispatch(accountManifest, pluginsRoot, 'account.logout', '{}');
  assert.equal(logoutRes.metaJson, 'true');
  assert.equal(portLogoutCalls, 1);

  // Disabling plugin hides login state while keeping disk session intact; re-enabling restores it
  await reg.setPluginEnabled('io.qingye.account', false);
  assert.equal(AccountSessionStore.isAccountPluginEnabled(), false);
  assert.equal(AccountSessionStore.isLoggedIn(), false);
  assert.equal(ctx.AppStorage.get('accountLoggedIn'), false);
  assert.equal(ctx.AppStorage.get('accountDisplayName'), '');
  assert.equal(prefsMap.get('session_token'), 'tok_saved_123');

  await reg.setPluginEnabled('io.qingye.account', true);
  assert.equal(AccountSessionStore.isAccountPluginEnabled(), true);
  assert.equal(AccountSessionStore.isLoggedIn(), true);
  assert.equal(ctx.AppStorage.get('accountDisplayName'), '读者甲');

  // Verify PluginAccountBridge.logout delegates to HuaweiAccountService.logout when enabled
  await PluginAccountBridge.logout({});
  assert.equal(logoutCalls, 1);
} finally {
  fs.rmSync(tmpRoot, { recursive: true, force: true });
}

// 3. Static UI & service gating checks
const readEntry = (rel) => fs.readFileSync(path.join(projectRoot, 'entry/src/main/ets', rel), 'utf8');

assert.ok(readEntry('components/home/SettingsTabPage.ets').includes('this.accountManagerEnabled'),
  'SettingsTabPage must gate accountSummaryCard behind accountManagerEnabled');
assert.ok(readEntry('pages/AccountCenter.ets').includes('AccountSessionStore.isAccountPluginEnabled()'),
  'AccountCenter must guard direct route entry');
assert.ok(readEntry('pages/AccountPasswordLogin.ets').includes('AccountSessionStore.isAccountPluginEnabled()'),
  'AccountPasswordLogin must guard direct route entry');
assert.ok(readEntry('pages/AccountSecurity.ets').includes('AccountSessionStore.isAccountPluginEnabled()'),
  'AccountSecurity must guard direct route entry');
assert.ok(readEntry('pages/CloudFiles.ets').includes('AccountSessionStore.isAccountPluginEnabled()'),
  'CloudFiles must guard direct route entry behind account login plugin');
assert.ok(readEntry('components/home/SettingsSearchLayer.ets').includes('entry.requiresAccountManager'),
  'SettingsSearchLayer must gate account-only entries behind accountManagerEnabled');
assert.ok(readEntry('pages/DataSync.ets').includes('this.accountManagerEnabled'),
  'DataSync must guide user to PluginManager when account login plugin is not enabled');
assert.ok(readEntry('account/HuaweiAccountService.ets').includes('AccountSessionStore.isAccountPluginEnabled()'),
  'HuaweiAccountService must gate login/refresh/renew behind account plugin');
assert.ok(readEntry('account/AccountCredentialService.ets').includes('AccountSessionStore.isAccountPluginEnabled()'),
  'AccountCredentialService must gate register/login/recover behind account plugin');
assert.ok(readEntry('pages/PluginManager.ets').includes('PluginAccountBridge.subscribePanelClose'),
  'PluginManager must subscribe to PluginAccountBridge panel close events');

console.log('plugin-account-check passed');
