import { bundleManager, common, Context } from '@kit.AbilityKit';
import { pasteboard } from '@kit.BasicServicesKit';
import { cryptoFramework } from '@kit.CryptoArchitectureKit';
import { util } from '@kit.ArkTS';
import fs from '@ohos.file.fs';
import picker from '@ohos.file.picker';
import connection from '@ohos.net.connection';
import preferences from '@ohos.data.preferences';
import zlib from '@ohos.zlib';
import { promptAction, router, window } from '@kit.ArkUI';
import { webview } from '@kit.ArkWeb';
import { image } from '@kit.ImageKit';
import { camera, cameraPicker } from '@kit.CameraKit';
import { fileUri } from '@kit.CoreFileKit';
import { copyFile, saveDocuments, selectDocuments, selectImages } from '../../platform/Files';
import { ThemedDialog } from '../../utils/ThemedDialog';
import { ThemeRuntime } from '../../theme/ThemeRuntime';
import { shareFiles } from '../../platform/Share';
import {
  AnalyzeRule,
  Bookmark,
  BookSource,
  BudgetedRegexReplace,
  digestHashHex,
  HttpClient,
  HttpRequest,
  JsonPathEvaluator,
  NativeSourceInteraction
} from '@legado/sourceengine';
import {
  buildPluginShadowSourceUrl,
  getManifestShadowSourceEntries,
  matchesDomainAllowlist,
  parsePluginShadowSourceUrl,
  PluginAccountRouteTarget,
  PluginAccountSummary,
  PluginAesOptions,
  PluginAiColorRouteTarget,
  PluginAiColorSummary,
  PluginAiSubtitleRouteTarget,
  PluginAiSubtitleSummary,
  PluginAiSuperResRouteTarget,
  PluginAiSuperResSummary,
  PluginAiTranslateRouteTarget,
  PluginAiTranslateSummary,
  PluginAmbientAudioState,
  PluginAmbientPlaySpec,
  PluginAnnotationItem,
  PluginAnnotationListRequest,
  PluginAnnotationPage,
  PluginAnnotationUpdate,
  PluginAudioPlaySpec,
  PluginAudioPlayerState,
  PluginAudioTrackResolved,
  PluginAudioTrackSourceUpdate,
  PluginBookContext,
  PluginBookInfo,
  PluginChapterText,
  PluginBookmarkItem,
  PluginBottomBarState,
  PluginCastRouteTarget,
  PluginCastSummary,
  PluginEngineHost,
  PluginHostVersion,
  PluginEngineHostPort,
  PluginEyeTurnRouteTarget,
  PluginEyeTurnSummary,
  PluginFileStat,
  PluginHttpRequest,
  PluginContentTaskState,
  PluginNetworkState,
  PluginVerifyWebResult,
  buildPluginHomeTabId,
  PluginHttpResponse,
  PluginHttpStream,
  PluginInstallRequest,
  PluginInstallResult,
  PluginManagerRouteOptions,
  PluginManagerRouteTarget,
  PluginManifest,
  PluginMimoRouteTarget,
  PluginMimoSummary,
  PluginOpenUrlSpec,
  PluginPanelOpenSpec,
  PluginPickedFile,
  PluginPickedFolder,
  PluginPickedFolderFile,
  PluginPickFolderSpec,
  PluginPickFileSpec,
  PluginReadClipboardSpec,
  PluginReadingSessionPage,
  PluginReadingSessionsRequest,
  PluginReadingStats,
  PluginReadingStatsRequest,
  PluginRegistry,
  PluginSaveFileSpec,
  PluginShareSpec,
  PluginShelfPage,
  PluginShelfRequest,
  PluginSocket,
  PluginSocketOpenSpec,
  PluginSourceExploreFilter,
  PluginSourceExploreMenu,
  PluginSourceInfo,
  PluginSourceItemPage,
  PluginSourceRouteTarget,
  PluginSourceExploreOptions,
  PluginDomainGrantRequest,
  PluginFontChoice,
  PluginFontPickRequest,
  PluginSourceOpenRequest,
  PluginSourceSearchRequest,
  PluginSourceSummary,
  PluginSpeechRequest,
  PluginStyleRule,
  PluginStyleState,
  PluginTextQuote,
  PluginSpeechStart,
  PluginSpeechState,
  PluginSpeechVoice,
  PluginSummary,
  PluginSyncRouteTarget,
  PluginSyncRunResult,
  PluginSyncSummary,
  PluginTocEntry,
  PluginVerifyWebSpec,
  PluginLoginWebResult,
  PluginLoginWebSpec,
  PluginVideoPlaySpec,
  PluginVideoPlayerState,
  PluginVideoTrackResolved,
  PluginVideoTrackSourceUpdate
} from '@legado/pluginengine';
import { AppDatabase, BookAnnotationQuery } from '../../model/data/AppDatabase';
import { BookAnnotation, BookAnnotationAnchor, BookAnnotationStyles } from '../../model/reader/BookAnnotation';
import { ReadBookEngine } from '../book/ReadBookEngine';
import { HdsFeedback } from '../../utils/HdsFeedback';
import { HuksSecretStore } from '../../utils/HuksSecretStore';
import { ReaderAnnotationShare } from '../../utils/ReaderAnnotationShare';
import { ReaderHaptics } from '../../utils/ReaderHaptics';
import { ExploreResultCache } from '../../utils/ExploreResultCache';
import { WebParseSettingsStore } from '../../utils/WebParseSettingsStore';
import { PluginAccountBridge } from './PluginAccountBridge';
import { PluginContentBridge } from './PluginContentBridge';
import { PluginFolderScan, PluginFolderStat } from './PluginFolderScan';
import { PluginHttpTransport } from './PluginHttpTransport';
import { PluginLibraryBridge } from './PluginLibraryBridge';
import { PluginNetworkWatch } from './PluginNetworkWatch';
import { PluginPlaybackReporter } from './PluginPlaybackReporter';
import { PluginReaderSnapshot } from './PluginReaderSession';
import { PluginReaderSignals } from './PluginReaderSignals';
import { ReaderPreparedContentCache } from '../reader/ReaderPreparedContentCache';
import { MembershipThemeGuard } from '../../account/MembershipThemeGuard';
import { PluginAiFeaturesBridge } from './PluginAiFeaturesBridge';
import { PluginAnnotationEvents } from './PluginAnnotationEvents';
import { PluginAudioBridge } from './PluginAudioBridge';
import { PluginSpeechEvent, PluginSpeechSession } from './PluginSpeechSession';
import { PluginTtsVoiceCache } from './PluginTtsVoiceCache';
import { PluginCastReadingBridge } from './PluginCastReadingBridge';
import { PluginCloudSyncBridge } from './PluginCloudSyncBridge';
import { PluginMimoReadingBridge } from './PluginMimoReadingBridge';
import { PluginManagerBridge } from './PluginManagerBridge';
import { PluginOnlineReadingBridge } from './PluginOnlineReadingBridge';
import { PluginSourceAccessBridge } from './PluginSourceAccessBridge';
import { PluginHomeTabBridge } from './PluginHomeTabBridge';
import { PluginTicketStyleBridge } from './PluginTicketStyleBridge';
import { PluginVideoBridge } from './PluginVideoBridge';
import { PluginCookieJars } from './PluginCookieJar';
import { PluginDomainGrants } from './PluginDomainGrants';
import { PluginStyleRules } from './PluginStyleRules';

/** 返回 false 表示这一页现在接不了（被盖住等），交给下一个订阅者或宿主兜底。 */
export type PanelOpenListener = (spec: PluginPanelOpenSpec) => boolean | void;
export type PanelMessageListener = (data: Object | null) => void;
export type SearchEmitListener = (pluginId: string, items: Record<string, Object | null>[]) => void;

const REGISTRY_PREFS_NAME: string = 'qingye_plugin_registry_v1';
const KV_PREFS_PREFIX: string = 'qingye_plugin_kv_';
const SECRET_STORE_NAME: string = 'qingye_plugin_secrets_v1';
const SECRET_KEY_ALIAS: string = 'qingye_plugin_secret_master_v1';

interface ImageTranscodeTarget {
  ext: string;
  mime: string;
}

export class AppPluginHost implements PluginEngineHostPort {
  private static installedInstance: AppPluginHost | null = null;
  private static lastAnnotationTime: number = 0;
  /** 写在影子书源备注里：这一行是跟着插件停用的，插件再启用时一起打开。 */
  private static readonly SHADOW_OFF_MARK: string = ' · 已停用';
  private static uiAbilityContext: common.UIAbilityContext | null = null;
  private static panelOpenListeners: Set<PanelOpenListener> = new Set();
  /** 正在处理 ui.openPanel 的插件：同一插件一次只处理一个，防 handler 里再打开自己无限推页。 */
  private static panelOpening: Set<string> = new Set<string>();
  private static panelMsgListeners: Map<string, Set<PanelMessageListener>> = new Map();
  private static searchEmitListeners: Map<string, Set<SearchEmitListener>> = new Map();

  static setUiAbilityContext(context: common.UIAbilityContext | null): void {
    AppPluginHost.uiAbilityContext = context;
  }

  static async missingSources(manifest: PluginManifest): Promise<string[]> {
    return await AppPluginHost.installedInstance?.missingShadowSources(manifest) || [];
  }

  static getUiAbilityContext(): common.UIAbilityContext | null {
    return AppPluginHost.uiAbilityContext;
  }

  private readonly context: Context;
  private readonly secretStore: HuksSecretStore = new HuksSecretStore(SECRET_STORE_NAME, SECRET_KEY_ALIAS);
  private readonly httpClient: HttpClient = new HttpClient(20000);

  constructor(context: Context) {
    this.context = context;
  }

  static install(context: Context): void {
    const appCtx = context.getApplicationContext();
    const host = new AppPluginHost(appCtx);
    AppPluginHost.installedInstance = host;
    PluginEngineHost.install(host);
    AppStorage.setOrCreate('pluginRegistryRevision', 1);
    PluginRegistry.getInstance().subscribe((rev: number) => {
      AppStorage.setOrCreate('pluginRegistryRevision', rev);
      // 停用或卸载的插件，丢掉它手里的书源映射、进行中的搜索与结果令牌。
      PluginSourceAccessBridge.pruneDisabledPlugins();
    });
    PluginPlaybackReporter.install(`${appCtx.filesDir}/plugin_events`);
    PluginOnlineReadingBridge.install();
    PluginAccountBridge.install();
    PluginRegistry.getInstance().subscribe(() => {
      if (!PluginAccountBridge.isEnabled()) {
        // 用页面同一个上下文：会员主题的标记和主题设置都存在那边，拿应用级的读不到，主题撤不下来。
        MembershipThemeGuard.refresh(context).catch(() => {});
      }
    });
    PluginCloudSyncBridge.install();
    PluginMimoReadingBridge.install();
    PluginCastReadingBridge.install();
    PluginAiFeaturesBridge.install();
    PluginReaderSignals.setContentFallback((bookUrl: string, chapterIndex: number): void => {
      ReaderPreparedContentCache.forgetChapter(bookUrl, chapterIndex);
    });
    PluginHomeTabBridge.install(appCtx, (pluginId: string, data: Object | null): void => {
      host.postMessageToOpenPanel(pluginId, data);
    });
    PluginTicketStyleBridge.install();
    PluginManagerBridge.install((pluginId: string, data: Object | null): void => {
      host.postMessageToOpenPanel(pluginId, data);
    });
    PluginSpeechSession.install((pluginId: string, event: PluginSpeechEvent): void => {
      host.postMessageToOpenPanel(pluginId, event);
    });
    PluginAudioBridge.install(
      (): common.UIAbilityContext | null => AppPluginHost.getUiAbilityContext(),
      (pluginId: string, data: Object | null): void => {
        host.postMessageToOpenPanel(pluginId, data);
      }
    );
    PluginVideoBridge.install(
      appCtx,
      (pluginId: string, data: Object | null): void => {
        host.postMessageToOpenPanel(pluginId, data);
      }
    );
    PluginRegistry.getInstance().ensureInitialized().catch((err: Object) => {
      console.warn('[PluginHost] 初始化已安装插件失败:', err instanceof Error ? err.message : String(err));
    });
  }

  static subscribePanelOpen(fn: PanelOpenListener): () => void {
    AppPluginHost.panelOpenListeners.add(fn);
    return () => {
      AppPluginHost.panelOpenListeners.delete(fn);
    };
  }

  static subscribePanelMessages(pluginId: string, fn: PanelMessageListener): () => void {
    const set = AppPluginHost.panelMsgListeners.get(pluginId) || new Set<PanelMessageListener>();
    set.add(fn);
    AppPluginHost.panelMsgListeners.set(pluginId, set);
    return () => {
      const s = AppPluginHost.panelMsgListeners.get(pluginId);
      if (s) s.delete(fn);
    };
  }

  static registerSearchEmitSink(pluginId: string, fn: SearchEmitListener): () => void {
    const set = AppPluginHost.searchEmitListeners.get(pluginId) || new Set<SearchEmitListener>();
    set.add(fn);
    AppPluginHost.searchEmitListeners.set(pluginId, set);
    return () => {
      const current = AppPluginHost.searchEmitListeners.get(pluginId);
      if (current) {
        current.delete(fn);
        if (current.size === 0) {
          AppPluginHost.searchEmitListeners.delete(pluginId);
        }
      }
    };
  }

  static shadowBookSourceUrl(pluginId: string, sourceId: string = ''): string {
    return buildPluginShadowSourceUrl(pluginId, sourceId);
  }

  static pluginIdFromShadowUrl(sourceUrl: string): string {
    return parsePluginShadowSourceUrl(sourceUrl).pluginId;
  }

  pluginsRootDir(): string {
    return `${this.context.filesDir}/plugins`;
  }

  tempRootDir(): string {
    return `${this.context.cacheDir}/plugin_temp`;
  }

  platformName(): 'harmonyos' | 'node' {
    return 'harmonyos';
  }

  private hostVersionValue: PluginHostVersion | null = null;

  hostVersion(): PluginHostVersion {
    if (!this.hostVersionValue) {
      const info = bundleManager.getBundleInfoForSelfSync(bundleManager.BundleFlag.GET_BUNDLE_INFO_DEFAULT);
      this.hostVersionValue = { name: info.versionName || '', code: info.versionCode || 0 };
    }
    return this.hostVersionValue;
  }

