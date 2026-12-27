import { AppFontSize } from '../../theme/AppFontSize';
import { AppSpacing } from '../../theme/AppSpacing';
import { ThemeRuntime } from '../../theme/ThemeRuntime';
import { ListDissolve } from '../../utils/ListDissolve';
import { DeleteParticleBurst, DeleteParticleLayer } from '../common/DeleteParticles';

/** 手柄负责排序，卡片其余部分仍可正常滚动、编辑和删除；selecting 时手柄换成勾选圈，点整行勾选。 */
@Component
export struct SourceGroupSortList {
  @StorageLink('appDarkMode') appDarkMode: boolean = false;
  @StorageLink('themeRevision') themeRevision: number = 0;
  @Prop @Watch('syncGroups') groups: string[] = [];
  /** 各分组的书源数。被拿掉的分组不在里面，消散期间沿用它最后一次的数字（见 shownCounts）。 */
  @Prop @Watch('syncCounts') counts: Record<string, number> = {};
  @Prop selecting: boolean = false;
  @Prop selectedGroups: string[] = [];
  @Prop maxListHeight: number = 360;
  onToggle: (group: string) => void = () => {};
  onRename: (group: string) => void = () => {};
  onDelete: (group: string) => void = () => {};
  onReorder: (groups: string[]) => Promise<boolean> = async () => false;
  @State orderedGroups: string[] = [];
  @State shownCounts: Record<string, number> = {};
  @State draggingGroup: string = '';
  @State dragTranslation: number = 0;
  @State savingOrder: boolean = false;
  /** 正在消散的分组名，见 ListDissolve。 */
  @State dissolvingGroups: string[] = [];
  @State deleteParticleBursts: DeleteParticleBurst[] = [];
  /** 列表可见高度；粒子层按它定高，免得 100% 高的粒子层把按内容定高的弹窗撑满屏。 */
  @State listHeight: number = 0;
  private dissolveInFlight: boolean = false;
  private scroller: Scroller = new Scroller();
  private dragStartIndex: number = -1;
  private dragStartScroll: number = 0;
  private dragOffset: number = 0;
  private pointerY: number = 0;
  private viewportTop: number = 0;
  private viewportHeight: number = 0;
  private scrollTimer: number = -1;

  aboutToAppear(): void {
    this.syncCounts();
    this.syncGroups();
  }

  syncCounts(): void {
    const next: Record<string, number> = {};
    Object.keys(this.shownCounts).forEach((group: string): void => { next[group] = this.shownCounts[group]; });
    Object.keys(this.counts).forEach((group: string): void => { next[group] = this.counts[group]; });
    this.shownCounts = next;
  }

  aboutToDisappear(): void {
    this.cancelDrag();
  }

  syncGroups(): void {
    if (this.draggingGroup) return;
    // 只少了几项（删除分组、清除空分组）时，被删的行先消散再补位；改名、新增、排序直接换成新列表。
    const removed = this.orderedGroups.filter((group: string): boolean => this.groups.indexOf(group) < 0);
    if (removed.length === 0 || this.groups.length !== this.orderedGroups.length - removed.length) {
      this.orderedGroups = this.groups.slice();
      return;
    }
    if (!this.dissolveInFlight) this.dissolveRemoved(removed);
  }

  private async dissolveRemoved(removed: string[]): Promise<void> {
    this.dissolveInFlight = true;
    const ui = this.getUIContext();
    // 删除是从确认框里点的，随后还有一个进度框，等它们退场再开始。
    await ListDissolve.fadeOut(ui, removed, (group: string) => {
      // 等退场期间点了撤销，分组又回来了，不再散掉它。
      if (this.groups.indexOf(group) < 0) this.dissolvingGroups = [...this.dissolvingGroups, group];
    }, ListDissolve.particles('source_group_sort_root', [ThemeRuntime.accentColor(this.appDarkMode),
      ThemeRuntime.primaryTextColor(this.appDarkMode), ThemeRuntime.subTextColor(this.appDarkMode)],
      (group: string): string => this.rowElementId(group), (): DeleteParticleBurst[] => this.deleteParticleBursts,
      (bursts: DeleteParticleBurst[]): void => { this.deleteParticleBursts = bursts; }),
      ListDissolve.AFTER_DIALOG_MS + ListDissolve.CLOSE_MS);
    this.dissolveInFlight = false;
    ListDissolve.commit(ui, () => {
      // 消散期间列表可能又变过，补位时以最新的为准。
      if (!this.draggingGroup) this.orderedGroups = this.groups.slice();
    }, () => {
      this.dissolvingGroups = ListDissolve.without(this.dissolvingGroups, removed);
    });
  }

