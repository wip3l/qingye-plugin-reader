#!/usr/bin/env node
// 插件的段评交给宿主画（interaction.nativeDetails）：点开时怎么问插件、数据怎么变成卡片、续读与重试、阅读页怎么打开和退回网页面板。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { stripTypeScriptTypes } from 'node:module';
import { readEtsModule } from './lib/ets-module-staging.mjs';

const strip = (source) => stripTypeScriptTypes(source, { mode: 'strip' });
const compile = (source) => strip(source
  .replace(/^import\s+[\s\S]*?from\s+['"][^'"]+['"];?\r?\n/gm, '')
  .replace(/^export \* .*$/gm, '').replace(/^export /gm, ''));
const plain = (value) => JSON.parse(JSON.stringify(value));

const manifest = (interaction) => ({ id: 'io.test', permissions: ['reader.content'], domains: [], contributes: { interaction } });
let plugin = null;
let calls = [];
let answer = async () => null;
const registry = {
  getContentProcessors: () => [], getInteractionProviders: () => [], appendLog() {}, contentProcessorSignature: () => '',
  getPlugin: (id) => id === 'io.test' ? plugin : null,
  invokePlugin: async (id, handler, payload, options) => {
    calls.push({ id, handler, payload: plain(payload), options });
    return { data: await answer(handler, payload) };
  }
};
const context = vm.createContext({ console: { ...console, warn() {} }, setTimeout, clearTimeout, Date,
  PluginRegistry: { getInstance: () => registry } });
vm.runInContext([
  compile(readEtsModule('spec/PluginManifest.ts')),
  compile(readEtsModule('host/PluginHostPort.ts')),
  'class ReaderInteractionBundle {} class ReaderParagraphInteraction {} class ReaderInteractionProviderRegistry { static register() {} }',
  compile(readEtsModule('core/plugin/PluginThoughtSheet.ts')),
  compile(readEtsModule('core/plugin/PluginContentBridge.ts')),
  compile(readEtsModule('core/reader/ReaderCommentCards.ts')),
  compile(readEtsModule('core/reader/ReaderCommentCardsReader.ts')),
  compile(readEtsModule('core/plugin/PluginCommentFeed.ts')),
  'globalThis.api = { PluginContentBridge, PluginInteractionOpening, PluginThoughtSheet, PluginCommentFeed, ReaderCommentCards, ReaderCommentQuote, ReaderCommentCardsReader };'
].join('\n'), context);
const { PluginContentBridge: Bridge, PluginThoughtSheet, PluginCommentFeed, ReaderCommentCards: Cards, ReaderCommentQuote,
  ReaderCommentCardsReader: Reader } = context.api;
const URL_ = 'plugin-interaction://io.test/book/1?p=2';
const MARK = '[[LEGADO_READER_ACTION_V3:A]]';
const install = (interaction, enabled = true) => { plugin = { enabled, manifest: manifest(interaction) }; calls = []; };
const thoughts = (from, count, extra = {}) => Array.from({ length: count }, (_, i) => ({ id: from + i, author: `读者${from + i}`,
  content: `第${from + i}条`, ...extra }));

