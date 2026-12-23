import { PluginHostDispatcher, PluginRunContext } from '../host/PluginCapabilityGuard';
import { PluginCancelToken, PluginHttpError } from '../host/PluginHostPort';
import { PluginManifest } from '../spec/PluginManifest';

export interface DriverSessionOutcome {
  success: boolean;
  metaJson: string;
  bytes?: ArrayBuffer;
  error: string;
  timedOut: boolean;
  cancelled: boolean;
  cpuMs: number;
  wallMs: number;
  hostWaitMs: number;
  hostCalls: number;
  memoryBytes: number;
}

export interface PluginNativeDriver {
  sessionCreate(
    runtimeKind: 'js' | 'python',
    pluginRoot: string,
    memoryLimitBytes: number,
    stackLimitBytes: number,
    hostTimeoutMs: number,
    onHostCall: (callId: number, method: string, metaJson: string, bytes?: ArrayBuffer) => void
  ): number;
  sessionLoadEntry(sessionId: number, entryRelPath: string, cpuTimeoutMs: number): Promise<DriverSessionOutcome>;
  sessionInvoke(
    sessionId: number,
    exportName: string,
    metaJson: string,
    bytes: Uint8Array | undefined,
    cpuTimeoutMs: number
  ): Promise<DriverSessionOutcome>;
  sessionResolve(
    sessionId: number,
    callId: number,
    ok: boolean,
    metaJson: string,
    bytes?: Uint8Array
  ): boolean;
  sessionCancel(sessionId: number): void;
  sessionRelease(sessionId: number): void;
}

export interface PluginRuntimeMetrics {
  pluginId: string;
  activeSession: boolean;
  totalInvocations: number;
  lastCpuMs: number;
  lastWallMs: number;
  lastHostWaitMs: number;
  lastMemoryBytes: number;
  lastError: string;
}

export interface PluginInvokeOptions {
  cpuTimeoutMs?: number;
  wallTimeoutMs?: number;
  bytes?: Uint8Array;
  /** 是否处于用户前台交互触发上下文；后台管道传 false 以禁用系统保存/分享弹窗。默认 true。 */
  interactive?: boolean;
  /** 正文处理链里的调用（contentProcessor 及其补全函数）：里面不能再要求刷新正文，否则会自己触发自己。 */
  contentPipeline?: boolean;
  /** 取消后这次调用里正在进行的网络请求立即断开，之后的也不再发出；脚本本身照常跑完，好让它存下已有的进度。 */
  cancel?: PluginCancelToken;
}

/** 一次插件函数调用的记录，供调试台查看。 */
export interface PluginInvocationRecord {
  timestamp: number;
  handler: string;
  /** 从发起到结束的总耗时，含排队等并发名额。 */
  durationMs: number;
  queuedMs: number;
  cpuMs: number;
  hostWaitMs: number;
  hostCalls: number;
  interactive: boolean;
  /** 失败原因；成功为空。 */
  error: string;
  /** 因 CPU 或总时长超限被中止。 */
  timedOut: boolean;
}

export interface PluginInvokeResult<T = unknown> {
  data: T;
  bytes?: Uint8Array;
  cpuMs: number;
  wallMs: number;
  hostWaitMs: number;
  memoryBytes: number;
}

interface ManagedSession {
  sessionId: number;
  key: string;
  pluginId: string;
  busy: boolean;
  entryLoaded: boolean;
  lastUsedAt: number;
  idleTimer: ReturnType<typeof setTimeout> | null;
  currentInteractive: boolean;
  currentContentPipeline: boolean;
  currentRun: PluginRunContext | null;
}

interface SessionSlotWaiter {
  pluginId: string;
  resolve: () => void;
  reject: (err: Error) => void;
  timer: ReturnType<typeof setTimeout> | null;
}

