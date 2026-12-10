#!/usr/bin/env node
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { stripTypeScriptTypes } from 'node:module';
import { projectRoot, readEtsModule } from './lib/ets-module-staging.mjs';

function readProjectFile(rel) {
  const abs = path.join(projectRoot, rel);
  assert.ok(fs.existsSync(abs), `Missing required file: ${rel}`);
  return fs.readFileSync(abs, 'utf8');
}

// 1. App Identity & Coexistence Verification
const appJson = readProjectFile('AppScope/app.json5');
assert.ok(appJson.includes('"bundleName": "io.qingye.modular"'));
assert.match(appJson, /"versionName":\s*"1\.\d+\.\d+"/);

const utdJson = readProjectFile('entry/src/main/resources/rawfile/arkdata/utd/utd.json5');
assert.ok(utdJson.includes('io.qingye.modular.qyplugin'));
// 开源轻页的类型名只能出现在引用声明里（两个应用都装时让打开方式同时列出两边），不能自己再定义一遍
const [ownUtds, referencedUtds = ''] = utdJson.split('"ReferenceUniformDataTypeDeclarations"');
assert.ok(!ownUtds.includes('io.legado.read'));
for (const kind of ['qytheme', 'qybook', 'fb2', 'fbz']) {
  assert.ok(referencedUtds.includes(`"io.legado.read.${kind}"`), `utd.json5 should reference io.legado.read.${kind}`);
}

// 2. Native C++ Runtime Verification (QuickJS + PocketPy v1.4.6)
const pyGuest = readProjectFile('pluginengine/src/main/cpp/py_guest.cpp');
assert.ok(pyGuest.includes('#define PK_ENABLE_OS 0'), 'PocketPy must disable OS module');
assert.ok(pyGuest.includes('#define PK_ENABLE_THREAD 1'), 'PocketPy must enable thread safety');
assert.ok(pyGuest.includes('struct PyHardAbort'), 'PocketPy must use non-Python C++ hard abort for step timeout');
assert.ok(pyGuest.includes('vm_->_import_handler'), 'PocketPy must install sandboxed _import_handler');

const qjsGuest = readProjectFile('pluginengine/src/main/cpp/qjs_guest.cpp');
assert.ok(qjsGuest.includes('JS_SetModuleLoaderFunc'), 'QuickJS must install sandboxed ES module loader');
assert.ok(qjsGuest.includes('JS_SetInterruptHandler'), 'QuickJS must install interrupt handler');

// 3. All 7 Business Extension Bridges & Host Wiring Verification
const aiHost = readProjectFile('entry/src/main/ets/utils/AppAiHost.ets');
assert.ok(aiHost.includes('hasExternalTranslationProvider'));

const entryAbility = readProjectFile('entry/src/main/ets/entryability/EntryAbility.ets');
assert.ok(entryAbility.includes('AppPluginHost.install'));
assert.ok(entryAbility.includes('PluginTranslationBridge.install'));
assert.ok(entryAbility.includes('PluginRegistry.getInstance().onMemoryPressure'));

const readBook = readProjectFile('entry/src/main/ets/pages/ReadBook.ets');
assert.ok(readBook.includes('PluginReaderActionBridge.getSelectionActions'));
assert.ok(readBook.includes('PluginReaderActionBridge.getOverflowMenuActions'));
assert.ok(readBook.includes('PluginExporterBridge.listExporters'));
assert.ok(readBook.includes('PluginReaderEventBridge.emit'));
assert.ok(readBook.includes('PluginContentBridge.applyContentProcessors'));
assert.ok(readBook.includes('PluginContentBridge.isPluginInteractionUrl'));
assert.ok(readBook.includes('PluginSandboxWebView'));

const audioSubtitle = readProjectFile('entry/src/main/ets/utils/subtitle/AudioSubtitleService.ets');
assert.ok(audioSubtitle.includes('PluginSubtitleBridge.hasProviders'));
assert.ok(audioSubtitle.includes('PluginSubtitleBridge.fetchCues'));

const bookDetail = readProjectFile('entry/src/main/ets/pages/SearchBookDetail.ets');
assert.ok(bookDetail.includes('PluginContentSourceBridge.parseBookExtra'));

