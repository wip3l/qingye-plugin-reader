export type PluginRuntimeKind = 'js' | 'python' | 'html' | 'declarative';

export type PluginPermission =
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

export const KNOWN_PLUGIN_PERMISSIONS: ReadonlySet<string> = new Set<string>([
  'storage',
  'secrets',
  'network',
  'network.lan',
  'reader.selection',
  'reader.content',
  'bookshelf.read',
  'bookshelf.list',
  'bookshelf.stats',
  'annotations.read',
  'annotations.list',
  'annotations.write',
  'reader.style',
  'tts',
  'speech',
  'audio.ambient',
  'audio.playback',
  'video.playback',
  'book.import',
  'file.import',
  'file.export',
  'clipboard.write',
  'clipboard.read',
  'ui.openUrl',
  'ui.tabs',
  'webview.verify',
  'source.read',
  'source.manage',
  'plugin.manage',
  'sync.manage',
  'account.manage',
  'mimo.manage',
  'cast.manage',
  'ai.superres.manage',
  'ai.color.manage',
  'ai.translate.manage',
  'ai.subtitle.manage',
  'ai.eyeturn.manage'
]);

export type PluginSettingType =
  | 'text'
  | 'secret'
  | 'boolean'
  | 'number'
  | 'slider'
  | 'select'
  | 'multiselect'
  | 'sortable'
  | 'textarea';

export type PluginSettingValue = string | number | boolean | string[];

export interface PluginSettingOption {
  label: string;
  value: string;
}

export interface PluginSettingField {
  key: string;
  label: string;
  type: PluginSettingType;
  description?: string;
  default?: PluginSettingValue;
  options?: PluginSettingOption[];
  min?: number;
  max?: number;
  step?: number;
  unit?: string;
  /** 仅 sortable 类型使用；默认 true（允许在排序列表中隐藏/启用项），false 时仅排序不可隐藏。 */
  toggleable?: boolean;
  placeholder?: string;
  /** 小组名；连着的几项写同一个名字，标题只在组首显示一次。 */
  group?: string;
  dependsOn?: PluginSettingDependency;
}

/** 另一项满足条件时才显示这一项；藏起来的项保留原值。 */
export interface PluginSettingDependency {
  key: string;
  /** 空数组：那一项是开关，开着才显示；否则：单选取到其中一个，或多选、排序里含有其中一个。 */
  values: string[];
}

/** 设置页当前要画的一行；title 不为空时先画小组标题。 */
export interface PluginSettingRow {
  field: PluginSettingField;
  title: string;
}

export interface PluginSettingAction {
  id: string;
  label: string;
  handler: string;
  description?: string;
  /** 不好撤销的操作：文字用警示色，执行前要读者确认。 */
  danger?: boolean;
  /** 执行前的确认说明；没写 danger 也会确认。 */
  confirm?: string;
}

export interface PluginLanguagePair {
  from: string;
  to: string;
  label?: string;
}

export interface PluginTranslationContribution {
  id: string;
  name: string;
  languagePairs: PluginLanguagePair[];
  handler: string;
}

export interface PluginReaderActionContribution {
  id: string;
  title: string;
  placement: 'selection' | 'menu';
  bookTypes?: ('text' | 'epub' | 'comic' | 'pdf')[];
  handler?: string;
  panel?: string;
  /** 打开菜单时调用，返回这一项当下的标题、副标题、是否显示与是否可点；只用于 placement: menu。 */
  stateHandler?: string;
}

export interface PluginContentProcessorContribution {
  id: string;
  title: string;
  order?: number;
  handler: string;
}

export interface PluginInteractionContribution {
  id: string;
  title: string;
  fetchHandler: string;
  panelHandler?: string;
  panel?: string;
  /** custom 时可用 capsule: false 去掉弹层右上角的关闭按钮，由面板自己画。 */
  navigationStyle?: PluginPanelNavigationStyle;
  capsule?: boolean;
  /** panelHandler 可以返回 { sheet }，由宿主用原生界面显示评论；没返回时照常打开 panel。 */
  nativeDetails?: boolean;
}

export interface PluginTtsVoiceSpec {
  id: string;
  name: string;
  lang: string;
  outputFormat?: 'pcm16le' | 'mp3' | 'wav';
  sampleRate?: number;
  concurrentRate?: string;
  gender?: 'male' | 'female';
  description?: string;
  /** 音色管理里显示在说明前面的分组名。 */
  group?: string;
  /** 暂时不能用：列表里置灰、不可选，但选过它的地方不会被改掉。 */
  disabled?: boolean;
}

export interface PluginTtsContribution {
  id: string;
  name: string;
  /** 写死的音色；声明了 voicesHandler 时可以为空。 */
  voices: PluginTtsVoiceSpec[];
  /** 运行时列音色的函数；它给出的列表替换 voices。 */
  voicesHandler?: string;
  outputFormat: 'pcm16le' | 'mp3' | 'wav';
  sampleRate?: number;
  concurrentRate?: string;
  handler: string;
  /** 合成一段的时限，不写用 PLUGIN_TTS_WALL_TIMEOUT_MS / PLUGIN_TTS_CPU_TIMEOUT_MS。 */
  wallTimeoutMs?: number;
  cpuTimeoutMs?: number;
}

export const PLUGIN_TTS_WALL_TIMEOUT_MS: number = 45000;
export const PLUGIN_TTS_CPU_TIMEOUT_MS: number = 6000;
const PLUGIN_TTS_MAX_WALL_TIMEOUT_MS: number = 180000;
const PLUGIN_TTS_MAX_CPU_TIMEOUT_MS: number = 30000;
/** 一个插件最多列这么多个音色，多的不要。 */
export const PLUGIN_TTS_MAX_VOICES: number = 500;

export interface PluginFormatImporterContribution {
  id: string;
  name: string;
  extensions: string[];
  bookType: 'text' | 'epub' | 'comic';
  handler: string;
}

export interface PluginCatalogConnectorContribution {
  id: string;
  name: string;
  description?: string;
  browseHandler: string;
  searchHandler?: string;
  downloadHandler: string;
}

export interface PluginContentSourceHandlers {
  search: string;
  exploreMenus?: string;
  explore?: string;
  detail: string;
  toc: string;
  content: string;
  decodeImage?: string;
  decodeCover?: string;
  /** 播放事件（仅 mediaType: audio）。 */
  playback?: string;
}

export interface PluginContentSourceContribution {
  /** 子内容源标识；单插件声明多形态 contentSources 时用于生成影子书源 URL `plugin://<pluginId>/<id>`。 */
  id?: string;
  name: string;
  group?: string;
  mediaType: 'text' | 'comic' | 'audio' | 'video';
  hasExplore?: boolean;
  handlers: PluginContentSourceHandlers;
}

export interface ParsedPluginShadowUrl {
  pluginId: string;
  sourceId: string;
}

export interface PluginShadowSourceEntry {
  sourceId: string;
  shadowUrl: string;
  contribution: PluginContentSourceContribution;
}

export interface PluginToolContribution {
  id: string;
  title: string;
  description?: string;
  panel: string;
  handler?: string;
}

export type PluginHomeTabPresentation = 'sheet' | 'page';
export type PluginHomeTabSlot = 'bottomBar' | 'toolsOnly';

/**
 * 顶部导航栏归属：
 * - default：宿主绘制标题栏（标题 / 返回 / 胶囊），插件面板不应再画自己的顶栏；
 * - custom：宿主不画标题栏，只在右上角悬浮胶囊，插件自绘顶栏并用 --qy-safe-top / --qy-capsule-inset 避让。
 */
export type PluginPanelNavigationStyle = 'default' | 'custom';

/**
 * 面板的状态栏样式（仅 navigationStyle: custom 时生效）：
 * - auto：跟随应用深浅色；
 * - light：浅色状态栏图标，适合深色背景；
 * - dark：深色状态栏图标，适合浅色背景；
 * - hidden：隐藏状态栏，面板完全沉浸。
 */
export type PluginPanelStatusBarStyle = 'auto' | 'light' | 'dark' | 'hidden';

/**
 * 面板容器底色：
 * - opaque（默认）：面板铺页面底色（--qy-page-bg）；
 * - transparent：面板与 html/body 透明，首页页签与全屏页下面垫一层与书架相同的主题背景图，
 *   半屏 Sheet 透出 Sheet 自身的材质底。主题没有背景图时看到的仍是页面底色。
 */
export type PluginPanelBackgroundStyle = 'opaque' | 'transparent';

export interface PluginHomeTabContribution {
  id: string;
  title: string;
  panelTitle?: string;
  description?: string;
  icon?: string;
  panel: string;
  handler?: string;
  presentation?: PluginHomeTabPresentation;
  navigationStyle?: PluginPanelNavigationStyle;
  /** 是否显示宿主右上角胶囊（更多 / 关闭），默认 true；仅 custom 时可关，半屏 sheet 始终保留关闭按钮。 */
  capsule?: boolean;
  /** 状态栏样式，默认 auto；仅 custom 时生效。 */
  statusBar?: PluginPanelStatusBarStyle;
  /** 面板底色，默认 opaque；transparent 时透出宿主主题背景图。 */
  backgroundStyle?: PluginPanelBackgroundStyle;
  /** bottomBar（默认）可进入底栏候选与轻应用；toolsOnly 仅进轻应用/工具入口，不参与底栏。 */
  slot?: PluginHomeTabSlot;
}

export interface ParsedPluginHomeTabId {
  pluginId: string;
  tabId: string;
}

export interface PluginSourceManagerContribution {
  id: string;
  title: string;
  enableExplore?: boolean;
  enableLegacyBackupImport?: boolean;
  preprocessImportHandler?: string;
  panel?: string;
}

export interface PluginSyncManagerContribution {
  id: string;
  title: string;
  enableFileSync?: boolean;
  panel?: string;
}

export interface PluginAccountManagerContribution {
  id: string;
  title: string;
  panel?: string;
}

export interface PluginMimoManagerContribution {
  id: string;
  title: string;
  panel?: string;
}

export interface PluginCastManagerContribution {
  id: string;
  title: string;
  panel?: string;
}

export interface PluginAiSuperResManagerContribution {
  id: string;
  title: string;
  panel?: string;
}

export interface PluginAiColorManagerContribution {
  id: string;
  title: string;
  panel?: string;
}

export interface PluginAiTranslateManagerContribution {
  id: string;
  title: string;
  panel?: string;
}

export interface PluginAiSubtitleManagerContribution {
  id: string;
  title: string;
  panel?: string;
}

export interface PluginEyeTurnManagerContribution {
  id: string;
  title: string;
  panel?: string;
}

export interface PluginTicketStyleFontSpec {
  family: string;
  src: string;
}

export interface PluginTicketStyleContribution {
  id: string;
  name: string;
  template: string;
  backTemplate?: string;
  aspectRatio?: number;
  coverWidth?: number;
  fonts?: PluginTicketStyleFontSpec[];
}

export interface PluginExporterContribution {
  id: string;
  name: string;
  extensions: string[];
  includeAnnotations?: boolean;
  handler: string;
}

/** annotationClick 只发给画了这条划线的插件，返回 true 表示已处理，宿主不再弹划线菜单。 */
export type PluginReaderEventName = 'bookOpen' | 'chapterChange' | 'bookClose' | 'annotationClick' |
  'ttsStart' | 'ttsPause' | 'ttsResume' | 'ttsChapterChange' | 'ttsStop' | 'shelfAdd' | 'shelfRemove' |
  'progressSave' | 'bookSourceChange' | 'annotationChange' | 'bookFinished';

