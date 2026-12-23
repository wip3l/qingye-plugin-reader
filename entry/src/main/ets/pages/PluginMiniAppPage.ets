import { router } from '@kit.ArkUI';
import { PluginRegistry } from '@legado/pluginengine';
import { PluginHomeTabBridge, ResolvedPluginHomeTab } from '../core/plugin/PluginHomeTabBridge';
import {
  NAV_STYLE_CUSTOM,
  navActionIcon,
  normalizeNavigationStyle,
  normalizeStatusBarStyle,
  PluginPanelNavAction,
  PluginPanelNavController,
  PluginPanelNavState,
  resolvePanelCapsuleVisible,
  resolvePanelStatusBar,
  STATUS_BAR_DARK,
  STATUS_BAR_HIDDEN,
  STATUS_BAR_LIGHT
} from '../core/plugin/PluginPanelNav';
import { PluginSandboxWebView } from '../components/plugin/PluginSandboxWebView';
import { HomeThemeBackdrop } from '../components/home/HomeThemeBackdrop';
import { PopupMenuAction } from '../components/common/PopupMenuAction';
import { AppFontSize } from '../theme/AppFontSize';
import { AppSpacing } from '../theme/AppSpacing';
import { ThemeRuntime } from '../theme/ThemeRuntime';
import { HdsFeedback } from '../utils/HdsFeedback';
import { HomeTabBarSettingsStore } from '../utils/HomeTabBarSettingsStore';
import { ImmersiveMaterialRuntime } from '../utils/ImmersiveMaterialRuntime';
import { PluginHubStateStore } from '../utils/PluginHubStateStore';
import { syncSystemBars } from '../utils/SystemBars';

interface PluginMiniAppPageParams {
  tabFullId?: string;
  pluginId?: string;
  panelPath?: string;
  panelTitle?: string;
  navigationStyle?: string;
  /** direct 模式（ui.openPanel 兜底打开）带给面板的初始数据，JSON 串。 */
  initialDataJson?: string;
  capsule?: boolean;
  statusBar?: string;
  backgroundStyle?: string;
}

const PAGE_HEADER_HEIGHT: number = 52;
const PAGE_CAPSULE_HEIGHT: number = 32;
/** 胶囊「更多 | 关闭」宽度：2×34 + 分隔线 + 内边距 + 描边。 */
const PAGE_CAPSULE_WIDTH: number = 74;

/**
 * 轻应用独立全屏容器页：
 * 当用户在沉浸 Sheet 中点击胶囊「全屏」按钮，或插件声明 presentation: "page" 时进入；
 * 保留 100% 屏幕高度与右上角类小程序胶囊（更多操作 / 关闭）。
 */
@Entry
@Component
struct PluginMiniAppPage {
  @StorageLink('appDarkMode') @Watch('applySystemBars') appDarkMode: boolean = false;
  @StorageProp('statusBarHeight') statusBarHeight: number = 0;
  @StorageProp('navBarHeight') navBarHeight: number = 0;
  @StorageProp('immersiveLightLevel') immersiveLightLevel: string = 'adaptive';
  @StorageProp('themeRevision') themeRevision: number = 0;
  @StorageProp('bookshelfLayoutMode') bookshelfLayoutMode: string = 'companion';
  @StorageProp('webParseEnabled') webParseEnabled: boolean = false;
  @StorageProp('homeTabBarLayout') homeTabBarLayout: string = '';
  @StorageProp('homeExtraTab') homeExtraTab: string = 'none';
  @StorageProp('pluginRegistryRevision') @Watch('onRegistryChanged') pluginRegistryRevision: number = 0;
  @StorageProp('pluginHubStateRevision') pluginHubStateRevision: number = 0;

