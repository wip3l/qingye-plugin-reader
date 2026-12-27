import { webview } from '@kit.ArkWeb';
import { util } from '@kit.ArkTS';
import fs from '@ohos.file.fs';
import { PluginNetworkState, PluginRegistry } from '@legado/pluginengine';
import { PLUGIN_VIRTUAL_ORIGIN, PluginWebAssetPolicy, THEME_WALLPAPER_ORIGIN } from '../../core/plugin/PluginWebAssetPolicy';
import { PluginThemeWallpaper } from '../../core/plugin/PluginThemeWallpaper';
import { AppPluginHost } from '../../core/plugin/AppPluginHost';
import { PluginAudioBridge } from '../../core/plugin/PluginAudioBridge';
import { PluginSpeechSession } from '../../core/plugin/PluginSpeechSession';
import { PluginSourceAccessBridge } from '../../core/plugin/PluginSourceAccessBridge';
import { PluginLibraryBridge } from '../../core/plugin/PluginLibraryBridge';
import { PluginShelfCover } from '../../core/plugin/PluginShelfCover';
import {
  NAV_STYLE_CUSTOM,
  normalizeNavigationStyle,
  PluginPanelNavController,
  PluginPanelNavState,
  PluginPanelPresence
} from '../../core/plugin/PluginPanelNav';
import { PluginNetworkWatch } from '../../core/plugin/PluginNetworkWatch';
import { packBatchBinaries } from '../../core/plugin/PluginPanelWire';
import { ThemeRuntime } from '../../theme/ThemeRuntime';
import { WebRuntimeAvailability } from '../../utils/WebRuntimeAvailability';

const MAX_PANEL_RPC_CHARS: number = 16 * 1024 * 1024;
/**
 * 面板 RPC 的二进制载荷（请求或返回）上限，与插件单次调用的二进制上限一致。二进制紧跟 JSON 头作为
 * ArrayBuffer 单独发送，不再 Base64 进 JSON：大图、大文件回传时不用再造 1.33 倍的字符串、拼 JSON、转 UTF-8。
 */
const MAX_PANEL_RPC_BYTES: number = 32 * 1024 * 1024;
/**
 * 同一面板同时在宿主处理的 RPC 上限，其余排队。面板一口气发几十个下载（封面列表）时，几十份大载荷同时在内存里，
 * 曾把 ArkTS 大对象区撑到 370 MB 以上并伴随 ArkWeb GPU 进程崩溃。
 */
const MAX_PANEL_RPC_IN_FLIGHT: number = 6;

/** JSON 头里声明了 bytesFollow、正等着紧随其后的二进制的请求。 */
interface PendingPanelRequest {
  id: number;
  method: string;
  metaJson: string;
  byteLength: number;
}
const MAX_PROXY_IMAGE_BYTES: number = 16 * 1024 * 1024;

/**
 * 把宿主前导注入面板 HTML。CSP 与脚本必须先于插件自己的任何脚本执行（门禁要趁插件改写 Date.now、Reflect.apply、
 * userActivation 之前取到原生值），所以放在文档最前面（<!DOCTYPE> 之后，其余标记之前）；
 * 主题变量样式仍放在 </head> 前，保持插件样式与宿主样式原来的层叠顺序。
 */
export function injectPanelPreamble(htmlText: string, preamble: string): string {
  const styleAt = preamble.indexOf('\n<style id="qingye-theme-tokens">');
  const scriptAt = preamble.indexOf('\n<script>', styleAt >= 0 ? styleAt : 0);
  let early = preamble;
  let late = '';
  if (styleAt >= 0 && scriptAt > styleAt) {
    early = preamble.slice(0, styleAt) + preamble.slice(scriptAt);
    late = preamble.slice(styleAt, scriptAt);
  }
  const doctype = /^\s*(?:<!--[\s\S]*?-->\s*)*<!doctype[^>]*>/i.exec(htmlText);
  const prologEnd = doctype ? doctype[0].length : 0;
  const prolog = doctype ? htmlText.slice(0, prologEnd) : '<!DOCTYPE html>';
  let rest = htmlText.slice(prologEnd);
  if (late) {
    const headClose = rest.search(/<\/head>/i);
    rest = headClose >= 0 ? `${rest.slice(0, headClose)}${late}${rest.slice(headClose)}` : `${late}${rest}`;
  }
  return `${prolog}${early}${rest}`;
}

@Component
export struct PluginSandboxWebView {
  @Prop @Watch('onPanelTargetChanged') pluginId: string = '';
  @Prop @Watch('onPanelTargetChanged') panelPath: string = '';
  @Prop initialDataJson: string = '{}';
  @Prop darkMode: boolean = false;
  @Prop bottomInset: number = 0;
  @Prop @Watch('onPanelTargetChanged') reloadNonce: number = 0;
  /** default：宿主画标题栏；custom：插件自绘顶栏（见 PluginPanelNav）。仅在面板加载时注入。 */
  @Prop navigationStyle: string = 'default';
  /** custom 模式下面板顶部需要避让的高度（状态栏），以 --qy-safe-top 注入。 */
  @Prop safeTop: number = 0;
  /** 宿主胶囊所在的导航行高度，以 --qy-nav-height 注入，便于面板顶栏与胶囊垂直对齐。 */
  @Prop headerHeight: number = 0;
  /** custom 模式下右上角悬浮胶囊占用的宽度（含边距），以 --qy-capsule-inset 注入。 */
  @Prop capsuleInset: number = 0;
  /** 清单是否显示胶囊；false 时 --qy-capsule-inset 初始为 0，面板 setNavigation({ capsule }) 可再切换。 */
  @Prop capsuleVisible: boolean = true;
  /** 容器是否允许面板关掉胶囊；半屏 sheet 始终保留关闭按钮，传 false。 */
  @Prop capsuleHideable: boolean = true;
  /** opaque：Web 与 body 铺页面底色；transparent：都透明，透出容器垫的主题背景图（清单 backgroundStyle）。 */
  @Prop backgroundStyle: string = 'opaque';
  /** 容器在面板下面垫了主题背景图（transparent 且主题有背景时为 true），注入给面板决定要不要自己压暗。 */
  @Prop hostBackdrop: boolean = false;
  navController: PluginPanelNavController = new PluginPanelNavController();
  onCloseRequest: () => void = (): void => {};
  onNavigationChange: (state: PluginPanelNavState) => void = (): void => {};
  /** 面板顶部实际的底色（#rrggbb）：弹层的拖动条画在网页外面，用它铺成同一个颜色。 */
  onSurfaceChange: (color: string) => void = (): void => {};
  @StorageProp('appLifecycleForegroundRevision') @Watch('onAppForeground') appForegroundRevision: number = 0;
  @StorageProp('appLifecycleBackgroundRevision') @Watch('onAppBackground') appBackgroundRevision: number = 0;
  private unsubscribeNetwork: (() => void) | null = null;

  @State loading: boolean = true;
  @State errorText: string = '';

  private controller: webview.WebviewController = new webview.WebviewController();
  private ports: webview.WebMessagePort[] = [];
  private attached: boolean = false;
  private blankReady: boolean = false;
  private navigatedUrl: string = '';
  private unsubscribeHostPush: (() => void) | null = null;
  private pendingRequest: PendingPanelRequest | null = null;
  private rpcInFlight: number = 0;
  private rpcWaiting: (() => void)[] = [];
  /**
   * 消息通道代次：每次换页、重载、关闭面板（closePorts）加一。请求带着收到时的代次，
   * 回复只发回原来那条通道；代次过期的排队请求不再执行，免得旧页面的结果按同一 id 落到新页面（或别的插件的页面）上。
   */
  private channelGen: number = 0;
  /** 面板首页加载完时要清掉加载前的 about:blank 记录；之后面板内部的普通跳转保留历史，返回才能逐页退回。 */
  private historyBaselinePending: boolean = false;

  private subscribedPluginId: string = '';
  private audioLevelSamplingRequested: boolean = false;
  private speechRequested: boolean = false;

  private onAppForeground(): void {
    const payload: Record<string, number> = {
      'backgroundMs': this.appBackgroundRevision > 0 ? Math.max(0, this.appForegroundRevision - this.appBackgroundRevision) : 0
    };
    this.sendEventToPage('appForeground', payload);
  }

  private onAppBackground(): void {
    this.sendEventToPage('appBackground', null);
  }

  private bindHostMessageChannel(): void {
    PluginPanelPresence.enter(this.pluginId, this.navController);
    if (this.subscribedPluginId === this.pluginId && this.unsubscribeHostPush) return;
    if (this.unsubscribeHostPush) {
      this.unsubscribeHostPush();
      this.unsubscribeHostPush = null;
    }
    this.subscribedPluginId = this.pluginId;
    if (this.pluginId) {
      this.unsubscribeHostPush = AppPluginHost.subscribePanelMessages(this.pluginId, (data: Object | null) => {
        this.sendEventToPage('hostMessage', data);
      });
    }
  }

  aboutToAppear(): void {
    this.bindHostMessageChannel();
    this.navController.bindHistoryBack((): boolean => this.goBackInHistory());
  }

  /** 面板首页之后的 WebView 历史（onPageEnd 时已清掉 about:blank 等加载前的记录）。 */
  private goBackInHistory(): boolean {
    if (!this.attached || this.loading || this.errorText) return false;
    try {
      if (!this.controller.accessBackward()) return false;
      this.controller.backward();
      return true;
    } catch (_) {
      return false;
    }
  }

  /** 页面 pushState、popstate 或宿主后退之后重新量一次能否后退，有变化就告诉宿主容器（决定页头返回钮）。 */
  private refreshHistoryState(): void {
    let canGoBack = false;
    try {
      canGoBack = this.attached && this.controller.accessBackward();
    } catch (_) {}
    if (this.navController.setHistoryCanGoBack(canGoBack)) {
      this.onNavigationChange(this.navController.currentState());
    }
  }

  aboutToDisappear(): void {
    this.attached = false;
    this.blankReady = false;
    this.navigatedUrl = '';
    this.subscribedPluginId = '';
    PluginPanelPresence.leave(this.navController);
    this.navController.unbind();
    if (this.unsubscribeHostPush) {
      this.unsubscribeHostPush();
      this.unsubscribeHostPush = null;
    }
    this.closePorts();
    try {
      this.controller.stop();
    } catch (_) {}
  }

  private closePorts(): void {
    this.unsubscribeNetwork?.();
    this.unsubscribeNetwork = null;
    if (this.audioLevelSamplingRequested && this.pluginId) {
      this.audioLevelSamplingRequested = false;
      PluginAudioBridge.clearLevelSamplingForPlugin(this.pluginId);
    }
    if (this.speechRequested) {
      this.speechRequested = false;
      PluginSpeechSession.stop(this.pluginId);
    }
    this.pendingRequest = null;
    this.channelGen++;
    // 排队中的请求属于旧通道，丢掉；正在执行的请求完成后按代次丢弃回复，各自释放的槽位在 run 里按代次计数。
    this.rpcWaiting = [];
    this.rpcInFlight = 0;
    try {
      if (this.ports.length > 0) {
        this.ports[0].close();
      }
    } catch (_) {}
    this.ports = [];
  }

  private onPanelTargetChanged(): void {
    this.bindHostMessageChannel();
    if (this.attached && this.blankReady) {
      this.navigatedUrl = '';
      this.navigateToPanel();
    }
  }

  private retryLoad(): void {
    this.closePorts();
    this.attached = false;
    this.blankReady = false;
    this.navigatedUrl = '';
    this.controller = new webview.WebviewController();
    this.loading = true;
    this.errorText = '';
  }

  private sendEventToPage(kind: string, payload: Object | null): void {
    if (this.ports.length === 0) return;
    try {
      this.ports[0].postMessageEvent(JSON.stringify({ kind: kind, payload: payload }));
    } catch (_) {}
  }

  private resetNavigation(): void {
    this.onNavigationChange(this.navController.resetState());
  }