const READER_EVENT_NAMES: PluginReaderEventName[] = ['bookOpen', 'chapterChange', 'bookClose', 'annotationClick',
  'ttsStart', 'ttsPause', 'ttsResume', 'ttsChapterChange', 'ttsStop', 'shelfAdd', 'shelfRemove',
  'progressSave', 'bookSourceChange', 'annotationChange', 'bookFinished'];

export interface PluginReaderEventsContribution {
  events: PluginReaderEventName[];
  handler: string;
}

export interface PluginSubtitleContribution {
  id: string;
  name: string;
  langs: string[];
  fetchHandler: string;
}

/** 书籍详情页的信息卡：读者点开才调 handler，返回的数据由宿主用原生界面画。 */
export interface PluginBookCardContribution {
  id: string;
  title: string;
  handler: string;
}

export interface PluginVideoRefreshContribution {
  handler: string;
}

export interface PluginBackupPolicy {
  includeKv?: boolean;
  kvKeys?: string[];
}

export interface ParsedPluginTicketStyleId {
  pluginId: string;
  styleId: string;
}

export interface PluginContributes {
  translation?: PluginTranslationContribution;
  readerActions?: PluginReaderActionContribution[];
  contentProcessor?: PluginContentProcessorContribution;
  interaction?: PluginInteractionContribution;
  tts?: PluginTtsContribution;
  formatImporters?: PluginFormatImporterContribution[];
  catalogConnectors?: PluginCatalogConnectorContribution[];
  contentSource?: PluginContentSourceContribution;
  contentSources?: PluginContentSourceContribution[];
  sourceManager?: PluginSourceManagerContribution;
  syncManager?: PluginSyncManagerContribution;
  accountManager?: PluginAccountManagerContribution;
  mimoManager?: PluginMimoManagerContribution;
  castManager?: PluginCastManagerContribution;
  aiSuperResManager?: PluginAiSuperResManagerContribution;
  aiColorManager?: PluginAiColorManagerContribution;
  aiTranslateManager?: PluginAiTranslateManagerContribution;
  aiSubtitleManager?: PluginAiSubtitleManagerContribution;
  eyeTurnManager?: PluginEyeTurnManagerContribution;
  tools?: PluginToolContribution[];
  homeTabs?: PluginHomeTabContribution[];
  /**
   * 插件管理里点卡片打开什么：`settings`（插件配置页）、`tool:<id>`、`homeTab:<id>`。
   * 不写时依次取第一个工具面板、第一个底栏面板、票夹，都没有则进配置页。
   */
  primaryAction?: string;
  ticketStyles?: PluginTicketStyleContribution[];
  exporters?: PluginExporterContribution[];
  readerEvents?: PluginReaderEventsContribution;
  subtitle?: PluginSubtitleContribution;
  videoRefresh?: PluginVideoRefreshContribution;
  bookCards?: PluginBookCardContribution[];
}

export interface PluginAssetHash {
  path: string;
  sha256?: string;
  size?: number;
}

export interface PluginManifest {
  format: 'qyplugin';
  formatVersion: 1;
  id: string;
  name: string;
  version: string;
  author: string;
  description: string;
  icon: string;
  runtime: PluginRuntimeKind;
  main: string;
  minAppVersion: string;
  permissions: PluginPermission[];
  domains: string[];
  settings: PluginSettingField[];
  actions: PluginSettingAction[];
  /** 设置页的状态行与动作状态由它给，见 docs/plugin-development.md 3.3。 */
  settingsStatusHandler?: string;
  contributes: PluginContributes;
  assets: PluginAssetHash[];
  backup?: PluginBackupPolicy;
}

/** 每项权限给用户看的说明，安装预览逐条展示。 */
export const PLUGIN_PERMISSION_LABELS: ReadonlyMap<PluginPermission, string> = new Map<PluginPermission, string>([
  ['storage', '在插件私有空间保存数据'],
  ['secrets', '在系统密钥库保存账号、令牌等凭据'],
  ['network', '联网访问声明的域名'],
  ['network.lan', '访问局域网与本机地址'],
  ['reader.selection', '读取你在正文中选中的文字'],
  ['reader.content', '读取并改写正在阅读的章节正文'],
  ['bookshelf.read', '读取当前书籍的书名、作者、书籍地址与章节名'],
  ['bookshelf.list', '读取书架上书籍的书名、作者、目录、阅读进度与时长，并替你打开其中一本（不含私密书籍）'],
  ['bookshelf.stats', '读取你的阅读统计：每天、每个时段、每本书读了多久，每次从几点读到几点（不含私密书籍）'],
  ['annotations.read', '读取当前书籍的划线与笔记'],
  ['annotations.list', '读取你在所有书里的划线、笔记与摘录（不含私密书籍）'],
  ['annotations.write', '在当前书籍中创建划线或笔记'],
  ['reader.style', '按它给的规则改变部分正文的字体、字重、字号、颜色和缩进（不改文字，也不动你自己的正则字体规则）'],
  ['tts', '提供朗读音色，接收待朗读的正文'],
  ['speech', '用你的朗读音色念出插件给的一小段文字（选了在线音色时，文字会发给那个音色的服务）'],
  ['audio.ambient', '在后台播放白噪音或氛围音，可与听书/朗读叠加混音'],
  ['audio.playback', '在后台播放播客或音频队列，并接入系统锁屏播控与悬浮条'],
  ['video.playback', '调用宿主视频播放器全屏播放视频流或本地视频文件'],
  ['book.import', '导入书籍到书架'],
  ['file.import', '读取你在系统文件选择器中亲自选择的文件'],
  ['file.export', '通过系统保存面板或系统分享导出文件'],
  ['clipboard.write', '将文本复制到系统剪贴板'],
  ['clipboard.read', '经你点击确认后读取一次系统剪贴板中的纯文本'],
  ['ui.openUrl', '经你确认后在系统浏览器中打开外部网页链接'],
  ['ui.tabs', '查看首页底栏已挂载项目状态，并打开底栏自定义设置页（无权直接修改底栏）'],
  ['webview.verify', '打开网页验证窗口处理站点人机验证'],
  ['source.read', '查看已启用书源的名称与分组，并用这些书源搜索、浏览发现内容、切换发现平台与筛选（拿不到书源规则、账号与 Cookie）'],
  ['source.manage', '启用书源管理与在线阅读，读取书源与在线书籍统计'],
  ['plugin.manage', '查看已安装插件列表，并拉起插件安装与设置页面（每次安装仍需你亲自确认）'],
  ['sync.manage', '启用官方云同步管理，读取同步状态、触发同步与打开同步管理页面'],
  ['account.manage', '启用账号登录与账号中心，读取登录状态与打开账号管理页面'],
  ['mimo.manage', '启用 MiMo 朗读扩展，读取配置摘要、切换开关与打开 MiMo 朗读设置页面'],
  ['cast.manage', '启用多角色朗读扩展，读取配置摘要、切换开关与打开多角色朗读设置页面'],
  ['ai.superres.manage', '启用 AI 超分扩展（漫画、PDF 与票根封面超分），读取状态摘要与打开对应设置页面'],
  ['ai.color.manage', '启用 AI 着色扩展（黑白漫画本地着色与模型管理），读取状态摘要与打开对应设置页面'],
  ['ai.translate.manage', '启用 AI 翻译扩展（漫画文字识别与对白转换），读取状态摘要与打开对应设置页面'],
  ['ai.subtitle.manage', '启用 AI 字幕扩展（有声书本地语音识别与字幕页签），读取模型状态与打开对应设置页面'],
  ['ai.eyeturn.manage', '启用眼动翻页扩展（前置摄像头视线识别与校准），读取状态摘要与打开对应设置页面']
]);

interface ContributionPermissionRule {
  label: string;
  permission: PluginPermission;
  applies: (c: PluginContributes) => boolean;
}

/** 扩展点拿到的数据或能力由这张表约束：声明了扩展点就必须声明对应权限，安装时一并展示给用户。 */
const CONTRIBUTION_PERMISSION_RULES: ContributionPermissionRule[] = [
  {
    label: 'readerActions（placement=selection）',
    permission: 'reader.selection',
    applies: (c) => (c.readerActions || []).some((a) => a.placement === 'selection')
  },
  { label: 'contentProcessor', permission: 'reader.content', applies: (c) => c.contentProcessor !== undefined },
  { label: 'interaction', permission: 'reader.content', applies: (c) => c.interaction !== undefined },
  { label: 'tts', permission: 'tts', applies: (c) => c.tts !== undefined },
  {
    label: 'formatImporters',
    permission: 'book.import',
    applies: (c) => (c.formatImporters || []).length > 0
  },
  {
    label: 'catalogConnectors',
    permission: 'book.import',
    applies: (c) => (c.catalogConnectors || []).length > 0
  },
  {
    label: 'exporters',
    permission: 'file.export',
    applies: (c) => (c.exporters || []).length > 0
  },
  {
    label: 'readerEvents',
    permission: 'bookshelf.read',
    applies: (c) => c.readerEvents !== undefined
  },
  { label: 'sourceManager', permission: 'source.manage', applies: (c) => c.sourceManager !== undefined },
  { label: 'syncManager', permission: 'sync.manage', applies: (c) => c.syncManager !== undefined },
  { label: 'accountManager', permission: 'account.manage', applies: (c) => c.accountManager !== undefined },
  { label: 'mimoManager', permission: 'mimo.manage', applies: (c) => c.mimoManager !== undefined },
  { label: 'castManager', permission: 'cast.manage', applies: (c) => c.castManager !== undefined },
  { label: 'aiSuperResManager', permission: 'ai.superres.manage', applies: (c) => c.aiSuperResManager !== undefined },
  { label: 'aiColorManager', permission: 'ai.color.manage', applies: (c) => c.aiColorManager !== undefined },
  { label: 'aiTranslateManager', permission: 'ai.translate.manage', applies: (c) => c.aiTranslateManager !== undefined },
  { label: 'aiSubtitleManager', permission: 'ai.subtitle.manage', applies: (c) => c.aiSubtitleManager !== undefined },
  { label: 'eyeTurnManager', permission: 'ai.eyeturn.manage', applies: (c) => c.eyeTurnManager !== undefined },
  { label: 'videoRefresh', permission: 'video.playback', applies: (c) => c.videoRefresh !== undefined },
  { label: 'bookCards', permission: 'bookshelf.read', applies: (c) => (c.bookCards || []).length > 0 }
];

export function missingContributionPermissions(
  contributes: PluginContributes,
  permissions: PluginPermission[]
): string[] {
  const out: string[] = [];
  for (const rule of CONTRIBUTION_PERMISSION_RULES) {
    if (rule.applies(contributes) && !permissions.includes(rule.permission)) {
      out.push(`${rule.label} 需要 "${rule.permission}"`);
    }
  }
  return out;
}

export interface PluginReaderContextInput {
  bookUrl: string;
  bookName: string;
  author: string;
  chapterTitle: string;
  selectedText?: string;
}

/**
 * 按插件权限裁剪交给扩展点的阅读上下文：书籍身份与章节名要 bookshelf.read，选中文字要 reader.selection。
 * 没有权限的字段给空字符串，插件代码不用判断字段是否存在。
 */
