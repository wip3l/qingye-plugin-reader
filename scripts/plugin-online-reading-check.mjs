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
import { normalizeBookSourceJsonText } from '../tools/plugin-sdk/examples/online-booksource/src/normalizer.js';
import { SETTINGS_SEARCH_ENTRIES, searchSettings } from '../entry/src/main/ets/utils/SettingsSearchIndex.ts';

const compile = (src) =>
  stripTypeScriptTypes(
    src.replace(/^import\s+[\s\S]*?from\s+['"][^'"]+['"];?\r?\n/gm, '').replace(/^export /gm, ''),
    { mode: 'strip' }
  );

// 1. Load pluginengine modules + WebParseSettingsStore.computeEffectiveStates into isolated VM
const webParseStoreSrc = fs.readFileSync(
  path.join(projectRoot, 'entry/src/main/ets/utils/WebParseSettingsStore.ets'),
  'utf8'
);

const ctx = vm.createContext({
  console,
  AppStorage: {
    _map: new Map(),
    get(k) { return this._map.get(k); },
    setOrCreate(k, v) { this._map.set(k, v); }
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
    compile(webParseStoreSrc) +
    '\nglobalThis.api = { validatePluginManifest, inspectPluginZipBytes, PluginEngineHost, PluginRegistry, WebParseSettingsStore, assertPluginCallPermitted, PluginHostDispatcher };',
  ctx
);

const {
  validatePluginManifest,
  inspectPluginZipBytes,
  PluginEngineHost,
  PluginRegistry,
  WebParseSettingsStore,
  assertPluginCallPermitted,
  PluginHostDispatcher
} = ctx.api;

// 2. Verify prebuilt dist/io.qingye.booksource.qyplugin archive integrity
const distPkgPath = path.join(projectRoot, 'tools/plugin-sdk/examples/dist/io.qingye.booksource.qyplugin');
assert.ok(fs.existsSync(distPkgPath), 'Missing prebuilt dist/io.qingye.booksource.qyplugin');
const distEntries = inspectPluginZipBytes(new Uint8Array(fs.readFileSync(distPkgPath)));
assert.ok(distEntries.some((e) => e.path === 'manifest.json'));
assert.ok(distEntries.some((e) => e.path === 'src/index.js'));
assert.ok(distEntries.some((e) => e.path === 'src/normalizer.js'));
assert.ok(distEntries.some((e) => e.path === 'assets/dashboard.html'));

// 3. Verify normalizer ES module (UTF-8 BOM, Markdown code fence, URL whitespace cleanup)
{
  const fenced = '\uFEFF```json\n[\n  { "bookSourceUrl": "  https://example.org  ", "bookSourceName": " 示例源 " }\n]\n```';
  const cleaned = normalizeBookSourceJsonText(fenced, { stripCodeFences: true, trimUrlFields: true });
  assert.equal(cleaned.itemCount, 1);
  const arr = JSON.parse(cleaned.text);
  assert.equal(arr[0].bookSourceUrl, 'https://example.org');
  assert.equal(arr[0].bookSourceName, '示例源');

  const wrapped = '{"value":[{"baseUrl":" https://native.example.org/ ","name":" 原生源 "}]}';
  const cleanedWrapped = normalizeBookSourceJsonText(wrapped, { stripCodeFences: true, trimUrlFields: true });
  assert.equal(cleanedWrapped.itemCount, 1);
  assert.equal(JSON.parse(cleanedWrapped.text).value[0].baseUrl, 'https://native.example.org/');
}

// 4. Verify PluginRegistry + WebParseSettingsStore dual-layer state lifecycle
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

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'qyplugin-online-test-'));
try {
  const pluginsRoot = path.join(tmpRoot, 'plugins').replaceAll('\\', '/');
  const tempRoot = path.join(tmpRoot, 'temp').replaceAll('\\', '/');
  fs.mkdirSync(pluginsRoot, { recursive: true });
  fs.mkdirSync(tempRoot, { recursive: true });

  let persistedRegistry = '';
  let lastOpenedRoute = '';
  let lastSearchKeyword = '';
  const invalidateCalls = [];

  const mockPort = {
    pluginsRootDir: () => pluginsRoot,
    tempRootDir: () => tempRoot,
    platformName: () => 'node',
    isDarkMode: () => false,
    isWebParseEnabled: () => WebParseSettingsStore.isNoticeAccepted(),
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
    getSourceSummary: async () => ({
      totalSources: 12,
      enabledSources: 10,
      nativeSources: 8,
      compatSources: 3,
      pluginSources: 1,
      groupCount: 2,
      onlineBooks: 5
    }),
    openSourceRoute: async (target) => {
      lastOpenedRoute = target;
      return true;
    },
    openGlobalSearch: async (keyword) => {
      lastSearchKeyword = keyword;
      return true;
    },
    invalidatePluginContentSources: async (pluginId, sourceUrls) => {
      invalidateCalls.push(JSON.parse(JSON.stringify([pluginId, sourceUrls])));
    },
    listPluginSources: async (pluginId) => {
      sourceCalls.push(['list', pluginId]);
      return [{ id: 'aaaabbbbccccdddd', name: '起点', group: '榜单', mediaType: 'novel', canSearch: true, canExplore: true, inDiscover: true, isPlugin: false }];
    },
    getPluginSourceExploreMenus: async (pluginId, sourceId) => {
      sourceCalls.push(['menus', pluginId, sourceId]);
      return [{ id: 'm1', title: '月票榜', group: '' }];
    },
    getPluginSourceExploreFilters: async (pluginId, sourceId) => {
      sourceCalls.push(['filters', pluginId, sourceId]);
      return [{ title: '平台', options: ['起点', '番茄'], selected: '起点', kind: 'platform' }];
    },
    setPluginSourceExploreFilter: async (pluginId, sourceId, title, option) => {
      sourceCalls.push(['setFilter', pluginId, sourceId, title, option]);
      return [{ title, options: ['起点', '番茄'], selected: option, kind: 'platform' }];
    },
    explorePluginSource: async (pluginId, sourceId, menuId, page, options) => {
      sourceCalls.push(['explore', pluginId, sourceId, menuId, page]);
      lastExploreOptions = JSON.parse(JSON.stringify(options || {}));
      return { items: [], notice: '', finished: true };
    },
    searchPluginSources: async (pluginId, request) => {
      sourceCalls.push(['search', pluginId, request]);
      return { items: [], notice: '', finished: true };
    },
    openPluginSourceBook: async (pluginId, itemId) => {
      sourceCalls.push(['openBook', pluginId, itemId]);
      return true;
    }
  };
  const sourceCalls = [];
  let lastExploreOptions = null;

  PluginRegistry.resetForTests();
  PluginEngineHost.install(mockPort);
  const reg = PluginRegistry.getInstance();
  reg.subscribe(() => {
    WebParseSettingsStore.syncFromPlugins();
  });
  await reg.ensureInitialized();

  // Bare install: 100% pure local reader
  let state = WebParseSettingsStore.syncFromPlugins();
  assert.equal(state.webParseEnabled, false);
  assert.equal(state.sourceManagerEnabled, false);
  assert.equal(state.noticePending, false);

  // Pack & install io.qingye.booksource
  const packedZip = path.join(tmpRoot, 'booksource.qyplugin').replaceAll('\\', '/');
  packPluginDirectory(path.join(projectRoot, 'tools/plugin-sdk/examples/online-booksource'), packedZip);
  const preview = await reg.prepareInstall(packedZip);
  assert.equal(preview.requiresWebParse, true);
  assert.ok(preview.contributionLabels.some((l) => l.includes('书源管理与在线阅读')));

  // Before notice accepted -> noticePending = true, capabilities still gated
  await reg.commitInstall(preview);
  assert.equal(WebParseSettingsStore.enabled(), false);
  assert.equal(WebParseSettingsStore.sourceManagerEnabled(), false);
  assert.equal(ctx.AppStorage.get('webParseNoticePending'), true);

  // Simulate accepting notice -> both webParseEnabled and sourceManagerEnabled turn true!
  WebParseSettingsStore.noticeAcceptedCached = true;
  state = WebParseSettingsStore.syncFromPlugins();
  assert.equal(state.webParseEnabled, true);
  assert.equal(state.sourceManagerEnabled, true);
  assert.equal(state.noticePending, false);
  assert.equal(reg.getSourceManagers().length, 1);

  // Verify single-site contentSource alone sets webParseEnabled=true, sourceManagerEnabled=false
  const contentOnlyState = WebParseSettingsStore.computeEffectiveStates(true, false, true);
  assert.equal(contentOnlyState.webParseEnabled, true);
  assert.equal(contentOnlyState.sourceManagerEnabled, false);

  // Verify capability guard & host dispatcher for source.getSummary / source.openRoute
  const unprivileged = validatePluginManifest({
    format: 'qyplugin',
    formatVersion: 1,
    id: 'io.qingye.test.nosrcperm',
    name: 'NoSourcePerm',
    version: '1.0.0',
    runtime: 'js',
    main: 'index.js',
    permissions: ['storage', 'reader.content'],
    contributes: {
      contentProcessor: { id: 'cp', title: 'CP', handler: 'h' }
    }
  });
  assert.throws(() => assertPluginCallPermitted(unprivileged, 'source.getSummary', {}, true), /source\.manage/);

  const dispatcher = new PluginHostDispatcher(mockPort, () => ({}), async () => {});
  const booksourceManifest = reg.getPlugin('io.qingye.booksource').manifest;
  const summaryRes = await dispatcher.dispatch(booksourceManifest, pluginsRoot, 'source.getSummary', '{}');
  assert.equal(JSON.parse(summaryRes.metaJson).totalSources, 12);

  const routeRes = await dispatcher.dispatch(
    booksourceManifest,
    pluginsRoot,
    'source.openRoute',
    JSON.stringify({ target: 'BookSource' })
  );
  assert.equal(routeRes.metaJson, 'true');
  assert.equal(lastOpenedRoute, 'BookSource');

  await assert.rejects(
    () => dispatcher.dispatch(booksourceManifest, pluginsRoot, 'source.openRoute', JSON.stringify({ target: 'Settings' })),
    /不支持的书源管理目标页面/
  );

  // source.openSearch：无需权限，只跳转宿主搜索页；关键词清洗，空词/超长/后台管道调用一律拦截
  assert.doesNotThrow(() => assertPluginCallPermitted(unprivileged, 'source.openSearch', { keyword: '庆余年' }, true));
  const searchRes = await dispatcher.dispatch(
    unprivileged,
    pluginsRoot,
    'source.openSearch',
    JSON.stringify({ keyword: '  请勿高考时\n渡劫\u0000 ' }),
    undefined,
    { interactive: true }
  );
  assert.equal(searchRes.metaJson, 'true');
  assert.equal(lastSearchKeyword, '请勿高考时 渡劫');
  await assert.rejects(
    () => dispatcher.dispatch(unprivileged, pluginsRoot, 'source.openSearch', JSON.stringify({ keyword: '   ' })),
    /关键词不能为空/
  );
  await assert.rejects(
    () => dispatcher.dispatch(unprivileged, pluginsRoot, 'source.openSearch', JSON.stringify({ keyword: 'a'.repeat(101) })),
    /最多 100 个字符/
  );
  lastSearchKeyword = '';
  await assert.rejects(
    () => dispatcher.dispatch(
      unprivileged,
      pluginsRoot,
      'source.openSearch',
      JSON.stringify({ keyword: '庆余年' }),
      undefined,
      { interactive: false }
    ),
    /前台交互/
  );
  assert.equal(lastSearchKeyword, '');

  // source.invalidate：无需权限、后台也可调用；只能刷新本插件清单声明的内容源，sourceId 与 handler 注入的一致
  const csHandlers = { search: 's', explore: 'e', detail: 'd', toc: 't', content: 'c' };
  const csManifest = validatePluginManifest({
    format: 'qyplugin',
    formatVersion: 1,
    id: 'io.qingye.test.invalidate',
    name: 'Invalidate',
    version: '1.0.0',
    runtime: 'js',
    main: 'src/index.js',
    permissions: ['network', 'secrets'],
    domains: ['api.example.com'],
    contributes: {
      contentSources: [
        { id: 'book', name: '图书', mediaType: 'text', hasExplore: true, handlers: csHandlers },
        { name: '听书', mediaType: 'audio', hasExplore: true, handlers: csHandlers }
      ]
    }
  });
  const bgCall = { interactive: false };
  let invalidateRes = await dispatcher.dispatch(csManifest, pluginsRoot, 'source.invalidate', '{}', undefined, bgCall);
  assert.equal(invalidateRes.metaJson, 'true');
  assert.deepEqual(invalidateCalls.at(-1), ['io.qingye.test.invalidate',
    ['plugin://io.qingye.test.invalidate/book', 'plugin://io.qingye.test.invalidate/audio']]);
  invalidateRes = await dispatcher.dispatch(csManifest, pluginsRoot, 'source.invalidate',
    JSON.stringify({ sourceId: ' audio ' }), undefined, bgCall);
  assert.equal(invalidateRes.metaJson, 'true');
  assert.deepEqual(invalidateCalls.at(-1), ['io.qingye.test.invalidate', ['plugin://io.qingye.test.invalidate/audio']]);
  const invalidateCount = invalidateCalls.length;
  await assert.rejects(
    () => dispatcher.dispatch(csManifest, pluginsRoot, 'source.invalidate', JSON.stringify({ sourceId: 'comic' })),
    /没有 id 为「comic」的内容源/
  );
  await assert.rejects(
    () => dispatcher.dispatch(csManifest, pluginsRoot, 'source.invalidate', JSON.stringify({ sourceId: 3 })),
    /必须是字符串/
  );
  await assert.rejects(
    () => dispatcher.dispatch(unprivileged, pluginsRoot, 'source.invalidate', '{}'),
    /只能刷新本插件 contentSource/
  );
  assert.equal(invalidateCalls.length, invalidateCount, 'rejected invalidate calls must not reach the host');
  const singleCsManifest = validatePluginManifest({
    format: 'qyplugin',
    formatVersion: 1,
    id: 'io.qingye.test.invalidate_single',
    name: 'InvalidateSingle',
    version: '1.0.0',
    runtime: 'js',
    main: 'src/index.js',
    contributes: { contentSource: { name: '单源', mediaType: 'text', handlers: csHandlers } }
  });
  await dispatcher.dispatch(singleCsManifest, pluginsRoot, 'source.invalidate', '{}');
  assert.deepEqual(invalidateCalls.at(-1), ['io.qingye.test.invalidate_single', ['plugin://io.qingye.test.invalidate_single']]);

  // source.read：列书源 / 发现菜单 / 浏览 / 搜索 / 打开书籍，权限、参数校验与前台交互限制
  const readerManifest = validatePluginManifest({
    format: 'qyplugin',
    formatVersion: 1,
    id: 'io.qingye.test.source_reader',
    name: 'SourceReader',
    version: '1.0.0',
    runtime: 'html',
    permissions: ['source.read', 'storage'],
    contributes: { homeTabs: [{ id: 'rank', title: '榜单', panel: 'assets/index.html' }] }
  });
  assert.ok(readerManifest.permissions.includes('source.read'));
  for (const method of ['source.list', 'source.exploreMenus', 'source.exploreFilters', 'source.setExploreFilter',
    'source.explore', 'source.search', 'source.openBook']) {
    assert.throws(() => assertPluginCallPermitted(unprivileged, method, {}, true), /source\.read/, method);
  }
  // source.read 与 source.manage 一样要求在线解析须知已确认
  assert.throws(() => assertPluginCallPermitted(readerManifest, 'source.list', {}, false), /在线网页内容解析/);

  const fg = { interactive: true };
  const listRes = await dispatcher.dispatch(readerManifest, pluginsRoot, 'source.list', '{}', undefined, fg);
  assert.equal(JSON.parse(listRes.metaJson)[0].name, '起点');
  assert.deepEqual(sourceCalls.at(-1), ['list', 'io.qingye.test.source_reader']);

  const menusRes = await dispatcher.dispatch(readerManifest, pluginsRoot, 'source.exploreMenus',
    JSON.stringify({ sourceId: 'aaaabbbbccccdddd' }), undefined, fg);
  assert.equal(JSON.parse(menusRes.metaJson)[0].title, '月票榜');

  // 平台切换：读平台 / 筛选项，按标题与选项切换，返回切换后的状态
  const filtersRes = await dispatcher.dispatch(readerManifest, pluginsRoot, 'source.exploreFilters',
    JSON.stringify({ sourceId: 'aaaabbbbccccdddd' }), undefined, fg);
  assert.equal(JSON.parse(filtersRes.metaJson)[0].kind, 'platform');
  const switchRes = await dispatcher.dispatch(readerManifest, pluginsRoot, 'source.setExploreFilter',
    JSON.stringify({ sourceId: 'aaaabbbbccccdddd', title: ' 平台 ', option: '番茄' }), undefined, fg);
  assert.equal(JSON.parse(switchRes.metaJson)[0].selected, '番茄');
  assert.deepEqual(sourceCalls.at(-1), ['setFilter', 'io.qingye.test.source_reader', 'aaaabbbbccccdddd', '平台', '番茄']);
  await assert.rejects(
    () => dispatcher.dispatch(readerManifest, pluginsRoot, 'source.setExploreFilter',
      JSON.stringify({ sourceId: 'aaaabbbbccccdddd', title: '平台', option: '' }), undefined, fg),
    /option 必须是/
  );
  await assert.rejects(
    () => dispatcher.dispatch(readerManifest, pluginsRoot, 'source.setExploreFilter',
      JSON.stringify({ sourceId: 'aaaabbbbccccdddd', title: 'x'.repeat(65), option: '番茄' }), undefined, fg),
    /title 必须是/
  );

  await dispatcher.dispatch(readerManifest, pluginsRoot, 'source.explore',
    JSON.stringify({ sourceId: 'aaaabbbbccccdddd', menuId: 'm1' }), undefined, fg);
  assert.deepEqual(sourceCalls.at(-1), ['explore', 'io.qingye.test.source_reader', 'aaaabbbbccccdddd', 'm1', 1]);
  assert.deepEqual(lastExploreOptions, {}, 'plain menu explore carries no custom options');

  // Issue 4：自定义 url / filters 透传给内容源 handler（宿主只对本插件自己的内容源放行，见 PluginSourceAccessBridge）。
  await dispatcher.dispatch(readerManifest, pluginsRoot, 'source.explore',
    JSON.stringify({ sourceId: 'aaaabbbbccccdddd', menuId: '', page: 2, url: ' category	',
      filters: { genre: 'xuanhuan', status: ' finished ', year: 2024, vip: false, empty: '', none: null } }), undefined, fg);
  assert.deepEqual(sourceCalls.at(-1), ['explore', 'io.qingye.test.source_reader', 'aaaabbbbccccdddd', '', 2],
    'with a custom url the menuId may be omitted');
  assert.deepEqual(lastExploreOptions, {
    url: 'category',
    filters: { genre: 'xuanhuan', status: 'finished', year: '2024', vip: 'false' }
  }, 'filters are trimmed, stringified and empty values dropped');
  await dispatcher.dispatch(readerManifest, pluginsRoot, 'source.explore',
    JSON.stringify({ sourceId: 'aaaabbbbccccdddd', menuId: 'm1', filters: { sort: 'hot' } }), undefined, fg);
  assert.deepEqual(lastExploreOptions, { filters: { sort: 'hot' } }, 'filters also work on top of a menu id');
  const badExplore = async (extra, pattern, label) => assert.rejects(
    () => dispatcher.dispatch(readerManifest, pluginsRoot, 'source.explore',
      JSON.stringify({ sourceId: 'aaaabbbbccccdddd', menuId: 'm1', ...extra }), undefined, fg), pattern, label);
  await badExplore({ filters: ['a'] }, /filters 必须是/, 'filters must be an object');
  await badExplore({ filters: { 'bad key': 'x' } }, /filters 键/, 'filter keys are restricted');
  await badExplore({ filters: JSON.parse('{"__proto__":"x"}') }, /filters 键/, 'reserved keys are rejected');
  await badExplore({ filters: { a: { nested: 1 } } }, /只能是字符串、数字或布尔值/);
  await badExplore({ filters: { a: 'x'.repeat(129) } }, /超过 128/);
  await badExplore({ filters: Object.fromEntries(Array.from({ length: 17 }, (_, i) => ['k' + i, 'v'])) }, /最多 16 项/);
  await badExplore({ url: 'x'.repeat(513) }, /url 必须是/);
  await assert.rejects(
    () => dispatcher.dispatch(readerManifest, pluginsRoot, 'source.explore',
      JSON.stringify({ sourceId: 'aaaabbbbccccdddd', menuId: '' }), undefined, fg),
    /menuId 无效/, 'without url a menu id is still required'
  );
  {
    const accessSrc = fs.readFileSync(path.join(projectRoot, 'entry/src/main/ets/core/plugin/PluginSourceAccessBridge.ets'), 'utf8');
    assert.ok(accessSrc.includes("if ((customUrl || filters) && !PluginSourceAccessBridge.isOwnContentSource(pluginId, source)) {"),
      'custom url / filters are only allowed on the calling plugin own content sources');
    assert.ok(accessSrc.includes("parsePluginShadowSourceUrl(source.bookSourceUrl || '').pluginId === pluginId"));
    const coordSrc = fs.readFileSync(path.join(projectRoot, 'entry/src/main/ets/core/book/ExploreCoordinator.ts'), 'utf8');
    assert.ok(coordSrc.includes('PluginContentSourceBridge.exploreWithMeta(source, entry.url, page, entry.filters)'),
      'ExploreCoordinator forwards entry filters to the plugin handler');
    const webSrc = fs.readFileSync(path.join(projectRoot, 'entry/src/main/ets/components/plugin/PluginSandboxWebView.ets'), 'utf8');
    assert.ok(webSrc.includes('explore: function(sourceId, menuId, page, opts) {') && webSrc.includes('meta.filters = o.filters;'));
    const qjsSrc = fs.readFileSync(path.join(projectRoot, 'pluginengine/src/main/cpp/qjs_guest.cpp'), 'utf8');
    assert.ok(qjsSrc.includes('explore: (sourceId, menuId, page, opts) => {') && qjsSrc.includes('meta.filters = o.filters;'));
    const pySrc = fs.readFileSync(path.join(projectRoot, 'pluginengine/src/main/cpp/py_guest.cpp'), 'utf8');
    assert.ok(pySrc.includes("def explore(self, source_id, menu_id, page=None, opts=None, url=None, filters=None):"));
  }
  await assert.rejects(
    () => dispatcher.dispatch(readerManifest, pluginsRoot, 'source.explore',
      JSON.stringify({ sourceId: 'aaaabbbbccccdddd', menuId: 'm1', page: 0 }), undefined, fg),
    /page 必须是/
  );
  await assert.rejects(
    () => dispatcher.dispatch(readerManifest, pluginsRoot, 'source.exploreMenus',
      JSON.stringify({ sourceId: 'https://evil.example/../x' }), undefined, fg),
    /sourceId 无效/
  );

  await dispatcher.dispatch(readerManifest, pluginsRoot, 'source.search',
    JSON.stringify({ keyword: ' 诡秘\n之主 ', sourceIds: ['s1', 's1', 's2'], timeoutMs: 999999 }), undefined, fg);
  const searchCall = sourceCalls.at(-1);
  assert.equal(searchCall[0], 'search');
  assert.equal(searchCall[2].keyword, '诡秘 之主');
  assert.deepEqual(Array.from(searchCall[2].sourceIds), ['s1', 's2']);
  assert.equal(searchCall[2].page, 1);
  assert.equal(searchCall[2].limit, 60);
  assert.equal(searchCall[2].timeoutMs, 60000);
  await assert.rejects(
    () => dispatcher.dispatch(readerManifest, pluginsRoot, 'source.search',
      JSON.stringify({ keyword: '诡秘', limit: 500 }), undefined, fg),
    /limit 必须是/
  );
  await assert.rejects(
    () => dispatcher.dispatch(readerManifest, pluginsRoot, 'source.search',
      JSON.stringify({ keyword: '诡秘', sourceIds: 'abc' }), undefined, fg),
    /sourceIds 必须是/
  );
  await assert.rejects(
    () => dispatcher.dispatch(readerManifest, pluginsRoot, 'source.search', JSON.stringify({ keyword: '' }), undefined, fg),
    /source\.search 的关键词不能为空/
  );

  const openRes = await dispatcher.dispatch(readerManifest, pluginsRoot, 'source.openBook',
    JSON.stringify({ itemId: '0123456789abcdef0123456789abcdef' }), undefined, fg);
  assert.equal(openRes.metaJson, 'true');

  const callsBefore = sourceCalls.length;
  for (const [method, meta] of [
    ['source.list', {}],
    ['source.search', { keyword: '诡秘' }],
    ['source.setExploreFilter', { sourceId: 'aaaabbbbccccdddd', title: '平台', option: '番茄' }],
    ['source.openBook', { itemId: 'abc' }]
  ]) {
    await assert.rejects(
      () => dispatcher.dispatch(readerManifest, pluginsRoot, method, JSON.stringify(meta), undefined, { interactive: false }),
      /前台交互/,
      method
    );
  }
  assert.equal(sourceCalls.length, callsBefore);

  // Disabling plugin automatically hides online reading & book source manager
  await reg.setPluginEnabled('io.qingye.booksource', false);
  assert.equal(WebParseSettingsStore.enabled(), false);
  assert.equal(WebParseSettingsStore.sourceManagerEnabled(), false);

  // Verify standalone TTS plugin with webview.verify (e.g. OAuth login) works once notice is accepted
  // WITHOUT requiring an online booksource/contentSource plugin, while keeping app in pure local reader mode.
  const ttsDir = path.join(tmpRoot, 'tts-oauth-plugin');
  fs.mkdirSync(path.join(ttsDir, 'src'), { recursive: true });
  fs.writeFileSync(
    path.join(ttsDir, 'manifest.json'),
    JSON.stringify({
      format: 'qyplugin',
      formatVersion: 1,
      id: 'io.qingye.test.tts_oauth',
      name: 'OAuth TTS',
      version: '1.0.0',
      runtime: 'js',
      main: 'src/index.js',
      permissions: ['network', 'webview.verify', 'tts'],
      domains: ['oauth.example.com'],
      contributes: {
        tts: {
          id: 'oauth-tts',
          name: 'OAuth TTS',
          outputFormat: 'mp3',
          handler: 'synth',
          voices: [{ id: 'v1', name: 'Voice 1', lang: 'zh-CN' }]
        }
      }
    }),
    'utf8'
  );
  fs.writeFileSync(path.join(ttsDir, 'src', 'index.js'), 'export function synth() { return {}; }\n', 'utf8');
  const ttsZip = path.join(tmpRoot, 'tts-oauth.qyplugin').replaceAll('\\', '/');
  packPluginDirectory(ttsDir, ttsZip);

  WebParseSettingsStore.noticeAcceptedCached = false;
  WebParseSettingsStore.syncFromPlugins();

  const ttsPreview = await reg.prepareInstall(ttsZip);
  assert.equal(ttsPreview.requiresWebParse, true);
  await reg.commitInstall(ttsPreview);

  // Before notice consent: gated TTS is hidden and noticePending=true
  assert.equal(WebParseSettingsStore.enabled(), false);
  assert.equal(WebParseSettingsStore.sourceManagerEnabled(), false);
  assert.equal(ctx.AppStorage.get('webParseNoticePending'), true);
  assert.equal(reg.getTtsProviders().length, 0);
  const ttsManifest = reg.getPlugin('io.qingye.test.tts_oauth').manifest;
  assert.throws(
    () => assertPluginCallPermitted(ttsManifest, 'ui.verifyWeb', { url: 'https://oauth.example.com/auth' }, mockPort.isWebParseEnabled()),
    /使用须知/
  );

  // After notice consent: TTS is active & ui.verifyWeb permitted, yet online reading UI remains hidden (pure local reader)
  WebParseSettingsStore.noticeAcceptedCached = true;
  state = WebParseSettingsStore.syncFromPlugins();
  assert.equal(state.webParseEnabled, false);
  assert.equal(state.sourceManagerEnabled, false);
  assert.equal(state.noticePending, false);
  assert.equal(reg.getTtsProviders().length, 1);
  assertPluginCallPermitted(ttsManifest, 'ui.verifyWeb', { url: 'https://oauth.example.com/auth' }, mockPort.isWebParseEnabled());

  // Disabling TTS removes it from active providers
  await reg.setPluginEnabled('io.qingye.test.tts_oauth', false);
  assert.equal(reg.getTtsProviders().length, 0);

  // Verify single-plugin multi-form contentSources activates online reading and triggers shadow source sync/removal
  const multiSyncCalls = [];
  const multiRemoveCalls = [];
  mockPort.syncShadowBookSource = async (m, en) => {
    multiSyncCalls.push({ id: m.id, enabled: en, count: (m.contributes.contentSources || []).length });
  };
  mockPort.removeShadowBookSource = async (id) => {
    multiRemoveCalls.push(id);
  };
  const multiDir = path.join(tmpRoot, 'multi-cs-plugin');
  fs.mkdirSync(path.join(multiDir, 'src'), { recursive: true });
  fs.writeFileSync(
    path.join(multiDir, 'manifest.json'),
    JSON.stringify({
      format: 'qyplugin',
      formatVersion: 1,
      id: 'io.qingye.test.multics',
      name: 'MultiCS',
      version: '1.0.0',
      runtime: 'js',
      main: 'src/index.js',
      permissions: ['network'],
      domains: ['api.example.com'],
      contributes: {
        contentSources: [
          { id: 'text', name: '多形态小说', mediaType: 'text', hasExplore: true, handlers: { search: 's', explore: 'e', detail: 'd', toc: 't', content: 'c' } },
          { id: 'comic', name: '多形态漫画', mediaType: 'comic', hasExplore: true, handlers: { search: 's', explore: 'e', detail: 'd', toc: 't', content: 'c', decodeImage: 'dec' } }
        ]
      }
    }),
    'utf8'
  );
  fs.writeFileSync(path.join(multiDir, 'src', 'index.js'), 'export function s() { return []; }\n', 'utf8');
  const multiZip = path.join(tmpRoot, 'multi-cs.qyplugin').replaceAll('\\', '/');
  packPluginDirectory(multiDir, multiZip);

  const multiPreview = await reg.prepareInstall(multiZip);
  assert.equal(multiPreview.requiresWebParse, true);
  assert.ok(multiPreview.contributionLabels.some((l) => l.includes('多形态小说') && l.includes('多形态漫画')));
  await reg.commitInstall(multiPreview);
  assert.equal(WebParseSettingsStore.enabled(), true);
  assert.equal(WebParseSettingsStore.sourceManagerEnabled(), false);
  assert.deepEqual(multiSyncCalls[multiSyncCalls.length - 1], { id: 'io.qingye.test.multics', enabled: true, count: 2 });

  await reg.setPluginEnabled('io.qingye.test.multics', false);
  assert.equal(WebParseSettingsStore.enabled(), false);
  assert.deepEqual(multiSyncCalls[multiSyncCalls.length - 1], { id: 'io.qingye.test.multics', enabled: false, count: 2 });

  await reg.uninstallPlugin('io.qingye.test.multics');
  assert.ok(multiRemoveCalls.includes('io.qingye.test.multics'));
} finally {
  fs.rmSync(tmpRoot, { recursive: true, force: true });
}

