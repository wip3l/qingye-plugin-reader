import http from '@ohos.net.http';
import webSocket from '@ohos.net.webSocket';
import deviceInfo from '@ohos.deviceInfo';
import util from '@ohos.util';
import { CookieStore, HttpClient, TlsTrustStore } from '@legado/sourceengine';
import {
  PluginHttpError,
  pluginHttpErrorCode,
  PluginHttpRequest,
  PluginHttpResponse,
  PluginHttpStream,
  PluginSocket,
  PluginSocketFrame,
  PluginSocketOpenSpec,
  PluginSocketRead
} from '@legado/pluginengine';

// 请求拦截器与 maxRedirects 在旧系统的声明里没有，运行时取用。
const httpDynamic: any = http;
const MAX_UNREAD_BYTES: number = 8 * 1024 * 1024;
const MAX_UNREAD_SOCKET_BYTES: number = 16 * 1024 * 1024;
/** 响应头先到、正文还没完时，等这么久看看是不是一个很短的响应：是的话能拿到真实状态码。 */
const STATUS_GRACE_MS: number = 150;
const STATUS_GRACE_SIZED_MS: number = 3000;
const STATUS_GRACE_MAX_LENGTH: number = 64 * 1024;

function findHeader(headers: Record<string, string>, name: string): string {
  const lower = name.toLowerCase();
  for (const key of Object.keys(headers || {})) {
    if (key.toLowerCase() === lower) return String(headers[key] ?? '');
  }
  return '';
}

/** 个别系统版本把状态行也放进响应头表里（键形如 "HTTP/1.1 200 OK"）。 */
function statusLineCode(headers: Record<string, string>): number {
  let code = 0;
  for (const key of Object.keys(headers)) {
    const match = /^http\/[\d.]+\s+(\d{3})\b/i.exec(key.trim());
    if (match) code = Number(match[1]);
  }
  return code;
}

function normalizeHeaders(raw: Object): Record<string, string> {
  const out: Record<string, string> = {};
  if (!raw || typeof raw !== 'object') return out;
  const source = raw as Record<string, unknown>;
  for (const key of Object.keys(source)) {
    const value = source[key];
    if (value === undefined || value === null) continue;
    out[key] = Array.isArray(value) ? value.map(String).join(', ') : String(value);
  }
  return out;
}

function errorText(error: unknown): string {
  if (error instanceof Error && error.message) return error.message;
  const record = error as Record<string, unknown>;
  const message = record && typeof record === 'object' ? String(record['message'] ?? record['data'] ?? '') : String(error ?? '');
  const code = record && typeof record === 'object' ? record['code'] : undefined;
  return `${message || '网络请求失败'}${code !== undefined ? ` (${String(code)})` : ''}`;
}

/** 系统错误对象的 code 里才有 2300000 + curl 错误码，拼进文字后按统一规则归类。 */
function httpError(error: unknown): PluginHttpError {
  if (error instanceof PluginHttpError) return error;
  const code = error && typeof error === 'object' ? (error as Record<string, unknown>)['code'] : undefined;
  let message = errorText(error);
  if (code !== undefined && message.indexOf(String(code)) < 0) message += ` (${String(code)})`;
  return new PluginHttpError(message, pluginHttpErrorCode(new Error(message)));
}

function requestMethod(method?: string): http.RequestMethod {
  switch ((method || 'GET').toUpperCase()) {
    case 'POST': return http.RequestMethod.POST;
    case 'PUT': return http.RequestMethod.PUT;
    case 'DELETE': return http.RequestMethod.DELETE;
    case 'HEAD': return http.RequestMethod.HEAD;
    default: return http.RequestMethod.GET;
  }
}

function cookieSource(pluginId: string): string {
  return `plugin://${pluginId}`;
}

