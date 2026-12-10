import { router } from '@kit.ArkUI';
import { PluginHomeTabBridge, ResolvedPluginHomeTab } from '../../core/plugin/PluginHomeTabBridge';
import {
  NAV_STYLE_CUSTOM,
  navActionIcon,
  normalizeNavigationStyle,
  PluginPanelNavAction,
  PluginPanelNavController,
  PluginPanelNavState,
  PluginTabStatusBarRegistry,
  resolvePanelCapsuleVisible,
  resolvePanelStatusBar
} from '../../core/plugin/PluginPanelNav';
import { ImmersiveMaterialRuntime } from '../../utils/ImmersiveMaterialRuntime';
import { PopupMenuAction } from '../common/PopupMenuAction';
import { AppFontSize } from '../../theme/AppFontSize';
import { AppSpacing } from '../../theme/AppSpacing';
import { ThemeRuntime } from '../../theme/ThemeRuntime';
import { HeaderBackdrop } from '../common/HeaderBackdrop';
import { HomeThemeBackdrop } from './HomeThemeBackdrop';
import { ImmersiveMaterialSurface } from '../ImmersiveMaterialSurface';
import { PluginSandboxWebView } from '../plugin/PluginSandboxWebView';

/**
 * 首页第四个页签挂载的插件自定义面板：
 * 顶栏与“足迹/听”保持一致，下方内嵌离线沙箱 PluginSandboxWebView，
 * 支持 html / js / python 插件通过 contributes.homeTabs 直接从底栏呼出。
 */
@Component
export struct PluginHomeTabPage {
  static readonly HEADER_CONTROL_SIZE: number = 40;
  static readonly HEADER_HEIGHT: number = 56;

  @Prop @Watch('onTargetChanged') tabFullId: string = '';
  @Prop statusBarHeight: number = 0;
  @Prop navBarHeight: number = 0;
  @Prop bottomBarOverlapHeight: number = 0;
  onCloseRequest: () => void = (): void => {};

  @StorageLink('appDarkMode') appDarkMode: boolean = false;
  @StorageLink('themeRevision') themeRevision: number = 0;
  @StorageProp('immersiveLightLevel') immersiveLightLevel: string = 'adaptive';
  /** 透明面板垫的背景图跟书架当前布局的主题背景一致，切页签时视觉连续。 */
  @StorageProp('bookshelfLayoutMode') bookshelfLayoutMode: string = 'companion';
  @StorageProp('pluginRegistryRevision') @Watch('onTargetChanged') pluginRegistryRevision: number = 0;

  @State @Watch('publishStatusBar') resolvedTab: ResolvedPluginHomeTab | null = null;
  @State initialDataJson: string = '{}';
  @State preparing: boolean = false;
  @State reloadNonce: number = 0;
  @State @Watch('publishStatusBar') navState: PluginPanelNavState = new PluginPanelNavState();
  @State showMoreMenu: boolean = false;

  private alive: boolean = false;
  private loadVersion: number = 0;
  /** 在 PluginTabStatusBarRegistry 里登记状态栏样式用的页签标识，换页签或销毁时清掉。 */
  private statusBarTabId: string = '';
  private navController: PluginPanelNavController = new PluginPanelNavController();

  /** 首页底栏可同时挂载多个插件页签；按 tabFullId 登记各自的导航控制器。 */
  private static activeNavControllers: Map<string, PluginPanelNavController> = new Map();
  private static lastActiveTabFullId: string = '';

  static dispatchActiveBack(tabFullId?: string): boolean {
    const key = (tabFullId || PluginHomeTabPage.lastActiveTabFullId || '').trim();
    const nav = key ? PluginHomeTabPage.activeNavControllers.get(key) : undefined;
    return nav !== undefined && nav.dispatchBack();
  }

  aboutToAppear(): void {
    this.alive = true;
    if (this.tabFullId) {
      PluginHomeTabPage.activeNavControllers.set(this.tabFullId, this.navController);
      PluginHomeTabPage.lastActiveTabFullId = this.tabFullId;
    }
    this.syncTab(false);
  }