export class PluginSessionPool {
  private static driver: PluginNativeDriver | null = null;
  private readonly sessions: Map<string, ManagedSession> = new Map();
  private readonly metrics: Map<string, PluginRuntimeMetrics> = new Map();
  private readonly invocations: Map<string, PluginInvocationRecord[]> = new Map();
  private readonly dispatcher: PluginHostDispatcher;
  private readonly activePerPlugin: Map<string, number> = new Map();
  private activeGlobal: number = 0;
  private readonly waitQueue: SessionSlotWaiter[] = [];
  private runSequence: number = 0;
  private readonly maxConcurrentPerPlugin: number;
  private readonly maxConcurrentGlobal: number;

  private static readonly DEFAULT_MEMORY_LIMIT: number = 64 * 1024 * 1024;
  private static readonly DEFAULT_STACK_LIMIT: number = 1024 * 1024;
  private static readonly DEFAULT_HOST_TIMEOUT_MS: number = 60000;
  private static readonly INTERACTIVE_WEB_HOST_TIMEOUT_MS: number = 300000;
  private static readonly DEFAULT_CPU_TIMEOUT_MS: number = 3000;
  private static readonly DEFAULT_WALL_TIMEOUT_MS: number = 45000;
  private static readonly IDLE_TTL_MS: number = 90000;
  private static readonly MAX_INVOCATION_RECORDS: number = 60;
  static readonly DEFAULT_MAX_CONCURRENT_PER_PLUGIN: number = 4;
  static readonly DEFAULT_MAX_CONCURRENT_GLOBAL: number = 12;

  constructor(
    dispatcher: PluginHostDispatcher,
    maxConcurrentPerPlugin: number = PluginSessionPool.DEFAULT_MAX_CONCURRENT_PER_PLUGIN,
    maxConcurrentGlobal: number = PluginSessionPool.DEFAULT_MAX_CONCURRENT_GLOBAL
  ) {
    this.dispatcher = dispatcher;
    this.maxConcurrentPerPlugin = Math.max(1, Math.floor(maxConcurrentPerPlugin));
    this.maxConcurrentGlobal = Math.max(this.maxConcurrentPerPlugin, Math.floor(maxConcurrentGlobal));
  }

  private canAcquireSlot(pluginId: string): boolean {
    const perPlugin = this.activePerPlugin.get(pluginId) || 0;
    return this.activeGlobal < this.maxConcurrentGlobal && perPlugin < this.maxConcurrentPerPlugin;
  }

  private takeSlot(pluginId: string): void {
    this.activeGlobal++;
    this.activePerPlugin.set(pluginId, (this.activePerPlugin.get(pluginId) || 0) + 1);
  }

  private async acquireSlot(pluginId: string, wallTimeoutMs: number): Promise<void> {
    if (this.canAcquireSlot(pluginId)) {
      this.takeSlot(pluginId);
      return;
    }
    await new Promise<void>((resolve, reject) => {
      const waiter: SessionSlotWaiter = {
        pluginId,
        resolve,
        reject,
        timer: null
      };
      waiter.timer = setTimeout(() => {
        const idx = this.waitQueue.indexOf(waiter);
        if (idx >= 0) this.waitQueue.splice(idx, 1);
        reject(new Error(`插件并发执行已达上限（单插件 ${this.maxConcurrentPerPlugin} / 全局 ${this.maxConcurrentGlobal}），等待超时`));
      }, wallTimeoutMs);
      this.waitQueue.push(waiter);
    });
  }

  private releaseSlot(pluginId: string): void {
    this.activeGlobal = Math.max(0, this.activeGlobal - 1);
    const nextCount = (this.activePerPlugin.get(pluginId) || 1) - 1;
    if (nextCount <= 0) {
      this.activePerPlugin.delete(pluginId);
    } else {
      this.activePerPlugin.set(pluginId, nextCount);
    }
    for (let i = 0; i < this.waitQueue.length; i++) {
      const waiter = this.waitQueue[i];
      if (!this.canAcquireSlot(waiter.pluginId)) continue;
      this.waitQueue.splice(i, 1);
      if (waiter.timer !== null) {
        clearTimeout(waiter.timer);
        waiter.timer = null;
      }
      this.takeSlot(waiter.pluginId);
      waiter.resolve();
      break;
    }
  }

