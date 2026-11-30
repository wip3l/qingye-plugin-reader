import { router } from '@kit.ArkUI';
import { PluginRegistry } from '@legado/pluginengine';
import { PluginHomeTabBridge, ResolvedPluginHomeTab } from '../core/plugin/PluginHomeTabBridge';
import { PluginSandboxWebView } from '../components/plugin/PluginSandboxWebView';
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
}

/**
 * 轻应用独立全屏容器页：
 * 当用户在沉浸 Sheet 中点击胶囊「全屏」按钮，或插件声明 presentation: "page" 时进入；
 * 保留 100% 屏幕高度与右上角类小程序胶囊（更多操作 / 关闭）。
 */
@Entry
@Component
struct PluginMiniAppPage {
  @StorageLink('appDarkMode') appDarkMode: boolean = false;
  @StorageProp('statusBarHeight') statusBarHeight: number = 0;
  @StorageProp('navBarHeight') navBarHeight: number = 0;
  @StorageProp('immersiveLightLevel') immersiveLightLevel: string = 'adaptive';
  @StorageProp('homeExtraTab') homeExtraTab: string = 'none';
  @StorageProp('pluginRegistryRevision') @Watch('onRegistryChanged') pluginRegistryRevision: number = 0;
  @StorageProp('pluginHubStateRevision') pluginHubStateRevision: number = 0;

  @State tabFullId: string = '';
  @State directPluginId: string = '';
  @State directPanelPath: string = '';
  @State directPanelTitle: string = '';
  @State directEnabled: boolean = false;
  @State resolvedTab: ResolvedPluginHomeTab | null = null;
  @State initialDataJson: string = '{}';
  @State preparing: boolean = false;
  @State reloadNonce: number = 0;
  @State showCapsuleMenu: boolean = false;

  private alive: boolean = false;
  private loadVersion: number = 0;

  aboutToAppear(): void {
    this.alive = true;
    const params = router.getParams() as PluginMiniAppPageParams | undefined;
    this.tabFullId = params && params.tabFullId ? String(params.tabFullId) : '';
    this.directPluginId = params && params.pluginId ? String(params.pluginId) : '';
    this.directPanelPath = params && params.panelPath ? String(params.panelPath) : '';
    this.directPanelTitle = params && params.panelTitle ? String(params.panelTitle) : '';
    syncSystemBars(getContext(this), this.appDarkMode);
    if (this.tabFullId) {
      PluginHubStateStore.recordOpen(getContext(this), this.tabFullId).catch(() => {});
    }
    this.syncTab(false);
  }

  onPageShow(): void {
    syncSystemBars(getContext(this), this.appDarkMode);
  }

  aboutToDisappear(): void {
    this.alive = false;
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
      this.initialDataJson = JSON.stringify({ source: 'pluginMiniAppPage' });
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
      this.initialDataJson = JSON.stringify({ tabId: tab.tabId, source: 'pluginMiniAppPage' });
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
      this.initialDataJson = JSON.stringify({ tabId: tab.tabId, source: 'pluginMiniAppPage' });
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
    return HomeTabBarSettingsStore.normalizeExtraTab(this.homeExtraTab) === this.resolvedTab.fullId;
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
    const target = this.resolvedTab;
    const pinned = this.isPinnedToBottomBar();
    const next = pinned ? HomeTabBarSettingsStore.EXTRA_HUB : target.fullId;
    HomeTabBarSettingsStore.saveExtraTab(getContext(this), next).then(() => {
      HdsFeedback.showToast(pinned ? '已恢复底栏为「轻应用」' : `已将「${target.title}」单独固定到底栏`);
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
      PopupMenuAction($r('sys.symbol.arrow_clockwise'), '刷新面板', ThemeRuntime.primaryTextColor(this.appDarkMode), () => {
        this.showCapsuleMenu = false;
        this.syncTab(true);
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
        PopupMenuAction(
          $r('sys.symbol.pin'),
          this.isPinnedToBottomBar() ? '恢复底栏为轻应用' : '单独固定到底栏',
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
        const pid = this.activePluginId();
        if (pid) {
          router.pushUrl({ url: 'pages/PluginSettings', params: { pluginId: pid } }).catch(() => {});
        }
      })
    }
    .width(184)
    .padding(ImmersiveMaterialRuntime.POPUP_MENU_PADDING)
  }

  build() {
    Column() {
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
          router.back();
        })

        Text(this.activeTitle())
          .fontSize(AppFontSize.TITLE)
          .fontWeight(FontWeight.Bold)
          .fontColor(ThemeRuntime.primaryTextColor(this.appDarkMode))
          .maxLines(1)
          .textOverflow({ overflow: TextOverflow.Ellipsis })
          .layoutWeight(1)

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
        .height(32)
        .padding({ left: 2, right: 2 })
        .borderRadius(16)
        .backgroundColor(ThemeRuntime.cardColor(this.appDarkMode))
        .border({ width: 0.5, color: ThemeRuntime.hairlineColor(this.appDarkMode) })
        .flexShrink(0)
      }
      .width('100%')
      .height(52 + this.statusBarHeight)
      .padding({ left: AppSpacing.LG, right: AppSpacing.LG, top: this.statusBarHeight })
      .alignItems(VerticalAlign.Center)
      .backgroundColor(ThemeRuntime.topBarColor(this.appDarkMode))
      .border({ width: { bottom: 0.5 }, color: ThemeRuntime.hairlineColor(this.appDarkMode) })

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
        .layoutWeight(1)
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
        .layoutWeight(1)
        .justifyContent(FlexAlign.Center)
      } else {
        PluginSandboxWebView({
          pluginId: this.activePluginId(),
          panelPath: this.activePanelPath(),
          initialDataJson: this.initialDataJson,
          darkMode: this.appDarkMode,
          bottomInset: Math.max(12, this.navBarHeight + 12),
          reloadNonce: this.reloadNonce,
          onCloseRequest: (): void => {
            router.back();
          }
        })
          .width('100%')
          .layoutWeight(1)
      }
    }
    .width('100%')
    .height('100%')
    .backgroundColor(ThemeRuntime.pageColor(this.appDarkMode))
    .expandSafeArea([SafeAreaType.SYSTEM], [SafeAreaEdge.TOP, SafeAreaEdge.BOTTOM])
  }
}