const videoPlayer = readProjectFile('entry/src/main/ets/pages/VideoPlayer.ets');
assert.ok(videoPlayer.includes('videoExpiresAt'));

const httpTts = readProjectFile('entry/src/main/ets/utils/HttpTtsReader.ets');
assert.ok(httpTts.includes('PluginTtsBridge.isPluginVoice'));

const localBook = readProjectFile('entry/src/main/ets/core/book/LocalBookService.ets');
assert.ok(localBook.includes('PluginFormatImporterBridge.hasImporter'));

const bookImport = readProjectFile('entry/src/main/ets/pages/BookImport.ets');
assert.ok(bookImport.includes('PluginCatalogBridge.listConnectors'));

const searchCoord = readProjectFile('entry/src/main/ets/core/book/SearchCoordinator.ts');
assert.ok(searchCoord.includes('PluginContentSourceBridge.isPluginSource'));

const exploreCoord = readProjectFile('entry/src/main/ets/core/book/ExploreCoordinator.ts');
assert.ok(exploreCoord.includes('PluginContentSourceBridge.exploreMenus'));
assert.ok(exploreCoord.includes('PluginContentSourceBridge.explore'));

const webBook = readProjectFile('entry/src/main/ets/core/book/WebBookService.ts');
assert.ok(webBook.includes('PluginContentSourceBridge.getBookInfo'));
assert.ok(webBook.includes('PluginContentSourceBridge.getChapterList'));
assert.ok(webBook.includes('PluginContentSourceBridge.getContent'));

const comicImg = readProjectFile('entry/src/main/ets/core/book/ComicImagePipeline.ts');
assert.ok(comicImg.includes('PluginContentSourceBridge.decodeImageBytes'));

const bookCoverCache = readProjectFile('entry/src/main/ets/utils/BookCoverCache.ets');
assert.ok(bookCoverCache.includes('PluginContentSourceBridge.isEncodedPluginCover'));
assert.ok(bookCoverCache.includes('PluginContentSourceBridge.fetchAndDecodeCoverBytes'));

const contentBridge = readProjectFile('entry/src/main/ets/core/plugin/PluginContentBridge.ts');
assert.ok(contentBridge.includes('cpuTimeoutMs: 4000'), 'contentProcessor CPU budget should be 4000ms');

const appPluginHost = readProjectFile('entry/src/main/ets/core/plugin/AppPluginHost.ets');
assert.ok(appPluginHost.includes('PluginOnlineReadingBridge.install'));

const bookSourcePage = readProjectFile('entry/src/main/ets/pages/BookSource.ets');
assert.ok(bookSourcePage.includes('PluginOnlineReadingBridge.preprocessSourceImportText'));

