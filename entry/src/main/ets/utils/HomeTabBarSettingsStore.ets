import { Context } from '@kit.AbilityKit';
import preferences from '@ohos.data.preferences';
import { isPluginHomeTabId, parsePluginHomeTabId } from '@legado/pluginengine';
import { HexColor } from './HexColor';

export class HomeTabBarSlotEntry {
  id: string = '';
  visible: boolean = true;

  constructor(id: string = '', visible: boolean = true) {
    this.id = id;
    this.visible = visible;
  }
}

export class HomeTabBarLayout {
  version: number = 2;
  items: HomeTabBarSlotEntry[] = [];
  userCustomized: boolean = false;
}

export type HomeTabBarPinResult = 'pinned' | 'already' | 'full';

/**
 * 首页底栏设置：
 * - 固定项：首位锁定「书架（bookshelf）」，末位锁定「我的（mine）」；
 * - 中间槽位：最多 3 项（发现 / 听 / 足迹 / 轻应用 / 多个插件页签），支持自由排序、显隐与移除；
 * - 兼容旧版单槽键 `homeExtraTab`：首次升级自动迁移且同步镜像，保证老版本升级前后底栏零变动。
 */
export class HomeTabBarSettingsStore {
  static readonly STORE_NAME: string = 'home_tab_bar_settings';
  static readonly KEY_STYLE: string = 'homeTabBarStyle';
  static readonly KEY_EXTRA_TAB: string = 'homeExtraTab';
  static readonly KEY_LAYOUT: string = 'homeTabBarLayout';
  /** 平铺底栏底色的不透明度 0~100；低于 100 时页面内容延伸到底栏下面，主题背景图不会被纯色底栏截断。 */
  static readonly KEY_FLAT_OPACITY: string = 'homeTabBarFlatOpacity';
  /** 平铺底栏半透明时，先把底下的内容模糊再透出来。 */
  static readonly KEY_FLAT_FROSTED: string = 'homeTabBarFlatFrosted';
  /** 平铺底栏随列表上滑收起、回到上方再出来（和悬浮底栏一样）；默认关，底栏固定显示。 */
  static readonly KEY_FLAT_AUTO_HIDE: string = 'homeTabBarFlatAutoHide';
  /**
   * 悬浮底栏宽度随页签数变化（系统默认）；关掉后不论三项还是五项都和朗读伴生条同宽，
   * 开始/停止朗读时底栏不再变宽变窄。默认开。
   */
  static readonly KEY_FLOATING_ADAPTIVE: string = 'homeTabBarFloatingAdaptive';
  static readonly STYLE_FLOATING: string = 'floating';
  static readonly STYLE_FLAT: string = 'flat';
  /** 早先短暂存在过的全透明样式，读到时迁成平铺 + 不透明度 0。 */
  private static readonly LEGACY_STYLE_TRANSPARENT: string = 'transparent';
  static readonly TAB_BOOKSHELF: string = 'bookshelf';
  static readonly TAB_EXPLORE: string = 'explore';
  static readonly TAB_MINE: string = 'mine';
  static readonly EXTRA_NONE: string = 'none';
  static readonly EXTRA_LISTEN: string = 'listen';
  static readonly EXTRA_FOOTPRINT: string = 'footprint';
  static readonly EXTRA_HUB: string = 'plugin_hub';
  static readonly MAX_MIDDLE_ITEMS: number = 3;
  static readonly FLAT_OPACITY_DEFAULT: number = 100;

  private static revision: number = 0;
  private static writes: Promise<void> = Promise.resolve();
  private static layoutListeners: Set<() => void> = new Set();

  static subscribeLayoutChange(listener: () => void): () => void {
    HomeTabBarSettingsStore.layoutListeners.add(listener);
    return (): void => {
      HomeTabBarSettingsStore.layoutListeners.delete(listener);
    };
  }

  private static notifyLayoutListeners(): void {
    for (const fn of HomeTabBarSettingsStore.layoutListeners) {
      try {
        fn();
      } catch (_) {}
    }
  }

