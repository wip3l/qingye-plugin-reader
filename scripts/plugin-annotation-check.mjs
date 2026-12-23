#!/usr/bin/env node
// 插件划线：颜色与线宽规整、批量写入的时间戳互不相同、装饰线不进列表、批量删除只删本书的。
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { stripTypeScriptTypes } from 'node:module';
import { readEtsModule } from './lib/ets-module-staging.mjs';

const compile = (source) => stripTypeScriptTypes(source
  .replace(/^import\s+[\s\S]*?from\s+['"][^'"]+['"];?\r?\n/gm, '')
  .replace(/^export /gm, ''), { mode: 'strip' });

const host = readEtsModule('core/plugin/AppPluginHost.ets').replace(/\r\n/g, '\n');
const from = host.indexOf('  async addBookAnnotation(');
const to = host.indexOf('  async getBookBookmarks()');
assert.ok(from > 0 && to > from);

const rows = [];
const signals = [];
let transactions = 0;
let snapshot = null;
const context = vm.createContext({
  console, ReaderInvisibleText: {},
  AppDatabase: { getInstance: () => ({
    initWithContext: async () => {},
    insertBookAnnotations: async (items) => {
      transactions++;
      return items.map((item) => { item.id = rows.length + 1; rows.push(item); return item.id; });
    },
    getBookAnnotations: async (url) => rows.filter((item) => item.bookUrl === url),
    deleteBookAnnotationsById: async (ids) => ids.forEach((id) => rows.splice(rows.findIndex((item) => item.id === id), 1))
  }) },
  PluginLibraryBridge: { snapshot: () => snapshot },
  PluginReaderSignals: { emitAnnotationsChanged: (url) => signals.push(url) }
});
vm.runInContext([
  compile(readEtsModule('model/reader/BookAnnotation.ts')),
  compile(`class AppPluginHost {\n  context: Object = {};\n  static lastAnnotationTime: number = 0;\n${host.slice(from, to)}}`),
  'globalThis.api = { BookAnnotation, BookAnnotationStyles, AppPluginHost };'
].join('\n'), context);
const { BookAnnotation, BookAnnotationStyles, AppPluginHost } = context.api;
const color = (text) => Array.from(BookAnnotationStyles.parseColor(text));

assert.deepEqual(color('#aabbcc'), ['#AABBCC', 1]);
assert.deepEqual(color('#aabbcc80').map((v) => typeof v === 'number' ? Math.round(v * 100) : v), ['#AABBCC', 50]);
assert.deepEqual(color('rgba(1, 2, 255, .45)'), ['#0102FF', 0.45]);
assert.deepEqual(color('rgb(10 20 30 / 50%)'), ['#0A141E', 0.5]);
assert.deepEqual(color('red;}'), ['#3B82F6', 1]);
assert.deepEqual([0, NaN, 0.01, 0.456, 3].map((v) => BookAnnotationStyles.normalizeOpacity(v)), [1, 1, 0.1, 0.46, 1]);
assert.deepEqual([0, NaN, 0.1, 1.2, 99].map((v) => BookAnnotationStyles.normalizeLineWidth(v)), [0, 0, 0.5, 1.2, 4]);

const app = new AppPluginHost();
assert.equal(await app.addBookAnnotation({ selectedText: 'x' }, 'io.a'), false);
assert.deepEqual(Array.from(await app.addBookAnnotations([{ selectedText: 'x' }], 'io.a')), ['']);
snapshot = { book: { bookUrl: 'b', name: '书' }, chapters: [{ title: '一' }, { title: '二' }], chapterIndex: 1 };
const specs = Array.from({ length: 50 }, (_, index) => ({ selectedText: index === 3 ? '' : `句${index}`, style: 'dashed',
  color: '#6B728080', underlineWidth: 1, listed: false }));
const ids = Array.from(await app.addBookAnnotations(specs, 'io.a'));
assert.equal(ids.filter(Boolean).length, 49);
assert.equal(ids[3], '');
assert.equal(transactions, 1);
assert.equal(signals.length, 1);
// 云同步与备份恢复按“书 + 创建时间”去重，时间重复会互相覆盖。
assert.equal(new Set(rows.map((item) => item.createTime)).size, 49);
assert.deepEqual([rows[0].chapterIndex, rows[0].chapterName, rows[0].opacity, rows[0].lineWidth, rows[0].sourcePluginId],
  [1, '二', 0.5, 1, 'io.a']);
assert.equal(BookAnnotation.isListed(rows[0]), false);
const edited = rows[0].clone();
assert.deepEqual([edited.opacity, edited.lineWidth, edited.listed], [0.5, 1, false]);
edited.note = '我的想法';
assert.equal(BookAnnotation.isListed(edited), true);
assert.equal(await app.addBookAnnotation({ bookText: '默认' }, 'io.a'), true);
assert.deepEqual([rows.at(-1).style, rows.at(-1).opacity, rows.at(-1).listed], ['bg', 1, true]);

rows.push(Object.assign(new BookAnnotation(), { id: 999, bookUrl: 'other', quote: 'q' }));
assert.equal(await app.deleteBookAnnotations([ids[0], ids[1], '999', 'abc', '']), 2);
assert.equal(await app.deleteBookAnnotation('999'), false);
assert.equal(rows.some((item) => item.id === 999), true);
console.log('plugin-annotation-check passed');
