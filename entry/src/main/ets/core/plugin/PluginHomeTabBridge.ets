import { Context } from '@kit.AbilityKit';
import { router } from '@kit.ArkUI';
import fs from '@ohos.file.fs';
import {
  buildPluginHomeTabId,
  isPluginHomeTabId,
  normalizeSafePluginRelPath,
  ParsedPluginHomeTabId,
  parsePluginHomeTabId,
  PluginBottomBarAvailableItem,
  PluginBottomBarItem,
  PluginBottomBarState,
  PluginRegistry
} from '@legado/pluginengine';
import { fileUri } from '../../platform/FileUri';
import { normalizeStatusBarStyle } from './PluginPanelNav';
import { HomeTabBarSettingsStore, HomeTabBarSlotEntry } from '../../utils/HomeTabBarSettingsStore';
import { ThemeAssetRegistry } from '../../theme/ThemeAssetRegistry';
import { WebParseSettingsStore } from '../../utils/WebParseSettingsStore';

export type PluginBottomBarPanelPoster = (pluginId: string, data: Object | null) => void;

interface BottomBarChangedEvent {
  type: string;
  state: PluginBottomBarState;
}

export class ResolvedPluginHomeTab {
  fullId: string = '';
  pluginId: string = '';
  pluginName: string = '';
  runtime: string = '';
  tabId: string = '';
  title: string = '';
  panelTitle: string = '';
  description: string = '';
  panelPath: string = '';
  handler: string = '';
  iconUri: string = '';
  presentation: string = 'sheet';
  /** default：宿主画标题栏；custom：插件自绘顶栏，宿主只留悬浮胶囊。未声明时按 default。 */
  navigationStyle: string = 'default';
  /** 清单里的胶囊开关（仅 custom 生效）；面板可用 qingye.ui.setNavigation({ capsule }) 临时覆盖。 */
  capsule: boolean = true;
  /** 清单里的状态栏样式 auto | light | dark | hidden（仅 custom 生效）。 */
  statusBar: string = 'auto';
  /** opaque（默认）：面板铺页面底色；transparent：面板透明，下面垫主题背景图。 */
  backgroundStyle: string = 'opaque';
  /** bottomBar（默认）可进入底栏候选；toolsOnly 仅进轻应用与工具入口。 */
  slot: string = 'bottomBar';
}

const BUILTIN_TAB_TITLES: ReadonlySet<string> = new Set<string>(['关', '听', '足迹', '轻应用']);

/**
 * 首页底栏插件扩展桥：汇聚已启用插件声明的 contributes.homeTabs，
 * 供「外观 › 更多底栏项目」、首页底栏与主题预览统一解析标题、图标与面板入口。
 */
export class PluginHomeTabBridge {
  private static unsubscribeRegistry: (() => void) | null = null;
  private static unsubscribeLayout: (() => void) | null = null;
  private static panelCloseCallbacks: Set<() => void> = new Set();
  private static postPanelMessage: PluginBottomBarPanelPoster | null = null;
  private static appContext: Context | null = null;
  private static cacheRevision: number = -1;
  /** 汇总缓存时的须知确认状态：它决定带在线能力的插件算不算启用，变了要重算。 */
  private static cacheNoticeAccepted: boolean = false;
  private static cachedList: ResolvedPluginHomeTab[] = [];
  private static cachedMap: Map<string, ResolvedPluginHomeTab> = new Map();