  static normalizeStyle(value: string | undefined | null): string {
    return value === HomeTabBarSettingsStore.STYLE_FLAT || value === HomeTabBarSettingsStore.LEGACY_STYLE_TRANSPARENT ?
      HomeTabBarSettingsStore.STYLE_FLAT : HomeTabBarSettingsStore.STYLE_FLOATING;
  }

  static isPluginExtraTab(value: string | undefined | null): boolean {
    return typeof value === 'string' && isPluginHomeTabId(value);
  }

  static isValidMiddleTabId(value: string | undefined | null): boolean {
    const trimmed = (value || '').trim();
    return trimmed === HomeTabBarSettingsStore.TAB_EXPLORE ||
      trimmed === HomeTabBarSettingsStore.EXTRA_LISTEN ||
      trimmed === HomeTabBarSettingsStore.EXTRA_FOOTPRINT ||
      trimmed === HomeTabBarSettingsStore.EXTRA_HUB ||
      isPluginHomeTabId(trimmed);
  }

  static normalizeExtraTab(value: string | undefined | null): string {
    const trimmed = (value || '').trim();
    if (trimmed === HomeTabBarSettingsStore.EXTRA_LISTEN ||
      trimmed === HomeTabBarSettingsStore.EXTRA_FOOTPRINT ||
      trimmed === HomeTabBarSettingsStore.EXTRA_HUB ||
      isPluginHomeTabId(trimmed)) {
      return trimmed;
    }
    return HomeTabBarSettingsStore.EXTRA_NONE;
  }

  static defaultLayout(webParseEnabled: boolean, legacyExtraTab: string = 'none'): HomeTabBarLayout {
    const layout = new HomeTabBarLayout();
    layout.version = 2;
    layout.userCustomized = false;
    const items: HomeTabBarSlotEntry[] = [];
    if (webParseEnabled) {
      items.push(new HomeTabBarSlotEntry(HomeTabBarSettingsStore.TAB_EXPLORE, true));
    }
    const extra = HomeTabBarSettingsStore.normalizeExtraTab(legacyExtraTab);
    if (extra !== HomeTabBarSettingsStore.EXTRA_NONE && items.length < HomeTabBarSettingsStore.MAX_MIDDLE_ITEMS) {
      items.push(new HomeTabBarSlotEntry(extra, true));
    }
    layout.items = items;
    return layout;
  }

  static parseLayout(
    raw: string | undefined | null,
    fallbackExtraTab: string = 'none',
    webParseEnabled: boolean = false
  ): HomeTabBarLayout {
    const text = (raw || '').trim();
    if (!text) {
      return HomeTabBarSettingsStore.defaultLayout(webParseEnabled, fallbackExtraTab);
    }
    try {
      const parsed = JSON.parse(text) as Record<string, Object>;
      if (!parsed || typeof parsed !== 'object' || Number(parsed['version']) !== 2 || !Array.isArray(parsed['items'])) {
        return HomeTabBarSettingsStore.defaultLayout(webParseEnabled, fallbackExtraTab);
      }
      const layout = new HomeTabBarLayout();
      layout.version = 2;
      layout.userCustomized = parsed['userCustomized'] === true;
      const seen: Set<string> = new Set();
      const rawItems = parsed['items'] as Object[];
      for (let i = 0; i < rawItems.length && layout.items.length < HomeTabBarSettingsStore.MAX_MIDDLE_ITEMS; i++) {
        const entry = rawItems[i];
        let id = '';
        let visible = true;
        if (typeof entry === 'string') {
          id = entry.trim();
        } else if (entry && typeof entry === 'object') {
          const obj = entry as Record<string, Object>;
          id = typeof obj['id'] === 'string' ? obj['id'].trim() : '';
          visible = obj['visible'] !== false;
        }
        if (!id || seen.has(id) || !HomeTabBarSettingsStore.isValidMiddleTabId(id)) continue;
        seen.add(id);
        layout.items.push(new HomeTabBarSlotEntry(id, visible));
      }
      // 未手动定制过布局的用户，在开启在线阅读后自动补齐「发现」首位（若未满槽且尚未包含）。
      if (
        !layout.userCustomized &&
        webParseEnabled &&
        !seen.has(HomeTabBarSettingsStore.TAB_EXPLORE) &&
        layout.items.length < HomeTabBarSettingsStore.MAX_MIDDLE_ITEMS
      ) {
        layout.items.unshift(new HomeTabBarSlotEntry(HomeTabBarSettingsStore.TAB_EXPLORE, true));
      }
      return layout;
    } catch (_) {
      return HomeTabBarSettingsStore.defaultLayout(webParseEnabled, fallbackExtraTab);
    }
  }

