import { PluginRegistry } from '@legado/pluginengine';
import { PageScaffold } from '../components/common/PageScaffold';
import { ImmersiveHeaderAction } from '../components/ImmersiveHeaderAction';
import { PluginHomeTabBridge, ResolvedPluginHomeTab } from '../core/plugin/PluginHomeTabBridge';
import { AppFontSize } from '../theme/AppFontSize';
import { AppSpacing } from '../theme/AppSpacing';
import { ThemeAssetRegistry } from '../theme/ThemeAssetRegistry';
import { ThemeRuntime } from '../theme/ThemeRuntime';
import { HdsFeedback } from '../utils/HdsFeedback';
import { HomeTabBarLayout, HomeTabBarSettingsStore, HomeTabBarSlotEntry } from '../utils/HomeTabBarSettingsStore';
import { ReaderHaptics } from '../utils/ReaderHaptics';
import { syncSystemBars } from '../utils/SystemBars';
import { ThemedDialog } from '../utils/ThemedDialog';

interface AvailableTabOption {
  id: string;
  title: string;
  subtitle: string;
}

/**
 * 我的 › 外观 › 底栏项目与排序：
 * 首位锁定「书架」、末位锁定「我的」，中间提供最多 3 个自定义槽位，
 * 支持拖拽排序、显隐切换（保留位次）、移除与从「未上栏」添加，每次变更即时落盘。
 */
@Entry
@Component
struct HomeTabBarSettingsPage {
  @StorageLink('appDarkMode') darkMode: boolean = false;
  @StorageLink('themeRevision') themeRevision: number = 0;
  @StorageProp('webParseEnabled') webParseEnabled: boolean = false;
  @StorageProp('homeTabBarLayout') @Watch('syncFromStore') homeTabBarLayoutRaw: string = '';
  @StorageProp('homeExtraTab') @Watch('syncFromStore') homeExtraTab: string = 'none';
  @StorageProp('pluginRegistryRevision') @Watch('syncFromStore') pluginRegistryRevision: number = 0;
  // 已安装主题包的版本号：方案传图、换包时图标包 ID 不变，靠它重新算底栏每一格的键。
  @StorageProp('installedThemePacksRevision') installedPacksRevision: number = 0;

  @State items: HomeTabBarSlotEntry[] = [];

  aboutToAppear(): void {
    this.syncFromStore();
  }

  onPageShow(): void {
    syncSystemBars(getContext(this), this.darkMode, ThemeRuntime.pageColor(this.darkMode));
    this.syncFromStore();
  }

  private syncFromStore(): void {
    const layout = HomeTabBarSettingsStore.parseLayout(this.homeTabBarLayoutRaw, this.homeExtraTab, this.webParseEnabled);
    this.items = layout.items.map((e: HomeTabBarSlotEntry): HomeTabBarSlotEntry =>
      new HomeTabBarSlotEntry(e.id, e.visible));
  }

  private commit(nextItems: HomeTabBarSlotEntry[], userCustomized: boolean = true): void {
    const layout = new HomeTabBarLayout();
    layout.version = 2;
    layout.items = nextItems.slice(0, HomeTabBarSettingsStore.MAX_MIDDLE_ITEMS);
    layout.userCustomized = userCustomized;
    this.items = layout.items.map((e: HomeTabBarSlotEntry): HomeTabBarSlotEntry =>
      new HomeTabBarSlotEntry(e.id, e.visible));
    HomeTabBarSettingsStore.saveLayout(getContext(this), layout).catch((error: Error): void => {
      console.warn('[HomeTabBarSettings] save layout failed:', error.message);
      HdsFeedback.showToast('保存底栏设置失败，请重试');
    });
  }

  private moveItem(from: number, to: number): void {
    if (from < 0 || from >= this.items.length || to < 0 || to >= this.items.length || from === to) return;
    const next = this.items.slice();
    const moved = next.splice(from, 1);
    next.splice(to, 0, ...moved);
    ReaderHaptics.uiTick();
    this.commit(next, true);
  }