  static install(context?: Context, postPanelMessage?: PluginBottomBarPanelPoster): void {
    if (context) PluginHomeTabBridge.appContext = context;
    if (postPanelMessage) PluginHomeTabBridge.postPanelMessage = postPanelMessage;
    if (!PluginHomeTabBridge.unsubscribeRegistry) {
      PluginHomeTabBridge.unsubscribeRegistry = PluginRegistry.getInstance().subscribe((rev: number) => {
        if (rev !== PluginHomeTabBridge.cacheRevision) {
          PluginHomeTabBridge.cacheRevision = -1;
          PluginHomeTabBridge.cachedList = [];
          PluginHomeTabBridge.cachedMap.clear();
        }
        const ctx = PluginHomeTabBridge.appContext;
        if (ctx) {
          const allRecords = PluginRegistry.getInstance().listAll();
          const installedIds: Set<string> = new Set();
          for (const rec of allRecords) installedIds.add(rec.manifest.id);
          const webParseEnabled = AppStorage.get<boolean>('webParseEnabled') === true;
          HomeTabBarSettingsStore.pruneUninstalledPlugins(ctx, installedIds, webParseEnabled).catch((): void => {});
        }
        PluginHomeTabBridge.broadcastBottomBarChange();
      });
    }
    if (!PluginHomeTabBridge.unsubscribeLayout) {
      PluginHomeTabBridge.unsubscribeLayout = HomeTabBarSettingsStore.subscribeLayoutChange((): void => {
        PluginHomeTabBridge.broadcastBottomBarChange();
      });
    }
  }

  static subscribePanelClose(fn: () => void): () => void {
    PluginHomeTabBridge.panelCloseCallbacks.add(fn);
    return (): void => {
      PluginHomeTabBridge.panelCloseCallbacks.delete(fn);
    };
  }

  private static requestClosePanels(): void {
    for (const fn of PluginHomeTabBridge.panelCloseCallbacks) {
      try {
        fn();
      } catch (_) {}
    }
  }

  private static broadcastBottomBarChange(): void {
    const poster = PluginHomeTabBridge.postPanelMessage;
    if (!poster) return;
    const state = PluginHomeTabBridge.getBottomBarState();
    const evt: BottomBarChangedEvent = { type: 'ui.tabs.bottomBarChanged', state: state };
    const records = PluginRegistry.getInstance().listAll();
    for (const rec of records) {
      if (rec.enabled && rec.manifest.permissions.includes('ui.tabs')) {
        try {
          poster(rec.manifest.id, evt);
        } catch (_) {}
      }
    }
  }

  private static ensureCache(): void {
    const reg = PluginRegistry.getInstance();
    const rev = reg.getRevision();
    const noticeAccepted = WebParseSettingsStore.isNoticeAccepted();
    if (rev === PluginHomeTabBridge.cacheRevision && noticeAccepted === PluginHomeTabBridge.cacheNoticeAccepted) return;

    const list: ResolvedPluginHomeTab[] = [];
    const map: Map<string, ResolvedPluginHomeTab> = new Map();
    const contributed = reg.getHomeTabs();
    for (const item of contributed) {
      const fullId = buildPluginHomeTabId(item.plugin.manifest.id, item.contribution.id);
      if (map.has(fullId)) continue;
      const resolved = new ResolvedPluginHomeTab();
      resolved.fullId = fullId;
      resolved.pluginId = item.plugin.manifest.id;
      resolved.pluginName = item.plugin.manifest.name;
      resolved.runtime = item.plugin.manifest.runtime;
      resolved.tabId = item.contribution.id;
      resolved.title = item.contribution.title;
      resolved.panelTitle = item.contribution.panelTitle || item.contribution.title;
      resolved.description = item.contribution.description || '';
      resolved.panelPath = item.contribution.panel;
      resolved.handler = item.contribution.handler || '';
      resolved.iconUri = PluginHomeTabBridge.resolveIconUri(item.plugin.installDir, item.contribution.icon);
      resolved.presentation = item.contribution.presentation === 'page' ? 'page' : 'sheet';
      resolved.navigationStyle = item.contribution.navigationStyle === 'custom' ? 'custom' : 'default';
      resolved.capsule = item.contribution.capsule !== false;
      resolved.statusBar = normalizeStatusBarStyle(item.contribution.statusBar);
      resolved.backgroundStyle = item.contribution.backgroundStyle === 'transparent' ? 'transparent' : 'opaque';
      resolved.slot = item.contribution.slot === 'toolsOnly' ? 'toolsOnly' : 'bottomBar';
      list.push(resolved);
      map.set(fullId, resolved);
    }

    PluginHomeTabBridge.cachedList = list;
    PluginHomeTabBridge.cachedMap = map;
    // 插件清单还没从持久化读完时不记版本号，下次取时重新汇总，避免冷启动把空列表留在缓存里。
    PluginHomeTabBridge.cacheRevision = reg.isInitialized() ? rev : -1;
    PluginHomeTabBridge.cacheNoticeAccepted = noticeAccepted;
  }