  private setupMessageChannel(): void {
    this.closePorts();
    // 新页面加载完成：旧页面上报的标题 / 返回 / 操作全部失效，等新页面重新声明。
    this.resetNavigation();
    this.navController.bind((kind: string, payload: Object | null): void => {
      this.sendEventToPage(kind, payload);
    });
    try {
      this.ports = this.controller.createWebMessagePorts();
      if (this.ports.length < 2) return;
      this.ports[0].onMessageEvent((result: webview.WebMessage) => {
        if (typeof result === 'string') {
          this.handleClientRpc(result);
        } else if (result instanceof ArrayBuffer) {
          this.handleClientBinary(result);
        }
      });
      const targetOrigin = 'https://plugin.qingye.local';
      this.controller.postMessage('__qingye_init_port__', [this.ports[1]], targetOrigin);
    } catch (e) {
      console.warn('[PluginSandboxWebView] setupMessageChannel failed:', e instanceof Error ? e.message : String(e));
    }
  }

  private handleClientRpc(rawText: string): void {
    if (rawText.length > MAX_PANEL_RPC_CHARS) {
      console.warn(`[PluginSandboxWebView] incoming RPC exceeds ${MAX_PANEL_RPC_CHARS} chars`);
      return;
    }
    let parsed: Record<string, Object> | null = null;
    try {
      parsed = JSON.parse(rawText) as Record<string, Object>;
    } catch (_) {
      return;
    }
    if (!parsed) return;
    const reqId = Number(parsed['id'] || 0);
    const method = String(parsed['method'] || '');
    const metaJson = JSON.stringify(parsed['payload'] ?? {});
    const bytesFollow = typeof parsed['bytesFollow'] === 'number' ? Number(parsed['bytesFollow']) : 0;
    // 上一条声明了二进制却没等到就来了新请求：上一条作废。
    if (this.pendingRequest) {
      this.replyRpc(this.pendingRequest.id, false, '面板 RPC 二进制载荷缺失', undefined);
      this.pendingRequest = null;
    }
    if (bytesFollow > 0) {
      // 二进制紧跟在这条 JSON 后面（同一端口按序到达），收到后再处理；超限的照样等它到了再一起丢掉。
      this.pendingRequest = { id: reqId, method: method, metaJson: metaJson, byteLength: Math.floor(bytesFollow) };
      return;
    }
    this.processRpc(reqId, method, metaJson, parsed['payload'], undefined);
  }

  private handleClientBinary(buffer: ArrayBuffer): void {
    const header = this.pendingRequest;
    this.pendingRequest = null;
    if (!header) return;
    if (header.byteLength > MAX_PANEL_RPC_BYTES) {
      this.replyRpc(header.id, false, `面板 RPC 二进制载荷超过 ${MAX_PANEL_RPC_BYTES / 1024 / 1024} MiB 上限`, undefined);
      return;
    }
    if (buffer.byteLength !== header.byteLength) {
      this.replyRpc(header.id, false, '面板 RPC 二进制载荷长度不符', undefined);
      return;
    }
    let payload: Object | undefined = undefined;
    try {
      payload = JSON.parse(header.metaJson) as Object;
    } catch (_) {}
    this.processRpc(header.id, header.method, header.metaJson, payload, new Uint8Array(buffer));
  }

