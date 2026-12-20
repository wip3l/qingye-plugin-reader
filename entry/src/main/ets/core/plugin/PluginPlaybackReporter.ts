import {
  PluginEngineHost,
  PluginRegistry,
  parsePluginShadowSourceUrl,
  resolveManifestContentSource
} from '@legado/pluginengine';

/** 听书页登记的当前章节；播放器只认书地址和章节号，其余是回传给插件的。 */
export interface PluginPlaybackTrack {
  /** 书源地址 plugin://<插件>/<内容源>；不是插件内容源时不会产生事件。 */
  origin: string;
  bookUrl: string;
  chapterUrl: string;
  chapterIndex: number;
  chapterTitle: string;
  variable: string;
  /** 播的是已下载的本地文件。 */
  offline: boolean;
}

export type PluginPlaybackEventName = 'start' | 'pause' | 'resume' | 'seek' | 'ended' | 'stop' | 'error';

interface QueuedPlaybackEvent {
  pluginId: string;
  sourceId: string;
  attempts: number;
  payload: Record<string, unknown>;
}

interface PlaybackSnapshot {
  track: PluginPlaybackTrack;
  sessionId: string;
  seq: number;
  positionMs: number;
  durationMs: number;
  listenedMs: number;
  speed: number;
}

interface PersistedPlaybackState {
  queue: QueuedPlaybackEvent[];
  active: PlaybackSnapshot | null;
}

/** 一章从开始播放到播完或停止；中途暂停、拖动、换地址重试都算同一次。 */
class PlaybackSession {
  track: PluginPlaybackTrack;
  sessionId: string = PluginPlaybackReporter.newId();
  seq: number = 0;
  positionMs: number = 0;
  durationMs: number = 0;
  speed: number = 1;
  /** 实际播放的时长：不含暂停、缓冲，也不含拖动跳过的部分。 */
  listenedMs: number = 0;
  started: boolean = false;
  /** 最近一次报给插件的状态，用来判断再次播放时要不要报 resume。 */
  reported: string = '';
  playing: boolean = false;
  lastPositionMs: number = 0;
  lastAt: number = 0;
  savedListenedMs: number = 0;

  constructor(track: PluginPlaybackTrack) {
    this.track = track;
  }
}

/**
 * 音频内容源的播放事件：播放器在一处上报状态，这里换算成 start / pause / resume / seek / ended / stop / error，
 * 交给内容源声明的 handlers.playback。
 *
 * 事件先写盘再投递，同一插件按顺序一条条来；插件抛错（例如断网）时保留，隔一段时间重试，重启后接着投。
 * 可能重复投递，插件用 eventId 去重。进程被系统杀掉时来不及报 stop，下次启动按最近一次快照补一条。
 */
export class PluginPlaybackReporter {
  static readonly MAX_QUEUE_PER_PLUGIN: number = 200;
  static readonly MAX_AGE_MS: number = 7 * 86400000;
  private static readonly MAX_ATTEMPTS: number = 100;
  private static readonly RETRY_BASE_MS: number = 30000;
  private static readonly RETRY_MAX_MS: number = 600000;
  private static readonly SEEK_SETTLE_MS: number = 800;
  private static readonly SNAPSHOT_STEP_MS: number = 30000;
  private static readonly FILE: string = 'playback_events.json';

  private static dir: string = '';
  private static loading: Promise<void> = Promise.resolve();
  private static queue: QueuedPlaybackEvent[] = [];
  private static session: PlaybackSession | null = null;
  private static seekFromMs: number = -1;
  private static seekTimer: ReturnType<typeof setTimeout> | null = null;
  private static writing: Promise<void> = Promise.resolve();
  private static dirty: boolean = false;
  private static draining: Set<string> = new Set<string>();
  private static retryTimers: Map<string, ReturnType<typeof setTimeout>> = new Map();

  static newId(): string {
    return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  }

  private static isPluginOrigin(origin: string): boolean {
    return origin.startsWith('plugin://');
  }

  static install(dir: string): void {
    PluginPlaybackReporter.dir = dir;
    PluginPlaybackReporter.loading = PluginPlaybackReporter.load();
    PluginPlaybackReporter.loading.then((): void => PluginPlaybackReporter.drainAll()).catch((): void => {});
    // 插件重新启用后接着投递；卸载后丢掉它的事件。
    PluginRegistry.getInstance().subscribe((): void => PluginPlaybackReporter.drainAll());
  }

