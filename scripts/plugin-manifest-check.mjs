#!/usr/bin/env node
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { stripTypeScriptTypes } from 'node:module';
import { projectRoot, readEtsModule } from './lib/ets-module-staging.mjs';
import { validatePluginDirectory, packPluginDirectory } from '../tools/plugin-sdk/cli/qyplugin.mjs';

const compile = (src) =>
  stripTypeScriptTypes(src.replace(/^import .*;\r?\n/gm, '').replace(/^export /gm, ''), { mode: 'strip' });

const ctx = vm.createContext({ console });
vm.runInContext(
  compile(readEtsModule('spec/PluginManifest.ts')) +
    '\nglobalThis.api = { validatePluginManifest, normalizePluginSettings, normalizeSafePluginRelPath, pluginReaderContextFields, buildPluginShadowSourceUrl, parsePluginShadowSourceUrl, getManifestContentSources, getManifestShadowSourceEntries, resolveManifestContentSource, requiresWebParseGate, buildPluginTicketStyleId, parsePluginTicketStyleId, isPluginTicketStyleId, buildPluginHomeTabId, parsePluginHomeTabId, isPluginHomeTabId };',
  ctx
);
const {
  validatePluginManifest,
  normalizePluginSettings,
  normalizeSafePluginRelPath,
  pluginReaderContextFields,
  buildPluginShadowSourceUrl,
  parsePluginShadowSourceUrl,
  getManifestContentSources,
  getManifestShadowSourceEntries,
  resolveManifestContentSource,
  requiresWebParseGate,
  buildPluginTicketStyleId,
  parsePluginTicketStyleId,
  isPluginTicketStyleId,
  buildPluginHomeTabId,
  parsePluginHomeTabId,
  isPluginHomeTabId
} = ctx.api;

// 1. Safe relative paths
assert.equal(normalizeSafePluginRelPath('src/index.js'), 'src/index.js');
assert.equal(normalizeSafePluginRelPath('assets/panel.html'), 'assets/panel.html');
assert.throws(() => normalizeSafePluginRelPath('../escape.js'));
assert.throws(() => normalizeSafePluginRelPath('/etc/passwd'));
assert.throws(() => normalizeSafePluginRelPath('C:/Windows/win.ini'));

// 2. Valid JS manifest
{
  const m = validatePluginManifest({
    format: 'qyplugin',
    formatVersion: 1,
    id: 'io.qingye.test.alpha',
    name: 'Alpha',
    version: '1.2.3',
    runtime: 'js',
    main: 'src/index.js',
    permissions: ['network', 'storage'],
    domains: ['api.example.com'],
    contributes: {
      translation: {
        id: 'tr',
        name: 'Translate',
        handler: 'tr',
        languagePairs: [{ from: 'en', to: 'zh' }]
      }
    }
  });
  assert.equal(m.id, 'io.qingye.test.alpha');
}

// 3. Reject network without domains
assert.throws(
  () =>
    validatePluginManifest({
      format: 'qyplugin',
      formatVersion: 1,
      id: 'io.qingye.test.badnet',
      name: 'BadNet',
      version: '1.0.0',
      runtime: 'python',
      main: 'main.py',
      permissions: ['network'],
      contributes: {
        contentProcessor: { id: 'cp', title: 'CP', handler: 'run' }
      }
    }),
  /domains/
);

// 4. Reject HTML runtime declaring background-only contributions
assert.throws(
  () =>
    validatePluginManifest({
      format: 'qyplugin',
      formatVersion: 1,
      id: 'io.qingye.test.badhtml',
      name: 'BadHtml',
      version: '1.0.0',
      runtime: 'html',
      permissions: ['storage'],
      contributes: {
        tts: {
          id: 'tts',
          name: 'TTS',
          outputFormat: 'mp3',
          handler: 'synth',
          voices: [{ id: 'v1', name: 'V1', lang: 'zh-CN' }]
        }
      }
    }),
  /runtime="html"/
);

