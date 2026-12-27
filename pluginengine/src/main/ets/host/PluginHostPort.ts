import { PluginManifest, PluginRuntimeKind } from '../spec/PluginManifest';

export interface PluginHttpRequest {
  url: string;
  method?: 'GET' | 'POST' | 'PUT' | 'DELETE' | 'HEAD';
  headers?: Record<string, string>;
  body?: string | Object | null;
  bodyBytes?: Uint8Array;
  responseType?: 'text' | 'bytes';
  timeoutMs?: number;
  /**
   * false：宿主不得自动跟随重定向，须把 3xx（含 Location 头）原样返回，由引擎逐跳核对。
   * 平台做不到时可以照常跟随，但要在 finalUrl 里如实报告最终地址；无法观测时留空。
   */
  followRedirects?: boolean;
  /** 最多读取的响应体字节数（1 B – 16 MiB）；配合 truncateOnLimit 使用可在读满后主动断开。 */
  maxBytes?: number;
  /** true 时读满 maxBytes 主动断开连接并正常返回已收片段（不抛响应过大错）；默认 false。 */
  truncateOnLimit?: boolean;
  /** false：不带上、也不写入插件的 Cookie 库，只用 headers 里插件自己给的 Cookie。 */
  useCookieJar?: boolean;
  /** true 时若到达 timeoutMs 前已收到响应头或部分字节，正常返回已收片段并标记 timedOut: true。 */
  returnPartialOnTimeout?: boolean;
  /** '1.1'：强制 HTTP/1.1。 */
  httpVersion?: '1.1';
  /** true：不走系统代理，直接连接。 */
  bypassProxy?: boolean;
  /** true：不读也不写系统的 HTTP 缓存。 */
  noStore?: boolean;
  /** 取消时宿主应立刻断开连接。 */
  cancel?: PluginCancelToken;
}

/** 可以提前叫停的请求共用的令牌；取消只生效一次。 */
export class PluginCancelToken {
  private listeners: (() => void)[] = [];
  private flag: boolean = false;

  get cancelled(): boolean {
    return this.flag;
  }

  cancel(): void {
    if (this.flag) return;
    this.flag = true;
    const list = this.listeners;
    this.listeners = [];
    for (const fn of list) {
      try {
        fn();
      } catch (_) {}
    }
  }

  /** 已经取消时立即回调。返回值用来撤掉登记。 */
  onCancel(fn: () => void): () => void {
    if (this.flag) {
      fn();
      return (): void => {};
    }
    this.listeners.push(fn);
    return (): void => {
      this.listeners = this.listeners.filter((item: () => void): boolean => item !== fn);
    };
  }

  /** 等 work，但一取消就不再等。 */
  async race<T>(work: Promise<T>): Promise<T> {
    let detach: () => void = (): void => {};
    const stopped = new Promise<T>((_resolve: (value: T) => void, reject: (reason: Error) => void): void => {
      detach = this.onCancel((): void => reject(new PluginHttpError('请求已取消', 'CANCELLED')));
    });
    // 输掉的一方可能稍后才失败，不能变成未处理的拒绝。
    work.catch((): void => {});
    stopped.catch((): void => {});
    try {
      return await Promise.race([work, stopped]);
    } finally {
      detach();
    }
  }
}

/** 一条边到边读的响应。读到的内容先攒在宿主里，插件来取才交出去。 */
export interface PluginHttpStream {
  /** 系统在响应结束前可能不给状态码，那时为 0，读完后再看一次。 */
  status(): number;
  headers: Record<string, string>;
  /** 无法观测时留空。 */
  finalUrl: string;
  /** 取现在手里的内容；没有就最多等 timeoutMs，仍没有时返回空数组。读完返回 null，中途断开抛错。 */
  read(timeoutMs: number, maxBytes: number): Promise<Uint8Array | null>;
  close(): void;
}

export interface PluginSocketOpenSpec {
  url: string;
  headers?: Record<string, string>;
  protocols?: string[];
  connectTimeoutMs: number;
  useCookieJar: boolean;
  bypassProxy: boolean;
  cancel: PluginCancelToken;
}

export interface PluginSocketFrame {
  text?: string;
  bytes?: Uint8Array;
}

export interface PluginSocketRead {
  frames: PluginSocketFrame[];
  closed: boolean;
  code?: number;
  reason?: string;
  error?: string;
}

export interface PluginSocket {
  send(data: string | Uint8Array): Promise<void>;
  /** 取已经收到的帧；没有就最多等 timeoutMs。 */
  read(timeoutMs: number): Promise<PluginSocketRead>;
  close(): void;
}

export type PluginHttpErrorCode = 'TIMEOUT' | 'DNS' | 'CONNECT' | 'TLS' | 'TOO_LARGE' | 'CANCELLED' | 'BLOCKED' |
  'REDIRECT' | 'THROTTLED' | 'NETWORK';

/** 请求没有拿到响应时的错误；code 供插件区分重试还是提示，message 仍是给人看的。 */
export class PluginHttpError extends Error {
  readonly code: PluginHttpErrorCode;

  constructor(message: string, code: PluginHttpErrorCode) {
    super(message);
    this.code = code;
  }
}

/** 系统网络库的报错文字里带 2300000 + curl 错误码，按它归类；没有码时看关键词。 */
export function pluginHttpErrorCode(error: unknown): PluginHttpErrorCode {
  if (error instanceof PluginHttpError) return error.code;
  const message = error instanceof Error ? error.message : String(error);
  const match = /23000(\d{2})/.exec(message);
  switch (match ? Number(match[1]) : -1) {
    case 28: return 'TIMEOUT';
    case 5:
    case 6: return 'DNS';
    case 7: return 'CONNECT';
    case 35:
    case 51:
    case 53:
    case 58:
    case 59:
    case 60:
    case 64:
    case 66:
    case 77:
    case 82:
    case 83:
    case 90:
    case 91: return 'TLS';
    case 47: return 'REDIRECT';
    case 63: return 'TOO_LARGE';
    default: break;
  }
  if (/超时|timed?\s*out|timeout/i.test(message)) return 'TIMEOUT';
  if (/证书|certificate|ssl|tls/i.test(message)) return 'TLS';
  if (/resolve|getaddrinfo|域名解析/i.test(message)) return 'DNS';
  if (/超过.*(上限|MiB)|too large/i.test(message)) return 'TOO_LARGE';
  if (/取消|cancel/i.test(message)) return 'CANCELLED';
  return 'NETWORK';
}

export interface PluginHttpResponse {
  status: number;
  headers: Record<string, string>;
  text: string;
  bytes?: Uint8Array;
  finalUrl: string;
  /** 响应是否因 maxBytes 或超时提前截断返回。 */
  truncated?: boolean;
  /** 截断/流式读取到的原始字节数。 */
  bytesRead?: number;
  /** 是否因超时截断返回了部分数据。 */
  timedOut?: boolean;
}

export interface PluginAesOptions {
  mode: 'CBC' | 'ECB' | 'CTR';
  padding?: 'PKCS7' | 'NoPadding';
  keyHex?: string;
  keyBase64?: string;
  keyUtf8?: string;
  ivHex?: string;
  ivBase64?: string;
  ivUtf8?: string;
}

/** 某一章的后台补全现在怎么样了；没有跑过时为 null。 */
export interface PluginContentTaskState {
  chapterIndex: number;
  phase: 'queued' | 'running' | 'done' | 'failed' | 'cancelled';
  /** 第几轮，从 1 开始。 */
  round: number;
  /** 插件上一轮返回的 progress，原样带回。 */
  progress?: unknown;
  startedAt: number;
  updatedAt: number;
  error?: string;
}