  static serializeLayout(layout: HomeTabBarLayout): string {
    const cleanItems: HomeTabBarSlotEntry[] = [];
    const seen: Set<string> = new Set();
    for (let i = 0; i < layout.items.length && cleanItems.length < HomeTabBarSettingsStore.MAX_MIDDLE_ITEMS; i++) {
      const entry = layout.items[i];
      const id = (entry.id || '').trim();
      if (!id || seen.has(id) || !HomeTabBarSettingsStore.isValidMiddleTabId(id)) continue;
      seen.add(id);
      cleanItems.push(new HomeTabBarSlotEntry(id, entry.visible !== false));
    }
    const clean = new HomeTabBarLayout();
    clean.version = 2;
    clean.items = cleanItems;
    clean.userCustomized = layout.userCustomized === true;
    return JSON.stringify(clean);
  }

  static legacyExtraFromLayout(layout: HomeTabBarLayout): string {
    for (const entry of layout.items) {
      if (entry.visible && entry.id !== HomeTabBarSettingsStore.TAB_EXPLORE) {
        return HomeTabBarSettingsStore.normalizeExtraTab(entry.id);
      }
    }
    return HomeTabBarSettingsStore.EXTRA_NONE;
  }

  static resolveVisibleMiddleTabIds(
    layoutRaw: string | undefined | null,
    fallbackExtraTab: string | undefined | null,
    webParseEnabled: boolean,
    isPluginTabAvailable: (fullId: string) => boolean
  ): string[] {
    const layout = HomeTabBarSettingsStore.parseLayout(layoutRaw, fallbackExtraTab || 'none', webParseEnabled);
    const out: string[] = [];
    for (const entry of layout.items) {
      if (!entry.visible) continue;
      if (entry.id === HomeTabBarSettingsStore.TAB_EXPLORE) {
        if (webParseEnabled) out.push(entry.id);
        continue;
      }
      if (HomeTabBarSettingsStore.isPluginExtraTab(entry.id)) {
        if (isPluginTabAvailable(entry.id)) out.push(entry.id);
        continue;
      }
      out.push(entry.id);
    }
    return out;
  }

  static resolveHomeTabIds(
    layoutRaw: string | undefined | null,
    fallbackExtraTab: string | undefined | null,
    webParseEnabled: boolean,
    isPluginTabAvailable: (fullId: string) => boolean
  ): string[] {
    const middle = HomeTabBarSettingsStore.resolveVisibleMiddleTabIds(
      layoutRaw,
      fallbackExtraTab,
      webParseEnabled,
      isPluginTabAvailable
    );
    const ids: string[] = [HomeTabBarSettingsStore.TAB_BOOKSHELF];
    for (const id of middle) ids.push(id);
    ids.push(HomeTabBarSettingsStore.TAB_MINE);
    return ids;
  }

  static isTabPinned(
    layoutRaw: string | undefined | null,
    fallbackExtraTab: string | undefined | null,
    webParseEnabled: boolean,
    tabId: string
  ): boolean {
    const layout = HomeTabBarSettingsStore.parseLayout(layoutRaw, fallbackExtraTab || 'none', webParseEnabled);
    return layout.items.some((e: HomeTabBarSlotEntry): boolean => e.id === tabId && e.visible);
  }