// 4b. 扩展点必须声明对应权限，应用内校验与 CLI 校验结论一致
{
  const base = {
    format: 'qyplugin',
    formatVersion: 1,
    id: 'io.qingye.test.perm',
    name: 'Perm',
    version: '1.0.0',
    runtime: 'js',
    main: 'src/index.js'
  };
  const cases = [
    [{ readerActions: [{ id: 'a', title: 'A', placement: 'selection', handler: 'h' }] }, 'reader.selection'],
    [{ contentProcessor: { handler: 'h' } }, 'reader.content'],
    [{ interaction: { fetchHandler: 'h' } }, 'reader.content'],
    [{ tts: { handler: 'h', outputFormat: 'mp3', voices: [{ id: 'v', name: 'V' }] } }, 'tts'],
    [{ formatImporters: [{ id: 'f', name: 'F', extensions: ['fb2'], bookType: 'text', handler: 'h' }] }, 'book.import'],
    [{ catalogConnectors: [{ id: 'c', name: 'C', browseHandler: 'b', downloadHandler: 'd' }] }, 'book.import'],
    [{ exporters: [{ id: 'e', name: '导出 TXT', extensions: ['txt'], handler: 'h' }] }, 'file.export'],
    [{ readerEvents: { events: ['bookOpen', 'chapterChange'], handler: 'h' } }, 'bookshelf.read'],
    [{ sourceManager: { id: 's' } }, 'source.manage'],
    [{ syncManager: { id: 'official' } }, 'sync.manage'],
    [{ accountManager: { id: 'official' } }, 'account.manage'],
    [{ mimoManager: { id: 'official' } }, 'mimo.manage'],
    [{ castManager: { id: 'official' } }, 'cast.manage'],
    [{ aiSuperResManager: { id: 'official' } }, 'ai.superres.manage'],
    [{ aiColorManager: { id: 'official' } }, 'ai.color.manage'],
    [{ aiTranslateManager: { id: 'official' } }, 'ai.translate.manage'],
    [{ aiSubtitleManager: { id: 'official' } }, 'ai.subtitle.manage'],
    [{ eyeTurnManager: { id: 'official' } }, 'ai.eyeturn.manage']
  ];
  const tmpPerm = fs.mkdtempSync(path.join(os.tmpdir(), 'qyplugin-perm-test-'));
  try {
    fs.mkdirSync(path.join(tmpPerm, 'src'));
    fs.writeFileSync(path.join(tmpPerm, 'src', 'index.js'), 'export function h() {}\n');
    for (const [contributes, perm] of cases) {
      const without = { ...base, permissions: [], contributes };
      assert.throws(() => validatePluginManifest(without), new RegExp(perm.replace('.', '\\.')));
      fs.writeFileSync(path.join(tmpPerm, 'manifest.json'), JSON.stringify(without));
      const cli = validatePluginDirectory(tmpPerm);
      assert.equal(cli.valid, false, `CLI should reject ${perm}`);
      assert.ok(cli.errors.some((e) => e.includes(perm)), `CLI error should name ${perm}`);

      const withPerm = { ...base, permissions: [perm], contributes };
      validatePluginManifest(withPerm);
      fs.writeFileSync(path.join(tmpPerm, 'manifest.json'), JSON.stringify(withPerm));
      const cliOk = validatePluginDirectory(tmpPerm);
      assert.ok(!cliOk.errors.some((e) => e.includes('需要在 permissions')), `CLI should accept ${perm}`);
    }
  } finally {
    fs.rmSync(tmpPerm, { recursive: true, force: true });
  }

  // 菜单动作不读选区，不要求 reader.selection
  validatePluginManifest({
    ...base,
    permissions: [],
    contributes: { readerActions: [{ id: 'm', title: 'M', placement: 'menu', handler: 'h' }] }
  });

  // stateHandler 只用于有脚本的菜单动作
  const stateful = (action, extra = {}) => validatePluginManifest({
    ...base, permissions: ['reader.selection'], ...extra,
    contributes: { readerActions: [{ id: 'm', title: 'M', handler: 'h', stateHandler: 's', ...action }] }
  });
  assert.equal(stateful({ placement: 'menu' }).contributes.readerActions[0].stateHandler, 's');
  assert.throws(() => stateful({ placement: 'selection' }), /stateHandler/);

  // 阅读上下文按权限裁剪，字段始终存在
  const input = { bookUrl: 'u', bookName: 'n', author: 'a', chapterTitle: 'c', selectedText: 's' };
  const bare = validatePluginManifest({
    ...base,
    permissions: [],
    contributes: { readerActions: [{ id: 'm', title: 'M', placement: 'menu', handler: 'h' }] }
  });
  assert.deepEqual(
    { ...pluginReaderContextFields(bare, input) },
    { bookUrl: '', bookName: '', author: '', chapterTitle: '', selectedText: '' }
  );
  const full = validatePluginManifest({
    ...base,
    permissions: ['bookshelf.read', 'reader.selection'],
    contributes: { readerActions: [{ id: 's', title: 'S', placement: 'selection', handler: 'h' }] }
  });
  assert.deepEqual({ ...pluginReaderContextFields(full, input) }, input);
  const noSelection = pluginReaderContextFields(full, { ...input, selectedText: undefined });
  assert.equal('selectedText' in noSelection, false);
}

