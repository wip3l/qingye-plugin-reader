import { Context } from '@kit.AbilityKit';
import { router } from '@kit.ArkUI';
import { util } from '@kit.ArkTS';
import fs from '@ohos.file.fs';
import {
  BookSource,
  BookSourceDebugContext,
  BookSourceDebugNetworkTrace,
  BookSourceDebugStep,
  BookTypeSupport,
  SearchBook
} from '@legado/sourceengine';
import {
  parsePluginShadowSourceUrl,
  PluginRegistry,
  PluginSourceExploreFilter,
  PluginSourceExploreMenu,
  PluginNetworkTrace,
  PluginSourceExploreOptions,
  PluginSourceInfo,
  PluginSourceItem,
  PluginSourceItemPage,
  PluginSourceOpenRequest,
  PluginSourceSearchRequest,
  resolveManifestContentSource
} from '@legado/pluginengine';
import { AppDatabase } from '../../model/data/AppDatabase';
import { BookCoverCache } from '../../utils/BookCoverCache';
import { ExploreResultCache } from '../../utils/ExploreResultCache';
import { WebParseSettingsStore } from '../../utils/WebParseSettingsStore';
import { ExploreCoordinator, ExploreEntry, ExploreFilterGroup, ExplorePageInfo } from '../book/ExploreCoordinator';
import { SearchCoordinator, SearchProgress } from '../book/SearchCoordinator';
import { PluginContentSourceBridge } from './PluginContentSourceBridge';
import { PLUGIN_VIRTUAL_ORIGIN } from './PluginWebAssetPolicy';

/** 一次 source.search / explore 最多把多少条书源引擎请求记进插件轨迹（轨迹总共只留 80 条，别把插件自己的请求挤光）。 */
const MAX_ENGINE_TRACES_PER_CALL: number = 40;

/** 宿主替插件记住的一条结果：真实 SearchBook 只留在这里，插件拿到的是随机 id。 */
class SourceItemRecord {
  pluginId: string = '';
  book: SearchBook = new SearchBook();
  sourceId: string = '';
  sourceName: string = '';
  touchedAt: number = 0;
}

/** 某个插件看到的书源 id ↔ 书源地址，以及发现菜单 id ↔ 菜单条目。 */
class PluginSourceScope {
  sourceUrls: Map<string, string> = new Map<string, string>();
  sourceListAt: number = 0;
  menus: Map<string, ExploreEntry> = new Map<string, ExploreEntry>();
  explore: ExploreCoordinator = PluginSourceScope.createExplore();
  activeExplores: number = 0;
  exploreWaiters: Array<() => void> = [];
  search: SearchCoordinator | null = null;
  searchSerial: number = 0;

  /** 插件浏览书源不受「发现页是否展示」开关限制：书源有发现地址就能取菜单（见 hasExplore 与 enabledExplore 的分工）。 */
  private static createExplore(): ExploreCoordinator {
    const coordinator = new ExploreCoordinator();
    coordinator.ignoreDiscoverToggle = true;
    return coordinator;
  }
}

const SOURCE_COVER_SEGMENT: string = '__source_cover';
const SOURCE_LIST_TTL_MS: number = 30000;
const MAX_ITEMS_PER_PLUGIN: number = 1500;
const MAX_ITEM_AGE_MS: number = 6 * 60 * 60 * 1000;
const MAX_CONCURRENT_EXPLORES: number = 4;
const MAX_EXPLORE_ITEMS: number = 200;
const MAX_COVER_BYTES: number = 16 * 1024 * 1024;
const SEARCH_CONCURRENCY: number = 8;
/** source.invalidate 通知发现页、搜索页重新加载的最短间隔；窗口内的调用合并成窗口结束时的一次。 */
const INVALIDATE_MIN_INTERVAL_MS: number = 1000;

/**
 * source.read 的宿主实现：插件借用户已启用的书源列出书源、读取发现菜单、浏览发现、搜索，并凭条目 id 打开书籍详情。
 *
 * 插件拿不到书源地址、规则、变量、请求头或 Cookie：书源和菜单 id 是按插件做的稳定哈希，结果条目 id 是随机令牌，
 * 封面也换成只在本插件 HTML 面板里能加载的宿主代理地址，由宿主按书源规则（含封面解密）下载。
 */
export class PluginSourceAccessBridge {
  private static scopes: Map<string, PluginSourceScope> = new Map<string, PluginSourceScope>();
  private static items: Map<string, SourceItemRecord> = new Map<string, SourceItemRecord>();

  private static scope(pluginId: string): PluginSourceScope {
    let scope = PluginSourceAccessBridge.scopes.get(pluginId);
    if (!scope) {
      scope = new PluginSourceScope();
      PluginSourceAccessBridge.scopes.set(pluginId, scope);
    }
    return scope;
  }

  /** 插件被停用或卸载时丢掉它的书源映射、搜索与结果令牌。 */
  static forgetPlugin(pluginId: string): void {
    const scope = PluginSourceAccessBridge.scopes.get(pluginId);
    if (scope && scope.search) scope.search.cancel();
    if (scope) scope.explore.cancelPending();
    PluginSourceAccessBridge.scopes.delete(pluginId);
    const stale: string[] = [];
    PluginSourceAccessBridge.items.forEach((record: SourceItemRecord, id: string) => {
      if (record.pluginId === pluginId) stale.push(id);
    });
    for (const id of stale) PluginSourceAccessBridge.items.delete(id);
  }

