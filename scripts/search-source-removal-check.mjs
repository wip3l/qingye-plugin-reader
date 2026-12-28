// 搜索结果里禁用、删除书源：结果筛选与条数、删除整行与撤销、长按菜单和聚合面板的流转、书架上有书在用时的提醒，以及“先换源”。
// node --experimental-strip-types scripts/search-source-removal-check.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { stripTypeScriptTypes } from 'node:module';

const read = path => fs.readFileSync(new URL(`../entry/src/main/ets/${path}`, import.meta.url), 'utf8');
const compile = code => stripTypeScriptTypes(code, { mode: 'strip' });
const plain = value => JSON.parse(JSON.stringify(value));
const bare = path => read(path).replace(/^import [\s\S]*?;\r?\n/gm, '').replace(/^export (class|function)/gm, '$1');

const appValues = new Map();
const watchers = new Map();
let timers = new Map();
let timerSerial = 0;
const toasts = [];
const invalidated = [];
const context = vm.createContext({
  console, Curve: { FastOutSlowIn: 0 },
  AppStorage: {
    get: key => appValues.get(key),
    setOrCreate: (key, value) => { appValues.set(key, value); (watchers.get(key) || []).forEach(fn => fn()); }
  },
  setTimeout: fn => { timers.set(++timerSerial, fn); return timerSerial; },
  clearTimeout: id => { timers.delete(id); },
  getContext: () => ({}),
  HdsFeedback: { showToast: text => toasts.push(text) },
  ExploreResultCache: { invalidateSources: async (_context, urls) => { invalidated.push(...urls); } },
  BookTypeSupport: { MEDIA_CATEGORIES: ['novel', 'comic'], mediaCategoryOf: book => book.category || 'novel' },
  SearchBook: class {}, Book: class {}, SEARCH_CATEGORY_ALL: 'all',
  SearchChineseScriptRuntime: { ready: () => null },
  SearchBookShelfHelper: { keyOf: book => `${book.origin}:${book.bookUrl}` },
  DataOperationType: { ADD: 'add', RELOAD: 'reload', DELETE: 'delete' },
  relationalStore: {
    ConflictResolution: { ON_CONFLICT_IGNORE: 4 },
    RdbPredicates: class { constructor(table) { this.table = table; this.equal = []; }
      equalTo(column, value) { this.equal.push([column, value]); return this; }
      orderByDesc(column) { this.order = column; return this; } }
  }
});
const runTimers = () => { const due = [...timers.values()]; timers = new Map(); due.forEach(fn => fn()); };

function methods(path, names, extra = {}) {
  const source = read(path);
  const bodies = names.map(name => {
    const match = new RegExp(`^  (?:private )?((?:async )?${name}\\()`, 'm').exec(source);
    assert.ok(match, `${path} ${name}`);
    const start = match.index + match[0].length - match[1].length;
    return source.slice(start, source.indexOf('\n  }', start) + 4);
  });
  return Object.assign(vm.runInContext(`(${compile(`({${bodies.join(',')}})`)})`, context), extra);
}

// 数据库：用内存里的表跑真实的方法。
const table = { book_sources: [], books: [] };
const store = {
  query: async predicates => {
    let rows = table[predicates.table].filter(row => predicates.equal.every(([column, value]) => row[column] === value));
    if (predicates.order) rows = rows.slice().sort((a, b) => b[predicates.order] - a[predicates.order]);
    let index = -1;
    return { goToFirstRow: () => { index = 0; return rows.length > 0; }, goToNextRow: () => ++index < rows.length,
      getRow: () => ({ ...rows[index] }), getString: column => rows[index][column], close() {}, at: () => rows[index] };
  },
  delete: async predicates => {
    table[predicates.table] = table[predicates.table].filter(row =>
      !predicates.equal.every(([column, value]) => row[column] === value));
  },
  insert: async (name, row) => { if (!table[name].some(item => item.bookSourceUrl === row.bookSourceUrl)) table[name].push(row); }
};
let sourceChanges = 0;
const db = methods('model/data/AppDatabase.ts',
  ['takeBookSource', 'putBackBookSource', 'getLockedBookSourceUrls', 'getShelfBooksUsingSource', 'deleteBookSource', 'isBookSourceLocked'], {
    store, initWithContext: async () => {}, markBookSourcesChanged: () => { sourceChanges++; },
    columnIndex: (_resultSet, column) => column,
    getStringColumn: (resultSet, column) => resultSet.at()[column] || '',
    getLongColumn: (resultSet, column) => resultSet.at()[column] || 0,
    getBookSource: async url => {
      const row = table.book_sources.find(item => item.bookSourceUrl === url);
      return row ? { bookSourceUrl: url, bookSourceName: row.bookSourceName, isLocked: row.isLocked === 1 } : null;
    },
    updateBookSourceListFields: async (url, fields) => Object.assign(table.book_sources.find(row => row.bookSourceUrl === url), fields)
  });