// 4c. Single-plugin multi-form contributes.contentSources validation & shadow URL routing
{
  const multiManifest = validatePluginManifest({
    format: 'qyplugin',
    formatVersion: 1,
    id: 'io.qingye.test.multiform',
    name: 'MultiForm',
    version: '1.0.0',
    runtime: 'js',
    main: 'src/index.js',
    permissions: ['network', 'storage'],
    domains: ['api.example.com'],
    contributes: {
      contentSources: [
        {
          id: 'text',
          name: '示例小说',
          group: '示例',
          mediaType: 'text',
          hasExplore: true,
          handlers: { search: 'search', exploreMenus: 'exploreMenus', explore: 'explore', detail: 'detail', toc: 'toc', content: 'content' }
        },
        {
          id: 'comic',
          name: '示例漫画',
          group: '示例',
          mediaType: 'comic',
          hasExplore: true,
          handlers: { search: 'search', exploreMenus: 'exploreMenus', explore: 'explore', detail: 'detail', toc: 'toc', content: 'content', decodeImage: 'decodeImage', decodeCover: 'decodeCover' }
        },
        {
          name: '示例听书',
          mediaType: 'audio',
          handlers: { search: 'search', detail: 'detail', toc: 'toc', content: 'content' }
        }
      ]
    }
  });
  assert.equal(requiresWebParseGate(multiManifest), true);
  assert.equal(getManifestContentSources(multiManifest).length, 3);
  const shadowEntries = getManifestShadowSourceEntries(multiManifest);
  assert.deepEqual(
    [...shadowEntries.map((e) => e.shadowUrl)],
    [
      'plugin://io.qingye.test.multiform/text',
      'plugin://io.qingye.test.multiform/comic',
      'plugin://io.qingye.test.multiform/audio'
    ]
  );
  assert.deepEqual({ ...parsePluginShadowSourceUrl('plugin://io.qingye.test.multiform/comic') }, {
    pluginId: 'io.qingye.test.multiform',
    sourceId: 'comic'
  });
  assert.deepEqual({ ...parsePluginShadowSourceUrl('plugin://io.qingye.test.legacy') }, {
    pluginId: 'io.qingye.test.legacy',
    sourceId: ''
  });
  assert.equal(buildPluginShadowSourceUrl('io.qingye.test.multiform', 'comic'), 'plugin://io.qingye.test.multiform/comic');
  assert.equal(buildPluginShadowSourceUrl('io.qingye.test.legacy'), 'plugin://io.qingye.test.legacy');
  assert.equal(resolveManifestContentSource(multiManifest, 'comic')?.contribution.handlers.decodeImage, 'decodeImage');
  assert.equal(resolveManifestContentSource(multiManifest, 'comic')?.contribution.handlers.decodeCover, 'decodeCover');
  assert.equal(resolveManifestContentSource(multiManifest, 'text')?.contribution.handlers.decodeImage, undefined);
  assert.equal(resolveManifestContentSource(multiManifest, 'text')?.contribution.handlers.decodeCover, undefined);
  assert.equal(resolveManifestContentSource(multiManifest, 'unknown'), null);

  // Duplicate contentSources id must be rejected
  assert.throws(
    () =>
      validatePluginManifest({
        format: 'qyplugin',
        formatVersion: 1,
        id: 'io.qingye.test.dupcs',
        name: 'DupCS',
        version: '1.0.0',
        runtime: 'js',
        main: 'src/index.js',
        permissions: ['network'],
        domains: ['api.example.com'],
        contributes: {
          contentSources: [
            { id: 'text', name: 'A', mediaType: 'text', handlers: { search: 's', detail: 'd', toc: 't', content: 'c' } },
            { id: 'text', name: 'B', mediaType: 'text', handlers: { search: 's', detail: 'd', toc: 't', content: 'c' } }
          ]
        }
      }),
    /重复/
  );

  // HTML runtime must reject contributes.contentSources
  assert.throws(
    () =>
      validatePluginManifest({
        format: 'qyplugin',
        formatVersion: 1,
        id: 'io.qingye.test.htmlcs',
        name: 'HtmlCS',
        version: '1.0.0',
        runtime: 'html',
        permissions: ['network'],
        domains: ['api.example.com'],
        contributes: {
          contentSources: [
            { id: 'text', name: 'A', mediaType: 'text', handlers: { search: 's', detail: 'd', toc: 't', content: 'c' } }
          ]
        }
      }),
    /runtime="html"/
  );
}

