import { PluginHomeTabBridge, ResolvedPluginHomeTab } from '../../core/plugin/PluginHomeTabBridge';
import { AppFontSize } from '../../theme/AppFontSize';
import { AppSpacing } from '../../theme/AppSpacing';
import { ThemeRuntime } from '../../theme/ThemeRuntime';
import { HdsFeedback } from '../../utils/HdsFeedback';
import { PluginHubStateStore } from '../../utils/PluginHubStateStore';

/**
 * 轻应用收纳容器主体（底栏「轻应用」页签与书架顶栏半屏抽屉共用）：
 * 仅收录主动声明 contributes.homeTabs 的已启用插件，分为「最近使用」「我的常用」「全部轻应用」。
 */
@Component
export struct PluginHubContent {
  @Prop compact: boolean = false;
  onOpenTab: (tab: ResolvedPluginHomeTab) => void = (): void => {};
  onOpenPluginManager: () => void = (): void => {};

  @StorageLink('appDarkMode') appDarkMode: boolean = false;
  @StorageLink('themeRevision') themeRevision: number = 0;
  @StorageProp('pluginRegistryRevision') pluginRegistryRevision: number = 0;
  @StorageProp('pluginHubStateRevision') pluginHubStateRevision: number = 0;

  private allTabs(): ResolvedPluginHomeTab[] {
    return this.pluginRegistryRevision >= 0 ? PluginHomeTabBridge.listTabs() : [];
  }

  private recentTabs(all: ResolvedPluginHomeTab[]): ResolvedPluginHomeTab[] {
    if (this.pluginHubStateRevision < 0) return [];
    const byId: Map<string, ResolvedPluginHomeTab> = new Map();
    for (const tab of all) {
      byId.set(tab.fullId, tab);
    }
    const out: ResolvedPluginHomeTab[] = [];
    for (const id of PluginHubStateStore.getRecentIds()) {
      const found = byId.get(id);
      if (found) out.push(found);
      if (out.length >= 4) break;
    }
    return out;
  }

  private pinnedTabs(all: ResolvedPluginHomeTab[]): ResolvedPluginHomeTab[] {
    if (this.pluginHubStateRevision < 0) return [];
    const byId: Map<string, ResolvedPluginHomeTab> = new Map();
    for (const tab of all) {
      byId.set(tab.fullId, tab);
    }
    const out: ResolvedPluginHomeTab[] = [];
    for (const id of PluginHubStateStore.getPinnedIds()) {
      const found = byId.get(id);
      if (found) out.push(found);
    }
    return out;
  }

  private isPinned(fullId: string): boolean {
    return this.pluginHubStateRevision >= 0 && PluginHubStateStore.isPinned(fullId);
  }

  private togglePin(tab: ResolvedPluginHomeTab): void {
    PluginHubStateStore.togglePinned(getContext(this), tab.fullId).then((pinned: boolean) => {
      HdsFeedback.showToast(pinned ? `已将「${tab.title}」置顶到常用` : `已取消「${tab.title}」常用置顶`);
    }).catch(() => {
      HdsFeedback.showToast('保存常用状态失败');
    });
  }

  private runtimeTag(runtime: string): string {
    if (runtime === 'python') return 'PY';
    if (runtime === 'js') return 'JS';
    return 'HTML';
  }

  private accentTint(alpha: string): string {
    const color = ThemeRuntime.accentColor(this.appDarkMode);
    return /^#[0-9A-Fa-f]{6}$/.test(color) ? `#${alpha}${color.substring(1)}` :
      ThemeRuntime.hairlineColor(this.appDarkMode);
  }

  @Builder
  sectionHeader(title: string, countText: string) {
    Row() {
      Text(title)
        .fontSize(AppFontSize.CAPTION)
        .fontWeight(FontWeight.Medium)
        .fontColor(ThemeRuntime.subTextColor(this.appDarkMode))
      Blank()
      if (countText) {
        Text(countText)
          .fontSize(AppFontSize.CAPTION)
          .fontColor(ThemeRuntime.subTextColor(this.appDarkMode))
      }
    }
    .width('100%')
    .padding({ left: AppSpacing.XS, right: AppSpacing.XS })
  }