  static normalizeFlatOpacity(value: number | undefined | null): number {
    const number = Number(value);
    if (!Number.isFinite(number)) return HomeTabBarSettingsStore.FLAT_OPACITY_DEFAULT;
    return Math.max(0, Math.min(100, Math.round(number)));
  }

  /** 平铺底栏底色：主题卡片色（自带的透明度也算上）乘以用户设的不透明度；首页底栏和设置页示意条共用。 */
  static flatBarColor(cardColor: string, opacity: number): string {
    const base = HexColor.alpha(cardColor) / 255;
    return HexColor.withOpacity(cardColor, base * HomeTabBarSettingsStore.normalizeFlatOpacity(opacity) / 100);
  }

  /** 磨砂的模糊半径，和顶栏 HeaderBackdrop 一致；只模糊不着色，颜色仍由不透明度决定。 */
  static flatBarFrostEffect(frosted: boolean): BackgroundEffectOptions {
    const effect: BackgroundEffectOptions = { radius: frosted ? 32 : 0, saturation: frosted ? 1.05 : 1, brightness: 1 };
    return effect;
  }

  static async load(context: Context): Promise<void> {
    const revision = HomeTabBarSettingsStore.revision;
    const store = await preferences.getPreferences(context, HomeTabBarSettingsStore.STORE_NAME);
    const style = String(await store.get(HomeTabBarSettingsStore.KEY_STYLE, HomeTabBarSettingsStore.STYLE_FLOATING));
    const extra = await store.get(HomeTabBarSettingsStore.KEY_EXTRA_TAB, HomeTabBarSettingsStore.EXTRA_NONE);
    const layoutRaw = String(await store.get(HomeTabBarSettingsStore.KEY_LAYOUT, ''));
    let opacity = HomeTabBarSettingsStore.normalizeFlatOpacity(Number(await store.get(
      HomeTabBarSettingsStore.KEY_FLAT_OPACITY, HomeTabBarSettingsStore.FLAT_OPACITY_DEFAULT)));
    const frosted = (await store.get(HomeTabBarSettingsStore.KEY_FLAT_FROSTED, false)) === true;
    const autoHide = (await store.get(HomeTabBarSettingsStore.KEY_FLAT_AUTO_HIDE, false)) === true;
    const floatingAdaptive = (await store.get(HomeTabBarSettingsStore.KEY_FLOATING_ADAPTIVE, true)) !== false;
    if (style === HomeTabBarSettingsStore.LEGACY_STYLE_TRANSPARENT) {
      opacity = 0;
      await store.put(HomeTabBarSettingsStore.KEY_STYLE, HomeTabBarSettingsStore.STYLE_FLAT);
      await store.put(HomeTabBarSettingsStore.KEY_FLAT_OPACITY, opacity);
      await store.flush();
    }
    if (revision !== HomeTabBarSettingsStore.revision) return;
    const normalizedExtra = HomeTabBarSettingsStore.normalizeExtraTab(String(extra));
    AppStorage.setOrCreate(HomeTabBarSettingsStore.KEY_STYLE, HomeTabBarSettingsStore.normalizeStyle(style));
    AppStorage.setOrCreate(HomeTabBarSettingsStore.KEY_EXTRA_TAB, normalizedExtra);
    AppStorage.setOrCreate(HomeTabBarSettingsStore.KEY_LAYOUT, layoutRaw);
    AppStorage.setOrCreate(HomeTabBarSettingsStore.KEY_FLAT_OPACITY, opacity);
    AppStorage.setOrCreate(HomeTabBarSettingsStore.KEY_FLAT_FROSTED, frosted);
    AppStorage.setOrCreate(HomeTabBarSettingsStore.KEY_FLAT_AUTO_HIDE, autoHide);
    AppStorage.setOrCreate(HomeTabBarSettingsStore.KEY_FLOATING_ADAPTIVE, floatingAdaptive);
  }

