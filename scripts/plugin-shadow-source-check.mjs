// 插件书源同步：重启、更新插件时不改回用户自己改的分组和单独的禁用；跟着插件停用的，插件启用时一起打开。
// node --experimental-strip-types scripts/plugin-shadow-source-check.mjs
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { stripTypeScriptTypes } from 'node:module';
import { readEtsModule } from './lib/ets-module-staging.mjs';

const host = readEtsModule('core/plugin/AppPluginHost.ets').replace(/\r\n/g, '\n');
const start = host.indexOf('  async syncShadowBookSource(');
const mark = host.match(/  private static readonly SHADOW_OFF_MARK: string = [^\n]+/)[0];
const rows = new Map();
let writes = 0;
const context = vm.createContext({
  Set, Date, Boolean,
  BookSource: class {},
  ExploreResultCache: { invalidateSources: async () => {} },
  parsePluginShadowSourceUrl: url => ({ pluginId: url.split('/')[2] }),
  getManifestShadowSourceEntries: manifest => manifest.sources.map(contribution => ({ contribution,
    shadowUrl: `plugin://${manifest.id}/${contribution.id}` })),
  AppDatabase: { getInstance: () => ({
    initWithContext: async () => {},
    getBookSource: async url => rows.has(url) ? { ...rows.get(url) } : null,
    insertBookSource: async source => { writes++; rows.set(source.bookSourceUrl, { ...source }); },
    deleteBookSource: async url => rows.delete(url),
    getBookSourceUrlsWithPrefix: async prefix => [...rows.keys()].filter(url => url.startsWith(prefix))
  }) }
});
const Host = vm.runInContext(stripTypeScriptTypes(`class AppPluginHost {\n${mark}\n  context = {};
  static shadowBookSourceUrl(id) { return \`plugin://\${id}\`; }\n${host.slice(start, host.indexOf('\n  }', start) + 4)}\n}\nAppPluginHost`,
{ mode: 'strip' }), context);
const app = new Host();
const manifest = (version, extra = {}) => ({ id: 'com.demo', name: '示例', runtime: 'js', version, description: '说明 ] 带括号',
  sources: ['a', 'b'].map(id => ({ id, name: id, group: '社区插件', hasExplore: true, handlers: { explore: 'explore' }, ...extra })) });
const row = id => rows.get(`plugin://com.demo/${id}`);
const enabled = () => ['a', 'b'].map(id => row(id).enabled);

// 第一次安装按清单来；没变化时不写库。
assert.equal(await app.syncShadowBookSource(manifest('1.0'), true), true);
assert.deepEqual([row('a').bookSourceGroup, ...enabled()], ['社区插件', true, true]);
writes = 0;
assert.equal(await app.syncShadowBookSource(manifest('1.0'), true), false);
assert.equal(writes, 0);

// 用户合并分组、单独禁用一个：重启和更新插件后都还在。
row('a').bookSourceGroup = '合并后';
row('b').bookSourceGroup = '';
row('b').enabled = false;
assert.equal(await app.syncShadowBookSource(manifest('1.0'), true), false);
assert.equal(await app.syncShadowBookSource(manifest('1.1'), true), true);
assert.deepEqual([row('a').bookSourceGroup, row('b').bookSourceGroup, ...enabled()], ['合并后', '', true, false]);
assert.match(row('a').bookSourceComment, /^\[JS 插件 v1\.1\] 说明/);

// 插件停用再启用：全部关、全部开；停用期间更新、恢复备份（只剩启用状态变了）也一样。
await app.syncShadowBookSource(manifest('1.1'), false);
assert.deepEqual(enabled(), [false, false]);
assert.match(row('a').bookSourceComment, /已停用\]/);
await app.syncShadowBookSource(manifest('1.2'), false);
await app.syncShadowBookSource(manifest('1.3'), true);
assert.deepEqual([row('a').bookSourceGroup, ...enabled()], ['合并后', true, true]);
assert.doesNotMatch(row('a').bookSourceComment, /已停用/);

// 清单里去掉的内容源照旧清掉。
const single = manifest('1.4');
single.sources.pop();
await app.syncShadowBookSource(single, true);
assert.deepEqual([...rows.keys()], ['plugin://com.demo/a']);

console.log('plugin-shadow-source-check passed');