  static setDriver(driver: PluginNativeDriver): void {
    PluginSessionPool.driver = driver;
  }

  private requireDriver(): PluginNativeDriver {
    if (!PluginSessionPool.driver) {
      throw new Error('PluginNativeDriver 未安装');
    }
    return PluginSessionPool.driver;
  }

  getMetrics(pluginId: string): PluginRuntimeMetrics {
    const m = this.metrics.get(pluginId);
    const active = Array.from(this.sessions.values()).some((s) => s.pluginId === pluginId);
    if (!m) {
      return {
        pluginId,
        activeSession: active,
        totalInvocations: 0,
        lastCpuMs: 0,
        lastWallMs: 0,
        lastHostWaitMs: 0,
        lastMemoryBytes: 0,
        lastError: ''
      };
    }
    return { ...m, activeSession: active };
  }

  private sessionKey(manifest: PluginManifest): string {
    return `${manifest.id}@${manifest.version}:${manifest.runtime}`;
  }

  private scheduleIdleRelease(managed: ManagedSession): void {
    if (managed.idleTimer !== null) {
      clearTimeout(managed.idleTimer);
    }
    managed.idleTimer = setTimeout(() => {
      managed.idleTimer = null;
      if (!managed.busy) {
        this.releaseSessionKey(managed.key);
      }
    }, PluginSessionPool.IDLE_TTL_MS);
  }

  releasePlugin(pluginId: string): void {
    for (const [key, session] of this.sessions.entries()) {
      if (session.pluginId === pluginId) {
        this.releaseSessionKey(key);
      }
    }
  }

  onMemoryPressure(): void {
    for (const [key, session] of this.sessions.entries()) {
      if (!session.busy) {
        this.releaseSessionKey(key);
      }
    }
  }

  private releaseSessionKey(key: string): void {
    const managed = this.sessions.get(key);
    if (!managed) return;
    this.sessions.delete(key);
    if (managed.idleTimer !== null) {
      clearTimeout(managed.idleTimer);
      managed.idleTimer = null;
    }
    try {
      this.requireDriver().sessionRelease(managed.sessionId);
    } catch (_) {}
  }

  private createManagedSession(manifest: PluginManifest, pluginDir: string): ManagedSession {
    if (manifest.runtime !== 'js' && manifest.runtime !== 'python') {
      throw new Error(`runtime="${manifest.runtime}" 不支持启动后台脚本会话`);
    }
    const driver = this.requireDriver();
    const key = this.sessionKey(manifest);
    let sessionId = 0;
    const hostTimeoutMs =
      manifest.permissions.includes('webview.verify') || manifest.permissions.includes('file.export') ||
        manifest.permissions.includes('file.import')
        ? PluginSessionPool.INTERACTIVE_WEB_HOST_TIMEOUT_MS
        : PluginSessionPool.DEFAULT_HOST_TIMEOUT_MS;
    const managed: ManagedSession = {
      sessionId: 0,
      key,
      pluginId: manifest.id,
      busy: false,
      entryLoaded: false,
      lastUsedAt: Date.now(),
      idleTimer: null,
      currentInteractive: true,
      currentContentPipeline: false,
      currentRun: null
    };
    sessionId = driver.sessionCreate(
      manifest.runtime,
      pluginDir,
      PluginSessionPool.DEFAULT_MEMORY_LIMIT,
      PluginSessionPool.DEFAULT_STACK_LIMIT,
      hostTimeoutMs,
      (callId: number, method: string, metaJson: string, bytes?: ArrayBuffer) => {
        const u8 = bytes ? new Uint8Array(bytes) : undefined;
        this.dispatcher.dispatch(manifest, pluginDir, method, metaJson, u8, {
          interactive: managed.currentInteractive,
          contentPipeline: managed.currentContentPipeline,
          run: managed.currentRun || undefined
        })
          .then((res) => {
            driver.sessionResolve(sessionId, callId, true, res.metaJson, res.bytes);
          })
          .catch((err: unknown) => {
            const msg = err instanceof Error ? err.message : String(err);
            driver.sessionResolve(sessionId, callId, false, msg);
          });
      }
    );
    managed.sessionId = sessionId;
    return managed;
  }

