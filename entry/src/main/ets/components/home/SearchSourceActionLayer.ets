import { router } from '@kit.ArkUI';
import { NativeSourceService, SearchBook } from '@legado/sourceengine';
import { AppDatabase } from '../../model/data/AppDatabase';
import { SearchResultSources, SearchSourceRow } from '../../core/book/SearchResultSources';
import { SearchSourceRemoval, SearchSourceRemovalEntry } from '../../utils/SearchSourceRemoval';
import { HdsFeedback } from '../../utils/HdsFeedback';
import { SystemDialogSession } from '../../utils/SystemDialogSession';
import { ImmersiveMaterialRuntime } from '../../utils/ImmersiveMaterialRuntime';
import { WideWindowSheet } from '../../utils/WideWindowSheet';
import { ThemeRuntime } from '../../theme/ThemeRuntime';
import { DialogStyle } from '../../theme/DialogStyle';
import { AppFontSize } from '../../theme/AppFontSize';
import { AppSpacing } from '../../theme/AppSpacing';
import { ImmersiveMaterialSurface } from '../ImmersiveMaterialSurface';
import { PopupMenuAction } from '../common/PopupMenuAction';
import { SourceActionKind, SourceActionRunner } from './SourcePickerKit';

/** 页面用它打开长按菜单；具体实现由 SearchSourceActionLayer 挂上来。坐标是相对窗口的。 */
export class SearchSourceActionController {
  open: (title: string, books: SearchBook[], x: number, y: number) => void =
    (_title: string, _books: SearchBook[], _x: number, _y: number): void => {};
}

class SourceInUseParams {
  name: string = '';
  message: string = '';
  canSwitch: boolean = false;
  onCancel: () => void = (): void => {};
  onSwitch: () => void = (): void => {};
  onDelete: () => void = (): void => {};
}

/** 删除前的提醒：书架上还有书在用这个书源。由调用方组件里的 @Builder 创建，放进系统对话框。 */
@Component
struct SourceInUseConfirm {
  @StorageLink('appDarkMode') appDarkMode: boolean = false;
  params: SourceInUseParams = new SourceInUseParams();

  build() {
    Column() {
      Text(`删除“${this.params.name}”？`)
        .fontSize(AppFontSize.SUBTITLE)
        .fontWeight(FontWeight.Bold)
        .fontColor(ThemeRuntime.primaryTextColor(this.appDarkMode))
        .width('100%')
        .maxLines(2)
        .textOverflow({ overflow: TextOverflow.Ellipsis })
        .textAlign(TextAlign.Center)

      Text(this.params.message)
        .fontSize(AppFontSize.BODY)
        .lineHeight(21)
        .fontColor(ThemeRuntime.subTextColor(this.appDarkMode))
        .width('100%')
        .margin({ top: AppSpacing.LG, bottom: AppSpacing.XXL })

      Row({ space: AppSpacing.MD }) {
        this.action('取消', 'cancel', () => this.params.onCancel())
        if (this.params.canSwitch) {
          this.action('先换源', 'primary', () => this.params.onSwitch())
        }
        this.action('仍要删除', 'danger', () => this.params.onDelete())
      }
      .width('100%')
    }
    .padding(AppSpacing.XXL)
  }

  @Builder
  action(label: string, role: 'cancel' | 'primary' | 'danger', onTap: () => void) {
    Button(label)
      .layoutWeight(1)
      .height(44)
      .padding(0)
      .fontSize(AppFontSize.BODY_LARGE)
      .fontColor(DialogStyle.text(role, this.appDarkMode))
      .backgroundColor(DialogStyle.fill(role, this.appDarkMode))
      .onClick(onTap)
  }
}

/**
 * 搜索结果里处理书源的浮层，铺满页面、本身不接触摸：长按一条结果的菜单、长按聚合结果的“来自这些书源”面板、
 * 书架上有书在用时的提醒，以及去掉书源后的撤销胶囊。搜索页和同名结果页共用。
 */
