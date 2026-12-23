import { CookieStore, SetCookieParser, SourceCookieJar } from '@legado/sourceengine';

/**
 * 插件的 Cookie 按插件隔离。
 *
 * 插件发出的请求（qingye.http、插件内容源的封面 / 图片下载）都带 `plugin://<插件 id>` 作 Cookie 来源。
 * 以前应用没装 Cookie 端口，这些请求全落在 ArkWeb 的全局 Cookie 库：插件请求会带上用户在应用里登录各站点的
 * Cookie，插件响应写下的 Cookie 也会混进应用和别的插件。这里给每个插件一份独立的 Cookie 库，
 * 书源（非 plugin:// 来源）照旧用全局库。
 *
 * 规则按 RFC 6265 取够用的子集：Domain / Path / Expires / Max-Age / Secure；会话 Cookie 只在内存里，
 * 带过期时间的持久化。
 */

/** 一条存下来的 Cookie。字段名缩写，持久化时省空间。 */
export interface PluginStoredCookie {
  /** name */
  n: string;
  /** value */
  v: string;
  /** domain，小写、不带前导点 */
  d: string;
  /** host-only：没写 Domain 属性，只发回原主机 */
  h: boolean;
  /** path */
  p: string;
  /** 过期时刻（毫秒）；0 表示会话 Cookie */
  e: number;
  /** secure：只随 https 请求发送 */
  s: boolean;
  /** 创建时刻，超出条数上限时先丢最旧的 */
  c: number;
}

/** 持久化端口：按插件 id 读写 JSON 串。应用里用 preferences，检查脚本里用内存。 */
export interface PluginCookieStorage {
  load(pluginId: string): string;
  save(pluginId: string, json: string): void;
  remove(pluginId: string): void;
}

interface ParsedUrl {
  secure: boolean;
  host: string;
  path: string;
}

const MAX_COOKIES_PER_PLUGIN: number = 300;
const MAX_COOKIE_BYTES: number = 4096;
/** 从网页验证窗口导入的 Cookie 拿不到原过期时间，按 30 天保存；下次验证会覆盖。 */
const IMPORTED_COOKIE_TTL_MS: number = 30 * 24 * 3600 * 1000;
const PLUGIN_SOURCE_PREFIX: string = 'plugin://';

