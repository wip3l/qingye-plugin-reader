// 没在书架上的书从阅读记录接着读：续读信息的存取、保留条件、数量上限、随记录清除。跑生产代码与真 SQL，界面由编译检查。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { randomUUID } from 'node:crypto';
import { stripTypeScriptTypes } from 'node:module';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { readEtsModule } from './lib/ets-module-staging.mjs';

const root = new URL('../entry/src/main/ets/', import.meta.url);
const strip = text => stripTypeScriptTypes(text.replace(/^import[\s\S]*?;\r?\n/gm, '').replace(/^export /gm, ''), { mode: 'strip' });
function load(file, globals, names) {
  const context = vm.createContext({ console, ...globals });
  vm.runInContext(`${strip(fs.readFileSync(new URL(file, root), 'utf8'))}\nthis.exports={${names}};`, context);
  return context.exports;
}
const Book = vm.runInNewContext(`${strip(readEtsModule('model/data/Book.ts'))}\nBook;`);
const { ReadResume } = load('core/stats/ReadResume.ts', { Book }, 'ReadResume');

class ResultSet {
  constructor(rows) { this.rows = rows; this.index = -1; this.keys = rows.length ? Object.keys(rows[0]) : []; }
  goToNextRow() { return ++this.index < this.rows.length; }
  goToFirstRow() { this.index = 0; return this.rows.length > 0; }
  getString(index) { return String(this.rows[this.index][this.keys[index]] ?? ''); }
  getLong(index) { return Number(this.rows[this.index][this.keys[index]] ?? 0); }
  close() {}
}
class Predicates {
  constructor(table) { this.table = table; this.clauses = []; this.args = []; }
  equalTo(key, value) { this.clauses.push(`${key} = ?`); this.args.push(value); return this; }
}

const SOURCE = 'https://source.test';
const novel = (id, readAt, extra = {}) => Object.assign(new Book(), {
  bookUrl: `${SOURCE}/${id}`, tocUrl: `${SOURCE}/${id}/toc`, origin: SOURCE, originName: '测试源', name: `书${id}`, author: '作者',
  durChapterIndex: 12, durChapterPos: 3, durChapterTitle: '第十三章', durChapterTime: readAt,
  variable: JSON.stringify({ readStarted: '1', token: 'abc' })
}, extra);
const keyOf = book => `${book.origin}\n${book.bookUrl}`;

async function harness(t) {
  const sql = new DatabaseSync(':memory:');
  t.after(() => sql.close());
  sql.exec(`CREATE TABLE books (bookUrl TEXT PRIMARY KEY, origin TEXT, name TEXT, durChapterIndex INTEGER, durChapterTime INTEGER,
      isPrivate INTEGER DEFAULT 0, pendingAddToShelf INTEGER DEFAULT 0);
    CREATE TABLE bookmarks (bookUrl TEXT); CREATE TABLE book_annotations (bookUrl TEXT);
    CREATE TABLE read_stats_records (recordId TEXT PRIMARY KEY, bookUrl TEXT, bookKey TEXT, deletedAt INTEGER DEFAULT 0);`);
  const { appDb: db, AppDatabase, UnshelvedReadBook } = load('model/data/AppDatabase.ts', {
    Book, relationalStore: { RdbPredicates: Predicates }, util: { generateRandomUUID: randomUUID },
    BookIdentity: { cloudIdentityValue: keyOf, keyOfBook: book => book.bookUrl },
    ReaderReplaceBookState: { ensureStored() {} },
    BookTimelineTable: { async inserted() {}, async removed() {} },
    CloudSyncChangeTracker: { markDataChanged() {}, markReadingProgressChanged() {} }
  }, 'appDb, AppDatabase, UnshelvedReadBook');
  db.store = {
    executeSql: async (query, args = []) => sql.prepare(query).run(...args),
    querySql: async (query, args = []) => new ResultSet(sql.prepare(query).all(...args)),
    insert: async (table, data) => sql.prepare(`INSERT INTO ${table} (bookUrl, origin, name, durChapterIndex, durChapterTime,
      isPrivate, pendingAddToShelf) VALUES (?,?,?,?,?,?,?)`).run(data.bookUrl, data.origin, data.name, data.durChapterIndex,
      data.durChapterTime, data.isPrivate, data.pendingAddToShelf),
    delete: async p => sql.prepare(`DELETE FROM ${p.table} WHERE ${p.clauses.join(' AND ')}`).run(...p.args).changes
  };
  const full = new Map();
  db.getBook = async url => sql.prepare('SELECT 1 FROM books WHERE bookUrl=?').get(url) ? full.get(url) : null;
  const insert = db.insertBook.bind(db);
  db.insertBook = async (book, reason) => { full.set(book.bookUrl, book); await insert(book, reason); };
  const sources = new Set([SOURCE]);
  db.getBookSource = async origin => sources.has(origin) ? { bookSourceUrl: origin, bookSourceName: '测试源' } : null;
  db.restoreMissingChapterCounts = db.recordBookMutation = db.saveReadStatsBookSnapshot = async () => {};
  db.deleteBookChapters = db.deleteBookCachedContent = db.deleteBookBookmarks = db.deleteBookAnnotations = async () => {};
  db.deleteAudioOfflineFiles = async () => [];
  await db.createReadResumeTable();
  const state = { recording: true, playing: '', shelf: null, timers: new Map() };
  const { ReadHistoryKeeper: Keeper } = load('utils/ReadHistoryKeeper.ets', {
    appDb: db, UnshelvedReadBook, ReadResume, BookIdentity: { keyOfBook: book => book.bookUrl },
    ReadStatsSettingsStore: { isRecording: () => state.recording },
    ReaderTtsFloatingSession: { isPlayingBook: url => url === state.playing },
    SearchBookShelfHelper: { findShelfBookByKey: async () => state.shelf },
    AppStorage: { setOrCreate() {} },
    setTimeout: run => { const id = state.timers.size + 1; state.timers.set(id, run); return id; },
    clearTimeout: id => state.timers.delete(id)
  }, 'ReadHistoryKeeper');
  AppDatabase.beforeBookDelete = (book, reason) => Keeper.rememberDeletedBook(book, reason);
  const record = (book, deletedAt = 0) => sql.prepare('INSERT INTO read_stats_records VALUES (?,?,?,?)')
    .run(randomUUID(), book.bookUrl, keyOf(book), deletedAt);
  const resumes = () => sql.prepare('SELECT bookUrl FROM read_resume_books ORDER BY readAt DESC').all().map(r => r.bookUrl);
  const stored = () => sql.prepare('SELECT bookUrl FROM books ORDER BY durChapterTime DESC').all().map(r => r.bookUrl);
  return { sql, db, Keeper, state, sources, record, resumes, stored };
}

