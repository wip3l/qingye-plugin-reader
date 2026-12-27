#!/usr/bin/env node
// 插件面板：打开参数、阅读页弹层叠层与返回结果、顶部底色上报、前后台与网络事件、文件多选、验证窗口详情、触感。
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { stripTypeScriptTypes } from 'node:module';
import { readFileSync } from 'node:fs';
import { readEtsModule } from './lib/ets-module-staging.mjs';

const compile = (source) => stripTypeScriptTypes(source
  .replace(/^import\s+[\s\S]*?from\s+['"][^'"]+['"];?\r?\n/gm, '')
  .replace(/^export /gm, ''), { mode: 'strip' });
const plain = (value) => JSON.parse(JSON.stringify(value));
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const context = vm.createContext({ console, setTimeout, clearTimeout, $r: (name) => name, AppStorage: { get() {}, setOrCreate() {} } });
for (const name of ['Uint8Array', 'ArrayBuffer', 'Error']) context[name] = globalThis[name];
vm.runInContext(['spec/PluginManifest.ts', 'host/PluginHostPort.ts', 'host/PluginFileCache.ts', 'host/PluginNetSessions.ts',
  'host/PluginCapabilityGuard.ts', 'core/plugin/PluginPanelNav.ets', 'core/plugin/PluginPanelStack.ets']
  .map((file) => compile(readEtsModule(file))).join('\n') + `;globalThis.api = { validatePluginManifest, PluginHostDispatcher,
    normalizePanelOpenSpec, pickedFileSaveName, PluginPanelStack, PluginPanelPresence, PluginPanelNavController };`, context);
const { validatePluginManifest, PluginHostDispatcher, normalizePanelOpenSpec, pickedFileSaveName, PluginPanelStack,
  PluginPanelPresence, PluginPanelNavController } = context.api;

const manifestOf = (extra = {}) => validatePluginManifest({
  format: 'qyplugin', formatVersion: 1, id: 'io.test.panel', name: '面板', version: '1.0.0', runtime: 'js', main: 'index.js',
  permissions: ['network', 'storage', 'file.import', 'webview.verify', 'reader.content'], domains: ['a.example.com'],
  contributes: {
    homeTabs: [{ id: 'player', title: '播放', panel: 'assets/player.html', navigationStyle: 'custom', capsule: false }],
    interaction: { id: 'i', title: '段评', fetchHandler: 'f', panel: 'assets/c.html', ...extra }
  }
});
const manifest = manifestOf();

{
  // 打开参数：旧写法不变；外观字段校验；tabId 只认自己的页签；interaction 可声明 custom。
  const spec = (meta) => plain(normalizePanelOpenSpec(manifest, meta));
  assert.deepEqual(spec({ panel: 'assets/a.html', title: 'T', data: { a: 1 } }),
    { pluginId: 'io.test.panel', title: 'T', panelPath: 'assets/a.html', initialData: { a: 1 } });
  assert.deepEqual(spec({ panel: 'a.html', presentation: 'page', navigationStyle: 'custom', capsule: false, statusBar: 'light', backgroundStyle: 'transparent', replace: true }),
    { pluginId: 'io.test.panel', title: '面板', panelPath: 'a.html', presentation: 'page', navigationStyle: 'custom', capsule: false,
      statusBar: 'light', backgroundStyle: 'transparent', replace: true });
  assert.deepEqual([spec({ tabId: 'player' }).tabId, spec({ tabId: 'player' }).panelPath], ['player', 'assets/player.html']);
  for (const [meta, message] of [[{ tabId: 'x' }, /homeTabs/], [{ panel: 'a.html', navigationStyle: 'full' }, /navigationStyle/],
    [{ panel: 'a.html', capsule: false }, /custom/], [{ panel: '../a.html' }, /./], [{}, /./]]) {
    assert.throws(() => normalizePanelOpenSpec(manifest, meta), message);
  }
  assert.equal(manifestOf({ navigationStyle: 'custom', capsule: false }).contributes.interaction.capsule, false);
  assert.throws(() => manifestOf({ capsule: false }), /custom/);
}

