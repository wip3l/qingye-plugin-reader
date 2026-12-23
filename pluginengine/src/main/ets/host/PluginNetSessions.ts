import { PluginCancelToken, PluginHttpError, PluginSocketFrame } from './PluginHostPort';

/**
 * 插件手里的长连接（流式响应、WebSocket、边到边取的批量请求）。
 *
 * 后台脚本是同步执行的，没有回调可用，所以一律做成“打开 → 反复读 → 关闭”。句柄跨多次调用有效，
 * 但插件可能忘了关、页面可能直接没了，因此空闲超过一分钟自动关，停用和卸载插件时全部关。
 */
export type PluginNetKind = 'stream' | 'socket' | 'batch';

const KIND_LIMITS: Record<PluginNetKind, number> = { stream: 4, socket: 4, batch: 2 };
const KIND_LABELS: Record<PluginNetKind, string> = { stream: '流式请求', socket: 'WebSocket 连接', batch: '批量请求' };
export const PLUGIN_NET_IDLE_MS: number = 60000;

export class PluginNetHandle<T> {
  readonly id: string;
  readonly pluginId: string;
  readonly kind: PluginNetKind;
  readonly token: PluginCancelToken = new PluginCancelToken();
  value: T | null = null;
  closed: boolean = false;
  busy: number = 0;
  idleTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(id: string, pluginId: string, kind: PluginNetKind) {
    this.id = id;
    this.pluginId = pluginId;
    this.kind = kind;
  }
}

export class PluginNetSessions {
  private readonly handles: Map<string, PluginNetHandle<unknown>> = new Map();
  private sequence: number = 0;

  /** 先占位再去连接：并发打开时数量上限才管得住。连接失败由调用方 close。 */
  reserve<T>(pluginId: string, kind: PluginNetKind): PluginNetHandle<T> {
    let count = 0;
    this.handles.forEach((item: PluginNetHandle<unknown>): void => {
      if (item.pluginId === pluginId && item.kind === kind) count++;
    });
    if (count >= KIND_LIMITS[kind]) {
      throw new Error(`同时打开的${KIND_LABELS[kind]}最多 ${KIND_LIMITS[kind]} 个，请先关闭不用的`);
    }
    const handle = new PluginNetHandle<T>(`${kind}-${++this.sequence}`, pluginId, kind);
    this.handles.set(handle.id, handle);
    return handle;
  }

  attach<T>(handle: PluginNetHandle<T>, value: T): void {
    if (handle.closed) throw new PluginHttpError('请求已取消', 'CANCELLED');
    handle.value = value;
    this.armIdle(handle);
  }

  /** 句柄只认本插件自己的；类型对不上也当作不存在。 */
  async use<T, R>(pluginId: string, id: string, kind: PluginNetKind, work: (value: T, handle: PluginNetHandle<T>) => Promise<R>): Promise<R> {
    const handle = this.handles.get(id) as PluginNetHandle<T> | undefined;
    if (!handle || handle.pluginId !== pluginId || handle.kind !== kind || handle.value === null) {
      throw new PluginHttpError(`${KIND_LABELS[kind]}不存在或已经关闭`, 'CANCELLED');
    }
    handle.busy++;
    this.clearIdle(handle);
    try {
      return await work(handle.value, handle);
    } finally {
      handle.busy--;
      this.armIdle(handle);
    }
  }

  close(pluginId: string, id: string): boolean {
    const handle = this.handles.get(id);
    if (!handle || handle.pluginId !== pluginId) return false;
    this.handles.delete(id);
    handle.closed = true;
    this.clearIdle(handle);
    handle.token.cancel();
    return true;
  }

  closePlugin(pluginId: string): void {
    const ids: string[] = [];
    this.handles.forEach((item: PluginNetHandle<unknown>): void => {
      if (item.pluginId === pluginId) ids.push(item.id);
    });
    for (const id of ids) this.close(pluginId, id);
  }

  private armIdle(handle: PluginNetHandle<unknown>): void {
    if (handle.closed || handle.busy > 0) return;
    this.clearIdle(handle);
    handle.idleTimer = setTimeout((): void => {
      this.close(handle.pluginId, handle.id);
    }, PLUGIN_NET_IDLE_MS);
  }

