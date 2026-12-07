import { audio } from '@kit.AudioKit';
import { media } from '@kit.MediaKit';
import { common, WantAgent } from '@kit.AbilityKit';
import fs from '@ohos.file.fs';
import {
  PluginAmbientAudioState,
  PluginAmbientPlaySpec,
  PluginAmbientTrackSnapshot,
  PluginResolvedAudioSource
} from '@legado/pluginengine';
import { avSession } from '../platform/MediaSession';
import { createLaunchAgent } from '../platform/LaunchAgent';
import { BackgroundPermit } from './BackgroundPermit';
import { ReaderTtsFloatingSession } from './ReaderTtsFloatingSession';
import { TtsAudioSession, TtsAudioSessionHintListener, TtsOutputLostListener } from './TtsAudioSession';

const AMBIENT_SESSION_OWNER: string = 'plugin_ambient';
const AMBIENT_PERMIT_OWNER: string = 'plugin-ambient';
const AMBIENT_MAX_TRACKS: number = 4;
const AMBIENT_LAUNCH_REQUEST_CODE: number = 1104;
const FALLBACK_HOLD_RELEASE_MS: number = 5000;

export type AmbientStateChangeListener = (pluginId: string, state: PluginAmbientAudioState) => void;
export type AmbientContextProvider = () => common.UIAbilityContext | null;

interface AmbientTrackEntry {
  id: string;
  title: string;
  source: PluginResolvedAudioSource;
  volume: number;
  loop: boolean;
  state: 'loading' | 'playing' | 'paused' | 'stopped' | 'error';
  error: string;
  generation: number;
  player: media.AVPlayer | null;
  localFile: fs.File | null;
}

/**
 * 进程级插件伴音/白噪音托管服务：
 * - 最多 4 条 AVPlayer 轨道在 SHARE_MODE 下同时循环播放，可与听书 / 朗读 / 听视频 / 插件播客自然叠音；
 * - 接入 BackgroundPermit（独立 owner）实现退后台/锁屏保活；
 * - 仅在无主播放会话时持有兜底 AVSession，主播放器启动前通过 beforePrimaryStart 钩子立即让出；
 * - 监听 TtsAudioSession（来电/微信打断、耳机拔出暂停）与主播放状态（followPrimary 同步暂停/恢复）。
 *
 * 必须放在 utils 模块里：pages 下的静态字段每次开页都是新的。
 */
export class PluginAmbientAudioService {
  static readonly ACTIVE_KEY: string = 'pluginAmbientActive';
  static readonly PAUSED_KEY: string = 'pluginAmbientPaused';
  static readonly SUMMARY_KEY: string = 'pluginAmbientSummary';
  static readonly PLUGIN_ID_KEY: string = 'pluginAmbientPluginId';
  static readonly PLUGIN_NAME_KEY: string = 'pluginAmbientPluginName';

  private static instance: PluginAmbientAudioService | null = null;

  private installed: boolean = false;
  private contextProvider: AmbientContextProvider | null = null;
  private stateListener: AmbientStateChangeListener | null = null;
  private ownerPluginId: string = '';
  private ownerPluginName: string = '';
  private tracks: Map<string, AmbientTrackEntry> = new Map();
  private masterVolume: number = 1;
  private userPaused: boolean = false;
  private followPrimary: boolean = false;
  private pausedByFollow: boolean = false;
  private pausedByInterrupt: boolean = false;
  private ducked: boolean = false;
  private sawPrimaryActive: boolean = false;
  private primarySessionPending: boolean = false;
  private primaryPendingTimerId: number = -1;
  private timerMinutes: number = 0;
  private timerEndAt: number = 0;
  private timerTickId: number = -1;
  private audioSessionActive: boolean = false;
  private fallbackSession: avSession.AVSession | null = null;
  private sessionStarting: boolean = false;
  private launchAgent: WantAgent | null = null;
  private backgroundQueue: Promise<void> = Promise.resolve();
  private unsubBeforePrimary: (() => void) | null = null;
  private unsubPrimaryState: (() => void) | null = null;

  private readonly sessionHintListener: TtsAudioSessionHintListener = (hint: audio.InterruptHint): void => {
    this.handleExternalInterrupt(hint);
  };

  private readonly outputLostListener: TtsOutputLostListener = (): void => {
    if (this.tracks.size === 0 || this.userPaused) return;
    console.info('[PluginAmbient] output device lost, pausing ambient tracks');
    this.pauseInternal(true).catch((error: Error): void => {
      console.warn('[PluginAmbient] pause on output lost failed:', error.message);
    });
  };

