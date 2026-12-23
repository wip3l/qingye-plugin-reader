import { common, WantAgent } from '@kit.AbilityKit';
import { fileIo } from '@kit.CoreFileKit';
import { image } from '@kit.ImageKit';
import {
  PluginAudioCoverSpec,
  PluginAudioLevelFrame,
  PluginAudioPlaySpec,
  PluginAudioPlayerState,
  PluginAudioResolveReason,
  PluginAudioResolveRequest,
  PluginAudioTrackResolved,
  PluginAudioTrackSourceUpdate,
  PluginAudioTrackSummary
} from '@legado/pluginengine';
import { avSession } from '../platform/MediaSession';
import { createLaunchAgent } from '../platform/LaunchAgent';
import { BackgroundPermit } from './BackgroundPermit';
import { PlaybackSpeed } from './PlaybackSpeed';
import { ReaderTtsFloatingSession } from './ReaderTtsFloatingSession';
import { RemoteAudioPlayback, RemoteAudioPlaybackListener } from './RemoteAudioPlayback';

const OWNER_ID: string = 'plugin_audio';
const PERMIT_OWNER: string = 'plugin-audio';
const LAUNCH_REQUEST_CODE: number = 1103;
const AV_POSITION_STEP_MS: number = 5000;
const PANEL_PUSH_STEP_MS: number = 1000;
const KEEP_ALIVE_MS: number = 30000;
const SEEK_STEP_MS: number = 15000;
// 一集还没出声就加载失败（文件缺失、损坏、地址打不开）时自动跳到相邻一集。网络地址连续失败多半是断网，
// 跳几集就停，免得把整个队列一口气刷成失败；本地文件失败与网络无关，不计数。
const MAX_URL_FAILURE_SKIPS: number = 3;

export type PluginAudioStateChangeListener = (pluginId: string, state: PluginAudioPlayerState) => void;
export type PluginAudioLevelListener = (pluginId: string, frame: PluginAudioLevelFrame) => void;
export type PluginAudioContextProvider = () => common.UIAbilityContext | null;
export type PluginAudioCoverFetcher = (
  pluginId: string,
  url: string,
  headers?: Record<string, string>
) => Promise<Uint8Array>;
/** 向插件要一条曲目的地址；插件返回错误时抛出带 code 的错误。 */
export type PluginAudioSourceResolver = (
  pluginId: string,
  handler: string,
  request: PluginAudioResolveRequest
) => Promise<PluginAudioTrackSourceUpdate>;

export class PluginAudioResolveError extends Error {
  code: string = '';
  /** false：停在这一集，不自动跳。登录失效、额度用完这类跳下一集也没用的错误由插件这样声明。 */
  skip: boolean = true;

  constructor(message: string, code: string = '', skip: boolean = true) {
    super(message);
    this.code = code;
    this.skip = skip;
  }
}

export type PluginAudioPanelOpener = (pluginId: string, panel: string, tabId: string, title: string) => void;

/**
 * 插件托管主音频/播客播放会话：
 * - 借用进程级 RemoteAudioPlayback（自动享有打断恢复、耳机拔出暂停、倍速、音量增益与本地/网络流支持）；
 * - 接入 ReaderTtsFloatingSession（mode='plugin_audio'），自动出现在首页悬浮条与原生播放面板中；
 * - 持有系统 AVSession 与 BackgroundPermit（audioPlayback），插件面板关闭或锁屏后持续后台播放；
 * - 遵循单 Ability 唯一 AVSession：起播前通过 ReaderTtsFloatingSession.stopOther() 停止听书/朗读/听视频并让伴音让出兜底会话。
 *
 * 必须放在 utils 模块里：pages 下的静态字段每次开页都是新的。
 */
export class PluginAudioSession implements RemoteAudioPlaybackListener {
  private static instance: PluginAudioSession | null = null;

  private readonly playback: RemoteAudioPlayback = RemoteAudioPlayback.get();
  private contextProvider: PluginAudioContextProvider | null = null;
  private stateListener: PluginAudioStateChangeListener | null = null;
  private levelListener: PluginAudioLevelListener | null = null;
  private coverFetcher: PluginAudioCoverFetcher | null = null;
  private panelOpener: PluginAudioPanelOpener | null = null;
  private sourceResolver: PluginAudioSourceResolver | null = null;
  private currentLevel: number = 0;
  private levelSamplingPluginId: string = '';
  private levelSamplingIntervalMs: number = 100;
  private lastLevelPushAt: number = 0;
  private levelWindowSamples: number[] = [];

  private active: boolean = false;
  private ownerPluginId: string = '';
  private ownerPluginName: string = '';
  private showTitle: string = '';
  private panelPath: string = '';
  private tabId: string = '';
  private tracks: PluginAudioTrackResolved[] = [];
  private currentIndex: number = 0;
  private autoNext: boolean = true;
  private speed: number = 1;
  private positionMs: number = 0;
  private durationMs: number = 0;
  private errorText: string = '';
  private errorCode: string = '';
  /** 正在向插件要当前这一集的地址。 */
  private resolving: boolean = false;
  /** 当前这一集还没交给播放器（在要地址，或要地址时被暂停）：播放器里仍是上一集，不能直接续播。 */
  private pendingStart: boolean = false;
  private volume: number = 1;
  private timerFadeSeconds: number = 0;
  private statusText: string = '';
  private timerMinutes: number = 0;
  private timerTickId: number = -1;
  private keepAliveId: number = -1;
  private lastAvPositionAt: number = 0;
  private lastPanelPushAt: number = 0;
  private playSerial: number = 0;
  private urlFailureSkips: number = 0;
  private coverSerial: number = 0;
  private coverUri: string = '';
  private coverPixelMap: image.PixelMap | null = null;
  private coverCacheKey: string = '';

  private session: avSession.AVSession | null = null;
  private sessionStarting: boolean = false;
  private launchAgent: WantAgent | null = null;
  private backgroundQueue: Promise<void> = Promise.resolve();

  static get(): PluginAudioSession {
    if (!PluginAudioSession.instance) {
      PluginAudioSession.instance = new PluginAudioSession();
    }
    return PluginAudioSession.instance;
  }

