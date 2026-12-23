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
    'host/PluginFileCache.ts',
    'host/PluginNetSessions.ts',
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

  // 1.1.2 复现：插件清单先读完、须知确认状态后读到。带在线能力的插件（此处为书源插件的
  // contentSources 页签）在须知未确认时不算启用；须知状态读到后必须补发一次清单变化，否则底栏缓存一直是空的。
  const gatedDir = `${pluginsRoot}/com.test.podcast`;
  fs.mkdirSync(`${gatedDir}/assets`, { recursive: true });
  persisted.plugins.push({
    manifest: {
      format: 'qyplugin', formatVersion: 1, id: 'com.test.podcast', name: '播客', version: '1.0.0',
      runtime: 'html', permissions: ['storage', 'source.read'],
      contributes: { homeTabs: [{ id: 'pod', title: '播客', panel: 'assets/index.html' }] }
    },
    installDir: gatedDir, enabled: true, installedAt: now, updatedAt: now, settings: {}, signer: ''
  });
  let noticeAccepted = false;
  mockPort.isWebParseEnabled = () => noticeAccepted;
  PluginRegistry.resetForTests();
  const reg2 = PluginRegistry.getInstance();
  const revs2 = [];
  reg2.subscribe((rev) => revs2.push(rev));
  reg2.notifyEnabledGateChanged();
  assert.equal(revs2.length, 0, '清单没读完时不通知，读完会自己通知');
  await reg2.ensureInitialized();
  assert.deepEqual(Array.from(reg2.getHomeTabs(), (t) => t.contribution.id), ['main'], '须知未确认时门槛插件不算启用');
  const beforeGate = reg2.getRevision();
  noticeAccepted = true;
  reg2.notifyEnabledGateChanged();
  assert.ok(reg2.getRevision() > beforeGate, '须知状态变化后必须 bump revision，底栏缓存才会重算');
  assert.deepEqual(Array.from(reg2.getHomeTabs(), (t) => t.contribution.id).sort(), ['main', 'pod']);
} finally {
  fs.rmSync(tmpRoot, { recursive: true, force: true });
}

// PluginHomeTabBridge：清单未读完时不把空结果记进缓存。
const bridgeSrc = fs.readFileSync(path.join(projectRoot, 'entry/src/main/ets/core/plugin/PluginHomeTabBridge.ets'), 'utf8');
assert.match(bridgeSrc, /cacheRevision = reg\.isInitialized\(\) \? rev : -1/);
// 缓存键要带上须知确认状态：它变了，门槛插件的页签要出现或撤掉。
assert.match(bridgeSrc, /noticeAccepted === PluginHomeTabBridge\.cacheNoticeAccepted/);
assert.match(bridgeSrc, /cacheNoticeAccepted = noticeAccepted/);

// WebParseSettingsStore：须知确认状态一变就通知插件清单订阅方；load 读到须知后先记下再等插件清单。
const webParseSrc = fs.readFileSync(path.join(projectRoot, 'entry/src/main/ets/utils/WebParseSettingsStore.ets'), 'utf8');
assert.match(webParseSrc, /prevAccepted !== WebParseSettingsStore\.noticeAcceptedCached\) \{\s*registry\.notifyEnabledGateChanged\(\)/);
const loadAt = webParseSrc.indexOf('static async load(');
const loadBody = webParseSrc.slice(loadAt, webParseSrc.indexOf('\n  }', loadAt));
assert.ok(loadBody.indexOf('noticeAcceptedCached =') < loadBody.indexOf('ensureInitialized()'),
  'load 要在等插件清单之前记下须知状态');

// 首页伴生条：外层不能是 Transparent，否则点伴生条时触摸会漏给下面的插件页签（Web 直接吃原始触摸）。
const indexSrc = fs.readFileSync(path.join(projectRoot, 'entry/src/main/ets/pages/Index.ets'), 'utf8');
const accAt = indexSrc.indexOf('  globalTtsAccessory() {');
const accBody = indexSrc.slice(accAt, indexSrc.indexOf('\n  }', accAt));
assert.ok(accAt >= 0);
assert.doesNotMatch(accBody, /HitTestMode\.Transparent/, '伴生条外层不能透传触摸');
assert.match(accBody, /\.responseRegion\(\{[\s\S]*?y: this\.globalTtsAccessoryDropOffset\(\)[\s\S]*?height: this\.globalTtsAccessoryHeight\(\)/);
const compatAt = indexSrc.indexOf('  globalTtsCompatAccessory() {');
const compatBody = indexSrc.slice(compatAt, indexSrc.indexOf('\n  }', compatAt));
assert.doesNotMatch(compatBody, /HitTestMode\.Transparent/, '平铺底栏的伴生条不能再包全屏透传容器');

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
