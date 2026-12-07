import fs from '@ohos.file.fs';
import {
  buildPluginHomeTabId,
  isPluginHomeTabId,
  normalizeSafePluginRelPath,
  ParsedPluginHomeTabId,
  parsePluginHomeTabId,
  PluginRegistry
} from '@legado/pluginengine';
import { fileUri } from '../../platform/FileUri';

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
}

const BUILTIN_TAB_TITLES: ReadonlySet<string> = new Set<string>(['关', '听', '足迹', '轻应用']);

/**
 * 首页底栏插件扩展桥：汇聚已启用插件声明的 contributes.homeTabs，
 * 供「外观 › 更多底栏项目」、首页底栏与主题预览统一解析标题、图标与面板入口。
 */
export class PluginHomeTabBridge {
  private static unsubscribeRegistry: (() => void) | null = null;
  private static cacheRevision: number = -1;
  private static cachedList: ResolvedPluginHomeTab[] = [];
  private static cachedMap: Map<string, ResolvedPluginHomeTab> = new Map();

  static install(): void {
    if (PluginHomeTabBridge.unsubscribeRegistry) return;
    PluginHomeTabBridge.unsubscribeRegistry = PluginRegistry.getInstance().subscribe((rev: number) => {
      if (rev !== PluginHomeTabBridge.cacheRevision) {
        PluginHomeTabBridge.cacheRevision = -1;
        PluginHomeTabBridge.cachedList = [];
        PluginHomeTabBridge.cachedMap.clear();
      }
    });
  }

  private static ensureCache(): void {
    const reg = PluginRegistry.getInstance();
    const rev = reg.getRevision();
    if (rev === PluginHomeTabBridge.cacheRevision) return;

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
      list.push(resolved);
      map.set(fullId, resolved);
    }

    PluginHomeTabBridge.cachedList = list;
    PluginHomeTabBridge.cachedMap = map;
    PluginHomeTabBridge.cacheRevision = rev;
  }

  static listTabs(): ResolvedPluginHomeTab[] {
    PluginHomeTabBridge.ensureCache();
    return PluginHomeTabBridge.cachedList.slice();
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