  static resetForTests(): void {
    PluginAudioSession.instance = null;
  }

  install(
    contextProvider: PluginAudioContextProvider,
    stateListener: PluginAudioStateChangeListener | null = null,
    coverFetcher: PluginAudioCoverFetcher | null = null,
    panelOpener: PluginAudioPanelOpener | null = null,
    levelListener: PluginAudioLevelListener | null = null,
    sourceResolver: PluginAudioSourceResolver | null = null
  ): void {
    this.sourceResolver = sourceResolver;
    this.contextProvider = contextProvider;
    this.stateListener = stateListener;
    this.coverFetcher = coverFetcher;
    this.panelOpener = panelOpener;
    this.levelListener = levelListener;
  }

  setLevelSampling(pluginId: string, enabled: boolean, intervalMs: number): boolean {
    if (!pluginId) return false;
    if (enabled) {
      this.levelSamplingPluginId = pluginId;
      this.levelSamplingIntervalMs = Math.max(60, Math.min(1000, Math.round(intervalMs || 100)));
      this.lastLevelPushAt = 0;
      this.levelWindowSamples = [];
      if (this.active && this.ownerPluginId === pluginId) {
        this.playback.setAmplitudeListenerEnabled(true);
      }
      return true;
    }
    if (this.levelSamplingPluginId === pluginId) {
      this.levelSamplingPluginId = '';
      this.levelWindowSamples = [];
    }
    return true;
  }

  clearLevelSamplingForPlugin(pluginId: string): void {
    if (!pluginId) return;
    if (this.levelSamplingPluginId === pluginId) {
      this.levelSamplingPluginId = '';
      this.levelWindowSamples = [];
    }
  }

  getOwnerPluginId(): string {
    return this.ownerPluginId;
  }

  getState(requestingPluginId: string = ''): PluginAudioPlayerState {
    const cur = this.active && this.currentIndex >= 0 && this.currentIndex < this.tracks.length
      ? this.tracks[this.currentIndex]
      : null;
    const summary: PluginAudioTrackSummary | null = cur ? {
      id: cur.id,
      title: cur.title,
      artist: cur.artist,
      album: cur.album,
      description: cur.description,
      durationMs: this.durationMs > 0 ? this.durationMs : cur.durationMs
    } : null;

    return {
      active: this.active,
      isOwner: this.active && Boolean(requestingPluginId) && this.ownerPluginId === requestingPluginId,
      ownerPluginId: this.ownerPluginId,
      ownerPluginName: this.ownerPluginName,
      state: this.publicPlaybackState(),
      index: this.active ? this.currentIndex : -1,
      trackCount: this.active ? this.tracks.length : 0,
      currentTrack: summary,
      positionMs: this.active ? this.positionMs : 0,
      durationMs: this.active ? (this.durationMs > 0 ? this.durationMs : (cur ? cur.durationMs : 0)) : 0,
      speed: this.speed,
      autoNext: this.autoNext,
      volume: this.volume,
      timerMinutes: this.active ? this.timerMinutes : 0,
      timerRemainingSeconds: this.active ? this.playback.sleepRemainingSeconds() : 0,
      timerFadeOutSeconds: this.active && this.timerMinutes > 0 ? this.timerFadeSeconds : 0,
      level: this.active && this.publicPlaybackState() === 'playing' ? this.currentLevel : 0,
      error: this.errorText,
      errorCode: this.errorCode
    };
  }

  async play(pluginId: string, spec: PluginAudioPlaySpec): Promise<PluginAudioPlayerState> {
    if (!pluginId) throw new Error('缺少插件标识');
    if (spec.tracks.length === 0) throw new Error('播放列表为空');

    const prevOwner = this.ownerPluginId;
    if (this.active && prevOwner !== pluginId) {
      await this.stopInternal();
    }
    await ReaderTtsFloatingSession.stopOther(OWNER_ID);

    this.ownerPluginId = pluginId;
    this.ownerPluginName = spec.pluginName || pluginId;
    this.showTitle = spec.showTitle || spec.pluginName || '插件音频';
    this.panelPath = spec.panel || '';
    this.tabId = spec.tabId || '';
    if (prevOwner !== pluginId || !this.active) {
      this.volume = 1;
      this.timerFadeSeconds = 0;
    }
    this.pendingStart = false;
    this.tracks = spec.tracks.slice();
    this.currentIndex = Math.max(0, Math.min(this.tracks.length - 1, spec.index));
    this.autoNext = spec.autoNext;
    this.speed = PlaybackSpeed.normalize(spec.speed);
    this.positionMs = Math.max(0, spec.positionMs || 0);
    this.durationMs = this.currentTrack()?.durationMs || 0;
    this.errorText = '';
    this.errorCode = '';
    this.statusText = '正在缓冲…';
    this.urlFailureSkips = 0;
    this.active = true;
    this.currentLevel = 0;
    this.levelWindowSamples = [];

    this.playback.claim(this, false);
    this.playback.setAmplitudeListenerEnabled(true);
    this.publishSession();
    this.startKeepAlive();
    this.enqueueBackground((): Promise<void> => this.ensureBackground());
    this.loadCurrentTrackCover();
    await this.startCurrentTrack(this.positionMs, 1);
    this.notifyPluginState(true);
    return this.getState(pluginId);
  }

  async pause(pluginId: string): Promise<PluginAudioPlayerState> {
    if (!this.isOwnedBy(pluginId)) return this.getState(pluginId);
    await this.pauseCurrent();
    this.notifyPluginState(true);
    return this.getState(pluginId);
  }

  async resume(pluginId: string): Promise<PluginAudioPlayerState> {
    if (!this.isOwnedBy(pluginId)) return this.getState(pluginId);
    await this.resumeCurrent();
    this.notifyPluginState(true);
    return this.getState(pluginId);
  }

  async toggle(pluginId: string): Promise<PluginAudioPlayerState> {
    if (!this.isOwnedBy(pluginId)) return this.getState(pluginId);
    await this.toggleInternal();
    this.notifyPluginState(true);
    return this.getState(pluginId);
  }

