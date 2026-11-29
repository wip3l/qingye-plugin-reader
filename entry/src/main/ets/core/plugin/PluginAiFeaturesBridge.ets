import { Context } from '@kit.AbilityKit';
import { router } from '@kit.ArkUI';
import {
  ComicChineseConverter,
  ComicColorizer,
  ComicColorModels,
  ComicTextRecognizer,
  ReaderComicSuperResolution
} from '@legado/aiengine';
import {
  PluginAiColorRouteTarget,
  PluginAiColorSummary,
  PluginAiSubtitleRouteTarget,
  PluginAiSubtitleSummary,
  PluginAiSuperResRouteTarget,
  PluginAiSuperResSummary,
  PluginAiTranslateRouteTarget,
  PluginAiTranslateSummary,
  PluginEyeTurnRouteTarget,
  PluginEyeTurnSummary,
  PluginRegistry
} from '@legado/pluginengine';
import { ReaderPdfSettingsStore } from '../book/pdf/ReaderPdfSettingsStore';
import { ReaderComicSettingsStore } from '../reader/ReaderComicSettings';
import { ReaderSettingsStore } from '../../utils/ReaderSettingsStore';
import { TicketAlbumStore } from '../../utils/TicketAlbumStore';
import { AudioSubtitleService } from '../../utils/subtitle/AudioSubtitleService';
import { SubtitleModelStore } from '../../utils/subtitle/SubtitleModelStore';

export interface AiFeaturesPluginEffectiveState {
  aiSuperResManagerEnabled: boolean;
  aiColorManagerEnabled: boolean;
  aiTranslateManagerEnabled: boolean;
  aiSubtitleManagerEnabled: boolean;
  eyeTurnManagerEnabled: boolean;
}

/**
 * 端侧 AI 功能扩展状态桥接（插件驱动）。
 *
 * 将五项内置 AI 能力拆分为各自独立的官方功能插件，按需安装与启停，同时保留原有会员/试用策略：
 * - `contributes.aiSuperResManager`（`io.qingye.aisuperres`）：漫画 / PDF / 票根封面 AI 超分；
 * - `contributes.aiColorManager`（`io.qingye.aicolor`）：黑白漫画本地 AI 着色与模型下载；
 * - `contributes.aiTranslateManager`（`io.qingye.aitranslate`）：漫画文字识别与 AI 翻译（繁→简）；
 * - `contributes.aiSubtitleManager`（`io.qingye.aisubtitle`）：有声书本地 AI 字幕识别与模型管理；
 * - `contributes.eyeTurnManager`（`io.qingye.eyeturn`）：眼动翻页（beta）与新版识别模型。
 *
 * 停用或卸载任意插件后，仅隐藏对应入口并停止运行，已下载的本地模型、偏好设置与校准数据均完整保留。
 */
export class PluginAiFeaturesBridge {
  static readonly STORAGE_AI_SUPERRES_ENABLED: string = 'aiSuperResManagerEnabled';
  static readonly STORAGE_AI_COLOR_ENABLED: string = 'aiColorManagerEnabled';
  static readonly STORAGE_AI_TRANSLATE_ENABLED: string = 'aiTranslateManagerEnabled';
  static readonly STORAGE_AI_SUBTITLE_ENABLED: string = 'aiSubtitleManagerEnabled';
  static readonly STORAGE_EYE_TURN_ENABLED: string = 'eyeTurnManagerEnabled';

  private static unsubscribeRegistry: (() => void) | null = null;
  private static panelCloseCallbacks: Set<() => void> = new Set();

  static computeEffectiveStates(
    hasActiveAiSuperResManager: boolean,
    hasActiveAiColorManager: boolean,
    hasActiveAiTranslateManager: boolean,
    hasActiveAiSubtitleManager: boolean,
    hasActiveEyeTurnManager: boolean
  ): AiFeaturesPluginEffectiveState {
    return {
      aiSuperResManagerEnabled: hasActiveAiSuperResManager,
      aiColorManagerEnabled: hasActiveAiColorManager,
      aiTranslateManagerEnabled: hasActiveAiTranslateManager,
      aiSubtitleManagerEnabled: hasActiveAiSubtitleManager,
      eyeTurnManagerEnabled: hasActiveEyeTurnManager
    };
  }