  @State tabFullId: string = '';
  @State directPluginId: string = '';
  @State directPanelPath: string = '';
  @State directPanelTitle: string = '';
  @State directEnabled: boolean = false;
  @State directNavigationStyle: string = 'default';
  private directCapsule: boolean = true;
  private directStatusBar: string = 'auto';
  private directBackgroundStyle: string = 'opaque';
  private directInitialDataJson: string = '';
  @State @Watch('applySystemBars') navState: PluginPanelNavState = new PluginPanelNavState();
  @State @Watch('applySystemBars') resolvedTab: ResolvedPluginHomeTab | null = null;
  @State initialDataJson: string = '{}';
  @State preparing: boolean = false;
  @State reloadNonce: number = 0;
  @State showCapsuleMenu: boolean = false;

  private alive: boolean = false;
  private pageVisible: boolean = true;
  private loadVersion: number = 0;
  private navController: PluginPanelNavController = new PluginPanelNavController();

  aboutToAppear(): void {
    this.alive = true;
    const params = router.getParams() as PluginMiniAppPageParams | undefined;
    this.tabFullId = params && params.tabFullId ? String(params.tabFullId) : '';
    this.directPluginId = params && params.pluginId ? String(params.pluginId) : '';
    this.directPanelPath = params && params.panelPath ? String(params.panelPath) : '';
    this.directPanelTitle = params && params.panelTitle ? String(params.panelTitle) : '';
    this.directNavigationStyle = normalizeNavigationStyle(params ? params.navigationStyle : undefined);
    this.directCapsule = !params || params.capsule !== false;
    this.directStatusBar = normalizeStatusBarStyle(params ? params.statusBar : undefined);
    this.directBackgroundStyle = params && params.backgroundStyle === 'transparent' ? 'transparent' : 'opaque';
    this.directInitialDataJson = params && typeof params.initialDataJson === 'string' ? params.initialDataJson : '';
    this.applySystemBars();
    if (this.tabFullId) {
      PluginHubStateStore.recordOpen(getContext(this), this.tabFullId).catch(() => {});
    }
    this.syncTab(false);
  }

  onPageShow(): void {
    this.pageVisible = true;
    this.applySystemBars();
  }

  onPageHide(): void {
    this.pageVisible = false;
    this.restoreSystemBars();
  }

  aboutToDisappear(): void {
    this.alive = false;
    this.restoreSystemBars();
  }

  /** 面板（清单或运行时）要的状态栏样式：隐藏状态栏或指定图标深浅，只在 custom 导航生效。 */
  private applySystemBars(): void {
    if (!this.pageVisible) return;
    const style = this.statusBarStyle();
    const lightIcons: boolean | undefined = style === STATUS_BAR_LIGHT ? true :
      (style === STATUS_BAR_DARK ? false : undefined);
    syncSystemBars(getContext(this), this.appDarkMode, undefined, style === STATUS_BAR_HIDDEN, lightIcons);
  }

  /** 离开轻应用页时把状态栏恢复成跟随应用，下一页自己的同步不必关心面板改过什么。 */
  private restoreSystemBars(): void {
    if (this.statusBarStyle() !== 'auto') {
      syncSystemBars(getContext(this), this.appDarkMode);
    }
  }

  private statusBarStyle(): string {
    const manifest = this.resolvedTab ? this.resolvedTab.statusBar : this.directStatusBar;
    return resolvePanelStatusBar(this.isCustomNav(), manifest, this.navState);
  }

  /** custom 导航下面板可以不要胶囊（清单 capsule: false 或运行时 setNavigation({ capsule: false })）。 */
  private showsCapsule(): boolean {
    return resolvePanelCapsuleVisible(this.isCustomNav(), this.manifestCapsule(), this.navState);
  }

  private manifestCapsule(): boolean {
    return this.resolvedTab ? this.resolvedTab.capsule : this.directCapsule;
  }

  /** 系统返回手势 / 返回键：面板有内部可返回页时先交给面板。 */
  onBackPress(): boolean {
    return this.navController.dispatchBack();
  }

  private handleBack(): void {
    if (!this.navController.dispatchBack()) {
      router.back();
    }
  }

  private handleRefresh(): void {
    if (!this.navController.dispatchRefresh()) {
      this.syncTab(true);
    }
  }

