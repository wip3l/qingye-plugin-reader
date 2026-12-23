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

const compile = (src) =>
  stripTypeScriptTypes(
    src.replace(/^import\s+[\s\S]*?from\s+['"][^'"]+['"];?\r?\n/gm, '').replace(/^export /gm, ''),
    { mode: 'strip' }
  );

const ctx = vm.createContext({ console });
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
    '\nglobalThis.api = { PluginEngineHost, PluginRegistry };',
  ctx
);

const { PluginEngineHost, PluginRegistry } = ctx.api;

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

function makeSimpleHtmlPlugin(rootDir, id, name, version = '1.0.0') {
  const dir = path.join(rootDir, `${id}-${version}`);
  fs.mkdirSync(path.join(dir, 'assets'), { recursive: true });
  fs.writeFileSync(
    path.join(dir, 'manifest.json'),
    JSON.stringify({
      format: 'qyplugin',
      formatVersion: 1,
      id,
      name,
      version,
      runtime: 'html',
      permissions: ['storage'],
      contributes: {
        tools: [{ id: 'main', title: name, panel: 'assets/index.html' }]
      }
    }),
    'utf8'
  );
  fs.writeFileSync(path.join(dir, 'assets', 'index.html'), '<!doctype html><p>ok</p>', 'utf8');
  const outZip = path.join(rootDir, `${id}-${version}.qyplugin`).replaceAll('\\', '/');
  packPluginDirectory(dir, outZip);
  return outZip;
}

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'qyplugin-sort-group-test-'));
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
    removeShadowBookSource: async () => {}
  };

  PluginRegistry.resetForTests();
  PluginEngineHost.install(mockPort);
  const reg = PluginRegistry.getInstance();
  await reg.ensureInitialized();

  const zA = makeSimpleHtmlPlugin(tmpRoot, 'com.test.alpha', 'Alpha 工具');
  const zB = makeSimpleHtmlPlugin(tmpRoot, 'com.test.beta', 'Beta 工具');
  const zC = makeSimpleHtmlPlugin(tmpRoot, 'com.test.gamma', 'Gamma 工具');

  await reg.commitInstall(await reg.prepareInstall(zA));
  await new Promise((r) => setTimeout(r, 15));
  await reg.commitInstall(await reg.prepareInstall(zB));
  await new Promise((r) => setTimeout(r, 15));
  await reg.commitInstall(await reg.prepareInstall(zC));

  const listIds = () => Array.from(reg.listAll()).map((r) => r.manifest.id);

  // Default order: updatedAt desc
  assert.deepEqual(
    listIds(),
    ['com.test.gamma', 'com.test.beta', 'com.test.alpha']
  );

  // Sort by name ascending & descending
  await reg.setSortPreference('name', true);
  assert.deepEqual(
    listIds(),
    ['com.test.alpha', 'com.test.beta', 'com.test.gamma']
  );
  await reg.setSortPreference('name', false);
  assert.deepEqual(
    listIds(),
    ['com.test.gamma', 'com.test.beta', 'com.test.alpha']
  );

  // Custom reorder + movePluginToTop + movePluginByStep
  await reg.reorderPlugins(['com.test.beta', 'com.test.alpha', 'com.test.gamma']);
  assert.equal(reg.getSortPreference().mode, 'custom');
  assert.deepEqual(
    listIds(),
    ['com.test.beta', 'com.test.alpha', 'com.test.gamma']
  );

  await reg.movePluginToTop('com.test.gamma');
  assert.deepEqual(
    listIds(),
    ['com.test.gamma', 'com.test.beta', 'com.test.alpha']
  );

  await reg.movePluginByStep('com.test.alpha', -1);
  assert.deepEqual(
    listIds(),
    ['com.test.gamma', 'com.test.alpha', 'com.test.beta']
  );

  // Scoped move swaps relative positions within visible subset
  await reg.movePluginByStep('com.test.beta', -1, ['com.test.gamma', 'com.test.beta']);
  assert.deepEqual(
    listIds(),
    ['com.test.beta', 'com.test.alpha', 'com.test.gamma']
  );

  // Custom groups CRUD
  await reg.createCustomGroup('听书常用');
  await reg.createCustomGroup('榜单发现');
  await reg.setPluginGroup('com.test.alpha', '听书常用');
  await reg.setPluginGroup('com.test.beta', '榜单发现');
  assert.deepEqual(Array.from(reg.getCustomGroups()), ['听书常用', '榜单发现']);
  assert.equal(reg.getPlugin('com.test.alpha').group, '听书常用');

  // Rename group updates both list and member records
  await reg.renameCustomGroup('听书常用', '音频工具');
  assert.deepEqual(Array.from(reg.getCustomGroups()), ['音频工具', '榜单发现']);
  assert.equal(reg.getPlugin('com.test.alpha').group, '音频工具');

  // Upgrading a plugin preserves its sortOrder and group
  const zA2 = makeSimpleHtmlPlugin(tmpRoot, 'com.test.alpha', 'Alpha 工具', '1.1.0');
  await reg.commitInstall(await reg.prepareInstall(zA2));
  assert.equal(reg.getPlugin('com.test.alpha').group, '音频工具');
  assert.deepEqual(
    listIds(),
    ['com.test.beta', 'com.test.alpha', 'com.test.gamma']
  );

  // Persistence reload keeps sortMode, order, and groups
  await reg.reloadFromPersistence();
  assert.equal(reg.getSortPreference().mode, 'custom');
  assert.deepEqual(Array.from(reg.getCustomGroups()), ['音频工具', '榜单发现']);
  assert.deepEqual(
    listIds(),
    ['com.test.beta', 'com.test.alpha', 'com.test.gamma']
  );
  assert.equal(reg.getPlugin('com.test.alpha').group, '音频工具');

  // Delete group unassigns members without uninstalling plugins
  await reg.deleteCustomGroup('音频工具');
  assert.deepEqual(Array.from(reg.getCustomGroups()), ['榜单发现']);
  assert.equal(reg.getPlugin('com.test.alpha').group, '');
  assert.equal(reg.listAll().length, 3);
} finally {
  fs.rmSync(tmpRoot, { recursive: true, force: true });
}

// Static sanity check on PluginManager.ets
const mgrSrc = fs.readFileSync(path.join(projectRoot, 'entry/src/main/ets/pages/PluginManager.ets'), 'utf8');
assert.ok(mgrSrc.includes('groupManagerSheetContent'), 'PluginManager must include group manager sheet');
assert.ok(mgrSrc.includes('groupPickerSheetContent'), 'PluginManager must include group picker sheet');
assert.ok(mgrSrc.includes('movePluginByStep'), 'PluginManager must support manual reorder');

console.log('plugin-manager-sort-group-check passed');
