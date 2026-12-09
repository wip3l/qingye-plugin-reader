import { router } from '@kit.ArkUI';
import {
  PluginAudioPlaySpec,
  PluginAudioTrackResolved,
  PluginVideoPlaySpec,
  PluginVideoPlayerState,
  PluginVideoSubtitleResolved,
  PluginVideoTrackResolved,
  PluginVideoTrackSourceUpdate,
  PluginVideoTrackSummary
} from '@legado/pluginengine';
import { PluginAudioSession } from './PluginAudioSession';

const PANEL_PUSH_STEP_MS: number = 1000;

export type PluginVideoStateChangeListener = (pluginId: string, state: PluginVideoPlayerState) => void;
export type PluginVideoRefreshCallback = (
  pluginId: string,
  trackIndex: number,
  trackId: string,
  positionMs: number
) => Promise<PluginVideoTrackSourceUpdate | null>;
export type PluginVideoSubtitleFetcher = (
  pluginId: string,
  sub: PluginVideoSubtitleResolved
) => Promise<string | null>;

/** VideoPlayer.ets 挂接在插件模式下的控制委托。 */
export interface PluginVideoHostDelegate {
  playTrackAt: (index: number, positionMs: number, reloadOnly: boolean) => void;
  pause: () => void;
  resume: () => void;
  toggle: () => void;
  seek: (positionMs: number) => void;
  setSpeed: (speed: number) => void;
  setMuted: (muted: boolean) => void;
  setSubtitleLang: (lang: string) => void;
  syncTrackTitles: (titles: string[]) => void;
  closePage: () => void;
}

/**
 * 进程级插件视频播放会话：
 * - 单一归属隔离（ownerPluginId），复用宿主原生 VideoPlayer.ets + VideoAvSession；
 * - 管理剧集队列、状态快照、约 1s 节流向面板推送进度及关键状态即时推送；
 * - 支持直链过期刷新回调（videoRefresh / updateTrackSource）与离开页面 keepAlive 转后台听音。
 */
export class PluginVideoSession {
  private static instance: PluginVideoSession | null = null;

  private stateListener: PluginVideoStateChangeListener | null = null;
  private refreshCallback: PluginVideoRefreshCallback | null = null;
  private subtitleFetcher: PluginVideoSubtitleFetcher | null = null;
  private beforeOpenPage: (() => void) | null = null;
  private host: PluginVideoHostDelegate | null = null;

  private active: boolean = false;
  private ownerPluginId: string = '';
  private ownerPluginName: string = '';
  private showTitle: string = '';
  private panelPath: string = '';
  private tabId: string = '';
  private tracks: PluginVideoTrackResolved[] = [];
  private currentIndex: number = 0;
  private autoNext: boolean = true;
  private loop: boolean = false;
  private speed: number = 1;
  private muted: boolean = false;
  private keepAlive: boolean = false;
  private presentation: 'fullscreen' | 'pip' | 'background_audio' = 'fullscreen';
  private playbackState: 'idle' | 'buffering' | 'playing' | 'paused' | 'ended' | 'error' = 'idle';
  private positionMs: number = 0;
  private durationMs: number = 0;
  private bufferedMs: number = 0;
  private subtitleLang: string = '';
  private expiring: boolean = false;
  private errorText: string = '';
  private errorCode: string = '';
  private lastPanelPushAt: number = 0;
  private openingPage: boolean = false;

  static get(): PluginVideoSession {
    if (!PluginVideoSession.instance) {
      PluginVideoSession.instance = new PluginVideoSession();
    }
    return PluginVideoSession.instance;
  }

  install(
    stateListener: PluginVideoStateChangeListener | null,
    refreshCallback: PluginVideoRefreshCallback | null,
    subtitleFetcher: PluginVideoSubtitleFetcher | null,
    beforeOpenPage: (() => void) | null
  ): void {
    this.stateListener = stateListener;
    this.refreshCallback = refreshCallback;
    this.subtitleFetcher = subtitleFetcher;
    this.beforeOpenPage = beforeOpenPage;
  }

  getOwnerPluginId(): string {
    return this.ownerPluginId;
  }

  isActive(): boolean {
    return this.active;
  }

  getShowTitle(): string {
    return this.showTitle || this.ownerPluginName || '插件视频';
  }

  getTracks(): PluginVideoTrackResolved[] {
    return this.tracks.slice();
  }