  @Builder
  iconTile(tab: ResolvedPluginHomeTab) {
    Column({ space: 6 }) {
      Stack({ alignContent: Alignment.TopEnd }) {
        Stack({ alignContent: Alignment.Center }) {
          Image(PluginHomeTabBridge.resolveIcon(tab.fullId))
            .width(this.compact ? 24 : 26)
            .height(this.compact ? 24 : 26)
            .fillColor(ThemeRuntime.accentColor(this.appDarkMode))
            .draggable(false)
        }
        .width(this.compact ? 48 : 54)
        .height(this.compact ? 48 : 54)
        .borderRadius(this.compact ? 14 : 16)
        .backgroundColor(ThemeRuntime.accentSurfaceColor(this.appDarkMode))
        .border({ width: 0.5, color: this.accentTint('33') })
        .clickEffect({ level: ClickEffectLevel.LIGHT, scale: 0.92 })
        .onClick(() => {
          this.onOpenTab(tab);
        })

        Stack({ alignContent: Alignment.Center }) {
          SymbolGlyph(this.isPinned(tab.fullId) ? $r('sys.symbol.star_fill') : $r('sys.symbol.star'))
            .fontSize(11)
            .fontColor([this.isPinned(tab.fullId)
              ? ThemeRuntime.accentColor(this.appDarkMode)
              : ThemeRuntime.subTextColor(this.appDarkMode)])
        }
        .width(20)
        .height(20)
        .borderRadius(10)
        .backgroundColor(ThemeRuntime.cardColor(this.appDarkMode))
        .border({ width: 0.5, color: ThemeRuntime.hairlineColor(this.appDarkMode) })
        .margin({ top: -4, right: -4 })
        .accessibilityText(this.isPinned(tab.fullId) ? `取消置顶${tab.title}` : `置顶${tab.title}`)
        .onClick(() => {
          this.togglePin(tab);
        })
      }

      Text(tab.title)
        .fontSize(AppFontSize.CAPTION)
        .fontWeight(FontWeight.Medium)
        .fontColor(ThemeRuntime.primaryTextColor(this.appDarkMode))
        .maxLines(1)
        .textOverflow({ overflow: TextOverflow.Ellipsis })
        .textAlign(TextAlign.Center)
        .width('100%')
    }
    .width('25%')
    .padding({ top: 6, bottom: 6, left: 4, right: 4 })
    .alignItems(HorizontalAlign.Center)
  }

  @Builder
  iconGridCard(items: ResolvedPluginHomeTab[], emptyHint: string) {
    if (items.length === 0) {
      Row() {
        Text(emptyHint)
          .fontSize(AppFontSize.CAPTION)
          .fontColor(ThemeRuntime.subTextColor(this.appDarkMode))
          .textAlign(TextAlign.Center)
          .width('100%')
      }
      .width('100%')
      .padding({ left: AppSpacing.LG, right: AppSpacing.LG, top: AppSpacing.LG, bottom: AppSpacing.LG })
      .borderRadius(ThemeRuntime.cardRadius())
      .backgroundColor(ThemeRuntime.cardColor(this.appDarkMode))
    } else {
      Flex({ wrap: FlexWrap.Wrap, justifyContent: FlexAlign.Start, alignItems: ItemAlign.Start }) {
        ForEach(items, (tab: ResolvedPluginHomeTab) => {
          this.iconTile(tab)
        }, (tab: ResolvedPluginHomeTab) => `${tab.fullId}_${this.isPinned(tab.fullId) ? '1' : '0'}`)
      }
      .width('100%')
      .padding({ left: AppSpacing.SM, right: AppSpacing.SM, top: AppSpacing.SM, bottom: AppSpacing.SM })
      .borderRadius(ThemeRuntime.cardRadius())
      .backgroundColor(ThemeRuntime.cardColor(this.appDarkMode))
    }
  }

  @Builder
  pluginListRow(tab: ResolvedPluginHomeTab, showDivider: boolean) {
    Row({ space: AppSpacing.MD }) {
      Stack({ alignContent: Alignment.Center }) {
        Image(PluginHomeTabBridge.resolveIcon(tab.fullId))
          .width(22)
          .height(22)
          .fillColor(ThemeRuntime.accentColor(this.appDarkMode))
          .draggable(false)
      }
      .width(42)
      .height(42)
      .borderRadius(12)
      .backgroundColor(ThemeRuntime.accentSurfaceColor(this.appDarkMode))
      .flexShrink(0)

      Column({ space: 3 }) {
        Row({ space: 6 }) {
          Text(tab.panelTitle)
            .fontSize(AppFontSize.BODY_LARGE)
            .fontWeight(FontWeight.Medium)
            .fontColor(ThemeRuntime.primaryTextColor(this.appDarkMode))
            .maxLines(1)
            .textOverflow({ overflow: TextOverflow.Ellipsis })
            .flexShrink(1)
          Text(this.runtimeTag(tab.runtime))
            .fontSize(10)
            .fontColor(ThemeRuntime.accentColor(this.appDarkMode))
            .padding({ left: 6, right: 6, top: 1, bottom: 1 })
            .borderRadius(5)
            .backgroundColor(ThemeRuntime.accentSurfaceColor(this.appDarkMode))
            .flexShrink(0)
        }
        .width('100%')

        Text(tab.description || tab.pluginName)
          .fontSize(AppFontSize.CAPTION)
          .fontColor(ThemeRuntime.subTextColor(this.appDarkMode))
          .maxLines(1)
          .textOverflow({ overflow: TextOverflow.Ellipsis })
          .width('100%')
      }
      .alignItems(HorizontalAlign.Start)
      .layoutWeight(1)

      Stack({ alignContent: Alignment.Center }) {
        SymbolGlyph(this.isPinned(tab.fullId) ? $r('sys.symbol.star_fill') : $r('sys.symbol.star'))
          .fontSize(17)
          .fontColor([this.isPinned(tab.fullId)
            ? ThemeRuntime.accentColor(this.appDarkMode)
            : ThemeRuntime.subTextColor(this.appDarkMode)])
      }
      .width(34)
      .height(34)
      .borderRadius(17)
      .backgroundColor(ThemeRuntime.inputColor(this.appDarkMode))
      .flexShrink(0)
      .accessibilityText(this.isPinned(tab.fullId) ? `取消常用置顶${tab.title}` : `设为常用置顶${tab.title}`)
      .onClick(() => {
        this.togglePin(tab);
      })
    }
    .width('100%')
    .padding({ left: AppSpacing.LG, right: AppSpacing.MD, top: AppSpacing.MD, bottom: AppSpacing.MD })
    .border({
      width: { bottom: showDivider ? 0.5 : 0 },
      color: ThemeRuntime.hairlineColor(this.appDarkMode)
    })
    .clickEffect({ level: ClickEffectLevel.LIGHT, scale: 0.98 })
    .onClick(() => {
      this.onOpenTab(tab);
    })
  }