{
  // 没写 nativeDetails 的照旧：入参不变，只调一次，返回值作为面板的 initData；返回 { sheet } 也不当评论。
  install({ panel: 'c.html', panelHandler: 'open', title: '段评' });
  answer = async () => ({ sheet: { thoughts: thoughts(1, 1) } });
  assert.equal(Bridge.interactionOpensNatively(URL_), false);
  const opening = await Bridge.openInteraction(URL_);
  assert.deepEqual(calls.map((item) => item.payload), [{ target: 'book/1?p=2' }]);
  assert.equal(opening.sheet, null);
  assert.equal(opening.panel.initialData.sheet.thoughts.length, 1);
  install({ panel: 'c.html' });
  assert.deepEqual(plain((await Bridge.openInteraction(URL_)).panel.initialData), { target: 'book/1?p=2' });
  assert.equal(calls.length, 0);
}
{
  // 写了的带上标志；给了评论数据就用它，动作和引文不听插件的。
  install({ panel: 'c.html', panelHandler: 'open', nativeDetails: true });
  answer = async () => ({ sheet: { total: 1234, quote: '假的原文', actions: ['copy'], thoughts: thoughts(1, 2) } });
  assert.equal(Bridge.interactionOpensNatively(URL_), true);
  const { sheet, panel } = await Bridge.openInteraction(URL_);
  assert.deepEqual(calls.map((item) => item.payload), [{ target: 'book/1?p=2', nativeDetails: true }]);
  assert.equal(panel, null);
  assert.deepEqual([sheet.comment, sheet.title, sheet.quote, sheet.actions.length, sheet.total, sheet.thoughts.length], [true, '', '', 0, 1234, 2]);
  // 没评论是空数组；连 thoughts 都没有、或返回别的内容，用同一次的返回值打开面板。
  answer = async () => ({ sheet: { thoughts: [] } });
  assert.equal((await Bridge.openInteraction(URL_)).sheet.thoughts.length, 0);
  for (const data of [{ sheet: {} }, { sheet: [1] }, { items: [1] }]) {
    calls = [];
    answer = async () => data;
    const other = await Bridge.openInteraction(URL_);
    assert.equal(other.sheet, null);
    assert.deepEqual(plain(other.panel.initialData), data);
    assert.equal(calls.length, 1, '退回面板时不再问一遍');
  }
  // 没有面板可退、插件停用或卸载了。
  install({ panelHandler: 'open', nativeDetails: true });
  answer = async () => null;
  assert.deepEqual(plain(await Bridge.openInteraction(URL_)), { sheet: null, panel: null });
  install({ panel: 'c.html', panelHandler: 'open', nativeDetails: true }, false);
  assert.equal(Bridge.interactionOpensNatively(URL_), false);
  assert.deepEqual(plain(await Bridge.openInteraction(URL_)), { sheet: null, panel: null });
  assert.equal(calls.length, 0);
}

const sheetOf = (raw) => PluginThoughtSheet.parseComments('io.test', raw, { target: 't' });
const settle = async () => { for (let i = 0; i < 30; i++) await Promise.resolve(); };
{
  // 卡片：字段、数字写法、配图张数；续读接在后面，回复展开后换成新对象，列表才会重画这一条。
  const png = 'data:image/png;base64,AA==';
  const reader = new Reader(() => '', async () => '', () => {});
  calls = [];
  answer = async (handler) => handler === 'more' ? { thoughts: thoughts(3, 2), hasMore: false } : { thoughts: [{ author: '回', content: '复', likes: 3 }, { images: [png] }] };
  reader.showFeed(new PluginCommentFeed(sheetOf({ total: 4, hasMore: true, moreHandler: 'more', repliesHandler: 'reply', state: { c: 1 },
    thoughts: [{ id: 'a', author: '甲', content: '好', likes: 12, replyCount: 2, time: '昨天', images: [png, png, png, png] }, ...thoughts(2, 1)] })));
  assert.deepEqual([reader.phase, reader.more, reader.total, reader.cards.length], [Reader.CARDS, Reader.MORE_READY, '4', 2]);
  const first = reader.cards[0];
  assert.deepEqual([first.id, first.name, first.text, first.time, first.likes, first.replyCount, first.canExpand, first.images.length],
    [1, '甲', '好', '昨天', '12', '2', true, 3]);
  assert.deepEqual([reader.cards[1].likes, reader.cards[1].canExpand], ['', false]);
  await reader.loadMore();
  assert.deepEqual(plain(reader.cards.map((card) => card.id)), [1, 2, 3, 4]);
  assert.equal(reader.more, Reader.MORE_NONE);
  assert.deepEqual(calls.at(-1).payload, { target: 't', loaded: 2, state: { c: 1 } });
  assert.equal(await reader.expand(1), true);
  assert.deepEqual(calls.at(-1).payload, { target: 't', thoughtId: 'a', state: { c: 1 } });
  assert.notEqual(reader.cards[0], first);
  assert.deepEqual([reader.cards[0].canExpand, reader.cards[0].replies.length, reader.cards[0].replies[0].likes, reader.cards[0].replies[1].text,
    reader.cards[0].replies[1].images.length], [false, 2, '3', '', 1]);
  assert.equal(await reader.expand(2), false, '没有回复的展不开');
  await reader.loadMore();
  assert.equal(calls.length, 2, '没有更多时不再问');
}
{
  // 续读失败停下来等重试，不自己反复要；这时展开回复不把它改回去。关掉之后回来的结果不算。
  const reader = new Reader(() => '', async () => '', () => {});
  let fail = true;
  calls = [];
  answer = async (handler) => {
    if (handler === 'reply') return { thoughts: thoughts(9, 1) };
    if (fail) throw new Error('断网');
    return { thoughts: thoughts(2, 1), hasMore: true };
  };
  reader.showFeed(new PluginCommentFeed(sheetOf({ hasMore: true, moreHandler: 'more', repliesHandler: 'reply', thoughts: thoughts(1, 1, { replyCount: 1 }) })));
  await reader.loadMore();
  assert.deepEqual([reader.more, reader.cards.length, reader.phase], [Reader.MORE_FAILED, 1, Reader.CARDS]);
  await reader.loadMore();
  assert.equal(calls.length, 1);
  await reader.expand(1);
  assert.equal(reader.more, Reader.MORE_FAILED);
  fail = false;
  await reader.retryMore();
  assert.deepEqual([reader.more, reader.cards.length, reader.cards[0].replies.length], [Reader.MORE_READY, 2, 1]);
  answer = async () => { await settle(); return { thoughts: thoughts(5, 1) }; };
  const late = reader.loadMore();
  reader.reset();
  await late;
  assert.deepEqual([reader.cards.length, reader.phase], [0, Reader.LOADING]);
  reader.showFeed(new PluginCommentFeed(sheetOf({ thoughts: [] })));
  assert.deepEqual([reader.phase, reader.more], [Reader.EMPTY, Reader.MORE_NONE]);
}