export interface PluginBookContext {
  bookUrl: string;
  name: string;
  author: string;
  origin: string;
  chapterIndex: number;
  chapterTitle: string;
  /** 目录总章数；目录还没取到时为 0。 */
  chapterCount?: number;
  prevChapterTitle?: string;
  nextChapterTitle?: string;
  /** 阅读页现在是否开着这本书；false 表示这是刚关掉的那一本。 */
  open?: boolean;
  /** 已加入书架；试读、还没决定要不要加入的为 false。 */
  inShelf?: boolean;
  /** 见 PluginShelfBook.workId。 */
  workId?: string;
}

export interface PluginTocEntry {
  index: number;
  title: string;
  /** 这一章是某一卷的第一章时给出卷名。 */
  volume?: string;
  /** 本机有没有正文；本地书恒为 true。 */
  cached: boolean;
}

export interface PluginBookInfo {
  bookUrl: string;
  name: string;
  author: string;
  kind: string;
  status: string;
  intro: string;
  wordCount: string;
  origin: string;
  originName: string;
  isLocal: boolean;
  /** 本地书的格式（txt、epub、pdf……），网络书为空串。 */
  format: string;
  mediaType: string;
  chapterCount: number;
  chapterIndex: number;
  chapterTitle: string;
  latestChapterTitle: string;
  /** 以下三项取自 EPUB 文件，其他书为空串。 */
  isbn: string;
  language: string;
  publisher: string;
  /** 见 PluginShelfBook。 */
  coverUrl: string;
  workId: string;
}

export interface PluginChapterText {
  chapterIndex: number;
  chapterTitle: string;
  /** 本机没有这一章的正文，或这次返回的总量已满时为 null。 */
  text: string | null;
  /** 只在要了 masked 且有正文时才有：text 里每个占位符的位置，与 contentProcessor 收到的一致。 */
  markerOffsets?: PluginMarkerOffset[];
}

export interface PluginShelfRequest {
  offset: number;
  limit: number;
  startedOnly: boolean;
  includeReadTime: boolean;
}

export interface PluginShelfBook {
  bookUrl: string;
  name: string;
  author: string;
  kind: string;
  status: string;
  originName: string;
  isLocal: boolean;
  mediaType: string;
  chapterIndex: number;
  chapterTitle: string;
  chapterCount: number;
  latestChapterTitle: string;
  started: boolean;
  reachedLastChapter: boolean;
  /** 最近一次阅读的时间；没读过为 0。 */
  lastReadAt: number;
  readMs?: number;
  /** 书源给的字数原文，如“12.3万字”；没有为空串。 */
  wordCount: string;
  /** 只有本插件的面板能加载的封面地址；没有封面为空串。 */
  coverUrl: string;
  /** 同一部作品换了书源也不变的标识；认不出（多半是缺作者）为空串。 */
  workId: string;
  /** 以下几个时间不知道或还没有时为 0。 */
  addedAt: number;
  startedAt: number;
  finishedAt: number;
  /** 应用检查更新时发现新章节的时间，本地书恒为 0。 */
  latestChapterUpdatedAt: number;
}

export interface PluginShelfPage {
  total: number;
  hasMore: boolean;
  books: PluginShelfBook[];
}

export interface PluginReadingStatsRequest {
  /** 毫秒时间戳，from 含、to 不含，按它们落在的整天算。 */
  from: number;
  to: number;
  /** 空串不限。 */
  bookUrl: string;
  includeHours: boolean;
  includeBooks: boolean;
}

export interface PluginReadingBook {
  bookUrl: string;
  name: string;
  author: string;
  /** 这个地址的书现在还在书架上；删掉的、换过源的旧地址为 false。 */
  onShelf: boolean;
  readMs: number;
}

export interface PluginReadingDay {
  /** 'YYYY-MM-DD'。 */
  dayKey: string;
  durationMs: number;
  bookCount: number;
  /** 0–23 点各读了多久；没有起始时刻的记录不在里面。 */
  hours?: number[];
  /** 读得久的在前。 */
  books?: PluginReadingBook[];
}

export interface PluginReadingStats {
  totalMs: number;
  activeDays: number;
  /** totalMs 里没有起始时刻的部分（导入的、旧版本留下的），只知道是哪天。 */
  untimedMs: number;
  /** 只有读过的日子，早的在前。 */
  days: PluginReadingDay[];
}

export interface PluginReadingSessionsRequest {
  from: number;
  to: number;
  bookUrl: string;
  limit: number;
  offset: number;
}

export interface PluginReadingSession {
  bookUrl: string;
  name: string;
  author: string;
  onShelf: boolean;
  /** 开始那天。 */
  dayKey: string;
  startedAt: number;
  endedAt: number;
  /** 实际读的时长，不含中间不到 5 分钟的停顿。 */
  durationMs: number;
}

export interface PluginReadingSessionPage {
  /** 新的在前。 */
  sessions: PluginReadingSession[];
  hasMore: boolean;
  untimedMs: number;
}

export interface PluginAnnotationItem {
  id: string;
  chapterIndex: number;
  chapterTitle: string;
  selectedText: string;
  noteText: string;
  color: string;
  createdAt: number;
  /** solid / wavy / dashed / bg / text。 */
  style?: string;
  /** 是不是调用方插件自己创建的。 */
  own?: boolean;
  opacity?: number;
  startOffset?: number;
  endOffset?: number;
  /** 收进了“我的摘录”。 */
  excerpt?: boolean;
  /** 出现在划线列表与统计里。 */
  listed?: boolean;
  prefix?: string;
  suffix?: string;
  /** 线宽（vp）；0 为跟随字号。 */
  underlineWidth?: number;
  /** 读者改过这条插件画的线（颜色、样式、笔记或摘录）。 */
  userEdited?: boolean;
  /** 插件要求写了笔记也不列出（listed: 'hidden'）。 */
  hidden?: boolean;
  /** user 读者划的，self 调用方插件画的，plugin 别的插件画的。 */
  origin?: string;
  updatedAt?: number;
  /** 以下三项只有 listAnnotations 给。 */
  bookUrl?: string;
  bookName?: string;
  author?: string;
}

/** 时间都是毫秒时间戳，0 表示不限。 */
export interface PluginAnnotationListRequest {
  bookUrl: string;
  from: number;
  to: number;
  updatedSince: number;
  excerptOnly: boolean;
  includeUnlisted: boolean;
  offset: number;
  limit: number;
}

export interface PluginAnnotationPage {
  total: number;
  hasMore: boolean;
  annotations: PluginAnnotationItem[];
}

/** 按 id 改一条划线；patch 里没写的字段不动。 */
export interface PluginAnnotationUpdate {
  id: string;
  patch: Record<string, Object | null>;
}

/** contentProcessor 入参里一个占位符的位置：在收到的文本里，以及还原标记之后的正文里。 */
export interface PluginMarkerOffset {
  maskedStart: number;
  maskedEnd: number;
  originalStart: number;
  originalEnd: number;
  /** image 插图，action 段评气泡、热评卡与书内链接。 */
  type: 'image' | 'action';
}

export interface PluginHostVersion {
  /** 版本名，如 1.1.8。 */
  name: string;
  /** 版本号，每次发版递增。 */
  code: number;
}

export interface PluginBookmarkItem {
  id: string;
  chapterIndex: number;
  chapterTitle: string;
  pageIndex: number;
  startPos: number;
  endPos: number;
  content: string;
  createdAt: number;
}

export interface PluginPanelOpenSpec {
  pluginId: string;
  title: string;
  panelPath: string;
  initialData?: Object | null;
  handler?: string;
  /** 后台管道（非前台交互）发起：只交给已订阅的页面，不兜底推新页。 */
  background?: boolean;
  /** 打开清单里声明的首页页签面板，外观按那个页签的清单走。 */
  tabId?: string;
  /** auto：阅读页里是半屏弹层，其余场合全屏；page：一律全屏页。 */
  presentation?: 'auto' | 'page';
  /** 以下与清单 homeTabs 的同名字段含义一致。 */
  navigationStyle?: 'default' | 'custom';
  capsule?: boolean;
  statusBar?: 'auto' | 'light' | 'dark' | 'hidden';
  backgroundStyle?: 'opaque' | 'transparent';
  /** 阅读页弹层里：true 换掉当前面板，否则叠在上面，关掉后回到原来那个。 */
  replace?: boolean;
}

