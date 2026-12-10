import { router } from '@kit.ArkUI';
import { PluginHomeTabBridge, ResolvedPluginHomeTab } from '../../core/plugin/PluginHomeTabBridge';
import { PluginManagerBridge } from '../../core/plugin/PluginManagerBridge';
import { PluginVideoBridge } from '../../core/plugin/PluginVideoBridge';
import {
  NAV_STYLE_CUSTOM,
  navActionIcon,
  normalizeNavigationStyle,
  PluginPanelNavAction,
  PluginPanelNavController,
  PluginPanelNavState
} from '../../core/plugin/PluginPanelNav';
import { AppFontSize } from '../../theme/AppFontSize';
import { AppSpacing } from '../../theme/AppSpacing';
import { ThemeRuntime } from '../../theme/ThemeRuntime';
import { HdsFeedback } from '../../utils/HdsFeedback';
import { HomeTabBarSettingsStore } from '../../utils/HomeTabBarSettingsStore';
import { ImmersiveMaterialRuntime } from '../../utils/ImmersiveMaterialRuntime';
import { PluginHubStateStore } from '../../utils/PluginHubStateStore';
import { PopupMenuAction } from '../common/PopupMenuAction';
import { PluginSandboxWebView } from './PluginSandboxWebView';

const SHEET_HEADER_HEIGHT: number = 44;
const SHEET_CAPSULE_HEIGHT: number = 30;
/** 胶囊「全屏 | 更多 | 关闭」宽度：3×32 + 2 条分隔线 + 内边距 + 描边。 */
const SHEET_CAPSULE_WIDTH: number = 102;

/**
 * 轻应用沉浸弹层内容（默认 ~88% 高占比 Sheet）：
 * 右上角提供类小程序胶囊（全屏切换 / 更多操作 / 关闭），下方承载 PluginSandboxWebView。
 */
@Component
export struct PluginMiniAppSheet {
  @Prop @Watch('onTargetChanged') tabFullId: string = '';
  onClose: () => void = (): void => {};
  onExpandFullPage: (fullId: string) => void = (): void => {};

  @StorageLink('appDarkMode') appDarkMode: boolean = false;
  @StorageProp('immersiveLightLevel') immersiveLightLevel: string = 'adaptive';
  @StorageProp('navBarHeight') navBarHeight: number = 0;
  @StorageProp('webParseEnabled') webParseEnabled: boolean = false;
  @StorageProp('homeTabBarLayout') homeTabBarLayout: string = '';
  @StorageProp('homeExtraTab') homeExtraTab: string = 'none';
  @StorageProp('pluginRegistryRevision') @Watch('onTargetChanged') pluginRegistryRevision: number = 0;
  @StorageProp('pluginHubStateRevision') pluginHubStateRevision: number = 0;

  @State resolvedTab: ResolvedPluginHomeTab | null = null;
  @State initialDataJson: string = '{}';
  @State preparing: boolean = false;
  @State reloadNonce: number = 0;
  @State showCapsuleMenu: boolean = false;
  @State navState: PluginPanelNavState = new PluginPanelNavState();

  private alive: boolean = false;
  private loadVersion: number = 0;
  private navController: PluginPanelNavController = new PluginPanelNavController();
  private unsubscribeManagerClose: (() => void) | null = null;
  private unsubscribeVideoClose: (() => void) | null = null;
  private unsubscribeHomeTabClose: (() => void) | null = null;

  /** 当前打开的 Sheet 的导航控制器；sheetOptions 由外层建，拿不到实例，经这里转交返回。 */
  private static activeNavController: PluginPanelNavController | null = null;

  static dispatchActiveBack(): boolean {
    const nav = PluginMiniAppSheet.activeNavController;
    return nav !== null && nav.dispatchBack();
  }

  static sheetOptions(
    lightLevel: string,
    darkMode: boolean,
    onDismiss: () => void
  ): SheetOptions {
    return ImmersiveMaterialRuntime.applySheetMaterial(lightLevel, {
      height: '88%',
      dragBar: true,
      showClose: false,
      onWillDismiss: (action: DismissSheetAction): void => {
        // 返回键 / 侧滑先交给面板：面板内部页或 WebView 历史能退就不关 Sheet。
        if (action.reason === DismissReason.PRESS_BACK && PluginMiniAppSheet.dispatchActiveBack()) {
          return;
        }
        onDismiss();
      },
      onWillSpringBackWhenDismiss: (): void => {}
    }, darkMode, ThemeRuntime.accentColor(darkMode));
  }

