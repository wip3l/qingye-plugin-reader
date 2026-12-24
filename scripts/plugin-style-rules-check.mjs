#!/usr/bin/env node
// 插件的正文样式规则：换算成阅读页的规则、按书单独一组、整组替换、开关与本书停用、生效状态、卸载清理、用户规则优先。
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { stripTypeScriptTypes } from 'node:module';
import { loadObsidianReader } from './lib/obsidian-reader-fixture.mjs';
import { readEtsModule } from './lib/ets-module-staging.mjs';

const { sandbox, ReaderRegexFontRule: Rule } = loadObsidianReader();
const compile = (source) => stripTypeScriptTypes(source
  .replace(/^import\s+[\s\S]*?from\s+['"][^'"]+['"];?\r?\n/gm, '').replace(/^export /gm, ''), { mode: 'strip' });
const files = new Map();
const revisions = [];
const enabled = [];
const storage = new Map();
const missing = new Set();
Object.assign(sandbox, {
  styleFake: {
    preferences: { getPreferencesSync: () => ({
      getSync: (key, fallback) => files.get(key) ?? fallback, putSync: (key, value) => files.set(key, value),
      hasSync: (key) => files.has(key), deleteSync: (key) => files.delete(key), flush: async () => {}
    }) },
    AppStorage: { get: (key) => key === 'readerCustomFontsRaw' ? storage.get(key) : revisions.length,
      setOrCreate: (_key, value) => revisions.push(value) },
    ReaderFontItem: class { familyName = ''; filePath = ''; sourceName = ''; },
    ReaderFontHelper: { normalizeFontFamily: (path) => `Family_${path}`, fontFileExists: (path) => !missing.has(path),
      resolveDisplayName: (name, path) => name || path },
    PluginRegistry: { getInstance: () => ({ listEnabled: () => enabled }) }
  }
});
vm.runInContext(compile(readEtsModule('core/reader/ReaderParagraphIndent.ts')), sandbox);
vm.runInContext(`{
  const { preferences, AppStorage, PluginRegistry, ReaderFontItem, ReaderFontHelper } = styleFake;
  ${compile(readEtsModule('core/reader/ReaderInvisibleText.ts'))}
  ${compile(readEtsModule('core/reader/ReaderStyleRanges.ts'))}
  ${compile(readEtsModule('core/plugin/PluginBookScope.ts'))}
  ${compile(readEtsModule('core/plugin/PluginStyleRules.ets'))}
  globalThis.styleApi = { PluginStyleRules, PluginBookScope, codec: ReaderRegexFontCodec, hits: ReaderRegexRuleHits };
}`, sandbox);
const { PluginStyleRules: Styles, PluginBookScope: Scope, codec, hits } = sandbox.styleApi;
const plugin = (id, permissions = ['reader.style']) => ({ manifest: { id, name: id, permissions, contributes: {} } });
const makeBook = (bookUrl) => {
  const variables = new Map();
  return { bookUrl, getVariable: (key) => variables.get(key) || '', putVariable: (key, value) => variables.set(key, value) };
};
const one = makeBook('book://1');
const two = makeBook('book://2');
const ids = (book) => Array.from(Styles.rulesFor(book, 20, 400), (rule) => rule.name);
const shared = [{ id: 'system', pattern: '【[^】]+】', crossParagraph: false, weight: 600, sizeScale: 1.2, color: '#2F6F9F', colorDark: '#8FC1E8' }];

Styles.configure({});
enabled.push(plugin('io.a'), plugin('io.none', ['reader.content']));
await Styles.set('io.a', '', shared);
assert.equal(revisions.length, 1);
await Styles.set('io.a', '', JSON.parse(JSON.stringify(shared)));
assert.equal(revisions.length, 1, '和现有的一样：不重排');

const [rule] = Styles.rulesFor(one, 20, 450);
assert.deepEqual([rule.fontSize, rule.fontWeight, rule.scope, rule.paragraphIndent, rule.emphasisMode], [24, 600, 'body', -1, 'custom']);
assert.deepEqual([codec.customTextColor(rule, false), codec.customTextColor(rule, true)], ['#2F6F9F', '#8FC1E8']);
await Styles.set('io.a', 'book://2', [{ id: 'letter', pattern: '^信', crossParagraph: false, indent: 0 }]);
assert.deepEqual([ids(one), ids(two)], [['system'], ['letter']], '单独设过的书用自己的那组');
const [letter] = Styles.rulesFor(two, 20, 450);
assert.deepEqual([letter.fontSize, letter.fontWeight, letter.emphasisMode, letter.paragraphIndent], [20, 450, 'none', 0], '没写的跟随正文');
await Styles.set('io.a', 'book://2', []);
assert.deepEqual(ids(two), ['system']);

// 生效状态与两级开关
const state = (book) => { const value = Styles.state('io.a', book); return [value.active, value.reason]; };
assert.deepEqual([state(two), state(one), state(null)], [[true, ''], [false, 'notApplied'], [false, 'noBook']]);
Styles.left('book://2');
assert.deepEqual(state(two), [false, 'notApplied']);
Scope.set(one, 'io.a', false);
assert.deepEqual([ids(one).length, state(one)], [0, [false, 'bookOff']]);
Scope.set(one, 'io.a', true);
await Styles.setAllowed('io.a', false);
assert.deepEqual([ids(one).length, state(one)], [0, [false, 'denied']]);
await Styles.setAllowed('io.a', true);
assert.deepEqual([ids(one), state(one)], [['system'], [true, '']], '规则还留着');