export interface PluginNetworkState {
  online: boolean;
  type: 'wifi' | 'cellular' | 'ethernet' | 'other' | 'none';
  /** 按流量计费（手机流量、手机热点）。 */
  metered: boolean;
}

/** 验证窗口结束时的情况；cookies 是全部可见 Cookie，守卫按插件点名的过滤。 */
export interface PluginVerifyWebResult {
  completed: boolean;
  html: string;
  finalUrl: string;
  userAgent: string;
  cookies: Record<string, string>;
  error?: string;
}

export interface PluginVerifyWebSpec {
  url: string;
  title?: string;
  waitForSelector?: string;
  callbackUrlPrefix?: string;
}

/** ui.loginWeb：打开登录窗口，结束后取回指定的 Cookie / 网页存储值。 */
export interface PluginLoginWebSpec {
  url: string;
  title: string;
  pluginName: string;
  callbackUrlPrefix?: string;
  /** 要取回的 Cookie 名（已校验，至多 20 个）。 */
  cookieNames: string[];
  /** 读 Cookie 用的地址（已过白名单），缺省为 url。 */
  cookieUrl: string;
  /** 要从登录页 localStorage / sessionStorage 取回的键（已校验，至多 20 个）。 */
  storageKeys: string[];
}

export interface PluginLoginWebResult {
  /** 用户点了「完成」（或命中回调前缀）；关掉窗口为 false。 */
  completed: boolean;
  /** 窗口结束时所在页面（宿主未取到时为空）。 */
  finalUrl: string;
  /** 结束时插件 Cookie 库里该地址可见的全部 Cookie（宿主侧不过滤，守卫按 cookieNames 过滤）。 */
  cookies: Record<string, string>;
  /** 登录页存储里取到的值；页面不在白名单内时宿主给空。 */
  storage: Record<string, string>;
  /** storage 取自哪个页面（守卫再核对一次白名单）。 */
  storageUrl: string;
  error?: string;
}

export type PluginSourceRouteTarget =
  | 'BookSource'
  | 'SearchExploreSettings'
  | 'LegadoBackupImport'
  | 'WebParseNotice';

export interface PluginSourceSummary {
  totalSources: number;
  enabledSources: number;
  nativeSources: number;
  compatSources: number;
  pluginSources: number;
  groupCount: number;
  onlineBooks: number;
}

export type PluginManagerRouteTarget =
  | 'PluginManager'
  | 'PluginInstall'
  | 'PluginSettings'
  | 'PluginDebug';

export interface PluginManagerRouteOptions {
  pluginId?: string;
  category?: string;
  installUrl?: string;
  sourceLabel?: string;
}

export interface PluginSummaryItem {
  id: string;
  name: string;
  version: string;
  author: string;
  enabled: boolean;
  signed: boolean;
  signerFingerprint: string;
  runtime: PluginRuntimeKind;
  installedAt: number;
  updatedAt: number;
}

export interface PluginSummary {
  totalPlugins: number;
  enabledPlugins: number;
  disabledPlugins: number;
  plugins: PluginSummaryItem[];
}

export type PluginInstallErrorCode =
  | 'invalid_package'
  | 'signature_mismatch'
  | 'downgrade_forbidden'
  | 'self_upgrade_forbidden'
  | 'quota_exceeded'
  | 'network_blocked'
  | 'unsupported_runtime'
  | 'busy';

export interface PluginInstallRequest {
  callerPluginId: string;
  callerPluginName: string;
  kind: 'url' | 'file' | 'bytes';
  url?: string;
  sourceAbsPath?: string;
  bytes?: Uint8Array;
  sourceLabel?: string;
}

export interface PluginInstallResult {
  status: 'preview_shown' | 'installed' | 'cancelled' | 'rejected';
  pluginId?: string;
  name?: string;
  version?: string;
  isUpgrade?: boolean;
  code?: PluginInstallErrorCode;
  message?: string;
}

/** source.read 交给插件的书源条目：只有展示字段，书源地址换成按插件生成的不透明 id。 */
export interface PluginSourceInfo {
  id: string;
  name: string;
  group: string;
  /** novel | comic | audio | video | file */
  mediaType: string;
  canSearch: boolean;
  /** 书源有发现能力，exploreMenus / explore 可用；与是否出现在发现页无关。 */
  canExplore: boolean;
  /** 书源当前出现在宿主发现页（用户的发现开关，插件内容源的 hasExplore）。 */
  inDiscover: boolean;
  isPlugin: boolean;
}

export interface PluginSourceExploreMenu {
  id: string;
  title: string;
  group: string;
}

/** 书源发现的平台 / 筛选项：kind 为 platform 的是平台切换（如 起点 / 番茄 / 七猫），其余是普通筛选。 */
export interface PluginSourceExploreFilter {
  title: string;
  options: string[];
  selected: string;
  kind: string;
}

/** 搜索 / 发现结果条目：bookUrl、目录地址与书籍变量留在宿主，插件凭 id 调 openBook。 */
export interface PluginSourceItem {
  id: string;
  name: string;
  author: string;
  intro: string;
  kind: string;
  status: string;
  latestChapter: string;
  wordCount: string;
  updateTime: string;
  /** novel | comic | audio | video */
  mediaType: string;
  /** 宿主代理的封面地址（仅在本插件 HTML 面板内可加载）；没有封面时为空串。 */
  coverUrl: string;
  sourceId: string;
  sourceName: string;
  /** 仅本插件自己的内容源给出：handler 当初返回的 bookUrl，可直接交给自己的 detail / toc。其他书源的地址不给插件。 */
  bookUrl?: string;
  /** 仅本插件自己的内容源：清单里声明的内容源 id。 */
  contentSourceId?: string;
}

/** source.openBook 直接指定本插件内容源里的一本书时的描述。 */
export interface PluginSourceBookSpec {
  /** 清单里声明的内容源 id；只有一个内容源时可为空串。 */
  contentSourceId: string;
  /** 与 search / explore 返回条目同样的字段（name、bookUrl、author、coverUrl、mediaType 等）。 */
  raw: Record<string, unknown>;
}

export interface PluginSourceOpenRequest {
  itemId: string;
  book?: PluginSourceBookSpec;
  /** 直接进阅读页（有声、视频为播放页），不停在详情页。 */
  startRead: boolean;
  /** 从哪一章开始，从 0 数；-1 为没指定。 */
  chapterIndex: number;
  chapterUrl: string;
}

export interface PluginSourceItemPage {
  items: PluginSourceItem[];
  /** 书源给出的提示（需要变量、需要验证、加载失败等），没有时为空串。 */
  notice: string;
  /** search：是否在时限内跑完全部书源；explore：恒为 true（本页已加载完，不表示没有下一页）。 */
  finished: boolean;
  /** 仅 explore：是否还有下一页。书源给了 hasMore / pageCount 时照用，否则本页有条目即为 true。 */
  hasMore?: boolean;
  /** 仅 explore：插件内容源 handler 返回的总条数 / 总页数，没给时缺省。 */
  total?: number;
  pageCount?: number;
}

/**
 * source.explore 的可选参数（已由能力守卫校验）：只对调用方插件自己声明的内容源生效，
 * 原样交给该内容源的 explore handler（`{ url, page, filters }`），用于题材 × 状态 × 排序之类的组合筛选。
 */