  static get(): PluginAmbientAudioService {
    if (!PluginAmbientAudioService.instance) {
      PluginAmbientAudioService.instance = new PluginAmbientAudioService();
    }
    return PluginAmbientAudioService.instance;
  }

  static resetForTests(): void {
    PluginAmbientAudioService.instance = null;
  }

  install(contextProvider: AmbientContextProvider, stateListener: AmbientStateChangeListener | null = null): void {
    this.contextProvider = contextProvider;
    this.stateListener = stateListener;
    if (this.installed) return;
    this.installed = true;
    this.publishAppStorage();
    this.unsubBeforePrimary = ReaderTtsFloatingSession.registerBeforePrimaryStart((): Promise<void> => {
      return this.yieldFallbackAvSession();
    });
    this.unsubPrimaryState = ReaderTtsFloatingSession.subscribePrimaryState((active: boolean, paused: boolean): void => {
      this.onPrimaryStateChanged(active, paused);
    });
  }

  getOwnerPluginId(): string {
    return this.ownerPluginId;
  }

  getState(requestingPluginId: string = ''): PluginAmbientAudioState {
    const snapshots: PluginAmbientTrackSnapshot[] = [];
    this.tracks.forEach((entry: AmbientTrackEntry): void => {
      const snap: PluginAmbientTrackSnapshot = {
        id: entry.id,
        title: entry.title,
        volume: entry.volume,
        loop: entry.loop,
        state: entry.state
      };
      if (entry.error) snap.error = entry.error;
      snapshots.push(snap);
    });
    return {
      active: this.tracks.size > 0,
      paused: this.isEffectivelyPaused(),
      isOwner: Boolean(requestingPluginId) && this.ownerPluginId === requestingPluginId,
      ownerPluginId: this.ownerPluginId,
      ownerPluginName: this.ownerPluginName,
      masterVolume: this.masterVolume,
      followPrimary: this.followPrimary,
      timerMinutes: this.timerMinutes,
      timerRemainingSeconds: this.timerRemainingSeconds(),
      tracks: snapshots
    };
  }

  async playTrack(pluginId: string, pluginName: string, spec: PluginAmbientPlaySpec): Promise<PluginAmbientAudioState> {
    if (!pluginId) throw new Error('缺少插件标识');
    if (this.ownerPluginId && this.ownerPluginId !== pluginId) {
      await this.stopAllInternal();
    }
    const existing = this.tracks.get(spec.id);
    if (!existing && this.tracks.size >= AMBIENT_MAX_TRACKS) {
      throw new Error(`伴音同时最多支持 ${AMBIENT_MAX_TRACKS} 条轨道，请先停止部分音轨`);
    }

    this.ownerPluginId = pluginId;
    this.ownerPluginName = pluginName || pluginId;
    this.userPaused = false;
    this.pausedByFollow = false;
    this.pausedByInterrupt = false;
    this.sawPrimaryActive = ReaderTtsFloatingSession.isActive();

    if (existing) {
      const sameSource = existing.source.kind === spec.source.kind &&
        existing.source.location === spec.source.location;
      existing.title = spec.title || existing.title || spec.id;
      existing.volume = this.clampVolume(spec.volume);
      existing.loop = spec.loop;
      if (sameSource && existing.player && existing.state !== 'error' && existing.state !== 'stopped') {
        if (this.isPlayerConfigurableState(existing.player.state || '')) {
          try { existing.player.loop = existing.loop; } catch (_) {}
        }
        this.applyTrackVolume(existing);
        if (existing.state === 'paused') {
          await this.resumeAllTracks();
        }
        this.syncAndNotify();
        return this.getState(pluginId);
      }
      await this.releaseTrackEntry(existing);
    }

    const entry: AmbientTrackEntry = {
      id: spec.id,
      title: spec.title || spec.id,
      source: spec.source,
      volume: this.clampVolume(spec.volume),
      loop: spec.loop,
      state: 'loading',
      error: '',
      generation: 1,
      player: null,
      localFile: null
    };
    this.tracks.set(entry.id, entry);
    this.syncAndNotify();

    await this.ensureAudioSession();
    this.enqueueBackground((): Promise<void> => this.ensureBackground());

    try {
      await this.startTrackPlayer(entry);
    } catch (error) {
      entry.state = 'error';
      entry.error = error instanceof Error ? error.message : String(error);
      // 起播失败的音轨不留着：释放它的播放器；没有别的音轨时一并交还音频会话、后台任务和兜底媒体会话，
      // 否则伴音条和锁屏一直显示在播、保活一直占着，直到插件主动调 stop。
      if (this.tracks.get(entry.id) === entry) {
        this.tracks.delete(entry.id);
        await this.releaseTrackEntry(entry);
        if (this.tracks.size === 0) {
          await this.stopAllInternal();
        } else {
          this.syncAndNotify();
          this.enqueueBackground((): Promise<void> => this.updateFallbackMetadata());
        }
      } else {
        this.syncAndNotify();
      }
      throw new Error(entry.error);
    }

    // 若其他音轨此前处于暂停态，新加音轨时一并恢复，保持多轨状态一致。
    if (this.hasPausedTrack()) {
      await this.resumeAllTracks();
    }
    this.syncAndNotify();
    return this.getState(pluginId);
  }

