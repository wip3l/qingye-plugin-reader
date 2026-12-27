import {
  PluginBookCard,
  PluginBookCardBlock,
  PluginBookCardButton,
  PluginBookCardContent,
  PluginBookCardItem,
  PluginBookCardPair
} from '../../core/plugin/PluginBookCard';
import { AppFontSize } from '../../theme/AppFontSize';
import { AppSpacing } from '../../theme/AppSpacing';
import { ThemeRuntime } from '../../theme/ThemeRuntime';
import { HdsFeedback } from '../../utils/HdsFeedback';

/** 滚动区里的一行：整块内容，或列表块里的一条。 */
class CardRow {
  key: string = '';
  block: PluginBookCardBlock = new PluginBookCardBlock();
  item: PluginBookCardItem | null = null;
}

/** 书籍详情页的插件信息卡。加载、空、失败、刷新、续取都在这里，插件只给数据。 */
@Component
export struct PluginBookCardSheet {
  card: PluginBookCard | null = null;
  @Prop dark: boolean = false;
  onCopy: (text: string, label: string) => void = (_text: string, _label: string): void => {};
  @State private content: PluginBookCardContent | null = null;
  @State private rows: CardRow[] = [];
  @State private hasMore: boolean = false;
  @State private loading: boolean = false;
  @State private failure: string = '';
  @State private loadingMore: boolean = false;
  @State private runningAction: string = '';
  @State private openTexts: string[] = [];
  private revision: number = 0;
  private alive: boolean = true;

  aboutToAppear(): void {
    if (this.card?.content) this.show();
    else this.load(false);
  }

  aboutToDisappear(): void {
    this.alive = false;
  }

  /** 换上卡片现在的整份内容。 */
  private show(): void {
    const card = this.card;
    if (!card || !card.content) return;
    this.revision++;
    this.openTexts = [];
    const rows: CardRow[] = [];
    card.content.blocks.forEach((block: PluginBookCardBlock, index: number): void => {
      const key = `${this.revision}_${index}`;
      if (block.type !== PluginBookCard.LIST || block.title) rows.push(this.row(key, block, null));
      block.items.forEach((item: PluginBookCardItem, at: number): void => {
        rows.push(this.row(`${key}_${at}`, block, item));
      });
    });
    this.rows = rows;
    this.content = card.content;
    this.hasMore = card.hasMore;
  }

  private row(key: string, block: PluginBookCardBlock, item: PluginBookCardItem | null): CardRow {
    const row = new CardRow();
    row.key = key;
    row.block = block;
    row.item = item;
    return row;
  }

  private async load(refresh: boolean): Promise<void> {
    const card = this.card;
    if (!card || this.loading) return;
    this.loading = true;
    this.failure = '';
    try {
      const toast = await card.load(refresh);
      if (!this.alive) return;
      this.show();
      if (toast) HdsFeedback.showToast(toast);
    } catch (error) {
      if (!this.alive) return;
      const message = error instanceof Error ? error.message : '';
      // 已经有内容时留着，只提示一句。
      if (this.content) HdsFeedback.showToast('刷新失败，请重试');
      else this.failure = message || '加载失败';
      console.warn('加载插件信息卡失败:', message);
    } finally {
      this.loading = false;
    }
  }

  private async loadMore(): Promise<void> {
    const card = this.card;
    if (!card || this.loadingMore || this.loading || this.runningAction) return;
    this.loadingMore = true;
    try {
      const revision = this.revision;
      const added = await card.more();
      if (!this.alive || revision !== this.revision) return;
      const last = this.rows.length > 0 ? this.rows.map((row: CardRow): boolean => row.item !== null).lastIndexOf(true) : -1;
      if (last >= 0) {
        const block = this.rows[last].block;
        const from = this.rows.length;
        const more = added.map((item: PluginBookCardItem, index: number): CardRow =>
          this.row(`${revision}_more_${from + index}`, block, item));
        this.rows = this.rows.slice(0, last + 1).concat(more, this.rows.slice(last + 1));
      }
      this.hasMore = card.hasMore;
    } catch (error) {
      if (this.alive) HdsFeedback.showToast('没能加载更多，请重试');
      console.warn('加载更多信息卡内容失败:', error);
    } finally {
      this.loadingMore = false;
    }
  }

