import { Context } from '@kit.AbilityKit';
import { util } from '@kit.ArkTS';
import fs from '@ohos.file.fs';
import { PluginRegistry } from '@legado/pluginengine';
import { EpubHtmlConverter, EpubImageRef } from '../book/EpubHtmlConverter';
import { ReaderImageMarker } from '../book/ReaderImageMarker';

export interface PluginImportedChapter {
  title: string;
  content: string;
  sourcePath: string;
  imageOnly: boolean;
}

export interface PluginImportedPackage {
  title: string;
  author: string;
  intro: string;
  coverPath: string;
  extractRoot: string;
  isComic: boolean;
  chapters: PluginImportedChapter[];
  parserVersion: string;
}

interface RawPluginChapter {
  title?: string;
  html?: string;
  text?: string;
  images?: string[];
}

interface RawPluginImportResponse {
  title?: string;
  author?: string;
  intro?: string;
  coverAsset?: string;
  isComic?: boolean;
  chapters?: RawPluginChapter[];
  assetsBase64?: Record<string, string>;
}

export class PluginFormatImporterBridge {
  static supportedExtensions(): string[] {
    const exts: Set<string> = new Set();
    for (const item of PluginRegistry.getInstance().getFormatImporters()) {
      for (const e of item.contribution.extensions) {
        exts.add(e.toLowerCase());
      }
    }
    return Array.from(exts);
  }

  static hasImporter(extension: string): boolean {
    return PluginRegistry.getInstance().findFormatImporterByExtension(extension) !== null;
  }

  static parserVersionFor(extension: string): string {
    const found = PluginRegistry.getInstance().findFormatImporterByExtension(extension);
    if (!found) return 'plugin:none';
    return `plugin:${found.plugin.manifest.id}:${found.plugin.manifest.version}`;
  }

  static bookTypeFor(extension: string, txtType: number, epubType: number): number {
    const found = PluginRegistry.getInstance().findFormatImporterByExtension(extension);
    if (!found) return txtType;
    return found.contribution.bookType === 'text' ? txtType : epubType;
  }

