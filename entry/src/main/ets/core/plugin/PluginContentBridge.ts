import { Book, BookSource } from '@legado/sourceengine';
import {
  BoundPluginContribution,
  PluginCancelToken,
  PluginContentProcessorContribution,
  PluginContentTaskState,
  PluginManifest,
  PluginMarkerOffset,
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
import { ReaderSolidText, ReaderStyleRange, ReaderStyleRangeMapper } from '../reader/ReaderStyleRanges';
import { PluginBookScope } from './PluginBookScope';
import { PluginChapterOutline } from './PluginReaderSession';
import { PluginReaderSignals } from './PluginReaderSignals';
import { PluginThoughtSheet } from './PluginThoughtSheet';

const PROTECTED_MARKER_RE: RegExp = /\[\[(?:LEGADO_READER_ACTION[^\]]*|LEGADO_EPUB_IMAGE:[^\]]*)\]\]/g;
const PLUGIN_INTERACTION_URL_PREFIX: string = 'plugin-interaction://';
const ACTION_MARKER_RE: RegExp = /\[\[LEGADO_READER_ACTION_V3:([^\]]*)\]\]/g;

/** 换过占位符的正文；markers 是被换下来的原文，offsets 是各占位符的位置。 */
export class PluginMaskedText {
  text: string = '';
  markers: string[] = [];
  offsets: PluginMarkerOffset[] = [];
}

/** 点开互动标记的结果：sheet 由宿主画，panel 是插件自己的网页面板；都没有说明现在打不开。 */
export class PluginInteractionOpening {
  sheet: PluginThoughtSheet | null = null;
  panel: PluginPanelOpenSpec | null = null;
}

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

/** 正在进行的后台补全。换了设置、插件要求重来、或者读者走远了，就通过令牌叫停。 */
interface ContentTaskRun {
  pluginId: string;
  bookUrl: string;
  chapterIndex: number;
  signature: string;
  /** handler 与 payload；插件要求重来时，内容没变就接着跑原来的。 */
  request: string;
  token: PluginCancelToken;
  /** 开始之后插件又要求过重新处理这一章。 */
  stale: boolean;
}

/** 补全函数要求再来一轮。 */
interface ContentTaskStep {
  handler: string;
  payload: Record<string, unknown>;
  delayMs: number;
  /** 先把已经补上的部分显示出来。 */
  rerender: boolean;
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
  /** 有插件说章首那张图里已经画了章名。 */
  titleInImage: boolean = false;
  /** 各插件按范围点名的样式，位置对着 text。 */
  styleRanges: ReaderStyleRange[] = [];
}