  async setVolume(pluginId: string, trackId: string, volume: number): Promise<PluginAmbientAudioState> {
    if (this.ownerPluginId !== pluginId) {
      return this.getState(pluginId);
    }
    const entry = this.tracks.get(trackId);
    if (!entry) return this.getState(pluginId);
    entry.volume = this.clampVolume(volume);
    this.applyTrackVolume(entry);
    this.syncAndNotify();
    return this.getState(pluginId);
  }

  async setMasterVolume(pluginId: string, volume: number): Promise<PluginAmbientAudioState> {
    if (this.ownerPluginId && this.ownerPluginId !== pluginId) {
      return this.getState(pluginId);
    }
    this.masterVolume = this.clampVolume(volume);
    this.tracks.forEach((entry: AmbientTrackEntry): void => {
      this.applyTrackVolume(entry);
    });
    this.syncAndNotify();
    return this.getState(pluginId);
  }

  async pause(pluginId: string): Promise<PluginAmbientAudioState> {
    if (this.ownerPluginId !== pluginId) {
      return this.getState(pluginId);
    }
    await this.pauseInternal(true);
    return this.getState(pluginId);
  }

  async resume(pluginId: string): Promise<PluginAmbientAudioState> {
    if (this.ownerPluginId !== pluginId) {
      return this.getState(pluginId);
    }
    await this.resumeInternal();
    return this.getState(pluginId);
  }

  async stop(pluginId: string, trackId?: string): Promise<PluginAmbientAudioState> {
    if (this.ownerPluginId !== pluginId) {
      return this.getState(pluginId);
    }
    if (trackId) {
      const entry = this.tracks.get(trackId);
      if (entry) {
        this.tracks.delete(trackId);
        await this.releaseTrackEntry(entry);
      }
      if (this.tracks.size === 0) {
        await this.stopAllInternal();
      } else {
        this.syncAndNotify();
        this.enqueueBackground((): Promise<void> => this.updateFallbackMetadata());
      }
      return this.getState(pluginId);
    }
    await this.stopAllInternal();
    return this.getState(pluginId);
  }

  async setFollowPrimary(pluginId: string, enabled: boolean): Promise<PluginAmbientAudioState> {
    if (this.ownerPluginId && this.ownerPluginId !== pluginId) {
      return this.getState(pluginId);
    }
    this.followPrimary = enabled;
    if (!enabled && this.pausedByFollow) {
      this.pausedByFollow = false;
      if (!this.userPaused && !this.pausedByInterrupt && this.tracks.size > 0) {
        await this.resumeInternal();
      }
    }
    this.syncAndNotify();
    return this.getState(pluginId);
  }

  async setTimer(pluginId: string, minutes: number): Promise<PluginAmbientAudioState> {
    if (this.ownerPluginId && this.ownerPluginId !== pluginId) {
      return this.getState(pluginId);
    }
    this.applyTimer(minutes);
    this.syncAndNotify();
    return this.getState(pluginId);
  }

  async stopIfOwnedBy(pluginId: string): Promise<void> {
    if (!pluginId || this.ownerPluginId !== pluginId) return;
    await this.stopAllInternal();
  }

  /** 宿主播放面板中的伴音快捷按钮：一键暂停或恢复。 */
  async toggleFromHost(): Promise<void> {
    if (this.tracks.size === 0) return;
    if (this.isEffectivelyPaused()) {
      await this.resumeInternal();
    } else {
      await this.pauseInternal(true);
    }
  }

  /** 宿主播放面板中的伴音快捷按钮：一键关闭全部伴音。 */
  async stopFromHost(): Promise<void> {
    if (this.tracks.size === 0) return;
    await this.stopAllInternal();
  }

