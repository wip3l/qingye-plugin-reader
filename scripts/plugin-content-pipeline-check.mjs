#!/usr/bin/env node
// 正文处理链：失败不当成结果、冷却、章名按权限传入、标记保护、后台补全后刷新一次、单飞缓存、重排位置换算。
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { stripTypeScriptTypes } from 'node:module';
import { readEtsModule } from './lib/ets-module-staging.mjs';

const compile = (source) => stripTypeScriptTypes(source
  .replace(/^import\s+[\s\S]*?from\s+['"][^'"]+['"];?\r?\n/gm, '')
  .replace(/^export \* .*$/gm, '')
  .replace(/^export /gm, ''), { mode: 'strip' });

let now = 1_000_000;
class FakeDate extends Date { static now() { return now; } }
const processors = [];
const invocations = [];
const logs = [];
const registry = {
  getContentProcessors: () => processors,
  getInteractionProviders: () => [],
  getPlugin: (id) => processors.find((item) => item.plugin.manifest.id === id)?.plugin || null,
  contentProcessorSignature: (excluded = []) => processors.map((item) => item.plugin.manifest.id)
    .filter((id) => !excluded.includes(id)).join('|'),
  listEnabled: () => processors.map((item) => item.plugin),
  appendLog: (id, level, message) => logs.push({ id, level, message }),
  invokePlugin: async (id, handler, payload, options) => {
    invocations.push({ id, handler, payload: { ...payload }, options });
    const bound = processors.find((item) => item.plugin.manifest.id === id);
    return { data: await bound.run(payload, handler) };
  }
};
const context = vm.createContext({
  console: { ...console, warn() {} }, Date: FakeDate, setTimeout, clearTimeout,
  PluginRegistry: { getInstance: () => registry }
});
vm.runInContext([
  compile(readEtsModule('spec/PluginManifest.ts')),
  'class ReaderInteractionBundle {} class ReaderParagraphInteraction {} class ReaderInteractionProviderRegistry { static register() {} }',
  compile(readEtsModule('core/plugin/PluginReaderSignals.ts')),
  compile(readEtsModule('core/plugin/PluginBookScope.ts')),
  compile(readEtsModule('core/plugin/PluginContentBridge.ts')),
  compile(readEtsModule('core/plugin/PluginReaderEventBridge.ts')),
  compile(readEtsModule('core/reader/ReaderReflowAnchor.ts')),
  compile(readEtsModule('core/reader/ReaderPreparedContentCache.ets')),
  'globalThis.api = { PluginBookScope, PluginReaderEventBridge, PluginContentBridge, PluginReaderSignals, ReaderReflowAnchor, ReaderPreparedContent, ReaderPreparedContentCache };'
].join('\n'), context);
const { PluginBookScope, PluginReaderEventBridge, PluginContentBridge, PluginReaderSignals, ReaderReflowAnchor, ReaderPreparedContent,
  ReaderPreparedContentCache } = context.api;
const settle = () => new Promise((resolve) => setTimeout(resolve, 5));

const processor = (id, run, permissions = ['reader.content']) => ({
  plugin: { manifest: { id, permissions }, settings: {} },
  contribution: { id: 'p', handler: 'process' },
  run
});
const makeBook = (bookUrl) => {
  const variables = new Map();
  return { bookUrl, name: '书', author: '作者',
    getVariable: (key) => variables.get(key) || '', putVariable: (key, value) => variables.set(key, value) };
};
const book = makeBook('book://1');

{
  // 按书停用：默认全开；关掉后这本书不再调用它、签名随之变化，别的书不受影响，重新打开即恢复。
  const other = makeBook('book://2');
  processors.push(processor('io.test.a', ({ text }) => `${text}A`), processor('io.test.b', ({ text }) => `${text}B`));
  processors[0].plugin.manifest.contributes = { contentProcessor: {}, readerEvents: {} };
  processors[1].plugin.manifest.contributes = { contentProcessor: {} };
  registry.getReaderEventListeners = () => [{ plugin: processors[0].plugin, contribution: { handler: 'onEvent' } }];
  const both = PluginContentBridge.activeSignature(book);
  PluginBookScope.set(book, 'io.test.a', false);
  assert.equal((await PluginContentBridge.applyContentProcessors('x', book, 0, '')).text, 'xB');
  assert.equal((await PluginContentBridge.applyContentProcessors('x', other, 0, '')).text, 'xAB');
  assert.notEqual(PluginContentBridge.activeSignature(book), both);
  assert.equal(PluginContentBridge.activeSignature(other), both);
  assert.equal(PluginBookScope.list(book).map((item) => `${item.pluginId}=${item.on}`).join(), 'io.test.a=false,io.test.b=true');
  invocations.length = 0;
  PluginReaderEventBridge.emit('bookOpen', book, 0, '');
  assert.equal(invocations.length, 0);
  PluginReaderEventBridge.emit('bookOpen', other, 0, '');
  assert.equal(invocations.length, 1);
  PluginBookScope.set(book, 'io.test.b', false);
  assert.equal(PluginContentBridge.hasActiveContentProcessors(book), false);
  PluginBookScope.set(book, 'io.test.a', true);
  PluginBookScope.set(book, 'io.test.b', true);
  assert.equal(PluginContentBridge.activeSignature(book), both);
  assert.equal(book.getVariable(PluginBookScope.VARIABLE), '');
  book.putVariable(PluginBookScope.VARIABLE, '{坏的');
  assert.equal(PluginBookScope.isOn(book, 'io.test.a'), true);
  book.putVariable(PluginBookScope.VARIABLE, '');
  processors.length = 0;
  invocations.length = 0;
}

