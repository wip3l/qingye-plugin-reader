import { PluginPanelOpenSpec } from '@legado/pluginengine';
import { NAV_STYLE_CUSTOM, normalizeNavigationStyle, PluginPanelNavController } from './PluginPanelNav';

/** 阅读页弹层里的一层插件面板。 */
export class PluginPanelLayer {
  readonly id: number;
  readonly pluginId: string;
  readonly panelPath: string;
  readonly initJson: string;
  readonly navigationStyle: string;
  /** 右上角关闭按钮；只有 custom 导航能去掉，下拉与返回键始终能关。 */
  capsule: boolean;
  /** 面板顶部实际的底色（#rrggbb），弹层的拖动条跟着它；还没量到时为空。 */
  surface: string = '';
  readonly nav: PluginPanelNavController = new PluginPanelNavController();

  constructor(id: number, spec: PluginPanelOpenSpec) {
    this.id = id;
    this.pluginId = spec.pluginId;
    this.panelPath = spec.panelPath;
    this.initJson = JSON.stringify(spec.initialData || {});
    this.navigationStyle = normalizeNavigationStyle(spec.navigationStyle);
    this.capsule = this.navigationStyle !== NAV_STYLE_CUSTOM || spec.capsule !== false;
  }
}

/**
 * 面板里再开面板时叠一层，关掉回到原来那层，网页一直活着：筛选、滚动位置都在。
 * 每层都是一个 WebView，只留最近几层，更早的丢掉。
 */
export class PluginPanelStack {
  static readonly MAX_LAYERS: number = 3;
  private static sequence: number = 0;

  static open(layers: PluginPanelLayer[], spec: PluginPanelOpenSpec): PluginPanelLayer[] {
    const kept = spec.replace === true ? layers.slice(0, -1) : layers.slice();
    kept.push(new PluginPanelLayer(++PluginPanelStack.sequence, spec));
    return kept.slice(-PluginPanelStack.MAX_LAYERS);
  }

  static top(layers: PluginPanelLayer[]): PluginPanelLayer | null {
    return layers.length > 0 ? layers[layers.length - 1] : null;
  }
}
