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
  compile(readEtsModule('host/PluginHostPort.ts')),
  compile(readEtsModule('core/book/ReaderImageMarker.ts')),
  `class ReaderActionMarker { static findFirst(text) {
    const hit = /\\[\\[LEGADO_READER_ACTION_V3:([^\\]]*)\\]\\]/.exec(text);
    return hit ? { start: hit.index, end: hit.index + hit[0].length, data: { title: decodeURIComponent(hit[1]) } } : null; } }`,
  compile(readEtsModule('core/reader/ReaderTitleImage.ts')),
  compile(readEtsModule('core/plugin/PluginThoughtSheet.ts')),
  compile(readEtsModule('core/plugin/PluginReaderActionStates.ts')),
  'class ReaderInteractionBundle {} class ReaderParagraphInteraction {} class ReaderInteractionProviderRegistry { static register() {} }',
  compile(readEtsModule('core/plugin/PluginReaderSignals.ts')),
  compile(readEtsModule('core/plugin/PluginBookScope.ts')),
  compile(readEtsModule('core/plugin/PluginReaderSession.ts')),
  compile(readEtsModule('core/reader/ReaderInvisibleText.ts')),
  compile(readEtsModule('core/reader/ReaderParagraphIndent.ts')),
  compile(readEtsModule('core/reader/ReaderStyleRanges.ts')),
  compile(readEtsModule('core/plugin/PluginContentBridge.ts')),
  compile(readEtsModule('model/reader/BookAnnotation.ts')),
  compile(readEtsModule('core/plugin/PluginProgressEvents.ts')),
  compile(readEtsModule('core/plugin/PluginReaderEventBridge.ts')),
  compile(readEtsModule('core/reader/ReaderReflowAnchor.ts')),
  compile(readEtsModule('core/reader/ReaderPreparedContentCache.ets')),
  'globalThis.api = { ReaderTitleImage, ReaderImageMarker, PluginReaderActionStates, PluginEngineHost, PluginBookScope, PluginReaderEventBridge, PluginContentBridge, PluginReaderSignals, ReaderReflowAnchor, ReaderPreparedContent, ReaderPreparedContentCache };'
].join('\n'), context);
const { ReaderTitleImage, ReaderImageMarker, PluginReaderActionStates, PluginEngineHost, PluginBookScope, PluginReaderEventBridge, PluginContentBridge, PluginReaderSignals, ReaderReflowAnchor, ReaderPreparedContent,
  ReaderPreparedContentCache } = context.api;
const settle = () => new Promise((resolve) => setTimeout(resolve, 5));