{
  // 叠层：再开一个压在上面，超过三层丢最早的，replace 换掉最上层。
  const open = (layers, panel, extra = {}) => PluginPanelStack.open(layers, { pluginId: 'p', title: '', panelPath: panel, ...extra });
  let layers = open([], 'a');
  const first = layers[0];
  layers = open(layers, 'b', { navigationStyle: 'custom', capsule: false });
  assert.equal(layers[0], first, '下面那层还是原来的对象，网页不会重建');
  assert.deepEqual([layers[1].capsule, first.capsule], [false, true]);
  layers = open(layers, 'c', { replace: true });
  assert.equal(layers.map((item) => item.panelPath).join(''), 'ac');
  layers = open(open(layers, 'd'), 'e');
  assert.equal(layers.map((item) => item.panelPath).join(''), 'cde');
  assert.equal(new Set(layers.map((item) => item.id)).size, 3);
}

{
  // 上面的面板关掉：同一插件里下面那个收到结果；别的插件、被挤掉的旧层不通知；结果只交一次。
  const got = [];
  const enter = (pluginId, name) => {
    const nav = new PluginPanelNavController();
    nav.bind((kind, payload) => got.push([name, kind, plain(payload)]));
    PluginPanelPresence.enter(pluginId, nav);
    return nav;
  };
  const a = enter('p', 'a');
  const other = enter('q', 'other');
  const b = enter('p', 'b');
  const c = enter('p', 'c');
  PluginPanelPresence.leave(a);
  assert.deepEqual(got, []);
  PluginPanelPresence.setResult('p', { ok: 1 });
  PluginPanelPresence.leave(c);
  assert.deepEqual(got.splice(0), [['b', 'navResume', { result: { ok: 1 } }]]);
  const d = enter('p', 'd');
  PluginPanelPresence.leave(d);
  assert.deepEqual(got.splice(0), [['b', 'navResume', { result: null }]]);
  PluginPanelPresence.leave(b);
  PluginPanelPresence.leave(other);
  assert.deepEqual(got, []);
}