const source = fs.readFileSync(new URL('../entry/src/main/ets/pages/ReadBook.ets', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const method = (name) => {
  const start = new RegExp(`^  (?:private )?(?:async )?${name}\\(`, 'm').exec(source)?.index;
  assert.notEqual(start, undefined, name);
  return source.slice(start, source.indexOf('\n  }', start) + 4).replace(/^  private /, '  ');
};
function page(full) {
  const log = [];
  const action = { url: URL_, label: '12', title: '随便写的', count: '' };
  const host = vm.createContext({ console: { ...console, error() {} }, Error, PluginContentBridge: Bridge, PluginThoughtSheet, PluginCommentFeed,
    ReaderCommentCards: Cards, ReaderCommentQuote, ReaderCommentCardsReader: Reader, ReaderInvisibleText: { strip: (text) => text },
    ReaderActionMarker: { parse: (marker) => marker.includes('CHAPTER') ? { ...action, label: '本章说' } : action },
    NativeCommentPage: Object.assign(class {}, { isAction: () => false }), webview: { WebviewController: class {} },
    HdsFeedback: { showToast: (text) => log.push(text) }, setTimeout: () => 1, clearTimeout() {}, Date });
  const names = ['openReaderNativeComments', 'showReaderNativeComments', 'prepareReaderCommentOverlay', 'readerCommentQuoteOf',
    'readerCommentSheetTitle', 'retryReaderCommentPanelLoad', 'closeReaderCommentPanel', 'resetReaderCommentPanelState', 'syncReaderCommentCards',
    'isReaderCommentAction', 'isReaderParagraphCommentAction'];
  const self = vm.runInContext(strip(`({${names.map(method).join(',')}})`), host);
  const reader = new Reader(() => '', async () => '', () => self.syncReaderCommentCards());
  Object.assign(self, { showReaderCommentPanel: false, readerCommentOverlay: false, readerInlinePageSerial: 0, readerCommentPanelReadyTimerId: -1,
    currentChapterIndex: 3, readerCommentOverlayCount: '', readerCommentQuote: new ReaderCommentQuote(), readerCommentCardsReader: reader,
    readerCommentCardSource: { apply() {} }, readerCommentCards: () => reader, readerCommentOpensFull: () => full, getChapterTitle: () => '第四章',
    readerContinuousSourceOf: (index) => index === 3 ? `第四章\n　　一段原文。${MARK}\n　　第二段。` : '', clearReaderCommentFocus() {},
    openReaderPluginPanel(spec) { log.push(['panel', spec.initialData]); this.readerNativeCommentMode = false; } });
  return { self, reader, log, open: (marker = MARK) => self.openReaderNativeComments(action, marker) };
}
install({ panel: 'c.html', panelHandler: 'open', nativeDetails: true });
{
  // 整屏：先开着加载，回来后直接是卡片；标记怎么写都算评论，跟着读者选的打开方式。
  const h = page(true);
  answer = async () => ({ sheet: { total: 40, thoughts: thoughts(1, 2) } });
  const opened = h.open();
  assert.deepEqual([h.self.showReaderCommentPanel, h.self.readerCommentOverlay, h.self.readerCommentPanelLoading, h.reader.phase],
    [true, true, true, Reader.LOADING]);
  assert.equal(h.self.readerCommentQuote.text, '一段原文。');
  await opened;
  assert.deepEqual([h.reader.phase, h.self.readerCommentOverlayPhase, h.self.readerCommentOverlayCount, h.reader.cards.length],
    [Reader.CARDS, Reader.CARDS, '40 条评论', 2]);
}
{
  // 半屏：标题、原文和动作由宿主补；章评没有动作。
  const h = page(false);
  await h.open();
  const sheet = h.self.readerNativeCommentSheet;
  assert.deepEqual([h.self.readerCommentOverlay, h.self.readerCommentPanelLoading, sheet.title, sheet.quote], [false, false, '40 条评论', '一段原文。']);
  assert.deepEqual(plain(sheet.actions), ['copy', 'underline', 'note', 'excerpt', 'listen']);
  const chapter = page(false);
  answer = async () => ({ sheet: { title: '热议', thoughts: [] } });
  await chapter.self.openReaderNativeComments({ url: URL_, label: '本章说', title: '', count: '' }, '[[LEGADO_READER_ACTION_V3:CHAPTER]]');
  assert.deepEqual([chapter.self.readerNativeCommentSheet.title, chapter.self.readerNativeCommentSheet.quote,
    chapter.self.readerNativeCommentSheet.actions.length], ['热议', '第四章', 0]);
}
{
  // 出错留在原处能重试；这次没给评论的换成网页面板；没面板的关掉并说一声。
  for (const full of [true, false]) {
    const h = page(full);
    answer = async () => { throw new Error('站点没有响应'); };
    await h.open();
    assert.deepEqual([h.self.showReaderCommentPanel, h.self.readerCommentPanelError, h.self.readerInlinePageError],
      [true, true, '评论加载失败：站点没有响应']);
    if (full) assert.equal(h.reader.phase, Reader.PAGE, '整屏时换到能看到出错说明的一页');
    answer = async () => ({ sheet: { thoughts: thoughts(1, 1) } });
    h.self.retryReaderCommentPanelLoad();
    assert.deepEqual([h.self.readerCommentPanelError, h.self.readerCommentPanelLoading], [false, true]);
    await new Promise((resolve) => setTimeout(resolve, 5));
    assert.deepEqual([h.self.readerCommentPanelError, h.self.readerCommentPanelLoading], [false, false]);
    if (full) assert.equal(h.reader.phase, Reader.CARDS);
  }
  const h = page(true);
  answer = async () => ({ items: 1 });
  await h.open();
  assert.deepEqual(plain(h.log), [['panel', { items: 1 }]]);
  install({ panelHandler: 'open', nativeDetails: true });
  const none = page(false);
  answer = async () => null;
  await none.open();
  assert.equal(none.self.showReaderCommentPanel, false);
  assert.equal(none.log.length, 1);
}
{
  // 等结果时关掉、或又点了另一处：迟到的结果不再动界面。
  install({ panel: 'c.html', panelHandler: 'open', nativeDetails: true });
  const h = page(true);
  let finish;
  answer = () => new Promise((resolve) => { finish = resolve; });
  const opened = h.open();
  await settle();
  h.self.closeReaderCommentPanel();
  finish({ items: 1 });
  await opened;
  assert.deepEqual([h.self.showReaderCommentPanel, h.log.length, h.reader.cards.length], [false, 0, 0]);
  h.self.resetReaderCommentPanelState();
  assert.equal(h.self.readerNativeCommentMode, false);
}
assert.match(method('openReaderSourceAction'), /interactionOpensNatively\(action\.url\)\) \{\n        this\.openReaderNativeComments\(action, marker\);\n        return;/);
assert.match(source, /\(!this\.readerInlinePageMode && !this\.readerNativeCommentMode\) \|\| this\.readerCommentOverlayPhase === ReaderCommentCardsReader\.PAGE/,
  '插件给评论时不在背后挂空网页');
console.log('plugin native comments: ok');