  static pruneDisabledPlugins(): void {
    const registry = PluginRegistry.getInstance();
    const gone: string[] = [];
    PluginSourceAccessBridge.scopes.forEach((_scope: PluginSourceScope, pluginId: string) => {
      const record = registry.getPlugin(pluginId);
      if (!record || !record.enabled) gone.push(pluginId);
    });
    PluginSourceAccessBridge.items.forEach((record: SourceItemRecord) => {
      const plugin = registry.getPlugin(record.pluginId);
      if ((!plugin || !plugin.enabled) && !gone.includes(record.pluginId)) gone.push(record.pluginId);
    });
    for (const pluginId of gone) PluginSourceAccessBridge.forgetPlugin(pluginId);
  }

  private static assertOnlineReading(): void {
    if (!WebParseSettingsStore.enabled()) {
      throw new Error('请先启用在线阅读扩展插件');
    }
  }

  // ---------- 不透明 id ----------

  private static hash32(text: string, seed: number): number {
    let hash = seed >>> 0;
    for (let i = 0; i < text.length; i++) {
      hash = Math.imul(hash ^ text.charCodeAt(i), 0x01000193) >>> 0;
    }
    return hash >>> 0;
  }

  /** 同一插件、同一书源始终得到同一个 id（插件可以存起来下次用），不同插件拿到的 id 不同。 */
  static stableId(pluginId: string, kind: string, value: string): string {
    const text = `${kind}\n${pluginId}\n${value}`;
    const a = PluginSourceAccessBridge.hash32(text, 0x811c9dc5).toString(16).padStart(8, '0');
    const b = PluginSourceAccessBridge.hash32(text, 0x9e3779b9).toString(16).padStart(8, '0');
    return `${a}${b}`;
  }

  private static randomItemId(): string {
    return util.generateRandomUUID(false).replace(/-/g, '');
  }

  // ---------- 书源 ----------

  private static mediaTypeOfSource(source: BookSource): string {
    if (PluginContentSourceBridge.isPluginSource(source)) {
      const parsed = parsePluginShadowSourceUrl(source.bookSourceUrl);
      const record = PluginRegistry.getInstance().getPlugin(parsed.pluginId);
      const entry = record ? resolveManifestContentSource(record.manifest, parsed.sourceId) : null;
      if (entry) {
        const type = entry.contribution.mediaType;
        return type === 'text' ? 'novel' : type;
      }
      return 'novel';
    }
    const bits = BookTypeSupport.typeFromSource(source);
    if ((bits & BookTypeSupport.AUDIO) !== 0) return 'audio';
    if ((bits & BookTypeSupport.IMAGE) !== 0) return 'comic';
    if ((bits & BookTypeSupport.WEB_FILE) !== 0) return 'file';
    return 'novel';
  }

  private static async enabledSources(context: Context): Promise<BookSource[]> {
    const db = AppDatabase.getInstance();
    await db.initWithContext(context);
    const all: BookSource[] = await db.getAllBookSources();
    return all.filter((source: BookSource): boolean => source.enabled && !!(source.bookSourceUrl || '').trim());
  }

  /** 书源有没有发现能力；与用户是否让它出现在发现页（enabledExplore）无关。 */
  private static hasExploreUrl(source: BookSource): boolean {
    return !!(source.exploreUrl || '').trim();
  }

  static async listSources(context: Context, pluginId: string): Promise<PluginSourceInfo[]> {
    PluginSourceAccessBridge.assertOnlineReading();
    const scope = PluginSourceAccessBridge.scope(pluginId);
    const sources = await PluginSourceAccessBridge.enabledSources(context);
    scope.sourceUrls.clear();
    const out: PluginSourceInfo[] = [];
    for (const source of sources) {
      const id = PluginSourceAccessBridge.stableId(pluginId, 'source', source.bookSourceUrl);
      scope.sourceUrls.set(id, source.bookSourceUrl);
      const info: PluginSourceInfo = {
        id: id,
        name: source.bookSourceName || '',
        group: (source.bookSourceGroup || '').trim(),
        mediaType: PluginSourceAccessBridge.mediaTypeOfSource(source),
        canSearch: SearchCoordinator.isSearchableSource(source),
        canExplore: PluginSourceAccessBridge.hasExploreUrl(source),
        inDiscover: source.enabledExplore && PluginSourceAccessBridge.hasExploreUrl(source),
        isPlugin: PluginContentSourceBridge.isPluginSource(source)
      };
      out.push(info);
    }
    scope.sourceListAt = Date.now();
    return out;
  }