context.AppDatabase = { getInstance: () => db };
vm.runInContext(compile(`${bare('core/book/ChangeSourceAuthorMatch.ts')}\n${bare('utils/SearchResultAggregationStore.ets')}\n` +
  `${bare('core/book/SearchResultSources.ts')}\n${bare('utils/SearchSourceRemoval.ets')}\n` +
  `${read('components/book/SearchBookResultList.ets').match(/export function searchResultKeyOf[\s\S]*?\n}/)[0].replace('export ', '')}\n` +
  'Object.assign(globalThis, { SearchResultAggregationStore, SearchResultSources, SearchSourceRemoval, searchResultKeyOf });'), context);
const { SearchResultSources: sources, SearchSourceRemoval: removal } = context;

const row = (url, extra = {}) => ({ bookSourceUrl: url, bookSourceName: `名-${url}`, enabled: 1, isLocked: 0, isPinned: 0, isBottom: 0,
  customOrder: 7, addedTime: 1234, loginInfo: '登录', variable: '变量', ...extra });
const result = (origin, name, extra = {}) => ({ origin, originName: `名-${origin}`, name, author: '作者', bookUrl: `${origin}/${name}`,
  latestChapterTitle: '第一章', ...extra });

// 归并成书源行：顺序跟结果一致，同一书源给出几条时写条数。
assert.deepEqual(plain(sources.rowsOf([result('a', '甲'), result('b', '甲', { latestChapterTitle: '' }),
  result('a', '甲', { latestChapterTitle: '第二章' }), result('', '无')])), [
  { url: 'a', name: '名-a', detail: '2 条结果 · 最新：第一章', count: 2, locked: false },
  { url: 'b', name: '名-b', detail: '没有最新章节信息', count: 1, locked: false }
]);
assert.equal(sources.removedTitle(['甲'], 1), '已删除“甲”');
assert.equal(sources.removedTitle(['甲'], 0), '已禁用“甲”');
assert.equal(sources.removedTitle(['甲', '乙'], 2), '已删除 2 个书源');
assert.equal(sources.removedTitle(['甲', '乙'], 1), '已处理 2 个书源');
assert.match(sources.inUseText(['甲', '乙'], 2), /有 2 本书在用它：甲、乙。删除后这几本/);
assert.match(sources.inUseText(['甲', '乙', '丙', '丁'], 5), /：甲、乙、丙 等。/);
assert.match(sources.inUseText([], 1), /有 1 本书在用它。删除后这本/, '隐私书只算本数，不写书名');