  private processRpc(reqId: number, method: string, metaJson: string, payload: Object | undefined,
    reqBytes: Uint8Array | undefined): void {
    if (method === 'ui.closePanel') {
      const result = payload && typeof payload === 'object' ? (payload as Record<string, Object>)['result'] : null;
      PluginPanelPresence.setResult(this.pluginId, result);
      this.onCloseRequest();
      this.replyRpc(reqId, true, 'true', undefined);
      return;
    }

    // 预置脚本在 pushState、popstate、hashchange 后发来，只用来重新量 WebView 历史。
    if (method === 'ui.historyChanged') {
      this.refreshHistoryState();
      this.replyRpc(reqId, true, 'true', undefined);
      return;
    }

    if (method === 'ui.surfaceChanged') {
      const color = payload && typeof payload === 'object' ? (payload as Record<string, Object>)['color'] : '';
      if (typeof color === 'string' && /^#[0-9a-f]{6}$/.test(color)) this.onSurfaceChange(color);
      this.replyRpc(reqId, true, 'true', undefined);
      return;
    }

    // 页面注册了 lifecycle.onNetworkChange 才开始听网络。
    if (method === 'ui.watchNetwork') {
      if (!this.unsubscribeNetwork) {
        this.unsubscribeNetwork = PluginNetworkWatch.subscribe((state: PluginNetworkState): void => {
          this.sendEventToPage('networkChange', state);
        });
      }
      this.replyRpc(reqId, true, 'true', undefined);
      return;
    }

    if (method === 'ui.setNavigation') {
      const state = PluginPanelNavState.fromPayload(
        payload && typeof payload === 'object' ? payload as Record<string, Object> : null);
      this.navController.setState(state);
      this.onNavigationChange(state);
      this.replyRpc(reqId, true, 'true', undefined);
      return;
    }

    const pluginId = this.pluginId;
    const gen = this.channelGen;
    if (method === 'speech.speak') this.speechRequested = true;
    if (method === 'audio.player.setLevelSampling') {
      const enabled = payload && typeof payload === 'object'
        ? Boolean((payload as Record<string, Object>)['enabled'])
        : false;
      this.audioLevelSamplingRequested = enabled;
    }
    // 叫停类的调用不排队：名额可能正被要叫停的那几个请求占着。
    const urgent = method === 'http.close' || method === 'http.cancel' || method === 'ws.close' || method === 'speech.stop';
    const start = (task: () => Promise<void>): void => {
      if (urgent) {
        task().catch(() => {});
      } else {
        this.withRpcSlot(gen, task);
      }
    };
    start((): Promise<void> => PluginRegistry.getInstance()
      .dispatchPanelHostCall(pluginId, method, metaJson, reqBytes)
      .then((res) => {
        if (gen !== this.channelGen) return;
        if (method === 'http.batch' && !res.bytes) {
          const packed = packBatchBinaries(res.metaJson);
          this.replyRpc(reqId, true, packed.metaJson, packed.bytes);
          return;
        }
        this.replyRpc(reqId, true, res.metaJson, res.bytes);
      })
      .catch((err: Object) => {
        if (gen !== this.channelGen) return;
        const msg = err instanceof Error ? err.message : String(err);
        this.replyRpc(reqId, false, msg, undefined);
      }));
  }

  /** 最多 MAX_PANEL_RPC_IN_FLIGHT 个宿主调用同时进行，其余按到达顺序排队。 */
  private withRpcSlot(gen: number, task: () => Promise<void>): void {
    const run = (): void => {
      if (gen !== this.channelGen) return;
      this.rpcInFlight++;
      task().catch(() => {}).finally(() => {
        // 通道已换：closePorts 已把计数清零、队列清空，旧请求不再占新通道的槽位。
        if (gen !== this.channelGen) return;
        this.rpcInFlight--;
        const next = this.rpcWaiting.shift();
        if (next) next();
      });
    };
    if (this.rpcInFlight < MAX_PANEL_RPC_IN_FLIGHT) {
      run();
    } else {
      this.rpcWaiting.push(run);
    }
  }

  /** 回复：先发 JSON 头（有二进制时带 bytesFollow），二进制作为 ArrayBuffer 紧随其后。 */
  private replyRpc(id: number, ok: boolean, metaOrError: string, bytes?: Uint8Array): void {
    if (this.ports.length === 0) return;
    const port = this.ports[0];
    const fail = (error: string): void => {
      port.postMessageEvent(JSON.stringify({
        kind: 'rpcReply', id, ok: false, metaJson: '', error: error, bytesFollow: 0
      }));
    };
    try {
      const binary = ok && bytes && bytes.byteLength > 0 ? bytes : undefined;
      if (binary && binary.byteLength > MAX_PANEL_RPC_BYTES) {
        fail(`面板 RPC 返回的二进制超过 ${MAX_PANEL_RPC_BYTES / 1024 / 1024} MiB 上限，请改用 saveTo / qingye.fs 分段或 ui.proxyImageUrl`);
        return;
      }
      const wire = JSON.stringify({
        kind: 'rpcReply',
        id,
        ok,
        metaJson: ok ? metaOrError : '',
        error: ok ? '' : metaOrError,
        bytesFollow: binary ? binary.byteLength : 0
      });
      if (wire.length > MAX_PANEL_RPC_CHARS) {
        fail('面板 RPC 返回载荷超过 16 MiB 上限，请改用分页或 ui.proxyImageUrl');
        return;
      }
      port.postMessageEvent(wire);
      if (binary) {
        const whole = binary.byteOffset === 0 && binary.byteLength === binary.buffer.byteLength;
        port.postMessageEvent(whole ? binary.buffer as ArrayBuffer :
          (binary.buffer as ArrayBuffer).slice(binary.byteOffset, binary.byteOffset + binary.byteLength));
      }
    } catch (_) {}
  }

  private isTransparent(): boolean {
    return this.backgroundStyle === 'transparent';
  }

  /** Web 组件与加载遮罩的底色：透明面板两者都透明，加载过程中也不挡住下面的背景图。 */
  private surfaceColor(): ResourceColor {
    return this.isTransparent() ? Color.Transparent : ThemeRuntime.pageColor(this.darkMode);
  }

  private buildInjectedPreamble(): string {
    const pageBg = ThemeRuntime.pageColor(this.darkMode);
    const cardBg = ThemeRuntime.cardColor(this.darkMode);
    const textPrimary = ThemeRuntime.primaryTextColor(this.darkMode);
    const textSub = ThemeRuntime.subTextColor(this.darkMode);
    const accent = ThemeRuntime.accentColor(this.darkMode);
    const divider = ThemeRuntime.dividerColor(this.darkMode);
    const initJson = this.initialDataJson || '{}';
    const proxyBase = `${PLUGIN_VIRTUAL_ORIGIN}/${encodeURIComponent(this.pluginId)}/__proxy_image`;
    const safeBottom = Number.isFinite(this.bottomInset) ? Math.max(0, Math.round(this.bottomInset)) : 0;
    const navStyle = normalizeNavigationStyle(this.navigationStyle);
    const customNav = navStyle === NAV_STYLE_CUSTOM;
    const px = (v: number): number => Number.isFinite(v) ? Math.max(0, Math.round(v)) : 0;
    const safeTop = customNav ? px(this.safeTop) : 0;
    const hostCapsuleInset = customNav ? px(this.capsuleInset) : 0;
    const capsuleHideable = customNav && this.capsuleHideable;
    const capsuleInset = this.capsuleVisible || !capsuleHideable ? hostCapsuleInset : 0;
    const navHeight = px(this.headerHeight);
    const transparent = this.isTransparent();
    // 透明时 color-scheme 不放在 :root：深色下 Chromium 会给根画布铺深色底，把主题背景图盖住。
    const colorScheme = this.darkMode ? 'dark' : 'light';
    const rootColorScheme = transparent ? '' : `\n  color-scheme: ${colorScheme};`;
    const backgroundRule = transparent
      ? `html, body {\n  background-color: transparent;\n}\nbody {\n  color-scheme: ${colorScheme};\n}\n`
      : '';
    const pageBackground = transparent ? 'transparent' : 'var(--qy-page-bg)';
    // 主题壁纸（方案 B）：面板自己决定怎么画（模糊、遮罩、渐隐）。宿主显示时不模糊、不整体压暗，只把底部淡成页面底色。
    const hasWallpaper = PluginThemeWallpaper.has(this.darkMode);
    const wallpaperValue = hasWallpaper ?
      `url("${PluginWebAssetPolicy.themeWallpaperUrl(PluginThemeWallpaper.version(this.darkMode))}")` : 'none';
    const safeBottomRule = safeBottom > 0
      ? `\nbody::after {\n  content: '';\n  display: block;\n  height: var(--qy-safe-bottom, 0px);\n  pointer-events: none;\n}`
      : '';

    return `<meta http-equiv="Content-Security-Policy" content="default-src 'self' data:; script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data: ${THEME_WALLPAPER_ORIGIN}; font-src 'self' data:; connect-src 'self'; frame-src 'none'; object-src 'none';">
<style id="qingye-theme-tokens">
:root {${rootColorScheme}
  --qy-page-bg: ${pageBg};
  --qy-card-bg: ${cardBg};
  --qy-text: ${textPrimary};
  --qy-subtext: ${textSub};
  --qy-accent: ${accent};
  --qy-divider: ${divider};
  --qy-radius: 14px;
  --qy-safe-bottom: ${safeBottom}px;
  --qy-safe-top: ${safeTop}px;
  --qy-nav-height: ${navHeight}px;
  --qy-capsule-inset: ${capsuleInset}px;
  --qy-wallpaper-url: ${wallpaperValue};
  --qy-wallpaper-aspect: 1080 / 1350;
  --qy-wallpaper-blur: 0px;
  --qy-wallpaper-dim: 0;
}
html[data-qy-nav="host"] [data-qy-nav-hide] {
  display: none !important;
}
${backgroundRule}body {
  background-color: ${pageBackground};
  color: var(--qy-text);
  font-family: system-ui, -apple-system, sans-serif;
  margin: 0;
}${safeBottomRule}
</style>
<script>
(function() {
  window.RTCPeerConnection = undefined;
  window.webkitRTCPeerConnection = undefined;
  // 这段脚本先于插件脚本执行：趁现在把原生的 userActivation 取值器和 Reflect.apply 存下来，
  // 之后插件改写 navigator.userActivation、isActive 或 Function.prototype.call 都骗不过手势检查。
  const reflectApply = Reflect.apply;
  const nativeNavigator = typeof navigator === 'undefined' ? null : navigator;
  const nativeActivation = (function() {
    try {
      const navDesc = Object.getOwnPropertyDescriptor(Navigator.prototype, 'userActivation');
      const activeDesc = Object.getOwnPropertyDescriptor(UserActivation.prototype, 'isActive');
      if (navDesc && typeof navDesc.get === 'function' && activeDesc && typeof activeDesc.get === 'function') {
        return Object.freeze({ nav: navDesc.get, active: activeDesc.get });
      }
    } catch (e) {}
    return null;
  })();
  // 当前是否处在用户点击等交互里。WebView 不支持 userActivation 时照旧放行（与原先一致）；取值出错一律拒绝。
  function hasUserActivation() {
    if (!nativeActivation || !nativeNavigator) return true;
    try {
      const ua = reflectApply(nativeActivation.nav, nativeNavigator, []);
      return reflectApply(nativeActivation.active, ua, []) === true;
    } catch (e) {
      return false;
    }
  }
  // 点击之后隔一段异步（await source.search / callPlugin）再打开详情是常见写法，但 Chromium 的瞬时激活约 5 秒就过期，
  // 搜索往往更久。这里在捕获阶段记下最近一次真实点按（isTrusted 由浏览器给出，插件伪造不了），每次点按发一张「票」：
  // 受门禁的调用都要用掉一张未用过的票——当下的点击里可直接用（安装、外链、选文件、读剪贴板还要求浏览器的瞬时激活仍在），
  // 「打开类」接口在点按后 GESTURE_GRACE_MS 内也可用。一次点按只换一次调用。
  // 只认 click、没有移动的 pointerup 和非连发的 Enter / 空格：滚动、滑动结束时的 touchend 不算点按。
  const GESTURE_GRACE_MS = 10000;
  const TAP_SLOP_PX = 16;
  const dateNow = Date.now;
  const mathAbs = Math.abs;
  let gestureGrantAt = 0;
  let pointerDownX = 0;
  let pointerDownY = 0;
  let pointerDownValid = false;
  let lastPointerTapAt = 0;
  function nowMs() {
    return reflectApply(dateNow, Date, []);
  }
  function grantGesture() {
    gestureGrantAt = nowMs();
  }
  function onTrustedPointerDown(event) {
    if (!event || event.isTrusted !== true) return;
    pointerDownX = Number(event.clientX) || 0;
    pointerDownY = Number(event.clientY) || 0;
    pointerDownValid = true;
  }
  function onTrustedPointerCancel(event) {
    if (!event || event.isTrusted !== true) return;
    pointerDownValid = false;
  }
  function onTrustedPointerUp(event) {
    if (!event || event.isTrusted !== true || !pointerDownValid) return;
    pointerDownValid = false;
    const dx = mathAbs((Number(event.clientX) || 0) - pointerDownX);
    const dy = mathAbs((Number(event.clientY) || 0) - pointerDownY);
    if (dx > TAP_SLOP_PX || dy > TAP_SLOP_PX) return;
    lastPointerTapAt = nowMs();
    grantGesture();
  }
  function onTrustedClick(event) {
    if (!event || event.isTrusted !== true) return;
    // 同一次点按先有 pointerup 再有 click：pointerup 已发过票，click 不再补发（否则用掉一张还能再拿一张）。
    if (lastPointerTapAt > 0 && nowMs() - lastPointerTapAt < 1000) return;
    grantGesture();
  }
  function onTrustedKeyDown(event) {
    if (!event || event.isTrusted !== true || event.repeat === true) return;
    if (event.key !== 'Enter' && event.key !== ' ') return;
    grantGesture();
  }
  window.addEventListener('pointerdown', onTrustedPointerDown, true);
  window.addEventListener('pointercancel', onTrustedPointerCancel, true);
  window.addEventListener('pointerup', onTrustedPointerUp, true);
  window.addEventListener('click', onTrustedClick, true);
  window.addEventListener('keydown', onTrustedKeyDown, true);
  const DEFERRED_GESTURE_METHODS = {
    'source.openBook': 1,
    'bookshelf.openBook': 1,
    'source.openSearch': 1,
    'source.restore': 1,
    'source.setExploreFilter': 1,
    'ui.openPanel': 1,
    'plugin.openRoute': 1,
    'video.player.play': 1,
    'ui.tabs.openSettings': 1,
    'network.requestDomain': 1,
    'reader.pickFont': 1,
    'ui.loginWeb': 1,
    'ui.verifyWeb': 1,
    'speech.speak': 1
  };
  // 受控图片代理地址；已经是本插件代理地址（如 source.explore 给的 coverUrl）原样返回，不会套两层。
  const PROXY_IMAGE_BASE = ${JSON.stringify(proxyBase)};
  function proxyImageUrlOf(url, headers) {
    var u = String(url || '').trim();
    if (u.indexOf(PROXY_IMAGE_BASE + '?') === 0) return u;
    if (!/^https?:\\/\\//i.test(u)) return '';
    var out = PROXY_IMAGE_BASE + '?url=' + encodeURIComponent(u);
    if (headers && typeof headers === 'object' && !Array.isArray(headers)) {
      out += '&headers=' + encodeURIComponent(JSON.stringify(headers));
    }
    return out;
  }
  // 最近一次点按还没用掉且在宽限期内（不消耗）。
  function hasFreshGesture() {
    if (gestureGrantAt <= 0) return false;
    const elapsed = nowMs() - gestureGrantAt;
    return elapsed >= 0 && elapsed <= GESTURE_GRACE_MS;
  }
  // 手势检查并消耗：没有未用过的点按一律拒绝；非打开类还要求浏览器的瞬时激活仍在。放行即作废，一次点按只换一次调用。
  function takeGesture(method) {
    if (!hasFreshGesture()) return false;
    if (DEFERRED_GESTURE_METHODS[method] !== 1 && !hasUserActivation()) return false;
    gestureGrantAt = 0;
    return true;
  }
  let port = null;
  let nextId = 1;
  const pending = new Map();
  const listeners = new Set();
  const queue = [];

  window.__QINGYE_INIT__ = ${initJson};
  const navigationStyle = ${JSON.stringify(navStyle)};
  document.documentElement.setAttribute('data-qy-nav', navigationStyle === 'custom' ? 'custom' : 'host');
  const backgroundStyle = ${JSON.stringify(transparent ? 'transparent' : 'opaque')};
  const hasBackdrop = ${transparent && this.hostBackdrop ? 'true' : 'false'};
  document.documentElement.setAttribute('data-qy-background', backgroundStyle);
  document.documentElement.setAttribute('data-qy-backdrop', hasBackdrop ? '1' : '0');
  document.documentElement.setAttribute('data-qy-wallpaper', ${hasWallpaper ? "'1'" : "'0'"});
  const backListeners = new Set();
  const refreshListeners = new Set();
  const actionListeners = new Set();
  const lifecycleListeners = { appForeground: new Set(), appBackground: new Set(), networkChange: new Set(), navResume: new Set() };
  const navState = { title: '', canGoBack: false, handlesRefresh: false, actions: [] };
  // 胶囊显隐与状态栏样式只在面板设置过时才上报，没设置过时宿主按清单。
  const hostCapsuleInset = ${hostCapsuleInset};
  const capsuleHideable = ${capsuleHideable ? 'true' : 'false'};
  const statusBarStyles = ['auto', 'light', 'dark', 'hidden'];

  // 声明了 bytesFollow 的回复，等紧随其后的 ArrayBuffer。
  let binaryReply = null;

  function deliverReply(waiter, parsed, bytes) {
    if (parsed && typeof parsed === 'object') {
      parsed.bytes = bytes;
      waiter.resolve(parsed);
    } else {
      waiter.resolve(bytes);
    }
  }

  function decodeBase64(b64) {
    const bin = atob(b64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }

  window.addEventListener('message', function(ev) {
    if (ev.data === '__qingye_init_port__' && ev.ports && ev.ports[0]) {
      port = ev.ports[0];
      port.onmessage = function(msgEv) {
        try {
          const data = msgEv.data;
          if (typeof data !== 'string') {
            // 二进制紧跟在声明了 bytesFollow 的 rpcReply 后面到达。
            const awaiting = binaryReply;
            binaryReply = null;
            if (!awaiting) return;
            const bytes = data instanceof ArrayBuffer ? new Uint8Array(data) :
              (ArrayBuffer.isView(data) ? new Uint8Array(data.buffer, data.byteOffset, data.byteLength) : null);
            if (!awaiting.waiter) return;
            if (!bytes || bytes.byteLength !== awaiting.length) {
              awaiting.waiter.reject(new Error('面板 RPC 二进制载荷长度不符'));
              return;
            }
            deliverReply(awaiting.waiter, awaiting.parsed, bytes);
            return;
          }
          const msg = JSON.parse(data);
          if (msg.kind === 'rpcReply') {
            const waiter = pending.get(msg.id) || null;
            if (waiter) pending.delete(msg.id);
            const length = typeof msg.bytesFollow === 'number' ? msg.bytesFollow : 0;
            if (!msg.ok) {
              if (waiter) waiter.reject(new Error(msg.error || 'RPC failed'));
              return;
            }
            const parsed = msg.metaJson ? JSON.parse(msg.metaJson) : null;
            if (length > 0) {
              binaryReply = { waiter: waiter, parsed: parsed, length: length };
              return;
            }
            if (waiter) waiter.resolve(parsed);
          } else if (msg.kind === 'hostMessage') {
            listeners.forEach(function(fn) { try { fn(msg.payload); } catch (_) {} });
          } else if (lifecycleListeners[msg.kind]) {
            const detail = msg.kind === 'navResume' ? (msg.payload || {}).result : msg.payload;
            lifecycleListeners[msg.kind].forEach(function(fn) { try { fn(detail); } catch (_) {} });
          } else if (msg.kind === 'navBack') {
            backListeners.forEach(function(fn) { try { fn(); } catch (_) {} });
          } else if (msg.kind === 'navRefresh') {
            refreshListeners.forEach(function(fn) { try { fn(); } catch (_) {} });
          } else if (msg.kind === 'navAction') {
            const actionId = msg.payload && msg.payload.id;
            actionListeners.forEach(function(fn) { try { fn(actionId); } catch (_) {} });
          }
        } catch (_) {}
      };
      while (queue.length > 0) port.postMessage(queue.shift());
    }
  });

  // 请求带的二进制拷成独立的 ArrayBuffer（视图可能只占底层缓冲区的一段）；空的不发。
  function toArrayBuffer(data) {
    if (data == null) return null;
    let u8;
    if (data instanceof Uint8Array) u8 = data;
    else if (data instanceof ArrayBuffer) u8 = new Uint8Array(data);
    else if (ArrayBuffer.isView(data)) u8 = new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
    else return null;
    if (u8.byteLength === 0) return null;
    return u8.slice().buffer;
  }

  function sendToHost(item) {
    if (port) port.postMessage(item);
    else queue.push(item);
  }

  function invoke(method, payload, bytes) {
    return new Promise(function(resolve, reject) {
      const id = nextId++;
      pending.set(id, { resolve: resolve, reject: reject });
      const packet = { id: id, method: method, payload: payload || {} };
      const buffer = toArrayBuffer(bytes);
      if (buffer) packet.bytesFollow = buffer.byteLength;
      // JSON 头和二进制在同一端口按序发出，宿主收到头后等紧随其后的二进制。
      sendToHost(JSON.stringify(packet));
      if (buffer) sendToHost(buffer);
    });
  }

  function pushNavigation() {
    return invoke('ui.setNavigation', {
      title: navState.title,
      canGoBack: navState.canGoBack,
      handlesRefresh: navState.handlesRefresh,
      actions: navState.actions,
      capsule: navState.capsule,
      statusBar: navState.statusBar
    });
  }

  // 页面内跳转（pushState、后退、改 hash）后让宿主重新量 WebView 历史：没声明 canGoBack 时，
  // 返回键靠它决定是让 WebView 后退还是关闭面板，页头返回钮也跟着显示。
  function notifyHistoryChanged() {
    invoke('ui.historyChanged', {}).catch(function() {});
  }
  (function() {
    const history = window.history;
    const nativePushState = history ? history.pushState : null;
    if (typeof nativePushState === 'function') {
      history.pushState = function() {
        const result = nativePushState.apply(history, arguments);
        notifyHistoryChanged();
        return result;
      };
    }
    window.addEventListener('popstate', notifyHistoryChanged);
    window.addEventListener('hashchange', notifyHistoryChanged);
  })();

  // 面板最上沿现在是什么颜色：从贴着上沿的元素往外找第一个不透明的底色。
  // 滚动过之后上沿是正文内容，颜色一直在变，只看 body / html。
  let lastSurface = '';
  function reportSurface() {
    try {
      let node = window.scrollY > 0 ? document.body : document.elementFromPoint(window.innerWidth / 2, 1) || document.body;
      for (; node; node = node.parentElement) {
        const m = /^rgba?\\((\\d+), *(\\d+), *(\\d+)(?:, *([\\d.]+))?\\)$/.exec(getComputedStyle(node).backgroundColor);
        if (!m || (m[4] !== undefined && Number(m[4]) < 0.99)) continue;
        const color = '#' + [m[1], m[2], m[3]].map(function(v) { return Number(v).toString(16).padStart(2, '0'); }).join('');
        if (color !== lastSurface) {
          lastSurface = color;
          invoke('ui.surfaceChanged', { color: color }).catch(function() {});
        }
        return;
      }
    } catch (e) {}
  }
  (function() {
    let timer = 0;
    function later() {
      clearTimeout(timer);
      timer = setTimeout(reportSurface, 60);
    }
    document.addEventListener('DOMContentLoaded', function() {
      later();
      try {
        // 面板切换自己的深浅色一般是改 html / body 的 class、style 或 data-*。
        const watch = new MutationObserver(later);
        watch.observe(document.documentElement, { attributes: true });
        watch.observe(document.body, { attributes: true, childList: true });
      } catch (e) {}
    });
    window.addEventListener('load', function() { later(); setTimeout(reportSurface, 600); });
  })();

  function setNavigation(opts) {
    const o = opts && typeof opts === 'object' ? opts : {};
    if (typeof o.title === 'string') navState.title = o.title;
    if (typeof o.canGoBack === 'boolean') navState.canGoBack = o.canGoBack;
    if (typeof o.capsule === 'boolean' && capsuleHideable) {
      navState.capsule = o.capsule;
      document.documentElement.style.setProperty('--qy-capsule-inset', (o.capsule ? hostCapsuleInset : 0) + 'px');
    }
    if (typeof o.statusBar === 'string' && statusBarStyles.indexOf(o.statusBar) >= 0) {
      navState.statusBar = o.statusBar;
    }
    if (Array.isArray(o.actions)) {
      navState.actions = o.actions
        .filter(function(a) { return a && typeof a === 'object'; })
        .map(function(a) { return { id: String(a.id || ''), label: String(a.label || ''), icon: String(a.icon || '') }; });
    }
    return pushNavigation();
  }

  function addNavListener(set, fn, onChange) {
    if (typeof fn !== 'function') return function() {};
    set.add(fn);
    if (onChange) onChange();
    return function() {
      set.delete(fn);
      if (onChange) onChange();
    };
  }

  function syncRefreshHandling() {
    const next = refreshListeners.size > 0;
    if (navState.handlesRefresh === next) return;
    navState.handlesRefresh = next;
    pushNavigation();
  }

  // 需要用户点击才能调用的方法：封装函数里各自检查了，底层 invoke 也得查，否则直接 qingye.invoke 就绕过去了。
  const GESTURE_METHODS = {
    'source.openSearch': 1,
    'source.restore': 1,
    'source.setExploreFilter': 1,
    'source.openBook': 1,
    'bookshelf.openBook': 1,
    'ui.pickFile': 1,
    'ui.openUrl': 1,
    'ui.openPanel': 1,
    'ui.readText': 1,
    'plugin.openRoute': 1,
    'plugin.install': 1,
    'video.player.play': 1,
    'ui.tabs.openSettings': 1,
    'network.requestDomain': 1,
    'reader.pickFont': 1,
    'ui.loginWeb': 1,
    'ui.verifyWeb': 1,
    'speech.speak': 1
  };
  var audioLevelSubs = new Map();
  function syncAudioLevelSampling() {
    if (audioLevelSubs.size === 0) {
      invoke('audio.player.setLevelSampling', { enabled: false }).catch(function() {});
      return;
    }
    var minInterval = 1000;
    audioLevelSubs.forEach(function(iv) { if (iv < minInterval) minInterval = iv; });
    invoke('audio.player.setLevelSampling', { enabled: true, intervalMs: minInterval }).catch(function() {});
  }
  // 多选的文件合成一份二进制回来，按各自的位置切开。
  function splitFiles(res) {
    var files = res && Array.isArray(res.files) ? res.files : [];
    return files.map(function(file) {
      if (typeof file.offset !== 'number') return file;
      var out = { name: file.name, size: file.size };
      out.bytes = res.bytes instanceof Uint8Array ? res.bytes.slice(file.offset, file.offset + file.length) : new Uint8Array(0);
      return out;
    });
  }
  // 朗读一段文字：调用在开始合成时就返回，念完由宿主推消息。消息可能比返回值先到，先记下。
  var speechWaiting = new Map();
  var speechEnded = new Map();
  var speechRequests = 0;
  var speechNaturalEndAt = 0;
  function speechBusy() { return speechRequests > 0 || speechWaiting.size > 0; }
  function speechError(code, message) {
    var err = new Error(message || '朗读失败');
    err.code = code || 'FAILED';
    return err;
  }
  function settleSpeech(waiter, msg) {
    if (msg.state === 'failed') waiter.reject(speechError(msg.code, msg.message));
    else waiter.resolve({ status: msg.state, voiceId: waiter.voiceId });
  }
  listeners.add(function(msg) {
    if (!msg || typeof msg !== 'object' || msg.type !== 'speech.state' || msg.state === 'started') return;
    speechNaturalEndAt = msg.state === 'finished' ? nowMs() : 0;
    var waiter = speechWaiting.get(msg.id);
    if (!waiter) {
      if (speechRequests > 0) speechEnded.set(msg.id, msg);
      return;
    }
    speechWaiting.delete(msg.id);
    settleSpeech(waiter, msg);
  });
  function speak(text, opts) {
    var spec = text && typeof text === 'object' ? text : Object.assign({}, opts || {}, { text: String(text == null ? '' : text) });
    // 一次点按只换一次调用；上一条正在念、或刚自己念完的两秒内接着念下一条，不用再点。
    var chained = speechWaiting.size > 0 || (speechNaturalEndAt > 0 && nowMs() - speechNaturalEndAt < 2000);
    if (!takeGesture('speech.speak') && !chained) {
      return Promise.reject(speechError('GESTURE_REQUIRED', 'speech.speak 必须在用户点击等交互中调用'));
    }
    speechNaturalEndAt = 0;
    speechRequests++;
    return invoke('speech.speak', spec).then(function(res) {
      speechRequests--;
      return new Promise(function(resolve, reject) {
        var waiter = { resolve: resolve, reject: reject, voiceId: res.voiceId || '' };
        var ended = speechEnded.get(res.id);
        speechEnded.delete(res.id);
        if (res.code) reject(speechError(res.code, res.message));
        else if (ended) settleSpeech(waiter, ended);
        else speechWaiting.set(res.id, waiter);
      });
    }, function(err) {
      speechRequests--;
      throw err;
    });
  }
  function publicInvoke(method, payload, bytes) {
    const name = String(method || '');
    if (GESTURE_METHODS[name] === 1 && !takeGesture(name)) {
      return Promise.reject(new Error(name + ' 必须在用户点击等交互中调用'));
    }
    return invoke(name, payload, bytes);
  }

  function withTtl(meta, opts) {
    if (opts && typeof opts === 'object' && typeof opts.ttlMs === 'number') meta.ttlMs = opts.ttlMs;
    return meta;
  }
  function readMeta(id, opts) {
    var meta = { id: String(id) };
    var wait = opts && typeof opts === 'object' ? opts.timeoutMs : opts;
    if (wait !== undefined && wait !== null) meta.timeoutMs = wait;
    return meta;
  }
  function requestList(requests) {
    return Array.isArray(requests) ? requests.map(function(r) { return typeof r === 'string' ? { url: r, method: 'GET' } : (r || {}); }) : [];
  }
  function binaryBody(value) {
    if (value instanceof Uint8Array || value instanceof ArrayBuffer) return value;
    return value && ArrayBuffer.isView(value) ? new Uint8Array(value.buffer, value.byteOffset, value.byteLength) : undefined;
  }
  function invokeWithBody(method, spec) {
    var body = binaryBody(spec.body);
    var meta = Object.assign({}, spec);
    if (body !== undefined) delete meta.body;
    return invoke(method, meta, body);
  }
  // 宿主在读完、取完时就收回句柄；之后再读由这里直接回答，不算错误。
  function httpStream(spec) {
    var mode = spec.mode || 'text';
    return invokeWithBody('http.open', spec).then(function(head) {
      var last = null;
      function finish(status) {
        last = { done: true, timedOut: false, status: status };
        if (mode === 'sse') last.events = [];
        else if (mode === 'bytes') last.bytes = new Uint8Array(0);
        else last.text = '';
      }
      return Object.assign({}, head, {
        read: function(opts) {
          if (last) return Promise.resolve(last);
          return invoke('http.read', readMeta(head.id, opts)).then(function(res) {
            var out = Object.assign({}, res);
            if (mode === 'bytes') out.bytes = res.bytes || new Uint8Array(0);
            if (res.done) finish(res.status);
            return out;
          });
        },
        close: function() { return invoke('http.close', { id: head.id }); }
      });
    });
  }
  function batchStream(requests, opts) {
    return invoke('http.batchOpen', Object.assign({}, opts || {}, { requests: requestList(requests) })).then(function(head) {
      var finished = head.total === 0;
      return {
        id: head.id,
        total: head.total,
        next: function(waitOpts) {
          if (finished) return Promise.resolve({ item: null, pending: 0, done: true });
          return invoke('http.batchNext', readMeta(head.id, waitOpts)).then(function(res) {
            if (res.item && res.bytes) res.item.bytes = res.bytes;
            if (res.pending === 0) finished = true;
            return { item: res.item, pending: res.pending, done: res.done };
          });
        },
        cancel: function() { finished = true; return invoke('http.close', { id: head.id }); }
      };
    });
  }
  function wsSend(id, message) {
    return typeof message === 'string' ? invoke('ws.send', { id: String(id), text: message })
      : invoke('ws.send', { id: String(id) }, binaryBody(message));
  }
  function wsRead(id, opts) {
    return invoke('ws.read', readMeta(id, opts)).then(function(res) {
      var all = res.bytes || new Uint8Array(0);
      var out = { closed: res.closed, frames: res.frames.map(function(frame) {
        return typeof frame.text === 'string' ? { text: frame.text } : { bytes: all.slice(frame.offset, frame.offset + frame.length) };
      }) };
      ['code', 'reason', 'error'].forEach(function(key) { if (res[key] !== undefined) out[key] = res[key]; });
      return out;
    });
  }
  window.qingye = Object.freeze({
    initData: window.__QINGYE_INIT__,
    invoke: publicInvoke,
    // interactive：最近点按过（不消耗那张票）才把 handler 当作前台交互；页面加载时就调的 handler 按后台处理，
    // 不能借它弹授权 / 登录 / 保存等系统窗口。
    callPlugin: function(handler, payload, opts) {
      var meta = { handler: handler, payload: payload || {}, interactive: hasFreshGesture() };
      if (opts && typeof opts === 'object' && typeof opts.timeoutMs === 'number') meta.timeoutMs = opts.timeoutMs;
      return invoke('plugin.call', meta);
    },
    onMessage: function(fn) { listeners.add(fn); return function() { listeners.delete(fn); }; },
    // 带上 result 时，同一插件里被它盖住的面板在 ui.onResume 里收到。
    close: function(result) { return invoke('ui.closePanel', { result: result === undefined ? null : result }); },
    lifecycle: Object.freeze({
      onForeground: function(fn) { return addNavListener(lifecycleListeners.appForeground, fn, null); },
      onBackground: function(fn) { return addNavListener(lifecycleListeners.appBackground, fn, null); },
      onNetworkChange: function(fn) {
        if (typeof fn === 'function') invoke('ui.watchNetwork', {}).catch(function() {});
        return addNavListener(lifecycleListeners.networkChange, fn, null);
      }
    }),
    env: Object.freeze({
      info: function() { return invoke('env.info', {}); },
      network: function() { return invoke('env.network', {}); }
    }),
    // 与后台脚本同名：面板里直接用浏览器计时器，不占宿主调用名额。
    sleep: function(ms) {
      var n = Number(ms);
      if (!(n >= 0 && n <= 10000)) return Promise.reject(new Error('sleep 的时长必须是 0-10000 毫秒'));
      return new Promise(function(resolve) { setTimeout(function() { resolve(true); }, n); });
    },
    config: Object.freeze({
      get: function(key) { return invoke('config.get', { key: key || '' }); },
      set: function(key, value) { return invoke('config.set', { key: key, value: value }); }
    }),
    kv: Object.freeze({
      get: function(key) { return invoke('kv.get', { key: key }); },
      set: function(key, value, opts) {
        var meta = { key: key, value: value };
        if (opts && typeof opts === 'object' && typeof opts.ttlMs === 'number') meta.ttlMs = opts.ttlMs;
        return invoke('kv.set', meta);
      },
      getMany: function(keys) { return invoke('kv.getMany', { keys: Array.from(keys || [], String) }); },
      setMany: function(entries, opts) { return invoke('kv.setMany', withTtl({ entries: entries || {} }, opts)); },
      deleteMany: function(keys) { return invoke('kv.deleteMany', { keys: Array.from(keys || [], String) }); },
      delete: function(key) { return invoke('kv.delete', { key: key }); },
      deletePrefix: function(prefix) { return invoke('kv.deletePrefix', { prefix: String(prefix || '') }); },
      usage: function() { return invoke('kv.usage', {}); },
      keys: function() { return invoke('kv.keys', {}); }
    }),
    cache: Object.freeze({
      get: function(key, fallback) {
        return invoke('cache.get', { key: String(key) }).then(function(value) {
          return value === null || value === undefined ? (fallback === undefined ? null : fallback) : value;
        });
      },
      set: function(key, value, opts) { return invoke('cache.set', withTtl({ key: String(key), value: value }, opts)); },
      getMany: function(keys) { return invoke('cache.getMany', { keys: Array.from(keys || [], String) }); },
      setMany: function(entries, opts) { return invoke('cache.setMany', withTtl({ entries: entries || {} }, opts)); },
      delete: function(key) { return invoke('cache.delete', { key: String(key) }); },
      clear: function(prefix) { return invoke('cache.clear', { prefix: String(prefix || '') }); },
      usage: function() { return invoke('cache.usage', {}); }
    }),
    fs: Object.freeze({
      readText: function(path) { return invoke('fs.readText', { path: String(path || '') }); },
      readBytes: function(path) { return invoke('fs.readBytes', { path: String(path || '') }); },
      writeText: function(path, text) { return invoke('fs.writeText', { path: String(path || ''), text: String(text == null ? '' : text) }); },
      writeBytes: function(path, bytes) { return invoke('fs.writeBytes', { path: String(path || '') }, bytes); },
      appendBytes: function(path, bytes) { return invoke('fs.appendBytes', { path: String(path || '') }, bytes); },
      list: function(path, opts) { return invoke('fs.list', { path: String(path || ''), recursive: Boolean(opts && opts.recursive) }); },
      stat: function(path) { return invoke('fs.stat', { path: String(path || '') }); },
      mkdir: function(path) { return invoke('fs.mkdir', { path: String(path || '') }); },
      rename: function(from, to) { return invoke('fs.rename', { from: String(from || ''), to: String(to || '') }); },
      remove: function(path) { return invoke('fs.remove', { path: String(path || '') }); }
    }),
    http: Object.freeze({
      get: function(url, opts) { return invoke('http.request', Object.assign({}, opts || {}, { url: url, method: 'GET' })); },
      post: function(url, body, opts) { return invoke('http.request', Object.assign({}, opts || {}, { url: url, method: 'POST', body: body })); },
      batch: function(requests, opts) {
        var meta = { requests: requestList(requests) };
        if (opts && typeof opts === 'object' && opts.cancelKey) meta.cancelKey = String(opts.cancelKey);
        if (opts && typeof opts === 'object' && typeof opts.concurrency === 'number') meta.concurrency = opts.concurrency;
        if (opts && typeof opts === 'object' && opts.minIntervalMs !== undefined && opts.minIntervalMs !== null) {
          meta.minIntervalMs = opts.minIntervalMs;
        }
        return invoke('http.batch', meta).then(function(items) {
          if (!Array.isArray(items)) return [];
          // 宿主把各项二进制拼成一块随回复发来（items.bytes），各项记偏移与长度。
          var all = items.bytes instanceof Uint8Array ? items.bytes : null;
          return items.map(function(entry) {
            if (!entry || typeof entry !== 'object') return entry;
            if (all && typeof entry.bytesOffset === 'number' && typeof entry.bytesLength === 'number') {
              entry.bytes = all.slice(entry.bytesOffset, entry.bytesOffset + entry.bytesLength);
            } else if (typeof entry.bytesBase64 === 'string' && entry.bytesBase64.length > 0) {
              entry.bytes = decodeBase64(entry.bytesBase64);
            }
            delete entry.bytesOffset;
            delete entry.bytesLength;
            delete entry.bytesBase64;
            return entry;
          });
        });
      },
      all: function(requests, opts) { return window.qingye.http.batch(requests, opts); },
      batchStream: batchStream,
      stream: function(url, opts) { return httpStream(typeof url === 'string' ? Object.assign({}, opts || {}, { url: url }) : (url || {})); },
      download: function(url, path, opts) { return invokeWithBody('http.download', Object.assign({}, opts || {}, { url: String(url), path: String(path) })); },
      cancel: function(cancelKey) { return invoke('http.cancel', { cancelKey: String(cancelKey == null ? '' : cancelKey) }); },
      cookieNames: function(url) { return invoke('http.cookieNames', { url: String(url || '') }); },
      clearCookies: function(url) { return invoke('http.clearCookies', url ? { url: String(url) } : {}); }
    }),
    ws: Object.freeze({
      open: function(spec) {
        return invoke('ws.open', typeof spec === 'string' ? { url: spec } : (spec || {})).then(function(head) {
          return {
            id: head.id,
            send: function(message) { return wsSend(head.id, message); },
            read: function(opts) { return wsRead(head.id, opts); },
            close: function() { return invoke('ws.close', { id: head.id }); }
          };
        });
      },
      send: wsSend,
      read: wsRead,
      close: function(id) { return invoke('ws.close', { id: String(id) }); }
    }),
    // 用户自定义镜像等清单外域名：宿主弹窗确认后加入本插件白名单（须由用户点击触发）。
    network: Object.freeze({
      requestDomain: function(host, opts) {
        if (!takeGesture('network.requestDomain')) {
          return Promise.reject(new Error('network.requestDomain 必须在用户点击等交互中调用'));
        }
        var meta = { host: String(host == null ? '' : host) };
        if (opts && typeof opts === 'object' && opts.reason != null) meta.reason = String(opts.reason);
        return invoke('network.requestDomain', meta);
      },
      grantedDomains: function() { return invoke('network.grantedDomains', {}); },
      revokeDomain: function(host) { return invoke('network.revokeDomain', { host: String(host == null ? '' : host) }); }
    }),
    reader: Object.freeze({
      getBookContext: function() { return invoke('reader.getBookContext', {}); },
      getLastBookContext: function() { return invoke('reader.getLastBookContext', {}); },
      getToc: function(options) {
        return invoke('reader.getToc', typeof options === 'string' ? { bookUrl: options } : (options || {}));
      },
      getBookInfo: function(options) {
        return invoke('reader.getBookInfo', typeof options === 'string' ? { bookUrl: options } : (options || {}));
      },
      getChapterText: function(chapterIndex, options) {
        return invoke('reader.getChapterText', Object.assign({}, options || {}, { chapterIndex: chapterIndex }));
      },
      peekChapters: function(chapterIndexes, options) {
        return invoke('reader.peekChapters', Object.assign({}, options || {}, { chapterIndexes: chapterIndexes || [] }));
      },
      getContentTask: function(chapterIndex) {
        return invoke('reader.getContentTask', chapterIndex === undefined || chapterIndex === null ? {} : { chapterIndex: Number(chapterIndex) });
      },
      invalidateContent: function(options) {
        return invoke('reader.invalidateContent', typeof options === 'number' ? { chapterIndex: options } : (options || {}));
      },
      setStyleRules: function(rules, options) {
        return invoke('reader.setStyleRules', Object.assign({}, options || {}, { rules: rules || [] }));
      },
      getStyleRules: function() { return invoke('reader.getStyleRules', {}); },
      pickFont: function(options) {
        if (!takeGesture('reader.pickFont')) {
          return Promise.reject(new Error('reader.pickFont 必须在用户点击等交互中调用'));
        }
        return invoke('reader.pickFont', options || {});
      },
      getAnnotations: function(chapterIndex) { return invoke('reader.getAnnotations', { chapterIndex: typeof chapterIndex === 'number' ? chapterIndex : -1 }); },
      listAnnotations: function(options) { return invoke('reader.listAnnotations', options || {}); },
      addAnnotation: function(spec) { return invoke('reader.addAnnotation', spec || {}); },
      deleteAnnotation: function(id) { return invoke('reader.deleteAnnotation', { id: String(id == null ? '' : id) }); },
      addAnnotations: function(specs) { return invoke('reader.addAnnotations', { annotations: specs || [] }); },
      deleteAnnotations: function(ids) { return invoke('reader.deleteAnnotations', { ids: ids || [] }); },
      updateAnnotation: function(id, patch) {
        return invoke('reader.updateAnnotation', Object.assign({}, patch || {}, { id: String(id == null ? '' : id) }));
      },
      updateAnnotations: function(updates) { return invoke('reader.updateAnnotations', { updates: updates || [] }); },
      getBookmarks: function() { return invoke('reader.getBookmarks', {}); },
      addBookmark: function(spec) { return invoke('reader.addBookmark', spec || {}); }
    }),
    bookshelf: Object.freeze({
      list: function(options) { return invoke('bookshelf.list', options || {}); },
      has: function(bookUrl) { return invoke('bookshelf.has', { bookUrl: String(bookUrl == null ? '' : bookUrl) }); },
      getReadingStats: function(options) { return invoke('bookshelf.getReadingStats', options || {}); },
      getReadingSessions: function(options) { return invoke('bookshelf.getReadingSessions', options || {}); },
      openBook: function(bookUrl, options) {
        if (!takeGesture('bookshelf.openBook')) {
          return Promise.reject(new Error('bookshelf.openBook 必须在用户点击等交互中调用'));
        }
        return invoke('bookshelf.openBook', Object.assign({}, options || {}, { bookUrl: String(bookUrl == null ? '' : bookUrl) }));
      }
    }),
    source: Object.freeze({
      getSummary: function() { return invoke('source.getSummary', {}); },
      openRoute: function(target) { return invoke('source.openRoute', { target: String(target || '') }); },
      openSearch: function(keyword) {
        if (!takeGesture('source.openSearch')) {
          return Promise.reject(new Error('source.openSearch 必须在用户点击等交互中调用'));
        }
        return invoke('source.openSearch', { keyword: String(keyword == null ? '' : keyword) });
      },
      restore: function() {
        if (!takeGesture('source.restore')) {
          return Promise.reject(new Error('source.restore 必须在用户点击等交互中调用'));
        }
        return invoke('source.restore', {});
      },
      // 本插件内容源的登录 / 机构状态变了：让宿主丢掉这些源的发现缓存。sourceId 省略时刷新全部内容源。
      invalidate: function(sourceId) {
        return invoke('source.invalidate', sourceId == null || sourceId === '' ? {} : { sourceId: String(sourceId) });
      },
      list: function() { return invoke('source.list', {}); },
      exploreMenus: function(sourceId) { return invoke('source.exploreMenus', { sourceId: String(sourceId || '') }); },
      exploreFilters: function(sourceId) { return invoke('source.exploreFilters', { sourceId: String(sourceId || '') }); },
      setExploreFilter: function(sourceId, title, option) {
        if (!takeGesture('source.setExploreFilter')) {
          return Promise.reject(new Error('source.setExploreFilter 必须在用户点击等交互中调用'));
        }
        return invoke('source.setExploreFilter', {
          sourceId: String(sourceId || ''),
          title: String(title == null ? '' : title),
          option: String(option == null ? '' : option)
        });
      },
      // explore(sourceId, menuId, page, { url?, filters? }) 或 explore(sourceId, menuId, { page?, url?, filters? })；
      // url / filters 只对本插件自己的内容源生效，原样交给它的 explore handler，给了 url 时 menuId 可传 null。
      explore: function(sourceId, menuId, page, opts) {
        var o = opts;
        if (page !== null && typeof page === 'object') {
          o = page;
          page = o.page;
        }
        var meta = { sourceId: String(sourceId || ''), menuId: String(menuId || '') };
        if (page !== undefined && page !== null) meta.page = Number(page);
        if (o && typeof o === 'object') {
          if (o.url !== undefined && o.url !== null) meta.url = String(o.url);
          if (o.filters !== undefined && o.filters !== null) meta.filters = o.filters;
        }
        return invoke('source.explore', meta);
      },
      search: function(keyword, opts) {
        var o = (opts && typeof opts === 'object') ? opts : {};
        if (typeof opts === 'string') {
          // 兼容 search(sourceId, keyword, page|opts)：与 explore(sourceId, menuId, page) 同序的写法，
          // 以前会把 sourceId 当关键词搜全部书源，结果全被相关性过滤掉。
          var extra = arguments[2];
          o = (extra && typeof extra === 'object') ? extra : {};
          if (typeof extra === 'number') o = { page: extra };
          o = Object.assign({}, o, { sourceIds: [String(keyword || '')] });
          keyword = opts;
        } else if (typeof opts === 'number') {
          o = { page: opts };
        }
        var meta = { keyword: String(keyword == null ? '' : keyword) };
        if (Array.isArray(o.sourceIds)) meta.sourceIds = o.sourceIds.map(function(id) { return String(id || ''); });
        if (o.page !== undefined && o.page !== null) meta.page = Number(o.page);
        if (o.limit !== undefined && o.limit !== null) meta.limit = Number(o.limit);
        if (o.timeoutMs !== undefined && o.timeoutMs !== null) meta.timeoutMs = Number(o.timeoutMs);
        return invoke('source.search', meta);
      },
      openBook: function(target, options) {
        if (!takeGesture('source.openBook')) {
          return Promise.reject(new Error('source.openBook 必须在用户点击等交互中调用'));
        }
        return invoke('source.openBook', Object.assign({}, options || {}, target && typeof target === 'object'
          ? { book: target } : { itemId: String(target || '') }));
      }
    }),
    plugin: Object.freeze({
      getSummary: function() { return invoke('plugin.getSummary', {}); },
      openRoute: function(target, options) {
        if (!takeGesture('plugin.openRoute')) {
          return Promise.reject(new Error('plugin.openRoute 必须在用户点击等交互中调用'));
        }
        var o = options && typeof options === 'object' ? options : {};
        return invoke('plugin.openRoute', Object.assign({}, o, { target: String(target || '') }));
      },
      install: function(spec, bytes) {
        if (!takeGesture('plugin.install')) {
          return Promise.reject(new Error('plugin.install 必须在用户点击等交互中调用'));
        }
        var s = spec && typeof spec === 'object' ? Object.assign({}, spec) : {};
        var bin = bytes;
        if (bin === undefined && (s.bytes instanceof Uint8Array || s.bytes instanceof ArrayBuffer || ArrayBuffer.isView(s.bytes))) {
          bin = s.bytes;
          delete s.bytes;
        }
        return invoke('plugin.install', s, bin);
      },
      onChange: function(fn) {
        if (typeof fn !== 'function') return function() {};
        var wrapped = function(msg) {
          if (msg && typeof msg === 'object' && msg.type === 'plugin.registry.changed' && msg.summary) {
            fn(msg.summary);
          }
        };
        listeners.add(wrapped);
        return function() { listeners.delete(wrapped); };
      }
    }),
    sync: Object.freeze({
      getSummary: function() { return invoke('sync.getSummary', {}); },
      openRoute: function(target) { return invoke('sync.openRoute', { target: String(target || '') }); },
      syncNow: function() { return invoke('sync.syncNow', {}); }
    }),
    account: Object.freeze({
      getSummary: function() { return invoke('account.getSummary', {}); },
      openRoute: function(target) { return invoke('account.openRoute', { target: String(target || '') }); },
      logout: function() { return invoke('account.logout', {}); }
    }),
    mimo: Object.freeze({
      getSummary: function() { return invoke('mimo.getSummary', {}); },
      openRoute: function(target) { return invoke('mimo.openRoute', { target: String(target || '') }); },
      setEnabled: function(enabled) { return invoke('mimo.setEnabled', { enabled: Boolean(enabled) }); },
      clearCache: function() { return invoke('mimo.clearCache', {}); }
    }),
    cast: Object.freeze({
      getSummary: function() { return invoke('cast.getSummary', {}); },
      openRoute: function(target) { return invoke('cast.openRoute', { target: String(target || '') }); },
      setEnabled: function(enabled) { return invoke('cast.setEnabled', { enabled: Boolean(enabled) }); }
    }),
    aiSuperRes: Object.freeze({
      getSummary: function() { return invoke('aiSuperRes.getSummary', {}); },
      openRoute: function(target) { return invoke('aiSuperRes.openRoute', { target: String(target || '') }); }
    }),
    aiColor: Object.freeze({
      getSummary: function() { return invoke('aiColor.getSummary', {}); },
      openRoute: function(target) { return invoke('aiColor.openRoute', { target: String(target || '') }); }
    }),
    aiTranslate: Object.freeze({
      getSummary: function() { return invoke('aiTranslate.getSummary', {}); },
      openRoute: function(target) { return invoke('aiTranslate.openRoute', { target: String(target || '') }); }
    }),
    aiSubtitle: Object.freeze({
      getSummary: function() { return invoke('aiSubtitle.getSummary', {}); },
      openRoute: function(target) { return invoke('aiSubtitle.openRoute', { target: String(target || '') }); }
    }),
    eyeTurn: Object.freeze({
      getSummary: function() { return invoke('eyeTurn.getSummary', {}); },
      openRoute: function(target) { return invoke('eyeTurn.openRoute', { target: String(target || '') }); }
    }),
    speech: Object.freeze({
      speak: speak,
      stop: function() { return invoke('speech.stop', {}); },
      get speaking() { return speechBusy(); },
      getState: function() { return invoke('speech.getState', {}); },
      getVoices: function() { return invoke('speech.getVoices', {}); },
      onStateChange: function(fn) {
        if (typeof fn !== 'function') return function() {};
        var wrapped = function(msg) {
          if (msg && typeof msg === 'object' && msg.type === 'speech.state') {
            fn({ id: msg.id, state: msg.state, code: msg.code, message: msg.message });
          }
        };
        listeners.add(wrapped);
        return function() { listeners.delete(wrapped); };
      }
    }),
    tts: Object.freeze({
      refreshVoices: function() { return invoke('tts.refreshVoices', {}); }
    }),
    audio: Object.freeze({
      ambient: Object.freeze({
        play: function(spec) { return invoke('audio.ambient.play', spec || {}); },
        setVolume: function(id, volume) { return invoke('audio.ambient.setVolume', { id: String(id || ''), volume: Number(volume) }); },
        setMasterVolume: function(volume) { return invoke('audio.ambient.setMasterVolume', { volume: Number(volume) }); },
        pause: function() { return invoke('audio.ambient.pause', {}); },
        resume: function() { return invoke('audio.ambient.resume', {}); },
        stop: function(id) { return invoke('audio.ambient.stop', id === undefined || id === null ? {} : { id: String(id) }); },
        setFollowPrimary: function(enabled) { return invoke('audio.ambient.setFollowPrimary', { enabled: Boolean(enabled) }); },
        setTimer: function(minutes) { return invoke('audio.ambient.setTimer', { minutes: Number(minutes || 0) }); },
        getState: function() { return invoke('audio.ambient.getState', {}); },
        onStateChange: function(fn) {
          if (typeof fn !== 'function') return function() {};
          var wrapped = function(msg) {
            if (msg && typeof msg === 'object' && msg.type === 'audio.ambient.state') {
              fn(msg.state);
            }
          };
          listeners.add(wrapped);
          return function() { listeners.delete(wrapped); };
        }
      }),
      player: Object.freeze({
        play: function(spec) { return invoke('audio.player.play', spec || {}); },
        pause: function() { return invoke('audio.player.pause', {}); },
        resume: function() { return invoke('audio.player.resume', {}); },
        toggle: function() { return invoke('audio.player.toggle', {}); },
        stop: function() { return invoke('audio.player.stop', {}); },
        seek: function(positionMs) { return invoke('audio.player.seek', { positionMs: Number(positionMs || 0) }); },
        seekBy: function(deltaMs) { return invoke('audio.player.seekBy', { deltaMs: Number(deltaMs || 0) }); },
        next: function() { return invoke('audio.player.next', {}); },
        previous: function() { return invoke('audio.player.previous', {}); },
        jumpTo: function(index, positionMs) {
          var meta = { index: Number(index || 0) };
          if (positionMs !== undefined && positionMs !== null) meta.positionMs = Number(positionMs);
          return invoke('audio.player.jumpTo', meta);
        },
        setQueue: function(tracks, index) {
          var meta = { tracks: Array.isArray(tracks) ? tracks : [] };
          if (index !== undefined && index !== null) meta.index = Number(index);
          return invoke('audio.player.setQueue', meta);
        },
        setSpeed: function(speed) { return invoke('audio.player.setSpeed', { speed: Number(speed || 1) }); },
        setTimer: function(minutes, options) {
          return invoke('audio.player.setTimer', {
            minutes: Number(minutes || 0),
            fadeOutSeconds: Number((options && options.fadeOutSeconds) || 0)
          });
        },
        setVolume: function(volume) { return invoke('audio.player.setVolume', { volume: Number(volume) }); },
        updateTrackSource: function(index, spec) {
          return invoke('audio.player.updateTrackSource', Object.assign({}, spec || {}, { index: Number(index) }));
        },
        getState: function() { return invoke('audio.player.getState', {}); },
        setLevelSampling: function(opts) {
          var o = opts && typeof opts === 'object' ? opts : { enabled: Boolean(opts) };
          var meta = { enabled: Boolean(o.enabled) };
          if (o.intervalMs !== undefined && o.intervalMs !== null) meta.intervalMs = Number(o.intervalMs);
          return invoke('audio.player.setLevelSampling', meta);
        },
        onStateChange: function(fn) {
          if (typeof fn !== 'function') return function() {};
          var wrapped = function(msg) {
            if (msg && typeof msg === 'object' && msg.type === 'audio.player.state') {
              fn(msg.state);
            }
          };
          listeners.add(wrapped);
          return function() { listeners.delete(wrapped); };
        },
        onLevel: function(fn, opts) {
          if (typeof fn !== 'function') return function() {};
          var rawIv = opts && typeof opts === 'object' ? Number(opts.intervalMs) : 100;
          var iv = isFinite(rawIv) ? Math.max(60, Math.min(1000, Math.round(rawIv))) : 100;
          var wrapped = function(msg) {
            if (msg && typeof msg === 'object' && msg.type === 'audio.player.level' && msg.frame) {
              fn(msg.frame);
            }
          };
          listeners.add(wrapped);
          audioLevelSubs.set(wrapped, iv);
          syncAudioLevelSampling();
          return function() {
            listeners.delete(wrapped);
            if (audioLevelSubs.delete(wrapped)) {
              syncAudioLevelSampling();
            }
          };
        }
      })
    }),
    video: Object.freeze({
      player: Object.freeze({
        play: function(spec) {
          if (!takeGesture('video.player.play')) {
            return Promise.reject(new Error('video.player.play 必须在用户点击等交互中调用'));
          }
          return invoke('video.player.play', spec || {});
        },
        pause: function() { return invoke('video.player.pause', {}); },
        resume: function() { return invoke('video.player.resume', {}); },
        toggle: function() { return invoke('video.player.toggle', {}); },
        stop: function() { return invoke('video.player.stop', {}); },
        seek: function(positionMs) { return invoke('video.player.seek', { positionMs: Number(positionMs || 0) }); },
        seekBy: function(deltaMs) { return invoke('video.player.seekBy', { deltaMs: Number(deltaMs || 0) }); },
        next: function() { return invoke('video.player.next', {}); },
        previous: function() { return invoke('video.player.previous', {}); },
        jumpTo: function(index, positionMs) {
          var meta = { index: Number(index || 0) };
          if (positionMs !== undefined && positionMs !== null) meta.positionMs = Number(positionMs);
          return invoke('video.player.jumpTo', meta);
        },
        setQueue: function(tracks, index) {
          var meta = { tracks: Array.isArray(tracks) ? tracks : [] };
          if (index !== undefined && index !== null) meta.index = Number(index);
          return invoke('video.player.setQueue', meta);
        },
        setSpeed: function(speed) { return invoke('video.player.setSpeed', { speed: Number(speed || 1) }); },
        setMuted: function(muted) { return invoke('video.player.setMuted', { muted: Boolean(muted) }); },
        setSubtitles: function(lang) { return invoke('video.player.setSubtitles', { lang: lang ? String(lang) : '' }); },
        updateTrackSource: function(index, spec) {
          var meta = Object.assign({}, spec && typeof spec === 'object' ? spec : {}, { index: Number(index || 0) });
          return invoke('video.player.updateTrackSource', meta);
        },
        getState: function() { return invoke('video.player.getState', {}); },
        onStateChange: function(fn) {
          if (typeof fn !== 'function') return function() {};
          var wrapped = function(msg) {
            if (msg && typeof msg === 'object' && msg.type === 'video.player.state') {
              fn(msg.state);
            }
          };
          listeners.add(wrapped);
          return function() { listeners.delete(wrapped); };
        }
      })
    }),
    ui: Object.freeze({
      navigationStyle: navigationStyle,
      backgroundStyle: backgroundStyle,
      hasBackdrop: hasBackdrop,
      setNavigation: setNavigation,
      setTitle: function(title) { return setNavigation({ title: String(title == null ? '' : title) }); },
      // 打开站点登录窗口，用户点「完成」后取回点名的 Cookie / 页面存储值（需 webview.verify，须由用户点击触发）。
      loginWeb: function(spec) {
        if (!takeGesture('ui.loginWeb')) {
          return Promise.reject(new Error('ui.loginWeb 必须在用户点击等交互中调用'));
        }
        return invoke('ui.loginWeb', spec && typeof spec === 'object' ? spec : {});
      },
      onBack: function(fn) { return addNavListener(backListeners, fn, null); },
      onRefresh: function(fn) { return addNavListener(refreshListeners, fn, syncRefreshHandling); },
      onAction: function(fn) { return addNavListener(actionListeners, fn, null); },
      onResume: function(fn) { return addNavListener(lifecycleListeners.navResume, fn, null); },
      haptic: function(strength) { return invoke('ui.haptic', { strength: strength === 'heavy' ? 'heavy' : 'light' }); },
      verifyWeb: function(spec) {
        if (!takeGesture('ui.verifyWeb')) {
          return Promise.reject(new Error('ui.verifyWeb 必须在用户点击等交互中调用'));
        }
        return invoke('ui.verifyWeb', Object.assign({}, spec && typeof spec === 'object' ? spec : {}, { detail: true }));
      },
      toast: function(message) { return invoke('ui.toast', { message: message }); },
      pickFile: function(spec) {
        var s = spec || {};
        if (!takeGesture('ui.pickFile')) {
          return Promise.reject(new Error('ui.pickFile 必须在用户点击等交互中调用'));
        }
        return invoke('ui.pickFile', s).then(function(res) {
          if (s.multiple === true) return splitFiles(res);
          if (res && typeof res === 'object' && !res.dataPath && s.folder !== true && s.as !== 'text' && !(res.bytes instanceof Uint8Array)) {
            res.bytes = new Uint8Array(0);
          }
          return res;
        });
      },
      saveFile: function(spec, bytes) { return invoke('ui.saveFile', spec || {}, bytes); },
      share: function(spec, bytes) { return invoke('ui.share', spec || {}, bytes); },
      copyText: function(text) { return invoke('ui.copyText', { text: String(text == null ? '' : text) }); },
      readText: function(opts) {
        if (!takeGesture('ui.readText')) {
          return Promise.reject(new Error('ui.readText 必须在用户点击等交互中调用'));
        }
        return invoke('ui.readText', opts && typeof opts === 'object' ? opts : {});
      },
      openUrl: function(url, opts) {
        if (!takeGesture('ui.openUrl')) {
          return Promise.reject(new Error('ui.openUrl 必须在用户点击等交互中调用'));
        }
        var o = opts && typeof opts === 'object' ? opts : {};
        return invoke('ui.openUrl', Object.assign({}, o, { url: String(url == null ? '' : url) }));
      },
      openPanel: function(spec) {
        if (!takeGesture('ui.openPanel')) {
          return Promise.reject(new Error('ui.openPanel 必须在用户点击等交互中调用'));
        }
        var o = spec && typeof spec === 'object' ? spec : {};
        return invoke('ui.openPanel', Object.assign({}, o, { panel: String(o.panel == null ? '' : o.panel) }));
      },
      tabs: Object.freeze({
        getBottomBar: function() { return invoke('ui.tabs.getBottomBar', {}); },
        isMounted: function(tabId) { return invoke('ui.tabs.isMounted', { tabId: tabId == null ? '' : String(tabId) }); },
        openSettings: function() {
          if (!takeGesture('ui.tabs.openSettings')) {
            return Promise.reject(new Error('ui.tabs.openSettings 必须在用户点击等交互中调用'));
          }
          return invoke('ui.tabs.openSettings', {});
        },
        onBottomBarChange: function(fn) {
          if (typeof fn !== 'function') return function() {};
          var wrapped = function(msg) {
            if (msg && typeof msg === 'object' && msg.type === 'ui.tabs.bottomBarChanged' && msg.state) {
              fn(msg.state);
            }
          };
          listeners.add(wrapped);
          return function() { listeners.delete(wrapped); };
        }
      }),
      proxyImageUrl: function(url, headers) {
        return proxyImageUrlOf(url, headers);
      },
      // 一批同步换成代理地址（不经宿主往返）：列表渲染时一步到位。
      proxyImageUrls: function(urls, headers) {
        if (!Array.isArray(urls)) return [];
        var out = [];
        for (var i = 0; i < urls.length; i++) out.push(proxyImageUrlOf(urls[i], headers));
        return out;
      }
    })
  });
})();
</script>`;
  }

  private static detectImageMime(bytes: Uint8Array): string {
    if (bytes.byteLength < 4) return '';
    if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4E && bytes[3] === 0x47) return 'image/png';
    if (bytes[0] === 0xFF && bytes[1] === 0xD8 && bytes[2] === 0xFF) return 'image/jpeg';
    if (bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x38) return 'image/gif';
    if (bytes[0] === 0x42 && bytes[1] === 0x4D) return 'image/bmp';
    if (bytes.byteLength >= 12 &&
      bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 &&
      bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50) {
      return 'image/webp';
    }
    return '';
  }