  aboutToAppear(): void {
    this.alive = true;
    PluginMiniAppSheet.activeNavController = this.navController;
    this.unsubscribeManagerClose = PluginManagerBridge.subscribePanelClose((): void => {
      this.onClose();
    });
    this.unsubscribeVideoClose = PluginVideoBridge.subscribePanelClose((): void => {
      this.onClose();
    });
    this.unsubscribeHomeTabClose = PluginHomeTabBridge.subscribePanelClose((): void => {
      this.onClose();
    });
    this.syncTab(false);
  }

  aboutToDisappear(): void {
    this.alive = false;
    if (this.unsubscribeManagerClose) {
      this.unsubscribeManagerClose();
      this.unsubscribeManagerClose = null;
    }
    if (this.unsubscribeVideoClose) {
      this.unsubscribeVideoClose();
      this.unsubscribeVideoClose = null;
    }
    if (this.unsubscribeHomeTabClose) {
      this.unsubscribeHomeTabClose();
      this.unsubscribeHomeTabClose = null;
    }
    if (PluginMiniAppSheet.activeNavController === this.navController) {
      PluginMiniAppSheet.activeNavController = null;
    }
  }

  private isTransparentPanel(): boolean {
    return this.resolvedTab !== null && this.resolvedTab.backgroundStyle === 'transparent';
  }

