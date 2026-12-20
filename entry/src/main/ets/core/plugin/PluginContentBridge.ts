import { Book, BookSource } from '@legado/sourceengine';
import {
  BoundPluginContribution,
  PluginContentProcessorContribution,
  PluginPanelOpenSpec,
  PluginRegistry,
  pluginReaderContextFields
} from '@legado/pluginengine';
import {
  ReaderInteractionBundle,
  ReaderInteractionPanel,
  ReaderInteractionProvider,
  ReaderInteractionProviderRegistry,
  ReaderParagraphInteraction
} from '../book/ReaderInteractionProvider';
import { PluginBookScope } from './PluginBookScope';
import { PluginReaderSignals } from './PluginReaderSignals';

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

/** 处理器先交出能显示的正文，剩下的联网工作交给 handler 在后台做，做完宿主重新处理这一章。 */
interface PluginDeferredTask {
  pluginId: string;
  handler: string;
  payload: Record<string, unknown>;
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
  private static readonly DEFERRED_WALL_TIMEOUT_MS: number = 45000;
  /** 正在后台补全的「插件 + 书 + 章」，同一项不重复跑。 */
  private static deferredRunning: Set<string> = new Set<string>();
  /** 补全完成后的那一次重新处理：这次返回的 deferred 不再执行，否则拿不到数据的插件会一直循环。 */
  private static deferredSettled: Set<string> = new Set<string>();
  /** 每个插件同时最多跑几个补全：单插件并发上限是 4，留两个给正文处理和面板，免得它们排队等补全。 */
  private static readonly MAX_DEFERRED_PER_PLUGIN: number = 2;
  private static deferredActive: Map<string, number> = new Map<string, number>();
  private static deferredWaiters: Map<string, (() => void)[]> = new Map<string, (() => void)[]>();

  static install(): void {
    if (PluginContentBridge.installed) return;
    PluginContentBridge.installed = true;
    ReaderInteractionProviderRegistry.register(new CompositePluginInteractionProvider());
  }

  /** 对这本书生效的正文处理插件；用户在“本书插件”里关掉的不算。 */
  private static processorsFor(book: Book | null): BoundPluginContribution<PluginContentProcessorContribution>[] {
    const processors = PluginRegistry.getInstance().getContentProcessors();
    const disabled = PluginBookScope.disabledIds(book);
    if (disabled.length === 0) return processors;
    return processors.filter((bound: BoundPluginContribution<PluginContentProcessorContribution>): boolean =>
      !disabled.includes(bound.plugin.manifest.id));
  }

  static hasActiveContentProcessors(book: Book | null): boolean {
    return PluginContentBridge.processorsFor(book).length > 0;
  }