export interface PluginSourceExploreOptions {
  /** 自定义分类地址，替代 menuId。 */
  url?: string;
  /** 筛选键值，透传为 handler 入参 filters。 */
  filters?: Record<string, string>;
}

export interface PluginDomainGrantRequest {
  pluginId: string;
  pluginName: string;
  /** 已规范化的主机（可带端口），如 mirror.example.org 或 mirror.example.org:8443 */
  host: string;
  /** 插件给出的用途说明（已清洗，可能为空） */
  reason: string;
}

export interface PluginSourceSearchRequest {
  keyword: string;
  sourceIds: string[];
  page: number;
  limit: number;
  timeoutMs: number;
}

export type PluginSyncRouteTarget =
  | 'DataSync'
  | 'CloudFiles'
  | 'SyncDevices'
  | 'SyncIssues'
  | 'SyncSettingsHistory'
  | 'AccountCenter';

export interface PluginSyncSummary {
  loggedIn: boolean;
  enabled: boolean;
  fileSyncEnabled: boolean;
  isSuperMember: boolean;
  status: string;
  statusText: string;
  lastSuccessAt: number;
  pendingCount: number;
  issueCount: number;
  autoSyncEnabled: boolean;
  wifiOnly: boolean;
  foregroundSyncEnabled: boolean;
}

export interface PluginSyncRunResult {
  uploaded: number;
  downloaded: number;
  conflicts: number;
  skipped: number;
  warning: string;
}

export type PluginAccountRouteTarget =
  | 'AccountCenter'
  | 'AccountPasswordLogin'
  | 'AccountSecurity'
  | 'CloudFiles';

export interface PluginAccountSummary {
  loggedIn: boolean;
  displayName: string;
  membershipSku: string;
  points: number;
  serverConfigured: boolean;
}

export type PluginMimoRouteTarget =
  | 'MimoSettings'
  | 'MimoVoices'
  | 'MimoSchemes'
  | 'MimoDefaultVoice'
  | 'MimoBooks'
  | 'MimoBookRoles';

export interface PluginMimoSummary {
  enabled: boolean;
  configured: boolean;
  multi: boolean;
  analysisAvailable: boolean;
  voice: string;
  voiceName: string;
  presetCount: number;
  schemeCount: number;
  castBookCount: number;
}

export type PluginCastRouteTarget =
  | 'CastReading'
  | 'CastAnalysisModel'
  | 'CastVoiceTags'
  | 'CastBookRoles'
  | 'MimoBooks';

export interface PluginCastSummary {
  enabled: boolean;
  analysisReady: boolean;
  analysisTitle: string;
  usesCustomAnalysis: boolean;
  activeSchemeName: string;
  schemeCount: number;
  endpointCount: number;
  untaggedVoiceCount: number;
  castBookCount: number;
  mimoPluginEnabled: boolean;
}

export type PluginAiSuperResRouteTarget =
  | 'ComicSettings'
  | 'PdfSettings'
  | 'TicketAlbum';

export interface PluginAiSuperResSummary {
  supported: boolean;
  access: string;
  comicEnabled: boolean;
  pdfEnabled: boolean;
  ticketCoverEnabled: boolean;
}

export type PluginAiColorRouteTarget = 'ComicSettings';

export interface PluginAiColorSummary {
  supported: boolean;
  memberAllowed: boolean;
  defaultEnabled: boolean;
  modelInstalled: boolean;
  modelMissingBytes: number;
}

export type PluginAiTranslateRouteTarget = 'ComicSettings';

export interface PluginAiTranslateSummary {
  supported: boolean;
  access: string;
  comicDefaultEnabled: boolean;
}

export type PluginAiSubtitleRouteTarget = 'AudioBookSettings';

export interface PluginAiSubtitleSummary {
  memberAllowed: boolean;
  modelState: string;
  modelInstalled: boolean;
  prefetchNext: boolean;
}

export type PluginEyeTurnRouteTarget = 'NovelSettings';

export interface PluginEyeTurnSummary {
  enabled: boolean;
  modelEnabled: boolean;
  portraitCalibrated: boolean;
  landscapeCalibrated: boolean;
}

export interface PluginFileStat {
  exists: boolean;
  isDirectory: boolean;
  size: number;
  mtimeMs: number;
}

export interface PluginSaveFileSpec {
  fileName: string;
  text?: string;
  sourceAbsPath?: string;
  mimeType?: string;
}

export interface PluginPickFileSpec {
  /** 允许的扩展名（小写、不带点）；空数组表示不限类型。 */
  extensions: string[];
  /** 读入内存时的返回形式；destAbsPath 存在时忽略。 */
  as: 'bytes' | 'text';
  /** 单文件大小上限（字节），超过即报错。 */
  maxBytes: number;
  /** 直接复制到插件 data/ 下的绝对路径，此时不回传内容。 */
  destAbsPath?: string;
  /**
   * 从哪里选：file 系统文件选择器；image 系统图库；camera 系统相机现拍；
   * ask 由宿主弹“图库 / 拍照 / 文件”让用户挑（accept 全是图片且插件没指定来源时）。
   * 缺省按 file 处理。
   */
  source?: PluginPickFileSource;
}

export type PluginPickFileSource = 'file' | 'image' | 'camera' | 'ask';

export interface PluginPickedFile {
  name: string;
  size: number;
  bytes?: Uint8Array;
  text?: string;
}

export interface PluginPickFolderSpec {
  extensions: string[];
  maxFiles: number;
  /** 单个文件与合计的大小上限（字节），超出的不导入，记进 skipped。 */
  maxBytes: number;
  maxTotalBytes: number;
}

export interface PluginPickedFolderFile {
  name: string;
  /** 相对所选文件夹的路径，用 / 分隔。 */
  path: string;
  size: number;
}

export interface PluginPickedFolderSkip {
  path: string;
  reason: string;
}

export interface PluginPickedFolder {
  name: string;
  files: PluginPickedFolderFile[];
  skipped: PluginPickedFolderSkip[];
  /** 文件夹没有看全：太深、东西太多或有子文件夹打不开。 */
  truncated: boolean;
}

export interface PluginShareSpec {
  title?: string;
  text?: string;
  fileName?: string;
  sourceAbsPath?: string;
  utd?: string;
}

export interface PluginOpenUrlSpec {
  url: string;
  title?: string;
  pluginName: string;
}

export interface PluginReadClipboardSpec {
  reason?: string;
  pluginName: string;
}

export interface PluginBottomBarLockedItem {
  id: 'bookshelf' | 'mine';
  title: string;
}

export interface PluginBottomBarItem {
  id: string;
  title: string;
  pluginId?: string;
  pluginName?: string;
  visible: boolean;
  mounted: boolean;
}

export interface PluginBottomBarAvailableItem {
  id: string;
  title: string;
  pluginId?: string;
  pluginName?: string;
}

export interface PluginBottomBarState {
  locked: PluginBottomBarLockedItem[];
  maxItems: number;
  items: PluginBottomBarItem[];
  available: PluginBottomBarAvailableItem[];
}

export interface PluginAudioLevelFrame {
  /** 归一化当前响度（0..1）。 */
  level: number;
  /** 当前采样窗口内峰值（0..1）。 */
  peak: number;
  /** 本次窗口内最多 8 个归一化振幅样本，供波形或平滑插值使用。 */
  samples: number[];
  timestamp: number;
}

export interface PluginResolvedAudioSource {
  kind: 'file' | 'url';
  /** 本地绝对路径（assets/... 或 data/... 解析结果）或远程 HTTP(S) URL。 */
  location: string;
  headers?: Record<string, string>;
}

export interface PluginAmbientPlaySpec {
  id: string;
  title: string;
  source: PluginResolvedAudioSource;
  volume: number;
  loop: boolean;
}