  private async run(button: PluginBookCardButton): Promise<void> {
    const card = this.card;
    if (!card || this.runningAction || this.loading) return;
    this.runningAction = button.id;
    try {
      const before = card.content;
      const toast = await card.act(button.id);
      if (!this.alive) return;
      if (card.content !== before) this.show();
      if (toast) HdsFeedback.showToast(toast);
    } catch (error) {
      if (this.alive) HdsFeedback.showToast(error instanceof Error && error.message ? error.message : '操作失败，请重试');
    } finally {
      this.runningAction = '';
    }
  }

  private toggleText(key: string): void {
    this.openTexts = this.openTexts.includes(key) ? this.openTexts.filter((item: string): boolean => item !== key) :
      this.openTexts.concat([key]);
  }

  /** 短的文字没什么可收的，不出现“展开”。 */
  private foldable(block: PluginBookCardBlock): boolean {
    return block.collapsed && (block.content.length > 120 || block.content.split('\n').length > 5);
  }

  /** 数字块一行最多三个；四个时两两一行。 */
  private metricWidth(count: number): string {
    if (count <= 3) return `${100 / count}%`;
    return count === 4 ? '50%' : '33.3%';
  }

  @Builder
  badge(text: string) {
    Text(text)
      .fontSize(AppFontSize.CAPTION)
      .fontColor(ThemeRuntime.accentColor(this.dark))
      .padding({ left: AppSpacing.SM, right: AppSpacing.SM, top: 2, bottom: 2 })
      .borderRadius(10)
      .backgroundColor(ThemeRuntime.inputColor(this.dark))
      .maxLines(1)
  }

  @Builder
  blockTitle(title: string) {
    if (title) {
      Text(title)
        .width('100%')
        .fontSize(AppFontSize.BODY)
        .fontWeight(FontWeight.Medium)
        .fontColor(ThemeRuntime.primaryTextColor(this.dark))
    }
  }

  @Builder
  metricsBlock(block: PluginBookCardBlock) {
    Flex({ wrap: FlexWrap.Wrap }) {
      ForEach(block.pairs, (pair: PluginBookCardPair) => {
        Column({ space: 2 }) {
          Text(pair.value)
            .fontSize(AppFontSize.TITLE)
            .fontWeight(FontWeight.Medium)
            .fontColor(ThemeRuntime.primaryTextColor(this.dark))
            .maxLines(1)
            .textOverflow({ overflow: TextOverflow.Ellipsis })
          Text(pair.label)
            .fontSize(AppFontSize.CAPTION)
            .fontColor(ThemeRuntime.subTextColor(this.dark))
            .maxLines(1)
        }
        .width(this.metricWidth(block.pairs.length))
        .padding({ top: AppSpacing.SM, bottom: AppSpacing.SM })
        .accessibilityGroup(true)
      }, (pair: PluginBookCardPair, index: number): string => `${index}_${pair.label}`)
    }
    .width('100%')
  }

  @Builder
  fieldsBlock(block: PluginBookCardBlock) {
    Column({ space: AppSpacing.SM }) {
      this.blockTitle(block.title)
      ForEach(block.pairs, (pair: PluginBookCardPair) => {
        Row({ space: AppSpacing.MD }) {
          Text(pair.label)
            .width(72)
            .fontSize(AppFontSize.BODY)
            .fontColor(ThemeRuntime.subTextColor(this.dark))
          Text(pair.value)
            .layoutWeight(1)
            .fontSize(AppFontSize.BODY)
            .fontColor(ThemeRuntime.primaryTextColor(this.dark))
          if (pair.copyable) {
            SymbolGlyph($r('sys.symbol.rectangle_on_rectangle'))
              .fontSize(14)
              .fontColor([ThemeRuntime.subTextColor(this.dark)])
          }
        }
        .width('100%')
        .alignItems(VerticalAlign.Top)
        .accessibilityGroup(true)
        .onClick((): void => {
          if (pair.copyable) this.onCopy(pair.value, pair.label);
        })
      }, (pair: PluginBookCardPair, index: number): string => `${index}_${pair.label}`)
    }
    .width('100%')
  }