  static activeSignature(book: Book | null): string {
    return PluginRegistry.getInstance().contentProcessorSignature(PluginBookScope.disabledIds(book));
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

  /** 补全失败单独冷却：处理器本身是好的，重新处理时照常执行。 */
  private static deferredKey(failureKey: string): string {
    return `deferred:${failureKey}`;
  }

  private static async acquireDeferred(pluginId: string): Promise<void> {
    const active = PluginContentBridge.deferredActive.get(pluginId) || 0;
    if (active < PluginContentBridge.MAX_DEFERRED_PER_PLUGIN) {
      PluginContentBridge.deferredActive.set(pluginId, active + 1);
      return;
    }
    await new Promise<void>((resolve: () => void): void => {
      const waiters = PluginContentBridge.deferredWaiters.get(pluginId) || [];
      waiters.push(resolve);
      PluginContentBridge.deferredWaiters.set(pluginId, waiters);
    });
  }

  /** 有人在等就把名额直接交给他，计数不变。 */
  private static releaseDeferred(pluginId: string): void {
    const next = PluginContentBridge.deferredWaiters.get(pluginId)?.shift();
    if (next) {
      next();
      return;
    }
    const active = (PluginContentBridge.deferredActive.get(pluginId) || 1) - 1;
    if (active > 0) PluginContentBridge.deferredActive.set(pluginId, active);
    else PluginContentBridge.deferredActive.delete(pluginId);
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
    const deferred: PluginDeferredTask[] = [];

    for (const bound of PluginContentBridge.processorsFor(book)) {
      const pluginId = bound.plugin.manifest.id;
      const failureKey = PluginContentBridge.failureKey(pluginId, book?.bookUrl || '', chapterIndex);
      const settled = PluginContentBridge.deferredSettled.delete(failureKey);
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
      let task: PluginDeferredTask | null = null;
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
              { cpuTimeoutMs: 4000, wallTimeoutMs: 10000, interactive: false, contentPipeline: true }
            );
            if (typeof res.data === 'string') return res.data;
            if (res.data && typeof res.data === 'object') {
              const r = res.data as Record<string, unknown>;
              task = PluginContentBridge.parseDeferred(pluginId, r['deferred']);
              if (typeof r['content'] === 'string') return r['content'];
              if (typeof r['text'] === 'string') return r['text'];
            }
            return plainText;
          }
        );
        PluginContentBridge.failedUntil.delete(failureKey);
        if (task && !settled) {
          if ((PluginContentBridge.failedUntil.get(PluginContentBridge.deferredKey(failureKey)) || 0) > Date.now()) {
            // 刚补全失败过：先显示没补全的正文，不缓存，冷却过后再进这一章时重来。
            result.complete = false;
          } else {
            deferred.push(task);
          }
        }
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
    if (deferred.length > 0 && book) {
      PluginContentBridge.runDeferred(book, chapterIndex, chapterTitle || '', deferred);
    }
    return result;
  }

  private static parseDeferred(pluginId: string, raw: unknown): PluginDeferredTask | null {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    const record = raw as Record<string, unknown>;
    const handler = typeof record['handler'] === 'string' ? (record['handler'] as string).trim() : '';
    if (!handler) return null;
    const payload = record['payload'];
    return {
      pluginId,
      handler,
      payload: payload && typeof payload === 'object' && !Array.isArray(payload) ?
        payload as Record<string, unknown> : {}
    };
  }

  /**
   * 后台跑各插件的补全函数。插件把拿到的数据写进自己的存储，宿主等这一章的补全都结束后只刷新一次，
   * 让整条处理链重新跑。补全失败的插件进入冷却，并丢掉缓存的正文，冷却过后再进这一章时重来。
   */
  private static async runDeferred(book: Book, chapterIndex: number, chapterTitle: string,
    tasks: PluginDeferredTask[]): Promise<void> {
    const registry = PluginRegistry.getInstance();
    const settled: string[] = [];
    let failed = false;
    await Promise.all(tasks.map(async (task: PluginDeferredTask): Promise<void> => {
      const key = PluginContentBridge.failureKey(task.pluginId, book.bookUrl, chapterIndex);
      const plugin = registry.getPlugin(task.pluginId);
      if (!plugin || PluginContentBridge.deferredRunning.has(key)) return;
      PluginContentBridge.deferredRunning.add(key);
      const fields = pluginReaderContextFields(plugin.manifest, {
        bookUrl: book.bookUrl,
        bookName: book.name,
        author: book.author,
        chapterTitle
      });
      const payload: Record<string, unknown> = { ...task.payload };
      payload['bookUrl'] = fields['bookUrl'];
      payload['bookName'] = fields['bookName'];
      payload['author'] = fields['author'];
      payload['chapterTitle'] = fields['chapterTitle'];
      payload['chapterIndex'] = chapterIndex;
      await PluginContentBridge.acquireDeferred(task.pluginId);
      try {
        const res = await registry.invokePlugin<unknown>(task.pluginId, task.handler, payload, {
          cpuTimeoutMs: 4000,
          wallTimeoutMs: PluginContentBridge.DEFERRED_WALL_TIMEOUT_MS,
          interactive: false,
          contentPipeline: true
        });
        // 明确返回 false 表示没有新内容（例如这一章没有评论），不必重排。
        if (res.data !== false) settled.push(key);
      } catch (err) {
        failed = true;
        PluginContentBridge.markFailed(PluginContentBridge.deferredKey(key));
        registry.appendLog(task.pluginId, 'warn',
          `正文补全失败（第 ${chapterIndex + 1} 章，${task.handler}）：${err instanceof Error ? err.message : String(err)}`);
      } finally {
        PluginContentBridge.releaseDeferred(task.pluginId);
        PluginContentBridge.deferredRunning.delete(key);
      }
    }));
    if (PluginContentBridge.deferredSettled.size > PluginContentBridge.MAX_FAILURE_ENTRIES) {
      PluginContentBridge.deferredSettled.clear();
    }
    for (const key of settled) PluginContentBridge.deferredSettled.add(key);
    if (settled.length > 0) {
      PluginReaderSignals.emitContentInvalidated(book.bookUrl, chapterIndex, true);
    } else if (failed) {
      PluginReaderSignals.emitContentInvalidated(book.bookUrl, chapterIndex, false);
    }
  }

  /** 插件主动要求重新处理某一章：之前失败的冷却不再拦它。 */
  static invalidateChapter(bookUrl: string, chapterIndex: number): void {
    const suffix = `|${bookUrl}|${chapterIndex}`;
    for (const key of Array.from(PluginContentBridge.failedUntil.keys())) {
      if (key.endsWith(suffix)) PluginContentBridge.failedUntil.delete(key);
    }
    PluginReaderSignals.emitContentInvalidated(bookUrl, chapterIndex, true);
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
