import { PluginThought, PluginThoughtSheet } from '../../core/plugin/PluginThoughtSheet';
import { PluginSpeechEvent, PluginSpeechSession } from '../../core/plugin/PluginSpeechSession';
import { ThemeRuntime } from '../../theme/ThemeRuntime';
import { HdsFeedback } from '../../utils/HdsFeedback';

/** 列表里的一行：想法，或展开在它下面的评论。 */
class ThoughtRow {
  key: string = '';
  thought: PluginThought = new PluginThought();
  /** 评论所属想法那一行的 key，想法自己为空。 */
  parent: string = '';
}

/** “划线想法”面板：引文、动作、想法列表。数据来自画这条划线的插件，阅读页和文件排版页共用；插件的段评用半屏打开时也是它。 */
@Component
export struct ReaderThoughtSheet {
  sheet: PluginThoughtSheet = new PluginThoughtSheet();
  @Prop dark: boolean = false;
  @Prop excerpt: boolean = false;
  /** 靠右的侧栏没有拖动条，顶部要多留的距离。 */
  @Prop topGap: number = 0;
  /** copy / underline / note / excerpt；listen 在这里处理，段评的 listen 是从这里接着朗读，也交给阅读页。 */
  onAction: (action: string) => void = (_action: string): void => {};
  @State private rows: ThoughtRow[] = [];
  @State private hasMore: boolean = false;
  @State private loadingMore: boolean = false;
  @State private openThoughts: string[] = [];
  @State private loadingReplies: string = '';
  @State private listening: boolean = false;
  private alive: boolean = true;

  aboutToAppear(): void {
    this.rows = this.sheet.thoughts.map((item: PluginThought, index: number): ThoughtRow => this.row(item, `${index}`, ''));
    this.hasMore = this.sheet.hasMore;
    PluginSpeechSession.watch((event: PluginSpeechEvent): void => {
      if (event.state === 'started') return;
      this.listening = false;
      if (event.state === 'failed') HdsFeedback.showToast(event.message || '朗读失败');
    });
  }

  aboutToDisappear(): void {
    this.alive = false;
    PluginSpeechSession.watch(null);
    if (this.listening) PluginSpeechSession.stop(this.sheet.pluginId);
  }

  private row(thought: PluginThought, key: string, parent: string): ThoughtRow {
    const row = new ThoughtRow();
    row.thought = thought;
    row.key = key;
    row.parent = parent;
    return row;
  }

  private async loadMore(): Promise<void> {
    if (this.loadingMore) return;
    this.loadingMore = true;
    try {
      const from = this.sheet.thoughts.length;
      const added = await this.sheet.more();
      if (!this.alive) return;
      this.rows = this.rows.concat(added.map((item: PluginThought, index: number): ThoughtRow =>
        this.row(item, `${from + index}`, '')));
      this.hasMore = this.sheet.hasMore;
    } catch (error) {
      if (this.alive) HdsFeedback.showToast(this.sheet.comment ? '没能加载更多评论，请重试' : '没能加载更多想法，请重试');
      console.warn('加载更多想法失败:', error);
    } finally {
      this.loadingMore = false;
    }
  }

  private async toggleReplies(row: ThoughtRow): Promise<void> {
    if (this.openThoughts.includes(row.key)) {
      this.openThoughts = this.openThoughts.filter((key: string): boolean => key !== row.key);
      this.rows = this.rows.filter((item: ThoughtRow): boolean => item.parent !== row.key);
      return;
    }
    if (this.loadingReplies) return;
    this.loadingReplies = row.key;
    try {
      const replies = await this.sheet.replies(row.thought);
      if (!this.alive) return;
      const at = this.rows.findIndex((item: ThoughtRow): boolean => item.key === row.key);
      if (at < 0) return;
      if (replies.length === 0) {
        HdsFeedback.showToast(`暂时没有${this.replyWord()}`);
        return;
      }
      const added = replies.map((item: PluginThought, index: number): ThoughtRow =>
        this.row(item, `${row.key}-${index}`, row.key));
      this.rows = this.rows.slice(0, at + 1).concat(added, this.rows.slice(at + 1));
      this.openThoughts = this.openThoughts.concat([row.key]);
    } catch (error) {
      if (this.alive) HdsFeedback.showToast(`没能加载${this.replyWord()}，请重试`);
      console.warn('加载想法评论失败:', error);
    } finally {
      this.loadingReplies = '';
    }
  }