  async stop(pluginId: string): Promise<PluginAudioPlayerState> {
    if (!this.isOwnedBy(pluginId)) return this.getState(pluginId);
    await this.stopInternal();
    return this.getState(pluginId);
  }

  async seek(pluginId: string, positionMs: number): Promise<PluginAudioPlayerState> {
    if (!this.isOwnedBy(pluginId)) return this.getState(pluginId);
    this.seekTo(positionMs);
    this.notifyPluginState(true);
    return this.getState(pluginId);
  }

  async seekBy(pluginId: string, deltaMs: number): Promise<PluginAudioPlayerState> {
    if (!this.isOwnedBy(pluginId)) return this.getState(pluginId);
    this.seekByInternal(deltaMs);
    this.notifyPluginState(true);
    return this.getState(pluginId);
  }

  async next(pluginId: string): Promise<PluginAudioPlayerState> {
    if (!this.isOwnedBy(pluginId)) return this.getState(pluginId);
    await this.playTrackAt(this.currentIndex + 1, 0, 1, false, 'next');
    return this.getState(pluginId);
  }

  async previous(pluginId: string): Promise<PluginAudioPlayerState> {
    if (!this.isOwnedBy(pluginId)) return this.getState(pluginId);
    await this.playTrackAt(this.currentIndex - 1, 0, -1, false, 'previous');
    return this.getState(pluginId);
  }

  async jumpTo(pluginId: string, index: number, positionMs?: number): Promise<PluginAudioPlayerState> {
    if (!this.isOwnedBy(pluginId)) return this.getState(pluginId);
    await this.playTrackAt(index, positionMs !== undefined ? Math.max(0, positionMs) : 0);
    return this.getState(pluginId);
  }

  async setQueue(pluginId: string, tracks: PluginAudioTrackResolved[], index?: number): Promise<PluginAudioPlayerState> {
    if (!this.isOwnedBy(pluginId) || tracks.length === 0) return this.getState(pluginId);
    const previous = this.currentTrack();
    const prevTrackId = previous?.id || '';
    this.tracks = tracks.slice();
    if (index !== undefined) {
      this.currentIndex = Math.max(0, Math.min(this.tracks.length - 1, index));
    } else if (prevTrackId) {
      const found = this.tracks.findIndex((t: PluginAudioTrackResolved): boolean => t.id === prevTrackId);
      this.currentIndex = found >= 0 ? found : Math.min(this.currentIndex, this.tracks.length - 1);
    } else {
      this.currentIndex = Math.min(this.currentIndex, this.tracks.length - 1);
    }
    // 正在播的这一集已经要到的地址接着用，不必因为换了队列再要一次。
    const current = this.currentTrack();
    if (previous && current && current.lazy && !current.source.location && current.id === previous.id) {
      current.source = previous.source;
      current.expiresAt = previous.expiresAt;
    }
    this.publishCatalog();
    this.publishDetails();
    this.updateAvState();
    this.notifyPluginState(true);
    return this.getState(pluginId);
  }

  async setSpeed(pluginId: string, speed: number): Promise<PluginAudioPlayerState> {
    if (!this.isOwnedBy(pluginId)) return this.getState(pluginId);
    this.applySpeed(speed);
    this.notifyPluginState(true);
    return this.getState(pluginId);
  }

  async setVolume(pluginId: string, volume: number): Promise<PluginAudioPlayerState> {
    if (!this.isOwnedBy(pluginId)) return this.getState(pluginId);
    this.volume = Math.max(0, Math.min(1, volume));
    this.playback.setBaseVolume(this.volume);
    this.notifyPluginState(true);
    return this.getState(pluginId);
  }

  /** 换掉某一集的地址。正停在这一集的错误上时，用新地址从原位置接着播。 */
  async updateTrackSource(pluginId: string, index: number,
    update: PluginAudioTrackSourceUpdate): Promise<PluginAudioPlayerState> {
    if (!this.isOwnedBy(pluginId) || index < 0 || index >= this.tracks.length) return this.getState(pluginId);
    this.applyTrackSource(this.tracks[index], update);
    if (index === this.currentIndex && this.errorText) {
      this.clearError();
      await this.startCurrentTrack(this.positionMs);
      this.notifyPluginState(true);
    }
    return this.getState(pluginId);
  }

  async setTimer(pluginId: string, minutes: number, fadeOutSeconds: number = 0): Promise<PluginAudioPlayerState> {
    if (!this.isOwnedBy(pluginId)) return this.getState(pluginId);
    this.timerFadeSeconds = Math.max(0, fadeOutSeconds);
    this.playback.setSleepFade(this.timerFadeSeconds);
    this.applyTimer(minutes);
    this.notifyPluginState(true);
    return this.getState(pluginId);
  }

  async stopIfOwnedBy(pluginId: string): Promise<void> {
    if (!this.active || !pluginId || this.ownerPluginId !== pluginId) return;
    await this.stopInternal();
  }

  // ---- RemoteAudioPlaybackListener ----

  onStateChanged(state: string): void {
    // 要地址期间播放器里还是上一集，它的状态与进度都与当前这一集无关。
    if (!this.active || this.pendingStart) return;
    if (state === 'playing') {
      this.clearError();
      this.statusText = '';
      this.urlFailureSkips = 0;
      this.enqueueBackground((): Promise<void> => this.ensureBackground());
    } else if (state === 'loading' || state === 'initialized' || state === 'prepared') {
      this.statusText = '正在缓冲…';
      this.resetLevelAndEmitZero();
    } else {
      this.resetLevelAndEmitZero();
    }
    this.publishDetails();
    this.updateAvState();
    this.notifyPluginState(true);
  }

  onPositionChanged(positionMs: number, durationMs: number): void {
    if (!this.active || this.pendingStart) return;
    this.positionMs = Math.max(0, positionMs);
    if (durationMs > 0) this.durationMs = durationMs;
    ReaderTtsFloatingSession.updateAudioProgress(OWNER_ID, this.positionMs, this.durationMs);
    const now = Date.now();
    if (now - this.lastAvPositionAt >= AV_POSITION_STEP_MS) {
      this.lastAvPositionAt = now;
      this.updateAvState();
    }
    if (now - this.lastPanelPushAt >= PANEL_PUSH_STEP_MS) {
      this.lastPanelPushAt = now;
      this.notifyPluginState(false);
    }
  }

