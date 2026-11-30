#!/usr/bin/env node
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { stripTypeScriptTypes } from 'node:module';
import { projectRoot, readEtsModule } from './lib/ets-module-staging.mjs';
import { validatePluginDirectory } from '../tools/plugin-sdk/cli/qyplugin.mjs';

function readProjectFile(rel) {
  const abs = path.join(projectRoot, rel);
  assert.ok(fs.existsSync(abs), `Missing required file: ${rel}`);
  return fs.readFileSync(abs, 'utf8');
}

const stripImportsAndExports = (src) =>
  stripTypeScriptTypes(
    src
      .replace(/^import[\s\S]*?from\s+['"][^'"]+['"];\r?\n/gm, '')
      .replace(/^export\s+/gm, ''),
    { mode: 'strip' }
  );

// 1. HomeTabBarSettingsStore accepts built-in (including plugin_hub) + valid plugin homeTab IDs and rejects invalid values
const ctx = vm.createContext({
  console,
  HexColor: { alpha: () => 255, withOpacity: (c) => c },
  AppStorage: { setOrCreate: () => {}, get: () => 0 }
});
vm.runInContext(
  stripImportsAndExports(readEtsModule('spec/PluginManifest.ts')) +
    '\n' +
    stripImportsAndExports(readProjectFile('entry/src/main/ets/utils/HomeTabBarSettingsStore.ets')) +
    '\n' +
    stripImportsAndExports(readProjectFile('entry/src/main/ets/utils/PluginHubStateStore.ets')) +
    '\nglobalThis.api = { HomeTabBarSettingsStore, PluginHubStateStore, buildPluginHomeTabId, parsePluginHomeTabId, isPluginHomeTabId };',
  ctx
);

const { HomeTabBarSettingsStore, PluginHubStateStore, buildPluginHomeTabId } = ctx.api;
assert.equal(HomeTabBarSettingsStore.normalizeExtraTab('none'), 'none');
assert.equal(HomeTabBarSettingsStore.normalizeExtraTab('listen'), 'listen');
assert.equal(HomeTabBarSettingsStore.normalizeExtraTab('footprint'), 'footprint');
assert.equal(HomeTabBarSettingsStore.normalizeExtraTab('plugin_hub'), 'plugin_hub');
assert.equal(HomeTabBarSettingsStore.isPluginExtraTab('plugin_hub'), false);
const pomoId = buildPluginHomeTabId('io.qingye.sample.pomodoro', 'pomodoro_tab');
const dictId = buildPluginHomeTabId('io.qingye.sample.jsdict', 'vocab_tab');
assert.equal(HomeTabBarSettingsStore.normalizeExtraTab(pomoId), pomoId);
assert.equal(HomeTabBarSettingsStore.isPluginExtraTab(pomoId), true);
assert.equal(HomeTabBarSettingsStore.isPluginExtraTab('listen'), false);
assert.equal(HomeTabBarSettingsStore.normalizeExtraTab('plugin:bad:../escape'), 'none');
assert.equal(HomeTabBarSettingsStore.normalizeExtraTab('unknown_tab'), 'none');

assert.deepEqual(
  [...PluginHubStateStore.parseIdList(JSON.stringify([pomoId, 'invalid', pomoId, dictId]), 8)],
  [pomoId, dictId]
);

// 2. CLI validator enforces homeTabs icon & panel existence and duplicate IDs
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'qyplugin-hometab-check-'));
try {
  fs.mkdirSync(path.join(tmpDir, 'assets'), { recursive: true });
  fs.writeFileSync(path.join(tmpDir, 'assets/index.html'), '<html></html>');
  fs.writeFileSync(
    path.join(tmpDir, 'manifest.json'),
    JSON.stringify({
      format: 'qyplugin',
      formatVersion: 1,
      id: 'io.qingye.test.cli.hometab',
      name: 'CLI HomeTab Test',
      version: '1.0.0',
      runtime: 'html',
      contributes: {
        homeTabs: [
          {
            id: 'note_tab',
            title: '笔记',
            icon: 'assets/missing.svg',
            panel: 'assets/index.html'
          }
        ]
      }
    })
  );
  const missingIconRes = validatePluginDirectory(tmpDir);
  assert.equal(missingIconRes.valid, false);
  assert.ok(missingIconRes.errors.some((e) => e.includes('图标文件不存在')));

  fs.writeFileSync(path.join(tmpDir, 'assets/missing.svg'), '<svg></svg>');
  const okRes = validatePluginDirectory(tmpDir);
  assert.equal(okRes.valid, true, okRes.errors.join('; '));
} finally {
  fs.rmSync(tmpDir, { recursive: true, force: true });
}

// 3. Example plugins expose homeTabs and pass CLI validation
for (const sample of ['sample-html-pomodoro', 'sample-js-dict', 'sample-html-whitenoise', 'sample-js-podcast', 'sample-js-reading-bgm']) {
  const dir = path.join(projectRoot, 'tools/plugin-sdk/examples', sample);
  const res = validatePluginDirectory(dir);
  assert.equal(res.valid, true, `${sample} failed: ${res.errors.join('; ')}`);
  assert.ok(Array.isArray(res.manifest.contributes.homeTabs) && res.manifest.contributes.homeTabs.length > 0,
    `${sample} should declare contributes.homeTabs`);
}

// 4. Host wiring verification across entry & pluginengine
assert.ok(readProjectFile('entry/src/main/resources/base/media/ic_tab_plugin.svg').includes('<svg'));