export function pluginReaderContextFields(
  manifest: PluginManifest,
  input: PluginReaderContextInput
): Record<string, string> {
  const canReadBook = manifest.permissions.includes('bookshelf.read');
  const out: Record<string, string> = {
    bookUrl: canReadBook ? input.bookUrl : '',
    bookName: canReadBook ? input.bookName : '',
    author: canReadBook ? input.author : '',
    chapterTitle: canReadBook ? input.chapterTitle : ''
  };
  if (input.selectedText !== undefined) {
    out['selectedText'] = manifest.permissions.includes('reader.selection') ? input.selectedText : '';
  }
  return out;
}

export const QYPLUGIN_EXTENSION: string = '.qyplugin';
export const QYPLUGIN_UTD: string = 'io.qingye.modular.qyplugin';

/** 每个插件在书籍详情页最多几张信息卡。 */
const MAX_BOOK_CARDS: number = 3;
const ID_RE: RegExp = /^[a-z0-9][a-z0-9._-]{2,63}$/;
const VERSION_RE: RegExp = /^\d+\.\d+(?:\.\d+)?(?:-[0-9A-Za-z.-]+)?$/;
const DOMAIN_RE: RegExp = /^(?:\*|\*\.[a-z0-9-]+(?:\.[a-z0-9-]+)+|[a-z0-9-]+(?:\.[a-z0-9-]+)+|(?:localhost|\d{1,3}(?:\.\d{1,3}){3})(?::\d{1,5})?)$/i;

function isRecord(val: unknown): val is Record<string, unknown> {
  return typeof val === 'object' && val !== null && !Array.isArray(val);
}

function asTrimmedString(val: unknown, maxLen: number = 256): string {
  if (typeof val !== 'string') return '';
  const trimmed = val.trim();
  return trimmed.length > maxLen ? trimmed.slice(0, maxLen) : trimmed;
}

export function normalizeSafePluginRelPath(raw: string): string {
  const trimmed = raw.trim().replace(/\\/g, '/');
  if (!trimmed || trimmed.startsWith('/') || trimmed.includes(':') || trimmed.includes('\0')) {
    throw new Error(`非法的插件包内路径: ${raw}`);
  }
  const out: string[] = [];
  for (const part of trimmed.split('/')) {
    if (!part || part === '.') continue;
    if (part === '..') throw new Error(`插件路径禁止包含上级目录跳转: ${raw}`);
    out.push(part);
  }
  if (out.length === 0) throw new Error(`插件路径为空: ${raw}`);
  return out.join('/');
}

export function validatePluginManifest(input: unknown): PluginManifest {
  if (!isRecord(input)) {
    throw new Error('manifest.json 必须是 JSON 对象');
  }
  if (input['format'] !== 'qyplugin') {
    throw new Error('manifest.json 的 format 必须为 "qyplugin"');
  }
  const formatVersion = Number(input['formatVersion'] ?? 1);
  if (formatVersion !== 1) {
    throw new Error(`当前应用不支持 formatVersion=${formatVersion}，请升级应用`);
  }

  const id = asTrimmedString(input['id'], 64);
  if (!ID_RE.test(id)) {
    throw new Error('插件 id 必须由 3-64 位小写字母、数字、点、连字符或下划线组成');
  }
  const name = asTrimmedString(input['name'], 40);
  if (!name) {
    throw new Error('插件 name 不能为空');
  }
  const version = asTrimmedString(input['version'], 32);
  if (!VERSION_RE.test(version)) {
    throw new Error(`插件版本号格式无效: ${version}`);
  }
  const runtimeRaw = asTrimmedString(input['runtime'], 16);
  if (runtimeRaw !== 'js' && runtimeRaw !== 'python' && runtimeRaw !== 'html' && runtimeRaw !== 'declarative') {
    throw new Error(`不支持的插件 runtime: ${runtimeRaw}（仅支持 js / python / html / declarative）`);
  }
  const runtime: PluginRuntimeKind = runtimeRaw;

  const mainRaw = asTrimmedString(input['main'], 128);
  const main = mainRaw ? normalizeSafePluginRelPath(mainRaw) : '';
  if ((runtime === 'js' || runtime === 'python') && !main) {
    throw new Error(`runtime="${runtime}" 的插件必须指定入口文件 main`);
  }

  const iconRaw = asTrimmedString(input['icon'], 128);
  const icon = iconRaw ? normalizeSafePluginRelPath(iconRaw) : '';

  const permissions: PluginPermission[] = [];
  const rawPerms = Array.isArray(input['permissions']) ? input['permissions'] : [];
  for (const item of rawPerms) {
    const p = asTrimmedString(item, 32);
    if (!KNOWN_PLUGIN_PERMISSIONS.has(p)) {
      throw new Error(`未知的插件权限声明: ${p}`);
    }
    if (!permissions.includes(p as PluginPermission)) {
      permissions.push(p as PluginPermission);
    }
  }

  const domains: string[] = [];
  const rawDomains = Array.isArray(input['domains']) ? input['domains'] : [];
  for (const d of rawDomains) {
    const dom = asTrimmedString(d, 128).toLowerCase();
    if (!dom || !DOMAIN_RE.test(dom)) {
      throw new Error(`非法的域名白名单项: ${String(d)}`);
    }
    if (!domains.includes(dom)) domains.push(dom);
  }
  if (permissions.includes('network') && domains.length === 0) {
    throw new Error('声明 network 权限时必须在 domains 中明确列出允许访问的域名（或 "*"）');
  }

  const settings = parseSettings(input['settings']);
  const actions = parseActions(input['actions'], runtime);
  const settingsStatusHandler = asTrimmedString(input['settingsStatusHandler'], 64) || undefined;
  if (settingsStatusHandler && (runtime === 'html' || runtime === 'declarative')) {
    throw new Error(`runtime="${runtime}" 插件不支持 settingsStatusHandler`);
  }
  const contributes = parseContributes(input['contributes'], runtime);
  const missing = missingContributionPermissions(contributes, permissions);
  if (missing.length > 0) {
    throw new Error(`扩展点需要声明对应权限：${missing.join('；')}`);
  }
  const assets = parseAssets(input['assets']);
  const backup = parseBackupPolicy(input['backup']);

  return {
    format: 'qyplugin',
    formatVersion: 1,
    id,
    name,
    version,
    author: asTrimmedString(input['author'], 40),
    description: asTrimmedString(input['description'], 200),
    icon,
    runtime,
    main,
    minAppVersion: asTrimmedString(input['minAppVersion'], 32),
    permissions,
    domains,
    settings,
    actions,
    settingsStatusHandler,
    contributes,
    assets,
    backup
  };
}

function parseBackupPolicy(raw: unknown): PluginBackupPolicy | undefined {
  if (!isRecord(raw)) return undefined;
  const policy: PluginBackupPolicy = {};
  if (typeof raw['includeKv'] === 'boolean') {
    policy.includeKv = raw['includeKv'];
  }
  if (Array.isArray(raw['kvKeys'])) {
    const keys: string[] = [];
    for (const k of raw['kvKeys'].slice(0, 64)) {
      const clean = asTrimmedString(k, 80);
      if (clean && !keys.includes(clean)) keys.push(clean);
    }
    if (keys.length > 0) policy.kvKeys = keys;
  }
  return (policy.includeKv !== undefined || policy.kvKeys !== undefined) ? policy : undefined;
}

function parseSettings(raw: unknown): PluginSettingField[] {
  if (!Array.isArray(raw)) return [];
  const out: PluginSettingField[] = [];
  const seen: Set<string> = new Set();
  for (const item of raw) {
    if (!isRecord(item)) continue;
    const key = asTrimmedString(item['key'], 64);
    const label = asTrimmedString(item['label'], 48);
    const type = asTrimmedString(item['type'], 16) as PluginSettingType;
    if (!key || !label || seen.has(key)) continue;
    if (!['text', 'secret', 'boolean', 'number', 'slider', 'select', 'multiselect', 'sortable', 'textarea'].includes(type)) {
      throw new Error(`设置项 ${key} 的类型无效: ${type}`);
    }
    seen.add(key);
    const field: PluginSettingField = {
      key,
      label,
      type,
      description: asTrimmedString(item['description'], 160) || undefined,
      placeholder: asTrimmedString(item['placeholder'], 80) || undefined
    };
    const unit = asTrimmedString(item['unit'], 12);
    if (unit) field.unit = unit;
    const group = asTrimmedString(item['group'], 24);
    if (group) field.group = group;
    const dependsOn = parseSettingDependency(key, item['dependsOn']);
    if (dependsOn) field.dependsOn = dependsOn;
    if (type === 'sortable' && typeof item['toggleable'] === 'boolean') {
      field.toggleable = item['toggleable'];
    }
    if (typeof item['min'] === 'number' && Number.isFinite(item['min'])) field.min = item['min'];
    if (typeof item['max'] === 'number' && Number.isFinite(item['max'])) field.max = item['max'];
    if (typeof item['step'] === 'number' && Number.isFinite(item['step'])) field.step = item['step'];
    if (type === 'slider') {
      const min = field.min !== undefined ? field.min : 0;
      const max = field.max !== undefined ? field.max : 100;
      const step = field.step !== undefined ? field.step : 1;
      if (max <= min) {
        throw new Error(`slider 设置项 ${key} 的 max 必须大于 min`);
      }
      if (step <= 0) {
        throw new Error(`slider 设置项 ${key} 的 step 必须大于 0`);
      }
      field.min = min;
      field.max = max;
      field.step = step;
    }
    if ((type === 'select' || type === 'multiselect' || type === 'sortable') && Array.isArray(item['options'])) {
      const seenOpt: Set<string> = new Set();
      field.options = item['options']
        .filter(isRecord)
        .map((opt) => ({
          label: asTrimmedString(opt['label'] ?? opt['value'], 48),
          value: asTrimmedString(opt['value'], 128)
        }))
        .filter((opt) => {
          if (opt.label.length === 0 || opt.value.length === 0 || seenOpt.has(opt.value)) return false;
          seenOpt.add(opt.value);
          return true;
        });
    }
    if ((type === 'multiselect' || type === 'sortable') && (!field.options || field.options.length === 0)) {
      throw new Error(`${type} 设置项 ${key} 必须提供非空 options`);
    }
    if (type === 'multiselect' || type === 'sortable') {
      if (Array.isArray(item['default'])) {
        const defaults: string[] = [];
        for (const d of item['default']) {
          const val = asTrimmedString(d, 128);
          if (val && !defaults.includes(val)) defaults.push(val);
        }
        field.default = defaults;
      }
    } else if (typeof item['default'] === 'string' || typeof item['default'] === 'number' || typeof item['default'] === 'boolean') {
      field.default = item['default'];
    }
    out.push(field);
  }
  checkSettingDependencies(out);
  return out;
}

function parseSettingDependency(key: string, raw: unknown): PluginSettingDependency | undefined {
  if (raw === undefined || raw === null) return undefined;
  if (typeof raw === 'string' && raw.trim()) return { key: asTrimmedString(raw, 64), values: [] };
  const target = isRecord(raw) ? asTrimmedString(raw['key'], 64) : '';
  if (!isRecord(raw) || !target) {
    throw new Error(`设置项 ${key} 的 dependsOn 必须是另一个设置项的 key，或 { key, values }`);
  }
  if (raw['values'] === undefined) return { key: target, values: [] };
  const values = Array.isArray(raw['values']) ?
    raw['values'].map((v) => asTrimmedString(v, 128)).filter((v) => v.length > 0) : [];
  if (values.length === 0) throw new Error(`设置项 ${key} 的 dependsOn.values 必须是非空的字符串数组`);
  return { key: target, values };
}