  onPlaybackCompleted(): void {
    if (!this.active || this.pendingStart) return;
    if (this.durationMs > 0) this.positionMs = this.durationMs;
    if (this.autoNext && this.currentIndex < this.tracks.length - 1) {
      this.playTrackAt(this.currentIndex + 1, 0, 1, false, 'auto').catch((error: Error): void => {
        console.warn('[PluginAudio] auto next failed:', error.message);
      });
      return;
    }
    this.statusText = this.currentIndex >= this.tracks.length - 1 ? '已播完最后一集' : '';
    this.publishDetails();
    this.updateAvState();
    this.notifyPluginState(true);
  }

  onPlaybackError(message: string): void {
    if (!this.active || this.pendingStart) return;
    this.resetLevelAndEmitZero();
    this.errorCode = '';
    this.errorText = message || '音频播放失败';
    this.statusText = this.errorText;
    this.publishDetails();
    this.updateAvState();
    this.notifyPluginState(true);
  }

  onAmplitudeChanged(values: number[]): void {
    if (!this.active || this.publicPlaybackState() !== 'playing' || !values || values.length === 0) return;
    let sumSq = 0;
    let count = 0;
    for (let i = 0; i < values.length; i++) {
      const raw = Number(values[i]);
      if (!Number.isFinite(raw)) continue;
      const abs = Math.abs(raw);
      const norm = abs > 1 ? Math.min(1, abs / 32768) : Math.max(0, Math.min(1, abs));
      sumSq += norm * norm;
      count++;
      this.levelWindowSamples.push(norm);
      if (this.levelWindowSamples.length > 8) {
        this.levelWindowSamples.shift();
      }
    }
    if (count === 0) return;
    const rms = Math.min(1, Math.sqrt(sumSq / count));
    this.currentLevel = Math.round(rms * 1000) / 1000;

    if (
      !this.levelListener ||
      !this.ownerPluginId ||
      this.levelSamplingPluginId !== this.ownerPluginId
    ) {
      return;
    }
    const now = Date.now();
    if (now - this.lastLevelPushAt < this.levelSamplingIntervalMs) return;
    this.lastLevelPushAt = now;

    const samples = this.levelWindowSamples.slice();
    this.levelWindowSamples = [];
    let winSumSq = 0;
    let winPeak = 0;
    for (let i = 0; i < samples.length; i++) {
      const v = samples[i];
      winSumSq += v * v;
      if (v > winPeak) winPeak = v;
    }
    const frameLevel = samples.length > 0 ? Math.min(1, Math.sqrt(winSumSq / samples.length)) : this.currentLevel;
    const frame: PluginAudioLevelFrame = {
      level: Math.round(frameLevel * 1000) / 1000,
      peak: Math.round(winPeak * 1000) / 1000,
      samples: samples.map((v: number): number => Math.round(v * 1000) / 1000),
      timestamp: now
    };
    try {
      this.levelListener(this.ownerPluginId, frame);
    } catch (_) {}
  }

  private resetLevelAndEmitZero(): void {
    const hadLevel = this.currentLevel > 0 || this.levelWindowSamples.length > 0;
    this.currentLevel = 0;
    this.levelWindowSamples = [];
    if (
      hadLevel &&
      this.levelListener &&
      this.ownerPluginId &&
      this.levelSamplingPluginId === this.ownerPluginId
    ) {
      const zeroFrame: PluginAudioLevelFrame = {
        level: 0,
        peak: 0,
        samples: [0],
        timestamp: Date.now()
      };
      try {
        this.levelListener(this.ownerPluginId, zeroFrame);
      } catch (_) {}
    }
  }

  // ---- 内部控制逻辑 ----

  private isOwnedBy(pluginId: string): boolean {
    return this.active && Boolean(pluginId) && this.ownerPluginId === pluginId;
  }

  private currentTrack(): PluginAudioTrackResolved | null {
    if (this.currentIndex < 0 || this.currentIndex >= this.tracks.length) return null;
    return this.tracks[this.currentIndex];
  }

  private publicPlaybackState(): 'idle' | 'loading' | 'playing' | 'paused' | 'completed' | 'error' {
    if (!this.active) return 'idle';
    if (this.errorText) return 'error';
    if (this.pendingStart) return this.resolving ? 'loading' : 'paused';
    const st = this.playback.state;
    if (st === 'playing') return 'playing';
    if (st === 'paused') return 'paused';
    if (st === 'completed') return 'completed';
    if (st === 'error') return 'error';
    if (st === 'loading' || st === 'initialized' || st === 'prepared') return 'loading';
    return 'paused';
  }

  private isPlayingOrLoading(): boolean {
    const st = this.publicPlaybackState();
    return st === 'playing' || st === 'loading';
  }

  private isBusy(): boolean {
    return this.publicPlaybackState() === 'loading';
  }

  private clearError(): void {
    this.errorText = '';
    this.errorCode = '';
  }

  private async toggleInternal(): Promise<void> {
    if (!this.active) return;
    if (this.resolving || (!this.pendingStart && this.playback.state === 'playing')) {
      await this.pauseCurrent();
      return;
    }
    await this.resumeCurrent();
  }

  /** 正在要地址时按暂停：丢掉这次结果，停在这一集，再按播放时重新要。 */
  private async pauseCurrent(): Promise<void> {
    if (!this.active) return;
    if (this.resolving) {
      this.playSerial++;
      this.resolving = false;
      this.statusText = '';
    } else {
      await this.playback.pause();
    }
    this.publishDetails();
    this.updateAvState();
  }

  private async resumeCurrent(): Promise<void> {
    if (!this.active || this.resolving) return;
    if (this.pendingStart || this.errorText || this.playback.state === 'error' || this.playback.state === 'idle') {
      await this.startCurrentTrack(this.positionMs);
      return;
    }
    if (this.playback.state === 'completed' && this.durationMs > 0 && this.positionMs >= this.durationMs - 1000) {
      this.positionMs = 0;
    }
    await this.playback.resume();
    this.publishDetails();
    this.updateAvState();
  }

