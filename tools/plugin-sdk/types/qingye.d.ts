/**
 * 万象轻页 (io.qingye.modular) 插件运行时 TypeScript 类型声明
 * API 版本: 1 (formatVersion: 1)
 */

export interface QingyeEnvInfo {
  pluginId: string;
  version: string;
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
    /** 划线带 `style` / `own`，`addAnnotation` 接受 `style` / `prefix` / `suffix`。 */
    annotationOwnership?: boolean;
    /** 音频内容源的播放事件 `handlers.playback`。 */
    audioPlaybackEvents?: boolean;
    /** 内容源 `content` 入参里的 `intent`。 */
    contentIntent?: boolean;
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
}

export interface QingyeHttpBatchOptions {
  /** 宿主侧最大并发请求数（1..6，默认 4） */
  concurrency?: number;
  /** 各项的默认 minIntervalMs（单项可自己覆盖）；同一主机的项按间隔依次发出。 */
  minIntervalMs?: number;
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
}

export interface QingyeAddAnnotationSpec {
  chapterIndex?: number;
  chapterTitle?: string;
  selectedText?: string;
  /** selectedText 别名 */
  bookText?: string;
  noteText?: string;
  /** noteText 别名 */
  content?: string;
  color?: string;
  startOffset?: number;
  endOffset?: number;
  excerpt?: boolean;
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
  /** 直接复制到插件私有 data/ 下的路径（需同时声明 storage 权限），此时不回传内容；单文件上限 64 MiB */
  saveTo?: string;
  /**
   * 从哪里选："file" 系统文件选择器；"image" 系统图库；"camera" 系统相机现拍（照片不进图库）。
   * 省略时：accept 全是图片则弹“图库 / 拍照 / 文件”让用户挑，否则用文件选择器。
   * 图库 / 拍照得到的 HEIC 等不在 accept 内的格式、或超过大小上限的照片，宿主会转码（必要时缩小）成 accept 允许的格式。
   */
  source?: 'file' | 'image' | 'camera';
}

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
  timerMinutes: number;
  timerRemainingSeconds: number;
  /** 当前瞬时归一化电平（0..1）；暂停或空闲时为 0 */
  level?: number;
  error: string;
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
  panel: string;
  data?: Record<string, unknown>;
  handler?: string;
}

export interface QingyeVerifyWebSpec {
  url: string;
  title?: string;
  waitForSelector?: string;
  callbackUrlPrefix?: string;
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
    /** 清掉插件自己的 Cookie；给 url 时只清会发往该地址的（地址须在白名单内）。 */
    clearCookies(url?: string): boolean;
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
    /**
     * 让当前书的某一章重新走一遍正文处理并就地重排（需 `reader.content`，且插件声明了 `contentProcessor`）。
     * 省略 `chapterIndex` 指当前阅读章节；没有打开书、章节越界返回 false。每分钟最多 20 次，正文处理函数里不能调用。
     */
    invalidateContent(options?: { chapterIndex?: number } | number): boolean;
    getAnnotations(chapterIndex?: number): QingyeAnnotationItem[];
    addAnnotation(spec: QingyeAddAnnotationSpec): boolean;
    deleteAnnotation(id: string): boolean;
    getBookmarks(): QingyeBookmarkItem[];
    addBookmark(spec: QingyeAddBookmarkSpec): boolean;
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
    /** 推入宿主书籍详情页。 */
    openBook(itemId: string): boolean;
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
      setTimer(minutes: number): QingyeAudioPlayerState;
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
    verifyWeb(spec: QingyeVerifyWebSpec): string;
    /** 需 `webview.verify`，仅限前台交互。打开登录窗口，结束后返回点名的 Cookie / 页面存储值。 */
    loginWeb(spec: QingyeLoginWebSpec): QingyeLoginWebResult;
    /** 仅限前台交互调用（需 file.import）。弹出系统文件选择器让用户选一个文件，取消返回 null */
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
export interface QingyeContentProcessorPayload {
  text: string;
  content: string;
  bookUrl: string;
  bookName: string;
  author: string;
  chapterIndex: number;
  chapterTitle: string;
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
}

/** HTML 沙箱面板 (`window.qingye`) 异步 RPC 接口 */
export interface QingyeWebPanelBridge {
  readonly initData: Record<string, unknown>;
  invoke<T = unknown>(method: string, payload?: Record<string, unknown>, bytes?: Uint8Array | ArrayBuffer): Promise<T>;
  /** `timeoutMs`：这次调用的总时长上限（1000-300000 毫秒，默认 45000）。 */
  callPlugin<T = unknown>(handler: string, payload?: Record<string, unknown>, options?: { timeoutMs?: number }): Promise<T>;
  onMessage(listener: (payload: unknown) => void): () => void;
  close(): Promise<boolean>;
  readonly env: { info(): Promise<QingyeEnvInfo> };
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
    /** 清掉插件自己的 Cookie；给 url 时只清会发往该地址的（地址须在白名单内）。 */
    clearCookies(url?: string): Promise<boolean>;
  };
  readonly reader: {
    getBookContext(): Promise<QingyeBookContext | null>;
    /** 见后台版 `reader.invalidateContent`。 */
    invalidateContent(options?: { chapterIndex?: number } | number): Promise<boolean>;
    getAnnotations(chapterIndex?: number): Promise<QingyeAnnotationItem[]>;
    addAnnotation(spec: QingyeAddAnnotationSpec): Promise<boolean>;
    deleteAnnotation(id: string): Promise<boolean>;
    getBookmarks(): Promise<QingyeBookmarkItem[]>;
    addBookmark(spec: QingyeAddBookmarkSpec): Promise<boolean>;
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
     */
    openBook(itemId: string): Promise<boolean>;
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
      setTimer(minutes: number): Promise<QingyeAudioPlayerState>;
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
    pickFile(spec?: QingyePickFileSpec): Promise<QingyePickedFile | null>;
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

export interface ContentProcessorHandlerRequest {
  text: string;
  content: string;
  chapterIndex: number;
  bookName: string;
  author: string;
  bookUrl: string;
}

export type ContentProcessorHandlerResponse =
  | string
  | { content?: string; text?: string };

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
}

export interface TtsSynthesizeHandlerRequest {
  text: string;
  voiceId: string;
  speed: number;
}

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

export interface ReaderEventHandlerRequest {
  event: 'bookOpen' | 'chapterChange' | 'bookClose';
  bookUrl: string;
  bookName: string;
  author: string;
  chapterIndex: number;
  chapterTitle: string;
  timestamp: number;
}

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
  | 'annotations.read'
  | 'annotations.write'
  | 'tts'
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
  }>;
  actions?: Array<{ id: string; label: string; handler: string }>;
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