  @Builder
  textBlock(row: CardRow) {
    Column({ space: AppSpacing.SM }) {
      this.blockTitle(row.block.title)
      Text(row.block.content)
        .width('100%')
        .fontSize(AppFontSize.BODY)
        .lineHeight(24)
        .fontColor(ThemeRuntime.primaryTextColor(this.dark))
        .maxLines(this.foldable(row.block) && !this.openTexts.includes(row.key) ? 5 : 100000)
        .textOverflow({ overflow: TextOverflow.Ellipsis })
        .copyOption(CopyOptions.LocalDevice)
      if (this.foldable(row.block)) {
        Text(this.openTexts.includes(row.key) ? '收起' : '展开')
          .fontSize(AppFontSize.CAPTION)
          .fontColor(ThemeRuntime.accentColor(this.dark))
          .padding({ top: AppSpacing.XS, bottom: AppSpacing.XS, right: AppSpacing.LG })
          .onClick((): void => this.toggleText(row.key))
      }
    }
    .width('100%')
    .alignItems(HorizontalAlign.Start)
  }

  @Builder
  tagsBlock(block: PluginBookCardBlock) {
    Flex({ wrap: FlexWrap.Wrap }) {
      ForEach(block.tags, (tag: string) => {
        Text(tag)
          .fontSize(AppFontSize.CAPTION)
          .fontColor(ThemeRuntime.primaryTextColor(this.dark))
          .padding({ left: AppSpacing.MD, right: AppSpacing.MD, top: AppSpacing.XS, bottom: AppSpacing.XS })
          .margin({ right: AppSpacing.SM, bottom: AppSpacing.SM })
          .borderRadius(14)
          .backgroundColor(ThemeRuntime.inputColor(this.dark))
      }, (tag: string): string => tag)
    }
    .width('100%')
  }

  @Builder
  listItem(item: PluginBookCardItem) {
    Row({ space: AppSpacing.MD }) {
      if (item.image) {
        Image(item.image)
          .width(44)
          .height(44)
          .borderRadius(8)
          .objectFit(ImageFit.Cover)
          .accessibilityLevel('no')
      }
      Column({ space: AppSpacing.XS }) {
        if (item.title || item.badge) {
          Row({ space: AppSpacing.SM }) {
            Text(item.title)
              .layoutWeight(1)
              .fontSize(AppFontSize.BODY)
              .fontWeight(FontWeight.Medium)
              .fontColor(ThemeRuntime.primaryTextColor(this.dark))
              .maxLines(2)
              .textOverflow({ overflow: TextOverflow.Ellipsis })
            if (item.badge) {
              this.badge(item.badge)
            }
          }
          .width('100%')
        }
        if (item.subtitle) {
          Text(item.subtitle).fontSize(AppFontSize.CAPTION).fontColor(ThemeRuntime.subTextColor(this.dark))
        }
        if (item.content) {
          Text(item.content)
            .width('100%')
            .fontSize(AppFontSize.BODY)
            .lineHeight(22)
            .fontColor(ThemeRuntime.primaryTextColor(this.dark))
            .copyOption(CopyOptions.LocalDevice)
        }
        if (item.meta) {
          Text(item.meta).fontSize(AppFontSize.CAPTION).fontColor(ThemeRuntime.subTextColor(this.dark))
        }
      }
      .layoutWeight(1)
      .alignItems(HorizontalAlign.Start)
    }
    .width('100%')
    .alignItems(VerticalAlign.Top)
  }

  @Builder
  cardRow(row: CardRow) {
    Column() {
      if (row.item !== null) {
        this.listItem(row.item)
      } else if (row.block.type === PluginBookCard.METRICS) {
        this.metricsBlock(row.block)
      } else if (row.block.type === PluginBookCard.FIELDS) {
        this.fieldsBlock(row.block)
      } else if (row.block.type === PluginBookCard.TEXT) {
        this.textBlock(row)
      } else if (row.block.type === PluginBookCard.TAGS) {
        this.tagsBlock(row.block)
      } else {
        this.blockTitle(row.block.title)
      }
    }
    .width('100%')
    .padding({ top: AppSpacing.SM, bottom: AppSpacing.SM })
  }