const processor = (id, run, permissions = ['reader.content']) => ({
  plugin: { manifest: { id, permissions }, settings: {}, enabled: true },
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
  // 按范围点名样式：位置对着插件返回的文字；要 reader.style；写错的跳过记日志；后面的插件改了文字，位置跟着挪。
  const permissions = ['reader.content', 'reader.style'];
  const styled = (text, ranges, extra = {}) => processor('io.test.style', () => ({ text, styleRanges: ranges, ...extra }), permissions);
  const marker = '[[LEGADO_READER_ACTION_V3:x]]';
  const show = (result) => {
    const solid = result.text.replace(/\[\[[^\]]*\]\]|\s/g, '');
    return Array.from(result.styleRanges, (range) => `${range.ruleKey}=${solid.slice(range.start, range.end)}`);
  };
  processors.push(processor('io.test.style', ({ text }) => {
    const at = text.indexOf('走吧');
    return { text, styleRanges: [{ id: 'say', start: at, end: at + 3 }, { id: 'say', start: 0, end: 999 }, { id: 'say', start: 3, end: 3 },
      { id: 7, start: 0, end: 1 }, { id: 'none', start: text.indexOf('\uE000'), end: text.indexOf('\uE001') + 1 }] };
  }, permissions));
  const run = () => PluginContentBridge.applyContentProcessors(`他抬起头说。${marker}\n　　走吧！外面的天黑了。`, book, 0, '');
  assert.deepEqual(show(await run()), ['plugin:io.test.style:say=走吧！']);
  assert.match(logs.at(-1).message, /3 处/);
  processors.push(processor('io.test.later', ({ text }) => `前言一句。\n${text.replace('天黑了', '天已经黑了')}`));
  const moved = await run();
  assert.ok(moved.text.includes(marker));
  assert.deepEqual(show(moved), ['plugin:io.test.style:say=走吧！']);
  processors.length = 0;
  processors.push(processor('io.test.plain', ({ text }) => ({ text, styleRanges: [{ id: 'a', start: 0, end: 1 }] })));
  assert.equal((await run()).styleRanges.length, 0);
  assert.match(logs.at(-1).message, /reader\.style/);
  processors[0] = styled('甲乙', '坏的');
  assert.equal((await run()).styleRanges.length, 0);
  processors[0] = styled('甲'.repeat(3000), Array.from({ length: 2100 }, (_, index) => ({ id: 'a', start: index, end: index + 1 })));
  assert.equal((await run()).styleRanges.length, 2000);
  assert.match(logs.at(-1).message, /2000/);
  processors.length = 0;
  invocations.length = 0;
}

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
  PluginReaderEventBridge.emit('bookOpen', other, 0, '', 9);
  assert.equal(invocations.length, 1);
  // 事件带总章数、递增序号与本次打开的会话号；关闭时带时长。翻页预览退回原章不重复发。
  const opened = invocations[0].payload;
  assert.equal(opened.chapterCount, 9);
  assert.equal('durationMs' in opened, false);
  PluginReaderEventBridge.emit('chapterChange', other, 1, '', 9);
  PluginReaderEventBridge.emit('chapterChange', other, 0, '', 9);
  await new Promise((resolve) => setTimeout(resolve, 340));
  assert.equal(invocations.length, 1);
  PluginReaderEventBridge.emit('chapterChange', other, 1, '', 9);
  await new Promise((resolve) => setTimeout(resolve, 340));
  now += 7000;
  PluginReaderEventBridge.emit('bookClose', other, 1, '', 9);
  assert.equal(invocations.map((item) => item.payload.event).join(), 'bookOpen,chapterChange,bookClose');
  assert.equal(invocations[2].payload.durationMs, 7000);
  assert.equal(invocations[2].payload.sessionId, opened.sessionId);
  assert.ok(invocations[2].payload.seq > invocations[1].payload.seq);
  // 换排版：新页先打开、旧页后关。旧页的关闭带自己的会话与时长，不停掉新页等着的后台补全。
  invocations.length = 0;
  const readerMoved = PluginContentBridge.readerMoved;
  const moves = [];
  PluginContentBridge.readerMoved = (url, index) => moves.push(index);
  PluginReaderEventBridge.emit('bookOpen', other, 3, '', 9, 'old');
  now += 1000;
  PluginReaderEventBridge.emit('bookOpen', other, 3, '', 9, 'new');
  now += 500;
  PluginReaderEventBridge.emit('bookClose', other, 3, '', 9, 'old');
  now += 500;
  PluginReaderEventBridge.emit('bookClose', other, 3, '', 9, 'new');
  PluginContentBridge.readerMoved = readerMoved;
  const steps = invocations.map((item) => item.payload);
  assert.deepEqual([steps[2].sessionId === steps[0].sessionId, steps[2].durationMs], [true, 1500]);
  assert.deepEqual([steps[3].sessionId === steps[1].sessionId, steps[3].durationMs], [true, 1000]);
  assert.deepEqual(moves, [3, 3, -1]);
  // 点划线：只问画线的插件；没声明、本书关掉、返回 false、抛错都回到宿主菜单。
  registry.getReaderEventListeners = (event) => event === 'annotationClick' ?
    [{ plugin: processors[0].plugin, contribution: { handler: 'onEvent' } }] : [];
  const line = { id: 7, sourcePluginId: 'io.test.a', quote: '句子', note: '', style: 'dashed', color: '#112233', start: 1, end: 3,
    prefix: '', suffix: '', chapterIndex: 2, chapterName: '章' };
  assert.equal(PluginReaderEventBridge.handlesAnnotationClick(other, line), true);
  assert.equal(PluginReaderEventBridge.handlesAnnotationClick(book, line), false);
  assert.equal(PluginReaderEventBridge.handlesAnnotationClick(other, { ...line, sourcePluginId: '' }), false);
  assert.equal(PluginReaderEventBridge.handlesAnnotationClick(other, { ...line, sourcePluginId: 'io.test.b' }), false);
  const run = processors[0].run;
  for (const [answer, handled] of [[true, true], [{ handled: true }, true], [false, false], [undefined, false], ['ok', false]]) {
    processors[0].run = () => answer;
    const reply = await PluginReaderEventBridge.annotationClick(other, line, 9);
    assert.deepEqual([reply.handled, reply.sheet], [handled, null]);
  }
  assert.equal(invocations.at(-1).payload.annotationId, '7');
  assert.equal(invocations.at(-1).options.interactive, true);
  processors[0].run = () => { throw new Error('boom'); };
  assert.equal((await PluginReaderEventBridge.annotationClick(other, line, 9)).handled, false);
  {
    // 返回 sheet：宿主画想法面板。字段裁剪、图片只认能访问的网站，更多想法和评论再问插件，state 原样带回。
    const manifest = processors[0].plugin.manifest;
    const permissions = manifest.permissions;
    manifest.permissions = ['reader.content', 'network'];
    manifest.domains = ['img.example.com', '192.168.1.2'];
    PluginEngineHost.install({ getPluginDomainGrants: () => ['more.example.com'] });
    processors[0].run = () => ({ sheet: { subtitle: '9 人划线', actions: ['listen', 'copy', 'rm'], hasMore: true,
      moreHandler: 'more', repliesHandler: 'replies', state: { page: 1 }, thoughts: [
        { id: 5, author: '甲', content: '想法', likes: 0, replyCount: 2, avatar: 'https://img.example.com/a.png',
          images: ['https://more.example.com/b.png', 'https://evil.example.net/c.png', 'http://img.example.com/d.png', 'https://192.168.1.2/e.png',
            'https://evil.example.net\\@img.example.com/', 'data:image/png;base64,AA=='] },
        { id: 'x', content: '' }, null, { content: '没有编号', replyCount: 3 }] } });
    const { handled, sheet } = await PluginReaderEventBridge.annotationClick(other, line, 9);
    assert.equal(handled, true);
    assert.deepEqual([sheet.title, sheet.quote, [...sheet.actions]], ['划线想法', '句子', ['copy', 'listen']]);
    assert.deepEqual([...sheet.thoughts].map((item) => [item.author, item.likes, sheet.canReply(item)]),
      [['甲', 0, true], ['匿名', -1, false]]);
    assert.equal(sheet.thoughts[0].avatar, 'https://img.example.com/a.png');
    assert.deepEqual([...sheet.thoughts[0].images], ['https://more.example.com/b.png', 'data:image/png;base64,AA==']);
    processors[0].run = (_payload, handler) => handler === 'more' ?
      { thoughts: [{ content: '第三条' }], hasMore: true, state: { page: 2 } } : { thoughts: [{ content: '评论' }] };
    assert.deepEqual([(await sheet.more()).length, sheet.thoughts.length, sheet.hasMore], [1, 3, true]);
    assert.deepEqual([invocations.at(-1).payload.loaded, invocations.at(-1).payload.state.page], [2, 1]);
    assert.equal((await sheet.replies(sheet.thoughts[0]))[0].content, '评论');
    assert.deepEqual([invocations.at(-1).payload.thoughtId, invocations.at(-1).payload.state.page,
      invocations.at(-1).payload.annotationId], ['5', 2, '7']);
    processors[0].run = () => ({ thoughts: [], hasMore: true });
    await sheet.more();
    assert.equal(sheet.hasMore, false, '说还有却没给：不再继续要');
    manifest.permissions = permissions;
    logs.splice(0);
    processors[0].run = () => { throw new Error('boom'); };
    await PluginReaderEventBridge.annotationClick(other, line, 9);
  }
  assert.equal(logs.splice(0).length, 1);
  processors[0].run = run;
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
  const out = await PluginContentBridge.applyContentProcessors('正文', book, 3, '第四章',
    { count: 8, prevTitle: '第三章', nextTitle: '第五章' });
  assert.equal(out.text, '正文AB');
  assert.equal(out.complete, true);
  assert.equal(invocations[0].payload.chapterTitle, '');
  assert.equal(invocations[0].payload.chapterIndex, 3);
  assert.equal(invocations[1].payload.chapterTitle, '第四章');
  assert.equal(invocations[1].payload.bookName, '书');
  assert.deepEqual([invocations[0].payload.chapterCount, invocations[0].payload.prevChapterTitle], [0, '']);
  assert.deepEqual([invocations[1].payload.chapterCount, invocations[1].payload.prevChapterTitle, invocations[1].payload.nextChapterTitle],
    [8, '第三章', '第五章']);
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
  finish();
  await settle();

  // 分轮续跑：接着 next 跑，进度可查，跑完只刷新一次；期间重新处理不会另起一份。
  processors.length = 0;
  events.length = 0;
  invocations.length = 0;
  const rounds = [];
  let answers = [];
  processors.push(processor('io.test.rounds', (payload, handler) => {
    if (handler === 'process') return { text: payload.text, deferred: { handler: 'work', payload: { from: 0 } } };
    rounds.push({ handler, payload, token: invocations.at(-1).options.cancel });
    const answer = answers.shift();
    if (answer instanceof Error) throw answer;
    return typeof answer === 'function' ? answer() : answer;
  }, ['reader.content', 'bookshelf.read']));
  const state = (chapter) => PluginContentBridge.taskState('io.test.rounds', book.bookUrl, chapter);
  let resume = null;
  answers = [{ done: false, next: { payload: { from: 1, chapterIndex: 99 } }, progress: { completed: 1 } },
    { done: false, next: { handler: 'more', payload: { from: 2 } }, rerender: true },
    new Promise((resolve) => { resume = resolve; })];
  await PluginContentBridge.applyContentProcessors('正文', book, 30, '第三十章');
  await settle();
  assert.deepEqual(rounds.map((item) => [item.handler, item.payload.from, item.payload.round, item.payload.chapterIndex, item.payload.chapterTitle]),
    [['work', 0, 1, 30, '第三十章'], ['work', 1, 2, 30, '第三十章'], ['more', 2, 3, 30, '第三十章']]);
  assert.deepEqual([state(30).phase, state(30).round, state(30).progress.completed], ['running', 3, 1]);
  assert.equal(events.length, 0, '离上次显示不到 5 秒，先不重排');
  await PluginContentBridge.applyContentProcessors('正文', book, 30, '');
  await settle();
  assert.equal(rounds.length, 3);
  resume(false);
  await settle();
  assert.equal(state(30).phase, 'done');
  assert.deepEqual(events.splice(0).map((item) => item.refresh), [true], '最后一轮没有新内容，但前面补上的要显示');
  await PluginContentBridge.applyContentProcessors('正文', book, 30, '');
  await settle();
  assert.equal(rounds.length, 3);

  // 续跑中途刷新：满 5 秒才重排，重排时返回的 deferred 不顶替正在跑的。
  rounds.length = 0;
  answers = [() => { now += 6000; return { done: false, rerender: true }; }, new Promise((resolve) => { resume = resolve; })];
  await PluginContentBridge.applyContentProcessors('正文', book, 31, '');
  await settle();
  assert.deepEqual(events.splice(0).map((item) => item.refresh), [true]);
  await PluginContentBridge.applyContentProcessors('正文', book, 31, '');
  await settle();
  assert.equal(rounds.length, 2);
  resume({ done: true, rerender: false });
  await settle();
  assert.equal(events.length, 0);

  // 后面的轮次失败：已补上的先显示，结果不缓存，冷却内不再跑。
  rounds.length = 0;
  answers = [{ done: false }, new Error('429')];
  await PluginContentBridge.applyContentProcessors('正文', book, 32, '');
  await settle();
  assert.deepEqual(events.splice(0).map((item) => item.refresh), [true]);
  assert.equal(state(32).phase, 'failed');
  assert.match(state(32).error, /429/);
  const partial = await PluginContentBridge.applyContentProcessors('正文', book, 32, '');
  await settle();
  assert.equal(partial.complete, false);
  assert.equal(rounds.length, 2);

  // 无休止的续跑有上限。
  rounds.length = 0;
  answers = Array.from({ length: 60 }, () => ({ done: false }));
  await PluginContentBridge.applyContentProcessors('正文', book, 33, '');
  await new Promise((resolve) => setTimeout(resolve, 30));
  assert.equal(rounds.length, 30);
  assert.equal(state(33).phase, 'failed');
  events.length = 0;

  // 读者走远：叫停并丢掉缓存；相邻章节不受影响；关书时全停。
  const hold = () => new Promise(() => {});
  rounds.length = 0;
  answers = [hold(), hold()];
  const stopped = [];
  await PluginContentBridge.applyContentProcessors('正文', book, 40, '');
  await PluginContentBridge.applyContentProcessors('正文', book, 42, '');
  await settle();
  for (const item of rounds) item.token.onCancel(() => stopped.push(item.payload.chapterIndex));
  PluginContentBridge.readerMoved(book.bookUrl, 41);
  assert.deepEqual(stopped, []);
  PluginContentBridge.readerMoved(book.bookUrl, 43);
  assert.deepEqual(stopped, [40]);
  PluginContentBridge.readerMoved('book://other', -1);
  assert.deepEqual(stopped, [40]);
  PluginContentBridge.readerMoved(book.bookUrl, -1);
  assert.deepEqual(stopped, [40, 42]);

  // 真的被叫停（请求失败后脚本返回）：不算失败、不进冷却，缓存作废，再进来重新跑。
  processors.length = 0;
  let live = null;
  let runs = 0;
  let level = 'A';
  processors.push(processor('io.test.cancel', (payload, handler) => {
    if (handler === 'process') return { text: payload.text, deferred: { handler: 'work', payload: { level } } };
    runs++;
    return new Promise((resolve, reject) => {
      live = { payload, resolve };
      invocations.at(-1).options.cancel.onCancel(() => reject(new Error('请求已取消')));
    });
  }));
  await PluginContentBridge.applyContentProcessors('正文', book, 50, '');
  await settle();
  PluginContentBridge.readerMoved(book.bookUrl, 60);
  await settle();
  assert.deepEqual(events.splice(0), [{ bookUrl: book.bookUrl, chapterIndex: 50, refresh: false }]);
  assert.equal(PluginContentBridge.taskState('io.test.cancel', book.bookUrl, 50).phase, 'cancelled');
  assert.equal((await PluginContentBridge.applyContentProcessors('正文', book, 50, '')).complete, true);
  await settle();
  assert.equal(runs, 2);

  // 插件要求重来：要做的事没变就接着跑，变了才换掉旧的；旧的退场不影响新的。
  PluginContentBridge.invalidateChapter(book.bookUrl, 50, 'io.test.cancel');
  events.length = 0;
  await PluginContentBridge.applyContentProcessors('正文', book, 50, '');
  await settle();
  assert.equal(runs, 2);
  level = 'B';
  await PluginContentBridge.applyContentProcessors('正文', book, 50, '');
  await settle();
  assert.equal(runs, 2, '没有要求重来时，payload 变了也不顶替');
  PluginContentBridge.invalidateChapter(book.bookUrl, 50, 'io.test.cancel');
  events.length = 0;
  await PluginContentBridge.applyContentProcessors('正文', book, 50, '');
  await settle();
  assert.equal(runs, 3);
  assert.equal(live.payload.level, 'B');
  assert.deepEqual(events, []);
  assert.equal(PluginContentBridge.taskState('io.test.cancel', book.bookUrl, 50).phase, 'running');
  live.resolve(true);
  await settle();
  assert.deepEqual(events.splice(0).map((item) => item.refresh), [true]);

  // 附属任务：正文返回后才跑，排着的不重复，不触发重排，失败只记日志。
  processors.length = 0;
  logs.length = 0;
  const after = [];
  let boom = false;
  processors.push(processor('io.test.after', (payload, handler) => {
    if (handler === 'process') return { text: payload.text, afterReturn: { handler: 'draw', payload: { n: 1 } } };
    after.push(payload);
    if (boom) throw new Error('boom');
    return true;
  }));
  await PluginContentBridge.applyContentProcessors('正文', book, 5, '');
  await PluginContentBridge.applyContentProcessors('正文', book, 5, '');
  await settle();
  assert.equal(after.length, 0);
  await new Promise((resolve) => setTimeout(resolve, 230));
  assert.deepEqual(after.map((item) => [item.n, item.chapterIndex]), [[1, 5]]);
  boom = true;
  await PluginContentBridge.applyContentProcessors('正文', book, 5, '');
  await new Promise((resolve) => setTimeout(resolve, 230));
  assert.equal(after.length, 2);
  assert.match(logs.at(-1).message, /afterReturn 执行失败/);
  assert.equal(events.length, 0);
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