// 搜索页：筛选、条数、状态行、消散对象。
let dissolved = [];
context.ListDissolve = {
  fadeOutBatch: async (_ui, keys) => { dissolved = plain(keys); }, particles: () => ({}),
  commit: (_ui, remove, clear) => { remove(); clear(); }, without: () => []
};
const search = methods('components/home/SearchPage.ets', ['applySearchResultsSnapshot', 'onResultSourcesChanged', 'searchFoundText',
  'removeSourceResults', 'forgetSearchResults', 'effectiveSearchCategory', 'searchCategoryCount'], {
  resultArrivalTracker: { record() {} }, searchExploreAggregateResults: true, searchResultCategory: 'all', isSearching: true,
  allSearchResults: [], searchResults: [], displayedSearchResults: [], removedResultCount: 0, foundStatusNote: null, statusMessage: '',
  dissolvingResults: [], getUIContext: () => ({}), usesSearchCategoryPager: () => false,
  accentColor: () => '', primaryTextColor: () => '', subTextColor: () => ''
});
watchers.set(sources.REVISION_KEY, [() => search.onResultSourcesChanged()]);
const found = [result('a', '甲'), result('b', '甲'), result('a', '乙'), result('b', '丙')];
search.applySearchResultsSnapshot(found);
assert.equal(sources.countOf('a'), 2);
await search.removeSourceResults('a');
assert.equal(dissolved.length, 1, '甲还有书源 b 的结果，只有乙消散');
assert.match(dissolved[0], /乙/);
assert.deepEqual(plain(search.displayedSearchResults.map(book => [book.name, book.aggregationCount])), [['甲', 1], ['丙', 1]]);
assert.equal(search.removedResultCount, 2);
// 还没搜完：它后面返回的结果也不显示，但撤销后都在。
search.applySearchResultsSnapshot([...found, result('a', '丁'), result('c', '丁')]);
assert.deepEqual(plain(search.searchResults.map(book => book.origin)), ['b', 'b', 'c']);
search.isSearching = false;
search.foundStatusNote = '；有书源需要网页验证';
sources.show(['a']);
assert.equal(search.statusMessage, '搜索完成，共找到 6 个结果，聚合为 4 组；有书源需要网页验证');
sources.hide('a');
assert.equal(search.statusMessage, '搜索完成，共找到 3 本书；有书源需要网页验证');
sources.hide('b'); sources.hide('c');
assert.match(search.statusMessage, /没有剩下的结果/);
search.forgetSearchResults();
assert.equal(sources.visible(found).length, 4, '新一轮搜索不沿用上一轮去掉的书源');
assert.equal(sources.countOf('a'), 0);