// 4d. Declarative ticketStyles validation & style ID helpers
{
  const m = validatePluginManifest({
    format: 'qyplugin',
    formatVersion: 1,
    id: 'io.qingye.test.tickets',
    name: '票样集',
    version: '1.0.0',
    runtime: 'declarative',
    permissions: [],
    contributes: {
      ticketStyles: [
        { id: 'boarding', name: '登机牌', template: 'styles/boarding.json', aspectRatio: 1.85, coverWidth: 88 },
        { id: 'polaroid', name: '拍立得', template: 'styles/polaroid.json', backTemplate: 'styles/polaroid-back.json' }
      ]
    }
  });
  assert.equal(requiresWebParseGate(m), false);
  assert.equal(m.contributes.ticketStyles.length, 2);
  const fullId = buildPluginTicketStyleId('io.qingye.test.tickets', 'boarding');
  assert.equal(fullId, 'plugin:io.qingye.test.tickets:boarding');
  assert.equal(isPluginTicketStyleId(fullId), true);
  assert.equal(isPluginTicketStyleId('paper'), false);
  assert.deepEqual({ ...parsePluginTicketStyleId(fullId) }, {
    pluginId: 'io.qingye.test.tickets',
    styleId: 'boarding'
  });

  // Duplicate style id rejected
  assert.throws(
    () =>
      validatePluginManifest({
        format: 'qyplugin',
        formatVersion: 1,
        id: 'io.qingye.test.dupticket',
        name: 'Dup',
        version: '1.0.0',
        runtime: 'declarative',
        permissions: [],
        contributes: {
          ticketStyles: [
            { id: 'dup', name: 'A', template: 'a.json' },
            { id: 'dup', name: 'B', template: 'b.json' }
          ]
        }
      }),
    /重复/
  );

  // declarative runtime must reject tools / script contributions
  assert.throws(
    () =>
      validatePluginManifest({
        format: 'qyplugin',
        formatVersion: 1,
        id: 'io.qingye.test.baddecl',
        name: 'BadDecl',
        version: '1.0.0',
        runtime: 'declarative',
        permissions: [],
        contributes: {
          tools: [{ id: 't', title: 'T', panel: 'assets/p.html' }]
        }
      }),
    /runtime="declarative"/
  );
}