  /** 书源 id → 书源；映射过期或没见过这个 id 时重新扫一遍（插件可能把上次的 id 存在 kv 里）。 */
  private static async resolveSource(context: Context, pluginId: string, sourceId: string): Promise<BookSource> {
    const scope = PluginSourceAccessBridge.scope(pluginId);
    if (!scope.sourceUrls.has(sourceId) || Date.now() - scope.sourceListAt > SOURCE_LIST_TTL_MS) {
      await PluginSourceAccessBridge.listSources(context, pluginId);
    }
    const url = scope.sourceUrls.get(sourceId) || '';
    const source = url ? await AppDatabase.getInstance().getBookSource(url) : null;
    if (!source || !source.enabled) {
      throw new Error('书源不存在或已停用');
    }
    return source;
  }

  // ---------- 发现 ----------

  private static menuId(pluginId: string, entry: ExploreEntry): string {
    return PluginSourceAccessBridge.stableId(pluginId, 'menu',
      `${entry.sourceUrl}\n${entry.groupTitle || ''}\n${entry.title}\n${entry.url}`);
  }

  static async exploreMenus(context: Context, pluginId: string, sourceId: string): Promise<PluginSourceExploreMenu[]> {
    PluginSourceAccessBridge.assertOnlineReading();
    const source = await PluginSourceAccessBridge.resolveSource(context, pluginId, sourceId);
    if (!PluginSourceAccessBridge.hasExploreUrl(source)) {
      return [];
    }
    const scope = PluginSourceAccessBridge.scope(pluginId);
    const entries = await PluginSourceAccessBridge.withExploreSlot(scope,
      (): Promise<ExploreEntry[]> => scope.explore.getEntries('', source.bookSourceUrl));
    const out: PluginSourceExploreMenu[] = [];
    for (const entry of entries) {
      // 没有地址的项是分组标题，ExploreCoordinator 已经把它写进后续条目的 groupTitle。
      if (!entry.url) continue;
      const id = PluginSourceAccessBridge.menuId(pluginId, entry);
      scope.menus.set(id, entry);
      const menu: PluginSourceExploreMenu = {
        id: id,
        title: entry.title || '',
        group: entry.groupTitle || ''
      };
      out.push(menu);
    }
    return out;
  }

  /**
   * 书源的平台与筛选项。平台来自登录脚本的 sourceList 或发现脚本里的平台/来源选择器，筛选来自发现脚本或原生书源变量；
   * 与发现页一样要先跑一遍菜单才能捕获脚本里的选择器。
   */
  static async exploreFilters(context: Context, pluginId: string, sourceId: string): Promise<PluginSourceExploreFilter[]> {
    PluginSourceAccessBridge.assertOnlineReading();
    const source = await PluginSourceAccessBridge.resolveSource(context, pluginId, sourceId);
    if (!PluginSourceAccessBridge.hasExploreUrl(source)) {
      return [];
    }
    const scope = PluginSourceAccessBridge.scope(pluginId);
    return await PluginSourceAccessBridge.withExploreSlot(scope, async (): Promise<PluginSourceExploreFilter[]> => {
      await PluginSourceAccessBridge.captureSelectors(scope, source);
      return PluginSourceAccessBridge.collectFilters(scope, source.bookSourceUrl);
    });
  }

  /**
   * 切换平台或筛选：执行书源自己的切换脚本（原生书源直接改变量），选择写进书源变量，
   * 与发现页里的切换是同一份状态。返回切换后的平台 / 筛选项；菜单会变，插件需重新调用 exploreMenus。
   */
  static async setExploreFilter(context: Context, pluginId: string, sourceId: string, title: string,
    option: string): Promise<PluginSourceExploreFilter[]> {
    PluginSourceAccessBridge.assertOnlineReading();
    const source = await PluginSourceAccessBridge.resolveSource(context, pluginId, sourceId);
    if (!PluginSourceAccessBridge.hasExploreUrl(source)) {
      throw new Error('这个书源没有发现');
    }
    const url = source.bookSourceUrl;
    const scope = PluginSourceAccessBridge.scope(pluginId);
    return await PluginSourceAccessBridge.withExploreSlot(scope, async (): Promise<PluginSourceExploreFilter[]> => {
      await PluginSourceAccessBridge.captureSelectors(scope, source);
      const group = PluginSourceAccessBridge.collectFilters(scope, url)
        .find((item: PluginSourceExploreFilter): boolean => item.title === title);
      if (!group) {
        throw new Error(`这个书源没有「${title}」这个平台或筛选项`);
      }
      if (group.options.indexOf(option) < 0) {
        throw new Error(`「${title}」没有「${option}」这个选项`);
      }
      if (group.selected !== option) {
        const isScriptFilter = scope.explore.getDiscoveredFilters(url)
          .some((item: ExploreFilterGroup): boolean => item.title === title);
        const ok = isScriptFilter ? await scope.explore.applyExploreFilter(url, title, option) :
          await scope.explore.selectPlatform(url, option);
        if (!ok) {
          throw new Error(scope.explore.getNoticeMessage() || `切换到「${option}」失败，书源脚本没有执行成功`);
        }
        scope.explore.clearExploreMenuCache();
        // 菜单换了一套，旧的菜单 id 不再指向当前平台的内容。
        PluginSourceAccessBridge.forgetMenus(scope, url);
        // 切换后再跑一遍菜单，拿到书源脚本联动出的新选项与当前选择。
        await PluginSourceAccessBridge.captureSelectors(scope, source);
      }
      return PluginSourceAccessBridge.collectFilters(scope, url);
    });
  }

