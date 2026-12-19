import { Book, BookSource } from '@legado/sourceengine';
import { PluginPanelOpenSpec, PluginRegistry, pluginReaderContextFields } from '@legado/pluginengine';
import {
  ReaderInteractionBundle,
  ReaderInteractionPanel,
  ReaderInteractionProvider,
  ReaderInteractionProviderRegistry,
  ReaderParagraphInteraction
} from '../book/ReaderInteractionProvider';

const PROTECTED_MARKER_RE: RegExp = /\[\[(?:LEGADO_READER_ACTION[^\]]*|LEGADO_EPUB_IMAGE:[^\]]*)\]\]/g;
const PLUGIN_INTERACTION_URL_PREFIX: string = 'plugin-interaction://';

class CompositePluginInteractionProvider implements ReaderInteractionProvider {
  readonly id: string = 'qingye.plugin.interaction.bridge';

  matches(_source: BookSource): boolean {
    return PluginRegistry.getInstance().getInteractionProviders().length > 0;
  }

  async fetch(source: BookSource, bookId: string, chapterId: string): Promise<ReaderInteractionBundle | null> {
    const active = PluginRegistry.getInstance().getInteractionProviders();
    if (active.length === 0) return null;

    const bound = active[0];
    const res = await PluginRegistry.getInstance().invokePlugin<Record<string, unknown>>(
      bound.plugin.manifest.id,
      bound.contribution.fetchHandler,
      {
        sourceUrl: source.bookSourceUrl,
        sourceName: source.bookSourceName,
        bookId,
        chapterId
      },
      { cpuTimeoutMs: 3000, wallTimeoutMs: 20000, interactive: false }
    );
    if (!res.data || typeof res.data !== 'object') return null;
    const rawActions = Array.isArray(res.data['actions']) ? (res.data['actions'] as Record<string, unknown>[]) : [];
    const bundle = new ReaderInteractionBundle();
    bundle.providerId = bound.plugin.manifest.id;
    bundle.bookId = bookId;
    bundle.chapterId = chapterId;
    bundle.actions = rawActions.map((item: Record<string, unknown>): ReaderParagraphInteraction => {
      const act = new ReaderParagraphInteraction();
      act.order = typeof item['order'] === 'number' ? item['order'] : -1;
      act.paragraphId = String(item['paragraphId'] || '');
      act.count = typeof item['count'] === 'number' ? item['count'] : 0;
      act.target = String(item['target'] || 'paragraph');
      return act;
    });
    return bundle;
  }

  expandAction(_source: BookSource, compactUrl: string): string {
    if (compactUrl.startsWith(PLUGIN_INTERACTION_URL_PREFIX)) return compactUrl;
    return compactUrl;
  }

  buildPanel(_actionUrl: string): ReaderInteractionPanel | null {
    return null;
  }
}

/** 一章正文跑完整条正文处理链的结果。 */
export class PluginContentResult {
  text: string = '';
  /** 有插件失败、超时或还在冷却中时为 false：text 缺了那一步，不能当成最终结果缓存。 */
  complete: boolean = true;
}

export class PluginContentBridge {
  private static installed: boolean = false;
  /** 插件 + 书 + 章 → 失败后到什么时刻才再试。正文不缓存失败结果，没有这个冷却会在每次翻页时重新等一遍超时。 */
  private static failedUntil: Map<string, number> = new Map<string, number>();
  private static readonly FAILURE_COOLDOWN_MS: number = 15000;
  private static readonly MAX_FAILURE_ENTRIES: number = 256;

  static install(): void {
    if (PluginContentBridge.installed) return;
    PluginContentBridge.installed = true;
    ReaderInteractionProviderRegistry.register(new CompositePluginInteractionProvider());
  }

  static hasActiveContentProcessors(): boolean {
    return PluginRegistry.getInstance().getContentProcessors().length > 0;
  }

  static activeSignature(): string {
    return PluginRegistry.getInstance().contentProcessorSignature();
  }

  static isPluginInteractionUrl(url: string): boolean {
    return url.startsWith(PLUGIN_INTERACTION_URL_PREFIX);
  }

  static async handleInteractionClick(
    url: string,
    _book: Book | null,
    _chapterIndex: number
  ): Promise<PluginPanelOpenSpec | null> {
    return PluginContentBridge.resolveInteractionPanel(url);
  }