  private isCustomNav(): boolean {
    const style = this.resolvedTab ? this.resolvedTab.navigationStyle : this.directNavigationStyle;
    return this.hasActivePanel() && normalizeNavigationStyle(style) === NAV_STYLE_CUSTOM;
  }

  /** 页签按清单的 backgroundStyle，ui.openPanel 直开的按它自己的参数。 */
  private isTransparentPanel(): boolean {
    const style = this.resolvedTab ? this.resolvedTab.backgroundStyle : this.directBackgroundStyle;
    return style === 'transparent' && this.hasActivePanel();
  }

  private showsThemeBackdrop(): boolean {
    return this.isTransparentPanel() && this.themeRevision >= 0 &&
      ThemeRuntime.hasHomeBackdrop(this.appDarkMode, this.bookshelfLayoutMode);
  }

  private headerTitle(): string {
    return this.navState.title || this.activeTitle();
  }

  private onRegistryChanged(): void {
    this.syncTab(false);
  }

  private syncTab(forceReload: boolean): void {
    if (!this.tabFullId && this.directPluginId && this.directPanelPath) {
      this.resolvedTab = null;
      const rec = PluginRegistry.getInstance().getPlugin(this.directPluginId);
      this.directEnabled = Boolean(rec && rec.enabled);
      if (rec && !this.directPanelTitle) {
        this.directPanelTitle = rec.manifest.name;
      }
      this.initialDataJson = this.directInitialDataJson || JSON.stringify({ source: 'pluginMiniAppPage' });
      this.preparing = false;
      if (forceReload && this.directEnabled) {
        this.reloadNonce++;
      }
      return;
    }
    this.directEnabled = false;
    const tab = PluginHomeTabBridge.getTab(this.tabFullId);
    const sameTarget = !forceReload && this.resolvedTab !== null && tab !== null &&
      this.resolvedTab.fullId === tab.fullId &&
      this.resolvedTab.panelPath === tab.panelPath &&
      this.resolvedTab.handler === tab.handler;
    this.resolvedTab = tab;
    if (!tab) {
      this.preparing = false;
      return;
    }
    if (sameTarget && !this.preparing) {
      return;
    }

    const version = ++this.loadVersion;
    if (!tab.handler || tab.runtime === 'html') {
      this.initialDataJson = this.withOpenData(JSON.stringify({ tabId: tab.tabId, source: 'pluginMiniAppPage' }));
      this.preparing = false;
      if (forceReload) {
        this.reloadNonce++;
      }
      return;
    }

    this.preparing = true;
    PluginHomeTabBridge.prepareInitialDataJson(tab).then((json: string) => {
      if (!this.alive || version !== this.loadVersion) return;
      this.initialDataJson = this.withOpenData(json);
      this.preparing = false;
      if (forceReload) {
        this.reloadNonce++;
      }
    }).catch(() => {
      if (!this.alive || version !== this.loadVersion) return;
      this.initialDataJson = JSON.stringify({ tabId: tab.tabId, source: 'pluginMiniAppPage' });
      this.preparing = false;
      if (forceReload) {
        this.reloadNonce++;
      }
    });
  }

  /** ui.openPanel({ tabId, data })：页签照常准备数据，再盖上调用方给的字段。 */
  private withOpenData(json: string): string {
    if (!this.directInitialDataJson) return json;
    try {
      const merged = JSON.parse(json || '{}') as Record<string, Object>;
      const extra = JSON.parse(this.directInitialDataJson) as Record<string, Object>;
      for (const key of Object.keys(extra)) merged[key] = extra[key];
      return JSON.stringify(merged);
    } catch (_) {
      return json;
    }
  }

  private isFavorite(): boolean {
    if (!this.resolvedTab || this.pluginHubStateRevision < 0) return false;
    return PluginHubStateStore.isPinned(this.resolvedTab.fullId);
  }

  private isPinnedToBottomBar(): boolean {
    if (!this.resolvedTab) return false;
    return HomeTabBarSettingsStore.isTabPinned(
      this.homeTabBarLayout,
      this.homeExtraTab,
      this.webParseEnabled,
      this.resolvedTab.fullId
    );
  }