  aboutToDisappear(): void {
    this.alive = false;
    if (this.statusBarTabId) {
      PluginTabStatusBarRegistry.set(this.statusBarTabId, 'auto');
      this.statusBarTabId = '';
    }
    if (this.tabFullId && PluginHomeTabPage.activeNavControllers.get(this.tabFullId) === this.navController) {
      PluginHomeTabPage.activeNavControllers.delete(this.tabFullId);
    }
  }

  private onTargetChanged(): void {
    if (this.tabFullId) {
      PluginHomeTabPage.activeNavControllers.set(this.tabFullId, this.navController);
      PluginHomeTabPage.lastActiveTabFullId = this.tabFullId;
    }
    this.syncTab(false);
  }

  private syncTab(forceReload: boolean): void {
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
      this.initialDataJson = JSON.stringify({ tabId: tab.tabId, source: 'homeTab' });
      this.preparing = false;
      if (forceReload) {
        this.reloadNonce++;
      }
      return;
    }

    this.preparing = true;
    PluginHomeTabBridge.prepareInitialDataJson(tab).then((json: string) => {
      if (!this.alive || version !== this.loadVersion) return;
      this.initialDataJson = json;
      this.preparing = false;
      if (forceReload) {
        this.reloadNonce++;
      }
    }).catch(() => {
      if (!this.alive || version !== this.loadVersion) return;
      this.initialDataJson = JSON.stringify({ tabId: tab.tabId, source: 'homeTab' });
      this.preparing = false;
      if (forceReload) {
        this.reloadNonce++;
      }
    });
  }

  private openPluginSettings(): void {
    if (!this.resolvedTab) return;
    router.pushUrl({
      url: 'pages/PluginSettings',
      params: { pluginId: this.resolvedTab.pluginId }
    }).catch(() => {});
  }

  private handleRefresh(): void {
    if (!this.navController.dispatchRefresh()) {
      this.syncTab(true);
    }
  }

  private isCustomNav(): boolean {
    return this.resolvedTab !== null && normalizeNavigationStyle(this.resolvedTab.navigationStyle) === NAV_STYLE_CUSTOM;
  }

  /** 清单 backgroundStyle: transparent：面板透明，下面垫主题背景图。 */
  private isTransparentPanel(): boolean {
    return this.resolvedTab !== null && this.resolvedTab.backgroundStyle === 'transparent';
  }

  /** 透明面板且主题有背景（图片或纯色）时才垫；读 themeRevision 让换主题后跟着变。 */
  private showsThemeBackdrop(): boolean {
    return this.isTransparentPanel() && this.themeRevision >= 0 &&
      ThemeRuntime.hasHomeBackdrop(this.appDarkMode, this.bookshelfLayoutMode);
  }

  private manifestCapsule(): boolean {
    return this.resolvedTab ? this.resolvedTab.capsule : true;
  }

  /** custom 导航下面板可以不要右上角「更多」（清单 capsule: false 或运行时 setNavigation({ capsule: false })）。 */
  private showsCapsule(): boolean {
    return resolvePanelCapsuleVisible(this.isCustomNav(), this.manifestCapsule(), this.navState);
  }

  /** 页签挂在 Index 里，系统栏由 Index 同步：把面板要的状态栏样式登记给它。 */
  private publishStatusBar(): void {
    if (this.statusBarTabId && this.statusBarTabId !== this.tabFullId) {
      PluginTabStatusBarRegistry.set(this.statusBarTabId, 'auto');
    }
    this.statusBarTabId = this.tabFullId;
    const manifest = this.resolvedTab ? this.resolvedTab.statusBar : 'auto';
    PluginTabStatusBarRegistry.set(this.tabFullId, resolvePanelStatusBar(this.isCustomNav(), manifest, this.navState));
  }

  private headerTitle(): string {
    if (this.navState.title) return this.navState.title;
    return this.resolvedTab ? this.resolvedTab.panelTitle : '插件面板';
  }

  private openPluginManager(): void {
    router.pushUrl({ url: 'pages/PluginManager' }).catch(() => {});
  }

  private accentTint(alpha: string): string {
    const color = ThemeRuntime.accentColor(this.appDarkMode);
    return /^#[0-9A-Fa-f]{6}$/.test(color) ? `#${alpha}${color.substring(1)}` :
      ThemeRuntime.hairlineColor(this.appDarkMode);
  }

  @Builder
  headerButton(icon: Resource, label: string, action: () => void) {
    ImmersiveMaterialSurface({
      surfaceWidth: PluginHomeTabPage.HEADER_CONTROL_SIZE,
      surfaceHeight: PluginHomeTabPage.HEADER_CONTROL_SIZE,
      darkMode: this.appDarkMode,
      fallbackColor: ThemeRuntime.cardColor(this.appDarkMode),
      glowColor: this.accentTint('40')
    }) {
      Stack() {
        SymbolGlyph(icon)
          .fontSize(20)
          .fontColor([ThemeRuntime.primaryTextColor(this.appDarkMode)])
      }
      .width('100%')
      .height('100%')
      .accessibilityText(label)
      .onClick(() => action())
    }
  }

  @Builder
  moreMenuContent() {
    Column() {
      ForEach(this.navState.actions, (action: PluginPanelNavAction) => {
        PopupMenuAction(navActionIcon(action.icon), action.label, ThemeRuntime.primaryTextColor(this.appDarkMode), () => {
          this.showMoreMenu = false;
          this.navController.dispatchAction(action.id);
        })
      }, (action: PluginPanelNavAction): string => action.id)
      if (this.navState.actions.length > 0) {
        Divider()
          .strokeWidth(0.5)
          .color(ThemeRuntime.hairlineColor(this.appDarkMode))
          .margin({ left: 12, right: 12, top: 4, bottom: 4 })
      }
      if (this.isCustomNav()) {
        PopupMenuAction($r('sys.symbol.arrow_clockwise'), '刷新', ThemeRuntime.primaryTextColor(this.appDarkMode), () => {
          this.showMoreMenu = false;
          this.handleRefresh();
        })
      }
      PopupMenuAction($r('sys.symbol.gearshape'), '插件配置', ThemeRuntime.primaryTextColor(this.appDarkMode), () => {
        this.showMoreMenu = false;
        this.openPluginSettings();
      })
    }
    .width(184)
    .padding(ImmersiveMaterialRuntime.POPUP_MENU_PADDING)
  }

  @Builder
  moreButton() {
    ImmersiveMaterialSurface({
      surfaceWidth: PluginHomeTabPage.HEADER_CONTROL_SIZE,
      surfaceHeight: PluginHomeTabPage.HEADER_CONTROL_SIZE,
      darkMode: this.appDarkMode,
      fallbackColor: ThemeRuntime.cardColor(this.appDarkMode),
      glowColor: this.accentTint('40')
    }) {
      Stack() {
        SymbolGlyph($r('sys.symbol.more'))
          .fontSize(20)
          .fontColor([ThemeRuntime.primaryTextColor(this.appDarkMode)])
      }
      .width('100%')
      .height('100%')
      .accessibilityText('更多操作')
      .onClick(() => {
        this.showMoreMenu = !this.showMoreMenu;
      })
      .bindPopup(this.showMoreMenu,
        ImmersiveMaterialRuntime.popupMenuOptions(this.immersiveLightLevel, (): void => {
          this.moreMenuContent();
        }, Placement.BottomRight, this.appDarkMode, ThemeRuntime.accentColor(this.appDarkMode), (): void => {
          this.showMoreMenu = false;
        }))
    }
  }

  @Builder
  hostHeader() {
    Stack({ alignContent: Alignment.TopStart }) {
      HeaderBackdrop({
        backdropHeight: this.statusBarHeight + PluginHomeTabPage.HEADER_HEIGHT,
        statusBarHeight: this.statusBarHeight,
        backdropColor: ThemeRuntime.topBarColor(this.appDarkMode),
        // 面板在标题栏下方而不是滚到它后面：垫了背景图时标题栏不铺材质，直接透出背景图。
        reveal: this.showsThemeBackdrop() ? 0 : 1
      })
        .width('100%')

      Row({ space: 10 }) {
        if (this.navState.showsBack()) {
          this.headerButton($r('sys.symbol.chevron_left'), '返回', () => {
            this.navController.dispatchBack();
          })
        }
        Text(this.headerTitle())
          .fontSize(AppFontSize.DISPLAY)
          .fontWeight(FontWeight.Bold)
          .fontColor(ThemeRuntime.primaryTextColor(this.appDarkMode))
          .maxLines(1)
          .textOverflow({ overflow: TextOverflow.Ellipsis })
          .layoutWeight(1)

        if (this.resolvedTab) {
          this.headerButton($r('sys.symbol.arrow_clockwise'), '刷新插件面板', () => {
            this.handleRefresh();
          })
          if (this.navState.actions.length > 0) {
            this.moreButton()
          } else {
            this.headerButton($r('sys.symbol.gearshape'), '插件配置', () => {
              this.openPluginSettings();
            })
          }
        }
      }
      .width('100%')
      .height(PluginHomeTabPage.HEADER_HEIGHT + this.statusBarHeight)
      .alignItems(VerticalAlign.Center)
      .padding({ left: AppSpacing.XL, right: AppSpacing.LG, top: this.statusBarHeight })
    }
    .width('100%')
    .height(PluginHomeTabPage.HEADER_HEIGHT + this.statusBarHeight)
  }

  @Builder
  panelContent() {
    if (!this.resolvedTab) {
      Column({ space: AppSpacing.MD }) {
        SymbolGlyph($r('sys.symbol.square_grid_2x2'))
          .fontSize(32)
          .fontColor([ThemeRuntime.subTextColor(this.appDarkMode)])
        Text('该插件已关闭或未安装')
          .fontSize(AppFontSize.BODY_LARGE)
          .fontColor(ThemeRuntime.primaryTextColor(this.appDarkMode))
        Text('去插件中心查看')
          .fontSize(AppFontSize.BODY)
          .fontColor(ThemeRuntime.accentColor(this.appDarkMode))
          .padding({ left: AppSpacing.XL, right: AppSpacing.XL, top: AppSpacing.SM, bottom: AppSpacing.SM })
          .borderRadius(18)
          .backgroundColor(this.accentTint('1F'))
          .onClick(() => this.openPluginManager())
      }
      .width('100%')
      .height('100%')
      .justifyContent(FlexAlign.Center)
      .padding({ bottom: this.bottomBarOverlapHeight })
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
      .padding({ bottom: this.bottomBarOverlapHeight })
    } else {
      PluginSandboxWebView({
        pluginId: this.resolvedTab.pluginId,
        panelPath: this.resolvedTab.panelPath,
        initialDataJson: this.initialDataJson,
        darkMode: this.appDarkMode,
        bottomInset: this.bottomBarOverlapHeight,
        reloadNonce: this.reloadNonce,
        navigationStyle: this.isCustomNav() ? NAV_STYLE_CUSTOM : 'default',
        safeTop: this.statusBarHeight,
        headerHeight: PluginHomeTabPage.HEADER_HEIGHT,
        capsuleInset: PluginHomeTabPage.HEADER_CONTROL_SIZE + AppSpacing.LG + AppSpacing.MD,
        capsuleVisible: this.manifestCapsule(),
        backgroundStyle: this.isTransparentPanel() ? 'transparent' : 'opaque',
        hostBackdrop: this.showsThemeBackdrop(),
        navController: this.navController,
        onCloseRequest: this.onCloseRequest,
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

      // custom：宿主不画标题栏，只悬浮「更多」按钮（刷新 / 插件操作 / 插件配置都在菜单里）。
      if (this.isCustomNav() && this.showsCapsule()) {
        Row() {
          this.moreButton()
        }
        .margin({
          top: this.statusBarHeight + (PluginHomeTabPage.HEADER_HEIGHT - PluginHomeTabPage.HEADER_CONTROL_SIZE) / 2,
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