  private toggleVisible(index: number): void {
    if (index < 0 || index >= this.items.length) return;
    const next = this.items.map((e: HomeTabBarSlotEntry, idx: number): HomeTabBarSlotEntry =>
      new HomeTabBarSlotEntry(e.id, idx === index ? !e.visible : e.visible));
    ReaderHaptics.uiTick();
    this.commit(next, true);
  }

  private removeItem(index: number): void {
    if (index < 0 || index >= this.items.length) return;
    const next = this.items.filter((_e: HomeTabBarSlotEntry, idx: number): boolean => idx !== index);
    ReaderHaptics.uiTick();
    this.commit(next, true);
  }

  private addItem(id: string): void {
    if (this.items.length >= HomeTabBarSettingsStore.MAX_MIDDLE_ITEMS) {
      HdsFeedback.showToast(`中间最多放置 ${HomeTabBarSettingsStore.MAX_MIDDLE_ITEMS} 个底栏项目`);
      return;
    }
    if (this.items.some((e: HomeTabBarSlotEntry): boolean => e.id === id)) return;
    const next = this.items.slice();
    next.push(new HomeTabBarSlotEntry(id, true));
    ReaderHaptics.uiTick();
    this.commit(next, true);
  }

  private confirmReset(): void {
    ThemedDialog.showDialog(this.getUIContext(), {
      title: '恢复默认底栏',
      message: this.webParseEnabled
        ? '将恢复为默认底栏「书架 · 发现 · 我的」，自定义排序将被清空。'
        : '将恢复为默认底栏「书架 · 我的」，自定义排序将被清空。',
      buttons: [
        { text: '取消', color: ThemeRuntime.subTextColor(this.darkMode) },
        { text: '恢复默认', color: ThemeRuntime.accentColor(this.darkMode), primary: true }
      ]
    }, this.darkMode).then((res): void => {
      if (res.index !== 1) return;
      const def = HomeTabBarSettingsStore.defaultLayout(this.webParseEnabled, HomeTabBarSettingsStore.EXTRA_NONE);
      this.commit(def.items, false);
      HdsFeedback.showToast('已恢复默认底栏');
    }).catch((): void => {});
  }

  private previewTabIds(): string[] {
    const ids: string[] = [HomeTabBarSettingsStore.TAB_BOOKSHELF];
    for (const entry of this.items) {
      if (!entry.visible) continue;
      if (entry.id === HomeTabBarSettingsStore.TAB_EXPLORE && !this.webParseEnabled) continue;
      if (HomeTabBarSettingsStore.isPluginExtraTab(entry.id) &&
        !(this.pluginRegistryRevision >= 0 && PluginHomeTabBridge.isBottomBarAvailableTab(entry.id))) {
        continue;
      }
      ids.push(entry.id);
    }
    ids.push(HomeTabBarSettingsStore.TAB_MINE);
    return ids;
  }

  private iconFor(tabId: string): ResourceStr {
    if (HomeTabBarSettingsStore.isPluginExtraTab(tabId)) {
      return PluginHomeTabBridge.resolveThemedIcon(ThemeRuntime.iconPackId(), tabId, false, this.darkMode);
    }
    return ThemeAssetRegistry.navigationIcon(ThemeRuntime.iconPackId(), tabId, false, this.darkMode);
  }

  /** 图标换了就重建预览里那一格（见 PluginHomeTabBridge.tabIconKey）。 */
  private previewTabKey(tabId: string): string {
    return this.installedPacksRevision >= 0 ?
      PluginHomeTabBridge.tabIconKey(ThemeRuntime.iconPackId(), tabId, this.darkMode) : tabId;
  }

