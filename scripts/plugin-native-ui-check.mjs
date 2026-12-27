#!/usr/bin/env node
// 插件的原生设置页（分组、依赖显隐、动作确认、状态行）、书籍详情页信息卡、阅读菜单精简后各项还找得到（GitHub issue #6）。
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { stripTypeScriptTypes } from 'node:module';
import { readEtsModule } from './lib/ets-module-staging.mjs';

const root = path.resolve(import.meta.dirname, '..');
const strip = (source) => stripTypeScriptTypes(source, { mode: 'transform' });
const compile = (source) => strip(source
  .replace(/^import\s+[\s\S]*?from\s+['"][^'"]+['"];?\r?\n/gm, '')
  .replace(/^export \* .*$/gm, '').replace(/^export /gm, ''));
const plain = (value) => JSON.parse(JSON.stringify(value));

let plugin = null;
let calls = [];
let answer = async () => null;
const registry = {
  getPlugin: (id) => plugin && id === plugin.manifest.id ? plugin : null,
  invokePlugin: async (id, handler, payload, options) => {
    calls.push({ id, handler, payload: plain(payload), options });
    return { data: await answer(payload) };
  }
};
const context = vm.createContext({ console, PluginRegistry: { getInstance: () => registry },
  PluginEngineHost: { port: () => ({}) } });
vm.runInContext([
  compile(readEtsModule('spec/PluginManifest.ts')),
  compile(readEtsModule('host/PluginHostPort.ts')).replace(/\bclass PluginEngineHost\b/, 'class UnusedPluginEngineHost'),
  compile(readEtsModule('core/plugin/PluginThoughtSheet.ts')),
  compile(readEtsModule('core/plugin/PluginSettingsStatus.ts')),
  compile(readEtsModule('core/plugin/PluginBookCard.ts')),
  'globalThis.api = { validatePluginManifest, visiblePluginSettings, normalizePluginSettings, PluginSettingsStatus, PluginBookCard };'
].join('\n'), context);
const { validatePluginManifest, visiblePluginSettings, normalizePluginSettings, PluginSettingsStatus, PluginBookCard } = context.api;

const base = (extra = {}) => ({ format: 'qyplugin', formatVersion: 1, id: 'io.test.native', name: '测试', version: '1.0.0',
  runtime: 'js', main: 'main.js', permissions: ['bookshelf.read', 'network'], domains: ['img.test.com'],
  contributes: { bookCards: [{ id: 'info', title: '资料', handler: 'card' }] }, ...extra });

// 清单与 CLI 对同一份清单的判断要一致。
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qy-native-ui-'));
fs.writeFileSync(path.join(dir, 'main.js'), 'export function card() {}\n');
const cliAccepts = (manifest) => {
  fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify(manifest));
  try {
    execFileSync(process.execPath, [path.join(root, 'tools/plugin-sdk/cli/qyplugin.mjs'), 'validate', dir], { stdio: 'pipe' });
    return true;
  } catch (error) {
    if (error.status === null) throw error;
    return false;
  }
};
const accepts = (manifest, name) => {
  assert.doesNotThrow(() => validatePluginManifest(manifest), name);
  assert.equal(cliAccepts(manifest), true, `CLI：${name}`);
};
const rejects = (manifest, pattern, name) => {
  assert.throws(() => validatePluginManifest(manifest), pattern, name);
  assert.equal(cliAccepts(manifest), false, `CLI：${name}`);
};
const toggle = (key, extra = {}) => ({ key, label: key, type: 'boolean', ...extra });
const mode = { key: 'mode', label: '方式', type: 'select', default: 'auto', options: [{ label: '自动', value: 'auto' }, { label: '自选', value: 'custom' }] };