  getTrackAt(index: number): PluginVideoTrackResolved | null {
    if (index < 0 || index >= this.tracks.length) return null;
    return this.tracks[index];
  }

  getCurrentIndex(): number {
    return this.currentIndex;
  }

  getInitialPositionMs(): number {
    return this.positionMs;
  }

  getAutoNext(): boolean {
    return this.autoNext;
  }

  getLoop(): boolean {
    return this.loop;
  }

  getSpeed(): number {
    return this.speed;
  }

  isMuted(): boolean {
    return this.muted;
  }

  shouldKeepAlive(): boolean {
    return this.keepAlive;
  }

  getSubtitleLang(): string {
    return this.subtitleLang;
  }

  getState(requestingPluginId: string = ''): PluginVideoPlayerState {
    const cur = this.active ? this.getTrackAt(this.currentIndex) : null;
    const summary: PluginVideoTrackSummary | null = cur ? {
      id: cur.id,
      title: cur.title,
      artist: cur.artist,
      album: cur.album,
      durationMs: this.durationMs > 0 ? this.durationMs : cur.durationMs
    } : null;
    return {
      active: this.active,
      isOwner: this.active && Boolean(requestingPluginId) && this.ownerPluginId === requestingPluginId,
      ownerPluginId: this.ownerPluginId,
      ownerPluginName: this.ownerPluginName,
      state: this.active ? this.playbackState : 'idle',
      index: this.active ? this.currentIndex : -1,
      trackCount: this.active ? this.tracks.length : 0,
      currentTrack: summary,
      positionMs: this.active ? this.positionMs : 0,
      durationMs: this.active ? (this.durationMs > 0 ? this.durationMs : (cur ? cur.durationMs : 0)) : 0,
      bufferedMs: this.active ? this.bufferedMs : 0,
      speed: this.speed,
      muted: this.muted,
      presentation: this.presentation,
      subtitleLang: this.active ? this.subtitleLang : '',
      expiring: this.active ? this.expiring : false,
      error: this.errorText,
      errorCode: this.errorCode
    };
  }

  // ---- Host page lifecycle ----

  attachHost(delegate: PluginVideoHostDelegate): void {
    this.host = delegate;
    this.openingPage = false;
    this.presentation = 'fullscreen';
  }

  detachHost(delegate: PluginVideoHostDelegate, handedOffToBackgroundAudio: boolean): void {
    if (this.host !== delegate) return;
    this.host = null;
    this.openingPage = false;
    if (!this.active) return;
    if (handedOffToBackgroundAudio) {
      this.presentation = 'background_audio';
      this.notifyPluginState(true);
      return;
    }
    this.resetAndNotifyInactive();
  }

  async handOffToBackgroundAudio(): Promise<boolean> {
    if (!this.active || !this.keepAlive || !this.ownerPluginId) return false;
    const cur = this.getTrackAt(this.currentIndex);
    if (!cur) return false;
    const audioTracks: PluginAudioTrackResolved[] = this.tracks.map((t: PluginVideoTrackResolved): PluginAudioTrackResolved => {
      return {
        id: t.id,
        title: t.title,
        artist: t.artist,
        album: t.album || this.showTitle,
        description: t.description,
        durationMs: t.durationMs,
        source: t.source,
        cover: t.cover
      };
    });
    const playSpec: PluginAudioPlaySpec = {
      pluginName: this.ownerPluginName,
      tracks: audioTracks,
      index: this.currentIndex,
      positionMs: this.positionMs,
      speed: this.speed,
      autoNext: this.autoNext,
      showTitle: this.showTitle,
      panel: this.panelPath,
      tabId: this.tabId
    };
    try {
      await PluginAudioSession.get().play(this.ownerPluginId, playSpec);
      return true;
    } catch (_) {
      return false;
    }
  }

  reportTrackChanged(index: number, durationMs: number): void {
    if (!this.active) return;
    this.currentIndex = Math.max(0, Math.min(this.tracks.length - 1, index));
    this.durationMs = Math.max(0, durationMs);
    this.positionMs = 0;
    this.bufferedMs = 0;
    this.expiring = false;
    this.errorText = '';
    this.errorCode = '';
    this.notifyPluginState(true);
  }

