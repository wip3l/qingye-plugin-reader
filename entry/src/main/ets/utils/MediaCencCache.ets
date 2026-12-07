import fs from '@ohos.file.fs';
import http from '@ohos.net.http';
import { digestHashHex } from '@legado/sourceengine';
import { MediaDrmSpec } from '../core/book/MediaDrmRegistry';
import { Mp4CencDecryptTask } from '../core/concurrency/Mp4CencDecryptTask';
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
 * 下载加密 MP4/M4A → 通过原生后台线程（Mp4CencDecryptTask）按滑动窗口原位解密成标准明文文件 → 供 AVPlayer（fdSrc）直接播放。
 * 密钥仅在内存中使用，文件名仅含 SHA-256 摘要，不泄露密钥与上游地址；总占用上限 256 MiB，按最久未用清理。
 */
export class MediaCencCache {
  private static readonly inFlight: Map<string, Promise<string>> = new Map();
  /** 共用同一次下载的各个调用方的取消判断；全部取消了才真正取消这次下载。 */
  private static readonly inFlightWaiters: Map<string, Array<() => boolean>> = new Map();
  private static tempSeq: number = 0;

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
    isCancelled?: () => boolean,
    retried: boolean = false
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

    const waiter: () => boolean = isCancelled || ((): boolean => false);
    const existing = MediaCencCache.inFlight.get(targetPath);
    if (existing) {
      // 加入进行中的下载：只要还有一个调用方要它就不取消；先来的调用方取消了也不连累后来的。
      MediaCencCache.inFlightWaiters.get(targetPath)?.push(waiter);
      try {
        const path = await existing;
        if (waiter()) throw new Error('媒体加载已取消');
        return path;
      } catch (error) {
        // 加入时那次下载已经按“全部取消”停下了：自己没取消就让出一拍后重新下载一次。
        if (waiter() || retried || !MediaCencCache.isCancelError(error as Object)) throw error as Error;
        await new Promise<void>((resolve) => setTimeout(resolve, 0));
        return await MediaCencCache.prepareFile(url, headers, drm, mediaKind, isCancelled, true);
      }
    }

    const waiters: Array<() => boolean> = [waiter];
    const sharedCancelled = (): boolean => waiters.every((fn: () => boolean): boolean => fn());
    const task = MediaCencCache.downloadAndDecrypt(url, headers, drm, targetPath, dir, sharedCancelled);
    MediaCencCache.inFlight.set(targetPath, task);
    MediaCencCache.inFlightWaiters.set(targetPath, waiters);
    try {
      const path = await task;
      if (waiter()) throw new Error('媒体加载已取消');
      return path;
    } finally {
      if (MediaCencCache.inFlight.get(targetPath) === task) {
        MediaCencCache.inFlight.delete(targetPath);
        MediaCencCache.inFlightWaiters.delete(targetPath);
      }
    }
  }

  private static isCancelError(error: Object): boolean {
    return error instanceof Error && error.message === '媒体加载已取消';
  }

  private static async downloadAndDecrypt(
    url: string,
    headers: Record<string, string>,
    drm: MediaDrmSpec,
    targetPath: string,
    dir: string,
    isCancelled?: () => boolean
  ): Promise<string> {
    const seq = ++MediaCencCache.tempSeq;
    const tmpEncPath = `${targetPath}.${Date.now()}.${seq}.enc`;
    try {
      await MediaCencCache.downloadToFile(url, headers, tmpEncPath, isCancelled);
      if (isCancelled && isCancelled()) {
        throw new Error('媒体加载已取消');
      }
      const stat = await fs.stat(tmpEncPath);
      if (stat.size <= 0) {
        throw new Error('媒体文件为空');
      }
      if (stat.size > MAX_SINGLE_MEDIA_BYTES) {
        throw new Error('加密媒体文件超过 200 MiB 上限');
      }
      // 在原生后台线程直接原位解密临时文件，不阻塞 UI 主线程，也不把整份视频读入 ArkTS 堆内存。
      await Mp4CencDecryptTask.decryptFile(tmpEncPath, drm.keyHex);
      if (isCancelled && isCancelled()) {
        throw new Error('媒体加载已取消');
      }
      if (fs.accessSync(targetPath)) {
        try { fs.unlinkSync(targetPath); } catch (_) {}
      }
      fs.renameSync(tmpEncPath, targetPath);
      MediaCencCache.evictIfNeeded(dir, targetPath);
      return targetPath;
    } finally {
      MediaCencCache.safeUnlink(tmpEncPath);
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
          // 取消了就断开连接，不再把剩下的（最多 200 MiB）白白下完。
          try { client.destroy(); } catch (_) {}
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
      let status = 0;
      try {
        status = await client.requestInStream(url, {
          method: http.RequestMethod.GET,
          header: reqHeaders,
          connectTimeout: CONNECT_TIMEOUT_MS,
          readTimeout: streamReadTimeout(60000, 30 * 60 * 1000),
          usingCache: false
        });
      } catch (requestError) {
        // 取消时主动断开会让请求报错，这时按取消处理。
        if (state.error) throw state.error;
        throw requestError as Error;
      }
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