  /** 想法下面的是评论，评论下面的是回复。 */
  private replyWord(): string {
    return this.sheet.comment ? '回复' : '评论';
  }

  private listen(): void {
    if (this.listening) {
      PluginSpeechSession.stop(this.sheet.pluginId);
      return;
    }
    PluginSpeechSession.speak(this.sheet.pluginId, { text: this.sheet.quote, lang: '', rate: 1, pitch: 1, voiceId: '' })
      .catch((error: Error): void => {
        this.listening = false;
        console.warn('朗读划线失败:', error);
      });
    // speak 一开始会先让上一条停下，那条的 stopped 已经同步发过了。
    this.listening = true;
  }

  private actionLabel(action: string): string {
    if (action === PluginThoughtSheet.COPY) return '复制';
    if (action === PluginThoughtSheet.UNDERLINE) return '划线';
    if (action === PluginThoughtSheet.NOTE) return '写想法';
    if (action === PluginThoughtSheet.EXCERPT) return this.excerpt ? '已摘录' : '摘录';
    if (this.sheet.comment) return '从这里听';
    return this.listening ? '停止' : '听这句';
  }

  private actionIcon(action: string): Resource {
    if (action === PluginThoughtSheet.COPY) return $r('sys.symbol.rectangle_on_rectangle');
    if (action === PluginThoughtSheet.UNDERLINE) return $r('sys.symbol.gearshape');
    if (action === PluginThoughtSheet.NOTE) return $r('sys.symbol.square_and_pencil');
    if (action === PluginThoughtSheet.EXCERPT) {
      return this.excerpt ? $r('sys.symbol.star_fill') : $r('sys.symbol.star');
    }
    return this.listening ? $r('sys.symbol.stop_circle') : $r('sys.symbol.speaker_wave_2');
  }

  @Builder
  actionButton(action: string) {
    Column({ space: 4 }) {
      SymbolGlyph(this.actionIcon(action)).fontSize(20).fontColor([ThemeRuntime.accentColor(this.dark)])
      Text(this.actionLabel(action)).fontSize(12).fontColor(ThemeRuntime.primaryTextColor(this.dark)).maxLines(1)
    }
    .layoutWeight(1)
    .constraintSize({ minHeight: 52 })
    .justifyContent(FlexAlign.Center)
    .accessibilityGroup(true)
    .accessibilityText(this.actionLabel(action))
    .onClick((): void => {
      if (action === PluginThoughtSheet.LISTEN && !this.sheet.comment) this.listen();
      else this.onAction(action);
    })
  }