function withCookie(pluginId: string, url: string, headers: Record<string, string>, useJar: boolean): Record<string, string> {
  if (!useJar || findHeader(headers, 'cookie')) return headers;
  const jar = CookieStore.forSource(cookieSource(pluginId));
  const cookie = jar.getRequestCookie ? jar.getRequestCookie(url) : jar.getCookie(url);
  if (cookie) headers['Cookie'] = cookie;
  return headers;
}

function saveCookies(pluginId: string, req: PluginHttpRequest, headers: Record<string, string>): void {
  const value = req.useCookieJar === false ? '' : findHeader(headers, 'set-cookie');
  if (!value) return;
  const jar = CookieStore.forSource(cookieSource(pluginId));
  jar.setCookies(req.url, value);
  jar.saveAsync();
}

function buildOptions(pluginId: string, req: PluginHttpRequest, timeoutMs: number): http.HttpRequestOptions {
  const headers: Record<string, string> = {
    'User-Agent': HttpClient.DEFAULT_USER_AGENT,
    'Accept': '*/*',
    'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8'
  };
  const own = req.headers || {};
  for (const name of Object.keys(own)) {
    for (const key of Object.keys(headers)) if (key.toLowerCase() === name.toLowerCase()) delete headers[key];
    headers[name] = String(own[name]);
  }
  const method = requestMethod(req.method);
  const options: any = {
    method,
    header: withCookie(pluginId, req.url, headers, req.useCookieJar !== false),
    connectTimeout: Math.min(timeoutMs, 30000),
    readTimeout: timeoutMs,
    // 每一跳都由引擎核对白名单后重新发起；挂不上拦截器时靠它停住（API 23 起）。
    maxRedirects: 0
  };
  if (method !== http.RequestMethod.GET && method !== http.RequestMethod.HEAD) {
    if (req.bodyBytes) {
      options.extraData = req.bodyBytes.buffer.slice(
        req.bodyBytes.byteOffset, req.bodyBytes.byteOffset + req.bodyBytes.byteLength);
    } else if (typeof req.body === 'string') {
      options.extraData = req.body;
    } else if (req.body && typeof req.body === 'object') {
      options.extraData = JSON.stringify(req.body);
      if (!findHeader(headers, 'content-type')) headers['Content-Type'] = 'application/json; charset=utf-8';
    } else {
      options.extraData = '';
    }
  }
  if (req.httpVersion === '1.1') options.usingProtocol = http.HttpProtocol.HTTP1_1;
  if (req.bypassProxy) options.usingProxy = false;
  if (req.noStore) options.usingCache = false;
  if (TlsTrustStore.isTrustedUrl(req.url)) options.remoteValidation = 'skip';
  return options as http.HttpRequestOptions;
}

/** 让系统停在 3xx，由引擎逐跳核对（API 22+；做不到时由 maxRedirects 兜底）。 */
function stopAtRedirects(client: http.HttpRequest): void {
  if (deviceInfo.sdkApiVersion < 22) return;
  try {
    const chain = new httpDynamic.HttpInterceptorChain();
    chain.addChain([{
      interceptorType: httpDynamic.InterceptorType.REDIRECTION,
      interceptorHandle: async (): Promise<boolean> => false
    }]);
    chain.apply(client);
  } catch (_) {
  }
}