/** 依赖的项得存在、类型对得上，而且不能绕成圈，否则那几项谁也显示不出来。 */
function checkSettingDependencies(fields: PluginSettingField[]): void {
  const byKey: Map<string, PluginSettingField> = new Map();
  for (const field of fields) byKey.set(field.key, field);
  for (const field of fields) {
    const need = field.dependsOn;
    if (!need) continue;
    const target = byKey.get(need.key);
    if (!target) throw new Error(`设置项 ${field.key} 的 dependsOn 指向不存在的设置项 ${need.key}`);
    if (need.values.length === 0) {
      if (target.type !== 'boolean') {
        throw new Error(`设置项 ${field.key} 的 dependsOn 没写 values 时，${need.key} 必须是 boolean`);
      }
    } else {
      const options = target.options || [];
      const bad = need.values.find((v) => !options.some((o) => o.value === v));
      if (bad !== undefined) {
        throw new Error(`设置项 ${field.key} 的 dependsOn.values 里的 "${bad}" 不是 ${need.key} 的选项`);
      }
    }
    const seen: Set<string> = new Set([field.key]);
    for (let next: PluginSettingField | undefined = target; next; next = next.dependsOn ? byKey.get(next.dependsOn.key) : undefined) {
      if (seen.has(next.key)) throw new Error(`设置项 ${field.key} 的 dependsOn 绕成了圈`);
      seen.add(next.key);
    }
  }
}

function settingDependencyMet(need: PluginSettingDependency, value: PluginSettingValue | undefined): boolean {
  if (need.values.length === 0) return value === true;
  return Array.isArray(value) ? value.some((v) => need.values.includes(v)) : need.values.includes(String(value ?? ''));
}

/** 按当前填的值，设置页该画哪些项、哪一项前面有小组标题。上一级藏起来时，跟着它的也藏。 */
export function visiblePluginSettings(
  fields: PluginSettingField[],
  values: Record<string, PluginSettingValue>
): PluginSettingRow[] {
  const byKey: Map<string, PluginSettingField> = new Map();
  for (const field of fields) byKey.set(field.key, field);
  const rows: PluginSettingRow[] = [];
  let group = '';
  for (const field of fields) {
    let shown = true;
    let current: PluginSettingField | undefined = field;
    while (shown && current && current.dependsOn) {
      shown = settingDependencyMet(current.dependsOn, values[current.dependsOn.key]);
      current = byKey.get(current.dependsOn.key);
    }
    if (!shown) continue;
    const own = field.group || '';
    rows.push({ field, title: own !== group ? own : '' });
    group = own;
  }
  return rows;
}

function parseActions(raw: unknown, runtime: PluginRuntimeKind): PluginSettingAction[] {
  if (!Array.isArray(raw)) return [];
  if ((runtime === 'html' || runtime === 'declarative') && raw.length > 0) {
    throw new Error(`runtime="${runtime}" 插件不支持后台脚本设置按钮 actions`);
  }
  const out: PluginSettingAction[] = [];
  for (const item of raw) {
    if (!isRecord(item)) continue;
    const id = asTrimmedString(item['id'], 48);
    const label = asTrimmedString(item['label'], 32);
    const handler = asTrimmedString(item['handler'], 64);
    if (id && label && handler) {
      const action: PluginSettingAction = { id, label, handler };
      const description = asTrimmedString(item['description'], 160);
      if (description) action.description = description;
      if (item['danger'] === true) action.danger = true;
      const confirm = asTrimmedString(item['confirm'], 200);
      if (confirm) action.confirm = confirm;
      out.push(action);
    }
  }
  return out;
}

function parseAssets(raw: unknown): PluginAssetHash[] {
  if (!Array.isArray(raw)) return [];
  const out: PluginAssetHash[] = [];
  for (const item of raw) {
    if (!isRecord(item)) continue;
    const rel = asTrimmedString(item['path'], 180);
    if (!rel) continue;
    out.push({
      path: normalizeSafePluginRelPath(rel),
      sha256: asTrimmedString(item['sha256'], 64).toLowerCase() || undefined,
      size: typeof item['size'] === 'number' ? item['size'] : undefined
    });
  }
  return out;
}

function ttsTimeout(raw: unknown, least: number, most: number): number | undefined {
  return typeof raw === 'number' && Number.isFinite(raw) && raw > 0 ?
    Math.min(most, Math.max(least, Math.floor(raw))) : undefined;
}

/** 清单里的 voices 与 voicesHandler 的返回值共用：缺 id 或名称的、id 重复的不要。 */
export function normalizePluginTtsVoices(raw: unknown): PluginTtsVoiceSpec[] {
  const out: PluginTtsVoiceSpec[] = [];
  const seen = new Set<string>();
  for (const v of Array.isArray(raw) ? raw : []) {
    if (out.length >= PLUGIN_TTS_MAX_VOICES) break;
    if (!isRecord(v)) continue;
    // 过长的 id 截断后就不是插件认得的那个了，整条不要。
    const id = typeof v['id'] === 'string' ? v['id'].trim() : '';
    const name = asTrimmedString(v['name'], 100);
    if (!id || id.length > 512 || !name || seen.has(id)) continue;
    seen.add(id);
    const spec: PluginTtsVoiceSpec = { id, name, lang: asTrimmedString(v['lang'], 24) || 'zh-CN' };
    const fmt = asTrimmedString(v['outputFormat'], 16);
    if (fmt === 'pcm16le' || fmt === 'mp3' || fmt === 'wav') spec.outputFormat = fmt;
    if (typeof v['sampleRate'] === 'number' && v['sampleRate'] >= 8000 && v['sampleRate'] <= 96000) {
      spec.sampleRate = v['sampleRate'];
    }
    const rate = asTrimmedString(v['concurrentRate'], 32);
    if (rate) spec.concurrentRate = rate;
    if (v['gender'] === 'male' || v['gender'] === 'female') spec.gender = v['gender'];
    const description = asTrimmedString(v['description'], 120);
    if (description) spec.description = description;
    const group = asTrimmedString(v['group'], 40);
    if (group) spec.group = group;
    if (v['disabled'] === true) spec.disabled = true;
    out.push(spec);
  }
  return out;
}

