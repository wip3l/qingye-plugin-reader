/**
 * 万象轻页 (io.qingye.modular) 插件运行时 TypeScript 类型声明
 * API 版本: 1 (formatVersion: 1)
 */

export interface QingyeEnvInfo {
  pluginId: string;
  /** 插件自己的版本。 */
  version: string;
  /** 宿主应用的版本名（如 `1.1.12`）与每次发版递增的版本号；旧宿主没有。 */
  hostVersion?: string;
  hostBuild?: number;
  platform: 'harmonyos' | 'node';
  darkMode: boolean;
  locale: string;
  /** 宿主能力标记；旧宿主没有此字段，按「不支持」处理。 */
  capabilities?: {
    /** contentSources 漫画图片条目支持 `reorder`（原生条带重排）。 */
    pluginImageReorder?: boolean;
    /** 支持 `reader.invalidateContent`。 */
    readerInvalidateContent?: boolean;
    /** `contentProcessor` 可返回 `{ text, deferred }`，先显示正文、后台补全。 */
    contentProcessorDeferred?: boolean;
    /** `kv.getMany` / `setMany` / `deleteMany`。 */
    kvBatch?: boolean;
    /** `qingye.cache`（文件缓存，64 MiB，按最久未用淘汰）。 */
    fileCache?: boolean;
    /** http 的 `cookieMode` 与 `http.clearCookies`。 */
    httpCookieMode?: boolean;
    /** http 的 `throwOnError: false` 与 `errorCode`。 */
    httpErrorCode?: boolean;
    /** 图片条目的 `reorder` 支持到 16 Mi 像素（旧宿主 4 Mi）。 */
    pluginImageReorderLarge?: boolean;
    /** `source.openBook` 的第二个参数与直接传书的写法；自己内容源的条目带 `bookUrl`。 */
    sourceOpenOptions?: boolean;
    /** `audio.player` 曲目的 `lazySource`、`updateTrackSource`，队列最多 5000 条。 */
    audioLazyQueue?: boolean;
    /** `audio.player.setVolume` 与 `setTimer` 的 `fadeOutSeconds`。 */
    audioPlayerVolume?: boolean;
    /** `ui.openPanel` 的外观参数与 `tabId`、阅读页面板叠层、`ui.onResume`、`close(result)` */
    panelOpenOptions?: boolean;
    /** `ui.pickFile` 的 `multiple` */
    pickFileMultiple?: boolean;
    /** `ui.pickFile` 的 `folder`；设备不支持选文件夹时为 false */
    pickFolder?: boolean;
    /** `ui.verifyWeb` 的 `detail`、`waitForSelector` 自动完成、面板里的 `ui.verifyWeb` */
    verifyWebDetail?: boolean;
    httpCookieNames?: boolean;
    /** `env.network()` 与面板 `lifecycle` */
    networkState?: boolean;
    haptic?: boolean;
    /** `qingye.speech` */
    speech?: boolean;
    /** `contributes.tts` 的 `voicesHandler`、时限、音色说明字段，合成入参里的书与章，`tts.refreshVoices` */
    ttsDynamicVoices?: boolean;
    /** `readerEvents` 的 `ttsStart` / `ttsPause` / `ttsResume` / `ttsChapterChange` / `ttsStop` */
    ttsEvents?: boolean;
    /** `env.run()` */
    runContext?: boolean;
    /** `deferred` 分轮续跑、`afterReturn` 与 `reader.getContentTask`。 */
    contentTaskRounds?: boolean;
    /** http 的 `cancelKey` 与 `http.cancel`。 */
    httpCancel?: boolean;
    /** http 的 `httpVersion` / `proxy` / `cache`。 */
    httpTransportOptions?: boolean;
    /** 响应里的 `accessSignal`。 */
    httpAccessSignal?: boolean;
    /** `http.stream` 与 `http.batchStream`。 */
    httpStream?: boolean;
    httpDownload?: boolean;
    /** `qingye.ws` */
    webSocket?: boolean;
    /** `fs.appendBytes` */
    fsAppend?: boolean;
    /** 划线带 `style` / `own`，`addAnnotation` 接受 `style` / `prefix` / `suffix`。 */
    annotationOwnership?: boolean;
    /** 音频内容源的播放事件 `handlers.playback`。 */
    audioPlaybackEvents?: boolean;
    /** 内容源 `content` 入参里的 `intent`。 */
    contentIntent?: boolean;
    /** `reader.addAnnotations` / `deleteAnnotations`，以及划线的 `opacity`、`underlineWidth`、`listed`。 */
    annotationBatch?: boolean;
    /** `readerEvents` 的 `annotationClick`。 */
    annotationClick?: boolean;
    /** `reader.getLastBookContext` / `getToc` / `getBookInfo`，以及上下文与正文处理入参里的 `chapterCount`、前后章名。 */
    readerOutline?: boolean;
    /** `reader.getChapterText` / `peekChapters`。 */
    readerChapterText?: boolean;
    /** `qingye.bookshelf`（需 `bookshelf.list`）。 */
    bookshelfList?: boolean;
    /** `reader.updateAnnotation(s)`，`getAnnotations` 带 `prefix` / `suffix` / `underlineWidth` / `userEdited`。 */
    annotationUpdate?: boolean;
    /** `contentProcessor` 入参的 `markerOffsets`；划线原文可以跨过占位符。 */
    contentOffsetMap?: boolean;
    /** 互动标记的 `cardOnly`：只画热评卡，不画气泡。 */
    commentCardOnly?: boolean;
    /** `contributes.interaction` 的 `nativeDetails`：`panelHandler` 返回 `{ sheet }` */
    interactionNativeDetails?: boolean;
    /** 设置项的 `group` / `dependsOn`，设置页动作的 `description` / `danger` / `confirm`，`settingsStatusHandler`。 */
    settingsLayout?: boolean;
    /** `contributes.bookCards`：书籍详情页的信息卡。 */
    bookCards?: boolean;
    /** `bookshelf.list` 的 `addedAt` / `startedAt` / `finishedAt` / `latestChapterUpdatedAt`，本地书的 `shelfAdd` / `shelfRemove`。 */
    bookshelfTimeline?: boolean;
    /** `readerEvents` 的 `bookFinished`。 */
    bookFinishedEvent?: boolean;
    /** `reader.getChapterText` / `peekChapters` 的 `masked`。 */
    chapterTextMasked?: boolean;
    /** `readerEvents` 的 `shelfAdd` / `shelfRemove`，书籍上下文里的 `inShelf`，`bookshelf.has`。 */
    shelfEvents?: boolean;
    /** `readerEvents` 的 `progressSave`。 */
    progressEvents?: boolean;
    /** `source.restore`。 */
    sourceRestore?: boolean;
    /** `contentProcessor` 返回的 `titleInImage`。 */
    titleInImage?: boolean;
    /** `reader.invalidateContent({ scope: 'loaded' })`。 */
    invalidateLoaded?: boolean;
    /** `readerActions` 的 `stateHandler`。 */
    readerActionState?: boolean;
    /** `reader.setStyleRules` / `getStyleRules`。 */
    styleRules?: boolean;
    /** `reader.pickFont` 与样式规则的 `fontId`。 */
    styleRuleFont?: boolean;
    /** 样式规则的 `align`；之前的宿主会忽略它。 */
    styleRuleAlign?: boolean;
    /** `contentProcessor` 返回的 `styleRanges`；样式规则可以不写 `pattern`，之前的宿主会因此拒绝整组。 */
    styleRanges?: boolean;
    /** `bookshelf.openBook` 的 `quote`。 */
    openBookQuote?: boolean;
    /** `annotationClick` 可以返回 `{ sheet }`，由宿主弹「划线想法」面板。 */
    annotationSheet?: boolean;
    /** `getChapterText` / `peekChapters` 的 `bookUrl`。 */
    chapterTextByBook?: boolean;
    /** `bookshelf.list` 的 `coverUrl` / `wordCount`，`getBookInfo` 的 `coverUrl`。 */
    shelfCover?: boolean;
    /** 书架列表、书籍信息与上下文里的 `workId`，`readerEvents` 的 `bookSourceChange`。 */
    workId?: boolean;
    /** `bookshelf.getReadingStats` / `getReadingSessions`（需 `bookshelf.stats`）。 */
    readingStats?: boolean;
    /** `reader.listAnnotations`（需 `annotations.list`），划线带 `origin` / `updatedAt`，`readerEvents` 的 `annotationChange`。 */
    annotationList?: boolean;
    /** 划线的 `listed: 'hidden'`。 */
    annotationHidden?: boolean;
  };
}

export interface QingyeHttpRequestOptions {
  url: string;
  method?: 'GET' | 'POST' | 'PUT' | 'DELETE' | 'HEAD';
  headers?: Record<string, string>;
  body?: string | Record<string, unknown>;
  timeoutMs?: number;
  responseType?: 'text' | 'bytes';
  /**
   * 响应体字节上限（1 B - 16 MiB）。
   * - 配合 `truncateOnLimit: true` 或 `returnPartialOnTimeout: true` 时走系统流式切片通道（省略 `maxBytes` 默认 256 KiB），读满即中止连接并返回截断结果；
   * - 两者均为 false/省略时走常规完整接收通道，超出 `maxBytes` 时抛错（`responseType: "bytes"` 省略时默认上限 20 MiB）。
   */
  maxBytes?: number;
  /** 是否开启流式有界切片并在达到 maxBytes 时按截断成功返回（默认 false；设为 true 或 returnPartialOnTimeout: true 时才进入流式切片模式） */
  truncateOnLimit?: boolean;
  /** 是否开启流式有界切片并在超时且已收到响应头/部分字节时按部分响应返回（默认 false） */
  returnPartialOnTimeout?: boolean;
  /**
   * 与本插件上一个发往同一主机的请求至少间隔多少毫秒才发出（0-30000，默认 0 不节流）。
   * 按「插件 + 主机」排队，面板与后台脚本共用；排队超过 50 秒直接报错。
   */
  minIntervalMs?: number;
  /**
   * `jar`（默认）：自动带上并保存插件自己的 Cookie。`manual`：不带也不存，只发 `headers.Cookie` 里写的；
   * 响应的 `set-cookie` 由插件自己读取（重定向途中各跳的不会返回）。
   */
  cookieMode?: 'jar' | 'manual';
  /** 给请求起个名字，之后可以在别处（例如面板里）用 `http.cancel(同名)` 叫停。同名的会一起停。 */
  cancelKey?: string;
  /** `'1.1'`：强制 HTTP/1.1。省略时由系统协商。 */
  httpVersion?: '1.1';
  /** `'direct'`：不走系统代理直接连。默认 `'system'`。域名白名单与局域网限制不变。 */
  proxy?: 'system' | 'direct';
  /** `'no-store'`：不读也不写系统的 HTTP 缓存。 */
  cache?: 'default' | 'no-store';
  /** false：没拿到响应时不抛错，返回 `{ ok: false, status: 0, error, errorCode }`。参数、权限与白名单错误仍然抛出。批量请求本来就不抛，忽略此项。 */
  throwOnError?: boolean;
}

/** 没拿到响应的原因。`BLOCKED`：地址不在白名单或指向内网；`THROTTLED`：节流排队过久；`NETWORK`：其余网络错误。 */
export type QingyeHttpErrorCode = 'TIMEOUT' | 'DNS' | 'CONNECT' | 'TLS' | 'TOO_LARGE' | 'CANCELLED' | 'BLOCKED' |
  'REDIRECT' | 'THROTTLED' | 'NETWORK';

export interface QingyeHttpResponse {
  /** 只在 `throwOnError: false` 时出现；HTTP 4xx / 5xx 也算拿到了响应，为 true。 */
  ok?: boolean;
  error?: string;
  errorCode?: QingyeHttpErrorCode;
  status: number;
  headers: Record<string, string>;
  text: string;
  finalUrl: string;
  /** 本次请求总耗时（毫秒，含宿主逐跳跟随的重定向，不含节流排队）；可用于线路测速。http.batch 失败项也带此字段。 */
  durationMs?: number;
  /** 因 minIntervalMs 节流排队等了多少毫秒；没排队时省略。 */
  queuedMs?: number;
  bytes?: Uint8Array;
  /** 是否因达到 maxBytes 或流式超时而截断返回 */
  truncated?: boolean;
  /** 本次实际读取到的响应体字节数 */
  bytesRead?: number;
  /** 流式读取时是否因超时提前结束 */
  timedOut?: boolean;
  /** 401 / 403 / 503 且站点要求先过人机验证（目前只识别 Cloudflare）。可提示用户用 `ui.verifyWeb` 验证后重试。 */
  accessSignal?: 'challenge_required';
}

export interface QingyeHttpStreamOptions extends Omit<QingyeHttpRequestOptions,
  'url' | 'body' | 'responseType' | 'truncateOnLimit' | 'returnPartialOnTimeout' | 'throwOnError'> {
  body?: string | Record<string, unknown> | Uint8Array | ArrayBuffer;
  /** `text`（默认，按 UTF-8 解码）、`sse`（拆好的事件）、`bytes`。 */
  mode?: 'text' | 'sse' | 'bytes';
  /** 整条连接的总时限，1000–600000 毫秒，默认 120000。 */
  timeoutMs?: number;
  /** 累计最多读多少字节，默认 16 MiB，最高 64 MiB；超过时抛错。 */
  maxBytes?: number;
}

export interface QingyeSseEvent {
  /** 没写 `event:` 时为 `message`。 */
  event: string;
  data: string;
  id?: string;
}

export interface QingyeHttpStreamChunk {
  /** 读完了。之后再读仍返回 done，不报错。 */
  done: boolean;
  /** 这次等到时限也没有新内容；接着读即可。 */
  timedOut: boolean;
  /** 状态码已知时才有；读完时一定有。 */
  status?: number;
  /** `mode: 'text'`；不会把一个字符切成两半。 */
  text?: string;
  /** `mode: 'sse'` */
  events?: QingyeSseEvent[];
  /** `mode: 'bytes'` */
  bytes?: Uint8Array;
}

export interface QingyeHttpStreamHead {
  id: string;
  /** 服务器还没发完时系统可能不给状态码，那时为 0；读完后看 `read` 结果里的 `status`。 */
  status: number;
  headers: Record<string, string>;
  finalUrl: string;
  accessSignal?: 'challenge_required';
}

/** 后台脚本里的流；`timeoutMs` 为这次最多等多久，0–30000，默认 10000。 */
export interface QingyeHttpStream extends QingyeHttpStreamHead {
  read(options?: { timeoutMs?: number } | number): QingyeHttpStreamChunk;
  close(): boolean;
}

export interface QingyePanelHttpStream extends QingyeHttpStreamHead {
  read(options?: { timeoutMs?: number } | number): Promise<QingyeHttpStreamChunk>;
  close(): Promise<boolean>;
}

export interface QingyeHttpBatchStep {
  /** `index` 是它在 requests 里的下标。这次没等到时为 null。 */
  item: (QingyeHttpBatchItemResult & { index: number }) | null;
  /** 还有多少条没交出来。 */
  pending: number;
  /** 全部交完（或已取消）。 */
  done: boolean;
}

export interface QingyeHttpBatchStream {
  id: string;
  total: number;
  next(options?: { timeoutMs?: number } | number): QingyeHttpBatchStep;
  /** 不再发剩下的，正在进行的也断开。 */
  cancel(): boolean;
}

export interface QingyePanelHttpBatchStream {
  id: string;
  total: number;
  next(options?: { timeoutMs?: number } | number): Promise<QingyeHttpBatchStep>;
  cancel(): Promise<boolean>;
}

export interface QingyeHttpDownloadOptions extends Omit<QingyeHttpStreamOptions, 'mode'> {
  /** 文件大小上限，默认 64 MiB，最高 256 MiB。 */
  maxBytes?: number;
}

export interface QingyeHttpDownloadResult {
  /** 状态码是否 2xx；为 false 时没有写文件。 */
  ok: boolean;
  status: number;
  headers: Record<string, string>;
  finalUrl: string;
  /** 写好的 `data/` 相对路径 */
  path?: string;
  size: number;
  durationMs: number;
  accessSignal?: 'challenge_required';
}

export interface QingyeWebSocketOptions {
  /** `wss://` 或 `ws://`；主机按 `domains` 白名单检查。 */
  url: string;
  headers?: Record<string, string>;
  protocols?: string[];
  /** 整个会话的总时限，1000–600000 毫秒，默认 120000；到点自动断开。 */
  timeoutMs?: number;
  cookieMode?: 'jar' | 'manual';
  proxy?: 'system' | 'direct';
  cancelKey?: string;
}

export interface QingyeWebSocketRead {
  /** 按到达顺序；等到时限也没有新消息时为空数组，不抛错。 */
  frames: ({ text: string; bytes?: undefined } | { bytes: Uint8Array; text?: undefined })[];
  closed: boolean;
  code?: number;
  reason?: string;
  error?: string;
}

export interface QingyeWebSocket {
  id: string;
  send(message: string | Uint8Array | ArrayBuffer): boolean;
  read(options?: { timeoutMs?: number } | number): QingyeWebSocketRead;
  close(): boolean;
}

export interface QingyePanelWebSocket {
  id: string;
  send(message: string | Uint8Array | ArrayBuffer): Promise<boolean>;
  read(options?: { timeoutMs?: number } | number): Promise<QingyeWebSocketRead>;
  close(): Promise<boolean>;
}

