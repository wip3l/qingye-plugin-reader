#!/usr/bin/env node
// 应用主题插件（contributes.themes）回归检查：
// 1) PluginManifest 解析与 ID 互转（与 ThemePackageFormat 兼容）
// 2) PluginThemeParser JSON 解析、颜色/排版/路径安全校验
// 3) 示例主题插件 sample-theme-pack 的 CLI 校验、打包与 PluginPackageInstaller 安装预览
// 4) 宿主接入（PluginThemeBridge / AppPluginHost / EntryAbility / RecentReadFormAbility / ReaderFontBootstrap / ThemeSettings / PluginManager）与旧主题导入/编辑移除校验
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import vm from 'node:vm';
import zlib from 'node:zlib';
import { stripTypeScriptTypes } from 'node:module';
import { projectRoot, readEtsModule } from './lib/ets-module-staging.mjs';
import { packPluginDirectory, validatePluginDirectory } from '../tools/plugin-sdk/cli/qyplugin.mjs';

const compile = (src) =>
  stripTypeScriptTypes(
    src.replace(/^import\s+[\s\S]*?from\s+['"][^'"]+['"];?\r?\n/gm, '').replace(/^export /gm, ''),
    { mode: 'strip' }
  );

function readProjectFile(rel) {
  const abs = path.join(projectRoot, rel);
  assert.ok(fs.existsSync(abs), `Missing required file: ${rel}`);
  return fs.readFileSync(abs, 'utf8').replace(/\r\n/g, '\n');
}

const parserCtx = vm.createContext({ console });
vm.runInContext(
  compile(readEtsModule('theme/share/ThemePackageFormat.ts')) +
    '\n' +
    compile(readEtsModule('theme/PluginThemeParser.ts')) +
    '\nglobalThis.api = { parsePluginThemeDoc, normalizePluginThemeAssetPath, collectPluginThemeAssetPaths, isPackThemeId, packageIdOfThemeId, packThemeId };',
  parserCtx
);
const {
  parsePluginThemeDoc,
  normalizePluginThemeAssetPath,
  collectPluginThemeAssetPaths,
  isPackThemeId,
  packageIdOfThemeId,
  packThemeId
} = parserCtx.api;

const installerCtx = vm.createContext({ console });
vm.runInContext(
  compile(readEtsModule('spec/PluginManifest.ts')) +
    '\n' +
    compile(readEtsModule('package/ZipArchivePrecheck.ts')) +
    '\n' +
    compile(readEtsModule('host/PluginHostPort.ts')) +
    '\n' +
    compile(readEtsModule('package/PluginSignature.ts')) +
    '\n' +
    compile(readEtsModule('package/PluginTrustPolicy.ts')) +
    '\n' +
    compile(readEtsModule('package/PluginPackageInstaller.ts')) +
    '\nglobalThis.api = { validatePluginManifest, buildPluginThemePackageId, buildPluginThemeId, parsePluginThemeId, isPluginThemeId, PluginPackageInstaller };',
  installerCtx
);
const {
  validatePluginManifest,
  buildPluginThemePackageId,
  buildPluginThemeId,
  parsePluginThemeId,
  isPluginThemeId,
  PluginPackageInstaller
} = installerCtx.api;

test('PluginManifest parses contributes.themes and builds pack-compatible theme IDs', () => {
  const manifest = validatePluginManifest({
      format: 'qyplugin',
      formatVersion: 1,
      id: 'io.qingye.sample.theme.inkgarden',
      name: '墨韵茶笺主题',
      version: '1.0.0',
      runtime: 'declarative',
      permissions: [],
      contributes: {
        themes: [
          {
            id: 'ink-garden',
            name: '墨韵茶笺',
            description: '温润茶纸',
            author: '测试作者',
            baseTheme: 'plain-default',
            theme: 'themes/ink-garden.json'
          }
        ]
      }
    });
  assert.equal(manifest.runtime, 'declarative');
  assert.equal(manifest.contributes.themes.length, 1);
  assert.equal(manifest.contributes.themes[0].id, 'ink-garden');
  assert.equal(manifest.contributes.themes[0].theme, 'themes/ink-garden.json');

  const pkgId = buildPluginThemePackageId(manifest.id, 'ink-garden');
  const fullId = buildPluginThemeId(manifest.id, 'ink-garden');
  assert.equal(pkgId, 'io.qingye.sample.theme.inkgarden~ink-garden');
  assert.equal(fullId, 'pack:io.qingye.sample.theme.inkgarden~ink-garden');
  assert.equal(isPluginThemeId(fullId), true);
  assert.equal(isPackThemeId(fullId), true);
  assert.equal(packageIdOfThemeId(fullId), pkgId);
  assert.equal(packThemeId(pkgId), fullId);

  const parsed = parsePluginThemeId(fullId);
  assert.ok(parsed);
  assert.equal(parsed.pluginId, 'io.qingye.sample.theme.inkgarden');
  assert.equal(parsed.themeId, 'ink-garden');

  // Reject duplicate theme ids and traversal paths
  assert.throws(
    () =>
      validatePluginManifest({
          format: 'qyplugin',
          formatVersion: 1,
          id: 'io.qingye.bad.theme',
          name: '坏主题',
          version: '1.0.0',
          runtime: 'declarative',
          permissions: [],
          contributes: {
            themes: [{ id: 'a', name: 'A', theme: '../outside.json' }]
          }
        }),
    /上级目录跳转/
  );
  assert.throws(
    () =>
      validatePluginManifest({
          format: 'qyplugin',
          formatVersion: 1,
          id: 'io.qingye.bad.theme2',
          name: '重名主题',
          version: '1.0.0',
          runtime: 'declarative',
          permissions: [],
          contributes: {
            themes: [
              { id: 'dup', name: 'A', theme: 'themes/a.json' },
              { id: 'dup', name: 'B', theme: 'themes/b.json' }
            ]
          }
        }),
    /重复/
  );
});

