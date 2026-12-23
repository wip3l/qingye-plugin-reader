/**
 * 插件面板导航协作：宿主容器（全屏页 / 沉浸 Sheet / 首页底栏页）与 PluginSandboxWebView 之间的桥。
 *
 * - 面板通过 qingye.ui.setNavigation / setTitle / onRefresh 上报导航状态（标题、能否返回、自定义操作）；
 * - 宿主的返回、刷新、菜单操作通过本控制器转发回面板（navBack / navRefresh / navAction 事件）；
 * - 面板没声明可返回、但 WebView 自己有可后退历史（history.pushState 等）时，返回交给 WebView 后退。
 */

export const NAV_STYLE_DEFAULT: string = 'default';
export const NAV_STYLE_CUSTOM: string = 'custom';

const MAX_NAV_TITLE_CHARS: number = 32;
const MAX_NAV_ACTIONS: number = 6;
const MAX_NAV_ACTION_LABEL_CHARS: number = 12;
const NAV_ACTION_ID_PATTERN: RegExp = /^[A-Za-z0-9._-]{1,32}$/;

export function normalizeNavigationStyle(raw: string | undefined | null): string {
  return raw === NAV_STYLE_CUSTOM ? NAV_STYLE_CUSTOM : NAV_STYLE_DEFAULT;
}

/** 面板状态栏样式：auto 跟随应用深浅色，light 浅色图标，dark 深色图标，hidden 隐藏状态栏。 */
export const STATUS_BAR_AUTO: string = 'auto';
export const STATUS_BAR_LIGHT: string = 'light';
export const STATUS_BAR_DARK: string = 'dark';
export const STATUS_BAR_HIDDEN: string = 'hidden';

export function normalizeStatusBarStyle(raw: string | undefined | null): string {
  return raw === STATUS_BAR_LIGHT || raw === STATUS_BAR_DARK || raw === STATUS_BAR_HIDDEN ? raw : STATUS_BAR_AUTO;
}

/**
 * 面板最终的胶囊与状态栏：只有 custom 导航能关胶囊、改状态栏；面板运行时设置优先于清单。
 * default 导航由宿主画标题栏，胶囊始终在、状态栏跟随应用。
 */
export function resolvePanelCapsuleVisible(customNav: boolean, manifestCapsule: boolean,
  state: PluginPanelNavState): boolean {
  if (!customNav) return true;
  return state.capsuleSet ? state.capsule : manifestCapsule;
}

export function resolvePanelStatusBar(customNav: boolean, manifestStatusBar: string,
  state: PluginPanelNavState): string {
  if (!customNav) return STATUS_BAR_AUTO;
  return state.statusBar ? state.statusBar : normalizeStatusBarStyle(manifestStatusBar);
}

/**
 * 首页底栏插件页签要的状态栏样式。页签挂在 Index 里，系统栏由 Index 统一同步：
 * 页签把自己的样式登记在这里并递增 pluginTabStatusBarRevision，Index 选中该页签时按它设置。
 */
export class PluginTabStatusBarRegistry {
  private static styles: Map<string, string> = new Map<string, string>();

  static set(tabFullId: string, style: string): void {
    if (!tabFullId) return;
    const next = normalizeStatusBarStyle(style);
    const prev = PluginTabStatusBarRegistry.styles.get(tabFullId) || STATUS_BAR_AUTO;
    if (next === STATUS_BAR_AUTO) {
      PluginTabStatusBarRegistry.styles.delete(tabFullId);
    } else {
      PluginTabStatusBarRegistry.styles.set(tabFullId, next);
    }
    if (prev !== next) {
      const rev = AppStorage.get<number>('pluginTabStatusBarRevision') || 0;
      AppStorage.setOrCreate<number>('pluginTabStatusBarRevision', rev + 1);
    }
  }

  static get(tabFullId: string): string {
    return PluginTabStatusBarRegistry.styles.get(tabFullId) || STATUS_BAR_AUTO;
  }
}

export class PluginPanelNavAction {
  id: string = '';
  label: string = '';
  icon: string = '';
}

export class PluginPanelNavState {
  title: string = '';
  canGoBack: boolean = false;
  handlesRefresh: boolean = false;
  actions: PluginPanelNavAction[] = [];
  /** WebView 在面板首页之后还有历史（宿主量出来的，不来自面板载荷）。 */
  historyCanGoBack: boolean = false;
  /** 面板用 setNavigation({ capsule }) 设置过胶囊显隐；没设置过时按清单。 */
  capsuleSet: boolean = false;
  capsule: boolean = true;
  /** 面板用 setNavigation({ statusBar }) 设置的状态栏样式；空串表示按清单。 */
  statusBar: string = '';

