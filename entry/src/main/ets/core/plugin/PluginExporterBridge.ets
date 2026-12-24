import { common } from '@kit.AbilityKit';
import picker from '@ohos.file.picker';
import { Book, BookChapter } from '@legado/sourceengine';
import {
  BoundPluginContribution,
  normalizeSafePluginRelPath,
  PluginExporterContribution,
  PluginRegistry,
  sanitizeExportFileName
} from '@legado/pluginengine';
import { AppDatabase } from '../../model/data/AppDatabase';
import { BookAnnotation } from '../../model/reader/BookAnnotation';
import { LocalBookService } from '../book/LocalBookService';
import { LocalChapterContentLoader } from '../book/LocalChapterContentLoader';
import { copyFile, saveDocuments, writeTextFile } from '../../platform/Files';
import fs from '@ohos.file.fs';

const INTERNAL_MARKER_RE: RegExp = /\[\[(?:LEGADO_READER_ACTION[^\]]*|LEGADO_EPUB_IMAGE:[^\]]*)\]\]/g;
const MAX_INLINE_CHAPTER_CHARS: number = 16 * 1024 * 1024;

export interface PluginExportBookResult {
  saved: boolean;
  fileName: string;
  exportedChapters: number;
  skippedChapters: number;
  truncated: boolean;
}

interface ExportChapterPayload {
  index: number;
  title: string;
  text: string;
  cached: boolean;
}

interface ExportAnnotationPayload {
  id: string;
  chapterIndex: number;
  chapterTitle: string;
  selectedText: string;
  noteText: string;
  color: string;
  createdAt: number;
}

export class PluginExporterBridge {
  static listExporters(): BoundPluginContribution<PluginExporterContribution>[] {
    return PluginRegistry.getInstance().getExporters();
  }

  static findExporter(
    pluginId: string,
    exporterId: string
  ): BoundPluginContribution<PluginExporterContribution> | null {
    return PluginExporterBridge.listExporters().find(
      (item: BoundPluginContribution<PluginExporterContribution>) =>
        item.plugin.manifest.id === pluginId && item.contribution.id === exporterId
    ) || null;
  }

  private static stripMarkers(raw: string): string {
    if (!raw) return '';
    return raw.replace(INTERNAL_MARKER_RE, '').trim();
  }

  private static async loadChapterText(
    db: AppDatabase,
    book: Book,
    chapter: BookChapter
  ): Promise<string> {
    const cached = await db.getCachedChapterContent(book.bookUrl, chapter.index, chapter);
    if (cached && cached.length > 0) {
      return PluginExporterBridge.stripMarkers(cached);
    }
    if (LocalBookService.isLocalBook(book)) {
      const localText = await LocalChapterContentLoader.load(book, chapter);
      if (localText && localText.length > 0) {
        return PluginExporterBridge.stripMarkers(localText);
      }
    }
    return '';
  }