test('PluginThemeParser validates paths, colors, readerLayout clamping and parts wrapper compatibility', () => {
  assert.throws(() => parsePluginThemeDoc('not json'), /解析失败/);
  assert.throws(() => parsePluginThemeDoc('[]'), /JSON 对象/);
  assert.equal(normalizePluginThemeAssetPath('assets/logo.svg'), 'assets/logo.svg');
  assert.throws(() => normalizePluginThemeAssetPath('../secret.png'), /上级目录跳转/);
  assert.throws(() => normalizePluginThemeAssetPath('/etc/passwd'), /非法/);
  assert.throws(() => normalizePluginThemeAssetPath('https://evil.test/a.png'), /非法/);

  const wrapped = parsePluginThemeDoc(
    JSON.stringify({
      baseTheme: 'plain-base',
      parts: {
        light: {
          colors: { pageColor: '#f4efe6', accentColor: 'not-a-color' },
          reader: { backgroundColor: '#F5EFE3', leading: 'assets/c.svg', leadingScale: 9 }
        },
        logo: 'assets/logo.svg'
      },
      readerLayout: { fontSize: 100, lineHeight: -5, marginLeft: 100 }
    })
  );
  assert.equal(wrapped.baseTheme, 'plain-base');
  assert.equal(wrapped.parts.light.colors.pageColor, '#F4EFE6');
  assert.equal(wrapped.parts.light.colors.accentColor, '');
  assert.equal(wrapped.parts.light.reader.leading, 'assets/c.svg');
  assert.equal(wrapped.parts.light.reader.backgroundMode, 'ornaments');
  assert.equal(wrapped.parts.logo, 'assets/logo.svg');
  assert.ok(wrapped.readerLayout);
  assert.equal(wrapped.readerLayout.fontSize, 42);
  assert.equal(wrapped.readerLayout.lineHeight, 0);
  assert.equal(wrapped.readerLayout.marginLeft, 60);

  const assetPaths = collectPluginThemeAssetPaths(wrapped.parts);
  assert.ok(assetPaths.includes('assets/c.svg'));
  assert.ok(assetPaths.includes('assets/logo.svg'));

  assert.throws(
    () =>
      parsePluginThemeDoc(
        JSON.stringify({
          logo: '../escape.svg'
        })
      ),
    /上级目录跳转/
  );
});

