#!/usr/bin/env node
// 书架增删事件（shelfAdd / shelfRemove）与进度事件（progressSave）：存好才发、发给谁、多久发一次、字数口径。
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { stripTypeScriptTypes } from 'node:module';
import { readEtsModule } from './lib/ets-module-staging.mjs';

const compile = (source) => stripTypeScriptTypes(source
  .replace(/^import\s+[\s\S]*?from\s+['"][^'"]+['"];?\r?\n/gm, '')
  .replace(/^export /gm, ''), { mode: 'strip' });

// 假时钟：到点的回调按时间先后执行，之间让出微任务。
let now = 1_000_000;
let serial = 0;
const timers = new Map();
const advance = async (ms) => {
  const end = now + ms;
  for (;;) {
    const due = [...timers].filter(([, timer]) => timer.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
    if (!due) break;
    timers.delete(due[0]);
    now = due[1].at;
    due[1].fn();
    for (let i = 0; i < 20; i++) await Promise.resolve();
  }
  now = end;
};
class FakeDate extends Date { static now() { return now; } }

const plugins = [];
const sent = [];
const stored = new Map();
const chapters = new Map();
const registry = {
  getReaderEventListeners: (event) => plugins.filter((item) => item.events.includes(event))
    .map((item) => ({ plugin: { manifest: item }, contribution: { handler: 'on' } })),
  invokePlugin: async (id, handler, payload, options) => { sent.push({ id, payload, options }); return {}; }
};
const context = vm.createContext({
  console: { ...console, warn() {} }, Date: FakeDate,
  setTimeout: (fn, ms) => { timers.set(++serial, { at: now + ms, fn }); return serial; },
  clearTimeout: (id) => { timers.delete(id); },
  Book: { hasStartedReading: (book) => book.durChapterIndex > 0 },
  PluginRegistry: { getInstance: () => registry },
  PluginContentBridge: { readerMoved() {} },
  AppDatabase: { getInstance: () => ({
    getBook: async (url) => stored.get(url) || null,
    getBookChapters: async (url) => chapters.get(url) || []
  }) }
});
vm.runInContext([
  compile(readEtsModule('spec/PluginManifest.ts')),
  compile(readEtsModule('core/plugin/PluginBookScope.ts')),
  compile(readEtsModule('core/plugin/PluginReaderSession.ts')),
  compile(readEtsModule('model/reader/BookAnnotation.ts')),
  compile(readEtsModule('core/plugin/PluginProgressEvents.ts')),
  compile(readEtsModule('core/plugin/PluginReaderEventBridge.ts')),
  compile(readEtsModule('core/plugin/PluginShelfEvents.ets')),
  'globalThis.api = { validatePluginManifest, PluginProgressEvents, PluginShelfEvents, PluginReaderEventBridge };'
].join('\n'), context);
const { validatePluginManifest, PluginProgressEvents, PluginShelfEvents, PluginReaderEventBridge } = context.api;
const makeBook = (bookUrl, extra = {}) => ({ bookUrl, name: bookUrl, author: '', origin: 'src', isPrivate: false, pendingAddToShelf: false,
  durChapterIndex: 0, durChapterTitle: '', totalChapterNum: 3, getVariable: () => '', ...extra });
const plugin = (id, events, permissions) => plugins.push({ id, events, permissions });
const take = () => sent.splice(0);

{
  // 清单认得新事件名。
  const manifest = validatePluginManifest({ format: 'qyplugin', formatVersion: 1, id: 'io.test.events', name: 'T', version: '1.0.0',
    runtime: 'js', main: 'index.js', permissions: ['bookshelf.read'],
    contributes: { readerEvents: { handler: 'on', events: ['shelfAdd', 'shelfRemove', 'progressSave'] } } });
  assert.equal(manifest.contributes.readerEvents.events.length, 3);
}
{
  // 书架：等存好才发；自己内容源的书都收到，别的书要 bookshelf.list；本地书、私密书、没存成的不发。
  plugin('io.own', ['shelfAdd', 'shelfRemove'], ['bookshelf.read']);
  plugin('io.all', ['shelfAdd', 'shelfRemove'], ['bookshelf.read', 'bookshelf.list']);
  const own = makeBook('b1', { origin: 'plugin://io.own/x' });
  chapters.set('b1', [{ url: 'c0' }]);
  PluginShelfEvents.changed(own, true);
  await advance(500);
  assert.equal(take().length, 0, '还没写进书架');
  stored.set('b1', own);
  await advance(6000);
  const added = take();
  assert.deepEqual(added.map((item) => [item.id, item.payload.event, item.payload.chapterUrl]),
    [['io.own', 'shelfAdd', 'c0'], ['io.all', 'shelfAdd', undefined]]);
  assert.deepEqual([added[0].payload.started, added[0].payload.origin, added[0].options.wallTimeoutMs, added[0].options.interactive],
    [false, 'plugin://io.own/x', 20000, false]);
  const other = makeBook('b2');
  stored.set('b2', { ...other, pendingAddToShelf: true });
  PluginShelfEvents.changed(other, true);
  await advance(10000);
  assert.equal(take().length, 0, '还是试读');
  assert.equal(timers.size, 0, '不会一直查下去');
  stored.set('b2', other);
  PluginShelfEvents.changed(other, true);
  await advance(10000);
  assert.deepEqual(take().map((item) => item.id), ['io.all']);
  PluginShelfEvents.changed(own, false);
  stored.delete('b1');
  await advance(10000);
  assert.deepEqual(take().map((item) => [item.id, item.payload.event]), [['io.own', 'shelfRemove'], ['io.all', 'shelfRemove']]);
  PluginShelfEvents.changed(makeBook('b3', { origin: 'local' }), false);
  PluginShelfEvents.changed(makeBook('b4', { isPrivate: true }), false);
  assert.equal(timers.size, 0);
  plugins.length = 0;
}
{
  // 进度：没人订阅不做事；同一章半分钟一次，换章、关书、退后台马上发；位置没变不发；只有真发时才去取正文。
  const book = makeBook('p1', { origin: 'plugin://io.own/x' });
  let reads = 0;
  const comment = `[[LEGADO_READER_ACTION_V3:${encodeURIComponent('{"label":"12"}')}]]`;
  const source = `第一章\n\n　　甲乙丙丁${comment}\n\n　　戊己庚辛`;
  const save = (chapterIndex, offset, atEnd = false) => PluginProgressEvents.saved(book, chapterIndex, offset, () => {
    reads++;
    return { chapterIndex, chapterTitle: `章${chapterIndex}`, chapterCount: 3, chapterUrl: `u${chapterIndex}`, source, offset, title: '第一章',
      atEnd, fraction: 0.5 };
  });
  save(0, 5);
  assert.equal(timers.size, 0);
  plugin('io.own', ['progressSave'], ['bookshelf.read']);
  plugin('io.all', ['progressSave'], ['bookshelf.read']);
  PluginReaderEventBridge.emit('bookOpen', book, 0, '章0', 3, 'page');
  save(0, source.indexOf('丙'));
  await advance(10000);
  save(0, source.indexOf('戊'));
  assert.equal(take().length, 0);
  await advance(20000);
  const first = take();
  assert.equal(reads, 1);
  assert.deepEqual(first.map((item) => item.payload.chapterUrl), ['u0', undefined]);
  const body = first[0].payload;
  assert.deepEqual([body.event, body.reason, body.textOffset, body.textLength, body.chapterProgress, body.inShelf],
    ['progressSave', 'reading', 4, 8, 0.5, true]);
  save(0, source.indexOf('戊'));
  await advance(60000);
  assert.equal(take().length, 0, '位置没变');
  save(1, 0);
  assert.deepEqual(take().map((item) => [item.payload.reason, item.payload.chapterIndex, item.payload.chapterProgress]),
    [['chapterChange', 1, 0], ['chapterChange', 1, 0]]);
  save(1, source.indexOf('己'));
  PluginProgressEvents.flush('background');
  assert.equal(take()[0].payload.reason, 'background');
  await advance(60000);
  assert.equal(take().length, 0, '发过的不再发');
  // 关书后阅读页还会再存一次：合成一条，读到最后一页算 1。
  save(1, source.indexOf('庚'));
  PluginReaderEventBridge.emit('bookClose', book, 1, '章1', 3, 'page');
  save(1, source.indexOf('辛'), true);
  await advance(2000);
  const closed = take().filter((item) => item.id === 'io.own');
  assert.deepEqual(closed.map((item) => [item.payload.reason, item.payload.textOffset, item.payload.chapterProgress]), [['close', 7, 1]]);
  assert.equal(timers.size, 0);
  // 紧接着开另一本：上一本的先发掉，不会记到新书头上。
  PluginReaderEventBridge.emit('bookOpen', book, 1, '章1', 3, 'page');
  save(1, source.indexOf('乙'));
  PluginReaderEventBridge.emit('bookClose', book, 1, '章1', 3, 'page');
  PluginReaderEventBridge.emit('bookOpen', makeBook('p2'), 0, '章0', 3, 'page2');
  assert.deepEqual(take().map((item) => [item.payload.bookUrl, item.payload.reason]), [['p1', 'close'], ['p1', 'close']]);
}
console.log('plugin-shelf-progress-check passed');