function parseCookieUrl(raw: string): ParsedUrl | null {
  let value = (raw || '').trim();
  if (!value) return null;
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(value)) {
    // 与 CookieStore 一致：允许直接写主机名（含可选端口与路径）。
    if (!/^[A-Za-z0-9.-]+(?::\d+)?(?:\/.*)?$/.test(value) || !value.includes('.')) return null;
    value = `https://${value}`;
  }
  const match = value.match(/^(https?):\/\/(?:[^@\/?#]*@)?(\[[^\]]+\]|[^\/?#:]+)(?::\d+)?([^?#]*)/i);
  if (!match) return null;
  const host = match[2].toLowerCase().replace(/\.$/, '');
  if (!host) return null;
  const path = match[3] && match[3].startsWith('/') ? match[3] : '/';
  return { secure: match[1].toLowerCase() === 'https', host: host, path: path };
}

function isIpHost(host: string): boolean {
  return /^\d{1,3}(?:\.\d{1,3}){3}$/.test(host) || host.startsWith('[');
}

function domainMatches(host: string, domain: string): boolean {
  if (host === domain) return true;
  return !isIpHost(host) && host.endsWith(`.${domain}`);
}

function pathMatches(requestPath: string, cookiePath: string): boolean {
  if (requestPath === cookiePath) return true;
  if (!requestPath.startsWith(cookiePath)) return false;
  return cookiePath.endsWith('/') || requestPath.charAt(cookiePath.length) === '/';
}

/** RFC 6265 5.1.4 默认路径：请求路径去掉最后一段。 */
function defaultPath(requestPath: string): string {
  if (!requestPath.startsWith('/')) return '/';
  const last = requestPath.lastIndexOf('/');
  return last <= 0 ? '/' : requestPath.substring(0, last);
}

/** 一个插件的 Cookie 库。 */
export class PluginCookieJar implements SourceCookieJar {
  private readonly pluginId: string;
  private readonly storage: PluginCookieStorage | null;
  private readonly now: () => number;
  private cookies: PluginStoredCookie[] = [];
  private loaded: boolean = false;
  private dirty: boolean = false;

  constructor(pluginId: string, storage: PluginCookieStorage | null, now?: () => number) {
    this.pluginId = pluginId;
    this.storage = storage;
    this.now = now ? now : (): number => Date.now();
  }

  getRequestCookie(url: string): string {
    return this.getCookie(url);
  }

  getCookie(url: string): string {
    const target = parseCookieUrl(url);
    if (!target) return '';
    const matched = this.visible(target);
    matched.sort((a: PluginStoredCookie, b: PluginStoredCookie): number => b.p.length - a.p.length || a.c - b.c);
    return matched.map((cookie: PluginStoredCookie): string => `${cookie.n}=${cookie.v}`).join('; ');
  }

  getCookieValue(url: string, name: string): string {
    if (!name) return this.getCookie(url);
    for (const item of this.getCookie(url).split(';')) {
      const index = item.indexOf('=');
      if (index > 0 && item.substring(0, index).trim() === name) return item.substring(index + 1).trim();
    }
    return '';
  }

  setCookies(url: string, value: string): void {
    const target = parseCookieUrl(url);
    if (!target || !value) return;
    this.ensureLoaded();
    for (const record of SetCookieParser.split(value)) {
      this.applySetCookie(target, record);
    }
  }

  replaceCookies(url: string, value: string): void {
    this.removeCookie(url);
    if (value) this.setCookies(url, value);
    this.saveAsync();
  }

  removeCookie(url: string, name?: string): void {
    const target = parseCookieUrl(url);
    if (!target) return;
    this.ensureLoaded();
    const visible = this.visible(target);
    const before = this.cookies.length;
    this.cookies = this.cookies.filter((cookie: PluginStoredCookie): boolean =>
      visible.indexOf(cookie) < 0 || (!!name && cookie.n !== name));
    if (this.cookies.length !== before) this.dirty = true;
    this.saveAsync();
  }

  removeCookieAsync(url: string, name?: string): Promise<void> {
    this.removeCookie(url, name);
    return Promise.resolve();
  }

  copyCookies(from: string, to: string): void {
    const source = parseCookieUrl(from);
    const target = parseCookieUrl(to);
    if (!source || !target) return;
    for (const cookie of this.visible(source)) {
      // 与 CookieStore 一致：Cloudflare 的放行 Cookie 只属于签发它的主机。
      if (/^(cf_clearance|__cf_bm)$/i.test(cookie.n) && from !== to) continue;
      this.store({
        n: cookie.n, v: cookie.v, d: target.host, h: true, p: '/', e: cookie.e, s: cookie.s, c: this.now()
      });
    }
    this.saveAsync();
  }

  /**
   * 把用户在网页验证 / 登录窗口里拿到的 Cookie（`a=1; b=2`，没有属性）记到本插件名下，
   * 作为该主机的 host-only Cookie。只在用户亲自打开验证窗口后由宿主调用。
   */
  importPairs(url: string, pairs: string, secureNames?: string[]): number {
    const target = parseCookieUrl(url);
    if (!target || !pairs) return 0;
    this.ensureLoaded();
    let count = 0;
    const expiresAt = this.now() + IMPORTED_COOKIE_TTL_MS;
    for (const item of pairs.split(';')) {
      const pair = item.trim();
      const index = pair.indexOf('=');
      if (index <= 0) continue;
      const name = pair.substring(0, index).trim();
      const value = pair.substring(index + 1).trim();
      if (!name || name.length + value.length > MAX_COOKIE_BYTES) continue;
      const secure = !!secureNames && secureNames.indexOf(name) >= 0;
      this.store({ n: name, v: value, d: target.host, h: true, p: '/', e: expiresAt, s: secure, c: this.now() });
      count++;
    }
    this.saveAsync();
    return count;
  }

  saveAsync(): void {
    this.persist();
  }

  saveSync(): void {
    this.persist();
  }

  clearAll(): void {
    this.cookies = [];
    this.loaded = true;
    this.dirty = false;
    if (this.storage) {
      try {
        this.storage.remove(this.pluginId);
      } catch (error) {
        console.warn('[PluginCookieJar] 清除插件 Cookie 失败:', this.pluginId, String(error));
      }
    }
  }

  /** 每个域名下有哪些 Cookie，只给名字不给值；调试台用。 */
  namesByDomain(): string[] {
    this.ensureLoaded();
    this.dropExpired();
    const groups = new Map<string, string[]>();
    for (const cookie of this.cookies) {
      const names = groups.get(cookie.d) || [];
      if (names.indexOf(cookie.n) < 0) names.push(cookie.n);
      groups.set(cookie.d, names);
    }
    return Array.from(groups.keys()).sort()
      .map((domain: string): string => `${domain}：${(groups.get(domain) || []).join('、')}`);
  }

  /** 当前条数（含会话 Cookie），检查脚本用。 */
  size(): number {
    this.ensureLoaded();
    this.dropExpired();
    return this.cookies.length;
  }

  private visible(target: ParsedUrl): PluginStoredCookie[] {
    this.ensureLoaded();
    this.dropExpired();
    return this.cookies.filter((cookie: PluginStoredCookie): boolean =>
      (cookie.h ? target.host === cookie.d : domainMatches(target.host, cookie.d)) &&
        pathMatches(target.path, cookie.p) &&
        (!cookie.s || target.secure));
  }

  private applySetCookie(target: ParsedUrl, record: string): void {
    const parts = record.split(';');
    const first = parts[0].trim();
    const eq = first.indexOf('=');
    if (eq <= 0) return;
    const name = first.substring(0, eq).trim();
    let value = first.substring(eq + 1).trim();
    if (value.length >= 2 && value.startsWith('"') && value.endsWith('"')) value = value.substring(1, value.length - 1);
    if (!name || name.length + value.length > MAX_COOKIE_BYTES) return;

    let domain = '';
    let path = '';
    let secure = false;
    let maxAge: number | null = null;
    let expires: number | null = null;
    for (let i = 1; i < parts.length; i++) {
      const attr = parts[i].trim();
      const at = attr.indexOf('=');
      const key = (at >= 0 ? attr.substring(0, at) : attr).trim().toLowerCase();
      const attrValue = at >= 0 ? attr.substring(at + 1).trim() : '';
      if (key === 'domain') {
        domain = attrValue.replace(/^\./, '').replace(/\.$/, '').toLowerCase();
      } else if (key === 'path') {
        path = attrValue.startsWith('/') ? attrValue : '';
      } else if (key === 'secure') {
        secure = true;
      } else if (key === 'max-age') {
        const seconds = Number(attrValue);
        if (/^-?\d+$/.test(attrValue) && Number.isFinite(seconds)) maxAge = seconds;
      } else if (key === 'expires') {
        const at2 = Date.parse(attrValue);
        if (Number.isFinite(at2)) expires = at2;
      }
    }

    let hostOnly = true;
    if (domain) {
      // Domain 必须覆盖发出响应的主机；单标签域名（如 com）一律当作公共后缀拒收。
      if (!domainMatches(target.host, domain) || (!domain.includes('.') && domain !== target.host)) return;
      hostOnly = false;
    } else {
      domain = target.host;
    }
    const now = this.now();
    let expiresAt = 0;
    if (maxAge !== null) {
      expiresAt = maxAge <= 0 ? -1 : now + maxAge * 1000;
    } else if (expires !== null) {
      expiresAt = expires <= now ? -1 : expires;
    }
    const cookie: PluginStoredCookie = {
      n: name, v: value, d: domain, h: hostOnly, p: path || defaultPath(target.path), e: expiresAt, s: secure, c: now
    };
    if (expiresAt < 0) {
      this.delete(cookie);
      return;
    }
    this.store(cookie);
  }

  private sameSlot(a: PluginStoredCookie, b: PluginStoredCookie): boolean {
    return a.n === b.n && a.d === b.d && a.p === b.p && a.h === b.h;
  }

  private delete(cookie: PluginStoredCookie): void {
    const before = this.cookies.length;
    this.cookies = this.cookies.filter((item: PluginStoredCookie): boolean => !this.sameSlot(item, cookie));
    if (this.cookies.length !== before) this.dirty = true;
  }

  private store(cookie: PluginStoredCookie): void {
    this.ensureLoaded();
    const index = this.cookies.findIndex((item: PluginStoredCookie): boolean => this.sameSlot(item, cookie));
    if (index >= 0) {
      cookie.c = this.cookies[index].c;
      this.cookies[index] = cookie;
    } else {
      this.cookies.push(cookie);
      if (this.cookies.length > MAX_COOKIES_PER_PLUGIN) {
        this.cookies.sort((a: PluginStoredCookie, b: PluginStoredCookie): number => a.c - b.c);
        this.cookies.splice(0, this.cookies.length - MAX_COOKIES_PER_PLUGIN);
      }
    }
    this.dirty = true;
  }

  private dropExpired(): void {
    const now = this.now();
    const before = this.cookies.length;
    this.cookies = this.cookies.filter((cookie: PluginStoredCookie): boolean => cookie.e === 0 || cookie.e > now);
    if (this.cookies.length !== before) this.dirty = true;
  }

  private ensureLoaded(): void {
    if (this.loaded) return;
    this.loaded = true;
    if (!this.storage) return;
    try {
      const raw = this.storage.load(this.pluginId);
      if (!raw) return;
      const parsed = JSON.parse(raw) as PluginStoredCookie[];
      if (!Array.isArray(parsed)) return;
      for (const item of parsed) {
        if (item && typeof item.n === 'string' && typeof item.v === 'string' && typeof item.d === 'string' &&
          typeof item.p === 'string' && typeof item.e === 'number' && item.e > 0) {
          this.cookies.push({
            n: item.n, v: item.v, d: item.d, h: item.h === true, p: item.p, e: item.e, s: item.s === true,
            c: typeof item.c === 'number' ? item.c : 0
          });
        }
      }
      this.dropExpired();
    } catch (error) {
      console.warn('[PluginCookieJar] 读取插件 Cookie 失败:', this.pluginId, String(error));
    }
  }

  private persist(): void {
    if (!this.dirty || !this.storage) return;
    this.dropExpired();
    this.dirty = false;
    // 会话 Cookie 只留在内存，重启应用即失效。
    const persistent = this.cookies.filter((cookie: PluginStoredCookie): boolean => cookie.e > 0);
    try {
      if (persistent.length === 0) {
        this.storage.remove(this.pluginId);
      } else {
        this.storage.save(this.pluginId, JSON.stringify(persistent));
      }
    } catch (error) {
      console.warn('[PluginCookieJar] 保存插件 Cookie 失败:', this.pluginId, String(error));
    }
  }
}

/** 引擎 Cookie 端口：plugin:// 来源按插件分库，其余来源用全局 ArkWeb 库。 */
export class PluginCookieJars {
  private static storage: PluginCookieStorage | null = null;
  private static jars: Map<string, PluginCookieJar> = new Map<string, PluginCookieJar>();
  private static fallback: SourceCookieJar = CookieStore;

  static configure(storage: PluginCookieStorage | null, fallback?: SourceCookieJar): void {
    PluginCookieJars.storage = storage;
    PluginCookieJars.jars.clear();
    if (fallback) PluginCookieJars.fallback = fallback;
  }

  /** `plugin://<id>` / `plugin://<id>/<内容源 id>` → 插件 id；不是插件来源时返回空串。 */
  static pluginIdOf(sourceUrl: string): string {
    const value = (sourceUrl || '').trim();
    if (!value.toLowerCase().startsWith(PLUGIN_SOURCE_PREFIX)) return '';
    const rest = value.substring(PLUGIN_SOURCE_PREFIX.length);
    const end = rest.search(/[\/?#]/);
    return (end >= 0 ? rest.substring(0, end) : rest).trim();
  }

  static forSource(sourceUrl: string): SourceCookieJar {
    const pluginId = PluginCookieJars.pluginIdOf(sourceUrl);
    return pluginId ? PluginCookieJars.forPlugin(pluginId) : PluginCookieJars.fallback;
  }

  static forPlugin(pluginId: string): PluginCookieJar {
    let jar = PluginCookieJars.jars.get(pluginId);
    if (!jar) {
      jar = new PluginCookieJar(pluginId, PluginCookieJars.storage);
      PluginCookieJars.jars.set(pluginId, jar);
    }
    return jar;
  }

  /** 卸载插件时调用：丢掉内存和持久化的全部 Cookie。 */
  static clearPlugin(pluginId: string): void {
    if (!pluginId) return;
    PluginCookieJars.forPlugin(pluginId).clearAll();
    PluginCookieJars.jars.delete(pluginId);
  }
}