  static initializeStorage(): void {
    const keys: string[] = [
      PluginAiFeaturesBridge.STORAGE_AI_SUPERRES_ENABLED,
      PluginAiFeaturesBridge.STORAGE_AI_COLOR_ENABLED,
      PluginAiFeaturesBridge.STORAGE_AI_TRANSLATE_ENABLED,
      PluginAiFeaturesBridge.STORAGE_AI_SUBTITLE_ENABLED,
      PluginAiFeaturesBridge.STORAGE_EYE_TURN_ENABLED
    ];
    for (const key of keys) {
      if (AppStorage.get<boolean>(key) === undefined) {
        AppStorage.setOrCreate(key, false);
      }
    }
  }

  static install(): void {
    if (PluginAiFeaturesBridge.unsubscribeRegistry) {
      return;
    }
    PluginAiFeaturesBridge.initializeStorage();
    PluginAiFeaturesBridge.unsubscribeRegistry = PluginRegistry.getInstance().subscribe(() => {
      PluginAiFeaturesBridge.syncFromPlugins();
    });
    PluginAiFeaturesBridge.syncFromPlugins();
  }

  static syncFromPlugins(): AiFeaturesPluginEffectiveState {
    const registry = PluginRegistry.getInstance();
    const prevColor = PluginAiFeaturesBridge.isColorEnabled();
    const prevSubtitle = PluginAiFeaturesBridge.isSubtitleEnabled();
    const state = PluginAiFeaturesBridge.computeEffectiveStates(
      registry.hasActiveAiSuperResManager(),
      registry.hasActiveAiColorManager(),
      registry.hasActiveAiTranslateManager(),
      registry.hasActiveAiSubtitleManager(),
      registry.hasActiveEyeTurnManager()
    );
    AppStorage.setOrCreate(PluginAiFeaturesBridge.STORAGE_AI_SUPERRES_ENABLED, state.aiSuperResManagerEnabled);
    AppStorage.setOrCreate(PluginAiFeaturesBridge.STORAGE_AI_COLOR_ENABLED, state.aiColorManagerEnabled);
    AppStorage.setOrCreate(PluginAiFeaturesBridge.STORAGE_AI_TRANSLATE_ENABLED, state.aiTranslateManagerEnabled);
    AppStorage.setOrCreate(PluginAiFeaturesBridge.STORAGE_AI_SUBTITLE_ENABLED, state.aiSubtitleManagerEnabled);
    AppStorage.setOrCreate(PluginAiFeaturesBridge.STORAGE_EYE_TURN_ENABLED, state.eyeTurnManagerEnabled);
    if (prevColor && !state.aiColorManagerEnabled) {
      try {
        ComicColorizer.releaseIdleWorker();
      } catch (_) {}
    }
    if (prevSubtitle && !state.aiSubtitleManagerEnabled) {
      try {
        AudioSubtitleService.get().onPluginDisabled();
      } catch (_) {}
    }
    return state;
  }

  static isSuperResEnabled(): boolean {
    return AppStorage.get<boolean>(PluginAiFeaturesBridge.STORAGE_AI_SUPERRES_ENABLED) === true;
  }

  static isColorEnabled(): boolean {
    return AppStorage.get<boolean>(PluginAiFeaturesBridge.STORAGE_AI_COLOR_ENABLED) === true;
  }

  static isTranslateEnabled(): boolean {
    return AppStorage.get<boolean>(PluginAiFeaturesBridge.STORAGE_AI_TRANSLATE_ENABLED) === true;
  }

  static isSubtitleEnabled(): boolean {
    return AppStorage.get<boolean>(PluginAiFeaturesBridge.STORAGE_AI_SUBTITLE_ENABLED) === true;
  }

