import { Context } from '@kit.AbilityKit';
import fs from '@ohos.file.fs';
import {
  manifestWithDomains,
  PluginRegistry,
  PluginVideoPlaySpec,
  PluginVideoPlayerState,
  PluginVideoSubtitleResolved,
  PluginVideoTrackResolved,
  PluginVideoTrackSourceUpdate,
  validateAndParseVideoSource
} from '@legado/pluginengine';
import { PluginVideoSession } from '../../utils/PluginVideoSession';
import { PluginDomainGrants } from './PluginDomainGrants';

export type PluginVideoPanelPoster = (pluginId: string, data: Object | null) => void;

interface PluginVideoStateEvent {
  type: string;
  state: PluginVideoPlayerState;
}

/**
 * 宿主视频播放能力桥接层（video.playback）：
 * - 统一安装 PluginVideoSession 并向打开的插件面板推送 video.player.state；
 * - 监听 PluginRegistry，插件停用或卸载时立即关闭视频播放并释放 Surface；
 * - 处理 contributes.videoRefresh 回调与网络字幕安全缓存。
 */
export class PluginVideoBridge {
  private static unsubscribeRegistry: (() => void) | null = null;
  private static panelCloseCallbacks: Set<() => void> = new Set();
  private static appContext: Context | null = null;

  static install(context: Context, postPanelMessage: PluginVideoPanelPoster): void {
    PluginVideoBridge.appContext = context;
    PluginVideoSession.get().install(
      (pluginId: string, state: PluginVideoPlayerState): void => {
        const evt: PluginVideoStateEvent = { type: 'video.player.state', state: state };
        postPanelMessage(pluginId, evt);
      },
      async (
        pluginId: string,
        trackIndex: number,
        trackId: string,
        positionMs: number
      ): Promise<PluginVideoTrackSourceUpdate | null> => {
        return await PluginVideoBridge.tryRefreshTrackSource(pluginId, trackIndex, trackId, positionMs);
      },
      async (pluginId: string, sub: PluginVideoSubtitleResolved): Promise<string | null> => {
        return await PluginVideoBridge.prepareSubtitleFile(pluginId, sub);
      },
      (): void => {
        PluginVideoBridge.requestClosePanels();
      }
    );

    if (!PluginVideoBridge.unsubscribeRegistry) {
      PluginVideoBridge.unsubscribeRegistry = PluginRegistry.getInstance().subscribe((): void => {
        PluginVideoBridge.cleanupInactiveOwner();
      });
    }
  }

  static subscribePanelClose(fn: () => void): () => void {
    PluginVideoBridge.panelCloseCallbacks.add(fn);
    return (): void => {
      PluginVideoBridge.panelCloseCallbacks.delete(fn);
    };
  }

  private static requestClosePanels(): void {
    for (const fn of PluginVideoBridge.panelCloseCallbacks) {
      try {
        fn();
      } catch (_) {}
    }
  }

  static cleanupInactiveOwner(): void {
    const session = PluginVideoSession.get();
    const owner = session.getOwnerPluginId();
    if (!owner) return;
    const rec = PluginRegistry.getInstance().getPlugin(owner);
    if (!rec || !rec.enabled) {
      session.stopIfOwnedBy(owner).catch((): void => {});
    }
  }

  static async tryRefreshTrackSource(
    pluginId: string,
    trackIndex: number,
    trackId: string,
    positionMs: number
  ): Promise<PluginVideoTrackSourceUpdate | null> {
    const registry = PluginRegistry.getInstance();
    const rec = registry.getPlugin(pluginId);
    if (!rec || !rec.enabled) return null;
    const refresh = rec.manifest.contributes.videoRefresh;
    if (!refresh || !refresh.handler || rec.manifest.runtime === 'html' || rec.manifest.runtime === 'declarative') {
      return null;
    }
    try {
      const payload: Record<string, Object> = {};
      payload['trackId'] = trackId;
      payload['index'] = trackIndex;
      payload['positionMs'] = positionMs;
      const res = await registry.invokePlugin<Object | null>(
        pluginId,
        refresh.handler,
        payload,
        { cpuTimeoutMs: 4000, wallTimeoutMs: 15000 }
      );
      if (!res.data || typeof res.data !== 'object' || Array.isArray(res.data)) {
        return null;
      }
      const raw = res.data as Record<string, Object | null>;
      const source = validateAndParseVideoSource(
        manifestWithDomains(rec.manifest, PluginDomainGrants.list(pluginId)),
        raw as Record<string, Object>,
        rec.installDir,
        'videoRefresh'
      );
      const expRaw = Number(raw['expiresAt']);
      return {
        source: source,
        expiresAt: Number.isFinite(expRaw) && expRaw > 0 ? Math.floor(expRaw) : undefined
      };
    } catch (err) {
      console.warn('[PluginVideo] videoRefresh failed:', err instanceof Error ? err.message : String(err));
      return null;
    }
  }