  private static async captureSelectors(scope: PluginSourceScope, source: BookSource): Promise<void> {
    const fresh = await AppDatabase.getInstance().getBookSource(source.bookSourceUrl);
    scope.explore.preparePlatformSelector(fresh || source);
    await scope.explore.getEntries('', source.bookSourceUrl);
  }

  private static collectFilters(scope: PluginSourceScope, sourceUrl: string): PluginSourceExploreFilter[] {
    const platform = scope.explore.getPlatformSelection(sourceUrl);
    const out: PluginSourceExploreFilter[] = [];
    let platformListed = false;
    for (const group of scope.explore.getDiscoveredFilters(sourceUrl)) {
      // 发现脚本里的平台/来源选择器同时也在筛选列表里，标成 platform 而不是再列一遍。
      const isPlatform = platform !== null && group.title === platform.title;
      if (isPlatform) platformListed = true;
      const item: PluginSourceExploreFilter = {
        title: group.title,
        options: group.options.slice(),
        selected: group.selected,
        kind: isPlatform ? 'platform' : 'filter'
      };
      out.push(item);
    }
    if (platform !== null && !platformListed) {
      const item: PluginSourceExploreFilter = {
        title: platform.title,
        options: platform.options.slice(),
        selected: platform.selected,
        kind: 'platform'
      };
      out.unshift(item);
    }
    return out.filter((item: PluginSourceExploreFilter): boolean => item.options.length > 0);
  }

  private static forgetMenus(scope: PluginSourceScope, sourceUrl: string): void {
    const stale: string[] = [];
    scope.menus.forEach((entry: ExploreEntry, id: string) => {
      if (entry.sourceUrl === sourceUrl) stale.push(id);
    });
    for (const id of stale) scope.menus.delete(id);
  }

  // ---------- 内容源失效（source.invalidate） ----------

  private static invalidateLastAt: Map<string, number> = new Map<string, number>();
  private static invalidatePending: Map<string, string[]> = new Map<string, string[]>();

  /**
   * 内容源插件登录、退出或切换机构后调用：这些影子书源的发现菜单与发现结果都不再可信。
   * 内存里的菜单缓存与菜单 id 每次都立即丢掉（所有插件作用域，别的插件也可能在浏览这些源）；
   * 持久化的发现结果清理与发现页 / 搜索页的重新加载同一插件 1 秒内只做一次，窗口内的后续调用合并到窗口结束时。
   */
  static async invalidateContentSources(context: Context, pluginId: string, sourceUrls: string[]): Promise<void> {
    PluginSourceAccessBridge.dropMenuCaches(sourceUrls);
    const now = Date.now();
    const last = PluginSourceAccessBridge.invalidateLastAt.get(pluginId) || 0;
    const wait = INVALIDATE_MIN_INTERVAL_MS - (now - last);
    if (wait <= 0) {
      PluginSourceAccessBridge.invalidateLastAt.set(pluginId, now);
      await ExploreResultCache.invalidateSources(context, sourceUrls);
      return;
    }
    const pending = PluginSourceAccessBridge.invalidatePending.get(pluginId);
    if (pending) {
      for (const url of sourceUrls) {
        if (pending.indexOf(url) < 0) pending.push(url);
      }
      return;
    }
    PluginSourceAccessBridge.invalidatePending.set(pluginId, sourceUrls.slice());
    setTimeout(() => {
      const urls = PluginSourceAccessBridge.invalidatePending.get(pluginId) || [];
      PluginSourceAccessBridge.invalidatePending.delete(pluginId);
      PluginSourceAccessBridge.invalidateLastAt.set(pluginId, Date.now());
      // 窗口内可能有页面按旧状态重新填了菜单缓存，这里再丢一次。
      PluginSourceAccessBridge.dropMenuCaches(urls);
      ExploreResultCache.invalidateSources(context, urls).catch((e: Error) => {
        console.warn('[PluginSourceAccessBridge] invalidate failed:', e?.message || e);
      });
    }, wait);
  }

  private static dropMenuCaches(sourceUrls: string[]): void {
    PluginSourceAccessBridge.scopes.forEach((scope: PluginSourceScope) => {
      scope.explore.clearExploreMenuCache();
      for (const url of sourceUrls) {
        PluginSourceAccessBridge.forgetMenus(scope, url);
      }
    });
  }

  /** 这个书源是调用方插件自己声明的内容源（影子书源地址里的插件 id 与调用方一致）。 */
  private static isOwnContentSource(pluginId: string, source: BookSource): boolean {
    return PluginContentSourceBridge.isPluginSource(source) &&
      parsePluginShadowSourceUrl(source.bookSourceUrl || '').pluginId === pluginId;
  }

