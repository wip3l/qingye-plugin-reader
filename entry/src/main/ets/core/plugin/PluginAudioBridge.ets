import { common } from '@kit.AbilityKit';
import { router } from '@kit.ArkUI';
import {
  PluginAmbientAudioState,
  PluginAmbientPlaySpec,
  PluginAudioLevelFrame,
  PluginAudioPlaySpec,
  PluginAudioPlayerState,
  PluginAudioResolveRequest,
  PluginAudioTrackResolved,
  PluginAudioTrackSourceUpdate,
  PluginEngineHost,
  PluginRegistry
} from '@legado/pluginengine';
import { PluginAmbientAudioService } from '../../utils/PluginAmbientAudioService';
import { PluginAudioResolveError, PluginAudioSession } from '../../utils/PluginAudioSession';
import { PluginHomeTabBridge } from './PluginHomeTabBridge';

const RESOLVE_CPU_MS: number = 4000;
const RESOLVE_WALL_MS: number = 30000;

export type PluginAudioUiContextGetter = () => common.UIAbilityContext | null;
export type PluginAudioPanelPoster = (pluginId: string, data: Object | null) => void;

interface PluginAmbientStateEvent {
  type: string;
  state: PluginAmbientAudioState;
}

interface PluginPlayerStateEvent {
  type: string;
  state: PluginAudioPlayerState;
}

interface PluginPlayerLevelEvent {
  type: string;
  frame: PluginAudioLevelFrame;
}

/**
 * 宿主音频能力桥接层：
 * - 统一安装 PluginAmbientAudioService 与 PluginAudioSession；
 * - 监听 PluginRegistry，在插件被停用或卸载时自动停止该插件持有的伴音/主音频；
 * - 将宿主播放状态推送至插件已打开的 HTML 面板；
 * - 处理原生播放面板点击“回插件”时重新打开对应轻应用或面板。
 */
export class PluginAudioBridge {
  private static unsubscribeRegistry: (() => void) | null = null;

  static install(
    getUiContext: PluginAudioUiContextGetter,
    postPanelMessage: PluginAudioPanelPoster
  ): void {
    PluginAmbientAudioService.get().install(
      getUiContext,
      (pluginId: string, state: PluginAmbientAudioState): void => {
        const evt: PluginAmbientStateEvent = { type: 'audio.ambient.state', state: state };
        postPanelMessage(pluginId, evt);
      }
    );

    PluginAudioSession.get().install(
      getUiContext,
      (pluginId: string, state: PluginAudioPlayerState): void => {
        const evt: PluginPlayerStateEvent = { type: 'audio.player.state', state: state };
        postPanelMessage(pluginId, evt);
      },
      async (pluginId: string, url: string, headers?: Record<string, string>): Promise<Uint8Array> => {
        return await PluginRegistry.getInstance().fetchPluginHttpBytes(pluginId, url, headers, 15000);
      },
      (pluginId: string, panel: string, tabId: string, title: string): void => {
        PluginAudioBridge.openSourcePluginPanel(pluginId, panel, tabId, title);
      },
      (pluginId: string, frame: PluginAudioLevelFrame): void => {
        const evt: PluginPlayerLevelEvent = { type: 'audio.player.level', frame: frame };
        postPanelMessage(pluginId, evt);
      },
      (pluginId: string, handler: string, request: PluginAudioResolveRequest): Promise<PluginAudioTrackSourceUpdate> =>
        PluginAudioBridge.resolveTrackSource(pluginId, handler, request)
    );

    if (!PluginAudioBridge.unsubscribeRegistry) {
      PluginAudioBridge.unsubscribeRegistry = PluginRegistry.getInstance().subscribe((): void => {
        PluginAudioBridge.cleanupInactiveOwners();
      });
    }
  }