  isDarkMode(): boolean {
    return AppStorage.get<boolean>('appDarkMode') === true;
  }

  isWebParseEnabled(): boolean {
    // 单个插件是否启用由 PluginRegistry 按 rec.enabled 判定；此处仅检查用户是否已确认使用须知，
    // 避免带 webview.verify 或通配域名的非书源插件（如 TTS）被强制绑定在线书源插件的启用状态。
    return WebParseSettingsStore.isNoticeAccepted();
  }

  async readFileBytes(absPath: string): Promise<Uint8Array> {
    const stat = await fs.stat(absPath);
    const fd = await fs.open(absPath, fs.OpenMode.READ_ONLY);
    try {
      const buf = new ArrayBuffer(stat.size);
      if (stat.size > 0) {
        await fs.read(fd.fd, buf);
      }
      return new Uint8Array(buf);
    } finally {
      await fs.close(fd);
    }
  }

  async readFileText(absPath: string): Promise<string> {
    const bytes = await this.readFileBytes(absPath);
    return util.TextDecoder.create('utf-8').decodeToString(bytes);
  }

  async writeFileBytes(absPath: string, data: Uint8Array): Promise<void> {
    const fd = await fs.open(absPath, fs.OpenMode.CREATE | fs.OpenMode.TRUNC | fs.OpenMode.WRITE_ONLY);
    try {
      if (data.byteLength > 0) {
        const copy = data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength);
        await fs.write(fd.fd, copy);
      }
    } finally {
      await fs.close(fd);
    }
  }

  async appendFileBytes(absPath: string, data: Uint8Array): Promise<void> {
    const fd = await fs.open(absPath, fs.OpenMode.CREATE | fs.OpenMode.APPEND | fs.OpenMode.WRITE_ONLY);
    try {
      if (data.byteLength > 0) {
        await fs.write(fd.fd, data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength));
      }
    } finally {
      await fs.close(fd);
    }
  }

  async writeFileText(absPath: string, text: string): Promise<void> {
    const encoded = new util.TextEncoder().encodeInto(text);
    await this.writeFileBytes(absPath, encoded);
  }

  async listDir(absPath: string): Promise<string[]> {
    return await fs.listFile(absPath);
  }

  async exists(absPath: string): Promise<boolean> {
    if (!absPath) return false;
    try {
      return await fs.access(absPath);
    } catch (_) {
      return false;
    }
  }

  async statPath(absPath: string): Promise<PluginFileStat | null> {
    if (!absPath) return null;
    try {
      const s = await fs.stat(absPath);
      const mtimeRaw = Number(s.mtime) || 0;
      return {
        exists: true,
        isDirectory: s.isDirectory(),
        size: Number(s.size) || 0,
        mtimeMs: mtimeRaw > 0 && mtimeRaw < 1_000_000_000_000 ? mtimeRaw * 1000 : mtimeRaw
      };
    } catch (_) {
      return null;
    }
  }

  async mkdirs(absPath: string): Promise<void> {
    if (!absPath || (await this.exists(absPath))) return;
    try {
      await fs.mkdir(absPath, true);
    } catch (e) {
      if (!(await this.exists(absPath))) {
        throw e instanceof Error ? e : new Error(String(e));
      }
    }
  }

  async removePath(absPath: string): Promise<void> {
    if (!(await this.exists(absPath))) return;
    const stat = await fs.stat(absPath);
    if (stat.isDirectory()) {
      await fs.rmdir(absPath);
    } else {
      await fs.unlink(absPath);
    }
  }

  private async copyPathRecursive(fromAbsPath: string, toAbsPath: string): Promise<void> {
    const stat = await fs.stat(fromAbsPath);
    if (stat.isDirectory()) {
      await this.mkdirs(toAbsPath);
      const children = await fs.listFile(fromAbsPath);
      for (const name of children) {
        await this.copyPathRecursive(`${fromAbsPath}/${name}`, `${toAbsPath}/${name}`);
      }
      return;
    }
    const slash = toAbsPath.lastIndexOf('/');
    if (slash > 0) {
      await this.mkdirs(toAbsPath.slice(0, slash));
    }
    await fs.copyFile(fromAbsPath, toAbsPath);
  }

  async renamePath(fromAbsPath: string, toAbsPath: string): Promise<void> {
    const slash = toAbsPath.lastIndexOf('/');
    if (slash > 0) {
      await this.mkdirs(toAbsPath.slice(0, slash));
    }
    try {
      await fs.rename(fromAbsPath, toAbsPath);
    } catch (_) {
      await this.copyPathRecursive(fromAbsPath, toAbsPath);
      await this.removePath(fromAbsPath);
    }
  }

  async extractZip(zipAbsPath: string, destDirAbsPath: string): Promise<void> {
    await this.mkdirs(destDirAbsPath);
    if (zipAbsPath.toLowerCase().endsWith('.zip')) {
      await zlib.decompressFile(zipAbsPath, destDirAbsPath);
      return;
    }
    await this.mkdirs(this.tempRootDir());
    const tempZip = `${this.tempRootDir()}/extract_${Date.now()}_${Math.floor(Math.random() * 100000)}.zip`;
    await fs.copyFile(zipAbsPath, tempZip);
    try {
      await zlib.decompressFile(tempZip, destDirAbsPath);
    } finally {
      await this.removePath(tempZip);
    }
  }

  async sha256Hex(data: Uint8Array): Promise<string> {
    const md = cryptoFramework.createMd('SHA256');
    await md.update({ data });
    const digest = await md.digest();
    let hex = '';
    for (let i = 0; i < digest.data.length; i++) {
      hex += digest.data[i].toString(16).padStart(2, '0');
    }
    return hex;
  }

  async verifyEd25519(publicKeySpki: Uint8Array, data: Uint8Array, signature: Uint8Array): Promise<boolean> {
    const generator = cryptoFramework.createAsyKeyGenerator('Ed25519');
    const keyPair = await generator.convertKey({ data: publicKeySpki }, null);
    const verifier = cryptoFramework.createVerify('Ed25519');
    await verifier.init(keyPair.pubKey);
    // Ed25519 不支持分段 update，整段数据交给 verify。
    return await verifier.verify({ data: data }, { data: signature });
  }

  async loadRegistryJson(): Promise<string> {
    const store = await preferences.getPreferences(this.context, REGISTRY_PREFS_NAME);
    const val = await store.get('registry_state', '');
    return typeof val === 'string' ? val : '';
  }

  async saveRegistryJson(rawJson: string): Promise<void> {
    const store = await preferences.getPreferences(this.context, REGISTRY_PREFS_NAME);
    await store.put('registry_state', rawJson);
    await store.flush();
  }

  private kvStoreName(pluginId: string): string {
    const safe = pluginId.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 48);
    return `${KV_PREFS_PREFIX}${safe}`;
  }

  async loadPluginKvJson(pluginId: string): Promise<string> {
    const store = await preferences.getPreferences(this.context, this.kvStoreName(pluginId));
    const val = await store.get('kv_blob', '');
    return typeof val === 'string' ? val : '';
  }

  async savePluginKvJson(pluginId: string, rawJson: string): Promise<void> {
    const store = await preferences.getPreferences(this.context, this.kvStoreName(pluginId));
    if (!rawJson) {
      await store.clear();
    } else {
      await store.put('kv_blob', rawJson);
    }
    await store.flush();
  }

  async getSecret(pluginId: string, key: string): Promise<string> {
    const res = await this.secretStore.read(this.context, `${pluginId}:${key}`);
    return res.value;
  }

  async setSecret(pluginId: string, key: string, value: string): Promise<void> {
    await this.secretStore.save(this.context, `${pluginId}:${key}`, value);
  }

  async clearPluginSecrets(pluginId: string): Promise<void> {
    const store = await preferences.getPreferences(this.context, SECRET_STORE_NAME);
    const all = await store.getAll() as Record<string, Object>;
    const prefix = `${pluginId}:`;
    let touched = false;
    for (const k of Object.keys(all)) {
      if (k.startsWith(prefix)) {
        await store.delete(k);
        touched = true;
      }
    }
    if (touched) await store.flush();
  }

  async clearPluginCookies(pluginId: string): Promise<void> {
    PluginCookieJars.clearPlugin(pluginId);
  }

  async setPluginStyleRules(pluginId: string, bookUrl: string, rules: PluginStyleRule[]): Promise<PluginStyleState> {
    await PluginStyleRules.set(pluginId, bookUrl, rules);
    return await this.getPluginStyleState(pluginId);
  }

  async getPluginStyleState(pluginId: string): Promise<PluginStyleState> {
    const snapshot = PluginLibraryBridge.snapshot();
    return PluginStyleRules.state(pluginId, snapshot ? snapshot.book : null);
  }

  async clearPluginStyleRules(pluginId: string): Promise<void> {
    await PluginStyleRules.clear(pluginId);
  }

  async pickPluginFont(spec: PluginFontPickRequest): Promise<PluginFontChoice | null> {
    const uiCtx = AppPluginHost.uiAbilityContext;
    if (!uiCtx) return null;
    const win = await window.getLastWindow(uiCtx);
    const dark = AppStorage.get<boolean>('appDarkMode') === true;
    const fonts = PluginStyleRules.installedFonts();
    const buttons: promptAction.Button[] = [{ text: '跟随正文', color: ThemeRuntime.accentColor(dark) }];
    for (const font of fonts) buttons.push({ text: font.sourceName, color: ThemeRuntime.accentColor(dark) });
    const target = spec.label ? `「${spec.label}」` : '它标出的文字';
    const hint = fonts.length > 0 ? '' : '。还没有导入字体，可以在阅读设置的「阅读字体」里导入';
    let picked = -1;
    try {
      picked = (await ThemedDialog.showActionMenu(win.getUIContext(), {
        title: `插件「${spec.pluginName}」请你为${target}选一款字体${hint}`,
        buttons: buttons as [promptAction.Button, promptAction.Button?, promptAction.Button?, promptAction.Button?,
          promptAction.Button?, promptAction.Button?]
      }, dark)).index;
    } catch (_) {
      return null;
    }
    if (picked <= 0 || picked > fonts.length) return picked === 0 ? { fontId: '', name: '跟随正文' } : null;
    const font = fonts[picked - 1];
    return { fontId: await PluginStyleRules.rememberFont(spec.pluginId, font), name: font.sourceName };
  }

  async clearPluginCookiesForUrl(pluginId: string, url: string): Promise<void> {
    PluginCookieJars.forPlugin(pluginId).removeCookie(url);
  }

  /** 放在系统缓存目录：不进备份，用户清理缓存时可以一起清掉。 */
  pluginCacheDir(pluginId: string): string {
    return `${this.context.cacheDir}/plugin_cache/${pluginId}`;
  }

  getPluginDomainGrants(pluginId: string): string[] {
    return PluginDomainGrants.list(pluginId);
  }

  async setPluginDomainGrants(pluginId: string, hosts: string[]): Promise<void> {
    await PluginDomainGrants.set(pluginId, hosts);
  }

  async confirmPluginDomainGrant(spec: PluginDomainGrantRequest): Promise<boolean> {
    const uiCtx = AppPluginHost.uiAbilityContext;
    if (!uiCtx) return false;
    const win = await window.getLastWindow(uiCtx);
    const dark = AppStorage.get<boolean>('appDarkMode') === true;
    const reasonLine = spec.reason ? `
用途：${spec.reason}` : '';
    const message = `插件「${spec.pluginName}」请求访问一个不在它清单里的网站：

${spec.host}${reasonLine}

` +
      '允许后，该插件之后可以向这个网站发送请求（会带上它在该站的登录信息），直到你在插件设置里撤销或卸载插件。' +
      '只在这是你自己填写或信任的地址时允许。';
    try {
      const picked = await ThemedDialog.showDialog(win.getUIContext(), {
        title: '允许访问新网站？',
        message: message,
        buttons: [
          { text: '不允许', color: ThemeRuntime.subTextColor(dark) },
          { text: '允许', color: ThemeRuntime.accentColor(dark), primary: true }
        ]
      }, dark);
      return picked.index === 1;
    } catch (_) {
      return false;
    }
  }

  async openHttpStream(pluginId: string, req: PluginHttpRequest): Promise<PluginHttpStream> {
    return await PluginHttpTransport.open(pluginId, req);
  }

  async openWebSocket(pluginId: string, spec: PluginSocketOpenSpec): Promise<PluginSocket> {
    return await PluginHttpTransport.openSocket(pluginId, spec);
  }

  async httpRequest(pluginId: string, req: PluginHttpRequest): Promise<PluginHttpResponse> {
    if (PluginHttpTransport.handles(req)) return await PluginHttpTransport.request(pluginId, req);
    const headers: Record<string, string> = {};
    if (req.headers) {
      for (const k of Object.keys(req.headers)) {
        headers[k] = req.headers[k];
      }
    }
    let bodyText: string | undefined;
    let bodyBuf: ArrayBuffer | undefined;

    if (req.bodyBytes) {
      bodyBuf = req.bodyBytes.buffer.slice(
        req.bodyBytes.byteOffset,
        req.bodyBytes.byteOffset + req.bodyBytes.byteLength
      ) as ArrayBuffer;
    } else if (typeof req.body === 'string') {
      bodyText = req.body;
    } else if (req.body && typeof req.body === 'object') {
      bodyText = JSON.stringify(req.body);
      if (!Object.keys(headers).some((h) => h.toLowerCase() === 'content-type')) {
        headers['Content-Type'] = 'application/json; charset=utf-8';
      }
    }

    const timeout = Math.min(Math.max(req.timeoutMs ?? 20000, 1000), 60000);
    // 可取消的请求单独用一个客户端：cancelAll 只断开它自己，不碰别的插件正在进行的请求。
    const cancel = req.cancel;
    const httpClient = cancel ? new HttpClient(20000) : this.httpClient;
    const httpReq: HttpRequest = {
      url: req.url,
      method: req.method || 'GET',
      headers,
      body: bodyText,
      bodyBytes: bodyBuf,
      connectTimeout: timeout,
      readTimeout: timeout,
      deadlineAt: Date.now() + timeout + 2000,
      cookieSource: `plugin://${pluginId}`,
      noTimeoutRetry: true,
      followRedirects: req.followRedirects !== false,
      useCookieJar: req.useCookieJar !== false,
      maxResponseBytes: req.maxBytes
    };
    if (!cancel) return await this.sendHttp(httpClient, httpReq, req);
    httpReq.cancelCheck = (): boolean => cancel.cancelled;
    const detach = cancel.onCancel((): void => httpClient.cancelAll());
    try {
      return await this.sendHttp(httpClient, httpReq, req);
    } finally {
      detach();
    }
  }

  private async sendHttp(httpClient: HttpClient, httpReq: HttpRequest, req: PluginHttpRequest): Promise<PluginHttpResponse> {
    if (req.truncateOnLimit === true || req.returnPartialOnTimeout === true) {
      const sliceLimit = req.maxBytes && req.maxBytes > 0 ? req.maxBytes : 256 * 1024;
      const sliceResp = await httpClient.executeStreamSlice(
        httpReq,
        sliceLimit,
        req.returnPartialOnTimeout === true
      );
      if (!sliceResp.success && sliceResp.statusCode === 0) {
        throw new Error(sliceResp.error || '网络请求失败');
      }
      if (req.responseType === 'bytes') {
        return {
          status: sliceResp.statusCode,
          headers: sliceResp.headers || {},
          text: '',
          bytes: sliceResp.data,
          finalUrl: sliceResp.finalUrl || sliceResp.url,
          truncated: sliceResp.truncated,
          bytesRead: sliceResp.bytesRead ?? sliceResp.data.byteLength,
          timedOut: sliceResp.timedOut
        };
      }
      const decodedText = sliceResp.data.byteLength > 0
        ? util.TextDecoder.create('utf-8', { ignoreBOM: true }).decodeToString(sliceResp.data)
        : '';
      return {
        status: sliceResp.statusCode,
        headers: sliceResp.headers || {},
        text: decodedText,
        finalUrl: sliceResp.finalUrl || sliceResp.url,
        truncated: sliceResp.truncated,
        bytesRead: sliceResp.bytesRead ?? sliceResp.data.byteLength,
        timedOut: sliceResp.timedOut
      };
    }

    if (req.responseType === 'bytes') {
      const binResp = await httpClient.executeBinary(httpReq, req.maxBytes && req.maxBytes > 0 ? req.maxBytes : 20 * 1024 * 1024);
      if (!binResp.success && binResp.statusCode === 0) {
        throw new Error(binResp.error || '网络请求失败');
      }
      return {
        status: binResp.statusCode,
        headers: binResp.headers || {},
        text: '',
        bytes: binResp.data,
        finalUrl: binResp.finalUrl || binResp.url
      };
    }

    const resp = await httpClient.execute(httpReq);
    if (!resp.success && resp.statusCode === 0) {
      throw new Error(resp.error || '网络请求失败');
    }
    return {
      status: resp.statusCode,
      headers: resp.headers || {},
      text: resp.body || '',
      finalUrl: resp.finalUrl || resp.url
    };
  }

  async resolveHostAddresses(host: string): Promise<string[]> {
    const list = await connection.getAddressesByName(host);
    return (list || []).map((item: connection.NetAddress): string => item.address).filter((a: string): boolean => !!a);
  }

  async cssSelect(html: string, rule: string, all: boolean): Promise<string | string[]> {
    const analyzer = new AnalyzeRule(html).setDeadline(2000).enableChainedReplacements();
    return all ? analyzer.getStringList(rule) : analyzer.getString(rule);
  }

  async xpathSelect(html: string, expr: string): Promise<string[]> {
    const normalized = expr.startsWith('@XPath:') || expr.startsWith('//') ? expr : `//${expr}`;
    const analyzer = new AnalyzeRule(html).setDeadline(2000);
    return analyzer.getStringList(normalized);
  }

  async jsonPathSelect(jsonText: string, expr: string): Promise<Object | null> {
    return JsonPathEvaluator.evaluate(jsonText, expr) as Object | null;
  }

  async regexTransform(text: string, pattern: string, replacement: string | null): Promise<string | string[]> {
    if (replacement !== null) {
      const replacer = new BudgetedRegexReplace(pattern, '', text.includes('\r'));
      return replacer.replace(text, replacement, Date.now() + 1500) ?? text;
    }
    const re = new RegExp(pattern, 'g');
    const matches: string[] = [];
    let m: RegExpExecArray | null;
    while ((m = re.exec(text)) !== null) {
      matches.push(m[1] !== undefined ? m[1] : m[0]);
      if (m[0].length === 0) re.lastIndex++;
      if (matches.length >= 10000) break;
    }
    return matches;
  }

  async digestHex(algorithm: string, data: Uint8Array): Promise<string> {
    const algUpper = algorithm.trim().toUpperCase().replace('-', '');
    if (algUpper === 'MD5' || algUpper === 'SHA1' || algUpper === 'SHA256' || algUpper === 'SHA512') {
      const md = cryptoFramework.createMd(algUpper);
      await md.update({ data });
      const out = await md.digest();
      let hex = '';
      for (let i = 0; i < out.data.length; i++) {
        hex += out.data[i].toString(16).padStart(2, '0');
      }
      return hex;
    }
    const text = util.TextDecoder.create('utf-8').decodeToString(data);
    return digestHashHex(algorithm, text);
  }

  async hmacHex(algorithm: string, key: Uint8Array, data: Uint8Array): Promise<string> {
    const algUpper = algorithm.trim().toUpperCase().replace('-', '');
    const symGen = cryptoFramework.createSymKeyGenerator('HMAC');
    const symKey = await symGen.convertKey({ data: key });
    const mac = cryptoFramework.createMac(algUpper);
    await mac.init(symKey);
    await mac.update({ data });
    const out = await mac.doFinal();
    let hex = '';
    for (let i = 0; i < out.data.length; i++) {
      hex += out.data[i].toString(16).padStart(2, '0');
    }
    return hex;
  }

  private decodeKeyOrIv(hex?: string, b64?: string, utf8?: string): Uint8Array {
    if (hex) {
      const clean = hex.trim();
      const out = new Uint8Array(Math.floor(clean.length / 2));
      for (let i = 0; i < out.length; i++) {
        out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16) || 0;
      }
      return out;
    }
    if (b64) {
      return new util.Base64Helper().decodeSync(b64.trim());
    }
    if (utf8) {
      return new util.TextEncoder().encodeInto(utf8);
    }
    return new Uint8Array(0);
  }

  private async runAes(options: PluginAesOptions, input: Uint8Array, encrypt: boolean): Promise<Uint8Array> {
    const keyBytes = this.decodeKeyOrIv(options.keyHex, options.keyBase64, options.keyUtf8);
    const bits = keyBytes.byteLength * 8;
    if (bits !== 128 && bits !== 192 && bits !== 256) {
      throw new Error(`AES 密钥长度必须为 16/24/32 字节（当前 ${keyBytes.byteLength}）`);
    }
    const mode = options.mode || 'CBC';
    const pad = options.padding || 'PKCS7';
    const algSpec = `AES${bits}|${mode}|${pad}`;
    const keyGen = cryptoFramework.createSymKeyGenerator(`AES${bits}`);
    const symKey = await keyGen.convertKey({ data: keyBytes });
    const cipher = cryptoFramework.createCipher(algSpec);
    if (mode === 'ECB') {
      await cipher.init(
        encrypt ? cryptoFramework.CryptoMode.ENCRYPT_MODE : cryptoFramework.CryptoMode.DECRYPT_MODE,
        symKey,
        null
      );
    } else {
      const ivBytes = this.decodeKeyOrIv(options.ivHex, options.ivBase64, options.ivUtf8);
      const params: cryptoFramework.IvParamsSpec = { algName: 'IvParamsSpec', iv: { data: ivBytes } };
      await cipher.init(
        encrypt ? cryptoFramework.CryptoMode.ENCRYPT_MODE : cryptoFramework.CryptoMode.DECRYPT_MODE,
        symKey,
        params
      );
    }
    const res = await cipher.doFinal({ data: input });
    return res.data;
  }

  async aesEncrypt(options: PluginAesOptions, plain: Uint8Array): Promise<Uint8Array> {
    return this.runAes(options, plain, true);
  }

  async aesDecrypt(options: PluginAesOptions, cipher: Uint8Array): Promise<Uint8Array> {
    return this.runAes(options, cipher, false);
  }

  base64Encode(data: Uint8Array): string {
    return new util.Base64Helper().encodeToStringSync(data);
  }

  base64Decode(b64: string): Uint8Array {
    return new util.Base64Helper().decodeSync(b64);
  }

  async getActiveBookContext(): Promise<PluginBookContext | null> {
    const snapshot = PluginLibraryBridge.snapshot();
    return snapshot ? await PluginLibraryBridge.withShelf(this.context, PluginLibraryBridge.contextOf(snapshot)) : null;
  }

  async getLastBookContext(allowShelf: boolean): Promise<PluginBookContext | null> {
    const last = await PluginLibraryBridge.lastContext(this.context, allowShelf);
    return last ? await PluginLibraryBridge.withShelf(this.context, last) : null;
  }

  async getBookToc(bookUrl: string, allowShelf: boolean): Promise<PluginTocEntry[]> {
    return await PluginLibraryBridge.toc(this.context, bookUrl, allowShelf);
  }

  async getBookInfo(bookUrl: string, allowShelf: boolean, pluginId: string): Promise<PluginBookInfo> {
    return await PluginLibraryBridge.info(this.context, bookUrl, allowShelf, pluginId);
  }

  async getChapterTexts(chapterIndexes: number[], bookUrl: string, allowShelf: boolean, masked: boolean): Promise<PluginChapterText[]> {
    return await PluginLibraryBridge.chapterTexts(this.context, chapterIndexes, bookUrl, allowShelf, masked);
  }

  async listShelfBooks(request: PluginShelfRequest, pluginId: string): Promise<PluginShelfPage> {
    return await PluginLibraryBridge.shelf(this.context, request, pluginId);
  }

  async getReadingStats(request: PluginReadingStatsRequest): Promise<PluginReadingStats> {
    return await PluginLibraryBridge.readingStats(this.context, request);
  }

  async getReadingSessions(request: PluginReadingSessionsRequest): Promise<PluginReadingSessionPage> {
    return await PluginLibraryBridge.readingSessions(this.context, request);
  }

  async openShelfBook(bookUrl: string, chapterIndex: number, quote: PluginTextQuote | null): Promise<boolean> {
    return await PluginLibraryBridge.openBook(this.context, bookUrl, chapterIndex, quote);
  }

  async isBookOnShelf(bookUrl: string, pluginId: string, allowAny: boolean): Promise<boolean> {
    return await PluginLibraryBridge.onShelf(this.context, bookUrl, pluginId, allowAny);
  }

  async getContentTask(pluginId: string, chapterIndex: number): Promise<PluginContentTaskState | null> {
    const snapshot = PluginLibraryBridge.snapshot();
    if (!snapshot) return null;
    return PluginContentBridge.taskState(pluginId, snapshot.book.bookUrl, chapterIndex < 0 ? snapshot.chapterIndex : chapterIndex);
  }

  async invalidateReaderContent(chapterIndex: number, pluginId: string, loaded: boolean = false): Promise<boolean> {
    const snapshot = PluginLibraryBridge.snapshot();
    if (!snapshot) return false;
    if (loaded) {
      const bookUrl = snapshot.book.bookUrl;
      const targets = new Set<number>(ReaderPreparedContentCache.chapters(bookUrl));
      targets.add(snapshot.chapterIndex);
      targets.forEach((index: number): void => PluginContentBridge.invalidateChapter(bookUrl, index, pluginId));
      return true;
    }
    const index = chapterIndex < 0 ? snapshot.chapterIndex : chapterIndex;
    if (index < 0 || index >= snapshot.chapters.length) return false;
    PluginContentBridge.invalidateChapter(snapshot.book.bookUrl, index, pluginId);
    return true;
  }

  async getBookAnnotations(chapterIndex: number, pluginId: string): Promise<PluginAnnotationItem[]> {
    const book = PluginLibraryBridge.snapshot()?.book;
    if (!book) return [];
    const db = AppDatabase.getInstance();
    await db.initWithContext(this.context);
    const rows = await db.getBookAnnotations(book.bookUrl);
    return rows
      .filter((a: BookAnnotation) => chapterIndex < 0 || a.chapterIndex === chapterIndex)
      .map((a: BookAnnotation): PluginAnnotationItem => AppPluginHost.annotationItem(a, pluginId));
  }

  async listAnnotations(request: PluginAnnotationListRequest, pluginId: string): Promise<PluginAnnotationPage> {
    const db = AppDatabase.getInstance();
    await db.initWithContext(this.context);
    const query = new BookAnnotationQuery();
    query.bookUrl = request.bookUrl;
    query.from = request.from;
    query.to = request.to;
    query.updatedSince = request.updatedSince;
    query.excerptOnly = request.excerptOnly;
    query.includeUnlisted = request.includeUnlisted;
    query.offset = request.offset;
    query.limit = request.limit;
    const page = await db.queryAnnotations(query);
    return {
      total: page.total,
      hasMore: request.offset + page.items.length < page.total,
      annotations: page.items.map((a: BookAnnotation, index: number): PluginAnnotationItem => {
        const item = AppPluginHost.annotationItem(a, pluginId);
        item.bookUrl = a.bookUrl;
        item.bookName = a.bookName;
        item.author = page.authors[index];
        return item;
      })
    };
  }

  private static annotationItem(a: BookAnnotation, pluginId: string): PluginAnnotationItem {
    return {
      id: `${a.id}`,
      chapterIndex: a.chapterIndex,
      chapterTitle: a.chapterName,
      selectedText: a.quote,
      noteText: a.note,
      color: a.color,
      createdAt: a.createTime || a.updateTime,
      updatedAt: a.updateTime || a.createTime,
      style: a.style,
      opacity: a.opacity,
      startOffset: a.start,
      endOffset: a.end,
      prefix: a.prefix,
      suffix: a.suffix,
      underlineWidth: a.lineWidth,
      excerpt: a.excerpt,
      listed: BookAnnotation.isListed(a),
      hidden: a.hidden,
      userEdited: a.userEdited,
      own: !!pluginId && a.sourcePluginId === pluginId,
      origin: PluginAnnotationEvents.originOf(a.sourcePluginId, pluginId)
    };
  }

  async addBookAnnotation(spec: Record<string, Object | null>, pluginId: string): Promise<boolean> {
    return (await this.addBookAnnotations([spec], pluginId))[0] !== '';
  }

  async addBookAnnotations(specs: Record<string, Object | null>[], pluginId: string): Promise<string[]> {
    const snapshot = PluginLibraryBridge.snapshot();
    const out: string[] = specs.map((): string => '');
    if (!snapshot) return out;
    const db = AppDatabase.getInstance();
    await db.initWithContext(this.context);
    const annotations: BookAnnotation[] = [];
    const positions: number[] = [];
    specs.forEach((spec: Record<string, Object | null>, index: number): void => {
      const annotation = this.annotationFromSpec(spec, snapshot, pluginId);
      if (!annotation.quote) return;
      annotations.push(annotation);
      positions.push(index);
    });
    if (annotations.length === 0) return out;
    const ids = await db.insertBookAnnotations(annotations);
    ids.forEach((id: number, index: number): void => {
      if (id > 0) out[positions[index]] = `${id}`;
      annotations[index].id = id;
    });
    PluginAnnotationEvents.changed(snapshot.book, 'add', annotations.filter((item: BookAnnotation) => item.id > 0), pluginId);
    PluginReaderSignals.emitAnnotationsChanged(snapshot.book.bookUrl);
    return out;
  }

  private annotationFromSpec(spec: Record<string, Object | null>, snapshot: PluginReaderSnapshot,
    pluginId: string): BookAnnotation {
    const ann = new BookAnnotation();
    ann.bookUrl = snapshot.book.bookUrl;
    ann.bookName = snapshot.book.name;
    const rawChapterIdx = spec['chapterIndex'];
    ann.chapterIndex = typeof rawChapterIdx === 'number' ? rawChapterIdx : snapshot.chapterIndex;
    ann.chapterName = String(spec['chapterTitle'] || snapshot.chapters[ann.chapterIndex]?.title || '');
    ann.quote = BookAnnotationAnchor.stripMarkers(String(spec['selectedText'] || spec['bookText'] || ''));
    ann.note = String(spec['noteText'] || spec['content'] || '');
    const color = BookAnnotationStyles.parseColor(String(spec['color'] || ''));
    ann.color = color[0];
    const rawOpacity = spec['opacity'];
    ann.opacity = BookAnnotationStyles.normalizeOpacity(typeof rawOpacity === 'number' ? rawOpacity : color[1]);
    ann.lineWidth = BookAnnotationStyles.normalizeLineWidth(Number(spec['underlineWidth']));
    ann.hidden = spec['listed'] === 'hidden';
    ann.listed = spec['listed'] !== false && !ann.hidden;
    ann.style = spec['style'] ? BookAnnotationStyles.normalizeStyle(String(spec['style'])) : BookAnnotationStyles.BACKGROUND;
    // 前后文用来在同样的句子出现多次时认准位置，取紧挨着原文的那一段。
    ann.prefix = AppPluginHost.annotationPrefix(spec['prefix']);
    ann.suffix = AppPluginHost.annotationSuffix(spec['suffix']);
    ann.sourcePluginId = pluginId;
    const rawStart = spec['startOffset'];
    const rawEnd = spec['endOffset'];
    ann.start = typeof rawStart === 'number' ? rawStart : 0;
    ann.end = typeof rawEnd === 'number' ? rawEnd : (ann.start + ann.quote.length);
    ann.excerpt = spec['excerpt'] === true;
    // 云同步和备份恢复把“同一本书、同一创建时间”当成同一条划线：连着写入的每条都要有自己的时间。
    AppPluginHost.lastAnnotationTime = Math.max(Date.now(), AppPluginHost.lastAnnotationTime + 1);
    ann.createTime = AppPluginHost.lastAnnotationTime;
    ann.updateTime = ann.createTime;
    return ann;
  }

  /** 占位符不是正文文字，去掉后再取紧挨着原文的那一段。 */
  private static annotationPrefix(value: Object | null | undefined): string {
    return BookAnnotationAnchor.stripMarkers(String(value || '')).slice(-BookAnnotationAnchor.CONTEXT_LENGTH);
  }

  private static annotationSuffix(value: Object | null | undefined): string {
    return BookAnnotationAnchor.stripMarkers(String(value || '')).slice(0, BookAnnotationAnchor.CONTEXT_LENGTH);
  }

  async updateBookAnnotations(updates: PluginAnnotationUpdate[], pluginId: string): Promise<boolean[]> {
    const book = PluginLibraryBridge.snapshot()?.book;
    if (!book) return updates.map((): boolean => false);
    const db = AppDatabase.getInstance();
    await db.initWithContext(this.context);
    const rows = new Map<string, BookAnnotation>();
    for (const item of await db.getBookAnnotations(book.bookUrl)) rows.set(`${item.id}`, item);
    const changed = new Map<number, BookAnnotation>();
    let excerpts = false;
    const result = updates.map((update: PluginAnnotationUpdate): boolean => {
      const row = rows.get(update.id);
      if (!row) return false;
      excerpts = excerpts || row.excerpt || update.patch['excerpt'] === true;
      this.patchAnnotation(row, update.patch);
      changed.set(row.id, row);
      return true;
    });
    if (changed.size === 0) return result;
    await db.updateBookAnnotations(Array.from(changed.values()));
    PluginAnnotationEvents.changed(book, 'update', Array.from(changed.values()), pluginId);
    PluginReaderSignals.emitAnnotationsChanged(book.bookUrl);
    if (excerpts) ReaderAnnotationShare.notifyExcerptsChanged();
    return result;
  }

  /** 只改 patch 里写了的字段。 */
  private patchAnnotation(row: BookAnnotation, patch: Record<string, Object | null>): void {
    const has = (key: string): boolean => patch[key] !== undefined && patch[key] !== null;
    const quote = has('selectedText') ? BookAnnotationAnchor.stripMarkers(String(patch['selectedText'])) : '';
    if (quote) row.quote = quote;
    if (has('noteText')) row.note = String(patch['noteText']);
    if (has('color')) {
      const color = BookAnnotationStyles.parseColor(String(patch['color']));
      row.color = color[0];
      row.opacity = BookAnnotationStyles.normalizeOpacity(color[1]);
    }
    if (typeof patch['opacity'] === 'number') row.opacity = BookAnnotationStyles.normalizeOpacity(patch['opacity'] as number);
    if (has('underlineWidth')) row.lineWidth = BookAnnotationStyles.normalizeLineWidth(Number(patch['underlineWidth']));
    if (has('style')) row.style = BookAnnotationStyles.normalizeStyle(String(patch['style']));
    if (has('prefix')) row.prefix = AppPluginHost.annotationPrefix(patch['prefix']);
    if (has('suffix')) row.suffix = AppPluginHost.annotationSuffix(patch['suffix']);
    if (typeof patch['startOffset'] === 'number') row.start = Math.max(0, Math.floor(patch['startOffset'] as number));
    if (typeof patch['endOffset'] === 'number') row.end = Math.floor(patch['endOffset'] as number);
    else if (quote || typeof patch['startOffset'] === 'number') row.end = row.start + row.quote.length;
    row.end = Math.max(row.start, row.end);
    if (typeof patch['excerpt'] === 'boolean') row.excerpt = patch['excerpt'] as boolean;
    if (typeof patch['listed'] === 'boolean' || patch['listed'] === 'hidden') {
      row.listed = patch['listed'] === true;
      // 读者改过的已经算读者留下的，插件重画时不能再藏起来。
      row.hidden = patch['listed'] === 'hidden' && !row.userEdited;
    }
    row.updateTime = Math.max(Date.now(), row.updateTime + 1);
  }

  async deleteBookAnnotation(id: string, pluginId: string): Promise<boolean> {
    return (await this.deleteBookAnnotations([id], pluginId)) > 0;
  }

  async deleteBookAnnotations(ids: string[], pluginId: string): Promise<number> {
    const book = PluginLibraryBridge.snapshot()?.book;
    if (!book) return 0;
    const wanted = new Set<string>(ids);
    const db = AppDatabase.getInstance();
    await db.initWithContext(this.context);
    const matched = (await db.getBookAnnotations(book.bookUrl))
      .filter((item: BookAnnotation) => wanted.has(`${item.id}`));
    if (matched.length === 0) return 0;
    await db.deleteBookAnnotationsById(matched.map((item: BookAnnotation): number => item.id));
    PluginAnnotationEvents.changed(book, 'delete', matched, pluginId);
    PluginReaderSignals.emitAnnotationsChanged(book.bookUrl);
    return matched.length;
  }

  async getBookBookmarks(): Promise<PluginBookmarkItem[]> {
    const book = PluginLibraryBridge.snapshot()?.book;
    if (!book) return [];
    const db = AppDatabase.getInstance();
    await db.initWithContext(this.context);
    const rows = await db.getBookmarks(book.bookUrl);
    return rows.map((b: Bookmark): PluginBookmarkItem => ({
      id: `${b.id}`,
      chapterIndex: b.chapterIndex,
      chapterTitle: b.chapterName,
      pageIndex: b.pageIndex,
      startPos: b.startPos,
      endPos: b.endPos,
      content: b.content,
      createdAt: b.createTime
    }));
  }

  async addBookBookmark(spec: Record<string, Object | null>): Promise<boolean> {
    const snapshot = PluginLibraryBridge.snapshot();
    if (!snapshot) return false;
    const book = snapshot.book;
    const db = AppDatabase.getInstance();
    await db.initWithContext(this.context);
    const bm = new Bookmark();
    bm.bookUrl = book.bookUrl;
    bm.bookName = book.name;
    bm.bookAuthor = book.author;
    const rawChapterIdx = spec['chapterIndex'];
    bm.chapterIndex = typeof rawChapterIdx === 'number' ? rawChapterIdx : snapshot.chapterIndex;
    bm.chapterName = String(spec['chapterTitle'] || snapshot.chapters[bm.chapterIndex]?.title || '');
    const rawPageIdx = spec['pageIndex'];
    bm.pageIndex = typeof rawPageIdx === 'number' ? rawPageIdx :
      (ReadBookEngine.get().book === book ? ReadBookEngine.get().curPos : Math.max(0, book.durChapterPos));
    const rawStart = spec['startPos'];
    const rawEnd = spec['endPos'];
    bm.startPos = typeof rawStart === 'number' ? rawStart : 0;
    bm.endPos = typeof rawEnd === 'number' ? rawEnd : bm.startPos;
    bm.content = String(spec['content'] || spec['bookText'] || bm.chapterName || '');
    bm.createTime = Date.now();
    await db.insertBookmark(bm);
    return true;
  }

  showToast(pluginName: string, message: string): void {
    const clean = message.trim();
    if (!clean) return;
    HdsFeedback.showToast(pluginName ? `${pluginName}：${clean}` : clean);
  }

  async openPluginPanel(spec: PluginPanelOpenSpec): Promise<void> {
    // 同一插件一次只处理一个打开请求：handler 里再调 ui.openPanel（包括打开自己）会无限套娃推页。
    if (AppPluginHost.panelOpening.has(spec.pluginId)) {
      console.warn('[AppPluginHost] openPanel ignored: another panel is opening', spec.pluginId, spec.panelPath);
      return;
    }
    AppPluginHost.panelOpening.add(spec.pluginId);
    // 不等面板真正打开：spec.handler 要再调一次插件，而 ui.openPanel 常在插件自己的 handler 里调用，
    // 在这里等它会让外层 handler 卡住等内层。
    this.resolveAndOpenPanel(spec).catch((err: Object): void => {
      console.warn('[AppPluginHost] openPanel failed:', spec.pluginId, spec.panelPath, String(err));
    }).finally((): void => {
      AppPluginHost.panelOpening.delete(spec.pluginId);
    });
  }

  /** 有 handler 时先跑一次，把它返回的对象当面板初始数据（与插件管理里 tools 入口一致），再交给订阅页或兜底页。 */
  private async resolveAndOpenPanel(spec: PluginPanelOpenSpec): Promise<void> {
    let initialData: Object | null = spec.initialData ?? null;
    const rec = PluginRegistry.getInstance().getPlugin(spec.pluginId);
    if (spec.handler && rec && rec.manifest.runtime !== 'html') {
      const payload: Record<string, Object> = {};
      if (initialData && typeof initialData === 'object') {
        const base = initialData as Record<string, Object>;
        for (const key of Object.keys(base)) payload[key] = base[key];
      }
      try {
        const res = await PluginRegistry.getInstance().invokePlugin<Object | null>(spec.pluginId, spec.handler,
          payload, { cpuTimeoutMs: 4000, wallTimeoutMs: 30000, interactive: spec.background !== true });
        if (res.data && typeof res.data === 'object') initialData = res.data;
      } catch (_) {
        // handler 失败照样打开面板，用调用方给的 data。
      }
    }
    spec.initialData = initialData;
    // 指定全屏或页签面板时不交给当前页的弹层。
    if (spec.presentation !== 'page' && !spec.tabId) {
      let handled = false;
      for (const fn of AppPluginHost.panelOpenListeners) {
        try {
          if (fn(spec) !== false) handled = true;
        } catch (_) {}
      }
      if (handled) return;
    }
    // 后台管道（内容源 handler 等）发起的不兜底推页：不能在用户没点的时候盖住当前页面。
    if (spec.background === true) {
      console.warn('[AppPluginHost] openPanel from background ignored (no subscribed page):', spec.pluginId);
      return;
    }
    // 首页页签、轻应用半屏/全屏页都没订阅：以前什么也不发生却返回 true，现在推一页全屏面板兜底。
    await router.pushUrl({
      url: 'pages/PluginMiniAppPage',
      params: {
        tabFullId: spec.tabId ? buildPluginHomeTabId(spec.pluginId, spec.tabId) : '',
        pluginId: spec.pluginId,
        panelPath: spec.panelPath,
        panelTitle: spec.title || '',
        navigationStyle: spec.navigationStyle || 'default',
        capsule: spec.capsule !== false,
        statusBar: spec.statusBar || 'auto',
        backgroundStyle: spec.backgroundStyle || 'opaque',
        initialDataJson: JSON.stringify(initialData ?? {})
      }
    });
  }

  postMessageToOpenPanel(pluginId: string, data: Object | null): void {
    const set = AppPluginHost.panelMsgListeners.get(pluginId);
    if (!set) return;
    for (const fn of set) {
      try {
        fn(data);
      } catch (_) {}
    }
  }

  emitSearchBatch(pluginId: string, items: Record<string, Object | null>[]): void {
    const sinks = AppPluginHost.searchEmitListeners.get(pluginId);
    if (!sinks) return;
    for (const sink of sinks) {
      try {
        sink(pluginId, items);
      } catch (_) {}
    }
  }

  registerSearchEmitSink(pluginId: string, fn: SearchEmitListener): () => void {
    return AppPluginHost.registerSearchEmitSink(pluginId, fn);
  }

  async openVerifyWeb(pluginId: string, spec: PluginVerifyWebSpec): Promise<string> {
    const result = await this.openVerifyWebDetail(pluginId, spec);
    if (result.error) throw new Error(result.error);
    return result.html;
  }

  async openVerifyWebDetail(pluginId: string, spec: PluginVerifyWebSpec): Promise<PluginVerifyWebResult> {
    const handler = NativeSourceInteraction.handler();
    if (!handler) {
      throw new Error('当前环境无法打开网页验证窗口');
    }
    AppStorage.setOrCreate('pendingVerificationCallbackPrefix', spec.callbackUrlPrefix || '');
    AppStorage.setOrCreate('pendingVerificationWaitSelector', spec.waitForSelector || '');
    AppStorage.setOrCreate('pluginVerifyWebInfo', '');
    const targets = AppPluginHost.verifyCookieTargets(pluginId, [spec.url]);
    AppPluginHost.beginIsolatedWindow(targets);
    const result: PluginVerifyWebResult = { completed: false, html: '', finalUrl: '', userAgent: '', cookies: {} };
    let imported: Map<string, Record<string, string>> = new Map<string, Record<string, string>>();
    try {
      const res = await handler.openBrowser({
        sourceUrl: AppPluginHost.shadowBookSourceUrl(pluginId),
        sourceName: spec.title || pluginId,
        url: spec.url,
        title: spec.title || '网页验证'
      }, true);
      result.completed = !res.error;
      result.html = res.body || '';
      if (res.error) result.error = res.error;
    } finally {
      AppStorage.setOrCreate('pendingVerificationCallbackPrefix', '');
      AppStorage.setOrCreate('pendingVerificationWaitSelector', '');
      // 验证窗口是无痕会话；插件请求用自己的分库，把窗口里得到的 Cookie 记到插件名下，
      // 否则 Cloudflare 放行、站点登录对插件后续请求都不生效。
      imported = AppPluginHost.endIsolatedWindow(pluginId, targets);
    }
    const seen = imported.get(AppPluginHost.cookieTargetOf(spec.url));
    if (seen) result.cookies = seen;
    try {
      const info = JSON.parse(AppStorage.get<string>('pluginVerifyWebInfo') || '{}') as Record<string, string>;
      result.finalUrl = info['url'] || '';
      result.userAgent = info['userAgent'] || '';
    } catch (_) {}
    AppStorage.setOrCreate('pluginVerifyWebInfo', '');
    return result;
  }

  networkState(): PluginNetworkState {
    return PluginNetworkWatch.current();
  }

  haptic(strength: 'light' | 'heavy'): void {
    if (strength === 'heavy') {
      ReaderHaptics.uiThud();
    } else {
      ReaderHaptics.uiTick();
    }
  }

  async speechSpeak(pluginId: string, request: PluginSpeechRequest): Promise<PluginSpeechStart> {
    return PluginSpeechSession.speak(pluginId, request);
  }

  speechStop(pluginId: string): boolean {
    return PluginSpeechSession.stop(pluginId);
  }

  speechState(pluginId: string): PluginSpeechState {
    return PluginSpeechSession.state(pluginId);
  }

  async speechVoices(pluginId: string): Promise<PluginSpeechVoice[]> {
    return PluginSpeechSession.voices(pluginId);
  }

  refreshTtsVoices(pluginId: string): boolean {
    return PluginTtsVoiceCache.refreshPlugin(pluginId);
  }

  pluginCookieNames(pluginId: string, url: string): string[] {
    return PluginCookieJars.forPlugin(pluginId).getCookie(url).split(';')
      .map((pair: string): string => pair.split('=')[0].trim())
      .filter((name: string): boolean => name.length > 0);
  }

  /**
   * ui.loginWeb：与 verifyWeb 同一个登录窗口，结束后把窗口里的 Cookie 导入插件 Cookie 库（只导白名单主机），
   * 再从插件库里读出 cookieUrl 可见的 Cookie；页面存储值由窗口在结束时读好放在 AppStorage。
   * 只按插件点名的键过滤、核对结束页白名单由引擎守卫做。
   */
  async openLoginWeb(pluginId: string, spec: PluginLoginWebSpec): Promise<PluginLoginWebResult> {
    const handler = NativeSourceInteraction.handler();
    if (!handler) {
      throw new Error('当前环境无法打开登录窗口');
    }
    AppStorage.setOrCreate('pendingVerificationCallbackPrefix', spec.callbackUrlPrefix || '');
    AppStorage.setOrCreate('pendingPluginLoginStorageKeys', JSON.stringify(spec.storageKeys));
    AppStorage.setOrCreate('pluginLoginWebStorage', '');
    const targets = AppPluginHost.verifyCookieTargets(pluginId, [spec.url, spec.cookieUrl]);
    AppPluginHost.beginIsolatedWindow(targets);
    let completed = false;
    let imported: Map<string, Record<string, string>> = new Map<string, Record<string, string>>();
    let error = '';
    try {
      const res = await handler.openBrowser({
        sourceUrl: AppPluginHost.shadowBookSourceUrl(pluginId),
        sourceName: spec.pluginName || pluginId,
        url: spec.url,
        title: spec.title
      }, true);
      completed = !res.error;
      error = res.error || '';
    } finally {
      AppStorage.setOrCreate('pendingVerificationCallbackPrefix', '');
      AppStorage.setOrCreate('pendingPluginLoginStorageKeys', '');
      imported = AppPluginHost.endIsolatedWindow(pluginId, targets);
    }
    let storageUrl = '';
    const storage: Record<string, string> = {};
    const rawStorage = AppStorage.get<string>('pluginLoginWebStorage') || '';
    AppStorage.setOrCreate('pluginLoginWebStorage', '');
    if (rawStorage) {
      try {
        const parsed = JSON.parse(rawStorage) as Record<string, Object>;
        storageUrl = typeof parsed['url'] === 'string' ? parsed['url'] as string : '';
        const values = parsed['values'];
        if (values && typeof values === 'object') {
          const record = values as Record<string, Object>;
          for (const key of Object.keys(record)) {
            if (typeof record[key] === 'string') storage[key] = record[key] as string;
          }
        }
      } catch (_) {}
    }
    // 登录窗口是无痕会话：返回的只可能是用户在这个窗口里登录得到的 Cookie，应用内其他登录态它看不到。
    const cookies: Record<string, string> = {};
    const cookieTarget = AppPluginHost.cookieTargetOf(spec.cookieUrl || spec.url);
    const changed = imported.get(cookieTarget);
    if (changed) {
      for (const name of Object.keys(changed)) cookies[name] = changed[name];
    }
    const result: PluginLoginWebResult = {
      completed: completed,
      finalUrl: /^https?:\/\//i.test(storageUrl) ? storageUrl : '',
      cookies: cookies,
      storage: storage,
      storageUrl: /^https?:\/\//i.test(storageUrl) ? storageUrl : ''
    };
    if (error) result.error = error;
    return result;
  }

  /**
   * 只导入验证地址所在主机，以及清单里与它同站（末两级域名相同）的精确域名的 Cookie；通配域名无法枚举，不导入。
   * 每个主机都要在插件的 domains 白名单内（打开验证窗口前引擎已校验过起始地址，这里再兜一次底），
   * 不能借验证窗口把白名单外站点的登录 Cookie 带进插件。
   */
  private static verifyCookieTargets(pluginId: string, urls: string[]): string[] {
    const targets: string[] = [];
    const rec = PluginRegistry.getInstance().getPlugin(pluginId);
    const domains: string[] = rec ? PluginDomainGrants.effectiveDomains(rec.manifest) : [];
    for (const url of urls) {
      const host = AppPluginHost.hostOf(url);
      if (!host || !matchesDomainAllowlist(host, domains)) continue;
      const site = host.split('.').slice(-2).join('.');
      const own = `https://${host}/`;
      if (targets.indexOf(own) < 0) targets.push(own);
      for (const domain of domains) {
        const clean = domain.trim().toLowerCase().replace(/:\d+$/, '');
        if (!clean || clean.includes('*') || clean === host) continue;
        const target = `https://${clean}/`;
        if ((clean === site || clean.endsWith(`.${site}`)) && targets.indexOf(target) < 0) targets.push(target);
      }
    }
    return targets;
  }

  private static cookieTargetOf(url: string): string {
    const host = AppPluginHost.hostOf(url);
    return host ? `https://${host}/` : '';
  }

  /**
   * 插件验证 / 登录窗口用无痕会话：打开前清空无痕 Cookie 与页面存储（HTML 面板、评论页等无痕页面都关了 DOM 存储，
   * 也不保存外站 Cookie），窗口看不到应用里书源登录或其他插件留下的登录态，插件也拿不到它们。
   */
  private static beginIsolatedWindow(targets: string[]): void {
    AppPluginHost.resetIsolatedBrowserData();
    AppStorage.setOrCreate('pluginIsolatedCookies', '');
    AppStorage.setOrCreate('pendingPluginCookieTargets', JSON.stringify(targets));
    AppStorage.setOrCreate('pendingPluginIsolatedBrowser', '1');
  }

  /** 窗口结束：导入窗口交回的 Cookie（窗口没交回时直接读无痕库兜底），再把无痕会话清干净。 */
  private static endIsolatedWindow(pluginId: string, targets: string[]): Map<string, Record<string, string>> {
    AppStorage.setOrCreate('pendingPluginIsolatedBrowser', '');
    AppStorage.setOrCreate('pendingPluginCookieTargets', '');
    let captured: Record<string, Object> = {};
    const raw = AppStorage.get<string>('pluginIsolatedCookies') || '';
    AppStorage.setOrCreate('pluginIsolatedCookies', '');
    try {
      if (raw) captured = JSON.parse(raw) as Record<string, Object>;
    } catch (_) {
      captured = {};
    }
    const result = AppPluginHost.importWindowCookies(pluginId, targets, captured);
    AppPluginHost.resetIsolatedBrowserData();
    return result;
  }

  private static resetIsolatedBrowserData(): void {
    try {
      webview.WebCookieManager.clearAllCookiesSync(true);
    } catch (_) {}
    try {
      webview.WebStorage.deleteAllData(true);
    } catch (_) {}
  }

  private static isolatedCookieText(captured: Record<string, Object>, target: string, scheme: string): string {
    const entry = captured[target];
    if (entry && typeof entry === 'object') {
      const value = (entry as Record<string, Object>)[scheme];
      if (typeof value === 'string') return value as string;
    }
    try {
      const url = scheme === 'http' ? target.replace(/^https:/, 'http:') : target;
      return webview.WebCookieManager.fetchCookieSync(url, true) || '';
    } catch (_) {
      return '';
    }
  }

  private static parseCookiePairs(pairs: string): Record<string, string> {
    const out: Record<string, string> = {};
    for (const item of (pairs || '').split(';')) {
      const index = item.indexOf('=');
      if (index <= 0) continue;
      const name = item.substring(0, index).trim();
      if (name && out[name] === undefined) out[name] = item.substring(index + 1).trim();
    }
    return out;
  }

  /**
   * 把无痕窗口里目标主机可见的 Cookie 导入插件 Cookie 库（只认宿主给出的白名单目标），返回各目标导入了哪些。
   * 只在 https 下可见的标成 Secure。
   */
  private static importWindowCookies(pluginId: string, targets: string[],
    captured: Record<string, Object>): Map<string, Record<string, string>> {
    const result: Map<string, Record<string, string>> = new Map<string, Record<string, string>>();
    try {
      const jar = PluginCookieJars.forPlugin(pluginId);
      for (const target of targets) {
        const now = AppPluginHost.parseCookiePairs(AppPluginHost.isolatedCookieText(captured, target, 'https'));
        const plain = AppPluginHost.parseCookiePairs(AppPluginHost.isolatedCookieText(captured, target, 'http'));
        const parts: string[] = [];
        const secureNames: string[] = [];
        for (const name of Object.keys(now)) {
          parts.push(`${name}=${now[name]}`);
          if (plain[name] === undefined) secureNames.push(name);
        }
        if (parts.length === 0) continue;
        jar.importPairs(target, parts.join('; '), secureNames);
        result.set(target, now);
      }
    } catch (error) {
      console.warn('[AppPluginHost] import verify cookies failed:', pluginId, String(error));
    }
    return result;
  }

  private static hostOf(url: string): string {
    const match = (url || '').match(/^https?:\/\/(?:[^@\/?#]*@)?([^\/?#:]+)/i);
    return match ? match[1].toLowerCase() : '';
  }

  /**
   * 返回书源库是否有改动；没变的影子书源不再重写，避免冷启动时每次都写库。
   * 用户在书源管理、搜索结果里改过的分组和单独禁用的书源保持原样：插件停用时在备注里写“已停用”，
   * 行是关着的、备注却没写，就是用户自己关的。
   */
  async syncShadowBookSource(manifest: PluginManifest, enabled: boolean): Promise<boolean> {
    const entries = getManifestShadowSourceEntries(manifest);
    const db = AppDatabase.getInstance();
    await db.initWithContext(this.context);
    const activeUrls: Set<string> = new Set();
    const changedUrls: string[] = [];
    const now = Date.now();
    for (const entry of entries) {
      const cs = entry.contribution;
      const url = entry.shadowUrl;
      activeUrls.add(url);
      const existing = await db.getBookSource(url);
      const nextName = cs.name || manifest.name;
      const nextGroup = existing ? (existing.bookSourceGroup || '') : (cs.group || '插件');
      const nextComment = `[${manifest.runtime.toUpperCase()} 插件 v${manifest.version}${enabled ? '' : AppPluginHost.SHADOW_OFF_MARK}] ` +
        manifest.description;
      const switchedOffByUser = enabled && !!existing && !existing.enabled &&
        !(existing.bookSourceComment || '').split(']')[0].endsWith(AppPluginHost.SHADOW_OFF_MARK);
      const nextEnabled = enabled && !switchedOffByUser;
      // 与 NativeSourceSpec.bookSourceType 一致：1=有声、2=漫画、0=文本/视频（3 在 Legado 中是 WEB_FILE，非视频；视频通过书籍变量 tab="video" 识别）。
      const nextType = cs.mediaType === 'audio' ? 1 : (cs.mediaType === 'comic' ? 2 : 0);
      // hasExplore 只决定发现页展示（enabledExplore）；只要声明了 explore handler 就保留发现地址，
      // 这样 hasExplore: false 的源不进发现页，插件面板仍能用 source.exploreMenus / explore 取菜单与列表。
      const nextEnabledExplore = Boolean(enabled && cs.hasExplore);
      const nextExploreUrl = cs.handlers.explore ? '插件分类::plugin://explore' : '';
      const changed = !existing ||
        existing.bookSourceName !== nextName ||
        existing.bookSourceGroup !== nextGroup ||
        existing.bookSourceComment !== nextComment ||
        existing.bookSourceType !== nextType ||
        existing.enabled !== nextEnabled ||
        existing.enabledExplore !== nextEnabledExplore ||
        existing.exploreUrl !== nextExploreUrl;
      if (!changed) continue;
      const source = existing || new BookSource();
      source.bookSourceUrl = url;
      source.bookSourceName = nextName;
      source.bookSourceGroup = nextGroup;
      source.bookSourceComment = nextComment;
      source.bookSourceType = nextType;
      source.enabled = nextEnabled;
      source.enabledExplore = nextEnabledExplore;
      source.exploreUrl = nextExploreUrl;
      source.lastUpdateTime = now;
      await db.insertBookSource(source);
      changedUrls.push(url);
    }
    // 只查这个插件前缀下的书源地址，不再把全部书源（含 jsLib 等大字段）读进内存。
    const ownUrls = await db.getBookSourceUrlsWithPrefix(AppPluginHost.shadowBookSourceUrl(manifest.id));
    for (const ownUrl of ownUrls) {
      const parsed = parsePluginShadowSourceUrl(ownUrl || '');
      if (parsed.pluginId === manifest.id && !activeUrls.has(ownUrl)) {
        await db.deleteBookSource(ownUrl);
        changedUrls.push(ownUrl);
      }
    }
    if (changedUrls.length > 0) {
      await ExploreResultCache.invalidateSources(this.context, changedUrls);
    }
    return changedUrls.length > 0;
  }

  /** 清单里声明了、书源库里却没有的内容源名称（被用户在书源管理里删了）。 */
  async missingShadowSources(manifest: PluginManifest): Promise<string[]> {
    const db = AppDatabase.getInstance();
    await db.initWithContext(this.context);
    const names: string[] = [];
    for (const entry of getManifestShadowSourceEntries(manifest)) {
      if (!await db.getBookSource(entry.shadowUrl)) names.push(entry.contribution.name || manifest.name);
    }
    return names;
  }

  async restorePluginSources(pluginId: string): Promise<number> {
    const registry = PluginRegistry.getInstance();
    const record = registry.getPlugin(pluginId);
    if (!record || !record.enabled) return 0;
    const missing = await this.missingShadowSources(record.manifest);
    if (missing.length === 0) return 0;
    await this.syncShadowBookSource(record.manifest, true);
    registry.notifySourcesChanged();
    return missing.length;
  }

  async removeShadowBookSource(pluginId: string): Promise<void> {
    const db = AppDatabase.getInstance();
    await db.initWithContext(this.context);
    const allSources = await db.getAllBookSources();
    const removedUrls: string[] = [];
    for (const existing of allSources) {
      const parsed = parsePluginShadowSourceUrl(existing.bookSourceUrl || '');
      if (parsed.pluginId === pluginId) {
        await db.deleteBookSource(existing.bookSourceUrl);
        removedUrls.push(existing.bookSourceUrl);
      }
    }
    if (removedUrls.length === 0) {
      const fallbackUrl = AppPluginHost.shadowBookSourceUrl(pluginId);
      const existingFallback = await db.getBookSource(fallbackUrl);
      await db.deleteBookSource(fallbackUrl);
      if (existingFallback) removedUrls.push(fallbackUrl);
    }
    if (removedUrls.length > 0) {
      await ExploreResultCache.invalidateSources(this.context, removedUrls);
    }
  }

  async getSourceSummary(): Promise<PluginSourceSummary> {
    return PluginOnlineReadingBridge.getSourceSummary(this.context);
  }

  async openSourceRoute(target: PluginSourceRouteTarget): Promise<boolean> {
    return PluginOnlineReadingBridge.openSourceRoute(target);
  }

  async openGlobalSearch(keyword: string): Promise<boolean> {
    return PluginOnlineReadingBridge.openGlobalSearch(keyword);
  }

  async invalidatePluginContentSources(pluginId: string, sourceUrls: string[]): Promise<void> {
    await PluginSourceAccessBridge.invalidateContentSources(this.context, pluginId, sourceUrls);
  }

  async getPluginSummary(): Promise<PluginSummary> {
    return PluginManagerBridge.getSummary();
  }

  async openPluginManagerRoute(
    callerPluginId: string,
    callerPluginName: string,
    target: PluginManagerRouteTarget,
    options?: PluginManagerRouteOptions
  ): Promise<boolean> {
    return PluginManagerBridge.openRoute(callerPluginId, callerPluginName, target, options);
  }

  async requestPluginInstall(req: PluginInstallRequest): Promise<PluginInstallResult> {
    return PluginManagerBridge.requestInstall(this.context, req);
  }

  async listPluginSources(pluginId: string): Promise<PluginSourceInfo[]> {
    return PluginSourceAccessBridge.listSources(this.context, pluginId);
  }

  async getPluginSourceExploreMenus(pluginId: string, sourceId: string): Promise<PluginSourceExploreMenu[]> {
    return PluginSourceAccessBridge.exploreMenus(this.context, pluginId, sourceId);
  }

  async getPluginSourceExploreFilters(pluginId: string, sourceId: string): Promise<PluginSourceExploreFilter[]> {
    return PluginSourceAccessBridge.exploreFilters(this.context, pluginId, sourceId);
  }

  async setPluginSourceExploreFilter(pluginId: string, sourceId: string, title: string,
    option: string): Promise<PluginSourceExploreFilter[]> {
    return PluginSourceAccessBridge.setExploreFilter(this.context, pluginId, sourceId, title, option);
  }

  async explorePluginSource(pluginId: string, sourceId: string, menuId: string,
    page: number, options?: PluginSourceExploreOptions): Promise<PluginSourceItemPage> {
    return PluginSourceAccessBridge.explore(this.context, pluginId, sourceId, menuId, page, options);
  }

  async searchPluginSources(pluginId: string, request: PluginSourceSearchRequest): Promise<PluginSourceItemPage> {
    return PluginSourceAccessBridge.search(this.context, pluginId, request);
  }

  async openPluginSourceBook(pluginId: string, request: PluginSourceOpenRequest): Promise<boolean> {
    return PluginSourceAccessBridge.openBook(this.context, pluginId, request);
  }

  async getSyncSummary(): Promise<PluginSyncSummary> {
    return PluginCloudSyncBridge.getSyncSummary(this.context);
  }

  async openSyncRoute(target: PluginSyncRouteTarget): Promise<boolean> {
    return PluginCloudSyncBridge.openSyncRoute(target);
  }

  async triggerSyncNow(): Promise<PluginSyncRunResult> {
    return PluginCloudSyncBridge.triggerSyncNow(this.context);
  }

  async getAccountSummary(): Promise<PluginAccountSummary> {
    return PluginAccountBridge.getAccountSummary(this.context);
  }

  async openAccountRoute(target: PluginAccountRouteTarget): Promise<boolean> {
    return PluginAccountBridge.openAccountRoute(target);
  }

  async logoutAccount(): Promise<boolean> {
    return PluginAccountBridge.logout(this.context);
  }

  async getMimoSummary(): Promise<PluginMimoSummary> {
    return PluginMimoReadingBridge.getMimoSummary();
  }

  async openMimoRoute(target: PluginMimoRouteTarget): Promise<boolean> {
    return PluginMimoReadingBridge.openMimoRoute(target);
  }

  async setMimoEnabled(enabled: boolean): Promise<boolean> {
    return PluginMimoReadingBridge.setMimoEnabled(enabled);
  }

  async clearMimoCache(): Promise<boolean> {
    return PluginMimoReadingBridge.clearMimoCache();
  }

  async getCastSummary(): Promise<PluginCastSummary> {
    return PluginCastReadingBridge.getCastSummary();
  }

  async openCastRoute(target: PluginCastRouteTarget): Promise<boolean> {
    return PluginCastReadingBridge.openCastRoute(target);
  }

  async setCastEnabled(enabled: boolean): Promise<boolean> {
    return PluginCastReadingBridge.setCastEnabled(enabled);
  }

  async getAiSuperResSummary(): Promise<PluginAiSuperResSummary> {
    return PluginAiFeaturesBridge.getAiSuperResSummary(this.context);
  }

  async openAiSuperResRoute(target: PluginAiSuperResRouteTarget): Promise<boolean> {
    return PluginAiFeaturesBridge.openAiSuperResRoute(target);
  }

  async getAiColorSummary(): Promise<PluginAiColorSummary> {
    return PluginAiFeaturesBridge.getAiColorSummary(this.context);
  }

  async openAiColorRoute(target: PluginAiColorRouteTarget): Promise<boolean> {
    return PluginAiFeaturesBridge.openAiColorRoute(target);
  }

  async getAiTranslateSummary(): Promise<PluginAiTranslateSummary> {
    return PluginAiFeaturesBridge.getAiTranslateSummary(this.context);
  }

  async openAiTranslateRoute(target: PluginAiTranslateRouteTarget): Promise<boolean> {
    return PluginAiFeaturesBridge.openAiTranslateRoute(target);
  }

  async getAiSubtitleSummary(): Promise<PluginAiSubtitleSummary> {
    return PluginAiFeaturesBridge.getAiSubtitleSummary();
  }

  async openAiSubtitleRoute(target: PluginAiSubtitleRouteTarget): Promise<boolean> {
    return PluginAiFeaturesBridge.openAiSubtitleRoute(target);
  }

  async getEyeTurnSummary(): Promise<PluginEyeTurnSummary> {
    return PluginAiFeaturesBridge.getEyeTurnSummary();
  }

  async openEyeTurnRoute(target: PluginEyeTurnRouteTarget): Promise<boolean> {
    return PluginAiFeaturesBridge.openEyeTurnRoute(target);
  }

  private static inferUtdFromFileName(fileName: string, explicitUtd?: string): string {
    if (explicitUtd && explicitUtd.trim().length > 0) return explicitUtd.trim();
    const dot = fileName.lastIndexOf('.');
    const ext = dot >= 0 ? fileName.slice(dot + 1).toLowerCase() : '';
    if (ext === 'txt' || ext === 'md' || ext === 'csv' || ext === 'log') return 'general.plain-text';
    if (ext === 'json') return 'general.json';
    if (ext === 'html' || ext === 'htm') return 'general.html';
    if (ext === 'pdf') return 'com.adobe.pdf';
    if (ext === 'epub') return 'org.idpf.epub-container';
    if (ext === 'png') return 'general.png';
    if (ext === 'jpg' || ext === 'jpeg') return 'general.jpeg';
    if (ext === 'webp') return 'org.webmproject.webp';
    if (ext === 'zip') return 'com.pkware.zip-archive';
    return 'general.file';
  }

  private static pickedDisplayName(uri: string): string {
    let clean = uri;
    const hash = clean.indexOf('#');
    if (hash >= 0) clean = clean.slice(0, hash);
    const query = clean.indexOf('?');
    if (query >= 0) clean = clean.slice(0, query);
    clean = clean.replace(/\/+$/, '');
    try {
      clean = decodeURIComponent(clean);
    } catch (_) {}
    const slash = clean.lastIndexOf('/');
    return slash >= 0 ? clean.slice(slash + 1) : clean;
  }

  async pickImportFile(pluginId: string, spec: PluginPickFileSpec): Promise<PluginPickedFile | null> {
    const uiCtx = AppPluginHost.uiAbilityContext;
    if (!uiCtx) {
      throw new Error('当前页面不可弹出系统文件选择器');
    }
    let source = spec.source ?? 'file';
    if (source === 'ask') {
      const chosen = await AppPluginHost.askPickSource(uiCtx);
      if (!chosen) return null;
      source = chosen;
    }

    let uri = '';
    let name = '';
    const temps: string[] = [];
    if (source === 'image') {
      const uris = await selectImages(uiCtx, 1);
      if (uris.length === 0 || !uris[0]) return null;
      uri = uris[0];
      name = AppPluginHost.pickedDisplayName(uri) || 'image.jpg';
    } else if (source === 'camera') {
      const shotPath = await AppPluginHost.takePhoto(uiCtx);
      if (!shotPath) return null;
      temps.push(shotPath);
      uri = shotPath;
      name = `IMG_${AppPluginHost.photoStamp()}.jpg`;
    } else {
      const opts = new picker.DocumentSelectOptions();
      opts.selectMode = picker.DocumentSelectMode.FILE;
      opts.maxSelectNumber = 1;
      if (spec.extensions.length > 0) {
        opts.fileSuffixFilters = [`文件|${spec.extensions.map((e: string) => `.${e}`).join(',')}`];
      }
      const uris = await selectDocuments(uiCtx, opts);
      if (uris.length === 0 || !uris[0]) {
        return null;
      }
      uri = uris[0];
      name = AppPluginHost.pickedDisplayName(uri) || 'file';
    }

    try {
      return await this.importPicked(uiCtx, uri, name, source, spec, temps);
    } finally {
      for (const temp of temps) {
        await this.removePath(temp).catch(() => {});
      }
    }
  }

  async pickImportFiles(pluginId: string, spec: PluginPickFileSpec, maxCount: number, maxTotalBytes: number,
    destOf?: (index: number, name: string) => string): Promise<PluginPickedFile[]> {
    const uiCtx = AppPluginHost.uiAbilityContext;
    if (!uiCtx) {
      throw new Error('当前页面不可弹出系统文件选择器');
    }
    let source = spec.source ?? 'file';
    if (source === 'ask') {
      const chosen = await AppPluginHost.askPickSource(uiCtx);
      if (!chosen) return [];
      source = chosen;
    }
    const temps: string[] = [];
    // 先写到旁边的临时名，全部成功才换成正式名：同名的可能是上一次选好的文件，失败时不能动它。
    const staged: string[] = [];
    const dests: string[] = [];
    let uris: string[] = [];
    if (source === 'camera') {
      const shotPath = await AppPluginHost.takePhoto(uiCtx);
      if (!shotPath) return [];
      temps.push(shotPath);
      uris = [shotPath];
    } else if (source === 'image') {
      uris = await selectImages(uiCtx, maxCount);
    } else {
      const opts = new picker.DocumentSelectOptions();
      opts.selectMode = picker.DocumentSelectMode.FILE;
      opts.maxSelectNumber = maxCount;
      if (spec.extensions.length > 0) {
        opts.fileSuffixFilters = [`文件|${spec.extensions.map((e: string) => `.${e}`).join(',')}`];
      }
      uris = await selectDocuments(uiCtx, opts);
    }
    const out: PluginPickedFile[] = [];
    let total = 0;
    try {
      uris = uris.filter((uri: string): boolean => !!uri);
      if (uris.length > maxCount) throw new Error(`一次最多选 ${maxCount} 个文件，本次选了 ${uris.length} 个`);
      for (let i = 0; i < uris.length; i++) {
        const name = source === 'camera' ? `IMG_${AppPluginHost.photoStamp()}.jpg` :
          AppPluginHost.pickedDisplayName(uris[i]) || (source === 'image' ? 'image.jpg' : 'file');
        const fileSpec: PluginPickFileSpec = { extensions: spec.extensions, as: spec.as, maxBytes: spec.maxBytes };
        let picked: PluginPickedFile | null = null;
        try {
          picked = await this.importPicked(uiCtx, uris[i], name, source, fileSpec, temps, destOf ? (finalName: string): string => {
            const dest = destOf(i, finalName);
            const part = `${dest}.${Date.now()}.part`;
            dests.push(dest);
            staged.push(part);
            return part;
          } : undefined);
        } catch (e) {
          throw new Error(`第 ${i + 1} 个文件「${name}」：${e instanceof Error ? e.message : String(e)}`);
        }
        if (!picked) continue;
        total += picked.size;
        if (total > maxTotalBytes) {
          throw new Error(`所选文件合计超过 ${Math.floor(maxTotalBytes / 1024 / 1024)} MiB，请分批选择`);
        }
        out.push(picked);
      }
      for (let i = 0; i < staged.length; i++) await this.renamePath(staged[i], dests[i]);
      return out;
    } catch (e) {
      // 半途失败不留下一部分：插件拿不到这些文件名，留着只占地方。
      for (const path of staged) await this.removePath(path).catch(() => {});
      throw e instanceof Error ? e : new Error(String(e));
    } finally {
      for (const temp of temps) {
        await this.removePath(temp).catch(() => {});
      }
    }
  }

  canPickFolder(): boolean {
    return canIUse('SystemCapability.FileManagement.UserFileService.FolderSelection');
  }

  async pickImportFolder(pluginId: string, spec: PluginPickFolderSpec,
    destOf: (index: number, name: string) => string): Promise<PluginPickedFolder | null> {
    const uiCtx = AppPluginHost.uiAbilityContext;
    if (!uiCtx) {
      throw new Error('当前页面不可弹出系统文件选择器');
    }
    const opts = new picker.DocumentSelectOptions();
    opts.selectMode = picker.DocumentSelectMode.FOLDER;
    opts.maxSelectNumber = 1;
    const uris = await selectDocuments(uiCtx, opts);
    if (uris.length === 0 || !uris[0]) return null;
    const root = new fileUri.FileUri(uris[0]).path;
    const name = AppPluginHost.pickedDisplayName(uris[0]) || '文件夹';
    let scan: PluginFolderScan;
    try {
      scan = await PluginFolderScan.run(root, {
        list: async (path: string): Promise<string[]> => await fs.listFile(path),
        stat: async (path: string): Promise<PluginFolderStat> => {
          const stat = await fs.stat(path);
          const item = new PluginFolderStat();
          item.directory = stat.isDirectory();
          item.size = Number(stat.size) || 0;
          return item;
        }
      }, spec);
    } catch (e) {
      console.warn(`[AppPluginHost] 打不开所选文件夹 plugin=${pluginId}:`, e);
      throw new Error(`打不开文件夹「${name}」，请改用一次选多个文件`);
    }
    // 与多选一样：先写临时名，全部成功才换成正式名，失败不留下一部分。
    const staged: string[] = [];
    const dests: string[] = [];
    const files: PluginPickedFolderFile[] = [];
    try {
      for (let i = 0; i < scan.files.length; i++) {
        const path = scan.files[i].path;
        const fileName = path.slice(path.lastIndexOf('/') + 1);
        const dest = destOf(i, fileName);
        const part = `${dest}.${Date.now()}.part`;
        dests.push(dest);
        staged.push(part);
        try {
          const copied = await this.readPickedFile(`${root}/${path}`, fileName,
            { extensions: [], as: 'bytes', maxBytes: spec.maxBytes, destAbsPath: part });
          files.push({ name: fileName, path, size: copied ? copied.size : scan.files[i].size });
        } catch (e) {
          throw new Error(`「${path}」：${e instanceof Error ? e.message : String(e)}`);
        }
      }
      for (let i = 0; i < staged.length; i++) await this.renamePath(staged[i], dests[i]);
    } catch (e) {
      for (const path of staged) await this.removePath(path).catch(() => {});
      throw e instanceof Error ? e : new Error(String(e));
    }
    return { name, files, skipped: scan.skipped, truncated: scan.truncated };
  }

  /** 选中的一个文件：需要时转码、核对类型，再读入内存或复制到 data/。临时文件记进 temps，由调用方删。 */
  private async importPicked(uiCtx: common.UIAbilityContext, pickedUri: string, pickedName: string, source: string,
    spec: PluginPickFileSpec, temps: string[], destFor?: (name: string) => string): Promise<PluginPickedFile | null> {
    let uri = pickedUri;
    let name = pickedName;
    if (source !== 'file') {
      // 图库里的 HEIC、或超过上限的大照片：插件收的是 accept 里的格式，宿主转码（必要时缩小）后再交出。
      const ext = AppPluginHost.extensionOf(name);
      const accepted = spec.extensions.length === 0 || spec.extensions.includes(ext);
      const tooLarge = (await AppPluginHost.fileSize(uri)) > spec.maxBytes;
      if (!accepted || tooLarge) {
        const target = AppPluginHost.imageTranscodeTarget(spec.extensions, accepted ? ext : '');
        if (target) {
          const converted = `${uiCtx.cacheDir}/plugin-pick-${Date.now()}-${temps.length}.${target.ext}`;
          temps.push(converted);
          await AppPluginHost.transcodeImage(uri, converted, target.mime, tooLarge);
          uri = converted;
          const dot = name.lastIndexOf('.');
          name = `${dot > 0 ? name.slice(0, dot) : name}.${target.ext}`;
        }
      }
    }
    if (spec.extensions.length > 0) {
      const ext = AppPluginHost.extensionOf(name);
      if (!spec.extensions.includes(ext)) {
        throw new Error(`所选文件类型不受支持，仅允许：${spec.extensions.map((e: string) => `.${e}`).join(' ')}`);
      }
    }
    if (destFor) spec.destAbsPath = destFor(name);
    return await this.readPickedFile(uri, name, spec);
  }

  /** accept 全是图片且插件没指定来源时，像网页里的 <input type="file"> 一样让用户挑：图库、拍照或文件。 */
  private static async askPickSource(uiCtx: common.UIAbilityContext): Promise<'image' | 'camera' | 'file' | null> {
    const win = await window.getLastWindow(uiCtx);
    const dark = AppStorage.get<boolean>('appDarkMode') === true;
    const color = ThemeRuntime.primaryTextColor(dark);
    try {
      const result = await ThemedDialog.showActionMenu(win.getUIContext(), {
        title: '选择图片',
        buttons: [{ text: '图库', color: color }, { text: '拍照', color: color }, { text: '文件', color: color }]
      }, dark);
      return result.index === 0 ? 'image' : result.index === 1 ? 'camera' : 'file';
    } catch (_) {
      return null;
    }
  }

  /** 系统相机现拍一张，存到应用缓存（不进图库）；用户取消返回空串。调用方负责删掉返回的文件。 */
  private static async takePhoto(uiCtx: common.UIAbilityContext): Promise<string> {
    const path = `${uiCtx.cacheDir}/plugin-camera-${Date.now()}.jpg`;
    const created = await fs.open(path, fs.OpenMode.CREATE | fs.OpenMode.READ_WRITE | fs.OpenMode.TRUNC);
    await fs.close(created);
    let shot = false;
    try {
      const profile: cameraPicker.PickerProfile = {
        cameraPosition: camera.CameraPosition.CAMERA_POSITION_BACK,
        saveUri: fileUri.getUriFromPath(path)
      };
      const result = await cameraPicker.pick(uiCtx, [cameraPicker.PickerMediaType.PHOTO], profile);
      shot = result.resultCode === 0 && (await AppPluginHost.fileSize(path)) > 0;
    } finally {
      if (!shot) {
        await fs.unlink(path).catch(() => {});
      }
    }
    return shot ? path : '';
  }

  private static photoStamp(): string {
    const d = new Date();
    const pad = (n: number): string => (n < 10 ? `0${n}` : `${n}`);
    return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}_${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
  }

  private static extensionOf(name: string): string {
    const dot = name.lastIndexOf('.');
    return dot >= 0 ? name.slice(dot + 1).toLowerCase() : '';
  }

  private static async fileSize(uriOrPath: string): Promise<number> {
    const file = await fs.open(uriOrPath, fs.OpenMode.READ_ONLY);
    try {
      return Number((await fs.stat(file.fd)).size) || 0;
    } finally {
      await fs.close(file);
    }
  }

  /**
   * 转码成哪种格式：原格式在 accept 里且能编码就保持原格式（只是缩小），否则依次 JPEG、WebP、PNG 里挑 accept 允许的。
   * accept 为空（不限类型）时用 JPEG。都不允许返回 null，由调用方按类型不符报错。
   */
  private static imageTranscodeTarget(extensions: string[], keepExt: string): ImageTranscodeTarget | null {
    const allows = (ext: string): boolean => extensions.length === 0 || extensions.includes(ext);
    const candidates: ImageTranscodeTarget[] = [
      { ext: 'jpg', mime: 'image/jpeg' },
      { ext: 'jpeg', mime: 'image/jpeg' },
      { ext: 'webp', mime: 'image/webp' },
      { ext: 'png', mime: 'image/png' }
    ];
    if (keepExt) {
      const same = candidates.find((c: ImageTranscodeTarget) => c.ext === keepExt);
      if (same && allows(same.ext)) return same;
    }
    return candidates.find((c: ImageTranscodeTarget) => allows(c.ext)) ?? null;
  }

  /** 解码 → 按 EXIF 方向摆正 → 长边不超过上限 → 编码写到 destPath。shrink 为 true 时上限更小、质量更低，用来压到大小上限以内。 */
  private static async transcodeImage(uri: string, destPath: string, mime: string, shrink: boolean): Promise<void> {
    const maxEdge = shrink ? 2560 : 4096;
    const file = await fs.open(uri, fs.OpenMode.READ_ONLY);
    let source: image.ImageSource | undefined = undefined;
    let pixelMap: image.PixelMap | undefined = undefined;
    let packer: image.ImagePacker | undefined = undefined;
    try {
      source = image.createImageSource(file.fd);
      const info = await source.getImageInfo();
      const longEdge = Math.max(info.size.width, info.size.height);
      const scale = longEdge > maxEdge ? maxEdge / longEdge : 1;
      pixelMap = await source.createPixelMap({
        desiredSize: { width: Math.max(1, Math.round(info.size.width * scale)), height: Math.max(1, Math.round(info.size.height * scale)) }
      });
      const degrees = await AppPluginHost.exifRotation(source);
      if (degrees !== 0) await pixelMap.rotate(degrees);
      packer = image.createImagePacker();
      const packed = await packer.packToData(pixelMap, {
        format: mime,
        quality: shrink ? 85 : 92,
        bufferSize: 32 * 1024 * 1024
      });
      const out = await fs.open(destPath, fs.OpenMode.CREATE | fs.OpenMode.WRITE_ONLY | fs.OpenMode.TRUNC);
      try {
        await fs.write(out.fd, packed);
      } finally {
        await fs.close(out);
      }
    } catch (e) {
      throw new Error(`图片转换失败：${e instanceof Error ? e.message : String(e)}`);
    } finally {
      if (packer) await packer.release().catch(() => {});
      if (pixelMap) await pixelMap.release().catch(() => {});
      if (source) await source.release().catch(() => {});
      await fs.close(file);
    }
  }

  private static async exifRotation(source: image.ImageSource): Promise<number> {
    try {
      const value = await source.getImageProperty(image.PropertyKey.ORIENTATION);
      if (value === 'Right-top') return 90;
      if (value === 'Bottom-right') return 180;
      if (value === 'Left-bottom') return 270;
    } catch (_) {
    }
    return 0;
  }

  /** 读入选中的文件：复制到 data/（saveTo）或按 bytes / text 读进内存。 */
  private async readPickedFile(uri: string, name: string, spec: PluginPickFileSpec): Promise<PluginPickedFile | null> {
    const file = await fs.open(uri, fs.OpenMode.READ_ONLY);
    let size = 0;
    let bytes = new Uint8Array(0);
    try {
      size = Number((await fs.stat(file.fd)).size) || 0;
      if (size > spec.maxBytes) {
        throw new Error(`所选文件约 ${Math.ceil(size / 1024 / 1024)} MiB，超过 ${Math.floor(spec.maxBytes / 1024 / 1024)} MiB 上限`);
      }
      if (spec.destAbsPath) {
        const dest = spec.destAbsPath;
        const slash = dest.lastIndexOf('/');
        if (slash > 0) await this.mkdirs(dest.slice(0, slash));
        try {
          await fs.copyFile(file.fd, dest);
        } catch (e) {
          await this.removePath(dest).catch(() => {});
          throw e instanceof Error ? e : new Error(String(e));
        }
      } else if (size > 0) {
        // fs.read 的 offset 是文件位置，总是写到缓冲区开头；读不满时另读一段再拼上。
        const buf = new ArrayBuffer(size);
        const target = new Uint8Array(buf);
        let read = 0;
        while (read < size) {
          const piece = new ArrayBuffer(size - read);
          const n = await fs.read(file.fd, piece, { offset: read, length: piece.byteLength });
          if (n <= 0) break;
          target.set(new Uint8Array(piece, 0, n), read);
          read += n;
        }
        size = read;
        bytes = new Uint8Array(buf, 0, read);
      }
    } finally {
      await fs.close(file);
    }

    if (spec.destAbsPath) {
      const savedResult: PluginPickedFile = { name: name, size: size };
      return savedResult;
    }
    if (spec.as === 'text') {
      const textResult: PluginPickedFile = {
        name: name,
        size: size,
        text: util.TextDecoder.create('utf-8').decodeToString(bytes)
      };
      return textResult;
    }
    const bytesResult: PluginPickedFile = { name: name, size: size, bytes: bytes };
    return bytesResult;
  }

  async saveExportFile(pluginId: string, spec: PluginSaveFileSpec, bytes?: Uint8Array): Promise<boolean> {
    const uiCtx = AppPluginHost.uiAbilityContext;
    if (!uiCtx) {
      throw new Error('当前页面不可弹出系统保存面板');
    }
    let sourcePath = spec.sourceAbsPath || '';
    let tempFile = '';
    try {
      if (sourcePath) {
        if (!(await this.exists(sourcePath))) {
          throw new Error('待导出的插件文件不存在');
        }
      } else {
        await this.mkdirs(this.tempRootDir());
        const safePlugin = pluginId.replace(/[^a-zA-Z0-9._-]/g, '_');
        tempFile = `${this.tempRootDir()}/export_${safePlugin}_${Date.now()}_${spec.fileName}`;
        if (bytes && bytes.byteLength > 0) {
          await this.writeFileBytes(tempFile, bytes);
        } else {
          await this.writeFileText(tempFile, spec.text ?? '');
        }
        sourcePath = tempFile;
      }

      const opts = new picker.DocumentSaveOptions();
      opts.newFileNames = [spec.fileName];
      const uris = await saveDocuments(uiCtx, opts);
      if (!uris || uris.length === 0 || !uris[0]) {
        return false;
      }
      await copyFile(sourcePath, uris[0]);
      return true;
    } finally {
      if (tempFile) {
        try {
          await this.removePath(tempFile);
        } catch (_) {}
      }
    }
  }

  async shareContent(pluginId: string, spec: PluginShareSpec, bytes?: Uint8Array): Promise<boolean> {
    const uiCtx = AppPluginHost.uiAbilityContext;
    if (!uiCtx) {
      throw new Error('当前页面不可拉起系统分享面板');
    }
    let sourcePath = spec.sourceAbsPath || '';
    let tempFile = '';
    const fileName = spec.fileName || (sourcePath ? (sourcePath.split('/').pop() || 'share.txt') : 'share.txt');
    if (sourcePath) {
      if (!(await this.exists(sourcePath))) {
        throw new Error('待分享的插件文件不存在');
      }
    } else {
      await this.mkdirs(this.tempRootDir());
      const safePlugin = pluginId.replace(/[^a-zA-Z0-9._-]/g, '_');
      tempFile = `${this.tempRootDir()}/share_${safePlugin}_${Date.now()}_${fileName}`;
      if (bytes && bytes.byteLength > 0) {
        await this.writeFileBytes(tempFile, bytes);
      } else {
        await this.writeFileText(tempFile, spec.text ?? '');
      }
      sourcePath = tempFile;
    }

    const utd = AppPluginHost.inferUtdFromFileName(fileName, spec.utd);
    const detailPreview = utd === 'general.plain-text' || utd === 'general.png' || utd === 'general.jpeg';
    try {
      await shareFiles(uiCtx, [{ path: sourcePath, utd, title: spec.title || fileName }], detailPreview);
      return true;
    } finally {
      if (tempFile) {
        const toClean = tempFile;
        setTimeout(() => {
          this.removePath(toClean).catch(() => {});
        }, 60000);
      }
    }
  }

  async copyToClipboard(text: string): Promise<boolean> {
    const data = pasteboard.createData(pasteboard.MIMETYPE_TEXT_PLAIN, text);
    await pasteboard.getSystemPasteboard().setData(data);
    return true;
  }

  async openExternalUrl(_pluginId: string, spec: PluginOpenUrlSpec): Promise<boolean> {
    const uiCtx = AppPluginHost.uiAbilityContext;
    if (!uiCtx) {
      throw new Error('当前页面不可打开外部链接');
    }
    const win = await window.getLastWindow(uiCtx);
    const dark = AppStorage.get<boolean>('appDarkMode') === true;
    const match = /^(https?:\/\/[^/?#]+)/i.exec(spec.url);
    const origin = match ? match[1] : spec.url;
    const displayUrl = spec.url.length > 160 ? `${spec.url.slice(0, 157)}…` : spec.url;
    const noteLine = spec.title ? `\n说明：${spec.title}` : '';
    const message = `插件「${spec.pluginName}」请求在系统浏览器中打开外部链接：${noteLine}\n\n站点：${origin}\n地址：${displayUrl}`;
    try {
      const picked = await ThemedDialog.showDialog(win.getUIContext(), {
        title: '前往外部网页',
        message: message,
        buttons: [
          { text: '取消', color: ThemeRuntime.subTextColor(dark) },
          { text: '打开浏览器', color: ThemeRuntime.accentColor(dark), primary: true }
        ]
      }, dark);
      if (picked.index !== 1) return false;
    } catch (_) {
      return false;
    }
    await uiCtx.openLink(spec.url);
    return true;
  }

  async readFromClipboard(_pluginId: string, spec: PluginReadClipboardSpec): Promise<string | null> {
    const uiCtx = AppPluginHost.uiAbilityContext;
    if (!uiCtx) {
      throw new Error('当前页面不可读取剪贴板');
    }
    const win = await window.getLastWindow(uiCtx);
    const dark = AppStorage.get<boolean>('appDarkMode') === true;
    const reasonLine = spec.reason ? `\n用途：${spec.reason}` : '';
    const message = `插件「${spec.pluginName}」请求读取一次系统剪贴板中的纯文本内容。${reasonLine}\n点击下方“粘贴”按钮即表示本次授权。`;
    return await ThemedDialog.showPasteConfirm(win.getUIContext(), '读取剪贴板', message, dark);
  }

  async ambientPlayTrack(pluginId: string, pluginName: string, spec: PluginAmbientPlaySpec): Promise<PluginAmbientAudioState> {
    return PluginAudioBridge.ambientPlayTrack(pluginId, pluginName, spec);
  }

  async ambientSetVolume(pluginId: string, trackId: string, volume: number): Promise<PluginAmbientAudioState> {
    return PluginAudioBridge.ambientSetVolume(pluginId, trackId, volume);
  }

  async ambientSetMasterVolume(pluginId: string, volume: number): Promise<PluginAmbientAudioState> {
    return PluginAudioBridge.ambientSetMasterVolume(pluginId, volume);
  }

  async ambientPause(pluginId: string): Promise<PluginAmbientAudioState> {
    return PluginAudioBridge.ambientPause(pluginId);
  }

  async ambientResume(pluginId: string): Promise<PluginAmbientAudioState> {
    return PluginAudioBridge.ambientResume(pluginId);
  }

  async ambientStop(pluginId: string, trackId?: string): Promise<PluginAmbientAudioState> {
    return PluginAudioBridge.ambientStop(pluginId, trackId);
  }

  async ambientSetFollowPrimary(pluginId: string, enabled: boolean): Promise<PluginAmbientAudioState> {
    return PluginAudioBridge.ambientSetFollowPrimary(pluginId, enabled);
  }

  async ambientSetTimer(pluginId: string, minutes: number): Promise<PluginAmbientAudioState> {
    return PluginAudioBridge.ambientSetTimer(pluginId, minutes);
  }

  async ambientGetState(pluginId: string): Promise<PluginAmbientAudioState> {
    return PluginAudioBridge.ambientGetState(pluginId);
  }

  async audioPlayerPlay(pluginId: string, spec: PluginAudioPlaySpec): Promise<PluginAudioPlayerState> {
    return PluginAudioBridge.audioPlayerPlay(pluginId, spec);
  }

  async audioPlayerPause(pluginId: string): Promise<PluginAudioPlayerState> {
    return PluginAudioBridge.audioPlayerPause(pluginId);
  }

  async audioPlayerResume(pluginId: string): Promise<PluginAudioPlayerState> {
    return PluginAudioBridge.audioPlayerResume(pluginId);
  }

  async audioPlayerToggle(pluginId: string): Promise<PluginAudioPlayerState> {
    return PluginAudioBridge.audioPlayerToggle(pluginId);
  }

  async audioPlayerStop(pluginId: string): Promise<PluginAudioPlayerState> {
    return PluginAudioBridge.audioPlayerStop(pluginId);
  }

  async audioPlayerSeek(pluginId: string, positionMs: number): Promise<PluginAudioPlayerState> {
    return PluginAudioBridge.audioPlayerSeek(pluginId, positionMs);
  }

  async audioPlayerSeekBy(pluginId: string, deltaMs: number): Promise<PluginAudioPlayerState> {
    return PluginAudioBridge.audioPlayerSeekBy(pluginId, deltaMs);
  }

  async audioPlayerNext(pluginId: string): Promise<PluginAudioPlayerState> {
    return PluginAudioBridge.audioPlayerNext(pluginId);
  }

  async audioPlayerPrevious(pluginId: string): Promise<PluginAudioPlayerState> {
    return PluginAudioBridge.audioPlayerPrevious(pluginId);
  }

  async audioPlayerJumpTo(pluginId: string, index: number, positionMs?: number): Promise<PluginAudioPlayerState> {
    return PluginAudioBridge.audioPlayerJumpTo(pluginId, index, positionMs);
  }

  async audioPlayerSetQueue(
    pluginId: string,
    tracks: PluginAudioTrackResolved[],
    index?: number
  ): Promise<PluginAudioPlayerState> {
    return PluginAudioBridge.audioPlayerSetQueue(pluginId, tracks, index);
  }

  async audioPlayerSetSpeed(pluginId: string, speed: number): Promise<PluginAudioPlayerState> {
    return PluginAudioBridge.audioPlayerSetSpeed(pluginId, speed);
  }

  async audioPlayerSetTimer(pluginId: string, minutes: number,
    fadeOutSeconds?: number): Promise<PluginAudioPlayerState> {
    return PluginAudioBridge.audioPlayerSetTimer(pluginId, minutes, fadeOutSeconds || 0);
  }

  async audioPlayerSetVolume(pluginId: string, volume: number): Promise<PluginAudioPlayerState> {
    return PluginAudioBridge.audioPlayerSetVolume(pluginId, volume);
  }

  async audioPlayerUpdateTrackSource(pluginId: string, index: number,
    update: PluginAudioTrackSourceUpdate): Promise<PluginAudioPlayerState> {
    return PluginAudioBridge.audioPlayerUpdateTrackSource(pluginId, index, update);
  }

  async audioPlayerGetState(pluginId: string): Promise<PluginAudioPlayerState> {
    return PluginAudioBridge.audioPlayerGetState(pluginId);
  }

  async audioPlayerSetLevelSampling(pluginId: string, enabled: boolean, intervalMs: number): Promise<boolean> {
    return PluginAudioBridge.audioPlayerSetLevelSampling(pluginId, enabled, intervalMs);
  }

  async videoPlayerPlay(pluginId: string, spec: PluginVideoPlaySpec): Promise<PluginVideoPlayerState> {
    return PluginVideoBridge.play(pluginId, spec);
  }

  async videoPlayerPause(pluginId: string): Promise<PluginVideoPlayerState> {
    return PluginVideoBridge.pause(pluginId);
  }

  async videoPlayerResume(pluginId: string): Promise<PluginVideoPlayerState> {
    return PluginVideoBridge.resume(pluginId);
  }

  async videoPlayerToggle(pluginId: string): Promise<PluginVideoPlayerState> {
    return PluginVideoBridge.toggle(pluginId);
  }

  async videoPlayerStop(pluginId: string): Promise<PluginVideoPlayerState> {
    return PluginVideoBridge.stop(pluginId);
  }

  async videoPlayerSeek(pluginId: string, positionMs: number): Promise<PluginVideoPlayerState> {
    return PluginVideoBridge.seek(pluginId, positionMs);
  }

  async videoPlayerSeekBy(pluginId: string, deltaMs: number): Promise<PluginVideoPlayerState> {
    return PluginVideoBridge.seekBy(pluginId, deltaMs);
  }

  async videoPlayerNext(pluginId: string): Promise<PluginVideoPlayerState> {
    return PluginVideoBridge.next(pluginId);
  }

  async videoPlayerPrevious(pluginId: string): Promise<PluginVideoPlayerState> {
    return PluginVideoBridge.previous(pluginId);
  }

  async videoPlayerJumpTo(pluginId: string, index: number, positionMs?: number): Promise<PluginVideoPlayerState> {
    return PluginVideoBridge.jumpTo(pluginId, index, positionMs);
  }

  async videoPlayerSetQueue(
    pluginId: string,
    tracks: PluginVideoTrackResolved[],
    index?: number
  ): Promise<PluginVideoPlayerState> {
    return PluginVideoBridge.setQueue(pluginId, tracks, index);
  }

  async videoPlayerSetSpeed(pluginId: string, speed: number): Promise<PluginVideoPlayerState> {
    return PluginVideoBridge.setSpeed(pluginId, speed);
  }

  async videoPlayerSetMuted(pluginId: string, muted: boolean): Promise<PluginVideoPlayerState> {
    return PluginVideoBridge.setMuted(pluginId, muted);
  }

  async videoPlayerSetSubtitles(pluginId: string, lang: string): Promise<PluginVideoPlayerState> {
    return PluginVideoBridge.setSubtitles(pluginId, lang);
  }

  async videoPlayerUpdateTrackSource(
    pluginId: string,
    index: number,
    update: PluginVideoTrackSourceUpdate
  ): Promise<PluginVideoPlayerState> {
    return PluginVideoBridge.updateTrackSource(pluginId, index, update);
  }

  async videoPlayerGetState(pluginId: string): Promise<PluginVideoPlayerState> {
    return PluginVideoBridge.getState(pluginId);
  }

  async getBottomBarState(): Promise<PluginBottomBarState> {
    return PluginHomeTabBridge.getBottomBarState();
  }

  async isBottomBarTabMounted(pluginId: string, tabId: string): Promise<boolean> {
    return PluginHomeTabBridge.isBottomBarTabMounted(pluginId, tabId);
  }

  async openBottomBarSettings(): Promise<boolean> {
    return PluginHomeTabBridge.openBottomBarSettings();
  }
}