try {
  {
    const settings = [
      toggle('on', { default: true, group: '全局' }),
      toggle('hot', { group: '全局', dependsOn: 'on' }),
      mode,
      { key: 'sites', label: '来源', type: 'multiselect', group: '来源', default: ['a'], dependsOn: { key: 'mode', values: ['custom'] },
        options: [{ label: 'A', value: 'a' }, { label: 'B', value: 'b' }] },
      { key: 'only', label: '只对 B', type: 'text', group: '来源', dependsOn: { key: 'sites', values: ['b'] } }
    ];
    const input = base({ settings });
    accepts(input, '合法的分组与依赖');
    const manifest = validatePluginManifest(input);
    const shown = (values) => plain(visiblePluginSettings(manifest.settings, { ...normalizePluginSettings(manifest, null), ...values })
      .map((row) => `${row.title ? `[${row.title}]` : ''}${row.field.key}`));
    assert.deepEqual(shown({}), ['[全局]on', 'hot', 'mode']);
    assert.deepEqual(shown({ on: false }), ['[全局]on', 'mode'], '总开关关掉，子项收起');
    assert.deepEqual(shown({ mode: 'custom' }), ['[全局]on', 'hot', 'mode', '[来源]sites']);
    assert.deepEqual(shown({ mode: 'custom', sites: ['a', 'b'] }), ['[全局]on', 'hot', 'mode', '[来源]sites', 'only']);
    assert.deepEqual(shown({ mode: 'auto', sites: ['b'] }), ['[全局]on', 'hot', 'mode'], '上一级收起时跟着收起');
    // 组首那一项收起时，标题跟到这一组第一个显示的项上。
    const tail = validatePluginManifest(base({ settings: [toggle('on'), toggle('x', { group: '高级', dependsOn: 'on' }), toggle('y', { group: '高级' })] }));
    assert.deepEqual(plain(visiblePluginSettings(tail.settings, { on: false }).map((row) => [row.field.key, row.title])), [['on', ''], ['y', '高级']]);
    // 旧插件一个新字段也没写：全部照原样显示，没有标题。
    const old = validatePluginManifest(base({ settings: [toggle('a'), toggle('b')] }));
    assert.deepEqual(plain(visiblePluginSettings(old.settings, {}).map((row) => row.title)), ['', '']);

    rejects(base({ settings: [toggle('a', { dependsOn: 'none' })] }), /不存在/, '指向不存在的项');
    rejects(base({ settings: [toggle('a', { dependsOn: 'a' })] }), /绕成了圈/, '依赖自己');
    rejects(base({ settings: [toggle('a', { dependsOn: 'b' }), toggle('b', { dependsOn: 'a' })] }), /绕成了圈/, '互相依赖');
    rejects(base({ settings: [mode, toggle('a', { dependsOn: 'mode' })] }), /必须是 boolean/, '单选没写 values');
    rejects(base({ settings: [mode, toggle('a', { dependsOn: { key: 'mode', values: ['x'] } })] }), /不是 mode 的选项/, '不是选项');
    rejects(base({ settings: [mode, toggle('a', { dependsOn: { key: 'mode', values: [] } })] }), /非空/, '空的 values');
    rejects(base({ settings: [toggle('a', { dependsOn: 3 })] }), /dependsOn 必须是/, '类型不对');
  }
  {
    const manifest = validatePluginManifest(base({ settingsStatusHandler: 'status', actions: [
      { id: 'a', label: '测试', handler: 'x' }, { id: 'b', label: '退出', handler: 'y', danger: true, confirm: '会删除', description: '说明' }] }));
    assert.deepEqual(plain(manifest.actions), [{ id: 'a', label: '测试', handler: 'x' },
      { id: 'b', label: '退出', handler: 'y', description: '说明', danger: true, confirm: '会删除' }]);
    assert.equal(manifest.settingsStatusHandler, 'status');
    const html = base({ runtime: 'html', main: undefined, permissions: [], contributes: { tools: [{ id: 't', title: 'T', panel: 'main.js' }] } });
    accepts(html, 'html 插件');
    rejects({ ...html, settingsStatusHandler: 'status' }, /settingsStatusHandler/, 'html 没有后台函数');

    plugin = { manifest };
    calls = [];
    answer = async () => ({ lines: [{ label: '来源', value: 4 }, { label: '账号', value: ' 已\n登录 ', tone: 'ok' }, { label: '空', value: '' }, null,
      ...Array.from({ length: 9 }, (_, i) => ({ label: `L${i}`, value: 'v', tone: 'x' }))],
      actions: { b: { visible: false }, a: { enabled: false, description: '刚刚通过' }, c: null } });
    const status = await PluginSettingsStatus.load(manifest, 'open');
    assert.deepEqual([calls[0].handler, calls[0].payload, calls[0].options.interactive], ['status', { reason: 'open' }, false]);
    assert.deepEqual(plain(status.lines.slice(0, 3)), [{ label: '来源', value: '4', tone: 'normal' },
      { label: '账号', value: '已 登录', tone: 'ok' }, { label: 'L0', value: 'v', tone: 'normal' }]);
    assert.equal(status.lines.length, 6);
    assert.deepEqual(plain([status.action('a'), status.action('b').visible, status.action('zz')]),
      [{ description: '刚刚通过', enabled: false, visible: true }, false, { description: '', enabled: true, visible: true }]);
    for (const raw of [null, 'x', [1], undefined]) assert.equal(PluginSettingsStatus.parse(raw), null);
    calls = [];
    assert.equal(await PluginSettingsStatus.load(validatePluginManifest(base()), 'open'), null);
    assert.equal(calls.length, 0, '没声明就不调用');
  }
  {
    accepts(base(), '合法的信息卡');
    const cards = (list, extra = {}) => base({ contributes: { bookCards: list }, ...extra });
    const card = { id: 'a', title: '甲', handler: 'h' };
    rejects(cards([card], { permissions: [], domains: [] }), /bookshelf\.read/, '缺权限');
    rejects(cards([card, card]), /重复/, '标识重复');
    rejects(cards([{ id: 'a', title: '甲' }]), /id、title 与 handler/, '缺 handler');
    rejects(cards([1, 2, 3, 4].map((id) => ({ ...card, id: `c${id}` }))), /最多 3 项/, '太多');
    rejects(cards({ a: card }), /必须是数组/, '不是数组');
    rejects(base({ runtime: 'html', contributes: { bookCards: [card] } }), /bookCards/, 'html 不能声明');
  }

  const book = { bookUrl: 'u', bookName: '书', author: '者', sourceUrl: 's', sourceName: '源', inShelf: true };
  const open = (permissions = ['bookshelf.read', 'network']) => {
    plugin = { manifest: validatePluginManifest(base({ permissions, domains: permissions.includes('network') ? ['img.test.com'] : [] })) };
    calls = [];
    return new PluginBookCard({ plugin, contribution: plugin.manifest.contributes.bookCards[0] }, book);
  };
  {
    // 整张卡：入参、各块的清洗、顺序、图片把关。
    const card = open();
    answer = async () => ({ title: 'T', badge: '连载中', image: 'https://img.test.com/a.jpg', state: { page: 1 }, hasMore: true, toast: '好了', blocks: [
      { type: 'metrics', items: [{ label: '评分', value: 8.7 }, { label: '空', value: '' }, { label: '在读', value: NaN }] },
      { type: 'fields', title: '资料', items: [{ label: 'ISBN', value: '978', copyable: true }] },
      { type: 'video', items: [1] }, { type: 'text', content: '  ' }, null,
      { type: 'text', content: '<b>原样</b>', collapsed: true },
      { type: 'tags', items: ['玄幻', '玄幻', '', 3, '升级'] },
      { type: 'list', items: [{ title: '甲', content: '好', image: 'https://evil.com/a.jpg' }, { meta: '只有时间' }, { content: '乙', image: 'data:image/png;base64,AA==' }] }],
      actions: [{ id: 'x', label: '换一批' }, { id: '', label: '坏' }, { id: 'y', label: '全部', style: 'primary' }] });
    assert.equal(await card.load(false), '好了');
    assert.deepEqual(calls[0].payload, { ...book, cardId: 'info', reason: 'open', state: null });
    assert.equal(calls[0].options.interactive, true);
    const { content } = card;
    assert.deepEqual(plain(content.blocks.map((block) => block.type)), ['metrics', 'fields', 'text', 'tags', 'list']);
    assert.deepEqual(plain(content.blocks[0].pairs), [{ label: '评分', value: '8.7', copyable: false }]);
    assert.equal(content.blocks[1].pairs[0].copyable, true);
    assert.deepEqual([content.blocks[2].content, content.blocks[2].collapsed], ['<b>原样</b>', true]);
    assert.deepEqual(plain(content.blocks[3].tags), ['玄幻', '3', '升级']);
    assert.deepEqual(plain(content.blocks[4].items.map((item) => [item.title, item.content, item.image])),
      [['甲', '好', ''], ['', '乙', 'data:image/png;base64,AA==']]);
    assert.deepEqual(plain(content.buttons), [{ id: 'x', label: '换一批', primary: false }, { id: 'y', label: '全部', primary: true }]);
    assert.deepEqual([content.title, content.badge, content.image, card.hasMore], ['T', '连载中', 'https://img.test.com/a.jpg', true]);

    // 续取：带上条数和 state，接在列表后面；说还有却没给就停。
    answer = async () => ({ items: [{ content: '丙' }], hasMore: true, state: { page: 2 } });
    assert.equal((await card.more()).length, 1);
    assert.deepEqual([calls[1].payload.reason, calls[1].payload.loaded, calls[1].payload.state], ['more', 2, { page: 1 }]);
    answer = async () => ({ items: [], hasMore: true });
    await card.more();
    assert.deepEqual([calls[2].payload.loaded, calls[2].payload.state, card.hasMore], [3, { page: 2 }, false]);

    // 按钮：只提示一句时内容不动，给了 blocks 才换。
    answer = async () => '已换源';
    assert.equal(await card.act('x'), '已换源');
    assert.equal(card.content, content);
    assert.deepEqual([calls[3].payload.reason, calls[3].payload.actionId], ['action', 'x']);
    answer = async () => null;
    assert.equal(await card.act('x'), '');
    assert.equal(card.content, content);
    answer = async () => ({ blocks: [{ type: 'text', content: '新' }] });
    assert.equal(await card.act('y'), '');
    assert.deepEqual([card.content.title, card.content.blocks.length, card.hasMore], ['资料', 1, false]);
  }
  {
    // 没有内容：一句话写在卡片中间，不再另外提示。
    for (const data of ['请先登录', { toast: '请先登录' }]) {
      const card = open();
      answer = async () => data;
      assert.equal(await card.load(false), '');
      assert.deepEqual([card.content.message, card.content.blocks.length, card.content.title], ['请先登录', 0, '资料']);
    }
    const card = open();
    answer = async () => null;
    await card.load(false);
    assert.equal(card.content.message, '');
    // 失败不留半张卡，可以重试；刷新失败时原来的内容还在。
    answer = async () => { throw new Error('断网'); };
    const failed = open();
    await assert.rejects(failed.load(false), /断网/);
    assert.equal(failed.content, null);
    answer = async () => ({ blocks: [{ type: 'text', content: '好' }] });
    await failed.load(false);
    const kept = failed.content;
    answer = async () => { throw new Error('断网'); };
    await assert.rejects(failed.load(true), /断网/);
    assert.equal(failed.content, kept);
  }
  {
    // 弹层让开又回来时，还在路上的那次请求接着用，不重复问。
    const card = open();
    let release;
    answer = () => new Promise((resolve) => { release = () => resolve({ blocks: [{ type: 'list', items: [{ content: '一' }] }], hasMore: true }); });
    const first = card.load(false);
    const second = card.load(false);
    assert.equal(first, second);
    await Promise.resolve();
    release();
    await first;
    assert.equal(calls.length, 1);
    // 续取的时候整张卡被换掉了，旧的那一批不算。
    const slow = card.more();
    const releaseMore = release;
    answer = async () => ({ blocks: [{ type: 'list', items: [{ content: '新' }] }] });
    await card.act('shuffle');
    releaseMore();
    assert.equal((await slow).length, 0);
    assert.deepEqual(plain(card.content.blocks[0].items.map((item) => item.content)), ['新']);
    // 没有联网权限的插件，只认内联图片。
    const offline = open(['bookshelf.read']);
    answer = async () => ({ image: 'https://img.test.com/a.jpg', blocks: [{ type: 'text', content: 'x' }] });
    await offline.load(false);
    assert.equal(offline.content.image, '');
  }
} finally {
  fs.rmSync(dir, { recursive: true, force: true });
}

