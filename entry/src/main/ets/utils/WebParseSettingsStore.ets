import { Context } from '@kit.AbilityKit';
import preferences from '@ohos.data.preferences';
import { PluginRegistry, requiresWebParseGate } from '@legado/pluginengine';

/** 使用须知里的一条：小标题加一两句说明。 */
export class WebParseNoticeItem {
  title: string;
  body: string;

  constructor(title: string, body: string) {
    this.title = title;
    this.body = body;
  }
}

export interface OnlineReadingEffectiveState {
  webParseEnabled: boolean;
  sourceManagerEnabled: boolean;
  noticePending: boolean;
}

/**
 * 在线阅读与网页解析扩展状态仓库（插件驱动）。
 *
 * 未安装或未启用在线类插件（contributes.sourceManager / contributes.contentSource）时，
 * 应用保持 100% 纯本地阅读器状态：发现与搜索、书源管理、在线书籍及其缓存全部隐藏，外部传入的书源也不接收。
 *
 * 用户在「我的 › 插件管理」安装启用对应插件并确认使用须知后，自动同步激活：
 * - webParseEnabled：存在已启用在线源插件且已同意须知（激活发现页签、全站搜索、在线书显隐与同步备份）
 * - sourceManagerEnabled：存在已启用 sourceManager 插件且已同意须知（激活书源管理、外部书源导入与安卓阅读备份恢复）
 */
export class WebParseSettingsStore {
  static readonly KEY: string = 'webParseEnabled';
  static readonly KEY_SOURCE_MANAGER: string = 'sourceManagerEnabled';
  /** 在线源插件处于启用状态，但当前版本的须知尚未确认（例如从备份恢复到新机或须知升级）。 */
  static readonly KEY_NOTICE_PENDING: string = 'webParseNoticePending';
  static readonly KEY_NOTICE_ACCEPTED: string = 'webParseNoticeAccepted';
  static readonly STORE_NAME: string = 'web_parse_settings';
  /** 须知的意思有实质改动时加一，已安装相关插件的用户会被要求重新确认；只改措辞不加。 */
  static readonly NOTICE_VERSION: number = 1;
  /** 已开启后再查看、或补确认时的页面标题。 */
  static readonly NOTICE_TITLE: string = '在线内容扩展使用须知';
  /** 第一次启用前的页面标题。 */
  static readonly NOTICE_TITLE_BEFORE_ENABLE: string = '安装启用前，请先了解';
  static readonly NOTICE_INTRO: string =
    '在线阅读与网页解析能力由外部扩展插件按需提供：插件按你配置的规则在设备本地访问目标网页并重排。在启用之前，请先了解以下约定。';
  static readonly NOTICE_ITEMS: WebParseNoticeItem[] = [
    new WebParseNoticeItem('本应用不提供内容',
      '本应用不内置任何在线规则或站点插件，也不提供、不推荐任何第三方网站的内容。'),
    new WebParseNoticeItem('插件与规则由你自行导入',
      '安装扩展插件后，应用仅按你自己导入的插件与规则在你的设备上访问你指定的网页并排版，等同于使用浏览器访问该网页。'),
    new WebParseNoticeItem('请访问你有权访问的内容',
      '请遵守对应网站的服务条款和所在地的法律法规，不要用它获取未经授权的作品，或绕过付费与访问限制。'),
    new WebParseNoticeItem('使用的后果由你负责',
      '安装哪些插件、添加哪些规则、访问哪些网页由你决定，由此产生的后果由你自行承担，本应用开发者不对此承担责任。'),
    new WebParseNoticeItem('你的数据只属于你',
      '插件、规则和相关数据保存在你的设备上。开启数据同步后，它们只作为你的私有数据保存，不公开，也不能分享给他人。'),
    new WebParseNoticeItem('权利人如何联系我们',
      '如果你是权利人，认为这个功能被用于侵害你的权益，可以在“关于 › 交流与反馈”里找到邮箱联系我们。')
  ];
  static readonly NOTICE_CHECK_LABEL: string = '我已了解并同意以上内容';
  private static readonly KEY_NOTICE_VERSION: string = 'noticeVersion';
  private static readonly KEY_NOTICE_ACCEPTED_AT: string = 'noticeAcceptedAt';
  private static noticeAcceptedCached: boolean = false;
  private static revision: number = 0;
  private static writes: Promise<void> = Promise.resolve();

  /** 纯函数计算生效状态，便于宿主同步与单元回归验证。 */
  static computeEffectiveStates(
    hasActiveOnlinePlugin: boolean,
    hasActiveSourceManager: boolean,
    noticeAccepted: boolean,
    hasActiveGatedPlugin: boolean = hasActiveOnlinePlugin
  ): OnlineReadingEffectiveState {
    return {
      webParseEnabled: hasActiveOnlinePlugin && noticeAccepted,
      sourceManagerEnabled: hasActiveSourceManager && noticeAccepted,
      noticePending: (hasActiveOnlinePlugin || hasActiveGatedPlugin) && !noticeAccepted
    };
  }

  /** 非界面代码用它判断在线阅读是否已由插件激活；界面用 @StorageProp('webParseEnabled')。 */
  static enabled(): boolean {
    return AppStorage.get<boolean>(WebParseSettingsStore.KEY) === true;
  }