function decodeBody(bytes: Uint8Array, contentType: string): string {
  const decode = (charset: string): string => {
    const name = charset.toLowerCase().replace(/["']/g, '').trim();
    const label = name === 'gbk' || name === 'gb2312' ? 'gb18030' : name || 'utf-8';
    try {
      return util.TextDecoder.create(label).decodeToString(bytes);
    } catch (_) {
      return util.TextDecoder.create('utf-8').decodeToString(bytes);
    }
  };
  if (bytes.byteLength === 0) return '';
  const declared = /charset\s*=\s*([^;\s]+)/i.exec(contentType);
  if (declared) return decode(declared[1]);
  const text = decode('utf-8');
  const meta = /<meta[^>]+charset\s*=\s*["']?\s*([A-Za-z0-9_-]+)/i.exec(text.substring(0, 4096));
  return meta && !/^utf-?8$/i.test(meta[1]) ? decode(meta[1]) : text;
}

class HttpStream implements PluginHttpStream {
  headers: Record<string, string> = {};
  finalUrl: string = '';
  private readonly client: http.HttpRequest;
  private chunks: Uint8Array[] = [];
  private unread: number = 0;
  private code: number = 0;
  private ended: boolean = false;
  private failure: PluginHttpError | null = null;
  private wakers: (() => void)[] = [];
  private deadline: number = -1;
  private released: boolean = false;
  /** 被重定向上限拦下时系统按错误结束，但 Location 已经在响应头里。 */
  private headersReady: boolean = false;

  constructor(client: http.HttpRequest) {
    this.client = client;
  }

  status(): number {
    return this.code;
  }

  async open(url: string, options: http.HttpRequestOptions, timeoutMs: number): Promise<void> {
    this.deadline = setTimeout((): void => {
      this.fail(new PluginHttpError('请求超时 (2300028)', 'TIMEOUT'));
    }, timeoutMs);
    this.client.on('headersReceive', (raw: Object): void => {
      this.headers = normalizeHeaders(raw);
      this.headersReady = true;
      this.code = statusLineCode(this.headers);
      this.wake();
    });
    this.client.on('dataReceive', (chunk: ArrayBuffer): void => {
      if (this.ended || !chunk || chunk.byteLength === 0) return;
      this.chunks.push(new Uint8Array(chunk.slice(0)));
      this.unread += chunk.byteLength;
      // 插件一直不来取：断开，而不是把整个响应攒在内存里。
      if (this.unread > MAX_UNREAD_BYTES) {
        this.fail(new PluginHttpError('响应积压超过 8 MiB 没有读取，已断开', 'TOO_LARGE'));
      }
      this.wake();
    });
    this.client.requestInStream(url, options).then((code: number): void => {
      if (this.ended) return;
      this.code = code;
      this.finish();
    }).catch((error: Object): void => {
      if (this.ended) return;
      const failure = httpError(error);
      if (failure.code === 'REDIRECT' && findHeader(this.headers, 'location')) {
        if (this.code < 300 || this.code >= 400) this.code = 302;
        this.finish();
        return;
      }
      this.fail(failure);
    });
    while (!this.headersReady && !this.ended) await this.wait(timeoutMs);
    if (this.failure && this.chunks.length === 0) throw this.failure;
    await this.settleStatus();
  }

  /** 系统到响应结束才给状态码。重定向和很短的响应（多半是报错）值得等一下。 */
  private async settleStatus(): Promise<void> {
    if (this.code > 0 || this.ended) return;
    if (/text\/event-stream/i.test(findHeader(this.headers, 'content-type'))) return;
    const length = findHeader(this.headers, 'content-length');
    const short = findHeader(this.headers, 'location') !== '' ||
      (length !== '' && Number(length) <= STATUS_GRACE_MAX_LENGTH);
    const until = Date.now() + (short ? STATUS_GRACE_SIZED_MS : STATUS_GRACE_MS);
    while (!this.ended && Date.now() < until) await this.wait(until - Date.now());
  }

  async read(timeoutMs: number, maxBytes: number): Promise<Uint8Array | null> {
    if (this.chunks.length === 0 && !this.ended && timeoutMs > 0) await this.wait(timeoutMs);
    if (this.chunks.length === 0) {
      if (this.failure) throw this.failure;
      return this.ended ? null : new Uint8Array(0);
    }
    const taken: Uint8Array[] = [];
    let size = 0;
    while (this.chunks.length > 0 && size < maxBytes) {
      const chunk = this.chunks[0];
      const room = maxBytes - size;
      if (chunk.byteLength <= room) {
        taken.push(chunk);
        size += chunk.byteLength;
        this.chunks.shift();
      } else {
        taken.push(chunk.subarray(0, room));
        this.chunks[0] = chunk.subarray(room);
        size += room;
      }
    }
    this.unread -= size;
    if (taken.length === 1) return taken[0].slice();
    const out = new Uint8Array(size);
    let offset = 0;
    for (const chunk of taken) {
      out.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return out;
  }

  close(): void {
    if (!this.ended) this.failure = new PluginHttpError('请求已取消', 'CANCELLED');
    this.finish();
    this.chunks = [];
    this.unread = 0;
  }

  private fail(error: PluginHttpError): void {
    if (this.ended) return;
    this.failure = error;
    this.finish();
  }

  private finish(): void {
    this.ended = true;
    this.release();
    this.wake();
  }

  private release(): void {
    if (this.released) return;
    this.released = true;
    if (this.deadline >= 0) clearTimeout(this.deadline);
    try { this.client.off('headersReceive'); } catch (_) {}
    try { this.client.off('dataReceive'); } catch (_) {}
    try { this.client.destroy(); } catch (_) {}
  }

  private wake(): void {
    const list = this.wakers;
    this.wakers = [];
    for (const fn of list) fn();
  }

  private wait(timeoutMs: number): Promise<void> {
    return new Promise<void>((resolve: () => void): void => {
      const timer = setTimeout(resolve, Math.max(1, timeoutMs));
      this.wakers.push((): void => {
        clearTimeout(timer);
        resolve();
      });
    });
  }
}

class SocketSession implements PluginSocket {
  private readonly client: webSocket.WebSocket;
  private frames: PluginSocketFrame[] = [];
  private unread: number = 0;
  private closed: boolean = false;
  private code: number | undefined = undefined;
  private reason: string = '';
  private error: string = '';
  private wakers: (() => void)[] = [];

  constructor(client: webSocket.WebSocket) {
    this.client = client;
  }

  async open(url: string, options: webSocket.WebSocketRequestOptions, timeoutMs: number): Promise<void> {
    await new Promise<void>((resolve: () => void, reject: (reason: Error) => void): void => {
      const timer = setTimeout((): void => {
        this.finish('连接超时');
        reject(new PluginHttpError('WebSocket 连接超时', 'TIMEOUT'));
      }, timeoutMs);
      const failed = (error: unknown): void => {
        clearTimeout(timer);
        this.finish(errorText(error));
        reject(new PluginHttpError(`WebSocket 连接失败：${errorText(error)}`, 'CONNECT'));
      };
      this.client.on('open', (error: Object): void => {
        // 成功时系统也会带一个 code 为 0 的错误对象。
        const code = error ? Number((error as Record<string, unknown>)['code'] ?? 0) : 0;
        if (code !== 0) {
          failed(error);
          return;
        }
        clearTimeout(timer);
        resolve();
      });
      this.client.on('message', (_error: Object, value: string | ArrayBuffer): void => this.receive(value));
      this.client.on('close', (_error: Object, value: webSocket.CloseResult): void => {
        this.code = value ? value.code : undefined;
        this.reason = value ? value.reason || '' : '';
        clearTimeout(timer);
        this.finish('');
        reject(new PluginHttpError('WebSocket 在握手时被关闭', 'CONNECT'));
      });
      this.client.on('error', (error: Error): void => failed(error));
      this.client.connect(url, options).catch(failed);
    });
  }

  async send(data: string | Uint8Array): Promise<void> {
    if (this.closed) throw new PluginHttpError('WebSocket 已经关闭', 'CANCELLED');
    const payload = typeof data === 'string' ? data :
      data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) as ArrayBuffer;
    try {
      await this.client.send(payload);
    } catch (error) {
      throw new PluginHttpError(`WebSocket 发送失败：${errorText(error)}`, 'NETWORK');
    }
  }

  async read(timeoutMs: number): Promise<PluginSocketRead> {
    if (this.frames.length === 0 && !this.closed && timeoutMs > 0) {
      await new Promise<void>((resolve: () => void): void => {
        const timer = setTimeout(resolve, timeoutMs);
        this.wakers.push((): void => {
          clearTimeout(timer);
          resolve();
        });
      });
    }
    const frames = this.frames;
    this.frames = [];
    this.unread = 0;
    const out: PluginSocketRead = { frames, closed: this.closed };
    if (this.closed) {
      if (this.code !== undefined) out.code = this.code;
      if (this.reason) out.reason = this.reason;
      if (this.error) out.error = this.error;
    }
    return out;
  }

  close(): void {
    this.finish('');
    this.frames = [];
  }

  private receive(value: string | ArrayBuffer): void {
    if (this.closed) return;
    if (typeof value === 'string') {
      this.frames.push({ text: value });
      this.unread += value.length;
    } else {
      this.frames.push({ bytes: new Uint8Array(value.slice(0)) });
      this.unread += value.byteLength;
    }
    if (this.unread > MAX_UNREAD_SOCKET_BYTES) this.finish('收到的消息积压超过 16 MiB 没有读取，已断开');
    this.wake();
  }

  private finish(error: string): void {
    if (this.closed) return;
    this.closed = true;
    this.error = error;
    this.client.close().catch((): void => {});
    this.wake();
  }

  private wake(): void {
    const list = this.wakers;
    this.wakers = [];
    for (const fn of list) fn();
  }
}

/**
 * 插件专用的网络通道：流式响应、WebSocket，以及带协议版本、直连、不缓存选项的普通请求。
 * 不带这些选项的请求仍走书源引擎的 HttpClient。重定向一律不跟随，交给插件引擎逐跳核对域名。
 */
export class PluginHttpTransport {
  /** 普通请求带了只有这里支持的选项。 */
  static handles(req: PluginHttpRequest): boolean {
    return req.httpVersion !== undefined || req.bypassProxy === true || req.noStore === true;
  }

  static async open(pluginId: string, req: PluginHttpRequest, maxTimeoutMs: number = 600000): Promise<PluginHttpStream> {
    const timeoutMs = Math.min(Math.max(req.timeoutMs ?? 120000, 1000), maxTimeoutMs);
    const client = http.createHttp();
    stopAtRedirects(client);
    const stream = new HttpStream(client);
    const detach = req.cancel ? req.cancel.onCancel((): void => stream.close()) : (): void => {};
    try {
      await stream.open(req.url, buildOptions(pluginId, req, timeoutMs), timeoutMs);
    } catch (error) {
      stream.close();
      throw httpError(error);
    } finally {
      detach();
    }
    stream.finalUrl = req.url;
    saveCookies(pluginId, req, stream.headers);
    return stream;
  }

  static async request(pluginId: string, req: PluginHttpRequest): Promise<PluginHttpResponse> {
    if (req.truncateOnLimit === true || req.returnPartialOnTimeout === true) return await PluginHttpTransport.slice(pluginId, req);
    const timeoutMs = Math.min(Math.max(req.timeoutMs ?? 20000, 1000), 60000);
    const limit = req.maxBytes && req.maxBytes > 0 ? req.maxBytes : 20 * 1024 * 1024;
    const client = http.createHttp();
    stopAtRedirects(client);
    let expired = false;
    const timer = setTimeout((): void => {
      expired = true;
      try { client.destroy(); } catch (_) {}
    }, timeoutMs + 2000);
    const detach = req.cancel ? req.cancel.onCancel((): void => {
      try { client.destroy(); } catch (_) {}
    }) : (): void => {};
    try {
      const options: any = buildOptions(pluginId, req, timeoutMs);
      options.expectDataType = http.HttpDataType.ARRAY_BUFFER;
      options.maxLimit = limit;
      const resp = await client.request(req.url, options as http.HttpRequestOptions);
      const headers = normalizeHeaders((resp.header || {}) as Object);
      saveCookies(pluginId, req, headers);
      const bytes = resp.result instanceof ArrayBuffer ? new Uint8Array(resp.result as ArrayBuffer) :
        new util.TextEncoder().encodeInto(resp.result ? String(resp.result) : '');
      if (bytes.byteLength > limit) throw new PluginHttpError(`响应超过 ${limit} 字节上限`, 'TOO_LARGE');
      const out: PluginHttpResponse = { status: resp.responseCode, headers, text: '', finalUrl: req.url };
      if (req.responseType === 'bytes') out.bytes = bytes;
      else out.text = decodeBody(bytes, findHeader(headers, 'content-type'));
      return out;
    } catch (error) {
      if (req.cancel && req.cancel.cancelled) throw new PluginHttpError('请求已取消', 'CANCELLED');
      if (expired) throw new PluginHttpError('请求超时 (2300028)', 'TIMEOUT');
      throw httpError(error);
    } finally {
      clearTimeout(timer);
      detach();
      try { client.destroy(); } catch (_) {}
    }
  }

  private static async slice(pluginId: string, req: PluginHttpRequest): Promise<PluginHttpResponse> {
    const limit = req.maxBytes && req.maxBytes > 0 ? req.maxBytes : 256 * 1024;
    const deadline = Date.now() + Math.min(Math.max(req.timeoutMs ?? 20000, 1000), 60000);
    const stream = await PluginHttpTransport.open(pluginId, req, 60000);
    const detach = req.cancel ? req.cancel.onCancel((): void => stream.close()) : (): void => {};
    const parts: Uint8Array[] = [];
    let size = 0;
    let truncated = false;
    let timedOut = false;
    try {
      while (true) {
        const left = deadline - Date.now();
        const chunk = left > 0 ? await stream.read(left, limit - size) : new Uint8Array(0);
        if (chunk === null) break;
        if (chunk.byteLength === 0) {
          if (req.returnPartialOnTimeout !== true) throw new PluginHttpError('请求超时 (2300028)', 'TIMEOUT');
          timedOut = true;
          truncated = true;
          break;
        }
        parts.push(chunk);
        size += chunk.byteLength;
        if (size >= limit) {
          truncated = true;
          break;
        }
      }
    } finally {
      detach();
      stream.close();
    }
    const bytes = new Uint8Array(size);
    let offset = 0;
    for (const part of parts) {
      bytes.set(part, offset);
      offset += part.byteLength;
    }
    const out: PluginHttpResponse = {
      // 中途断开时系统不给状态码，与书源引擎的切片通道一样按内容推断。
      status: stream.status() || (findHeader(stream.headers, 'content-range') ? 206 : 200),
      headers: stream.headers, text: '', finalUrl: req.url, truncated, bytesRead: size, timedOut
    };
    if (req.responseType === 'bytes') out.bytes = bytes;
    else out.text = decodeBody(bytes, findHeader(stream.headers, 'content-type'));
    return out;
  }

  /** 握手由系统网络库完成；地址与解析结果在引擎里已按 http(s) 同样的规则核对过。 */
  static async openSocket(pluginId: string, spec: PluginSocketOpenSpec): Promise<PluginSocket> {
    const client = webSocket.createWebSocket();
    const session = new SocketSession(client);
    const headers: Record<string, string> = {};
    const own = spec.headers || {};
    for (const name of Object.keys(own)) headers[name] = String(own[name]);
    if (!findHeader(headers, 'user-agent')) headers['User-Agent'] = HttpClient.DEFAULT_USER_AGENT;
    const options: any = {
      header: withCookie(pluginId, spec.url.replace(/^ws/i, 'http'), headers, spec.useCookieJar)
    };
    if (spec.protocols && spec.protocols.length > 0) options.protocol = spec.protocols.join(',');
    if (spec.bypassProxy) options.proxy = 'no-proxy';
    const detach = spec.cancel.onCancel((): void => session.close());
    try {
      await session.open(spec.url, options as webSocket.WebSocketRequestOptions, spec.connectTimeoutMs);
    } finally {
      detach();
    }
    return session;
  }
}