  private static extractRequestHeader(headers: Array<Header>, lowerKey: string): string {
    for (let i = 0; i < headers.length; i++) {
      const item = headers[i];
      if (item && item.headerKey && item.headerKey.trim().toLowerCase() === lowerKey) {
        return item.headerValue || '';
      }
    }
    return '';
  }

  private static allowsImageRequest(req?: WebResourceRequest): boolean {
    if (!req) return false;
    let method = '';
    let headers: Array<Header> = [];
    try {
      method = req.getRequestMethod() || '';
    } catch (_) {}
    try {
      headers = req.getRequestHeader() || [];
    } catch (_) {}
    const secFetchDest = PluginSandboxWebView.extractRequestHeader(headers, 'sec-fetch-dest');
    const accept = PluginSandboxWebView.extractRequestHeader(headers, 'accept');
    return PluginWebAssetPolicy.allowsImageProxyRequest(method, secFetchDest, accept);
  }

  private static denyResponse(reason: string): WebResourceResponse {
    const resp = new WebResourceResponse();
    resp.setResponseData('');
    resp.setResponseCode(403);
    resp.setReasonMessage(reason);
    return resp;
  }

  /** 由宿主取好的图片：只回图片请求，取不到或不是图片都是 404。 */
  private static serveHostImage(req: WebResourceRequest | undefined, label: string,
    load: () => Promise<Uint8Array | null>): WebResourceResponse {
    if (!PluginSandboxWebView.allowsImageRequest(req)) {
      return PluginSandboxWebView.denyResponse(`${label} requires image request`);
    }
    const resp = new WebResourceResponse();
    resp.setResponseIsReady(false);
    const fail = (): void => {
      resp.setResponseData('');
      resp.setResponseCode(404);
      resp.setReasonMessage(`${label} unavailable`);
      resp.setResponseIsReady(true);
    };
    load().then((bytes: Uint8Array | null) => {
      const mime = bytes && bytes.byteLength <= MAX_PROXY_IMAGE_BYTES ? PluginSandboxWebView.detectImageMime(bytes) : '';
      if (!bytes || !mime) {
        fail();
        return;
      }
      const buf = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
      resp.setResponseCode(200);
      resp.setReasonMessage('OK');
      resp.setResponseMimeType(mime);
      resp.setResponseData(buf);
      resp.setResponseIsReady(true);
    }).catch(() => fail());
    return resp;
  }

