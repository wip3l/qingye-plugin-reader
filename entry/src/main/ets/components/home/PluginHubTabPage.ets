import { router } from '@kit.ArkUI';
import { ResolvedPluginHomeTab } from '../../core/plugin/PluginHomeTabBridge';
import { AppFontSize } from '../../theme/AppFontSize';
import { AppSpacing } from '../../theme/AppSpacing';
import { ThemeRuntime } from '../../theme/ThemeRuntime';
import { CollapsingHeader } from '../../utils/CollapsingHeader';
import { PluginHubStateStore } from '../../utils/PluginHubStateStore';
import { HeaderBackdrop } from '../common/HeaderBackdrop';
import { ImmersiveMaterialSurface } from '../ImmersiveMaterialSurface';
import { PluginMiniAppSheet } from '../plugin/PluginMiniAppSheet';
import { HomeThemeBackdrop } from './HomeThemeBackdrop';
import { PluginHubContent } from './PluginHubContent';

/**
 * 首页第四个页签「轻应用」：
 * 统一收纳所有声明 contributes.homeTabs 的插件（最近使用 / 我的常用 / 全部轻应用），
 * 默认以高占比沉浸 Sheet 呼出，支持右上角胶囊一键切换独立全屏页。
 */
@Component
export struct PluginHubTabPage {
  static readonly HEADER_CONTROL_SIZE: number = 40;

  @Prop statusBarHeight: number = 0;
  @Prop navBarHeight: number = 0;
  onHeaderCollapseChange: (progress: number) => void = (): void => {};

  @StorageLink('appDarkMode') appDarkMode: boolean = false;
  @StorageLink('themeRevision') themeRevision: number = 0;
  @StorageProp('immersiveLightLevel') immersiveLightLevel: string = 'adaptive';

  @State headerCollapse: number = 0;
  @State headerBackdropReveal: number = 0;
  @State activeMiniAppTabId: string = '';
  @State showMiniAppSheet: boolean = false;
  /** 插件调用 source.openSearch 等发起全网搜索时，首页要切到搜索层，盖在上面的轻应用 Sheet 先收起。 */
  @StorageProp('globalSearchPendingNonce') @Watch('onGlobalSearchRequested') globalSearchPendingNonce: number = 0;

  private scroller: Scroller = new Scroller();

  private accentTint(alpha: string): string {
    const color = ThemeRuntime.accentColor(this.appDarkMode);
    return /^#[0-9A-Fa-f]{6}$/.test(color) ? `#${alpha}${color.substring(1)}` :
      ThemeRuntime.hairlineColor(this.appDarkMode);
  }

  onGlobalSearchRequested(): void {
    if (this.showMiniAppSheet) this.showMiniAppSheet = false;
  }

  private openPluginManager(): void {
    router.pushUrl({ url: 'pages/PluginManager' }).catch(() => {});
  }

  private openMiniApp(tab: ResolvedPluginHomeTab): void {
    PluginHubStateStore.recordOpen(getContext(this), tab.fullId).catch(() => {});
    if (tab.presentation === 'page') {
      router.pushUrl({
        url: 'pages/PluginMiniAppPage',
        params: { tabFullId: tab.fullId }
      }).catch(() => {});
      return;
    }
    this.activeMiniAppTabId = tab.fullId;
    this.showMiniAppSheet = true;
  }

  private expandMiniAppToPage(fullId: string): void {
    this.showMiniAppSheet = false;
    setTimeout((): void => {
      router.pushUrl({
        url: 'pages/PluginMiniAppPage',
        params: { tabFullId: fullId }
      }).catch(() => {});
    }, 120);
  }

