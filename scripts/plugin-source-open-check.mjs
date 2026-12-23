// node scripts/plugin-source-open-check.mjs —— source.openBook 指定章节 / 直接开读，以及自己内容源的书
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { stripTypeScriptTypes } from 'node:module';
import { projectRoot, readEtsModule } from './lib/ets-module-staging.mjs';

const read = (rel) => fs.readFileSync(path.join(projectRoot, rel), 'utf8');
const strip = (src) => stripTypeScriptTypes(src.replace(/^import[\s\S]*?from\s+['"][^'"]+['"];?\r?\n/gm, '')
  .replace(/^export\s+/gm, ''), { mode: 'strip' });
const plain = (value) => JSON.parse(JSON.stringify(value));

// ---------- 能力守卫 ----------
const guard = vm.createContext({ console });
vm.runInContext(['spec/PluginManifest.ts', 'host/PluginHostPort.ts', 'host/PluginFileCache.ts', 'host/PluginNetSessions.ts',
  'host/PluginCapabilityGuard.ts'].map((file) => strip(readEtsModule(file))).join('\n') +
  '\nglobalThis.api = { validatePluginManifest, normalizePluginSourceOpenRequest, resolveManifestContentSource, parsePluginShadowSourceUrl, PluginHostDispatcher };', guard);
const { validatePluginManifest, normalizePluginSourceOpenRequest, PluginHostDispatcher } = guard.api;
const manifest = validatePluginManifest({
  format: 'qyplugin', formatVersion: 1, id: 'io.qingye.test.comic', name: '漫画', version: '1.0.0', runtime: 'js',
  main: 'src/index.js', permissions: ['source.read', 'network'], domains: ['comic.example.com'],
  contributes: { contentSources: [{ id: 'main', name: '漫画', mediaType: 'comic',
    handlers: { search: 'search', detail: 'detail', toc: 'toc', content: 'content' } }] }
});
const open = (meta) => plain(normalizePluginSourceOpenRequest(manifest, meta));
assert.deepEqual(open({ itemId: 'abcdef0123456789' }),
  { itemId: 'abcdef0123456789', startRead: false, chapterIndex: -1, chapterUrl: '' }, '不带选项时与旧版一样停在详情页');
assert.equal(open({ itemId: 'abcdef0123456789', chapterIndex: 0 }).startRead, true, '指定了章节就直接开读');
assert.equal(open({ itemId: 'abcdef0123456789', chapterUrl: '/c/50', startRead: false }).startRead, false);
assert.equal(open({ itemId: 'abcdef0123456789', startRead: true }).chapterIndex, -1);
assert.equal(open({ book: { name: '甲', bookUrl: '/b/1' } }).book.raw.bookUrl, '/b/1');
assert.throws(() => open({ itemId: 'abcdef0123456789', chapterIndex: -2 }), /chapterIndex/);
assert.throws(() => open({ itemId: 'abcdef0123456789', chapterIndex: 1.5 }), /chapterIndex/);
assert.throws(() => open({ book: { name: '甲' } }), /bookUrl/);
assert.throws(() => open({ book: { name: '甲', bookUrl: '/b/1', contentSourceId: 'other' } }), /自己内容源/);
assert.throws(() => open({ book: { name: '甲', bookUrl: '/b/1', intro: 'x'.repeat(40000) } }), /过长/);
assert.throws(() => open({}), /itemId/);
const seen = [];
const dispatcher = new PluginHostDispatcher({
  isWebParseEnabled: () => true,
  openPluginSourceBook: async (pluginId, request) => { seen.push([pluginId, plain(request)]); return true; }
}, () => ({}), async () => {});
await dispatcher.dispatch(manifest, '/p', 'source.openBook', JSON.stringify({ book: { name: '甲', bookUrl: '/b/1' }, chapterUrl: '/c/2' }),
  undefined, { interactive: true });
assert.equal(seen[0][1].chapterUrl, '/c/2');
await assert.rejects(dispatcher.dispatch(manifest, '/p', 'source.openBook', JSON.stringify({ book: { name: '甲', bookUrl: '/b/1' } }),
  undefined, { interactive: false }), /前台交互/);

