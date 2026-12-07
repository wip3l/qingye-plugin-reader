import { PluginManifest } from '../spec/PluginManifest';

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
}

export interface PluginHttpResponse {
  status: number;
  headers: Record<string, string>;
  text: string;
  bytes?: Uint8Array;
  finalUrl: string;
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

export interface PluginBookContext {
  bookUrl: string;
  name: string;
  author: string;
  origin: string;
  chapterIndex: number;
  chapterTitle: string;
}

export interface PluginAnnotationItem {
  id: string;
  chapterIndex: number;
  chapterTitle: string;
  selectedText: string;
  noteText: string;
  color: string;
  createdAt: number;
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
}

export interface PluginVerifyWebSpec {
  url: string;
  title?: string;
  waitForSelector?: string;
  callbackUrlPrefix?: string;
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

/** source.read 交给插件的书源条目：只有展示字段，书源地址换成按插件生成的不透明 id。 */
export interface PluginSourceInfo {
  id: string;
  name: string;
  group: string;
  /** novel | comic | audio | video | file */
  mediaType: string;
  canSearch: boolean;
  canExplore: boolean;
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
}

export interface PluginSourceItemPage {
  items: PluginSourceItem[];
  /** 书源给出的提示（需要变量、需要验证、加载失败等），没有时为空串。 */
  notice: string;
  /** search 是否在时限内跑完全部书源。 */
  finished: boolean;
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
  | 'AccountSecurity';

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

export interface PluginShareSpec {
  title?: string;
  text?: string;
  fileName?: string;
  sourceAbsPath?: string;
  utd?: string;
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

export interface PluginAudioTrackResolved {
  id: string;
  title: string;
  artist: string;
  album: string;
  description: string;
  durationMs: number;
  source: PluginResolvedAudioSource;
  cover?: PluginAudioCoverSpec;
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
  timerMinutes: number;
  timerRemainingSeconds: number;
  error: string;
}

export interface PluginEngineHostPort {
  pluginsRootDir(): string;
  tempRootDir(): string;
  platformName(): 'harmonyos' | 'node';
  isDarkMode(): boolean;
  /** 本机是否已确认《在线内容扩展使用须知》，用于放行 requiresWebParseGate(manifest) 的已启用插件。 */
  isWebParseEnabled(): boolean;

  // File & archive operations for installer and sandboxed plugin fs
  readFileBytes(absPath: string): Promise<Uint8Array>;
  readFileText(absPath: string): Promise<string>;
  writeFileBytes(absPath: string, data: Uint8Array): Promise<void>;
  writeFileText(absPath: string, text: string): Promise<void>;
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

  // Host capabilities exposed to plugins
  httpRequest(pluginId: string, req: PluginHttpRequest): Promise<PluginHttpResponse>;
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
  getBookAnnotations(chapterIndex: number): Promise<PluginAnnotationItem[]>;
  addBookAnnotation(spec: Record<string, Object | null>): Promise<boolean>;
  deleteBookAnnotation?(id: string): Promise<boolean>;
  getBookBookmarks?(): Promise<PluginBookmarkItem[]>;
  addBookBookmark?(spec: Record<string, Object | null>): Promise<boolean>;
  showToast(pluginName: string, message: string): void;
  openPluginPanel(spec: PluginPanelOpenSpec): Promise<void>;
  postMessageToOpenPanel(pluginId: string, data: Object | null): void;
  emitSearchBatch(pluginId: string, items: Record<string, Object | null>[]): void;
  registerSearchEmitSink?(pluginId: string, fn: (pluginId: string, items: Record<string, Object | null>[]) => void): () => void;
  openVerifyWeb(pluginId: string, spec: PluginVerifyWebSpec): Promise<string>;

  // Shadow book source lifecycle sync for contentSource plugins
  syncShadowBookSource(manifest: PluginManifest, enabled: boolean): Promise<void>;
  removeShadowBookSource(pluginId: string): Promise<void>;

  // Online reading & book source manager bridge hooks (optional for test mocks)
  getSourceSummary?(): Promise<PluginSourceSummary>;
  openSourceRoute?(target: PluginSourceRouteTarget): Promise<boolean>;
  /** 用关键词打开宿主全网搜索（关键词已由 normalizePluginSearchKeyword 清洗）。 */
  openGlobalSearch?(keyword: string): Promise<boolean>;
  // source.read：插件借用户已启用的书源搜索、浏览发现；参数已由能力守卫校验
  listPluginSources?(pluginId: string): Promise<PluginSourceInfo[]>;
  getPluginSourceExploreMenus?(pluginId: string, sourceId: string): Promise<PluginSourceExploreMenu[]>;
  getPluginSourceExploreFilters?(pluginId: string, sourceId: string): Promise<PluginSourceExploreFilter[]>;
  setPluginSourceExploreFilter?(pluginId: string, sourceId: string, title: string,
    option: string): Promise<PluginSourceExploreFilter[]>;
  explorePluginSource?(pluginId: string, sourceId: string, menuId: string, page: number): Promise<PluginSourceItemPage>;
  searchPluginSources?(pluginId: string, request: PluginSourceSearchRequest): Promise<PluginSourceItemPage>;
  openPluginSourceBook?(pluginId: string, itemId: string): Promise<boolean>;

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
  saveExportFile?(pluginId: string, spec: PluginSaveFileSpec, bytes?: Uint8Array): Promise<boolean>;
  shareContent?(pluginId: string, spec: PluginShareSpec, bytes?: Uint8Array): Promise<boolean>;
  copyToClipboard?(text: string): Promise<boolean>;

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
  audioPlayerSetTimer?(pluginId: string, minutes: number): Promise<PluginAudioPlayerState>;
  audioPlayerGetState?(pluginId: string): Promise<PluginAudioPlayerState>;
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