  /** 即将播放一章（在播放器 play 之前调用）。同一章换地址重试时沿用原来那次。 */
  static begin(track: PluginPlaybackTrack, startPositionMs: number): void {
    const current = PluginPlaybackReporter.session;
    if (current && current.track.bookUrl === track.bookUrl && current.track.chapterIndex === track.chapterIndex &&
      current.track.origin === track.origin) {
      current.track = track;
      return;
    }
    PluginPlaybackReporter.finish();
    if (!PluginPlaybackReporter.isPluginOrigin(track.origin)) return;
    const session = new PlaybackSession(track);
    session.positionMs = Math.max(0, startPositionMs);
    PluginPlaybackReporter.session = session;
  }

  /** 播放器开始装载一个地址：不是登记过的那一章（视频、插件自己的播放器）就结束上一次。 */
  static onPlayerPlay(bookUrl: string, chapterIndex: number): void {
    const track = PluginPlaybackReporter.session?.track;
    if (track && (track.bookUrl !== bookUrl || track.chapterIndex !== chapterIndex)) PluginPlaybackReporter.finish();
  }

  static onState(state: string): void {
    let session = PluginPlaybackReporter.session;
    if (!session) return;
    if (state === 'playing') {
      if (session.reported === 'ended') {
        // 播完后又从头放：算新的一次。
        session = new PlaybackSession(session.track);
        PluginPlaybackReporter.session = session;
      }
      session.playing = true;
      session.lastPositionMs = session.positionMs;
      session.lastAt = Date.now();
      if (!session.started) {
        session.started = true;
        PluginPlaybackReporter.emit('start');
      } else if (session.reported === 'pause' || session.reported === 'error') {
        PluginPlaybackReporter.emit('resume');
      }
      return;
    }
    session.playing = false;
    if (state === 'idle' || state === 'released') {
      PluginPlaybackReporter.finish();
      return;
    }
    if (!session.started || session.reported === 'ended') return;
    if (state === 'completed') {
      if (session.durationMs > 0) session.positionMs = session.durationMs;
      PluginPlaybackReporter.emit('ended');
    } else if ((state === 'paused' || state === 'stopped') && session.reported !== 'pause' &&
      session.reported !== 'error') {
      PluginPlaybackReporter.emit('pause');
    } else if (state === 'error') {
      PluginPlaybackReporter.onError('');
    }
  }

  static onError(message: string): void {
    const session = PluginPlaybackReporter.session;
    if (!session) return;
    session.playing = false;
    if (!session.started || session.reported === 'ended' || session.reported === 'error') return;
    PluginPlaybackReporter.emit('error', { message: message.slice(0, 300) });
  }

  static onPosition(positionMs: number, durationMs: number, speed: number): void {
    const session = PluginPlaybackReporter.session;
    if (!session || session.reported === 'ended') return;
    if (durationMs > 0) session.durationMs = durationMs;
    session.speed = speed;
    const now = Date.now();
    if (session.playing) {
      // 取“过去的时间”和“播放进度折算的时间”里小的：缓冲时进度不动，拖动时进度乱跳，都不会多算。
      const advanced = (positionMs - session.lastPositionMs) / Math.max(0.1, speed);
      if (advanced > 0) session.listenedMs += Math.min(advanced, Math.max(0, now - session.lastAt));
    }
    session.positionMs = positionMs;
    session.lastPositionMs = positionMs;
    session.lastAt = now;
    if (session.started && session.listenedMs - session.savedListenedMs >= PluginPlaybackReporter.SNAPSHOT_STEP_MS &&
      PluginPlaybackReporter.handlerOf(session.track.origin)) {
      session.savedListenedMs = session.listenedMs;
      PluginPlaybackReporter.save();
    }
  }

  /** 播放位置被改到别处（续播定位、拖动）：从新位置重新计时。 */
  static onReposition(positionMs: number): void {
    const session = PluginPlaybackReporter.session;
    if (!session) return;
    session.positionMs = positionMs;
    session.lastPositionMs = positionMs;
    session.lastAt = Date.now();
  }

  /** 用户拖动或快进快退；连着几次只报一次，起点取第一次之前的位置。在 onReposition 之前调用。 */
  static onSeek(): void {
    const session = PluginPlaybackReporter.session;
    if (!session || !session.started || session.reported === 'ended') return;
    if (PluginPlaybackReporter.seekTimer !== null) clearTimeout(PluginPlaybackReporter.seekTimer);
    else PluginPlaybackReporter.seekFromMs = session.positionMs;
    PluginPlaybackReporter.seekTimer = setTimeout((): void => PluginPlaybackReporter.flushSeek(),
      PluginPlaybackReporter.SEEK_SETTLE_MS);
  }

  /** 离开当前章（切章、停止、播放器给了别人）：放过又没播完的报 stop。 */
  static finish(): void {
    const session = PluginPlaybackReporter.session;
    if (!session) return;
    session.playing = false;
    if (session.started && session.reported !== 'ended') PluginPlaybackReporter.emit('stop');
    PluginPlaybackReporter.cancelSeek();
    PluginPlaybackReporter.session = null;
  }