function parseContributes(raw: unknown, runtime: PluginRuntimeKind): PluginContributes {
  if (!isRecord(raw)) return {};
  const result: PluginContributes = {};

  if (runtime === 'html') {
    const forbidden = [
      'translation', 'contentProcessor', 'interaction',
      'tts', 'formatImporters', 'catalogConnectors', 'contentSource', 'contentSources', 'exporters', 'readerEvents', 'subtitle', 'videoRefresh', 'bookCards'
    ];
    for (const key of forbidden) {
      if (raw[key] !== undefined) {
        throw new Error(`runtime="html" 仅允许挂载面板界面（readerActions / tools / homeTabs / ticketStyles），禁止声明后台管道 "${key}"`);
      }
    }
  } else if (runtime === 'declarative') {
    const forbidden = [
      'translation', 'readerActions', 'contentProcessor', 'interaction',
      'tts', 'formatImporters', 'catalogConnectors', 'contentSource', 'contentSources',
      'sourceManager', 'syncManager', 'accountManager', 'mimoManager', 'castManager',
      'aiSuperResManager', 'aiColorManager', 'aiTranslateManager', 'aiSubtitleManager', 'eyeTurnManager',
      'tools', 'homeTabs', 'exporters', 'readerEvents', 'subtitle', 'videoRefresh', 'bookCards'
    ];
    for (const key of forbidden) {
      if (raw[key] !== undefined) {
        throw new Error(`runtime="declarative" 仅允许声明式扩展点（ticketStyles），禁止声明 "${key}"`);
      }
    }
  }

  if (isRecord(raw['translation'])) {
    const tr = raw['translation'];
    const pairsRaw = Array.isArray(tr['languagePairs']) ? tr['languagePairs'] : [];
    const pairs: PluginLanguagePair[] = pairsRaw.filter(isRecord).map((p) => ({
      from: asTrimmedString(p['from'], 24),
      to: asTrimmedString(p['to'], 24),
      label: asTrimmedString(p['label'], 40) || undefined
    })).filter((p) => p.from.length > 0 && p.to.length > 0);
    const handler = asTrimmedString(tr['handler'], 64);
    if (!handler || pairs.length === 0) {
      throw new Error('contributes.translation 必须提供 handler 与至少一组 languagePairs');
    }
    result.translation = {
      id: asTrimmedString(tr['id'], 48) || 'default',
      name: asTrimmedString(tr['name'], 40) || '插件翻译',
      languagePairs: pairs,
      handler
    };
  }

  if (Array.isArray(raw['readerActions'])) {
    const actions: PluginReaderActionContribution[] = [];
    for (const item of raw['readerActions']) {
      if (!isRecord(item)) continue;
      const id = asTrimmedString(item['id'], 48);
      const title = asTrimmedString(item['title'], 24);
      const placement = asTrimmedString(item['placement'], 16);
      if (!id || !title || (placement !== 'selection' && placement !== 'menu')) {
        throw new Error('contributes.readerActions 每项必须包含 id、title 与合法 placement (selection | menu)');
      }
      const handler = asTrimmedString(item['handler'], 64) || undefined;
      const panelRaw = asTrimmedString(item['panel'], 128);
      const panel = panelRaw ? normalizeSafePluginRelPath(panelRaw) : undefined;
      if (runtime === 'html' && !panel) {
        throw new Error(`runtime="html" 的 readerAction "${id}" 必须指定 panel HTML 路径`);
      }
      if (!handler && !panel) {
        throw new Error(`readerAction "${id}" 至少需要指定 handler 或 panel 之一`);
      }
      const stateHandler = asTrimmedString(item['stateHandler'], 64) || undefined;
      if (stateHandler && (placement !== 'menu' || runtime === 'html')) {
        throw new Error(`readerAction "${id}" 的 stateHandler 只能用在有脚本的插件的 placement: "menu" 上`);
      }
      let bookTypes: ('text' | 'epub' | 'comic' | 'pdf')[] | undefined;
      if (Array.isArray(item['bookTypes'])) {
        bookTypes = item['bookTypes']
          .map((t) => asTrimmedString(t, 12))
          .filter((t): t is 'text' | 'epub' | 'comic' | 'pdf' =>
            t === 'text' || t === 'epub' || t === 'comic' || t === 'pdf');
      }
      actions.push({ id, title, placement, bookTypes, handler, panel, stateHandler });
    }
    if (actions.length > 0) result.readerActions = actions;
  }

  if (isRecord(raw['contentProcessor'])) {
    const cp = raw['contentProcessor'];
    const handler = asTrimmedString(cp['handler'], 64);
    if (!handler) throw new Error('contributes.contentProcessor 必须提供 handler');
    result.contentProcessor = {
      id: asTrimmedString(cp['id'], 48) || 'default',
      title: asTrimmedString(cp['title'], 40) || '正文处理',
      order: typeof cp['order'] === 'number' ? cp['order'] : 100,
      handler
    };
  }

  if (isRecord(raw['interaction'])) {
    const inter = raw['interaction'];
    const fetchHandler = asTrimmedString(inter['fetchHandler'], 64);
    if (!fetchHandler) throw new Error('contributes.interaction 必须提供 fetchHandler');
    const panelRaw = asTrimmedString(inter['panel'], 128);
    const interNav = asTrimmedString(inter['navigationStyle'], 16);
    if (interNav && interNav !== 'default' && interNav !== 'custom') {
      throw new Error(`contributes.interaction 的 navigationStyle "${interNav}" 无效（仅支持 default | custom）`);
    }
    if (inter['capsule'] === false && interNav !== 'custom') {
      throw new Error('contributes.interaction 的 capsule 只在 navigationStyle 为 custom 时可用');
    }
    const panelHandler = asTrimmedString(inter['panelHandler'], 64);
    if (inter['nativeDetails'] === true && !panelHandler) {
      throw new Error('contributes.interaction 的 nativeDetails 需要同时提供 panelHandler');
    }
    result.interaction = {
      id: asTrimmedString(inter['id'], 48) || 'default',
      title: asTrimmedString(inter['title'], 40) || '段落互动',
      fetchHandler,
      panelHandler: panelHandler || undefined,
      panel: panelRaw ? normalizeSafePluginRelPath(panelRaw) : undefined,
      navigationStyle: interNav === 'custom' ? 'custom' : undefined,
      capsule: inter['capsule'] === false ? false : undefined,
      nativeDetails: inter['nativeDetails'] === true ? true : undefined
    };
  }

  if (isRecord(raw['tts'])) {
    const tts = raw['tts'];
    const handler = asTrimmedString(tts['handler'], 64);
    const fmt = asTrimmedString(tts['outputFormat'], 16);
    if (!handler || (fmt !== 'pcm16le' && fmt !== 'mp3' && fmt !== 'wav')) {
      throw new Error('contributes.tts 必须提供 handler 与合法 outputFormat (pcm16le | mp3 | wav)');
    }
    const voices = normalizePluginTtsVoices(tts['voices']);
    const voicesHandler = asTrimmedString(tts['voicesHandler'], 64);
    if (voices.length === 0 && !voicesHandler) {
      throw new Error('contributes.tts 必须声明至少一个音色 voices，或用 voicesHandler 在运行时提供');
    }
    const ttsConcurrentRate = asTrimmedString(tts['concurrentRate'], 32);
    result.tts = {
      id: asTrimmedString(tts['id'], 48) || 'default',
      name: asTrimmedString(tts['name'], 40) || '插件朗读',
      voices,
      outputFormat: fmt,
      sampleRate: typeof tts['sampleRate'] === 'number' ? tts['sampleRate'] : 24000,
      concurrentRate: ttsConcurrentRate || undefined,
      handler,
      voicesHandler: voicesHandler || undefined,
      wallTimeoutMs: ttsTimeout(tts['wallTimeoutMs'], 5000, PLUGIN_TTS_MAX_WALL_TIMEOUT_MS),
      cpuTimeoutMs: ttsTimeout(tts['cpuTimeoutMs'], 1000, PLUGIN_TTS_MAX_CPU_TIMEOUT_MS)
    };
  }

  if (Array.isArray(raw['formatImporters'])) {
    const importers: PluginFormatImporterContribution[] = [];
    for (const item of raw['formatImporters']) {
      if (!isRecord(item)) continue;
      const id = asTrimmedString(item['id'], 48);
      const name = asTrimmedString(item['name'], 40);
      const handler = asTrimmedString(item['handler'], 64);
      const bookType = asTrimmedString(item['bookType'], 12);
      const exts = (Array.isArray(item['extensions']) ? item['extensions'] : [])
        .map((e) => asTrimmedString(e, 16).toLowerCase().replace(/^\./, ''))
        .filter((e) => /^[a-z0-9]{1,12}$/.test(e));
      if (!id || !name || !handler || exts.length === 0 ||
          (bookType !== 'text' && bookType !== 'epub' && bookType !== 'comic')) {
        throw new Error('contributes.formatImporters 项缺少必要字段或合法 bookType');
      }
      importers.push({ id, name, extensions: exts, bookType, handler });
    }
    if (importers.length > 0) result.formatImporters = importers;
  }

  if (Array.isArray(raw['catalogConnectors'])) {
    const catalogs: PluginCatalogConnectorContribution[] = [];
    for (const item of raw['catalogConnectors']) {
      if (!isRecord(item)) continue;
      const id = asTrimmedString(item['id'], 48);
      const name = asTrimmedString(item['name'], 40);
      const browseHandler = asTrimmedString(item['browseHandler'], 64);
      const downloadHandler = asTrimmedString(item['downloadHandler'], 64);
      if (!id || !name || !browseHandler || !downloadHandler) {
        throw new Error('contributes.catalogConnectors 必须提供 id、name、browseHandler 与 downloadHandler');
      }
      catalogs.push({
        id,
        name,
        description: asTrimmedString(item['description'], 120) || undefined,
        browseHandler,
        searchHandler: asTrimmedString(item['searchHandler'], 64) || undefined,
        downloadHandler
      });
    }
    if (catalogs.length > 0) result.catalogConnectors = catalogs;
  }

  const parseContentSourceEntry = (
    cs: Record<string, unknown>,
    defaultIdToMediaType: boolean,
    label: string
  ): PluginContentSourceContribution => {
    const mediaType = asTrimmedString(cs['mediaType'], 12);
    const handlers = isRecord(cs['handlers']) ? cs['handlers'] : null;
    if (!handlers || (mediaType !== 'text' && mediaType !== 'comic' && mediaType !== 'audio' && mediaType !== 'video')) {
      throw new Error(`${label} 必须提供合法 mediaType 与 handlers`);
    }
    const search = asTrimmedString(handlers['search'], 64);
    const detail = asTrimmedString(handlers['detail'], 64);
    const toc = asTrimmedString(handlers['toc'], 64);
    const content = asTrimmedString(handlers['content'], 64);
    if (!search || !detail || !toc || !content) {
      throw new Error(`${label}.handlers 必须包含 search、detail、toc、content`);
    }
    const rawId = asTrimmedString(cs['id'], 32);
    const id = rawId || (defaultIdToMediaType ? mediaType : '');
    if (id && !/^[a-z0-9][a-z0-9._-]{0,31}$/i.test(id)) {
      throw new Error(`${label} 的 id "${id}" 格式无效（仅允许字母、数字、点、连字符或下划线）`);
    }
    const entry: PluginContentSourceContribution = {
      name: asTrimmedString(cs['name'], 40) || '插件源',
      group: asTrimmedString(cs['group'], 32) || '插件',
      mediaType,
      hasExplore: Boolean(cs['hasExplore'] && handlers['explore']),
      handlers: {
        search,
        exploreMenus: asTrimmedString(handlers['exploreMenus'], 64) || undefined,
        explore: asTrimmedString(handlers['explore'], 64) || undefined,
        detail,
        toc,
        content,
        decodeImage: asTrimmedString(handlers['decodeImage'], 64) || undefined,
        decodeCover: asTrimmedString(handlers['decodeCover'], 64) || undefined,
        playback: mediaType === 'audio' ? asTrimmedString(handlers['playback'], 64) || undefined : undefined
      }
    };
    if (id) {
      entry.id = id;
    }
    return entry;
  };

  const seenContentSourceIds: Set<string> = new Set();
  if (isRecord(raw['contentSource'])) {
    const parsed = parseContentSourceEntry(raw['contentSource'], false, 'contributes.contentSource');
    seenContentSourceIds.add(parsed.id || '');
    result.contentSource = parsed;
  }

  if (Array.isArray(raw['contentSources'])) {
    const list: PluginContentSourceContribution[] = [];
    for (let i = 0; i < raw['contentSources'].length; i++) {
      const item = raw['contentSources'][i];
      if (!isRecord(item)) {
        throw new Error(`contributes.contentSources[${i}] 必须是对象`);
      }
      const parsed = parseContentSourceEntry(item, true, `contributes.contentSources[${i}]`);
      const key = parsed.id || parsed.mediaType;
      if (seenContentSourceIds.has(key)) {
        throw new Error(`contributes.contentSources 中存在重复的源标识 "${key}"`);
      }
      seenContentSourceIds.add(key);
      list.push(parsed);
    }
    if (list.length > 0) {
      result.contentSources = list;
    }
  }

  if (Array.isArray(raw['tools'])) {
    const tools: PluginToolContribution[] = [];
    for (const item of raw['tools']) {
      if (!isRecord(item)) continue;
      const id = asTrimmedString(item['id'], 48);
      const title = asTrimmedString(item['title'], 32);
      const panelRaw = asTrimmedString(item['panel'], 128);
      if (!id || !title || !panelRaw) {
        throw new Error('contributes.tools 每项必须包含 id、title 与 panel');
      }
      tools.push({
        id,
        title,
        description: asTrimmedString(item['description'], 120) || undefined,
        panel: normalizeSafePluginRelPath(panelRaw),
        handler: runtime === 'html' ? undefined : (asTrimmedString(item['handler'], 64) || undefined)
      });
    }
    if (tools.length > 0) result.tools = tools;
  }

  if (Array.isArray(raw['homeTabs'])) {
    const homeTabs: PluginHomeTabContribution[] = [];
    const seenIds: Set<string> = new Set();
    for (let i = 0; i < raw['homeTabs'].length; i++) {
      const item = raw['homeTabs'][i];
      if (!isRecord(item)) {
        throw new Error(`contributes.homeTabs[${i}] 必须是对象`);
      }
      const id = asTrimmedString(item['id'], 32);
      const title = asTrimmedString(item['title'], 12);
      const panelRaw = asTrimmedString(item['panel'], 128);
      if (!id || !/^[a-z0-9][a-z0-9._-]{0,31}$/i.test(id)) {
        throw new Error(`contributes.homeTabs[${i}] 的 id "${id}" 格式无效（仅允许字母、数字、点、连字符或下划线）`);
      }
      if (seenIds.has(id)) {
        throw new Error(`contributes.homeTabs 中存在重复的底栏项标识 "${id}"`);
      }
      if (!title || !panelRaw) {
        throw new Error(`contributes.homeTabs[${i}] 必须包含 title 与 panel`);
      }
      const iconRaw = asTrimmedString(item['icon'], 160);
      const icon = iconRaw ? normalizeSafePluginRelPath(iconRaw) : undefined;
      const presRaw = asTrimmedString(item['presentation'], 16);
      let presentation: PluginHomeTabPresentation | undefined;
      if (presRaw) {
        if (presRaw !== 'sheet' && presRaw !== 'page') {
          throw new Error(`contributes.homeTabs[${i}] 的 presentation "${presRaw}" 无效（仅支持 sheet | page）`);
        }
        presentation = presRaw;
      }
      const navRaw = asTrimmedString(item['navigationStyle'], 16);
      let navigationStyle: PluginPanelNavigationStyle | undefined;
      if (navRaw) {
        if (navRaw !== 'default' && navRaw !== 'custom') {
          throw new Error(`contributes.homeTabs[${i}] 的 navigationStyle "${navRaw}" 无效（仅支持 default | custom）`);
        }
        navigationStyle = navRaw;
      }
      let capsule: boolean | undefined;
      if (item['capsule'] !== undefined) {
        if (typeof item['capsule'] !== 'boolean') {
          throw new Error(`contributes.homeTabs[${i}] 的 capsule 必须是布尔值`);
        }
        capsule = item['capsule'] as boolean;
      }
      const statusBarRaw = asTrimmedString(item['statusBar'], 16);
      let statusBar: PluginPanelStatusBarStyle | undefined;
      if (statusBarRaw) {
        if (statusBarRaw !== 'auto' && statusBarRaw !== 'light' && statusBarRaw !== 'dark' && statusBarRaw !== 'hidden') {
          throw new Error(`contributes.homeTabs[${i}] 的 statusBar "${statusBarRaw}" 无效（仅支持 auto | light | dark | hidden）`);
        }
        statusBar = statusBarRaw;
      }
      const backgroundRaw = asTrimmedString(item['backgroundStyle'], 16);
      let backgroundStyle: PluginPanelBackgroundStyle | undefined;
      if (backgroundRaw) {
        if (backgroundRaw !== 'opaque' && backgroundRaw !== 'transparent') {
          throw new Error(`contributes.homeTabs[${i}] 的 backgroundStyle "${backgroundRaw}" 无效（仅支持 opaque | transparent）`);
        }
        backgroundStyle = backgroundRaw;
      }
      if ((capsule === false || (statusBar !== undefined && statusBar !== 'auto')) && navigationStyle !== 'custom') {
        throw new Error(`contributes.homeTabs[${i}] 的 capsule / statusBar 只在 navigationStyle 为 custom 时可用`);
      }
      const slotRaw = asTrimmedString(item['slot'], 16);
      let slot: PluginHomeTabSlot | undefined;
      if (slotRaw) {
        if (slotRaw !== 'bottomBar' && slotRaw !== 'toolsOnly') {
          throw new Error(`contributes.homeTabs[${i}] 的 slot "${slotRaw}" 无效（仅支持 bottomBar | toolsOnly）`);
        }
        slot = slotRaw;
      }
      seenIds.add(id);
      homeTabs.push({
        id,
        title,
        panelTitle: asTrimmedString(item['panelTitle'], 32) || undefined,
        description: asTrimmedString(item['description'], 120) || undefined,
        icon,
        panel: normalizeSafePluginRelPath(panelRaw),
        handler: runtime === 'html' ? undefined : (asTrimmedString(item['handler'], 64) || undefined),
        presentation,
        navigationStyle,
        capsule,
        statusBar,
        backgroundStyle,
        slot
      });
    }
    if (homeTabs.length > 0) result.homeTabs = homeTabs;
  }

  if (isRecord(raw['sourceManager'])) {
    const sm = raw['sourceManager'];
    const id = asTrimmedString(sm['id'], 48) || 'default';
    const title = asTrimmedString(sm['title'], 40) || '书源管理与在线阅读';
    const preprocessImportHandler = asTrimmedString(sm['preprocessImportHandler'], 64) || undefined;
    if (runtime === 'html' && preprocessImportHandler) {
      throw new Error('runtime="html" 的 sourceManager 不支持声明后台 preprocessImportHandler');
    }
    const panelRaw = asTrimmedString(sm['panel'], 128);
    const panel = panelRaw ? normalizeSafePluginRelPath(panelRaw) : undefined;
    result.sourceManager = {
      id,
      title,
      enableExplore: sm['enableExplore'] === undefined ? true : Boolean(sm['enableExplore']),
      enableLegacyBackupImport: sm['enableLegacyBackupImport'] === undefined ? true : Boolean(sm['enableLegacyBackupImport']),
      preprocessImportHandler,
      panel
    };
  }

  if (isRecord(raw['syncManager'])) {
    const sy = raw['syncManager'];
    const id = asTrimmedString(sy['id'], 48) || 'official';
    const title = asTrimmedString(sy['title'], 40) || '官方云同步';
    const panelRaw = asTrimmedString(sy['panel'], 128);
    const panel = panelRaw ? normalizeSafePluginRelPath(panelRaw) : undefined;
    result.syncManager = {
      id,
      title,
      enableFileSync: sy['enableFileSync'] === undefined ? true : Boolean(sy['enableFileSync']),
      panel
    };
  }

  if (isRecord(raw['accountManager'])) {
    const am = raw['accountManager'];
    const id = asTrimmedString(am['id'], 48) || 'official';
    const title = asTrimmedString(am['title'], 40) || '账号登录';
    const panelRaw = asTrimmedString(am['panel'], 128);
    const panel = panelRaw ? normalizeSafePluginRelPath(panelRaw) : undefined;
    result.accountManager = {
      id,
      title,
      panel
    };
  }

  if (isRecord(raw['mimoManager'])) {
    const mm = raw['mimoManager'];
    const id = asTrimmedString(mm['id'], 48) || 'official';
    const title = asTrimmedString(mm['title'], 40) || 'MiMo 朗读';
    const panelRaw = asTrimmedString(mm['panel'], 128);
    const panel = panelRaw ? normalizeSafePluginRelPath(panelRaw) : undefined;
    result.mimoManager = {
      id,
      title,
      panel
    };
  }

  if (isRecord(raw['castManager'])) {
    const cm = raw['castManager'];
    const id = asTrimmedString(cm['id'], 48) || 'official';
    const title = asTrimmedString(cm['title'], 40) || '多角色朗读';
    const panelRaw = asTrimmedString(cm['panel'], 128);
    const panel = panelRaw ? normalizeSafePluginRelPath(panelRaw) : undefined;
    result.castManager = {
      id,
      title,
      panel
    };
  }

  if (isRecord(raw['aiSuperResManager'])) {
    const sr = raw['aiSuperResManager'];
    const id = asTrimmedString(sr['id'], 48) || 'official';
    const title = asTrimmedString(sr['title'], 40) || 'AI 超分';
    const panelRaw = asTrimmedString(sr['panel'], 128);
    const panel = panelRaw ? normalizeSafePluginRelPath(panelRaw) : undefined;
    result.aiSuperResManager = { id, title, panel };
  }

  if (isRecord(raw['aiColorManager'])) {
    const ac = raw['aiColorManager'];
    const id = asTrimmedString(ac['id'], 48) || 'official';
    const title = asTrimmedString(ac['title'], 40) || 'AI 着色';
    const panelRaw = asTrimmedString(ac['panel'], 128);
    const panel = panelRaw ? normalizeSafePluginRelPath(panelRaw) : undefined;
    result.aiColorManager = { id, title, panel };
  }

  if (isRecord(raw['aiTranslateManager'])) {
    const at = raw['aiTranslateManager'];
    const id = asTrimmedString(at['id'], 48) || 'official';
    const title = asTrimmedString(at['title'], 40) || 'AI 翻译';
    const panelRaw = asTrimmedString(at['panel'], 128);
    const panel = panelRaw ? normalizeSafePluginRelPath(panelRaw) : undefined;
    result.aiTranslateManager = { id, title, panel };
  }

  if (isRecord(raw['aiSubtitleManager'])) {
    const as = raw['aiSubtitleManager'];
    const id = asTrimmedString(as['id'], 48) || 'official';
    const title = asTrimmedString(as['title'], 40) || 'AI 字幕';
    const panelRaw = asTrimmedString(as['panel'], 128);
    const panel = panelRaw ? normalizeSafePluginRelPath(panelRaw) : undefined;
    result.aiSubtitleManager = { id, title, panel };
  }

  if (isRecord(raw['eyeTurnManager'])) {
    const et = raw['eyeTurnManager'];
    const id = asTrimmedString(et['id'], 48) || 'official';
    const title = asTrimmedString(et['title'], 40) || '眼动翻页';
    const panelRaw = asTrimmedString(et['panel'], 128);
    const panel = panelRaw ? normalizeSafePluginRelPath(panelRaw) : undefined;
    result.eyeTurnManager = { id, title, panel };
  }

  if (Array.isArray(raw['ticketStyles'])) {
    const styles: PluginTicketStyleContribution[] = [];
    const seenIds: Set<string> = new Set();
    for (let i = 0; i < raw['ticketStyles'].length; i++) {
      const item = raw['ticketStyles'][i];
      if (!isRecord(item)) {
        throw new Error(`contributes.ticketStyles[${i}] 必须是对象`);
      }
      const id = asTrimmedString(item['id'], 32);
      const name = asTrimmedString(item['name'], 16);
      const templateRaw = asTrimmedString(item['template'], 160);
      if (!id || !/^[a-z0-9][a-z0-9._-]{0,31}$/i.test(id)) {
        throw new Error(`contributes.ticketStyles[${i}] 的 id "${id}" 格式无效（仅允许字母、数字、点、连字符或下划线）`);
      }
      if (seenIds.has(id)) {
        throw new Error(`contributes.ticketStyles 中存在重复的样式标识 "${id}"`);
      }
      if (!name) {
        throw new Error(`contributes.ticketStyles[${i}] 必须提供显示名称 name`);
      }
      if (!templateRaw) {
        throw new Error(`contributes.ticketStyles[${i}] 必须提供模板文件路径 template`);
      }
      const template = normalizeSafePluginRelPath(templateRaw);
      const backRaw = asTrimmedString(item['backTemplate'], 160);
      const backTemplate = backRaw ? normalizeSafePluginRelPath(backRaw) : undefined;
      let aspectRatio: number | undefined;
      if (typeof item['aspectRatio'] === 'number' && Number.isFinite(item['aspectRatio'])) {
        aspectRatio = Math.max(0.4, Math.min(4.0, item['aspectRatio']));
      }
      let coverWidth: number | undefined;
      if (typeof item['coverWidth'] === 'number' && Number.isFinite(item['coverWidth'])) {
        coverWidth = Math.max(32, Math.min(300, item['coverWidth']));
      }
      let fonts: PluginTicketStyleFontSpec[] | undefined;
      if (Array.isArray(item['fonts'])) {
        const parsedFonts: PluginTicketStyleFontSpec[] = [];
        for (const f of item['fonts'].slice(0, 4)) {
          if (!isRecord(f)) continue;
          const family = asTrimmedString(f['family'], 48);
          const srcRaw = asTrimmedString(f['src'], 160);
          if (!family || !srcRaw) continue;
          parsedFonts.push({ family, src: normalizeSafePluginRelPath(srcRaw) });
        }
        if (parsedFonts.length > 0) fonts = parsedFonts;
      }
      seenIds.add(id);
      styles.push({ id, name, template, backTemplate, aspectRatio, coverWidth, fonts });
    }
    if (styles.length > 0) result.ticketStyles = styles;
  }

  if (Array.isArray(raw['exporters'])) {
    const exporters: PluginExporterContribution[] = [];
    const seenIds: Set<string> = new Set();
    for (let i = 0; i < raw['exporters'].length; i++) {
      const item = raw['exporters'][i];
      if (!isRecord(item)) {
        throw new Error(`contributes.exporters[${i}] 必须是对象`);
      }
      const id = asTrimmedString(item['id'], 48);
      const name = asTrimmedString(item['name'], 40);
      const handler = asTrimmedString(item['handler'], 64);
      const exts = (Array.isArray(item['extensions']) ? item['extensions'] : [])
        .map((e) => asTrimmedString(e, 16).toLowerCase().replace(/^\./, ''))
        .filter((e) => /^[a-z0-9]{1,12}$/.test(e));
      if (!id || !/^[a-z0-9][a-z0-9._-]{0,47}$/i.test(id)) {
        throw new Error(`contributes.exporters[${i}] 的 id "${id}" 格式无效`);
      }
      if (seenIds.has(id)) {
        throw new Error(`contributes.exporters 中存在重复的导出器标识 "${id}"`);
      }
      if (!name || !handler || exts.length === 0) {
        throw new Error(`contributes.exporters[${i}] 必须包含 name、handler 与至少一个合法 extensions`);
      }
      seenIds.add(id);
      exporters.push({
        id,
        name,
        extensions: exts,
        includeAnnotations: item['includeAnnotations'] === true ? true : undefined,
        handler
      });
    }
    if (exporters.length > 0) result.exporters = exporters;
  }

  if (isRecord(raw['readerEvents'])) {
    const re = raw['readerEvents'];
    const handler = asTrimmedString(re['handler'], 64);
    const rawEvents = Array.isArray(re['events']) ? re['events'] : [];
    const events: PluginReaderEventName[] = [];
    for (const item of rawEvents) {
      const ev = asTrimmedString(item, 24);
      const known = READER_EVENT_NAMES.find((name) => name === ev);
      if (known) {
        if (!events.includes(known)) events.push(known);
      } else if (ev) {
        throw new Error(`contributes.readerEvents 不支持的事件名 "${ev}"（仅支持 ${READER_EVENT_NAMES.join(' / ')}）`);
      }
    }
    if (!handler || events.length === 0) {
      throw new Error('contributes.readerEvents 必须提供 handler 与至少一个合法 events');
    }
    result.readerEvents = { events, handler };
  }

  if (isRecord(raw['subtitle'])) {
    const sub = raw['subtitle'];
    const fetchHandler = asTrimmedString(sub['fetchHandler'], 64);
    if (!fetchHandler) {
      throw new Error('contributes.subtitle 必须提供 fetchHandler');
    }
    const rawLangs = Array.isArray(sub['langs']) ? sub['langs'] : ['*'];
    const langs: string[] = [];
    for (const item of rawLangs.slice(0, 16)) {
      const lang = asTrimmedString(item, 24);
      if (lang && !langs.includes(lang)) langs.push(lang);
    }
    if (langs.length === 0) langs.push('*');
    result.subtitle = {
      id: asTrimmedString(sub['id'], 48) || 'default',
      name: asTrimmedString(sub['name'], 40) || '插件字幕源',
      langs,
      fetchHandler
    };
  }

  if (isRecord(raw['videoRefresh'])) {
    const vr = raw['videoRefresh'];
    const handler = asTrimmedString(vr['handler'], 64);
    if (!handler) {
      throw new Error('contributes.videoRefresh 必须提供 handler');
    }
    result.videoRefresh = { handler };
  }

  if (raw['bookCards'] !== undefined) {
    if (!Array.isArray(raw['bookCards'])) throw new Error('contributes.bookCards 必须是数组');
    if (raw['bookCards'].length > MAX_BOOK_CARDS) {
      throw new Error(`contributes.bookCards 最多 ${MAX_BOOK_CARDS} 项`);
    }
    const cards: PluginBookCardContribution[] = [];
    for (const item of raw['bookCards']) {
      const id = isRecord(item) ? asTrimmedString(item['id'], 48) : '';
      const title = isRecord(item) ? asTrimmedString(item['title'], 16) : '';
      const handler = isRecord(item) ? asTrimmedString(item['handler'], 64) : '';
      if (!id || !title || !handler) throw new Error('contributes.bookCards 每项必须包含 id、title 与 handler');
      if (cards.some((c) => c.id === id)) throw new Error(`contributes.bookCards 中存在重复的标识 "${id}"`);
      cards.push({ id, title, handler });
    }
    if (cards.length > 0) result.bookCards = cards;
  }

  if (raw['primaryAction'] !== undefined) {
    const action = asTrimmedString(raw['primaryAction'], 80);
    const colon = action.indexOf(':');
    const kind = colon > 0 ? action.slice(0, colon) : action;
    const targetId = colon > 0 ? action.slice(colon + 1) : '';
    const ok = action === 'settings' ||
      (kind === 'tool' && !!result.tools && result.tools.some((t: PluginToolContribution): boolean => t.id === targetId)) ||
      (kind === 'homeTab' && !!result.homeTabs && result.homeTabs.some((t: PluginHomeTabContribution): boolean => t.id === targetId));
    if (!ok) {
      throw new Error(`contributes.primaryAction "${action}" 无效：只支持 settings、tool:<已声明的工具 id>、homeTab:<已声明的底栏 id>`);
    }
    result.primaryAction = action;
  }

  return result;
}

