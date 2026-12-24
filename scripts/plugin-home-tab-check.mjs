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

// 1b. V2 multi-slot layout migration, 3-slot cap, visibility, pin/unpin, and prune
{
  // Legacy migration (webParseEnabled=true, extra='listen') -> [bookshelf, explore, listen, mine]
  const migrated = HomeTabBarSettingsStore.parseLayout('', 'listen', true);
  assert.deepEqual([...migrated.items.map((x) => `${x.id}:${x.visible}`)], ['explore:true', 'listen:true']);
  assert.deepEqual(
    [...HomeTabBarSettingsStore.resolveHomeTabIds('', 'listen', true, () => true)],
    ['bookshelf', 'explore', 'listen', 'mine']
  );
  // Offline legacy migration (webParseEnabled=false, extra='plugin_hub') -> [bookshelf, plugin_hub, mine]
  assert.deepEqual(
    [...HomeTabBarSettingsStore.resolveHomeTabIds('', 'plugin_hub', false, () => true)],
    ['bookshelf', 'plugin_hub', 'mine']
  );
  // Custom layout with hidden explore + 2 plugin tabs (3 middle slots, explore hidden -> 4 visible tabs)
  const rawV2 = JSON.stringify({
    version: 2,
    userCustomized: true,
    items: [
      { id: 'explore', visible: false },
      { id: pomoId, visible: true },
      { id: dictId, visible: true },
      { id: 'listen', visible: true } // 4th item must be truncated by MAX_MIDDLE_ITEMS=3
    ]
  });
  const parsedV2 = HomeTabBarSettingsStore.parseLayout(rawV2, 'none', true);
  assert.equal(parsedV2.items.length, 3);
  assert.deepEqual(
    [...HomeTabBarSettingsStore.resolveHomeTabIds(rawV2, 'none', true, (id) => id === pomoId || id === dictId)],
    ['bookshelf', pomoId, dictId, 'mine']
  );
  // Unavailable plugin tab is filtered out of resolved bottom bar without touching books/mine locks
  assert.deepEqual(
    [...HomeTabBarSettingsStore.resolveHomeTabIds(rawV2, 'none', true, (id) => id === pomoId)],
    ['bookshelf', pomoId, 'mine']
  );
  // All middle items hidden -> 2 locked tabs [bookshelf, mine]
  const allHidden = JSON.stringify({ version: 2, userCustomized: true, items: [{ id: 'explore', visible: false }] });
  assert.deepEqual([...HomeTabBarSettingsStore.resolveHomeTabIds(allHidden, 'none', true, () => true)], ['bookshelf', 'mine']);
  // isTabPinned reflects V2 layout
  assert.equal(HomeTabBarSettingsStore.isTabPinned(rawV2, 'none', true, pomoId), true);
  assert.equal(HomeTabBarSettingsStore.isTabPinned(rawV2, 'none', true, 'listen'), false);
}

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

  // Verify slot='toolsOnly' passes and invalid slot fails
  const manifestObj = JSON.parse(fs.readFileSync(path.join(tmpDir, 'manifest.json'), 'utf8'));
  manifestObj.contributes.homeTabs[0].slot = 'toolsOnly';
  fs.writeFileSync(path.join(tmpDir, 'manifest.json'), JSON.stringify(manifestObj));
  const toolsOnlyRes = validatePluginDirectory(tmpDir);
  assert.equal(toolsOnlyRes.valid, true, toolsOnlyRes.errors.join('; '));

  manifestObj.contributes.homeTabs[0].slot = 'invalidSlot';
  fs.writeFileSync(path.join(tmpDir, 'manifest.json'), JSON.stringify(manifestObj));
  const badSlotRes = validatePluginDirectory(tmpDir);
  assert.equal(badSlotRes.valid, false);
  assert.ok(badSlotRes.errors.some((e) => e.includes('slot')));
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
assert.ok(appHost.includes('PluginHomeTabBridge.install('));

const bridge = readProjectFile('entry/src/main/ets/core/plugin/PluginHomeTabBridge.ets');
assert.ok(bridge.includes('reg.getHomeTabs()'));
assert.ok(bridge.includes('prepareInitialDataJson'));
assert.ok(bridge.includes("ic_tab_plugin"));
assert.ok(bridge.includes('listBottomBarCandidateTabs'));
assert.ok(bridge.includes('getBottomBarState'));

