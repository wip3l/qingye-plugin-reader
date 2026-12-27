// 书源分组合并：名字相近的判断、默认名字、合并后的顺序、存储与撤销、换源范围，以及分组管理里多选的状态流转。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { stripTypeScriptTypes } from 'node:module';

const read = path => fs.readFileSync(new URL(`../entry/src/main/ets/${path}`, import.meta.url), 'utf8');
const compile = code => stripTypeScriptTypes(code, { mode: 'strip' });
const plain = value => JSON.parse(JSON.stringify(value));
const bare = path => read(path).replace(/^import [\s\S]*?;\r?\n/gm, '').replace(/^export class/gm, 'class');

const stores = new Map();
const appValues = new Map();
const context = vm.createContext({
  console,
  AppStorage: { get: key => appValues.get(key), setOrCreate: (key, value) => appValues.set(key, value) },
  preferences: { getPreferences: async (_context, name) => {
    if (!stores.has(name)) stores.set(name, new Map());
    const values = stores.get(name);
    return {
      get: async (key, fallback) => values.get(key) ?? fallback,
      put: async (key, value) => { values.set(key, value); },
      flush: async () => {}
    };
  } }
});
const settingsCode = bare('utils/SearchExploreSettingsStore.ets');
vm.runInContext(compile(`${bare('utils/SourceGroupName.ts')}\n${bare('utils/SourceGroupMerge.ts')}\n${settingsCode}\n` +
  `${bare('utils/BookSourceGroupStore.ets')}\nObject.assign(globalThis, { SourceGroupName, SourceGroupMerge, ` +
  'SearchExploreSettingsStore, ChangeSourceScope, BookSourceGroupStore, BookSourceGroupSnapshot });'), context);
const { SourceGroupMerge, SearchExploreSettingsStore: settings, BookSourceGroupStore: store } = context;

// 名字相近：符号、表情、全角、大小写、结尾的“书源/源/分组”都不算差别；标签用书源最多的那个名字。
const names = ['小说', '📖 小说', '漫画', '【小说】', '有声', '🎨漫画', '听书', '小说书源', 'VIP', 'ｖｉｐ', '起', '起源', '🔥', '⭐'];
const counts = { '小说': 5, '📖 小说': 23, '漫画': 18, '🎨漫画': 7 };
assert.deepEqual(plain(SourceGroupMerge.similar(names, counts)), [
  { label: '小说', groups: ['小说', '📖 小说', '【小说】', '小说书源'] },
  { label: '漫画', groups: ['漫画', '🎨漫画'] },
  { label: 'VIP', groups: ['VIP', 'ｖｉｐ'] }
]);
assert.equal(SourceGroupMerge.similar(['小說', '小说'], {}).length, 0);
assert.deepEqual(plain(SourceGroupMerge.similar(['小說', '小说'], {}, text => text.replace('說', '说'))[0].groups), ['小說', '小说']);
assert.equal(SourceGroupMerge.defaultName(['小说', '📖 小说'], counts), '📖 小说');
assert.equal(SourceGroupMerge.defaultName(['甲', '乙'], {}), '甲');

// 合并后排在参与者里最靠前的位置；写成新名字、写成另一个已有分组都一样。
const order = ['玄幻', '小说', '漫画', '【小说】', '影视'];
assert.deepEqual(plain(SourceGroupMerge.mergedOrder(order, ['小说', '【小说】'], '【小说】')), ['玄幻', '【小说】', '漫画', '影视']);
assert.deepEqual(plain(SourceGroupMerge.mergedOrder(order, ['漫画', '【小说】'], '综合')), ['玄幻', '小说', '综合', '影视']);
assert.deepEqual(plain(SourceGroupMerge.mergedOrder(order, ['漫画', '【小说】'], '玄幻')), ['玄幻', '小说', '影视']);