  static listTabs(): ResolvedPluginHomeTab[] {
    PluginHomeTabBridge.ensureCache();
    return PluginHomeTabBridge.cachedList.slice();
  }

  /** 仅返回允许进入底栏候选的插件页签（排除 slot="toolsOnly"）。 */
  static listBottomBarCandidateTabs(): ResolvedPluginHomeTab[] {
    return PluginHomeTabBridge.listTabs().filter((t: ResolvedPluginHomeTab): boolean => t.slot !== 'toolsOnly');
  }

  static isBottomBarAvailableTab(fullId: string | undefined | null): boolean {
    const tab = PluginHomeTabBridge.getTab(fullId);
    return tab !== null && tab.slot !== 'toolsOnly';
  }

  static tabDisplayTitle(tabId: string): string {
    if (tabId === HomeTabBarSettingsStore.TAB_BOOKSHELF) return '书架';
    if (tabId === HomeTabBarSettingsStore.TAB_EXPLORE) return '发现';
    if (tabId === HomeTabBarSettingsStore.TAB_MINE) return '我的';
    if (tabId === HomeTabBarSettingsStore.EXTRA_LISTEN) return '听';
    if (tabId === HomeTabBarSettingsStore.EXTRA_FOOTPRINT) return '足迹';
    if (tabId === HomeTabBarSettingsStore.EXTRA_HUB) return '轻应用';
    const tab = PluginHomeTabBridge.getTab(tabId);
    if (tab) return tab.title;
    const parsed = parsePluginHomeTabId(tabId);
    if (parsed) {
      const rec = PluginRegistry.getInstance().getPlugin(parsed.pluginId);
      if (rec) {
        const contrib = (rec.manifest.contributes.homeTabs || []).find((h): boolean => h.id === parsed.tabId);
        if (contrib) return contrib.title;
        return rec.manifest.name;
      }
    }
    return '插件';
  }