  static async exportBook(
    uiContext: common.UIAbilityContext,
    pluginId: string,
    exporterId: string,
    book: Book
  ): Promise<PluginExportBookResult> {
    const bound = PluginExporterBridge.findExporter(pluginId, exporterId);
    if (!bound) {
      throw new Error('导出插件不存在或未启用');
    }

    const db = AppDatabase.getInstance();
    await db.initWithContext(uiContext);
    const allChapters: BookChapter[] = await db.getBookChapters(book.bookUrl);
    const chapters: ExportChapterPayload[] = [];
    let totalChars = 0;
    let exportedChapters = 0;
    let skippedChapters = 0;
    let truncated = false;

    for (let i = 0; i < allChapters.length; i++) {
      const ch = allChapters[i];
      const text = await PluginExporterBridge.loadChapterText(db, book, ch);
      if (!text) {
        skippedChapters++;
        continue;
      }
      if (totalChars + text.length > MAX_INLINE_CHAPTER_CHARS) {
        truncated = true;
        skippedChapters += (allChapters.length - i);
        break;
      }
      totalChars += text.length;
      exportedChapters++;
      chapters.push({
        index: ch.index,
        title: ch.title || `第 ${ch.index + 1} 章`,
        text,
        cached: true
      });
    }

    let annotations: ExportAnnotationPayload[] | undefined;
    if (bound.contribution.includeAnnotations && bound.plugin.manifest.permissions.includes('annotations.read')) {
      const rows = await db.getListedBookAnnotations(book.bookUrl);
      annotations = rows.map((a: BookAnnotation): ExportAnnotationPayload => ({
        id: `${a.id}`,
        chapterIndex: a.chapterIndex,
        chapterTitle: a.chapterName,
        selectedText: a.quote,
        noteText: a.note,
        color: a.color,
        createdAt: a.createTime || a.updateTime
      }));
    }

    const payload: Record<string, Object> = {};
    const bookMeta: Record<string, Object> = {};
    bookMeta['bookUrl'] = book.bookUrl;
    bookMeta['name'] = book.name;
    bookMeta['author'] = book.author;
    bookMeta['origin'] = book.origin;
    bookMeta['intro'] = book.intro || '';
    bookMeta['kind'] = book.kind || '';
    bookMeta['chapterCount'] = allChapters.length;
    payload['exporterId'] = bound.contribution.id;
    payload['book'] = bookMeta;
    payload['chapters'] = chapters;
    payload['cachedCount'] = exportedChapters;
    payload['skippedCount'] = skippedChapters;
    payload['totalCount'] = allChapters.length;
    payload['truncated'] = truncated;
    if (annotations !== undefined) {
      payload['annotations'] = annotations;
    }

    const res = await PluginRegistry.getInstance().invokePlugin<Object | null>(
      pluginId,
      bound.contribution.handler,
      payload,
      { cpuTimeoutMs: 12000, wallTimeoutMs: 180000, interactive: true }
    );

    const defaultExt = bound.contribution.extensions[0] || 'txt';
    const fallbackName = sanitizeExportFileName(`${book.name || 'book'}.${defaultExt}`, `book.${defaultExt}`);
    let outFileName = fallbackName;
    let outText: string | undefined;
    let outBytes: Uint8Array | undefined = res.bytes;
    let outAbsPath = '';

    if (typeof res.data === 'string') {
      outText = res.data;
    } else if (res.data && typeof res.data === 'object') {
      const obj = res.data as Record<string, Object | null>;
      if (typeof obj['fileName'] === 'string' && obj['fileName'].trim().length > 0) {
        outFileName = sanitizeExportFileName(String(obj['fileName']), fallbackName);
      }
      if (typeof obj['dataPath'] === 'string' && obj['dataPath'].trim().length > 0) {
        if (!bound.plugin.manifest.permissions.includes('storage')) {
          throw new Error('从 data/ 目录导出文件需要声明 "storage" 权限');
        }
        const rel = normalizeSafePluginRelPath(String(obj['dataPath']));
        if (!rel.startsWith('data/') || rel === 'data') {
          throw new Error('导出文件路径仅限于插件私有 data/ 目录');
        }
        outAbsPath = `${bound.plugin.installDir}/${rel}`;
        if (!fs.accessSync(outAbsPath)) {
          throw new Error('导出插件指定的 dataPath 文件不存在');
        }
      } else if (typeof obj['text'] === 'string') {
        outText = String(obj['text']);
      } else if (typeof obj['content'] === 'string') {
        outText = String(obj['content']);
      }
    }

    if (!outAbsPath && outText === undefined && (!outBytes || outBytes.byteLength === 0)) {
      throw new Error('导出插件未返回可保存的文本、二进制内容或 dataPath');
    }

    const opts = new picker.DocumentSaveOptions();
    opts.newFileNames = [outFileName];
    const uris = await saveDocuments(uiContext, opts);
    if (!uris || uris.length === 0 || !uris[0]) {
      return { saved: false, fileName: outFileName, exportedChapters, skippedChapters, truncated };
    }

    if (outAbsPath) {
      await copyFile(outAbsPath, uris[0]);
    } else if (outBytes && outBytes.byteLength > 0) {
      const tempPath = `${uiContext.cacheDir}/plugin_export_${Date.now()}_${outFileName}`;
      const fd = await fs.open(tempPath, fs.OpenMode.CREATE | fs.OpenMode.TRUNC | fs.OpenMode.WRITE_ONLY);
      try {
        const copy = outBytes.buffer.slice(outBytes.byteOffset, outBytes.byteOffset + outBytes.byteLength);
        await fs.write(fd.fd, copy);
      } finally {
        await fs.close(fd);
      }
      try {
        await copyFile(tempPath, uris[0]);
      } finally {
        try {
          if (fs.accessSync(tempPath)) fs.unlinkSync(tempPath);
        } catch (_) {}
      }
    } else {
      await writeTextFile(uiContext, uris[0], outText ?? '');
    }

    return { saved: true, fileName: outFileName, exportedChapters, skippedChapters, truncated };
  }
}
