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

export class PluginContentSourceBridge {
  static isPluginSource(source: BookSource | null | undefined): boolean {
    return Boolean(source && source.bookSourceUrl && source.bookSourceUrl.startsWith('plugin://'));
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
      out[key] = val;
      count++;
    }
    return count > 0 ? out : null;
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
    defaultMediaType: 'text' | 'comic' | 'audio' | 'video'
  ): SearchBook | null {
    const name = BookFieldSanitizer.clean(String(raw['name'] || '')).trim();
    const bookUrl = String(raw['bookUrl'] || raw['url'] || '').trim();
    if (!name || !bookUrl) return null;
    const mediaType = PluginContentSourceBridge.normalizeMediaType(raw['mediaType'], defaultMediaType);
    const sb = new SearchBook();
    sb.name = name;
    sb.author = BookFieldSanitizer.clean(String(raw['author'] || ''));
    sb.bookUrl = bookUrl;
    sb.coverUrl = String(raw['coverUrl'] || '');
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
    const coverHeaders = PluginContentSourceBridge.sanitizeCoverHeaders(raw['coverHeaders']);
    if (coverHeaders) {
      nextVar = BookUrlResolver.setVariableJson(nextVar, 'pluginCoverHeaders', JSON.stringify(coverHeaders));
    }
    sb.variable = nextVar;
    return sb;
  }

  static async search(
    source: BookSource,
    keyword: string,
    page: number,
    onPartial: ((batch: SearchBook[]) => void) | null
  ): Promise<SearchBook[]> {
    const { record, cs, sourceId } = PluginContentSourceBridge.requireActiveSource(source);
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
            .map((item) => PluginContentSourceBridge.mapSearchBook(item as Record<string, unknown>, source, cs.mediaType))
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
      const list = Array.isArray(res.data)
        ? res.data
        : (res.data && typeof res.data === 'object' && Array.isArray((res.data as Record<string, unknown>)['books'])
          ? ((res.data as Record<string, unknown>)['books'] as unknown[])
          : []);
      return list
        .filter((x): x is Record<string, unknown> => typeof x === 'object' && x !== null)
        .map((x) => PluginContentSourceBridge.mapSearchBook(x, source, cs.mediaType))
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

  static async explore(source: BookSource, categoryUrl: string, page: number): Promise<SearchBook[]> {
    const { record, cs, sourceId } = PluginContentSourceBridge.requireActiveSource(source);
    if (!cs.handlers.explore) return [];
    const res = await PluginRegistry.getInstance().invokePlugin<unknown>(
      record.manifest.id,
      cs.handlers.explore,
      { url: categoryUrl, page, sourceId, mediaType: cs.mediaType },
      { cpuTimeoutMs: 5000, wallTimeoutMs: 45000, interactive: false }
    );
    const list = Array.isArray(res.data) ? res.data : [];
    return list
      .filter((x): x is Record<string, unknown> => typeof x === 'object' && x !== null)
      .map((x) => PluginContentSourceBridge.mapSearchBook(x, source, cs.mediaType))
      .filter((b): b is SearchBook => b !== null);
  }

  static async getBookInfo(source: BookSource, book: Book): Promise<Book> {
    const { record, cs, sourceId } = PluginContentSourceBridge.requireActiveSource(source);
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
    const d = res.data || {};
    if (d['name']) book.name = BookFieldSanitizer.clean(String(d['name']));
    if (d['author']) book.author = BookFieldSanitizer.clean(String(d['author']));
    if (d['coverUrl']) book.coverUrl = String(d['coverUrl']);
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
    const coverHeaders = PluginContentSourceBridge.sanitizeCoverHeaders(d['coverHeaders']);
    if (coverHeaders) {
      nextVar = BookUrlResolver.setVariableJson(nextVar, 'pluginCoverHeaders', JSON.stringify(coverHeaders));
    }
    book.variable = nextVar;
    return book;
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
    const rawList = Array.isArray(res.data) ? res.data : [];
    const chapters: BookChapter[] = [];
    const limit = maxChapters > 0 ? Math.min(rawList.length, maxChapters) : rawList.length;
    for (let i = 0; i < limit; i++) {
      const item = rawList[i];
      if (!item || typeof item !== 'object') continue;
      const obj = item as Record<string, unknown>;
      const title = String(obj['title'] || '').trim();
      const url = String(obj['url'] || '').trim();
      if (!title && !url) continue;
      const ch = new BookChapter();
      ch.index = chapters.length;
      ch.bookUrl = book.bookUrl;
      ch.title = title || `第 ${ch.index + 1} 章`;
      ch.url = url || `${book.bookUrl}#ch_${ch.index}`;
      ch.isVip = Boolean(obj['isVip']);
      if (obj['variable']) {
        ch.variable = typeof obj['variable'] === 'string'
          ? obj['variable']
          : JSON.stringify(obj['variable']);
      }
      chapters.push(ch);
    }
    return chapters;
  }

  static async getContent(
    source: BookSource,
    book: Book,
    chapter: BookChapter
  ): Promise<PluginContentResult> {
    const { record, cs, sourceId } = PluginContentSourceBridge.requireActiveSource(source);
    const res = await PluginRegistry.getInstance().invokePlugin<unknown>(
      record.manifest.id,
      cs.handlers.content,
      {
        bookUrl: book.bookUrl,
        chapterUrl: chapter.url,
        chapterIndex: chapter.index,
        chapterTitle: chapter.title,
        variable: chapter.variable,
        sourceId,
        mediaType: cs.mediaType
      },
      { cpuTimeoutMs: 6000, wallTimeoutMs: 45000, interactive: false }
    );

    if (typeof res.data === 'string') {
      const kind = cs.mediaType === 'audio' ? 'audio' : (cs.mediaType === 'video' ? 'video' : 'text');
      return { kind, text: res.data, images: [] };
    }
    if (Array.isArray(res.data)) {
      return {
        kind: 'images',
        text: '',
        images: res.data.map((u) => String(u)).filter((u) => u.length > 0)
      };
    }
    if (res.data && typeof res.data === 'object') {
      const obj = res.data as Record<string, unknown>;
      if (Array.isArray(obj['images']) && obj['images'].length > 0) {
        return {
          kind: 'images',
          text: '',
          images: (obj['images'] as unknown[]).map((u) => String(u))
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