  static async explore(context: Context, pluginId: string, sourceId: string, menuId: string,
    page: number, options?: PluginSourceExploreOptions): Promise<PluginSourceItemPage> {
    PluginSourceAccessBridge.assertOnlineReading();
    const source = await PluginSourceAccessBridge.resolveSource(context, pluginId, sourceId);
    const scope = PluginSourceAccessBridge.scope(pluginId);
    const customUrl = options && options.url ? options.url : '';
    const filters = options && options.filters && Object.keys(options.filters).length > 0 ? options.filters : undefined;
    // 自定义地址 / 筛选原样交给内容源 handler：只允许插件对自己的内容源这么做，
    // 别人的书源（含其他插件的内容源）仍只能按 exploreMenus 给出的菜单浏览。
    if ((customUrl || filters) && !PluginSourceAccessBridge.isOwnContentSource(pluginId, source)) {
      throw new Error('source.explore 的 url / filters 只能用于本插件自己声明的内容源');
    }
    let target: ExploreEntry;
    if (customUrl) {
      target = { title: '', url: customUrl, sourceUrl: source.bookSourceUrl, sourceName: source.bookSourceName || '' };
    } else {
      let entry = scope.menus.get(menuId);
      if (!entry || entry.sourceUrl !== source.bookSourceUrl) {
        await PluginSourceAccessBridge.exploreMenus(context, pluginId, sourceId);
        entry = scope.menus.get(menuId);
      }
      if (!entry || entry.sourceUrl !== source.bookSourceUrl) {
        throw new Error('发现菜单不存在，请重新调用 source.exploreMenus');
      }
      target = entry;
    }
    if (filters) {
      // 复制一份再带上筛选，别改到缓存里的菜单条目。
      target = {
        title: target.title,
        url: target.url,
        sourceUrl: target.sourceUrl,
        sourceName: target.sourceName,
        groupTitle: target.groupTitle,
        filters: filters
      };
    }
    const exploreTarget: ExploreEntry = target;
    const pageInfo = new ExplorePageInfo();
    const debug = new BookSourceDebugContext(source.bookSourceUrl || '', source.bookSourceName || '', 'explore');
    debug.beginStep('explore', `source.explore ${exploreTarget.title || exploreTarget.url}`);
    let books: SearchBook[] = [];
    try {
      books = await PluginSourceAccessBridge.withExploreSlot(scope,
        (): Promise<SearchBook[]> => scope.explore.explore(exploreTarget, page, MAX_EXPLORE_ITEMS, debug, pageInfo));
    } finally {
      await PluginSourceAccessBridge.recordEngineTraces(context, pluginId, 'source.explore', debug, [source], false);
    }
    if (books.length === 0) {
      const exploreNotice = scope.explore.getNoticeMessage();
      PluginSourceAccessBridge.logSummary(pluginId,
        `source.explore「${source.bookSourceName || sourceId}」第 ${Math.max(1, page)} 页没有条目` +
          `${exploreNotice ? `：${exploreNotice}` : ''}`, true);
    }
    const result: PluginSourceItemPage = {
      items: PluginSourceAccessBridge.toItems(pluginId, books.slice(0, MAX_EXPLORE_ITEMS)),
      notice: books.length === 0 ? scope.explore.getNoticeMessage() : '',
      finished: true,
      hasMore: PluginSourceAccessBridge.exploreHasMore(pageInfo, page, books.length)
    };
    if (pageInfo.total !== undefined) result.total = pageInfo.total;
    if (pageInfo.pageCount !== undefined) result.pageCount = pageInfo.pageCount;
    return result;
  }

  /**
   * 下一页还有没有：书源明说 hasMore 就照办；给了总页数按页码算；都没给时，本页有条目就当还有，
   * 由插件翻到空页为止（和发现页上滑加载一致）。
   */
  private static exploreHasMore(info: ExplorePageInfo, page: number, count: number): boolean {
    if (info.hasMore !== undefined) return info.hasMore;
    if (info.pageCount !== undefined && info.pageCount > 0) return Math.max(1, page) < info.pageCount;
    return count > 0;
  }

  /** 每个插件同时最多跑几页发现，其余排队：榜单页一口气请求十几个分区时不至于把书源站点打爆。 */
  private static async withExploreSlot<T>(scope: PluginSourceScope, task: () => Promise<T>): Promise<T> {
    while (scope.activeExplores >= MAX_CONCURRENT_EXPLORES) {
      await new Promise<void>((resolve: () => void) => {
        scope.exploreWaiters.push(resolve);
      });
    }
    scope.activeExplores++;
    try {
      return await task();
    } finally {
      scope.activeExplores--;
      const next = scope.exploreWaiters.shift();
      if (next) next();
    }
  }

  // ---------- 搜索 ----------