  /**
   * 主题壁纸：只回图片请求，且不带 CORS 头——对插件页面是跨源资源，能显示但读不到像素。
   * 每次都按当前主题取图，地址里的版本号只负责让缓存失效。
   */
  private serveThemeWallpaper(url: string, req?: WebResourceRequest): WebResourceResponse | null {
    if (!PluginWebAssetPolicy.isThemeWallpaperUrl(url)) return null;
    if (!PluginSandboxWebView.allowsImageRequest(req)) {
      return PluginSandboxWebView.denyResponse('Wallpaper requires image request');
    }
    const resp = new WebResourceResponse();
    resp.setResponseIsReady(false);
    const fail = (): void => {
      resp.setResponseData('');
      resp.setResponseCode(404);
      resp.setReasonMessage('No wallpaper');
      resp.setResponseIsReady(true);
    };
    PluginThemeWallpaper.loadBytes(getContext(this), this.darkMode)
      .then((bytes: Uint8Array | null) => {
        const mime = bytes ? PluginSandboxWebView.detectImageMime(bytes) : '';
        if (!bytes || !mime) {
          fail();
          return;
        }
        const buf = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
        resp.setResponseCode(200);
        resp.setReasonMessage('OK');
        resp.setResponseMimeType(mime);
        resp.setResponseData(buf);
        resp.setResponseIsReady(true);
      })
      .catch(() => fail());
    return resp;
  }