export interface QingyeHttpBatchOptions {
  /** 宿主侧最大并发请求数（1..6，默认 4） */
  concurrency?: number;
  /** 各项的默认 minIntervalMs（单项可自己覆盖）；同一主机的项按间隔依次发出。 */
  minIntervalMs?: number;
  /** 整批共用一个名字，`http.cancel` 时一起停。 */
  cancelKey?: string;
}

export interface QingyeHttpBatchItemResult extends QingyeHttpResponse {
  ok: boolean;
  error?: string;
  errorCode?: QingyeHttpErrorCode;
}

export interface QingyeKvSetOptions {
  /** 过期时间（毫秒），到期后自动清理 */
  ttlMs?: number;
}

export interface QingyeKvUsage {
  bytes: number;
  limitBytes: number;
  keyCount: number;
}

export interface QingyeFileStat {
  exists: boolean;
  isDirectory: boolean;
  size: number;
  mtimeMs: number;
}

export interface QingyeFsListOptions {
  recursive?: boolean;
}

export interface QingyeAesOptions {
  mode: 'CBC' | 'ECB' | 'CTR';
  padding?: 'PKCS7' | 'NoPadding';
  keyHex?: string;
  keyBase64?: string;
  keyUtf8?: string;
  ivHex?: string;
  ivBase64?: string;
  ivUtf8?: string;
}

export interface QingyeBookContext {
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
  /** 见 `QingyeShelfBook.workId`。 */
  workId?: string;
}

export interface QingyeTocOptions {
  /** 省略指当前书；查书架上别的书另需 `bookshelf.list`。 */
  bookUrl?: string;
  offset?: number;
  /** 默认且最多 20000。 */
  limit?: number;
}

export interface QingyeTocEntry {
  index: number;
  title: string;
  /** 这一章是某一卷的第一章时给出卷名。 */
  volume?: string;
  /** 本机有没有正文；本地书恒为 true。 */
  cached: boolean;
}

export interface QingyeBookInfo {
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
  /** 本地书的格式（`txt`、`epub`、`pdf` 等），网络书为空串。 */
  format: string;
  mediaType: string;
  chapterCount: number;
  chapterIndex: number;
  chapterTitle: string;
  latestChapterTitle: string;
  /** 以下三项取自 EPUB 文件，拿不到为空串，不联网补全。 */
  isbn: string;
  language: string;
  publisher: string;
  /** 见 `QingyeShelfBook`。 */
  coverUrl: string;
  workId: string;
}

export interface QingyeChapterTextOptions {
  /** 省略指当前书；书架上别的书另需 `bookshelf.list`。 */
  bookUrl?: string;
  /**
   * 为 true 时图片与互动标记换成占位符 `\uE000QYM_<n>_\uE001`，和 `contentProcessor` 收到的 `text` 一样；默认去掉。
   * 看 `capabilities.chapterTextMasked`，旧版宿主忽略它。
   */
  masked?: boolean;
}

export interface QingyeChapterText {
  chapterIndex: number;
  chapterTitle: string;
  /** 本机没有这一章的正文，或这次返回的总量（2 Mi 字符）已满时为 null。 */
  text: string | null;
  /** 只在 `masked: true` 且有正文时才有，同 `contentProcessor` 入参的 `markerOffsets`。 */
  markerOffsets?: QingyeMarkerOffset[];
}

export interface QingyeShelfListOptions {
  offset?: number;
  /** 默认 100，最多 500。 */
  limit?: number;
  /** 只要读过的书。 */
  startedOnly?: boolean;
  /** 带上每本书的累计阅读时长 `readMs`。 */
  includeReadTime?: boolean;
}

export interface QingyeShelfBook {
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
  /** 已读到目录的最后一章（连载书不等于完本）。 */
  reachedLastChapter: boolean;
  /** 最近一次阅读的时间戳；没读过为 0。 */
  lastReadAt: number;
  readMs?: number;
  /** 书源给的字数原文，如「12.3万字」；没有为空串。 */
  wordCount: string;
  /**
   * 封面地址，自己设的封面优先。只有本插件的面板能用 `<img>` 或 CSS 背景加载，脚本取不到，域名不用写进 `domains`；
   * 没有封面为空串，取不到图时返回 404。每次用新拿到的地址，换过封面后地址会变。
   */
  coverUrl: string;
  /**
   * 作品标识：同一部作品换了书源、换了设备也不变，可以拿来当存储的键。网络书按类型、书名、作者认，本地书按文件内容认；
   * 认不出（多半是缺作者）为空串，这时请用 `bookUrl`。
   */
  workId: string;
  /** 加入书架的时间，本地书是导入时间。这几个时间都是毫秒时间戳，不知道或还没有时为 0。 */
  addedAt: number;
  /** 第一次留下阅读进度的时间。 */
  startedAt: number;
  /** 第一次读到最后一章末尾的时间；读完后不再变，追更也不变。 */
  finishedAt: number;
  /** 应用检查更新时发现新章节的时间；本地书恒为 0。 */
  latestChapterUpdatedAt: number;
}

export interface QingyeShelfPage {
  total: number;
  hasMore: boolean;
  books: QingyeShelfBook[];
}

export interface QingyeReadingStatsOptions {
  /** 毫秒时间戳，含；省略为 `to` 往前 30 天。按它落在的那一整天算。 */
  from?: number;
  /** 毫秒时间戳，不含；省略为现在。一次最多 1100 天。 */
  to?: number;
  /** 只看这一本。 */
  bookUrl?: string;
  /** 每天带上 `hours`。 */
  includeHours?: boolean;
  /** 每天带上 `books`。 */
  includeBooks?: boolean;
}

export interface QingyeReadingBook {
  bookUrl: string;
  name: string;
  author: string;
  /** 这个地址的书现在在书架上；删掉的书、换源前的旧地址为 false。 */
  onShelf: boolean;
  readMs: number;
}

export interface QingyeReadingDay {
  /** `YYYY-MM-DD` */
  dayKey: string;
  durationMs: number;
  bookCount: number;
  /** 0–23 点各读了多久（毫秒）；没有起始时刻的记录不在里面。 */
  hours?: number[];
  /** 读得久的在前。 */
  books?: QingyeReadingBook[];
}

export interface QingyeReadingStats {
  totalMs: number;
  activeDays: number;
  /** `totalMs` 里没有起始时刻的部分（导入的、旧版本留下的），只知道是哪天。 */
  untimedMs: number;
  /** 只有读过的日子，早的在前。 */
  days: QingyeReadingDay[];
}

export interface QingyeReadingSessionsOptions {
  /** 同 `QingyeReadingStatsOptions`，一次最多 92 天。 */
  from?: number;
  to?: number;
  bookUrl?: string;
  offset?: number;
  /** 默认 100，最多 500。 */
  limit?: number;
}

