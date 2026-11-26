import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { stripTypeScriptTypes } from 'node:module';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');
const source = (name) => stripTypeScriptTypes(
  read(`entry/src/main/ets/${name}`)
    .replace(/^import\s+[\s\S]*?\s+from\s+['"][^'"]+['"];?\r?$/gm, '')
    .replace(/\bexport /g, ''), { mode: 'transform' });
let saved = 'default';
let current = 'default';
let enabled = '';
let queries = 0;
const calls = [];
let failSet = false;
let failSave = false;
let failQuery = false;
let deferredSet = null;
const appConfig = JSON.parse(read('AppScope/app.json5')).app;
const manifest = appConfig.alternateIcons || [];
const snapshot = () => enabled ? [{ iconName: enabled, iconId: 1, enabled: true }] : [];
const sandbox = {
  console: { warn() {} },
  $r: (name) => name,
  deviceInfo: { sdkApiVersion: 26 },
  AccountSessionStore: { hasOwnedEntitlement: () => false },
  ThemeAccessPolicy: { accessibleBubbleStyle: (style) => style || 'qq-soft' },
  ThemePackRegistry: { isPackId: () => false, get: () => null, has: () => false },
  AppIconSettings: class { iconId = 'default'; },
  AppIconSettingsStore: {
    DEFAULT_ICON_ID: 'default',
    normalizeIconId: () => 'default',
    applyToStorage: (settings) => { current = settings.iconId; },
    save: async (_, settings) => {
      if (failSave) throw new Error('disk unavailable');
      saved = settings.iconId;
    }
  },
  bundleManager: {
    getAlternateIcons: async () => {
      queries++;
      if (failQuery) throw new Error('no alternate icons configured');
      return snapshot();
    },
    setAlternateIcon: async (name) => {
      calls.push(name);
      if (failSet) throw new Error('system rejected switch');
      if (deferredSet) await deferredSet;
      assert(name === '', 'Only resetting to default icon is allowed');
      enabled = name;
    }
  }
};
vm.createContext(sandbox);
vm.runInContext(
  source('theme/share/ThemePackageFormat.ts') + '\n' +
  source('theme/ThemeModels.ets') + '\n' +
  source('theme/BuiltinThemeRegistry.ets') + '\n' +
  source('utils/AppIconManager.ets') +
  '\nglobalThis.manager = AppIconManager; globalThis.themes = BuiltinThemeRegistry.all();', sandbox);
const manager = sandbox.manager;
const option = (id) => manager.optionById(id);
const files = fs.readdirSync(path.join(root, 'AppScope/resources/base/media'));
const entryFiles = fs.readdirSync(path.join(root, 'entry/src/main/resources/base/media'));
function assertResource(resource, appScopeOnly = true) {
  const stem = resource.replace(/^\$media:|^app\.media\./, '');
  const names = appScopeOnly ? files : [...files, ...entryFiles];
  const file = names.find((name) => name.slice(0, name.lastIndexOf('.')) === stem);
  assert(file, `Missing resource ${resource}`);
  if (file.endsWith('.json')) {
    const layered = JSON.parse(read(`AppScope/resources/base/media/${file}`))['layered-image'];
    assertResource(layered.background);
    assertResource(layered.foreground);
  }
}
assertResource(appConfig.icon, true);
assert.equal(manifest.length, 0);
assert.equal(manager.OPTIONS.length, 1);
assert.equal(option('default').id, 'default');
assert.equal(option('legacy_removed_icon').id, 'default');
for (const item of manager.OPTIONS) assertResource(item.preview, false);
assert.equal(sandbox.themes.length, 1);
assert.equal(sandbox.themes[0].id, 'plain-default');
for (const theme of sandbox.themes) {
  assert.equal(manager.optionForTheme(theme.id).id, 'default');
}
assert.equal(manager.optionForTheme('custom').title, '默认图标');
assert.equal(manager.optionForTheme('custom').id, 'default');