  static async search(context: Context, pluginId: string, request: PluginSourceSearchRequest): Promise<PluginSourceItemPage> {
    PluginSourceAccessBridge.assertOnlineReading();
    const scope = PluginSourceAccessBridge.scope(pluginId);
    const targets: BookSource[] = [];
    for (const id of request.sourceIds) {
      const source = await PluginSourceAccessBridge.resolveSource(context, pluginId, id);
      if (SearchCoordinator.isSearchableSource(source)) targets.push(source);
    }
    if (request.sourceIds.length > 0 && targets.length === 0) {
      const empty: PluginSourceItemPage = { items: [], notice: '指定的书源都不支持搜索', finished: true };
      return empty;
    }
    // 同一插件新发起的搜索顶掉上一次，和搜索框连续输入一样。
    if (scope.search) scope.search.cancel();
    const coordinator = new SearchCoordinator(SEARCH_CONCURRENCY);
    scope.search = coordinator;
    const serial = ++scope.searchSerial;
    // 书源引擎替插件发的请求记进插件调试台：搜索为空时看得到实际请求了什么、返回了什么状态。
    const debug = new BookSourceDebugContext('', 'source.search', 'search');

    let latest: SearchBook[] = [];
    let verificationNeeded = false;
    let finished = false;
    const run = coordinator.search(request.keyword, (progress: SearchProgress): void => {
      latest = progress.sortedResults || progress.results || latest;
      if (progress.needVerification) verificationNeeded = true;
      if (progress.finished) finished = true;
    }, {
      page: request.page,
      targetSources: targets.length > 0 ? targets : undefined,
      maxTotalResults: request.limit,
      stopAfterResults: request.limit,
      debugContext: debug
    });
    let timer = -1;
    const deadline = new Promise<SearchBook[] | null>((resolve: (value: SearchBook[] | null) => void) => {
      timer = setTimeout(() => resolve(null), request.timeoutMs);
    });
    let books: SearchBook[] | null = null;
    try {
      books = await Promise.race<SearchBook[] | null>([run, deadline]);
    } finally {
      clearTimeout(timer);
    }
    if (books === null) {
      coordinator.cancel();
      books = latest;
    } else {
      finished = true;
    }
    if (scope.search === coordinator) scope.search = null;
    if (serial !== scope.searchSerial) {
      // 已被新搜索取代：轨迹照记（用指定书源对名字，不为它再查书源表），不写汇总。
      await PluginSourceAccessBridge.recordEngineTraces(context, pluginId, 'source.search', debug, targets, false);
      const superseded: PluginSourceItemPage = { items: [], notice: '搜索已被新的搜索取代', finished: false };
      return superseded;
    }
    let notice = '';
    if (verificationNeeded) {
      notice = '部分书源需要人机验证，可在应用内搜索完成验证后重试';
    } else if (books.length === 0) {
      notice = coordinator.getLastFailureReason();
      const filtered = coordinator.getRelevanceFilteredCount();
      if (!notice && filtered > 0) {
        // 书源有返回，但书名/作者都对不上关键词：说清楚，别让插件对着空列表猜。
        notice = `书源返回了 ${filtered} 条结果，但书名或作者与关键词「${request.keyword}」不匹配，已全部过滤`;
      }
    }
    const hostRequests = await PluginSourceAccessBridge.recordEngineTraces(context, pluginId, 'source.search', debug, targets, true);
    const result: PluginSourceItemPage = {
      items: PluginSourceAccessBridge.toItems(pluginId, books.slice(0, request.limit)),
      notice: notice,
      finished: finished
    };
    PluginSourceAccessBridge.logSummary(pluginId,
      `source.search「${request.keyword}」第 ${Math.max(1, request.page || 1)} 页：` +
        `${targets.length > 0 ? `${targets.length} 个指定书源` : '全部可搜索书源'}，返回 ${result.items.length} 条，` +
        `宿主请求 ${hostRequests >= MAX_ENGINE_TRACES_PER_CALL ? `至少 ${hostRequests}` : hostRequests} 次` +
        `${finished ? '' : '（已超时，返回已到的部分）'}${notice ? `；${notice}` : ''}`,
      result.items.length === 0);
    return result;
  }

  // ---------- 结果条目 ----------

  private static toItems(pluginId: string, books: SearchBook[]): PluginSourceItem[] {
    const now = Date.now();
    const out: PluginSourceItem[] = [];
    for (const book of books) {
      if (!book || !book.bookUrl || !book.origin) continue;
      const record = new SourceItemRecord();
      record.pluginId = pluginId;
      record.book = book;
      record.sourceId = PluginSourceAccessBridge.stableId(pluginId, 'source', book.origin);
      record.sourceName = book.originName || '';
      record.touchedAt = now;
      const id = PluginSourceAccessBridge.randomItemId();
      PluginSourceAccessBridge.items.set(id, record);
      const item: PluginSourceItem = {
        id: id,
        name: book.name || '',
        author: book.author || '',
        intro: book.intro || '',
        kind: book.kind || '',
        status: book.status || '',
        latestChapter: book.latestChapterTitle || '',
        wordCount: book.wordCount || '',
        updateTime: book.updateTime || '',
        mediaType: BookTypeSupport.mediaCategoryOf(book),
        coverUrl: book.coverUrl ? PluginSourceAccessBridge.coverProxyUrl(pluginId, id) : '',
        sourceId: record.sourceId,
        sourceName: record.sourceName
      };
      const shadow = parsePluginShadowSourceUrl(book.origin);
      if (shadow.pluginId === pluginId) {
        item.bookUrl = book.bookUrl;
        item.contentSourceId = shadow.sourceId;
      }
      out.push(item);
    }
    PluginSourceAccessBridge.pruneItems(pluginId, now);
    return out;
  }