  reportState(state: 'idle' | 'buffering' | 'playing' | 'paused' | 'ended' | 'error'): void {
    if (!this.active) return;
    this.playbackState = state;
    if (state === 'playing') {
      this.errorText = '';
      this.errorCode = '';
    }
    this.notifyPluginState(true);
  }

  reportPosition(positionMs: number, durationMs: number): void {
    if (!this.active) return;
    this.positionMs = Math.max(0, Math.floor(positionMs));
    if (durationMs > 0) this.durationMs = Math.floor(durationMs);
    const now = Date.now();
    if (now - this.lastPanelPushAt >= PANEL_PUSH_STEP_MS) {
      this.lastPanelPushAt = now;
      this.notifyPluginState(false);
    }
  }

  reportBuffered(bufferedMs: number): void {
    if (!this.active) return;
    this.bufferedMs = Math.max(0, Math.floor(bufferedMs));
  }

  reportError(errorCode: string, message: string): void {
    if (!this.active) return;
    this.playbackState = 'error';
    this.errorCode = errorCode || 'playback_error';
    this.errorText = message || '视频播放失败';
    this.notifyPluginState(true);
  }

  reportExpiring(flag: boolean): void {
    if (!this.active || this.expiring === flag) return;
    this.expiring = flag;
    this.notifyPluginState(true);
  }

  reportSubtitleLang(lang: string): void {
    if (!this.active) return;
    this.subtitleLang = lang || '';
    this.notifyPluginState(true);
  }

  async requestSourceRefresh(trackIndex: number, positionMs: number): Promise<PluginVideoTrackResolved | null> {
    if (!this.active || !this.ownerPluginId || !this.refreshCallback) return null;
    const track = this.getTrackAt(trackIndex);
    if (!track) return null;
    try {
      const updated = await this.refreshCallback(this.ownerPluginId, trackIndex, track.id, positionMs);
      if (!updated || !this.active) return null;
      const nextTrack = this.cloneTrackWithUpdate(track, updated);
      this.tracks[trackIndex] = nextTrack;
      this.expiring = false;
      this.errorCode = '';
      this.errorText = '';
      this.notifyPluginState(true);
      return nextTrack;
    } catch (_) {
      this.errorCode = 'refresh_failed';
      this.notifyPluginState(true);
      return null;
    }
  }

  async resolveSubtitlePath(sub: PluginVideoSubtitleResolved): Promise<string | null> {
    if (!this.active || !this.ownerPluginId || !this.subtitleFetcher) return null;
    return await this.subtitleFetcher(this.ownerPluginId, sub);
  }

  // ---- Plugin RPC API ----

  async play(pluginId: string, spec: PluginVideoPlaySpec): Promise<PluginVideoPlayerState> {
    if (!pluginId) throw new Error('缺少插件标识');
    if (spec.tracks.length === 0) throw new Error('视频播放列表为空');

    const prevOwner = this.ownerPluginId;
    const prevHost = this.host;
    if (this.active && prevOwner && prevOwner !== pluginId) {
      this.notifyOwnerSnapshot(prevOwner, false);
    }

    this.ownerPluginId = pluginId;
    this.ownerPluginName = spec.pluginName || pluginId;
    this.showTitle = spec.showTitle || spec.pluginName || '插件视频';
    this.panelPath = spec.panel || '';
    this.tabId = spec.tabId || '';
    this.tracks = spec.tracks.slice();
    this.currentIndex = Math.max(0, Math.min(this.tracks.length - 1, spec.index));
    this.autoNext = spec.autoNext;
    this.loop = spec.loop;
    this.speed = spec.speed;
    this.muted = spec.startMuted;
    this.keepAlive = spec.keepAlive;
    this.presentation = 'fullscreen';
    this.positionMs = Math.max(0, spec.positionMs || 0);
    this.durationMs = this.getTrackAt(this.currentIndex)?.durationMs || 0;
    this.bufferedMs = 0;
    const firstSubs = this.getTrackAt(this.currentIndex)?.subtitles || [];
    this.subtitleLang = firstSubs.length > 0 ? firstSubs[0].lang : '';
    this.expiring = false;
    this.errorText = '';
    this.errorCode = '';
    this.playbackState = 'buffering';
    this.active = true;

    if (prevHost) {
      prevHost.syncTrackTitles(this.tracks.map((t: PluginVideoTrackResolved): string => t.title));
      prevHost.setSpeed(this.speed);
      prevHost.setMuted(this.muted);
      prevHost.playTrackAt(this.currentIndex, this.positionMs, false);
    } else if (!this.openingPage) {
      this.openingPage = true;
      if (this.beforeOpenPage) {
        try { this.beforeOpenPage(); } catch (_) {}
      }
      router.pushUrl({
        url: 'pages/VideoPlayer',
        params: { pluginMode: 'true' }
      }).catch((err: Object): void => {
        this.openingPage = false;
        this.reportError('open_failed', err instanceof Error ? err.message : '打开视频播放页失败');
      });
    }

    this.notifyPluginState(true);
    return this.getState(pluginId);
  }