// 删除整行再撤销：排序、登录信息、变量、加入时间都不变；期间重新导入过就留新的。
const original = row('a', { isBottom: 1 });
table.book_sources = [{ ...original }, row('b'), row('locked', { isLocked: 1 })];
search.applySearchResultsSnapshot(found);
let entry = await removal.remove({}, 'a', '甲源', true);
assert.equal(entry.count, 2);
assert.deepEqual(table.book_sources.map(item => item.bookSourceUrl), ['b', 'locked']);
removal.offerUndo([entry]);
sources.hide('a');
await removal.undo({});
assert.deepEqual(table.book_sources.find(item => item.bookSourceUrl === 'a'), original);
assert.equal(search.searchResults.length, 4);
assert.equal(removal.pending().length, 0);
assert.ok(sourceChanges >= 2 && invalidated.includes('a'));
entry = await removal.remove({}, 'a', '甲源', true);
table.book_sources.push(row('a', { bookSourceName: '重新导入' }));
removal.offerUndo([entry]);
await removal.undo({});
assert.equal(table.book_sources.filter(item => item.bookSourceUrl === 'a').length, 1);
assert.equal(table.book_sources.find(item => item.bookSourceUrl === 'a').bookSourceName, '重新导入');
// 禁用与撤销；锁定的、不存在的都不动。
entry = await removal.remove({}, 'b', '乙源', false);
assert.equal(table.book_sources.find(item => item.bookSourceUrl === 'b').enabled, 0);
removal.offerUndo([entry]);
await removal.undo({});
assert.equal(table.book_sources.find(item => item.bookSourceUrl === 'b').enabled, 1);
for (const deleting of [true, false]) {
  assert.equal(await removal.remove({}, 'locked', '锁', deleting), null);
  assert.equal(await removal.remove({}, 'gone', '无', deleting), null);
}
assert.equal(table.book_sources.find(item => item.bookSourceUrl === 'locked').enabled, 1);
// 自选的搜索范围：从改库那一刻到撤销完成都留着它，胶囊收起后才去掉；没改成的不留。
{
  const range = methods('components/home/SearchPage.ets', ['pruneSearchSourceSelection'], {
    selectedSourceUrlsRaw: 'b\ngone', searchSourceUrlSet: new Set(), NO_SOURCES_SELECTED: 'none', isAllSearchSourcesSelected: () => false,
    isNoSearchSourcesSelected: () => false, selectedSourceUrls() { return this.selectedSourceUrlsRaw.split('\n'); }, saveSearchExploreSettings() {}
  });
  const realInvalidate = context.ExploreResultCache.invalidateSources;
  // 发现页缓存一清，搜索页马上重读书源并收拾自选范围，这时撤销胶囊还没出来。
  context.ExploreResultCache.invalidateSources = async () => {
    range.searchSourceUrlSet = new Set(table.book_sources.filter(item => item.enabled === 1).map(item => item.bookSourceUrl));
    range.pruneSearchSourceSelection();
  };
  const removed = await removal.remove({}, 'b', '乙源', false);
  assert.equal(range.selectedSourceUrlsRaw, 'b', '结果还在消散时也留着');
  removal.offerUndo([removed]);
  await removal.undo({});
  assert.equal(range.selectedSourceUrlsRaw, 'b', '撤销后仍在范围内');
  assert.equal(removal.undoable('b'), false);
  removal.offerUndo([await removal.remove({}, 'b', '乙源', false)]);
  runTimers();
  range.pruneSearchSourceSelection();
  assert.equal(range.selectedSourceUrlsRaw, 'none', '过了撤销时间才去掉');
  table.book_sources.find(item => item.bookSourceUrl === 'b').enabled = 1;
  await removal.remove({}, 'locked', '锁', false);
  assert.equal(removal.undoable('locked'), false);
  context.ExploreResultCache.invalidateSources = realInvalidate;
}
// 到时间自己收起；后一次顶掉前一次，计时重来。
removal.offerUndo([entry]);
removal.offerUndo([entry, entry]);
assert.equal(timers.size, 1);
assert.equal(removal.pending().length, 2);
runTimers();
assert.equal(removal.pending().length, 0);

