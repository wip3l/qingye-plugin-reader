// 滚动阅读：打开段评的那次触摸只吞它自己的点按，关掉段评后的第一下点按要起作用。
// 用例取自上游 scripts/reader-comment-line-check.mjs 第 8 节，“段评画线”没有同步，单独成篇。
// node --experimental-strip-types scripts/reader-tap-after-comment-check.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { stripTypeScriptTypes } from 'node:module';

const readBook = fs.readFileSync(new URL('../entry/src/main/ets/pages/ReadBook.ets', import.meta.url), 'utf8');
const body = name => {
  const start = readBook.search(new RegExp(`\\n  (?:async )?${name}\\(`));
  assert.ok(start >= 0, `${name} exists`);
  return readBook.slice(start, readBook.indexOf('\n  }\n', start));
};

// 滚动阅读：点开评论再关掉后，下一次点按就要起作用，不能被上一次触摸留下的“吞点按”标志吃掉。
const methods = ['rememberContinuousReaderPointer', 'handleContinuousReaderShortTap', 'consumeSuppressedReaderTapClick',
  'beginReaderInteractiveAction', 'isReaderInteractiveActionActive', 'cancelContinuousReaderSelectionTimer'];
let now = 1000;
const opened = [];
const tapBox = vm.createContext({ console, Date: { now: () => now }, setTimeout: () => 1, clearTimeout() {},
  TouchType: { Down: 0, Up: 1, Move: 2, Cancel: 3 } });
vm.runInContext(stripTypeScriptTypes(`class Page {${methods.map(name => `${body(name)}\n  }`).join('\n')}}
  globalThis.page = new Page();`, { mode: 'strip' }), tapBox);
const reader = Object.assign(tapBox.page, {
  readerTapLayerGlobalX: 0, readerTapLayerGlobalY: 0, readerTapSlop: 8, readerContinuousSelectionTimerId: -1,
  readerAutoScrollTapTimer: -1, readerComicSuppressClickUntil: 0, readerInteractiveActionUntil: 0,
  suppressReaderTapClick: false, showMenu: false, showToc: false, showSettings: false, readerPageVisible: true,
  readerComicScroller: { currentOffset: () => ({ xOffset: 0, yOffset: 0 }), scrollTo() {} },
  isReaderNovelContinuousScrollModeActive: () => true, hasReaderTextSelection: () => false,
  stopReaderComicScreenScroll() {}, releaseReaderAutoScrollDragHold() {}, deferReaderPaginationForInteraction() {},
  readerSourceActionAtPoint: (_x, y) => y < 100 ? 'comment' : '', openReaderSourceAction: marker => opened.push(marker),
  continuousReaderTapAction: () => 1
});
const tapAt = y => {
  const point = { windowX: 50, windowY: y, x: 50, y };
  reader.rememberContinuousReaderPointer({ type: 0, changedTouches: [point], touches: [point] });
  now += 60;
  reader.rememberContinuousReaderPointer({ type: 1, changedTouches: [point], touches: [] });
};
tapAt(50);
assert.deepEqual(opened, ['comment']);
now += 300;
tapAt(500);
assert.equal(reader.showMenu, false, 'a tap right after opening is still guarded');
now += 3000;
tapAt(50);
now += 3000;
tapAt(500);
assert.equal(reader.showMenu, true, 'the first tap after closing the comments opens the menu');

console.log('PASS: the first tap after closing the comments works in continuous scrolling');