// 4b. 底栏图标键：主题包给页签换了图标，键要跟着变，首页和几处预览才会重建那一格；切换页签时键不变。
{
  const icons = new Map();
  const bridgeCtx = vm.createContext({
    console,
    AppStorage: { get: () => undefined },
    $r: (name) => ({ id: name, type: 20000 }),
    ThemeAssetRegistry: {
      pluginTabIcon: (_pack, pluginId, _tab, selected) => icons.get(`${pluginId}|${selected}`) || '',
      navigationIcon: (_pack, tabId, selected) =>
        icons.get(`${tabId}|${selected}`) || { id: `${tabId}_${selected}`, type: 20000 }
    },
    WebParseSettingsStore: { isNoticeAccepted: () => true },
    PluginRegistry: { getInstance: () => ({ getRevision: () => 1, getHomeTabs: () => [], isInitialized: () => true }) },
    HomeTabBarSettingsStore
  });
  vm.runInContext(
    stripImportsAndExports(readEtsModule('spec/PluginManifest.ts')) + '\n' + stripImportsAndExports(bridge) +
      '\nglobalThis.PluginHomeTabBridge = PluginHomeTabBridge;', bridgeCtx);
  const keyOf = (tabId) => bridgeCtx.PluginHomeTabBridge.tabIconKey('pack:custom-1', tabId, false);
  for (const [tabId, slot] of [[pomoId, 'io.qingye.sample.pomodoro'], ['bookshelf', 'bookshelf'], ['plugin_hub', 'plugin_hub']]) {
    const before = keyOf(tabId);
    assert.equal(keyOf(tabId), before, `${tabId}: same icons keep the same key`);
    icons.set(`${slot}|false`, 'file://pack/assets/normal.png');
    const uploaded = keyOf(tabId);
    assert.notEqual(uploaded, before, `${tabId}: uploading the normal icon must rebuild the cell`);
    icons.set(`${slot}|true`, 'file://pack/assets/selected.png');
    const withSelected = keyOf(tabId);
    assert.notEqual(withSelected, uploaded, `${tabId}: uploading the selected icon must rebuild the cell`);
    icons.set(`${slot}|false`, 'file://pack/assets/replaced.png');
    assert.notEqual(keyOf(tabId), withSelected, `${tabId}: replacing an icon must rebuild the cell`);
  }
  assert.notEqual(keyOf(pomoId), keyOf(dictId), 'keys stay unique per tab');

  // 五处底栏都读素材包版本号（图标包 ID 在传图时不变），并且拿图标键当 ForEach 的键。
  for (const [file, keyCall] of [
    ['pages/Index.ets', '(tabId: string) => this.homeTabIconKey(tabId))'],
    ['pages/Index.ets', 'ForEach([this.homeTabIconKey(tabId)]'],
    ['pages/AppearanceSettings.ets', '(tabId: string) => this.previewTabKey(tabId))'],
    ['pages/HomeTabBarSettings.ets', '(tabId: string) => this.previewTabKey(tabId))'],
    ['components/theme/ThemeDetailScene.ets', '(tabId: string) => this.tabKey(tabId))'],
    ['components/theme/CustomThemePreview.ets', '(tabId: string) => `${this.tabKey(tabId)}_${this.selectedTab()}`)']
  ]) {
    const source = readProjectFile(`entry/src/main/ets/${file}`);
    assert.ok(source.includes(keyCall), `${file}: tab bar cells must be keyed by their icons`);
    assert.ok(source.includes("@StorageProp('installedThemePacksRevision') installedPacksRevision"), `${file}: must follow pack changes`);
    assert.match(source, /this\.installedPacksRevision >= 0 \?\s+PluginHomeTabBridge\.tabIconKey\(/, `${file}: key must read the pack revision`);
  }
}

const indexPage = readProjectFile('entry/src/main/ets/pages/Index.ets');
assert.ok(indexPage.includes('PluginHomeTabPage'));
assert.ok(indexPage.includes('PluginHomeTabBridge'));
assert.ok(indexPage.includes('onPluginRegistryChanged'));
assert.ok(indexPage.includes('extraTabKeySegment'));
assert.ok(indexPage.includes('HomeTabBarSettingsStore.resolveHomeTabIds'));

const appearance = readProjectFile('entry/src/main/ets/pages/AppearanceSettings.ets');
assert.ok(appearance.includes('PluginHomeTabBridge'));
assert.ok(appearance.includes('pages/HomeTabBarSettings'));
assert.ok(appearance.includes('底栏设置'));

const tabBarSettingsPage = readProjectFile('entry/src/main/ets/pages/HomeTabBarSettings.ets');
assert.ok(tabBarSettingsPage.includes('onMove'));
assert.ok(tabBarSettingsPage.includes('MAX_MIDDLE_ITEMS'));
assert.ok(tabBarSettingsPage.includes('saveLayout'));
assert.ok(tabBarSettingsPage.includes('confirmReset'));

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
assert.ok(mainPages.includes('pages/HomeTabBarSettings'));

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
assert.ok(tabBarSettingsPage.includes('EXTRA_HUB'));
assert.ok(themeScene.includes('EXTRA_HUB'));

// homeTabs[].backgroundStyle: transparent —— 面板透明，首页页签与独立页垫主题背景图，Sheet 透出材质底。
{
  const dts = readProjectFile('tools/plugin-sdk/types/qingye.d.ts');
  const doc = readProjectFile('docs/plugin-development.md');
  assert.ok(bridge.includes("resolved.backgroundStyle = item.contribution.backgroundStyle === 'transparent' ? 'transparent' : 'opaque';"),
    'PluginHomeTabBridge must resolve backgroundStyle');
  assert.ok(sandbox.includes("@Prop backgroundStyle: string = 'opaque';") && sandbox.includes('@Prop hostBackdrop: boolean = false;'),
    'PluginSandboxWebView must accept backgroundStyle / hostBackdrop');
  assert.ok(sandbox.includes('.backgroundColor(this.surfaceColor())') &&
    sandbox.includes("return this.isTransparent() ? Color.Transparent : ThemeRuntime.pageColor(this.darkMode);"),
    'transparent panels must clear the Web component and loading overlay backgrounds');
  assert.ok(sandbox.includes('html, body {') && sandbox.includes("const pageBackground = transparent ? 'transparent' : 'var(--qy-page-bg)';"),
    'transparent panels must inject transparent html/body backgrounds');
  assert.ok(sandbox.includes("const rootColorScheme = transparent ? '' :"),
    'transparent panels must not put color-scheme on :root (dark root canvas would hide the backdrop)');
  assert.ok(sandbox.includes('backgroundStyle: backgroundStyle,') && sandbox.includes('hasBackdrop: hasBackdrop,') &&
    sandbox.includes("setAttribute('data-qy-backdrop'"), 'panels must see backgroundStyle / hasBackdrop');
  for (const [name, src] of [['PluginHomeTabPage', homeTabPage], ['PluginMiniAppPage', miniAppPage]]) {
    assert.ok(src.includes('if (this.showsThemeBackdrop()) {') && src.includes('HomeThemeBackdrop({ shelfLayout: this.bookshelfLayoutMode })'),
      `${name} must mount the theme backdrop under transparent panels`);
    assert.ok(src.includes("backgroundStyle: this.isTransparentPanel() ? 'transparent' : 'opaque',") &&
      src.includes('hostBackdrop: this.showsThemeBackdrop(),'), `${name} must pass backgroundStyle to the sandbox`);
  }
  assert.ok(homeTabPage.includes('reveal: this.showsThemeBackdrop() ? 0 : 1'), 'home tab header must let the backdrop show through');
  assert.ok(miniAppSheet.includes("backgroundStyle: this.isTransparentPanel() ? 'transparent' : 'opaque',") &&
    miniAppSheet.includes('.backgroundColor(this.isTransparentPanel() ? Color.Transparent'), 'sheet must clear its container for transparent panels');
  assert.ok(dts.includes("readonly backgroundStyle: 'opaque' | 'transparent';") && dts.includes('readonly hasBackdrop: boolean;'));
  assert.ok(doc.includes('`backgroundStyle`（可选，默认 `"opaque"`）'), 'docs must describe homeTabs backgroundStyle');
}

console.log('plugin-home-tab-check passed');