  /** direction：这一集加载失败时往哪边跳（1 下一集，-1 上一集）。viaSkip 为 true 表示本身就是失败后的自动跳集。 */
  private async playTrackAt(index: number, startMs: number, direction: number = 1,
    viaSkip: boolean = false, reason: PluginAudioResolveReason = 'jump'): Promise<void> {
    if (!this.active || index < 0 || index >= this.tracks.length) return;
    if (!viaSkip) this.urlFailureSkips = 0;
    this.currentIndex = index;
    this.positionMs = Math.max(0, startMs);
    this.durationMs = this.currentTrack()?.durationMs || 0;
    this.clearError();
    this.statusText = '正在缓冲…';
    ReaderTtsFloatingSession.updateCatalogIndex(OWNER_ID, this.currentIndex);
    this.loadCurrentTrackCover();
    this.publishDetails();
    this.updateAvState();
    await this.startCurrentTrack(this.positionMs, direction, reason);
    this.notifyPluginState(true);
  }

  private applyTrackSource(track: PluginAudioTrackResolved, update: PluginAudioTrackSourceUpdate): void {
    track.source = update.source;
    track.expiresAt = update.expiresAt;
    if (update.durationMs) track.durationMs = update.durationMs;
  }

  /** 向插件要当前这一集的地址。返回 false 表示期间用户切了集、暂停或停止，这次结果作废。 */
  private async resolveCurrentTrack(track: PluginAudioTrackResolved, serial: number,
    reason: PluginAudioResolveReason): Promise<boolean> {
    const lazy = track.lazy;
    if (!lazy) return true;
    if (!this.sourceResolver) throw new PluginAudioResolveError('当前环境不支持按需取音频地址');
    this.pendingStart = true;
    this.resolving = true;
    // 上一集不能在等地址时继续出声。
    if (this.playback.state === 'playing') await this.playback.pause();
    else await this.playback.abortPendingLoad();
    if (!this.active || serial !== this.playSerial) return false;
    this.resetLevelAndEmitZero();
    this.publishDetails();
    this.updateAvState();
    this.notifyPluginState(true);
    try {
      const update = await this.sourceResolver(this.ownerPluginId, lazy.handler, {
        trackId: track.id,
        index: this.currentIndex,
        title: track.title,
        payload: lazy.payload,
        reason: reason,
        positionMs: this.positionMs
      });
      if (!this.active || serial !== this.playSerial) return false;
      this.applyTrackSource(track, update);
      if (update.durationMs) this.durationMs = update.durationMs;
      return true;
    } finally {
      if (serial === this.playSerial) this.resolving = false;
    }
  }

  /** skipDirection 为 0 时加载失败就停在这一集（如用户对出错的一集点播放重试）。 */
  private async startCurrentTrack(startMs: number, skipDirection: number = 0,
    reason: PluginAudioResolveReason = 'play'): Promise<void> {
    const track = this.currentTrack();
    if (!this.active || !track) return;
    const serial = ++this.playSerial;
    this.resolving = false;
    const expired = track.expiresAt !== undefined && track.expiresAt > 0 && track.expiresAt <= Date.now();
    // 出过错的懒解析曲目重试时一定重新要地址：旧地址多半已经失效。
    const retrying = Boolean(this.errorText);
    let freshSource = !track.lazy;
    if (track.lazy && (!track.source.location || expired || retrying)) {
      const why: PluginAudioResolveReason = retrying ? 'retry' : (track.source.location ? 'expired' : reason);
      this.clearError();
      this.statusText = '正在获取播放地址…';
      try {
        if (!await this.resolveCurrentTrack(track, serial, why)) return;
        freshSource = true;
      } catch (error) {
        if (!this.active || serial !== this.playSerial) return;
        await this.failCurrentTrack(track, error as Error, skipDirection);
        return;
      }
      startMs = this.positionMs;
      this.statusText = '正在缓冲…';
    }
    this.pendingStart = false;
    this.playback.setBaseVolume(this.volume);
    const playTarget = track.source.location;
    const emptyHeaders: Record<string, string> = {};
    const headers: Record<string, string> = track.source.kind === 'url'
      ? (track.source.headers || emptyHeaders)
      : emptyHeaders;
    try {
      await this.playback.play(
        `plugin-audio://${this.ownerPluginId}`,
        this.currentIndex,
        playTarget,
        headers,
        startMs,
        this.speed
      );
      if (!this.active || serial !== this.playSerial) return;
      this.publishDetails();
      this.updateAvState();
    } catch (error) {
      if (!this.active || serial !== this.playSerial) return;
      if (!freshSource) {
        // 用的是之前要到的地址，可能提前失效了：重新要一次再试，还不行才算失败。
        track.source = { kind: 'url', location: '' };
        track.expiresAt = undefined;
        this.clearError();
        await this.startCurrentTrack(startMs, skipDirection, 'expired');
        return;
      }
      await this.failCurrentTrack(track, error instanceof Error ? error : new Error(String(error)), skipDirection);
    }
  }

  private async failCurrentTrack(track: PluginAudioTrackResolved, error: Error, skipDirection: number): Promise<void> {
    this.errorText = error.message || '音频播放失败';
    this.errorCode = error instanceof PluginAudioResolveError ? error.code : '';
    this.statusText = this.errorText;
    this.publishDetails();
    this.updateAvState();
    // 先把这一集的 error 推给插件，插件据此知道哪一集被跳过。
    this.notifyPluginState(true);
    if (error instanceof PluginAudioResolveError && !error.skip) return;
    if (skipDirection !== 0) await this.skipFailedTrack(track, skipDirection);
  }

  private async skipFailedTrack(failed: PluginAudioTrackResolved, direction: number): Promise<void> {
    if (!this.active || !this.autoNext) return;
    const target = this.currentIndex + direction;
    if (target < 0 || target >= this.tracks.length) return;
    if (failed.source.kind === 'url') {
      if (this.urlFailureSkips >= MAX_URL_FAILURE_SKIPS) return;
      this.urlFailureSkips++;
    }
    console.warn(`[PluginAudio] track ${this.currentIndex} failed, skipping to ${target}: ${this.errorText}`);
    await this.playTrackAt(target, 0, direction, true);
  }