test('sample-theme-pack validates, packs, parses and passes PluginPackageInstaller preview', async () => {
  const sampleDir = path.join(projectRoot, 'tools', 'plugin-sdk', 'examples', 'sample-theme-pack');
  const cliCheck = validatePluginDirectory(sampleDir);
  assert.equal(cliCheck.valid, true, cliCheck.errors.join('; '));
  assert.equal(cliCheck.manifest.contributes.themes.length, 1);

  for (const contrib of cliCheck.manifest.contributes.themes) {
    const raw = fs.readFileSync(path.join(sampleDir, contrib.theme), 'utf8');
    const doc = parsePluginThemeDoc(raw);
    assert.ok(doc.parts.light);
    assert.ok(doc.parts.dark);
    for (const rel of collectPluginThemeAssetPaths(doc.parts)) {
      const abs = path.join(sampleDir, rel);
      assert.ok(fs.existsSync(abs), `Missing referenced asset: ${rel}`);
      if (rel.endsWith('.svg')) {
        const svg = fs.readFileSync(abs, 'utf8');
        assert.ok(!/(<script|<image|<use|href=|url\(|<filter)/i.test(svg), `Unsafe SVG in ${rel}`);
      }
    }
  }

  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'qyplugin-theme-test-'));
  try {
    const zipPath = path.join(tmpRoot, 'sample-theme-pack.qyplugin').replaceAll('\\', '/');
    packPluginDirectory(sampleDir, zipPath);
    const extractPureZip = (zipBuf, destDir) => {
      let eocdPos = -1;
      for (let i = zipBuf.length - 22; i >= 0; i--) {
        if (zipBuf.readUInt32LE(i) === 0x06054b50) {
          eocdPos = i;
          break;
        }
      }
      const total = zipBuf.readUInt16LE(eocdPos + 10);
      let cdOffset = zipBuf.readUInt32LE(eocdPos + 16);
      for (let idx = 0; idx < total; idx++) {
        const method = zipBuf.readUInt16LE(cdOffset + 10);
        const compSize = zipBuf.readUInt32LE(cdOffset + 20);
        const nameLen = zipBuf.readUInt16LE(cdOffset + 28);
        const extraLen = zipBuf.readUInt16LE(cdOffset + 30);
        const commentLen = zipBuf.readUInt16LE(cdOffset + 32);
        const lfhOffset = zipBuf.readUInt32LE(cdOffset + 42);
        const name = zipBuf.subarray(cdOffset + 46, cdOffset + 46 + nameLen).toString('utf8');
        cdOffset += 46 + nameLen + extraLen + commentLen;
        if (name.endsWith('/')) continue;
        const lfhNameLen = zipBuf.readUInt16LE(lfhOffset + 26);
        const lfhExtraLen = zipBuf.readUInt16LE(lfhOffset + 28);
        const dataStart = lfhOffset + 30 + lfhNameLen + lfhExtraLen;
        const compData = zipBuf.subarray(dataStart, dataStart + compSize);
        const raw = method === 0 ? compData : zlib.inflateRawSync(compData);
        const outFile = path.join(destDir, name);
        fs.mkdirSync(path.dirname(outFile), { recursive: true });
        fs.writeFileSync(outFile, raw);
      }
    };
    const hostPort = {
      pluginsRootDir: () => path.join(tmpRoot, 'plugins').replaceAll('\\', '/'),
      tempRootDir: () => path.join(tmpRoot, 'temp').replaceAll('\\', '/'),
      readFileBytes: async (p) => new Uint8Array(fs.readFileSync(p)),
      readFileText: async (p) => fs.readFileSync(p, 'utf8'),
      exists: async (p) => fs.existsSync(p),
      mkdirs: async (p) => fs.mkdirSync(p, { recursive: true }),
      removePath: async (p) => fs.rmSync(p, { recursive: true, force: true }),
      extractZip: async (zp, dest) => extractPureZip(fs.readFileSync(zp), dest),
      sha256Hex: async (d) => crypto.createHash('sha256').update(d).digest('hex')
    };
    const preview = await PluginPackageInstaller.prepareFromZipFile(zipPath, hostPort, new Map());
    assert.equal(preview.requiresWebParse, false);
    assert.equal(preview.highRiskNotes.length, 0);
    assert.ok(preview.contributionLabels.some((l) => l.includes('应用主题') && l.includes('墨韵茶笺')));
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('host wiring connects PluginThemeBridge and removes legacy theme editor and qytheme import/export', () => {
  const removedFiles = [
    'entry/src/main/ets/theme/share/ThemePackageService.ets',
    'entry/src/main/ets/components/theme/ThemeShareDialogs.ets',
    'entry/src/main/ets/utils/ThemePackStore.ets',
    'entry/src/main/ets/pages/ThemeColorSettings.ets',
    'entry/src/main/ets/pages/ThemeTypographySettings.ets',
    'entry/src/main/ets/utils/CustomThemeSchemeStore.ets',
    'entry/src/main/ets/utils/SchemeAssetService.ets',
    'entry/src/main/ets/account/CloudThemeSync.ets'
  ];
  for (const rel of removedFiles) {
    assert.equal(fs.existsSync(path.join(projectRoot, rel)), false, `Legacy file must be removed: ${rel}`);
  }

  const moduleJson = readProjectFile('entry/src/main/module.json5');
  assert.ok(!moduleJson.includes('io.qingye.modular.qytheme'), 'module.json5 must not register legacy qytheme skill');
  const utdJson = readProjectFile('entry/src/main/resources/rawfile/arkdata/utd/utd.json5');
  assert.ok(!utdJson.includes('io.qingye.modular.qytheme'), 'utd.json5 must not declare legacy qytheme UTD');
  const mainPages = JSON.parse(readProjectFile('entry/src/main/resources/base/profile/main_pages.json'));
  assert.ok(!mainPages.src.includes('pages/ThemeColorSettings'));
  assert.ok(!mainPages.src.includes('pages/ThemeTypographySettings'));

  assert.ok(readProjectFile('entry/src/main/ets/core/plugin/AppPluginHost.ets').includes('PluginThemeBridge.install'));
  assert.ok(readProjectFile('entry/src/main/ets/entryability/EntryAbility.ets').includes('PluginThemeBridge.syncFromPlugins'));
  assert.ok(readProjectFile('entry/src/main/ets/entryformability/RecentReadFormAbility.ets').includes('PluginThemeBridge.reloadForForm'));
  assert.ok(readProjectFile('entry/src/main/ets/utils/ReaderFontBootstrap.ets').includes('PluginThemeBridge.fontFileForFamily'));
  assert.ok(readProjectFile('entry/src/main/ets/pages/PluginManager.ets').includes("url: 'pages/ThemeSettings'"));
  const themePage = readProjectFile('entry/src/main/ets/pages/ThemeSettings.ets');
  assert.ok(themePage.includes("url: 'pages/PluginManager'") && themePage.includes('ThemePackRegistry.all()'));
  assert.ok(!themePage.includes('ThemeColorSettings') && !themePage.includes('ThemePackageService'));
});