  @Builder
  thoughtRow(row: ThoughtRow) {
    Row({ space: 10 }) {
      if (row.thought.avatar) {
        Image(row.thought.avatar)
          .width(row.parent ? 24 : 32)
          .height(row.parent ? 24 : 32)
          .borderRadius(16)
          .objectFit(ImageFit.Cover)
          .accessibilityLevel('no')
      }
      Column({ space: 6 }) {
        Row({ space: 8 }) {
          Text(row.thought.author)
            .fontSize(13)
            .fontColor(ThemeRuntime.subTextColor(this.dark))
            .maxLines(1)
            .textOverflow({ overflow: TextOverflow.Ellipsis })
            .layoutWeight(1)
          if (row.thought.likes >= 0) {
            Text(`${row.thought.likes} 赞`).fontSize(12).fontColor(ThemeRuntime.subTextColor(this.dark))
          }
        }.width('100%')
        if (row.thought.content) {
          Text(row.thought.content)
            .width('100%')
            .fontSize(row.parent ? 14 : 15)
            .lineHeight(row.parent ? 22 : 24)
            .fontColor(ThemeRuntime.primaryTextColor(this.dark))
            .copyOption(CopyOptions.LocalDevice)
        }
        ForEach(row.thought.images, (url: string) => {
          Image(url).width('60%').constraintSize({ maxHeight: 240 }).objectFit(ImageFit.Contain).borderRadius(8)
        }, (url: string, index: number): string => `${index}_${url.length}_${url.substring(0, 80)}`)
        Row({ space: 12 }) {
          if (row.thought.time) {
            Text(row.thought.time).fontSize(12).fontColor(ThemeRuntime.subTextColor(this.dark))
          }
          if (!row.parent && this.sheet.canReply(row.thought)) {
            Text(this.loadingReplies === row.key ? '加载中…' :
              (this.openThoughts.includes(row.key) ? `收起${this.replyWord()}` : `${row.thought.replyCount} 条${this.replyWord()}`))
              .fontSize(12)
              .fontColor(ThemeRuntime.accentColor(this.dark))
              .padding({ top: 6, bottom: 6, right: 12 })
              .onClick((): void => { this.toggleReplies(row); })
          }
        }
      }
      .layoutWeight(1)
      .alignItems(HorizontalAlign.Start)
    }
    .width('100%')
    .alignItems(VerticalAlign.Top)
    .padding({ left: row.parent ? 42 : 0, top: 10, bottom: 6 })
  }

  build() {
    Column({ space: 12 }) {
      Row({ space: 8 }) {
        Text(this.sheet.title)
          .fontSize(20)
          .fontWeight(FontWeight.Medium)
          .fontColor(ThemeRuntime.primaryTextColor(this.dark))
          .maxLines(1)
          .textOverflow({ overflow: TextOverflow.Ellipsis })
          .flexShrink(1)
        Text(this.sheet.subtitle)
          .fontSize(12)
          .fontColor(ThemeRuntime.subTextColor(this.dark))
          .maxLines(1)
          .textOverflow({ overflow: TextOverflow.Ellipsis })
          .layoutWeight(1)
      }.width('100%')

      Text(this.sheet.quote)
        .width('100%')
        .fontSize(15)
        .lineHeight(24)
        .fontColor(ThemeRuntime.subTextColor(this.dark))
        .maxLines(4)
        .textOverflow({ overflow: TextOverflow.Ellipsis })
        .padding({ left: 12 })
        .border({ width: { left: 3 }, color: ThemeRuntime.accentColor(this.dark) })

      if (this.sheet.actions.length > 0) {
        Row() {
          ForEach(this.sheet.actions, (action: string) => {
            this.actionButton(action)
          }, (action: string): string => action)
        }.width('100%')
      }

      if (this.rows.length === 0) {
        Text(this.sheet.comment ? '还没有评论' : '还没有人写想法')
          .fontSize(14)
          .fontColor(ThemeRuntime.subTextColor(this.dark))
          .margin({ top: 24 })
      }
      List() {
        ForEach(this.rows, (row: ThoughtRow) => {
          ListItem() {
            this.thoughtRow(row)
          }
        }, (row: ThoughtRow): string => row.key)
        if (this.hasMore) {
          ListItem() {
            Text(this.loadingMore ? '加载中…' : (this.sheet.comment ? '查看更多评论' : '查看更多想法'))
              .width('100%')
              .height(48)
              .textAlign(TextAlign.Center)
              .fontSize(14)
              .fontColor(ThemeRuntime.accentColor(this.dark))
              .onClick((): void => { this.loadMore(); })
          }
        }
      }
      .width('100%')
      .layoutWeight(1)
      .scrollBar(BarState.Auto)
    }
    .width('100%')
    .height('100%')
    .padding({ left: 20, right: 20, top: 12 + this.topGap, bottom: 16 })
  }
}