  static saveStyle(context: Context, style: string): Promise<void> {
    return HomeTabBarSettingsStore.save(context, HomeTabBarSettingsStore.KEY_STYLE,
      HomeTabBarSettingsStore.normalizeStyle(style));
  }

  static saveLayout(context: Context, layout: HomeTabBarLayout): Promise<void> {
    const serialized = HomeTabBarSettingsStore.serializeLayout(layout);
    const parsedClean = HomeTabBarSettingsStore.parseLayout(serialized, 'none', false);
    const legacyExtra = HomeTabBarSettingsStore.legacyExtraFromLayout(parsedClean);
    ++HomeTabBarSettingsStore.revision;
    AppStorage.setOrCreate(HomeTabBarSettingsStore.KEY_LAYOUT, serialized);
    AppStorage.setOrCreate(HomeTabBarSettingsStore.KEY_EXTRA_TAB, legacyExtra);
    HomeTabBarSettingsStore.notifyLayoutListeners();
    const write = HomeTabBarSettingsStore.writes.then(async (): Promise<void> => {
      const store = await preferences.getPreferences(context, HomeTabBarSettingsStore.STORE_NAME);
      await store.put(HomeTabBarSettingsStore.KEY_LAYOUT, serialized);
      await store.put(HomeTabBarSettingsStore.KEY_EXTRA_TAB, legacyExtra);
      await store.flush();
    });
    HomeTabBarSettingsStore.writes = write.catch(() => {});
    return write;
  }

  static async pinTab(context: Context, tabId: string, webParseEnabled: boolean): Promise<HomeTabBarPinResult> {
    const cleanId = (tabId || '').trim();
    if (!HomeTabBarSettingsStore.isValidMiddleTabId(cleanId)) return 'full';
    const layoutRaw = AppStorage.get<string>(HomeTabBarSettingsStore.KEY_LAYOUT) || '';
    const extraRaw = AppStorage.get<string>(HomeTabBarSettingsStore.KEY_EXTRA_TAB) || HomeTabBarSettingsStore.EXTRA_NONE;
    const layout = HomeTabBarSettingsStore.parseLayout(layoutRaw, extraRaw, webParseEnabled);
    const existing = layout.items.find((e: HomeTabBarSlotEntry): boolean => e.id === cleanId);
    if (existing) {
      if (existing.visible) return 'already';
      existing.visible = true;
      layout.userCustomized = true;
      await HomeTabBarSettingsStore.saveLayout(context, layout);
      return 'pinned';
    }
    if (layout.items.length >= HomeTabBarSettingsStore.MAX_MIDDLE_ITEMS) {
      return 'full';
    }
    layout.items.push(new HomeTabBarSlotEntry(cleanId, true));
    layout.userCustomized = true;
    await HomeTabBarSettingsStore.saveLayout(context, layout);
    return 'pinned';
  }

  static async unpinTab(context: Context, tabId: string, webParseEnabled: boolean): Promise<boolean> {
    const cleanId = (tabId || '').trim();
    const layoutRaw = AppStorage.get<string>(HomeTabBarSettingsStore.KEY_LAYOUT) || '';
    const extraRaw = AppStorage.get<string>(HomeTabBarSettingsStore.KEY_EXTRA_TAB) || HomeTabBarSettingsStore.EXTRA_NONE;
    const layout = HomeTabBarSettingsStore.parseLayout(layoutRaw, extraRaw, webParseEnabled);
    const before = layout.items.length;
    layout.items = layout.items.filter((e: HomeTabBarSlotEntry): boolean => e.id !== cleanId);
    if (layout.items.length === before) return false;
    layout.userCustomized = true;
    await HomeTabBarSettingsStore.saveLayout(context, layout);
    return true;
  }