  /** 是否已安装并启用书源管理器插件（如 io.qingye.booksource）。 */
  static sourceManagerEnabled(): boolean {
    return AppStorage.get<boolean>(WebParseSettingsStore.KEY_SOURCE_MANAGER) === true;
  }

  /** 本机是否已同意当前版本的在线内容扩展须知。 */
  static isNoticeAccepted(): boolean {
    return WebParseSettingsStore.noticeAcceptedCached ||
      AppStorage.get<boolean>(WebParseSettingsStore.KEY_NOTICE_ACCEPTED) === true;
  }

  /** 未启用在线源插件时，来自在线源的书不出现在书架、听书页等列表里；数据保留，重新启用插件后恢复。 */
  static visibleBook(origin: string): boolean {
    return WebParseSettingsStore.enabled() || origin === 'local';
  }

  /** 根据当前 PluginRegistry 已启用插件列表与须知确认状态刷新 AppStorage。 */
  static syncFromPlugins(): OnlineReadingEffectiveState {
    const registry = PluginRegistry.getInstance();
    const hasOnline = registry.hasActiveOnlineReadingPlugin();
    const hasManager = registry.hasActiveSourceManager();
    const hasGated = registry.hasActiveWebParseGatedPlugin();
    const state = WebParseSettingsStore.computeEffectiveStates(
      hasOnline,
      hasManager,
      WebParseSettingsStore.noticeAcceptedCached,
      hasGated
    );
    const prevWeb = AppStorage.get<boolean>(WebParseSettingsStore.KEY) === true;
    const prevAccepted = AppStorage.get<boolean>(WebParseSettingsStore.KEY_NOTICE_ACCEPTED) === true;
    AppStorage.setOrCreate(WebParseSettingsStore.KEY, state.webParseEnabled);
    AppStorage.setOrCreate(WebParseSettingsStore.KEY_SOURCE_MANAGER, state.sourceManagerEnabled);
    AppStorage.setOrCreate(WebParseSettingsStore.KEY_NOTICE_PENDING, state.noticePending);
    AppStorage.setOrCreate(WebParseSettingsStore.KEY_NOTICE_ACCEPTED, WebParseSettingsStore.noticeAcceptedCached);
    if (prevWeb !== state.webParseEnabled) {
      AppStorage.setOrCreate('shelfUpdateTime', Date.now());
    }
    // 须知确认状态决定带在线能力的插件算不算启用（listEnabled）。冷启动时插件清单常常先于须知读完，
    // 那时算出的底栏插件页签、轻应用列表不含这些插件；这里补发一次清单变化，让它们按新状态重算。
    // 放在写完 AppStorage 之后：订阅方回调里再进来时状态已一致，不会重复通知。
    if (prevAccepted !== WebParseSettingsStore.noticeAcceptedCached) {
      registry.notifyEnabledGateChanged();
    }
    return state;
  }

  static async load(context: Context): Promise<void> {
    const revision = WebParseSettingsStore.revision;
    const store = await preferences.getPreferences(context, WebParseSettingsStore.STORE_NAME);
    const noticeVersion = Number(await store.get(WebParseSettingsStore.KEY_NOTICE_VERSION, 0)) || 0;
    if (revision !== WebParseSettingsStore.revision) return;
    // 读到就先记下：插件清单若在下面等待期间读完，按清单汇总的结果（底栏插件页签等）从一开始就用对的须知状态。
    WebParseSettingsStore.noticeAcceptedCached = noticeVersion >= WebParseSettingsStore.NOTICE_VERSION;
    try {
      await PluginRegistry.getInstance().ensureInitialized();
    } catch (_) {}
    if (revision !== WebParseSettingsStore.revision) return;
    WebParseSettingsStore.syncFromPlugins();
  }

  /** 用户同意当前版本的须知。 */
  static accept(context: Context): Promise<void> {
    ++WebParseSettingsStore.revision;
    WebParseSettingsStore.noticeAcceptedCached = true;
    WebParseSettingsStore.syncFromPlugins();
    const write = WebParseSettingsStore.writes.then(async (): Promise<void> => {
      const store = await preferences.getPreferences(context, WebParseSettingsStore.STORE_NAME);
      await store.put(WebParseSettingsStore.KEY_NOTICE_VERSION, WebParseSettingsStore.NOTICE_VERSION);
      await store.put(WebParseSettingsStore.KEY_NOTICE_ACCEPTED_AT, Date.now());
      await store.flush();
    });
    WebParseSettingsStore.writes = write.catch(() => {});
    return write;
  }

  /** 暂不同意或主动关闭在线解析：自动停用已启用的在线源插件，保留已有书源与书籍数据。 */
  static async disable(_context: Context): Promise<void> {
    ++WebParseSettingsStore.revision;
    const registry = PluginRegistry.getInstance();
    await registry.ensureInitialized();
    for (const rec of registry.listAll()) {
      if (!rec.enabled) continue;
      // 与“须知待确认”的判定（hasActiveWebParseGatedPlugin）用同一个条件：只停书源类插件的话，
      // 带 source.read / webview.verify / 全域名的插件仍开着，须知会在每次启动时再弹出来。
      if (requiresWebParseGate(rec.manifest)) {
        await registry.setPluginEnabled(rec.manifest.id, false);
      }
    }
    WebParseSettingsStore.syncFromPlugins();
  }
}
