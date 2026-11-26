import fs from '@ohos.file.fs';
import http from '@ohos.net.http';
import { digestHashHex } from '@legado/sourceengine';
import { MediaDrmSpec } from '../core/book/MediaDrmRegistry';
import { Mp4CencDecryptor } from '../core/book/Mp4CencDecryptor';
import { streamReadTimeout } from '../platform/HttpTimeouts';

const MAX_CACHE_BYTES: number = 256 * 1024 * 1024;
const MAX_SINGLE_MEDIA_BYTES: number = 200 * 1024 * 1024;
const CONNECT_TIMEOUT_MS: number = 15000;

// 下载回调里改写的状态放进对象：闭包里赋值的局部变量会被收窄成初始的 null，throw 处就不合 ArkTS 规则了。
interface DownloadState {
  offset: number;
  error: Error | null;
}

interface CacheEntryStat {
  path: string;
  size: number;
  mtime: number;
}

/**
 * CENC 加密媒体流本机解密缓存：
 * 下载加密 MP4/M4A → 使用 Mp4CencDecryptor 原位解密成标准明文文件 → 供 AVPlayer（fdSrc）直接播放。
 * 密钥仅在内存中使用，文件名仅含 SHA-256 摘要，不泄露密钥与上游地址；总占用上限 256 MiB，按最久未用清理。
 */
export class MediaCencCache {
  private static readonly inFlight: Map<string, Promise<string>> = new Map();

  static directory(): string {
    const cacheDir = AppStorage.get<string>('appCacheDir') || '';
    if (cacheDir) return `${cacheDir}/cenc_media`;
    const filesDir = AppStorage.get<string>('appFilesDir') || '';
    return filesDir ? `${filesDir}/cenc_media` : '';
  }

  static async prepareFile(
    url: string,
    headers: Record<string, string>,
    drm: MediaDrmSpec,
    mediaKind: 'audio' | 'video',
    isCancelled?: () => boolean
  ): Promise<string> {
    if (drm.algorithm !== 'cenc' || !/^[0-9a-f]{32}$/i.test(drm.keyHex)) {
      throw new Error('不支持的媒体加密格式或密钥无效');
    }
    const dir = MediaCencCache.directory();
    if (!dir) throw new Error('媒体解密缓存目录不可用');
    if (!fs.accessSync(dir)) fs.mkdirSync(dir, true);

    const ext = mediaKind === 'video' ? 'mp4' : 'm4a';
    const cacheKey = digestHashHex('SHA256', `${mediaKind}\n${url}\n${drm.algorithm}\n${drm.keyHex.toLowerCase()}`);
    const targetPath = `${dir}/${cacheKey}.${ext}`;

    if (fs.accessSync(targetPath)) {
      try {
        if (fs.statSync(targetPath).size > 0) {
          return targetPath;
        }
      } catch (_) {}
    }

    const existing = MediaCencCache.inFlight.get(targetPath);
    if (existing) {
      return await existing;
    }

    const task = MediaCencCache.downloadAndDecrypt(url, headers, drm, targetPath, dir, isCancelled);
    MediaCencCache.inFlight.set(targetPath, task);
    try {
      return await task;
    } finally {
      if (MediaCencCache.inFlight.get(targetPath) === task) {
        MediaCencCache.inFlight.delete(targetPath);
      }
    }
  }

  private static async downloadAndDecrypt(
    url: string,
    headers: Record<string, string>,
    drm: MediaDrmSpec,
    targetPath: string,
    dir: string,
    isCancelled?: () => boolean
  ): Promise<string> {
    const tmpEncPath = `${targetPath}.${Date.now()}.enc`;
    const tmpDecPath = `${targetPath}.${Date.now()}.dec`;
    try {
      await MediaCencCache.downloadToFile(url, headers, tmpEncPath, isCancelled);
      if (isCancelled && isCancelled()) {
        throw new Error('媒体加载已取消');
      }
      const rawBytes = await MediaCencCache.readAllBytes(tmpEncPath);
      if (rawBytes.byteLength === 0) {
        throw new Error('媒体文件为空');
      }
      if (isCancelled && isCancelled()) {
        throw new Error('媒体加载已取消');
      }
      Mp4CencDecryptor.decryptInPlace(rawBytes, drm.keyHex);
      await MediaCencCache.writeAllBytes(tmpDecPath, rawBytes);
      if (fs.accessSync(targetPath)) {
        try { fs.unlinkSync(targetPath); } catch (_) {}
      }
      fs.renameSync(tmpDecPath, targetPath);
      MediaCencCache.evictIfNeeded(dir, targetPath);
      return targetPath;
    } finally {
      MediaCencCache.safeUnlink(tmpEncPath);
      MediaCencCache.safeUnlink(tmpDecPath);
    }
  }