  private subtitleFor(id: string): string {
    if (id === HomeTabBarSettingsStore.TAB_EXPLORE) {
      return this.webParseEnabled ? '内置 · 书源发现与全网搜索' : '内置 · 需先启用在线阅读';
    }
    if (id === HomeTabBarSettingsStore.EXTRA_LISTEN) return '内置 · 听书与朗读中心';
    if (id === HomeTabBarSettingsStore.EXTRA_FOOTPRINT) return '内置 · 阅读统计与书签';
    if (id === HomeTabBarSettingsStore.EXTRA_HUB) return '内置 · 收纳全部轻应用插件';
    const tab = PluginHomeTabBridge.getTab(id);
    if (tab) return `插件 · ${tab.pluginName}`;
    const parsed = PluginHomeTabBridge.parseId(id);
    if (parsed) {
      const rec = PluginRegistry.getInstance().getPlugin(parsed.pluginId);
      if (rec && !rec.enabled) return `插件 · ${rec.manifest.name}（已停用）`;
    }
    return '插件面板';
  }

  private availableOptions(): AvailableTabOption[] {
    const used: Set<string> = new Set();
    for (const entry of this.items) used.add(entry.id);
    const out: AvailableTabOption[] = [];
    const builtins: string[] = this.webParseEnabled
      ? [HomeTabBarSettingsStore.TAB_EXPLORE, HomeTabBarSettingsStore.EXTRA_LISTEN,
          HomeTabBarSettingsStore.EXTRA_FOOTPRINT, HomeTabBarSettingsStore.EXTRA_HUB]
      : [HomeTabBarSettingsStore.EXTRA_LISTEN, HomeTabBarSettingsStore.EXTRA_FOOTPRINT,
          HomeTabBarSettingsStore.EXTRA_HUB];
    for (const id of builtins) {
      if (used.has(id)) continue;
      out.push({ id: id, title: PluginHomeTabBridge.tabDisplayTitle(id), subtitle: this.subtitleFor(id) });
    }
    const pluginTabs: ResolvedPluginHomeTab[] = this.pluginRegistryRevision >= 0
      ? PluginHomeTabBridge.listBottomBarCandidateTabs()
      : [];
    for (const tab of pluginTabs) {
      if (used.has(tab.fullId)) continue;
      out.push({
        id: tab.fullId,
        title: PluginHomeTabBridge.optionLabel(tab, pluginTabs),
        subtitle: `插件 · ${tab.pluginName}`
      });
    }
    return out;
  }

  @Builder
  pageActions() {
    ImmersiveHeaderAction({
      label: '恢复默认',
      onTap: () => this.confirmReset()
    })
      .margin({ right: AppSpacing.XL })
  }

  @Builder
  livePreviewBar() {
    Column({ space: AppSpacing.SM }) {
      Text(`当前底栏预览（共 ${this.previewTabIds().length} 项）`)
        .fontSize(AppFontSize.CAPTION)
        .fontColor(ThemeRuntime.subTextColor(this.darkMode))
        .width('100%')
      Row() {
        ForEach(this.previewTabIds(), (tabId: string, index: number) => {
          Column({ space: 2 }) {
            Image(this.iconFor(tabId))
              .width(20)
              .height(20)
              .fillColor(index === 0 ? ThemeRuntime.accentColor(this.darkMode) : ThemeRuntime.subTextColor(this.darkMode))
              .draggable(false)
            Text(PluginHomeTabBridge.tabDisplayTitle(tabId))
              .fontSize(10)
              .maxLines(1)
              .textOverflow({ overflow: TextOverflow.Ellipsis })
              .fontColor(index === 0 ? ThemeRuntime.accentColor(this.darkMode) : ThemeRuntime.subTextColor(this.darkMode))
          }
          .layoutWeight(1)
          .height(52)
          .justifyContent(FlexAlign.Center)
        }, (tabId: string) => this.previewTabKey(tabId))
      }
      .width('100%')
      .padding({ left: AppSpacing.SM, right: AppSpacing.SM })
      .borderRadius(ThemeRuntime.cardRadius())
      .backgroundColor(ThemeRuntime.cardColor(this.darkMode))
      .border({ width: 0.5, color: ThemeRuntime.hairlineColor(this.darkMode) })
    }
    .width('100%')
  }