  private seekTo(positionMs: number): void {
    if (!this.active) return;
    const clamped = Math.max(0, this.durationMs > 0 ? Math.min(positionMs, this.durationMs) : positionMs);
    this.positionMs = clamped;
    if (!this.pendingStart) this.playback.seek(clamped);
    ReaderTtsFloatingSession.updateAudioProgress(OWNER_ID, this.positionMs, this.durationMs);
    this.updateAvState();
  }

  private seekByInternal(deltaMs: number): void {
    if (!this.active) return;
    const base = !this.pendingStart && this.playback.positionMs > 0 ? this.playback.positionMs : this.positionMs;
    this.seekTo(base + deltaMs);
  }

  private applySpeed(value: number): void {
    if (!this.active) return;
    this.speed = PlaybackSpeed.normalize(value);
    this.playback.setSpeed(this.speed);
    this.publishDetails();
    this.updateAvState();
  }

  private applyTimer(minutes: number): void {
    if (!this.active) return;
    const clean = Math.max(0, Math.min(480, Math.round(minutes || 0)));
    this.timerMinutes = clean;
    this.playback.setSleepTimer(clean);
    this.syncTimer();
    this.publishDetails();
  }

  private extendTimer(minutes: number): void {
    if (!this.active || minutes === 0) return;
    if (this.timerMinutes <= 0) {
      if (minutes > 0) this.applyTimer(minutes);
      return;
    }
    this.timerMinutes = Math.max(0, Math.min(480, this.timerMinutes + Math.round(minutes)));
    this.playback.extendSleepTimer(minutes);
    this.syncTimer();
    this.publishDetails();
  }

  private syncTimer(): void {
    this.clearTimerTick();
    const remaining = this.playback.sleepRemainingSeconds();
    if (this.timerMinutes <= 0 || remaining <= 0) {
      this.timerMinutes = 0;
      ReaderTtsFloatingSession.updateTimer(OWNER_ID, 0, 0);
      return;
    }
    ReaderTtsFloatingSession.updateTimer(OWNER_ID, this.timerMinutes, remaining);
    this.timerTickId = setInterval((): void => {
      const left = this.playback.sleepRemainingSeconds();
      if (!this.active || left <= 0) {
        this.clearTimerTick();
        this.timerMinutes = 0;
        // 到点时正好在要下一集的地址：播放器没在响，暂停管不到它，要到地址后不能再开始播。
        if (this.resolving) this.pauseCurrent().catch((): void => {});
        ReaderTtsFloatingSession.updateTimer(OWNER_ID, 0, 0);
        this.notifyPluginState(true);
        return;
      }
      ReaderTtsFloatingSession.updateTimer(OWNER_ID, this.timerMinutes, left);
    }, 1000);
  }

  private clearTimerTick(): void {
    if (this.timerTickId >= 0) clearInterval(this.timerTickId);
    this.timerTickId = -1;
  }

  private async stopInternal(): Promise<void> {
    if (!this.active) return;
    const prevOwner = this.ownerPluginId;
    this.resetLevelAndEmitZero();
    this.active = false;
    this.playSerial++;
    this.coverSerial++;
    this.clearTimerTick();
    this.stopKeepAlive();
    this.timerMinutes = 0;
    this.timerFadeSeconds = 0;
    this.volume = 1;
    this.resolving = false;
    this.pendingStart = false;
    this.clearError();
    this.statusText = '';
    this.tracks = [];
    this.currentIndex = 0;
    this.positionMs = 0;
    this.durationMs = 0;
    this.ownerPluginId = '';
    this.ownerPluginName = '';
    this.showTitle = '';
    this.panelPath = '';
    this.tabId = '';
    this.releaseCover();

    await this.playback.stop();
    this.playback.release(this);
    // 先销毁主 AVSession 并释放后台许可，再 clear() 通知伴音服务，避免伴音立刻接管兜底 AVSession 时撞上尚未销毁的旧会话。
    await this.enqueueBackground((): Promise<void> => this.releaseBackground());
    ReaderTtsFloatingSession.clear(OWNER_ID);
    if (prevOwner && this.stateListener) {
      try {
        this.stateListener(prevOwner, this.getState(prevOwner));
      } catch (_) {}
    }
  }

  // ---- ReaderTtsFloatingSession 集成 ----

  private publishSession(): void {
    const cur = this.currentTrack();
    const showName = this.displayShowName();
    const canReopen = Boolean(this.panelOpener && (this.panelPath || this.tabId));
    const openAction: (() => void) | null = canReopen ? (): void => {
      if (this.panelOpener && this.ownerPluginId) {
        this.panelOpener(this.ownerPluginId, this.panelPath, this.tabId, showName);
      }
    } : null;

    ReaderTtsFloatingSession.attach(
      OWNER_ID,
      '',
      showName,
      cur ? cur.title : showName,
      !this.isPlayingOrLoading(),
      (): Promise<void> => this.toggleInternal(),
      (): boolean => !this.isPlayingOrLoading(),
      (): Promise<void> => this.stopInternal()
    );
    ReaderTtsFloatingSession.configureControls(
      OWNER_ID,
      (): void => { this.playTrackAt(this.currentIndex - 1, 0, -1, false, 'previous').catch((): void => {}); },
      (): void => { this.playTrackAt(this.currentIndex + 1, 0, 1, false, 'next').catch((): void => {}); },
      (value: number): void => this.applySpeed(value),
      (minutes: number): void => this.applyTimer(minutes)
    );
    ReaderTtsFloatingSession.configureTimerExtend(OWNER_ID, (minutes: number): void => this.extendTimer(minutes));
    ReaderTtsFloatingSession.configurePluginAudioControls(
      OWNER_ID,
      (positionMs: number): void => this.seekTo(positionMs),
      (deltaMs: number): void => this.seekByInternal(deltaMs),
      openAction
    );
    this.publishCatalog();
    this.publishDetails();
  }