function decimalPlacesOf(num: number): number {
  const text = String(num);
  const dot = text.indexOf('.');
  if (dot < 0 || text.includes('e') || text.includes('E')) return 0;
  return Math.min(6, text.length - dot - 1);
}

function snapSliderNumber(value: number, min: number, max: number, step: number): number {
  const clamped = Math.max(min, Math.min(max, Number.isFinite(value) ? value : min));
  if (!(step > 0)) return clamped;
  const steps = Math.round((clamped - min) / step);
  const digits = Math.max(decimalPlacesOf(min), decimalPlacesOf(step));
  const raw = min + steps * step;
  const rounded = digits > 0 ? Number(raw.toFixed(digits)) : Math.round(raw);
  return Math.max(min, Math.min(max, rounded));
}

function sanitizeStringArray(raw: unknown, allowed: ReadonlySet<string>): string[] {
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  const seen: Set<string> = new Set();
  for (const item of raw) {
    if (typeof item !== 'string') continue;
    const val = item.trim();
    if (!val || !allowed.has(val) || seen.has(val)) continue;
    seen.add(val);
    out.push(val);
  }
  return out;
}

export function normalizePluginSettings(
  manifest: PluginManifest,
  saved?: Record<string, unknown> | null
): Record<string, PluginSettingValue> {
  const out: Record<string, PluginSettingValue> = {};
  const src = saved && isRecord(saved) ? saved : {};
  for (const field of manifest.settings) {
    if (field.type === 'secret') continue;
    const rawVal = src[field.key];
    if (field.type === 'boolean') {
      out[field.key] = typeof rawVal === 'boolean' ? rawVal : Boolean(field.default ?? false);
    } else if (field.type === 'number') {
      const n = typeof rawVal === 'number' ? rawVal : Number(field.default ?? 0);
      let clamped = Number.isFinite(n) ? n : 0;
      if (field.min !== undefined) clamped = Math.max(field.min, clamped);
      if (field.max !== undefined) clamped = Math.min(field.max, clamped);
      out[field.key] = clamped;
    } else if (field.type === 'slider') {
      const min = field.min !== undefined ? field.min : 0;
      const max = field.max !== undefined ? field.max : 100;
      const step = field.step !== undefined && field.step > 0 ? field.step : 1;
      const fallback = typeof field.default === 'number' && Number.isFinite(field.default) ? field.default : min;
      const n = typeof rawVal === 'number' && Number.isFinite(rawVal) ? rawVal : fallback;
      out[field.key] = snapSliderNumber(n, min, max, step);
    } else if (field.type === 'multiselect') {
      const opts = field.options || [];
      const allowed: Set<string> = new Set(opts.map((o) => o.value));
      if (Array.isArray(rawVal)) {
        out[field.key] = sanitizeStringArray(rawVal, allowed);
      } else if (Array.isArray(field.default)) {
        out[field.key] = sanitizeStringArray(field.default, allowed);
      } else {
        out[field.key] = [];
      }
    } else if (field.type === 'sortable') {
      const opts = field.options || [];
      const allValues = opts.map((o) => o.value);
      const allowed: Set<string> = new Set(allValues);
      const toggleable = field.toggleable !== false;
      let ordered: string[];
      if (Array.isArray(rawVal)) {
        ordered = sanitizeStringArray(rawVal, allowed);
      } else if (Array.isArray(field.default)) {
        ordered = sanitizeStringArray(field.default, allowed);
      } else {
        ordered = allValues.slice();
      }
      if (!toggleable) {
        const present: Set<string> = new Set(ordered);
        for (const v of allValues) {
          if (!present.has(v)) {
            ordered.push(v);
            present.add(v);
          }
        }
      }
      out[field.key] = ordered;
    } else {
      out[field.key] = typeof rawVal === 'string' ? rawVal : String(field.default ?? '');
    }
  }
  return out;
}