const appHost = readProjectFile('entry/src/main/ets/core/plugin/AppPluginHost.ets');
assert.ok(appHost.includes('PluginHomeTabBridge.install()'));

const bridge = readProjectFile('entry/src/main/ets/core/plugin/PluginHomeTabBridge.ets');
assert.ok(bridge.includes('reg.getHomeTabs()'));
assert.ok(bridge.includes('prepareInitialDataJson'));
assert.ok(bridge.includes("ic_tab_plugin"));

const indexPage = readProjectFile('entry/src/main/ets/pages/Index.ets');
assert.ok(indexPage.includes('PluginHomeTabPage'));
assert.ok(indexPage.includes('PluginHomeTabBridge'));
assert.ok(indexPage.includes('onPluginRegistryChanged'));
assert.ok(indexPage.includes('extraTabKeySegment'));

const appearance = readProjectFile('entry/src/main/ets/pages/AppearanceSettings.ets');
assert.ok(appearance.includes('PluginHomeTabBridge'));
assert.ok(appearance.includes('extraTabSelectOptions'));
assert.ok(appearance.includes('extraTabDescription'));

const themeScene = readProjectFile('entry/src/main/ets/components/theme/ThemeDetailScene.ets');
assert.ok(themeScene.includes('PluginHomeTabBridge'));
assert.ok(themeScene.includes('tabIcon('));

const manager = readProjectFile('entry/src/main/ets/pages/PluginManager.ets');
assert.ok(manager.includes('togglePinHomeTab'));
assert.ok(manager.includes('c.homeTabs'));

const sandbox = readProjectFile('entry/src/main/ets/components/plugin/PluginSandboxWebView.ets');
assert.ok(sandbox.includes('--qy-safe-bottom'));
assert.ok(sandbox.includes('reloadNonce'));

const homeTabPage = readProjectFile('entry/src/main/ets/components/home/PluginHomeTabPage.ets');
assert.ok(homeTabPage.includes('PluginSandboxWebView'));
assert.ok(homeTabPage.includes('bottomBarOverlapHeight'));

const hubContent = readProjectFile('entry/src/main/ets/components/home/PluginHubContent.ets');
assert.ok(hubContent.includes('PluginHubStateStore'));
assert.ok(hubContent.includes('最近使用'));
assert.ok(hubContent.includes('我的常用'));
assert.ok(hubContent.includes("@StorageProp('pluginHubStateRevision') @Watch('syncHubData')"));
assert.ok(hubContent.includes('@State pinnedTabItems'));
assert.ok(hubContent.includes('this.gridItems(section)'));
assert.ok(hubContent.includes('this.sectionCountText(section)'));
assert.ok(!hubContent.includes('iconGridCard(items:'), 'iconGridCard must read reactive @State inside @Builder instead of pass-by-value array');
assert.ok(!hubContent.includes('sectionHeader(title: string, countText: string)'), 'sectionHeader must read reactive count inside @Builder instead of pass-by-value string');

const hubTabPage = readProjectFile('entry/src/main/ets/components/home/PluginHubTabPage.ets');
assert.ok(hubTabPage.includes('PluginHubContent'));
assert.ok(hubTabPage.includes('PluginMiniAppSheet'));
assert.ok(hubTabPage.includes('pages/PluginMiniAppPage'));

const miniAppSheet = readProjectFile('entry/src/main/ets/components/plugin/PluginMiniAppSheet.ets');
assert.ok(miniAppSheet.includes('onExpandFullPage'));
assert.ok(miniAppSheet.includes('PluginSandboxWebView'));

const miniAppPage = readProjectFile('entry/src/main/ets/pages/PluginMiniAppPage.ets');
assert.ok(miniAppPage.includes('PluginSandboxWebView'));
assert.ok(miniAppPage.includes('PluginHubStateStore'));

const mainPages = readProjectFile('entry/src/main/resources/base/profile/main_pages.json');
assert.ok(mainPages.includes('pages/PluginMiniAppPage'));

const bookshelf = readProjectFile('entry/src/main/ets/components/home/BookshelfPage.ets');
assert.ok(bookshelf.includes('shelfPluginHubButton'));
assert.ok(bookshelf.includes('pluginHubDrawerSheet'));
assert.ok(bookshelf.includes('pluginMiniAppRunnerSheet'));
const drawerMatch = bookshelf.match(/@Builder\s+pluginHubDrawerSheet\(\)/);
assert.ok(drawerMatch && drawerMatch.index !== undefined);
const drawerSnippet = bookshelf.slice(drawerMatch.index, drawerMatch.index + 2000);
assert.ok(drawerSnippet.includes('top: AppSpacing.XXL'), 'pluginHubDrawerSheet header should keep comfortable top padding');
assert.ok(drawerSnippet.includes('.alignItems(VerticalAlign.Center)'), 'pluginHubDrawerSheet header should vertically center title and controls');

const entryAbility = readProjectFile('entry/src/main/ets/entryability/EntryAbility.ets');
assert.ok(entryAbility.includes('PluginHubStateStore.load'));

assert.ok(indexPage.includes('PluginHubTabPage'));
assert.ok(indexPage.includes('EXTRA_HUB'));
assert.ok(appearance.includes('EXTRA_HUB'));
assert.ok(themeScene.includes('EXTRA_HUB'));

console.log('plugin-home-tab-check passed');
