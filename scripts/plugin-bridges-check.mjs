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
assert.ok(!utdJson.includes('io.legado.read'));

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

const appPluginHost = readProjectFile('entry/src/main/ets/core/plugin/AppPluginHost.ets');
assert.ok(appPluginHost.includes('PluginOnlineReadingBridge.install'));
assert.ok(appPluginHost.includes('PluginThemeBridge.install'));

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

console.log('plugin-bridges-check passed');