  /** 主音频会话启动前调用：只让出兜底 AVSession，绝不停止伴音播放。 */
  async yieldFallbackAvSession(): Promise<void> {
    this.primarySessionPending = true;
    this.clearPrimaryPendingTimer();
    this.primaryPendingTimerId = setTimeout((): void => {
      this.primaryPendingTimerId = -1;
      this.primarySessionPending = false;
      // 新的主音频迟迟没起来：伴音还在播的话把兜底媒体会话补回来。
      if (this.tracks.size > 0 && !this.isEffectivelyPaused()) {
        this.enqueueBackground((): Promise<void> => this.ensureBackground());
      }
    }, FALLBACK_HOLD_RELEASE_MS);
    await this.enqueueBackground((): Promise<void> => this.destroyFallbackSession());
  }

  private onPrimaryStateChanged(active: boolean, primaryPaused: boolean): void {
    // 交接期间旧主音频停下发来的“不活跃”不算数：只有新主音频起来（或超时）才结束让出，
    // 否则会在新主音频建会话之前把兜底媒体会话又建回来，同一 Ability 里出现两个媒体会话。
    if (active) {
      this.primarySessionPending = false;
      this.clearPrimaryPendingTimer();
    }
    const wasActive = this.sawPrimaryActive;
    this.sawPrimaryActive = active;

    if (active) {
      // 主播放器正在运行：确保伴音不占系统 AVSession。
      this.enqueueBackground((): Promise<void> => this.destroyFallbackSession());
      if (this.followPrimary && this.tracks.size > 0) {
        if (primaryPaused && !this.userPaused && !this.pausedByFollow) {
          this.pausedByFollow = true;
          this.pauseAllPlayers().then((): void => {
            this.releaseAudioSession();
            this.syncAndNotify();
          }).catch((): void => {});
        } else if (!primaryPaused && this.pausedByFollow) {
          this.pausedByFollow = false;
          if (!this.userPaused && !this.pausedByInterrupt) {
            this.resumeInternal().catch((): void => {});
          }
        }
      }
      return;
    }

    // 主播放停止：若开启了随听书联动且此前在播，自动跟着暂停；否则接管兜底 AVSession 保活锁屏播放。
    if (wasActive && this.followPrimary && this.tracks.size > 0 && !this.userPaused && !this.pausedByFollow) {
      this.pausedByFollow = true;
      this.pauseAllPlayers().then((): void => {
        this.releaseAudioSession();
        this.syncAndNotify();
      }).catch((): void => {});
      return;
    }

    if (this.tracks.size > 0 && !this.isEffectivelyPaused()) {
      this.enqueueBackground((): Promise<void> => this.ensureBackground());
    }
  }

  private isEffectivelyPaused(): boolean {
    return this.userPaused || this.pausedByFollow || this.pausedByInterrupt;
  }

  private hasPausedTrack(): boolean {
    let found = false;
    this.tracks.forEach((entry: AmbientTrackEntry): void => {
      if (entry.state === 'paused') found = true;
    });
    return found;
  }

  private async pauseInternal(byUser: boolean): Promise<void> {
    if (this.tracks.size === 0) return;
    if (byUser) {
      this.userPaused = true;
      this.pausedByFollow = false;
      this.pausedByInterrupt = false;
    }
    await this.pauseAllPlayers();
    this.releaseAudioSession();
    this.syncAndNotify();
    this.enqueueBackground((): Promise<void> => this.updateFallbackState());
  }

  private async resumeInternal(): Promise<void> {
    if (this.tracks.size === 0) return;
    this.userPaused = false;
    this.pausedByFollow = false;
    this.pausedByInterrupt = false;
    this.ducked = false;
    await this.ensureAudioSession();
    await this.resumeAllTracks();
    this.syncAndNotify();
    this.enqueueBackground((): Promise<void> => this.ensureBackground());
  }

  private async pauseAllPlayers(): Promise<void> {
    const entries = Array.from(this.tracks.values());
    for (const entry of entries) {
      const player = entry.player;
      if (player && player.state === 'playing') {
        try {
          await player.pause();
          entry.state = 'paused';
        } catch (_) {}
      } else if (entry.state === 'playing' || entry.state === 'loading') {
        entry.state = 'paused';
      }
    }
  }