@Component
export struct SearchSourceActionLayer {
  @StorageProp('immersiveLightLevel') immersiveLightLevel: string = 'adaptive';
  @StorageProp('appDarkMode') appDarkMode: boolean = false;
  @StorageProp('themeRevision') themeRevision: number = 0;
  @StorageProp('searchSourceRemovalRevision') @Watch('syncUndo') removalRevision: number = 0;
  static readonly CAPSULE_HEIGHT: number = 56;
  static readonly CAPSULE_MAX_WIDTH: number = 440;
  static readonly MENU_WIDTH: number = 206;
  static readonly SHEET_ROW_HEIGHT: number = 62;
  /** 面板里标题、说明和上下留白的高度，不含各行。 */
  static readonly SHEET_HEAD_HEIGHT: number = 104;
  @Prop bottomInset: number = 0;
  @Prop @Watch('onActiveChanged') active: boolean = true;
  /** 浮层所在页面是不是首页本身；不是时“先换源”要先退回首页。 */
  insideHome: boolean = true;
  layerId: string = 'search_source_action_layer';
  controller: SearchSourceActionController = new SearchSourceActionController();
  /** 播完消散后去掉这个书源的结果，由页面实现。 */
  removeResults: (url: string) => Promise<void> = async (url: string): Promise<void> => SearchResultSources.hide(url);
  @State menuShown: boolean = false;
  @State menuX: number = 0;
  @State menuY: number = 0;
  @State menuUrl: string = '';
  @State menuName: string = '';
  @State menuCount: number = 0;
  @State menuLocked: boolean = false;
  private menuNative: boolean = false;
  @State sheetShown: boolean = false;
  @State sheetTitle: string = '';
  @State sheetRows: SearchSourceRow[] = [];
  /** 打开时定下的高度；在面板里删掉几行后不跟着缩，免得按钮在手指下移动。 */
  @State sheetHeight: number = 300;
  /** 面板开着时去掉的书源，关上面板后一起给撤销。 */
  private sheetEntries: SearchSourceRemovalEntry[] = [];
  @State undoTitle: string = '';
  @State undoDetail: string = '';
  @State undoShown: boolean = false;
  @State layerWidth: number = 0;
  @State layerHeight: number = 0;
  private working: boolean = false;
  private inUseSession: SystemDialogSession = new SystemDialogSession();

  aboutToAppear(): void {
    this.controller.open = (title: string, books: SearchBook[], x: number, y: number): void => {
      this.open(title, books, x, y).catch((error: Error): void => {
        console.error('打开搜索结果的书源菜单失败:', error);
        HdsFeedback.showToast('读取书源失败');
      });
    };
    this.syncUndo();
  }

  aboutToDisappear(): void {
    this.inUseSession.close(this.getUIContext());
    this.offerSheetUndo();
  }

  onActiveChanged(): void {
    if (this.active) return;
    this.menuShown = false;
    this.sheetShown = false;
    SearchSourceRemoval.dismiss();
  }

  syncUndo(): void {
    const entries = SearchSourceRemoval.pending();
    if (entries.length > 0) {
      const removed = entries.reduce((sum: number, entry: SearchSourceRemovalEntry): number => sum + entry.count, 0);
      this.undoTitle = SearchResultSources.removedTitle(
        entries.map((entry: SearchSourceRemovalEntry): string => entry.name),
        entries.filter((entry: SearchSourceRemovalEntry): boolean => entry.deleted).length);
      this.undoDetail = `去掉了 ${removed} 条结果`;
    }
    // 收起时文字留着，淡出途中不会先变空。
    this.undoShown = entries.length > 0;
  }