export interface QingyeReadingSession {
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

export interface QingyeReadingSessionPage {
  /** 新的在前。 */
  sessions: QingyeReadingSession[];
  hasMore: boolean;
  /** 这段时间里没有起始时刻、排不进会话的时长。 */
  untimedMs: number;
}

export interface QingyeAnnotationItem {
  id: string;
  chapterIndex: number;
  chapterTitle: string;
  selectedText: string;
  noteText: string;
  color: string;
  createdAt: number;
  /** 样式：单实线 / 波浪线 / 虚线 / 背景色 / 字体色 */
  style?: 'solid' | 'wavy' | 'dashed' | 'bg' | 'text';
  /** 是否本插件创建的 */
  own?: boolean;
  opacity?: number;
  startOffset?: number;
  endOffset?: number;
  /** 收进了「我的摘录」 */
  excerpt?: boolean;
  /** 出现在划线列表与统计里 */
  listed?: boolean;
  prefix?: string;
  suffix?: string;
  /** 线宽（vp）；0 为跟随字号 */
  underlineWidth?: number;
  /** 读者改过这条插件画的线（颜色、样式、笔记或摘录）；重画时请保留它 */
  userEdited?: boolean;
  /** 写入时用了 `listed: 'hidden'`，且读者没有改过 */
  hidden?: boolean;
  /** 读者自己划的、本插件画的、别的插件画的（不说是哪一个） */
  origin?: 'user' | 'self' | 'plugin';
  updatedAt?: number;
}

export interface QingyeAnnotationListOptions {
  bookUrl?: string;
  /** 创建时间，毫秒时间戳，`from` 含、`to` 不含。 */
  from?: number;
  to?: number;
  /** 只要在这之后改动过的；给了它就按改动时间从早到晚排，下次接着最后一条的 `updatedAt` 读。 */
  updatedSince?: number;
  /** 只要收进「我的摘录」的。 */
  excerptOnly?: boolean;
  /** 连同不进划线列表的线（插件的装饰线）。 */
  includeUnlisted?: boolean;
  offset?: number;
  /** 默认 100，最多 500。 */
  limit?: number;
}

export interface QingyeListedAnnotation extends QingyeAnnotationItem {
  bookUrl: string;
  bookName: string;
  author: string;
}

export interface QingyeAnnotationPage {
  total: number;
  hasMore: boolean;
  annotations: QingyeListedAnnotation[];
}

/** `reader.updateAnnotation` 的改动；没写的字段不动。 */
export type QingyeAnnotationPatch = Pick<QingyeAddAnnotationSpec, 'selectedText' | 'noteText' | 'color' | 'opacity' | 'style' |
  'underlineWidth' | 'listed' | 'excerpt' | 'startOffset' | 'endOffset' | 'prefix' | 'suffix'>;

export interface QingyeAddAnnotationSpec {
  chapterIndex?: number;
  chapterTitle?: string;
  selectedText?: string;
  /** selectedText 别名 */
  bookText?: string;
  noteText?: string;
  /** noteText 别名 */
  content?: string;
  /** `#RRGGBB`、`#RRGGBBAA`、`rgb()` 或 `rgba()` */
  color?: string;
  startOffset?: number;
  endOffset?: number;
  /** true：同时收进「我的摘录」 */
  excerpt?: boolean;
  /** 不透明度 0.1–1，优先于颜色里的透明度 */
  opacity?: number;
  /** 线宽（vp，0.5–4），省略时跟随字号 */
  underlineWidth?: number;
  /**
   * false：不进划线列表、统计、导出与票根，适合插件画的装饰线；带笔记或收进摘录的照常列出。
   * 'hidden'：带笔记也不列出，适合把外部的批注投影到正文里；读者自己改过或收进摘录后照常列出。
   */
  listed?: boolean | 'hidden';
  /** 省略为 'bg'（背景色） */
  style?: 'solid' | 'wavy' | 'dashed' | 'bg' | 'text';
  /** 紧挨着原文的前文 / 后文（各取 16 字），同样的句子出现多次时用来认准位置 */
  prefix?: string;
  suffix?: string;
}

export interface QingyeBookmarkItem {
  id: string;
  chapterIndex: number;
  chapterTitle: string;
  pageIndex: number;
  startPos: number;
  endPos: number;
  content: string;
  createdAt: number;
}

export interface QingyeAddBookmarkSpec {
  chapterIndex?: number;
  chapterTitle?: string;
  pageIndex?: number;
  startPos?: number;
  endPos?: number;
  content?: string;
  bookText?: string;
}

export interface QingyeSaveFileSpec {
  fileName: string;
  text?: string;
  /** 仅限插件私有 data/ 目录下的相对路径（需同时声明 storage 权限） */
  dataPath?: string;
  mimeType?: string;
}

export interface QingyePickFileSpec {
  /** 允许的扩展名，如 [".json", ".zip"]；也可写图片 MIME：image/*（= png/jpg/jpeg/webp/gif/bmp）、image/png 等。省略表示不限类型 */
  accept?: string[];
  /** 读入内存的形式，默认 "bytes"；"text" 按 UTF-8 解码。读入内存的单文件上限 10 MiB */
  as?: 'bytes' | 'text';
  /**
   * 直接复制到插件私有 data/ 下的路径（需同时声明 storage 权限），此时不回传内容；单文件上限 64 MiB。
   * 多选时写目录（以 `/` 结尾），各文件存成 `<目录><序号>-<原文件名>`，合计上限 1 GiB（1.1.10 及更早为 256 MiB）。
   */
  saveTo?: string;
  /** 为 true 时可以一次选多个，返回数组，取消返回 []。有一个文件不合要求就整批报错，不会只给一部分 */
  multiple?: boolean;
  /**
   * 选一个文件夹，把里面（含子文件夹，最多 5 层）符合 `accept` 的文件都存到 `saveTo` 目录，返回 `QingyePickedFolder`，取消返回 null。
   * 必须给目录形式的 `saveTo`，不能和 `multiple` 一起用；`source`、`as` 不起作用。先看 `capabilities.pickFolder`。
   */
  folder?: boolean;
  /** 多选的数量上限：读入内存最多 20 个（合计 30 MiB），`saveTo` 最多 100 个，选择器里就不让多选；选文件夹时最多 500 个 */
  maxCount?: number;
  /**
   * 从哪里选："file" 系统文件选择器；"image" 系统图库；"camera" 系统相机现拍（照片不进图库）。
   * 省略时：accept 全是图片则弹“图库 / 拍照 / 文件”让用户挑，否则用文件选择器。
   * 图库 / 拍照得到的 HEIC 等不在 accept 内的格式、或超过大小上限的照片，宿主会转码（必要时缩小）成 accept 允许的格式。
   */
  source?: 'file' | 'image' | 'camera';
}

/** 多选时读入内存的各文件也各带自己的 `bytes`；`as: "text"` 各带 `text`；`saveTo` 各带 `dataPath`。 */
export interface QingyePickedFile {
  /** 用户所选文件的文件名 */
  name: string;
  /** 字节数 */
  size: number;
  /** as 为 "bytes"（默认）且未指定 saveTo 时返回 */
  bytes?: Uint8Array;
  /** as 为 "text" 且未指定 saveTo 时返回 */
  text?: string;
  /** 指定 saveTo 时返回，即文件被复制到的 data/ 相对路径 */
  dataPath?: string;
}

export interface QingyePickedFolder {
  /** 所选文件夹的名字 */
  name: string;
  /** 按文件夹和文件名排好；`path` 是相对所选文件夹的路径 */
  files: { name: string; path: string; size: number; dataPath: string }[];
  /** 符合 `accept` 但没导入的（最多列 200 条）：size 单个超过 64 MiB，total 合计超过 1 GiB，count 超过数量上限 */
  skipped: { path: string; reason: 'size' | 'total' | 'count' }[];
  skippedCount: number;
  /** 文件夹没有看全：超过 5 层、超过 5000 项，或有子文件夹打不开 */
  truncated: boolean;
}

export interface QingyeShareSpec {
  title?: string;
  text?: string;
  fileName?: string;
  /** 仅限插件私有 data/ 目录下的相对路径（需同时声明 storage 权限） */
  dataPath?: string;
  utd?: string;
}

export interface QingyeOpenUrlOptions {
  /** 在确认弹窗中展示的可选标题/来源说明（上限 60 字） */
  title?: string;
}

export interface QingyeReadClipboardOptions {
  /** 向用户展示的读取用途说明（上限 40 字，在含系统粘贴控件的确认弹窗中展示） */
  reason?: string;
}

export interface QingyeBottomBarLockedItem {
  id: 'bookshelf' | 'mine';
  title: string;
}

export interface QingyeBottomBarItem {
  id: string;
  title: string;
  pluginId?: string;
  pluginName?: string;
  visible: boolean;
  mounted: boolean;
}

export interface QingyeBottomBarAvailableItem {
  id: string;
  title: string;
  pluginId?: string;
  pluginName?: string;
}

export interface QingyeBottomBarState {
  locked: QingyeBottomBarLockedItem[];
  maxItems: number;
  items: QingyeBottomBarItem[];
  available: QingyeBottomBarAvailableItem[];
}

export interface QingyeAudioLevelFrame {
  /** 归一化当前响度（0..1，源自系统 AVPlayer 包络振幅，非原始 PCM/FFT） */
  level: number;
  /** 当前采样窗口内峰值（0..1） */
  peak: number;
  /** 当前窗口内最多 8 个归一化振幅样本 */
  samples: number[];
  timestamp: number;
}

export interface QingyeAudioLevelSamplingOptions {
  enabled: boolean;
  /** 采样上报周期（毫秒，钳位到 60-1000，默认 100） */
  intervalMs?: number;
}

export interface QingyeAudioSource {
  /** 插件包内静态音频路径（如 "assets/rain.mp3"，仅需对应 audio.* 权限） */
  assetPath?: string;
  /** 插件私有数据目录路径（如 "data/sounds/rain.wav"，另需 "storage" 权限） */
  dataPath?: string;
  /** 远程 HTTP(S) 音频流（另需 "network" + domains 白名单） */
  url?: string;
  headers?: Record<string, string>;
}

export interface QingyeAmbientPlaySpec {
  id: string;
  title?: string;
  source?: QingyeAudioSource;
  assetPath?: string;
  dataPath?: string;
  url?: string;
  headers?: Record<string, string>;
  /** 单轨音量 0.0 - 1.0，默认 0.6 */
  volume?: number;
  /** 是否循环播放，默认 true */
  loop?: boolean;
}

export interface QingyeSpeechSpec {
  text: string;
  /** 如 `en-US`。用户选着的音色对不上时改用这种语言的系统音色，没有就报 `UNAVAILABLE` */
  lang?: string;
  /** 0.5-3，默认 1 */
  rate?: number;
  /** 0.5-2，默认 1，只对系统音色有效 */
  pitch?: number;
  /** `getVoices()` 给的 `id`，或本插件 `contributes.tts` 音色的 id */
  voiceId?: string;
}

export interface QingyeSpeechState {
  /** 只反映本插件的那条 */
  speaking: boolean;
  id: string;
}

export interface QingyeSpeechVoice {
  id: string;
  name: string;
  /** 用户自己加的在线音色不知道是什么语言，为空串 */
  lang: string;
  gender: 'male' | 'female' | '';
  source: 'system' | 'local' | 'custom' | 'own';
  /** 用户在朗读设置里选着的 */
  current: boolean;
}

export interface QingyeSpeechResult {
  status: 'finished' | 'stopped';
  voiceId: string;
}

/** 面板里 `speech.speak` 失败时 `error.code` 的取值 */
export type QingyeSpeechErrorCode = 'UNAVAILABLE' | 'FAILED' | 'GESTURE_REQUIRED';

export interface QingyeSpeechEvent {
  id: string;
  state: 'started' | 'finished' | 'stopped' | 'failed';
  code: string;
  message: string;
}

export interface QingyeAmbientTrackState {
  id: string;
  title: string;
  volume: number;
  loop: boolean;
  state: 'loading' | 'playing' | 'paused' | 'stopped' | 'error';
  error?: string;
}

export interface QingyeAmbientAudioState {
  active: boolean;
  paused: boolean;
  isOwner: boolean;
  ownerPluginId: string;
  ownerPluginName: string;
  masterVolume: number;
  followPrimary: boolean;
  timerMinutes: number;
  timerRemainingSeconds: number;
  tracks: QingyeAmbientTrackState[];
}

export interface QingyeAudioTrackSpec {
  id?: string;
  title: string;
  artist?: string;
  album?: string;
  description?: string;
  durationMs?: number;
  source?: QingyeAudioSource;
  assetPath?: string;
  dataPath?: string;
  url?: string;
  headers?: Record<string, string>;
  coverAssetPath?: string;
  coverDataPath?: string;
  coverUrl?: string;
  coverHeaders?: Record<string, string>;
  /** 地址的失效时间（秒或毫秒时间戳）。过期后有 `lazySource` 的会重新要。 */
  expiresAt?: number;
  /**
   * 播到这一集时才要地址：宿主调用后台脚本里的 `handler`。声明后可以不给 `url` / `assetPath` / `dataPath`；
   * 都给时先用现成地址，失效或打不开再调 `handler`。`runtime: "html"` 不能用。
   */
  lazySource?: { handler: string; /** 原样传回 handler，最多 2048 字符。 */ payload?: Record<string, unknown> };
}

/** `lazySource.handler` 的入参。 */
export interface QingyeAudioResolveRequest {
  trackId: string;
  index: number;
  title: string;
  payload: Record<string, unknown>;
  /** `auto` 上一集播完自动到这一集；`retry` 出错后重试；`expired` 之前给的地址失效。 */
  reason: 'play' | 'next' | 'previous' | 'jump' | 'auto' | 'retry' | 'expired';
  positionMs: number;
}

/** `lazySource.handler` 的返回值：一条音源，或说明为什么没有。 */
export type QingyeAudioResolveResult =
  | { url?: string; headers?: Record<string, string>; assetPath?: string; dataPath?: string; expiresAt?: number; durationMs?: number }
  | { error: string | { /** 原样放进播放状态的 `errorCode`。 */ code?: string; message?: string;
      /** false：停在这一集，不自动跳下一集。 */ skip?: boolean } };

export interface QingyeAudioTimerOptions {
  /** 停止前最后多少秒音量逐渐降到 0，不超过定时长度。 */
  fadeOutSeconds?: number;
}

export interface QingyeAudioPlayerPlaySpec {
  tracks?: QingyeAudioTrackSpec[];
  track?: QingyeAudioTrackSpec;
  index?: number;
  positionMs?: number;
  /** 播放倍速（宿主自动钳位至 0.5-3.0） */
  speed?: number;
  /** 默认 true：播完自动下一集；某集加载失败时也自动跳到相邻一集（url 连续失败最多跳 3 集） */
  autoNext?: boolean;
  showTitle?: string;
  /** 可选：点击原生播放面板「回插件」时打开的 HTML 面板路径 */
  panel?: string;
  /** 可选：对应 contributes.homeTabs 中的 id */
  tabId?: string;
}

export interface QingyeAudioTrackSummary {
  id: string;
  title: string;
  artist: string;
  album: string;
  description: string;
  durationMs: number;
}

export interface QingyeAudioPlayerState {
  active: boolean;
  isOwner: boolean;
  ownerPluginId: string;
  ownerPluginName: string;
  state: 'idle' | 'loading' | 'playing' | 'paused' | 'completed' | 'error';
  index: number;
  trackCount: number;
  currentTrack: QingyeAudioTrackSummary | null;
  positionMs: number;
  durationMs: number;
  speed: number;
  autoNext: boolean;
  /** 主音频自己的音量（0..1），与系统音量相乘。 */
  volume?: number;
  timerMinutes: number;
  timerRemainingSeconds: number;
  timerFadeOutSeconds?: number;
  /** 当前瞬时归一化电平（0..1）；暂停或空闲时为 0 */
  level?: number;
  error: string;
  /** `lazySource.handler` 返回的 `error.code`；其他错误为空串。 */
  errorCode?: string;
}

export interface QingyeVideoDrmSpec {
  algorithm: 'cenc';
  keyHex: string;
}

export interface QingyeVideoSubtitleSpec {
  lang: string;
  label?: string;
  assetPath?: string;
  dataPath?: string;
  url?: string;
  headers?: Record<string, string>;
}

export interface QingyeVideoTrackSpec {
  id?: string;
  title: string;
  artist?: string;
  album?: string;
  description?: string;
  durationMs?: number;
  source?: QingyeAudioSource;
  assetPath?: string;
  dataPath?: string;
  url?: string;
  headers?: Record<string, string>;
  coverAssetPath?: string;
  coverDataPath?: string;
  coverUrl?: string;
  coverHeaders?: Record<string, string>;
  drm?: QingyeVideoDrmSpec;
  /** 播放地址过期时间戳（毫秒或秒）；到期前 60s 宿主自动触发刷新 */
  expiresAt?: number;
  subtitles?: QingyeVideoSubtitleSpec[];
}

export interface QingyeVideoPlaySpec {
  tracks?: QingyeVideoTrackSpec[];
  track?: QingyeVideoTrackSpec;
  index?: number;
  positionMs?: number;
  autoNext?: boolean;
  loop?: boolean;
  /** 播放倍速（宿主自动钳位至 0.75-3.0） */
  speed?: number;
  startMuted?: boolean;
  /** 退出全屏视频页时是否移交给宿主后台音频会话继续播放伴音 */
  keepAlive?: boolean;
  presentation?: 'fullscreen';
  showTitle?: string;
  panel?: string;
  tabId?: string;
}

export interface QingyeVideoTrackSourceUpdate {
  source?: QingyeAudioSource;
  assetPath?: string;
  dataPath?: string;
  url?: string;
  headers?: Record<string, string>;
  expiresAt?: number;
}

export interface QingyeVideoTrackSummary {
  id: string;
  title: string;
  artist: string;
  album: string;
  durationMs: number;
}

export interface QingyeVideoPlayerState {
  active: boolean;
  isOwner: boolean;
  ownerPluginId: string;
  ownerPluginName: string;
  state: 'idle' | 'buffering' | 'playing' | 'paused' | 'ended' | 'error';
  index: number;
  trackCount: number;
  currentTrack: QingyeVideoTrackSummary | null;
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

export interface QingyePanelOpenSpec {
  title?: string;
  /** 包内 HTML 路径；给了 `tabId` 时可省略 */
  panel?: string;
  data?: Record<string, unknown>;
  handler?: string;
  /** 打开清单 `homeTabs` 里声明的页签面板，外观按那个页签的清单走，`data` 盖在它的初始数据上 */
  tabId?: string;
  /** `auto`（默认）：阅读页里是半屏弹层，其余场合全屏；`page`：一律全屏页 */
  presentation?: 'auto' | 'page' | 'sheet';
  /** 以下同清单 `homeTabs` 的同名字段；`capsule: false` 与 `statusBar` 只在 `custom` 时可用 */
  navigationStyle?: 'default' | 'custom';
  capsule?: boolean;
  statusBar?: 'auto' | 'light' | 'dark' | 'hidden';
  backgroundStyle?: 'opaque' | 'transparent';
  /** 阅读页弹层里：`true` 换掉当前面板；默认叠在上面，关掉后回到原来那个 */
  replace?: boolean;
}

export interface QingyeNetworkState {
  online: boolean;
  type: 'wifi' | 'cellular' | 'ethernet' | 'other' | 'none';
  /** 按流量计费（手机流量、手机热点） */
  metered: boolean;
}

export interface QingyeVerifyWebResult {
  /** 用户点了「完成」、`waitForSelector` 出现或命中回调前缀；直接关掉窗口为 false */
  completed: boolean;
  /** 结束时的页面 HTML；停在白名单外的页面时为空 */
  html: string;
  /** 结束时的地址（在白名单内才有） */
  finalUrl?: string;
  /** 窗口实际用的 UA。Cloudflare 的放行 Cookie 跟 UA 绑定，后续请求请带同一个 */
  userAgent: string;
  /** 只含 `cookieNames` 点名的 */
  cookies: Record<string, string>;
  /** 窗口里有哪些 Cookie（只有名字） */
  cookieNamesSeen: string[];
  error?: string;
}

export interface QingyeVerifyWebSpec {
  url: string;
  title?: string;
  /** 页面里出现这个元素就自动完成，不用用户点「完成」 */
  waitForSelector?: string;
  callbackUrlPrefix?: string;
  /** 后台脚本里传 `true` 时返回 `QingyeVerifyWebResult`；面板里总是返回它 */
  detail?: boolean;
  /** 配合 `detail`：要取回的 Cookie 名（至多 20 个） */
  cookieNames?: string[];
}

/** ui.loginWeb：至少给 cookieNames 或 storageKeys 之一（各至多 20 个），只取回点名的值。 */
export interface QingyeLoginWebSpec {
  /** 登录页地址，须在 domains 白名单内。 */
  url: string;
  /** 窗口标题（至多 30 字）；缺省为「登录 · 插件名」。 */
  title?: string;
  /** 要取回的 Cookie 名。 */
  cookieNames?: string[];
  /** 读 Cookie 用的地址（须在白名单内），缺省为 url；登录页与 API 不同域时填 API 地址。 */
  cookieUrl?: string;
  /** 要从结束页 localStorage（没有再找 sessionStorage）取回的键。 */
  storageKeys?: string[];
  /** 页面跳到以此开头的地址时视为登录完成（OAuth 回调）。 */
  callbackUrlPrefix?: string;
}

export interface QingyeLoginWebResult {
  /** 用户点了「完成」或命中回调前缀；直接关掉窗口为 false（仍会带上已取到的 Cookie）。 */
  completed: boolean;
  /** 取到的 Cookie（只含 cookieNames 里有值的）。 */
  cookies: Record<string, string>;
  /** 取到的存储值；结束页不在白名单内时为空。 */
  storage: Record<string, string>;
  /** 结束页地址（在白名单内时才有）。 */
  url?: string;
  /** 窗口里有哪些 Cookie（只有名字），方便弄清该点名要哪几个。 */
  cookieNamesSeen?: string[];
  error?: string;
}

export interface QingyeSearchBookItem {
  name: string;
  author?: string;
  bookUrl: string;
  coverUrl?: string;
  intro?: string;
  kind?: string;
  latestChapterTitle?: string;
  wordCount?: string;
  variables?: Record<string, unknown>;
  /** 单插件多形态 contentSources 增量 emitSearch 时用于区分目标子源。 */
  sourceId?: string;
  mediaType?: 'text' | 'comic' | 'audio' | 'video';
  /** 扩展元数据键值（如导演/主演/评分/地区），详情页统一展示（最多 12 项） */
  extra?: Record<string, string>;
  /** 封面防盗链请求头 */
  coverHeaders?: Record<string, string>;
}

export interface ContentSourceContextFields {
  sourceId?: string;
  mediaType: 'text' | 'comic' | 'audio' | 'video';
}

export interface ContentSourceSearchRequest extends ContentSourceContextFields {
  keyword: string;
  page: number;
}

export interface ContentSourceExploreMenuItem {
  title: string;
  url?: string;
  target?: string;
  group?: string;
}

export interface ContentSourceExploreRequest extends ContentSourceContextFields {
  url: string;
  page: number;
  filters?: Record<string, string>;
}

export interface ContentSourceDetailRequest extends ContentSourceContextFields {
  bookUrl: string;
  name?: string;
  author?: string;
  variable?: string;
}

export interface ContentSourceDetailResponse {
  name?: string;
  author?: string;
  coverUrl?: string;
  intro?: string;
  kind?: string;
  tocUrl?: string;
  latestChapterTitle?: string;
  wordCount?: string;
  mediaType?: 'text' | 'comic' | 'audio' | 'video';
  extra?: Record<string, string>;
  coverHeaders?: Record<string, string>;
  error?: ContentSourceError | string;
}

export interface ContentSourceTocRequest extends ContentSourceContextFields {
  bookUrl: string;
  tocUrl?: string;
  name?: string;
  variable?: string;
}

export interface ContentSourceChapterItem {
  title: string;
  url: string;
  isVip?: boolean;
  variable?: string | Record<string, unknown>;
  /** 可选线路标识（与 toc.groups 或单章线路共用，调用 content 时自动回传） */
  lineId?: string;
  lineName?: string;
  /** 可选剧集元数据（不填时回退纯文本目录） */
  coverUrl?: string;
  durationMs?: number;
  label?: string;
  description?: string;
}

export interface ContentSourceTocGroup {
  id?: string;
  name: string;
  chapters: ContentSourceChapterItem[];
}

export type ContentSourceTocResponse =
  | ContentSourceChapterItem[]
  | { chapters: ContentSourceChapterItem[]; error?: ContentSourceError | string }
  | { groups: ContentSourceTocGroup[]; error?: ContentSourceError | string };

export interface ContentSourceError {
  code?: 'not_found' | 'auth_required' | 'rate_limited' | 'network' | 'parse' | 'unsupported' | string;
  message?: string;
  retryAfterMs?: number;
}

export interface ContentSourceBookPageResponse {
  items?: QingyeSearchBookItem[];
  books?: QingyeSearchBookItem[];
  total?: number;
  pageCount?: number;
  hasMore?: boolean;
  error?: ContentSourceError | string;
}

export interface ContentSourceContentRequest extends ContentSourceContextFields {
  bookUrl: string;
  chapterUrl: string;
  chapterIndex: number;
  chapterTitle: string;
  variable?: string;
  lineId?: string;
  lineName?: string;
}

export interface ContentSourceDecodeImageRequest extends ContentSourceContextFields {
  url: string;
  index: number;
}

export interface ContentSourceDecodeCoverRequest extends ContentSourceContextFields {
  url: string;
}

export interface ContentSourceMediaDrm {
  algorithm: 'cenc';
  keyHex: string;
}

export interface ContentSourceImageItem {
  url: string;
  headers?: Record<string, string>;
}

export interface ContentSourceContentResponse {
  text?: string;
  html?: string;
  images?: (string | ContentSourceImageItem)[];
  /** 漫画整章默认图片请求头（可被单张 images[i].headers 覆写） */
  imageHeaders?: Record<string, string>;
  audioUrl?: string;
  videoUrl?: string;
  url?: string;
  videoPage?: string;
  headers?: Record<string, string>;
  /** 宿主播放器支持的 ISO/IEC 23001-7 CENC (AES-128-CTR) 媒体流解密参数 */
  drm?: ContentSourceMediaDrm;
  /** 媒体播放地址过期时间戳（毫秒或秒）；到期前恢复播放时宿主自动重新调用 content 刷新 */
  expiresAt?: number;
  error?: ContentSourceError | string;
}

export type QingyePluginManagerRouteTarget =
  | 'PluginManager'
  | 'PluginInstall'
  | 'PluginSettings'
  | 'PluginDebug';

export interface QingyePluginManagerRouteOptions {
  pluginId?: string;
  /** 配合 target="PluginManager"：预设分类筛选（all / translation / reader / tts / import / source / sync / account / ai / ticket / tool，上限 24 字） */
  category?: string;
  /** 配合 target="PluginInstall"：由宿主拉起安装预览的 .qyplugin 下载地址（须通过 domains / LAN 校验） */
  installUrl?: string;
  /** 展示在安装预览来源行的可选说明（上限 40 字） */
  sourceLabel?: string;
}

export interface QingyePluginSummaryItem {
  id: string;
  name: string;
  version: string;
  author: string;
  enabled: boolean;
  signed: boolean;
  signerFingerprint: string;
  runtime: QingyePluginRuntime;
  installedAt: number;
  updatedAt: number;
}

export interface QingyePluginSummary {
  totalPlugins: number;
  enabledPlugins: number;
  disabledPlugins: number;
  plugins: QingyePluginSummaryItem[];
}

export type QingyePluginInstallErrorCode =
  | 'invalid_package'
  | 'signature_mismatch'
  | 'downgrade_forbidden'
  | 'self_upgrade_forbidden'
  | 'quota_exceeded'
  | 'network_blocked'
  | 'unsupported_runtime'
  | 'busy';

export interface QingyePluginInstallRequest {
  /** 从受控域名下载 .qyplugin（需 network + domains） */
  url?: string;
  /** 插件私有 data/ 下的 .qyplugin 文件（需 storage） */
  dataPath?: string;
  /** 也可通过第二参数或此字段直接传入二进制包（≤ 32 MiB） */
  bytes?: Uint8Array | ArrayBuffer;
  /** 安装预览里展示的可选来源说明（上限 40 字） */
  sourceLabel?: string;
}

export interface QingyePluginInstallResult {
  status: 'preview_shown' | 'installed' | 'cancelled' | 'rejected';
  pluginId?: string;
  name?: string;
  version?: string;
  isUpgrade?: boolean;
  code?: QingyePluginInstallErrorCode;
  message?: string;
}

export type QingyeSourceRouteTarget =
  | 'BookSource'
  | 'SearchExploreSettings'
  | 'LegadoBackupImport'
  | 'WebParseNotice';

export interface QingyeSourceSummary {
  totalSources: number;
  enabledSources: number;
  nativeSources: number;
  compatSources: number;
  pluginSources: number;
  groupCount: number;
  onlineBooks: number;
}

/** `source.list()` 的一项（需 `source.read`）：只有展示字段，`id` 是按插件生成的稳定不透明标识。 */
export interface QingyeSourceInfo {
  id: string;
  name: string;
  group: string;
  mediaType: 'novel' | 'comic' | 'audio' | 'video' | 'file';
  canSearch: boolean;
  /** 书源有发现能力，`exploreMenus` / `explore` 可用；与它是否出现在宿主发现页无关。 */
  canExplore: boolean;
  /** 书源当前是否出现在宿主发现页（用户的发现开关；插件内容源由 `hasExplore` 决定）。 */
  inDiscover: boolean;
  isPlugin: boolean;
}

/** `source.explore` 的自定义分类 / 筛选（仅本插件自己的内容源）。 */
export interface QingyeSourceExploreOptions {
  page?: number;
  /** 自定义分类地址，替代 menuId；1-512 字。 */
  url?: string;
  /** 至多 16 项；键 1-32 位字母、数字、点、连字符或下划线；值为字符串 / 数字 / 布尔（转成至多 128 字的字符串，空值丢弃）。 */
  filters?: Record<string, string | number | boolean>;
}

export interface QingyeSourceExploreMenu {
  id: string;
  title: string;
  /** 书源发现菜单里的分组标题，没有分组时为空串。 */
  group: string;
}

/**
 * 书源发现的平台 / 筛选项。`kind: 'platform'` 是平台切换（如 起点 / 番茄 / 七猫），`'filter'` 是普通筛选。
 * 切换后菜单会变，需重新调用 `exploreMenus`。
 */
export interface QingyeSourceExploreFilter {
  title: string;
  options: string[];
  selected: string;
  kind: 'platform' | 'filter';
}

/** 搜索 / 发现结果条目；书籍地址与变量留在宿主，凭 `id` 调 `source.openBook`。 */
export interface QingyeSourceItem {
  id: string;
  name: string;
  author: string;
  intro: string;
  kind: string;
  status: string;
  latestChapter: string;
  wordCount: string;
  updateTime: string;
  mediaType: 'novel' | 'comic' | 'audio' | 'video';
  /** 宿主代理的封面地址，只能在本插件 HTML 面板的 `<img>` / CSS 中使用；没有封面时为空串。 */
  coverUrl: string;
  sourceId: string;
  sourceName: string;
  /** 只有本插件自己内容源的条目才有：handler 当初返回的 `bookUrl`，可直接交给自己的 `detail` / `toc`。 */
  bookUrl?: string;
  /** 只有本插件自己内容源的条目才有：清单里声明的内容源 id。 */
  contentSourceId?: string;
}

/** 直接交给 `source.openBook` 的一本书，字段与 `search` handler 返回的条目相同；只能是本插件自己内容源里的书。 */
export interface QingyeSourceBookSpec {
  /** 清单 `contentSources` 里的 id；只有一个内容源时可省略。 */
  contentSourceId?: string;
  name: string;
  bookUrl: string;
  author?: string;
  coverUrl?: string;
  coverHeaders?: Record<string, string>;
  intro?: string;
  kind?: string;
  mediaType?: 'text' | 'comic' | 'audio' | 'video';
  variables?: Record<string, unknown>;
}

export interface QingyeSourceOpenOptions {
  /** 从哪一章开始，从 0 数。 */
  chapterIndex?: number;
  /** 按章节地址找，优先于 `chapterIndex`；就是 `toc` handler 返回的 `url`。 */
  chapterUrl?: string;
  /** 直接进阅读页（有声、视频为播放页）。指定了章节时默认 true，否则默认 false。 */
  startRead?: boolean;
}

export interface QingyeSourceItemPage {
  items: QingyeSourceItem[];
  /** 书源给出的提示（需要变量、需要人机验证、加载失败等）；没有时为空串。 */
  notice: string;
  /** search：是否在时限内跑完所有书源；explore 恒为 true（本页已加载完，**不表示没有下一页**，翻页请看 hasMore）。 */
  finished: boolean;
  /** 仅 explore：是否还有下一页。内容源 handler 返回了 hasMore / pageCount 时照用，否则本页有条目即为 true。 */
  hasMore?: boolean;
  /** 仅 explore：插件内容源 handler 返回的总条数，未提供时缺省。 */
  total?: number;
  /** 仅 explore：插件内容源 handler 返回的总页数，未提供时缺省。 */
  pageCount?: number;
}

export interface QingyeSourceSearchOptions {
  /** 只用这些书源搜索；省略时搜全部已启用书源。最多 64 个。 */
  sourceIds?: string[];
  page?: number;
  /** 返回条数上限，1-200，默认 60。 */
  limit?: number;
  /** 到点返回已有结果，钳位到 3000-60000，默认 30000。 */
  timeoutMs?: number;
}

export type QingyeSyncRouteTarget =
  | 'DataSync'
  | 'CloudFiles'
  | 'SyncDevices'
  | 'SyncIssues'
  | 'SyncSettingsHistory'
  | 'AccountCenter';

export interface QingyeSyncSummary {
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

export interface QingyeSyncRunResult {
  uploaded: number;
  downloaded: number;
  conflicts: number;
  skipped: number;
  warning: string;
}

export type QingyeAccountRouteTarget =
  | 'AccountCenter'
  | 'AccountPasswordLogin'
  | 'AccountSecurity'
  | 'CloudFiles';

export interface QingyeAccountSummary {
  loggedIn: boolean;
  displayName: string;
  membershipSku: string;
  points: number;
  serverConfigured: boolean;
}

export type QingyeMimoRouteTarget =
  | 'MimoSettings'
  | 'MimoVoices'
  | 'MimoSchemes'
  | 'MimoDefaultVoice'
  | 'MimoBooks'
  | 'MimoBookRoles';

export interface QingyeMimoSummary {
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

export type QingyeCastRouteTarget =
  | 'CastReading'
  | 'CastAnalysisModel'
  | 'CastVoiceTags'
  | 'CastBookRoles'
  | 'MimoBooks';

export interface QingyeCastSummary {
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

export type QingyeAiSuperResRouteTarget =
  | 'ComicSettings'
  | 'PdfSettings'
  | 'TicketAlbum';

export interface QingyeAiSuperResSummary {
  supported: boolean;
  access: string;
  comicEnabled: boolean;
  pdfEnabled: boolean;
  ticketCoverEnabled: boolean;
}

export type QingyeAiColorRouteTarget = 'ComicSettings';

export interface QingyeAiColorSummary {
  supported: boolean;
  memberAllowed: boolean;
  defaultEnabled: boolean;
  modelInstalled: boolean;
  modelMissingBytes: number;
}

export type QingyeAiTranslateRouteTarget = 'ComicSettings';

export interface QingyeAiTranslateSummary {
  supported: boolean;
  access: string;
  comicDefaultEnabled: boolean;
}

export type QingyeAiSubtitleRouteTarget = 'AudioBookSettings';

export interface QingyeAiSubtitleSummary {
  memberAllowed: boolean;
  modelState: string;
  modelInstalled: boolean;
  prefetchNext: boolean;
}

export type QingyeEyeTurnRouteTarget = 'NovelSettings';

export interface QingyeEyeTurnSummary {
  enabled: boolean;
  modelEnabled: boolean;
  portraitCalibrated: boolean;
  landscapeCalibrated: boolean;
}

export interface QingyeHostNamespace {
  rawCall(method: string, meta?: Record<string, unknown>, bytes?: Uint8Array | ArrayBuffer): unknown;
  /** 宿主侧等待 0-10000 毫秒：只计墙钟、不计 CPU 预算（QuickJS 没有 setTimeout）。总时长仍受 handler 墙钟超时约束。 */
  sleep(ms: number): void;
  readonly env: {
    info(): QingyeEnvInfo;
    /** 这次调用还剩多少时间、是否已被取消。长活开始下一段之前看一眼，时间不够就先存进度返回。 */
    run(): QingyeRunInfo;
    network(): QingyeNetworkState | null;
    sleep(ms: number): void;
  };
  readonly config: {
    get<T = unknown>(key?: string): T;
    set(key: string, value: unknown): boolean;
  };
  readonly secrets: {
    get(key: string): string;
    set(key: string, value: string): boolean;
  };
  readonly kv: {
    get<T = unknown>(key: string, fallback?: T): T;
    set(key: string, value: unknown, options?: QingyeKvSetOptions): boolean;
    delete(key: string): boolean;
    deletePrefix(prefix?: string): number;
    usage(): QingyeKvUsage;
    keys(): string[];
    /** 一次最多 500 个键；结果里只有存在的键。 */
    getMany(keys: string[]): Record<string, unknown>;
    /** 一次写盘，超过配额时整批不生效。 */
    setMany(entries: Record<string, unknown>, options?: QingyeKvSetOptions): boolean;
    deleteMany(keys: string[]): number;
  };
  /** 需 `storage`。文件缓存：共 64 MiB、单值 8 MiB、最多 2000 项，满了淘汰最久没用的；不进备份，可能被系统清掉。 */
  readonly cache: {
    get<T = unknown>(key: string, fallback?: T): T;
    set(key: string, value: unknown, options?: QingyeKvSetOptions): boolean;
    getMany(keys: string[]): Record<string, unknown>;
    setMany(entries: Record<string, unknown>, options?: QingyeKvSetOptions): boolean;
    delete(key: string): boolean;
    /** 删除以 prefix 开头的项，省略则清空；返回删除数量。 */
    clear(prefix?: string): number;
    usage(): QingyeKvUsage;
  };
  readonly fs: {
    readText(relPath: string): string;
    readBytes(relPath: string): Uint8Array;
    writeText(relPath: string, text: string): boolean;
    writeBytes(relPath: string, bytes: Uint8Array | ArrayBuffer): boolean;
    /** 追加到文件末尾，文件不存在则新建。 */
    appendBytes(relPath: string, bytes: Uint8Array | ArrayBuffer): boolean;
    list(relDir?: string, options?: QingyeFsListOptions): string[];
    stat(relPath: string): QingyeFileStat;
    mkdir(relPath: string): boolean;
    rename(fromRelPath: string, toRelPath: string): boolean;
    remove(relPath: string): boolean;
  };
  /** 需 `network`。用户自定义镜像等清单外域名的运行时授权，见文档「运行时授权域名」。 */
  readonly network: {
    /** 仅限前台交互：宿主弹窗请用户确认，同意后加入本插件白名单并持久保存；已在白名单内直接返回 true。 */
    requestDomain(host: string, options?: { reason?: string }): boolean;
    /** 用户已授权的域名（不含清单 domains）。 */
    grantedDomains(): string[];
    /** 撤销一个授权；不在授权列表里返回 false。 */
    revokeDomain(host: string): boolean;
  };
  readonly http: {
    request(options: QingyeHttpRequestOptions, bodyBytes?: Uint8Array | ArrayBuffer): QingyeHttpResponse;
    get(url: string, options?: Omit<QingyeHttpRequestOptions, 'url' | 'method'>): QingyeHttpResponse;
    post(
      url: string,
      body?: string | Record<string, unknown> | Uint8Array | ArrayBuffer,
      options?: Omit<QingyeHttpRequestOptions, 'url' | 'method' | 'body'>
    ): QingyeHttpResponse;
    batch(requests: (string | QingyeHttpRequestOptions)[], options?: QingyeHttpBatchOptions): QingyeHttpBatchItemResult[];
    all(requests: (string | QingyeHttpRequestOptions)[], options?: QingyeHttpBatchOptions): QingyeHttpBatchItemResult[];
    /** 谁先回来先交谁，最多 256 个请求；够用了随时 `cancel()`。每个插件同时最多 2 个。 */
    batchStream(requests: (string | QingyeHttpRequestOptions)[], options?: QingyeHttpBatchOptions): QingyeHttpBatchStream;
    /** 边到边读的响应（SSE、长响应）。收到响应头就返回；每个插件同时最多 4 个，一分钟没读自动关闭。 */
    stream(url: string, options?: QingyeHttpStreamOptions): QingyeHttpStream;
    /** 宿主直接写进 `data/`（需 `storage`）；收完才换成正式文件，中断不会留下半个。 */
    download(url: string, path: string, options?: QingyeHttpDownloadOptions): QingyeHttpDownloadResult;
    /** 取消所有带同名 `cancelKey` 的请求、流和连接，返回取消了几个。 */
    cancel(cancelKey: string): number;
    /** 清掉插件自己的 Cookie；给 url 时只清会发往该地址的（地址须在白名单内）。 */
    clearCookies(url?: string): boolean;
    /** 本插件 Cookie 库里会发往该地址的 Cookie 名（没有值），用来判断是否登录过 */
    cookieNames(url: string): string[];
  };
  /** WebSocket 双向连接，需 `network`，主机按 `domains` 检查。每个插件同时最多 4 条，一分钟没有收发自动断开。 */
  readonly ws: {
    /** 握手完成后返回；连不上时抛错。 */
    open(spec: string | QingyeWebSocketOptions): QingyeWebSocket;
    /** 以下三个按 id 操作，供另一次调用或面板接着用同一条连接。 */
    send(id: string, message: string | Uint8Array | ArrayBuffer): boolean;
    read(id: string, options?: { timeoutMs?: number } | number): QingyeWebSocketRead;
    close(id: string): boolean;
  };
  readonly parser: {
    css(html: string, rule: string): string;
    cssAll(html: string, rule: string): string[];
    xpath(html: string, expr: string): string[];
    jsonpath(jsonOrObj: string | unknown, expr: string): unknown;
    regex(text: string, pattern: string, replacement?: string): string | string[];
  };
  readonly crypto: {
    hash(algorithm: 'MD5' | 'SHA1' | 'SHA256' | 'SHA512', data: string | Uint8Array): string;
    hmac(
      algorithm: 'SHA1' | 'SHA256' | 'SHA512',
      key: string | { base64?: string; hex?: string; utf8?: string },
      data: string | Uint8Array
    ): string;
    aesEncrypt(options: QingyeAesOptions, plainBytes: Uint8Array): Uint8Array;
    aesDecrypt(options: QingyeAesOptions, cipherBytes: Uint8Array): Uint8Array;
    base64Encode(data: string | Uint8Array): string;
    base64Decode(b64Text: string): Uint8Array;
  };
  readonly reader: {
    getBookContext(): QingyeBookContext | null;
    /** 当前或最近打开的书。应用刚启动还没开过书时，声明了 `bookshelf.list` 才会从书架里找，否则为 null。 */
    getLastBookContext(): QingyeBookContext | null;
    getToc(options?: QingyeTocOptions | string): QingyeTocEntry[];
    getBookInfo(options?: { bookUrl?: string } | string): QingyeBookInfo;
    /** 当前书某一章的已缓存正文（需 `reader.content`）；本机没有时为 null，不会联网。 */
    getChapterText(chapterIndex: number, options?: QingyeChapterTextOptions): string | null;
    /** 一次取多章，最多 10 章。 */
    peekChapters(chapterIndexes: number[], options?: QingyeChapterTextOptions): QingyeChapterText[];
    /**
     * 让当前书的某一章重新走一遍正文处理并就地重排（需 `reader.content`，且插件声明了 `contentProcessor`）。
     * 省略 `chapterIndex` 指当前阅读章节；没有打开书、章节越界返回 false。每分钟最多 20 次，正文处理函数里不能调用。
     */
    invalidateContent(options?: { chapterIndex?: number; scope?: 'chapter' | 'loaded' } | number): boolean;
    /** 整组替换本插件的正文样式规则，需 `reader.style`。省略 `bookUrl` 是所有书通用的一组；空数组删除那一组。 */
    setStyleRules(rules: QingyeStyleRule[], options?: { bookUrl?: string }): QingyeStyleState;
    /** 规则在打开着的这本书上生效没有。 */
    getStyleRules(): QingyeStyleState;
    /** 让读者从已导入的字体里选一款给样式规则用；仅限用户前台交互时调用。取消返回 `null`。 */
    pickFont(options?: { label?: string }): QingyeFontChoice | null;
    /** 本插件在当前书某一章的后台补全状态（需 `reader.content`）；没跑过时为 null。省略章节指当前阅读章节。 */
    getContentTask(chapterIndex?: number): QingyeContentTaskState | null;
    getAnnotations(chapterIndex?: number): QingyeAnnotationItem[];
    /** 所有书的划线与摘录，需 `annotations.list`。不含私密书籍；新划的在前。 */
    listAnnotations(options?: QingyeAnnotationListOptions): QingyeAnnotationPage;
    addAnnotation(spec: QingyeAddAnnotationSpec): boolean;
    deleteAnnotation(id: string): boolean;
    /** 一次最多 200 条，要么全部写入要么都不写；返回各条的 id，没有原文的为 null。阅读页只重画一次。 */
    addAnnotations(specs: QingyeAddAnnotationSpec[]): (string | null)[];
    /** 返回实际删掉的条数。 */
    deleteAnnotations(ids: string[]): number;
    /** 改当前书的一条划线，没写的字段不动；没有这条时返回 false。 */
    updateAnnotation(id: string, patch: QingyeAnnotationPatch): boolean;
    /** 一次最多 200 条，要么全部写入要么都不写；返回各条是否找到并改了。 */
    updateAnnotations(updates: ({ id: string } & QingyeAnnotationPatch)[]): boolean[];
    getBookmarks(): QingyeBookmarkItem[];
    addBookmark(spec: QingyeAddBookmarkSpec): boolean;
  };
  /** `list` 与 `openBook` 需 `bookshelf.list`。不含私密书籍和还没加入书架的书。 */
  readonly bookshelf: {
    /** 这本书在不在书架上。需 `bookshelf.read`：可问当前书和本插件内容源的书，问别的书另需 `bookshelf.list`，否则抛错。 */
    has(bookUrl: string): boolean;
    /** 每天读了多久，需 `bookshelf.stats`。与应用里的阅读统计同一份数据：所有设备合计，不含私密书籍。 */
    getReadingStats(options?: QingyeReadingStatsOptions): QingyeReadingStats;
    /** 每次从几点读到几点，需 `bookshelf.stats`。同一本书停顿不超过 5 分钟算一次；听书的也在内。 */
    getReadingSessions(options?: QingyeReadingSessionsOptions): QingyeReadingSessionPage;
    /** 按最近阅读时间倒序。 */
    list(options?: QingyeShelfListOptions): QingyeShelfPage;
    /**
     * 打开书架上的书，仅限用户前台交互；给了 `chapterIndex` 就从那一章开头读，再给 `quote` 就跳到那一章里的这句话并闪一下。
     * 返回的是书有没有打开；句子没找到时由宿主提示读者。`quote` 看能力标记 `openBookQuote`，旧宿主忽略它。
     */
    openBook(bookUrl: string, options?: QingyeOpenBookOptions): boolean;
  };
  readonly plugin: {
    /** 需 plugin.manage：读取已安装插件的非敏感摘要（不含配置、密钥与私有数据） */
    getSummary(): QingyePluginSummary;
    /** 需 plugin.manage，仅限用户前台交互：跳转宿主插件管理/安装/设置/调试页 */
    openRoute(target: QingyePluginManagerRouteTarget, options?: QingyePluginManagerRouteOptions): boolean;
    /** 需 plugin.manage，仅限用户前台交互：校验安装包后弹出原生安装预览，用户确认后安装（绝不静默安装，禁止自升级） */
    install(spec: QingyePluginInstallRequest, bytes?: Uint8Array | ArrayBuffer): QingyePluginInstallResult;
  };
  readonly source: {
    getSummary(): QingyeSourceSummary;
    openRoute(target: QingyeSourceRouteTarget): boolean;
    /** 带关键词打开宿主全网搜索。无需权限；仅限用户前台交互（后台管道调用会被拦截），关键词 1-100 字符。 */
    openSearch(keyword: string): boolean;
    /**
     * 本插件内容源的登录 / 退出 / 切换机构等状态变了时调用：宿主丢掉这些源缓存的发现菜单与发现结果，发现页与搜索页随后重新加载，旧菜单 id 作废。
     * 无需权限，后台脚本也可调用，只能刷新本插件 `contentSource(s)` 声明的源；`sourceId` 与宿主注入 handler 的 `sourceId` 相同，省略则刷新全部。
     */
    invalidate(sourceId?: string): boolean;
    /** 补回用户在书源管理里删掉的、本插件提供的书源，返回补回的个数。无需权限，仅限用户前台交互。 */
    restore(): number;
    /** 已启用书源列表（需 `source.read`，以下同）。 */
    list(): QingyeSourceInfo[];
    exploreMenus(sourceId: string): QingyeSourceExploreMenu[];
    exploreFilters(sourceId: string): QingyeSourceExploreFilter[];
    /** 切换平台或筛选（写入书源变量，与发现页共用），返回切换后的平台 / 筛选项。 */
    setExploreFilter(sourceId: string, title: string, option: string): QingyeSourceExploreFilter[];
    /** 见面板版 `source.explore`：`url` / `filters` 只对本插件自己的内容源生效。 */
    explore(sourceId: string, menuId: string | null, page?: number | QingyeSourceExploreOptions,
      options?: QingyeSourceExploreOptions): QingyeSourceItemPage;
    search(keyword: string, options?: QingyeSourceSearchOptions): QingyeSourceItemPage;
    /** 打开宿主书籍详情页，或带选项直接从某一章开始读。见面板版。 */
    openBook(target: string | QingyeSourceBookSpec, options?: QingyeSourceOpenOptions): boolean;
  };
  readonly sync: {
    getSummary(): QingyeSyncSummary;
    openRoute(target: QingyeSyncRouteTarget): boolean;
    syncNow(): QingyeSyncRunResult;
  };
  readonly account: {
    getSummary(): QingyeAccountSummary;
    openRoute(target: QingyeAccountRouteTarget): boolean;
    logout(): boolean;
  };
  readonly mimo: {
    getSummary(): QingyeMimoSummary;
    openRoute(target: QingyeMimoRouteTarget): boolean;
    setEnabled(enabled: boolean): boolean;
    clearCache(): boolean;
  };
  readonly cast: {
    getSummary(): QingyeCastSummary;
    openRoute(target: QingyeCastRouteTarget): boolean;
    setEnabled(enabled: boolean): boolean;
  };
  readonly aiSuperRes: {
    getSummary(): QingyeAiSuperResSummary;
    openRoute(target: QingyeAiSuperResRouteTarget): boolean;
  };
  readonly aiColor: {
    getSummary(): QingyeAiColorSummary;
    openRoute(target: QingyeAiColorRouteTarget): boolean;
  };
  readonly aiTranslate: {
    getSummary(): QingyeAiTranslateSummary;
    openRoute(target: QingyeAiTranslateRouteTarget): boolean;
  };
  readonly aiSubtitle: {
    getSummary(): QingyeAiSubtitleSummary;
    openRoute(target: QingyeAiSubtitleRouteTarget): boolean;
  };
  readonly eyeTurn: {
    getSummary(): QingyeEyeTurnSummary;
    openRoute(target: QingyeEyeTurnRouteTarget): boolean;
  };
  readonly speech: {
    /** 念一小段文字（最多 4000 字）。选好音色就返回，不等念完；不能用时抛错，`error.code` 为 `UNAVAILABLE`。仅限前台交互 */
    speak(text: string, options?: Omit<QingyeSpeechSpec, 'text'>): { id: string; voiceId: string };
    speak(spec: QingyeSpeechSpec): { id: string; voiceId: string };
    /** 停下自己的那条；没有在念时返回 `false` */
    stop(): boolean;
    getState(): QingyeSpeechState;
    /** 现在能用的音色；`id` 可作 `voiceId` */
    getVoices(): QingyeSpeechVoice[];
  };
  readonly tts: {
    /** 让宿主重新调用 `contributes.tts.voicesHandler`；没有声明时返回 `false` */
    refreshVoices(): boolean;
  };
  readonly audio: {
    readonly ambient: {
      play(spec: QingyeAmbientPlaySpec): QingyeAmbientAudioState;
      setVolume(id: string, volume: number): QingyeAmbientAudioState;
      setMasterVolume(volume: number): QingyeAmbientAudioState;
      pause(): QingyeAmbientAudioState;
      resume(): QingyeAmbientAudioState;
      stop(id?: string): QingyeAmbientAudioState;
      setFollowPrimary(enabled: boolean): QingyeAmbientAudioState;
      setTimer(minutes: number): QingyeAmbientAudioState;
      getState(): QingyeAmbientAudioState;
    };
    readonly player: {
      play(spec: QingyeAudioPlayerPlaySpec): QingyeAudioPlayerState;
      pause(): QingyeAudioPlayerState;
      resume(): QingyeAudioPlayerState;
      toggle(): QingyeAudioPlayerState;
      stop(): QingyeAudioPlayerState;
      seek(positionMs: number): QingyeAudioPlayerState;
      seekBy(deltaMs: number): QingyeAudioPlayerState;
      next(): QingyeAudioPlayerState;
      previous(): QingyeAudioPlayerState;
      jumpTo(index: number, positionMs?: number): QingyeAudioPlayerState;
      setQueue(tracks: QingyeAudioTrackSpec[], index?: number): QingyeAudioPlayerState;
      setSpeed(speed: number): QingyeAudioPlayerState;
      setTimer(minutes: number, options?: QingyeAudioTimerOptions): QingyeAudioPlayerState;
      setVolume(volume: number): QingyeAudioPlayerState;
      /** 换掉队列里某一集的地址；正停在这一集的错误上时从原位置接着播。 */
      updateTrackSource(index: number, source: QingyeAudioSource & { expiresAt?: number; durationMs?: number }): QingyeAudioPlayerState;
      getState(): QingyeAudioPlayerState;
      setLevelSampling(options: QingyeAudioLevelSamplingOptions | boolean): boolean;
    };
  };
  readonly video: {
    readonly player: {
      play(spec: QingyeVideoPlaySpec): QingyeVideoPlayerState;
      pause(): QingyeVideoPlayerState;
      resume(): QingyeVideoPlayerState;
      toggle(): QingyeVideoPlayerState;
      stop(): QingyeVideoPlayerState;
      seek(positionMs: number): QingyeVideoPlayerState;
      seekBy(deltaMs: number): QingyeVideoPlayerState;
      next(): QingyeVideoPlayerState;
      previous(): QingyeVideoPlayerState;
      jumpTo(index: number, positionMs?: number): QingyeVideoPlayerState;
      setQueue(tracks: QingyeVideoTrackSpec[], index?: number): QingyeVideoPlayerState;
      setSpeed(speed: number): QingyeVideoPlayerState;
      setMuted(muted: boolean): QingyeVideoPlayerState;
      setSubtitles(lang: string): QingyeVideoPlayerState;
      updateTrackSource(index: number, spec: QingyeVideoTrackSourceUpdate): QingyeVideoPlayerState;
      getState(): QingyeVideoPlayerState;
    };
  };
  readonly ui: {
    toast(message: string): boolean;
    openPanel(spec: QingyePanelOpenSpec): boolean;
    postPanelMessage(data: unknown): boolean;
    emitSearch(items: QingyeSearchBookItem[]): boolean;
    verifyWeb(spec: QingyeVerifyWebSpec & { detail: true }): QingyeVerifyWebResult;
    verifyWeb(spec: QingyeVerifyWebSpec): string;
    /** 轻震一下；只在前台交互里有效 */
    haptic(strength?: 'light' | 'heavy'): boolean;
    /** 需 `webview.verify`，仅限前台交互。打开登录窗口，结束后返回点名的 Cookie / 页面存储值。 */
    loginWeb(spec: QingyeLoginWebSpec): QingyeLoginWebResult;
    /** 仅限前台交互调用（需 file.import）。弹出系统文件选择器让用户选一个文件，取消返回 null */
    pickFile(spec: QingyePickFileSpec & { multiple: true }): QingyePickedFile[];
    pickFile(spec: QingyePickFileSpec & { folder: true }): QingyePickedFolder | null;
    pickFile(spec?: QingyePickFileSpec): QingyePickedFile | null;
    saveFile(spec: QingyeSaveFileSpec, bytes?: Uint8Array | ArrayBuffer): boolean;
    share(spec: QingyeShareSpec, bytes?: Uint8Array | ArrayBuffer): boolean;
    copyText(text: string): boolean;
    /** 仅限前台交互调用（需 clipboard.read）。弹窗展示系统粘贴控件由用户主动点击授权，取消返回 null */
    readText(options?: QingyeReadClipboardOptions): string | null;
    /** 仅限前台交互调用（需 ui.openUrl）。仅允许 http(s)，经宿主确认弹窗后交由系统浏览器打开 */
    openUrl(url: string, options?: QingyeOpenUrlOptions): boolean;
    readonly tabs: {
      /** 需 ui.tabs：只读查询首页底栏固定项、中间自定义项与候选列表 */
      getBottomBar(): QingyeBottomBarState;
      /** 需 ui.tabs：查询本插件指定 homeTab（省略则任一）当前是否已挂在首页底栏并可见 */
      isMounted(tabId?: string): boolean;
      /** 需 ui.tabs，仅限用户前台交互：跳转到宿主「外观 › 底栏设置」页 */
      openSettings(): boolean;
    };
  };
  readonly log: {
    info(...args: unknown[]): void;
    warn(...args: unknown[]): void;
    error(...args: unknown[]): void;
  };
}

/** `contentProcessor` 的入参：`chapterIndex` / `chapterTitle` 是正在处理的章节，不一定是读者眼前的章节。 */
export interface QingyeRunInfo {
  runId: string;
  /** 到这个时刻（毫秒时间戳）还没跑完会被中止 */
  deadlineAt: number;
  remainingMs: number;
  /** 为 true 时宿主已不需要这次结果（读者翻远了、关了书或设置有变）：网络请求都会失败，请存好进度后返回。 */
  cancelled: boolean;
}

export interface QingyeContentTaskState {
  chapterIndex: number;
  phase: 'queued' | 'running' | 'done' | 'failed' | 'cancelled';
  /** 第几轮，从 1 开始 */
  round: number;
  /** 上一轮返回的 `progress`，原样带回 */
  progress?: unknown;
  startedAt: number;
  updatedAt: number;
  error?: string;
}

export interface QingyeContentProcessorPayload {
  text: string;
  content: string;
  bookUrl: string;
  bookName: string;
  author: string;
  chapterIndex: number;
  chapterTitle: string;
  /** 正文里每个占位符的位置，按先后排列；没有占位符时为空数组。 */
  markerOffsets?: QingyeMarkerOffset[];
}

/** 一个占位符在收到的文本里的区间，以及还原标记之后的区间（左闭右开）。 */
export interface QingyeMarkerOffset {
  maskedStart: number;
  maskedEnd: number;
  originalStart: number;
  originalEnd: number;
  /** `image` 插图；`action` 段评气泡、热评卡与书内链接 */
  type: 'image' | 'action';
}

/** `contentProcessor` 的对象形返回值。 */
export interface QingyeContentProcessorResult {
  text?: string;
  content?: string;
  /**
   * 先显示 `text`，`handler` 在后台运行（墙钟 45 秒）把数据写进插件自己的存储；成功后宿主重新处理这一章并就地重排。
   * 重新处理时返回的 `deferred` 会被忽略。`handler` 返回 `false` 表示没有新内容，不重排。
   */
  deferred?: { handler: string; payload?: Record<string, unknown> };
  /**
   * 正文交出去之后再做的附属任务（画划线、写统计、预取下一章）。入参规则与 `deferred` 相同，CPU 2s / 墙钟 10s，
   * 不占补全机会，做完也不重排。
   */
  afterReturn?: { handler: string; payload?: Record<string, unknown> };
  /** 正文开头那张图里已经画了章名：图确认能显示时，这一章不再排原生标题。 */
  titleInImage?: boolean;
  /** 给返回的正文按位置套样式，需 `reader.style`；一章最多 2000 处，写错的那几处跳过。 */
  styleRanges?: QingyeStyleRange[];
}

/** 一段文字用哪条样式规则。位置按返回的 `text` 算（UTF-16，占位符也占位置），含 `start` 不含 `end`，可以跨段。 */
export interface QingyeStyleRange {
  /** `reader.setStyleRules` 里那条规则的 `id` */
  id: string;
  start: number;
  end: number;
}

/** HTML 沙箱面板 (`window.qingye`) 异步 RPC 接口 */
export interface QingyeWebPanelBridge {
  readonly initData: Record<string, unknown>;
  invoke<T = unknown>(method: string, payload?: Record<string, unknown>, bytes?: Uint8Array | ArrayBuffer): Promise<T>;
  /** `timeoutMs`：这次调用的总时长上限（1000-300000 毫秒，默认 45000）。 */
  callPlugin<T = unknown>(handler: string, payload?: Record<string, unknown>, options?: { timeoutMs?: number }): Promise<T>;
  onMessage(listener: (payload: unknown) => void): () => void;
  /** 关闭这个面板；`result` 交给同一插件里被它盖住的面板（`ui.onResume`），JSON 不超过 256 KiB */
  close(result?: unknown): Promise<boolean>;
  readonly env: { info(): Promise<QingyeEnvInfo>; network(): Promise<QingyeNetworkState | null> };
  /** 应用前后台与网络变化；都返回取消函数 */
  readonly lifecycle: {
    onForeground(fn: (event: { backgroundMs: number }) => void): () => void;
    onBackground(fn: () => void): () => void;
    onNetworkChange(fn: (state: QingyeNetworkState) => void): () => void;
  };
  /** 等待 0-10000 毫秒（面板内用浏览器计时器实现，与后台脚本同名）。 */
  sleep(ms: number): Promise<true>;
  readonly config: {
    get<T = unknown>(key?: string): Promise<T>;
    set(key: string, value: unknown): Promise<boolean>;
  };
  readonly kv: {
    get<T = unknown>(key: string): Promise<T>;
    set(key: string, value: unknown, options?: QingyeKvSetOptions): Promise<boolean>;
    delete(key: string): Promise<boolean>;
    deletePrefix(prefix?: string): Promise<number>;
    usage(): Promise<QingyeKvUsage>;
    keys(): Promise<string[]>;
    /** 一次最多 500 个键；结果里只有存在的键。 */
    getMany(keys: string[]): Promise<Record<string, unknown>>;
    /** 一次写盘，超过配额时整批不生效。 */
    setMany(entries: Record<string, unknown>, options?: QingyeKvSetOptions): Promise<boolean>;
    deleteMany(keys: string[]): Promise<number>;
  };
  /** 需 `storage`。文件缓存：共 64 MiB、单值 8 MiB、最多 2000 项，满了淘汰最久没用的；不进备份，可能被系统清掉。 */
  readonly cache: {
    get<T = unknown>(key: string, fallback?: T): Promise<T>;
    set(key: string, value: unknown, options?: QingyeKvSetOptions): Promise<boolean>;
    getMany(keys: string[]): Promise<Record<string, unknown>>;
    setMany(entries: Record<string, unknown>, options?: QingyeKvSetOptions): Promise<boolean>;
    delete(key: string): Promise<boolean>;
    /** 删除以 prefix 开头的项，省略则清空；返回删除数量。 */
    clear(prefix?: string): Promise<number>;
    usage(): Promise<QingyeKvUsage>;
  };
  readonly fs: {
    readText(relPath: string): Promise<string>;
    readBytes(relPath: string): Promise<Uint8Array>;
    writeText(relPath: string, text: string): Promise<boolean>;
    writeBytes(relPath: string, bytes: Uint8Array | ArrayBuffer): Promise<boolean>;
    appendBytes(relPath: string, bytes: Uint8Array | ArrayBuffer): Promise<boolean>;
    list(relDir?: string, options?: QingyeFsListOptions): Promise<string[]>;
    stat(relPath: string): Promise<QingyeFileStat>;
    mkdir(relPath: string): Promise<boolean>;
    rename(fromRelPath: string, toRelPath: string): Promise<boolean>;
    remove(relPath: string): Promise<boolean>;
  };
  /** 需 `network`。`requestDomain` 须由用户点击触发（点击后 10 秒内的异步链也可，一次点击一次）。 */
  readonly network: {
    requestDomain(host: string, options?: { reason?: string }): Promise<boolean>;
    grantedDomains(): Promise<string[]>;
    revokeDomain(host: string): Promise<boolean>;
  };
  readonly http: {
    get(url: string, opts?: Omit<QingyeHttpRequestOptions, 'url' | 'method'>): Promise<QingyeHttpResponse>;
    post(url: string, body?: unknown, opts?: Omit<QingyeHttpRequestOptions, 'url' | 'method' | 'body'>): Promise<QingyeHttpResponse>;
    batch(requests: (string | QingyeHttpRequestOptions)[], opts?: QingyeHttpBatchOptions): Promise<QingyeHttpBatchItemResult[]>;
    all(requests: (string | QingyeHttpRequestOptions)[], opts?: QingyeHttpBatchOptions): Promise<QingyeHttpBatchItemResult[]>;
    /** 以下四个见后台版同名接口。 */
    batchStream(requests: (string | QingyeHttpRequestOptions)[], opts?: QingyeHttpBatchOptions): Promise<QingyePanelHttpBatchStream>;
    stream(url: string, opts?: QingyeHttpStreamOptions): Promise<QingyePanelHttpStream>;
    download(url: string, path: string, opts?: QingyeHttpDownloadOptions): Promise<QingyeHttpDownloadResult>;
    cancel(cancelKey: string): Promise<number>;
    /** 清掉插件自己的 Cookie；给 url 时只清会发往该地址的（地址须在白名单内）。 */
    clearCookies(url?: string): Promise<boolean>;
    cookieNames(url: string): Promise<string[]>;
  };
  readonly ws: {
    open(spec: string | QingyeWebSocketOptions): Promise<QingyePanelWebSocket>;
    send(id: string, message: string | Uint8Array | ArrayBuffer): Promise<boolean>;
    read(id: string, options?: { timeoutMs?: number } | number): Promise<QingyeWebSocketRead>;
    close(id: string): Promise<boolean>;
  };
  readonly reader: {
    getBookContext(): Promise<QingyeBookContext | null>;
    /** 见后台版同名接口。 */
    getLastBookContext(): Promise<QingyeBookContext | null>;
    getToc(options?: QingyeTocOptions | string): Promise<QingyeTocEntry[]>;
    getBookInfo(options?: { bookUrl?: string } | string): Promise<QingyeBookInfo>;
    getChapterText(chapterIndex: number, options?: QingyeChapterTextOptions): Promise<string | null>;
    peekChapters(chapterIndexes: number[], options?: QingyeChapterTextOptions): Promise<QingyeChapterText[]>;
    /** 见后台版 `reader.invalidateContent`。 */
    invalidateContent(options?: { chapterIndex?: number; scope?: 'chapter' | 'loaded' } | number): Promise<boolean>;
    /** 见后台版 `reader.setStyleRules`。 */
    setStyleRules(rules: QingyeStyleRule[], options?: { bookUrl?: string }): Promise<QingyeStyleState>;
    getStyleRules(): Promise<QingyeStyleState>;
    /** 须由用户点击触发（点击后 10 秒内的异步链也可，一次点击一次）。见后台版 `reader.pickFont`。 */
    pickFont(options?: { label?: string }): Promise<QingyeFontChoice | null>;
    getContentTask(chapterIndex?: number): Promise<QingyeContentTaskState | null>;
    getAnnotations(chapterIndex?: number): Promise<QingyeAnnotationItem[]>;
    listAnnotations(options?: QingyeAnnotationListOptions): Promise<QingyeAnnotationPage>;
    addAnnotation(spec: QingyeAddAnnotationSpec): Promise<boolean>;
    deleteAnnotation(id: string): Promise<boolean>;
    addAnnotations(specs: QingyeAddAnnotationSpec[]): Promise<(string | null)[]>;
    deleteAnnotations(ids: string[]): Promise<number>;
    updateAnnotation(id: string, patch: QingyeAnnotationPatch): Promise<boolean>;
    updateAnnotations(updates: ({ id: string } & QingyeAnnotationPatch)[]): Promise<boolean[]>;
    getBookmarks(): Promise<QingyeBookmarkItem[]>;
    addBookmark(spec: QingyeAddBookmarkSpec): Promise<boolean>;
  };
  readonly bookshelf: {
    list(options?: QingyeShelfListOptions): Promise<QingyeShelfPage>;
    has(bookUrl: string): Promise<boolean>;
    getReadingStats(options?: QingyeReadingStatsOptions): Promise<QingyeReadingStats>;
    getReadingSessions(options?: QingyeReadingSessionsOptions): Promise<QingyeReadingSessionPage>;
    openBook(bookUrl: string, options?: QingyeOpenBookOptions): Promise<boolean>;
  };
  readonly plugin: {
    getSummary(): Promise<QingyePluginSummary>;
    openRoute(target: QingyePluginManagerRouteTarget, options?: QingyePluginManagerRouteOptions): Promise<boolean>;
    install(spec: QingyePluginInstallRequest, bytes?: Uint8Array | ArrayBuffer): Promise<QingyePluginInstallResult>;
    onChange(listener: (summary: QingyePluginSummary) => void): () => void;
  };
  readonly source: {
    getSummary(): Promise<QingyeSourceSummary>;
    openRoute(target: QingyeSourceRouteTarget): Promise<boolean>;
    /** 带关键词打开宿主全网搜索。无需权限；须由用户点击触发（点击后 10 秒内的异步链也可，一次点击一次），关键词 1-100 字符。 */
    openSearch(keyword: string): Promise<boolean>;
    /**
     * 本插件内容源的登录 / 退出 / 切换机构等状态变了时调用：宿主丢掉这些源缓存的发现菜单与发现结果，发现页与搜索页随后重新加载，旧菜单 id 作废。
     * 无需权限，不要求点击，只能刷新本插件 `contentSource(s)` 声明的源；`sourceId` 与宿主注入 handler 的 `sourceId` 相同，省略则刷新全部。
     */
    invalidate(sourceId?: string): Promise<boolean>;
    /** 见后台版同名接口；须由用户点击触发。 */
    restore(): Promise<number>;
    /** 已启用书源列表（需 `source.read`，以下同）。 */
    list(): Promise<QingyeSourceInfo[]>;
    exploreMenus(sourceId: string): Promise<QingyeSourceExploreMenu[]>;
    exploreFilters(sourceId: string): Promise<QingyeSourceExploreFilter[]>;
    /** 切换平台或筛选（写入书源变量，与发现页共用）；须由用户点击触发（点击后 10 秒内的异步链也可，一次点击一次）。返回切换后的平台 / 筛选项。 */
    setExploreFilter(sourceId: string, title: string, option: string): Promise<QingyeSourceExploreFilter[]>;
    /**
     * 浏览一页发现。`options.url` / `options.filters` 只对**本插件自己声明的内容源**生效：原样交给它的 explore handler
     * （入参 `{ url, page, filters }`），用于题材 × 状态 × 排序之类的组合筛选；给了 `url` 时 `menuId` 可传 `null`。
     * 返回的条目带宿主 id，可直接 `openBook`。也可写成 `explore(sourceId, menuId, { page, url, filters })`。
     */
    explore(sourceId: string, menuId: string | null, page?: number | QingyeSourceExploreOptions,
      options?: QingyeSourceExploreOptions): Promise<QingyeSourceItemPage>;
    /**
     * 用书源搜索。结果按书名 / 作者与关键词的相关性过滤；全部被过滤时 `notice` 会说明过滤了多少条。
     * 也接受与 explore 同序的 `search(sourceId, keyword, page?)`，等价于 `search(keyword, { sourceIds: [sourceId], page })`。
     */
    search(keyword: string, options?: QingyeSourceSearchOptions | number): Promise<QingyeSourceItemPage>;
    search(sourceId: string, keyword: string, page?: number | QingyeSourceSearchOptions): Promise<QingyeSourceItemPage>;
    /**
     * 推入宿主书籍详情页；须由用户点击触发：可在点击回调里同步调用，或在点击后 10 秒内的异步链里
     * （如 `await source.search(...)` 之后）调用一次，一次点击只换一次打开。
     * `target` 为条目 id，或本插件自己内容源里的一本书（不必先搜索拿 id）；`options` 可指定章节直接开读。
     */
    openBook(target: string | QingyeSourceBookSpec, options?: QingyeSourceOpenOptions): Promise<boolean>;
  };
  readonly sync: {
    getSummary(): Promise<QingyeSyncSummary>;
    openRoute(target: QingyeSyncRouteTarget): Promise<boolean>;
    syncNow(): Promise<QingyeSyncRunResult>;
  };
  readonly account: {
    getSummary(): Promise<QingyeAccountSummary>;
    openRoute(target: QingyeAccountRouteTarget): Promise<boolean>;
    logout(): Promise<boolean>;
  };
  readonly mimo: {
    getSummary(): Promise<QingyeMimoSummary>;
    openRoute(target: QingyeMimoRouteTarget): Promise<boolean>;
    setEnabled(enabled: boolean): Promise<boolean>;
    clearCache(): Promise<boolean>;
  };
  readonly cast: {
    getSummary(): Promise<QingyeCastSummary>;
    openRoute(target: QingyeCastRouteTarget): Promise<boolean>;
    setEnabled(enabled: boolean): Promise<boolean>;
  };
  readonly aiSuperRes: {
    getSummary(): Promise<QingyeAiSuperResSummary>;
    openRoute(target: QingyeAiSuperResRouteTarget): Promise<boolean>;
  };
  readonly aiColor: {
    getSummary(): Promise<QingyeAiColorSummary>;
    openRoute(target: QingyeAiColorRouteTarget): Promise<boolean>;
  };
  readonly aiTranslate: {
    getSummary(): Promise<QingyeAiTranslateSummary>;
    openRoute(target: QingyeAiTranslateRouteTarget): Promise<boolean>;
  };
  readonly aiSubtitle: {
    getSummary(): Promise<QingyeAiSubtitleSummary>;
    openRoute(target: QingyeAiSubtitleRouteTarget): Promise<boolean>;
  };
  readonly eyeTurn: {
    getSummary(): Promise<QingyeEyeTurnSummary>;
    openRoute(target: QingyeEyeTurnRouteTarget): Promise<boolean>;
  };
  readonly speech: {
    /** 念一小段文字（最多 4000 字）。念完（或被停下）才 resolve；失败时 reject，看 `error.code`。须在用户点击中调用；上一条正在念或刚念完两秒内可以直接接着念 */
    speak(text: string, options?: Omit<QingyeSpeechSpec, 'text'>): Promise<QingyeSpeechResult>;
    speak(spec: QingyeSpeechSpec): Promise<QingyeSpeechResult>;
    /** 停下自己的那条；没有在念时返回 `false` */
    stop(): Promise<boolean>;
    readonly speaking: boolean;
    getState(): Promise<QingyeSpeechState>;
    /** 现在能用的音色；`id` 可作 `voiceId` */
    getVoices(): Promise<QingyeSpeechVoice[]>;
    onStateChange(listener: (event: QingyeSpeechEvent) => void): () => void;
  };
  readonly tts: {
    /** 让宿主重新调用 `contributes.tts.voicesHandler`；没有声明时返回 `false` */
    refreshVoices(): Promise<boolean>;
  };
  readonly audio: {
    readonly ambient: {
      play(spec: QingyeAmbientPlaySpec): Promise<QingyeAmbientAudioState>;
      setVolume(id: string, volume: number): Promise<QingyeAmbientAudioState>;
      setMasterVolume(volume: number): Promise<QingyeAmbientAudioState>;
      pause(): Promise<QingyeAmbientAudioState>;
      resume(): Promise<QingyeAmbientAudioState>;
      stop(id?: string): Promise<QingyeAmbientAudioState>;
      setFollowPrimary(enabled: boolean): Promise<QingyeAmbientAudioState>;
      setTimer(minutes: number): Promise<QingyeAmbientAudioState>;
      getState(): Promise<QingyeAmbientAudioState>;
      onStateChange(listener: (state: QingyeAmbientAudioState) => void): () => void;
    };
    readonly player: {
      play(spec: QingyeAudioPlayerPlaySpec): Promise<QingyeAudioPlayerState>;
      pause(): Promise<QingyeAudioPlayerState>;
      resume(): Promise<QingyeAudioPlayerState>;
      toggle(): Promise<QingyeAudioPlayerState>;
      stop(): Promise<QingyeAudioPlayerState>;
      seek(positionMs: number): Promise<QingyeAudioPlayerState>;
      seekBy(deltaMs: number): Promise<QingyeAudioPlayerState>;
      next(): Promise<QingyeAudioPlayerState>;
      previous(): Promise<QingyeAudioPlayerState>;
      jumpTo(index: number, positionMs?: number): Promise<QingyeAudioPlayerState>;
      setQueue(tracks: QingyeAudioTrackSpec[], index?: number): Promise<QingyeAudioPlayerState>;
      setSpeed(speed: number): Promise<QingyeAudioPlayerState>;
      setTimer(minutes: number, options?: QingyeAudioTimerOptions): Promise<QingyeAudioPlayerState>;
      setVolume(volume: number): Promise<QingyeAudioPlayerState>;
      updateTrackSource(index: number,
        source: QingyeAudioSource & { expiresAt?: number; durationMs?: number }): Promise<QingyeAudioPlayerState>;
      getState(): Promise<QingyeAudioPlayerState>;
      setLevelSampling(options: QingyeAudioLevelSamplingOptions | boolean): Promise<boolean>;
      onStateChange(listener: (state: QingyeAudioPlayerState) => void): () => void;
      /** 订阅系统 AVPlayer 包络电平帧（自动引用计数开关采样，窗口 60-1000ms） */
      onLevel(listener: (frame: QingyeAudioLevelFrame) => void, options?: { intervalMs?: number }): () => void;
    };
  };
  readonly video: {
    readonly player: {
      play(spec: QingyeVideoPlaySpec): Promise<QingyeVideoPlayerState>;
      pause(): Promise<QingyeVideoPlayerState>;
      resume(): Promise<QingyeVideoPlayerState>;
      toggle(): Promise<QingyeVideoPlayerState>;
      stop(): Promise<QingyeVideoPlayerState>;
      seek(positionMs: number): Promise<QingyeVideoPlayerState>;
      seekBy(deltaMs: number): Promise<QingyeVideoPlayerState>;
      next(): Promise<QingyeVideoPlayerState>;
      previous(): Promise<QingyeVideoPlayerState>;
      jumpTo(index: number, positionMs?: number): Promise<QingyeVideoPlayerState>;
      setQueue(tracks: QingyeVideoTrackSpec[], index?: number): Promise<QingyeVideoPlayerState>;
      setSpeed(speed: number): Promise<QingyeVideoPlayerState>;
      setMuted(muted: boolean): Promise<QingyeVideoPlayerState>;
      setSubtitles(lang: string): Promise<QingyeVideoPlayerState>;
      updateTrackSource(index: number, spec: QingyeVideoTrackSourceUpdate): Promise<QingyeVideoPlayerState>;
      getState(): Promise<QingyeVideoPlayerState>;
      onStateChange(listener: (state: QingyeVideoPlayerState) => void): () => void;
    };
  };
  readonly ui: {
    readonly navigationStyle: 'default' | 'custom';
    /** 清单 homeTabs[].backgroundStyle：opaque（默认）或 transparent。面板加载时注入。 */
    readonly backgroundStyle: 'opaque' | 'transparent';
    /** transparent 且宿主在面板下面垫了主题背景图时为 true；可据此决定要不要自己加压暗层。 */
    readonly hasBackdrop: boolean;
    setNavigation(opts: {
      title?: string;
      canGoBack?: boolean;
      actions?: Array<{ id: string; label: string; icon?: string }>;
      /** 仅 custom：显示或隐藏宿主右上角胶囊，覆盖清单 capsule；半屏 sheet 里忽略（始终保留关闭按钮）。 */
      capsule?: boolean;
      /** 仅 custom：状态栏样式，覆盖清单 statusBar。light 浅色图标，dark 深色图标，hidden 隐藏状态栏。 */
      statusBar?: 'auto' | 'light' | 'dark' | 'hidden';
    }): Promise<boolean>;
    setTitle(title: string): Promise<boolean>;
    /** 需 `webview.verify`，须由用户点击触发（点击后 10 秒内的异步链也可，一次点击一次）。 */
    loginWeb(spec: QingyeLoginWebSpec): Promise<QingyeLoginWebResult>;
    onBack(listener: () => void): () => void;
    onRefresh(listener: () => void): () => void;
    onAction(listener: (actionId: string) => void): () => void;
    toast(message: string): Promise<boolean>;
    /** 需 file.import，必须由用户点击触发。弹出系统文件选择器让用户选一个文件，取消返回 null */
    pickFile(spec: QingyePickFileSpec & { multiple: true }): Promise<QingyePickedFile[]>;
    pickFile(spec: QingyePickFileSpec & { folder: true }): Promise<QingyePickedFolder | null>;
    pickFile(spec?: QingyePickFileSpec): Promise<QingyePickedFile | null>;
    /** 需 `webview.verify`，须由用户点击触发 */
    verifyWeb(spec: QingyeVerifyWebSpec): Promise<QingyeVerifyWebResult>;
    /** 盖在上面的本插件面板关掉了；`result` 是它 `close(result)` 带回的值，没带时为 null。返回取消函数 */
    onResume(fn: (result: unknown) => void): () => void;
    haptic(strength?: 'light' | 'heavy'): Promise<boolean>;
    saveFile(spec: QingyeSaveFileSpec, bytes?: Uint8Array | ArrayBuffer): Promise<boolean>;
    share(spec: QingyeShareSpec, bytes?: Uint8Array | ArrayBuffer): Promise<boolean>;
    copyText(text: string): Promise<boolean>;
    /** 需 clipboard.read，必须由用户点击触发。弹出含系统粘贴控件的确认弹窗，用户取消返回 null */
    readText(options?: QingyeReadClipboardOptions): Promise<string | null>;
    /** 需 ui.openUrl，必须由用户点击触发。仅允许 http(s)，经确认弹窗后交由系统浏览器打开 */
    openUrl(url: string, options?: QingyeOpenUrlOptions): Promise<boolean>;
    /**
     * 须由用户点击触发（点击后 10 秒内的异步链也可，一次点击一次）。打开本插件包内另一个 HTML 面板（如设置页）。有 `handler` 时宿主先调用它，
     * 返回对象作为新面板的初始数据；当前页面接不了面板（如首页页签）时以全屏页打开。
     */
    openPanel(spec: QingyePanelOpenSpec): Promise<boolean>;
    readonly tabs: {
      getBottomBar(): Promise<QingyeBottomBarState>;
      isMounted(tabId?: string): Promise<boolean>;
      openSettings(): Promise<boolean>;
      onBottomBarChange(listener: (state: QingyeBottomBarState) => void): () => void;
    };
    /**
     * 构造受控同源图片代理地址（走 network / domains / SSRF 校验，可直接赋给 <img src>）。同步返回，无需 await；
     * 已是本插件代理地址（如 source.explore 返回的 coverUrl）原样返回；非 http(s) 返回空串。
     */
    proxyImageUrl(url: string, headers?: Record<string, string>): string;
    /** 一批同步换成代理地址，逐项规则同 proxyImageUrl；列表渲染时一次调用即可。 */
    proxyImageUrls(urls: string[], headers?: Record<string, string>): string[];
  };
}

// ==================== Contributes Handler Contracts ====================

export interface SettingActionHandlerRequest {
  actionId: string;
}

/** `settingsStatusHandler` 的入参 */
export interface SettingsStatusHandlerRequest {
  /** 打开设置页、保存之后、某个动作执行之后 */
  reason: 'open' | 'save' | 'action';
}

export interface SettingsStatusHandlerResponse {
  /** 只读状态，最多 6 行 */
  lines?: Array<{
    /** 最多 16 个字符 */
    label: string;
    /** 最多 60 个字符 */
    value: string;
    /** `ok` 强调色，`warn` 警示色 */
    tone?: 'normal' | 'ok' | 'warn';
  }>;
  /** 键是 `actions` 里的 `id`；没提到的动作照清单显示 */
  actions?: Record<string, {
    /** 替换清单里的说明，最多 160 个字符 */
    description?: string;
    /** false 时置灰 */
    enabled?: boolean;
    /** false 时不显示 */
    visible?: boolean;
  }>;
}

/** `contributes.bookCards` 的入参 */
export interface BookCardHandlerRequest {
  cardId: string;
  /** 打开、点刷新、列表要更多、点了卡片底部的按钮 */
  reason: 'open' | 'refresh' | 'more' | 'action';
  /** 只在 `reason: 'action'` 时有 */
  actionId?: string;
  bookUrl: string;
  bookName: string;
  author: string;
  sourceUrl: string;
  sourceName: string;
  inShelf: boolean;
  /** 上次返回的 `state`，第一次为 null */
  state: unknown;
  /** 只在 `reason: 'more'` 时有：列表已经有多少条 */
  loaded?: number;
}

/**
 * `open` / `refresh` 返回整张卡；`more` 返回 `{ items, hasMore?, state? }`，接在最后一个列表后面；
 * `action` 返回带 `blocks` 的对象时换掉整张卡，返回字符串或 `{ toast }` 时只提示一句。
 */
export type BookCardHandlerResponse = BookCard | BookCardMore | { toast: string } | string | null;

export interface BookCard {
  /** 省略时用清单里的 title，最多 40 个字符 */
  title?: string;
  /** 最多 80 个字符 */
  subtitle?: string;
  /** 右侧的小徽标，最多 12 个字符 */
  badge?: string;
  /** 封面或图标：`data:` 图片，或 `domains` 里网站的 https 图片 */
  image?: string;
  /** 按顺序从上往下画，最多 20 块；不认识的类型跳过 */
  blocks: BookCardBlock[];
  /** 最多 4 个 */
  actions?: Array<{ id: string; label: string; style?: 'normal' | 'primary' }>;
  /** 最后一个列表块还有没有更多 */
  hasMore?: boolean;
  /** 原样带给下一次调用，可放翻页游标 */
  state?: unknown;
  /** 顺便提示一句 */
  toast?: string;
}

export type BookCardBlock =
  /** 数字块，最多 6 个 */
  | { type: 'metrics'; items: Array<{ label: string; value: string | number }> }
  /** 键值行，最多 20 行；`copyable` 时点一下复制 */
  | { type: 'fields'; title?: string; items: Array<{ label: string; value: string | number; copyable?: boolean }> }
  /** 一段文字；`collapsed` 时先显示几行，可展开 */
  | { type: 'text'; title?: string; content: string; collapsed?: boolean }
  /** 标签，最多 20 个 */
  | { type: 'tags'; items: string[] }
  | { type: 'list'; title?: string; items: BookCardListItem[] };

export interface BookCardListItem {
  title?: string;
  subtitle?: string;
  /** 时间、点赞数之类，写在最后一行 */
  meta?: string;
  content?: string;
  badge?: string;
  image?: string;
}

export interface BookCardMore {
  items: BookCardListItem[];
  hasMore?: boolean;
  state?: unknown;
}

export interface TranslationHandlerRequest {
  text: string;
  lines: string[];
  sourceLanguage: string;
  targetLanguage: string;
  sourceLang: string;
  targetLang: string;
}

export type TranslationHandlerResponse =
  | string
  | { text?: string; translatedText?: string; lines?: string[] };

export interface ReaderActionHandlerRequest {
  actionId: string;
  bookUrl: string;
  bookName: string;
  author: string;
  chapterIndex: number;
  chapterTitle: string;
  selectedText: string;
  bookType: 'text' | 'epub' | 'comic' | 'pdf';
}

/** `bookshelf.openBook` 的第二个参数。 */
export interface QingyeOpenBookOptions {
  chapterIndex?: number;
  /** 打开后跳到这句话，须同时写 `chapterIndex`；只有文字书认。 */
  quote?: {
    /** 原文，最多 2000 个字符；空白、标点略有出入也找得到 */
    text: string;
    /** 紧挨着的前后文，同样的话出现几次时用来认是哪一处；`getAnnotations` 给的可以直接传 */
    prefix?: string;
    suffix?: string;
    /** 大概在章内哪个字符，前后文分不出时挑最近的 */
    startOffset?: number;
  };
}

/** 正文局部样式；`weight`、`sizeScale`、`indent`、`align`、`color`、`highlight`、`fontId` 至少写一项，没写的跟随读者设置。 */
export interface QingyeStyleRule {
  /** 本插件内不能重复；字母、数字、`_`、`.`、`-`，最多 64 个字符 */
  id: string;
  /** JavaScript 正则，最多 300 个字符，按 `g` 匹配。`^` 不是段首，段首写 `(?<=^|\n)[　 ]*`；`[^】]` 会越过分段，写成 `[^】\n]`。不写时这条规则只给 `contentProcessor` 返回的 `styleRanges` 用（能力标记 `styleRanges`） */
  pattern?: string;
  /** 分段对正则就像一个普通字，`.` 也能越过；一处命中最多跨 12 段，不能再用 `\n` 找段首 */
  crossParagraph?: boolean;
  /** 100–900 的整数 */
  weight?: number;
  /** 相对正文字号，0.7–1.6 */
  sizeScale?: number;
  /** 以命中文字开头的段落的段首缩进字数，0–4 */
  indent?: number;
  /** 以命中文字开头的段落的对齐；居中、靠右又没写 `indent` 时不缩进。能力标记 `styleRuleAlign` */
  align?: 'left' | 'center' | 'right';
  /** `#RRGGBB`；深色模式没写 `colorDark` 时也用它 */
  color?: string;
  colorDark?: string;
  highlight?: string;
  highlightDark?: string;
  /** `reader.pickFont` 返回的标识；空串等于没写，字体不在了时用正文字体 */
  fontId?: string;
}

/** 读者选的字体。`fontId` 为空串是选了「跟随正文」。标识只在这台设备、这个插件里有效。 */
export interface QingyeFontChoice {
  fontId: string;
  name: string;
}

export interface QingyeStyleState {
  /** 至少有一条正用在打开着的这本书上 */
  active: boolean;
  /** `''` 正常；`noBook` 没打开书；`denied` 用户关掉了；`bookOff` 本书停用了插件；`notApplied` 阅读页还没用上，漫画、PDF、文件排版的 EPUB 一直是它 */
  reason: '' | 'noBook' | 'denied' | 'bookOff' | 'notApplied';
  /** `slow`：匹配太慢，应用这次运行期间不再用它 */
  rules: {
    id: string;
    active: boolean;
    reason: '' | 'slow';
    /** 写了 `fontId` 但那款字体不在了，正在用正文字体；`capabilities.styleRuleFont` 之前的宿主没有这一项 */
    fontMissing?: boolean;
  }[];
}

/** `readerActions[].stateHandler` 的入参。 */
export interface ReaderActionStateRequest {
  actionId: string;
  bookUrl: string;
  bookName: string;
  author: string;
  chapterIndex: number;
  chapterTitle: string;
  bookType: 'text' | 'epub' | 'comic' | 'pdf';
  /** 第一次问为 false，请直接给手里的缓存；返回 `refresh: true` 后宿主再问一次，这次为 true，可以联网。 */
  refresh: boolean;
}

/** 这一项当下的样子；返回 `null` 表示沿用上次的。 */
export interface ReaderActionStateResponse {
  /** 省略用清单里的标题，最多 24 字 */
  title?: string;
  /** 标题下面的小字，最多 60 字 */
  subtitle?: string;
  /** 省略为显示 */
  visible?: boolean;
  /** 省略为可点 */
  enabled?: boolean;
  refresh?: boolean;
}

export interface ContentProcessorHandlerRequest {
  text: string;
  content: string;
  chapterIndex: number;
  chapterTitle: string;
  chapterCount: number;
  prevChapterTitle: string;
  nextChapterTitle: string;
  bookName: string;
  author: string;
  bookUrl: string;
  markerOffsets?: QingyeMarkerOffset[];
}

export type ContentProcessorHandlerResponse =
  | string
  | {
    content?: string;
    text?: string;
    deferred?: { handler: string; payload?: Record<string, unknown> };
    afterReturn?: { handler: string; payload?: Record<string, unknown> };
    titleInImage?: boolean;
  };

/** `deferred` 与 `afterReturn` 的 handler 入参：`payload` 里的字段，加上宿主填写的这些。 */
export interface ContentTaskHandlerRequest {
  bookUrl: string;
  bookName: string;
  author: string;
  chapterIndex: number;
  chapterTitle: string;
  chapterCount: number;
  prevChapterTitle: string;
  nextChapterTitle: string;
  /** 第几轮，从 1 开始；`afterReturn` 没有。 */
  round?: number;
  [key: string]: unknown;
}

/**
 * `deferred` handler 的返回值。`false` 表示没有新内容；`{ done: false }` 表示还没做完，宿主接着调 `next`；
 * 其他值表示做完了，重新处理这一章。
 */
export type DeferredHandlerResponse =
  | boolean
  | void
  | {
    done: boolean;
    /** 省略时用原来的 handler 和 payload 再来一轮 */
    next?: { handler?: string; payload?: Record<string, unknown> };
    /** 不超过 4 KiB，`reader.getContentTask` 可查 */
    progress?: unknown;
    /** `done: false` 时为 true：先把已补上的部分显示出来（最多每 5 秒一次）；`done: true` 时为 false：不重排 */
    rerender?: boolean;
    /** 隔多久再跑下一轮，0–30000 */
    delayMs?: number;
  };

export interface InteractionFetchHandlerRequest {
  sourceUrl: string;
  sourceName: string;
  bookId: string;
  chapterId: string;
}

export interface InteractionActionItem {
  order: number;
  paragraphId?: string;
  count?: number;
  target: string;
}

export interface InteractionFetchHandlerResponse {
  actions: InteractionActionItem[];
}

export interface InteractionPanelHandlerRequest {
  target: string;
  /** 清单写了 `nativeDetails` 且宿主支持时为 true：可以返回 `InteractionNativeDetails`，由宿主用原生界面显示 */
  nativeDetails?: true;
}

/** 返回别的内容时照常打开 `panel`，返回值作为 `initData` */
export interface InteractionNativeDetails {
  sheet: InteractionCommentSheet;
}

/** 点开的那段原文和复制、划线等操作由宿主给，不用提供。 */
export interface InteractionCommentSheet {
  /** 只在半屏面板里显示，省略时宿主写「12 条评论」「段评」或「本章评论」 */
  title?: string;
  /** 只在半屏面板里显示 */
  subtitle?: string;
  /** 评论总数，省略时用标记的 `label` */
  total?: number;
  /** 第一批评论，没有评论时给空数组；一批最多 200 条 */
  thoughts: AnnotationThought[];
  hasMore?: boolean;
  /** 入参见 `InteractionCommentsRequest`，返回 `{ thoughts, hasMore?, state? }` */
  moreHandler?: string;
  /** 入参见 `InteractionCommentsRequest`，返回 `{ thoughts }`（这条评论的回复） */
  repliesHandler?: string;
  /** 原样带给上面两个函数，可放翻页游标 */
  state?: unknown;
}

export interface InteractionCommentsRequest {
  target: string;
  state: unknown;
  /** 只给 `moreHandler`：已经有多少条 */
  loaded?: number;
  /** 只给 `repliesHandler`：评论的 `id` */
  thoughtId?: string;
}

export interface TtsSynthesizeHandlerRequest {
  text: string;
  voiceId: string;
  speed: number;
  /** 以下在朗读书籍时才有，试听时没有。书名、地址与章名需 `bookshelf.read`，否则为空串 */
  bookUrl?: string;
  bookName?: string;
  /** 这段文字所在的章；预取下一章时就是下一章，不知道时为 -1 */
  chapterIndex?: number;
  chapterTitle?: string;
  /** 为下一章提前合成的 */
  prefetch?: boolean;
}

/** `contributes.tts.voicesHandler` 的入参 */
export interface TtsVoicesHandlerRequest {
  /** `book`：从某本书的阅读页打开音色列表；`global`：朗读设置与音色管理 */
  scope: 'book' | 'global';
  bookUrl?: string;
  bookName?: string;
  chapterIndex?: number;
}

export interface TtsVoiceItem {
  /** 最多 512 个字符，在本插件内不能重复 */
  id: string;
  /** 最多 100 个字符 */
  name: string;
  lang?: string;
  outputFormat?: 'pcm16le' | 'mp3' | 'wav';
  sampleRate?: number;
  concurrentRate?: string;
  gender?: 'male' | 'female';
  description?: string;
  group?: string;
  /** 置灰、不可选，选过它的地方保留 */
  disabled?: boolean;
}

export type TtsVoicesHandlerResponse = TtsVoiceItem[] | { voices: TtsVoiceItem[] };

export interface TtsSynthesizeHandlerResponse {
  outputFormat?: 'pcm16le' | 'mp3' | 'wav';
  mimeType?: 'audio/pcm' | 'audio/l16' | 'audio/mpeg' | 'audio/mp3' | 'audio/wav' | 'audio/x-wav';
  sampleRate?: number;
  __bytes?: Uint8Array;
}

export interface FormatImporterHandlerRequest {
  extension: string;
  fileName: string;
  byteLength: number;
}

export interface FormatImporterChapter {
  title: string;
  html?: string;
  text?: string;
  images?: string[];
}

export interface FormatImporterHandlerResponse {
  title: string;
  author?: string;
  intro?: string;
  coverAsset?: string;
  isComic?: boolean;
  chapters: FormatImporterChapter[];
  assetsBase64?: Record<string, string>;
}

export interface CatalogBrowseHandlerRequest {
  connectorId: string;
  path: string;
}

export interface CatalogSearchHandlerRequest {
  connectorId: string;
  keyword: string;
  path: string;
}

export interface CatalogDownloadHandlerRequest {
  connectorId: string;
  id: string;
  path: string;
  title: string;
  format: string;
}

export interface CatalogItem {
  id: string;
  title: string;
  subtitle?: string;
  author?: string;
  kind: 'folder' | 'book';
  path: string;
  format?: string;
  sizeBytes?: number;
}

export interface CatalogBrowseHandlerResponse {
  title?: string;
  items: CatalogItem[];
}

export type CatalogDownloadHandlerResponse =
  | Uint8Array
  | { format?: string; fileName?: string; __bytes: Uint8Array }
  | { format?: string; fileName?: string; downloadUrl: string; headers?: Record<string, string> }
  | { format?: string; fileName?: string; dataPath: string; cleanup?: boolean };

export interface ExporterChapterItem {
  index: number;
  title: string;
  text: string;
  cached: boolean;
}

export interface ExporterHandlerRequest {
  exporterId: string;
  book: {
    bookUrl: string;
    name: string;
    author: string;
    origin: string;
    intro: string;
    kind: string;
    chapterCount: number;
  };
  chapters: ExporterChapterItem[];
  cachedCount: number;
  skippedCount: number;
  totalCount: number;
  truncated: boolean;
  annotations?: QingyeAnnotationItem[];
}

export type ExporterHandlerResponse =
  | string
  | Uint8Array
  | { fileName?: string; text?: string; content?: string; __bytes?: Uint8Array; dataPath?: string };

export interface ReaderLifecycleEventRequest {
  event: 'bookOpen' | 'chapterChange' | 'bookClose';
  bookUrl: string;
  bookName: string;
  author: string;
  chapterIndex: number;
  chapterTitle: string;
  chapterCount?: number;
  timestamp: number;
  /** 应用这次运行期间递增 */
  seq?: number;
  /** 从 `bookOpen` 到对应的 `bookClose` 不变 */
  sessionId?: string;
  /** 只在 `bookClose` 里有：从打开到关闭的时长，含切到后台的时间 */
  durationMs?: number;
}

/** 想法或评论。`content` 和 `images` 至少要有一个，否则这条不显示。 */
export interface AnnotationThought {
  id?: string | number;
  author?: string;
  /** `data:image/...;base64,`，或清单 `domains` 里的 https 地址（需 `network`）；`images` 相同，最多 9 张 */
  avatar?: string;
  /** 原样显示，如「3 天前」 */
  time?: string;
  content?: string;
  images?: string[];
  /** 省略时不显示 */
  likes?: number;
  /** 大于 0 且给了 `repliesHandler` 时显示评论入口 */
  replyCount?: number;
}

/** 宿主弹的「划线想法」面板。 */
export interface AnnotationThoughtSheet {
  /** 默认「划线想法」 */
  title?: string;
  /** 如「12 人划线 · 共 30 条想法」 */
  subtitle?: string;
  /** 默认是这条划线的原文 */
  quote?: string;
  /** 省略时一个动作都不显示 */
  actions?: ('copy' | 'underline' | 'note' | 'excerpt' | 'listen')[];
  thoughts: AnnotationThought[];
  hasMore?: boolean;
  /** 入参见 `AnnotationThoughtsRequest`，返回 `{ thoughts, hasMore?, state? }` */
  moreHandler?: string;
  /** 入参见 `AnnotationThoughtsRequest`，返回 `{ thoughts }`（这条想法的评论） */
  repliesHandler?: string;
  /** 原样带给上面两个函数，可放翻页游标 */
  state?: unknown;
}

export interface AnnotationThoughtsRequest {
  bookUrl: string;
  bookName: string;
  author: string;
  chapterIndex: number;
  chapterTitle: string;
  annotationId: string;
  state: unknown;
  /** 只给 `moreHandler`：已经有多少条 */
  loaded?: number;
  /** 只给 `repliesHandler`：想法的 `id` */
  thoughtId?: string;
}

export type AnnotationClickEventResponse = boolean | null | { handled?: boolean; sheet?: AnnotationThoughtSheet };

/** 点了本插件画的划线。返回 `true` 或 `{ handled: true }` 表示已处理，宿主不再弹划线菜单；返回 `{ sheet }` 由宿主弹想法面板。 */
export interface AnnotationClickEventRequest {
  event: 'annotationClick';
  bookUrl: string;
  bookName: string;
  author: string;
  chapterIndex: number;
  chapterTitle: string;
  chapterCount: number;
  timestamp: number;
  seq: number;
  annotationId: string;
  own: true;
  style: 'solid' | 'wavy' | 'dashed' | 'bg' | 'text';
  color: string;
  selectedText: string;
  noteText: string;
  startOffset: number;
  endOffset: number;
  prefix: string;
  suffix: string;
}

export interface ReaderTtsEventRequest {
  event: 'ttsStart' | 'ttsPause' | 'ttsResume' | 'ttsChapterChange' | 'ttsStop';
  bookUrl: string;
  bookName: string;
  author: string;
  /** 正在朗读的章，不一定是屏幕上显示的那章 */
  chapterIndex: number;
  chapterTitle: string;
  chapterCount: number;
  timestamp: number;
  seq: number;
  sessionId?: string;
  paused: boolean;
  /** 正在用本插件的音色 */
  ownVoice: boolean;
  voiceId?: string;
}

/** 用户把书加入、移出书架。本插件内容源的书都会收到，别的书源的书和本地书（`origin` 为 `local`）需声明 `bookshelf.list`。 */
export interface ReaderShelfEventRequest {
  event: 'shelfAdd' | 'shelfRemove';
  bookUrl: string;
  bookName: string;
  author: string;
  origin: string;
  /** 读到的章；没读过为 0，用 `started` 区分 */
  chapterIndex: number;
  chapterTitle: string;
  chapterCount: number;
  /** 只有 `shelfAdd`、本插件内容源的书、且目录已在本机时才有 */
  chapterUrl?: string;
  /** 加入书架的时间，只有 `shelfAdd` 才有 */
  addedAt?: number;
  started: boolean;
  timestamp: number;
  seq: number;
  sessionId?: string;
}

/** 阅读进度写进本机之后。同一章里最多约 30 秒一次，换章、关书、退到后台马上发。 */
export interface ReaderProgressEventRequest {
  event: 'progressSave';
  reason: 'reading' | 'chapterChange' | 'close' | 'background';
  bookUrl: string;
  bookName: string;
  author: string;
  origin: string;
  inShelf: boolean;
  chapterIndex: number;
  chapterTitle: string;
  chapterCount: number;
  /** 只有本插件内容源的书才有 */
  chapterUrl?: string;
  /** 章内比例 0–1，读到最后一页为 1 */
  chapterProgress: number;
  /** 已读到的字数：不算标题、空白、插图和段评标记，与字号、排版无关 */
  textOffset: number;
  /** 这一章的总字数，口径同上；还没有正文时为 0 */
  textLength: number;
  timestamp: number;
  seq: number;
  sessionId?: string;
}

/** 第一次读到最后一章的末尾，每本书只发一次。连载书追平也会发，用 `status` 区分。 */
export interface ReaderBookFinishedEventRequest {
  event: 'bookFinished';
  bookUrl: string;
  bookName: string;
  author: string;
  origin: string;
  inShelf: boolean;
  /** 书源给的连载状态原文，如「连载」「完结」；没有为空串 */
  status: string;
  chapterIndex: number;
  chapterTitle: string;
  chapterCount: number;
  finishedAt: number;
  timestamp: number;
  seq: number;
  sessionId?: string;
}

/** 书架上的一本书换了书源，已经写好库。需 `bookshelf.list`；公共字段是换过之后的书。 */
export interface ReaderBookSourceChangeEventRequest {
  event: 'bookSourceChange';
  bookUrl: string;
  bookName: string;
  author: string;
  origin: string;
  previousBookUrl: string;
  previousOrigin: string;
  /** 新旧书源的书名、作者写法不同时，两个标识也会不同 */
  previousWorkId: string;
  workId: string;
  chapterIndex: number;
  chapterTitle: string;
  chapterCount: number;
  timestamp: number;
  seq: number;
  sessionId?: string;
}

/** 划线增删改之后。只说是哪几条，内容请再读；本插件自己做的改动不发。 */
export interface ReaderAnnotationChangeEventRequest {
  event: 'annotationChange';
  bookUrl: string;
  bookName: string;
  author: string;
  /** 第一处改动所在的章 */
  chapterIndex: number;
  chapterTitle: string;
  chapterCount: number;
  changes: {
    id: string;
    action: 'add' | 'update' | 'delete';
    chapterIndex: number;
    /** 这条线是谁画的，不是谁改的 */
    origin: 'user' | 'self' | 'plugin';
  }[];
  timestamp: number;
  seq: number;
  sessionId?: string;
}

export type ReaderEventHandlerRequest = ReaderLifecycleEventRequest | AnnotationClickEventRequest |
  ReaderTtsEventRequest | ReaderShelfEventRequest | ReaderProgressEventRequest |
  ReaderBookSourceChangeEventRequest | ReaderAnnotationChangeEventRequest | ReaderBookFinishedEventRequest;

/** 音频内容源 `handlers.playback` 的入参。可能重复投递，用 `eventId` 去重；抛错表示没收下，宿主稍后重试。 */
export interface AudioPlaybackEventHandlerRequest {
  event: 'start' | 'pause' | 'resume' | 'seek' | 'ended' | 'stop' | 'error';
  eventId: string;
  /** 一章从开始到播完或停止为一次，期间不变 */
  sessionId: string;
  /** 本次播放内的序号，从 0 开始 */
  seq: number;
  sourceId: string;
  mediaType: 'audio';
  bookUrl: string;
  chapterUrl: string;
  chapterIndex: number;
  chapterTitle: string;
  /** 目录里这一章的 variable */
  variable?: string;
  positionMs: number;
  /** 还不知道总长时为 0 */
  durationMs: number;
  /** 本次播放到此刻实际听了多久（毫秒，累计值；不含暂停、缓冲和拖动跳过的部分） */
  listenedMs: number;
  speed: number;
  /** 播的是已下载的文件 */
  offline: boolean;
  /** 事件发生的时间（不是投递时间） */
  timestamp: number;
  /** 第几次投递，从 1 开始 */
  attempt: number;
  /** 仅 seek：拖动前的位置 */
  fromMs?: number;
  /** 仅 error */
  message?: string;
  /** 仅 stop：上次应用被系统结束，按最近一次记录补发 */
  recovered?: boolean;
}

export interface SubtitleCueItem {
  startMs: number;
  endMs: number;
  text: string;
  speaker?: string;
}

export interface SubtitleFetchHandlerRequest {
  subtitleId: string;
  bookUrl: string;
  bookName: string;
  author: string;
  chapterIndex: number;
  chapterTitle: string;
  mediaUrl: string;
  lang: string;
  durationMs: number;
}

export type SubtitleFetchHandlerResponse =
  | SubtitleCueItem[]
  | { cues: SubtitleCueItem[] };

export interface VideoRefreshHandlerRequest {
  trackId: string;
  index: number;
  /** 当前播放进度（毫秒） */
  positionMs: number;
}

export interface VideoRefreshHandlerResponse {
  source?: QingyeAudioSource;
  assetPath?: string;
  dataPath?: string;
  url?: string;
  headers?: Record<string, string>;
  /** 新播放地址的过期时间戳（毫秒） */
  expiresAt?: number;
}

export interface SourceManagerPreprocessImportRequest {
  text: string;
}

export type SourceManagerPreprocessImportResponse =
  | string
  | { text: string; itemCount?: number };

// ==================== Plugin Manifest Schema ====================

export type QingyePluginRuntime = 'js' | 'python' | 'html' | 'declarative';

export type QingyePluginPermission =
  | 'storage'
  | 'secrets'
  | 'network'
  | 'network.lan'
  | 'reader.selection'
  | 'reader.content'
  | 'bookshelf.read'
  | 'bookshelf.list'
  | 'bookshelf.stats'
  | 'annotations.read'
  | 'annotations.list'
  | 'annotations.write'
  | 'reader.style'
  | 'tts'
  | 'speech'
  | 'audio.ambient'
  | 'audio.playback'
  | 'video.playback'
  | 'book.import'
  | 'file.import'
  | 'file.export'
  | 'clipboard.write'
  | 'clipboard.read'
  | 'ui.openUrl'
  | 'ui.tabs'
  | 'webview.verify'
  | 'source.read'
  | 'source.manage'
  | 'plugin.manage'
  | 'sync.manage'
  | 'account.manage'
  | 'mimo.manage'
  | 'cast.manage'
  | 'ai.superres.manage'
  | 'ai.color.manage'
  | 'ai.translate.manage'
  | 'ai.subtitle.manage'
  | 'ai.eyeturn.manage';

export interface QingyePluginManifest {
  format: 'qyplugin';
  formatVersion: 1;
  id: string;
  name: string;
  version: string;
  author?: string;
  description?: string;
  icon?: string;
  runtime: QingyePluginRuntime;
  main?: string;
  minAppVersion?: string;
  permissions?: QingyePluginPermission[];
  domains?: string[];
  settings?: Array<{
    key: string;
    label: string;
    type: 'text' | 'secret' | 'boolean' | 'number' | 'slider' | 'select' | 'multiselect' | 'sortable' | 'textarea';
    description?: string;
    default?: string | number | boolean | string[];
    options?: Array<{ label: string; value: string }>;
    min?: number;
    max?: number;
    step?: number;
    unit?: string;
    toggleable?: boolean;
    placeholder?: string;
    /** 小组名，最多 24 个字符；连着的几项写同一个 */
    group?: string;
    /** 那一项开着才显示这一项；`{ key, values }` 用于单选、多选、排序：选中其中一个才显示 */
    dependsOn?: string | { key: string; values?: string[] };
  }>;
  actions?: Array<{
    id: string;
    label: string;
    handler: string;
    description?: string;
    /** 用警示色显示，执行前先确认 */
    danger?: boolean;
    /** 执行前的确认说明；没写 `danger` 也会确认 */
    confirm?: string;
  }>;
  /** 设置页的状态行与动作状态，见 `SettingsStatusHandlerResponse` */
  settingsStatusHandler?: string;
  contributes: Record<string, unknown>;
  assets?: Array<{ path: string; sha256?: string; size?: number }>;
  backup?: { includeKv?: boolean; kvKeys?: string[] };
}

declare global {
  /**
   * 宿主能力命名空间（`runtime: "js"` 后台 QuickJS 线程中同步可用）。
   *
   * 后台 QuickJS 线程同时内置标准全局 `WebAssembly`（基于嵌入式 toywasm，支持 Wasm 2.0 / SIMD / bulk-memory，
   * 可直接配合 `qingye.fs.readBytes('assets/xxx.wasm')` 编译与实例化；受插件单会话内存与超时配额约束）。
   * HTML 沙箱面板同样支持标准 `WebAssembly` 与同源 `WebAssembly.instantiateStreaming(fetch('./xxx.wasm'))`。
   */
  const qingye: QingyeHostNamespace;
  interface Window {
    qingye: QingyeWebPanelBridge;
    __QINGYE_INIT__?: Record<string, unknown>;
  }
}
