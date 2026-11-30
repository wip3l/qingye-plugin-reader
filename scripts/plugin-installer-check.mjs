#!/usr/bin/env node
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import zlib from 'node:zlib';
import { stripTypeScriptTypes } from 'node:module';
import { projectRoot, readEtsModule } from './lib/ets-module-staging.mjs';
import { createZipBuffer, packPluginDirectory } from '../tools/plugin-sdk/cli/qyplugin.mjs';

const compile = (src) =>
  stripTypeScriptTypes(
    src.replace(/^import\s+[\s\S]*?from\s+['"][^'"]+['"];?\r?\n/gm, '').replace(/^export /gm, ''),
    { mode: 'strip' }
  );

const ctx = vm.createContext({ console });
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
    '\nglobalThis.api = { inspectPluginZipBytes, PluginPackageInstaller, computeRiskNotes, validatePluginManifest };',
  ctx
);
const { inspectPluginZipBytes, PluginPackageInstaller, computeRiskNotes, validatePluginManifest } = ctx.api;

// 安装预览逐条提示涉及隐私的权限，storage 不单列
{
  const notes = computeRiskNotes(validatePluginManifest({
    format: 'qyplugin',
    formatVersion: 1,
    id: 'io.qingye.test.risk',
    name: 'Risk',
    version: '1.0.0',
    runtime: 'js',
    main: 'src/index.js',
    permissions: ['storage', 'reader.content', 'bookshelf.read', 'secrets', 'network'],
    domains: ['api.example.com'],
    contributes: { contentProcessor: { handler: 'h' } }
  }));
  assert.equal(notes.length, 4);
  assert.ok(notes[0].includes('api.example.com'));
  for (const perm of ['reader.content', 'bookshelf.read', 'secrets']) {
    assert.ok(notes.some((n) => n.includes(`（${perm}）`)), `missing risk note for ${perm}`);
  }
  assert.ok(!notes.some((n) => n.includes('（storage）')));
}