  private static async downloadToFile(
    url: string,
    headers: Record<string, string>,
    destPath: string,
    isCancelled?: () => boolean
  ): Promise<void> {
    const out = await fs.open(destPath, fs.OpenMode.CREATE | fs.OpenMode.TRUNC | fs.OpenMode.WRITE_ONLY);
    const client = http.createHttp();
    const state: DownloadState = { offset: 0, error: null };
    try {
      const reqHeaders: Record<string, string> = {};
      if (headers) {
        for (const k of Object.keys(headers)) {
          reqHeaders[k] = headers[k];
        }
      }
      client.on('dataReceive', (chunk: ArrayBuffer): void => {
        if (state.error || !chunk || chunk.byteLength === 0) return;
        if (isCancelled && isCancelled()) {
          state.error = new Error('媒体加载已取消');
          return;
        }
        if (state.offset + chunk.byteLength > MAX_SINGLE_MEDIA_BYTES) {
          state.error = new Error('加密媒体文件超过 200 MiB 上限');
          return;
        }
        try {
          fs.writeSync(out.fd, chunk, { offset: state.offset });
          state.offset += chunk.byteLength;
        } catch (err) {
          state.error = err instanceof Error ? err : new Error(String(err));
        }
      });
      const status = await client.requestInStream(url, {
        method: http.RequestMethod.GET,
        header: reqHeaders,
        connectTimeout: CONNECT_TIMEOUT_MS,
        readTimeout: streamReadTimeout(60000, 30 * 60 * 1000),
        usingCache: false
      });
      if (state.error) throw state.error;
      if (status < 200 || status >= 300) {
        throw new Error(`加密媒体下载失败（HTTP ${status}）`);
      }
      if (state.offset <= 0) {
        throw new Error('加密媒体下载返回空数据');
      }
    } finally {
      try { client.off('dataReceive'); } catch (_) {}
      try { client.destroy(); } catch (_) {}
      try { await fs.close(out); } catch (_) {}
    }
  }

  private static async readAllBytes(filePath: string): Promise<Uint8Array> {
    const stat = await fs.stat(filePath);
    if (stat.size <= 0) return new Uint8Array(0);
    if (stat.size > MAX_SINGLE_MEDIA_BYTES) {
      throw new Error('加密媒体文件超过 200 MiB 上限');
    }
    const fd = await fs.open(filePath, fs.OpenMode.READ_ONLY);
    try {
      const buf = new ArrayBuffer(stat.size);
      await fs.read(fd.fd, buf);
      return new Uint8Array(buf);
    } finally {
      await fs.close(fd);
    }
  }

  private static async writeAllBytes(filePath: string, data: Uint8Array): Promise<void> {
    const fd = await fs.open(filePath, fs.OpenMode.CREATE | fs.OpenMode.TRUNC | fs.OpenMode.WRITE_ONLY);
    try {
      const copy = data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) as ArrayBuffer;
      await fs.write(fd.fd, copy);
    } finally {
      await fs.close(fd);
    }
  }

  private static evictIfNeeded(dir: string, keepPath: string): void {
    try {
      const names = fs.listFileSync(dir);
      const entries: CacheEntryStat[] = [];
      let total = 0;
      for (const name of names) {
        const p = `${dir}/${name}`;
        if (name.endsWith('.enc') || name.endsWith('.dec')) continue;
        try {
          const st = fs.statSync(p);
          total += st.size;
          if (p !== keepPath) {
            entries.push({ path: p, size: st.size, mtime: st.mtime });
          }
        } catch (_) {}
      }
      if (total <= MAX_CACHE_BYTES) return;
      entries.sort((a: CacheEntryStat, b: CacheEntryStat): number => a.mtime - b.mtime);
      for (const entry of entries) {
        if (total <= MAX_CACHE_BYTES) break;
        MediaCencCache.safeUnlink(entry.path);
        total -= entry.size;
      }
    } catch (_) {}
  }

  private static safeUnlink(filePath: string): void {
    try {
      if (filePath && fs.accessSync(filePath)) fs.unlinkSync(filePath);
    } catch (_) {}
  }
}