  /** 每个插件最多留 MAX_ITEMS_PER_PLUGIN 条，最久没用的先丢；太旧的令牌一并清掉。 */
  private static pruneItems(pluginId: string, now: number): void {
    const own: string[] = [];
    const expired: string[] = [];
    PluginSourceAccessBridge.items.forEach((record: SourceItemRecord, id: string) => {
      if (now - record.touchedAt > MAX_ITEM_AGE_MS) {
        expired.push(id);
      } else if (record.pluginId === pluginId) {
        own.push(id);
      }
    });
    for (const id of expired) PluginSourceAccessBridge.items.delete(id);
    // Map 按插入顺序遍历，前面的就是最早发出的令牌。
    const overflow = own.length - MAX_ITEMS_PER_PLUGIN;
    for (let i = 0; i < overflow; i++) PluginSourceAccessBridge.items.delete(own[i]);
  }

  private static lookupItem(pluginId: string, itemId: string): SourceItemRecord | null {
    const record = PluginSourceAccessBridge.items.get(itemId);
    if (!record || record.pluginId !== pluginId) return null;
    record.touchedAt = Date.now();
    return record;
  }

  /** 本插件自己内容源里的一本书：插件手里有地址，不必先搜索一遍拿条目 id。 */
  private static async ownBook(context: Context, pluginId: string, request: PluginSourceOpenRequest): Promise<SearchBook> {
    const spec = request.book;
    const record = PluginRegistry.getInstance().getPlugin(pluginId);
    const entry = spec && record ? resolveManifestContentSource(record.manifest, spec.contentSourceId) : null;
    if (!spec || !entry) throw new Error('这本书不属于本插件的内容源');
    const sources = await PluginSourceAccessBridge.enabledSources(context);
    const source = sources.find((item: BookSource): boolean => item.bookSourceUrl === entry.shadowUrl);
    if (!source) throw new Error('本插件的内容源已停用，请先在书源管理里启用');
    const book = PluginContentSourceBridge.searchBookOf(source, spec.raw);
    if (!book) throw new Error('缺少书名或书籍地址');
    return book;
  }

  static async openBook(context: Context, pluginId: string, request: PluginSourceOpenRequest): Promise<boolean> {
    PluginSourceAccessBridge.assertOnlineReading();
    let book: SearchBook;
    if (request.book) {
      book = await PluginSourceAccessBridge.ownBook(context, pluginId, request);
    } else {
      const record = PluginSourceAccessBridge.lookupItem(pluginId, request.itemId);
      if (!record) {
        throw new Error('条目已过期，请重新加载列表后再打开');
      }
      book = record.book;
    }
    const promptOnBack = AppStorage.get<boolean>('searchExplorePromptAddToShelfOnBack') !== false;
    await router.pushUrl({
      url: 'pages/SearchBookDetail',
      params: {
        sharedCoverId: '',
        bookUrl: book.bookUrl,
        tocUrl: book.tocUrl,
        origin: book.origin,
        originName: book.originName,
        name: book.name,
        author: book.author,
        kind: book.kind,
        status: book.status,
        coverUrl: book.coverUrl,
        intro: book.intro,
        latestChapterTitle: book.latestChapterTitle,
        updateTime: book.updateTime,
        wordCount: book.wordCount,
        type: String(book.type || 0),
        variable: book.variable || '',
        promptAddToShelfOnBack: promptOnBack ? 'true' : 'false',
        autoStartRead: request.startRead ? 'true' : 'false',
        openChapterIndex: request.chapterIndex >= 0 ? String(request.chapterIndex) : '',
        openChapterUrl: request.chapterUrl
      }
    });
    return true;
  }

  // ---------- 封面代理 ----------

  static coverProxyUrl(pluginId: string, itemId: string): string {
    return `${PLUGIN_VIRTUAL_ORIGIN}/${encodeURIComponent(pluginId)}/${SOURCE_COVER_SEGMENT}?item=${encodeURIComponent(itemId)}`;
  }

  /** 面板里的封面代理地址 → 条目 id；不是本插件的代理地址返回空串。 */
  static parseCoverProxyUrl(url: string, expectedPluginId: string): string {
    const prefix = `${PLUGIN_VIRTUAL_ORIGIN}/${encodeURIComponent(expectedPluginId)}/${SOURCE_COVER_SEGMENT}?`;
    if (!expectedPluginId || !url || !url.startsWith(prefix)) return '';
    let query = url.slice(prefix.length);
    const hashIdx = query.indexOf('#');
    if (hashIdx >= 0) query = query.slice(0, hashIdx);
    for (const seg of query.split('&')) {
      if (!seg.startsWith('item=')) continue;
      try {
        const id = decodeURIComponent(seg.slice('item='.length));
        return /^[A-Za-z0-9_-]{1,64}$/.test(id) ? id : '';
      } catch (_) {
        return '';
      }
    }
    return '';
  }