  private isDissolving(group: string): boolean {
    return this.dissolvingGroups.length > 0 && this.dissolvingGroups.indexOf(group) >= 0;
  }

  private isSelected(group: string): boolean {
    return this.selecting && this.selectedGroups.indexOf(group) >= 0;
  }

  private rowElementId(group: string): string {
    return `source_group_row_${group}`;
  }

  beginDrag(group: string, event: GestureEvent): void {
    if (this.savingOrder) return;
    this.draggingGroup = group;
    this.dragStartIndex = this.orderedGroups.indexOf(group);
    this.dragStartScroll = this.scroller.currentOffset().yOffset;
    this.updateDrag(event);
    this.scrollTimer = setInterval(() => this.autoScroll(), 30);
  }

  updateDrag(event: GestureEvent): void {
    if (!this.draggingGroup) return;
    this.dragOffset = event.offsetY;
    const finger = event.fingerList[0];
    if (finger) this.pointerY = finger.globalY;
    this.moveDraggedGroup();
  }

  moveDraggedGroup(): void {
    const rowStride = 56 + AppSpacing.SM;
    const distance = this.dragOffset + this.scroller.currentOffset().yOffset - this.dragStartScroll;
    const target = Math.max(0, Math.min(this.orderedGroups.length - 1,
      this.dragStartIndex + Math.round(distance / rowStride)));
    const current = this.orderedGroups.indexOf(this.draggingGroup);
    if (current < 0) return;
    if (target !== current) {
      const next = this.orderedGroups.slice();
      next.splice(current, 1);
      next.splice(target, 0, this.draggingGroup);
      this.orderedGroups = next;
    }
    // 用剩余位移保持卡片跟手，不让换位后的布局再次叠加完整手势位移。
    this.dragTranslation = Math.max(-rowStride, Math.min(rowStride,
      distance - (target - this.dragStartIndex) * rowStride));
  }

  autoScroll(): void {
    if (!this.draggingGroup || this.viewportHeight <= 0) return;
    const localY = this.pointerY - this.viewportTop;
    const step = localY < 32 ? -8 : (localY > this.viewportHeight - 32 ? 8 : 0);
    if (step === 0) return;
    this.scroller.scrollBy(0, step);
    this.moveDraggedGroup();
  }

  stopAutoScroll(): void {
    if (this.scrollTimer >= 0) clearInterval(this.scrollTimer);
    this.scrollTimer = -1;
  }

  cancelDrag(): void {
    this.stopAutoScroll();
    this.draggingGroup = '';
    this.dragTranslation = 0;
    this.orderedGroups = this.groups.slice();
  }

  async finishDrag(): Promise<void> {
    if (!this.draggingGroup) return;
    this.stopAutoScroll();
    this.draggingGroup = '';
    this.dragTranslation = 0;
    if (this.orderedGroups.join('\n') === this.groups.join('\n')) return;
    this.savingOrder = true;
    try {
      if (!await this.onReorder(this.orderedGroups.slice())) this.cancelDrag();
    } finally {
      this.savingOrder = false;
    }
  }

