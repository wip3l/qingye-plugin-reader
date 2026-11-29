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

export class PluginContentBridge {
  private static installed: boolean = false;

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

  static async applyContentProcessors(
    content: string,
    book: Book | null,
    chapterIndex: number
  ): Promise<string> {
    if (!content) return '';
    const processors = PluginRegistry.getInstance().getContentProcessors();
    if (processors.length === 0) return content;

    let current = content;
    for (const bound of processors) {
      // reader.content 只给正文；书名、作者与书籍地址另需 bookshelf.read。
      const bookFields = pluginReaderContextFields(bound.plugin.manifest, {
        bookUrl: book?.bookUrl || '',
        bookName: book?.name || '',
        author: book?.author || '',
        chapterTitle: ''
      });
      current = await PluginContentBridge.transformPreservingMarkers(
        current,
        async (plainText: string): Promise<string> => {
          const res = await PluginRegistry.getInstance().invokePlugin<unknown>(
            bound.plugin.manifest.id,
            bound.contribution.handler,
            {
              text: plainText,
              content: plainText,
              bookUrl: bookFields['bookUrl'],
              bookName: bookFields['bookName'],
              author: bookFields['author'],
              chapterIndex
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
    }
    return current;
  }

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

    try {
      const transformed = await transformSegment(masked);
      if (markers.length === 0) return transformed;
      return transformed.replace(
        /\uE000QYM_(\d+)_\uE001/g,
        (_full: string, idxStr: string): string => markers[Number(idxStr)] || ''
      );
    } catch (err) {
      console.warn('[PluginContentBridge] 正文处理插件执行异常，保留原文:',
        err instanceof Error ? err.message : String(err));
      return input;
    }
  }
}