  @Builder
  headerButton(icon: Resource, label: string, action: () => void) {
    ImmersiveMaterialSurface({
      surfaceWidth: PluginHubTabPage.HEADER_CONTROL_SIZE,
      surfaceHeight: PluginHubTabPage.HEADER_CONTROL_SIZE,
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
  miniAppSheetBuilder() {
    PluginMiniAppSheet({
      tabFullId: this.activeMiniAppTabId,
      onClose: (): void => {
        this.showMiniAppSheet = false;
      },
      onExpandFullPage: (fullId: string): void => {
        this.expandMiniAppToPage(fullId);
      }
    })
  }

  build() {
    Stack({ alignContent: Alignment.TopStart }) {
      HomeThemeBackdrop({ visibleHeight: this.statusBarHeight + 330, strength: 0.85 })

      Scroll(this.scroller) {
        Column({ space: AppSpacing.LG }) {
          Row()
            .width('100%')
            .height(56 + this.statusBarHeight)

          PluginHubContent({
            compact: false,
            onOpenTab: (tab: ResolvedPluginHomeTab): void => this.openMiniApp(tab),
            onOpenPluginManager: (): void => this.openPluginManager()
          })

          Row()
            .width('100%')
            .height(56 + Math.max(this.navBarHeight, 8) + 20)
        }
        .width('calc(100% - 32vp)')
        .margin({ left: AppSpacing.XL, right: AppSpacing.XL })
        .justifyContent(FlexAlign.Start)
      }
      .scrollBar(BarState.Off)
      .edgeEffect(EdgeEffect.Spring, { alwaysEnabled: true })
      .width('100%')
      .height('100%')
      .align(Alignment.TopStart)
      .backgroundColor(ThemeRuntime.homeSurfaceColor(this.appDarkMode))
      .expandSafeArea([SafeAreaType.SYSTEM], [SafeAreaEdge.BOTTOM])
      .onDidScroll((_xOffset: number, yOffset: number) => {
        const reveal = CollapsingHeader.backdropReveal(this.scroller.currentOffset().yOffset);
        if (reveal !== this.headerBackdropReveal) this.headerBackdropReveal = reveal;
        this.headerCollapse = CollapsingHeader.next(this.headerCollapse, yOffset,
          this.scroller.currentOffset().yOffset);
      })
      .onScrollStop(() => {
        const target = CollapsingHeader.settle(this.headerCollapse, this.scroller.currentOffset().yOffset);
        if (target !== this.headerCollapse) {
          animateTo({ duration: 200, curve: Curve.FastOutSlowIn }, () => {
            this.headerCollapse = target;
          });
        }
      })

      HeaderBackdrop({
        backdropHeight: this.statusBarHeight + 56 - this.headerCollapse,
        statusBarHeight: this.statusBarHeight,
        backdropColor: ThemeRuntime.topBarColor(this.appDarkMode),
        reveal: ThemeRuntime.homeBackdrop(this.appDarkMode) ? this.headerBackdropReveal : 1
      })
        .width('100%')

      Column() {
        Row({ space: 10 }) {
          Text('轻应用')
            .fontSize(AppFontSize.DISPLAY)
            .fontWeight(FontWeight.Bold)
            .fontColor(ThemeRuntime.primaryTextColor(this.appDarkMode))
            .layoutWeight(1)
          this.headerButton($r('sys.symbol.gearshape'), '插件中心', () => this.openPluginManager())
        }
        .width('100%')
        .height(56 + this.statusBarHeight)
        .alignItems(VerticalAlign.Center)
        .padding({ left: AppSpacing.XL, right: AppSpacing.LG, top: this.statusBarHeight })
        .opacity(CollapsingHeader.contentOpacity(this.headerCollapse))
        .hitTestBehavior(CollapsingHeader.acceptsTouch(this.headerCollapse) ? HitTestMode.Default : HitTestMode.None)
      }
      .width('100%')
      .height(56 + this.statusBarHeight - this.headerCollapse)
      .clip(true)
      .onAreaChange((_oldArea: Area, newArea: Area) => {
        this.onHeaderCollapseChange((56 + this.statusBarHeight - Number(newArea.height)) /
          CollapsingHeader.DISTANCE);
      })

      Column()
        .width(1)
        .height(1)
        .position({ x: 0, y: 0 })
        .hitTestBehavior(HitTestMode.None)
        .bindSheet(this.showMiniAppSheet, this.miniAppSheetBuilder(),
          PluginMiniAppSheet.sheetOptions(this.immersiveLightLevel, this.appDarkMode, (): void => {
            this.showMiniAppSheet = false;
          }))
    }
    .width('100%')
    .height('100%')
    .backgroundColor(ThemeRuntime.pageColor(this.appDarkMode))
    .expandSafeArea([SafeAreaType.SYSTEM], [SafeAreaEdge.TOP, SafeAreaEdge.BOTTOM])
  }
}