test('resume payload keeps what opening needs and drops shelf-only fields', () => {
  const book = novel('a', 1000, { group: 8, isPinned: true, customTag: '标签', customCoverUrl: '/local/cover.jpg', type: 2 });
  const back = ReadResume.unpack(ReadResume.pack(book));
  for (const key of ['bookUrl', 'tocUrl', 'origin', 'originName', 'name', 'author', 'type', 'variable',
    'durChapterIndex', 'durChapterPos', 'durChapterTitle', 'durChapterTime']) assert.equal(back[key], book[key], key);
  assert.equal(back.pendingAddToShelf, true);
  assert.equal(back.lastCheckTime, 0, 'details are fetched again, no catalog is kept');
  assert.equal(back.group, 0); assert.equal(back.isPinned, false);
  assert.equal(back.customTag, ''); assert.equal(back.customCoverUrl, '');
  for (const raw of ['', 'null', '{', '{"version":1}', '{"version":9,"bookUrl":"a","origin":"b"}']) assert.equal(ReadResume.unpack(raw), null);
  assert.equal(ReadResume.pack(novel('big', 1, { variable: 'x'.repeat(300 * 1024) })), '', 'oversized variables are not kept');
});

test('record keys give back the source edition only when they carry one', () => {
  const edition = ReadResume.editionOf(`${SOURCE}\n${SOURCE}/a`);
  assert.equal(edition.origin, SOURCE); assert.equal(edition.bookUrl, `${SOURCE}/a`);
  for (const key of ['', `${SOURCE}/a`, 'local\n/data/a.txt', 'local-content-v1\nhash', 'stable-v2\nkey', 'a\n']) {
    assert.equal(ReadResume.editionOf(key), null, JSON.stringify(key));
  }
});

test('declined trial and removed shelf book reopen at the same place as a trial book', async t => {
  for (const [pending, reason] of [[true, 'temporary_read_declined'], [false, 'bookshelf_user_delete'],
    [false, 'bookshelf_batch_delete'], [false, 'search_result_explicit_remove']]) {
    const h = await harness(t);
    const book = novel('a', 1000, { pendingAddToShelf: pending });
    await h.db.insertBook(book); h.record(book);
    await h.db.deleteBook(book.bookUrl, reason);
    assert.deepEqual(h.stored(), [], 'the book row itself is gone, late writers cannot bring it back');
    assert.equal(await h.Keeper.prepareResume([keyOf(book)]), book.bookUrl, reason);
    const back = await h.db.getBook(book.bookUrl);
    assert.equal(back.durChapterIndex, 12); assert.equal(back.durChapterPos, 3);
    assert.equal(back.pendingAddToShelf, true, 'it does not return to the shelf');
    assert.deepEqual(h.resumes(), [], 'the live record replaces the resume entry');
  }
});