  @Builder
  emptyCard() {
    Column({ space: AppSpacing.MD }) {
      SymbolGlyph($r('sys.symbol.square_grid_2x2'))
        .fontSize(34)
        .fontColor([ThemeRuntime.subTextColor(this.appDarkMode)])
      Text('还没有可放入轻应用的插件')
        .fontSize(AppFontSize.BODY_LARGE)
        .fontWeight(FontWeight.Medium)
        .fontColor(ThemeRuntime.primaryTextColor(this.appDarkMode))
      Text('安装并启用声明了 homeTabs 的插件（如番茄专注、读书笔记、生词本），就会自动汇集在这里')
        .fontSize(AppFontSize.CAPTION)
        .fontColor(ThemeRuntime.subTextColor(this.appDarkMode))
        .textAlign(TextAlign.Center)
        .padding({ left: AppSpacing.LG, right: AppSpacing.LG })
      Text('去插件中心')
        .fontSize(AppFontSize.BODY)
        .fontWeight(FontWeight.Medium)
        .fontColor(ThemeRuntime.accentColor(this.appDarkMode))
        .padding({ left: AppSpacing.XL, right: AppSpacing.XL, top: AppSpacing.SM, bottom: AppSpacing.SM })
        .borderRadius(18)
        .backgroundColor(this.accentTint('1F'))
        .onClick(() => {
          this.onOpenPluginManager();
        })
    }
    .width('100%')
    .padding({ top: 36, bottom: 36, left: AppSpacing.LG, right: AppSpacing.LG })
    .borderRadius(ThemeRuntime.largeRadius())
    .backgroundColor(ThemeRuntime.cardColor(this.appDarkMode))
  }

  build() {
    Column({ space: this.compact ? AppSpacing.MD : AppSpacing.LG }) {
      if (this.allTabs().length === 0) {
        this.emptyCard()
      } else {
        if (this.recentTabs(this.allTabs()).length > 0) {
          Column({ space: AppSpacing.SM }) {
            this.sectionHeader('最近使用', `${this.recentTabs(this.allTabs()).length} 个`)
            this.iconGridCard(this.recentTabs(this.allTabs()), '')
          }
          .width('100%')
        }

        Column({ space: AppSpacing.SM }) {
          this.sectionHeader('我的常用', this.pinnedTabs(this.allTabs()).length > 0
            ? `${this.pinnedTabs(this.allTabs()).length} 个`
            : '')
          this.iconGridCard(this.pinnedTabs(this.allTabs()), '点击任意轻应用旁的星标即可置顶到常用')
        }
        .width('100%')

        Column({ space: AppSpacing.SM }) {
          this.sectionHeader('全部轻应用', `${this.allTabs().length} 个`)
          Column() {
            ForEach(this.allTabs(), (tab: ResolvedPluginHomeTab, index: number) => {
              this.pluginListRow(tab, index < this.allTabs().length - 1)
            }, (tab: ResolvedPluginHomeTab) => `${tab.fullId}_${this.isPinned(tab.fullId) ? '1' : '0'}`)
          }
          .width('100%')
          .borderRadius(ThemeRuntime.cardRadius())
          .clip(true)
          .backgroundColor(ThemeRuntime.cardColor(this.appDarkMode))
        }
        .width('100%')
      }
    }
    .width('100%')
  }
}