  private static cancelSeek(): void {
    if (PluginPlaybackReporter.seekTimer !== null) clearTimeout(PluginPlaybackReporter.seekTimer);
    PluginPlaybackReporter.seekTimer = null;
    PluginPlaybackReporter.seekFromMs = -1;
  }

  private static flushSeek(): void {
    if (PluginPlaybackReporter.seekTimer === null) return;
    const fromMs = Math.round(PluginPlaybackReporter.seekFromMs);
    PluginPlaybackReporter.cancelSeek();
    PluginPlaybackReporter.emit('seek', { fromMs });
  }

  private static emit(event: PluginPlaybackEventName, extra: Record<string, unknown> = {}): void {
    const session = PluginPlaybackReporter.session;
    if (!session) return;
    if (event !== 'seek') PluginPlaybackReporter.flushSeek();
    if (event !== 'seek') session.reported = event;
    if (!PluginPlaybackReporter.handlerOf(session.track.origin)) return;
    PluginPlaybackReporter.enqueue(event, PluginPlaybackReporter.snapshot(session), extra);
    session.seq++;
    session.savedListenedMs = session.listenedMs;
    const pluginId = parsePluginShadowSourceUrl(session.track.origin).pluginId;
    PluginPlaybackReporter.save();
    PluginPlaybackReporter.drain(pluginId).catch((): void => {});
  }

  private static snapshot(session: PlaybackSession): PlaybackSnapshot {
    return {
      track: session.track,
      sessionId: session.sessionId,
      seq: session.seq,
      positionMs: Math.round(session.positionMs),
      durationMs: Math.round(session.durationMs),
      listenedMs: Math.round(session.listenedMs),
      speed: session.speed
    };
  }

  private static enqueue(event: PluginPlaybackEventName, from: PlaybackSnapshot,
    extra: Record<string, unknown>): void {
    const source = parsePluginShadowSourceUrl(from.track.origin);
    const payload: Record<string, unknown> = {
      event,
      eventId: PluginPlaybackReporter.newId(),
      sessionId: from.sessionId,
      seq: from.seq,
      bookUrl: from.track.bookUrl,
      chapterUrl: from.track.chapterUrl,
      chapterIndex: from.track.chapterIndex,
      chapterTitle: from.track.chapterTitle,
      variable: from.track.variable,
      positionMs: from.positionMs,
      durationMs: from.durationMs,
      listenedMs: from.listenedMs,
      speed: from.speed,
      offline: from.track.offline,
      timestamp: Date.now()
    };
    for (const key of Object.keys(extra)) payload[key] = extra[key];
    const queue = PluginPlaybackReporter.queue;
    queue.push({ pluginId: source.pluginId, sourceId: source.sourceId, attempts: 0, payload });
    const own = queue.filter((item: QueuedPlaybackEvent): boolean => item.pluginId === source.pluginId);
    if (own.length > PluginPlaybackReporter.MAX_QUEUE_PER_PLUGIN) PluginPlaybackReporter.remove(own[0]);
  }

  private static remove(item: QueuedPlaybackEvent): void {
    const index = PluginPlaybackReporter.queue.indexOf(item);
    if (index >= 0) PluginPlaybackReporter.queue.splice(index, 1);
  }

  /** 内容源声明的播放事件 handler；没装、没启用或没声明时为空串。 */
  private static handlerOf(origin: string): string {
    if (!PluginPlaybackReporter.isPluginOrigin(origin)) return '';
    const source = parsePluginShadowSourceUrl(origin);
    const rec = PluginRegistry.getInstance().getPlugin(source.pluginId);
    if (!rec || !rec.enabled) return '';
    return resolveManifestContentSource(rec.manifest, source.sourceId)?.contribution.handlers.playback || '';
  }

  private static drainAll(): void {
    const ids = new Set<string>(PluginPlaybackReporter.queue.map((item: QueuedPlaybackEvent): string => item.pluginId));
    ids.forEach((id: string): void => {
      PluginPlaybackReporter.drain(id).catch((): void => {});
    });
  }