  build() {
    // 分组列表在弹窗里，粒子层跟着放在组件内，页面根上的那层会被弹窗盖住。
    Stack({ alignContent: Alignment.TopStart }) {
    Scroll(this.scroller) {
      Column({ space: AppSpacing.SM }) {
        ForEach(this.orderedGroups, (group: string) => {
          Row() {
            if (this.selecting) {
              Stack({ alignContent: Alignment.Center }) {
                SymbolGlyph(this.isSelected(group) ? $r('sys.symbol.checkmark_circle_fill') : $r('sys.symbol.circle'))
                  .fontSize(22)
                  .fontColor([this.isSelected(group) ? ThemeRuntime.accentColor(this.appDarkMode) :
                    ThemeRuntime.subTextColor(this.appDarkMode)])
              }
              .width(40)
              .height(56)
            } else {
              Stack({ alignContent: Alignment.Center }) {
                Text('☰')
                  .fontSize(AppFontSize.SUBTITLE)
                  .fontColor(ThemeRuntime.subTextColor(this.appDarkMode))
              }
              .width(40)
              .height(56)
              .enabled(!this.savingOrder)
              .accessibilityText(`上下拖动排序：${group}`)
              .gesture(
                PanGesture({ direction: PanDirection.Vertical, distance: 2 })
                  .onActionStart((event: GestureEvent) => this.beginDrag(group, event))
                  .onActionUpdate((event: GestureEvent) => this.updateDrag(event))
                  .onActionEnd(() => this.finishDrag())
                  .onActionCancel(() => this.cancelDrag())
              )
            }
            Column() {
              Text(group)
                .fontSize(AppFontSize.BODY_LARGE)
                .fontColor(ThemeRuntime.primaryTextColor(this.appDarkMode))
                .maxLines(1)
                .textOverflow({ overflow: TextOverflow.Ellipsis })
              Text(`${this.shownCounts[group] || 0} 个书源`)
                .fontSize(AppFontSize.CAPTION)
                .fontColor(ThemeRuntime.subTextColor(this.appDarkMode))
                .margin({ top: AppSpacing.XXS })
            }
            .layoutWeight(1)
            .margin({ left: AppSpacing.XS })
            .alignItems(HorizontalAlign.Start)
            if (!this.selecting) {
              Text('编辑')
                .fontSize(AppFontSize.BODY)
                .fontColor(ThemeRuntime.accentColor(this.appDarkMode))
                .height(36)
                .padding({ left: AppSpacing.MD, right: AppSpacing.MD })
                .textAlign(TextAlign.Center)
                .enabled(!this.draggingGroup && !this.savingOrder)
                .onClick(() => this.onRename(group))
              Text('删除')
                .fontSize(AppFontSize.BODY)
                .fontColor(ThemeRuntime.dangerColor(this.appDarkMode))
                .height(36)
                .padding({ left: AppSpacing.MD, right: AppSpacing.XS })
                .textAlign(TextAlign.Center)
                .enabled(!this.draggingGroup && !this.savingOrder)
                .onClick(() => this.onDelete(group))
            }
          }
          .width('100%')
          .height(56)
          .padding({ left: AppSpacing.XS, right: AppSpacing.MD })
          .borderRadius(ThemeRuntime.mediumRadius())
          .backgroundColor(this.isSelected(group) ?
            ThemeRuntime.selectedMenuRowColor(this.appDarkMode, this.appDarkMode ? '33' : '1F') :
            ThemeRuntime.inputColor(this.appDarkMode))
          .border({ width: this.draggingGroup === group ? 1 : 0,
            color: ThemeRuntime.accentColor(this.appDarkMode) })
          .translate({ y: this.draggingGroup === group ? this.dragTranslation : 0 })
          .zIndex(this.draggingGroup === group ? 1 : 0)
          .opacity(ListDissolve.opacity(this.isDissolving(group)))
          .scale(ListDissolve.scale(this.isDissolving(group)))
          .blur(ListDissolve.blur(this.isDissolving(group)))
          .hitTestBehavior(this.isDissolving(group) ? HitTestMode.None : HitTestMode.Default)
          .id(this.rowElementId(group))
          .accessibilityGroup(this.selecting)
          .accessibilitySelected(this.isSelected(group))
          .onClick(() => {
            if (this.selecting) this.onToggle(group);
          })
        }, (group: string): string => group)
      }
      .width('100%')
    }
    .width('100%')
    .constraintSize({ maxHeight: this.maxListHeight })
    .scrollBar(BarState.Auto)
    .enableScrollInteraction(!this.draggingGroup)
    .edgeEffect(EdgeEffect.None)
    .onAreaChange((_oldArea: Area, area: Area) => {
      this.viewportTop = Number(area.globalPosition.y);
      this.viewportHeight = Number(area.height);
      if (this.listHeight !== this.viewportHeight) this.listHeight = this.viewportHeight;
    })

    if (this.deleteParticleBursts.length > 0) {
      Stack() {
        DeleteParticleLayer({ bursts: this.deleteParticleBursts })
      }
      .width('100%')
      .height(this.listHeight)
      .hitTestBehavior(HitTestMode.None)
    }
    }
    .id('source_group_sort_root')
    .width('100%')
  }
}