  build() {
    Stack({ alignContent: Alignment.TopStart }) {
      // 长按菜单的锚点：放在手指位置的 1×1 节点，弹出层贴着它弹出。
      Column()
        .width(1)
        .height(1)
        .position({ x: this.menuX, y: this.menuY })
        .hitTestBehavior(HitTestMode.None)
        .bindPopup(this.menuShown, ImmersiveMaterialRuntime.popupMenuOptions(this.immersiveLightLevel, (): void => {
          this.sourceMenu()
        }, Placement.BottomLeft, this.appDarkMode, this.accentColor(), () => {
          this.menuShown = false;
        }))

      Column()
        .width(1)
        .height(1)
        .hitTestBehavior(HitTestMode.None)
        .bindSheet($$this.sheetShown, this.sourceSheet(), this.sheetOptions())

      if (this.undoShown && this.layerWidth > 0) {
        this.undoCapsule()
      }
    }
    .id(this.layerId)
    .width('100%')
    .height('100%')
    .hitTestBehavior(HitTestMode.None)
    .onAreaChange((_oldValue: Area, newValue: Area) => {
      this.layerWidth = Number(newValue.width) || 0;
      this.layerHeight = Number(newValue.height) || 0;
    })
  }

  @Builder
  sourceMenu() {
    Column() {
      Column({ space: AppSpacing.XXS }) {
        Text(this.menuName)
          .fontSize(AppFontSize.BODY)
          .fontWeight(FontWeight.Bold)
          .fontColor(this.primaryTextColor())
          .width('100%')
          .maxLines(1)
          .textOverflow({ overflow: TextOverflow.Ellipsis })
        Text(`这次搜出 ${this.menuCount} 条`)
          .fontSize(AppFontSize.CAPTION)
          .fontColor(this.subTextColor())
          .width('100%')
      }
      .width('100%')
      .padding({ left: AppSpacing.LG, right: AppSpacing.LG, top: AppSpacing.MD, bottom: AppSpacing.MD })
      .accessibilityGroup(true)

      Divider()
        .strokeWidth(0.5)
        .color(ThemeRuntime.dividerColor(this.appDarkMode))
        .margin({ left: AppSpacing.LG, right: AppSpacing.LG, bottom: AppSpacing.XS })

      if (this.menuLocked) {
        PopupMenuAction($r('sys.symbol.lock'), '已锁定', this.subTextColor(), (): void => {}, false)
      } else {
        PopupMenuAction($r('sys.symbol.minus_circle'), '禁用书源', this.primaryTextColor(), () => this.removeFromMenu(false))
        PopupMenuAction(SearchResultSources.fromPlugin(this.menuUrl) ? $r('sys.symbol.gearshape') :
          $r('sys.symbol.square_and_pencil'), SearchResultSources.fromPlugin(this.menuUrl) ? '插件设置' : '编辑书源',
          this.primaryTextColor(), () => {
          this.menuShown = false;
          SourceActionRunner.navigate(SourceActionKind.EDIT, this.menuUrl, this.menuNative);
        })
        // 插件的书源删了会在下次启动时补回来，不想用时禁用它。
        if (!SearchResultSources.fromPlugin(this.menuUrl)) {
          PopupMenuAction($r('sys.symbol.trash'), '删除书源', this.dangerColor(), () => this.removeFromMenu(true))
        }
      }
    }
    .width(SearchSourceActionLayer.MENU_WIDTH)
    .padding(ImmersiveMaterialRuntime.POPUP_MENU_PADDING)
  }

  @Builder
  sourceSheet() {
    Column() {
      Text(`《${this.sheetTitle}》来自这些书源`)
        .fontSize(AppFontSize.SUBTITLE)
        .fontWeight(FontWeight.Bold)
        .fontColor(this.primaryTextColor())
        .width('100%')
        .maxLines(2)
        .textOverflow({ overflow: TextOverflow.Ellipsis })
      Text(`${this.sheetResultCount()} 条结果，${this.sheetRows.length} 个书源`)
        .fontSize(AppFontSize.CAPTION)
        .fontColor(this.subTextColor())
        .width('100%')
        .margin({ top: AppSpacing.XS, bottom: AppSpacing.SM })

      List() {
        ForEach(this.sheetRows, (row: SearchSourceRow) => {
          ListItem() {
            this.sheetRow(row)
          }
        }, (row: SearchSourceRow): string => row.url)
      }
      .width('100%')
      .layoutWeight(1)
      .scrollBar(BarState.Auto)
      .edgeEffect(EdgeEffect.Spring)
      .contentEndOffset(this.bottomInset + AppSpacing.LG)
    }
    .width('100%')
    .height('100%')
    .padding({ left: AppSpacing.XXL, right: AppSpacing.XXL,
      top: AppSpacing.LG + WideWindowSheet.topGap(this.layerWidth, this.layerHeight) })
  }