  static async parsePackage(
    context: Context,
    extension: string,
    localFilePath: string,
    bookId: string
  ): Promise<PluginImportedPackage> {
    const found = PluginRegistry.getInstance().findFormatImporterByExtension(extension);
    if (!found) {
      throw new Error(`未找到支持 .${extension} 格式的已启用导入插件`);
    }

    const stat = await fs.stat(localFilePath);
    if (stat.size > 32 * 1024 * 1024) {
      throw new Error('插件格式导入单文件上限为 32 MiB');
    }
    const fd = await fs.open(localFilePath, fs.OpenMode.READ_ONLY);
    let rawBytes: Uint8Array;
    try {
      const ab = new ArrayBuffer(stat.size);
      if (stat.size > 0) await fs.read(fd.fd, ab);
      rawBytes = new Uint8Array(ab);
    } finally {
      await fs.close(fd);
    }

    const res = await PluginRegistry.getInstance().invokePlugin<RawPluginImportResponse>(
      found.plugin.manifest.id,
      found.contribution.handler,
      {
        extension,
        fileName: localFilePath.split('/').pop() || `book.${extension}`,
        byteLength: rawBytes.byteLength
      },
      {
        bytes: rawBytes,
        cpuTimeoutMs: 12000,
        wallTimeoutMs: 60000
      }
    );

    const payload: RawPluginImportResponse = res.data || {};
    const extractRoot = `${context.filesDir}/local_books/${bookId}_${stat.mtime}`;
    try {
      if (fs.accessSync(extractRoot)) await fs.rmdir(extractRoot);
    } catch (_) {}
    await fs.mkdir(extractRoot, true);

    let sliceStart = Date.now();
    const yieldIfBusy = async (): Promise<void> => {
      if (Date.now() - sliceStart < 16) return;
      await new Promise<void>((resolve: () => void): void => {
        setTimeout(resolve, 0);
      });
      sliceStart = Date.now();
    };
    const writeBytesAsync = async (targetPath: string, bytes: Uint8Array): Promise<void> => {
      const file = await fs.open(targetPath, fs.OpenMode.CREATE | fs.OpenMode.TRUNC | fs.OpenMode.WRITE_ONLY);
      try {
        const ab: ArrayBuffer = (bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength)
          ? bytes.buffer as ArrayBuffer
          : bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
        if (ab.byteLength > 0) await fs.write(file.fd, ab);
      } finally {
        await fs.close(file);
      }
    };

    const assetsMap = payload.assetsBase64 || {};
    const b64Helper = new util.Base64Helper();
    for (const relName of Object.keys(assetsMap)) {
      const safeName = relName.replace(/[^a-zA-Z0-9._-]/g, '_');
      if (!safeName) continue;
      const assetBytes = b64Helper.decodeSync(assetsMap[relName]);
      await writeBytesAsync(`${extractRoot}/${safeName}`, assetBytes);
      await yieldIfBusy();
    }

    let coverPath = '';
    if (payload.coverAsset) {
      const safeCover = payload.coverAsset.replace(/[^a-zA-Z0-9._-]/g, '_');
      const candidate = `${extractRoot}/${safeCover}`;
      try {
        if (fs.accessSync(candidate)) coverPath = candidate;
      } catch (_) {}
    }

    const chapters: PluginImportedChapter[] = [];
    const rawChapters = Array.isArray(payload.chapters) ? payload.chapters : [];
    const encoder = new util.TextEncoder();

    for (let i = 0; i < rawChapters.length; i++) {
      const ch = rawChapters[i];
      const chTitle = (ch.title || `第 ${i + 1} 章`).trim();
      if (Array.isArray(ch.images) && ch.images.length > 0) {
        const resolvedMarkers: string[] = [];
        const chDir = `${extractRoot}/c${String(i + 1).padStart(4, '0')}`;
        await fs.mkdir(chDir, true);
        for (const imgRel of ch.images) {
          const safeImg = imgRel.replace(/[^a-zA-Z0-9._-]/g, '_');
          const srcPath = `${extractRoot}/${safeImg}`;
          const dstPath = `${chDir}/${safeImg}`;
          try {
            if (fs.accessSync(srcPath)) {
              await fs.copyFile(srcPath, dstPath);
              resolvedMarkers.push(ReaderImageMarker.create(dstPath));
            }
          } catch (_) {}
          await yieldIfBusy();
        }
        chapters.push({
          title: chTitle,
          content: resolvedMarkers.join('\n\n'),
          sourcePath: chDir,
          imageOnly: true
        });
      } else {
        const htmlDoc = ch.html
          ? `<html><body>${ch.html}</body></html>`
          : `<html><body>${String(ch.text || '')
              .split(/\r?\n/)
              .map((line: string) => `<p>${line.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')}</p>`)
              .join('')}</body></html>`;
        const chFile = `${extractRoot}/ch_${String(i + 1).padStart(4, '0')}.xhtml`;
        const encoded = encoder.encodeInto(htmlDoc);
        await writeBytesAsync(chFile, encoded);
        const converted = EpubHtmlConverter.convert(htmlDoc, (src: string): EpubImageRef | null => {
          const clean = src.replace(/^\.\//, '');
          const abs = `${extractRoot}/${clean}`;
          try {
            if (fs.accessSync(abs)) {
              const ref = new EpubImageRef();
              ref.path = abs;
              return ref;
            }
          } catch (_) {}
          return null;
        });
        chapters.push({
          title: chTitle,
          content: converted.content || (ch.text || ''),
          sourcePath: chFile,
          imageOnly: false
        });
      }
      await yieldIfBusy();
    }

    return {
      title: (payload.title || '').trim(),
      author: (payload.author || '').trim(),
      intro: (payload.intro || '').trim(),
      coverPath,
      extractRoot,
      isComic: Boolean(payload.isComic || found.contribution.bookType === 'comic'),
      chapters,
      parserVersion: `plugin:${found.plugin.manifest.id}:${found.plugin.manifest.version}`
    };
  }
}