{
  // 章名只给声明了 bookshelf.read 的插件。
  processors.push(processor('io.test.plain', ({ text }) => `${text}A`));
  processors.push(processor('io.test.ctx', ({ text }) => ({ text: `${text}B` }), ['reader.content', 'bookshelf.read']));
  const out = await PluginContentBridge.applyContentProcessors('正文', book, 3, '第四章');
  assert.equal(out.text, '正文AB');
  assert.equal(out.complete, true);
  assert.equal(invocations[0].payload.chapterTitle, '');
  assert.equal(invocations[0].payload.chapterIndex, 3);
  assert.equal(invocations[1].payload.chapterTitle, '第四章');
  assert.equal(invocations[1].payload.bookName, '书');
}
{
  // 一个插件失败：其余照常，结果标为不完整；冷却期内不再调用它，冷却过后重试成功即恢复完整。
  processors.length = 0;
  invocations.length = 0;
  let fail = true;
  processors.push(processor('io.test.flaky', ({ text }) => {
    if (fail) throw new Error('timeout');
    return `${text}F`;
  }));
  processors.push(processor('io.test.ok', ({ text }) => `${text}K`));
  const marked = '甲[[LEGADO_READER_ACTION:1]]乙';
  const first = await PluginContentBridge.applyContentProcessors(marked, book, 1, '');
  assert.equal(first.text, `${marked}K`);
  assert.equal(first.complete, false);
  assert.equal(logs.length, 1);
  assert.equal(logs[0].id, 'io.test.flaky');

  now += 5000;
  const cooling = await PluginContentBridge.applyContentProcessors(marked, book, 1, '');
  assert.equal(cooling.complete, false);
  assert.equal(invocations.filter((item) => item.id === 'io.test.flaky').length, 1);
  // 冷却只管失败的那一章。
  await PluginContentBridge.applyContentProcessors(marked, book, 2, '');
  assert.equal(invocations.filter((item) => item.id === 'io.test.flaky').length, 2);

  now += 11000;
  fail = false;
  const retried = await PluginContentBridge.applyContentProcessors(marked, book, 1, '');
  assert.equal(retried.text, `${marked}FK`);
  assert.equal(retried.complete, true);
}

