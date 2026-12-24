#!/usr/bin/env node
// 插件读阅读统计、会话与跨书划线：真的跑一遍库里的 SQL（表结构取自 AppDatabase），看口径、时段拆分、并段和谁看不到。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { stripTypeScriptTypes } from 'node:module';
import { DatabaseSync } from 'node:sqlite';

process.env.TZ = 'Asia/Shanghai';
const read = (file) => fs.readFileSync(new URL(`../entry/src/main/ets/${file}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const compile = (source) => stripTypeScriptTypes(source
  .replace(/^import\s+[\s\S]*?from\s+['"][^'"]+['"];?\n/gm, '').replace(/^export /gm, ''), { mode: 'strip' });
const plain = (value) => JSON.parse(JSON.stringify(value));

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
}
const source = read('model/data/AppDatabase.ts');
const context = vm.createContext({ console, relationalStore: { RdbPredicates: Predicates }, ReaderInvisibleText: { isInvisible: () => false },
  CloudSyncChangeTracker: { markDataChanged() {} } });
vm.runInContext([compile(read('model/reader/BookAnnotation.ts')), compile(read('core/stats/BookReadStats.ts')), compile(source),
  compile(read('core/plugin/PluginReadingStatsBuilder.ts')),
  'globalThis.api = { appDb, BookAnnotation, BookAnnotationQuery, PluginReadingStatsBuilder };'].join('\n'), context);
const { appDb: db, BookAnnotation, BookAnnotationQuery, PluginReadingStatsBuilder: Builder } = context.api;

const sql = new DatabaseSync(':memory:');
for (const table of ['books', 'book_annotations', 'read_stats_books', 'read_stats_records']) {
  const at = source.indexOf(`CREATE TABLE IF NOT EXISTS ${table} (`);
  assert.ok(at > 0, table);
  sql.exec(source.slice(at, source.indexOf('`', at)));
  const known = new Set(sql.prepare(`PRAGMA table_info(${table})`).all().map((item) => item.name));
  for (const [, column, , definition] of source.matchAll(
    new RegExp(`\\{ table: '${table}', column: '(\\w+)', definition: (['"])(.+?)\\2 \\}`, 'g'))) {
    if (!known.has(column)) sql.exec(`ALTER TABLE ${table} ADD COLUMN ${definition}`);
  }
}
db.store = {
  querySql: async (query, args = []) => new ResultSet(sql.prepare(query).all(...args)),
  insert: async (table, data) => Number(sql.prepare(`INSERT INTO ${table} (${Object.keys(data)}) VALUES (${
    Object.keys(data).map(() => '?')})`).run(...Object.values(data)).lastInsertRowid),
  delete: async (p) => sql.prepare(`DELETE FROM ${p.table} WHERE ${p.clauses.join(' AND ')}`).run(...p.args).changes
};
const addBook = (bookUrl, extra = {}) => {
  const row = { bookUrl, name: `《${bookUrl}》`, author: '作者', isPrivate: 0, pendingAddToShelf: 0, ...extra };
  sql.prepare(`INSERT INTO books (${Object.keys(row)}) VALUES (${Object.keys(row).map(() => '?')})`).run(...Object.values(row));
};
const snapshot = (bookUrl, isPrivate = 0) => sql.prepare('INSERT INTO read_stats_books (bookUrl, bookKey, name, author, isPrivate) VALUES (?,?,?,?,?)')
  .run(bookUrl, bookUrl, `旧${bookUrl}`, '旧作者', isPrivate);
let serial = 0;
const at = (text) => new Date(`${text}+08:00`).getTime();
const record = (bookUrl, start, minutes, extra = {}) => {
  const row = { recordId: `r${++serial}`, ownerId: '', deviceId: 'phone', bookUrl, bookKey: bookUrl, dayKey: start.slice(0, 10),
    durationMs: Math.round(minutes * 60000), startedAt: at(start), deletedAt: 0, ...extra };
  sql.prepare(`INSERT INTO read_stats_records (${Object.keys(row)}) VALUES (${Object.keys(row).map(() => '?')})`).run(...Object.values(row));
};
const M = 60000;

addBook('a');
addBook('b');
addBook('secret', { isPrivate: 1 });
addBook('trial', { pendingAddToShelf: 1 });
snapshot('gone');
snapshot('goneSecret', 1);

{
  // 一分钟一条连着记；两台设备合计；别的账号、已删、私密书不算；没有起始时刻的单列。
  for (let i = 0; i < 40; i++) record('a', `2026-12-01T09:${String(i + 20).padStart(2, '0')}:30`, 1);
  record('a', '2026-12-01T21:00:00', 3, { deviceId: 'tablet', ownerId: 'me' });
  record('b', '2026-12-01T21:10:00', 2);
  record('b', '2026-12-01T22:00:00', 9, { ownerId: 'someone' });
  record('b', '2026-12-01T22:00:00', 9, { deletedAt: 5 });
  record('secret', '2026-12-01T22:00:00', 9);
  record('goneSecret', '2026-12-01T22:00:00', 9);
  record('gone', '2026-12-02T00:00:00', 30, { startedAt: 0 });
  // 导入的长记录：10:50 起读了 80 分钟，按钟点拆到三个小时里。
  record('b', '2026-12-03T10:50:00', 80);
  const quarter = await db.getReadStatsSpans('2026-12-01', '2026-12-03', 'me', '', 'quarter');
  assert.ok(quarter.length < 12, `四十条一分钟的记录应该合到几行里，实际 ${quarter.length} 行`);
  const stats = plain(Builder.stats(quarter, true, true));
  assert.deepEqual([stats.totalMs, stats.activeDays, stats.untimedMs], [(40 + 3 + 2 + 30 + 80) * M, 3, 30 * M]);
  assert.deepEqual(stats.days.map((day) => [day.dayKey, day.durationMs / M, day.bookCount]),
    [['2026-12-01', 45, 2], ['2026-12-02', 30, 1], ['2026-12-03', 80, 1]]);
  const hours = (day) => Object.fromEntries(stats.days[day].hours.map((ms, hour) => [hour, ms / M]).filter((item) => item[1]));
  assert.deepEqual(hours(0), { 9: 40, 21: 5 });
  assert.deepEqual(hours(1), {});
  assert.deepEqual(hours(2), { 10: 10, 11: 60, 12: 10 });
  assert.deepEqual(stats.days[0].books, [{ bookUrl: 'a', name: '《a》', author: '作者', onShelf: true, readMs: 43 * M },
    { bookUrl: 'b', name: '《b》', author: '作者', onShelf: true, readMs: 2 * M }]);
  assert.deepEqual(stats.days[1].books, [{ bookUrl: 'gone', name: '旧gone', author: '旧作者', onShelf: false, readMs: 30 * M }]);
  // 不要时段时一天一书一两行，合计相同；与阅读统计页的查询也相同。
  const daily = await db.getReadStatsSpans('2026-12-01', '2026-12-03', 'me', '', 'day');
  assert.equal(daily.length, 4);
  const brief = plain(Builder.stats(daily, false, false));
  assert.deepEqual([brief.totalMs, brief.untimedMs, 'hours' in brief.days[0], 'books' in brief.days[0]],
    [stats.totalMs, stats.untimedMs, false, false]);
  const page = await db.getReadStatsByDayRange('2026-12-01', '2026-12-03', '', 'me');
  assert.equal(page.reduce((sum, row) => sum + row.durationMs, 0), stats.totalMs, '与统计页口径一致');
  assert.equal(Builder.stats(await db.getReadStatsSpans('2026-12-01', '2026-12-31', 'me', 'b', 'day'), false, false).totalMs, 82 * M);
  assert.equal((await db.getReadStatsSpans('2026-12-01', '2026-12-31', 'me', 'secret', 'record')).length, 0, '指名要私密书也没有');
  assert.equal((await db.getReadStatsSpans('2026-12-05', '2026-12-04', 'me', '', 'day')).length, 0);
}
{
  // 差半小时的时区：一刻钟的格子不会跨钟点。
  sql.exec('DELETE FROM read_stats_records');
  record('a', '2026-12-01T09:44:00', 1);
  record('a', '2026-12-01T09:46:00', 1);
  process.env.TZ = 'Asia/Kolkata';
  const stats = plain(Builder.stats(await db.getReadStatsSpans('2026-12-01', '2026-12-01', '', '', 'quarter'), true, false));
  process.env.TZ = 'Asia/Shanghai';
  assert.deepEqual([stats.days[0].hours[7], stats.days[0].hours[6]], [2 * M, 0], '印度时间 07:14 与 07:16');
}
{
  // 会话：停顿 5 分钟以内算一次；跨零点接着算；两台设备、两本书各算各的；新的在前，可以翻页。
  sql.exec('DELETE FROM read_stats_records');
  record('a', '2026-12-01T20:00:00', 10);
  record('a', '2026-12-01T20:14:00', 6);
  record('a', '2026-12-01T20:26:00', 1);
  record('a', '2026-12-01T23:59:00', 1);
  record('a', '2026-12-02T00:00:00', 2);
  record('a', '2026-12-01T20:05:00', 4, { deviceId: 'tablet' });
  record('b', '2026-12-01T20:10:30', 3);
  record('b', '2026-12-01T00:00:00', 7, { startedAt: 0 });
  const rows = await db.getReadStatsSpans('2026-12-01', '2026-12-02', '', '', 'record');
  const all = plain(Builder.sessions(rows, 0, 100));
  const time = (ms) => new Date(ms).toTimeString().slice(0, 5);
  assert.deepEqual(all.sessions.map((item) => [item.bookUrl, item.dayKey, time(item.startedAt), time(item.endedAt), item.durationMs / M]), [
    ['a', '2026-12-01', '23:59', '00:02', 3], ['a', '2026-12-01', '20:26', '20:27', 1], ['b', '2026-12-01', '20:10', '20:13', 3],
    ['a', '2026-12-01', '20:05', '20:09', 4], ['a', '2026-12-01', '20:00', '20:20', 16]]);
  assert.deepEqual([all.hasMore, all.untimedMs], [false, 7 * M]);
  const second = plain(Builder.sessions(rows, 2, 2));
  assert.deepEqual([second.sessions.length, second.hasMore, second.sessions[0].bookUrl], [2, true, 'b']);
}
{
  // 跨书划线：装饰线、严格隐藏的线默认不给；私密书一条都不给；删掉的书、试读的书只有摘录。
  let time = 1000;
  const mark = async (bookUrl, extra = {}) => {
    const item = Object.assign(new BookAnnotation(), { bookUrl, bookName: `划时${bookUrl}`, quote: `句${++serial}`,
      createTime: ++time, updateTime: time }, extra);
    return await db.insertBookAnnotation(item);
  };
  const ids = {
    mine: await mark('a', { note: '想法' }),
    excerpt: await mark('b', { excerpt: true }),
    deco: await mark('a', { listed: false, sourcePluginId: 'io.x' }),
    hidden: await mark('a', { listed: false, hidden: true, note: '外部批注', sourcePluginId: 'io.x' }),
    adopted: await mark('a', { listed: false, hidden: true, excerpt: true, sourcePluginId: 'io.x' }),
    secret: await mark('secret', { excerpt: true }),
    goneExcerpt: await mark('gone', { excerpt: true }),
    goneMark: await mark('gone'),
    goneSecret: await mark('goneSecret', { excerpt: true }),
    trial: await mark('trial'),
    trialExcerpt: await mark('trial', { excerpt: true })
  };
  const nameOf = Object.fromEntries(Object.entries(ids).map(([name, id]) => [id, name]));
  const list = async (options = {}) => {
    const page = await db.queryAnnotations(Object.assign(new BookAnnotationQuery(), options));
    return { total: page.total, names: Array.from(page.items, (item) => nameOf[item.id]), page };
  };
  const first = await list();
  assert.deepEqual([first.total, first.names], [5, ['trialExcerpt', 'goneExcerpt', 'adopted', 'excerpt', 'mine']]);
  assert.deepEqual([first.page.items[1].bookName, first.page.authors[1], first.page.items[4].bookName, first.page.authors[4]],
    ['划时gone', '旧作者', '《a》', '作者']);
  assert.deepEqual((await list({ bookUrl: 'a', includeUnlisted: true })).names, ['adopted', 'hidden', 'deco', 'mine']);
  assert.equal((await list({ bookUrl: 'secret', includeUnlisted: true })).total, 0);
  assert.deepEqual((await list({ excerptOnly: true, offset: 1, limit: 2 })).names, ['goneExcerpt', 'adopted']);
  assert.deepEqual((await list({ from: 1002, to: 1005 })).names, ['excerpt']);
  sql.prepare('UPDATE book_annotations SET updateTime = 9000 WHERE id = ?').run(ids.mine);
  assert.deepEqual((await list({ updatedSince: 1005 })).names, ['goneExcerpt', 'trialExcerpt', 'mine'], '增量按改动时间从早到晚');
  assert.equal((await list({ offset: 99 })).names.length, 0);
  // 单本书的划线数、备份恢复用的是同一条规则。
  assert.deepEqual(plain(await db.getBookAnnotationCounts('a')), [2, 1, 1]);
  const restored = await db.restoreBookAnnotation({ bookUrl: 'b', quote: 'x', note: 'n', listed: false, hidden: true, createTime: 77 });
  assert.equal(sql.prepare('SELECT hidden FROM book_annotations WHERE id = ?').get(restored).hidden, 1);
  assert.equal((await list({ bookUrl: 'b' })).total, 1);
  assert.equal((await list({ bookUrl: 'b', includeUnlisted: true })).total, 2);
}
sql.close();
console.log('plugin-reading-data-check passed');