  /** 宿主的返回键要不要显示：面板声明了内部返回页，或 WebView 能后退。 */
  showsBack(): boolean {
    return this.canGoBack || this.historyCanGoBack;
  }

  copy(): PluginPanelNavState {
    const next = new PluginPanelNavState();
    next.title = this.title;
    next.canGoBack = this.canGoBack;
    next.handlesRefresh = this.handlesRefresh;
    next.actions = this.actions;
    next.historyCanGoBack = this.historyCanGoBack;
    next.capsuleSet = this.capsuleSet;
    next.capsule = this.capsule;
    next.statusBar = this.statusBar;
    return next;
  }

  /** 从面板 RPC 载荷解析并裁剪导航状态；任何非法字段都被丢弃而不是抛错。 */
  static fromPayload(raw: Record<string, Object> | null): PluginPanelNavState {
    const state = new PluginPanelNavState();
    if (!raw) return state;
    const title = raw['title'];
    if (typeof title === 'string') {
      state.title = title.trim().substring(0, MAX_NAV_TITLE_CHARS);
    }
    state.canGoBack = raw['canGoBack'] === true;
    state.handlesRefresh = raw['handlesRefresh'] === true;
    if (typeof raw['capsule'] === 'boolean') {
      state.capsuleSet = true;
      state.capsule = raw['capsule'] === true;
    }
    const statusBar = raw['statusBar'];
    if (typeof statusBar === 'string' && statusBar) {
      state.statusBar = normalizeStatusBarStyle(statusBar);
    }
    const actions = raw['actions'];
    if (Array.isArray(actions)) {
      const list = actions as Object[];
      const seen: Set<string> = new Set<string>();
      for (let i = 0; i < list.length && state.actions.length < MAX_NAV_ACTIONS; i++) {
        const item = list[i] as Record<string, Object> | null;
        if (!item || typeof item !== 'object') continue;
        const id = typeof item['id'] === 'string' ? String(item['id']).trim() : '';
        const label = typeof item['label'] === 'string' ? String(item['label']).trim() : '';
        if (!NAV_ACTION_ID_PATTERN.test(id) || !label || seen.has(id)) continue;
        seen.add(id);
        const action = new PluginPanelNavAction();
        action.id = id;
        action.label = label.substring(0, MAX_NAV_ACTION_LABEL_CHARS);
        action.icon = typeof item['icon'] === 'string' ? String(item['icon']).trim() : '';
        state.actions.push(action);
      }
    }
    return state;
  }
}

/** 面板操作图标只接受白名单名称，映射到系统 Symbol；未知名称用通用箭头。 */
export function navActionIcon(name: string): Resource {
  switch (name) {
    case 'refresh':
      return $r('sys.symbol.arrow_clockwise');
    case 'search':
      return $r('sys.symbol.magnifyingglass');
    case 'filter':
      return $r('sys.symbol.funnel');
    case 'sort':
      return $r('sys.symbol.sort');
    case 'settings':
      return $r('sys.symbol.gearshape');
    case 'share':
      return $r('sys.symbol.share');
    case 'add':
      return $r('sys.symbol.plus');
    case 'edit':
      return $r('sys.symbol.square_and_pencil');
    case 'delete':
      return $r('sys.symbol.trash');
    case 'download':
      return $r('sys.symbol.download');
    case 'star':
      return $r('sys.symbol.star');
    case 'bookmark':
      return $r('sys.symbol.bookmark');
    case 'book':
      return $r('sys.symbol.book');
    case 'grid':
    case 'discover':
      return $r('sys.symbol.square_grid_2x2');
    case 'list':
      return $r('sys.symbol.list_bullet');
    case 'timer':
      return $r('sys.symbol.timer');
    case 'info':
      return $r('sys.symbol.info_circle');
    default:
      return $r('sys.symbol.arrow_right');
  }
}

export type PluginPanelEventSender = (kind: string, payload: Object | null) => void;
/** 让 WebView 后退一步；后退了返回 true，没有可后退的历史返回 false。 */
export type PluginPanelHistoryBack = () => boolean;

/**
 * 正开着的面板，按打开先后排。上面那个关掉时，通知同一插件里它下面的那个（ui.onResume），
 * 并把关闭时带的结果交过去。阅读页弹层、全屏页、首页页签都走这里，不用各自处理。
 */
