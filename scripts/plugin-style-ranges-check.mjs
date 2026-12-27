#!/usr/bin/env node
// 插件按范围点名的样式与段落对齐：位置怎样跟着正文改动挪、怎样落到排版文本、认领顺序、缩进与对齐同一结果、滚动阅读的分块。
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { stripTypeScriptTypes } from 'node:module';
import { loadReaderModules } from './lib/load-reader-modules.mjs';
import { readEtsModule } from './lib/ets-module-staging.mjs';

const compile = (source) => stripTypeScriptTypes(source.replace(/^import\s+[\s\S]*?\s+from\s+['"][^'"]+['"];?\r?$/gm, '')
  .replace(/^export /gm, ''), { mode: 'strip' });
const modules = await loadReaderModules();
try {
  const { ReaderSolidText: Solid, ReaderStyleRange: Range, ReaderStyleRangeMapper: Mapper, ReaderStyleRanges: Ranges,
    ReaderParagraphFormat: Format, ReaderParagraphIndentMatcher: Matcher, ReaderTextNormalizer: Text, ReaderActionMarker: Marker,
    ReaderImageMarker: Image, ReaderRegexRuleHits: Hits, ReaderRuleHit: Hit, ReaderRuleMatchSpec: Spec, EpubNoteLink } = modules;
  const sandbox = vm.createContext({ console, ReaderActionMarker: Marker, ReaderImageMarker: Image, EpubNoteLink,
    ReaderTitleSplit: { offset: () => -1 } });
  vm.runInContext(['core/reader/ReaderCommentLine.ts', 'core/reader/ReaderInvisibleText.ts', 'core/reader/ReaderV2Document.ets',
    'core/reader/ReaderChapterRuleHits.ets'].map((file) => compile(readEtsModule(file))).join('\n') +
    '\nglobalThis.api = { Parser: ReaderV2DocumentParser, ChapterHits: ReaderChapterRuleHits };', sandbox);
  const { Parser, ChapterHits } = sandbox.api;
  const bubble = Marker.create('12', 'plugin-interaction://dev.demo/x', '段评');
  const image = `${Image.PREFIX}file%3A%2F%2Fa.jpg${Image.SUFFIX}`;
  const ordinals = (text, words, key = 'k') => {
    const solid = Solid.of(text);
    const at = text.indexOf(words);
    assert.ok(at >= 0, words);
    return new Range(key, solid.ordinalAt(at), solid.ordinalAt(at + words.length));
  };
  const wordsOf = (text, ranges) => {
    const solid = Solid.of(text).text;
    return ranges.map((range) => solid.slice(range.start, range.end));
  };

  // 数字：空白、零宽字符、标记、占位符都不算；每行第一个字记下来
  const mixed = Solid.of(`　　甲 乙\u200B${bubble}\n\n${image}\n　　丙\uE000QYM_3_\uE001丁`);
  assert.deepEqual([mixed.text, mixed.heads], ['甲乙丙丁', [0, 2]]);
  const plainText = '　　甲 乙\n丙';
  assert.deepEqual([Solid.of(plainText).offsets, Solid.of(plainText).lineStarts], [[2, 4, 6], [0, 6]]);

  // 正文又改过：开头、结尾没动的换算，改动处按前后文找，找不到的放弃
  const before = '第一章 起风\n他推开门走了进去，屋里没有人。\n“有人吗？”他喊了一声，没有人回答他。';
  const say = ordinals(before, '“有人吗？”');
  const title = ordinals(before, '起风');
  const follow = (after, ranges = [say]) => wordsOf(after, Mapper.follow(before, after, ranges));
  assert.deepEqual(follow(`开头加一段。\n${before}`), ['“有人吗？”']);
  assert.deepEqual(follow(`${before}\n末尾加一段。`), ['“有人吗？”']);
  assert.deepEqual(follow(before.replace('第一章 起风\n', ''), [title, say]), ['“有人吗？”'], '章名去掉了，它的范围跟着没');
  assert.deepEqual(follow(before.replace('没有人。', '空无一人。').replace('回答他', '应声')), ['“有人吗？”']);
  assert.deepEqual(follow(before.replace('“有人吗？”他喊', '他喊')), []);
  assert.deepEqual(follow(before.replace(/人/g, '夫')), ['“有夫吗？”'], '逐字替换前后一样长，序号照旧');
  const twice = '甲说：“好。”\n乙也说：“好。”\n完了。';
  const second = new Range('k', Solid.of(twice).text.lastIndexOf('“好。”'), Solid.of(twice).text.lastIndexOf('“好。”') + 4);
  const edited = `序。\n${twice.replace('甲说', '甲抬头说')}没有。`;
  const [kept] = Mapper.follow(twice, edited, [second]);
  assert.equal(kept.start, Solid.of(edited).text.lastIndexOf('“好。”'), '同样的话按前后文认');
  // 中间插了字（双语对照）：起点、终点分别找；先后顺序不变
  const letter = '见字如面，一切都好吗。\n家里都好，不必挂念我们。\n此致敬礼，母亲亲笔。';
  const whole = new Range('letter', 0, Solid.of(letter).text.length);
  const bilingual = `前。\n${letter.replace('\n', '\nIs everything fine?\n')}\n后。`;
  assert.deepEqual(wordsOf(bilingual, Mapper.follow(letter, bilingual, [whole])), [Solid.of(bilingual).text.slice(2, -2)]);
  assert.deepEqual(wordsOf('序。\n甲乙。', Mapper.follow('甲乙。', '序。\n甲乙。', [new Range('k', 0, 2)])), ['甲乙'], '再短，原文整个都在就算得准');
  assert.deepEqual(Mapper.follow(letter, `x${letter}`, [ordinals(letter, '母亲', 'b'), ordinals(letter, '家里', 'a')])
    .map((item) => item.ruleKey), ['b', 'a']);

  // 落到排版文本：跨段拆开，标出从段首开始的；同样的正文换了范围跟着变，没变时保留原来那份
  const content = `起风了。${bubble}\n此致\n敬礼\n尾声。`;
  const source = `第一章\n\n　　起风了。${bubble}\n此致\n　　敬礼\n　　尾声。`;
  const register = (ranges, text = content) => Ranges.set('b', 0, text, ranges);
  register([ordinals(content, '了。', 'mid'), new Range('sign', 4, 8)]);
  Ranges.place('b', 0, content, source);
  const placed = Ranges.placedFor('b', 0, source);
  assert.deepEqual(placed.items.map((item) => [item.ruleKey, source.slice(item.start, item.end), item.head]),
    [['mid', '了。', false], ['sign', '此致', true], ['sign', '敬礼', true]]);
  assert.equal(Ranges.placedFor('b', 1, source), null);
  assert.equal(Ranges.placedFor('b', 0, `${source} `), null);
  const identity = Ranges.identity('b', 0, content);
  register([ordinals(content, '了。', 'mid'), new Range('sign', 4, 8)]);
  assert.equal(Ranges.placedFor('b', 0, source), placed, '一样的不重来');
  assert.equal(Ranges.identity('b', 0, `${content}。`), '');

  // 缩进和对齐：用户的规则 → 点名 → 插件的正则，两项各取第一条
  const rules = new Map([['sign', new Format(-1, 'right')], ['mid', new Format(3, 'center')]]);
  const user = { pattern: '敬礼', indent: 1 };
  const late = { pattern: '[此尾]', indent: 0, align: 'center', late: true };
  const matcher = new Matcher([user, late]);
  const body = `起风了。${bubble}\n此致\n敬礼\n尾声。`;
  const located = Ranges.locate('b', 0, content, body);
  const indented = Text.indentChapterBody(body, 2, matcher, false, located.lineFormats(rules));
  assert.equal(indented, `　　起风了。${bubble}\n此致\n　敬礼\n尾声。`, '从段落中间点名的不改段落');
  Ranges.place('b', 0, content, indented);
  const formats = Ranges.placedFor('b', 0, indented).paragraphFormats(rules);
  const alignOf = (lineStart, line) => Text.paragraphFormat(line, matcher, formats.get(lineStart) ?? null)?.align ?? '';
  const doc = Parser.parse(indented, 0, '');
  doc.applyParagraphAligns(indented, 0, alignOf);
  assert.deepEqual(Array.from(doc.blocks, (block) => block.align), ['', 'right', 'right', 'center']);
  assert.equal(new Matcher([user]).hasAlign(), false);
  assert.equal(new Matcher([user]).indentFor('敬礼', 2), 1);
  assert.equal(new Matcher([{ pattern: '敬', align: 'right' }]).indentFor('敬礼', 2), 2, '只写对齐不动缩进');
  assert.equal(Text.indentChapterBody('甲\n乙', 2, null, false, null), '　　甲\n　　乙');

  // 滚动阅读的一块从段落中间开始：对齐按整行判断；图片、章名不管
  const long = `第一章\n\n◇◇◇前半${'字'.repeat(20)}后半\n${image}\n正文`;
  const center = new Matcher([{ pattern: '◇', align: 'center' }, { pattern: '第一章', align: 'right' }]);
  const base = long.indexOf('后半');
  const chunk = Parser.parse(long.slice(base), 0, '');
  const byRule = (_start, line) => Text.paragraphFormat(line, center, null)?.align ?? '';
  chunk.applyParagraphAligns(long, base, byRule);
  assert.deepEqual(Array.from(chunk.blocks, (block) => block.align), ['center', '', '']);
  const head = Parser.parse(long, 0, '第一章');
  assert.equal(head.dropCapBlockIndex(), 1);
  head.applyParagraphAligns(long, 0, byRule);
  assert.deepEqual([head.blocks[0].align, head.dropCapBlockIndex()], ['', -1], '居中的首段不做首字装饰');

  // 认领文字：用户的规则先算，然后是点名，最后是插件的正则；只改段落的不占文字；章名不碰；气泡不染
  const spec = (pattern, extra = {}) => Object.assign(new Spec(), { pattern, scope: 'body' }, extra);
  const specs = [spec('有人'), spec('', { late: true }), spec('[^\\n]+', { late: true }), spec('', { late: true, paragraphOnly: true })];
  const line = '章名\n有人吗。他喊。';
  const collect = (list, text = line, titles = [[0, 2]], bubbles = []) => Hits.collect(specs, text, titles, bubbles, list)
    .map((hit) => [text.slice(hit.start, hit.end), hit.ruleIndex]);
  assert.deepEqual(collect([new Hit(7, 10, 1, false)]), [['有人', 0], ['他喊。', 1]]);
  assert.deepEqual(collect([new Hit(3, 7, 1, false), new Hit(0, 2, 1, false)]), [['有人', 0]], '和用户的重叠就放弃，章名不碰');
  assert.deepEqual(Hits.collect(specs.slice(1), '他喊。', [], [], [new Hit(0, 3, 2, false)]).map((hit) => hit.ruleIndex), [1],
    '只改段落的点名不挡后面的正则');
  const bubbled = '他喊。<12>走了。';
  assert.deepEqual(collect([new Hit(0, 3, 1, false), new Hit(7, 10, 1, false)], bubbled, [], [[3, 7]]), [['他喊。', 1], ['走了。', 1]]);

  // 滚动阅读：整章的点名换到每块里，跨块的两边都有
  const full = Parser.parse(line, 0, '');
  const chapter = ChapterHits.build(full, Hits.collect([spec('', { late: true })], line, [], [], [new Hit(3, 9, 0, false)]), []);
  const piece = (from, to) => Array.from(chapter.slicesFor(Parser.parse(line.slice(from, to), 0, ''), from, to - from), (hit) => hit.text);
  assert.deepEqual([piece(0, 6), piece(6, line.length)], [['有人吗'], ['。他喊']]);

  // 大章：两千处点名、每句都改过字，全部挪对，也不拖慢换章
  const big = Array.from({ length: 2000 }, (_, index) => `第${index}句话说的是第${index * 7}件事情。`).join('\n');
  const bigSolid = Solid.of(big);
  const starts = bigSolid.heads;
  const bigRanges = starts.map((start) => new Range('k', start, start + 4));
  const changed = `序。\n${big.replace(/事情/g, '旧事')}\n终。`;
  const startedAt = Date.now();
  const bigMoved = Mapper.follow(big, changed, bigRanges);
  const spent = Date.now() - startedAt;
  assert.equal(bigMoved.length, 2000);
  assert.ok(wordsOf(changed, bigMoved).every((words, index) => bigSolid.text.startsWith(words, starts[index])));
  assert.ok(spent < 2000, `${spent}ms`);

  Ranges.clear();
  for (let index = 0; index < 60; index++) Ranges.set('b', index, content, [new Range('k', 0, 1)]);
  assert.deepEqual([Ranges.identity('b', 0, content), Ranges.identity('b', 59, content) !== ''], ['', true]);
  Ranges.set('b', 59, content, []);
  assert.equal(Ranges.identity('b', 59, content), '');
  assert.ok(identity);

  // 分页器：段落自己的对齐盖过全局；靠右、居中的长段跨页时末行不拉开
  const paginator = readEtsModule('core/reader/ReaderV2Paginator.ets');
  assert.match(paginator, /align: ReaderV2Paginator\.blockTextAlign\(block, snapshot\)/);
  assert.match(paginator, /ReaderV2Paginator\.blockTextAlign\(current\.block, snapshot\) === graphicsText\.TextAlign\.JUSTIFY/);
  // 阅读页：翻页、滚动、数页三处排版前都填对齐；范围进分页缓存键
  const page = readEtsModule('pages/ReadBook.ets');
  assert.equal(page.match(/this\.applyReaderParagraphAligns\(/g).length, 4);
  const method = (name) => {
    const start = page.search(new RegExp(`\\n  (?:private )?${name}\\(`));
    assert.ok(start >= 0, `ReadBook.ets 没有 ${name}`);
    return page.slice(start, page.indexOf('\n  }', start) + 4);
  };
  assert.match(method('buildReaderPaginationCacheKey'), /this\.readerPlacedStyleIdentity\(chapterIndex, source\)/);
  // “升起”翻页把上一页的贴图留着往回翻时用：正文和分页都没变、只换了样式，也不能再用旧贴图
  const Keys = vm.runInNewContext(stripTypeScriptTypes(`class Keys {
    ${['readerPlacedStyleIdentity', 'readerWholePageKey', 'readerLiftUnderKey'].map(method).join('\n')} }; Keys`),
  { ReaderStyleRanges: Ranges });
  const reader = new Proxy(new Keys(), { get: (target, name) => name in target ? target[name] :
    name === 'bookUrl' ? 'b' : /^(?:get|is|current|should|readerV2Page$|readerPageCurlSnapshotScale|readerNightImageModeActive|readerInfoBar|readerPageImageSignature)/.test(name) ?
      () => name === 'shouldUseReaderLayoutV2' || (name === 'readerV2Page' && { identity: 'same', annotationStamp: 0 }) : 0 });
  const keysOf = () => [reader.readerWholePageKey(3, 0, content), reader.readerLiftUnderKey(3, 0, content)];
  Ranges.clear();
  const plain = keysOf();
  const styled = ['k', 'm'].map((key) => {
    Ranges.set('b', 3, content, [new Range(key, 0, 1)]);
    Ranges.place('b', 3, content, content);
    return keysOf();
  });
  for (const index of [0, 1]) assert.equal(new Set([plain, ...styled].map((keys) => keys[index])).size, 3);
  assert.deepEqual(keysOf(), styled[1], '没变时照样用得上缓存');
} finally {
  modules.cleanup();
}
console.log('plugin style ranges check passed');