// Exercise the production color selector with both variants of the default theme.
vm.runInContext(source('theme/ThemeRuntime.ets') + '\nglobalThis.runtime = ThemeRuntime;', sandbox);
const plainDefault = sandbox.themes[0];
function luminance(hex) {
  const rgb = [1, 3, 5].map(start => parseInt(hex.slice(start, start + 2), 16) / 255)
    .map(value => value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4);
  return rgb[0] * .2126 + rgb[1] * .7152 + rgb[2] * .0722;
}
function contrast(a, b) {
  const x = luminance(a), y = luminance(b);
  return (Math.max(x, y) + .05) / (Math.min(x, y) + .05);
}
for (const variant of [plainDefault.light, plainDefault.dark]) {
  for (const background of [variant.colors.pageColor, variant.colors.cardColor]) {
    for (const foreground of [variant.colors.primaryTextColor, variant.colors.subTextColor, variant.colors.accentColor]) {
      assert(contrast(background, foreground) >= 4.5, `Insufficient theme text contrast: ${background}/${foreground}`);
    }
  }
  for (const background of [variant.colors.accentColor, variant.colors.buttonColor, variant.colors.dangerColor]) {
    assert(contrast(background, sandbox.runtime.onAccentColor(background)) >= 4.5);
  }
  assert(contrast(variant.reader.backgroundColor, variant.reader.textColor) >= 7);
}
assert.equal(sandbox.runtime.onAccentColor(), '#FFFFFF', 'Preserve existing callers without an explicit fill');

// Old devices must never call the new APIs, including the default-icon path.
sandbox.deviceInfo.sdkApiVersion = 25;
await manager.syncCurrentIcon({});
await assert.rejects(manager.applyIcon({}, option('default')), /该能力需要鸿蒙7及以上/);
assert.equal(queries, 0);
assert.equal(calls.length, 0);
assert.equal(current, 'default');
sandbox.deviceInfo.sdkApiVersion = 26;

// Resetting when already default is a no-op; resetting a stale system icon calls setAlternateIcon('').
await manager.applyIcon({}, option('default'));
assert.equal(calls.length, 0, 'Resetting the default icon when none is enabled must be a no-op');
enabled = 'stale_icon';
await manager.syncCurrentIcon({});
assert.equal(current, 'default', 'Normalized settings store maps removed icon ids back to default');
await manager.applyIcon({}, option('default'));
assert.equal(enabled, '');
assert.equal(calls.at(-1), '');
assert.equal(saved, 'default');

// Graceful handling when bundleManager.getAlternateIcons throws with empty alternateIcons config.
failQuery = true;
await manager.syncCurrentIcon({});
await manager.applyIcon({}, option('default'));
failQuery = false;

// Concurrent switch guard and disk-failure resilience.
enabled = 'stale_icon';
let finishSet;
deferredSet = new Promise((resolve) => { finishSet = resolve; });
const change = manager.applyIcon({}, option('default'));
await assert.rejects(manager.applyIcon({}, option('default')), /正在切换/);
finishSet();
await change;
deferredSet = null;
enabled = 'stale_icon';
failSave = true;
await manager.applyIcon({}, option('default'));
assert.equal(enabled, '');
assert.equal(current, 'default', 'Successful system state survives disk failure');

const page = read('entry/src/main/ets/pages/ThemeSettings.ets');
assert(page.indexOf("this.themeApplyToggleRow('icon')") > page.indexOf("this.themeApplyToggleRow('cover')"));
assert(page.includes('this.applyDialogApplyIcon = false;'), 'applying a theme keeps the desktop icon unless the user opts in');
assert(page.includes('choice.applyIcon = this.applyDialogApplyIcon;'));
assert(page.includes('if (choice.applyIcon)'));
assert(page.includes('AppIconManager.optionById(this.appIconId).preview'));
assert(page.includes('AppIconManager.optionForTheme(theme.id).preview'));
assert(!read('entry/src/main/ets/utils/AppIconManager.ets').includes('@kit.AppGalleryKit'));
console.log(`App icon checks passed: ${manifest.length} alternate icons, ${sandbox.themes.length} default theme, API gating, reset/reconciliation/concurrency paths.`);