function extractPureZip(zipBuf, destDir) {
  let eocdPos = -1;
  for (let i = zipBuf.length - 22; i >= 0; i--) {
    if (zipBuf.readUInt32LE(i) === 0x06054b50) {
      eocdPos = i;
      break;
    }
  }
  assert.ok(eocdPos >= 0, 'Missing EOCD');
  const total = zipBuf.readUInt16LE(eocdPos + 10);
  let cdOffset = zipBuf.readUInt32LE(eocdPos + 16);
  for (let idx = 0; idx < total; idx++) {
    assert.equal(zipBuf.readUInt32LE(cdOffset), 0x02014b50);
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
}

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'qyplugin-installer-test-'));
try {
  // 1. Zip-Slip traversal must be rejected by inspectPluginZipBytes
  {
    const evilZip = createZipBuffer([
      { relPath: '../escape.txt', data: Buffer.from('pwned') },
      { relPath: 'manifest.json', data: Buffer.from('{}') }
    ]);
    assert.throws(() => inspectPluginZipBytes(new Uint8Array(evilZip)), /上级目录跳转/);
  }

  // 2. Symlink external attributes must be rejected by inspectPluginZipBytes
  {
    const symZip = Buffer.from(
      createZipBuffer([{ relPath: 'manifest.json', data: Buffer.from('{}') }])
    );
    for (let i = 0; i < symZip.length - 46; i++) {
      if (symZip.readUInt32LE(i) === 0x02014b50) {
        symZip.writeUInt32LE((0xa000 << 16) >>> 0, i + 38);
        break;
      }
    }
    assert.throws(() => inspectPluginZipBytes(new Uint8Array(symZip)), /符号链接/);
  }

  // 3. Full atomic prepare + commit + upgrade preserving data/ via PluginPackageInstaller
  const pluginsRoot = path.join(tmpRoot, 'plugins').replaceAll('\\', '/');
  const tempRoot = path.join(tmpRoot, 'temp').replaceAll('\\', '/');
  fs.mkdirSync(pluginsRoot, { recursive: true });
  fs.mkdirSync(tempRoot, { recursive: true });

  const hostPort = {
    pluginsRootDir: () => pluginsRoot,
    tempRootDir: () => tempRoot,
    readFileBytes: async (p) => new Uint8Array(fs.readFileSync(p)),
    readFileText: async (p) => fs.readFileSync(p, 'utf8'),
    writeFileBytes: async (p, d) => {
      fs.mkdirSync(path.dirname(p), { recursive: true });
      fs.writeFileSync(p, Buffer.from(d));
    },
    exists: async (p) => fs.existsSync(p),
    mkdirs: async (p) => fs.mkdirSync(p, { recursive: true }),
    removePath: async (p) => fs.rmSync(p, { recursive: true, force: true }),
    renamePath: async (a, b) => fs.renameSync(a, b),
    extractZip: async (zipPath, destDir) => {
      assert.ok(
        fs.existsSync(destDir) && fs.statSync(destDir).isDirectory(),
        `BusinessError 900002: destination path is not an existing directory (${destDir})`
      );
      extractPureZip(fs.readFileSync(zipPath), destDir);
    },
    sha256Hex: async (d) => crypto.createHash('sha256').update(d).digest('hex')
  };

  // 4. Guard HarmonyOS AppPluginHost fs.access boolean return & Startup cold-start route
  const hostEts = fs.readFileSync(
    path.join(projectRoot, 'entry', 'src', 'main', 'ets', 'core', 'plugin', 'AppPluginHost.ets'),
    'utf8'
  );
  assert.match(hostEts, /return\s+await\s+fs\.access\s*\(\s*absPath\s*\)/, 'AppPluginHost.exists must return fs.access boolean result');
  assert.doesNotMatch(hostEts, /await\s+fs\.access\s*\(\s*absPath\s*\)\s*;\s*return\s+true/, 'AppPluginHost.exists must not ignore fs.access return value');
  const startupEts = fs.readFileSync(
    path.join(projectRoot, 'entry', 'src', 'main', 'ets', 'pages', 'Startup.ets'),
    'utf8'
  );
  assert.match(startupEts, /pendingPluginImportUri/, 'Startup.ets must route pendingPluginImportUri on cold start');
  const entryAbilityEts = fs.readFileSync(
    path.join(projectRoot, 'entry', 'src', 'main', 'ets', 'entryability', 'EntryAbility.ets'),
    'utf8'
  );
  assert.match(
    entryAbilityEts,
    /hasPendingImport\s*=[\s\S]*?pendingPluginImportUri/,
    'EntryAbility.ets must treat pendingPluginImportUri as a pending cold-start import'
  );
  const pluginManagerEts = fs.readFileSync(
    path.join(projectRoot, 'entry', 'src', 'main', 'ets', 'pages', 'PluginManager.ets'),
    'utf8'
  );
  assert.doesNotMatch(
    pluginManagerEts,
    /\}\)\s*\.bindSheet\(/,
    'PluginManager.ets must mount each bindSheet on its own node so the second does not overwrite the first'
  );
  assert.match(
    pluginManagerEts,
    /Column\(\)[\s\S]*?\.bindSheet\(\$\$this\.showPreviewSheet[\s\S]*?Column\(\)[\s\S]*?\.bindSheet\(\$\$this\.showToolPanelSheet/,
    'PluginManager.ets must mount preview and tool panel sheets on separate nodes'
  );
  assert.match(
    pluginManagerEts,
    /\.bindSheet\(\$\$this\.showPreviewSheet,\s*this\.previewSheetContent\(\),\s*\{[\s\S]*?showClose:\s*false/,
    'PluginManager.ets must hide the default top-right sheet close button so it does not overlap the batch counter'
  );
  assert.match(
    pluginManagerEts,
    /maxSelectNumber:\s*PLUGIN_IMPORT_MAX_FILES/,
    'PluginManager.ets must allow multi-select up to PLUGIN_IMPORT_MAX_FILES (50)'
  );

  // 5. Verify PluginInstallQueue batch cap (50), sequential progression, skip/fail/abort & summary formatting
  {
    const queueSrc = fs.readFileSync(
      path.join(projectRoot, 'entry', 'src', 'main', 'ets', 'core', 'plugin', 'PluginInstallQueue.ts'),
      'utf8'
    );
    const queueCtx = vm.createContext({ console });
    vm.runInContext(
      compile(queueSrc) +
        '\nglobalThis.qapi = { PLUGIN_IMPORT_MAX_FILES, extractPluginFileName, normalizePluginImportUris, formatBatchSummaryMessage, formatBatchFailureDetails, PluginInstallQueue };',
      queueCtx
    );
    const {
      PLUGIN_IMPORT_MAX_FILES,
      extractPluginFileName,
      normalizePluginImportUris,
      formatBatchSummaryMessage,
      formatBatchFailureDetails,
      PluginInstallQueue
    } = queueCtx.qapi;

    assert.equal(PLUGIN_IMPORT_MAX_FILES, 50);
    assert.equal(
      extractPluginFileName('file://docs/storage/Download/%E6%B5%8B%E8%AF%95%E6%8F%92%E4%BB%B6.qyplugin?v=1'),
      '测试插件.qyplugin'
    );
    assert.equal(extractPluginFileName('/tmp/%ZZ_bad.qyplugin'), '%ZZ_bad.qyplugin');

    const uris55 = Array.from({ length: 55 }, (_, i) => `file://docs/p_${i + 1}.qyplugin`);
    const norm = normalizePluginImportUris(['', ...uris55, 'file://docs/p_1.qyplugin']);
    assert.equal(norm.accepted.length, 50);
    assert.equal(norm.truncatedCount, 5);
    assert.equal(norm.accepted[0], 'file://docs/p_1.qyplugin');
    assert.equal(norm.accepted[49], 'file://docs/p_50.qyplugin');

    // Single-file mode
    const q = new PluginInstallQueue();
    q.start(['file://docs/one.qyplugin']);
    assert.equal(q.isActive(), true);
    assert.equal(q.isBatchMode(), false);
    const one = q.takeNext();
    assert.equal(one.currentIndex, 1);
    assert.equal(one.remainingAfterCurrent, 0);
    assert.equal(q.hasMorePending(), false);
    q.recordInstalled(false);
    const s1 = q.finish();
    assert.equal(s1.installedCount, 1);
    assert.equal(q.isActive(), false);

    // Multi-file sequential mode (install + upgrade + skip + fail)
    q.start([
      'file://docs/a.qyplugin',
      'file://docs/b.qyplugin',
      'file://docs/c.qyplugin',
      'file://docs/d.qyplugin'
    ]);
    assert.equal(q.isBatchMode(), true);
    const p1 = q.takeNext();
    assert.equal(p1.currentIndex, 1);
    assert.equal(p1.total, 4);
    assert.equal(p1.remainingAfterCurrent, 3);
    assert.equal(p1.currentFileName, 'a.qyplugin');
    q.recordInstalled(false);

    const p2 = q.takeNext();
    assert.equal(p2.currentIndex, 2);
    assert.equal(p2.remainingAfterCurrent, 2);
    q.recordInstalled(true);

    const p3 = q.takeNext();
    assert.equal(p3.currentIndex, 3);
    q.recordSkipped();

    const p4 = q.takeNext();
    assert.equal(p4.currentIndex, 4);
    assert.equal(p4.remainingAfterCurrent, 0);
    q.recordFailed(p4.currentFileName, '缺少 manifest.json');

    assert.equal(q.takeNext(), null);
    const sBatch = q.finish();
    assert.equal(sBatch.installedCount, 1);
    assert.equal(sBatch.upgradedCount, 1);
    assert.equal(sBatch.skippedCount, 1);
    assert.equal(sBatch.failedCount, 1);
    assert.equal(sBatch.abortedCount, 0);
    assert.equal(formatBatchSummaryMessage(sBatch), '批量安装完成：安装 1 个，升级 1 个，跳过 1 个，失败 1 个');
    assert.match(formatBatchFailureDetails(sBatch.failures), /d\.qyplugin：缺少 manifest\.json/);

    // Early abort includes current preview + remaining pending
    q.start(['file://docs/x1.qyplugin', 'file://docs/x2.qyplugin', 'file://docs/x3.qyplugin']);
    q.takeNext();
    const sAbortAll = q.abortRemaining(true);
    assert.equal(sAbortAll.abortedCount, 3);
    assert.equal(formatBatchSummaryMessage(sAbortAll), '已取消批量安装');
    assert.equal(q.isActive(), false);

    // Mid-batch abort after 1 install + enqueue cap enforcement
    q.start(uris55.slice(0, 49));
    const enq = q.enqueue(['file://docs/extra_50.qyplugin', 'file://docs/extra_51.qyplugin']);
    assert.equal(enq.accepted.length, 1);
    assert.equal(enq.truncatedCount, 1);
    q.takeNext();
    q.recordInstalled(false);
    q.takeNext();
    const sMidAbort = q.abortRemaining(true);
    assert.equal(sMidAbort.installedCount, 1);
    assert.equal(sMidAbort.abortedCount, 49);
    assert.equal(formatBatchSummaryMessage(sMidAbort), '批量安装已停止：安装 1 个，取消 49 个');
  }

  const sampleZip = path.join(tmpRoot, 'sample-py-fb2.qyplugin').replaceAll('\\', '/');
  packPluginDirectory(path.join(projectRoot, 'tools', 'plugin-sdk', 'examples', 'sample-py-fb2'), sampleZip);

  const existing = new Map();
  const preview1 = await PluginPackageInstaller.prepareFromZipFile(sampleZip, hostPort, existing);
  assert.equal(preview1.manifest.id, 'io.qingye.sample.pyfb2');
  assert.equal(preview1.isUpgrade, false);
  const installDir1 = await PluginPackageInstaller.commitPreview(preview1, hostPort);
  assert.ok(fs.existsSync(path.join(installDir1, 'src', 'main.py')));
  assert.ok(fs.existsSync(path.join(installDir1, 'data')));
  fs.writeFileSync(path.join(installDir1, 'data', 'user_state.txt'), 'keep_me', 'utf8');

  // Upgrade preserves data/user_state.txt
  existing.set('io.qingye.sample.pyfb2', {
    version: '1.0.0',
    signer: '',
    permissions: preview1.manifest.permissions.slice(),
    domains: []
  });
  const preview2 = await PluginPackageInstaller.prepareFromZipFile(sampleZip, hostPort, existing);
  assert.equal(preview2.isUpgrade, true);
  assert.equal(preview2.signed, false);
  assert.ok(preview2.trustNotes.some((n) => n.includes('都未签名')));
  const installDir2 = await PluginPackageInstaller.commitPreview(preview2, hostPort);
  assert.equal(fs.readFileSync(path.join(installDir2, 'data', 'user_state.txt'), 'utf8'), 'keep_me');

  // 6. Verify prebuilt podcast & reading-bgm .qyplugin packages through full installer preview
  {
    const podcastDist = path.join(projectRoot, 'tools', 'plugin-sdk', 'examples', 'dist', '轻页播客收音机.qyplugin').replaceAll('\\', '/');
    const podPreview = await PluginPackageInstaller.prepareFromZipFile(podcastDist, hostPort, new Map());
    assert.equal(podPreview.manifest.id, 'io.qingye.sample.podcast');
    assert.ok(podPreview.contributionLabels.some((l) => l.includes('首页轻应用')), 'podcast preview missing homeTabs label');
    assert.ok(podPreview.highRiskNotes.some((n) => n.includes('audio.playback')), 'podcast preview missing audio.playback note');
    await PluginPackageInstaller.discardPreview(podPreview, hostPort);

    const bgmDist = path.join(projectRoot, 'tools', 'plugin-sdk', 'examples', 'dist', '听书朗读背景音.qyplugin').replaceAll('\\', '/');
    const bgmPreview = await PluginPackageInstaller.prepareFromZipFile(bgmDist, hostPort, new Map());
    assert.equal(bgmPreview.manifest.id, 'io.qingye.sample.readingbgm');
    assert.equal(bgmPreview.requiresWebParse, false);
    assert.ok(bgmPreview.contributionLabels.some((l) => l.includes('首页轻应用')), 'readingbgm preview missing homeTabs label');
    assert.ok(bgmPreview.contributionLabels.some((l) => l.includes('阅读事件监听')), 'readingbgm preview missing readerEvents label');
    assert.ok(bgmPreview.highRiskNotes.some((n) => n.includes('audio.ambient')), 'readingbgm preview missing audio.ambient note');
    await PluginPackageInstaller.discardPreview(bgmPreview, hostPort);
  }

  // 7. Missing homeTabs panel or icon must be rejected by PluginPackageInstaller
  {
    const brokenZipPath = path.join(tmpRoot, 'missing-hometab-icon.qyplugin').replaceAll('\\', '/');
    fs.writeFileSync(
      brokenZipPath,
      createZipBuffer([
        {
          relPath: 'manifest.json',
          data: Buffer.from(JSON.stringify({
            format: 'qyplugin',
            formatVersion: 1,
            id: 'io.qingye.test.badhometab',
            name: 'BadHomeTab',
            version: '1.0.0',
            runtime: 'html',
            permissions: [],
            contributes: {
              homeTabs: [{ id: 'tab1', title: '测试', icon: 'assets/missing.svg', panel: 'assets/index.html' }]
            }
          }))
        },
        { relPath: 'assets/index.html', data: Buffer.from('<html></html>') }
      ])
    );
    await assert.rejects(
      () => PluginPackageInstaller.prepareFromZipFile(brokenZipPath, hostPort, new Map()),
      /图标文件不存在/
    );
  }
} finally {
  fs.rmSync(tmpRoot, { recursive: true, force: true });
}

console.log('plugin-installer-check passed');