  private async resumeAllTracks(): Promise<void> {
    const entries = Array.from(this.tracks.values());
    for (const entry of entries) {
      const player = entry.player;
      const st = player?.state || '';
      if (player && st === 'playing') {
        entry.state = 'playing';
        this.applyTrackVolume(entry);
        continue;
      }
      if (player && (st === 'paused' || st === 'prepared' || st === 'completed')) {
        try {
          this.applyTrackVolume(entry);
          await player.play();
          entry.state = 'playing';
          entry.error = '';
          continue;
        } catch (_) {
          // 播放器被系统回收或处于异常状态时重建。
        }
      }
      try {
        await this.startTrackPlayer(entry);
      } catch (error) {
        entry.state = 'error';
        entry.error = error instanceof Error ? error.message : String(error);
      }
    }
  }

  private async stopAllInternal(): Promise<void> {
    const prevOwner = this.ownerPluginId;
    this.clearTimer();
    this.clearPrimaryPendingTimer();
    this.userPaused = false;
    this.pausedByFollow = false;
    this.pausedByInterrupt = false;
    this.ducked = false;
    const entries = Array.from(this.tracks.values());
    this.tracks.clear();
    this.ownerPluginId = '';
    this.ownerPluginName = '';
    for (const entry of entries) {
      await this.releaseTrackEntry(entry);
    }
    this.releaseAudioSession();
    this.publishAppStorage();
    if (prevOwner && this.stateListener) {
      try {
        this.stateListener(prevOwner, this.getState(prevOwner));
      } catch (_) {}
    }
    await this.enqueueBackground((): Promise<void> => this.releaseBackground());
  }

  private async startTrackPlayer(entry: AmbientTrackEntry): Promise<void> {
    const gen = ++entry.generation;
    await this.releaseTrackPlayerOnly(entry);
    if (!this.tracks.has(entry.id) || entry.generation !== gen) return;

    const player = await media.createAVPlayer();
    if (!this.tracks.has(entry.id) || entry.generation !== gen) {
      try { await player.release(); } catch (_) {}
      return;
    }
    entry.player = player;
    entry.state = 'loading';
    entry.error = '';

    player.on('stateChange', (state: string): void => {
      if (entry.generation !== gen || entry.player !== player) return;
      if (state === 'playing') {
        entry.state = 'playing';
        entry.error = '';
        this.syncAndNotify();
      } else if (state === 'paused') {
        entry.state = 'paused';
        this.syncAndNotify();
      } else if (state === 'completed') {
        entry.state = entry.loop ? 'playing' : 'stopped';
        this.syncAndNotify();
      }
    });

    player.on('error', (err: Error): void => {
      if (entry.generation !== gen || entry.player !== player) return;
      entry.state = 'error';
      entry.error = err.message || String(err);
      this.syncAndNotify();
    });

    player.on('audioInterrupt', (event: audio.InterruptEvent): void => {
      if (entry.generation !== gen || entry.player !== player) return;
      this.handleExternalInterrupt(event.hintType);
    });

    if (entry.source.kind === 'file') {
      const file = fs.openSync(entry.source.location, fs.OpenMode.READ_ONLY);
      entry.localFile = file;
      const stat = fs.statSync(entry.source.location);
      player.fdSrc = { fd: file.fd, offset: 0, length: stat.size };
    } else {
      const emptyHeaders: Record<string, string> = {};
      const mediaSource = media.createMediaSourceWithUrl(entry.source.location, entry.source.headers || emptyHeaders);
      await player.setMediaSource(mediaSource);
    }

    await this.waitForInitialized(player, entry, gen);
    if (!this.tracks.has(entry.id) || entry.generation !== gen || entry.player !== player) return;

    player.audioRendererInfo = {
      usage: audio.StreamUsage.STREAM_USAGE_MUSIC,
      rendererFlags: 0
    };

    await player.prepare();
    if (!this.tracks.has(entry.id) || entry.generation !== gen || entry.player !== player) return;
    await this.waitForPrepared(player, entry, gen);
    if (!this.tracks.has(entry.id) || entry.generation !== gen || entry.player !== player) return;

    // audioInterruptMode 只能在 prepared/playing/paused/completed 状态设置，且需在首次 play() 前生效；
    // 提前在 initialized 赋值会触发原生 5400102 异步 error 回调。
    try {
      player.audioInterruptMode = audio.InterruptMode.SHARE_MODE;
    } catch (_) {}
    try {
      player.loop = entry.loop;
    } catch (_) {}
    this.applyTrackVolume(entry);

    if (this.isEffectivelyPaused()) {
      entry.state = 'paused';
      return;
    }
    await player.play();
    if (entry.generation === gen && entry.player === player) {
      entry.state = 'playing';
    }
  }

  private async releaseTrackEntry(entry: AmbientTrackEntry): Promise<void> {
    entry.generation++;
    await this.releaseTrackPlayerOnly(entry);
    entry.state = 'stopped';
  }

