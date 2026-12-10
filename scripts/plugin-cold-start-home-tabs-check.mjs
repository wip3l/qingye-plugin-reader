#!/usr/bin/env node
// 回归：冷启动时插件清单读完就要通知界面，不能等影子书源同步（书源多时很慢、甚至卡住）。
// 1.1.2 反馈：底栏里的插件页签、轻应用冷启动后不显示，装任意插件触发一次刷新才出现。
// 另含：点击区域九宫格至少保留一个“菜单”格。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { stripTypeScriptTypes } from 'node:module';
import { projectRoot, readEtsModule } from './lib/ets-module-staging.mjs';

const compile = (src) =>
  stripTypeScriptTypes(
    src.replace(/^import\s+[\s\S]*?from\s+['"][^'"]+['"];?\r?\n/gm, '').replace(/^export /gm, ''),
    { mode: 'strip' }
  );

const ctx = vm.createContext({ console, setTimeout, clearTimeout });
vm.runInContext(
  [
    'spec/PluginManifest.ts',
    'package/ZipArchivePrecheck.ts',
    'host/PluginHostPort.ts',
    'package/PluginSignature.ts',
    'package/PluginTrustPolicy.ts',
    'package/PluginPackageInstaller.ts',
    'host/PluginCapabilityGuard.ts',
    'runtime/PluginSessionPool.ts',
    'registry/PluginRegistry.ts'
  ].map((m) => compile(readEtsModule(m))).join('\n') +
    '\nglobalThis.api = { PluginEngineHost, PluginRegistry };',
  ctx
);
const { PluginEngineHost, PluginRegistry } = ctx.api;

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'qyplugin-cold-start-'));
try {
  const pluginsRoot = path.join(tmpRoot, 'plugins').replaceAll('\\', '/');
  const tabDir = `${pluginsRoot}/com.test.rank`;
  const csDir = `${pluginsRoot}/com.test.source`;
  fs.mkdirSync(`${tabDir}/assets`, { recursive: true });
  fs.mkdirSync(`${csDir}/src`, { recursive: true });
  const now = Date.now();
  const persisted = {
    version: 1,
    plugins: [
      {
        manifest: {
          format: 'qyplugin', formatVersion: 1, id: 'com.test.rank', name: '榜单', version: '1.0.0',
          runtime: 'html', permissions: ['storage'],
          contributes: { homeTabs: [{ id: 'main', title: '榜单', panel: 'assets/index.html' }] }
        },
        installDir: tabDir, enabled: true, installedAt: now, updatedAt: now, settings: {}, signer: ''
      },
      {
        manifest: {
          format: 'qyplugin', formatVersion: 1, id: 'com.test.source', name: '书源插件', version: '1.0.0',
          runtime: 'js', main: 'src/index.js', permissions: ['network'], domains: ['api.example.com'],
          contributes: {
            contentSources: [{ id: 'text', name: '小说', mediaType: 'text', handlers: { search: 's', detail: 'd', toc: 't', content: 'c' } }]
          }
        },
        installDir: csDir, enabled: true, installedAt: now, updatedAt: now, settings: {}, signer: ''
      }
    ]
  };

  let syncCalls = 0;
  let releaseSync = null;
  const mockPort = {
    pluginsRootDir: () => pluginsRoot,
    tempRootDir: () => `${tmpRoot}/temp`,
    platformName: () => 'node',
    isDarkMode: () => false,
    isWebParseEnabled: () => false,
    exists: async (p) => fs.existsSync(p),
    mkdirs: async (p) => fs.mkdirSync(p, { recursive: true }),
    loadRegistryJson: async () => JSON.stringify(persisted),
    saveRegistryJson: async () => {},
    // 模拟书源很多时的影子书源同步：一直不返回，直到测试放行。
    syncShadowBookSource: () => {
      syncCalls++;
      return new Promise((resolve) => { releaseSync = () => resolve(true); });
    },
    removeShadowBookSource: async () => {}
  };

  PluginRegistry.resetForTests();
  PluginEngineHost.install(mockPort);
  const reg = PluginRegistry.getInstance();
  const revisions = [];
  reg.subscribe((rev) => revisions.push(rev));
  const startRev = reg.getRevision();

  // 影子书源同步挂起时，初始化仍须完成并通知界面。
  const settled = await Promise.race([
    reg.ensureInitialized().then(() => 'done'),
    new Promise((r) => setTimeout(() => r('timeout'), 1000))
  ]);
  assert.equal(settled, 'done', 'ensureInitialized 不能被影子书源同步拖住');
  assert.equal(reg.isInitialized(), true);
  assert.ok(reg.getRevision() > startRev, '读完插件清单必须立即 bump revision');
  assert.equal(revisions.length, 1);
  assert.deepEqual(Array.from(reg.getHomeTabs(), (t) => t.contribution.id), ['main'], '底栏插件页签冷启动即可取到');

  // 后台同步仍会跑；有改动时再通知一次。
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(syncCalls, 1);
  releaseSync();
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(revisions.length, 2, '影子书源有改动时同步完再 bump 一次');

  // 同步返回 false（无改动）时不再额外 bump。
  mockPort.syncShadowBookSource = async () => false;
  revisions.length = 0;
  await reg.reloadFromPersistence();
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(revisions.length, 1, '影子书源无改动时只通知一次');
} finally {
  fs.rmSync(tmpRoot, { recursive: true, force: true });
}

// PluginHomeTabBridge：清单未读完时不把空结果记进缓存。
const bridgeSrc = fs.readFileSync(path.join(projectRoot, 'entry/src/main/ets/core/plugin/PluginHomeTabBridge.ets'), 'utf8');
assert.match(bridgeSrc, /cacheRevision = reg\.isInitialized\(\) \? rev : -1/);

// 点击区域：没有菜单格时把正中间放回菜单。
const storeSrc = fs.readFileSync(path.join(projectRoot, 'entry/src/main/ets/utils/ReaderSettingsStore.ets'), 'utf8');
const at = storeSrc.search(/^ {2}static normalizeTapZoneActions\(/m);
assert.ok(at >= 0, 'normalizeTapZoneActions 必须是 static 且可被对话框复用');
const body = storeSrc.slice(at, storeSrc.indexOf('\n  }', at) + 4);
const Store = vm.runInNewContext(stripTypeScriptTypes(
  `class ReaderSettingsStore { static TAP_ACTION_MENU = 1; static TAP_ZONE_CENTER_INDEX = 4; ${body} }; ReaderSettingsStore`
));
assert.equal(Store.normalizeTapZoneActions('3,3,2,3,1,2,2,2,2'), '3,3,2,3,1,2,2,2,2');
assert.equal(Store.normalizeTapZoneActions('3,2,2,3,2,2,2,2,2'), '3,2,2,3,1,2,2,2,2');
assert.equal(Store.normalizeTapZoneActions('0,0,0,0,0,0,0,0,0'), '0,0,0,0,1,0,0,0,0');
assert.equal(Store.normalizeTapZoneActions('1,2,2,2,2,2,2,2,2'), '1,2,2,2,2,2,2,2,2', '别处有菜单格时不改');

const dialogSrc = fs.readFileSync(path.join(projectRoot, 'entry/src/main/ets/components/TapZoneSettingsDialog.ets'), 'utf8');
assert.match(dialogSrc, /menuCount\(list\) <= 1/, '对话框不允许把最后一个菜单格改走');
assert.match(dialogSrc, /ReaderSettingsStore\.normalizeTapZoneActions\(actions\)/);

console.log('plugin-cold-start-home-tabs-check passed');