  static getBottomBarState(): PluginBottomBarState {
    const webParseEnabled = AppStorage.get<boolean>('webParseEnabled') === true;
    const layoutRaw = AppStorage.get<string>(HomeTabBarSettingsStore.KEY_LAYOUT) || '';
    const extraRaw = AppStorage.get<string>(HomeTabBarSettingsStore.KEY_EXTRA_TAB) || HomeTabBarSettingsStore.EXTRA_NONE;
    const layout = HomeTabBarSettingsStore.parseLayout(layoutRaw, extraRaw, webParseEnabled);
    const inItems: Set<string> = new Set();
    const items: PluginBottomBarItem[] = [];
    for (const entry of layout.items) {
      inItems.add(entry.id);
      const isPlugin = HomeTabBarSettingsStore.isPluginExtraTab(entry.id);
      const parsed = isPlugin ? parsePluginHomeTabId(entry.id) : null;
      const resolved = isPlugin ? PluginHomeTabBridge.getTab(entry.id) : null;
      const installedRec = parsed ? PluginRegistry.getInstance().getPlugin(parsed.pluginId) : undefined;
      let mounted = false;
      if (entry.visible) {
        if (entry.id === HomeTabBarSettingsStore.TAB_EXPLORE) mounted = webParseEnabled;
        else if (isPlugin) mounted = resolved !== null && resolved.slot !== 'toolsOnly';
        else mounted = true;
      }
      const item: PluginBottomBarItem = {
        id: entry.id,
        title: PluginHomeTabBridge.tabDisplayTitle(entry.id),
        visible: entry.visible,
        mounted: mounted
      };
      if (parsed) {
        item.pluginId = parsed.pluginId;
        item.pluginName = resolved ? resolved.pluginName : (installedRec ? installedRec.manifest.name : parsed.pluginId);
      }
      items.push(item);
    }

    const available: PluginBottomBarAvailableItem[] = [];
    const builtins: string[] = webParseEnabled
      ? [HomeTabBarSettingsStore.TAB_EXPLORE, HomeTabBarSettingsStore.EXTRA_LISTEN,
          HomeTabBarSettingsStore.EXTRA_FOOTPRINT, HomeTabBarSettingsStore.EXTRA_HUB]
      : [HomeTabBarSettingsStore.EXTRA_LISTEN, HomeTabBarSettingsStore.EXTRA_FOOTPRINT,
          HomeTabBarSettingsStore.EXTRA_HUB];
    for (const id of builtins) {
      if (inItems.has(id)) continue;
      available.push({ id: id, title: PluginHomeTabBridge.tabDisplayTitle(id) });
    }
    for (const tab of PluginHomeTabBridge.listBottomBarCandidateTabs()) {
      if (inItems.has(tab.fullId)) continue;
      available.push({
        id: tab.fullId,
        title: tab.title,
        pluginId: tab.pluginId,
        pluginName: tab.pluginName
      });
    }

    return {
      locked: [
        { id: 'bookshelf', title: '书架' },
        { id: 'mine', title: '我的' }
      ],
      maxItems: HomeTabBarSettingsStore.MAX_MIDDLE_ITEMS,
      items: items,
      available: available
    };
  }

  static isBottomBarTabMounted(callerPluginId: string, tabId: string): boolean {
    const clean = (tabId || '').trim();
    const state = PluginHomeTabBridge.getBottomBarState();
    if (!clean) {
      return state.items.some((item: PluginBottomBarItem): boolean =>
        item.mounted && item.pluginId === callerPluginId
      );
    }
    const candidateFullId = isPluginHomeTabId(clean) ? clean : buildPluginHomeTabId(callerPluginId, clean);
    return state.items.some((item: PluginBottomBarItem): boolean =>
      item.mounted && (item.id === clean || item.id === candidateFullId)
    );
  }

  static async openBottomBarSettings(): Promise<boolean> {
    PluginHomeTabBridge.requestClosePanels();
    await router.pushUrl({ url: 'pages/HomeTabBarSettings' });
    return true;
  }

  static getTab(fullId: string | undefined | null): ResolvedPluginHomeTab | null {
    if (!fullId || !isPluginHomeTabId(fullId)) return null;
    PluginHomeTabBridge.ensureCache();
    return PluginHomeTabBridge.cachedMap.get(fullId.trim()) || null;
  }

  static isAvailableTab(fullId: string | undefined | null): boolean {
    return PluginHomeTabBridge.getTab(fullId) !== null;
  }

  static resolveIcon(fullId: string): ResourceStr {
    const tab = PluginHomeTabBridge.getTab(fullId);
    if (tab && tab.iconUri) {
      return tab.iconUri;
    }
    return $r('app.media.ic_tab_plugin');
  }

  /**
   * 底栏上的插件页签图标：主题包给这个插件页签换了图标时用主题包的（见 ThemeAssetRegistry.pluginTabIcon），
   * 否则用插件自带的。
   */
  static resolveThemedIcon(iconPackId: string, fullId: string, selected: boolean = false,
    darkMode: boolean = false): ResourceStr {
    const parsed = parsePluginHomeTabId(fullId);
    if (parsed) {
      const themed = ThemeAssetRegistry.pluginTabIcon(iconPackId, parsed.pluginId, parsed.tabId, selected, darkMode);
      if (themed) return themed;
    }
    return PluginHomeTabBridge.resolveIcon(fullId);
  }