  private toggleFavorite(): void {
    if (!this.resolvedTab) return;
    const target = this.resolvedTab;
    PluginHubStateStore.togglePinned(getContext(this), target.fullId).then((pinned: boolean) => {
      HdsFeedback.showToast(pinned ? `已将「${target.title}」设为常用置顶` : `已取消「${target.title}」常用置顶`);
    }).catch(() => {
      HdsFeedback.showToast('保存常用状态失败');
    });
  }

  private toggleBottomBarPin(): void {
    if (!this.resolvedTab) return;
    if (this.resolvedTab.slot === 'toolsOnly') {
      HdsFeedback.showToast('该轻应用仅限在轻应用入口中使用');
      return;
    }
    const target = this.resolvedTab;
    const pinned = this.isPinnedToBottomBar();
    if (pinned) {
      HomeTabBarSettingsStore.unpinTab(getContext(this), target.fullId, this.webParseEnabled).then(() => {
        HdsFeedback.showToast(`已从底栏移除「${target.title}」`);
      }).catch(() => {
        HdsFeedback.showToast('保存底栏设置失败');
      });
      return;
    }
    HomeTabBarSettingsStore.pinTab(getContext(this), target.fullId, this.webParseEnabled).then((res) => {
      if (res === 'full') {
        HdsFeedback.showToast('底栏已满 3 个自定义项，请在「外观 › 底栏设置」中调整');
      } else {
        HdsFeedback.showToast(`已将「${target.title}」添加到底栏`);
      }
    }).catch(() => {
      HdsFeedback.showToast('保存底栏设置失败');
    });
  }

  private activePluginId(): string {
    return this.resolvedTab ? this.resolvedTab.pluginId : (this.directEnabled ? this.directPluginId : '');
  }

  private activePanelPath(): string {
    return this.resolvedTab ? this.resolvedTab.panelPath : (this.directEnabled ? this.directPanelPath : '');
  }

  private activeTitle(): string {
    if (this.resolvedTab) return this.resolvedTab.panelTitle;
    if (this.directEnabled) return this.directPanelTitle || '插件面板';
    return '轻应用';
  }

  private hasActivePanel(): boolean {
    return this.resolvedTab !== null || (this.directEnabled && Boolean(this.directPluginId) && Boolean(this.directPanelPath));
  }

  @Builder
  capsuleMenuContent() {
    Column() {
      ForEach(this.navState.actions, (action: PluginPanelNavAction) => {
        PopupMenuAction(navActionIcon(action.icon), action.label, ThemeRuntime.primaryTextColor(this.appDarkMode), () => {
          this.showCapsuleMenu = false;
          this.navController.dispatchAction(action.id);
        })
      }, (action: PluginPanelNavAction): string => action.id)
      if (this.navState.actions.length > 0) {
        Divider()
          .strokeWidth(0.5)
          .color(ThemeRuntime.hairlineColor(this.appDarkMode))
          .margin({ left: 12, right: 12, top: 4, bottom: 4 })
      }
      PopupMenuAction($r('sys.symbol.arrow_clockwise'), '刷新', ThemeRuntime.primaryTextColor(this.appDarkMode), () => {
        this.showCapsuleMenu = false;
        this.handleRefresh();
      })
      if (this.resolvedTab) {
        PopupMenuAction(
          this.isFavorite() ? $r('sys.symbol.star_fill') : $r('sys.symbol.star'),
          this.isFavorite() ? '取消常用置顶' : '设为常用置顶',
          this.isFavorite() ? ThemeRuntime.accentColor(this.appDarkMode) : ThemeRuntime.primaryTextColor(this.appDarkMode),
          () => {
            this.showCapsuleMenu = false;
            this.toggleFavorite();
          }
        )
        if (this.resolvedTab.slot !== 'toolsOnly') {
          PopupMenuAction(
            $r('sys.symbol.pin'),
            this.isPinnedToBottomBar() ? '从底栏移除' : '固定到底栏',
            this.isPinnedToBottomBar() ? ThemeRuntime.accentColor(this.appDarkMode) : ThemeRuntime.primaryTextColor(this.appDarkMode),
            () => {
              this.showCapsuleMenu = false;
              this.toggleBottomBarPin();
            }
          )
        }
      }
      Divider()
        .strokeWidth(0.5)
        .color(ThemeRuntime.hairlineColor(this.appDarkMode))
        .margin({ left: 12, right: 12, top: 4, bottom: 4 })
      PopupMenuAction($r('sys.symbol.gearshape'), '插件配置', ThemeRuntime.primaryTextColor(this.appDarkMode), () => {
        this.showCapsuleMenu = false;
        const pid = this.activePluginId();
        if (pid) {
          router.pushUrl({ url: 'pages/PluginSettings', params: { pluginId: pid } }).catch(() => {});
        }
      })
    }
    .width(184)
    .padding(ImmersiveMaterialRuntime.POPUP_MENU_PADDING)
  }

