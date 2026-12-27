// 书架检查更新：要检查的加跳过的等于书架本数，完结怎么认，以及静默检查进行中下拉时的接手、补查、计数和收尾。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { stripTypeScriptTypes } from 'node:module';
import { readEtsModule } from './lib/ets-module-staging.mjs';

const plain = value => JSON.parse(JSON.stringify(value));
const compile = code => stripTypeScriptTypes(code.replace(/^import [\s\S]*?;\r?\n/gm, '').replace(/^export /gm, ''));
const planCode = compile(fs.readFileSync(new URL('../entry/src/main/ets/utils/ShelfRefreshPlan.ts', import.meta.url), 'utf8'));
const source = readEtsModule('components/home/BookshelfPage.ets');
const pick = names => names.map(name => {
  const found = source.match(new RegExp(`^  (?:private |static |async )*${name}\\(`, 'm'));
  assert.ok(found, name);
  return source.slice(found.index, source.indexOf('\n  }', found.index) + 4);
}).join('\n');
const pickClass = name => source.slice(source.indexOf(`class ${name} {`), source.indexOf('\n}', source.indexOf(`class ${name} {`)) + 2);

const toasts = [];
let checkedTimes = new Map();
let openDatabase = async () => {};
const context = vm.createContext({
  console: { error() {}, warn() {}, info() {} }, Map, Set, Date, Promise, setTimeout, clearTimeout,
  HdsFeedback: { showToast: text => toasts.push(text) },
  LocalBookService: { isLocalBook: book => book.local === true },
  AppDatabase: { getInstance: () => ({ initWithContext: () => openDatabase() }) },
  AppStorage: { setOrCreate() {} }, getContext: () => null, RefreshStatus: { Inactive: 0 },
  ReadBookEngine: { createShelfRefreshWorker: () => ({}) },
  ShelfRefreshCheckStore: { load: async () => checkedTimes, checkedAt: (times, url) => times.get(url) ?? 0,
    mark() {}, flush: async () => {} },
  SHELF_REFRESH_CONCURRENCY: 6, SHELF_REFRESH_PER_SOURCE: 2, SHELF_SILENT_REFRESH_RECHECK_MS: 6 * 3600 * 1000,
  SHELF_SILENT_REFRESH_IDLE_MS: 1500
});
vm.runInContext(planCode + stripTypeScriptTypes(`
${pickClass('ShelfRefreshActiveBook')}
${pickClass('ShelfRefreshFailure')}
${pickClass('ShelfRefreshUpdate')}
class Page {
  ${pick(['waitForShelfIdle', 'joinShelfRefresh', 'shelfRefreshPlanOf', 'toastNothingToRefresh', 'syncShelfRefreshCount',
    'isShelfRefreshShown', 'shownShelfRefreshActive', 'shownShelfRefreshUpdates', 'shownShelfRefreshFailures',
    'finishShownShelfRefresh', 'summarizeShelfRefresh', 'dismissPrivateRefreshCapsule', 'refreshBookshelfToc',
    'beginShelfRefreshBook', 'endShelfRefreshBook', 'shelfRefreshCapsuleLabel', 'shelfRefreshCapsuleSecondary',
    'shelfRefreshListRunning', 'shelfRefreshActiveSorted', 'shelfRefreshQueuedCount'])}
}
Object.assign(globalThis, { ShelfRefreshPlan, ShelfRefreshQueue, ShelfRefreshUpdate, Page });`), context);
const { ShelfRefreshPlan, ShelfRefreshQueue, ShelfRefreshUpdate, Page } = context;

const book = (id, extra = {}) => ({ bookUrl: id, name: id, origin: extra.origin ?? `s-${id}`, canUpdate: true,
  kind: '', status: '', customTag: '', isPrivate: false, ...extra });

// 完结：书源状态按含字，分类和自定义标签只认整个标签。
{
  const marker = (kind, status, tag) => ShelfRefreshPlan.statusMarker(kind, status, tag);
  for (const tag of ['看完', '没看完', '已读完', '等完结', '等完本再看', '完结撒花']) {
    assert.equal(marker('玄幻', '', tag), '', `自定义标签“${tag}”不算完结`);
  }
  for (const tag of ['完结', '已完结', '玄幻,完本', '状态：完结']) assert.equal(marker('', '', tag), 'finished', tag);
  assert.equal(marker('玄幻,完结', '', ''), 'finished');
  assert.equal(marker('全本推荐,完本神作', '', ''), '');
  assert.equal(marker('', '已完结（共 300 章）', ''), 'finished');
  assert.equal(marker('', '已完', ''), 'finished');
  assert.equal(marker('完结', '连载中', ''), 'ongoing');
  assert.equal(marker('', '', ''), '');
}

// 29 本 = 21 本要检查 + 8 本跳过，每本只归一个原因。
{
  const books = Array.from({ length: 21 }, (_, i) => book(`b${i}`))
    .concat(Array.from({ length: 6 }, (_, i) => book(`f${i}`, { status: '已完结' })),
      [book('local', { local: true, status: '已完结' }), book('off', { canUpdate: false, status: '已完结' })]);
  const plan = ShelfRefreshPlan.of(books, item => item.local === true);
  assert.equal(plan.targets.length, 21);
  assert.deepEqual(plain(plan.skipped.map(group => [group.label, group.books.length])), [['已完结', 6], ['本地书', 1], ['已关闭检查', 1]]);
  assert.equal(plan.targets.length + ShelfRefreshPlan.countOf(plan.skipped), books.length);
}

