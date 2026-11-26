/** 媒体流加密描述符（目前支持 ISO/IEC 23001-7 CENC AES-128-CTR）。密钥只停留在内存会话里，不落库不写日志。 */
export class MediaDrmSpec {
  algorithm: 'cenc' = 'cenc';
  keyHex: string = '';

  constructor(algorithm: 'cenc', keyHex: string) {
    this.algorithm = algorithm;
    this.keyHex = keyHex;
  }
}

const MAX_DRM_ENTRIES: number = 64;
const CENC_KEY_HEX_RE: RegExp = /^[0-9a-f]{32}$/i;

/**
 * 进程内临时媒体 DRM 密钥表（URL -> MediaDrmSpec）。
 * 用于在不把密钥写进章节缓存数据库或书源规则字符串的前提下，把插件返回的 CENC 密钥安全递交给播放器和离线下载器。
 */
export class MediaDrmRegistry {
  private static entries: Map<string, MediaDrmSpec> = new Map();

  static parse(raw: Object | null | undefined): MediaDrmSpec | null {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    const rec = raw as Record<string, Object | null | undefined>;
    const alg = String(rec['algorithm'] || '').trim().toLowerCase();
    const keyHex = String(rec['keyHex'] || '').trim().toLowerCase();
    if (alg !== 'cenc' && alg !== 'cenc-aes-ctr') return null;
    if (!CENC_KEY_HEX_RE.test(keyHex)) return null;
    return new MediaDrmSpec('cenc', keyHex);
  }

  static remember(url: string, drm: MediaDrmSpec | null | undefined): void {
    const cleanUrl = (url || '').trim();
    if (!cleanUrl) return;
    if (!drm || !CENC_KEY_HEX_RE.test(drm.keyHex)) {
      MediaDrmRegistry.entries.delete(cleanUrl);
      return;
    }
    MediaDrmRegistry.entries.delete(cleanUrl);
    MediaDrmRegistry.entries.set(cleanUrl, new MediaDrmSpec('cenc', drm.keyHex.toLowerCase()));
    while (MediaDrmRegistry.entries.size > MAX_DRM_ENTRIES) {
      const oldest = MediaDrmRegistry.entries.keys().next().value as string | undefined;
      if (!oldest) break;
      MediaDrmRegistry.entries.delete(oldest);
    }
  }

  static lookup(url: string): MediaDrmSpec | null {
    const cleanUrl = (url || '').trim();
    if (!cleanUrl) return null;
    const hit = MediaDrmRegistry.entries.get(cleanUrl);
    return hit ? new MediaDrmSpec(hit.algorithm, hit.keyHex) : null;
  }

  static clear(): void {
    MediaDrmRegistry.entries.clear();
  }
}