// 存储：合并、换源范围去重、撤销原样写回；手动建的空分组并进来后，合并结果没有书源也保留。
const prefs = () => stores.get('book_source_groups');
await store.load({}, ['小说', '漫画', '【小说】']);
let groups = await store.add({}, '手动空分组', await store.loadOrder({}));
const scope = new context.ChangeSourceScope();
scope.mode = settings.CHANGE_SOURCE_SCOPE_GROUP;
scope.groups = ['【小说】', '漫画', '小说'];
await settings.saveChangeSourceScope({}, scope);
const snapshot = await store.snapshot({}, groups);
const savedScope = await settings.loadChangeSourceScope({});
const before = plain([...prefs()]);
groups = await store.merge({}, ['小说', '【小说】'], '小说', groups);
assert.deepEqual(plain(groups), ['小说', '漫画', '手动空分组']);
assert.deepEqual(plain((await settings.loadChangeSourceScope({})).groups), ['小说', '漫画']);
assert.deepEqual(JSON.parse(prefs().get('user_groups')), ['手动空分组'], '书源自带的分组合并后不算手动建的');
assert.deepEqual(plain(await store.restore({}, snapshot)), ['小说', '漫画', '【小说】', '手动空分组']);
await settings.saveChangeSourceScope({}, savedScope);
assert.deepEqual(plain([...prefs()]), before);
assert.deepEqual(plain((await settings.loadChangeSourceScope({})).groups), ['【小说】', '漫画', '小说']);
groups = await store.merge({}, ['漫画', '手动空分组'], '漫画', snapshot.groups);
assert.deepEqual(JSON.parse(prefs().get('user_groups')), ['漫画']);
assert.deepEqual(plain(await store.load({}, ['小说', '【小说】'])), ['小说', '漫画', '【小说】']);
await store.restore({}, snapshot);
assert.deepEqual(plain(await store.removeAll({}, ['漫画', '手动空分组'], snapshot.groups)), ['小说', '【小说】']);

// 页面流程：用内存里的书源表代替数据库，跑真实的方法。
function method(code, name) {
  const match = new RegExp(`^  (?:private )?(?:async )?${name}\\(`, 'm').exec(code);
  assert(match, name);
  return code.slice(match.index, code.indexOf('\n  }', match.index) + 4);
}
const pageCode = read('pages/BookSource.ets');
const undoClass = pageCode.slice(pageCode.indexOf('class SourceGroupUndo {'), pageCode.indexOf('class BookSourceImportParseResult {'));
const rows = new Map();
let failWrite = false;
let confirmIndex = 1;
const toasts = [];
Object.assign(context, {
  AppDatabase: { getInstance: () => ({ updateBookSourceGroupMemberships: async changes => {
    if (failWrite) throw new Error('disk failure');
    changes.forEach((urls, group) => urls.forEach(url => rows.set(url, group)));
  } }) },
  HdsFeedback: { showToast: text => toasts.push(text) },
  ThemeRuntime: { dangerColor: () => '' },
  ThemedDialog: { showDialog: async () => ({ index: confirmIndex }) },
  MultiSelectBarAction: { of: (key, _label, _icon, enabled) => ({ key, enabled }) },
  ReadStatsFold: { load: async () => null },
  getContext: () => ({}),
  $r: name => name
});
const page = vm.runInContext(compile(`${undoClass}\nnew (class { ${['refreshSourceGroupCounts', 'sourceCountOfGroups',
  'enterSourceGroupSelection', 'exitSourceGroupSelection', 'toggleSourceGroupSelected', 'isSimilarSelected',
  'toggleSimilarSourceGroups', 'isAllSourceGroupsSelected', 'toggleAllSourceGroups', 'sourceGroupBatchActions',
  'onSourceGroupBatchAction', 'mergeSourceGroupHint', 'clearSourceGroupUndo', 'captureSourceGroupUndo',
  'moveSourceGroupMembers', 'mergeSourceGroups', 'deleteSelectedSourceGroups', 'undoSourceGroupChange',
  'reloadSourcesWithGroups', 'sourceGroupsFromSources'].map(name => method(pageCode, name)).join('\n')} })()`), context);
page.subTextColor = () => '';
page.getUIContext = () => ({});
page.openMergeSourceGroupDialog = () => { page.showMergeSourceGroupDialog = true; };
page.loadSources = async () => {
  page.allSources = [...rows].map(([bookSourceUrl, bookSourceGroup]) => ({ bookSourceUrl, bookSourceGroup }));
  page.sourceGroups = await store.load({}, page.sourceGroupsFromSources());
  page.refreshSourceGroupCounts();
};
stores.clear();
settings.changeSourceScope = null;
[['a', '小说'], ['b', '小说'], ['c', '【小说】'], ['d', '漫画'], ['e', ''], ['f', '影视']].forEach(([url, group]) => rows.set(url, group));
Object.assign(page, { isBatchOperating: false, activeSourceGroup: '【小说】', sourceGroupUndo: null, sourceGroupUndoText: '',
  selectedSourceGroups: [], similarSourceGroups: [], sourceGroupSelecting: false });