  @Builder
  header() {
    Row({ space: AppSpacing.MD }) {
      if (this.content?.image) {
        Image(this.content.image)
          .width(44)
          .height(44)
          .borderRadius(8)
          .objectFit(ImageFit.Cover)
          .accessibilityLevel('no')
      }
      Column({ space: 2 }) {
        Text(this.content?.title || this.card?.label || '')
          .fontSize(20)
          .fontWeight(FontWeight.Medium)
          .fontColor(ThemeRuntime.primaryTextColor(this.dark))
          .maxLines(1)
          .textOverflow({ overflow: TextOverflow.Ellipsis })
        // 没给副标题时写插件名，读者知道内容是谁给的。
        Text(this.content?.subtitle || `来自 ${this.card?.pluginName || '插件'}`)
          .fontSize(AppFontSize.CAPTION)
          .fontColor(ThemeRuntime.subTextColor(this.dark))
          .maxLines(1)
          .textOverflow({ overflow: TextOverflow.Ellipsis })
      }
      .layoutWeight(1)
      .alignItems(HorizontalAlign.Start)

      if (this.content?.badge) {
        this.badge(this.content.badge)
      }
      if (this.content !== null) {
        Stack() {
          if (this.loading) {
            LoadingProgress().width(20).height(20).color(ThemeRuntime.accentColor(this.dark))
          } else {
            SymbolGlyph($r('sys.symbol.arrow_clockwise'))
              .fontSize(20)
              .fontColor([ThemeRuntime.primaryTextColor(this.dark)])
          }
        }
        .width(44)
        .height(44)
        .accessibilityText('刷新')
        .onClick((): void => { this.load(true); })
      }
    }
    .width('100%')
    .constraintSize({ minHeight: 44 })
  }

  @Builder
  placeholder() {
    Column({ space: AppSpacing.LG }) {
      if (this.failure) {
        Text(this.failure)
          .fontSize(AppFontSize.BODY)
          .fontColor(ThemeRuntime.subTextColor(this.dark))
          .textAlign(TextAlign.Center)
        Button('重试')
          .fontColor(ThemeRuntime.onAccentColor(ThemeRuntime.accentColor(this.dark)))
          .backgroundColor(ThemeRuntime.accentColor(this.dark))
          .onClick((): void => { this.load(false); })
      } else if (this.content === null) {
        LoadingProgress().width(36).height(36).color(ThemeRuntime.accentColor(this.dark))
      } else {
        Text(this.content.message || '没有找到这本书的内容')
          .fontSize(AppFontSize.BODY)
          .fontColor(ThemeRuntime.subTextColor(this.dark))
          .textAlign(TextAlign.Center)
      }
    }
    .width('100%')
    .layoutWeight(1)
    .justifyContent(FlexAlign.Center)
  }

  build() {
    Column({ space: AppSpacing.MD }) {
      this.header()

      if (this.rows.length === 0) {
        this.placeholder()
      } else {
        List() {
          ForEach(this.rows, (row: CardRow) => {
            ListItem() {
              this.cardRow(row)
            }
          }, (row: CardRow): string => row.key)
          if (this.hasMore) {
            ListItem() {
              Text(this.loadingMore ? '加载中…' : '查看更多')
                .width('100%')
                .height(48)
                .textAlign(TextAlign.Center)
                .fontSize(AppFontSize.BODY)
                .fontColor(ThemeRuntime.accentColor(this.dark))
                .onClick((): void => { this.loadMore(); })
            }
          }
        }
        .width('100%')
        .layoutWeight(1)
        .scrollBar(BarState.Auto)
      }

      if (this.content !== null && this.content.buttons.length > 0) {
        Row({ space: AppSpacing.SM }) {
          ForEach(this.content.buttons, (button: PluginBookCardButton) => {
            Button(this.runningAction === button.id ? '请稍候…' : button.label)
              .layoutWeight(1)
              .height(40)
              .labelStyle({ maxLines: 1, overflow: TextOverflow.Ellipsis, font: { size: AppFontSize.BODY } })
              .enabled(!this.runningAction && !this.loading)
              .fontColor(button.primary ? ThemeRuntime.onAccentColor(ThemeRuntime.accentColor(this.dark)) :
                ThemeRuntime.primaryTextColor(this.dark))
              .backgroundColor(button.primary ? ThemeRuntime.accentColor(this.dark) : ThemeRuntime.inputColor(this.dark))
              .onClick((): void => { this.run(button); })
          }, (button: PluginBookCardButton): string => `${this.revision}_${button.id}`)
        }
        .width('100%')
      }
    }
    .width('100%')
    .height('100%')
    .padding({ left: 20, right: 20, top: AppSpacing.MD, bottom: AppSpacing.LG })
  }
}