  /**
   * 播到懒解析曲目时向插件后台脚本要地址。handler 可返回 { error: { code, message, skip? } } 说明原因：
   * code 原样放进播放状态的 errorCode，skip 为 false 时停在这一集不自动跳。
   */
  static async resolveTrackSource(pluginId: string, handler: string,
    request: PluginAudioResolveRequest): Promise<PluginAudioTrackSourceUpdate> {
    const registry = PluginRegistry.getInstance();
    const payload: Record<string, Object> = {};
    payload['trackId'] = request.trackId;
    payload['index'] = request.index;
    payload['title'] = request.title;
    payload['payload'] = request.payload as Record<string, Object>;
    payload['reason'] = request.reason;
    payload['positionMs'] = request.positionMs;
    // 自动下一集、锁屏切集也会走到这里，不算用户在操作插件。
    const res = await registry.invokePlugin<Object | null>(pluginId, handler, payload,
      { cpuTimeoutMs: RESOLVE_CPU_MS, wallTimeoutMs: RESOLVE_WALL_MS, interactive: false });
    const data = res.data;
    if (!data || typeof data !== 'object' || Array.isArray(data)) {
      throw new PluginAudioResolveError(typeof data === 'string' && data ? data : '插件没有返回播放地址');
    }
    const raw = data as Record<string, Object | null>;
    const failure = raw['error'];
    if (typeof failure === 'string' && failure) throw new PluginAudioResolveError(failure);
    if (failure && typeof failure === 'object') {
      const info = failure as Record<string, Object>;
      const code = typeof info['code'] === 'string' ? (info['code'] as string).slice(0, 64) : '';
      const message = typeof info['message'] === 'string' ? (info['message'] as string).slice(0, 200) : '';
      throw new PluginAudioResolveError(message || code || '插件没有返回播放地址', code, info['skip'] !== false);
    }
    return registry.resolvePluginAudioSource(pluginId, raw as Record<string, Object>, `${handler} 的返回值`);
  }

  static cleanupInactiveOwners(): void {
    const registry = PluginRegistry.getInstance();
    const ambient = PluginAmbientAudioService.get();
    const ambientOwner = ambient.getOwnerPluginId();
    if (ambientOwner) {
      const rec = registry.getPlugin(ambientOwner);
      if (!rec || !rec.enabled) {
        ambient.stopIfOwnedBy(ambientOwner).catch((): void => {});
      }
    }

    const player = PluginAudioSession.get();
    const playerOwner = player.getOwnerPluginId();
    if (playerOwner) {
      const rec = registry.getPlugin(playerOwner);
      if (!rec || !rec.enabled) {
        player.stopIfOwnedBy(playerOwner).catch((): void => {});
      }
    }
  }

  static openSourcePluginPanel(pluginId: string, panel: string, tabId: string, title: string): void {
    if (!pluginId) return;
    if (tabId) {
      const fullId = `plugin:${pluginId}:${tabId}`;
      if (PluginHomeTabBridge.getTab(fullId)) {
        router.pushUrl({ url: 'pages/PluginMiniAppPage', params: { tabFullId: fullId } }).catch((): void => {});
        return;
      }
    }
    const allTabs = PluginHomeTabBridge.listTabs();
    const matchedByPanel = panel
      ? allTabs.find((t): boolean => t.pluginId === pluginId && t.panelPath === panel)
      : undefined;
    if (matchedByPanel) {
      router.pushUrl({ url: 'pages/PluginMiniAppPage', params: { tabFullId: matchedByPanel.fullId } }).catch((): void => {});
      return;
    }
    const firstPluginTab = allTabs.find((t): boolean => t.pluginId === pluginId);
    if (!panel && firstPluginTab) {
      router.pushUrl({ url: 'pages/PluginMiniAppPage', params: { tabFullId: firstPluginTab.fullId } }).catch((): void => {});
      return;
    }
    if (panel) {
      router.pushUrl({
        url: 'pages/PluginMiniAppPage',
        params: {
          pluginId: pluginId,
          panelPath: panel,
          panelTitle: title || '插件音频'
        }
      }).catch((): void => {
        if (PluginEngineHost.isInstalled()) {
          PluginEngineHost.port().openPluginPanel({
            pluginId: pluginId,
            title: title || '插件音频',
            panelPath: panel
          }).catch((): void => {});
        }
      });
    }
  }

  // ---- Ambient delegates ----

  static ambientPlayTrack(pluginId: string, pluginName: string, spec: PluginAmbientPlaySpec): Promise<PluginAmbientAudioState> {
    return PluginAmbientAudioService.get().playTrack(pluginId, pluginName, spec);
  }

  static ambientSetVolume(pluginId: string, trackId: string, volume: number): Promise<PluginAmbientAudioState> {
    return PluginAmbientAudioService.get().setVolume(pluginId, trackId, volume);
  }

  static ambientSetMasterVolume(pluginId: string, volume: number): Promise<PluginAmbientAudioState> {
    return PluginAmbientAudioService.get().setMasterVolume(pluginId, volume);
  }

  static ambientPause(pluginId: string): Promise<PluginAmbientAudioState> {
    return PluginAmbientAudioService.get().pause(pluginId);
  }

