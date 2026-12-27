#!/usr/bin/env node
// 书的加入、开始读、读完时间：真的跑一遍库里的 SQL。旧书升级、试读、换源、删书、备份恢复、别的设备带来的进度，各记成什么。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { stripTypeScriptTypes } from 'node:module';
import { DatabaseSync } from 'node:sqlite';
import { readEtsModule } from './lib/ets-module-staging.mjs';

const compile = (source) => stripTypeScriptTypes(source
  .replace(/^import\s+[\s\S]*?from\s+['"][^'"]+['"];?\r?\n/gm, '').replace(/^export /gm, ''), { mode: 'strip' });

class ResultSet {
  constructor(rows) { this.rows = rows; this.index = -1; this.keys = rows.length ? Object.keys(rows[0]) : []; }
  goToNextRow() { return ++this.index < this.rows.length; }
  goToFirstRow() { this.index = 0; return this.rows.length > 0; }
  getColumnIndex(key) { return this.keys.indexOf(key); }
  getString(index) { return String(this.rows[this.index][this.keys[index]] ?? ''); }
  getLong(index) { return Number(this.rows[this.index][this.keys[index]] ?? 0); }
  getDouble(index) { return this.getLong(index); }
  isColumnNull(index) { return this.rows[this.index][this.keys[index]] == null; }
  close() {}
}
class Predicates {
  constructor(table) { this.table = table; this.clauses = []; this.args = []; }
  equalTo(key, value) { this.clauses.push(`${key} = ?`); this.args.push(value); return this; }
  orderByDesc() { return this; }
  get where() { return this.clauses.length ? ` WHERE ${this.clauses.join(' AND ')}` : ''; }
}

let now = 1_000_000;
class FakeDate extends Date { static now() { return now; } }
const warnings = [];
const dbSource = fs.readFileSync(new URL('../entry/src/main/ets/model/data/AppDatabase.ts', import.meta.url), 'utf8').replace(/\r\n/g, '\n');

/** 每次像重新启动应用那样装一遍代码，库是同一个：内存里记着的东西都没了。 */
function start(sql) {
  const context = vm.createContext({ console: { ...console, warn: (...args) => warnings.push(args.join(' ')), info() {} }, Date: FakeDate,
    relationalStore: { RdbPredicates: Predicates }, BookIdentity: { keyOfBook: (book) => book.bookUrl },
    CloudSyncChangeTracker: { markDataChanged() {}, markReadingProgressChanged() {} } });
  vm.runInContext([compile(readEtsModule('model/data/Book.ts')), compile(readEtsModule('core/reader/ReaderReplaceBookState.ts')),
    compile(readEtsModule('model/data/BookTimelineTable.ts')), compile(dbSource),
    'globalThis.api = { Book, appDb, BookTimelineTable };'].join('\n'), context);
  const { appDb: db } = context.api;
  const run = (query, args = []) => sql.prepare(query).run(...args);
  const store = {
    writes: 0,
    executeSql: async (query, args) => { store.writes++; run(query, args); },
    querySql: async (query, args = []) => new ResultSet(sql.prepare(query).all(...args)),
    query: async (p) => new ResultSet(sql.prepare(`SELECT * FROM ${p.table}${p.where}`).all(...p.args)),
    insert: async (table, data) => Number(run(`INSERT INTO ${table} (${Object.keys(data)}) VALUES (${Object.keys(data).map(() => '?')})`,
      Object.values(data)).lastInsertRowid),
    batchInsert: async (table, rows) => { for (const row of rows) await store.insert(table, row); return rows.length; },
    update: async (data, p) => {
      if (p.table === 'book_timeline') store.writes++;
      return Number(run(`UPDATE ${p.table} SET ${Object.keys(data).map((key) => `${key}=?`)}${p.where}`, [...Object.values(data), ...p.args]).changes);
    },
    delete: async (p) => Number(run(`DELETE FROM ${p.table}${p.where}`, p.args).changes),
    createTransaction: async () => ({ ...store, execute: store.executeSql, commit: async () => {}, rollback: async () => {} })
  };
  db.store = store;
  db.recordBookMutation = async () => {};
  db.saveReadStatsBookSnapshot = async () => {};
  for (const name of ['deleteBookChapters', 'deleteBookCachedContent', 'deleteBookBookmarks', 'deleteBookAnnotations', 'moveSourceSwitchMarks']) {
    db[name] = async () => {};
  }
  db.deleteAudioOfflineFiles = async () => [];
  return { ...context.api, db, store };
}
function database() {
  const sql = new DatabaseSync(':memory:');
  for (const table of ['books', 'book_chapters', 'book_contents', 'bookmarks', 'book_annotations', 'read_stats_records']) {
    const at = dbSource.indexOf(`CREATE TABLE IF NOT EXISTS ${table} (`);
    assert.ok(at > 0, table);
    sql.exec(dbSource.slice(at, dbSource.indexOf('`', at)));
    const known = new Set(sql.prepare(`PRAGMA table_info(${table})`).all().map((item) => item.name));
    for (const [, column, , definition] of dbSource.matchAll(
      new RegExp(`\\{ table: '${table}', column: '(\\w+)', definition: (['"])(.+?)\\2 \\}`, 'g'))) {
      if (!known.has(column)) sql.exec(`ALTER TABLE ${table} ADD COLUMN ${definition}`);
    }
  }
  return sql;
}
const make = (Book, bookUrl, extra = {}, variables = {}) => {
  const book = Object.assign(new Book(), { bookUrl, name: bookUrl, origin: 'src', totalChapterNum: 10 }, extra);
  for (const [key, value] of Object.entries(variables)) book.putVariable(key, value);
  return book;
};
const row = (sql, bookUrl) => {
  const item = sql.prepare('SELECT addedAt, startedAt, finishedAt FROM book_timeline WHERE bookUrl=?').get(bookUrl);
  return item ? [item.addedAt, item.startedAt, item.finishedAt] : null;
};
const READ = { readStarted: '1' };

