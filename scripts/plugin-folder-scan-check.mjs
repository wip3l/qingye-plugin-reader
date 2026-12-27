#!/usr/bin/env node
// 插件选文件夹（ui.pickFile 的 folder）：翻目录的次序、过滤、层数与数量大小的上限；复制到一半失败不留下残余。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { stripTypeScriptTypes } from 'node:module';
import { readEtsModule } from './lib/ets-module-staging.mjs';

const context = vm.createContext({ console });
vm.runInContext(stripTypeScriptTypes(`${readEtsModule('core/plugin/PluginFolderScan.ts').replace(/^export /gm, '')}
globalThis.api = { PluginFolderScan, PluginFolderStat };`, { mode: 'strip' }), context);
const { PluginFolderScan, PluginFolderStat } = context.api;
const plain = (value) => JSON.parse(JSON.stringify(value));

/** 根是 /r；树里数字是文件大小，对象是文件夹，null 是打不开的。 */
const reader = (tree, log = []) => {
  const at = (path) => path.split('/').slice(2).reduce((node, name) => node[name], tree);
  return {
    list: async (path) => { log.push(path); const node = at(path); if (!node) throw new Error('打不开'); return Object.keys(node).reverse(); },
    stat: async (path) => { const node = at(path); if (node === undefined) throw new Error('没有'); return { directory: typeof node !== 'number', size: Number(node) || 0 }; }
  };
};
const scan = async (tree, extra = {}, log) => {
  const out = await PluginFolderScan.run('/r', reader(tree, log), { extensions: ['mp3'], maxFiles: 500, maxBytes: 100, maxTotalBytes: 1000, ...extra });
  return { files: plain(out.files.map((file) => file.path)), skipped: plain(out.skipped.map((item) => `${item.path}:${item.reason}`)), truncated: out.truncated };
};

{
  // 数字按大小排，同级文件在前、子文件夹在后；隐藏的、别的类型的不算；扩展名不分大小写；文件夹名带扩展名也照样进去。
  const tree = ({ '10.mp3': 1, '2.mp3': 1, 'cover.jpg': 1, '.hidden.mp3': 1, '.git': { 'x.mp3': 1 }, 'B.MP3': 1, '专辑.mp3': { '1.mp3': 1, 'cd2': { '1.mp3': 1 } }, none: 1 });
  assert.deepEqual(await scan(tree), { files: ['2.mp3', '10.mp3', 'B.MP3', '专辑.mp3/1.mp3', '专辑.mp3/cd2/1.mp3'], skipped: [], truncated: false });
  assert.equal((await scan(tree, { extensions: [] })).files.length, 7, '不限类型时都要');
}
{
  // 单个太大、数量满、合计满的各记原因；合计满了之后放得下的小文件仍然收。
  assert.deepEqual(await scan({ 'a.mp3': 101, 'b.mp3': 60, 'c.mp3': 60, 'd.mp3': 40, 'e.mp3': 1, 'f.txt': 999 }, { maxTotalBytes: 100, maxFiles: 2 }),
    { files: ['b.mp3', 'd.mp3'], skipped: ['a.mp3:size', 'c.mp3:total', 'e.mp3:count'], truncated: false });
}
{
  // 最多五层；太多项、打不开的子文件夹：说一声没看全，别的照收。所选文件夹本身打不开才报错。
  const deep = { 'a.mp3': 1, x: { 'b.mp3': 1, x: { x: { x: { 'e.mp3': 1, x: { 'f.mp3': 1 } } } } } };
  assert.deepEqual(await scan(deep), { files: ['a.mp3', 'x/b.mp3', 'x/x/x/x/e.mp3'], skipped: [], truncated: true });
  assert.deepEqual(await scan({ 'a.mp3': 1, bad: null, ok: { 'b.mp3': 1 } }), { files: ['a.mp3', 'ok/b.mp3'], skipped: [], truncated: true });
  const many = Object.fromEntries(Array.from({ length: 5001 }, (_, i) => [`${i}.txt`, 1]));
  const log = [];
  assert.deepEqual(await scan({ ...many, z: { 'a.mp3': 1 } }, {}, log), { files: [], skipped: [], truncated: true });
  assert.equal(log.length, 1);
  await assert.rejects(PluginFolderScan.run('/r', { list: async () => { throw new Error('x'); }, stat: async () => new PluginFolderStat() }, {}));
}
{
  // 宿主：复制失败时把已复制的清掉、正式名一个也不动；取消返回 null。
  const source = fs.readFileSync(new URL('../entry/src/main/ets/core/plugin/AppPluginHost.ets', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
  const start = source.indexOf('  async pickImportFolder(');
  const body = source.slice(start, source.indexOf('\n  }\n', start) + 4);
  let uris = ['file://docs/x/%E6%AD%8C'];
  const removed = [];
  const renamed = [];
  const tree = { 'a.mp3': 1, 'b.mp3': 2 };
  const files = reader(tree);
  const selected = [];
  const host = vm.runInNewContext(stripTypeScriptTypes(`({${body}})`, { mode: 'strip' }), {
    console: { ...console, warn() {} }, Date, Error, PluginFolderScan, PluginFolderStat,
    AppPluginHost: { uiAbilityContext: {}, pickedDisplayName: (uri) => decodeURIComponent(uri.split('/').pop()) },
    picker: { DocumentSelectOptions: class {}, DocumentSelectMode: { FOLDER: 1 } },
    selectDocuments: async (_context, options) => { selected.push(plain(options)); return uris; },
    fileUri: { FileUri: class { constructor() { this.path = '/r'; } } },
    fs: { listFile: files.list, stat: async (path) => { const item = await files.stat(path); return { isDirectory: () => item.directory, size: item.size }; } }
  });
  let failAt = '';
  Object.assign(host, {
    readPickedFile: async (path, name, spec) => { if (path.endsWith(failAt || '?')) throw new Error('空间不足'); assert.match(spec.destAbsPath, /\.part$/); return { name, size: tree[name] }; },
    renamePath: async (from, to) => renamed.push([from.startsWith(to), to]), removePath: async (path) => { removed.push(path); }
  });
  const spec = { extensions: ['mp3'], maxFiles: 5, maxBytes: 100, maxTotalBytes: 100 };
  const run = () => host.pickImportFolder('p', spec, (index, name) => `/d/${index}-${name}`);
  assert.deepEqual(plain(await run()), { name: '歌', files: [{ name: 'a.mp3', path: 'a.mp3', size: 1 }, { name: 'b.mp3', path: 'b.mp3', size: 2 }],
    skipped: [], truncated: false });
  assert.deepEqual([selected[0], renamed.splice(0), removed.length], [{ selectMode: 1, maxSelectNumber: 1 }, [[true, '/d/0-a.mp3'], [true, '/d/1-b.mp3']], 0]);
  failAt = 'b.mp3';
  await assert.rejects(run(), /「b\.mp3」：空间不足/);
  assert.deepEqual([renamed.length, removed.length], [0, 2]);
  uris = [];
  assert.equal(await run(), null);
}
console.log('plugin folder scan: ok');