{
  const calls = [];
  let picks = [];
  const port = {
    isWebParseEnabled: () => true, isDarkMode: () => false, platformName: () => 'node',
    pickImportFile: async () => null,
    pickImportFiles: async (_id, spec, maxCount, maxTotal, destOf) => {
      calls.push({ spec: plain(spec), maxCount, maxTotal });
      return picks.map((file, index) => {
        if (destOf) calls.push(destOf(index, file.name));
        return destOf ? { name: file.name, size: file.size } : file;
      });
    },
    haptic: (strength) => calls.push(strength),
    networkState: () => ({ online: true, type: 'wifi', metered: false }),
    pluginCookieNames: () => ['sid'],
    openVerifyWeb: async () => '<html>',
    openVerifyWebDetail: async (_id, spec) => { calls.push(plain(spec)); return verified; },
    openLoginWeb: async () => ({ completed: true, finalUrl: '', cookies: { sid: '1', uid: '2' }, storage: {}, storageUrl: '' })
  };
  let verified = null;
  const dispatcher = new PluginHostDispatcher(port, () => {});
  const raw = (method, meta, options = { interactive: true }) =>
    dispatcher.dispatch(manifest, '/p', method, JSON.stringify(meta), undefined, options);
  const call = async (method, meta, options) => JSON.parse((await raw(method, meta, options)).metaJson);

  // 多选：内存里的合成一份，按 offset 切；存盘的给各自路径；上限报错。
  picks = [{ name: 'a.png', size: 2, bytes: new Uint8Array([1, 2]) }, { name: '空.png', size: 0, bytes: new Uint8Array(0) },
    { name: 'b.png', size: 1, bytes: new Uint8Array([9]) }];
  const many = await raw('ui.pickFile', { multiple: true, accept: ['.png'], source: 'image' });
  assert.deepEqual(JSON.parse(many.metaJson).files.map((f) => [f.name, f.offset, f.length]), [['a.png', 0, 2], ['空.png', 2, 0], ['b.png', 2, 1]]);
  assert.deepEqual([...many.bytes], [1, 2, 9]);
  assert.deepEqual([calls[0].maxCount, calls[0].spec.maxBytes], [20, 10 * 1024 * 1024]);
  calls.length = 0;
  const saved = await call('ui.pickFile', { multiple: true, saveTo: 'data/in/', maxCount: 50 });
  assert.deepEqual(saved.files.map((f) => f.dataPath), ['data/in/01-a.png', 'data/in/02-空.png', 'data/in/03-b.png']);
  assert.equal(calls[1], '/p/data/in/01-a.png');
  await assert.rejects(call('ui.pickFile', { multiple: true, saveTo: 'data/in' }), /目录/);
  await assert.rejects(call('ui.pickFile', { multiple: true, maxCount: 21 }), /1-20/);
  picks = [];
  assert.deepEqual((await call('ui.pickFile', { multiple: true })).files, []);
  // 选文件夹：参数不对或设备不支持在弹选择器之前就报错；取消为 null；跳过的只列前面一些。
  const folderSpec = { folder: true, accept: ['.mp3'], saveTo: 'data/music/' };
  await assert.rejects(call('ui.pickFile', folderSpec), /不支持选择文件夹/);
  assert.equal((await call('env.info', {})).capabilities.pickFolder, false);
  let folder = null;
  calls.length = 0;
  Object.assign(port, { canPickFolder: () => true, pickImportFolder: async (_id, spec, destOf) => {
    calls.push(plain(spec), folder && folder.files.map((file, index) => destOf(index, file.name)));
    return folder;
  } });
  assert.equal((await call('env.info', {})).capabilities.pickFolder, true);
  for (const [extra, error] of [[{ multiple: true }, /不能同时/], [{ saveTo: 'data/music' }, /目录/], [{ saveTo: undefined }, /目录/], [{ maxCount: 501 }, /1-500/],
    [{ maxCount: 0 }, /1-500/], [{ saveTo: '../x/' }, /./], [{ saveTo: 'main/' }, /./]]) {
    await assert.rejects(call('ui.pickFile', { ...folderSpec, ...extra }), error, JSON.stringify(extra));
  }
  await assert.rejects(call('ui.pickFile', folderSpec, { interactive: false }), /./, '后台不能弹');
  assert.equal(calls.length, 0);
  assert.equal(await call('ui.pickFile', folderSpec), null);
  assert.deepEqual(calls[0], { extensions: ['mp3'], maxFiles: 500, maxBytes: 64 * 1024 * 1024, maxTotalBytes: 1024 * 1024 * 1024 });
  folder = { name: '歌', files: [{ name: 'a.mp3', path: 'a.mp3', size: 1 }, { name: 'a.mp3', path: '子/a.mp3', size: 2 }],
    skipped: Array.from({ length: 300 }, (_, i) => ({ path: `${i}.mp3`, reason: 'count' })), truncated: true };
  const imported = await call('ui.pickFile', { ...folderSpec, maxCount: 2 });
  assert.deepEqual([imported.name, imported.files, imported.skipped.length, imported.skippedCount, imported.truncated],
    ['歌', [{ name: 'a.mp3', path: 'a.mp3', size: 1, dataPath: 'data/music/01-a.mp3' },
      { name: 'a.mp3', path: '子/a.mp3', size: 2, dataPath: 'data/music/02-a.mp3' }], 200, 300, true]);
  assert.equal(calls.at(-1)[1], '/p/data/music/02-a.mp3');
  assert.equal(pickedFileSaveName(0, '../../x/y:z.zip'), '01-_.._x_y_z.zip');
  assert.ok(pickedFileSaveName(120, `${'长'.repeat(200)}.epub`).endsWith('.epub'));

  // 验证窗口：旧写法仍是字符串；detail 只给点名的 Cookie 和全部名字；停在白名单外不给内容。
  assert.equal(await call('ui.verifyWeb', { url: 'https://a.example.com/' }), '<html>');
  calls.length = 0;
  verified = { completed: true, html: '<p>', finalUrl: 'https://a.example.com/ok', userAgent: 'UA', cookies: { cf_clearance: 'x', other: 'y' } };
  assert.deepEqual(await call('ui.verifyWeb', { url: 'https://a.example.com/', detail: true, cookieNames: ['cf_clearance'], waitForSelector: '#list' }),
    { completed: true, html: '<p>', userAgent: 'UA', cookies: { cf_clearance: 'x' }, cookieNamesSeen: ['cf_clearance', 'other'], finalUrl: 'https://a.example.com/ok' });
  assert.equal(calls[0].waitForSelector, '#list');
  verified = { ...verified, finalUrl: 'https://evil.example.org/' };
  const outside = await call('ui.verifyWeb', { url: 'https://a.example.com/', detail: true });
  assert.deepEqual([outside.html, outside.finalUrl, outside.cookies], ['', undefined, {}]);
  const login = await call('ui.loginWeb', { url: 'https://a.example.com/', cookieNames: ['sid'] });
  assert.deepEqual([login.cookies, login.cookieNamesSeen], [{ sid: '1' }, ['sid', 'uid']]);

  calls.length = 0;
  assert.deepEqual([await call('ui.haptic', {}), await call('ui.haptic', {}), await call('ui.haptic', {}, { interactive: false })], [true, false, false]);
  await wait(50);
  await call('ui.haptic', { strength: 'heavy' });
  assert.deepEqual(calls, ['light', 'heavy']);
  assert.equal((await call('env.network', {})).type, 'wifi');
  assert.deepEqual(await call('http.cookieNames', { url: 'https://a.example.com/' }), ['sid']);
  await assert.rejects(call('http.cookieNames', { url: 'https://evil.example.org/' }));
  const caps = (await call('env.info', {})).capabilities;
  for (const key of ['panelOpenOptions', 'pickFileMultiple', 'verifyWebDetail', 'httpCookieNames', 'networkState', 'haptic']) assert.equal(caps[key], true, key);
}

