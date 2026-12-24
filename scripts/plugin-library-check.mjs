#!/usr/bin/env node
// 插件读当前书、目录、书架、已缓存正文：以哪本书为准、私密书不外露、权限边界、EPUB 书目信息。
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { stripTypeScriptTypes } from 'node:module';
import { readEtsModule } from './lib/ets-module-staging.mjs';

const compile = (source) => stripTypeScriptTypes(source
  .replace(/^import\s+[\s\S]*?from\s+['"][^'"]+['"];?\r?\n/gm, '')
  .replace(/^export /gm, ''), { mode: 'strip' });

const shelf = [];
const chapters = new Map();
const contents = new Map();
const updated = [];
const pushed = [];
const engine = { book: null, chapters: [], curIdx: 0, curPos: 0 };
const top = { name: 'Index' };
const shortcut = { opened: [], ok: true, below: false };
const context = vm.createContext({
  console: { ...console, warn() {} },
  router: { pushUrl: async (options) => pushed.push(options), getState: () => top },
  RecentReadShortcut: {
    openBook: async (url, replace) => { shortcut.opened.push([url, replace]); return shortcut.ok; },
    hasReaderBelow: () => shortcut.below,
    openFromPage: async (bookUrl, moved = false, detail = null, undo = null) => pushed.push({ bookUrl, moved, detail, undo: !!undo })
  },
  Book: { hasStartedReading: (book) => book.durChapterIndex > 0 || book.durChapterPos > 0 },
  BookChapter: { volumeTitleOf: (chapter) => chapter.volume || '' },
  BookTypeSupport: { mediaCategoryOf: () => 'novel', isVideo: (book) => book.video === true },
  AccountSessionStore: { load: async () => {}, isLoggedIn: () => false },
  AppDatabase: { getInstance: () => ({
    initWithContext: async () => {},
    getAllBooks: async () => shelf,
    getBook: async (url) => shelf.find((book) => book.bookUrl === url) || null,
    getBookChapters: async (url) => chapters.get(url) || [],
    getReadMsByBook: async (urls) => new Map(urls.map((url) => [url, 60000])),
    getCachedChapterContent: async (url, index) => contents.get(`${url}|${index}`) || '',
    updateBook: async (book) => updated.push(book.durChapterIndex)
  }) },
  ReaderReplaceRuleStore: { load: async () => [], rulesForBook: (rules) => rules },
  ReaderContentPreprocessor: { apply: async (text) => text.replace('广告', '') },
  VideoBookPlayer: { open: async (url, index) => pushed.push({ video: url, index }) },
  LocalBookService: { ORIGIN: 'local', formatOf: () => 'epub' },
  LocalChapterContentLoader: {
    load: async (_book, chapter) => `本地${chapter.title}`,
    readHtmlFile: async (path) => path.endsWith('container.xml') ? 'container' :
      '<dc:identifier>urn:uuid:1</dc:identifier><dc:identifier opf:scheme="ISBN">978-7-111-54742-6</dc:identifier>' +
      '<dc:language>zh-CN</dc:language><dc:publisher>机械 &amp; 工业</dc:publisher>'
  },
  EpubDuokanExtensions: { opfPath: () => 'OEBPS/content.opf' },
  ReadBookEngine: { get: () => engine }
});
vm.runInContext([
  compile(readEtsModule('spec/PluginManifest.ts')),
  compile(readEtsModule('host/PluginHostPort.ts')),
  compile(readEtsModule('host/PluginFileCache.ts')),
    compile(readEtsModule('host/PluginNetSessions.ts')),
  compile(readEtsModule('host/PluginCapabilityGuard.ts')),
  compile(readEtsModule('utils/ReaderProgressCheckpoint.ets')),
  compile(readEtsModule('core/plugin/PluginReaderSession.ts')),
  compile(readEtsModule('core/plugin/PluginEpubMetadata.ts')),
  'const PluginReaderEventBridge = { owns: (id, book) => parsePluginShadowSourceUrl(book.origin).pluginId === id };',
  compile(readEtsModule('core/plugin/PluginLibraryBridge.ets')),
  'globalThis.api = { validatePluginManifest, PluginHostDispatcher, PluginReaderSession, PluginEpubMetadata, PluginLibraryBridge, ReaderProgressCheckpoint };'
].join('\n'), context);
const { validatePluginManifest, PluginHostDispatcher, PluginReaderSession, PluginEpubMetadata, PluginLibraryBridge,
  ReaderProgressCheckpoint } = context.api;