  @Builder
  capsule() {
    // 右上角类小程序胶囊：更多操作 | 关闭
    Row() {
      if (this.hasActivePanel()) {
        Stack({ alignContent: Alignment.Center }) {
          SymbolGlyph($r('sys.symbol.more'))
            .fontSize(17)
            .fontColor([ThemeRuntime.primaryTextColor(this.appDarkMode)])
        }
        .width(34)
        .height(32)
        .accessibilityText('更多操作')
        .onClick(() => {
          this.showCapsuleMenu = !this.showCapsuleMenu;
        })
        .bindPopup(this.showCapsuleMenu,
          ImmersiveMaterialRuntime.popupMenuOptions(this.immersiveLightLevel, (): void => {
            this.capsuleMenuContent();
          }, Placement.BottomRight, this.appDarkMode, ThemeRuntime.accentColor(this.appDarkMode), (): void => {
            this.showCapsuleMenu = false;
          }))

        Row()
          .width(0.5)
          .height(14)
          .backgroundColor(ThemeRuntime.hairlineColor(this.appDarkMode))
      }

      Stack({ alignContent: Alignment.Center }) {
        SymbolGlyph($r('sys.symbol.xmark'))
          .fontSize(15)
          .fontColor([ThemeRuntime.primaryTextColor(this.appDarkMode)])
      }
      .width(34)
      .height(32)
      .accessibilityText('关闭')
      .onClick(() => {
        router.back();
      })
    }
    .height(PAGE_CAPSULE_HEIGHT)
    .padding({ left: 2, right: 2 })
    .borderRadius(16)
    .backgroundColor(ThemeRuntime.cardColor(this.appDarkMode))
    .border({ width: 0.5, color: ThemeRuntime.hairlineColor(this.appDarkMode) })
    .flexShrink(0)
  }

  @Builder
  hostHeader() {
    Row({ space: AppSpacing.SM }) {
      Stack({ alignContent: Alignment.Center }) {
        SymbolGlyph($r('sys.symbol.chevron_left'))
          .fontSize(20)
          .fontColor([ThemeRuntime.primaryTextColor(this.appDarkMode)])
      }
      .width(36)
      .height(36)
      .borderRadius(18)
      .backgroundColor(ThemeRuntime.cardColor(this.appDarkMode))
      .accessibilityText('返回')
      .onClick(() => {
        this.handleBack();
      })

      Text(this.headerTitle())
        .fontSize(AppFontSize.TITLE)
        .fontWeight(FontWeight.Bold)
        .fontColor(ThemeRuntime.primaryTextColor(this.appDarkMode))
        .maxLines(1)
        .textOverflow({ overflow: TextOverflow.Ellipsis })
        .layoutWeight(1)

      this.capsule()
    }
    .width('100%')
    .height(PAGE_HEADER_HEIGHT + this.statusBarHeight)
    .padding({ left: AppSpacing.LG, right: AppSpacing.LG, top: this.statusBarHeight })
    .alignItems(VerticalAlign.Center)
    // 垫了主题背景图时标题栏不铺底色、不画分隔线，直接透出背景图。
    .backgroundColor(this.showsThemeBackdrop() ? Color.Transparent : ThemeRuntime.topBarColor(this.appDarkMode))
    .border({ width: { bottom: this.showsThemeBackdrop() ? 0 : 0.5 }, color: ThemeRuntime.hairlineColor(this.appDarkMode) })
  }

