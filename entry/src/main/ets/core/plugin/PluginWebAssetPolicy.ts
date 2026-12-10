import { normalizeSafePluginRelPath } from '@legado/pluginengine';

export const PLUGIN_VIRTUAL_ORIGIN: string = 'https://plugin.qingye.local';
/**
 * 主题壁纸单独放在另一个虚拟源下：对插件页面是跨源图片，CSS 背景与 <img> 能显示，
 * 但画进 canvas 会被污染、fetch 没有 CORS 头读不到，插件脚本拿不到像素（主题包里可能是用户自己的照片）。
 */
export const THEME_WALLPAPER_ORIGIN: string = 'https://theme.qingye.local';
const THEME_WALLPAPER_PATH: string = '/wallpaper';

export interface ResolvedPluginWebAsset {
  pluginId: string;
  relPath: string;
  mimeType: string;
}

export interface ResolvedPluginProxyImage {
  pluginId: string;
  targetUrl: string;
  headers?: Record<string, string>;
}

const PROXY_IMAGE_SEGMENT: string = '__proxy_image';
const ALLOWED_PROXY_HEADER_NAMES: ReadonlySet<string> = new Set<string>([
  'accept',
  'accept-language',
  'referer',
  'origin',
  'user-agent',
  'authorization'
]);

const MIME_BY_EXT: ReadonlyMap<string, string> = new Map<string, string>([
  ['html', 'text/html; charset=utf-8'],
  ['htm', 'text/html; charset=utf-8'],
  ['css', 'text/css; charset=utf-8'],
  ['js', 'application/javascript; charset=utf-8'],
  ['mjs', 'application/javascript; charset=utf-8'],
  ['json', 'application/json; charset=utf-8'],
  ['svg', 'image/svg+xml'],
  ['png', 'image/png'],
  ['jpg', 'image/jpeg'],
  ['jpeg', 'image/jpeg'],
  ['webp', 'image/webp'],
  ['gif', 'image/gif'],
  ['woff2', 'font/woff2'],
  ['woff', 'font/woff'],
  ['ttf', 'font/ttf'],
  ['txt', 'text/plain; charset=utf-8'],
  ['wasm', 'application/wasm']
]);

export class PluginWebAssetPolicy {
  static buildPanelUrl(pluginId: string, panelRelPath: string): string {
    const cleanRel = normalizeSafePluginRelPath(panelRelPath);
    return `${PLUGIN_VIRTUAL_ORIGIN}/${encodeURIComponent(pluginId)}/${cleanRel}`;
  }