// 同一处用户的规则先算数
const mine = new Rule();
mine.pattern = '【警告】';
const found = hits.collect(codec.matchSpecs([mine, ...Styles.rulesFor(one, 20, 400)]), '一【警告】二【提示】', []);
assert.deepEqual(Array.from(found, (hit) => [hit.start, hit.ruleIndex]), [[1, 0], [6, 1]]);

// 对齐：居中、靠右没写缩进时不缩进；只改段落的规则不占文字；没写正则的只给按范围点名用
await Styles.set('io.a', 'book://align', [{ id: 'mid', pattern: '^◇', crossParagraph: false, align: 'center' },
  { id: 'left', pattern: '^·', crossParagraph: false, align: 'left', weight: 600 },
  { id: 'sign', pattern: '', crossParagraph: false, align: 'right', indent: 1 }]);
const aligned = Array.from(Styles.rulesFor(makeBook('book://align'), 20, 400));
assert.deepEqual(aligned.map((item) => [item.paragraphAlign, item.paragraphIndent, item.paragraphOnly, item.fromPlugin]),
  [['center', 0, true, true], ['left', -1, false, true], ['right', 1, true, true]]);
assert.equal(Styles.signatureOf(aligned), 'center,left,right', '只改了对齐也要重排');
assert.deepEqual(Array.from(codec.indentOverrides(aligned), (item) => [item.pattern, item.indent, item.align, item.late]),
  [['^◇', 0, 'center', true], ['^·', -1, 'left', true]]);
assert.deepEqual(Array.from(codec.placedFormats(aligned).entries(), ([id, format]) => [id, format.indent, format.align]),
  [['plugin:io.a:mid', 0, 'center'], ['plugin:io.a:left', -1, 'left'], ['plugin:io.a:sign', 1, 'right']]);
assert.deepEqual(Array.from(codec.matchSpecs(aligned), (spec) => [spec.late, spec.paragraphOnly]),
  [[true, true], [true, false], [true, true]]);
assert.equal(codec.placedFormats([mine]).size, 0, '用户的规则不能被点名');
assert.ok(!('paragraphAlign' in JSON.parse(codec.encode([mine])).rules[0]), '不写进用户的规则');

// 选字体：插件只拿到标识；字体删了退回正文字体、其余样式照常，装回来又能用
storage.set('readerCustomFontsRaw', JSON.stringify({ fonts: [{ familyName: 'old', filePath: '/f/kai.ttf', sourceName: '行楷' },
  { familyName: 'x', filePath: '/f/song.ttf', sourceName: '' }, { filePath: '' }] }));
const fonts = Styles.installedFonts();
assert.deepEqual(Array.from(fonts, (font) => font.sourceName), ['行楷', '/f/song.ttf']);
const kai = await Styles.rememberFont('io.a', fonts[0]);
assert.equal(await Styles.rememberFont('io.a', fonts[0]), kai, '同一款再选一次还是原来的标识');
assert.notEqual(await Styles.rememberFont('io.a', fonts[1]), kai);
assert.ok(!kai.includes('kai.ttf') && !JSON.stringify(Styles.state('io.a', one)).includes('/f/'), '不给路径');
const verse = { id: 'verse', pattern: '。$', crossParagraph: false, color: '#945723', fontId: kai };
await Styles.set('io.a', 'book://font', [verse, { ...verse, id: 'other', fontId: 'font_99' }]);
const fontBook = makeBook('book://font');
const fontOf = () => Array.from(Styles.rulesFor(fontBook, 20, 400), (item) => [item.fontMode, item.fontFamily, item.customTextColor]);
const lost = () => Array.from(Styles.state('io.a', fontBook).rules, (item) => [item.active, item.fontMissing]);
assert.deepEqual(fontOf(), [['custom', 'Family_/f/kai.ttf', '#945723'], ['global', '', '#945723']]);
assert.deepEqual(lost(), [[true, false], [true, true]]);
missing.add('/f/kai.ttf');
assert.deepEqual([fontOf()[0], lost()[0]], [['global', '', '#945723'], [true, true]]);
missing.clear();
assert.equal(fontOf()[0][0], 'custom');
for (let index = 0; index < 45; index++) {
  await Styles.rememberFont('io.a', { familyName: `Family_${index}`, filePath: `/f/${index}`, sourceName: `${index}` });
}
assert.deepEqual([JSON.parse(files.get('io.a')).fonts.length, fontOf()[0][0]], [40, 'custom'], '选得再多，规则在用的那款不丢');
storage.set('readerCustomFontsRaw', '{坏的');
assert.deepEqual([Styles.installedFonts().length, fontOf()[0][0]], [0, 'global']);

// 阅读页：没另选字体的跟随正文字体，正文字体或字体列表变了会重取
const readerSource = readEtsModule('pages/ReadBook.ets');
assert.match(readerSource, /if \(rule\.fontMode !== 'global'\) continue;\s+rule\.fontMode = this\.readerBodyFontMode;/);
assert.match(readerSource, /@StorageProp\('readerCustomFontsRaw'\) @Watch\('onPluginStyleRulesChanged'\)/);

for (let index = 0; index < 101; index++) await Styles.set('io.a', `many://${index}`, [{ ...shared[0], id: `m${index}` }]);
assert.deepEqual([ids(makeBook('many://0')), ids(makeBook('many://100'))], [['system'], ['m100']], '只记最近一百本');
await Styles.clear('io.a');
assert.deepEqual([files.size, ids(one).length], [0, 0]);

console.log('plugin style rules check passed');