  /**
   * 底栏一格的 ForEach 键：页签 ID 加普通、选中两张图标的地址。主题包给这个页签换了图标，键跟着变，只重建这一格；
   * 两张都算进去，切换页签时键不变。主题包注册表不是状态变量，调用的组件要先读 installedThemePacksRevision，
   * 传图、换包之后才会重新算。
   */
  static tabIconKey(iconPackId: string, tabId: string, darkMode: boolean): string {
    const address = (selected: boolean): string => {
      const icon: ResourceStr = isPluginHomeTabId(tabId) ?
        PluginHomeTabBridge.resolveThemedIcon(iconPackId, tabId, selected, darkMode) :
        ThemeAssetRegistry.navigationIcon(iconPackId, tabId, selected, darkMode);
      return typeof icon === 'string' ? icon : JSON.stringify(icon);
    };
    return `${tabId}|${address(false)}|${address(true)}`;
  }

  /**
   * 为「更多底栏项目」下拉框生成去重标签：标题唯一且不与内置项重名时直接显示短标题，
   * 重名时附带插件名便于区分。
   */
  static optionLabel(tab: ResolvedPluginHomeTab, allTabs: ResolvedPluginHomeTab[]): string {
    const duplicate = BUILTIN_TAB_TITLES.has(tab.title) ||
      allTabs.some((other: ResolvedPluginHomeTab): boolean =>
        other.fullId !== tab.fullId && other.title === tab.title);
    if (!duplicate || !tab.pluginName || tab.pluginName === tab.title) {
      return tab.title;
    }
    return `${tab.title}（${tab.pluginName}）`;
  }

  /**
   * 仅当当前选中的插件底栏项本身出现、消失或更新了元数据（标题/图标/面板路径）时才变化，
   * 避免无关插件启停触发首页 Tabs 重建。
   */
  static tabSignature(fullId: string | undefined | null): string {
    const tab = PluginHomeTabBridge.getTab(fullId);
    if (!tab) return '';
    return `${tab.fullId}|${tab.title}|${tab.panelPath}|${tab.iconUri}`;
  }

  static resolveIconUri(installDir: string, relPath?: string): string {
    if (!installDir || !relPath) return '';
    try {
      const safe = normalizeSafePluginRelPath(relPath);
      const abs = `${installDir}/${safe}`;
      if (!fs.accessSync(abs)) return '';
      return fileUri.getUriFromPath(abs);
    } catch (_) {
      return '';
    }
  }

  /**
   * 打开插件底栏面板前准备 window.qingye.initData：
   * 若为 js/python 插件且声明了 handler，则先在沙箱内调用 handler 获取初始数据。
   */
  static async prepareInitialDataJson(tab: ResolvedPluginHomeTab): Promise<string> {
    const basePayload: Record<string, Object> = {};
    basePayload['tabId'] = tab.tabId;
    basePayload['source'] = 'homeTab';
    if (!tab.handler || tab.runtime === 'html') {
      return JSON.stringify(basePayload);
    }
    try {
      const res = await PluginRegistry.getInstance().invokePlugin<Object | null>(
        tab.pluginId,
        tab.handler,
        basePayload,
        { cpuTimeoutMs: 4000, wallTimeoutMs: 30000 }
      );
      if (res.data && typeof res.data === 'object') {
        return JSON.stringify(res.data);
      }
      if (res.data !== null && res.data !== undefined) {
        basePayload['result'] = res.data;
      }
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      console.warn(`[PluginHomeTabBridge] init handler "${tab.handler}" failed for ${tab.pluginId}:`, msg);
      basePayload['initError'] = msg;
    }
    return JSON.stringify(basePayload);
  }

  static buildId(pluginId: string, tabId: string): string {
    return buildPluginHomeTabId(pluginId, tabId);
  }

  static parseId(fullId: string): ParsedPluginHomeTabId | null {
    return parsePluginHomeTabId(fullId);
  }
}