export interface PluginAmbientTrackSnapshot {
  id: string;
  title: string;
  volume: number;
  loop: boolean;
  state: 'loading' | 'playing' | 'paused' | 'stopped' | 'error';
  error?: string;
}

export interface PluginAmbientAudioState {
  active: boolean;
  paused: boolean;
  isOwner: boolean;
  ownerPluginId: string;
  ownerPluginName: string;
  masterVolume: number;
  followPrimary: boolean;
  timerMinutes: number;
  timerRemainingSeconds: number;
  tracks: PluginAmbientTrackSnapshot[];
}

export interface PluginAudioCoverSpec {
  kind: 'file' | 'url';
  location: string;
  headers?: Record<string, string>;
}

/** 播到这一集才向插件要地址：宿主调用 handler，由它返回音源。 */
export interface PluginAudioLazySource {
  handler: string;
  /** 插件随曲目附带的数据，原样传回 handler。 */
  payload: Record<string, unknown>;
}

export interface PluginAudioTrackResolved {
  id: string;
  title: string;
  artist: string;
  album: string;
  description: string;
  durationMs: number;
  /** 懒解析曲目在解析前 location 为空串。 */
  source: PluginResolvedAudioSource;
  lazy?: PluginAudioLazySource;
  /** 地址的失效时间（毫秒时间戳）；没有或 0 表示不过期。 */
  expiresAt?: number;
  cover?: PluginAudioCoverSpec;
}

/** 要地址的缘由，给懒解析 handler 参考。 */
export type PluginAudioResolveReason = 'play' | 'next' | 'previous' | 'jump' | 'auto' | 'retry' | 'expired';

export interface PluginAudioResolveRequest {
  trackId: string;
  index: number;
  title: string;
  payload: Record<string, unknown>;
  reason: PluginAudioResolveReason;
  positionMs: number;
}

export interface PluginAudioTrackSourceUpdate {
  source: PluginResolvedAudioSource;
  expiresAt?: number;
  durationMs?: number;
}

export interface PluginAudioPlaySpec {
  pluginName: string;
  tracks: PluginAudioTrackResolved[];
  index: number;
  positionMs: number;
  speed: number;
  autoNext: boolean;
  showTitle: string;
  panel: string;
  tabId: string;
}

export interface PluginAudioTrackSummary {
  id: string;
  title: string;
  artist: string;
  album: string;
  description: string;
  durationMs: number;
}

export interface PluginAudioPlayerState {
  active: boolean;
  isOwner: boolean;
  ownerPluginId: string;
  ownerPluginName: string;
  state: 'idle' | 'loading' | 'playing' | 'paused' | 'completed' | 'error';
  index: number;
  trackCount: number;
  currentTrack: PluginAudioTrackSummary | null;
  positionMs: number;
  durationMs: number;
  speed: number;
  autoNext: boolean;
  /** 主音频自己的音量（0..1），与系统音量相乘。 */
  volume?: number;
  timerMinutes: number;
  timerRemainingSeconds: number;
  /** 定时停止前渐弱的秒数，0 为不渐弱。 */
  timerFadeOutSeconds?: number;
  /** 当前瞬时归一化电平（0..1）；暂停或空闲时为 0。 */
  level?: number;
  error: string;
  /** 懒解析 handler 返回的错误码；其他错误为空串。 */
  errorCode?: string;
}

export interface PluginVideoDrmSpec {
  algorithm: 'cenc';
  keyHex: string;
}

export interface PluginVideoSubtitleResolved {
  lang: string;
  label: string;
  kind: 'file' | 'url';
  location: string;
  headers?: Record<string, string>;
}

export interface PluginVideoTrackResolved {
  id: string;
  title: string;
  artist: string;
  album: string;
  description: string;
  durationMs: number;
  source: PluginResolvedAudioSource;
  cover?: PluginAudioCoverSpec;
  drm?: PluginVideoDrmSpec;
  expiresAt: number;
  subtitles: PluginVideoSubtitleResolved[];
}

export interface PluginVideoPlaySpec {
  pluginName: string;
  tracks: PluginVideoTrackResolved[];
  index: number;
  positionMs: number;
  autoNext: boolean;
  loop: boolean;
  speed: number;
  startMuted: boolean;
  keepAlive: boolean;
  presentation: 'fullscreen';
  showTitle: string;
  panel: string;
  tabId: string;
}

export interface PluginVideoTrackSourceUpdate {
  source: PluginResolvedAudioSource;
  expiresAt?: number;
}

export interface PluginVideoTrackSummary {
  id: string;
  title: string;
  artist: string;
  album: string;
  durationMs: number;
}

export interface PluginVideoPlayerState {
  active: boolean;
  isOwner: boolean;
  ownerPluginId: string;
  ownerPluginName: string;
  state: 'idle' | 'buffering' | 'playing' | 'paused' | 'ended' | 'error';
  index: number;
  trackCount: number;
  currentTrack: PluginVideoTrackSummary | null;
  positionMs: number;
  durationMs: number;
  bufferedMs: number;
  speed: number;
  muted: boolean;
  presentation: 'fullscreen' | 'pip' | 'background_audio';
  subtitleLang: string;
  expiring: boolean;
  error: string;
  errorCode: string;
}

/** 插件给正文局部加的样式；没写的项跟随读者设置。 */
export interface PluginStyleRule {
  id: string;
  /** 空串：不靠正则，只用在正文处理函数按范围点名（styleRanges）的地方。 */
  pattern: string;
  crossParagraph: boolean;
  weight?: number;
  /** 相对正文字号的倍数。 */
  sizeScale?: number;
  color?: string;
  colorDark?: string;
  highlight?: string;
  highlightDark?: string;
  /** 以命中文字开头的段落的段首缩进字符数。 */
  indent?: number;
  /** 以命中文字开头的段落的对齐：left、center、right。居中、靠右又没写 indent 时按不缩进。 */
  align?: string;
  /** reader.pickFont 给的字体标识；认不出或字体已删时用正文字体，其余样式照常。 */
  fontId?: string;
}

/** 一章里的一句话，凭原文和前后文找，不靠固定的位置。 */
export interface PluginTextQuote {
  text: string;
  prefix: string;
  suffix: string;
  /** 大概在章内哪个字符，同样的话出现几次时挑最近的；-1 不知道。 */
  startOffset: number;
}

export interface PluginStyleRuleState {
  id: string;
  active: boolean;
  /** slow：匹配太慢，这次运行里不再用它。 */
  reason: string;
  /** 写了 fontId，但那款字体不在了（或不是本机选的），正在用正文字体。 */
  fontMissing: boolean;
}

export interface PluginFontPickRequest {
  pluginId: string;
  pluginName: string;
  /** 给什么文字选，已清洗，可能为空。 */
  label: string;
}

/** 用户选的字体。fontId 为空是选了“跟随正文”。插件拿不到文件路径，也看不到其他字体。 */
export interface PluginFontChoice {
  fontId: string;
  name: string;
}

export interface PluginStyleState {
  /** 这些规则正用在打开着的这本书上。 */
  active: boolean;
  /** 空串；noBook 没打开书、denied 用户关掉了、bookOff 本书停用了插件、notApplied 阅读页还没用上（漫画、PDF、文件排版不套用）。 */
  reason: string;
  rules: PluginStyleRuleState[];
}

export interface PluginSpeechRequest {
  text: string;
  /** 空串表示不挑语言。 */
  lang: string;
  rate: number;
  pitch: number;
  /** getVoices 给的 id，或插件自己 tts 音色的 id；空串由宿主选。 */
  voiceId: string;
}

export interface PluginSpeechStart {
  id: string;
  voiceId?: string;
  /** 没能开始时给出，如 UNAVAILABLE。 */
  code?: string;
  message?: string;
}

export interface PluginSpeechState {
  speaking: boolean;
  id: string;
}