export class PluginContentBridge {
  private static installed: boolean = false;
  /** 插件 + 书 + 章 → 失败后到什么时刻才再试。正文不缓存失败结果，没有这个冷却会在每次翻页时重新等一遍超时。 */
  private static failedUntil: Map<string, number> = new Map<string, number>();
  private static readonly FAILURE_COOLDOWN_MS: number = 15000;
  private static readonly MAX_FAILURE_ENTRIES: number = 256;
  /** 一个插件一章最多点名多少处样式。 */
  private static readonly MAX_STYLE_RANGES: number = 2000;
  private static readonly DEFERRED_WALL_TIMEOUT_MS: number = 45000;
  /** 一次补全最多自动续多少轮、总共多久：给长章翻译留够时间，又不会有插件无休止地跑下去。 */
  private static readonly MAX_DEFERRED_ROUNDS: number = 30;
  private static readonly MAX_DEFERRED_TOTAL_MS: number = 20 * 60 * 1000;
  private static readonly MAX_ROUND_DELAY_MS: number = 30000;
  /** 续跑途中刷新画面的最短间隔。 */
  private static readonly RERENDER_INTERVAL_MS: number = 5000;
  /** 正在后台补全的「插件 + 书 + 章」，同一项不重复跑。 */
  private static deferredRuns: Map<string, ContentTaskRun> = new Map<string, ContentTaskRun>();
  /** 每一章最近一次补全的状态，供插件自己的面板查看。 */
  private static taskStates: Map<string, PluginContentTaskState> = new Map<string, PluginContentTaskState>();
  private static readonly MAX_TASK_STATES: number = 64;
  /** 正文交出去之后的附属任务：每个插件排成一队，不占补全的名额。 */
  private static afterReturnQueues: Map<string, Promise<void>> = new Map<string, Promise<void>>();
  private static afterReturnKeys: Set<string> = new Set<string>();
  private static readonly AFTER_RETURN_DELAY_MS: number = 200;
  private static readonly MAX_AFTER_RETURN_PENDING: number = 16;
  /** 补全完成后的那一次重新处理：这次返回的 deferred 不再执行，否则拿不到数据的插件会一直循环。 */
  private static deferredSettled: Set<string> = new Set<string>();
  /** 每个插件同时最多跑几个补全：单插件并发上限是 4，留两个给正文处理和面板，免得它们排队等补全。 */
  private static readonly MAX_DEFERRED_PER_PLUGIN: number = 2;
  private static deferredActive: Map<string, number> = new Map<string, number>();
  private static deferredWaiters: Map<string, (() => void)[]> = new Map<string, (() => void)[]>();

  /** 「书 + 章」→ 这一章暂时跳过的插件。只记到关书为止，用来对照处理前的正文。 */
  private static skipped: Map<string, string[]> = new Map<string, string[]>();

  static skippedIds(bookUrl: string, chapterIndex: number): string[] {
    return PluginContentBridge.skipped.get(`${bookUrl}|${chapterIndex}`) || [];
  }

  static setSkipped(bookUrl: string, chapterIndex: number, pluginId: string, skip: boolean): void {
    const ids = PluginContentBridge.skippedIds(bookUrl, chapterIndex).filter((id: string): boolean => id !== pluginId);
    if (skip) ids.push(pluginId);
    if (ids.length > 0) PluginContentBridge.skipped.set(`${bookUrl}|${chapterIndex}`, ids.sort());
    else PluginContentBridge.skipped.delete(`${bookUrl}|${chapterIndex}`);
  }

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

  private static interactionPluginId(url: string): string {
    if (!url.startsWith(PLUGIN_INTERACTION_URL_PREFIX)) return '';
    const rest = url.slice(PLUGIN_INTERACTION_URL_PREFIX.length);
    const slash = rest.indexOf('/');
    return slash >= 0 ? rest.slice(0, slash) : rest;
  }

  /** 这个插件的段评由宿主的原生界面来画（清单写了 nativeDetails）。 */
  static interactionOpensNatively(url: string): boolean {
    const rec = PluginRegistry.getInstance().getPlugin(PluginContentBridge.interactionPluginId(url));
    const inter = rec?.manifest.contributes.interaction;
    return !!rec && rec.enabled && !!inter && inter.nativeDetails === true && !!inter.panelHandler;
  }