{
  // 占位符对照表：收到的正文里和还原之后的位置一一对得上，没有标记时是空数组。
  const comment = `[[LEGADO_READER_ACTION_V3:${encodeURIComponent('{"label":"12","url":"https://a"}')}]]`;
  const image = '[[LEGADO_EPUB_IMAGE:%2Fa%2Fb.png|10x20]]';
  const input = `头${image}\n甲乙${comment}丙\n丁${comment}`;
  let seen = null;
  const output = await PluginContentBridge.transformPreservingMarkers(input, async (text, offsets) => {
    seen = { text, offsets };
    return text;
  });
  assert.equal(output, input);
  // 提前取的正文（getChapterText 的 masked）走同一步，一字不差。
  const ahead = PluginContentBridge.maskMarkers(input);
  assert.equal(ahead.text, seen.text);
  assert.equal(JSON.stringify(ahead.offsets), JSON.stringify(seen.offsets));
  assert.deepEqual([...seen.offsets].map((item) => item.type), ['image', 'action', 'action']);
  for (const item of seen.offsets) {
    assert.match(seen.text.slice(item.maskedStart, item.maskedEnd), /^\uE000QYM_\d+_\uE001$/);
    assert.match(input.slice(item.originalStart, item.originalEnd), /^\[\[LEGADO_.*\]\]$/);
  }
  assert.equal(seen.text.slice(seen.offsets[1].maskedEnd, seen.offsets[1].maskedEnd + 1), '丙');
  assert.equal(input.slice(seen.offsets[1].originalEnd, seen.offsets[1].originalEnd + 1), '丙');
  await PluginContentBridge.transformPreservingMarkers('没有标记', async (text, offsets) => {
    assert.equal(offsets.length, 0);
    return text;
  });
}
{
  // 插件写的 cardOnly 换成阅读器认的写法；书源的标记、普通气泡、没有热评原文的都不动。
  const marker = (data) => `[[LEGADO_READER_ACTION_V3:${encodeURIComponent(JSON.stringify(data))}]]`;
  const read = (text) => JSON.parse(decodeURIComponent(/V3:([^\]]*)\]\]/.exec(text)[1]));
  const url = 'plugin-interaction://io.test/p/1';
  const normalize = (data) => PluginContentBridge.normalizeInteractionMarkers(`字${marker(data)}`);
  for (const data of [{ label: '', url, preview: '热评', cardOnly: true }, { label: '12', url, preview: '热评', cardOnly: true },
    { label: '', url, preview: '热评' }]) {
    const record = read(normalize(data));
    assert.deepEqual([record.c, record.label, record.preview, record.cardOnly], [1, '热评', '热评', undefined]);
  }
  for (const data of [{ label: '12', url, preview: '热评' }, { label: '', url, cardOnly: true },
    { label: '', url: 'https://a/?x=plugin-interaction://io.test/', preview: '热评', cardOnly: true }]) {
    assert.equal(normalize(data), `字${marker(data)}`);
  }
}