  async invoke<T = unknown>(
    manifest: PluginManifest,
    pluginDir: string,
    handlerName: string,
    args: Record<string, unknown>,
    options: PluginInvokeOptions = {}
  ): Promise<PluginInvokeResult<T>> {
    const driver = this.requireDriver();
    const cpuTimeout = options.cpuTimeoutMs ?? PluginSessionPool.DEFAULT_CPU_TIMEOUT_MS;
    const wallTimeout = options.wallTimeoutMs ?? PluginSessionPool.DEFAULT_WALL_TIMEOUT_MS;
    const waitStartedAt = Date.now();
    const record: PluginInvocationRecord = {
      timestamp: waitStartedAt,
      handler: handlerName,
      durationMs: 0,
      queuedMs: 0,
      cpuMs: 0,
      hostWaitMs: 0,
      hostCalls: 0,
      interactive: options.interactive !== false,
      error: '',
      timedOut: false
    };
    try {
      await this.acquireSlot(manifest.id, wallTimeout);
    } catch (err) {
      record.queuedMs = Date.now() - waitStartedAt;
      record.error = err instanceof Error ? err.message : String(err);
      record.timedOut = true;
      this.recordInvocation(manifest.id, record);
      throw err;
    }
    record.queuedMs = Date.now() - waitStartedAt;
    if (options.cancel && options.cancel.cancelled) {
      this.releaseSlot(manifest.id);
      record.error = '已取消';
      this.recordInvocation(manifest.id, record);
      throw new PluginHttpError('已取消', 'CANCELLED');
    }
    const remainingWallTimeout = Math.max(1000, wallTimeout - (Date.now() - waitStartedAt));
    const run: PluginRunContext = {
      id: `${manifest.id}#${++this.runSequence}`,
      deadlineAt: Date.now() + remainingWallTimeout,
      cancel: new PluginCancelToken()
    };
    const detachCancel = options.cancel ? options.cancel.onCancel((): void => run.cancel.cancel()) : (): void => {};

    const key = this.sessionKey(manifest);
    let managed: ManagedSession | undefined;
    let ephemeral = false;
    let watchdog: ReturnType<typeof setTimeout> | null = null;
    let wallExpired = false;
    const failure = (out: DriverSessionOutcome, fallback: string): string => wallExpired ?
      `插件函数 ${handlerName} 超过 ${Math.round(wallTimeout / 1000)} 秒没有完成，已中止` : (out.error || fallback);

    try {
      managed = this.sessions.get(key);
      if (!managed) {
        managed = this.createManagedSession(manifest, pluginDir);
        this.sessions.set(key, managed);
      } else if (managed.busy) {
        // Spin up an isolated overflow session if primary is busy on a concurrent call (bounded by acquireSlot)
        managed = this.createManagedSession(manifest, pluginDir);
        ephemeral = true;
      }

      if (managed.idleTimer !== null) {
        clearTimeout(managed.idleTimer);
        managed.idleTimer = null;
      }
      managed.busy = true;
      managed.currentInteractive = options.interactive !== false;
      managed.currentContentPipeline = options.contentPipeline === true;
      managed.currentRun = run;
      managed.lastUsedAt = Date.now();

      watchdog = setTimeout(() => {
        wallExpired = true;
        // 脚本中止后没有人再要这些响应，别让它们继续耗流量。
        run.cancel.cancel();
        try {
          if (managed) driver.sessionCancel(managed.sessionId);
        } catch (_) {}
      }, remainingWallTimeout);

      if (!managed.entryLoaded) {
        const loadOut = await driver.sessionLoadEntry(managed.sessionId, manifest.main, Math.max(cpuTimeout, 5000));
        if (!loadOut.success) {
          const loadError = failure(loadOut, '加载插件入口失败');
          this.recordMetrics(manifest.id, loadOut, loadError);
          record.timedOut = loadOut.timedOut || wallExpired;
          if (!ephemeral) this.releaseSessionKey(key);
          throw new Error(loadError);
        }
        managed.entryLoaded = true;
      }

      const payloadJson = JSON.stringify(args ?? {});
      const outcome = await driver.sessionInvoke(
        managed.sessionId,
        handlerName,
        payloadJson,
        options.bytes,
        cpuTimeout
      );

      record.cpuMs = outcome.cpuMs;
      record.hostWaitMs = outcome.hostWaitMs;
      record.hostCalls = outcome.hostCalls;
      const invokeError = outcome.success ? '' : failure(outcome, `插件函数 ${handlerName} 执行失败`);
      this.recordMetrics(manifest.id, outcome, invokeError);
      if (!outcome.success) {
        record.timedOut = outcome.timedOut || wallExpired;
        if (outcome.timedOut && !ephemeral) {
          this.releaseSessionKey(key);
        }
        throw new Error(invokeError);
      }

      const parsed = outcome.metaJson ? (JSON.parse(outcome.metaJson) as T) : (null as unknown as T);
      return {
        data: parsed,
        bytes: outcome.bytes ? new Uint8Array(outcome.bytes) : undefined,
        cpuMs: outcome.cpuMs,
        wallMs: outcome.wallMs,
        hostWaitMs: outcome.hostWaitMs,
        memoryBytes: outcome.memoryBytes
      };
    } catch (err) {
      record.error = err instanceof Error ? err.message : String(err);
      throw err;
    } finally {
      record.durationMs = Date.now() - waitStartedAt;
      this.recordInvocation(manifest.id, record);
      if (watchdog !== null) clearTimeout(watchdog);
      detachCancel();
      if (managed) {
        managed.busy = false;
        managed.currentRun = null;
        managed.lastUsedAt = Date.now();
        if (ephemeral) {
          try {
            driver.sessionRelease(managed.sessionId);
          } catch (_) {}
        } else if (this.sessions.get(key) === managed) {
          this.scheduleIdleRelease(managed);
        }
      }
      this.releaseSlot(manifest.id);
    }
  }

  /** 最近的调用记录，旧的在前。 */
  getInvocations(pluginId: string): PluginInvocationRecord[] {
    return (this.invocations.get(pluginId) || []).slice();
  }

  clearInvocations(pluginId: string): void {
    this.invocations.delete(pluginId);
  }

  private recordInvocation(pluginId: string, record: PluginInvocationRecord): void {
    const list = this.invocations.get(pluginId) || [];
    record.durationMs = record.durationMs || Date.now() - record.timestamp;
    record.error = record.error.slice(0, 500);
    list.push(record);
    while (list.length > PluginSessionPool.MAX_INVOCATION_RECORDS) list.shift();
    this.invocations.set(pluginId, list);
  }

  private recordMetrics(pluginId: string, out: DriverSessionOutcome, errorText: string): void {
    const prev = this.metrics.get(pluginId);
    this.metrics.set(pluginId, {
      pluginId,
      activeSession: true,
      totalInvocations: (prev?.totalInvocations ?? 0) + 1,
      lastCpuMs: out.cpuMs,
      lastWallMs: out.wallMs,
      lastHostWaitMs: out.hostWaitMs,
      lastMemoryBytes: out.memoryBytes,
      lastError: errorText
    });
  }
}