  @Builder
  activeSlotRow(entry: HomeTabBarSlotEntry, index: number) {
    Row({ space: AppSpacing.MD }) {
      SymbolGlyph($r('sys.symbol.line_3_horizontal'))
        .fontSize(18)
        .fontColor([ThemeRuntime.subTextColor(this.darkMode)])
        .accessibilityText('拖动调整顺序')
      Image(this.iconFor(entry.id))
        .width(20)
        .height(20)
        .fillColor(entry.visible ? ThemeRuntime.primaryTextColor(this.darkMode) : ThemeRuntime.subTextColor(this.darkMode))
        .opacity(entry.visible ? 1 : 0.45)
        .draggable(false)
      Column({ space: 2 }) {
        Text(PluginHomeTabBridge.tabDisplayTitle(entry.id))
          .fontSize(AppFontSize.BODY_LARGE)
          .fontColor(entry.visible ? ThemeRuntime.primaryTextColor(this.darkMode) : ThemeRuntime.subTextColor(this.darkMode))
          .maxLines(1)
          .textOverflow({ overflow: TextOverflow.Ellipsis })
        Text(entry.visible ? this.subtitleFor(entry.id) : `${this.subtitleFor(entry.id)} · 已隐藏（保留原位）`)
          .fontSize(AppFontSize.CAPTION)
          .fontColor(ThemeRuntime.subTextColor(this.darkMode))
          .maxLines(1)
          .textOverflow({ overflow: TextOverflow.Ellipsis })
      }
      .layoutWeight(1)
      .alignItems(HorizontalAlign.Start)

      Row({ space: AppSpacing.SM }) {
        Button(entry.visible ? '隐藏' : '显示')
          .height(30)
          .fontSize(AppFontSize.CAPTION)
          .fontColor(entry.visible ? ThemeRuntime.subTextColor(this.darkMode) : ThemeRuntime.accentColor(this.darkMode))
          .backgroundColor(ThemeRuntime.inputColor(this.darkMode))
          .padding({ left: 10, right: 10 })
          .onClick(() => this.toggleVisible(index))
        Button('移除')
          .height(30)
          .fontSize(AppFontSize.CAPTION)
          .fontColor(ThemeRuntime.dangerColor(this.darkMode))
          .backgroundColor(ThemeRuntime.inputColor(this.darkMode))
          .padding({ left: 10, right: 10 })
          .onClick(() => this.removeItem(index))
      }
    }
    .width('100%')
    .height(64)
    .padding({ left: AppSpacing.LG, right: AppSpacing.LG })
    .alignItems(VerticalAlign.Center)
    .border({
      width: { bottom: index < this.items.length - 1 ? 0.5 : 0 },
      color: ThemeRuntime.hairlineColor(this.darkMode)
    })
    .accessibilityText(
      `${PluginHomeTabBridge.tabDisplayTitle(entry.id)}，第 ${index + 1} 项，共 ${this.items.length} 项，${this.subtitleFor(entry.id)}`
    )
  }