test('nothing is kept for other deletions, private, local, unread books or with recording off', async t => {
  const h = await harness(t);
  const cases = [[novel('sync', 1), 'cloud_remote_delete'], [novel('reset', 1), 'private_shelf_reset'],
    [novel('private', 1, { isPrivate: true }), 'bookshelf_user_delete'],
    [novel('local', 1, { origin: 'local' }), 'bookshelf_user_delete'],
    [novel('unread', 1, { durChapterIndex: 0, durChapterPos: 0, variable: '' }), 'bookshelf_user_delete']];
  for (const [book, reason] of cases) { await h.db.insertBook(book); await h.db.deleteBook(book.bookUrl, reason); }
  h.state.recording = false;
  await h.db.insertBook(novel('off', 1)); await h.db.deleteBook(novel('off', 1).bookUrl, 'temporary_read_declined');
  assert.deepEqual(h.resumes(), []);
  h.state.recording = true;
  const again = novel('again', 5);
  await h.db.insertBook(again); await h.db.deleteBook(again.bookUrl, 'bookshelf_user_delete');
  assert.deepEqual(h.resumes(), [again.bookUrl]);
  await h.db.deleteBook(again.bookUrl, 'cloud_remote_delete');
  assert.deepEqual(h.resumes(), [], 'a later deletion drops the stale place');
});

test('resume needs the source, skips private books and prefers a re-added shelf copy', async t => {
  const h = await harness(t);
  const book = novel('a', 1000);
  await h.db.insertBook(book); h.record(book);
  await h.db.deleteBook(book.bookUrl, 'bookshelf_user_delete');
  h.sources.clear();
  assert.equal(await h.Keeper.prepareResume([keyOf(book)]), '');
  assert.deepEqual(h.stored(), []);
  h.sources.add(SOURCE);
  h.state.shelf = novel('moved', 2000);
  assert.equal(await h.Keeper.prepareResume([keyOf(book)]), h.state.shelf.bookUrl);
  assert.deepEqual(h.stored(), []);
  const secret = novel('secret', 1, { isPrivate: true });
  await h.db.insertBook(secret); h.record(secret);
  assert.equal(await h.Keeper.prepareResume([keyOf(secret)]), '');
  assert.equal(await h.Keeper.prepareResume([]), '');
});

test('only the latest 50 unshelved books stay; shelf, marked, playing and just opened books are untouched', async t => {
  const h = await harness(t);
  for (let i = 0; i < 40; i++) await h.db.insertBook(novel(`t${i}`, 10000 + i, { pendingAddToShelf: true }));
  for (let i = 0; i < 20; i++) {
    await h.db.insertBook(novel(`r${i}`, 5000 + i)); await h.db.deleteBook(novel(`r${i}`, 0).bookUrl, 'bookshelf_batch_delete');
  }
  const old = ['marked', 'playing', 'opened', 'plain'].map((id, i) => novel(id, 10 + i, { pendingAddToShelf: true }));
  for (const book of old) { await h.db.insertBook(book); h.record(book); }
  await h.db.insertBook(novel('shelf', 1));
  h.sql.prepare('INSERT INTO bookmarks VALUES (?)').run(old[0].bookUrl);
  h.state.playing = old[1].bookUrl;
  await h.Keeper.prepareResume([keyOf(old[2])]);
  assert.equal(h.state.timers.size, 1, 'batch deletions share one delayed cleanup');
  await h.Keeper.trim();
  assert.equal(h.resumes().length, 10);
  assert.equal(h.resumes()[0], `${SOURCE}/r19`, 'the most recent ones are kept');
  const left = h.stored();
  assert.equal(left.filter(url => /\/t\d+$/.test(url)).length, 40);
  for (const id of ['marked', 'playing', 'opened', 'shelf']) assert(left.includes(`${SOURCE}/${id}`), id);
  assert(!left.includes(`${SOURCE}/plain`));
});

test('deleting every record of an unshelved book forgets its place, partial deletion does not', async t => {
  const h = await harness(t);
  const removed = novel('removed', 1), partial = novel('partial', 2), trial = novel('trial', 3, { pendingAddToShelf: true });
  const marked = novel('marked', 4, { pendingAddToShelf: true }), shelf = novel('shelf', 5);
  for (const book of [removed, partial, trial, marked, shelf]) { await h.db.insertBook(book); h.record(book, 9); }
  h.sql.prepare('INSERT INTO book_annotations VALUES (?)').run(marked.bookUrl);
  h.record(partial);
  for (const book of [removed, partial]) await h.db.deleteBook(book.bookUrl, 'bookshelf_user_delete');
  await h.Keeper.forgetWithoutRecords([removed, partial, trial, marked, shelf].map(keyOf));
  assert.deepEqual(h.resumes(), [partial.bookUrl]);
  assert.deepEqual(h.stored(), [shelf.bookUrl, marked.bookUrl]);
});