  private async releaseTrackPlayerOnly(entry: AmbientTrackEntry): Promise<void> {
    const player = entry.player;
    entry.player = null;
    if (player) {
      try {
        if (player.state === 'playing' || player.state === 'paused' || player.state === 'prepared' ||
          player.state === 'completed') {
          await player.stop();
        }
      } catch (_) {}
      try {
        await player.release();
      } catch (_) {}
    }
    const file = entry.localFile;
    entry.localFile = null;
    if (file) {
      try { fs.closeSync(file); } catch (_) {}
    }
  }

  private waitForInitialized(player: media.AVPlayer, entry: AmbientTrackEntry, gen: number): Promise<void> {
    if (entry.generation !== gen || player.state === 'initialized' || player.state === 'stopped') {
      return Promise.resolve();
    }
    return new Promise<void>((resolve, reject) => {
      let settled = false;
      const finish = (error?: Error): void => {
        if (settled) return;
        settled = true;
        clearInterval(pollId);
        clearTimeout(timeoutId);
        if (error) reject(error);
        else resolve();
      };
      const pollId = setInterval((): void => {
        if (entry.generation !== gen || entry.player !== player) {
          finish();
          return;
        }
        const st = player.state || '';
        if (st === 'initialized' || st === 'stopped') finish();
        else if (st === 'released' || st === 'error') finish(new Error(`伴音播放器初始化失败：${st}`));
      }, 20);
      const timeoutId = setTimeout((): void => {
        finish(new Error('伴音播放器初始化超时'));
      }, 10000);
      if (player.state === 'initialized' || player.state === 'stopped') finish();
    });
  }

  private isPlayerConfigurableState(state: string): boolean {
    return state === 'prepared' || state === 'playing' || state === 'paused' || state === 'completed';
  }

  private waitForPrepared(player: media.AVPlayer, entry: AmbientTrackEntry, gen: number): Promise<void> {
    if (entry.generation !== gen || this.isPlayerConfigurableState(player.state || '')) {
      return Promise.resolve();
    }
    return new Promise<void>((resolve, reject) => {
      const startedAt = Date.now();
      const pollId = setInterval((): void => {
        const st = player.state || '';
        if (entry.generation !== gen || entry.player !== player || this.isPlayerConfigurableState(st)) {
          clearInterval(pollId);
          resolve();
        } else if (st === 'released' || st === 'error') {
          clearInterval(pollId);
          reject(new Error('伴音音频加载失败'));
        } else if (Date.now() - startedAt > 20000) {
          clearInterval(pollId);
          reject(new Error('伴音音频加载超时'));
        }
      }, 40);
    });
  }

  private applyTrackVolume(entry: AmbientTrackEntry): void {
    const player = entry.player;
    if (!player || !this.isPlayerConfigurableState(player.state || '')) return;
    const eff = this.clampVolume(entry.volume * this.masterVolume * (this.ducked ? 0.35 : 1));
    try {
      player.setVolume(eff);
    } catch (_) {}
  }

  private clampVolume(value: number): number {
    if (!Number.isFinite(value)) return 0.6;
    return Math.max(0, Math.min(1, value));
  }

  private handleExternalInterrupt(hint: audio.InterruptHint): void {
    if (this.tracks.size === 0) return;
    if (hint === audio.InterruptHint.INTERRUPT_HINT_DUCK) {
      this.ducked = true;
      this.tracks.forEach((entry: AmbientTrackEntry): void => this.applyTrackVolume(entry));
      return;
    }
    if (hint === audio.InterruptHint.INTERRUPT_HINT_UNDUCK) {
      this.ducked = false;
      this.tracks.forEach((entry: AmbientTrackEntry): void => this.applyTrackVolume(entry));
      return;
    }
    if (hint === audio.InterruptHint.INTERRUPT_HINT_PAUSE || hint === audio.InterruptHint.INTERRUPT_HINT_STOP) {
      if (this.userPaused || this.pausedByInterrupt) return;
      this.pausedByInterrupt = true;
      this.pauseAllPlayers().then((): void => {
        this.syncAndNotify();
        this.enqueueBackground((): Promise<void> => this.updateFallbackState());
      }).catch((): void => {});
      return;
    }
    if (hint === audio.InterruptHint.INTERRUPT_HINT_RESUME) {
      this.ducked = false;
      if (!this.pausedByInterrupt || this.userPaused || this.pausedByFollow) {
        this.tracks.forEach((entry: AmbientTrackEntry): void => this.applyTrackVolume(entry));
        return;
      }
      this.pausedByInterrupt = false;
      this.resumeAllTracks().then((): void => {
        this.syncAndNotify();
        this.enqueueBackground((): Promise<void> => this.updateFallbackState());
      }).catch((): void => {});
    }
  }