// 队列：同源限两本；show 补进新书、排到最前、不重复派。
{
  const queue = new ShelfRefreshQueue([book('a1', { origin: 'a' }), book('a2', { origin: 'a' }), book('a3', { origin: 'a' })], 2);
  const first = queue.take();
  assert.equal(queue.take().bookUrl, 'a2');
  assert.equal(queue.take(), null, '同一书源已满两本');
  queue.show([book('a1', { origin: 'a' }), book('n1', { origin: 'n' })]);
  assert.equal(queue.pendingCount(), 2);
  assert.equal(queue.take().bookUrl, 'n1', '眼前的书先查');
  queue.finish(first);
  assert.deepEqual([queue.shownTotal(), queue.shownChecked(), queue.onlyHiddenLeft()], [2, 1, false]);
}

const tick = () => new Promise(resolve => setTimeout(resolve, 0));
const settle = async () => { for (let i = 0; i < 8; i++) await tick(); };

function makePage(allBooks, visible) {
  const page = Object.assign(new Page(), {
    allBooks, books: visible, shelfScope: 'all', shelfComponentActive: true, shelfContentTouching: false,
    shelfLastInteractionAt: 0, batchSwitchRunning: false, batchSwitchActive: false, batchSwitchItems: [],
    shelfRefreshRunning: false, shelfRefreshSilent: false, shelfRefreshRestart: false, shelfRefreshQueue: null,
    shelfRefreshTopUp: null, shelfRefreshSkipped: [], shelfRefreshTotal: 0, shelfRefreshChecked: 0, shelfRefreshActive: [],
    shelfRefreshFailures: [], shelfRefreshUpdates: [], shelfRefreshFailedUrls: [], shelfRefreshCancels: new Map(),
    shelfRefreshCapsuleVisible: false, shelfRefreshCapsuleDone: false, shelfRefreshCapsuleText: '', shelfRefreshCapsuleSubText: '',
    shelfRefreshSheetVisible: false, shelfRefreshNow: 0,
    running: new Map(), started: [], results: [], reloads: 0,
    shelfShowsLocalOnly: () => false, startShelfRefreshTicker() {}, stopShelfRefreshTicker() {}, bumpShelfRefreshCapsule() {},
    loadBooks: async () => { page.reloads++; },
    showShelfRefreshCapsule() { page.shelfRefreshCapsuleDone = false; page.shelfRefreshCapsuleVisible = true; },
    hideShelfRefreshCapsule() { page.shelfRefreshCapsuleVisible = false; },
    finishShelfRefreshCapsule(text, subText) {
      if (!page.shelfRefreshCapsuleVisible) return;
      Object.assign(page, { shelfRefreshCapsuleDone: true, shelfRefreshCapsuleText: text, shelfRefreshCapsuleSubText: subText });
      page.results.push(text);
    },
    recordShelfRefreshFailure: async () => {},
    runShelfRefreshBook: (_engine, _db, item) => {
      page.started.push(item.bookUrl);
      return new Promise(resolve => page.running.set(item.bookUrl, updated => {
        page.running.delete(item.bookUrl);
        resolve({ update: updated ? new ShelfRefreshUpdate(item, 1, '') : null, error: '', abandoned: false });
      }));
    }
  });
  page.complete = async (updated = false, match = () => true) => {
    for (const [url, done] of [...page.running]) if (match(url)) done(updated);
    await settle();
  };
  return page;
}
const drain = async (page, match) => {
  while ([...page.running.keys()].some(match ?? (() => true))) await page.complete(false, match);
};

// 手动下拉：胶囊的两个数加起来等于书架本数，查完给出结果。
{
  const books = Array.from({ length: 8 }, (_, i) => book(`b${i}`)).concat(book('done', { status: '完结' }), book('off', { canUpdate: false }));
  const page = makePage(books, books);
  const run = page.refreshBookshelfToc();
  await settle();
  assert.equal(page.running.size, 6);
  assert.equal(page.shelfRefreshCapsuleLabel() + page.shelfRefreshCapsuleSecondary(), '检查更新 0/8· 跳过 2');
  await page.complete(true, url => url === 'b0');
  assert.equal(page.shelfRefreshCapsuleLabel(), '检查更新 1/8');
  assert.equal(page.shelfRefreshQueuedCount(), 1);
  await drain(page);
  await run;
  assert.deepEqual(plain(page.results), ['1 本有更新']);
  assert.equal(page.shelfRefreshRunning, false);
  assert.equal(page.shelfRefreshCapsuleSecondary(), '', '结果里不再提跳过');
}