export interface PluginSpeechVoice {
  id: string;
  name: string;
  /** 用户自己加的在线音色不知道是什么语言，为空串。 */
  lang: string;
  gender: string;
  source: string;
  /** 用户在朗读设置里选着的。 */
  current: boolean;
}

export interface PluginEngineHostPort {
  pluginsRootDir(): string;
  tempRootDir(): string;
  platformName(): 'harmonyos' | 'node';
  /** 宿主应用自己的版本。 */
  hostVersion?(): PluginHostVersion;
  isDarkMode(): boolean;
  /** 本机是否已确认《在线内容扩展使用须知》，用于放行 requiresWebParseGate(manifest) 的已启用插件。 */
  isWebParseEnabled(): boolean;

  // File & archive operations for installer and sandboxed plugin fs
  readFileBytes(absPath: string): Promise<Uint8Array>;
  readFileText(absPath: string): Promise<string>;
  writeFileBytes(absPath: string, data: Uint8Array): Promise<void>;
  writeFileText(absPath: string, text: string): Promise<void>;
  /** 追加到文件末尾，文件不存在则新建。 */
  appendFileBytes?(absPath: string, data: Uint8Array): Promise<void>;
  listDir(absPath: string): Promise<string[]>;
  exists(absPath: string): Promise<boolean>;
  statPath?(absPath: string): Promise<PluginFileStat | null>;
  mkdirs(absPath: string): Promise<void>;
  removePath(absPath: string): Promise<void>;
  renamePath(fromAbsPath: string, toAbsPath: string): Promise<void>;
  extractZip(zipAbsPath: string, destDirAbsPath: string): Promise<void>;
  sha256Hex(data: Uint8Array): Promise<string>;
  /** 用 SPKI DER 公钥校验 Ed25519 签名；平台不支持时不实现，带签名的安装包会被拒绝。 */
  verifyEd25519?(publicKeySpki: Uint8Array, data: Uint8Array, signature: Uint8Array): Promise<boolean>;

  // Persistence for registry, per-plugin config, kv, and encrypted secrets
  loadRegistryJson(): Promise<string>;
  saveRegistryJson(rawJson: string): Promise<void>;
  loadPluginKvJson(pluginId: string): Promise<string>;
  savePluginKvJson(pluginId: string, rawJson: string): Promise<void>;
  getSecret(pluginId: string, key: string): Promise<string>;
  setSecret(pluginId: string, key: string, value: string): Promise<void>;
  clearPluginSecrets(pluginId: string): Promise<void>;
  /** 卸载时清掉插件自己的 Cookie 分库；没有分库的宿主不实现。 */
  clearPluginCookies?(pluginId: string): Promise<void>;
  /** 只清插件 Cookie 库里会发往该地址的那些。 */
  clearPluginCookiesForUrl?(pluginId: string, url: string): Promise<void>;
  /** 插件文件缓存（qingye.cache）的目录，放在系统可清理的缓存区；不支持的宿主不实现。 */
  pluginCacheDir?(pluginId: string): string;
  /**
   * 运行时域名授权（network.requestDomain）：用户确认后追加进该插件的 domains 白名单，持久保存、卸载清除。
   * get 是同步调用（每次宿主调用都要合进白名单），宿主应缓存在内存里。
   */
  getPluginDomainGrants?(pluginId: string): string[];
  setPluginDomainGrants?(pluginId: string, hosts: string[]): Promise<void>;
  /** 弹出宿主确认框：插件请求访问某个域名，用户同意返回 true。 */
  confirmPluginDomainGrant?(spec: PluginDomainGrantRequest): Promise<boolean>;

  // Host capabilities exposed to plugins
  httpRequest(pluginId: string, req: PluginHttpRequest): Promise<PluginHttpResponse>;
  /** 收到响应头就返回。与 httpRequest 一样不得自行跟随重定向。 */
  openHttpStream?(pluginId: string, req: PluginHttpRequest): Promise<PluginHttpStream>;
  /** 握手完成后返回。 */
  openWebSocket?(pluginId: string, spec: PluginSocketOpenSpec): Promise<PluginSocket>;
  /** 解析域名的全部 IP，供引擎拦截“公网域名指向内网”；不提供时只做字面量检查。 */
  resolveHostAddresses?(host: string): Promise<string[]>;
  cssSelect(html: string, rule: string, all: boolean): Promise<string | string[]>;
  xpathSelect(html: string, expr: string): Promise<string[]>;
  jsonPathSelect(jsonText: string, expr: string): Promise<Object | null>;
  regexTransform(text: string, pattern: string, replacement: string | null): Promise<string | string[]>;
  digestHex(algorithm: string, data: Uint8Array): Promise<string>;
  hmacHex(algorithm: string, key: Uint8Array, data: Uint8Array): Promise<string>;
  aesEncrypt(options: PluginAesOptions, plain: Uint8Array): Promise<Uint8Array>;
  aesDecrypt(options: PluginAesOptions, cipher: Uint8Array): Promise<Uint8Array>;
  base64Encode(data: Uint8Array): string;
  base64Decode(b64: string): Uint8Array;

  // Reader & UI hooks
  getActiveBookContext(): Promise<PluginBookContext | null>;
  /** allowShelf 为 true（插件声明了 bookshelf.list）时，本次启动没开过书就回退到书架里最近读的一本。 */
  getLastBookContext?(allowShelf: boolean): Promise<PluginBookContext | null>;
  /** bookUrl 为空指当前书；allowShelf 为 false 时查别的书抛错。 */
  getBookToc?(bookUrl: string, allowShelf: boolean): Promise<PluginTocEntry[]>;
  getBookInfo?(bookUrl: string, allowShelf: boolean, pluginId: string): Promise<PluginBookInfo>;
  /**
   * 若干章的已缓存正文，不联网；bookUrl 与 allowShelf 同 getBookToc，没有打开的书时为空数组。
   * masked 为 true 时图片与互动标记换成占位符，和 contentProcessor 收到的 text 一样；否则去掉。
   */
  getChapterTexts?(chapterIndexes: number[], bookUrl: string, allowShelf: boolean, masked: boolean): Promise<PluginChapterText[]>;
  listShelfBooks?(request: PluginShelfRequest, pluginId: string): Promise<PluginShelfPage>;
  getReadingStats?(request: PluginReadingStatsRequest): Promise<PluginReadingStats>;
  getReadingSessions?(request: PluginReadingSessionsRequest): Promise<PluginReadingSessionPage>;
  /** quote 不为空时 chapterIndex 一定给了：打开后跳到这一章里的这句话。 */
  openShelfBook?(bookUrl: string, chapterIndex: number, quote: PluginTextQuote | null): Promise<boolean>;
  /** 这本书在不在书架上。allowAny 为 false 时只能问当前书和本插件内容源的书，问别的抛错。 */
  isBookOnShelf?(bookUrl: string, pluginId: string, allowAny: boolean): Promise<boolean>;
  /** 补回被删掉的本插件书源，返回补回的个数；插件停用时为 0。 */
  restorePluginSources?(pluginId: string): Promise<number>;
  /** 让当前书的某一章重新走一遍正文处理；chapterIndex 为 -1 时指当前阅读章节。没有打开书或章节越界返回 false。 */
  /** loaded 为 true 时连同已经处理好、缓存着的其他章一起，chapterIndex 不起作用。 */
  invalidateReaderContent?(chapterIndex: number, pluginId: string, loaded?: boolean): Promise<boolean>;
  /** 整组替换本插件的正文样式规则；bookUrl 为空是对所有书通用的那组，空数组删除这一组。 */
  setPluginStyleRules?(pluginId: string, bookUrl: string, rules: PluginStyleRule[]): Promise<PluginStyleState>;
  getPluginStyleState?(pluginId: string): Promise<PluginStyleState>;
  /** 卸载时清掉。 */
  clearPluginStyleRules?(pluginId: string): Promise<void>;
  /** 弹出已导入字体的列表让用户选一款；取消返回 null。 */
  pickPluginFont?(spec: PluginFontPickRequest): Promise<PluginFontChoice | null>;
  /** 本插件在当前书某一章的后台补全状态；chapterIndex 为 -1 时指当前阅读章节。 */
  getContentTask?(pluginId: string, chapterIndex: number): Promise<PluginContentTaskState | null>;
  getBookAnnotations(chapterIndex: number, pluginId: string): Promise<PluginAnnotationItem[]>;
  /** 所有书的划线，不含私密书籍。 */
  listAnnotations?(request: PluginAnnotationListRequest, pluginId: string): Promise<PluginAnnotationPage>;
  addBookAnnotation(spec: Record<string, Object | null>, pluginId: string): Promise<boolean>;
  deleteBookAnnotation?(id: string, pluginId: string): Promise<boolean>;
  /** 一次写入多条，返回各条的 id；没有原文或没有打开书的为空串。 */
  addBookAnnotations?(specs: Record<string, Object | null>[], pluginId: string): Promise<string[]>;
  /** 返回实际删掉的条数。 */
  deleteBookAnnotations?(ids: string[], pluginId: string): Promise<number>;
  /** 一次改多条，返回各条是否找到并改了。 */
  updateBookAnnotations?(updates: PluginAnnotationUpdate[], pluginId: string): Promise<boolean[]>;
  getBookBookmarks?(): Promise<PluginBookmarkItem[]>;
  addBookBookmark?(spec: Record<string, Object | null>): Promise<boolean>;
  showToast(pluginName: string, message: string): void;
  openPluginPanel(spec: PluginPanelOpenSpec): Promise<void>;
  postMessageToOpenPanel(pluginId: string, data: Object | null): void;
  emitSearchBatch(pluginId: string, items: Record<string, Object | null>[]): void;
  registerSearchEmitSink?(pluginId: string, fn: (pluginId: string, items: Record<string, Object | null>[]) => void): () => void;
  openVerifyWeb(pluginId: string, spec: PluginVerifyWebSpec): Promise<string>;
  /** ui.loginWeb；不支持的宿主不实现。 */
  openLoginWeb?(pluginId: string, spec: PluginLoginWebSpec): Promise<PluginLoginWebResult>;