  private async ensureAudioSession(): Promise<void> {
    if (this.audioSessionActive) return;
    this.audioSessionActive = true;
    TtsAudioSession.addHintListener(this.sessionHintListener);
    TtsAudioSession.addOutputLostListener(this.outputLostListener);
    await TtsAudioSession.acquire(AMBIENT_SESSION_OWNER);
  }

  private releaseAudioSession(): void {
    if (!this.audioSessionActive) return;
    this.audioSessionActive = false;
    TtsAudioSession.removeHintListener(this.sessionHintListener);
    TtsAudioSession.removeOutputLostListener(this.outputLostListener);
    TtsAudioSession.release(AMBIENT_SESSION_OWNER);
  }

  private applyTimer(minutes: number): void {
    this.clearTimer();
    const clean = Math.max(0, Math.min(480, Math.round(minutes || 0)));
    if (clean <= 0) return;
    this.timerMinutes = clean;
    this.timerEndAt = Date.now() + clean * 60 * 1000;
    this.timerTickId = setInterval((): void => {
      if (this.tracks.size === 0) {
        this.clearTimer();
        return;
      }
      if (this.timerEndAt <= Date.now()) {
        this.clearTimer();
        this.stopAllInternal().catch((): void => {});
        return;
      }
      this.notifyPluginState();
    }, 1000);
  }

  private timerRemainingSeconds(): number {
    if (this.timerEndAt <= 0) return 0;
    return Math.max(0, Math.ceil((this.timerEndAt - Date.now()) / 1000));
  }

  private clearTimer(): void {
    if (this.timerTickId >= 0) clearInterval(this.timerTickId);
    this.timerTickId = -1;
    this.timerMinutes = 0;
    this.timerEndAt = 0;
  }

  private clearPrimaryPendingTimer(): void {
    if (this.primaryPendingTimerId >= 0) clearTimeout(this.primaryPendingTimerId);
    this.primaryPendingTimerId = -1;
  }

  private summaryText(): string {
    if (this.tracks.size === 0) return '';
    const titles: string[] = [];
    this.tracks.forEach((entry: AmbientTrackEntry): void => {
      if (entry.title) titles.push(entry.title);
    });
    if (titles.length === 0) return this.ownerPluginName || '伴音';
    return titles.slice(0, 3).join(' · ');
  }

  private publishAppStorage(): void {
    AppStorage.setOrCreate(PluginAmbientAudioService.ACTIVE_KEY, this.tracks.size > 0);
    AppStorage.setOrCreate(PluginAmbientAudioService.PAUSED_KEY, this.isEffectivelyPaused());
    AppStorage.setOrCreate(PluginAmbientAudioService.SUMMARY_KEY, this.summaryText());
    AppStorage.setOrCreate(PluginAmbientAudioService.PLUGIN_ID_KEY, this.ownerPluginId);
    AppStorage.setOrCreate(PluginAmbientAudioService.PLUGIN_NAME_KEY, this.ownerPluginName);
  }

  private notifyPluginState(): void {
    if (!this.ownerPluginId || !this.stateListener) return;
    try {
      this.stateListener(this.ownerPluginId, this.getState(this.ownerPluginId));
    } catch (_) {}
  }

  private syncAndNotify(): void {
    this.publishAppStorage();
    this.notifyPluginState();
  }

  private enqueueBackground(task: () => Promise<void>): Promise<void> {
    const next = this.backgroundQueue.then(task);
    this.backgroundQueue = next.catch((error: Error): void => {
      console.warn('[PluginAmbient] background task failed:', error.message);
    });
    return this.backgroundQueue;
  }

  private getUiContext(): common.UIAbilityContext | null {
    return this.contextProvider ? this.contextProvider() : null;
  }

  private async getWantAgent(context: common.UIAbilityContext): Promise<WantAgent> {
    if (this.launchAgent) return this.launchAgent;
    this.launchAgent = await createLaunchAgent(context, AMBIENT_LAUNCH_REQUEST_CODE);
    return this.launchAgent;
  }

  private shouldHoldFallbackSession(): boolean {
    return this.tracks.size > 0 && !ReaderTtsFloatingSession.isActive() && !this.primarySessionPending;
  }