  /** source.read 结果里的封面：宿主按书源规则下载（必要时解密），不经插件 domains 白名单，也不把原地址交给面板。 */
  private serveSourceCover(url: string, req?: WebResourceRequest): WebResourceResponse | null {
    const itemId = PluginSourceAccessBridge.parseCoverProxyUrl(url, this.pluginId);
    if (!itemId) return null;
    return PluginSandboxWebView.serveHostImage(req, 'Cover', (): Promise<Uint8Array | null> =>
      PluginSourceAccessBridge.loadCoverBytes(getContext(this), this.pluginId, itemId));
  }

  /** 书架上的书的封面：插件看得到这本书才给，规则与 reader.getBookInfo 相同。 */
  private serveShelfCover(url: string, req?: WebResourceRequest): WebResourceResponse | null {
    const bookUrl = PluginShelfCover.parse(url, this.pluginId);
    if (!bookUrl) return null;
    const permissions = PluginRegistry.getInstance().getPlugin(this.pluginId)?.manifest.permissions || [];
    const allowShelf = permissions.includes('bookshelf.list');
    if (!allowShelf && !permissions.includes('bookshelf.read')) {
      return PluginSandboxWebView.denyResponse('Cover requires bookshelf permission');
    }
    return PluginSandboxWebView.serveHostImage(req, 'Cover', (): Promise<Uint8Array | null> =>
      PluginLibraryBridge.coverBytes(getContext(this), bookUrl, allowShelf));
  }