  private clearIdle(handle: PluginNetHandle<unknown>): void {
    if (handle.idleTimer !== null) clearTimeout(handle.idleTimer);
    handle.idleTimer = null;
  }
}

/** 边到边解的 UTF-8：一个字符被切在两块之间时，留到下一块再出。 */
export class Utf8StreamDecoder {
  private tail: Uint8Array = new Uint8Array(0);
  private started: boolean = false;

  push(chunk: Uint8Array, last: boolean = false): string {
    let bytes = chunk;
    if (this.tail.byteLength > 0) {
      bytes = new Uint8Array(this.tail.byteLength + chunk.byteLength);
      bytes.set(this.tail, 0);
      bytes.set(chunk, this.tail.byteLength);
      this.tail = new Uint8Array(0);
    }
    let pos = 0;
    // 文件头的 BOM 不算正文。
    if (!this.started && bytes.byteLength >= 3) {
      this.started = true;
      if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) pos = 3;
    }
    const parts: string[] = [];
    let units: number[] = [];
    const total = bytes.byteLength;
    while (pos < total) {
      const lead = bytes[pos];
      const size = lead < 0x80 ? 1 : lead >= 0xc2 && lead < 0xe0 ? 2 : lead >= 0xe0 && lead < 0xf0 ? 3 : lead >= 0xf0 && lead < 0xf5 ? 4 : 0;
      let code = 0xfffd;
      let used = 1;
      if (size === 1) {
        code = lead;
      } else if (size > 1) {
        let valid = 1;
        while (valid < size && pos + valid < total && (bytes[pos + valid] & 0xc0) === 0x80) valid++;
        if (valid < size && pos + valid >= total && !last) {
          this.tail = bytes.slice(pos);
          break;
        }
        used = valid;
        if (valid === size) {
          let value = lead & (0xff >> (size + 1));
          for (let i = 1; i < size; i++) value = (value << 6) | (bytes[pos + i] & 0x3f);
          const overlong = (size === 3 && value < 0x800) || (size === 4 && value < 0x10000);
          if (!overlong && value <= 0x10ffff && !(value >= 0xd800 && value <= 0xdfff)) code = value;
        }
      }
      pos += used;
      if (code > 0xffff) {
        units.push(0xd800 + ((code - 0x10000) >> 10), 0xdc00 + ((code - 0x10000) & 0x3ff));
      } else {
        units.push(code);
      }
      if (units.length >= 4096) {
        parts.push(String.fromCharCode(...units));
        units = [];
      }
    }
    if (units.length > 0) parts.push(String.fromCharCode(...units));
    return parts.join('');
  }
}

export interface PluginSseEvent {
  event: string;
  data: string;
  id?: string;
}

/** text/event-stream 按空行分事件；块可以切在任意位置。 */
export class SseParser {
  private static readonly MAX_PENDING_CHARS: number = 2 * 1024 * 1024;
  private buffer: string = '';
  private data: string[] = [];
  private pendingChars: number = 0;
  private event: string = '';
  private lastId: string = '';

  push(text: string, last: boolean = false): PluginSseEvent[] {
    this.buffer += text;
    const out: PluginSseEvent[] = [];
    let start = 0;
    const limit = this.buffer.length;
    for (let i = 0; i < limit; i++) {
      const ch = this.buffer.charCodeAt(i);
      if (ch !== 10 && ch !== 13) continue;
      // 块尾的 \r 后面可能还有 \n，等下一块再断行。
      if (ch === 13 && i + 1 >= limit && !last) break;
      this.line(this.buffer.slice(start, i), out);
      if (ch === 13 && this.buffer.charCodeAt(i + 1) === 10) i++;
      start = i + 1;
    }
    this.buffer = this.buffer.slice(start);
    if (last) {
      // 不少服务结束时不补最后的空行，照样把手里的事件交出去。
      if (this.buffer) this.line(this.buffer, out);
      this.buffer = '';
      this.line('', out);
    }
    if (this.buffer.length + this.pendingChars > SseParser.MAX_PENDING_CHARS) {
      throw new PluginHttpError('单个 SSE 事件超过 2 MiB 上限', 'TOO_LARGE');
    }
    return out;
  }