  @Builder
  pageContent() {
    Column({ space: AppSpacing.LG }) {
      this.livePreviewBar()

      Column({ space: AppSpacing.SM }) {
        Row() {
          Text(`中间自定义槽位（${this.items.length}/${HomeTabBarSettingsStore.MAX_MIDDLE_ITEMS}）`)
            .fontSize(AppFontSize.BODY)
            .fontWeight(FontWeight.Medium)
            .fontColor(ThemeRuntime.primaryTextColor(this.darkMode))
          Blank()
          Text('长按左侧把手拖动排序')
            .fontSize(AppFontSize.CAPTION)
            .fontColor(ThemeRuntime.subTextColor(this.darkMode))
        }
        .width('100%')
        .padding({ left: AppSpacing.XS, right: AppSpacing.XS })

        if (this.items.length === 0) {
          Column({ space: 4 }) {
            Text('暂无自定义底栏项目')
              .fontSize(AppFontSize.BODY)
              .fontColor(ThemeRuntime.primaryTextColor(this.darkMode))
            Text('底栏将只显示固定的「书架」和「我的」，可从下方列表添加最多 3 个项目。')
              .fontSize(AppFontSize.CAPTION)
              .fontColor(ThemeRuntime.subTextColor(this.darkMode))
          }
          .width('100%')
          .alignItems(HorizontalAlign.Start)
          .padding(AppSpacing.LG)
          .borderRadius(ThemeRuntime.cardRadius())
          .backgroundColor(ThemeRuntime.cardColor(this.darkMode))
        } else {
          List() {
            ForEach(this.items, (entry: HomeTabBarSlotEntry, index: number) => {
              ListItem() {
                this.activeSlotRow(entry, index)
              }
            }, (entry: HomeTabBarSlotEntry): string => `${entry.id}:${entry.visible ? 1 : 0}`)
              .onMove((from: number, to: number) => this.moveItem(from, to))
          }
          .width('100%')
          .height(64 * this.items.length)
          .scrollBar(BarState.Off)
          .edgeEffect(EdgeEffect.None)
          .borderRadius(ThemeRuntime.cardRadius())
          .clip(true)
          .backgroundColor(ThemeRuntime.cardColor(this.darkMode))
        }
      }
      .width('100%')

      Column({ space: AppSpacing.SM }) {
        Row() {
          Text(`未上栏（${this.availableOptions().length}）`)
            .fontSize(AppFontSize.BODY)
            .fontWeight(FontWeight.Medium)
            .fontColor(ThemeRuntime.primaryTextColor(this.darkMode))
          Blank()
          if (this.items.length >= HomeTabBarSettingsStore.MAX_MIDDLE_ITEMS) {
            Text('已满 3 槽，移除后可添加')
              .fontSize(AppFontSize.CAPTION)
              .fontColor(ThemeRuntime.warningColor(this.darkMode))
          }
        }
        .width('100%')
        .padding({ left: AppSpacing.XS, right: AppSpacing.XS })

        if (this.availableOptions().length === 0) {
          Text('所有可用底栏项目均已上栏')
            .fontSize(AppFontSize.CAPTION)
            .fontColor(ThemeRuntime.subTextColor(this.darkMode))
            .width('100%')
            .padding(AppSpacing.LG)
            .borderRadius(ThemeRuntime.cardRadius())
            .backgroundColor(ThemeRuntime.cardColor(this.darkMode))
        } else {
          Column() {
            ForEach(this.availableOptions(), (opt: AvailableTabOption, idx: number) => {
              Row({ space: AppSpacing.MD }) {
                Image(this.iconFor(opt.id))
                  .width(20)
                  .height(20)
                  .fillColor(ThemeRuntime.subTextColor(this.darkMode))
                  .draggable(false)
                Column({ space: 2 }) {
                  Text(opt.title)
                    .fontSize(AppFontSize.BODY_LARGE)
                    .fontColor(ThemeRuntime.primaryTextColor(this.darkMode))
                    .maxLines(1)
                    .textOverflow({ overflow: TextOverflow.Ellipsis })
                  Text(opt.subtitle)
                    .fontSize(AppFontSize.CAPTION)
                    .fontColor(ThemeRuntime.subTextColor(this.darkMode))
                    .maxLines(1)
                    .textOverflow({ overflow: TextOverflow.Ellipsis })
                }
                .layoutWeight(1)
                .alignItems(HorizontalAlign.Start)

                Button('添加')
                  .height(30)
                  .fontSize(AppFontSize.CAPTION)
                  .enabled(this.items.length < HomeTabBarSettingsStore.MAX_MIDDLE_ITEMS)
                  .fontColor(this.items.length < HomeTabBarSettingsStore.MAX_MIDDLE_ITEMS
                    ? '#FFFFFF'
                    : ThemeRuntime.subTextColor(this.darkMode))
                  .backgroundColor(this.items.length < HomeTabBarSettingsStore.MAX_MIDDLE_ITEMS
                    ? ThemeRuntime.accentColor(this.darkMode)
                    : ThemeRuntime.inputColor(this.darkMode))
                  .padding({ left: 12, right: 12 })
                  .onClick(() => this.addItem(opt.id))
              }
              .width('100%')
              .height(60)
              .padding({ left: AppSpacing.LG, right: AppSpacing.LG })
              .alignItems(VerticalAlign.Center)
              .border({
                width: { bottom: idx < this.availableOptions().length - 1 ? 0.5 : 0 },
                color: ThemeRuntime.hairlineColor(this.darkMode)
              })
            }, (opt: AvailableTabOption): string => opt.id)
          }
          .width('100%')
          .borderRadius(ThemeRuntime.cardRadius())
          .clip(true)
          .backgroundColor(ThemeRuntime.cardColor(this.darkMode))
        }
      }
      .width('100%')

      Column({ space: AppSpacing.SM }) {
        Text('固定项')
          .fontSize(AppFontSize.BODY)
          .fontWeight(FontWeight.Medium)
          .fontColor(ThemeRuntime.primaryTextColor(this.darkMode))
          .width('100%')
          .padding({ left: AppSpacing.XS, right: AppSpacing.XS })
        Column() {
          Row({ space: AppSpacing.MD }) {
            Image(this.iconFor(HomeTabBarSettingsStore.TAB_BOOKSHELF))
              .width(20).height(20).fillColor(ThemeRuntime.subTextColor(this.darkMode)).draggable(false)
            Text('书架')
              .fontSize(AppFontSize.BODY_LARGE)
              .fontColor(ThemeRuntime.primaryTextColor(this.darkMode))
              .layoutWeight(1)
            Text('首位 · 锁定')
              .fontSize(AppFontSize.CAPTION)
              .fontColor(ThemeRuntime.subTextColor(this.darkMode))
          }
          .width('100%')
          .height(50)
          .padding({ left: AppSpacing.LG, right: AppSpacing.LG })
          .border({ width: { bottom: 0.5 }, color: ThemeRuntime.hairlineColor(this.darkMode) })

          Row({ space: AppSpacing.MD }) {
            Image(this.iconFor(HomeTabBarSettingsStore.TAB_MINE))
              .width(20).height(20).fillColor(ThemeRuntime.subTextColor(this.darkMode)).draggable(false)
            Text('我的')
              .fontSize(AppFontSize.BODY_LARGE)
              .fontColor(ThemeRuntime.primaryTextColor(this.darkMode))
              .layoutWeight(1)
            Text('末位 · 锁定')
              .fontSize(AppFontSize.CAPTION)
              .fontColor(ThemeRuntime.subTextColor(this.darkMode))
          }
          .width('100%')
          .height(50)
          .padding({ left: AppSpacing.LG, right: AppSpacing.LG })
        }
        .width('100%')
        .borderRadius(ThemeRuntime.cardRadius())
        .clip(true)
        .backgroundColor(ThemeRuntime.cardColor(this.darkMode))
      }
      .width('100%')
    }
    .width('100%')
    .constraintSize({ maxWidth: 760 })
    .padding({ left: AppSpacing.LG, right: AppSpacing.LG, top: AppSpacing.MD, bottom: AppSpacing.XXL })
  }

  build() {
    Stack() {
      PageScaffold({
        title: '底栏设置',
        scrollable: true,
        content: () => {
          this.pageContent()
        },
        actions: () => {
          this.pageActions()
        }
      })
    }
    .width('100%')
    .height('100%')
    .expandSafeArea([SafeAreaType.SYSTEM], [SafeAreaEdge.TOP, SafeAreaEdge.BOTTOM])
  }
}