// 4. Verify PluginContentSourceBridge preserves video/audio/comic/text mediaCategory and tab variable
{
  const compile = (src) =>
    stripTypeScriptTypes(
      src.replace(/^import\s+[\s\S]*?from\s+['"][^'"]+['"];?\r?\n/gm, '').replace(/^export /gm, ''),
      { mode: 'strip' }
    );
  const ctx = vm.createContext({
    console,
    BookFieldSanitizer: { clean: (s) => String(s || '').trim() },
    PluginEngineHost: { isInstalled: () => true, port: () => ({ isWebParseEnabled: () => true }) },
    PluginRegistry: {
      getInstance: () => ({
        getPlugin: () => ({
          enabled: true,
          manifest: {
            id: 'io.qingye.test.media',
            contributes: {
              contentSources: [
                { id: 'video', name: '测试视频', mediaType: 'video', hasExplore: true, handlers: { search: 's', explore: 'e', detail: 'd', toc: 't', content: 'c' } },
                { id: 'comic', name: '测试漫画', mediaType: 'comic', hasExplore: true, handlers: { search: 's', explore: 'e', detail: 'd', toc: 't', content: 'c' } },
                { id: 'audio', name: '测试听书', mediaType: 'audio', hasExplore: true, handlers: { search: 's', explore: 'e', detail: 'd', toc: 't', content: 'c' } },
                { id: 'text', name: '测试小说', mediaType: 'text', hasExplore: true, handlers: { search: 's', explore: 'e', detail: 'd', toc: 't', content: 'c' } }
              ]
            }
          }
        }),
        invokePlugin: async (_id, handler) => {
          if (handler === 'e') {
            return { data: [{ name: '测试作品', bookUrl: 'https://example.com/item/1', variables: { bookId: '1' } }] };
          }
          if (handler === 'd') {
            return { data: { name: '测试作品', intro: '简介', extra: { 导演: '张三', 评分: '8.9' }, coverHeaders: { Referer: 'https://example.com' } } };
          }
          if (handler === 'c') {
            return { data: { videoUrl: 'https://cdn.example.com/1.m3u8', expiresAt: 1800000000 } };
          }
          return { data: [] };
        }
      })
    }
  });
  vm.runInContext(
    compile(readEtsModule('model/data/Book.ts')) + '\n' +
    compile(readEtsModule('core/book/BookUrlResolver.ts')) + '\n' +
    compile(readEtsModule('core/book/BookTypeSupport.ts')) + '\n' +
    compile(readEtsModule('spec/PluginManifest.ts')) + '\n' +
    compile(readEtsModule('core/book/MediaDrmRegistry.ts')) + '\n' +
    compile(readEtsModule('core/plugin/PluginContentSourceBridge.ts')) +
    '\nglobalThis.api = { Book, BookSource, BookTypeSupport, PluginContentSourceBridge };',
    ctx
  );
  const { Book, BookSource, BookTypeSupport, PluginContentSourceBridge } = ctx.api;

  const videoSrc = new BookSource();
  videoSrc.bookSourceUrl = 'plugin://io.qingye.test.media/video';
  videoSrc.bookSourceName = '测试视频';
  videoSrc.bookSourceType = 0;

  const exploreItems = await PluginContentSourceBridge.explore(videoSrc, 'cat:130:2:1', 1);
  assert.equal(exploreItems.length, 1);
  assert.equal(exploreItems[0].mediaCategory, 'video');
  assert.equal(BookTypeSupport.isVideo(exploreItems[0]), true);
  assert.equal(BookTypeSupport.mediaCategoryOf(exploreItems[0]), 'video');

  const detailBook = new Book();
  detailBook.bookUrl = exploreItems[0].bookUrl;
  detailBook.origin = videoSrc.bookSourceUrl;
  await PluginContentSourceBridge.getBookInfo(videoSrc, detailBook);
  assert.equal(BookTypeSupport.isVideo(detailBook), true);
  assert.equal(BookTypeSupport.mediaCategoryOf(detailBook), 'video');
  const extras = PluginContentSourceBridge.parseBookExtra(detailBook.variable);
  assert.equal(extras.length, 2);
  assert.equal(extras[0].key, '导演');
  assert.equal(extras[0].value, '张三');

  const contentRes = await PluginContentSourceBridge.getContent(videoSrc, detailBook, { index: 0, url: 'https://example.com/ep/1', title: '第1集', variable: '' });
  assert.equal(contentRes.kind, 'video');
  assert.equal(contentRes.expiresAt, 1800000000000);
}