await page.loadSources();
page.sourceGroups = await store.reorder({}, ['漫画', '【小说】', '小说', '影视']);
const original = plain([...rows]);
const enabled = () => plain(page.sourceGroupBatchActions()).filter(action => action.enabled).map(action => action.key);

page.enterSourceGroupSelection();
assert.deepEqual(enabled(), []);
page.toggleSourceGroupSelected('小说');
assert.deepEqual(enabled(), ['delete'], '只选一个不能合并');
page.toggleSourceGroupSelected('小说');
page.toggleSimilarSourceGroups(page.similarSourceGroups[0]);
assert.deepEqual(enabled(), ['merge', 'delete']);
page.onSourceGroupBatchAction('merge');
assert.equal(page.mergeSourceGroupInput, '小说');
page.mergeSourceGroupInput = ' ';
await page.mergeSourceGroups();
assert.equal(page.showMergeSourceGroupDialog, true, '名字为空不合并');
page.mergeSourceGroupInput = '影视';
assert.match(page.mergeSourceGroupHint(), /已有分组“影视”/);
await page.mergeSourceGroups();
assert.deepEqual(plain(page.sourceGroups), ['漫画', '影视']);
assert.equal(page.sourceGroupUndoText, '已合并为“影视”，共 4 个书源');
assert.equal(page.activeSourceGroup, '影视');
assert.equal(page.sourceGroupCounts['影视'], 4);
assert.equal(rows.get('e'), '', '未分组的书源不受影响');
assert.equal(page.sourceGroupSelecting, false);
await page.undoSourceGroupChange();
assert.deepEqual(plain([...rows]), original);
assert.deepEqual(plain(page.sourceGroups), ['漫画', '【小说】', '小说', '影视']);
assert.equal(page.activeSourceGroup, '【小说】');
assert.equal(page.sourceGroupUndoText, '');

// 批量删除：取消不动；确认后移到未分组，可撤销。
page.enterSourceGroupSelection();
page.toggleAllSourceGroups();
assert.equal(page.isAllSourceGroupsSelected(), true);
confirmIndex = 0;
await page.deleteSelectedSourceGroups();
assert.deepEqual(plain([...rows]), original);
confirmIndex = 1;
await page.deleteSelectedSourceGroups();
assert.deepEqual([...new Set(rows.values())], ['']);
assert.equal(page.sourceGroups.length, 0);
await page.undoSourceGroupChange();
assert.deepEqual(plain([...rows]), original);
assert.deepEqual(plain(page.sourceGroups), ['漫画', '【小说】', '小说', '影视']);

// 写库失败：分组和书源都不变，不留撤销入口，界面不卡在“正在合并”。
page.enterSourceGroupSelection();
page.toggleAllSourceGroups();
page.onSourceGroupBatchAction('merge');
failWrite = true;
const error = console.error;
console.error = () => {};
await page.mergeSourceGroups();
console.error = error;
assert.deepEqual(plain([...rows]), original);
assert.deepEqual(plain(page.sourceGroups), ['漫画', '【小说】', '小说', '影视']);
assert.equal(page.sourceGroupUndoText, '');
assert.equal(page.isBatchOperating, false);
assert.equal(toasts.at(-1), '合并分组失败');

// 列表：合并后被拿掉的分组在消散前沿用原来的书源数，不闪成 0。
const listCode = read('components/book/SourceGroupSortList.ets');
const list = vm.runInContext(compile(`new (class { ${method(listCode, 'syncCounts')} })()`), context);
Object.assign(list, { shownCounts: {}, counts: { '小说': 2, '【小说】': 1 } });
list.syncCounts();
list.counts = { '小说': 3 };
list.syncCounts();
assert.deepEqual(plain(list.shownCounts), { '小说': 3, '【小说】': 1 });
console.log('书源分组合并检查通过');