{
  // 升级：旧书不知道的记成 -1，对外是 0；本地书有导入时间，开始读从阅读记录里找；停在末章末尾的以后不再算刚读完。
  const sql = database();
  const app = start(sql);
  sql.exec(app.BookTimelineTable.CREATE_SQL);
  const { Book, db } = app;
  const add = async (...args) => { const book = make(Book, ...args); await db.store.insert('books', { bookUrl: book.bookUrl, origin: book.origin,
    totalChapterNum: book.totalChapterNum, durChapterIndex: book.durChapterIndex, durChapterPos: book.durChapterPos, variable: book.variable,
    pendingAddToShelf: book.pendingAddToShelf ? 1 : 0 }); };
  await add('new');
  await add('reading', { durChapterIndex: 3 }, READ);
  await add('timed', { durChapterIndex: 3 }, READ);
  await add('done', { durChapterIndex: 9, durChapterPos: 4 }, { ...READ, readProgressPageCount: '5' });
  await add('last', { durChapterIndex: 9, durChapterPos: 1 }, { ...READ, readProgressPageCount: '5' });
  await add('file', { origin: 'local' }, { bookAddTime: '777' });
  await add('trial', { pendingAddToShelf: true });
  for (const [id, at, deleted] of [['a', 500, 0], ['b', 400, 0], ['c', 100, 1], ['d', 0, 0]]) {
    await db.store.insert('read_stats_records', { recordId: id, deviceId: 'x', bookUrl: 'timed', bookKey: 'k', dayKey: 'd', durationMs: 1, startedAt: at, deletedAt: deleted });
  }
  await db.migrateBookTimeline();
  await db.migrateBookTimeline();
  assert.deepEqual(['new', 'reading', 'timed', 'done', 'last', 'file', 'trial'].map((url) => row(sql, url)),
    [[-1, 0, 0], [-1, -1, 0], [-1, 400, 0], [-1, -1, -1], [-1, -1, 0], [777, 0, 0], [0, 0, 0]]);
  const seen = (await db.getBookTimelines()).get('done');
  assert.deepEqual([seen.addedAt, seen.startedAt, seen.finishedAt], [0, 0, 0]);
  assert.equal(await db.markBookFinished('done', now), false, '升级前就读完的不算刚读完');
  assert.equal(await db.markBookFinished('last', now), true);
  now += 10;
  assert.equal(await db.markBookFinished('last', now), false);
  const again = start(sql);
  assert.equal(await again.db.markBookFinished('last', now), false, '重启之后也只算一次');
  assert.deepEqual(row(sql, 'last'), [-1, -1, now - 10]);
  // 旧书接着读，开始时间仍是不知道。
  await again.db.updateBookReadingProgress('reading', '五', 4, 0, now, '{}');
  assert.deepEqual(row(sql, 'reading'), [-1, -1, 0]);
}
{
  const sql = database();
  let app = start(sql);
  sql.exec(app.BookTimelineTable.CREATE_SQL);
  const { Book } = app;
  // 新加的书：加入时间；只改了排版、停在开头的不算开始读；第一次有进度时记下，之后不变，翻页也不再碰这张表。
  now = 2000;
  await app.db.insertBook(make(Book, 'a'));
  await app.db.updateBookReadingProgress('a', '一', 0, 0, 2100, '{}');
  assert.deepEqual(row(sql, 'a'), [2000, 0, 0]);
  await app.db.updateBookReadingProgress('a', '一', 0, 2, 2200, '{"readStarted":"1"}');
  const writes = app.store.writes;
  for (let i = 0; i < 5; i++) await app.db.updateBookReadingProgress('a', '二', 1, i, 2300 + i, '{"readStarted":"1"}');
  assert.equal(app.store.writes, writes);
  assert.deepEqual(row(sql, 'a'), [2000, 2200, 0]);
  // 试读：先读后留下，留下时才算加入；留着旧对象的后台再存一次不改。
  await app.db.insertBook(make(Book, 't', { pendingAddToShelf: true }));
  await app.db.updateBookReadingProgress('t', '二', 1, 0, 2400, '{}');
  await app.db.updateBook(make(Book, 't', { pendingAddToShelf: true, durChapterIndex: 1 }));
  assert.deepEqual(row(sql, 't'), [0, 2400, 0]);
  now = 2500;
  await app.db.updateBook(make(Book, 't', { durChapterIndex: 1 }));
  now = 2600;
  app = start(sql);
  await app.db.updateBook(make(app.Book, 't', { durChapterIndex: 1 }));
  assert.deepEqual(row(sql, 't'), [2500, 2400, 0]);
  // 换源跟着走，目标地址上原来的不要；删书后重新加入是新的一本。
  await app.db.insertBook(make(app.Book, 'b'));
  assert.equal(await app.db.markBookFinished('a', 2700), true);
  await app.db.commitBookSourceSwitch('a', make(app.Book, 'b', { durChapterIndex: 1 }), []);
  assert.deepEqual([row(sql, 'a'), row(sql, 'b')], [null, [2000, 2200, 2700]]);
  assert.equal(await app.db.markBookFinished('b', 2800), false);
  await app.db.deleteBook('b');
  assert.equal(row(sql, 'b'), null);
  now = 3000;
  await app.db.insertBook(make(app.Book, 'b'));
  assert.deepEqual(row(sql, 'b'), [3000, 0, 0]);
  assert.equal(await app.db.markBookFinished('b', 3100), true);
  // PDF 用换源的事务一次写好书和目录；重新解析不改。
  await app.db.commitBookSourceSwitch('pdf', make(app.Book, 'pdf', { origin: 'local' }, { bookAddTime: '2950' }), [], true);
  now = 3200;
  await app.db.commitBookSourceSwitch('pdf', make(app.Book, 'pdf', { origin: 'local' }, { bookAddTime: '2950' }), [], true);
  assert.deepEqual(row(sql, 'pdf'), [2950, 0, 0]);
  // 别的设备带来的书和进度：不知道原来的时间，不拿今天冒充。
  await app.db.restoreBook(make(app.Book, 'cloud', { durChapterIndex: 3 }));
  assert.deepEqual(row(sql, 'cloud'), [-1, -1, 0]);
  await app.db.insertBook(make(app.Book, 'far'));
  await app.db.noteBookStartedElsewhere('far');
  await app.db.updateBookReadingProgress('far', '三', 2, 0, 3300, '{}');
  assert.deepEqual(row(sql, 'far'), [3200, -1, 0]);
}
{
  // 备份：只并进已经恢复好的书，取更早的；没选恢复进度时不动读过、读完；旧备份、坏数据不影响。
  const sql = database();
  const { Book, db, BookTimelineTable } = start(sql);
  sql.exec(BookTimelineTable.CREATE_SQL);
  now = 5000;
  await db.restoreBook(make(Book, 'x', { durChapterIndex: 2 }));
  await db.insertBook(make(Book, 'y'));
  const saved = [{ bookUrl: 'x', addedAt: 100, startedAt: 200, finishedAt: -1 }, { bookUrl: 'y', addedAt: 9000, startedAt: 300, finishedAt: 400 },
    { bookUrl: 'gone', addedAt: 1, startedAt: 1, finishedAt: 1 }, null, { bookUrl: 5 }];
  await db.restoreBookTimelines(saved, false);
  assert.deepEqual([row(sql, 'x'), row(sql, 'y'), row(sql, 'gone')], [[100, -1, 0], [5000, 0, 0], null]);
  await db.restoreBookTimelines(saved, true);
  assert.deepEqual([row(sql, 'x'), row(sql, 'y')], [[100, 200, -1], [5000, 300, 400]]);
  await db.restoreBookTimelines([{ bookUrl: 'x', addedAt: 'oops' }], true);
  assert.deepEqual(row(sql, 'x'), [100, 200, -1]);
  assert.equal((await db.getBookTimelinesForBackup()).map((item) => item.bookUrl).sort().join(), 'x,y');
}
{
  // 这张表坏了也不能挡住存书和存进度。
  const sql = database();
  const { Book, db } = start(sql);
  warnings.length = 0;
  await db.insertBook(make(Book, 'a'));
  await db.updateBookReadingProgress('a', '三', 2, 0, 10, '{}');
  assert.equal(await db.markBookFinished('a', 1), false);
  await db.deleteBook('a');
  assert.equal(sql.prepare('SELECT COUNT(*) AS n FROM books').get().n, 0);
  assert.ok(warnings.some((text) => text.includes('BookTimeline')));
}
{
  // 什么时候算读到末尾。
  const source = fs.readFileSync(new URL('../entry/src/main/ets/pages/ReadBook.ets', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
  const start = source.indexOf('  readerAtBookEnd(');
  const body = stripTypeScriptTypes(`({${source.slice(start, source.indexOf('\n  }\n', start) + 4)}})`, { mode: 'strip' });
  const at = (state, chapterIndex, pageIndex, pageCount) => Object.assign(vm.runInNewContext(body), {
    chapters: [1, 2, 3], readerPageVisible: true, readerComicPaginationParsing: !!state.parsing, readerContinuousReachedEnd: state.reached !== false,
    isReaderComicModeActive: () => !!state.comic, isReaderContinuousScrollSurfaceActive: () => 'scrollEnd' in state,
    readerComicScroller: { isAtEnd: () => { if (state.scrollEnd === null) throw new Error('没绑定'); return state.scrollEnd; } },
    isReaderComicDualPageActive: () => !!state.dualComic, isLandscapeDoublePageActive: () => !!state.dual
  }, state.over).readerAtBookEnd(chapterIndex, pageIndex, pageCount);
  assert.deepEqual([at({}, 2, 4, 5), at({}, 2, 3, 5), at({}, 1, 4, 5), at({}, 2, 0, 0), at({}, 2, 0, 1)], [true, false, false, false, true]);
  assert.deepEqual([at({ dual: true }, 2, 3, 5), at({ dual: true }, 2, 2, 5), at({ dualComic: true, comic: true }, 2, 3, 5)], [true, false, true]);
  assert.deepEqual([at({ comic: true, parsing: true }, 2, 4, 5), at({ comic: true }, 2, 4, 5)], [false, true]);
  assert.deepEqual([at({ scrollEnd: false }, 2, 4, 5), at({ scrollEnd: true }, 2, 3, 5), at({ scrollEnd: true, reached: false }, 2, 4, 5),
    at({ scrollEnd: null }, 2, 4, 5)], [false, true, false, false], '滚动阅读看滑到底没有，不看页码');
  assert.equal(at({ scrollEnd: false, over: { readerPageVisible: false } }, 2, 4, 5), true, '后台朗读按念到的那页');
}
console.log('book timeline: ok');
