#!/usr/bin/env node
// 插件打开书后跳到一句话：定位（前后文、标点差异、标记）、取走一次、过期、通知，以及两个阅读页的接法。
import assert from 'node:assert/strict';
import { loadReaderModules } from './lib/load-reader-modules.mjs';
import { readEtsModule } from './lib/ets-module-staging.mjs';

const modules = await loadReaderModules();
const realNow = Date.now;
try {
  const { ReaderQuoteJump: Jump, ReaderQuoteTarget: Target, ReaderActionMarker: Marker } = modules;
  const target = (text, extra = {}) => Object.assign(new Target(), { bookUrl: 'b', chapterIndex: 1, text }, extra);
  const bubble = Marker.create('12', 'plugin-interaction://dev.demo/x', '段评');
  const source = `第一章\n\n　　“走吧。”他说。\n　　她没有动，窗外的雨越下越大。${bubble}\n　　“走吧。”他又说了一遍，声音低了下去。`;
  const found = (item) => { const range = item.locate(source); return range && source.slice(range[0], range[1]); };
  assert.equal(found(target('窗外的雨越下越大。')), '窗外的雨越下越大。');
  assert.equal(target('“走吧。”', { suffix: '他又说' }).locate(source)[0], source.lastIndexOf('“走吧'));
  assert.equal(target('“走吧。”', { startOffset: source.length }).locate(source)[0], source.lastIndexOf('“走吧'));
  assert.equal(target('“走吧。”').locate(source)[0], source.indexOf('“走吧'));
  // 换了版本：标点、空白、分段不同也认得；跨过段评气泡；太短的不放宽，文字不同就是找不到
  assert.equal(found(target('她没有动 ， 窗外的雨，越下越大!')), '她没有动，窗外的雨越下越大');
  assert.equal(found(target('越下越大「走吧」他又说了一遍')).replace(bubble, ''), '越下越大。\n　　“走吧。”他又说了一遍');
  assert.equal(target('走吧!他说').locate(source), null);
  assert.equal(target('她没有动，窗外的雪越下越大。').locate(source), null);
  assert.equal(target('走吧').locate(''), null);

  // 只有那本书取得走，取一次就没了；过期作废；没跳成放回去，但不盖掉新的
  let now = 1000;
  Date.now = () => now;
  const first = target('甲');
  Jump.request(first);
  assert.deepEqual([Jump.has('other'), Jump.take('other'), Jump.take(''), Jump.has('b')], [false, null, null, true]);
  assert.equal(Jump.take('b'), first);
  assert.equal(Jump.take('b'), null);
  now += 500;
  Jump.putBack(first);
  assert.deepEqual([Jump.take('b'), first.requestedAt], [first, 1000]);
  const next = target('乙');
  Jump.request(next);
  Jump.putBack(first);
  assert.equal(Jump.take('b'), next);
  Jump.request(first);
  now += 60001;
  assert.deepEqual([Jump.has('b'), Jump.take('b')], [false, null]);
  Jump.request(first);
  Jump.cancel();
  assert.equal(Jump.has('b'), false);
  const heard = [];
  Jump.subscribe('one', () => heard.push('one'));
  Jump.subscribe('two', () => heard.push('two'));
  Jump.unsubscribe('one');
  Jump.notify();
  assert.deepEqual(heard, ['two']);

  // 两个阅读页：建页时登记、离开时注销，载好后、重新露出来时来取
  const native = readEtsModule('pages/ReadBook.ets');
  assert.equal(native.match(/this\.awaitReaderQuoteJump\(0\)/g).length, 3);
  assert.match(native, /ReaderQuoteJump\.unsubscribe\(this\.ttsFloatingSessionOwnerId\)/);
  const epub = readEtsModule('pages/EpubOriginalReadBook.ets');
  assert.equal(epub.match(/this\.takeQuoteJump\(\)/g).length, 3);
  assert.match(epub, /ReaderQuoteJump\.unsubscribe\(this\.owner\)/);
} finally {
  Date.now = realNow;
  modules.cleanup();
}
console.log('reader quote jump check passed');