  private line(line: string, out: PluginSseEvent[]): void {
    if (!line) {
      if (this.data.length > 0) {
        const item: PluginSseEvent = { event: this.event || 'message', data: this.data.join('\n') };
        if (this.lastId) item.id = this.lastId;
        out.push(item);
      }
      this.data = [];
      this.pendingChars = 0;
      this.event = '';
      return;
    }
    if (line.charAt(0) === ':') return;
    const colon = line.indexOf(':');
    const field = colon < 0 ? line : line.slice(0, colon);
    let value = colon < 0 ? '' : line.slice(colon + 1);
    if (value.charAt(0) === ' ') value = value.slice(1);
    if (field === 'data') {
      this.data.push(value);
      this.pendingChars += value.length;
    } else if (field === 'event') {
      this.event = value;
    } else if (field === 'id' && value.indexOf('\0') < 0) {
      this.lastId = value;
    }
  }
}

export interface PluginBatchStreamItem {
  entry: Record<string, unknown>;
  bytes?: Uint8Array;
}

/** 谁先回来先交谁。插件没来取的结果攒到上限就先不发新的，避免一口气把内存占满。 */
export class PluginBatchStream {
  private static readonly MAX_UNREAD_BYTES: number = 16 * 1024 * 1024;
  readonly total: number;
  private readonly concurrency: number;
  private readonly run: (index: number, token: PluginCancelToken) => Promise<PluginBatchStreamItem>;
  private readonly token: PluginCancelToken;
  private readonly ready: PluginBatchStreamItem[] = [];
  private unreadBytes: number = 0;
  private nextIndex: number = 0;
  private active: number = 0;
  private delivered: number = 0;
  private wakers: (() => void)[] = [];

  constructor(total: number, concurrency: number, token: PluginCancelToken,
    run: (index: number, token: PluginCancelToken) => Promise<PluginBatchStreamItem>) {
    this.total = total;
    this.concurrency = concurrency;
    this.token = token;
    this.run = run;
    token.onCancel((): void => {
      this.ready.length = 0;
      this.notify();
    });
    this.pump();
  }

  /** 还没交给插件的条数。 */
  pending(): number {
    return this.token.cancelled ? 0 : this.total - this.delivered;
  }

  async next(timeoutMs: number): Promise<PluginBatchStreamItem | null> {
    if (this.ready.length === 0 && this.pending() > 0 && timeoutMs > 0) {
      await new Promise<void>((resolve: () => void): void => {
        const timer = setTimeout(resolve, timeoutMs);
        this.wakers.push((): void => {
          clearTimeout(timer);
          resolve();
        });
      });
    }
    const item = this.ready.shift();
    if (!item) return null;
    this.delivered++;
    this.unreadBytes -= item.bytes ? item.bytes.byteLength : 0;
    this.pump();
    return item;
  }

  private pump(): void {
    while (!this.token.cancelled && this.active < this.concurrency && this.nextIndex < this.total &&
      this.unreadBytes < PluginBatchStream.MAX_UNREAD_BYTES) {
      const index = this.nextIndex++;
      this.active++;
      this.run(index, this.token).then((item: PluginBatchStreamItem): void => {
        this.active--;
        if (this.token.cancelled) return;
        this.ready.push(item);
        this.unreadBytes += item.bytes ? item.bytes.byteLength : 0;
        this.notify();
        this.pump();
      }).catch((): void => {
        this.active--;
        this.delivered++;
        this.notify();
        this.pump();
      });
    }
  }

  private notify(): void {
    const list = this.wakers;
    this.wakers = [];
    for (const wake of list) wake();
  }
}

/** WebSocket 帧拆成“描述 + 一整块二进制”，过桥时不必转 Base64。 */
export function packSocketFrames(frames: PluginSocketFrame[]): { list: Record<string, unknown>[]; bytes?: Uint8Array } {
  let total = 0;
  for (const frame of frames) total += frame.bytes ? frame.bytes.byteLength : 0;
  const all = new Uint8Array(total);
  let offset = 0;
  const list = frames.map((frame: PluginSocketFrame): Record<string, unknown> => {
    if (!frame.bytes) return { text: frame.text || '' };
    all.set(frame.bytes, offset);
    const item: Record<string, unknown> = { offset, length: frame.bytes.byteLength };
    offset += frame.bytes.byteLength;
    return item;
  });
  return total > 0 ? { list, bytes: all } : { list };
}
