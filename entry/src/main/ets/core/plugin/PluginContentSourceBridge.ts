import {
  Book,
  BookChapter,
  BookFieldSanitizer,
  BookSource,
  BookTypeSupport,
  BookUrlResolver,
  SearchBook
} from '@legado/sourceengine';
import {
  InstalledPluginRecord,
  parsePluginShadowSourceUrl,
  PluginContentSourceContribution,
  PluginEngineHost,
  PluginRegistry,
  resolveManifestContentSource
} from '@legado/pluginengine';
import { ExploreEntry } from '../book/ExploreCoordinator';
import { MediaDrmRegistry, MediaDrmSpec } from '../book/MediaDrmRegistry';

/** 为什么取这一章：正要看 / 听、提前取、用户要求重新获取、缓存或下载。只供插件参考。 */
export type PluginContentIntent = 'open' | 'prefetch' | 'refresh' | 'download';

export interface PluginContentResult {
  kind: 'text' | 'images' | 'audio' | 'video';
  text: string;
  images: string[];
  videoPage?: string;
  mediaHeaders?: Record<string, string>;
  drm?: MediaDrmSpec;
  expiresAt?: number;
}

export interface PluginBookExtraEntry {
  key: string;
  value: string;
}

export interface PluginCoverSpec {
  address: string;
  sourceUrl: string;
  headers: Record<string, string>;
  needsDecode: boolean;
}

export interface PluginExplorePageResult {
  books: SearchBook[];
  total?: number;
  pageCount?: number;
  hasMore?: boolean;
}

export class PluginContentSourceBridge {
  static readonly PLUGIN_COVER_MARKER: string = '#plugin-cover-v1=';

  static isPluginSource(source: BookSource | null | undefined): boolean {
    return Boolean(source && source.bookSourceUrl && source.bookSourceUrl.startsWith('plugin://'));
  }

  /**
   * 这个书源能不能在应用发现页展示：普通书源一律可以；插件内容源要清单声明了 hasExplore。
   * hasExplore: false 的插件源也有发现地址（给插件自己的 source.explore 用），书源管理里「启用发现」不能把它放进发现页。
   */
  static discoverAllowed(source: BookSource | null | undefined): boolean {
    if (!source || !PluginContentSourceBridge.isPluginSource(source)) return true;
    const parsed = parsePluginShadowSourceUrl(source.bookSourceUrl);
    const rec = PluginRegistry.getInstance().getPlugin(parsed.pluginId);
    if (!rec) return false;
    const entry = resolveManifestContentSource(rec.manifest, parsed.sourceId);
    return !!entry && entry.contribution.hasExplore === true;
  }

  static isEncodedPluginCover(raw: string): boolean {
    return Boolean(raw && raw.includes(PluginContentSourceBridge.PLUGIN_COVER_MARKER));
  }

  static encodePluginCoverUrl(
    rawUrl: string,
    shadowSourceUrl: string,
    headers: Record<string, string> | null = null,
    needsDecode: boolean = false
  ): string {
    const trimmed = (rawUrl || '').trim();
    if (!/^https?:\/\//i.test(trimmed) || !shadowSourceUrl.startsWith('plugin://')) {
      return rawUrl;
    }
    const cleanHeaders = headers ? PluginContentSourceBridge.sanitizeCoverHeaders(headers) : null;
    if (!needsDecode && !cleanHeaders) {
      return trimmed;
    }
    const base = trimmed.split('#')[0];
    let encoded = `${base}${PluginContentSourceBridge.PLUGIN_COVER_MARKER}${encodeURIComponent(shadowSourceUrl)}`;
    if (needsDecode) {
      encoded += '&decode=1';
    }
    if (cleanHeaders) {
      encoded += `&headers=${encodeURIComponent(JSON.stringify(cleanHeaders))}`;
    }
    return encoded.length <= 8192 ? encoded : trimmed;
  }