// 5. Verify explore shape compatibility, structured errors, comic image headers, toc groups, and decodeCover + coverHeaders
{
  const compile = (src) =>
    stripTypeScriptTypes(
      src.replace(/^import\s+[\s\S]*?from\s+['"][^'"]+['"];?\r?\n/gm, '').replace(/^export /gm, ''),
      { mode: 'strip' }
    );
  const loggedErrors = [];
  let lastContentArgs = null;
  let lastFetchCoverArgs = null;
  let exploreMode = 'books';
  const ctx = vm.createContext({
    console,
    encodeURIComponent,
    decodeURIComponent,
    BookFieldSanitizer: { clean: (s) => String(s || '').trim() },
    PluginEngineHost: { isInstalled: () => true, port: () => ({ isWebParseEnabled: () => true }) },
    PluginRegistry: {
      getInstance: () => ({
        appendLog: (_id, level, msg) => { if (level === 'error') loggedErrors.push(msg); },
        getPlugin: () => ({
          enabled: true,
          manifest: {
            id: 'io.qingye.test.enhanced',
            contributes: {
              contentSources: [
                {
                  id: 'comic',
                  name: '测试漫画',
                  mediaType: 'comic',
                  hasExplore: true,
                  handlers: {
                    search: 's',
                    explore: 'e',
                    detail: 'd',
                    toc: 't',
                    content: 'c',
                    decodeImage: 'di',
                    decodeCover: 'dc'
                  }
                }
              ]
            }
          }
        }),
        fetchPluginHttpBytes: async (_id, url, headers) => {
          lastFetchCoverArgs = { url, headers };
          return new Uint8Array([0xAA, 0xBB]);
        },
        invokePlugin: async (_id, handler, args, opts) => {
          if (handler === 'e') {
            if (exploreMode === 'books') {
              return {
                data: {
                  books: [{
                    name: '漫画A',
                    bookUrl: 'https://example.com/c/1',
                    coverUrl: 'https://img.example.com/c1.bin',
                    coverHeaders: { Referer: 'https://example.com/', Host: 'evil.local' }
                  }],
                  total: 120,
                  pageCount: 4,
                  hasMore: true
                }
              };
            }
            if (exploreMode === 'items') {
              return { data: { items: [{ name: '漫画B', bookUrl: 'https://example.com/c/2' }] } };
            }
            if (exploreMode === 'error') {
              return { data: { error: { code: 'rate_limited', message: '请求频繁', retryAfterMs: 30000 } } };
            }
            return { data: { unexpected: 1 } };
          }
          if (handler === 't') {
            return {
              data: {
                groups: [
                  {
                    id: 'L1',
                    name: '国线1',
                    chapters: [
                      { title: '第1话', url: 'https://example.com/ch/1', durationMs: 925000, label: '720P' }
                    ]
                  }
                ]
              }
            };
          }
          if (handler === 'c') {
            lastContentArgs = args;
            return {
              data: {
                imageHeaders: { Referer: 'https://example.com/ch/1', Host: 'bad.local' },
                images: [
                  'https://cdn.example.com/1.webp',
                  { url: 'https://cdn.example.com/2.webp', headers: { 'X-Token': 'abc' } },
                  { url: 'https://cdn.example.com/3.webp', reorder: { count: 10, remainder: 'last' } },
                  'https://cdn.example.com/4.webp,{"reorder":{"count":2}}',
                  { url: 'https://cdn.example.com/5.webp', reorder: null }
                ]
              }
            };
          }
          if (handler === 'dc') {
            return { data: null, bytes: new Uint8Array([0x89, 0x50, 0x4E, 0x47]) };
          }
          return { data: [] };
        }
      })
    }
  });
  vm.runInContext(
    compile(readEtsModule('model/data/Book.ts')) + '\n' +
    compile(readEtsModule('core/book/BookUrlResolver.ts')) + '\n' +
    compile(readEtsModule('core/book/BookTypeSupport.ts')) + '\n' +
    compile(readEtsModule('spec/PluginManifest.ts')) + '\n' +
    compile(readEtsModule('core/book/MediaDrmRegistry.ts')) + '\n' +
    compile(readEtsModule('core/plugin/PluginContentSourceBridge.ts')) +
    '\nglobalThis.api = { Book, BookChapter, BookSource, BookUrlResolver, PluginContentSourceBridge };',
    ctx
  );
  const { Book, BookSource, BookUrlResolver, PluginContentSourceBridge } = ctx.api;
  const comicSrc = new BookSource();
  comicSrc.bookSourceUrl = 'plugin://io.qingye.test.enhanced/comic';
  comicSrc.bookSourceName = '测试漫画';
  comicSrc.bookSourceType = 2;

  // explore accepts { books, total, pageCount, hasMore } and encodes plugin coverUrl with headers + decode=1
  exploreMode = 'books';
  const pageRes = await PluginContentSourceBridge.exploreWithMeta(comicSrc, 'newest', 1);
  assert.equal(pageRes.books.length, 1);
  assert.equal(pageRes.total, 120);
  assert.equal(pageRes.pageCount, 4);
  assert.equal(pageRes.hasMore, true);
  assert.equal(PluginContentSourceBridge.isEncodedPluginCover(pageRes.books[0].coverUrl), true);
  const parsedCover = PluginContentSourceBridge.parseEncodedPluginCover(pageRes.books[0].coverUrl);
  assert.equal(parsedCover.address, 'https://img.example.com/c1.bin');
  assert.equal(parsedCover.needsDecode, true);
  assert.deepEqual({ ...parsedCover.headers }, { Referer: 'https://example.com/' });

  // fetchAndDecodeCoverBytes downloads via guard with headers and runs decodeCover
  const decodedCover = await PluginContentSourceBridge.fetchAndDecodeCoverBytes(pageRes.books[0].coverUrl);
  assert.deepEqual(Array.from(decodedCover), [0x89, 0x50, 0x4E, 0x47]);
  assert.equal(lastFetchCoverArgs.url, 'https://img.example.com/c1.bin');
  assert.deepEqual({ ...lastFetchCoverArgs.headers }, { Referer: 'https://example.com/' });

  // explore accepts { items }
  exploreMode = 'items';
  const itemsRes = await PluginContentSourceBridge.explore(comicSrc, 'newest', 1);
  assert.equal(itemsRes.length, 1);
  assert.equal(itemsRes[0].name, '漫画B');

  // explore surfaces structured error with retryAfterMs hint
  exploreMode = 'error';
  await assert.rejects(() => PluginContentSourceBridge.explore(comicSrc, 'newest', 1), /请求频繁.*30 秒后重试.*rate_limited/);

  // explore rejects invalid shape and logs to debug console
  exploreMode = 'bad';
  await assert.rejects(() => PluginContentSourceBridge.explore(comicSrc, 'newest', 1), /期望数组或 \{ items \| books \}/);
  assert.ok(loggedErrors.some((m) => m.includes('explore 返回格式无效')));

  // toc groups + chapter metadata + lineId forwarded into content + comic per-image headers
  const book = new Book();
  book.bookUrl = 'https://example.com/c/1';
  book.origin = comicSrc.bookSourceUrl;
  const chapters = await PluginContentSourceBridge.getChapterList(comicSrc, book);
  assert.equal(chapters.length, 1);
  assert.equal(BookUrlResolver.getVariableJson(chapters[0].variable, 'lineId'), 'L1');
  assert.equal(BookUrlResolver.getVariableJson(chapters[0].variable, 'lineName'), '国线1');
  const chMeta = JSON.parse(BookUrlResolver.getVariableJson(chapters[0].variable, 'pluginChapterMeta'));
  assert.equal(chMeta.durationMs, 925000);
  assert.equal(chMeta.label, '720P');

  const comicContent = await PluginContentSourceBridge.getContent(comicSrc, book, chapters[0]);
  assert.equal(lastContentArgs.lineId, 'L1');
  assert.equal(lastContentArgs.lineName, '国线1');
  assert.equal(comicContent.kind, 'images');
  assert.equal(comicContent.images.length, 5);
  assert.equal(comicContent.images[0], 'https://cdn.example.com/1.webp,{"headers":{"Referer":"https://example.com/ch/1"}}');
  assert.equal(comicContent.images[1], 'https://cdn.example.com/2.webp,{"headers":{"Referer":"https://example.com/ch/1","X-Token":"abc"}}');
  // reorder is carried into the image options next to the merged headers; ComicImagePipeline validates it.
  assert.equal(comicContent.images[2], 'https://cdn.example.com/3.webp,{"headers":{"Referer":"https://example.com/ch/1"},"reorder":{"count":10,"remainder":"last"}}');
  // a plugin-built "url,{options}" string is kept verbatim
  assert.equal(comicContent.images[3], 'https://cdn.example.com/4.webp,{"reorder":{"count":2}}');
  assert.equal(comicContent.images[4], 'https://cdn.example.com/5.webp,{"headers":{"Referer":"https://example.com/ch/1"}}');
}

// 6. Verify CLI qyplugin.mjs executes properly under non-ASCII (Chinese) directory path
{
  const { execFileSync } = await import('node:child_process');
  const os = await import('node:os');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'qyplugin-中文路径-'));
  try {
    const cliCopy = path.join(tmpDir, 'qyplugin.mjs');
    fs.copyFileSync(path.join(projectRoot, 'tools', 'plugin-sdk', 'cli', 'qyplugin.mjs'), cliCopy);
    const sampleDir = path.join(projectRoot, 'tools', 'plugin-sdk', 'examples', 'sample-js-dict');
    const out = execFileSync(process.execPath, [cliCopy, 'validate', sampleDir], { encoding: 'utf8' });
    assert.match(out, /校验通过/, `CLI should print validation output under non-ASCII path, got: ${out}`);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

console.log('plugin-bridges-check passed');