  private async ensureBackground(): Promise<void> {
    const context = this.getUiContext();
    if (this.tracks.size === 0 || !context) return;
    const agent = await this.getWantAgent(context);
    if (this.tracks.size === 0) return;

    if (this.shouldHoldFallbackSession()) {
      if (!this.fallbackSession) {
        await this.startFallbackSession(context, agent);
      } else {
        await this.updateFallbackMetadata();
      }
    } else if (this.fallbackSession) {
      await this.destroyFallbackSession();
    }

    if (this.tracks.size > 0 && !BackgroundPermit.satisfies(AMBIENT_PERMIT_OWNER)) {
      const running = await BackgroundPermit.acquire(context, AMBIENT_PERMIT_OWNER, 'audioPlayback', agent);
      if (!running) {
        console.warn(`[PluginAmbient] background permit pending: ${BackgroundPermit.debugState()}`);
      }
    }
  }

  private async releaseBackground(): Promise<void> {
    if (this.tracks.size > 0) return;
    await this.destroyFallbackSession();
    await BackgroundPermit.release(AMBIENT_PERMIT_OWNER);
  }

  private async startFallbackSession(context: common.UIAbilityContext, agent: WantAgent): Promise<void> {
    if (this.sessionStarting || this.fallbackSession || !this.shouldHoldFallbackSession()) return;
    this.sessionStarting = true;
    try {
      const session = await this.createFallbackAvSession(context);
      if (!this.shouldHoldFallbackSession()) {
        try { await session.destroy(); } catch (_) {}
        return;
      }
      this.fallbackSession = session;
      session.on('play', (): void => {
        this.resumeInternal().catch((): void => {});
      });
      session.on('pause', (): void => {
        this.pauseInternal(true).catch((): void => {});
      });
      session.on('stop', (): void => {
        this.stopAllInternal().catch((): void => {});
      });
      await session.setLaunchAbility(agent);
      await this.writeFallbackMetadata(session);
      await this.writeFallbackState(session);
      await session.activate();
    } catch (error) {
      console.warn('[PluginAmbient] start fallback AVSession failed:', (error as Error).message);
    } finally {
      this.sessionStarting = false;
    }
  }

  private async createFallbackAvSession(context: common.UIAbilityContext): Promise<avSession.AVSession> {
    for (let attempt = 0; ; attempt++) {
      try {
        return await avSession.createAVSession(context, 'LegadoPluginAmbient', 'audio');
      } catch (error) {
        const message = (error as Error).message || '';
        if (attempt >= 3 || !message.includes('existed')) throw error as Error;
        await new Promise<void>((resolve: () => void): number => setTimeout(resolve, 300 * (attempt + 1)));
      }
    }
  }

  private async destroyFallbackSession(): Promise<void> {
    const session = this.fallbackSession;
    this.fallbackSession = null;
    if (!session) return;
    try { session.off('play'); } catch (_) {}
    try { session.off('pause'); } catch (_) {}
    try { session.off('stop'); } catch (_) {}
    try { await session.setAVPlaybackState({ state: avSession.PlaybackState.PLAYBACK_STATE_STOP }); } catch (_) {}
    try { await session.deactivate(); } catch (_) {}
    try { await session.destroy(); } catch (_) {}
  }

  private async updateFallbackMetadata(): Promise<void> {
    const session = this.fallbackSession;
    if (!session || this.tracks.size === 0) return;
    await this.writeFallbackMetadata(session);
    await this.writeFallbackState(session);
  }

  private async updateFallbackState(): Promise<void> {
    const session = this.fallbackSession;
    if (!session || this.tracks.size === 0) return;
    await this.writeFallbackState(session);
  }

  private async writeFallbackMetadata(session: avSession.AVSession): Promise<void> {
    const title = this.summaryText() || '白噪音伴音';
    const sub = this.ownerPluginName || '伴音';
    const metadata: avSession.AVMetadata = {
      assetId: `ambient_${this.ownerPluginId || 'default'}`,
      title: title,
      subtitle: sub,
      artist: sub,
      album: sub
    };
    try {
      await session.setAVMetadata(metadata);
    } catch (_) {}
  }

  private async writeFallbackState(session: avSession.AVSession): Promise<void> {
    const playing = this.tracks.size > 0 && !this.isEffectivelyPaused();
    try {
      await session.setAVPlaybackState({
        state: playing ? avSession.PlaybackState.PLAYBACK_STATE_PLAY : avSession.PlaybackState.PLAYBACK_STATE_PAUSE,
        speed: 1
      });
      if (playing) await session.activate();
    } catch (_) {}
  }
}