  /**
   * 把书源引擎在这次调用里发出的请求（调试上下文收集的）转成插件网络轨迹，返回条数。
   * 按主机对上书源名写进 note；正文预览、请求头等不带过去。
   */
  private static async recordEngineTraces(context: Context, pluginId: string, via: string,
    debug: BookSourceDebugContext, knownSources: BookSource[], lookupNames: boolean): Promise<number> {
    const requests: BookSourceDebugNetworkTrace[] = [];
    const startedAts: number[] = [];
    const steps: BookSourceDebugStep[] = debug.session.steps;
    for (const step of steps) {
      for (const req of step.requests) {
        if (requests.length >= MAX_ENGINE_TRACES_PER_CALL) break;
        requests.push(req);
        startedAts.push(step.startedAt || debug.session.startedAt || Date.now());
      }
    }
    if (requests.length === 0) return 0;
    let sources: BookSource[] = knownSources;
    if (sources.length === 0 && lookupNames) {
      try {
        // 只读名字与地址等轻量字段，不解析规则：书源多时也不至于为了对名字把整张表读一遍。
        const db = AppDatabase.getInstance();
        await db.initWithContext(context);
        sources = await db.getBookSourceSummaries();
      } catch (_) {
        sources = [];
      }
    }
    const nameByHost: Map<string, string> = new Map<string, string>();
    for (const source of sources) {
      const host = PluginSourceAccessBridge.hostOf(source.bookSourceUrl || '');
      if (host && !nameByHost.has(host)) nameByHost.set(host, source.bookSourceName || host);
    }
    const traces: PluginNetworkTrace[] = requests.map((req: BookSourceDebugNetworkTrace, index: number): PluginNetworkTrace => {
      const trace: PluginNetworkTrace = {
        timestamp: startedAts[index],
        method: req.method || 'GET',
        url: req.url || '',
        status: req.statusCodeAvailable ? req.statusCode : 0,
        durationMs: req.elapsedMs || 0,
        via: via,
        transport: req.transport || 'HTTP'
      };
      if (req.error) trace.error = req.errorStage ? `${req.error}（${req.errorStage}）` : req.error;
      if (req.finalUrl && req.finalUrl !== req.url) trace.finalUrl = req.finalUrl;
      if (req.headersAvailable) trace.responseHeaders = req.responseHeaders;
      const name = nameByHost.get(PluginSourceAccessBridge.hostOf(req.url || ''));
      if (name) trace.note = name;
      return trace;
    });
    PluginRegistry.getInstance().recordHostTraces(pluginId, traces);
    return traces.length;
  }

  private static hostOf(url: string): string {
    const match = /^[a-z][a-z0-9+.-]*:\/\/(?:[^/?#@]*@)?([^/?#:]+)/i.exec((url || '').trim());
    return match ? match[1].toLowerCase() : '';
  }

  private static logSummary(pluginId: string, message: string, warn: boolean): void {
    try {
      PluginRegistry.getInstance().appendLog(pluginId, warn ? 'warn' : 'info', message);
    } catch (_) {}
  }

  /** 按书源规则下载（必要时解密）封面并读出字节；条目不属于该插件、没有封面或下载失败时返回 null。 */
  static async loadCoverBytes(context: Context, pluginId: string, itemId: string): Promise<Uint8Array | null> {
    if (!WebParseSettingsStore.enabled()) return null;
    const record = PluginSourceAccessBridge.lookupItem(pluginId, itemId);
    if (!record || !record.book.coverUrl) return null;
    const t0 = Date.now();
    const path = await BookCoverCache.prepareCoverFile(context, record.book.coverUrl);
    // 只记失败：封面多，成功的都记会把轨迹挤满；破图时要看得到是哪个地址没拿到。
    if (!path) {
      PluginSourceAccessBridge.recordCoverFailure(pluginId, record, t0, '封面下载失败（书源规则、网络或图片格式问题）');
      return null;
    }
    try {
      return await PluginSourceAccessBridge.readCoverFile(path);
    } catch (error) {
      PluginSourceAccessBridge.recordCoverFailure(pluginId, record, t0, error instanceof Error ? error.message : String(error));
      return null;
    }
  }

  /** 读出已经取好的封面文件；空文件或太大时抛错。 */
  static async readCoverFile(path: string): Promise<Uint8Array> {
    const stat = await fs.stat(path);
    if (!stat.isFile() || stat.size <= 0) throw new Error('封面文件为空');
    if (stat.size > MAX_COVER_BYTES) {
      throw new Error(`封面超过 ${Math.round(MAX_COVER_BYTES / 1024 / 1024)} MiB 上限`);
    }
    const file = await fs.open(path, fs.OpenMode.READ_ONLY);
    try {
      const buf = new ArrayBuffer(stat.size);
      await fs.read(file.fd, buf);
      return new Uint8Array(buf);
    } finally {
      await fs.close(file);
    }
  }

  private static recordCoverFailure(pluginId: string, record: SourceItemRecord, startedAt: number, error: string): void {
    const coverUrl = record.book.coverUrl || '';
    // 封面地址可能带 ,{"headers":…} / @js: 等书源规则后缀，只留地址部分。
    const plainUrl = coverUrl.split(/,\s*\{/)[0].split('@js:')[0];
    const trace: PluginNetworkTrace = {
      timestamp: startedAt,
      method: 'GET',
      url: plainUrl,
      status: 0,
      durationMs: Date.now() - startedAt,
      via: 'source.cover',
      error: error
    };
    if (record.sourceName) trace.note = record.sourceName;
    try {
      PluginRegistry.getInstance().recordHostTraces(pluginId, [trace]);
    } catch (_) {}
  }
}