{
  // 先出正文、后台补全：补全期间再处理一次不会重复发起；完成后只通知一次；重新处理时返回的 deferred 不再执行。
  processors.length = 0;
  invocations.length = 0;
  const events = [];
  const release = PluginReaderSignals.subscribeContentInvalidated((bookUrl, chapterIndex, refresh) => {
    events.push({ bookUrl, chapterIndex, refresh });
    return true;
  });
  let cached = '';
  let finish = null;
  let outcome = 'ok';
  const deferredRun = (payload, handler) => {
    if (handler === 'fetchNotes') {
      return new Promise((resolve, reject) => {
        finish = () => {
          if (outcome === 'fail') { reject(new Error('offline')); return; }
          if (outcome === 'ok') cached = '【注】';
          resolve(outcome !== 'empty');
        };
      });
    }
    return { text: payload.text + cached, deferred: { handler: 'fetchNotes', payload: { page: 7, chapterIndex: 99 } } };
  };
  processors.push(processor('io.test.notes', deferredRun));
  const fetches = () => invocations.filter((item) => item.handler === 'fetchNotes');

  const first = await PluginContentBridge.applyContentProcessors('正文', book, 5, '');
  assert.equal(first.text, '正文');
  assert.equal(first.complete, true);
  await settle();
  await PluginContentBridge.applyContentProcessors('正文', book, 5, '');
  await settle();
  assert.equal(fetches().length, 1, '同一章的补全不重复发起');
  assert.equal(fetches()[0].payload.page, 7);
  assert.equal(fetches()[0].payload.chapterIndex, 5, '章节序号由宿主给出');
  assert.equal(fetches()[0].options.contentPipeline, true);
  assert.equal(events.length, 0);
  finish();
  await settle();
  assert.deepEqual(events, [{ bookUrl: book.bookUrl, chapterIndex: 5, refresh: true }]);
  const second = await PluginContentBridge.applyContentProcessors('正文', book, 5, '');
  assert.equal(second.text, '正文【注】');
  await settle();
  assert.equal(fetches().length, 1, '刷新后的那次处理不再发起补全');

  // 明确返回 false：没有新内容，不刷新。
  events.length = 0;
  outcome = 'empty';
  await PluginContentBridge.applyContentProcessors('正文', book, 6, '');
  await settle();
  finish();
  await settle();
  assert.equal(events.length, 0);

  // 补全失败：不刷新画面，只要求丢掉缓存；冷却期内处理器照常跑，但结果不缓存、也不重试。
  outcome = 'fail';
  const before = fetches().length;
  await PluginContentBridge.applyContentProcessors('正文', book, 7, '');
  await settle();
  finish();
  await settle();
  assert.deepEqual(events, [{ bookUrl: book.bookUrl, chapterIndex: 7, refresh: false }]);
  const cooling = await PluginContentBridge.applyContentProcessors('正文', book, 7, '');
  await settle();
  assert.equal(cooling.text, '正文【注】');
  assert.equal(cooling.complete, false);
  assert.equal(fetches().length, before + 1);

  // 同一插件最多同时两个补全，其余排队。
  outcome = 'empty';
  const base = fetches().length;
  for (const chapter of [20, 21, 22]) await PluginContentBridge.applyContentProcessors('正文', book, chapter, '');
  await settle();
  assert.equal(fetches().length, base + 2);
  finish();
  await settle();
  assert.equal(fetches().length, base + 3);
  release();

  // 没有阅读页接手时走兜底清缓存。
  const fallback = [];
  PluginReaderSignals.setContentFallback((bookUrl, chapterIndex) => fallback.push(`${bookUrl}#${chapterIndex}`));
  PluginContentBridge.invalidateChapter(book.bookUrl, 9);
  assert.deepEqual(fallback, ['book://1#9']);
}
{
  // 准备缓存：同一章同时只跑一次；准备期间被作废的结果不进缓存；只清指定章。
  const Cache = ReaderPreparedContentCache;
  const key = (chapter) => Cache.key('book://1', chapter, '原文', 1, 0, 0, '');
  let runs = 0;
  let open = null;
  const gate = new Promise((resolve) => { open = resolve; });
  const slow = async () => { runs++; await gate; return new ReaderPreparedContent('旧', true); };
  const pending = [Cache.prepare(key(1), slow), Cache.prepare(key(1), slow)];
  Cache.forgetChapter('book://1', 1);
  const fresh = Cache.prepare(key(1), async () => { runs++; return new ReaderPreparedContent('新', true); });
  assert.equal(await fresh, '新');
  open();
  assert.deepEqual(await Promise.all(pending), ['旧', '旧']);
  assert.equal(runs, 2);
  assert.equal(Cache.get(key(1)), '新');
  await Cache.prepare(key(11), async () => new ReaderPreparedContent('十一', true));
  await Cache.prepare(key(2), async () => new ReaderPreparedContent('失败', false));
  assert.equal(Cache.get(key(2)), undefined);
  Cache.forgetChapter('book://1', 1);
  assert.equal(Cache.get(key(1)), undefined);
  assert.equal(Cache.get(key(11)), '十一');
  await assert.rejects(Cache.prepare(key(3), async () => { throw new Error('x'); }), /x/);
  assert.equal(await Cache.prepare(key(3), async () => new ReaderPreparedContent('重试', true)), '重试');
}
{
  // 位置换算：前面插入段落、插空格、页首被改写、重复句子、标记变空白，都停在原来那句话。
  const paragraphs = Array.from({ length: 60 }, (_, i) => `　　第${i}段他慢慢走过长街看见灯火第${i}盏亮着便停下脚步想起往事。`);
  const from = paragraphs.join('\n');
  const at = from.indexOf(paragraphs[30]) + 2;
  const same = (to, expected) => assert.equal(to.substring(ReaderReflowAnchor.map(from, at, to)).slice(0, 6), expected);
  same(['插入的长评论'.repeat(40), ...paragraphs].join('\n'), '第30段他慢');
  same(paragraphs.map((text) => text.replace(/灯火/g, ' 灯火 ')).join('\n'), '第30段他慢');
  same(paragraphs.flatMap((text) => [text, `${' '.repeat(40)}`]).join('\n'), '第30段他慢');
  const rewritten = paragraphs.slice();
  rewritten[30] = `　　第三十${'段'}他慢慢走过长街看见灯火第30盏亮着便停下脚步想起往事。`;
  const mapped = ReaderReflowAnchor.map(from, at, rewritten.join('\n'));
  assert.ok(Math.abs(mapped - rewritten.join('\n').indexOf('第三十段')) <= 4);
  const repeated = Array.from({ length: 40 }, () => '　　同样的一句话反复出现在这一章里面从头到尾都没有变化过。').join('\n');
  assert.equal(ReaderReflowAnchor.map(repeated, 902, `${repeated}\n尾`), 902);
  assert.equal(ReaderReflowAnchor.map(from, 0, '短'), 0);
  assert.equal(ReaderReflowAnchor.map(from, at, ''), 0);
  assert.equal(ReaderReflowAnchor.map(from, from.length, '短'), 1);
}

console.log('plugin content pipeline check passed');