// 4e. Phase 1/2/3 extensions: exporters, readerEvents (forbids pageChange), subtitle, backup policy
{
  const m = validatePluginManifest({
    format: 'qyplugin',
    formatVersion: 1,
    id: 'io.qingye.test.ext',
    name: 'Ext Suite',
    version: '1.0.0',
    runtime: 'js',
    main: 'src/index.js',
    permissions: ['file.export', 'clipboard.write', 'bookshelf.read', 'storage'],
    backup: { includeKv: true, kvKeys: ['prefs', 'history'] },
    contributes: {
      exporters: [{ id: 'txt', name: '导出 TXT', extensions: ['.TXT'], includeAnnotations: true, handler: 'exportTxt' }],
      readerEvents: { events: ['bookOpen', 'chapterChange', 'bookClose'], handler: 'onEvent' },
      subtitle: { id: 'sub', name: '外挂字幕', langs: ['zh', 'en'], fetchHandler: 'fetchSub' }
    }
  });
  assert.equal(m.contributes.exporters[0].extensions[0], 'txt');
  assert.equal(m.contributes.exporters[0].includeAnnotations, true);
  assert.deepEqual([...m.contributes.readerEvents.events], ['bookOpen', 'chapterChange', 'bookClose']);
  assert.equal(m.contributes.subtitle.fetchHandler, 'fetchSub');
  assert.deepEqual([...m.backup.kvKeys], ['prefs', 'history']);

  // interaction.nativeDetails 要有 panelHandler 才有数据可画；命令行与宿主口径一致
  const native = (extra) => ({ format: 'qyplugin', formatVersion: 1, id: 'io.qingye.test.native', name: 'N', version: '1.0.0',
    runtime: 'js', main: 'src/index.js', permissions: ['reader.content', 'bookshelf.read'],
    contributes: { interaction: { fetchHandler: 'open', ...extra }, readerEvents: { events: ['bookFinished'], handler: 'onEvent' } } });
  const accepted = validatePluginManifest(native({ panel: 'c.html', panelHandler: 'open', nativeDetails: true }));
  assert.equal(accepted.contributes.interaction.nativeDetails, true);
  assert.deepEqual([...accepted.contributes.readerEvents.events], ['bookFinished']);
  assert.throws(() => validatePluginManifest(native({ panel: 'c.html', nativeDetails: true })), /panelHandler/);
  const nativeDir = fs.mkdtempSync(path.join(os.tmpdir(), 'qyplugin-native-'));
  try {
    fs.mkdirSync(path.join(nativeDir, 'src'));
    fs.writeFileSync(path.join(nativeDir, 'src/index.js'), 'function open() {} function onEvent() {}');
    fs.writeFileSync(path.join(nativeDir, 'c.html'), '<html></html>');
    const check = (interaction) => {
      fs.writeFileSync(path.join(nativeDir, 'manifest.json'), JSON.stringify(native(interaction)));
      return validatePluginDirectory(nativeDir);
    };
    const good = check({ panel: 'c.html', panelHandler: 'open', nativeDetails: true });
    assert.equal(good.valid, true, good.errors.join('; '));
    assert.match(check({ panel: 'c.html', nativeDetails: true }).errors.join(), /panelHandler/);
  } finally {
    fs.rmSync(nativeDir, { recursive: true, force: true });
  }

  // High-frequency pageChange must be rejected
  assert.throws(
    () =>
      validatePluginManifest({
        format: 'qyplugin',
        formatVersion: 1,
        id: 'io.qingye.test.badev',
        name: 'BadEv',
        version: '1.0.0',
        runtime: 'js',
        main: 'src/index.js',
        permissions: ['bookshelf.read'],
        contributes: {
          readerEvents: { events: ['pageChange'], handler: 'onEv' }
        }
      }),
    /pageChange/
  );
}