{
  // 面板预置脚本：底色上报、事件、关闭结果、多选切分、手势门禁。
  const source = readEtsModule('components/plugin/PluginSandboxWebView.ets');
  const from = source.indexOf('return `<meta http-equiv="Content-Security-Policy"');
  const template = source.slice(from + 7, source.indexOf('</script>`;', from) + 10);
  const scope = new Proxy({}, { has: (_t, key) => key !== 'JSON', get: (_t, key) => key === 'initJson' ? '{}' : key === 'navStyle' ? 'custom' :
    key === Symbol.unscopables ? undefined : /inset|height|safe/i.test(String(key)) ? 0 : false });
  const html = new Function('s', `with (s) { return ${template.replace(/this\./g, '')}; }`)(scope);
  const script = /<script>([\s\S]*?)<\/script>/.exec(html)[1];
  const on = {};
  const docOn = {};
  let observed = null;
  const element = (backgroundColor, parentElement = null) => ({ backgroundColor, parentElement });
  const root = Object.assign(element('rgba(0, 0, 0, 0)'), { setAttribute() {}, style: { setProperty() {} } });
  const body = element('rgb(244, 243, 238)', root);
  let topmost = element('rgba(0, 0, 0, 0)', body);
  const windowStub = { addEventListener: (type, fn) => { (on[type] ||= []).push(fn); }, history: {}, scrollY: 0, innerWidth: 400 };
  let clock = 1000;
  vm.runInContext(script, vm.createContext({
    window: windowStub, setTimeout, clearTimeout, atob, btoa, encodeURIComponent, ArrayBuffer, Uint8Array, Date: { now: () => clock },
    getComputedStyle: (node) => node, MutationObserver: class { constructor(fn) { observed = fn; } observe() {} },
    document: { documentElement: root, body, elementFromPoint: () => topmost, addEventListener: (type, fn) => { docOn[type] = fn; } }
  }));
  const sent = [];
  const answers = {};
  const port = { postMessage(data) {
    const message = JSON.parse(data);
    sent.push([message.method, message.payload]);
    const [value, bytes] = answers[message.method] || [true];
    port.onmessage({ data: JSON.stringify({ kind: 'rpcReply', id: message.id, ok: true, metaJson: JSON.stringify(value), bytesFollow: bytes ? bytes.byteLength : 0 }) });
    if (bytes) port.onmessage({ data: bytes.buffer });
  } };
  on.message[0]({ data: '__qingye_init_port__', ports: [port] });
  const colors = () => sent.splice(0).filter((item) => item[0] === 'ui.surfaceChanged').map((item) => item[1].color);
  docOn.DOMContentLoaded();
  await wait(90);
  assert.deepEqual(colors(), ['#f4f3ee']);
  topmost = element('rgb(1, 2, 3)', body);
  observed();
  await wait(90);
  assert.deepEqual(colors(), ['#010203']);
  windowStub.scrollY = 50;
  topmost = element('rgb(9, 9, 9)', body);
  observed();
  await wait(90);
  assert.deepEqual(colors(), ['#f4f3ee'], '滚动后只看 body');

  const { qingye } = windowStub;
  const events = [];
  const emit = (kind, payload) => port.onmessage({ data: JSON.stringify({ kind, payload }) });
  const off = qingye.lifecycle.onForeground((event) => events.push(['fg', event.backgroundMs]));
  qingye.lifecycle.onBackground(() => events.push(['bg']));
  qingye.lifecycle.onNetworkChange((state) => events.push(['net', state.type]));
  qingye.ui.onResume((result) => events.push(['resume', result]));
  assert.ok(sent.some((item) => item[0] === 'ui.watchNetwork'));
  emit('appBackground', null);
  emit('appForeground', { backgroundMs: 7 });
  emit('networkChange', { type: 'cellular' });
  emit('navResume', { result: { a: 1 } });
  off();
  emit('appForeground', { backgroundMs: 8 });
  assert.deepEqual(plain(events), [['bg'], ['fg', 7], ['net', 'cellular'], ['resume', { a: 1 }]]);
  sent.length = 0;
  await qingye.close({ done: true });
  assert.deepEqual(plain(sent.at(-1)), ['ui.closePanel', { result: { done: true } }]);

  await assert.rejects(qingye.ui.verifyWeb({ url: 'x' }), /用户点击/);
  await assert.rejects(qingye.invoke('ui.verifyWeb', {}), /用户点击/);
  const tap = () => { clock += 5000; for (const fn of on.click) fn({ isTrusted: true }); };
  tap();
  await qingye.ui.verifyWeb({ url: 'x' });
  assert.equal(sent.at(-1)[1].detail, true);
  answers['ui.pickFile'] = [{ files: [{ name: 'a', size: 2, offset: 0, length: 2 }, { name: 'b', size: 1, offset: 2, length: 1 }] }, new Uint8Array([5, 6, 7])];
  tap();
  const files = await qingye.ui.pickFile({ multiple: true });
  assert.deepEqual(plain(files.map((f) => [f.name, [...f.bytes]])), [['a', [5, 6]], ['b', [7]]]);
  answers['ui.pickFile'] = [{ name: '歌', files: [], skipped: [], skippedCount: 0, truncated: false }];
  tap();
  assert.equal('bytes' in await qingye.ui.pickFile({ folder: true, saveTo: 'data/m/' }), false);
}

{
  // 后台脚本的多选切分。
  const cpp = readFileSync(new URL('../pluginengine/src/main/cpp/qjs_guest.cpp', import.meta.url), 'utf8');
  const prelude = /R"JS\(([\s\S]*?)\)JS"/.exec(cpp)[1];
  const guest = vm.createContext({ console, Uint8Array, ArrayBuffer });
  let answer = null;
  guest.__host = () => answer;
  vm.runInContext(prelude.replace(/const rawHost = [^;]+;/, 'const rawHost = globalThis.__host;'), guest);
  answer = { meta: JSON.stringify({ files: [{ name: 'a', size: 1, offset: 0, length: 1 }, { name: 'b', size: 2, offset: 1, length: 2 }] }), bytes: new Uint8Array([1, 2, 3]) };
  assert.deepEqual(plain(guest.qingye.ui.pickFile({ multiple: true }).map((f) => [f.name, [...f.bytes]])), [['a', [1]], ['b', [2, 3]]]);
  answer = { meta: 'null' };
  assert.equal(guest.qingye.ui.pickFile(), null);
}

console.log('plugin panel check passed');