  @Builder
  panelContent() {
    if (!this.hasActivePanel()) {
      Column({ space: AppSpacing.MD }) {
        SymbolGlyph($r('sys.symbol.square_grid_2x2'))
          .fontSize(32)
          .fontColor([ThemeRuntime.subTextColor(this.appDarkMode)])
        Text('该插件已关闭或未安装')
          .fontSize(AppFontSize.BODY_LARGE)
          .fontColor(ThemeRuntime.primaryTextColor(this.appDarkMode))
      }
      .width('100%')
      .height('100%')
      .justifyContent(FlexAlign.Center)
    } else if (this.preparing) {
      Column({ space: AppSpacing.MD }) {
        LoadingProgress()
          .width(30)
          .height(30)
          .color(ThemeRuntime.accentColor(this.appDarkMode))
        Text('正在准备插件数据…')
          .fontSize(AppFontSize.BODY)
          .fontColor(ThemeRuntime.subTextColor(this.appDarkMode))
      }
      .width('100%')
      .height('100%')
      .justifyContent(FlexAlign.Center)
    } else {
      PluginSandboxWebView({
        pluginId: this.activePluginId(),
        panelPath: this.activePanelPath(),
        initialDataJson: this.initialDataJson,
        darkMode: this.appDarkMode,
        bottomInset: Math.max(12, this.navBarHeight + 12),
        reloadNonce: this.reloadNonce,
        navigationStyle: this.isCustomNav() ? NAV_STYLE_CUSTOM : 'default',
        safeTop: this.statusBarHeight,
        headerHeight: PAGE_HEADER_HEIGHT,
        capsuleInset: PAGE_CAPSULE_WIDTH + AppSpacing.LG + AppSpacing.MD,
        capsuleVisible: this.manifestCapsule(),
        backgroundStyle: this.isTransparentPanel() ? 'transparent' : 'opaque',
        hostBackdrop: this.showsThemeBackdrop(),
        navController: this.navController,
        onCloseRequest: (): void => {
          router.back();
        },
        onNavigationChange: (state: PluginPanelNavState): void => {
          this.navState = state;
        }
      })
        .width('100%')
        .height('100%')
    }
  }

  build() {
    Stack({ alignContent: Alignment.TopEnd }) {
      if (this.showsThemeBackdrop()) {
        HomeThemeBackdrop({ shelfLayout: this.bookshelfLayoutMode })
          .position({ x: 0, y: 0 })
      }
      Column() {
        if (!this.isCustomNav()) {
          this.hostHeader()
        }
        Column() {
          this.panelContent()
        }
        .width('100%')
        .layoutWeight(1)
      }
      .width('100%')
      .height('100%')

      // custom：宿主不画标题栏，只悬浮胶囊；面板用 --qy-safe-top / --qy-capsule-inset 避让。
      // 面板关掉胶囊时整屏交给面板，退出靠系统返回手势或 qingye.close()。
      if (this.isCustomNav() && this.showsCapsule()) {
        Row() {
          this.capsule()
        }
        .margin({
          top: this.statusBarHeight + (PAGE_HEADER_HEIGHT - PAGE_CAPSULE_HEIGHT) / 2,
          right: AppSpacing.LG
        })
      }
    }
    .width('100%')
    .height('100%')
    .backgroundColor(ThemeRuntime.pageColor(this.appDarkMode))
    .expandSafeArea([SafeAreaType.SYSTEM], [SafeAreaEdge.TOP, SafeAreaEdge.BOTTOM])
  }
}
