/**
 * 插件面板导航协作：宿主容器（全屏页 / 沉浸 Sheet / 首页底栏页）与 PluginSandboxWebView 之间的桥。
 *
 * - 面板通过 qingye.ui.setNavigation / setTitle / onRefresh 上报导航状态（标题、能否返回、自定义操作）；
 * - 宿主的返回、刷新、菜单操作通过本控制器转发回面板（navBack / navRefresh / navAction 事件）。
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

export class PluginPanelNavController {
  private sender: PluginPanelEventSender | null = null;
  private state: PluginPanelNavState = new PluginPanelNavState();

  /** 由 PluginSandboxWebView 在消息通道建立后绑定。 */
  bind(sender: PluginPanelEventSender): void {
    this.sender = sender;
  }

  unbind(): void {
    this.sender = null;
    this.state = new PluginPanelNavState();
  }

  setState(state: PluginPanelNavState): void {
    this.state = state;
  }

  /** 面板声明了内部可返回页时转发 navBack 并返回 true；否则返回 false，由宿主关闭容器。 */
  dispatchBack(): boolean {
    if (!this.sender || !this.state.canGoBack) return false;
    this.sender('navBack', null);
    return true;
  }

  /** 面板注册了 onRefresh 时转发 navRefresh 并返回 true；否则返回 false，由宿主整页重载。 */
  dispatchRefresh(): boolean {
    if (!this.sender || !this.state.handlesRefresh) return false;
    this.sender('navRefresh', null);
    return true;
  }

  dispatchAction(id: string): void {
    if (!this.sender) return;
    const payload: Record<string, string> = { 'id': id };
    this.sender('navAction', payload);
  }
}
