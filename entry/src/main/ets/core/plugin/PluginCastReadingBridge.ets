import { router } from '@kit.ArkUI';
import {
  PluginCastRouteTarget,
  PluginCastSummary,
  PluginRegistry
} from '@legado/pluginengine';
import { CastVoiceStore } from '../../utils/mimo/CastVoiceStore';
import { MimoStore } from '../../utils/mimo/MimoStore';

export interface CastReadingPluginEffectiveState {
  castReadingManagerEnabled: boolean;
}

/**
 * 多角色朗读（离线音色与自定义音色）扩展状态桥接（插件驱动）。
 *
 * 未安装或未启用声明 `contributes.castManager` 的插件（如 `io.qingye.castreading`）时：
 * - 朗读设置隐藏「多角色朗读」入口，音色管理隐藏「标签」操作，设置搜索隐藏对应条目；
 * - 多角色朗读相关页面（CastReading / CastAnalysisModel / CastAnalysisEndpointEdit / CastSchemeEdit /
 *   CastVoiceTags / CastBookRoles）均不可直接进入，播放会话不可启动；
 * - 本地已保存的音色方案、音色标签、分析接口配置与人物档案保留在本地存储中，重新启用插件后即刻恢复。
 */
export class PluginCastReadingBridge {
  private static unsubscribeRegistry: (() => void) | null = null;
  private static panelCloseCallbacks: Set<() => void> = new Set();

  static computeEffectiveStates(hasActiveCastManager: boolean): CastReadingPluginEffectiveState {
    return {
      castReadingManagerEnabled: hasActiveCastManager
    };
  }

  static install(): void {
    if (PluginCastReadingBridge.unsubscribeRegistry) {
      return;
    }
    CastVoiceStore.initializeStorage();
    PluginCastReadingBridge.unsubscribeRegistry = PluginRegistry.getInstance().subscribe(() => {
      PluginCastReadingBridge.syncFromPlugins();
    });
    PluginCastReadingBridge.syncFromPlugins();
  }

  static syncFromPlugins(): CastReadingPluginEffectiveState {
    const registry = PluginRegistry.getInstance();
    const prevEnabled = CastVoiceStore.isPluginEnabled();
    const state = PluginCastReadingBridge.computeEffectiveStates(registry.hasActiveCastManager());
    AppStorage.setOrCreate(CastVoiceStore.STORAGE_CAST_MANAGER_ENABLED, state.castReadingManagerEnabled);
    if (prevEnabled && !state.castReadingManagerEnabled) {
      // 只有多角色朗读本身开着时才停掉朗读会话：notifyPluginDisabled 会作废 MiMo 凭证、停下所有 MiMo 会话，
      // 多角色没开时这样做会把正在进行的单音色 MiMo 朗读也一并打断。
      let castActive = false;
      try { castActive = CastVoiceStore.library().enabled; } catch (_) {}
      if (castActive) MimoStore.notifyPluginDisabled();
    }
    CastVoiceStore.refreshEffectiveStorage();
    return state;
  }

  static isEnabled(): boolean {
    return CastVoiceStore.isPluginEnabled();
  }

  static subscribePanelClose(fn: () => void): () => void {
    PluginCastReadingBridge.panelCloseCallbacks.add(fn);
    return () => {
      PluginCastReadingBridge.panelCloseCallbacks.delete(fn);
    };
  }

  private static requestClosePanels(): void {
    for (const fn of PluginCastReadingBridge.panelCloseCallbacks) {
      try {
        fn();
      } catch (_) {}
    }
  }

  static async getCastSummary(): Promise<PluginCastSummary> {
    let enabled = false;
    let analysisReady = false;
    let analysisTitle = '未配置';
    let usesCustomAnalysis = false;
    let activeSchemeName = '';
    let schemeCount = 0;
    let endpointCount = 0;
    let untaggedVoiceCount = 0;
    let castBookCount = 0;
    const mimoPluginEnabled = MimoStore.isPluginEnabled();
    try {
      const library = CastVoiceStore.library();
      enabled = CastVoiceStore.enabled();
      analysisReady = CastVoiceStore.analysisReady();
      analysisTitle = CastVoiceStore.analysisTitle();
      usesCustomAnalysis = CastVoiceStore.usesCustomAnalysis();
      activeSchemeName = CastVoiceStore.scheme().name;
      schemeCount = library.schemes.length;
      endpointCount = library.analysis.endpoints.length;
    } catch (_) {}
    try {
      untaggedVoiceCount = CastVoiceStore.untaggedCount();
    } catch (_) {}
    try {
      castBookCount = MimoStore.castSummaries().length;
    } catch (_) {}
    return {
      enabled,
      analysisReady,
      analysisTitle,
      usesCustomAnalysis,
      activeSchemeName,
      schemeCount,
      endpointCount,
      untaggedVoiceCount,
      castBookCount,
      mimoPluginEnabled
    };
  }

  static async openCastRoute(target: PluginCastRouteTarget): Promise<boolean> {
    if (!PluginCastReadingBridge.isEnabled()) {
      throw new Error('请先在“我的 › 插件管理”中安装并启用多角色朗读插件');
    }
    if (target === 'CastReading') {
      PluginCastReadingBridge.requestClosePanels();
      await router.pushUrl({ url: 'pages/CastReading' });
      return true;
    }
    if (target === 'CastAnalysisModel') {
      PluginCastReadingBridge.requestClosePanels();
      await router.pushUrl({ url: 'pages/CastAnalysisModel' });
      return true;
    }
    if (target === 'CastVoiceTags') {
      PluginCastReadingBridge.requestClosePanels();
      await router.pushUrl({ url: 'pages/CastVoiceTags' });
      return true;
    }
    if (target === 'CastBookRoles') {
      PluginCastReadingBridge.requestClosePanels();
      await router.pushUrl({ url: 'pages/CastBookRoles' });
      return true;
    }
    if (target === 'MimoBooks') {
      PluginCastReadingBridge.requestClosePanels();
      await router.pushUrl({ url: 'pages/MimoBooks' });
      return true;
    }
    return false;
  }

  static async setCastEnabled(enabled: boolean): Promise<boolean> {
    if (!PluginCastReadingBridge.isEnabled()) {
      throw new Error('请先在“我的 › 插件管理”中安装并启用多角色朗读插件');
    }
    if (enabled) {
      if (!CastVoiceStore.analysisReady()) {
        throw new Error('请先在“多角色朗读 › 分析模型”中配置并测试分析模型');
      }
      CastVoiceStore.prepareDefaultScheme();
      const blocker = CastVoiceStore.blocker();
      if (blocker) {
        throw new Error(blocker);
      }
    }
    CastVoiceStore.setEnabled(enabled);
    return true;
  }
}