  // Shadow book source lifecycle sync for contentSource plugins
  /** 返回书源库是否有改动；旧实现不返回值时按可能有改动处理。 */
  syncShadowBookSource(manifest: PluginManifest, enabled: boolean): Promise<boolean>;
  removeShadowBookSource(pluginId: string): Promise<void>;

  // Online reading & book source manager bridge hooks (optional for test mocks)
  getSourceSummary?(): Promise<PluginSourceSummary>;
  openSourceRoute?(target: PluginSourceRouteTarget): Promise<boolean>;

  // Plugin manager route, summary & controlled install hooks (optional for test mocks)
  getPluginSummary?(): Promise<PluginSummary>;
  openPluginManagerRoute?(
    callerPluginId: string,
    callerPluginName: string,
    target: PluginManagerRouteTarget,
    options?: PluginManagerRouteOptions
  ): Promise<boolean>;
  requestPluginInstall?(req: PluginInstallRequest): Promise<PluginInstallResult>;
  /** 用关键词打开宿主全网搜索（关键词已由 normalizePluginSearchKeyword 清洗）。 */
  openGlobalSearch?(keyword: string): Promise<boolean>;
  /**
   * 内容源插件的登录 / 机构等状态变了：丢掉宿主为这些影子书源缓存的发现菜单与发现结果，并通知发现页重新加载。
   * sourceUrls 已由能力守卫限定为调用方清单自己声明的影子书源地址。
   */
  invalidatePluginContentSources?(pluginId: string, sourceUrls: string[]): Promise<void>;
  // source.read：插件借用户已启用的书源搜索、浏览发现；参数已由能力守卫校验
  listPluginSources?(pluginId: string): Promise<PluginSourceInfo[]>;
  getPluginSourceExploreMenus?(pluginId: string, sourceId: string): Promise<PluginSourceExploreMenu[]>;
  getPluginSourceExploreFilters?(pluginId: string, sourceId: string): Promise<PluginSourceExploreFilter[]>;
  setPluginSourceExploreFilter?(pluginId: string, sourceId: string, title: string,
    option: string): Promise<PluginSourceExploreFilter[]>;
  explorePluginSource?(pluginId: string, sourceId: string, menuId: string, page: number,
    options?: PluginSourceExploreOptions): Promise<PluginSourceItemPage>;
  searchPluginSources?(pluginId: string, request: PluginSourceSearchRequest): Promise<PluginSourceItemPage>;
  openPluginSourceBook?(pluginId: string, request: PluginSourceOpenRequest): Promise<boolean>;

  // Official cloud sync manager bridge hooks (optional for test mocks)
  getSyncSummary?(): Promise<PluginSyncSummary>;
  openSyncRoute?(target: PluginSyncRouteTarget): Promise<boolean>;
  triggerSyncNow?(): Promise<PluginSyncRunResult>;

  // Account login manager bridge hooks (optional for test mocks)
  getAccountSummary?(): Promise<PluginAccountSummary>;
  openAccountRoute?(target: PluginAccountRouteTarget): Promise<boolean>;
  logoutAccount?(): Promise<boolean>;

  // MiMo reading manager bridge hooks (optional for test mocks)
  getMimoSummary?(): Promise<PluginMimoSummary>;
  openMimoRoute?(target: PluginMimoRouteTarget): Promise<boolean>;
  setMimoEnabled?(enabled: boolean): Promise<boolean>;
  clearMimoCache?(): Promise<boolean>;

  // Multi-role (Cast) reading manager bridge hooks (optional for test mocks)
  getCastSummary?(): Promise<PluginCastSummary>;
  openCastRoute?(target: PluginCastRouteTarget): Promise<boolean>;
  setCastEnabled?(enabled: boolean): Promise<boolean>;

  // Official AI feature manager bridge hooks (optional for test mocks)
  getAiSuperResSummary?(): Promise<PluginAiSuperResSummary>;
  openAiSuperResRoute?(target: PluginAiSuperResRouteTarget): Promise<boolean>;
  getAiColorSummary?(): Promise<PluginAiColorSummary>;
  openAiColorRoute?(target: PluginAiColorRouteTarget): Promise<boolean>;
  getAiTranslateSummary?(): Promise<PluginAiTranslateSummary>;
  openAiTranslateRoute?(target: PluginAiTranslateRouteTarget): Promise<boolean>;
  getAiSubtitleSummary?(): Promise<PluginAiSubtitleSummary>;
  openAiSubtitleRoute?(target: PluginAiSubtitleRouteTarget): Promise<boolean>;
  getEyeTurnSummary?(): Promise<PluginEyeTurnSummary>;
  openEyeTurnRoute?(target: PluginEyeTurnRouteTarget): Promise<boolean>;