// ---------- 宿主桥 ----------
{
  const pushed = [];
  const own = guard.api.resolveManifestContentSource(manifest, 'main').shadowUrl;
  const sources = [{ bookSourceUrl: own, enabled: true, bookSourceName: '漫画' }];
  const context = vm.createContext({
    console, Date, Map, Set, Math, setTimeout,
    router: { async pushUrl(route) { pushed.push(plain(route)); } },
    util: { generateRandomUUID: () => `${Math.random()}`.slice(2).padEnd(32, '0') },
    AppStorage: { get: () => true },
    WebParseSettingsStore: { enabled: () => true },
    ExploreCoordinator: class { cancelPending() {} }, SearchCoordinator: class {}, SearchBook: class {},
    ExploreResultCache: {}, BookTypeSupport: { mediaCategoryOf: () => 'comic' },
    AppDatabase: { getInstance: () => ({ async initWithContext() {}, async getAllBookSources() { return sources; } }) },
    PluginRegistry: { getInstance: () => ({ getPlugin: (id) => id === manifest.id ? { enabled: true, manifest } : null }) },
    PluginContentSourceBridge: { isPluginSource: () => true,
      searchBookOf: (source, raw) => ({ name: raw.name, bookUrl: raw.bookUrl, origin: source.bookSourceUrl, originName: source.bookSourceName, type: 64 }) },
    PLUGIN_VIRTUAL_ORIGIN: 'plugin://x',
    parsePluginShadowSourceUrl: guard.api.parsePluginShadowSourceUrl,
    resolveManifestContentSource: guard.api.resolveManifestContentSource
  });
  vm.runInContext(strip(read('entry/src/main/ets/core/plugin/PluginSourceAccessBridge.ets')) +
    '\nglobalThis.bridge = PluginSourceAccessBridge;', context);
  const { bridge } = context;
  const items = bridge.toItems(manifest.id, [
    { name: '自己的', bookUrl: '/b/1', origin: own },
    { name: '别人的', bookUrl: 'https://other.example.com/b/2', origin: 'https://other.example.com' }
  ]);
  assert.equal(items[0].bookUrl, '/b/1');
  assert.equal(items[0].contentSourceId, 'main');
  assert.equal('bookUrl' in items[1], false, '其他书源的书籍地址不给插件');
  assert.equal('contentSourceId' in items[1], false);

  await bridge.openBook({}, manifest.id, normalizePluginSourceOpenRequest(manifest, { itemId: items[1].id }));
  assert.equal(pushed[0].params.autoStartRead, 'false');
  assert.equal(pushed[0].params.openChapterIndex, '');
  await bridge.openBook({}, manifest.id, normalizePluginSourceOpenRequest(manifest, { itemId: items[0].id, chapterIndex: 49 }));
  assert.equal(pushed[1].params.autoStartRead, 'true');
  assert.equal(pushed[1].params.openChapterIndex, '49');
  await bridge.openBook({}, manifest.id, normalizePluginSourceOpenRequest(manifest,
    { book: { name: '甲', bookUrl: '/b/9' }, chapterUrl: '/c/3' }));
  assert.equal(pushed[2].params.origin, own, '书一定落在本插件自己的内容源下');
  assert.equal(pushed[2].params.openChapterUrl, '/c/3');
  await assert.rejects(bridge.openBook({}, 'another.plugin',
    normalizePluginSourceOpenRequest(manifest, { itemId: items[0].id })), /已过期/, '别的插件拿到 id 也打不开');
  sources[0].enabled = false;
  await assert.rejects(bridge.openBook({}, manifest.id,
    normalizePluginSourceOpenRequest(manifest, { book: { name: '甲', bookUrl: '/b/9' } })), /停用/);
}

// ---------- 详情页 ----------
{
  const source = read('entry/src/main/ets/pages/SearchBookDetail.ets');
  const start = /^ {2}private async startRequestedChapter\(/m.exec(source).index;
  const body = source.slice(start, source.indexOf('\n  }', start) + 4).replace('private ', '');
  let stored = [], fetched = [], prepared = true;
  const toasts = [], inserted = [];
  const context = vm.createContext({ console: { error() {} },
    HdsFeedback: { showToast: (text) => toasts.push(text) },
    BookTypeSupport: { applyBookType() {} },
    WebBookService: class { async getChapterList() { return fetched; } },
    AppDatabase: { getInstance: () => ({
      async getBook() { return { bookUrl: '/b/1', origin: 'o' }; }, async getBookChapters() { return stored; },
      async getBookSource() { return {}; }, async getBookChapterCount() { return stored.length; },
      async insertBookChapters(list) { inserted.push(list.length); } }) } });
  const make = (index, url) => Object.assign(vm.runInContext(stripTypeScriptTypes(`({${body}})`), context), {
    requestedChapterIndex: index, requestedChapterUrl: url, bookUrl: '/b/1', opened: [], sheets: 0,
    async prepareBookForReading() { return prepared; },
    async openChapterFromCatalog(chapter) { this.opened.push(chapter.index); }, openChapterList() { this.sheets++; } });
  const run = async (index, url) => { const page = make(index, url); await page.startRequestedChapter(); return page; };
  const toc = [0, 1, 2].map((index) => ({ index, url: `/c/${index}` }));
  stored = toc;
  assert.deepEqual((await run(2, '')).opened, [2]);
  assert.deepEqual((await run(0, '/c/1')).opened, [1], '地址比序号优先：目录前面插了章也不会开错');
  assert.deepEqual((await run(2, '/c/gone')).opened, [2], '地址对不上时退回序号');
  assert.deepEqual(inserted, [], '已有目录时不重写');
  const missing = await run(-1, '/c/new');
  assert.deepEqual([missing.opened, missing.sheets], [[], 1], '找不到时打开目录让用户选');
  stored = []; fetched = toc.map((item) => ({ ...item }));
  assert.deepEqual((await run(1, '')).opened, [1]);
  assert.deepEqual(inserted, [3], '没缓存过目录才联网取并存下');
  fetched = [];
  assert.equal((await run(1, '')).sheets, 0);
  assert.equal(toasts.at(-1), '没有取到目录');
  prepared = false;
  assert.deepEqual((await run(1, '')).opened, []);
}
console.log('plugin-source-open-check: 打开选项、自己内容源的书、条目地址、指定章节 passed');