// 4f. homeTabs (首页底栏快捷面板)
{
  const fullId = buildPluginHomeTabId('io.qingye.sample.pomodoro', 'pomodoro_tab');
  assert.equal(fullId, 'plugin:io.qingye.sample.pomodoro:pomodoro_tab');
  assert.equal(isPluginHomeTabId(fullId), true);
  assert.deepEqual(
    { ...parsePluginHomeTabId(fullId) },
    { pluginId: 'io.qingye.sample.pomodoro', tabId: 'pomodoro_tab' }
  );
  assert.equal(isPluginHomeTabId('listen'), false);
  assert.equal(isPluginHomeTabId('plugin:bad:../escape'), false);

  const htmlTab = validatePluginManifest({
    format: 'qyplugin',
    formatVersion: 1,
    id: 'io.qingye.test.hometab',
    name: '番茄插件',
    version: '1.0.0',
    runtime: 'html',
    permissions: ['storage'],
    contributes: {
      homeTabs: [
        {
          id: 'pomo',
          title: '番茄',
          panelTitle: '番茄专注',
          description: '底栏快速计时',
          icon: 'assets/tab_icon.svg',
          panel: 'assets/index.html',
          presentation: 'page',
          navigationStyle: 'custom',
          capsule: false,
          statusBar: 'light',
          backgroundStyle: 'transparent',
          handler: 'shouldBeIgnoredForHtml'
        }
      ]
    }
  });
  assert.equal(htmlTab.contributes.homeTabs.length, 1);
  assert.equal(htmlTab.contributes.homeTabs[0].title, '番茄');
  assert.equal(htmlTab.contributes.homeTabs[0].panelTitle, '番茄专注');
  assert.equal(htmlTab.contributes.homeTabs[0].icon, 'assets/tab_icon.svg');
  assert.equal(htmlTab.contributes.homeTabs[0].presentation, 'page');
  assert.equal(htmlTab.contributes.homeTabs[0].navigationStyle, 'custom');
  assert.equal(htmlTab.contributes.homeTabs[0].capsule, false);
  assert.equal(htmlTab.contributes.homeTabs[0].statusBar, 'light');
  assert.equal(htmlTab.contributes.homeTabs[0].backgroundStyle, 'transparent');

  const immersiveTab = (extra) => () =>
    validatePluginManifest({
      format: 'qyplugin',
      formatVersion: 1,
      id: 'io.qingye.test.immersive',
      name: 'Immersive',
      version: '1.0.0',
      runtime: 'html',
      contributes: { homeTabs: [{ id: 't1', title: '一', panel: 'a.html', ...extra }] }
    });
  assert.throws(immersiveTab({ navigationStyle: 'custom', statusBar: 'transparent' }), /statusBar/);
  assert.throws(immersiveTab({ navigationStyle: 'custom', capsule: 'no' }), /capsule/);
  assert.throws(immersiveTab({ capsule: false }), /custom/, 'hiding the capsule needs a custom navigation bar');
  assert.throws(immersiveTab({ navigationStyle: 'default', statusBar: 'hidden' }), /custom/);
  assert.equal(immersiveTab({ statusBar: 'auto', capsule: true })().contributes.homeTabs[0].statusBar, 'auto');
  assert.throws(immersiveTab({ backgroundStyle: 'blur' }), /backgroundStyle/);
  assert.equal(immersiveTab({ backgroundStyle: 'transparent' })().contributes.homeTabs[0].backgroundStyle, 'transparent',
    'backgroundStyle works with the default navigation bar too');
  assert.equal(immersiveTab({})().contributes.homeTabs[0].backgroundStyle, undefined);
  assert.equal(htmlTab.contributes.homeTabs[0].handler, undefined);

  assert.throws(
    () =>
      validatePluginManifest({
        format: 'qyplugin',
        formatVersion: 1,
        id: 'io.qingye.test.badpres',
        name: 'BadPres',
        version: '1.0.0',
        runtime: 'html',
        contributes: {
          homeTabs: [{ id: 't1', title: '一', panel: 'a.html', presentation: 'modal' }]
        }
      }),
    /presentation/
  );

  assert.throws(
    () =>
      validatePluginManifest({
        format: 'qyplugin',
        formatVersion: 1,
        id: 'io.qingye.test.badnav',
        name: 'BadNav',
        version: '1.0.0',
        runtime: 'html',
        contributes: {
          homeTabs: [{ id: 't1', title: '一', panel: 'a.html', navigationStyle: 'hidden' }]
        }
      }),
    /navigationStyle/
  );

  assert.throws(
    () =>
      validatePluginManifest({
        format: 'qyplugin',
        formatVersion: 1,
        id: 'io.qingye.test.duphometab',
        name: 'DupTab',
        version: '1.0.0',
        runtime: 'html',
        contributes: {
          homeTabs: [
            { id: 'same', title: '一', panel: 'a.html' },
            { id: 'same', title: '二', panel: 'b.html' }
          ]
        }
      }),
    /重复/
  );

  assert.throws(
    () =>
      validatePluginManifest({
        format: 'qyplugin',
        formatVersion: 1,
        id: 'io.qingye.test.decltab',
        name: 'DeclTab',
        version: '1.0.0',
        runtime: 'declarative',
        contributes: {
          homeTabs: [{ id: 'tab1', title: '面板', panel: 'a.html' }]
        }
      }),
    /declarative/
  );
}