{
  const read = (file) => fs.readFileSync(path.join(root, 'entry/src/main/ets', file), 'utf8').replace(/\r\n/g, '\n');
  const method = (source, name) => {
    const found = source.match(new RegExp(`\\n  (?:private )?(?:async )?${name}\\([^\\n]*\\{\\n[\\s\\S]*?\\n  \\}`));
    assert.ok(found, `找不到 ${name}`);
    return found[0];
  };
  // 从菜单移走的每一项，在设置面板里都还有入口；漫画模式打不开阅读设置，由“阅读方式”给。
  const reader = read('pages/ReadBook.ets');
  const menu = method(reader, 'readerActionMenu');
  for (const gone of ["'阅读设置'", "'布局元素设置'", "'替换净化配置'"]) assert.ok(!menu.includes(gone), `菜单里还有 ${gone}`);
  for (const kept of ["'登录'", "'重试'", "'缓存'", "'正文查找'", "'本书插件'", '添加书签', '开始朗读']) assert.ok(menu.includes(kept), `菜单里少了 ${kept}`);
  assert.match(menu, /if \(this\.isTtsSpeaking && !this\.isReaderComicModeActive\(\)\) \{\s*this\.readerActionMenuItem\(\s*\$r\([^)]*\),\s*'朗读设置'/);
  assert.match(menu, /if \(this\.readerComicSwitchUseful\(\)\) \{\s*this\.readerActionMenuItem\([\s\S]{0,200}'切换为普通阅读' : '切换为漫画阅读'/);
  const control = method(reader, 'readerControlSettingsPage');
  assert.match(control, /openLayoutElementSettings\(\)/);
  assert.match(control, /openTtsSettingsPanel\(\)/);
  const contentPage = method(reader, 'readerContentSettingsPage');
  assert.match(contentPage, /toggleReaderComicReadingMode\(\)/);
  assert.match(contentPage, /readerReplaceRulesEntryItem\(\)/);
  assert.match(method(reader, 'readerReplaceRulesEntryItem'), /prepareReaderReplaceRulesContext\(\);[\s\S]*previewCurrentChapter: 'true'/);
  const comicPanel = method(reader, 'readerComicModeSettingsPanel');
  assert.match(comicPanel, /onConfigureLayoutElements: \(\): void => this\.openLayoutElementSettings\(\)/);
  assert.match(comicPanel, /onConfigureReplaceRules: \(\): void => this\.openCurrentReaderReplaceRules\(\)/);

  const pageOf = (source, names, globals) => vm.runInNewContext(
    `${strip(`class Page {${names.map((name) => method(source, name)).join('\n')}\n}`)}; Page`, globals);

  // 单项恢复默认：改过才出现，点了只动这一项；开关和密钥不给入口。
  const settingsPage = read('pages/PluginSettings.ets');
  assert.match(method(settingsPage, 'settingFieldRow'), /if \(this\.canResetField\(field\)\) \{\s*Text\('恢复默认'\)[\s\S]{0,300}onClick\(\(\) => this\.resetField\(field\)\)/);
  assert.match(method(settingsPage, 'loadData'), /this\.defaultValues = normalizePluginSettings\(rec\.manifest, null\);/);
  const options = ['a', 'b', 'c'].map((value) => ({ label: value, value }));
  const fields = [{ key: 'on', type: 'boolean', default: true }, { key: 'token', type: 'secret' }, { key: 'name', type: 'text', default: '甲' },
    { key: 'size', type: 'slider', min: 0, max: 10, step: 2, default: 4 }, { key: 'mode', type: 'select', options, default: 'b' },
    { key: 'tags', type: 'multiselect', options }, { key: 'order', type: 'sortable', options, default: ['c'], toggleable: false }]
    .map((field) => ({ label: field.key, ...field }));
  const Settings = pageOf(settingsPage, ['canResetField', 'resetField', 'updateFormValue'], {});
  const defaults = normalizePluginSettings({ settings: fields }, null);
  const form = Object.assign(new Settings(), { defaultValues: defaults, formValues: normalizePluginSettings({ settings: fields }, null), formRevision: 0 });
  const resettable = () => fields.filter((field) => form.canResetField(field)).map((field) => field.key);
  assert.deepEqual(resettable(), [], '没改过的都不出现');
  Object.assign(form.formValues, { on: false, name: '乙', size: 6, mode: 'a', tags: ['a'], order: ['a', 'c', 'b'] });
  assert.deepEqual(resettable(), ['name', 'size', 'mode', 'tags', 'order']);
  form.resetField(fields[6]);
  assert.deepEqual(plain(form.formValues.order), ['c', 'a', 'b']);
  assert.deepEqual(resettable(), ['name', 'size', 'mode', 'tags'], '只动这一项');
  form.formValues.order.push('x');
  assert.deepEqual(plain(defaults.order), ['c', 'a', 'b'], '表单改动不会碰到默认值');

  // “切换为漫画阅读”：正在用漫画、这一章有图片、书源像漫画，三者占一就列。
  const Reader = pageOf(reader, ['readerComicSwitchUseful'], { ReaderImageMarker: { PREFIX: '[[IMG:' } });
  const useful = (comic, content, source) => Object.assign(new Reader(), { content, isReaderComicModeActive: () => comic,
    readerSourceIndicatesComic: () => source }).readerComicSwitchUseful();
  assert.deepEqual([useful(false, '纯文字', false), useful(true, '', false), useful(false, 'a[[IMG:x]]', false), useful(false, '', true)],
    [false, true, true, true]);

  // 信息卡弹层浮在所有页面之上：被新页面盖住时先收起，回来再开；只是切到后台不动，读者自己关掉的不会再冒出来。
  const detail = read('pages/SearchBookDetail.ets');
  let depth = 2;
  const Detail = pageOf(detail, ['onPageShow', 'onPageHide'], { KnockShare: { attachBook() {}, detach() {} },
    router: { getLength: () => String(depth) }, getContext: () => null });
  const page = Object.assign(new Detail(), { showPluginCard: true, pluginCardCovered: false, pluginCardRouteDepth: 2, bookUrl: '', intro: 'x',
    startHoldingHandTracking() {}, stopHoldingHandTracking() {}, syncBars() {}, checkShelf: async () => {}, refreshChapterCount() {},
    loadBookMark() {}, loadReadStats() {}, shouldPromptAddToShelfOnBack: () => false });
  page.onPageHide();
  assert.equal(page.showPluginCard, true, '切到后台');
  page.onPageShow();
  depth = 3;
  page.onPageHide();
  assert.equal(page.showPluginCard, false, '被新页面盖住');
  depth = 2;
  page.onPageShow();
  assert.equal(page.showPluginCard, true, '返回后重新打开');
  page.showPluginCard = false;
  depth = 3;
  page.onPageHide();
  page.onPageShow();
  assert.equal(page.showPluginCard, false);
}
console.log('plugin native ui checks passed');