  static async resolveInteractionPanel(url: string): Promise<PluginPanelOpenSpec | null> {
    if (!url.startsWith(PLUGIN_INTERACTION_URL_PREFIX)) return null;
    const rest = url.slice(PLUGIN_INTERACTION_URL_PREFIX.length);
    const slash = rest.indexOf('/');
    const pluginId = slash >= 0 ? rest.slice(0, slash) : rest;
    const rawQuery = slash >= 0 ? rest.slice(slash + 1) : '';
    const rec = PluginRegistry.getInstance().getPlugin(pluginId);
    const inter = rec?.manifest.contributes.interaction;
    if (!rec || !rec.enabled || !inter || !inter.panel) return null;

    let panelData: Object | null = { target: rawQuery } as Record<string, Object>;
    if (inter.panelHandler) {
      const out = await PluginRegistry.getInstance().invokePlugin<Object | null>(
        pluginId,
        inter.panelHandler,
        { target: rawQuery }
      );
      panelData = out.data;
    }
    return {
      pluginId,
      title: inter.title || rec.manifest.name,
      panelPath: inter.panel,
      initialData: panelData
    };
  }

  private static failureKey(pluginId: string, bookUrl: string, chapterIndex: number): string {
    return `${pluginId}|${bookUrl}|${chapterIndex}`;
  }

  private static markFailed(key: string): void {
    PluginContentBridge.failedUntil.delete(key);
    PluginContentBridge.failedUntil.set(key, Date.now() + PluginContentBridge.FAILURE_COOLDOWN_MS);
    while (PluginContentBridge.failedUntil.size > PluginContentBridge.MAX_FAILURE_ENTRIES) {
      const oldest = PluginContentBridge.failedUntil.keys().next().value as string | undefined;
      if (oldest === undefined) break;
      PluginContentBridge.failedUntil.delete(oldest);
    }
  }

  static async applyContentProcessors(
    content: string,
    book: Book | null,
    chapterIndex: number,
    chapterTitle: string
  ): Promise<PluginContentResult> {
    const result = new PluginContentResult();
    result.text = content || '';
    if (!content) return result;

    for (const bound of PluginRegistry.getInstance().getContentProcessors()) {
      const pluginId = bound.plugin.manifest.id;
      const failureKey = PluginContentBridge.failureKey(pluginId, book?.bookUrl || '', chapterIndex);
      if ((PluginContentBridge.failedUntil.get(failureKey) || 0) > Date.now()) {
        result.complete = false;
        continue;
      }
      // reader.content 只给正文；书名、作者、书籍地址与章名另需 bookshelf.read。
      const bookFields = pluginReaderContextFields(bound.plugin.manifest, {
        bookUrl: book?.bookUrl || '',
        bookName: book?.name || '',
        author: book?.author || '',
        chapterTitle: chapterTitle || ''
      });
      try {
        result.text = await PluginContentBridge.transformPreservingMarkers(
          result.text,
          async (plainText: string): Promise<string> => {
            const res = await PluginRegistry.getInstance().invokePlugin<unknown>(
              pluginId,
              bound.contribution.handler,
              {
                text: plainText,
                content: plainText,
                bookUrl: bookFields['bookUrl'],
                bookName: bookFields['bookName'],
                author: bookFields['author'],
                chapterIndex,
                chapterTitle: bookFields['chapterTitle']
              },
              { cpuTimeoutMs: 4000, wallTimeoutMs: 10000, interactive: false }
            );
            if (typeof res.data === 'string') return res.data;
            if (res.data && typeof res.data === 'object') {
              const r = res.data as Record<string, unknown>;
              if (typeof r['content'] === 'string') return r['content'];
              if (typeof r['text'] === 'string') return r['text'];
            }
            return plainText;
          }
        );
        PluginContentBridge.failedUntil.delete(failureKey);
      } catch (err) {
        // 这个插件的步骤跳过，用处理前的正文继续；结果标为不完整，冷却过后再进这一章会重试。
        result.complete = false;
        PluginContentBridge.markFailed(failureKey);
        const message = err instanceof Error ? err.message : String(err);
        console.warn('[PluginContentBridge] 正文处理插件执行异常，保留原文:', message);
        PluginRegistry.getInstance().appendLog(pluginId, 'warn',
          `正文处理失败（第 ${chapterIndex + 1} 章），已显示处理前的正文：${message}`);
      }
    }
    return result;
  }

  /** 宿主标记换成占位符后交给 transformSegment，结果里再换回来；transformSegment 抛错时原样抛出。 */
  static async transformPreservingMarkers(
    input: string,
    transformSegment: (segment: string) => Promise<string>
  ): Promise<string> {
    const markers: string[] = [];
    const placeholderPrefix = '\uE000QYM_';
    const placeholderSuffix = '_\uE001';
    PROTECTED_MARKER_RE.lastIndex = 0;
    const masked = input.replace(PROTECTED_MARKER_RE, (match: string): string => {
      const idx = markers.length;
      markers.push(match);
      return `${placeholderPrefix}${idx}${placeholderSuffix}`;
    });

    const transformed = await transformSegment(masked);
    if (markers.length === 0) return transformed;
    return transformed.replace(
      /\uE000QYM_(\d+)_\uE001/g,
      (_full: string, idxStr: string): string => markers[Number(idxStr)] || ''
    );
  }
}