  static isEyeTurnEnabled(): boolean {
    return AppStorage.get<boolean>(PluginAiFeaturesBridge.STORAGE_EYE_TURN_ENABLED) === true;
  }

  static hasAnyVisualAiEnabled(): boolean {
    return PluginAiFeaturesBridge.isSuperResEnabled() ||
      PluginAiFeaturesBridge.isColorEnabled() ||
      PluginAiFeaturesBridge.isTranslateEnabled();
  }

  static subscribePanelClose(fn: () => void): () => void {
    PluginAiFeaturesBridge.panelCloseCallbacks.add(fn);
    return () => {
      PluginAiFeaturesBridge.panelCloseCallbacks.delete(fn);
    };
  }

  private static requestClosePanels(): void {
    for (const fn of PluginAiFeaturesBridge.panelCloseCallbacks) {
      try {
        fn();
      } catch (_) {}
    }
  }

  static async getAiSuperResSummary(context: Context): Promise<PluginAiSuperResSummary> {
    let supported = false;
    let access = 'unsupported';
    let comicEnabled = false;
    let pdfEnabled = false;
    let ticketCoverEnabled = false;
    try {
      supported = ReaderComicSuperResolution.supported();
      access = ReaderComicSuperResolution.access();
    } catch (_) {}
    try {
      const comic = await ReaderComicSettingsStore.load(context);
      comicEnabled = comic.superResolution;
    } catch (_) {}
    try {
      const pdf = await ReaderPdfSettingsStore.load(context);
      pdfEnabled = pdf.superResolution;
    } catch (_) {}
    try {
      await TicketAlbumStore.load(context);
      ticketCoverEnabled = TicketAlbumStore.coverSuperResolution();
    } catch (_) {}
    return {
      supported,
      access,
      comicEnabled,
      pdfEnabled,
      ticketCoverEnabled
    };
  }

  static async openAiSuperResRoute(target: PluginAiSuperResRouteTarget): Promise<boolean> {
    if (!PluginAiFeaturesBridge.isSuperResEnabled()) {
      throw new Error('请先在“我的 › 插件管理”中安装并启用 AI 超分插件');
    }
    if (target === 'ComicSettings') {
      PluginAiFeaturesBridge.requestClosePanels();
      await router.pushUrl({ url: 'pages/ComicSettings' });
      return true;
    }
    if (target === 'PdfSettings') {
      PluginAiFeaturesBridge.requestClosePanels();
      await router.pushUrl({ url: 'pages/PdfSettings' });
      return true;
    }
    if (target === 'TicketAlbum') {
      PluginAiFeaturesBridge.requestClosePanels();
      await router.pushUrl({ url: 'pages/TicketAlbum' });
      return true;
    }
    return false;
  }

  static async getAiColorSummary(context: Context): Promise<PluginAiColorSummary> {
    let supported = false;
    let memberAllowed = false;
    let defaultEnabled = false;
    let modelMissingBytes = 0;
    try {
      supported = ComicColorizer.supported();
      memberAllowed = ComicColorizer.memberAllowed();
    } catch (_) {}
    try {
      const comic = await ReaderComicSettingsStore.load(context);
      defaultEnabled = comic.colorDefault;
    } catch (_) {}
    try {
      modelMissingBytes = ComicColorModels.missingBytes(context);
    } catch (_) {}
    return {
      supported,
      memberAllowed,
      defaultEnabled,
      modelInstalled: modelMissingBytes === 0,
      modelMissingBytes
    };
  }

  static async openAiColorRoute(target: PluginAiColorRouteTarget): Promise<boolean> {
    if (!PluginAiFeaturesBridge.isColorEnabled()) {
      throw new Error('请先在“我的 › 插件管理”中安装并启用 AI 着色插件');
    }
    if (target === 'ComicSettings') {
      PluginAiFeaturesBridge.requestClosePanels();
      await router.pushUrl({ url: 'pages/ComicSettings' });
      return true;
    }
    return false;
  }