export function buildPluginShadowSourceUrl(pluginId: string, sourceId?: string): string {
  const cleanId = (sourceId || '').trim();
  return cleanId ? `plugin://${pluginId}/${cleanId}` : `plugin://${pluginId}`;
}

export const PLUGIN_TICKET_STYLE_PREFIX: string = 'plugin:';

export function buildPluginTicketStyleId(pluginId: string, styleId: string): string {
  return `${PLUGIN_TICKET_STYLE_PREFIX}${pluginId.trim()}:${styleId.trim()}`;
}

export function isPluginTicketStyleId(raw: string): boolean {
  return parsePluginTicketStyleId(raw) !== null;
}

export function parsePluginTicketStyleId(raw: string): ParsedPluginTicketStyleId | null {
  const value = (raw || '').trim();
  if (!value.startsWith(PLUGIN_TICKET_STYLE_PREFIX)) return null;
  const rest = value.slice(PLUGIN_TICKET_STYLE_PREFIX.length);
  const sep = rest.indexOf(':');
  if (sep <= 0 || sep >= rest.length - 1) return null;
  const pluginId = rest.slice(0, sep).trim();
  const styleId = rest.slice(sep + 1).trim();
  if (!ID_RE.test(pluginId) || !/^[a-z0-9][a-z0-9._-]{0,31}$/i.test(styleId)) return null;
  return { pluginId, styleId };
}

export const PLUGIN_HOME_TAB_PREFIX: string = 'plugin:';

export function buildPluginHomeTabId(pluginId: string, tabId: string): string {
  return `${PLUGIN_HOME_TAB_PREFIX}${pluginId.trim()}:${tabId.trim()}`;
}

export function isPluginHomeTabId(raw: string): boolean {
  return parsePluginHomeTabId(raw) !== null;
}

export function parsePluginHomeTabId(raw: string): ParsedPluginHomeTabId | null {
  const value = (raw || '').trim();
  if (!value.startsWith(PLUGIN_HOME_TAB_PREFIX)) return null;
  const rest = value.slice(PLUGIN_HOME_TAB_PREFIX.length);
  const sep = rest.indexOf(':');
  if (sep <= 0 || sep >= rest.length - 1) return null;
  const pluginId = rest.slice(0, sep).trim();
  const tabId = rest.slice(sep + 1).trim();
  if (!ID_RE.test(pluginId) || !/^[a-z0-9][a-z0-9._-]{0,31}$/i.test(tabId)) return null;
  return { pluginId, tabId };
}

export function parsePluginShadowSourceUrl(url: string): ParsedPluginShadowUrl {
  const raw = (url || '').trim();
  if (!raw.startsWith('plugin://')) {
    return { pluginId: '', sourceId: '' };
  }
  const rest = raw.slice('plugin://'.length);
  const slash = rest.indexOf('/');
  if (slash < 0) {
    return { pluginId: rest, sourceId: '' };
  }
  return {
    pluginId: rest.slice(0, slash),
    sourceId: rest.slice(slash + 1)
  };
}

export function getManifestContentSources(manifest: PluginManifest): PluginContentSourceContribution[] {
  const out: PluginContentSourceContribution[] = [];
  if (manifest.contributes.contentSource) {
    out.push(manifest.contributes.contentSource);
  }
  if (manifest.contributes.contentSources && manifest.contributes.contentSources.length > 0) {
    for (const item of manifest.contributes.contentSources) {
      out.push(item);
    }
  }
  return out;
}

export function getManifestShadowSourceEntries(manifest: PluginManifest): PluginShadowSourceEntry[] {
  const out: PluginShadowSourceEntry[] = [];
  if (manifest.contributes.contentSource) {
    const cs = manifest.contributes.contentSource;
    const sourceId = (cs.id || '').trim();
    out.push({
      sourceId,
      shadowUrl: buildPluginShadowSourceUrl(manifest.id, sourceId),
      contribution: cs
    });
  }
  if (manifest.contributes.contentSources && manifest.contributes.contentSources.length > 0) {
    for (const cs of manifest.contributes.contentSources) {
      const sourceId = (cs.id || cs.mediaType).trim();
      out.push({
        sourceId,
        shadowUrl: buildPluginShadowSourceUrl(manifest.id, sourceId),
        contribution: cs
      });
    }
  }
  return out;
}

