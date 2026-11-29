import { router } from '@kit.ArkUI';
import {
  PluginMimoRouteTarget,
  PluginMimoSummary,
  PluginRegistry
} from '@legado/pluginengine';
import { CastVoiceStore } from '../../utils/mimo/CastVoiceStore';
import { MimoReadingSession } from '../../utils/mimo/MimoReadingSession';
import { MimoStore } from '../../utils/mimo/MimoStore';

export interface MimoReadingPluginEffectiveState {
  mimoReadingManagerEnabled: boolean;
}

/**
 * MiMo 朗读扩展状态桥接（插件驱动）。
 *
 * 未安装或未启用声明 `contributes.mimoManager` 的插件（如 `io.qingye.mimo`）时：
 * - 朗读设置隐藏「MiMo 朗读」入口，设置搜索隐藏对应条目，朗读快捷音色列表不再展示 MiMo 音色；
 * - MiMo 朗读相关页面（MimoSettings / MimoVoices / MimoBookRoles）均不可直接进入，播放会话不可启动；
 * - 本机安全密钥、音色预设、方案与人物档案均保留在本地存储中，重新启用插件后即刻恢复。
 */
export class PluginMimoReadingBridge {
  private static unsubscribeRegistry: (() => void) | null = null;
  private static panelCloseCallbacks: Set<() => void> = new Set();

  static computeEffectiveStates(hasActiveMimoManager: boolean): MimoReadingPluginEffectiveState {
    return {
      mimoReadingManagerEnabled: hasActiveMimoManager
    };
  }

  static install(): void {
    if (PluginMimoReadingBridge.unsubscribeRegistry) {
      return;
    }
    MimoStore.initializeStorage();
    PluginMimoReadingBridge.unsubscribeRegistry = PluginRegistry.getInstance().subscribe(() => {
      PluginMimoReadingBridge.syncFromPlugins();
    });
    PluginMimoReadingBridge.syncFromPlugins();
  }

  static syncFromPlugins(): MimoReadingPluginEffectiveState {
    const registry = PluginRegistry.getInstance();
    const prevEnabled = MimoStore.isPluginEnabled();
    const state = PluginMimoReadingBridge.computeEffectiveStates(registry.hasActiveMimoManager());
    AppStorage.setOrCreate(MimoStore.STORAGE_MIMO_MANAGER_ENABLED, state.mimoReadingManagerEnabled);
    if (prevEnabled && !state.mimoReadingManagerEnabled) {
      MimoStore.notifyPluginDisabled();
    }
    MimoStore.refreshEffectiveStorage();
    return state;
  }

  static isEnabled(): boolean {
    return MimoStore.isPluginEnabled();
  }

  static subscribePanelClose(fn: () => void): () => void {
    PluginMimoReadingBridge.panelCloseCallbacks.add(fn);
    return () => {
      PluginMimoReadingBridge.panelCloseCallbacks.delete(fn);
    };
  }

  private static requestClosePanels(): void {
    for (const fn of PluginMimoReadingBridge.panelCloseCallbacks) {
      try {
        fn();
      } catch (_) {}
    }
  }

  static async getMimoSummary(): Promise<PluginMimoSummary> {
    let enabled = false;
    let configured = false;
    let multi = false;
    let analysisAvailable = false;
    let voice = '白桦';
    let voiceName = '白桦';
    let presetCount = 0;
    let schemeCount = 0;
    let castBookCount = 0;
    try {
      const settings = MimoStore.load();
      enabled = MimoStore.isEnabled();
      configured = MimoStore.isConfigured();
      multi = enabled && settings.multi;
      analysisAvailable = configured && settings.analysisAvailable;
      voice = settings.voice || '白桦';
      voiceName = voice;
    } catch (_) {}
    try {
      const library = MimoStore.library();
      voiceName = library.defaultPreset?.name || voice;
      presetCount = library.presets.length;
      schemeCount = library.schemes.length;
    } catch (_) {}
    try {
      castBookCount = MimoStore.castSummaries().length;
    } catch (_) {}
    return {
      enabled,
      configured,
      multi,
      analysisAvailable,
      voice,
      voiceName,
      presetCount,
      schemeCount,
      castBookCount
    };
  }

  static async openMimoRoute(target: PluginMimoRouteTarget): Promise<boolean> {
    if (!PluginMimoReadingBridge.isEnabled()) {
      throw new Error('请先在“我的 › 插件管理”中安装并启用 MiMo 朗读插件');
    }
    if (target === 'MimoSettings') {
      PluginMimoReadingBridge.requestClosePanels();
      await router.pushUrl({ url: 'pages/MimoSettings' });
      return true;
    }
    if (target === 'MimoVoices') {
      PluginMimoReadingBridge.requestClosePanels();
      await router.pushUrl({ url: 'pages/MimoVoices', params: { screen: 'library' } });
      return true;
    }
    if (target === 'MimoSchemes') {
      PluginMimoReadingBridge.requestClosePanels();
      await router.pushUrl({ url: 'pages/MimoVoices', params: { screen: 'schemes' } });
      return true;
    }
    if (target === 'MimoDefaultVoice') {
      PluginMimoReadingBridge.requestClosePanels();
      await router.pushUrl({ url: 'pages/MimoVoices', params: { screen: 'default' } });
      return true;
    }
    if (target === 'MimoBooks') {
      PluginMimoReadingBridge.requestClosePanels();
      await router.pushUrl({ url: 'pages/MimoBooks' });
      return true;
    }
    if (target === 'MimoBookRoles') {
      PluginMimoReadingBridge.requestClosePanels();
      await router.pushUrl({ url: 'pages/MimoBookRoles' });
      return true;
    }
    return false;
  }

  static async setMimoEnabled(enabled: boolean): Promise<boolean> {
    if (!PluginMimoReadingBridge.isEnabled()) {
      throw new Error('请先在“我的 › 插件管理”中安装并启用 MiMo 朗读插件');
    }
    if (enabled && !MimoStore.isConfigured()) {
      throw new Error('请先在 MiMo 朗读设置中配置并测试 API Key');
    }
    if (enabled) {
      try {
        CastVoiceStore.setEnabled(false);
      } catch (_) {}
    }
    MimoStore.setEnabled(enabled);
    return true;
  }

  static async clearMimoCache(): Promise<boolean> {
    if (!PluginMimoReadingBridge.isEnabled()) {
      throw new Error('请先在“我的 › 插件管理”中安装并启用 MiMo 朗读插件');
    }
    MimoReadingSession.clearCache();
    return true;
  }
}