  private publishCatalog(): void {
    if (!this.active) return;
    ReaderTtsFloatingSession.configureCatalog(
      OWNER_ID,
      this.tracks.map((t: PluginAudioTrackResolved, idx: number): string => t.title || `第 ${idx + 1} 集`),
      this.currentIndex,
      (index: number): void => { this.playTrackAt(index, 0).catch((): void => {}); }
    );
  }

  private publishDetails(): void {
    if (!this.active) return;
    const cur = this.currentTrack();
    const showName = this.displayShowName();
    const epTitle = cur ? cur.title : showName;
    const intro = (cur && cur.description) ? cur.description : (cur && cur.artist ? cur.artist : showName);
    const count = Math.max(1, this.tracks.length);
    ReaderTtsFloatingSession.update(OWNER_ID, showName, epTitle, !this.isPlayingOrLoading());
    ReaderTtsFloatingSession.updateDetails(
      OWNER_ID,
      intro,
      '', '', '',
      this.coverUri,
      '',
      `${this.currentIndex + 1}/${count}集`,
      this.speed,
      this.timerMinutes,
      this.playback.sleepRemainingSeconds(),
      this.currentIndex > 0,
      this.currentIndex < this.tracks.length - 1
    );
    ReaderTtsFloatingSession.updateAudioProgress(OWNER_ID, this.positionMs, this.durationMs);
    const busy = this.isBusy();
    ReaderTtsFloatingSession.updateStatus(OWNER_ID, busy || Boolean(this.errorText) ? this.statusText : '', busy);
  }

  private displayShowName(): string {
    const cur = this.currentTrack();
    return this.showTitle || (cur && cur.album) || this.ownerPluginName || '播客音频';
  }

  private notifyPluginState(force: boolean): void {
    if (!this.ownerPluginId || !this.stateListener) return;
    if (force) this.lastPanelPushAt = Date.now();
    try {
      this.stateListener(this.ownerPluginId, this.getState(this.ownerPluginId));
    } catch (_) {}
  }

  // ---- 封面安全加载（本地 assets/data 或经能力守卫下载缓存） ----

  private loadCurrentTrackCover(): void {
    const cur = this.currentTrack();
    const cover: PluginAudioCoverSpec | undefined = cur ? cur.cover : undefined;
    if (!cover) {
      this.releaseCover();
      this.publishDetails();
      return;
    }
    const nextKey = `${cover.kind}:${cover.location}`;
    if (nextKey === this.coverCacheKey) return;
    this.releaseCover();
    this.coverCacheKey = nextKey;
    const serial = ++this.coverSerial;
    this.prepareCoverAsync(this.ownerPluginId, cover, serial).catch((error: Error): void => {
      console.warn('[PluginAudio] prepare cover failed:', error.message);
    });
  }

  private async prepareCoverAsync(pluginId: string, cover: PluginAudioCoverSpec, serial: number): Promise<void> {
    let localPath = '';
    if (cover.kind === 'file') {
      localPath = cover.location;
    } else if (this.coverFetcher) {
      const ctx = this.contextProvider ? this.contextProvider() : null;
      if (!ctx) return;
      const bytes = await this.coverFetcher(pluginId, cover.location, cover.headers);
      if (serial !== this.coverSerial || !this.active || bytes.byteLength === 0) return;
      const cacheDir = `${ctx.cacheDir}/plugin_audio_covers`;
      try {
        if (!fileIo.accessSync(cacheDir)) {
          fileIo.mkdirSync(cacheDir, true);
        }
      } catch (_) {
        try { fileIo.mkdirSync(cacheDir, true); } catch (_) {}
      }
      localPath = `${cacheDir}/cover_${serial}.img`;
      const f = await fileIo.open(localPath, fileIo.OpenMode.CREATE | fileIo.OpenMode.TRUNC | fileIo.OpenMode.WRITE_ONLY);
      try {
        const copy = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
        await fileIo.write(f.fd, copy);
      } finally {
        await fileIo.close(f);
      }
    }

    if (!localPath || serial !== this.coverSerial || !this.active) return;
    this.coverUri = localPath.startsWith('file://') ? localPath : `file://${localPath}`;
    const pixelMap = await this.decodeCoverPixelMap(localPath);
    if (serial !== this.coverSerial || !this.active) {
      if (pixelMap) pixelMap.release().catch((): void => {});
      return;
    }
    this.coverPixelMap = pixelMap;
    this.publishDetails();
    this.updateAvState();
  }

  private async decodeCoverPixelMap(path: string): Promise<image.PixelMap | null> {
    let file: fileIo.File | null = null;
    let source: image.ImageSource | null = null;
    try {
      file = await fileIo.open(path, fileIo.OpenMode.READ_ONLY);
      source = image.createImageSource(file.fd);
      return await source.createPixelMap({ desiredSize: { width: 512, height: 512 } });
    } catch (_) {
      return null;
    } finally {
      if (source) {
        try { await source.release(); } catch (_) {}
      }
      if (file) {
        try { await fileIo.close(file); } catch (_) {}
      }
    }
  }

  private releaseCover(): void {
    this.coverUri = '';
    this.coverCacheKey = '';
    const pm = this.coverPixelMap;
    this.coverPixelMap = null;
    if (pm) {
      pm.release().catch((): void => {});
    }
  }

  // ---- 后台长时任务与系统 AVSession ----

  private startKeepAlive(): void {
    this.stopKeepAlive();
    this.keepAliveId = setInterval((): void => {
      if (!this.active) return;
      if (this.playback.state === 'playing') {
        this.enqueueBackground((): Promise<void> => this.ensureBackground());
      }
    }, KEEP_ALIVE_MS);
  }

  private stopKeepAlive(): void {
    if (this.keepAliveId >= 0) clearInterval(this.keepAliveId);
    this.keepAliveId = -1;
  }

  private enqueueBackground(task: () => Promise<void>): Promise<void> {
    const next = this.backgroundQueue.then(task);
    this.backgroundQueue = next.catch((error: Error): void => {
      console.warn('[PluginAudio] background task failed:', error.message);
    });
    return this.backgroundQueue;
  }