  @Builder
  sheetRow(row: SearchSourceRow) {
    Row() {
      Column({ space: AppSpacing.XXS }) {
        Text(row.name)
          .fontSize(AppFontSize.BODY_LARGE)
          .fontWeight(FontWeight.Medium)
          .fontColor(this.primaryTextColor())
          .width('100%')
          .maxLines(1)
          .textOverflow({ overflow: TextOverflow.Ellipsis })
        Text(row.detail)
          .fontSize(AppFontSize.CAPTION)
          .fontColor(this.subTextColor())
          .width('100%')
          .maxLines(1)
          .textOverflow({ overflow: TextOverflow.Ellipsis })
      }
      .layoutWeight(1)
      .accessibilityGroup(true)

      if (row.locked) {
        Row({ space: AppSpacing.XS }) {
          SymbolGlyph($r('sys.symbol.lock'))
            .fontSize(15)
            .fontColor([this.subTextColor()])
          Text('已锁定')
            .fontSize(AppFontSize.CAPTION)
            .fontColor(this.subTextColor())
        }
        .padding({ left: AppSpacing.MD, right: AppSpacing.MD })
        .accessibilityGroup(true)
      } else {
        this.sheetRowAction($r('sys.symbol.minus_circle'), `禁用书源${row.name}`, this.primaryTextColor(),
          () => this.requestRemoval(row.url, row.name, false))
        if (!SearchResultSources.fromPlugin(row.url)) {
          this.sheetRowAction($r('sys.symbol.trash'), `删除书源${row.name}`, this.dangerColor(),
            () => this.requestRemoval(row.url, row.name, true))
        }
      }
    }
    .width('100%')
    .height(SearchSourceActionLayer.SHEET_ROW_HEIGHT)
    .border({ width: { top: 0.5 }, color: ThemeRuntime.dividerColor(this.appDarkMode) })
  }

  @Builder
  sheetRowAction(icon: Resource, label: string, color: string, onTap: () => void) {
    Button({ type: ButtonType.Circle, stateEffect: true }) {
      SymbolGlyph(icon)
        .fontSize(21)
        .fontColor([color])
    }
    .width(44)
    .height(44)
    .backgroundColor(Color.Transparent)
    .accessibilityText(label)
    .onClick(onTap)
  }

  @Builder
  undoCapsule() {
    Stack() {
      ImmersiveMaterialSurface({
        surfaceWidth: this.capsuleWidth(),
        surfaceHeight: SearchSourceActionLayer.CAPSULE_HEIGHT,
        darkMode: this.appDarkMode,
        fallbackColor: ThemeRuntime.cardColor(this.appDarkMode),
        glowColor: ThemeRuntime.accentSurfaceColor(this.appDarkMode)
      }) {
        Row({ space: AppSpacing.LG }) {
          Column({ space: AppSpacing.XXS }) {
            Text(this.undoTitle)
              .fontSize(AppFontSize.BODY)
              .fontWeight(FontWeight.Medium)
              .fontColor(this.primaryTextColor())
              .width('100%')
              .maxLines(1)
              .textOverflow({ overflow: TextOverflow.Ellipsis })
            Text(this.undoDetail)
              .fontSize(AppFontSize.CAPTION)
              .fontColor(this.subTextColor())
              .width('100%')
              .maxLines(1)
          }
          .layoutWeight(1)
          .accessibilityGroup(true)

          Button('撤销')
            .height(40)
            .padding({ left: 18, right: 18 })
            .fontSize(AppFontSize.BODY)
            .fontWeight(FontWeight.Bold)
            .fontColor(DialogStyle.text('primary', this.appDarkMode))
            .backgroundColor(DialogStyle.fill('primary', this.appDarkMode))
            .onClick(() => this.undo())
        }
        .width('100%')
        .height('100%')
        .padding({ left: AppSpacing.XXL, right: AppSpacing.MD })
      }
    }
    .width(this.capsuleWidth())
    .height(SearchSourceActionLayer.CAPSULE_HEIGHT)
    .position({
      x: (this.layerWidth - this.capsuleWidth()) / 2,
      y: this.layerHeight - this.bottomInset - AppSpacing.XL - SearchSourceActionLayer.CAPSULE_HEIGHT
    })
    .transition(TransitionEffect.OPACITY.combine(TransitionEffect.translate({ y: 24 }))
      .animation({ duration: 240, curve: Curve.FastOutSlowIn }))
  }