// 4e. Extended setting controls: slider / multiselect / sortable
{
  const m = validatePluginManifest({
    format: 'qyplugin',
    formatVersion: 1,
    id: 'io.qingye.test.extsettings',
    name: 'ExtSettings',
    version: '1.0.0',
    runtime: 'js',
    main: 'src/index.js',
    settings: [
      { key: 'volume', label: '音量', type: 'slider', min: 0, max: 100, step: 5, unit: '%', default: 75 },
      { key: 'rate', label: '倍速', type: 'slider', min: 0.5, max: 2.0, step: 0.1, unit: 'x', default: 1.0 },
      {
        key: 'hiddenSites',
        label: '启用站点',
        type: 'multiselect',
        options: [
          { label: '起点', value: 'qd' },
          { label: '番茄', value: 'fq' },
          { label: '晋江', value: 'jj' }
        ],
        default: ['qd', 'fq']
      },
      {
        key: 'siteOrder',
        label: '站点排序与显隐',
        type: 'sortable',
        options: [
          { label: '起点', value: 'qd' },
          { label: '番茄', value: 'fq' },
          { label: '晋江', value: 'jj' }
        ],
        default: ['fq', 'qd']
      },
      {
        key: 'strictOrder',
        label: '必显排序',
        type: 'sortable',
        toggleable: false,
        options: [
          { label: '甲', value: 'a' },
          { label: '乙', value: 'b' },
          { label: '丙', value: 'c' }
        ]
      }
    ],
    contributes: {
      tools: [{ id: 't1', title: '工具', panel: 'assets/panel.html' }]
    }
  });

  const defaults = normalizePluginSettings(m, null);
  assert.equal(defaults.volume, 75);
  assert.equal(defaults.rate, 1);
  assert.deepEqual(Array.from(defaults.hiddenSites), ['qd', 'fq']);
  assert.deepEqual(Array.from(defaults.siteOrder), ['fq', 'qd']);
  assert.deepEqual(Array.from(defaults.strictOrder), ['a', 'b', 'c']);

  const normalized = normalizePluginSettings(m, {
    volume: 123,
    rate: 1.24,
    hiddenSites: ['jj', 'unknown', 'jj', 'qd'],
    siteOrder: ['jj', 'fq', 'bad'],
    strictOrder: ['c', 'a']
  });
  assert.equal(normalized.volume, 100);
  assert.equal(normalized.rate, 1.2);
  assert.deepEqual(Array.from(normalized.hiddenSites), ['jj', 'qd']);
  assert.deepEqual(Array.from(normalized.siteOrder), ['jj', 'fq']);
  assert.deepEqual(Array.from(normalized.strictOrder), ['c', 'a', 'b'], 'toggleable=false must append missing/new options');

  const clearedToggleable = normalizePluginSettings(m, { siteOrder: [] });
  assert.deepEqual(Array.from(clearedToggleable.siteOrder), [], 'toggleable=true allows hiding all items');

  assert.throws(
    () =>
      validatePluginManifest({
        format: 'qyplugin',
        formatVersion: 1,
        id: 'io.qingye.test.badslider',
        name: 'BadSlider',
        version: '1.0.0',
        runtime: 'html',
        settings: [{ key: 'vol', label: '音量', type: 'slider', min: 100, max: 50 }],
        contributes: { tools: [{ id: 't1', title: '工具', panel: 'assets/panel.html' }] }
      }),
    /max 必须大于 min/
  );
  assert.throws(
    () =>
      validatePluginManifest({
        format: 'qyplugin',
        formatVersion: 1,
        id: 'io.qingye.test.badsortable',
        name: 'BadSortable',
        version: '1.0.0',
        runtime: 'html',
        settings: [{ key: 'ord', label: '排序', type: 'sortable', options: [] }],
        contributes: { tools: [{ id: 't1', title: '工具', panel: 'assets/panel.html' }] }
      }),
    /非空 options/
  );
}