  static ambientResume(pluginId: string): Promise<PluginAmbientAudioState> {
    return PluginAmbientAudioService.get().resume(pluginId);
  }

  static ambientStop(pluginId: string, trackId?: string): Promise<PluginAmbientAudioState> {
    return PluginAmbientAudioService.get().stop(pluginId, trackId);
  }

  static ambientSetFollowPrimary(pluginId: string, enabled: boolean): Promise<PluginAmbientAudioState> {
    return PluginAmbientAudioService.get().setFollowPrimary(pluginId, enabled);
  }

  static ambientSetTimer(pluginId: string, minutes: number): Promise<PluginAmbientAudioState> {
    return PluginAmbientAudioService.get().setTimer(pluginId, minutes);
  }

  static async ambientGetState(pluginId: string): Promise<PluginAmbientAudioState> {
    return PluginAmbientAudioService.get().getState(pluginId);
  }

  // ---- Primary player delegates ----

  static audioPlayerPlay(pluginId: string, spec: PluginAudioPlaySpec): Promise<PluginAudioPlayerState> {
    return PluginAudioSession.get().play(pluginId, spec);
  }

  static audioPlayerPause(pluginId: string): Promise<PluginAudioPlayerState> {
    return PluginAudioSession.get().pause(pluginId);
  }

  static audioPlayerResume(pluginId: string): Promise<PluginAudioPlayerState> {
    return PluginAudioSession.get().resume(pluginId);
  }

  static audioPlayerToggle(pluginId: string): Promise<PluginAudioPlayerState> {
    return PluginAudioSession.get().toggle(pluginId);
  }

  static audioPlayerStop(pluginId: string): Promise<PluginAudioPlayerState> {
    return PluginAudioSession.get().stop(pluginId);
  }

  static audioPlayerSeek(pluginId: string, positionMs: number): Promise<PluginAudioPlayerState> {
    return PluginAudioSession.get().seek(pluginId, positionMs);
  }

  static audioPlayerSeekBy(pluginId: string, deltaMs: number): Promise<PluginAudioPlayerState> {
    return PluginAudioSession.get().seekBy(pluginId, deltaMs);
  }

  static audioPlayerNext(pluginId: string): Promise<PluginAudioPlayerState> {
    return PluginAudioSession.get().next(pluginId);
  }

  static audioPlayerPrevious(pluginId: string): Promise<PluginAudioPlayerState> {
    return PluginAudioSession.get().previous(pluginId);
  }

  static audioPlayerJumpTo(pluginId: string, index: number, positionMs?: number): Promise<PluginAudioPlayerState> {
    return PluginAudioSession.get().jumpTo(pluginId, index, positionMs);
  }

  static audioPlayerSetQueue(
    pluginId: string,
    tracks: PluginAudioTrackResolved[],
    index?: number
  ): Promise<PluginAudioPlayerState> {
    return PluginAudioSession.get().setQueue(pluginId, tracks, index);
  }

  static audioPlayerSetSpeed(pluginId: string, speed: number): Promise<PluginAudioPlayerState> {
    return PluginAudioSession.get().setSpeed(pluginId, speed);
  }

  static audioPlayerSetTimer(pluginId: string, minutes: number,
    fadeOutSeconds: number = 0): Promise<PluginAudioPlayerState> {
    return PluginAudioSession.get().setTimer(pluginId, minutes, fadeOutSeconds);
  }

  static audioPlayerSetVolume(pluginId: string, volume: number): Promise<PluginAudioPlayerState> {
    return PluginAudioSession.get().setVolume(pluginId, volume);
  }

  static audioPlayerUpdateTrackSource(pluginId: string, index: number,
    update: PluginAudioTrackSourceUpdate): Promise<PluginAudioPlayerState> {
    return PluginAudioSession.get().updateTrackSource(pluginId, index, update);
  }

  static async audioPlayerGetState(pluginId: string): Promise<PluginAudioPlayerState> {
    return PluginAudioSession.get().getState(pluginId);
  }

  static async audioPlayerSetLevelSampling(pluginId: string, enabled: boolean, intervalMs: number): Promise<boolean> {
    return PluginAudioSession.get().setLevelSampling(pluginId, enabled, intervalMs);
  }

  static clearLevelSamplingForPlugin(pluginId: string): void {
    PluginAudioSession.get().clearLevelSamplingForPlugin(pluginId);
  }
}