  /** 一个书源的结果（单条，或几条都出自同一个书源）弹菜单；来自好几个书源的聚合结果弹面板。 */
  private async open(title: string, books: SearchBook[], x: number, y: number): Promise<void> {
    const rows = SearchResultSources.rowsOf(books);
    if (rows.length === 0 || this.working) return;
    const db = AppDatabase.getInstance();
    await db.initWithContext(getContext(this));
    if (rows.length > 1) {
      const locked = await db.getLockedBookSourceUrls();
      if (!this.active) return;
      for (const row of rows) row.locked = locked.includes(row.url);
      this.sheetTitle = title;
      this.sheetRows = rows;
      this.sheetHeight = Math.min(this.layerHeight * 0.75, SearchSourceActionLayer.SHEET_HEAD_HEIGHT +
        rows.length * SearchSourceActionLayer.SHEET_ROW_HEIGHT + this.bottomInset);
      this.sheetShown = true;
      return;
    }
    const source = await db.getBookSource(rows[0].url);
    if (!this.active) return;
    if (!source) {
      HdsFeedback.showToast('书源已经不在了');
      return;
    }
    this.menuUrl = source.bookSourceUrl;
    this.menuName = source.bookSourceName || rows[0].name;
    this.menuCount = SearchResultSources.countOf(source.bookSourceUrl);
    this.menuLocked = source.isLocked;
    this.menuNative = NativeSourceService.isNative(source);
    const origin = this.layerOrigin();
    this.menuX = x - origin[0];
    this.menuY = y - origin[1];
    this.menuShown = true;
  }

  /** 浮层左上角在窗口里的位置：宽屏侧边导航时页面不从窗口左边开始。 */
  private layerOrigin(): number[] {
    try {
      const context = this.getUIContext();
      const offset = context.getComponentUtils().getRectangleById(this.layerId).windowOffset;
      return [context.px2vp(offset.x), context.px2vp(offset.y)];
    } catch (error) {
      return [0, 0];
    }
  }

  private removeFromMenu(deleting: boolean): void {
    this.menuShown = false;
    this.requestRemoval(this.menuUrl, this.menuName, deleting);
  }

  private async requestRemoval(url: string, name: string, deleting: boolean): Promise<void> {
    if (this.working || !url) return;
    this.working = true;
    try {
      if (deleting) {
        const books = await AppDatabase.getInstance().getShelfBooksUsingSource(url);
        if (books.length > 0) {
          const titles: string[] = [];
          for (const book of books) {
            if (!book.isPrivate && book.name) titles.push(book.name);
          }
          this.askInUse(url, name, titles, books.length);
          return;
        }
      }
      await this.performRemoval(url, name, deleting);
    } catch (error) {
      console.error('处理书源失败:', error);
      HdsFeedback.showToast(deleting ? '删除书源失败' : '禁用书源失败');
    } finally {
      this.working = false;
    }
  }

  private askInUse(url: string, name: string, titles: string[], total: number): void {
    const context = this.getUIContext();
    const params = new SourceInUseParams();
    params.name = name;
    params.message = SearchResultSources.inUseText(titles, total);
    params.canSwitch = titles.length > 0;
    params.onCancel = (): void => this.inUseSession.close(context);
    params.onSwitch = (): void => {
      this.inUseSession.close(context);
      this.switchShelfBooks(url);
    };
    params.onDelete = (): void => {
      this.inUseSession.close(context);
      this.deleteInUse(url, name);
    };
    this.inUseSession.open(context, (): void => {
      this.inUseDialog(params)
    }, {
      autoCancel: true,
      maskColor: ThemeRuntime.scrimColor(this.appDarkMode),
      warnTag: '显示书源使用提醒失败:'
    });
  }