  private serveProxiedImage(url: string, req?: WebResourceRequest): WebResourceResponse | null {
    const resolved = PluginWebAssetPolicy.resolveProxyImage(url, this.pluginId);
    if (!resolved) return null;
    if (!PluginSandboxWebView.allowsImageRequest(req)) {
      return PluginSandboxWebView.denyResponse('Image proxy requires image request');
    }

    const resp = new WebResourceResponse();
    resp.setResponseIsReady(false);
    const metaJson = JSON.stringify({
      url: resolved.targetUrl,
      method: 'GET',
      headers: resolved.headers,
      responseType: 'bytes',
      timeoutMs: 15000
    });
    PluginRegistry.getInstance()
      .dispatchPanelHostCall(this.pluginId, 'http.request', metaJson)
      .then((res) => {
        const bytes = res.bytes;
        const mime = bytes && bytes.byteLength > 0 && bytes.byteLength <= MAX_PROXY_IMAGE_BYTES
          ? PluginSandboxWebView.detectImageMime(bytes)
          : '';
        if (!bytes || !mime) {
          resp.setResponseData('');
          resp.setResponseCode(415);
          resp.setReasonMessage('Unsupported image response');
          resp.setResponseIsReady(true);
          return;
        }
        const buf = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
        resp.setResponseCode(200);
        resp.setReasonMessage('OK');
        resp.setResponseMimeType(mime);
        resp.setResponseData(buf);
        resp.setResponseIsReady(true);
      })
      .catch(() => {
        resp.setResponseData('');
        resp.setResponseCode(403);
        resp.setReasonMessage('Image proxy blocked or failed');
        resp.setResponseIsReady(true);
      });
    return resp;
  }