  static parseEncodedPluginCover(raw: string): PluginCoverSpec | null {
    if (!raw || raw.length > 8192) return null;
    const markerIdx = raw.indexOf(PluginContentSourceBridge.PLUGIN_COVER_MARKER);
    if (markerIdx < 0) return null;
    const address = raw.slice(0, markerIdx).trim();
    if (!/^https?:\/\//i.test(address)) return null;
    const tail = raw.slice(markerIdx + PluginContentSourceBridge.PLUGIN_COVER_MARKER.length);
    const parts = tail.split('&');
    let sourceUrl = '';
    try {
      sourceUrl = decodeURIComponent(parts[0] || '').trim();
    } catch (_) {
      return null;
    }
    if (!sourceUrl.startsWith('plugin://')) return null;

    let needsDecode = false;
    let headers: Record<string, string> = {};
    for (let i = 1; i < parts.length; i++) {
      const seg = parts[i];
      if (seg === 'decode=1') {
        needsDecode = true;
      } else if (seg.startsWith('headers=')) {
        try {
          const parsed = JSON.parse(decodeURIComponent(seg.slice('headers='.length))) as Record<string, unknown>;
          const clean = PluginContentSourceBridge.sanitizeCoverHeaders(parsed);
          if (clean) headers = clean;
        } catch (_) {
          return null;
        }
      }
    }
    return { address, sourceUrl, headers, needsDecode };
  }

  static async fetchAndDecodeCoverBytes(raw: string): Promise<Uint8Array | null> {
    const spec = PluginContentSourceBridge.parseEncodedPluginCover(raw);
    if (!spec) return null;
    if (!PluginEngineHost.isInstalled() || !PluginEngineHost.port().isWebParseEnabled()) {
      return null;
    }
    const parsed = parsePluginShadowSourceUrl(spec.sourceUrl);
    const registry = PluginRegistry.getInstance();
    const rec = registry.getPlugin(parsed.pluginId);
    const resolved = rec ? resolveManifestContentSource(rec.manifest, parsed.sourceId) : null;
    if (!rec || !rec.enabled || !resolved) return null;

    const rawBytes = await registry.fetchPluginHttpBytes(
      rec.manifest.id,
      spec.address,
      Object.keys(spec.headers).length > 0 ? spec.headers : undefined,
      15000
    );
    if (!rawBytes || rawBytes.byteLength === 0) return null;
    if (spec.needsDecode && resolved.contribution.handlers.decodeCover) {
      const decoded = await registry.invokePlugin<unknown>(
        rec.manifest.id,
        resolved.contribution.handlers.decodeCover,
        {
          url: spec.address,
          sourceId: resolved.sourceId,
          mediaType: resolved.contribution.mediaType
        },
        { bytes: rawBytes, cpuTimeoutMs: 4000, wallTimeoutMs: 15000, interactive: false }
      );
      return decoded.bytes && decoded.bytes.byteLength > 0 ? decoded.bytes : rawBytes;
    }
    return rawBytes;
  }

  static pluginIdOf(source: BookSource): string {
    return parsePluginShadowSourceUrl(source.bookSourceUrl || '').pluginId;
  }

  static sourceIdOf(source: BookSource): string {
    return parsePluginShadowSourceUrl(source.bookSourceUrl || '').sourceId;
  }

  static pluginIdFromSource(source: BookSource): string {
    return PluginContentSourceBridge.pluginIdOf(source);
  }

  private static requireActiveSource(
    source: BookSource
  ): { record: InstalledPluginRecord; cs: PluginContentSourceContribution; sourceId: string } {
    if (!PluginEngineHost.isInstalled() || !PluginEngineHost.port().isWebParseEnabled()) {
      throw new Error('请先在插件管理中确认使用须知并启用在线源插件');
    }
    const parsed = parsePluginShadowSourceUrl(source.bookSourceUrl || '');
    const rec = PluginRegistry.getInstance().getPlugin(parsed.pluginId);
    const resolved = rec ? resolveManifestContentSource(rec.manifest, parsed.sourceId) : null;
    if (!rec || !rec.enabled || !resolved) {
      throw new Error(`内容源插件未启用或不存在: ${source.bookSourceUrl || parsed.pluginId}`);
    }
    return { record: rec, cs: resolved.contribution, sourceId: resolved.sourceId };
  }

  private static normalizeMediaType(
    rawType: unknown,
    fallback: 'text' | 'comic' | 'audio' | 'video'
  ): 'text' | 'comic' | 'audio' | 'video' {
    const val = String(rawType || '').trim().toLowerCase();
    if (val === 'video' || val === 'audio' || val === 'comic' || val === 'text') return val;
    if (val === 'image' || val === 'manga') return 'comic';
    if (val === 'novel') return 'text';
    return fallback;
  }

  private static bookTypeBitsOf(mediaType: 'text' | 'comic' | 'audio' | 'video'): number {
    if (mediaType === 'audio') return BookTypeSupport.AUDIO;
    if (mediaType === 'comic') return BookTypeSupport.IMAGE;
    return BookTypeSupport.TEXT;
  }

  private static mediaCategoryOf(mediaType: 'text' | 'comic' | 'audio' | 'video'): string {
    if (mediaType === 'video') return BookTypeSupport.CATEGORY_VIDEO;
    if (mediaType === 'audio') return BookTypeSupport.CATEGORY_AUDIO;
    if (mediaType === 'comic') return BookTypeSupport.CATEGORY_COMIC;
    return BookTypeSupport.CATEGORY_NOVEL;
  }

  private static normalizeExpiresAt(raw: unknown): number | undefined {
    const n = Number(raw);
    if (!Number.isFinite(n) || n <= 0) return undefined;
    // 同时兼容 Unix 秒级与毫秒级时间戳
    return n < 1_000_000_000_000 ? Math.floor(n * 1000) : Math.floor(n);
  }

  private static sanitizeExtra(raw: unknown): Record<string, string> | null {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    const obj = raw as Record<string, unknown>;
    const out: Record<string, string> = {};
    let count = 0;
    for (const rawKey of Object.keys(obj)) {
      if (count >= 12) break;
      const key = String(rawKey || '').replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 24);
      const valRaw = obj[rawKey];
      if (!key || valRaw === null || valRaw === undefined) continue;
      const val = String(valRaw).replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, 80);
      if (!val) continue;
      out[key] = val;
      count++;
    }
    return count > 0 ? out : null;
  }

  private static sanitizeCoverHeaders(raw: unknown): Record<string, string> | null {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    const obj = raw as Record<string, unknown>;
    const out: Record<string, string> = {};
    let count = 0;
    for (const rawKey of Object.keys(obj)) {
      if (count >= 8) break;
      const key = String(rawKey || '').replace(/[\r\n\u0000-\u001f\u007f]/g, '').trim();
      const val = String(obj[rawKey] ?? '').replace(/[\r\n\u0000-\u001f\u007f]/g, '').trim();
      if (!key || !val) continue;
      if (!/^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/.test(key)) continue;
      if (/^(?:host|connection|content-length|transfer-encoding|keep-alive|upgrade|te|trailer|proxy-.*|sec-.*|__proto__|constructor|prototype)$/i.test(key)) {
        continue;
      }
      out[key] = val;
      count++;
    }
    return count > 0 ? out : null;
  }

  private static logPluginError(pluginId: string, message: string): void {
    try {
      const reg = PluginRegistry.getInstance() as unknown as {
        appendLog?: (id: string, level: 'info' | 'warn' | 'error', msg: string) => void;
      };
      if (typeof reg.appendLog === 'function') {
        reg.appendLog(pluginId, 'error', message);
      }
    } catch (_) {}
  }

  private static assertNoStructuredError(rawData: unknown, stage: string, pluginId: string): void {
    if (!rawData || typeof rawData !== 'object' || Array.isArray(rawData)) return;
    const errVal = (rawData as Record<string, unknown>)['error'];
    if (!errVal) return;
    if (typeof errVal === 'string') {
      const msg = errVal.trim();
      if (msg) {
        PluginContentSourceBridge.logPluginError(pluginId, `[${stage}] ${msg}`);
        throw new Error(msg);
      }
      return;
    }
    if (typeof errVal === 'object' && !Array.isArray(errVal)) {
      const errObj = errVal as Record<string, unknown>;
      const code = typeof errObj['code'] === 'string' ? errObj['code'].trim() : '';
      const message = typeof errObj['message'] === 'string' ? errObj['message'].trim() : '';
      const retryRaw = Number(errObj['retryAfterMs']);
      const retryHint = Number.isFinite(retryRaw) && retryRaw > 0
        ? `（建议 ${Math.max(1, Math.ceil(retryRaw / 1000))} 秒后重试）`
        : '';
      const full = `${message || code || '插件返回错误'}${retryHint}${code && message ? ` [${code}]` : ''}`;
      PluginContentSourceBridge.logPluginError(pluginId, `[${stage}] ${full}`);
      throw new Error(full);
    }
  }

  private static extractBookListPage(
    pluginId: string,
    stage: string,
    rawData: unknown
  ): { items: unknown[]; total?: number; pageCount?: number; hasMore?: boolean } {
    PluginContentSourceBridge.assertNoStructuredError(rawData, stage, pluginId);
    if (rawData === null || rawData === undefined) {
      return { items: [] };
    }
    if (Array.isArray(rawData)) {
      return { items: rawData };
    }
    if (typeof rawData === 'object') {
      const obj = rawData as Record<string, unknown>;
      const list = Array.isArray(obj['items'])
        ? (obj['items'] as unknown[])
        : (Array.isArray(obj['books']) ? (obj['books'] as unknown[]) : null);
      if (list !== null) {
        const totalNum = Number(obj['total']);
        const pageCountNum = Number(obj['pageCount']);
        return {
          items: list,
          total: Number.isFinite(totalNum) && totalNum >= 0 ? Math.floor(totalNum) : undefined,
          pageCount: Number.isFinite(pageCountNum) && pageCountNum >= 0 ? Math.floor(pageCountNum) : undefined,
          hasMore: typeof obj['hasMore'] === 'boolean' ? (obj['hasMore'] as boolean) : undefined
        };
      }
      const keys = Object.keys(obj).slice(0, 6).join(', ');
      const msg = `${stage} 返回格式无效：期望数组或 { items | books }，实际收到 object (${keys || 'empty'})`;
      PluginContentSourceBridge.logPluginError(pluginId, msg);
      throw new Error(msg);
    }
    const msg = `${stage} 返回格式无效：期望数组或 { items | books }，实际收到 ${typeof rawData}`;
    PluginContentSourceBridge.logPluginError(pluginId, msg);
    throw new Error(msg);
  }

  private static formatComicImageEntry(
    item: unknown,
    defaultHeaders: Record<string, string> | null
  ): string {
    let url = '';
    let itemHeaders: Record<string, string> | null = null;
    // 条带重排参数原样交给 ComicImagePipeline.parse 校验；格式不对时那一张图显示失败原因，不会静默显示乱序图。
    let reorder: unknown = undefined;
    if (typeof item === 'string') {
      url = item.trim();
    } else if (item && typeof item === 'object' && !Array.isArray(item)) {
      const obj = item as Record<string, unknown>;
      url = String(obj['url'] || obj['src'] || '').trim();
      itemHeaders = PluginContentSourceBridge.sanitizeCoverHeaders(obj['headers']);
      if (obj['reorder'] !== undefined && obj['reorder'] !== null) reorder = obj['reorder'];
    }
    if (!url) return '';
    // 插件自己拼好的「地址,{选项}」原样保留（可带 headers / reorder）。
    if (/,\s*\{[\s\S]*\}\s*$/.test(url)) return url;
    const merged: Record<string, string> = {};
    if (defaultHeaders) {
      for (const k of Object.keys(defaultHeaders)) merged[k] = defaultHeaders[k];
    }
    if (itemHeaders) {
      for (const k of Object.keys(itemHeaders)) merged[k] = itemHeaders[k];
    }
    const option: Record<string, unknown> = {};
    if (Object.keys(merged).length > 0) option['headers'] = merged;
    if (reorder !== undefined) option['reorder'] = reorder;
    if (Object.keys(option).length === 0) return url;
    return `${url},${JSON.stringify(option)}`;
  }

  static parseBookExtra(variableJson: string): PluginBookExtraEntry[] {
    if (!variableJson) return [];
    const rawExtra = BookUrlResolver.getVariableJson(variableJson, 'pluginExtra');
    if (!rawExtra) return [];
    try {
      const parsed = JSON.parse(rawExtra) as Record<string, unknown>;
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return [];
      const entries: PluginBookExtraEntry[] = [];
      for (const key of Object.keys(parsed)) {
        const val = String(parsed[key] ?? '').trim();
        if (key && val) entries.push({ key, value: val });
      }
      return entries;
    } catch (_) {
      return [];
    }
  }

  private static mapSearchBook(
    raw: Record<string, unknown>,
    source: BookSource,
    defaultMediaType: 'text' | 'comic' | 'audio' | 'video',
    hasCoverDecoder: boolean = false
  ): SearchBook | null {
    const name = BookFieldSanitizer.clean(String(raw['name'] || '')).trim();
    const bookUrl = String(raw['bookUrl'] || raw['url'] || '').trim();
    if (!name || !bookUrl) return null;
    const mediaType = PluginContentSourceBridge.normalizeMediaType(raw['mediaType'], defaultMediaType);
    const sb = new SearchBook();
    sb.name = name;
    sb.author = BookFieldSanitizer.clean(String(raw['author'] || ''));
    sb.bookUrl = bookUrl;
    const rawCoverUrl = String(raw['coverUrl'] || '');
    const coverHeaders = PluginContentSourceBridge.sanitizeCoverHeaders(raw['coverHeaders']);
    sb.coverUrl = PluginContentSourceBridge.encodePluginCoverUrl(
      rawCoverUrl,
      source.bookSourceUrl,
      coverHeaders,
      hasCoverDecoder
    );
    sb.intro = String(raw['intro'] || '');
    sb.kind = String(raw['kind'] || '');
    sb.latestChapterTitle = String(raw['latestChapterTitle'] || '');
    sb.wordCount = String(raw['wordCount'] || '');
    sb.origin = source.bookSourceUrl;
    sb.originName = source.bookSourceName;
    sb.type = PluginContentSourceBridge.bookTypeBitsOf(mediaType);
    sb.mediaCategory = PluginContentSourceBridge.mediaCategoryOf(mediaType);
    const baseVar = raw['variables'] && typeof raw['variables'] === 'object'
      ? JSON.stringify(raw['variables'])
      : '';
    // 视频书没有独立 BookTypeSupport 位，宿主各处（发现/搜索/详情/书架/播放器）通过变量 tab="video" 识别。
    let nextVar = BookUrlResolver.setVariableJson(baseVar, 'tab', mediaType);
    const extra = PluginContentSourceBridge.sanitizeExtra(raw['extra']);
    if (extra) {
      nextVar = BookUrlResolver.setVariableJson(nextVar, 'pluginExtra', JSON.stringify(extra));
    }
    if (coverHeaders) {
      nextVar = BookUrlResolver.setVariableJson(nextVar, 'pluginCoverHeaders', JSON.stringify(coverHeaders));
    }
    sb.variable = nextVar;
    return sb;
  }

  /** 插件直接描述的一本书（字段同 search 返回的条目）→ 搜索结果；缺书名或地址时返回 null。 */
  static searchBookOf(source: BookSource, raw: Record<string, unknown>): SearchBook | null {
    const { cs } = PluginContentSourceBridge.requireActiveSource(source);
    return PluginContentSourceBridge.mapSearchBook(raw, source, cs.mediaType, Boolean(cs.handlers.decodeCover));
  }

  static async search(
    source: BookSource,
    keyword: string,
    page: number,
    onPartial: ((batch: SearchBook[]) => void) | null
  ): Promise<SearchBook[]> {
    const { record, cs, sourceId } = PluginContentSourceBridge.requireActiveSource(source);
    const hasCoverDecoder = Boolean(cs.handlers.decodeCover);
    const port = PluginEngineHost.port();
    const disposeSink = (onPartial && port.registerSearchEmitSink)
      ? port.registerSearchEmitSink(record.manifest.id, (_id, rawItems) => {
          const mapped = rawItems
            .filter((rawItem) => {
              const obj = rawItem as Record<string, unknown>;
              const itemSourceId = typeof obj['sourceId'] === 'string' ? obj['sourceId'].trim() : '';
              if (sourceId && itemSourceId && itemSourceId !== sourceId) return false;
              const itemMedia = typeof obj['mediaType'] === 'string' ? obj['mediaType'].trim() : '';
              if (itemMedia && itemMedia !== cs.mediaType) return false;
              return true;
            })
            .map((item) => PluginContentSourceBridge.mapSearchBook(
              item as Record<string, unknown>,
              source,
              cs.mediaType,
              hasCoverDecoder
            ))
            .filter((b): b is SearchBook => b !== null);
          if (mapped.length > 0) onPartial(mapped);
        })
      : null;

    try {
      const res = await PluginRegistry.getInstance().invokePlugin<unknown>(
        record.manifest.id,
        cs.handlers.search,
        { keyword, page, sourceId, mediaType: cs.mediaType },
        { cpuTimeoutMs: 5000, wallTimeoutMs: 45000, interactive: false }
      );
      const extracted = PluginContentSourceBridge.extractBookListPage(record.manifest.id, 'search', res.data);
      return extracted.items
        .filter((x): x is Record<string, unknown> => typeof x === 'object' && x !== null)
        .map((x) => PluginContentSourceBridge.mapSearchBook(x, source, cs.mediaType, hasCoverDecoder))
        .filter((b): b is SearchBook => b !== null);
    } finally {
      if (disposeSink) disposeSink();
    }
  }

  static async exploreMenus(source: BookSource): Promise<ExploreEntry[]> {
    const { record, cs, sourceId } = PluginContentSourceBridge.requireActiveSource(source);
    if (!cs.handlers.exploreMenus) {
      if (!cs.handlers.explore) return [];
      return [{
        title: '推荐',
        url: 'default',
        sourceUrl: source.bookSourceUrl,
        sourceName: source.bookSourceName,
        groupTitle: ''
      }];
    }
    const res = await PluginRegistry.getInstance().invokePlugin<unknown>(
      record.manifest.id,
      cs.handlers.exploreMenus,
      { sourceId, mediaType: cs.mediaType },
      { cpuTimeoutMs: 3000, wallTimeoutMs: 25000, interactive: false }
    );
    const items = Array.isArray(res.data) ? res.data : [];
    const entries: ExploreEntry[] = [];
    let currentGroup = '';
    for (const raw of items) {
      if (!raw || typeof raw !== 'object') continue;
      const item = raw as Record<string, unknown>;
      const title = String(item['title'] || '').trim();
      const url = String(item['url'] || item['target'] || '').trim();
      if (!title) continue;
      if (!url) {
        currentGroup = title;
        continue;
      }
      entries.push({
        title,
        url,
        sourceUrl: source.bookSourceUrl,
        sourceName: source.bookSourceName,
        groupTitle: String(item['group'] || currentGroup)
      });
    }
    return entries;
  }

  static async exploreWithMeta(
    source: BookSource,
    categoryUrl: string,
    page: number,
    filters?: Record<string, string>
  ): Promise<PluginExplorePageResult> {
    const { record, cs, sourceId } = PluginContentSourceBridge.requireActiveSource(source);
    if (!cs.handlers.explore) return { books: [] };
    const hasCoverDecoder = Boolean(cs.handlers.decodeCover);
    const payload: Record<string, unknown> = {
      url: categoryUrl,
      page,
      sourceId,
      mediaType: cs.mediaType
    };
    if (filters && Object.keys(filters).length > 0) {
      payload['filters'] = filters;
    }
    const res = await PluginRegistry.getInstance().invokePlugin<unknown>(
      record.manifest.id,
      cs.handlers.explore,
      payload,
      { cpuTimeoutMs: 5000, wallTimeoutMs: 45000, interactive: false }
    );
    const extracted = PluginContentSourceBridge.extractBookListPage(record.manifest.id, 'explore', res.data);
    const books = extracted.items
      .filter((x): x is Record<string, unknown> => typeof x === 'object' && x !== null)
      .map((x) => PluginContentSourceBridge.mapSearchBook(x, source, cs.mediaType, hasCoverDecoder))
      .filter((b): b is SearchBook => b !== null);
    return {
      books,
      total: extracted.total,
      pageCount: extracted.pageCount,
      hasMore: extracted.hasMore
    };
  }

  static async explore(
    source: BookSource,
    categoryUrl: string,
    page: number,
    filters?: Record<string, string>
  ): Promise<SearchBook[]> {
    const pageResult = await PluginContentSourceBridge.exploreWithMeta(source, categoryUrl, page, filters);
    return pageResult.books;
  }

  static async getBookInfo(source: BookSource, book: Book): Promise<Book> {
    const { record, cs, sourceId } = PluginContentSourceBridge.requireActiveSource(source);
    const hasCoverDecoder = Boolean(cs.handlers.decodeCover);
    const res = await PluginRegistry.getInstance().invokePlugin<Record<string, unknown>>(
      record.manifest.id,
      cs.handlers.detail,
      {
        bookUrl: book.bookUrl,
        name: book.name,
        author: book.author,
        variable: book.variable,
        sourceId,
        mediaType: cs.mediaType
      },
      { cpuTimeoutMs: 4000, wallTimeoutMs: 30000, interactive: false }
    );
    PluginContentSourceBridge.assertNoStructuredError(res.data, 'detail', record.manifest.id);
    const d = res.data || {};
    const coverHeaders = PluginContentSourceBridge.sanitizeCoverHeaders(d['coverHeaders']);
    if (d['name']) book.name = BookFieldSanitizer.clean(String(d['name']));
    if (d['author']) book.author = BookFieldSanitizer.clean(String(d['author']));
    if (d['coverUrl']) {
      book.coverUrl = PluginContentSourceBridge.encodePluginCoverUrl(
        String(d['coverUrl']),
        source.bookSourceUrl,
        coverHeaders,
        hasCoverDecoder
      );
    } else if (book.coverUrl && (coverHeaders || hasCoverDecoder) && !PluginContentSourceBridge.isEncodedPluginCover(book.coverUrl)) {
      book.coverUrl = PluginContentSourceBridge.encodePluginCoverUrl(
        book.coverUrl,
        source.bookSourceUrl,
        coverHeaders,
        hasCoverDecoder
      );
    }
    if (d['intro'] !== undefined) book.intro = String(d['intro'] || '');
    if (d['kind']) book.kind = String(d['kind']);
    if (d['tocUrl']) book.tocUrl = String(d['tocUrl']);
    if (d['latestChapterTitle']) book.latestChapterTitle = String(d['latestChapterTitle']);
    if (d['wordCount']) book.wordCount = String(d['wordCount']);
    const mediaType = PluginContentSourceBridge.normalizeMediaType(d['mediaType'], cs.mediaType);
    book.type = PluginContentSourceBridge.bookTypeBitsOf(mediaType);
    let nextVar = BookUrlResolver.setVariableJson(book.variable || '', 'tab', mediaType);
    const extra = PluginContentSourceBridge.sanitizeExtra(d['extra']);
    if (extra) {
      nextVar = BookUrlResolver.setVariableJson(nextVar, 'pluginExtra', JSON.stringify(extra));
    }
    if (coverHeaders) {
      nextVar = BookUrlResolver.setVariableJson(nextVar, 'pluginCoverHeaders', JSON.stringify(coverHeaders));
    }
    book.variable = nextVar;
    return book;
  }

  private static appendChapterItem(
    chapters: BookChapter[],
    book: Book,
    obj: Record<string, unknown>,
    groupLineId: string,
    groupLineName: string
  ): void {
    const title = String(obj['title'] || '').trim();
    const url = String(obj['url'] || '').trim();
    if (!title && !url) return;
    const ch = new BookChapter();
    ch.index = chapters.length;
    ch.bookUrl = book.bookUrl;
    const lineId = String(obj['lineId'] || groupLineId || '').trim();
    const lineName = String(obj['lineName'] || groupLineName || '').trim();
    ch.title = title || `第 ${ch.index + 1} 章`;
    ch.url = url || `${book.bookUrl}#ch_${ch.index}`;
    ch.isVip = Boolean(obj['isVip']);

    let varJson = '';
    if (obj['variable']) {
      varJson = typeof obj['variable'] === 'string'
        ? (obj['variable'] as string)
        : JSON.stringify(obj['variable']);
    }
    if (lineId) varJson = BookUrlResolver.setVariableJson(varJson, 'lineId', lineId);
    if (lineName) varJson = BookUrlResolver.setVariableJson(varJson, 'lineName', lineName);
    const meta: Record<string, unknown> = {};
    if (typeof obj['coverUrl'] === 'string' && obj['coverUrl'].trim()) meta['coverUrl'] = obj['coverUrl'].trim();
    if (typeof obj['durationMs'] === 'number' && Number.isFinite(obj['durationMs']) && obj['durationMs'] > 0) {
      meta['durationMs'] = Math.floor(obj['durationMs']);
    }
    if (typeof obj['label'] === 'string' && obj['label'].trim()) meta['label'] = obj['label'].trim().slice(0, 32);
    if (typeof obj['description'] === 'string' && obj['description'].trim()) {
      meta['description'] = obj['description'].trim().slice(0, 200);
    }
    if (Object.keys(meta).length > 0) {
      varJson = BookUrlResolver.setVariableJson(varJson, 'pluginChapterMeta', JSON.stringify(meta));
    }
    if (varJson) ch.variable = varJson;
    chapters.push(ch);
  }

  static async getChapterList(source: BookSource, book: Book, maxChapters: number = 0): Promise<BookChapter[]> {
    const { record, cs, sourceId } = PluginContentSourceBridge.requireActiveSource(source);
    const res = await PluginRegistry.getInstance().invokePlugin<unknown>(
      record.manifest.id,
      cs.handlers.toc,
      {
        bookUrl: book.bookUrl,
        tocUrl: book.tocUrl || book.bookUrl,
        name: book.name,
        variable: book.variable,
        sourceId,
        mediaType: cs.mediaType
      },
      { cpuTimeoutMs: 8000, wallTimeoutMs: 60000, interactive: false }
    );
    PluginContentSourceBridge.assertNoStructuredError(res.data, 'toc', record.manifest.id);

    const chapters: BookChapter[] = [];
    if (Array.isArray(res.data)) {
      const limit = maxChapters > 0 ? Math.min(res.data.length, maxChapters) : res.data.length;
      for (let i = 0; i < limit; i++) {
        const item = res.data[i];
        if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
        PluginContentSourceBridge.appendChapterItem(chapters, book, item as Record<string, unknown>, '', '');
      }
      return chapters;
    }

    if (res.data && typeof res.data === 'object') {
      const obj = res.data as Record<string, unknown>;
      if (Array.isArray(obj['groups'])) {
        for (const rawGroup of obj['groups'] as unknown[]) {
          if (!rawGroup || typeof rawGroup !== 'object' || Array.isArray(rawGroup)) continue;
          const group = rawGroup as Record<string, unknown>;
          const lineId = String(group['id'] || '').trim();
          const lineName = String(group['name'] || '').trim();
          const list = Array.isArray(group['chapters']) ? (group['chapters'] as unknown[]) : [];
          for (const item of list) {
            if (maxChapters > 0 && chapters.length >= maxChapters) return chapters;
            if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
            PluginContentSourceBridge.appendChapterItem(chapters, book, item as Record<string, unknown>, lineId, lineName);
          }
        }
        return chapters;
      }
      if (Array.isArray(obj['chapters'])) {
        const rawList = obj['chapters'] as unknown[];
        const limit = maxChapters > 0 ? Math.min(rawList.length, maxChapters) : rawList.length;
        for (let i = 0; i < limit; i++) {
          const item = rawList[i];
          if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
          PluginContentSourceBridge.appendChapterItem(chapters, book, item as Record<string, unknown>, '', '');
        }
        return chapters;
      }
    }
    return chapters;
  }

  static async getContent(
    source: BookSource,
    book: Book,
    chapter: BookChapter,
    intent: PluginContentIntent = 'open'
  ): Promise<PluginContentResult> {
    const { record, cs, sourceId } = PluginContentSourceBridge.requireActiveSource(source);
    const lineId = chapter.variable ? BookUrlResolver.getVariableJson(chapter.variable, 'lineId') : '';
    const lineName = chapter.variable ? BookUrlResolver.getVariableJson(chapter.variable, 'lineName') : '';
    const contentPayload: Record<string, unknown> = {
      bookUrl: book.bookUrl,
      chapterUrl: chapter.url,
      chapterIndex: chapter.index,
      chapterTitle: chapter.title,
      variable: chapter.variable,
      sourceId,
      mediaType: cs.mediaType,
      intent
    };
    if (lineId) contentPayload['lineId'] = lineId;
    if (lineName) contentPayload['lineName'] = lineName;

    const res = await PluginRegistry.getInstance().invokePlugin<unknown>(
      record.manifest.id,
      cs.handlers.content,
      contentPayload,
      { cpuTimeoutMs: 6000, wallTimeoutMs: 45000, interactive: false }
    );
    PluginContentSourceBridge.assertNoStructuredError(res.data, 'content', record.manifest.id);

    if (typeof res.data === 'string') {
      const kind = cs.mediaType === 'audio' ? 'audio' : (cs.mediaType === 'video' ? 'video' : 'text');
      return { kind, text: res.data, images: [] };
    }
    if (Array.isArray(res.data)) {
      return {
        kind: 'images',
        text: '',
        images: res.data
          .map((u) => PluginContentSourceBridge.formatComicImageEntry(u, null))
          .filter((u) => u.length > 0)
      };
    }
    if (res.data && typeof res.data === 'object') {
      const obj = res.data as Record<string, unknown>;
      if (Array.isArray(obj['images']) && obj['images'].length > 0) {
        const defaultImgHeaders = PluginContentSourceBridge.sanitizeCoverHeaders(obj['imageHeaders'] ?? obj['headers']);
        const images = (obj['images'] as unknown[])
          .map((u) => PluginContentSourceBridge.formatComicImageEntry(u, defaultImgHeaders))
          .filter((u) => u.length > 0);
        return {
          kind: 'images',
          text: '',
          images,
          mediaHeaders: defaultImgHeaders || undefined
        };
      }
      const mediaUrl = String(obj['audioUrl'] || obj['videoUrl'] || obj['url'] || '');
      if (cs.mediaType === 'audio' || cs.mediaType === 'video' || mediaUrl) {
        const drm = MediaDrmRegistry.parse(obj['drm'] as Object | null | undefined) || undefined;
        const expiresAt = PluginContentSourceBridge.normalizeExpiresAt(obj['expiresAt']);
        return {
          kind: cs.mediaType === 'audio' ? 'audio' : (cs.mediaType === 'video' ? 'video' : 'text'),
          text: mediaUrl || String(obj['text'] || ''),
          images: [],
          videoPage: obj['videoPage'] ? String(obj['videoPage']) : undefined,
          mediaHeaders: (obj['headers'] && typeof obj['headers'] === 'object')
            ? (obj['headers'] as Record<string, string>)
            : undefined,
          drm,
          expiresAt
        };
      }
      return {
        kind: 'text',
        text: String(obj['text'] || obj['html'] || ''),
        images: []
      };
    }
    return { kind: 'text', text: '', images: [] };
  }

  static hasImageDecoder(source: BookSource | null | undefined): boolean {
    if (!source || !PluginContentSourceBridge.isPluginSource(source)) return false;
    const parsed = parsePluginShadowSourceUrl(source.bookSourceUrl || '');
    const rec = PluginRegistry.getInstance().getPlugin(parsed.pluginId);
    if (!rec || !rec.enabled) return false;
    const resolved = resolveManifestContentSource(rec.manifest, parsed.sourceId);
    return Boolean(resolved?.contribution.handlers.decodeImage);
  }

  static async decodeImageBytes(
    source: BookSource,
    imageUrl: string,
    imageIndex: number,
    inputBytes: Uint8Array
  ): Promise<Uint8Array> {
    const { record, cs, sourceId } = PluginContentSourceBridge.requireActiveSource(source);
    if (!cs.handlers.decodeImage) return inputBytes;
    const res = await PluginRegistry.getInstance().invokePlugin<unknown>(
      record.manifest.id,
      cs.handlers.decodeImage,
      { url: imageUrl, index: imageIndex, sourceId, mediaType: cs.mediaType },
      { bytes: inputBytes, cpuTimeoutMs: 4000, wallTimeoutMs: 15000, interactive: false }
    );
    return res.bytes && res.bytes.byteLength > 0 ? res.bytes : inputBytes;
  }
}