{
  // 章名在头图里：结果带出来；登记的是图片标记本身，正文开头换了就不算。
  processors.splice(0);
  const image = ReaderImageMarker.create ? ReaderImageMarker.create('file:///a.png') :
    `${ReaderImageMarker.PREFIX}x${ReaderImageMarker.SUFFIX}`;
  processors.push(processor('io.test.title', ({ text }) => ({ text, titleInImage: true })),
    processor('io.test.plain', ({ text }) => ({ text: `${text}尾` })));
  const run = (index) => PluginContentBridge.applyContentProcessors('正文', book, index, '章');
  assert.equal((await run(1)).titleInImage, true);
  PluginContentBridge.setSkipped(book.bookUrl, 1, 'io.test.title', true);
  const skipped = await run(1);
  assert.deepEqual([skipped.titleInImage, skipped.text], [false, '正文尾'], '本章跳过的插件不再处理这一章');
  assert.equal((await run(2)).titleInImage, true, '别的章不受影响');
  PluginContentBridge.readerMoved(book.bookUrl, 3);
  assert.deepEqual([...PluginContentBridge.skippedIds(book.bookUrl, 1)], ['io.test.title']);
  PluginContentBridge.readerMoved(book.bookUrl, -1);
  assert.equal(PluginContentBridge.skippedIds(book.bookUrl, 1).length, 0, '关书后恢复');

  const action = (title) => `[[LEGADO_READER_ACTION_V3:${encodeURIComponent(title)}]]`;
  assert.equal(ReaderTitleImage.leadingMarker(`${image}\n正文`), image);
  assert.equal(ReaderTitleImage.leadingMarker(`${action('章评')}\n　　${image}\n正文`), image);
  for (const text of [`正文\n${image}`, `${image}正文`, `${action('段评')}\n${image}\n正文`, '']) {
    assert.equal(ReaderTitleImage.leadingMarker(text), '', JSON.stringify(text));
  }
  ReaderTitleImage.set('b', 1, image);
  assert.deepEqual([ReaderTitleImage.has('b', 1), ReaderTitleImage.has('b', 2)], [true, false]);
  assert.equal(ReaderTitleImage.covers('b', 1, `${image}\n正文`), true);
  assert.equal(ReaderTitleImage.covers('b', 1, '正文'), false);
  ReaderTitleImage.set('b', 1, '');
  assert.equal(ReaderTitleImage.has('b', 1), false);

  // 段评气泡按来源关：存在书里，全部打开时不留变量。
  PluginBookScope.setBubbles(book, 'source', false);
  PluginBookScope.setBubbles(book, 'io.test.title', false);
  assert.deepEqual([...PluginBookScope.hiddenBubbles(book)], ['source', 'io.test.title']);
  PluginBookScope.setBubbles(book, 'source', true);
  PluginBookScope.setBubbles(book, 'io.test.title', true);
  assert.equal(book.getVariable(PluginBookScope.BUBBLES_VARIABLE), '');

  ReaderPreparedContentCache.clear?.();
  await ReaderPreparedContentCache.get?.('k');
  assert.equal(typeof ReaderPreparedContentCache.chapters('nothing').length, 'number');
}
{
  // 菜单项状态：先给缓存的，返回 refresh 再问一次；没变不重画，出错沿用上次的。
  const seen = [];
  const bound = { plugin: { manifest: { id: 'io.test.menu', permissions: ['bookshelf.read'] } },
    contribution: { id: 'fav', stateHandler: 'state' }, run: (payload) => {
      seen.push(payload.refresh);
      return payload.refresh ? { title: '移出书架', subtitle: '刚同步\n过' } : { title: '加入书架', refresh: true };
    } };
  processors.push(bound);
  const other = { plugin: bound.plugin, contribution: { id: 'plain' } };
  const at = { book, chapterIndex: 2, chapterTitle: '章', bookType: 'text' };
  let changes = 0;
  const refresh = async () => { PluginReaderActionStates.refresh([bound, other], at, () => { changes++; }); await settle(); };
  assert.deepEqual({ ...PluginReaderActionStates.get(bound, book) }, { title: '', subtitle: '', visible: true, enabled: true });
  await refresh();
  assert.deepEqual([seen, changes], [[false, true], 2]);
  assert.deepEqual({ ...PluginReaderActionStates.get(bound, book) }, { title: '移出书架', subtitle: '刚同步 过', visible: true, enabled: true });
  assert.equal(PluginReaderActionStates.get(bound, makeBook('book://9')).title, '', '状态按书分开');
  assert.deepEqual([invocations.at(-1).payload.bookUrl, invocations.at(-1).payload.bookType, invocations.at(-1).options.interactive],
    ['book://1', 'text', false]);
  bound.run = () => ({ title: '移出书架', subtitle: '刚同步 过', refresh: false });
  await refresh();
  assert.equal(changes, 2, '没变不重画');
  bound.run = () => null;
  await refresh();
  bound.run = () => { throw new Error('断网'); };
  logs.splice(0);
  await refresh();
  assert.deepEqual([changes, logs.length, PluginReaderActionStates.get(bound, book).title], [2, 1, '移出书架']);
  bound.run = () => ({ visible: false, enabled: false });
  await refresh();
  assert.deepEqual({ ...PluginReaderActionStates.get(bound, book) }, { title: '', subtitle: '', visible: false, enabled: false });
}

console.log('plugin content pipeline check passed');
