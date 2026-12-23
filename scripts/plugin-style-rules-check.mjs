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
Object.assign(sandbox, {
  styleFake: {
    preferences: { getPreferencesSync: () => ({
      getSync: (key, fallback) => files.get(key) ?? fallback, putSync: (key, value) => files.set(key, value),
      hasSync: (key) => files.has(key), deleteSync: (key) => files.delete(key), flush: async () => {}
    }) },
    AppStorage: { get: () => revisions.length, setOrCreate: (_key, value) => revisions.push(value) },
    PluginRegistry: { getInstance: () => ({ listEnabled: () => enabled }) }
  }
});
vm.runInContext(`{
  const { preferences, AppStorage, PluginRegistry } = styleFake;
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

for (let index = 0; index < 101; index++) await Styles.set('io.a', `many://${index}`, [{ ...shared[0], id: `m${index}` }]);
assert.deepEqual([ids(makeBook('many://0')), ids(makeBook('many://100'))], [['system'], ['m100']], '只记最近一百本');
await Styles.clear('io.a');
assert.deepEqual([files.size, ids(one).length], [0, 0]);

console.log('plugin style rules check passed');