const plain = (value) => JSON.parse(JSON.stringify(value));

const makeBook = (bookUrl, extra = {}) => ({ bookUrl, name: bookUrl, author: '作者', origin: 'src', originName: '源', kind: '', status: '',
  intro: '', customIntro: '', wordCount: '', durChapterIndex: 0, durChapterPos: 0, durChapterTitle: '', durChapterTime: 5,
  totalChapterNum: 3, latestChapterTitle: '', pendingAddToShelf: false, isPrivate: false,
  getVariable: () => '/books/x', ...extra });
const makeChapters = (prefix) => [0, 1, 2].map((index) => ({ index, title: `${prefix}${index}`, cacheDate: index === 0 ? 1 : 0,
  volume: index === 0 ? '卷一' : '' }));

{
  // 引擎里的书、文件排版页的书、关掉之后的“刚才那本”。
  assert.equal(PluginLibraryBridge.snapshot(), null);
  const engineBook = makeBook('engine://1');
  Object.assign(engine, { book: engineBook, chapters: makeChapters('E'), curIdx: 1 });
  assert.equal(PluginLibraryBridge.snapshot().book, engineBook);
  const epubBook = makeBook('epub://1', { origin: 'local' });
  let index = 2;
  PluginReaderSession.enter('page', () => ({ book: epubBook, chapters: makeChapters('P'), chapterIndex: index }));
  PluginReaderSession.markOpen('epub://1');
  let ctx = plain(PluginLibraryBridge.contextOf(PluginLibraryBridge.snapshot()));
  assert.deepEqual([ctx.bookUrl, ctx.chapterIndex, ctx.chapterTitle, ctx.chapterCount, ctx.prevChapterTitle, ctx.nextChapterTitle, ctx.open],
    ['epub://1', 2, 'P2', 3, 'P1', '', true]);
  index = 1;
  assert.equal(PluginLibraryBridge.snapshot().chapterIndex, 1);
  // 别的页面来注销不算数。
  PluginReaderSession.leave('other', 'engine://1');
  assert.equal(PluginLibraryBridge.snapshot().book, epubBook);
  PluginReaderSession.leave('page', 'engine://1');
  PluginReaderSession.markClosed('epub://1');
  ctx = plain(PluginLibraryBridge.contextOf(PluginLibraryBridge.snapshot()));
  assert.deepEqual([ctx.bookUrl, ctx.open], ['epub://1', false]);
  // 之后引擎打开了别的书，或同一本书重新在普通阅读页打开：以引擎为准。
  engine.book = makeBook('engine://2');
  assert.equal(PluginLibraryBridge.snapshot().book.bookUrl, 'engine://2');
  engine.book = engineBook;
  PluginReaderSession.engineOpened();
  assert.equal(PluginLibraryBridge.snapshot().book, engineBook);
  // 同一本书开了两层页面，关掉一层仍算开着。
  PluginReaderSession.markOpen('x');
  PluginReaderSession.markOpen('x');
  PluginReaderSession.markClosed('x');
  assert.equal(PluginReaderSession.isOpen('x'), true);
  PluginReaderSession.markClosed('x');
  assert.equal(PluginReaderSession.isOpen('x'), false);
}
{
  // 书架：私密书与临时书不出现、不能按地址查，也不能打开。
  shelf.push(makeBook('a', { durChapterIndex: 2 }), makeBook('secret', { isPrivate: true, durChapterIndex: 1 }),
    makeBook('temp', { pendingAddToShelf: true }), makeBook('b'));
  for (const book of shelf) chapters.set(book.bookUrl, makeChapters('C'));
  const page = plain(await PluginLibraryBridge.shelf({}, { offset: 0, limit: 1, startedOnly: false, includeReadTime: true }));
  assert.deepEqual([page.total, page.hasMore, page.books.map((book) => book.bookUrl).join(), page.books[0].readMs,
    page.books[0].reachedLastChapter, page.books[0].lastReadAt], [2, true, 'a', 60000, true, 5]);
  const rest = plain(await PluginLibraryBridge.shelf({}, { offset: 1, limit: 10, startedOnly: false, includeReadTime: false }));
  assert.deepEqual([rest.hasMore, rest.books[0].bookUrl, rest.books[0].lastReadAt, 'readMs' in rest.books[0]], [false, 'b', 0, false]);
  assert.equal((await PluginLibraryBridge.shelf({}, { offset: 0, limit: 9, startedOnly: true, includeReadTime: false })).total, 1);
  for (const url of ['secret', 'temp', 'nope']) {
    await assert.rejects(PluginLibraryBridge.toc({}, url, true), /书架里没有这本书/);
    await assert.rejects(PluginLibraryBridge.info({}, url, true), /书架里没有这本书/);
    await assert.rejects(PluginLibraryBridge.openBook({}, url, -1), /书架里没有这本书/);
  }
  await assert.rejects(PluginLibraryBridge.toc({}, 'a', false), /bookshelf\.list/);
  const toc = plain(await PluginLibraryBridge.toc({}, 'a', true));
  assert.deepEqual(toc, [{ index: 0, title: 'C0', cached: true, volume: '卷一' }, { index: 1, title: 'C1', cached: false },
    { index: 2, title: 'C2', cached: false }]);
  assert.equal((await PluginLibraryBridge.toc({}, '', false))[0].title, 'E0');

  // 冷启动：没有书架权限为 null；有权限取最近读过的、可见的一本。
  const saved = engine.book;
  engine.book = null;
  assert.equal(await PluginLibraryBridge.lastContext({}, false), null);
  assert.equal((await PluginLibraryBridge.lastContext({}, true)).bookUrl, 'a');
  shelf.reverse();
  assert.equal((await PluginLibraryBridge.lastContext({}, true)).bookUrl, 'a');
  engine.book = saved;
  assert.equal((await PluginLibraryBridge.lastContext({}, false)).bookUrl, saved.bookUrl);

  await PluginLibraryBridge.openBook({}, 'b', 2);
  assert.deepEqual([updated, plain(pushed)], [[2], [{ bookUrl: 'b', moved: false, detail: null, undo: false }]]);
  await assert.rejects(PluginLibraryBridge.openBook({}, 'b', 9), /没有这一章/);

  // 阅读页就在最上层：先让它存进度，再换掉它；重开同一本书时旧页不能再把旧位置写回去，没打开成再还给它。
  const book = shelf.find((item) => item.bookUrl === 'b');
  const saves = [];
  let reading = 'b';
  pushed.length = 0;
  ReaderProgressCheckpoint.attach('page', async () => { saves.push(updated.length); }, () => reading);
  top.name = 'ReadBook';
  assert.equal(await PluginLibraryBridge.openBook({}, 'b', -1), true);
  assert.equal(await PluginLibraryBridge.openBook({}, 'b', book.durChapterIndex), true);
  assert.deepEqual([shortcut.opened, saves.length, updated.length], [[], 2, 1], '已经开着这一章');
  shortcut.ok = false;
  assert.equal(await PluginLibraryBridge.openBook({}, 'b', 1), false);
  assert.equal(ReaderProgressCheckpoint.canWrite('page'), true);
  shortcut.ok = true;
  assert.equal(await PluginLibraryBridge.openBook({}, 'b', 0), true);
  assert.deepEqual([ReaderProgressCheckpoint.canWrite('page'), plain(saves), book.durChapterIndex], [false, [1, 1, 1, 2], 0]);
  reading = 'other';
  ReaderProgressCheckpoint.attach('page', async () => {}, () => reading);
  assert.equal(await PluginLibraryBridge.openBook({}, 'b', 2), true);
  assert.equal(ReaderProgressCheckpoint.canWrite('page'), true, '换成别的书时旧页照常收尾');
  assert.deepEqual(shortcut.opened.at(-1), ['b', true]);
  assert.equal(pushed.length, 0);

  // 阅读页压在插件整页下面：同样先存进度，再退回去换书；同一本换章时收回旧页的资格，同一章就只退回去。
  top.name = 'PluginMiniAppPage';
  shortcut.below = true;
  shortcut.opened.length = 0;
  reading = 'b';
  let flushed = 0;
  ReaderProgressCheckpoint.attach('page', async () => { flushed++; }, () => reading);
  assert.equal(await PluginLibraryBridge.openBook({}, 'b', -1), true);
  assert.equal(await PluginLibraryBridge.openBook({}, 'a', -1), true);
  assert.equal(ReaderProgressCheckpoint.canWrite('page'), true);
  assert.equal(await PluginLibraryBridge.openBook({}, 'b', 1), true);
  assert.equal(ReaderProgressCheckpoint.canWrite('page'), false);
  assert.deepEqual([flushed, shortcut.opened, plain(pushed)], [3, [], [{ bookUrl: 'b', moved: false, detail: null, undo: false },
    { bookUrl: 'a', moved: false, detail: null, undo: false }, { bookUrl: 'b', moved: true, detail: null, undo: true }]]);
  shortcut.below = false;
  ReaderProgressCheckpoint.detach('page');
  top.name = 'Index';
}
{
  // 正文：替换净化后、去掉宿主标记；没缓存的在线章节为 null，本地书现取；越界的章节跳过。
  contents.set('engine://1|0', '正文广告[[LEGADO_EPUB_IMAGE:x]]甲');
  engine.book = makeBook('engine://1');
  const texts = plain(await PluginLibraryBridge.chapterTexts({}, [0, 1, 9]));
  assert.deepEqual(texts, [{ chapterIndex: 0, chapterTitle: 'E0', text: '正文甲' }, { chapterIndex: 1, chapterTitle: 'E1', text: null }]);
  engine.book = makeBook('local://1', { origin: 'local' });
  assert.equal((await PluginLibraryBridge.chapterTexts({}, [1]))[0].text, '本地E1');
  const info = plain(await PluginLibraryBridge.info({}, '', false));
  assert.deepEqual([info.isbn, info.language, info.publisher, info.format, info.isLocal, info.chapterCount],
    ['9787111547426', 'zh-CN', '机械 & 工业', 'epub', true, 3]);
  assert.equal(PluginEpubMetadata.parse('<dc:identifier>9787111547427</dc:identifier>').isbn, '');
  assert.equal(PluginEpubMetadata.parse('<dc:identifier>ISBN 0-306-40615-2</dc:identifier>').isbn, '0306406152');
}
{
  // 分发器：权限、参数与前台限制。
  const manifest = (permissions) => validatePluginManifest({ format: 'qyplugin', formatVersion: 1, id: 'io.test.library', name: 'T',
    version: '1.0.0', runtime: 'js', main: 'index.js', permissions,
    contributes: { readerActions: [{ id: 'a', title: 'A', placement: 'menu', handler: 'h' }] } });
  const calls = [];
  const asked = [];
  const dispatcher = new PluginHostDispatcher({
    isWebParseEnabled: () => true,
    getActiveBookContext: async () => null,
    getLastBookContext: async (allow) => { calls.push(allow); return null; },
    getBookToc: async (url, allow) => { calls.push([url, allow]); return makeChapters('T'); },
    getChapterTexts: async (indexes) => indexes.map((index) => ({ chapterIndex: index, chapterTitle: '', text: `t${index}` })),
    listShelfBooks: async (request) => request,
    openShelfBook: async (url, index) => { calls.push([url, index]); return true; },
    platformName: () => 'harmonyos',
    isDarkMode: () => false,
    isBookOnShelf: async (url, id, any) => { asked.push([url, id, any]); return true; },
    restorePluginSources: async (id) => { asked.push(['restore', id]); return 2; }
  });
  const run = async (permissions, method, meta = {}, options = undefined) =>
    JSON.parse((await dispatcher.dispatch(manifest(permissions), '/tmp/p', method, JSON.stringify(meta), undefined, options)).metaJson);
  await assert.rejects(run(['bookshelf.read'], 'bookshelf.list'), /bookshelf\.list/);
  await assert.rejects(run(['bookshelf.read'], 'reader.getChapterText', { chapterIndex: 1 }), /reader\.content/);
  await run(['bookshelf.read'], 'reader.getLastBookContext');
  await run(['bookshelf.read', 'bookshelf.list'], 'reader.getLastBookContext');
  assert.equal((await run(['bookshelf.read'], 'reader.getToc', { bookUrl: ' u ', offset: 1, limit: 1 })).length, 1);
  assert.deepEqual(calls.splice(0), [false, true, ['u', false]]);
  assert.equal(await run(['reader.content'], 'reader.getChapterText', { chapterIndex: 4 }), 't4');
  assert.equal((await run(['reader.content'], 'reader.peekChapters', { chapterIndexes: [1, 2, 2] })).length, 2);
  await assert.rejects(run(['reader.content'], 'reader.peekChapters', { chapterIndexes: [] }), /章节序号/);
  await assert.rejects(run(['reader.content'], 'reader.peekChapters', { chapterIndexes: [-1] }), /非负整数/);
  await assert.rejects(run(['reader.content'], 'reader.peekChapters', { chapterIndexes: Array.from({ length: 11 }, (_, i) => i) }), /最多/);
  assert.deepEqual(await run(['bookshelf.list'], 'bookshelf.list', { limit: 9999, offset: 'x' }),
    { offset: 0, limit: 500, startedOnly: false, includeReadTime: false });
  await assert.rejects(run(['bookshelf.list'], 'bookshelf.openBook', { bookUrl: 'a' }, { interactive: false }), /前台交互/);
  assert.equal(await run(['bookshelf.list'], 'bookshelf.openBook', { bookUrl: 'a' }), true);
  assert.equal(await run(['bookshelf.list'], 'bookshelf.openBook', { bookUrl: 'a', chapterIndex: 7 }), true);
  assert.deepEqual(calls, [['a', -1], ['a', 7]]);
  await assert.rejects(run([], 'bookshelf.has', { bookUrl: 'a' }), /bookshelf\.read/);
  await assert.rejects(run(['bookshelf.read'], 'bookshelf.has', { bookUrl: ' ' }), /bookUrl/);
  assert.equal(await run(['bookshelf.read'], 'bookshelf.has', { bookUrl: 'a' }, { interactive: false }), true);
  await run(['bookshelf.read', 'bookshelf.list'], 'bookshelf.has', { bookUrl: 'a' });
  await assert.rejects(run([], 'source.restore', {}, { interactive: false }), /前台交互/);
  assert.equal(await run([], 'source.restore'), 2);
  assert.deepEqual(asked, [['a', 'io.test.library', false], ['a', 'io.test.library', true], ['restore', 'io.test.library']]);
  const info = await run([], 'env.info');
  assert.deepEqual([info.capabilities.shelfEvents, info.capabilities.progressEvents, info.capabilities.sourceRestore], [true, true, true]);
}
{
  // 在不在书架上：试读的不算；别的书源的书没有权限时抛错而不是答“不在”；私密书只在正读着时才答。
  shelf.length = 0;
  engine.book = null;
  shelf.push(makeBook('own', { origin: 'plugin://io.test/x' }), makeBook('trial', { origin: 'plugin://io.test/x', pendingAddToShelf: true }),
    makeBook('other'), makeBook('secret', { isPrivate: true }));
  const has = (url, any = false) => PluginLibraryBridge.onShelf({}, url, 'io.test', any);
  assert.deepEqual([await has('own'), await has('trial')], [true, false]);
  await assert.rejects(has('other'), /bookshelf\.list/);
  await assert.rejects(has('nowhere'), /bookshelf\.list/);
  assert.deepEqual([await has('other', true), await has('nowhere', true), await has('secret', true)], [true, false, false]);
}
console.log('plugin-library-check passed');
