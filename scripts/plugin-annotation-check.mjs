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
const events = [];
let transactions = 0;
let lastId = 0;
let excerptNotices = 0;
let snapshot = null;
const context = vm.createContext({
  console, ReaderInvisibleText: { isInvisible: () => false },
  AppDatabase: { getInstance: () => ({
    initWithContext: async () => {},
    insertBookAnnotations: async (items) => {
      transactions++;
      return items.map((item) => { item.id = ++lastId; rows.push(item); return item.id; });
    },
    getBookAnnotations: async (url) => rows.filter((item) => item.bookUrl === url).map((item) => item.clone()),
    updateBookAnnotations: async (items) => {
      transactions++;
      items.forEach((item) => { rows[rows.findIndex((row) => row.id === item.id)] = item; });
    },
    deleteBookAnnotationsById: async (ids) => ids.forEach((id) => rows.splice(rows.findIndex((item) => item.id === id), 1))
  }) },
  PluginLibraryBridge: { snapshot: () => snapshot },
  ReaderAnnotationShare: { notifyExcerptsChanged: () => excerptNotices++ },
  PluginReaderSignals: { emitAnnotationsChanged: (url) => signals.push(url) },
  PluginAnnotationEvents: { changed: (book, action, items, actor) => events.push([book.bookUrl, action, items.length, items[0].id > 0, actor]) }
});
vm.runInContext([
  compile(readEtsModule('model/reader/BookAnnotation.ts')),
  compile(`class AppPluginHost {\n  context: Object = {};\n  static lastAnnotationTime: number = 0;\n${host.slice(from, to)}}`),
  'globalThis.api = { BookAnnotation, BookAnnotationAnchor, BookAnnotationStyles, AppPluginHost };'
].join('\n'), context);
const { BookAnnotation, BookAnnotationAnchor, BookAnnotationStyles, AppPluginHost } = context.api;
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
assert.deepEqual(events.splice(0), [['b', 'add', 49, true, 'io.a']]);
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
events.length = 0;
assert.equal(await app.deleteBookAnnotations([ids[0], ids[1], '999', 'abc', ''], 'io.c'), 2);
assert.equal(await app.deleteBookAnnotation('999', 'io.c'), false);
assert.deepEqual(events.splice(0), [['b', 'delete', 2, true, 'io.c']]);
assert.equal(rows.some((item) => item.id === 999), true);

// 改划线：只动写了的字段，笔记和摘录留着；一次写库；别的书、不存在的 id 不动。
{
  const target = ids[5];
  const row = () => rows.find((item) => `${item.id}` === target);
  Object.assign(row(), { note: '读者写的', excerpt: true, userEdited: true });
  const before = transactions;
  assert.deepEqual(Array.from(await app.updateBookAnnotations([
    { id: target, patch: { style: 'wavy', color: '#11223380', startOffset: 40, prefix: '前\uE000QYM_1_\uE001文' } },
    { id: '999', patch: { noteText: 'x' } }, { id: 'nope', patch: {} }], 'io.a')), [true, false, false]);
  assert.deepEqual(events.splice(0), [['b', 'update', 1, true, 'io.a']]);
  assert.equal(transactions, before + 1);
  assert.equal(excerptNotices, 1);
  assert.deepEqual([row().style, row().color, Math.round(row().opacity * 100), row().start, row().end, row().prefix],
    ['wavy', '#112233', 50, 40, 40 + row().quote.length, '前文']);
  assert.deepEqual([row().note, row().excerpt, row().userEdited, row().listed], ['读者写的', true, true, false]);
  const time = row().updateTime;
  await app.updateBookAnnotations([{ id: target, patch: { noteText: '', excerpt: false, listed: true } }]);
  assert.deepEqual([row().note, row().excerpt, row().listed, row().style], ['', false, true, 'wavy']);
  assert.ok(row().updateTime > time);
}

// 严格隐藏：带笔记也不列出；收进摘录、读者改过就照常列出，插件重画时也藏不回去；布尔写法把它换回来。
{
  const [id] = Array.from(await app.addBookAnnotations([{ selectedText: '外部批注', noteText: '别人的想法', listed: 'hidden' }], 'io.a'));
  const row = () => rows.find((item) => `${item.id}` === id);
  const patch = (listed) => app.updateBookAnnotations([{ id, patch: { listed } }], 'io.a');
  assert.deepEqual([row().hidden, row().listed, row().clone().hidden, BookAnnotation.isListed(row())], [true, false, true, false]);
  assert.equal(BookAnnotation.isListed(Object.assign(row().clone(), { excerpt: true })), true);
  await patch(false);
  assert.deepEqual([row().hidden, BookAnnotation.isListed(row())], [false, true], '带笔记的普通装饰线照常列出');
  await patch('hidden');
  assert.equal(BookAnnotation.isListed(row()), false);
  BookAnnotation.markUserEdited(row());
  assert.deepEqual([row().userEdited, row().hidden, BookAnnotation.isListed(row())], [true, false, true]);
  await patch('hidden');
  assert.deepEqual([row().hidden, BookAnnotation.isListed(row())], [false, true]);
  await patch('随便写的');
  assert.equal(row().listed, false);
  const mine = Object.assign(new BookAnnotation(), { note: 'x' });
  BookAnnotation.markUserEdited(mine);
  assert.equal(mine.userEdited, false, '读者自己划的线没有这个记号');
}

// 定位：原文跨过插图或段评入口、前后文夹着占位符时照样找得到，区间换算回带标记的正文。
{
  const mark = '[[LEGADO_READER_ACTION_V3:%7B%22a%22%3A1%7D]]';
  const image = '[[LEGADO_EPUB_IMAGE:x|10x10]]';
  const source = `标题\n\n　　他说好。${mark}\n　　她走了，${image}又回来。他说好。${mark}\n　　完。`;
  const find = (fields) => {
    const range = BookAnnotationAnchor.resolve(Object.assign(new BookAnnotation(), fields), source);
    return range && source.substring(range[0], range[1]);
  };
  assert.equal(find({ quote: '她走了，又回来。' }), `她走了，${image}又回来。`);
  assert.equal(find({ quote: '她走了，\uE000QYM_1_\uE001又回来。' }), `她走了，${image}又回来。`);
  assert.equal(find({ quote: '又回来。' }), '又回来。');
  assert.equal(find({ quote: '没有这句' }), null);
  assert.equal(find({ quote: '\uE000QYM_1_\uE001' }), null);
  const second = BookAnnotationAnchor.resolve(Object.assign(new BookAnnotation(),
    { quote: '他说好。', prefix: '\uE000QYM_1_\uE001又回来。', suffix: '\uE000QYM_2_\uE001' }), source);
  assert.equal(second[0], source.lastIndexOf('他说好。'));
}
console.log('plugin-annotation-check passed');