  async pause(pluginId: string): Promise<PluginVideoPlayerState> {
    if (!this.isOwnedBy(pluginId)) return this.getState(pluginId);
    if (this.host) this.host.pause();
    this.playbackState = 'paused';
    this.notifyPluginState(true);
    return this.getState(pluginId);
  }

  async resume(pluginId: string): Promise<PluginVideoPlayerState> {
    if (!this.isOwnedBy(pluginId)) return this.getState(pluginId);
    if (this.host) this.host.resume();
    this.notifyPluginState(true);
    return this.getState(pluginId);
  }

  async toggle(pluginId: string): Promise<PluginVideoPlayerState> {
    if (!this.isOwnedBy(pluginId)) return this.getState(pluginId);
    if (this.host) this.host.toggle();
    this.notifyPluginState(true);
    return this.getState(pluginId);
  }

  async stop(pluginId: string): Promise<PluginVideoPlayerState> {
    if (!this.isOwnedBy(pluginId)) return this.getState(pluginId);
    await this.stopInternal();
    return this.getState(pluginId);
  }

  async seek(pluginId: string, positionMs: number): Promise<PluginVideoPlayerState> {
    if (!this.isOwnedBy(pluginId)) return this.getState(pluginId);
    const target = Math.max(0, Math.floor(positionMs));
    this.positionMs = target;
    if (this.host) this.host.seek(target);
    this.notifyPluginState(true);
    return this.getState(pluginId);
  }

  async seekBy(pluginId: string, deltaMs: number): Promise<PluginVideoPlayerState> {
    if (!this.isOwnedBy(pluginId)) return this.getState(pluginId);
    return await this.seek(pluginId, Math.max(0, this.positionMs + Math.floor(deltaMs)));
  }

  async next(pluginId: string): Promise<PluginVideoPlayerState> {
    if (!this.isOwnedBy(pluginId)) return this.getState(pluginId);
    if (this.currentIndex + 1 < this.tracks.length) {
      return await this.jumpTo(pluginId, this.currentIndex + 1, 0);
    }
    return this.getState(pluginId);
  }

  async previous(pluginId: string): Promise<PluginVideoPlayerState> {
    if (!this.isOwnedBy(pluginId)) return this.getState(pluginId);
    if (this.currentIndex - 1 >= 0) {
      return await this.jumpTo(pluginId, this.currentIndex - 1, 0);
    }
    return this.getState(pluginId);
  }

  async jumpTo(pluginId: string, index: number, positionMs?: number): Promise<PluginVideoPlayerState> {
    if (!this.isOwnedBy(pluginId)) return this.getState(pluginId);
    if (index < 0 || index >= this.tracks.length) return this.getState(pluginId);
    this.currentIndex = index;
    this.positionMs = positionMs !== undefined ? Math.max(0, Math.floor(positionMs)) : 0;
    this.expiring = false;
    this.errorText = '';
    this.errorCode = '';
    if (this.host) this.host.playTrackAt(this.currentIndex, this.positionMs, false);
    this.notifyPluginState(true);
    return this.getState(pluginId);
  }

  async setQueue(pluginId: string, tracks: PluginVideoTrackResolved[], index?: number): Promise<PluginVideoPlayerState> {
    if (!this.isOwnedBy(pluginId) || tracks.length === 0) return this.getState(pluginId);
    const prevTrackId = this.getTrackAt(this.currentIndex)?.id || '';
    this.tracks = tracks.slice();
    if (index !== undefined) {
      this.currentIndex = Math.max(0, Math.min(this.tracks.length - 1, index));
    } else if (prevTrackId) {
      const found = this.tracks.findIndex((t: PluginVideoTrackResolved): boolean => t.id === prevTrackId);
      this.currentIndex = found >= 0 ? found : Math.min(this.currentIndex, this.tracks.length - 1);
    } else {
      this.currentIndex = Math.min(this.currentIndex, this.tracks.length - 1);
    }
    if (this.host) {
      this.host.syncTrackTitles(this.tracks.map((t: PluginVideoTrackResolved): string => t.title));
    }
    this.notifyPluginState(true);
    return this.getState(pluginId);
  }