  static async prepareSubtitleFile(pluginId: string, sub: PluginVideoSubtitleResolved): Promise<string | null> {
    if (sub.kind === 'file') {
      try {
        return fs.accessSync(sub.location) ? sub.location : null;
      } catch (_) {
        return null;
      }
    }
    const ctx = PluginVideoBridge.appContext;
    if (!ctx) return null;
    try {
      const bytes = await PluginRegistry.getInstance().fetchPluginHttpBytes(pluginId, sub.location, sub.headers, 15000);
      if (bytes.byteLength === 0 || bytes.byteLength > 4 * 1024 * 1024) return null;
      const cacheDir = `${ctx.cacheDir}/plugin_video_subs`;
      try {
        if (!fs.accessSync(cacheDir)) fs.mkdirSync(cacheDir, true);
      } catch (_) {
        try { fs.mkdirSync(cacheDir, true); } catch (_) {}
      }
      const ext = /\.vtt(?:[?#]|$)/i.test(sub.location) ? 'vtt' : 'srt';
      const localPath = `${cacheDir}/sub_${Date.now()}_${Math.floor(Math.random() * 10000)}.${ext}`;
      const fd = await fs.open(localPath, fs.OpenMode.CREATE | fs.OpenMode.TRUNC | fs.OpenMode.WRITE_ONLY);
      try {
        const ab: ArrayBuffer = (bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength)
          ? bytes.buffer as ArrayBuffer
          : bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
        await fs.write(fd.fd, ab);
      } finally {
        await fs.close(fd);
      }
      return localPath;
    } catch (err) {
      console.warn('[PluginVideo] download subtitle failed:', err instanceof Error ? err.message : String(err));
      return null;
    }
  }

  // ---- Delegates ----

  static play(pluginId: string, spec: PluginVideoPlaySpec): Promise<PluginVideoPlayerState> {
    return PluginVideoSession.get().play(pluginId, spec);
  }

  static pause(pluginId: string): Promise<PluginVideoPlayerState> {
    return PluginVideoSession.get().pause(pluginId);
  }

  static resume(pluginId: string): Promise<PluginVideoPlayerState> {
    return PluginVideoSession.get().resume(pluginId);
  }

  static toggle(pluginId: string): Promise<PluginVideoPlayerState> {
    return PluginVideoSession.get().toggle(pluginId);
  }

  static stop(pluginId: string): Promise<PluginVideoPlayerState> {
    return PluginVideoSession.get().stop(pluginId);
  }

  static seek(pluginId: string, positionMs: number): Promise<PluginVideoPlayerState> {
    return PluginVideoSession.get().seek(pluginId, positionMs);
  }

  static seekBy(pluginId: string, deltaMs: number): Promise<PluginVideoPlayerState> {
    return PluginVideoSession.get().seekBy(pluginId, deltaMs);
  }

  static next(pluginId: string): Promise<PluginVideoPlayerState> {
    return PluginVideoSession.get().next(pluginId);
  }

  static previous(pluginId: string): Promise<PluginVideoPlayerState> {
    return PluginVideoSession.get().previous(pluginId);
  }

  static jumpTo(pluginId: string, index: number, positionMs?: number): Promise<PluginVideoPlayerState> {
    return PluginVideoSession.get().jumpTo(pluginId, index, positionMs);
  }

  static setQueue(
    pluginId: string,
    tracks: PluginVideoTrackResolved[],
    index?: number
  ): Promise<PluginVideoPlayerState> {
    return PluginVideoSession.get().setQueue(pluginId, tracks, index);
  }

  static setSpeed(pluginId: string, speed: number): Promise<PluginVideoPlayerState> {
    return PluginVideoSession.get().setSpeed(pluginId, speed);
  }

  static setMuted(pluginId: string, muted: boolean): Promise<PluginVideoPlayerState> {
    return PluginVideoSession.get().setMuted(pluginId, muted);
  }

  static setSubtitles(pluginId: string, lang: string): Promise<PluginVideoPlayerState> {
    return PluginVideoSession.get().setSubtitles(pluginId, lang);
  }

  static updateTrackSource(
    pluginId: string,
    index: number,
    update: PluginVideoTrackSourceUpdate
  ): Promise<PluginVideoPlayerState> {
    return PluginVideoSession.get().updateTrackSource(pluginId, index, update);
  }

  static async getState(pluginId: string): Promise<PluginVideoPlayerState> {
    return PluginVideoSession.get().getState(pluginId);
  }
}