// 4b. primaryAction：点卡片打开什么，只能点名已声明的工具 / 底栏或 settings；运行时与 CLI 校验一致。
{
  const withAction = (primaryAction) => ({
    format: 'qyplugin', formatVersion: 1, id: 'io.qingye.test.primary', name: 'Primary', version: '1.0.0', runtime: 'html',
    contributes: {
      tools: [{ id: 'dash', title: '仪表盘', panel: 'assets/a.html' }, { id: 'settings', title: '设置', panel: 'assets/b.html' }],
      homeTabs: [{ id: 'home', title: '首页', panel: 'assets/c.html' }],
      primaryAction
    }
  });
  assert.equal(validatePluginManifest(withAction('tool:settings')).contributes.primaryAction, 'tool:settings');
  assert.equal(validatePluginManifest(withAction('homeTab:home')).contributes.primaryAction, 'homeTab:home');
  assert.equal(validatePluginManifest(withAction('settings')).contributes.primaryAction, 'settings');
  for (const bad of ['tool:missing', 'homeTab:dash', 'panel:dash', '', 42]) {
    assert.throws(() => validatePluginManifest(withAction(bad)), /primaryAction/, `primaryAction ${bad} must be rejected`);
  }
  const tmpPrimary = fs.mkdtempSync(path.join(os.tmpdir(), 'qyplugin-primary-test-'));
  try {
    fs.mkdirSync(path.join(tmpPrimary, 'assets'));
    for (const f of ['a.html', 'b.html', 'c.html']) fs.writeFileSync(path.join(tmpPrimary, 'assets', f), '<p>x</p>');
    fs.writeFileSync(path.join(tmpPrimary, 'manifest.json'), JSON.stringify(withAction('tool:missing')));
    const cliBad = validatePluginDirectory(tmpPrimary);
    assert.ok(cliBad.errors.some((e) => e.includes('primaryAction')), 'CLI rejects an unknown primaryAction target');
    fs.writeFileSync(path.join(tmpPrimary, 'manifest.json'), JSON.stringify(withAction('tool:settings')));
    assert.ok(!validatePluginDirectory(tmpPrimary).errors.some((e) => e.includes('primaryAction')), 'CLI accepts a declared tool');
  } finally {
    fs.rmSync(tmpPrimary, { recursive: true, force: true });
  }
  const managerSrc = fs.readFileSync(path.join(projectRoot, 'entry/src/main/ets/pages/PluginManager.ets'), 'utf8');
  assert.ok(managerSrc.includes("if (c.primaryAction === 'settings') return '';") &&
    managerSrc.includes('const t = this.primaryTool(rec);') && managerSrc.includes('const tab = this.primaryHomeTab(rec);'),
    'the plugin card honors primaryAction');
}

// 5. Validate & pack all SDK sample plugins against both CLI and runtime validator
const tmpOut = fs.mkdtempSync(path.join(os.tmpdir(), 'qyplugin-pack-test-'));
try {
  for (const sample of ['online-booksource', 'official-cloud-sync', 'official-account-login', 'official-mimo-reading', 'official-cast-reading', 'sample-js-dict', 'sample-py-fb2', 'sample-html-pomodoro', 'sample-html-source-discover', 'sample-html-whitenoise', 'sample-js-podcast', 'sample-js-reading-bgm', 'classic-ticket-styles', 'sample-ticket-boarding']) {
    const dir = path.join(projectRoot, 'tools', 'plugin-sdk', 'examples', sample);
    const v = validatePluginDirectory(dir);
    assert.equal(v.valid, true, `${sample} CLI validation failed: ${v.errors.join('; ')}`);
    const runtimeParsed = validatePluginManifest(v.manifest);
    assert.equal(runtimeParsed.id, v.manifest.id);

    const outFile = path.join(tmpOut, `${sample}.qyplugin`);
    const packed = packPluginDirectory(dir, outFile);
    assert.ok(packed.sizeBytes > 100);
    assert.equal(packed.sha256.length, 64);
    const bytes = fs.readFileSync(outFile);
    assert.equal(bytes.readUInt32LE(0), 0x04034b50, `${sample} ZIP magic mismatch`);
  }
} finally {
  fs.rmSync(tmpOut, { recursive: true, force: true });
}

console.log('plugin-manifest-check passed');