  private onTargetChanged(): void {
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
      this.initialDataJson = JSON.stringify({ tabId: tab.tabId, source: 'pluginHub' });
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
      this.initialDataJson = JSON.stringify({ tabId: tab.tabId, source: 'pluginHub' });
      this.preparing = false;
      if (forceReload) {
        this.reloadNonce++;
      }
    });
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

  private canPinToBottomBar(): boolean {
    return this.resolvedTab !== null && this.resolvedTab.slot !== 'toolsOnly';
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
        HdsFeedback.showToast(`已将「${target.title}」从底栏移除`);
      }).catch(() => {
        HdsFeedback.showToast('保存底栏设置失败');
      });
      return;
    }
    HomeTabBarSettingsStore.pinTab(getContext(this), target.fullId, this.webParseEnabled).then((result) => {
      if (result === 'full') {
        HdsFeedback.showToast('底栏已满 3 个自定义项，请在「外观 › 底栏设置」中调整');
        return;
      }
      HdsFeedback.showToast(`已将「${target.title}」固定到底栏`);
    }).catch(() => {
      HdsFeedback.showToast('保存底栏设置失败');
    });
  }

  private handleRefresh(): void {
    if (!this.navController.dispatchRefresh()) {
      this.syncTab(true);
    }
  }

  private isCustomNav(): boolean {
    return this.resolvedTab !== null && normalizeNavigationStyle(this.resolvedTab.navigationStyle) === NAV_STYLE_CUSTOM;
  }

  private headerTitle(): string {
    if (this.navState.title) return this.navState.title;
    return this.resolvedTab ? this.resolvedTab.panelTitle : '轻应用';
  }

  private openPluginSettings(): void {
    if (!this.resolvedTab) return;
    const pluginId = this.resolvedTab.pluginId;
    this.onClose();
    setTimeout((): void => {
      router.pushUrl({ url: 'pages/PluginSettings', params: { pluginId: pluginId } }).catch(() => {});
    }, 120);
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
      PopupMenuAction(
        this.isFavorite() ? $r('sys.symbol.star_fill') : $r('sys.symbol.star'),
        this.isFavorite() ? '取消常用置顶' : '设为常用置顶',
        this.isFavorite() ? ThemeRuntime.accentColor(this.appDarkMode) : ThemeRuntime.primaryTextColor(this.appDarkMode),
        () => {
          this.showCapsuleMenu = false;
          this.toggleFavorite();
        }
      )
      if (this.canPinToBottomBar()) {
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
      Divider()
        .strokeWidth(0.5)
        .color(ThemeRuntime.hairlineColor(this.appDarkMode))
        .margin({ left: 12, right: 12, top: 4, bottom: 4 })
      PopupMenuAction($r('sys.symbol.gearshape'), '插件配置', ThemeRuntime.primaryTextColor(this.appDarkMode), () => {
        this.showCapsuleMenu = false;
        this.openPluginSettings();
      })
    }
    .width(184)
    .padding(ImmersiveMaterialRuntime.POPUP_MENU_PADDING)
  }

  @Builder
  capsule() {
    // 类小程序右上角胶囊：全屏展开 | 更多操作 | 关闭
    Row() {
      if (this.resolvedTab) {
        Stack({ alignContent: Alignment.Center }) {
          SymbolGlyph($r('sys.symbol.arrow_up_left_and_arrow_down_right'))
            .fontSize(15)
            .fontColor([ThemeRuntime.primaryTextColor(this.appDarkMode)])
        }
        .width(32)
        .height(30)
        .accessibilityText('全屏打开')
        .onClick(() => {
          if (this.resolvedTab) {
            this.onExpandFullPage(this.resolvedTab.fullId);
          }
        })

        Row()
          .width(0.5)
          .height(14)
          .backgroundColor(ThemeRuntime.hairlineColor(this.appDarkMode))

        Stack({ alignContent: Alignment.Center }) {
          SymbolGlyph($r('sys.symbol.more'))
            .fontSize(17)
            .fontColor([ThemeRuntime.primaryTextColor(this.appDarkMode)])
        }
        .width(32)
        .height(30)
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
      .width(32)
      .height(30)
      .accessibilityText('关闭面板')
      .onClick(() => {
        this.onClose();
      })
    }
    .height(SHEET_CAPSULE_HEIGHT)
    .padding({ left: 2, right: 2 })
    .borderRadius(15)
    .backgroundColor(ThemeRuntime.cardColor(this.appDarkMode))
    .border({ width: 0.5, color: ThemeRuntime.hairlineColor(this.appDarkMode) })
    .flexShrink(0)
  }

  @Builder
  hostHeader() {
    Row({ space: AppSpacing.SM }) {
      if (this.navState.showsBack()) {
        Stack({ alignContent: Alignment.Center }) {
          SymbolGlyph($r('sys.symbol.chevron_left'))
            .fontSize(18)
            .fontColor([ThemeRuntime.primaryTextColor(this.appDarkMode)])
        }
        .width(30)
        .height(30)
        .borderRadius(15)
        .backgroundColor(ThemeRuntime.cardColor(this.appDarkMode))
        .accessibilityText('返回')
        .flexShrink(0)
        .onClick(() => {
          this.navController.dispatchBack();
        })
      } else if (this.resolvedTab) {
        Stack({ alignContent: Alignment.Center }) {
          Image(PluginHomeTabBridge.resolveIcon(this.resolvedTab.fullId))
            .width(18)
            .height(18)
            .fillColor(ThemeRuntime.accentColor(this.appDarkMode))
            .draggable(false)
        }
        .width(30)
        .height(30)
        .borderRadius(9)
        .backgroundColor(ThemeRuntime.accentSurfaceColor(this.appDarkMode))
        .flexShrink(0)
      }

      Text(this.headerTitle())
        .fontSize(AppFontSize.BODY_LARGE)
        .fontWeight(FontWeight.Medium)
        .fontColor(ThemeRuntime.primaryTextColor(this.appDarkMode))
        .maxLines(1)
        .textOverflow({ overflow: TextOverflow.Ellipsis })
        .layoutWeight(1)

      this.capsule()
    }
    .width('100%')
    .padding({ left: AppSpacing.LG, right: AppSpacing.LG, top: AppSpacing.XS, bottom: AppSpacing.SM })
    .border({ width: { bottom: 0.5 }, color: ThemeRuntime.hairlineColor(this.appDarkMode) })
  }

  @Builder
  panelContent() {
    if (!this.resolvedTab) {
      Column({ space: AppSpacing.SM }) {
        Text('该插件已关闭或未安装')
          .fontSize(AppFontSize.BODY)
          .fontColor(ThemeRuntime.subTextColor(this.appDarkMode))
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
        pluginId: this.resolvedTab.pluginId,
        panelPath: this.resolvedTab.panelPath,
        initialDataJson: this.initialDataJson,
        darkMode: this.appDarkMode,
        bottomInset: Math.max(12, this.navBarHeight + 12),
        reloadNonce: this.reloadNonce,
        navigationStyle: this.isCustomNav() ? NAV_STYLE_CUSTOM : 'default',
        safeTop: 0,
        headerHeight: SHEET_HEADER_HEIGHT,
        capsuleInset: SHEET_CAPSULE_WIDTH + AppSpacing.LG + AppSpacing.MD,
        capsuleHideable: false,
        backgroundStyle: this.isTransparentPanel() ? 'transparent' : 'opaque',
        navController: this.navController,
        onCloseRequest: this.onClose,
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

      // custom：只悬浮胶囊，面板顶栏用 --qy-nav-height / --qy-capsule-inset 对齐与避让。
      if (this.isCustomNav()) {
        Row() {
          this.capsule()
        }
        .margin({ top: (SHEET_HEADER_HEIGHT - SHEET_CAPSULE_HEIGHT) / 2, right: AppSpacing.LG })
      }
    }
    .width('100%')
    .height('100%')
    // 透明面板在半屏里透出 Sheet 自身的材质底（Sheet 下面没有主题背景图）。
    .backgroundColor(this.isTransparentPanel() ? Color.Transparent : ThemeRuntime.pageColor(this.appDarkMode))
  }
}