  /** 卸载插件后清理底栏布局里的残留项；停用插件保留原位以便重新启用恢复。 */
  static async pruneUninstalledPlugins(
    context: Context,
    installedPluginIds: ReadonlySet<string>,
    webParseEnabled: boolean
  ): Promise<void> {
    const layoutRaw = AppStorage.get<string>(HomeTabBarSettingsStore.KEY_LAYOUT) || '';
    const extraRaw = AppStorage.get<string>(HomeTabBarSettingsStore.KEY_EXTRA_TAB) || HomeTabBarSettingsStore.EXTRA_NONE;
    if (!layoutRaw && !HomeTabBarSettingsStore.isPluginExtraTab(extraRaw)) return;
    const layout = HomeTabBarSettingsStore.parseLayout(layoutRaw, extraRaw, webParseEnabled);
    const filtered = layout.items.filter((entry: HomeTabBarSlotEntry): boolean => {
      if (!HomeTabBarSettingsStore.isPluginExtraTab(entry.id)) return true;
      const parsed = parsePluginHomeTabId(entry.id);
      return parsed !== null && installedPluginIds.has(parsed.pluginId);
    });
    if (filtered.length === layout.items.length) return;
    layout.items = filtered;
    await HomeTabBarSettingsStore.saveLayout(context, layout);
  }

  static saveExtraTab(context: Context, extra: string): Promise<void> {
    const normalized = HomeTabBarSettingsStore.normalizeExtraTab(extra);
    const webParseEnabled = AppStorage.get<boolean>('webParseEnabled') === true;
    const layoutRaw = AppStorage.get<string>(HomeTabBarSettingsStore.KEY_LAYOUT) || '';
    const extraRaw = AppStorage.get<string>(HomeTabBarSettingsStore.KEY_EXTRA_TAB) || HomeTabBarSettingsStore.EXTRA_NONE;
    const layout = HomeTabBarSettingsStore.parseLayout(layoutRaw, extraRaw, webParseEnabled);
    const withoutOtherExtras = layout.items.filter((e: HomeTabBarSlotEntry): boolean =>
      e.id === HomeTabBarSettingsStore.TAB_EXPLORE);
    if (normalized !== HomeTabBarSettingsStore.EXTRA_NONE &&
      withoutOtherExtras.length < HomeTabBarSettingsStore.MAX_MIDDLE_ITEMS) {
      withoutOtherExtras.push(new HomeTabBarSlotEntry(normalized, true));
    }
    layout.items = withoutOtherExtras;
    layout.userCustomized = true;
    return HomeTabBarSettingsStore.saveLayout(context, layout);
  }

  static saveFlatOpacity(context: Context, opacity: number): Promise<void> {
    return HomeTabBarSettingsStore.save(context, HomeTabBarSettingsStore.KEY_FLAT_OPACITY,
      HomeTabBarSettingsStore.normalizeFlatOpacity(opacity));
  }

  static saveFlatFrosted(context: Context, frosted: boolean): Promise<void> {
    return HomeTabBarSettingsStore.save(context, HomeTabBarSettingsStore.KEY_FLAT_FROSTED, frosted);
  }

  static saveFlatAutoHide(context: Context, autoHide: boolean): Promise<void> {
    return HomeTabBarSettingsStore.save(context, HomeTabBarSettingsStore.KEY_FLAT_AUTO_HIDE, autoHide);
  }

  static saveFloatingAdaptive(context: Context, adaptive: boolean): Promise<void> {
    return HomeTabBarSettingsStore.save(context, HomeTabBarSettingsStore.KEY_FLOATING_ADAPTIVE, adaptive);
  }

  private static save(context: Context, key: string, value: string | number | boolean): Promise<void> {
    ++HomeTabBarSettingsStore.revision;
    AppStorage.setOrCreate(key, value);
    const write = HomeTabBarSettingsStore.writes.then(async (): Promise<void> => {
      const store = await preferences.getPreferences(context, HomeTabBarSettingsStore.STORE_NAME);
      await store.put(key, value);
      await store.flush();
    });
    HomeTabBarSettingsStore.writes = write.catch(() => {});
    return write;
  }
}