  static buildProxyImageUrl(pluginId: string, targetUrl: string, headers?: Record<string, string>): string {
    const trimmed = (targetUrl || '').trim();
    if (!pluginId || !/^https?:\/\//i.test(trimmed)) return '';
    let out = `${PLUGIN_VIRTUAL_ORIGIN}/${encodeURIComponent(pluginId)}/${PROXY_IMAGE_SEGMENT}?url=${encodeURIComponent(trimmed)}`;
    if (headers && typeof headers === 'object' && !Array.isArray(headers)) {
      const clean: Record<string, string> = {};
      let count = 0;
      for (const k of Object.keys(headers)) {
        if (count >= 6) break;
        const lower = k.trim().toLowerCase();
        const val = String(headers[k] ?? '').replace(/[\r\n\0]/g, '').trim();
        if (ALLOWED_PROXY_HEADER_NAMES.has(lower) && val) {
          clean[k.trim()] = val;
          count++;
        }
      }
      if (count > 0) {
        out += `&headers=${encodeURIComponent(JSON.stringify(clean))}`;
      }
    }
    return out;
  }

  static resolveProxyImage(url: string, expectedPluginId: string): ResolvedPluginProxyImage | null {
    if (!url || !expectedPluginId) return null;
    const prefix = `${PLUGIN_VIRTUAL_ORIGIN}/`;
    if (!url.startsWith(prefix)) return null;

    let rest = url.slice(prefix.length);
    const hashIdx = rest.indexOf('#');
    if (hashIdx >= 0) rest = rest.slice(0, hashIdx);
    const queryIdx = rest.indexOf('?');
    if (queryIdx < 0) return null;

    const pathPart = rest.slice(0, queryIdx);
    const queryPart = rest.slice(queryIdx + 1);
    const slashIdx = pathPart.indexOf('/');
    if (slashIdx <= 0) return null;

    let decodedId = '';
    try {
      decodedId = decodeURIComponent(pathPart.slice(0, slashIdx));
    } catch (_) {
      return null;
    }
    if (decodedId !== expectedPluginId) return null;
    if (pathPart.slice(slashIdx + 1) !== PROXY_IMAGE_SEGMENT) return null;

    let rawTarget = '';
    let rawHeaders = '';
    for (const seg of queryPart.split('&')) {
      if (!seg) continue;
      const eq = seg.indexOf('=');
      const k = eq >= 0 ? seg.slice(0, eq) : seg;
      const v = eq >= 0 ? seg.slice(eq + 1) : '';
      try {
        if (k === 'url') rawTarget = decodeURIComponent(v).trim();
        else if (k === 'headers') rawHeaders = decodeURIComponent(v).trim();
      } catch (_) {
        return null;
      }
    }
    if (!/^https?:\/\//i.test(rawTarget) || rawTarget.length > 4096) return null;

    let headers: Record<string, string> | undefined;
    if (rawHeaders && rawHeaders.length <= 2048) {
      try {
        const parsed = JSON.parse(rawHeaders) as Record<string, unknown>;
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          const clean: Record<string, string> = {};
          let count = 0;
          for (const k of Object.keys(parsed)) {
            if (count >= 6) break;
            const lower = k.trim().toLowerCase();
            const val = String(parsed[k] ?? '').replace(/[\r\n\0]/g, '').trim();
            if (ALLOWED_PROXY_HEADER_NAMES.has(lower) && val) {
              clean[k.trim()] = val;
              count++;
            }
          }
          if (count > 0) headers = clean;
        }
      } catch (_) {
        return null;
      }
    }

    return {
      pluginId: decodedId,
      targetUrl: rawTarget,
      headers
    };
  }

  static allowsNavigation(url: string, expectedPluginId: string): boolean {
    if (!url) return false;
    if (url === 'about:blank' || url === 'about:srcdoc') return true;
    const resolved = PluginWebAssetPolicy.resolveVirtualAsset(url, expectedPluginId);
    return resolved !== null;
  }

  /** 面板注入的壁纸地址；v 只用来让主题切换后浏览器缓存失效，取图时宿主总是读当前生效的那张。 */
  static themeWallpaperUrl(version: string): string {
    return `${THEME_WALLPAPER_ORIGIN}${THEME_WALLPAPER_PATH}?v=${encodeURIComponent(version || '0')}`;
  }

  static isThemeWallpaperUrl(url: string): boolean {
    const base = `${THEME_WALLPAPER_ORIGIN}${THEME_WALLPAPER_PATH}`;
    if (!url || !url.startsWith(base)) return false;
    const rest = url.slice(base.length);
    return rest === '' || rest.startsWith('?');
  }

  static allowsImageProxyRequest(method: string, secFetchDest: string, accept: string): boolean {
    const normalizedMethod = (method || '').trim().toUpperCase();
    if (normalizedMethod && normalizedMethod !== 'GET') {
      return false;
    }
    const dest = (secFetchDest || '').trim().toLowerCase();
    if (dest) {
      return dest === 'image';
    }
    const acc = (accept || '').trim().toLowerCase();
    if (acc) {
      return /(?:^|,)\s*image\//.test(acc);
    }
    return false;
  }

  static allowsInlineDataUrl(url: string): boolean {
    const trimmed = url.trim().toLowerCase();
    return (
      trimmed.startsWith('data:image/png;') ||
      trimmed.startsWith('data:image/jpeg;') ||
      trimmed.startsWith('data:image/webp;') ||
      trimmed.startsWith('data:image/gif;') ||
      trimmed.startsWith('data:image/svg+xml;')
    );
  }

  static resolveVirtualAsset(url: string, expectedPluginId: string): ResolvedPluginWebAsset | null {
    if (!url || !expectedPluginId) return null;
    const prefix = `${PLUGIN_VIRTUAL_ORIGIN}/`;
    if (!url.startsWith(prefix)) return null;

    let rest = url.slice(prefix.length);
    const hashIdx = rest.indexOf('#');
    if (hashIdx >= 0) rest = rest.slice(0, hashIdx);
    const queryIdx = rest.indexOf('?');
    if (queryIdx >= 0) rest = rest.slice(0, queryIdx);

    const slashIdx = rest.indexOf('/');
    if (slashIdx <= 0) return null;

    let decodedId = '';
    let decodedRel = '';
    try {
      decodedId = decodeURIComponent(rest.slice(0, slashIdx));
      decodedRel = decodeURIComponent(rest.slice(slashIdx + 1));
    } catch (_) {
      return null;
    }
    if (decodedId !== expectedPluginId) return null;

    let cleanRel = '';
    try {
      cleanRel = normalizeSafePluginRelPath(decodedRel);
    } catch (_) {
      return null;
    }

    // Only allow static assets (or explicitly declared root HTML panels), never data/ or main scripts!
    if (cleanRel.startsWith('data/') || cleanRel === 'manifest.json') {
      return null;
    }
    const dotIdx = cleanRel.lastIndexOf('.');
    const ext = dotIdx >= 0 ? cleanRel.slice(dotIdx + 1).toLowerCase() : '';
    const mimeType = MIME_BY_EXT.get(ext);
    if (!mimeType) return null;
    if (!cleanRel.startsWith('assets/') && ext !== 'html' && ext !== 'htm') {
      return null;
    }

    return {
      pluginId: decodedId,
      relPath: cleanRel,
      mimeType
    };
  }
}