// 5. Static UI & Search Index Purity Checks (no built-in WebParse toggle leaks)
const appPluginHostSrc = fs.readFileSync(
  path.join(projectRoot, 'entry/src/main/ets/core/plugin/AppPluginHost.ets'),
  'utf8'
);
assert.match(
  appPluginHostSrc,
  /isWebParseEnabled\(\):\s*boolean\s*\{[\s\S]*?return\s+WebParseSettingsStore\.isNoticeAccepted\(\)/,
  'AppPluginHost.isWebParseEnabled must check WebParseSettingsStore.isNoticeAccepted()'
);
const settingsTab = fs.readFileSync(
  path.join(projectRoot, 'entry/src/main/ets/components/home/SettingsTabPage.ets'),
  'utf8'
);
assert.ok(!settingsTab.includes('pages/WebParseSettings'), 'SettingsTabPage must not expose built-in WebParseSettings switch');
assert.ok(settingsTab.includes('this.sourceManagerEnabled'), 'SettingsTabPage must gate BookSource behind sourceManagerEnabled');

const pluginMgr = fs.readFileSync(
  path.join(projectRoot, 'entry/src/main/ets/pages/PluginManager.ets'),
  'utf8'
);
assert.ok(!pluginMgr.includes('我的 › 在线阅读'), 'PluginManager must not require manual built-in online switch');
assert.ok(pluginMgr.includes('WebParseSettingsStore.NOTICE_CHECK_LABEL'), 'PluginManager preview must embed notice consent');

assert.ok(
  SETTINGS_SEARCH_ENTRIES.every((e) => e.page.url !== 'pages/WebParseSettings'),
  'SettingsSearchIndex must not index WebParseSettings'
);
const sourceMgrEntry = searchSettings('书源管理')[0];
assert.equal(sourceMgrEntry?.title, '书源管理');
assert.equal(sourceMgrEntry?.requiresSourceManager, true);

// Issue 2：hasExplore 只管发现页展示，不影响插件经 source.read 取发现菜单 / 列表。
{
  const read = (rel) => fs.readFileSync(path.join(projectRoot, rel), 'utf8');
  const hostSrc = read('entry/src/main/ets/core/plugin/AppPluginHost.ets');
  const accessSrc = read('entry/src/main/ets/core/plugin/PluginSourceAccessBridge.ets');
  const exploreSrc = read('entry/src/main/ets/core/book/ExploreCoordinator.ts');
  assert.ok(hostSrc.includes("const nextExploreUrl = cs.handlers.explore ? '插件分类::plugin://explore' : '';"),
    'shadow sources keep their explore url whenever an explore handler exists');
  assert.ok(hostSrc.includes('const nextEnabledExplore = Boolean(enabled && cs.hasExplore);'),
    'hasExplore still decides whether the shadow source shows on the discover page');
  assert.ok(!accessSrc.includes('source.enabledExplore ||'), 'source.read explore must not depend on the discover toggle');
  assert.ok(accessSrc.includes('coordinator.ignoreDiscoverToggle = true;'), 'plugin explore coordinators ignore the discover toggle');
  assert.ok(accessSrc.includes('inDiscover: source.enabledExplore && PluginSourceAccessBridge.hasExploreUrl(source),'));
  assert.ok(exploreSrc.includes("if (!source.exploreUrl || (!source.enabledExplore && !this.ignoreDiscoverToggle)) continue;"),
    'getEntries still skips hidden sources for the discover page');
  assert.ok(exploreSrc.includes('this.ignoreDiscoverToggle && sourceUrl ?'), 'only a single-source lookup bypasses the toggle');
  assert.ok(/getExploreSources\(\)[\s\S]{0,200}if \(!source\.enabledExplore \|\| !source\.exploreUrl\) continue;/.test(exploreSrc),
    'discover source list keeps honoring enabledExplore');
}

console.log('plugin-online-reading-check passed');