  private serveLocalAsset(url: string, isMainFrame: boolean): WebResourceResponse {
    const deny = (reason: string): WebResourceResponse => {
      const resp = new WebResourceResponse();
      resp.setResponseData('');
      resp.setResponseCode(403);
      resp.setReasonMessage(reason);
      return resp;
    };

    const resolved = PluginWebAssetPolicy.resolveVirtualAsset(url, this.pluginId);
    if (!resolved) {
      return deny('Blocked external resource');
    }

    const record = PluginRegistry.getInstance().getPlugin(this.pluginId);
    if (!record || !record.enabled) {
      return deny('Plugin disabled');
    }

    const absFile = `${record.installDir}/${resolved.relPath}`;
    const resp = new WebResourceResponse();
    resp.setResponseIsReady(false);
    const fillDeny = (reason: string): void => {
      resp.setResponseData('');
      resp.setResponseCode(403);
      resp.setReasonMessage(reason);
      resp.setResponseIsReady(true);
    };
    (async (): Promise<void> => {
      try {
        const stat = await fs.stat(absFile);
        if (!stat.isFile() || stat.size > 16 * 1024 * 1024) {
          fillDeny('Asset unavailable');
          return;
        }
        const fd = await fs.open(absFile, fs.OpenMode.READ_ONLY);
        const buf = new ArrayBuffer(stat.size);
        try {
          if (stat.size > 0) await fs.read(fd.fd, buf);
        } finally {
          await fs.close(fd);
        }

        resp.setResponseCode(200);
        resp.setReasonMessage('OK');
        const semiIdx = resolved.mimeType.indexOf(';');
        const pureMime = semiIdx >= 0 ? resolved.mimeType.slice(0, semiIdx).trim() : resolved.mimeType;
        resp.setResponseMimeType(pureMime);
        if (pureMime === 'application/wasm') {
          resp.setResponseHeader([{ headerKey: 'Content-Type', headerValue: pureMime }]);
        }
        if (pureMime.startsWith('text/') || pureMime === 'application/javascript' || pureMime === 'application/json' ||
          pureMime === 'image/svg+xml') {
          resp.setResponseEncoding('utf-8');
        }

        if (isMainFrame && pureMime === 'text/html') {
          const htmlText = util.TextDecoder.create('utf-8').decodeToString(new Uint8Array(buf));
          const injected = injectPanelPreamble(htmlText, this.buildInjectedPreamble());
          resp.setResponseData(injected);
        } else {
          resp.setResponseData(buf);
        }
        resp.setResponseIsReady(true);
      } catch (_) {
        fillDeny('Failed to read plugin asset');
      }
    })();
    return resp;
  }

  private navigateToPanel(): void {
    if (!this.attached || !this.blankReady || !this.pluginId || !this.panelPath) return;
    this.loading = true;
    this.errorText = '';
    try {
      const targetUrl = PluginWebAssetPolicy.buildPanelUrl(this.pluginId, this.panelPath);
      if (this.navigatedUrl === targetUrl) return;
      this.navigatedUrl = targetUrl;
      this.historyBaselinePending = true;
      this.controller.loadUrl(targetUrl);
    } catch (e) {
      this.loading = false;
      this.errorText = e instanceof Error ? e.message : '无法加载插件面板';
    }
  }

  build() {
    Stack() {
      if (!WebRuntimeAvailability.isAvailable()) {
        Column({ space: 8 }) {
          Text('当前设备不支持 Web 面板运行环境')
            .fontColor(ThemeRuntime.subTextColor(this.darkMode))
        }.width('100%').height('100%').justifyContent(FlexAlign.Center)
      } else if (!this.errorText) {
        Web({
          src: 'about:blank',
          controller: this.controller,
          incognitoMode: true,
          renderMode: RenderMode.SYNC_RENDER
        })
          .width('100%')
          .height('100%')
          .backgroundColor(this.surfaceColor())
          .darkMode(this.darkMode ? WebDarkMode.On : WebDarkMode.Off)
          .forceDarkAccess(false)
          .javaScriptAccess(true)
          .blockNetwork(true)
          .fileAccess(false)
          .domStorageAccess(false)
          .databaseAccess(false)
          .geolocationAccess(false)
          // Must stay enabled: with onlineImageAccess(false) ArkWeb defers every <img> forever (no onload/onerror),
          // including https://plugin.qingye.local assets, __proxy_image and data: URLs. The security boundary is
          // onInterceptRequest below (virtual origin + proxy only, everything else 403) plus blockNetwork(true).
          .imageAccess(true)
          .onlineImageAccess(true)
          .multiWindowAccess(false)
          .allowWindowOpenMethod(false)
          .onPermissionRequest((event: OnPermissionRequestEvent): void => event.request.deny())
          .onShowFileSelector((event: OnShowFileSelectorEvent): boolean => {
            event.result.handleFileList([]);
            return true;
          })
          .onAlert((event: OnAlertEvent): boolean => {
            event.result.handleCancel();
            return true;
          })
          .onConfirm((event: OnConfirmEvent): boolean => {
            event.result.handleCancel();
            return true;
          })
          .onPrompt((event: OnPromptEvent): boolean => {
            event.result.handleCancel();
            return true;
          })
          .onOverrideUrlLoading((request: WebResourceRequest): boolean => {
            const url = request.getRequestUrl();
            if (PluginWebAssetPolicy.allowsNavigation(url, this.pluginId)) return false;
            return true;
          })
          .onLoadIntercept((event?: OnLoadInterceptEvent): boolean => {
            if (!event?.data) return false;
            const url = event.data.getRequestUrl();
            return !PluginWebAssetPolicy.allowsNavigation(url, this.pluginId) &&
              !PluginWebAssetPolicy.allowsInlineDataUrl(url);
          })
          .onInterceptRequest((event?: OnInterceptRequestEvent): WebResourceResponse | null => {
            const url = event?.request?.getRequestUrl() || '';
            if (url === 'about:blank' || url === 'about:srcdoc' || PluginWebAssetPolicy.allowsInlineDataUrl(url)) {
              return null;
            }
            const isMainFrame = event?.request?.isMainFrame() === true;
            if (!isMainFrame) {
              const wallpaper = this.serveThemeWallpaper(url, event?.request);
              if (wallpaper) return wallpaper;
              const sourceCover = this.serveSourceCover(url, event?.request);
              if (sourceCover) return sourceCover;
              const shelfCover = this.serveShelfCover(url, event?.request);
              if (shelfCover) return shelfCover;
              const proxied = this.serveProxiedImage(url, event?.request);
              if (proxied) return proxied;
            }
            return this.serveLocalAsset(url, isMainFrame);
          })
          // ArkWeb dispatches the declarative src ('about:blank') after onControllerAttached; wait for
          // that initial blank to finish so it does not abort loadUrl() with ERR_ABORTED(-3).
          .onControllerAttached((): void => {
            this.attached = true;
            if (this.blankReady) {
              this.navigateToPanel();
            }
          })
          .onPageEnd((event: OnPageEndEvent): void => {
            if (event.url === 'about:blank' || event.url.startsWith('about:')) {
              if (!this.blankReady) {
                this.blankReady = true;
                this.navigateToPanel();
              }
              return;
            }
            this.setupMessageChannel();
            if (this.historyBaselinePending) {
              this.historyBaselinePending = false;
              try {
                this.controller.clearHistory();
              } catch (_) {}
            }
            this.loading = false;
            this.refreshHistoryState();
          })
          // 同文档跳转（pushState / 后退）也会走这里；ArkWeb 不保证每次都回调，预置脚本另外上报 ui.historyChanged。
          .onRefreshAccessedHistory((): void => {
            this.refreshHistoryState();
          })
          .onErrorReceive((event: OnErrorReceiveEvent): void => {
            if (event.request.isMainFrame() && event.request.getRequestUrl() !== 'about:blank') {
              const code = event.error.getErrorCode();
              const info = event.error.getErrorInfo();
              console.warn('[PluginSandboxWebView] mainFrame load error:', code, info, event.request.getRequestUrl());
              this.loading = false;
              this.errorText = `插件面板加载失败 (${code})`;
            }
          })
          .onConsole((event): boolean => {
            if (event?.message) {
              const lvl = event.message.getMessageLevel();
              if (lvl === MessageLevel.Error || lvl === MessageLevel.Warn) {
                console.warn('[PluginSandboxWebView:console]', event.message.getMessage());
              }
            }
            return false;
          })
      }

      if (this.loading || this.errorText) {
        Column({ space: 12 }) {
          if (!this.errorText) {
            LoadingProgress().width(30).height(30).color(ThemeRuntime.accentColor(this.darkMode))
          }
          Text(this.errorText || '加载插件界面中…')
            .fontColor(ThemeRuntime.subTextColor(this.darkMode))
          if (this.errorText) {
            Button('重试')
              .height(34)
              .fontColor(ThemeRuntime.onFillColor(ThemeRuntime.accentColor(this.darkMode)))
              .backgroundColor(ThemeRuntime.accentColor(this.darkMode))
              .onClick((): void => this.retryLoad())
          }
        }
        .width('100%')
        .height('100%')
        .justifyContent(FlexAlign.Center)
        .backgroundColor(this.surfaceColor())
      }
    }
    .width('100%')
    .height('100%')
  }
}