  // Controlled system import/export, share & write-only clipboard hooks (optional for test mocks)
  /** 弹出系统文件选择器让用户选一个文件；用户取消返回 null。 */
  pickImportFile?(pluginId: string, spec: PluginPickFileSpec): Promise<PluginPickedFile | null>;
  /** 一次选多个（至多 maxCount 个），取消返回空数组；destOf 给出每个文件要存到哪里，不存文件时不传。 */
  pickImportFiles?(pluginId: string, spec: PluginPickFileSpec, maxCount: number, maxTotalBytes: number,
    destOf?: (index: number, name: string) => string): Promise<PluginPickedFile[]>;
  /** 选一个文件夹，把里面符合条件的文件复制到 destOf 给的位置；取消返回 null。 */
  pickImportFolder?(pluginId: string, spec: PluginPickFolderSpec,
    destOf: (index: number, name: string) => string): Promise<PluginPickedFolder | null>;
  /** 这台设备能不能选文件夹。 */
  canPickFolder?(): boolean;
  openVerifyWebDetail?(pluginId: string, spec: PluginVerifyWebSpec): Promise<PluginVerifyWebResult>;
  networkState?(): PluginNetworkState;
  haptic?(strength: 'light' | 'heavy'): void;
  /** 念一小段文字：选好音色、开始合成就返回，念完与出错由宿主另行通知面板。 */
  speechSpeak?(pluginId: string, request: PluginSpeechRequest): Promise<PluginSpeechStart>;
  speechStop?(pluginId: string): boolean;
  speechState?(pluginId: string): PluginSpeechState;
  speechVoices?(pluginId: string): Promise<PluginSpeechVoice[]>;
  /** 让宿主重新调用插件的 voicesHandler；没有声明时返回 false。 */
  refreshTtsVoices?(pluginId: string): boolean;
  /** 插件自己的 Cookie 库里会发往该地址的 Cookie 名。 */
  pluginCookieNames?(pluginId: string, url: string): string[];
  saveExportFile?(pluginId: string, spec: PluginSaveFileSpec, bytes?: Uint8Array): Promise<boolean>;
  shareContent?(pluginId: string, spec: PluginShareSpec, bytes?: Uint8Array): Promise<boolean>;
  copyToClipboard?(text: string): Promise<boolean>;
  /** 经宿主原生确认弹窗打开外部 http(s) 链接；用户取消返回 false。 */
  openExternalUrl?(pluginId: string, spec: PluginOpenUrlSpec): Promise<boolean>;
  /** 经宿主原生安全控件（PasteButton）确认后读取一次剪贴板纯文本；取消或无文本返回 null。 */
  readFromClipboard?(pluginId: string, spec: PluginReadClipboardSpec): Promise<string | null>;

  // Bottom bar read-only state & settings navigation (ui.tabs; no write APIs)
  getBottomBarState?(): Promise<PluginBottomBarState>;
  isBottomBarTabMounted?(pluginId: string, tabId: string): Promise<boolean>;
  openBottomBarSettings?(): Promise<boolean>;

  // Hosted background audio: ambient multi-track & primary podcast/audio queue (optional for test mocks)
  ambientPlayTrack?(pluginId: string, pluginName: string, spec: PluginAmbientPlaySpec): Promise<PluginAmbientAudioState>;
  ambientSetVolume?(pluginId: string, trackId: string, volume: number): Promise<PluginAmbientAudioState>;
  ambientSetMasterVolume?(pluginId: string, volume: number): Promise<PluginAmbientAudioState>;
  ambientPause?(pluginId: string): Promise<PluginAmbientAudioState>;
  ambientResume?(pluginId: string): Promise<PluginAmbientAudioState>;
  ambientStop?(pluginId: string, trackId?: string): Promise<PluginAmbientAudioState>;
  ambientSetFollowPrimary?(pluginId: string, enabled: boolean): Promise<PluginAmbientAudioState>;
  ambientSetTimer?(pluginId: string, minutes: number): Promise<PluginAmbientAudioState>;
  ambientGetState?(pluginId: string): Promise<PluginAmbientAudioState>;

  audioPlayerPlay?(pluginId: string, spec: PluginAudioPlaySpec): Promise<PluginAudioPlayerState>;
  audioPlayerPause?(pluginId: string): Promise<PluginAudioPlayerState>;
  audioPlayerResume?(pluginId: string): Promise<PluginAudioPlayerState>;
  audioPlayerToggle?(pluginId: string): Promise<PluginAudioPlayerState>;
  audioPlayerStop?(pluginId: string): Promise<PluginAudioPlayerState>;
  audioPlayerSeek?(pluginId: string, positionMs: number): Promise<PluginAudioPlayerState>;
  audioPlayerSeekBy?(pluginId: string, deltaMs: number): Promise<PluginAudioPlayerState>;
  audioPlayerNext?(pluginId: string): Promise<PluginAudioPlayerState>;
  audioPlayerPrevious?(pluginId: string): Promise<PluginAudioPlayerState>;
  audioPlayerJumpTo?(pluginId: string, index: number, positionMs?: number): Promise<PluginAudioPlayerState>;
  audioPlayerSetQueue?(pluginId: string, tracks: PluginAudioTrackResolved[], index?: number): Promise<PluginAudioPlayerState>;
  audioPlayerSetSpeed?(pluginId: string, speed: number): Promise<PluginAudioPlayerState>;
  audioPlayerSetTimer?(pluginId: string, minutes: number, fadeOutSeconds?: number): Promise<PluginAudioPlayerState>;
  audioPlayerSetVolume?(pluginId: string, volume: number): Promise<PluginAudioPlayerState>;
  audioPlayerUpdateTrackSource?(pluginId: string, index: number,
    update: PluginAudioTrackSourceUpdate): Promise<PluginAudioPlayerState>;
  audioPlayerGetState?(pluginId: string): Promise<PluginAudioPlayerState>;
  /** 面板按需启停高频音频电平推送（intervalMs 已由能力守卫钳位至 60–1000ms）。 */
  audioPlayerSetLevelSampling?(pluginId: string, enabled: boolean, intervalMs: number): Promise<boolean>;

  // Hosted video playback (reuses native VideoPlayer + VideoAvSession)
  videoPlayerPlay?(pluginId: string, spec: PluginVideoPlaySpec): Promise<PluginVideoPlayerState>;
  videoPlayerPause?(pluginId: string): Promise<PluginVideoPlayerState>;
  videoPlayerResume?(pluginId: string): Promise<PluginVideoPlayerState>;
  videoPlayerToggle?(pluginId: string): Promise<PluginVideoPlayerState>;
  videoPlayerStop?(pluginId: string): Promise<PluginVideoPlayerState>;
  videoPlayerSeek?(pluginId: string, positionMs: number): Promise<PluginVideoPlayerState>;
  videoPlayerSeekBy?(pluginId: string, deltaMs: number): Promise<PluginVideoPlayerState>;
  videoPlayerNext?(pluginId: string): Promise<PluginVideoPlayerState>;
  videoPlayerPrevious?(pluginId: string): Promise<PluginVideoPlayerState>;
  videoPlayerJumpTo?(pluginId: string, index: number, positionMs?: number): Promise<PluginVideoPlayerState>;
  videoPlayerSetQueue?(pluginId: string, tracks: PluginVideoTrackResolved[], index?: number): Promise<PluginVideoPlayerState>;
  videoPlayerSetSpeed?(pluginId: string, speed: number): Promise<PluginVideoPlayerState>;
  videoPlayerSetMuted?(pluginId: string, muted: boolean): Promise<PluginVideoPlayerState>;
  videoPlayerSetSubtitles?(pluginId: string, lang: string): Promise<PluginVideoPlayerState>;
  videoPlayerUpdateTrackSource?(
    pluginId: string,
    index: number,
    update: PluginVideoTrackSourceUpdate
  ): Promise<PluginVideoPlayerState>;
  videoPlayerGetState?(pluginId: string): Promise<PluginVideoPlayerState>;
}

export class PluginEngineHost {
  private static installedPort: PluginEngineHostPort | null = null;

  static install(port: PluginEngineHostPort): void {
    PluginEngineHost.installedPort = port;
  }

  static isInstalled(): boolean {
    return PluginEngineHost.installedPort !== null;
  }

  static port(): PluginEngineHostPort {
    if (!PluginEngineHost.installedPort) {
      throw new Error('PluginEngineHostPort 尚未初始化');
    }
    return PluginEngineHost.installedPort;
  }
}