export function resolveManifestContentSource(
  manifest: PluginManifest,
  sourceId?: string
): PluginShadowSourceEntry | null {
  const entries = getManifestShadowSourceEntries(manifest);
  if (entries.length === 0) return null;
  const cleanId = (sourceId || '').trim();
  if (!cleanId) {
    return entries.find((e) => e.sourceId === '') || entries[0];
  }
  return entries.find((e) => e.sourceId === cleanId) || null;
}

export function requiresWebParseGate(manifest: PluginManifest): boolean {
  if (manifest.contributes.sourceManager !== undefined) return true;
  if (getManifestContentSources(manifest).length > 0) return true;
  if (manifest.permissions.includes('source.manage')) return true;
  if (manifest.permissions.includes('source.read')) return true;
  if (manifest.permissions.includes('webview.verify')) return true;
  if (manifest.domains.includes('*')) return true;
  return false;
}

export interface PluginHostPort {
  host: string;
  port: string;
}

/** 拆出主机与端口；主机转小写、去掉 IPv6 方括号与末尾的点（`example.com.` 与 `example.com` 是同一主机）。 */
export function splitHostPort(hostWithOptionalPort: string): PluginHostPort {
  const trimmed = hostWithOptionalPort.trim().toLowerCase();
  let host = trimmed;
  let port = '';
  if (trimmed.startsWith('[')) {
    const close = trimmed.indexOf(']');
    host = close > 0 ? trimmed.slice(1, close) : trimmed.slice(1);
    const rest = close > 0 ? trimmed.slice(close + 1) : '';
    if (rest.startsWith(':')) port = rest.slice(1);
  } else {
    const firstColon = trimmed.indexOf(':');
    if (firstColon >= 0 && firstColon === trimmed.lastIndexOf(':')) {
      host = trimmed.slice(0, firstColon);
      port = trimmed.slice(firstColon + 1);
    }
  }
  while (host.endsWith('.')) host = host.slice(0, -1);
  return { host, port };
}

export function matchesDomainAllowlist(hostWithOptionalPort: string, allowlist: string[]): boolean {
  const target = splitHostPort(hostWithOptionalPort);
  const hostOnly = target.host;
  if (!hostOnly) return false;
  const hostWithPort = target.port ? `${hostOnly}:${target.port}` : hostOnly;
  for (const patternRaw of allowlist) {
    const pattern = patternRaw.trim().toLowerCase();
    if (pattern === '*') return true;
    if (pattern.startsWith('*.')) {
      const suffix = pattern.slice(1); // ".example.com"
      if (hostOnly.endsWith(suffix) && hostOnly.length > suffix.length) return true;
    } else if (pattern.includes(':')) {
      if (hostWithPort === pattern) return true;
    } else if (hostOnly === pattern) {
      return true;
    }
  }
  return false;
}

function parseIpv4Part(part: string): number {
  if (!part) return NaN;
  let radix = 10;
  let digits = part;
  if (/^0x/i.test(part)) {
    radix = 16;
    digits = part.slice(2);
    if (!digits) return 0;
  } else if (part.length > 1 && part.startsWith('0')) {
    radix = 8;
    digits = part.slice(1);
  }
  const valid = radix === 16 ? /^[0-9a-f]+$/i : (radix === 8 ? /^[0-7]+$/ : /^[0-9]+$/);
  if (!valid.test(digits)) return NaN;
  return parseInt(digits, radix);
}

/**
 * 按网络栈的宽松写法解析 IPv4：`127.1`、`2130706433`、`0x7f.0.0.1`、`0177.0.0.1` 都指向 127.0.0.1。
 * 不是 IPv4 字面量时返回 null。
 */
export function parseIpv4Literal(rawHost: string): number[] | null {
  let host = rawHost.trim();
  if (host.endsWith('.')) host = host.slice(0, -1);
  if (!host) return null;
  const parts = host.split('.');
  if (parts.length > 4) return null;
  const nums: number[] = [];
  for (const part of parts) {
    const n = parseIpv4Part(part);
    if (!Number.isFinite(n)) return null;
    nums.push(n);
  }
  for (let i = 0; i < nums.length - 1; i++) {
    if (nums[i] > 255) return null;
  }
  const last = nums[nums.length - 1];
  if (last >= Math.pow(256, 5 - nums.length)) return null;
  let value = last;
  for (let i = 0; i < nums.length - 1; i++) {
    value += nums[i] * Math.pow(256, 3 - i);
  }
  return [
    Math.floor(value / 16777216) % 256,
    Math.floor(value / 65536) % 256,
    Math.floor(value / 256) % 256,
    value % 256
  ];
}

/** 解析 IPv6 字面量（可带方括号、区域标识与内嵌 IPv4），返回 16 个字节；不是 IPv6 时返回 null。 */
export function parseIpv6Literal(rawHost: string): number[] | null {
  let s = rawHost.trim().toLowerCase();
  if (s.startsWith('[') && s.endsWith(']')) s = s.slice(1, -1);
  const zone = s.indexOf('%');
  if (zone >= 0) s = s.slice(0, zone);
  if (!s.includes(':')) return null;

  let embedded: number[] | null = null;
  const lastColon = s.lastIndexOf(':');
  const tail = s.slice(lastColon + 1);
  if (tail.includes('.')) {
    const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(tail);
    if (!m) return null;
    embedded = [Number(m[1]), Number(m[2]), Number(m[3]), Number(m[4])];
    if (embedded.some((b) => b > 255)) return null;
    s = `${s.slice(0, lastColon + 1)}0:0`;
  }

  const dbl = s.indexOf('::');
  if (dbl >= 0 && dbl !== s.lastIndexOf('::')) return null;
  const headPart = dbl >= 0 ? s.slice(0, dbl) : s;
  const restPart = dbl >= 0 ? s.slice(dbl + 2) : '';
  const head = headPart ? headPart.split(':') : [];
  const rest = restPart ? restPart.split(':') : [];
  if (dbl < 0 && head.length !== 8) return null;
  if (dbl >= 0 && head.length + rest.length > 7) return null;
  const groups: string[] = head.slice();
  for (let i = head.length + rest.length; i < 8; i++) groups.push('0');
  for (const g of rest) groups.push(g);

  const bytes: number[] = [];
  for (const g of groups) {
    if (!/^[0-9a-f]{1,4}$/.test(g)) return null;
    const v = parseInt(g, 16);
    bytes.push(v >> 8, v & 0xff);
  }
  if (embedded) {
    for (let i = 0; i < 4; i++) bytes[12 + i] = embedded[i];
  }
  return bytes;
}

function isPrivateIpv4Bytes(b: number[]): boolean {
  const a = b[0];
  const c = b[1];
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 100 && c >= 64 && c <= 127) return true; // 运营商级 NAT 100.64.0.0/10
  if (a === 169 && c === 254) return true;
  if (a === 172 && c >= 16 && c <= 31) return true;
  if (a === 192 && c === 0 && b[2] === 0) return true;
  if (a === 192 && c === 168) return true;
  if (a === 198 && (c === 18 || c === 19)) return true; // 基准测试网段 198.18.0.0/15
  if (a >= 224) return true; // 组播、保留与广播
  return false;
}

function isPrivateIpv6Bytes(b: number[]): boolean {
  const zeroUntil = (end: number): boolean => {
    for (let i = 0; i < end; i++) {
      if (b[i] !== 0) return false;
    }
    return true;
  };
  const v4At = (offset: number): boolean => isPrivateIpv4Bytes(b.slice(offset, offset + 4));
  if (zeroUntil(15) && (b[15] === 0 || b[15] === 1)) return true; // :: 与 ::1
  if (zeroUntil(10) && b[10] === 0xff && b[11] === 0xff) return v4At(12); // ::ffff:a.b.c.d
  if (zeroUntil(12)) return v4At(12); // ::a.b.c.d（已废弃的兼容写法）
  if (b[0] === 0x00 && b[1] === 0x64 && b[2] === 0xff && b[3] === 0x9b) {
    if (b[4] === 0 && b[5] === 1) return true; // 64:ff9b:1::/48 本地 NAT64
    let wellKnown = true;
    for (let i = 4; i < 12; i++) {
      if (b[i] !== 0) wellKnown = false;
    }
    if (wellKnown) return v4At(12); // 64:ff9b::/96 内嵌 IPv4
  }
  if (b[0] === 0x20 && b[1] === 0x02) return v4At(2); // 6to4 2002::/16
  if ((b[0] & 0xfe) === 0xfc) return true; // 唯一本地 fc00::/7
  if (b[0] === 0xfe && (b[1] & 0xc0) === 0x80) return true; // 链路本地 fe80::/10
  if (b[0] === 0xfe && (b[1] & 0xc0) === 0xc0) return true; // 站点本地 fec0::/10
  if (b[0] === 0xff) return true; // 组播
  return false;
}

/** 是否 IP 字面量（IPv4 任意写法或 IPv6）。 */
export function isIpLiteralHost(hostWithOptionalPort: string): boolean {
  const host = splitHostPort(hostWithOptionalPort).host;
  return parseIpv6Literal(host) !== null || parseIpv4Literal(host) !== null;
}

/** 判断一个解析出来的地址（不带端口）是否落在本机、局域网或保留网段。 */
export function isPrivateIpAddress(address: string): boolean {
  const v6 = parseIpv6Literal(address);
  if (v6) return isPrivateIpv6Bytes(v6);
  const v4 = parseIpv4Literal(address);
  if (v4) return isPrivateIpv4Bytes(v4);
  return false;
}

/**
 * 代理软件的 Fake-IP 网段 198.18.0.0/15：开着代理时，所有域名都解析成这里的占位地址，由代理接管连接。
 * 这个网段保留给基准测试，不会是真实的局域网设备。
 */
export function isFakeIpAddress(address: string): boolean {
  const v6 = parseIpv6Literal(address);
  let v4 = parseIpv4Literal(address);
  if (!v4 && v6 && v6.slice(0, 10).every((b: number): boolean => b === 0) && v6[10] === 0xff && v6[11] === 0xff) {
    v4 = v6.slice(12, 16);
  }
  return v4 !== null && v4[0] === 198 && (v4[1] === 18 || v4[1] === 19);
}

/**
 * 域名解析出来的地址是否该拦：本机、局域网与保留网段要拦，Fake-IP 占位地址放行。
 * 只用于“域名解析结果”，直接写 198.18.x.x 的地址仍按 isPrivateIpAddress 拦截。
 */
export function isBlockedResolvedAddress(address: string): boolean {
  return isPrivateIpAddress(address) && !isFakeIpAddress(address);
}

const PRIVATE_HOSTNAME_SUFFIXES: string[] = ['.localhost', '.local', '.internal', '.home.arpa'];

/**
 * 只看字面量：本机名、局域网专用后缀与私有 IP（含十进制、十六进制、八进制与 IPv4 映射的 IPv6 写法）。
 * 普通域名解析到哪里要由宿主做 DNS 检查，见 PluginHostDispatcher。
 */
export function isPrivateOrLoopbackHost(hostWithOptionalPort: string): boolean {
  const host = splitHostPort(hostWithOptionalPort).host;
  if (!host) return true;
  if (host === 'localhost') return true;
  for (const suffix of PRIVATE_HOSTNAME_SUFFIXES) {
    if (host.endsWith(suffix)) return true;
  }
  return isPrivateIpAddress(host);
}