export class PluginPanelPresence {
  private static readonly MAX_RESULT_CHARS: number = 256 * 1024;
  private static open: PluginPanelNavController[] = [];
  private static results: Map<string, Object> = new Map<string, Object>();

  static enter(pluginId: string, nav: PluginPanelNavController): void {
    PluginPanelPresence.open = PluginPanelPresence.open.filter((item: PluginPanelNavController): boolean => item !== nav);
    nav.pluginId = pluginId;
    PluginPanelPresence.open.push(nav);
  }

  /** window.qingye.close(result)：面板随后关闭，结果留给下面那个。 */
  static setResult(pluginId: string, result: Object | null | undefined): void {
    if (result === null || result === undefined || JSON.stringify(result).length > PluginPanelPresence.MAX_RESULT_CHARS) {
      PluginPanelPresence.results.delete(pluginId);
    } else {
      PluginPanelPresence.results.set(pluginId, result);
    }
  }

  static leave(nav: PluginPanelNavController): void {
    const own = PluginPanelPresence.open.filter((item: PluginPanelNavController): boolean => item.pluginId === nav.pluginId);
    PluginPanelPresence.open = PluginPanelPresence.open.filter((item: PluginPanelNavController): boolean => item !== nav);
    // 不是最上面的那个退场（叠得太多被丢掉的旧层、首页撤掉的页签），下面的没有露出来。
    if (own.length === 0 || own[own.length - 1] !== nav) return;
    const result = PluginPanelPresence.results.get(nav.pluginId);
    PluginPanelPresence.results.delete(nav.pluginId);
    if (own.length > 1) own[own.length - 2].dispatchResume(result ?? null);
  }
}

export class PluginPanelNavController {
  pluginId: string = '';
  private sender: PluginPanelEventSender | null = null;
  private historyBack: PluginPanelHistoryBack | null = null;
  private state: PluginPanelNavState = new PluginPanelNavState();

  /** 由 PluginSandboxWebView 在消息通道建立后绑定。 */
  bind(sender: PluginPanelEventSender): void {
    this.sender = sender;
  }

  /** 由 PluginSandboxWebView 出现时绑定，消失时随 unbind 清掉。 */
  bindHistoryBack(historyBack: PluginPanelHistoryBack): void {
    this.historyBack = historyBack;
  }

  unbind(): void {
    this.sender = null;
    this.historyBack = null;
    this.state = new PluginPanelNavState();
  }

  /** 面板上报的新状态；WebView 历史是宿主自己量的，沿用当前值。 */
  setState(state: PluginPanelNavState): void {
    state.historyCanGoBack = this.state.historyCanGoBack;
    this.state = state;
  }

  /** 新页面整页加载完：面板状态和历史都从头算。 */
  resetState(): PluginPanelNavState {
    this.state = new PluginPanelNavState();
    return this.state;
  }

  /** 更新 WebView 能否后退；有变化时换成新对象（宿主 @State 按引用比较）并返回 true。 */
  setHistoryCanGoBack(canGoBack: boolean): boolean {
    if (this.state.historyCanGoBack === canGoBack) return false;
    const next = this.state.copy();
    next.historyCanGoBack = canGoBack;
    this.state = next;
    return true;
  }

  currentState(): PluginPanelNavState {
    return this.state;
  }

  /**
   * 宿主收到返回（返回键、侧滑、页头返回钮）时调用。依次：
   * 1. 面板声明了内部可返回页 → 转发 navBack；
   * 2. WebView 在面板首页之后还有历史（pushState、页内跳转）→ WebView 后退，页面自己处理 popstate；
   * 都没有返回 false，由宿主关闭容器。
   */
  dispatchBack(): boolean {
    if (this.sender && this.state.canGoBack) {
      this.sender('navBack', null);
      return true;
    }
    return this.historyBack !== null && this.historyBack();
  }

  /** 面板注册了 onRefresh 时转发 navRefresh 并返回 true；否则返回 false，由宿主整页重载。 */
  dispatchRefresh(): boolean {
    if (!this.sender || !this.state.handlesRefresh) return false;
    this.sender('navRefresh', null);
    return true;
  }

  /** 盖在上面的面板关掉了。 */
  dispatchResume(result: Object | null): void {
    if (!this.sender) return;
    const payload: Record<string, Object | null> = { 'result': result };
    this.sender('navResume', payload);
  }

  dispatchAction(id: string): void {
    if (!this.sender) return;
    const payload: Record<string, string> = { 'id': id };
    this.sender('navAction', payload);
  }
}