  static async getAiTranslateSummary(context: Context): Promise<PluginAiTranslateSummary> {
    let supported = false;
    let access = 'unsupported';
    let comicDefaultEnabled = false;
    try {
      supported = ComicTextRecognizer.supported();
      access = ComicChineseConverter.access();
    } catch (_) {}
    try {
      const comic = await ReaderComicSettingsStore.load(context);
      comicDefaultEnabled = comic.textConvertDefault;
    } catch (_) {}
    return {
      supported,
      access,
      comicDefaultEnabled
    };
  }

  static async openAiTranslateRoute(target: PluginAiTranslateRouteTarget): Promise<boolean> {
    if (!PluginAiFeaturesBridge.isTranslateEnabled()) {
      throw new Error('请先在“我的 › 插件管理”中安装并启用 AI 翻译插件');
    }
    if (target === 'ComicSettings') {
      PluginAiFeaturesBridge.requestClosePanels();
      await router.pushUrl({ url: 'pages/ComicSettings' });
      return true;
    }
    return false;
  }

  static async getAiSubtitleSummary(): Promise<PluginAiSubtitleSummary> {
    let memberAllowed = false;
    let modelState: string = SubtitleModelStore.NONE;
    let modelInstalled = false;
    let prefetchNext = true;
    try {
      SubtitleModelStore.refresh();
      memberAllowed = AudioSubtitleService.memberAllowed();
      modelState = AppStorage.get<string>('subtitleModelState') || SubtitleModelStore.NONE;
      modelInstalled = SubtitleModelStore.installed();
      prefetchNext = AppStorage.get<boolean>('audioSubtitlePrefetchNext') !== false;
    } catch (_) {}
    return {
      memberAllowed,
      modelState,
      modelInstalled,
      prefetchNext
    };
  }

  static async openAiSubtitleRoute(target: PluginAiSubtitleRouteTarget): Promise<boolean> {
    if (!PluginAiFeaturesBridge.isSubtitleEnabled()) {
      throw new Error('请先在“我的 › 插件管理”中安装并启用 AI 字幕插件');
    }
    if (target === 'AudioBookSettings') {
      PluginAiFeaturesBridge.requestClosePanels();
      await router.pushUrl({ url: 'pages/AudioBookSettings' });
      return true;
    }
    return false;
  }

  static async getEyeTurnSummary(): Promise<PluginEyeTurnSummary> {
    const enabled = AppStorage.get<boolean>(ReaderSettingsStore.KEY_EYE_TURN_ENABLED) === true;
    const modelEnabled = AppStorage.get<boolean>(ReaderSettingsStore.KEY_EYE_TURN_MODEL_ENABLED) === true;
    const portraitKey = modelEnabled
      ? ReaderSettingsStore.KEY_EYE_TURN_MODEL_PORTRAIT_CALIBRATION
      : ReaderSettingsStore.KEY_EYE_TURN_PORTRAIT_CALIBRATION;
    const landscapeKey = modelEnabled
      ? ReaderSettingsStore.KEY_EYE_TURN_MODEL_LANDSCAPE_CALIBRATION
      : ReaderSettingsStore.KEY_EYE_TURN_LANDSCAPE_CALIBRATION;
    const portraitCalibrated = Boolean(AppStorage.get<string>(portraitKey));
    const landscapeCalibrated = Boolean(AppStorage.get<string>(landscapeKey));
    return {
      enabled,
      modelEnabled,
      portraitCalibrated,
      landscapeCalibrated
    };
  }

  static async openEyeTurnRoute(target: PluginEyeTurnRouteTarget): Promise<boolean> {
    if (!PluginAiFeaturesBridge.isEyeTurnEnabled()) {
      throw new Error('请先在“我的 › 插件管理”中安装并启用眼动翻页插件');
    }
    if (target === 'NovelSettings') {
      PluginAiFeaturesBridge.requestClosePanels();
      await router.pushUrl({ url: 'pages/Settings', params: { section: 'novel' } });
      return true;
    }
    return false;
  }
}