  private static async drain(pluginId: string): Promise<void> {
    if (PluginPlaybackReporter.draining.has(pluginId) || PluginPlaybackReporter.retryTimers.has(pluginId)) return;
    PluginPlaybackReporter.draining.add(pluginId);
    try {
      await PluginPlaybackReporter.loading;
      const registry = PluginRegistry.getInstance();
      await registry.ensureInitialized();
      while (PluginEngineHost.port().isWebParseEnabled()) {
        const item = PluginPlaybackReporter.queue.find((row: QueuedPlaybackEvent): boolean => row.pluginId === pluginId);
        if (!item) return;
        const rec = registry.getPlugin(pluginId);
        // 停用的先留着，重新启用后再投；卸载了的丢掉。
        if (rec && !rec.enabled) return;
        const contribution = rec ? resolveManifestContentSource(rec.manifest, item.sourceId)?.contribution : undefined;
        const handler = contribution?.handlers.playback || '';
        const expired = Date.now() - Number(item.payload['timestamp']) > PluginPlaybackReporter.MAX_AGE_MS;
        if (!contribution || !handler || expired) {
          PluginPlaybackReporter.remove(item);
          PluginPlaybackReporter.save();
          continue;
        }
        // 先落盘再投递：投到一半进程没了，下次启动还能补上。
        await PluginPlaybackReporter.writing;
        const payload: Record<string, unknown> = { ...item.payload };
        payload['sourceId'] = item.sourceId;
        payload['mediaType'] = contribution.mediaType;
        payload['attempt'] = item.attempts + 1;
        try {
          await registry.invokePlugin<unknown>(pluginId, handler, payload,
            { cpuTimeoutMs: 2000, wallTimeoutMs: 20000, interactive: false });
        } catch (err) {
          item.attempts++;
          const message = err instanceof Error ? err.message : String(err);
          const give = item.attempts >= PluginPlaybackReporter.MAX_ATTEMPTS;
          if (give || item.attempts === 1) {
            registry.appendLog(pluginId, 'warn',
              `播放事件 ${String(item.payload['event'])} 投递失败，${give ? '已放弃' : '稍后重试'}：${message}`);
          }
          if (give) PluginPlaybackReporter.remove(item);
          PluginPlaybackReporter.save();
          if (give) continue;
          PluginPlaybackReporter.retryLater(pluginId, item.attempts);
          return;
        }
        PluginPlaybackReporter.remove(item);
        PluginPlaybackReporter.save();
      }
    } finally {
      PluginPlaybackReporter.draining.delete(pluginId);
    }
  }

  private static retryLater(pluginId: string, attempts: number): void {
    const delay = Math.min(PluginPlaybackReporter.RETRY_MAX_MS,
      PluginPlaybackReporter.RETRY_BASE_MS * Math.pow(2, Math.min(10, attempts - 1)));
    PluginPlaybackReporter.retryTimers.set(pluginId, setTimeout((): void => {
      PluginPlaybackReporter.retryTimers.delete(pluginId);
      PluginPlaybackReporter.drain(pluginId).catch((): void => {});
    }, delay));
  }

  private static async load(): Promise<void> {
    const path = `${PluginPlaybackReporter.dir}/${PluginPlaybackReporter.FILE}`;
    const port = PluginEngineHost.port();
    if (!await port.exists(path)) return;
    try {
      const state = JSON.parse(await port.readFileText(path)) as PersistedPlaybackState;
      const restored = Array.isArray(state.queue) ? state.queue : [];
      // 载入期间新产生的排在后面。
      const fresh = PluginPlaybackReporter.queue;
      PluginPlaybackReporter.queue = restored;
      if (state.active) PluginPlaybackReporter.enqueue('stop', state.active, { recovered: true });
      PluginPlaybackReporter.queue.push(...fresh);
    } catch (err) {
      console.warn('[PluginPlaybackReporter] 读取未投递的播放事件失败:', String(err));
    }
    PluginPlaybackReporter.save();
  }

  /** 连着几次改动合并成一次写盘，写的是动手那一刻的最新状态。 */
  private static save(): void {
    if (PluginPlaybackReporter.dirty || !PluginPlaybackReporter.dir) return;
    PluginPlaybackReporter.dirty = true;
    PluginPlaybackReporter.writing = PluginPlaybackReporter.writing
      .then((): Promise<void> => PluginPlaybackReporter.loading)
      .then(async (): Promise<void> => {
        PluginPlaybackReporter.dirty = false;
        const session = PluginPlaybackReporter.session;
        const active = session && session.started && session.reported !== 'ended' &&
          PluginPlaybackReporter.handlerOf(session.track.origin) ? PluginPlaybackReporter.snapshot(session) : null;
        const state: PersistedPlaybackState = { queue: PluginPlaybackReporter.queue, active };
        const port = PluginEngineHost.port();
        await port.mkdirs(PluginPlaybackReporter.dir);
        await port.writeFileText(`${PluginPlaybackReporter.dir}/${PluginPlaybackReporter.FILE}`, JSON.stringify(state));
      })
      .catch((err: Error): void => {
        PluginPlaybackReporter.dirty = false;
        console.warn('[PluginPlaybackReporter] 保存播放事件失败:', err.message);
      });
  }
}