  async setSpeed(pluginId: string, speed: number): Promise<PluginVideoPlayerState> {
    if (!this.isOwnedBy(pluginId)) return this.getState(pluginId);
    this.speed = Math.max(0.75, Math.min(3.0, speed || 1));
    if (this.host) this.host.setSpeed(this.speed);
    this.notifyPluginState(true);
    return this.getState(pluginId);
  }

  async setMuted(pluginId: string, muted: boolean): Promise<PluginVideoPlayerState> {
    if (!this.isOwnedBy(pluginId)) return this.getState(pluginId);
    this.muted = muted;
    if (this.host) this.host.setMuted(muted);
    this.notifyPluginState(true);
    return this.getState(pluginId);
  }

  async setSubtitles(pluginId: string, lang: string): Promise<PluginVideoPlayerState> {
    if (!this.isOwnedBy(pluginId)) return this.getState(pluginId);
    this.subtitleLang = (lang || '').trim();
    if (this.host) this.host.setSubtitleLang(this.subtitleLang);
    this.notifyPluginState(true);
    return this.getState(pluginId);
  }

  async updateTrackSource(
    pluginId: string,
    index: number,
    update: PluginVideoTrackSourceUpdate
  ): Promise<PluginVideoPlayerState> {
    if (!this.isOwnedBy(pluginId) || index < 0 || index >= this.tracks.length) {
      return this.getState(pluginId);
    }
    this.tracks[index] = this.cloneTrackWithUpdate(this.tracks[index], update);
    if (index === this.currentIndex) {
      this.expiring = false;
      this.errorText = '';
      this.errorCode = '';
      if (this.host) {
        this.host.playTrackAt(this.currentIndex, this.positionMs, true);
      }
    }
    this.notifyPluginState(true);
    return this.getState(pluginId);
  }

  async stopIfOwnedBy(pluginId: string): Promise<void> {
    if (!this.active || !pluginId || this.ownerPluginId !== pluginId) return;
    await this.stopInternal();
  }

  private async stopInternal(): Promise<void> {
    const host = this.host;
    this.host = null;
    this.resetAndNotifyInactive();
    if (host) {
      host.closePage();
    }
  }

  private resetAndNotifyInactive(): void {
    const prevOwner = this.ownerPluginId;
    this.active = false;
    this.openingPage = false;
    this.playbackState = 'idle';
    this.tracks = [];
    this.currentIndex = 0;
    this.positionMs = 0;
    this.durationMs = 0;
    this.bufferedMs = 0;
    this.subtitleLang = '';
    this.expiring = false;
    this.errorText = '';
    this.errorCode = '';
    this.ownerPluginId = '';
    this.ownerPluginName = '';
    this.showTitle = '';
    this.panelPath = '';
    this.tabId = '';
    if (prevOwner) {
      this.notifyOwnerSnapshot(prevOwner, true);
    }
  }

  private isOwnedBy(pluginId: string): boolean {
    return this.active && Boolean(pluginId) && this.ownerPluginId === pluginId;
  }

  private notifyPluginState(force: boolean): void {
    if (!this.ownerPluginId) return;
    this.notifyOwnerSnapshot(this.ownerPluginId, force);
  }

  private notifyOwnerSnapshot(pluginId: string, force: boolean): void {
    if (!this.stateListener || !pluginId) return;
    if (force) this.lastPanelPushAt = Date.now();
    try {
      this.stateListener(pluginId, this.getState(pluginId));
    } catch (_) {}
  }

  private cloneTrackWithUpdate(
    track: PluginVideoTrackResolved,
    update: PluginVideoTrackSourceUpdate
  ): PluginVideoTrackResolved {
    return {
      id: track.id,
      title: track.title,
      artist: track.artist,
      album: track.album,
      description: track.description,
      durationMs: track.durationMs,
      source: update.source,
      cover: track.cover,
      drm: track.drm,
      expiresAt: update.expiresAt !== undefined ? update.expiresAt : track.expiresAt,
      subtitles: track.subtitles
    };
  }
}