  /** 点开正文里的互动标记。写了 nativeDetails 的插件返回 { sheet } 时给 sheet，否则照旧打开它自己的面板。 */
  static async openInteraction(url: string): Promise<PluginInteractionOpening> {
    const opening = new PluginInteractionOpening();
    const pluginId = PluginContentBridge.interactionPluginId(url);
    const rawQuery = url.slice(PLUGIN_INTERACTION_URL_PREFIX.length + pluginId.length + 1);
    const rec = PluginRegistry.getInstance().getPlugin(pluginId);
    const inter = rec?.manifest.contributes.interaction;
    if (!rec || !rec.enabled || !inter) return opening;
    const native = PluginContentBridge.interactionOpensNatively(url);
    if (!inter.panel && !native) return opening;

    let panelData: Object | null = { target: rawQuery } as Record<string, Object>;
    if (inter.panelHandler) {
      // 旧宿主不带 nativeDetails：插件凭它就知道这次能不能返回 { sheet }。
      const out = await PluginRegistry.getInstance().invokePlugin<Object | null>(
        pluginId,
        inter.panelHandler,
        native ? { target: rawQuery, nativeDetails: true } : { target: rawQuery }
      );
      panelData = out.data;
    }
    if (native && panelData && typeof panelData === 'object') {
      opening.sheet = PluginThoughtSheet.parseComments(pluginId, (panelData as Record<string, unknown>)['sheet'],
        { target: rawQuery });
      if (opening.sheet) return opening;
    }
    if (!inter.panel) return opening;
    opening.panel = {
      pluginId,
      title: inter.title || rec.manifest.name,
      panelPath: inter.panel,
      initialData: panelData,
      navigationStyle: inter.navigationStyle,
      capsule: inter.capsule
    };
    return opening;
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
    chapterTitle: string,
    outline: PluginChapterOutline | null = null
  ): Promise<PluginContentResult> {
    const result = new PluginContentResult();
    result.text = content || '';
    if (!content) return result;
    const deferred: PluginDeferredTask[] = [];
    const afterReturn: PluginDeferredTask[] = [];

    const skipped = PluginContentBridge.skippedIds(book?.bookUrl || '', chapterIndex);
    for (const bound of PluginContentBridge.processorsFor(book)) {
      const pluginId = bound.plugin.manifest.id;
      if (skipped.includes(pluginId)) continue;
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
      let follow: PluginDeferredTask | null = null;
      let styled: ReaderStyleRange[] = [];
      const before = result.text;
      try {
        result.text = await PluginContentBridge.transformPreservingMarkers(
          result.text,
          async (plainText: string, markerOffsets: PluginMarkerOffset[]): Promise<string> => {
            const res = await PluginRegistry.getInstance().invokePlugin<unknown>(
              pluginId,
              bound.contribution.handler,
              {
                text: plainText,
                content: plainText,
                markerOffsets,
                bookUrl: bookFields['bookUrl'],
                bookName: bookFields['bookName'],
                author: bookFields['author'],
                chapterIndex,
                chapterTitle: bookFields['chapterTitle'],
                ...PluginContentBridge.outlineFields(bound.plugin.manifest.permissions, outline)
              },
              { cpuTimeoutMs: 4000, wallTimeoutMs: 10000, interactive: false, contentPipeline: true }
            );
            if (typeof res.data === 'string') return res.data;
            if (res.data && typeof res.data === 'object') {
              const r = res.data as Record<string, unknown>;
              task = PluginContentBridge.parseDeferred(pluginId, r['deferred']);
              follow = PluginContentBridge.parseDeferred(pluginId, r['afterReturn']);
              if (r['titleInImage'] === true) result.titleInImage = true;
              const text = typeof r['content'] === 'string' ? r['content'] as string :
                (typeof r['text'] === 'string' ? r['text'] as string : plainText);
              styled = PluginContentBridge.parseStyleRanges(bound.plugin.manifest, r['styleRanges'], text, chapterIndex);
              return text;
            }
            return plainText;
          }
        );
        PluginContentBridge.failedUntil.delete(failureKey);
        // 前面插件点的名跟着这次改动挪；同一处文字先处理的插件先算数。
        result.styleRanges = ReaderStyleRangeMapper.follow(before, result.text, result.styleRanges).concat(styled);
        if (follow) afterReturn.push(follow);
        if (task) {
          if ((PluginContentBridge.failedUntil.get(PluginContentBridge.deferredKey(failureKey)) || 0) > Date.now()) {
            // 刚补全失败过：先显示手里有的正文，不缓存，冷却过后再进这一章时重来。
            result.complete = false;
          } else if (!settled) {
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
      PluginContentBridge.runDeferred(book, chapterIndex, chapterTitle || '', deferred, outline);
    }
    if (book) {
      for (const follow of afterReturn) {
        PluginContentBridge.queueAfterReturn(book, chapterIndex, chapterTitle || '', follow, outline);
      }
    }
    return result;
  }

  /** 补全与附属任务的入参：插件自己的 payload 加上书与章，章节序号等由宿主说了算。 */
  private static taskPayload(book: Book, chapterIndex: number, chapterTitle: string, manifest: PluginManifest,
    payload: Record<string, unknown>, outline: PluginChapterOutline | null): Record<string, unknown> {
    const fields = pluginReaderContextFields(manifest, {
      bookUrl: book.bookUrl,
      bookName: book.name,
      author: book.author,
      chapterTitle
    });
    return {
      ...payload,
      bookUrl: fields['bookUrl'],
      bookName: fields['bookName'],
      author: fields['author'],
      chapterTitle: fields['chapterTitle'],
      chapterIndex,
      ...PluginContentBridge.outlineFields(manifest.permissions, outline)
    };
  }

  /**
   * 画划线、写统计、预取下一章这类不影响正文的事：正文交出去之后再做，不占补全机会，做完也不重排。
   * 同一章已经排着队的不重复排；失败只记日志。
   */
  private static queueAfterReturn(book: Book, chapterIndex: number, chapterTitle: string, task: PluginDeferredTask,
    outline: PluginChapterOutline | null): void {
    const key = PluginContentBridge.failureKey(task.pluginId, book.bookUrl, chapterIndex);
    if (PluginContentBridge.afterReturnKeys.has(key) ||
      PluginContentBridge.afterReturnKeys.size >= PluginContentBridge.MAX_AFTER_RETURN_PENDING) return;
    PluginContentBridge.afterReturnKeys.add(key);
    const registry = PluginRegistry.getInstance();
    const previous = PluginContentBridge.afterReturnQueues.get(task.pluginId) || Promise.resolve();
    const next = previous.then(async (): Promise<void> => {
      await new Promise<void>((resolve: () => void): void => {
        setTimeout(resolve, PluginContentBridge.AFTER_RETURN_DELAY_MS);
      });
      // 开始执行就让出位置：执行期间正文又变了，可以再排一次。
      PluginContentBridge.afterReturnKeys.delete(key);
      const plugin = registry.getPlugin(task.pluginId);
      if (!plugin || !plugin.enabled) return;
      try {
        await registry.invokePlugin<unknown>(task.pluginId, task.handler,
          PluginContentBridge.taskPayload(book, chapterIndex, chapterTitle, plugin.manifest, task.payload, outline),
          { cpuTimeoutMs: 2000, wallTimeoutMs: 10000, interactive: false, contentPipeline: true });
      } catch (err) {
        registry.appendLog(task.pluginId, 'warn',
          `afterReturn 执行失败（第 ${chapterIndex + 1} 章，${task.handler}）：${err instanceof Error ? err.message : String(err)}`);
      }
    });
    PluginContentBridge.afterReturnQueues.set(task.pluginId, next);
    next.then((): void => {
      if (PluginContentBridge.afterReturnQueues.get(task.pluginId) === next) {
        PluginContentBridge.afterReturnQueues.delete(task.pluginId);
      }
    });
  }

  /** 总章数与前后章名，和章名一样要 bookshelf.read；没有权限时给 0 和空串。 */
  private static outlineFields(permissions: readonly string[], outline: PluginChapterOutline | null):
    Record<string, unknown> {
    const visible = permissions.includes('bookshelf.read') ? outline : null;
    return {
      chapterCount: visible ? visible.count : 0,
      prevChapterTitle: visible ? visible.prevTitle : '',
      nextChapterTitle: visible ? visible.nextTitle : ''
    };
  }

  /**
   * 处理器返回的 styleRanges：位置按它返回的文字（占位符也占位置）算，含起点不含终点。
   * 写错的那几处跳过并记日志，正文和其余的照常。
   */
  private static parseStyleRanges(manifest: PluginManifest, raw: unknown, text: string,
    chapterIndex: number): ReaderStyleRange[] {
    if (raw === undefined || raw === null) return [];
    const warn = (message: string): void => PluginRegistry.getInstance().appendLog(manifest.id, 'warn',
      `styleRanges（第 ${chapterIndex + 1} 章）${message}`);
    if (!manifest.permissions.some((item): boolean => item === 'reader.style')) {
      warn('没有生效：需要声明 reader.style 权限');
      return [];
    }
    if (!Array.isArray(raw)) {
      warn('没有生效：必须是数组');
      return [];
    }
    const solid = ReaderSolidText.of(text);
    const result: ReaderStyleRange[] = [];
    let invalid = 0;
    for (const item of (raw as unknown[]).slice(0, PluginContentBridge.MAX_STYLE_RANGES)) {
      const record = (item && typeof item === 'object' ? item : {}) as Record<string, unknown>;
      const id = record['id'];
      const start = record['start'];
      const end = record['end'];
      if (typeof id !== 'string' || !id || typeof start !== 'number' || typeof end !== 'number' ||
        !Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end <= start || end > text.length) {
        invalid++;
        continue;
      }
      const range = new ReaderStyleRange(ReaderStyleRange.pluginRuleKey(manifest.id, id),
        solid.ordinalAt(start), solid.ordinalAt(end));
      // 范围里只有空白、图片或段评入口：没有字可以套样式，不算写错。
      if (range.end > range.start) result.push(range);
    }
    if (invalid > 0) warn(`有 ${invalid} 处的 id 或位置不对，已跳过`);
    if (raw.length > PluginContentBridge.MAX_STYLE_RANGES) {
      warn(`超过 ${PluginContentBridge.MAX_STYLE_RANGES} 处，后面的没有用上`);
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
    tasks: PluginDeferredTask[], outline: PluginChapterOutline | null): Promise<void> {
    const settled: string[] = [];
    let forget = false;
    await Promise.all(tasks.map(async (task: PluginDeferredTask): Promise<void> => {
      const key = PluginContentBridge.failureKey(task.pluginId, book.bookUrl, chapterIndex);
      const run = PluginContentBridge.startRun(key, book, chapterIndex, task);
      if (!run) return;
      const outcome = await PluginContentBridge.runRounds(book, chapterTitle, run, task, outline);
      if (PluginContentBridge.deferredRuns.get(key) === run) {
        PluginContentBridge.deferredRuns.delete(key);
        // 半路停下的这一章没有补全完，不能留着当完整结果；被新的一轮顶替时由新的那轮负责。
        if (outcome === 'cancelled') forget = true;
      }
      if (outcome === 'settled' || outcome === 'partial') settled.push(key);
      if (outcome === 'failed') forget = true;
    }));
    if (PluginContentBridge.deferredSettled.size > PluginContentBridge.MAX_FAILURE_ENTRIES) {
      PluginContentBridge.deferredSettled.clear();
    }
    for (const key of settled) PluginContentBridge.deferredSettled.add(key);
    if (settled.length > 0) {
      PluginReaderSignals.emitContentInvalidated(book.bookUrl, chapterIndex, true);
    } else if (forget) {
      PluginReaderSignals.emitContentInvalidated(book.bookUrl, chapterIndex, false);
    }
  }

  /** 已经有一轮在跑：设置没变、插件也没要求重来（或要求了但要做的事没变）就让它继续，否则叫停旧的。 */
  private static startRun(key: string, book: Book, chapterIndex: number, task: PluginDeferredTask): ContentTaskRun | null {
    if (!PluginRegistry.getInstance().getPlugin(task.pluginId)) return null;
    const signature = PluginContentBridge.activeSignature(book);
    const request = `${task.handler}\n${JSON.stringify(task.payload)}`;
    const current = PluginContentBridge.deferredRuns.get(key);
    if (current) {
      if (current.signature === signature && (!current.stale || current.request === request)) {
        current.stale = false;
        return null;
      }
      current.token.cancel();
    }
    const run: ContentTaskRun = {
      pluginId: task.pluginId, bookUrl: book.bookUrl, chapterIndex, signature, request, token: new PluginCancelToken(), stale: false
    };
    PluginContentBridge.deferredRuns.set(key, run);
    return run;
  }

  private static async runRounds(book: Book, chapterTitle: string, run: ContentTaskRun, task: PluginDeferredTask,
    outline: PluginChapterOutline | null): Promise<'settled' | 'partial' | 'idle' | 'failed' | 'cancelled'> {
    const registry = PluginRegistry.getInstance();
    const key = PluginContentBridge.failureKey(run.pluginId, run.bookUrl, run.chapterIndex);
    const state: PluginContentTaskState = {
      chapterIndex: run.chapterIndex, phase: 'queued', round: 1, startedAt: Date.now(), updatedAt: Date.now()
    };
    const update = (phase: PluginContentTaskState['phase'], error: string = ''): void => {
      state.phase = phase;
      state.updatedAt = Date.now();
      if (error) state.error = error;
      // 被新的一轮顶替后，旧的不再改状态。
      if (phase === 'cancelled' && PluginContentBridge.deferredRuns.get(key) !== run) return;
      PluginContentBridge.rememberTask(key, state);
    };
    const place = `第 ${run.chapterIndex + 1} 章，${task.handler}`;
    let handler = task.handler;
    let payload = task.payload;
    let shownAt = Date.now();
    /** 前面几轮补上了、画面还没跟上。 */
    let unseen = false;
    update('queued');
    for (let round = 1; ; round++) {
      state.round = round;
      const plugin = registry.getPlugin(run.pluginId);
      if (!plugin) return 'cancelled';
      let step: ContentTaskStep | null = null;
      let changed = true;
      await PluginContentBridge.acquireDeferred(run.pluginId);
      try {
        if (run.token.cancelled) {
          update('cancelled');
          return 'cancelled';
        }
        update('running');
        const res = await registry.invokePlugin<unknown>(run.pluginId, handler, {
          ...PluginContentBridge.taskPayload(book, run.chapterIndex, chapterTitle, plugin.manifest, payload, outline),
          round
        }, {
          cpuTimeoutMs: 4000,
          wallTimeoutMs: PluginContentBridge.DEFERRED_WALL_TIMEOUT_MS,
          interactive: false,
          contentPipeline: true,
          cancel: run.token
        });
        step = PluginContentBridge.parseStep(res.data, handler, payload, state);
        // 明确返回 false 表示没有新内容（例如这一章没有评论），不必重排。
        changed = res.data !== false && !PluginContentBridge.declinesRerender(res.data);
      } catch (err) {
        if (!run.token.cancelled) {
          const message = err instanceof Error ? err.message : String(err);
          PluginContentBridge.markFailed(PluginContentBridge.deferredKey(key));
          registry.appendLog(run.pluginId, 'warn', `正文补全失败（${place}，第 ${round} 轮）：${message}`);
          update('failed', message);
          // 前面几轮已经补上的先显示出来。
          return round > 1 ? 'partial' : 'failed';
        }
      } finally {
        PluginContentBridge.releaseDeferred(run.pluginId);
      }
      if (run.token.cancelled) {
        update('cancelled');
        registry.appendLog(run.pluginId, 'info', `正文补全已停止（${place}，第 ${round} 轮）：读者已离开这一章或设置有变`);
        return 'cancelled';
      }
      if (!step) {
        update('done');
        return changed || unseen ? 'settled' : 'idle';
      }
      if (round >= PluginContentBridge.MAX_DEFERRED_ROUNDS ||
        Date.now() - state.startedAt >= PluginContentBridge.MAX_DEFERRED_TOTAL_MS) {
        const message = `续跑到上限（${round} 轮 / ${Math.round((Date.now() - state.startedAt) / 1000)} 秒）仍未完成`;
        PluginContentBridge.markFailed(PluginContentBridge.deferredKey(key));
        registry.appendLog(run.pluginId, 'warn', `正文补全${message}（${place}）`);
        update('failed', message);
        return 'partial';
      }
      handler = step.handler;
      payload = step.payload;
      update('queued');
      unseen = true;
      if (step.rerender && Date.now() - shownAt >= PluginContentBridge.RERENDER_INTERVAL_MS) {
        shownAt = Date.now();
        unseen = false;
        PluginReaderSignals.emitContentInvalidated(run.bookUrl, run.chapterIndex, true);
      }
      if (step.delayMs > 0) {
        const wait = new Promise<void>((resolve: () => void): void => {
          setTimeout(resolve, step ? step.delayMs : 0);
        });
        await run.token.race(wait).catch((): void => {});
      }
    }
  }

  /** `{ done: false }` 才续跑；没写 next 时用原来的函数和 payload 再来一次。 */
  private static parseStep(raw: unknown, handler: string, payload: Record<string, unknown>,
    state: PluginContentTaskState): ContentTaskStep | null {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    const record = raw as Record<string, unknown>;
    if (record['progress'] !== undefined && JSON.stringify(record['progress']).length <= 4096) {
      state.progress = record['progress'];
    }
    if (record['done'] !== false) return null;
    const next = record['next'] && typeof record['next'] === 'object' ? record['next'] as Record<string, unknown> : {};
    const nextHandler = typeof next['handler'] === 'string' ? (next['handler'] as string).trim() : '';
    const nextPayload = next['payload'];
    const delay = Number(record['delayMs'] ?? 0);
    return {
      handler: nextHandler || handler,
      payload: nextPayload && typeof nextPayload === 'object' && !Array.isArray(nextPayload) ?
        nextPayload as Record<string, unknown> : payload,
      delayMs: Number.isFinite(delay) ? Math.min(Math.max(delay, 0), PluginContentBridge.MAX_ROUND_DELAY_MS) : 0,
      rerender: record['rerender'] === true
    };
  }

  private static declinesRerender(raw: unknown): boolean {
    return !!raw && typeof raw === 'object' && !Array.isArray(raw) && (raw as Record<string, unknown>)['done'] === true &&
      (raw as Record<string, unknown>)['rerender'] === false;
  }

  private static rememberTask(key: string, state: PluginContentTaskState): void {
    PluginContentBridge.taskStates.delete(key);
    PluginContentBridge.taskStates.set(key, { ...state });
    if (PluginContentBridge.taskStates.size > PluginContentBridge.MAX_TASK_STATES) {
      const oldest = PluginContentBridge.taskStates.keys().next().value as string | undefined;
      if (oldest !== undefined) PluginContentBridge.taskStates.delete(oldest);
    }
  }

  static taskState(pluginId: string, bookUrl: string, chapterIndex: number): PluginContentTaskState | null {
    return PluginContentBridge.taskStates.get(PluginContentBridge.failureKey(pluginId, bookUrl, chapterIndex)) || null;
  }

  /** 读者换了章或关了书：停掉离得远的补全。前后各一章留着，那是刚读过或已经预先准备好的。chapterIndex 为 -1 表示关书。 */
  static readerMoved(bookUrl: string, chapterIndex: number): void {
    if (chapterIndex < 0) {
      for (const key of Array.from(PluginContentBridge.skipped.keys())) {
        if (key.startsWith(`${bookUrl}|`)) PluginContentBridge.skipped.delete(key);
      }
    }
    for (const run of Array.from(PluginContentBridge.deferredRuns.values())) {
      const near = run.bookUrl === bookUrl && chapterIndex >= 0 && Math.abs(run.chapterIndex - chapterIndex) <= 1;
      if (!near && (run.bookUrl === bookUrl || chapterIndex >= 0)) run.token.cancel();
    }
  }

  /** 插件主动要求重新处理某一章：之前失败的冷却不再拦它；它自己正在跑的补全等新结果出来再决定要不要换掉。 */
  static invalidateChapter(bookUrl: string, chapterIndex: number, pluginId: string = ''): void {
    const suffix = `|${bookUrl}|${chapterIndex}`;
    for (const key of Array.from(PluginContentBridge.failedUntil.keys())) {
      if (key.endsWith(suffix)) PluginContentBridge.failedUntil.delete(key);
    }
    const run = pluginId ? PluginContentBridge.deferredRuns.get(PluginContentBridge.failureKey(pluginId, bookUrl, chapterIndex)) : undefined;
    if (run) run.stale = true;
    PluginReaderSignals.emitContentInvalidated(bookUrl, chapterIndex, true);
  }

  /**
   * 插件自己写的互动标记里，只有热评、不要气泡的那种写作 cardOnly: true；阅读器认的是内部写法 c: 1，在这里换过去。
   * 没写按钮文字又带热评原文的，本来就没有气泡可画，一并按只画卡片处理，免得冒出“打开”气泡。
   */
  static normalizeInteractionMarkers(text: string): string {
    if (!text.includes(encodeURIComponent(PLUGIN_INTERACTION_URL_PREFIX))) return text;
    return text.replace(ACTION_MARKER_RE, (marker: string, encoded: string): string => {
      if (!encoded.includes('preview')) return marker;
      try {
        const record = JSON.parse(decodeURIComponent(encoded)) as Record<string, Object>;
        if (!String(record['url'] || '').startsWith(PLUGIN_INTERACTION_URL_PREFIX) || record['c'] === 1 ||
          !String(record['preview'] || '').trim()) return marker;
        if (record['cardOnly'] !== true && String(record['label'] || '').trim()) return marker;
        record['c'] = 1;
        record['label'] = '热评';
        delete record['cardOnly'];
        return `[[LEGADO_READER_ACTION_V3:${encodeURIComponent(JSON.stringify(record))}]]`;
      } catch (_) {
        return marker;
      }
    });
  }

  /** 正文里的宿主标记换成占位符：插件看到的正文都是这个样子，提前取的（getChapterText 的 masked）也一样。 */
  static maskMarkers(input: string): PluginMaskedText {
    const out = new PluginMaskedText();
    let shift = 0;
    const placeholderPrefix = '\uE000QYM_';
    const placeholderSuffix = '_\uE001';
    PROTECTED_MARKER_RE.lastIndex = 0;
    out.text = input.replace(PROTECTED_MARKER_RE, (match: string, start: number): string => {
      const placeholder = `${placeholderPrefix}${out.markers.length}${placeholderSuffix}`;
      out.markers.push(match);
      out.offsets.push({
        maskedStart: start - shift,
        maskedEnd: start - shift + placeholder.length,
        originalStart: start,
        originalEnd: start + match.length,
        type: match.startsWith('[[LEGADO_EPUB_IMAGE:') ? 'image' : 'action'
      });
      shift += match.length - placeholder.length;
      return placeholder;
    });
    return out;
  }

  /** 宿主标记换成占位符后交给 transformSegment，结果里再换回来；transformSegment 抛错时原样抛出。 */
  static async transformPreservingMarkers(
    input: string,
    transformSegment: (segment: string, offsets: PluginMarkerOffset[]) => Promise<string>
  ): Promise<string> {
    const masked = PluginContentBridge.maskMarkers(input);
    const transformed = PluginContentBridge.normalizeInteractionMarkers(await transformSegment(masked.text, masked.offsets));
    if (masked.markers.length === 0) return transformed;
    return transformed.replace(
      /\uE000QYM_(\d+)_\uE001/g,
      (_full: string, idxStr: string): string => masked.markers[Number(idxStr)] || ''
    );
  }
}