// 插件的书源：“编辑”去插件设置，不进规则编辑页；菜单和面板都不给“删除”。
{
  const pushed = [];
  context.router = { pushUrl: target => pushed.push(plain(target)) };
  context.parsePluginShadowSourceUrl = url => ({ pluginId: url.slice('plugin://'.length).split('/')[0] });
  context.SourceActionKind = { EDIT: 'edit', SETTINGS: 'settings', LOGIN: 'login' };
  const kit = read('components/home/SourcePickerKit.ets');
  const at = kit.indexOf('static navigate(');
  const navigate = vm.runInContext(`(${compile(`({${kit.slice(at, kit.indexOf('\n  }', at) + 4).replace('static ', '')}})`)})`, context).navigate;
  for (const kind of ['edit', 'settings']) navigate(kind, 'plugin://com.demo/main', false);
  navigate('edit', 'https://a.test', false);
  assert.deepEqual(pushed.map(target => [target.url, Object.values(target.params)[0]]), [['pages/PluginSettings', 'com.demo'],
    ['pages/PluginSettings', 'com.demo'], ['pages/BookSourceEdit', 'https://a.test']]);
  assert.deepEqual([sources.fromPlugin('plugin://com.demo/main'), sources.fromPlugin('https://a.test')], [true, false]);
  const actions = read('components/home/SearchSourceActionLayer.ets');
  assert.match(actions, /if \(!SearchResultSources\.fromPlugin\(this\.menuUrl\)\) \{\s*PopupMenuAction\([^\n]*'删除书源'/);
  assert.match(actions, /if \(!SearchResultSources\.fromPlugin\(row\.url\)\) \{\s*this\.sheetRowAction\([^\n]*删除书源/);
}

// 浮层：单条弹菜单，多个书源弹面板；面板里去掉几个，关上后一起给撤销。
context.SearchSourceActionLayer = { SHEET_HEAD_HEIGHT: 104, SHEET_ROW_HEIGHT: 62 };
context.NativeSourceService = { isNative: () => false };
context.ThemeRuntime = { scrimColor: () => '' };
vm.runInContext(compile(`${read('components/home/SearchSourceActionLayer.ets').match(/^class SourceInUseParams[\s\S]*?\n}/m)[0]}\n` +
  'globalThis.SourceInUseParams = SourceInUseParams;'), context);
const backs = [];
context.router = { back: options => backs.push(options) };
const removedByPage = [];
let asked = null;
const layer = methods('components/home/SearchSourceActionLayer.ets', ['open', 'removeFromMenu', 'requestRemoval', 'askInUse', 'deleteInUse',
  'performRemoval', 'switchShelfBooks', 'offerSheetUndo', 'sheetResultCount', 'syncUndo', 'onActiveChanged'], {
  active: true, working: false, insideHome: false, layerHeight: 800, bottomInset: 20, menuShown: false, sheetShown: false,
  sheetRows: [], sheetEntries: [], undoShown: false, layerOrigin: () => [100, 10],
  getUIContext: () => ({ animateTo: (_options, update) => update() }),
  removeResults: async url => { removedByPage.push(url); sources.hide(url); },
  inUseSession: { open: (_context, builder) => builder(), close: () => { asked = null; } },
  inUseDialog: params => { asked = params; }
});
watchers.set(removal.REVISION_KEY, [() => layer.syncUndo()]);
table.book_sources = [row('a'), row('b'), row('c'), row('locked', { isLocked: 1 })];
search.applySearchResultsSnapshot([...found, result('c', '甲'), result('locked', '甲')]);
await layer.open('乙', [result('a', '乙')], 150, 60);
assert.deepEqual([layer.menuShown, layer.menuName, layer.menuCount, layer.menuLocked, layer.menuX, layer.menuY], [true, '名-a', 2, false, 50, 50]);
layer.removeFromMenu(false);
assert.equal(layer.menuShown, false);
await new Promise(resolve => setImmediate(resolve));
assert.deepEqual(removedByPage, ['a']);
assert.deepEqual([layer.undoShown, layer.undoTitle, layer.undoDetail], [true, '已禁用“名-a”', '去掉了 2 条结果']);
await removal.undo({});
assert.equal(layer.undoShown, false);
await layer.open('锁', [result('locked', '甲')], 0, 0);
assert.equal(layer.menuLocked, true);
layer.menuShown = false;

await layer.open('甲', search.searchResults.filter(book => book.name === '甲'), 0, 0);
assert.equal(layer.sheetShown, true);
assert.equal(layer.menuShown, false);
assert.deepEqual(plain(layer.sheetRows.map(item => [item.url, item.locked])), [['a', false], ['b', false], ['c', false], ['locked', true]]);
await layer.requestRemoval('a', '名-a', true);
await layer.requestRemoval('b', '名-b', false);
assert.deepEqual(plain(layer.sheetRows.map(item => item.url)), ['c', 'locked']);
assert.equal(layer.sheetShown, true, '去掉一个后面板不关');
assert.equal(layer.undoShown, false, '面板盖着时先不给撤销');
layer.sheetShown = false;
layer.offerSheetUndo();
assert.deepEqual([layer.undoShown, layer.undoTitle, layer.undoDetail], [true, '已处理 2 个书源', '去掉了 4 条结果']);
await removal.undo({});
assert.equal(table.book_sources.length, 4);
assert.equal(table.book_sources.find(item => item.bookSourceUrl === 'b').enabled, 1);
assert.equal(search.searchResults.length, 6);

// 书架上有书在用：先提醒，隐私书不写书名；取消不动，仍要删除才删，先换源去书架。
table.books = [{ origin: 'a', name: '旧书', isPrivate: 0, durChapterTime: 1 }, { origin: 'a', name: '新书', isPrivate: 0, durChapterTime: 9 },
  { origin: 'a', name: '秘密', isPrivate: 1, durChapterTime: 5 }, { origin: 'b', name: '别的', isPrivate: 0, durChapterTime: 5 },
  { origin: 'a', name: '只是试读', isPrivate: 0, durChapterTime: 99, pendingAddToShelf: 1 }]
  .map(book => ({ pendingAddToShelf: 0, ...book }));
await layer.requestRemoval('a', '名-a', true);
assert.match(asked.message, /有 3 本书在用它：新书、旧书 等。/);
assert.equal(asked.canSwitch, true);
assert.equal(table.book_sources.length, 4);
asked.onSwitch();
assert.equal(asked, null);
assert.deepEqual([appValues.get('shelfBatchSwitchOrigin'), appValues.get('homeTabRequestIndex')], ['a', 0]);
assert.ok(appValues.get('shelfBatchSwitchRequest') > 0);
assert.deepEqual(plain(backs), [{ url: 'pages/Index' }], '同名结果页要先退回首页');
assert.equal(table.book_sources.length, 4, '先换源不会顺手删掉');
await layer.requestRemoval('a', '名-a', true);
asked.onDelete();
await new Promise(resolve => setImmediate(resolve));
assert.equal(table.book_sources.some(item => item.bookSourceUrl === 'a'), false);
assert.equal(layer.undoTitle, '已删除“名-a”');
table.books = [{ origin: 'c', name: '秘密', isPrivate: 1, durChapterTime: 5, pendingAddToShelf: 0 }];
await layer.requestRemoval('c', '名-c', true);
assert.equal(asked.canSwitch, false, '只有隐私书在用时不给先换源');
await layer.requestRemoval('gone', '无', false);
assert.equal(toasts.length, 1);
layer.active = false;
layer.onActiveChanged();
assert.equal(layer.undoShown, false, '离开搜索后收起胶囊');

// 书架接到“先换源”：只换用着这个书源的书，不带隐私书，也不再换回它名下的其他结果。
const switched = [];
const shelf = methods('components/home/BookshelfPage.ets', ['onBatchSwitchRequest'], {
  shelfBatchSwitchRequest: 1, shelfScope: 'all', loadBooks: async () => {},
  allBooks: [{ name: '甲', origin: 'a' }, { name: '乙', origin: 'b' }, { name: '丙', origin: 'a', isPrivate: true }],
  startBatchSourceSwitch: (books, avoid) => switched.push([books.map(book => book.name), avoid])
});
appValues.set('shelfBatchSwitchOrigin', 'a');
shelf.onBatchSwitchRequest();
await new Promise(resolve => setImmediate(resolve));
assert.deepEqual(plain(switched), [[['甲'], 'a']]);
assert.equal(appValues.get('shelfBatchSwitchOrigin'), '');
// 换源进度：隐私书只在隐私书架里列出来，回到普通书架时清单和本数都不带；只剩隐私书时连胶囊一起收。
context.BatchSwitchItem = { SWITCHED: 2, MISSING: 3 };
const progress = methods('components/home/BookshelfPage.ets', ['dismissPrivateRefreshCapsule', 'syncBatchSwitchCount',
  'shownBatchSwitchItems', 'batchSwitchItemsOf'], { batchSwitchActive: true, shelfScope: 'private', shelfRefreshCapsuleVisible: true,
  shelfRefreshSheetVisible: true, hideShelfRefreshCapsule() { this.shelfRefreshCapsuleVisible = false; },
  batchSwitchItems: [{ state: 2, book: { name: '甲' } }, { state: 2, book: { name: '秘密', isPrivate: true } }] });
assert.equal(progress.batchSwitchItemsOf(2).length, 2);
progress.shelfScope = 'all';
progress.dismissPrivateRefreshCapsule();
assert.deepEqual([progress.batchSwitchItemsOf(2).map(item => item.book.name).join(), progress.shelfRefreshTotal, progress.shelfRefreshChecked,
  progress.shelfRefreshCapsuleVisible], ['甲', 1, 1, true]);
progress.batchSwitchItems = progress.batchSwitchItems.slice(1);
progress.dismissPrivateRefreshCapsule();
assert.deepEqual([progress.shelfRefreshCapsuleVisible, progress.shelfRefreshSheetVisible], [false, false]);
context.SourceFormProfile = { split: list => ({ kept: list }) };
context.BatchSourceSwitchPolicy = { eligible: (_author, authors) => authors.map((_name, index) => index) };
const batch = methods('core/book/BatchSourceSwitch.ets', ['sourcesFor', 'eligibleOf'], {
  avoidOrigin: '', scopeSources: [{ bookSourceUrl: 'a' }, { bookSourceUrl: 'b' }] });
assert.equal(batch.sourcesFor({}), undefined);
assert.equal(batch.eligibleOf({}, [result('a', '甲'), result('b', '甲')]).length, 2);
batch.avoidOrigin = 'a';
assert.deepEqual(plain(batch.sourcesFor({})), [{ bookSourceUrl: 'b' }]);
assert.deepEqual(plain(batch.eligibleOf({}, [result('a', '甲'), result('b', '甲')]).map(book => book.origin)), ['b']);

// 列表：只少了几项时按删除通知，留下的不重建；顺序变了或清空照旧整表重载。
const listSource = read('components/book/SearchBookResultList.ets');
const dataSource = vm.runInContext(compile(`${listSource.slice(listSource.indexOf('class SearchBookResultDataSource'),
  listSource.indexOf('@Component'))}\nnew SearchBookResultDataSource()`), context);
let notified = [];
dataSource.registerDataChangeListener({ onDatasetChange: operations => { notified = plain(operations); } });
const expect = (from, to, operations) => {
  dataSource.replace([...from], true); dataSource.replace([...to]);
  assert.deepEqual(notified, operations, `${from} -> ${to}`);
  assert.equal(dataSource.totalCount(), to.length);
};
expect('abcdef', 'adf', [{ type: 'delete', index: 1, count: 2 }, { type: 'delete', index: 4, count: 1 }]);
expect('abc', 'bc', [{ type: 'delete', index: 0, count: 1 }]);
expect('abc', 'ab', [{ type: 'delete', index: 2, count: 1 }]);
expect('abc', 'ca', [{ type: 'reload' }]);
expect('abc', '', [{ type: 'reload' }]);
expect('abc', 'ax', [{ type: 'reload' }]);
expect('ab', 'abc', [{ type: 'add', index: 2, count: 1 }]);

// 只有传了回调的页面响应长按，发现页的结果照旧按多久松手都是点开。
const pressList = methods('components/book/SearchBookResultList.ets', ['longPressDuration', 'pressBook'], { resultBook: key => ({ name: key }) });
Object.assign(context, { LONG_PRESS_MS: 500, LONG_PRESS_OFF_MS: 3600000 });
assert.equal(pressList.longPressDuration(), 3600000);
let pressed = null;
pressList.onLongPressBook = (book, x, y) => { pressed = [book.name, x, y]; };
assert.equal(pressList.longPressDuration(), 500);
pressList.pressBook('甲', { fingerList: [{ globalX: 3, globalY: 4 }] });
assert.deepEqual(pressed, ['甲', 3, 4]);
assert.doesNotMatch(read('components/home/ExplorePage.ets'), /onLongPressBook/);

// 铺满页面的浮层外面不能挂属性：会多包一层默认接触摸的节点，把整页的点按和滑动都挡掉。
for (const path of ['components/home/SearchPage.ets', 'pages/SearchResultGroup.ets']) {
  const page = read(path);
  for (const name of ['SearchSourceActionLayer', 'DeleteParticleLayer']) {
    const call = page.match(new RegExp(`^( *)${name}\\(\\{(?:.*\\}\\)|[\\s\\S]*?\\n\\1\\}\\))(.*\\n.*)`, 'm'));
    assert.ok(call, `${path} 里有 ${name}`);
    assert.doesNotMatch(call[2], /^\s*\./, `${path} 的 ${name} 外面挂了属性`);
  }
}

console.log('search-source-removal-check passed');