  private async wantAgent(context: common.UIAbilityContext): Promise<WantAgent> {
    if (this.launchAgent) return this.launchAgent;
    this.launchAgent = await createLaunchAgent(context, LAUNCH_REQUEST_CODE);
    return this.launchAgent;
  }

  private async ensureBackground(): Promise<void> {
    const context = this.contextProvider ? this.contextProvider() : null;
    if (!this.active || !context) return;
    const agent = await this.wantAgent(context);
    if (!this.active) return;
    if (!this.session) await this.startAvSession(context, agent);
    if (!this.active) return;
    if (!BackgroundPermit.satisfies(PERMIT_OWNER)) {
      const running = await BackgroundPermit.acquire(context, PERMIT_OWNER, 'audioPlayback', agent);
      if (!running) {
        console.warn(`[PluginAudio] background permit pending: ${BackgroundPermit.debugState()}`);
      }
    }
  }

  private async releaseBackground(): Promise<void> {
    if (this.active) return;
    const session = this.session;
    this.session = null;
    if (session) {
      try { session.off('play'); } catch (_) {}
      try { session.off('pause'); } catch (_) {}
      try { session.off('stop'); } catch (_) {}
      try { session.off('playNext'); } catch (_) {}
      try { session.off('playPrevious'); } catch (_) {}
      try { session.off('seek'); } catch (_) {}
      try { session.off('fastForward'); } catch (_) {}
      try { session.off('rewind'); } catch (_) {}
      try { session.off('setSpeed'); } catch (_) {}
      try { await session.setAVPlaybackState({ state: avSession.PlaybackState.PLAYBACK_STATE_STOP }); } catch (_) {}
      try { await session.deactivate(); } catch (_) {}
      try { await session.destroy(); } catch (_) {}
    }
    await BackgroundPermit.release(PERMIT_OWNER);
  }

  private async startAvSession(context: common.UIAbilityContext, agent: WantAgent): Promise<void> {
    if (this.sessionStarting || this.session) return;
    this.sessionStarting = true;
    try {
      const session = await this.createAvSession(context);
      if (!this.active) {
        try { await session.destroy(); } catch (_) {}
        return;
      }
      this.session = session;
      session.on('play', (): void => {
        if (!this.isPlayingOrLoading()) this.resumeCurrent().catch((): void => {});
      });
      session.on('pause', (): void => {
        if (this.isPlayingOrLoading()) this.pauseCurrent().catch((): void => {});
      });
      session.on('stop', (): void => {
        this.stopInternal().catch((): void => {});
      });
      session.on('playNext', (): void => {
        this.playTrackAt(this.currentIndex + 1, 0, 1, false, 'next').catch((): void => {});
      });
      session.on('playPrevious', (): void => {
        this.playTrackAt(this.currentIndex - 1, 0, -1, false, 'previous').catch((): void => {});
      });
      session.on('seek', (time: number): void => this.seekTo(time));
      session.on('fastForward', (time?: number): void => {
        this.seekByInternal(time && time > 0 ? time * 1000 : SEEK_STEP_MS);
      });
      session.on('rewind', (time?: number): void => {
        this.seekByInternal(-(time && time > 0 ? time * 1000 : SEEK_STEP_MS));
      });
      session.on('setSpeed', (speed: number): void => this.applySpeed(speed));
      await session.setLaunchAbility(agent);
      await session.setAVMetadata(this.avMetadata());
      await this.writeAvState(session);
      await session.activate();
    } catch (error) {
      console.warn('[PluginAudio] start media session failed:', (error as Error).message);
    } finally {
      this.sessionStarting = false;
    }
  }

  private async createAvSession(context: common.UIAbilityContext): Promise<avSession.AVSession> {
    for (let attempt = 0; ; attempt++) {
      try {
        return await avSession.createAVSession(context, 'LegadoPluginAudio', 'audio');
      } catch (error) {
        const message = (error as Error).message || '';
        if (attempt >= 3 || !message.includes('existed')) throw error as Error;
        await new Promise<void>((resolve: () => void): number => setTimeout(resolve, 300 * (attempt + 1)));
      }
    }
  }

  private updateAvState(): void {
    const session = this.session;
    if (!session || !this.active) return;
    session.setAVMetadata(this.avMetadata())
      .then((): Promise<void> => this.writeAvState(session))
      .catch((error: Error): void => console.warn('[PluginAudio] update media session failed:', error.message));
  }

  private async writeAvState(session: avSession.AVSession): Promise<void> {
    let state = avSession.PlaybackState.PLAYBACK_STATE_PAUSE;
    if (this.isBusy()) state = avSession.PlaybackState.PLAYBACK_STATE_BUFFERING;
    else if (this.playback.state === 'playing') state = avSession.PlaybackState.PLAYBACK_STATE_PLAY;
    await session.setAVPlaybackState({
      state: state,
      speed: this.speed,
      position: { elapsedTime: this.positionMs, updateTime: Date.now() },
      bufferedTime: this.durationMs,
      loopMode: avSession.LoopMode.LOOP_MODE_SEQUENCE,
      activeItemId: this.currentIndex
    });
    if (state !== avSession.PlaybackState.PLAYBACK_STATE_PAUSE) await session.activate();
  }

  private avMetadata(): avSession.AVMetadata {
    const cur = this.currentTrack();
    const showName = this.displayShowName();
    const artist = (cur && cur.artist) ? cur.artist : showName;
    const prefix = `plugin_audio_${this.ownerPluginId || 'default'}`;
    const metadata: avSession.AVMetadata = {
      assetId: `${prefix}_${this.currentIndex}`,
      title: cur ? cur.title : showName,
      subtitle: showName,
      artist: artist,
      album: (cur && cur.album) ? cur.album : showName,
      duration: this.durationMs,
      previousAssetId: this.currentIndex > 0 ? `${prefix}_${this.currentIndex - 1}` : '',
      nextAssetId: this.currentIndex < this.tracks.length - 1 ? `${prefix}_${this.currentIndex + 1}` : '',
      avQueueName: showName,
      avQueueId: prefix
    };
    if (this.coverPixelMap) {
      metadata.mediaImage = this.coverPixelMap;
      metadata.avQueueImage = this.coverPixelMap;
    }
    return metadata;
  }
}