// 静默检查只剩 2 本要查（一本是隐私书）时下拉：不久前查过的补查，只算眼前的书，隐私书不进计数和清单。
{
  checkedTimes = new Map(['r0', 'r1', 'r2', 'r3', 'r4', 'r5'].map(url => [url, Date.now()]));
  const visible = [book('old'), ...['r0', 'r1', 'r2', 'r3', 'r4', 'r5'].map(url => book(url)), book('done', { status: '完结' })];
  const page = makePage([...visible, book('secret', { isPrivate: true })], visible);
  const run = page.refreshBookshelfToc(true);
  await settle();
  assert.deepEqual([...page.running.keys()].sort(), ['old', 'secret']);
  assert.equal(page.shelfRefreshCapsuleVisible, false);
  page.refreshBookshelfToc();
  await settle();
  assert.equal(page.shelfRefreshCapsuleLabel() + page.shelfRefreshCapsuleSecondary(), '检查更新 0/7· 跳过 1');
  assert.equal(page.running.size, 6, '接手后加开到 6 路');
  assert.ok(!page.shelfRefreshActiveSorted().some(item => item.book.bookUrl === 'secret'), '清单里没有隐私书');
  assert.ok(page.shelfRefreshActive.some(item => item.book.bookUrl === 'secret'), '隐私书照常在查');
  // 眼前 7 本查完就给结果，不等隐私书。
  await drain(page, url => url !== 'secret');
  assert.deepEqual(plain(page.results), ['没有新章节']);
  assert.equal(page.shelfRefreshRunning, true);
  assert.equal(page.shelfRefreshListRunning(), false);
  await page.complete(true);
  await run;
  assert.deepEqual(plain(page.results), ['没有新章节'], '后面查完的不再报一次');
  assert.equal(new Set(page.started).size, page.started.length, '没有一本查两遍');
}

// 静默检查在等手指离开时下拉：立刻开始派书。
{
  checkedTimes = new Map();
  const books = [book('x'), book('y')];
  const page = makePage(books, books);
  page.shelfContentTouching = true;
  const run = page.refreshBookshelfToc(true);
  await settle();
  assert.equal(page.running.size, 0);
  page.refreshBookshelfToc();
  await new Promise(resolve => setTimeout(resolve, 350));
  assert.equal(page.running.size, 2, '还按着也照常查');
  await drain(page);
  await run;
}

// 静默检查刚开始、还在开库时下拉：马上亮出胶囊，补进来的书和这一轮一起查。
{
  checkedTimes = new Map([['fresh', Date.now()]]);
  const books = [book('old'), book('fresh')];
  const page = makePage(books, books);
  let opened;
  openDatabase = () => new Promise(resolve => { opened = resolve; });
  const run = page.refreshBookshelfToc(true);
  await settle();
  page.refreshBookshelfToc();
  assert.equal(page.shelfRefreshRestart, false);
  assert.equal(page.shelfRefreshCapsuleVisible, true);
  assert.equal(page.shelfRefreshCapsuleLabel(), '检查更新 0/2');
  openDatabase = async () => {};
  opened();
  await settle();
  assert.deepEqual([...page.running.keys()].sort(), ['fresh', 'old']);
  await drain(page);
  await run;
  assert.equal(page.results.length, 1);
}

// 正在收尾时下拉、眼前还有没查的书：接着再查一轮，不丢掉这次下拉。
{
  checkedTimes = new Map([['fresh', Date.now()]]);
  const books = [book('old'), book('fresh')];
  const page = makePage(books, books);
  let release;
  page.loadBooks = () => new Promise(resolve => { release = resolve; });
  const run = page.refreshBookshelfToc(true);
  await settle();
  await page.complete();
  assert.equal(page.shelfRefreshTopUp, null);
  page.refreshBookshelfToc();
  assert.equal(page.shelfRefreshRestart, true);
  page.loadBooks = async () => {};
  release();
  await settle();
  assert.deepEqual([...page.running.keys()].sort(), ['fresh', 'old']);
  assert.equal(page.shelfRefreshCapsuleLabel(), '检查更新 0/2');
  await drain(page);
  await run;
  assert.equal(page.shelfRefreshRunning, false);
}

// 眼前没有要查的书：只提示，不亮出别处的进度。从隐私书架回来收起胶囊和清单。
{
  checkedTimes = new Map();
  const page = makePage([book('secret', { isPrivate: true }), book('done', { status: '完结' })], [book('done', { status: '完结' })]);
  const run = page.refreshBookshelfToc(true);
  await settle();
  page.refreshBookshelfToc();
  assert.equal(page.shelfRefreshCapsuleVisible, false);
  assert.equal(toasts.at(-1), '没有可刷新的连载书籍，已跳过1本完结');
  page.shelfScope = 'private'; page.books = [page.allBooks[0]];
  page.refreshBookshelfToc();
  assert.equal(page.shelfRefreshCapsuleLabel(), '检查更新 0/1');
  page.shelfRefreshSheetVisible = true;
  page.shelfScope = 'all'; page.dismissPrivateRefreshCapsule();
  assert.deepEqual([page.shelfRefreshCapsuleVisible, page.shelfRefreshSheetVisible], [false, false]);
  await drain(page);
  await run;
  assert.equal(page.results.length, 0);
}

console.log('shelf refresh plan check passed');