  @Builder
  inUseDialog(params: SourceInUseParams) {
    SourceInUseConfirm({ params: params })
  }

  private async deleteInUse(url: string, name: string): Promise<void> {
    if (this.working) return;
    this.working = true;
    try {
      await this.performRemoval(url, name, true);
    } catch (error) {
      console.error('删除书源失败:', error);
      HdsFeedback.showToast('删除书源失败');
    } finally {
      this.working = false;
    }
  }

  private async performRemoval(url: string, name: string, deleting: boolean): Promise<void> {
    const entry = await SearchSourceRemoval.remove(getContext(this), url, name, deleting);
    if (!entry) {
      HdsFeedback.showToast('书源已锁定，或者已经不在了');
      return;
    }
    if (this.sheetShown) {
      // 面板盖着结果列表：只收起这一行，关上面板后再给撤销。
      this.sheetEntries.push(entry);
      this.getUIContext().animateTo({ duration: 240, curve: Curve.FastOutSlowIn }, () => {
        this.sheetRows = this.sheetRows.filter((row: SearchSourceRow): boolean => row.url !== url);
      });
      SearchResultSources.hide(url);
      if (this.sheetRows.length === 0) this.sheetShown = false;
      return;
    }
    SearchSourceRemoval.dismiss();
    await this.removeResults(url);
    SearchSourceRemoval.offerUndo([entry]);
  }

  /** 去书架给用着这个书源的书自动换源，删除留给用户换完再来。 */
  private switchShelfBooks(url: string): void {
    this.sheetShown = false;
    AppStorage.setOrCreate('shelfBatchSwitchOrigin', url);
    AppStorage.setOrCreate('shelfBatchSwitchRequest', Date.now());
    AppStorage.setOrCreate('homeTabRequestIndex', 0);
    AppStorage.setOrCreate('homeTabRequestNonce', (AppStorage.get<number>('homeTabRequestNonce') || 0) + 1);
    if (!this.insideHome) router.back({ url: 'pages/Index' });
  }

  private async undo(): Promise<void> {
    try {
      await SearchSourceRemoval.undo(getContext(this));
    } catch (error) {
      console.error('撤销书源改动失败:', error);
      HdsFeedback.showToast('撤销失败，请到书源管理里查看');
    }
  }

  private offerSheetUndo(): void {
    const entries = this.sheetEntries;
    this.sheetEntries = [];
    SearchSourceRemoval.offerUndo(entries);
  }

  private sheetOptions(): SheetOptions {
    const options: SheetOptions = {
      height: this.sheetHeight,
      dragBar: true,
      showClose: false,
      onDisappear: () => {
        this.sheetShown = false;
        this.offerSheetUndo();
      }
    };
    return WideWindowSheet.apply(ImmersiveMaterialRuntime.applySheetMaterial(this.immersiveLightLevel, options,
      this.appDarkMode, this.accentColor()), this.layerWidth, this.layerHeight);
  }

  private sheetResultCount(): number {
    return this.sheetRows.reduce((sum: number, row: SearchSourceRow): number => sum + row.count, 0);
  }

  private capsuleWidth(): number {
    return Math.min(SearchSourceActionLayer.CAPSULE_MAX_WIDTH, Math.max(0, this.layerWidth - AppSpacing.XXL * 2));
  }

  // 主题变化时跟着重算颜色。
  private primaryTextColor(): string {
    return ThemeRuntime.primaryTextColor(this.themeRevision >= 0 ? this.appDarkMode : false);
  }

  private subTextColor(): string {
    return ThemeRuntime.subTextColor(this.themeRevision >= 0 ? this.appDarkMode : false);
  }

  private accentColor(): string {
    return ThemeRuntime.accentColor(this.themeRevision >= 0 ? this.appDarkMode : false);
  }

  private dangerColor(): string {
    return ThemeRuntime.dangerColor(this.themeRevision >= 0 ? this.appDarkMode : false);
  }
}
