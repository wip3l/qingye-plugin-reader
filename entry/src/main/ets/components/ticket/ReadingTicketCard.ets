import { PathShape } from '@kit.ArkUI';
import { ReaderComicSuperResolution, ReaderComicSuperResolutionAccess } from '@legado/aiengine';
import { isPluginTicketStyleId } from '@legado/pluginengine';
import { BookCover } from '../book/BookCover';
import { BookMarkStatus } from '../../model/book/BookMark';
import { ReadingTicket, ReadingTicketRules, TicketAccentRules, TicketShapeRules,
  TicketShapeSpec } from '../../core/ticket/ReadingTicket';
import { ReadingTicketBack } from '../../core/ticket/ReadingTicketLoader';
import { PluginTicketStyleBridge, ResolvedPluginTicketStyle } from '../../core/plugin/PluginTicketStyleBridge';
import { TicketAlbumStore } from '../../utils/TicketAlbumStore';
import { PluginTicketTemplateView } from './PluginTicketRenderer';

/** 票面固定用纸张色，不跟主题和深浅色走；数值都按 300vp 宽设计，再按 cardWidth 等比缩放。 */
const DESIGN_WIDTH: number = 300;
/** 票面上的英文和数字用打包的衬线字体（rawfile/fonts，见第三方许可清单），中文仍走系统字体。 */
const TICKET_SERIF: string = 'QingyeTicketSerif';
const PAPER: string = '#F7F1E3';
const PAPER_INK: string = '#2B2620';
const NIGHT: string = '#121212';
const NIGHT_INK: string = '#F4EFE6';
const NIGHT_SUB: string = '#A59E92';
const MOVIE_LABEL: string = '#8A8170';
const BACK_PAPER: string = '#FBF8F1';
const BACK_TEXT: string = '#2A2F38';
const STAMP_READ: string = '#B3352E';
const STAMP_READING: string = '#2E5F9A';
const STAMP_DROPPED: string = '#7D7D7D';
const COVER_PLACEHOLDER: string = '#8C7B65';
const HEAT_COLORS: string[] = ['#ECE5D6', '#E3C99A', '#D4A865', '#BB8236', '#8F5A1C'];
/** 影票撕口以下那一段的固定高度（设计单位），撕口缺口按“总高 − 这段”定位。 */
const PAPER_BOTTOM: number = 270;
/** 暗场票：海报高度和下半段高度都固定。 */
const NIGHT_POSTER: number = 392;
const NIGHT_BOTTOM: number = 248;

let ticketFontRegistered: boolean = false;

/** 各样式大约的高宽比，用来在有限的高度里给票定宽（出票动画）。 */
export function ticketAspect(style: string): number {
  if (isPluginTicketStyleId(style)) {
    const custom = PluginTicketStyleBridge.aspectOf(style);
    if (custom !== null) return custom;
  }
  if (style === TicketAlbumStore.STYLE_NIGHT) return 2.14;
  return 2.75;
}

function stampColor(status: number): string {
  if (status === BookMarkStatus.READ) return STAMP_READ;
  if (status === BookMarkStatus.READING) return STAMP_READING;
  return STAMP_DROPPED;
}

/** '#RRGGBB' 加透明度，alpha 两位十六进制。 */
function withAlpha(color: string, alpha: string): string {
  return /^#[0-9a-fA-F]{6}$/.test(color) ? `#${alpha}${color.substring(1)}` : color;
}

/**
 * 各样式的裁切形状（vp）：内置影票、暗场两侧撕口缺口加底边齿孔；社区票样插件按模板 shape 裁切。
 * 背面用同一个形状，翻过来轮廓不变。height 为 0（还没量到）时返回 null。
 */
export function ticketShapeSpec(style: string, width: number, height: number): TicketShapeSpec | null {
  if (!(width > 0) || !(height > 0)) return null;
  if (isPluginTicketStyleId(style)) {
    const pluginSpec = PluginTicketStyleBridge.shapeSpecOf(style, width, height);
    if (pluginSpec) return pluginSpec;
  }
  const k = width / DESIGN_WIDTH;
  const spec = new TicketShapeSpec();
  spec.width = width;
  spec.height = height;
  spec.corner = 3 * k;
  spec.notchY = style === TicketAlbumStore.STYLE_NIGHT ? (NIGHT_POSTER + 15) * k : height - PAPER_BOTTOM * k;
  spec.notchR = 11 * k;
  spec.scallopR = 8 * k;
  spec.scallopStep = 22 * k;
  spec.bottomScallops = true;
  return spec;
}

/** 把 vp 形状换成 px 路径；还没量到高度时返回一块足够大的矩形（等于不裁）。 */
export function ticketClipShape(spec: TicketShapeSpec | null, width: number, pxPerVp: number): PathShape {
  if (!spec) {
    const w = Math.round(width * pxPerVp);
    return new PathShape({ commands: `M0 0 L${w} 0 L${w} 100000 L0 100000 Z` });
  }
  const px = new TicketShapeSpec();
  px.width = spec.width * pxPerVp;
  px.height = spec.height * pxPerVp;
  px.corner = spec.corner * pxPerVp;
  px.notchY = spec.notchY >= 0 ? spec.notchY * pxPerVp : -1;
  px.notchR = spec.notchR * pxPerVp;
  px.scallopR = spec.scallopR * pxPerVp;
  px.scallopStep = spec.scallopStep * pxPerVp;
  px.topScallops = spec.topScallops;
  px.bottomScallops = spec.bottomScallops;
  return new PathShape({ commands: TicketShapeRules.path(px) });
}

/**
 * 一张票的正面。影票照纸质电影票排：圆角海报、封面色书名、三行小字、撕口、英文字段格、大号编号和一句短评；
 * 暗场票是满版海报接黑色票根；藏书卡、借书卡、车票保留原来的版式，加纸纹、齿边和封面色。
 * 外形用 clipShape 裁出缺口和齿孔，阴影是下面一层同形状的模糊色块。
 */
@Component
export struct ReadingTicketCard {
  @Prop ticket: ReadingTicket = new ReadingTicket();
  @Prop ticketStyle: string = TicketAlbumStore.STYLE_PAPER;
  @Prop cardWidth: number = DESIGN_WIDTH;
  /** 借书卡顶部打孔露出的底色，取票所在的背景。 */
  @Prop notchColor: ResourceColor = '#F5F5F5';
  /** 缩略图用小一点的封面解码尺寸。 */
  @Prop thumbnail: boolean = false;
  @State measuredHeight: number = 0;
  /** 封面超分开关（票根页右上角），所有票共用；AI 超分插件启用且会员可用时自动超分。 */
  @StorageProp('ticketCoverSuperResolution') @Watch('onCoverSrSwitch') coverSrEnabled: boolean = true;
  @StorageProp('aiSuperResManagerEnabled') @Watch('onCoverSrSwitch') aiSuperResManagerEnabled: boolean = false;
  /** 用书籍原始封面（书源给的封面地址），不走书架的自定义封面、主题封面等规则。 */
  @StorageProp('ticketOriginalCover') originalCover: boolean = false;
  /** 封面的超分结果（file://），没有时显示原图。 */
  @State srCover: string = '';
  private readyCover: string = '';
  private srSerial: number = 0;
  private alive: boolean = false;

  aboutToAppear(): void {
    this.alive = true;
    if (ticketFontRegistered) return;
    ticketFontRegistered = true;
    try {
      this.getUIContext().getFont().registerFont({
        familyName: TICKET_SERIF,
        familySrc: $rawfile('fonts/TicketSerif-Black.ttf')
      });
    } catch (error) {
      console.warn('注册票面字体失败:', JSON.stringify(error));
    }
  }

  aboutToDisappear(): void {
    this.alive = false;
    this.srSerial++;
  }

  /** 封面在票上的显示宽度（vp），用来定解码尺寸和超分输出宽度。 */
  private coverDisplayWidth(): number {
    if (isPluginTicketStyleId(this.ticketStyle)) {
      const customW = PluginTicketStyleBridge.coverWidthOf(this.ticketStyle);
      if (customW !== null) return this.u(customW);
    }
    if (this.ticketStyle === TicketAlbumStore.STYLE_NIGHT) return this.cardWidth;
    return this.u(268);
  }

  private coverDecodeWidth(): number {
    return Math.max(120, Math.min(1080, Math.round(this.getUIContext().vp2px(this.coverDisplayWidth()))));
  }

  /** BookCover 报来实际显示的封面（可能是缓存文件或书架上的自定义封面），拿它去超分。 */
  private onCoverReady(url: ResourceStr): void {
    const next = typeof url === 'string' ? url : '';
    if (next === this.readyCover) return;
    this.readyCover = next;
    this.srSerial++;
    this.srCover = '';
    this.runCoverSr();
  }

  onCoverSrSwitch(): void {
    if (this.aiSuperResManagerEnabled && this.coverSrEnabled) {
      this.runCoverSr();
    } else {
      this.srSerial++;
      this.srCover = '';
    }
  }

  private runCoverSr(): void {
    if (!this.alive || !this.aiSuperResManagerEnabled || !this.coverSrEnabled || !this.readyCover || this.srCover) return;
    if (ReaderComicSuperResolution.access() !== ReaderComicSuperResolutionAccess.READY) return;
    const token = ++this.srSerial;
    const source = this.readyCover;
    const active = (): boolean => this.alive && token === this.srSerial && this.aiSuperResManagerEnabled && this.coverSrEnabled;
    ReaderComicSuperResolution.enhance(source, this.coverDecodeWidth(), active, active)
      .then((uri: string): void => {
        if (uri && active()) this.srCover = uri;
      })
      .catch((error: Error): void => {
        console.warn('票面封面超分失败:', error.message);
      });
  }

  private u(value: number): number {
    return value * this.cardWidth / DESIGN_WIDTH;
  }

  private accent(): string {
    return this.ticket.accent || TicketAccentRules.FALLBACK;
  }

  private ticketOutline(): PathShape {
    return ticketClipShape(ticketShapeSpec(this.ticketStyle, this.cardWidth, this.measuredHeight), this.cardWidth,
      this.getUIContext().vp2px(1));
  }

  private resolvedPluginStyle(): ResolvedPluginTicketStyle | null {
    return isPluginTicketStyleId(this.ticketStyle)
      ? PluginTicketStyleBridge.getResolvedStyle(this.ticketStyle)
      : null;
  }

  private ticketRenderSig(): string {
    return `${this.ticketStyle}|${this.ticket.workKey}|${this.ticket.status}|${this.ticket.number}|` +
      `${this.ticket.rating}|${this.ticket.totalMs}|${this.ticket.coverUrl}|${this.ticket.accent}|` +
      `${this.ticket.review.length}|${this.ticket.quote.length}`;
  }

  build() {
    Stack({ alignContent: Alignment.TopStart }) {
      if (this.measuredHeight > 0) {
        Column()
          .width(this.cardWidth)
          .height(this.measuredHeight)
          .backgroundColor('#3A281E0F')
          .clipShape(this.ticketOutline())
          .blur(this.u(9))
          .offset({ y: this.u(6) })
          .hitTestBehavior(HitTestMode.None)
      }
      Column() {
        if (this.resolvedPluginStyle() !== null) {
          PluginTicketTemplateView({
            ticket: this.ticket,
            back: null,
            style: this.resolvedPluginStyle() as ResolvedPluginTicketStyle,
            doc: (this.resolvedPluginStyle() as ResolvedPluginTicketStyle).frontDoc,
            cardWidth: this.cardWidth,
            fixedHeight: 0,
            renderSig: this.ticketRenderSig(),
            notchColor: typeof this.notchColor === 'string' ? this.notchColor : '#F5F5F5',
            srCover: this.srCover,
            originalCover: this.originalCover,
            coverDecodeWidth: this.coverDecodeWidth(),
            onReadyCover: (url: ResourceStr): void => {
              this.onCoverReady(url);
            }
          })
        } else if (this.ticketStyle === TicketAlbumStore.STYLE_NIGHT) {
          this.nightTicket()
        } else {
          this.paperTicket()
        }
      }
      .width(this.cardWidth)
      .clipShape(this.ticketOutline())
      .onSizeChange((_oldValue: SizeOptions, newValue: SizeOptions) => {
        const height = Number(newValue.height) || 0;
        if (Math.abs(height - this.measuredHeight) > 0.5) this.measuredHeight = height;
      })
    }
  }

  @Builder
  cover(width: Length, height: Length, radius: number) {
    BookCover({
      bookUrl: this.ticket.bookUrl,
      origin: this.ticket.origin,
      coverUrl: this.ticket.coverUrl,
      name: this.ticket.bookName,
      author: this.ticket.author,
      useBookshelfCover: !this.originalCover,
      placeholderColor: COVER_PLACEHOLDER,
      cornerRadius: radius,
      decodeWidth: this.coverDecodeWidth(),
      decodeHeight: Math.round(this.coverDecodeWidth() * 4 / 3),
      enhancedCover: this.srCover,
      onReadyCover: (url: ResourceStr): void => {
        this.onCoverReady(url);
      }
    })
      .width(width)
      .height(height)
  }

  // ---------- 影票 ----------

  // 纸纹直接画在票自己的背景上。不要用 100% 高的子组件铺底：外层没有定高，放进列表会被撑到可视区那么高。
  @Builder
  paperTicket() {
    Stack({ alignContent: Alignment.TopStart }) {
      Column() {
        Column() {
          this.cover('100%', '100%', this.u(10))
        }
        .width('100%')
        .height(this.u(340))
        .borderRadius(this.u(10))
        .clip(true)

        Text(this.ticket.bookName)
          .fontSize(this.u(27))
          .fontWeight(FontWeight.Bolder)
          .lineHeight(this.u(33))
          .letterSpacing(this.u(0.5))
          .fontColor(this.accent())
          .maxLines(2)
          .textOverflow({ overflow: TextOverflow.Ellipsis })
          .width('100%')
          .margin({ top: this.u(14) })
        Column() {
          this.paperMeta(this.ticket.author || '佚名')
          this.paperMeta(ReadingTicketRules.tagLine(this.ticket))
          this.paperMeta(ReadingTicketRules.yearLine(this.ticket))
        }
        .width('100%')
        .alignItems(HorizontalAlign.Start)
        .margin({ top: this.u(6), bottom: this.u(18) })

        // 撕口以下固定高度，两侧缺口按这段的高度定位。
        Column() {
          Row()
            .width('100%')
            .height(0)
            .border({ width: { top: this.u(2) }, color: withAlpha(PAPER_INK, 'B3'), style: BorderStyle.Dashed })
          Row() {
            this.paperField('START', ReadingTicketRules.fullDate(this.ticket.startDayKey, '—'), 1.15)
            this.paperField('END', ReadingTicketRules.fullDate(this.ticket.endDayKey,
              this.ticket.status === BookMarkStatus.READING ? '未完待续' : '—'), 1.15)
            this.paperField('TIME', this.ticket.totalMs > 0 ?
              ReadingTicketRules.durationValue(this.ticket.totalMs).join(' ') : '—', 0.8)
          }
          .width('100%')
          .margin({ top: this.u(22) })
          Row() {
            this.paperField('RATE', ReadingTicketRules.ratingText(this.ticket.rating), 1.15)
            this.paperField('DAYS', this.ticket.activeDays > 0 ? `${this.ticket.activeDays} 天` : '—', 1.15)
            this.paperField('FEE', '无价', 0.8)
          }
          .width('100%')
          .margin({ top: this.u(12) })
          Row()
            .width('100%')
            .height(0)
            .border({ width: { top: Math.max(0.5, this.u(1)) }, color: withAlpha(PAPER_INK, '73'), style: BorderStyle.Dashed })
            .margin({ top: this.u(14), bottom: this.u(10) })
          Row() {
            if (this.ticket.number > 0) {
              Row() {
                Text('No.')
                  .fontFamily(TICKET_SERIF)
                  .fontSize(this.u(22))
                  .fontColor(this.accent())
                  .margin({ bottom: this.u(5) })
                Text(`${this.ticket.number}`)
                  .fontFamily(TICKET_SERIF)
                  .fontSize(this.u(52))
                  .lineHeight(this.u(52))
                  .fontColor(this.accent())
              }
              .alignItems(VerticalAlign.Bottom)
            } else {
              Text(this.ticket.status === BookMarkStatus.READING ? 'NOW READING' : 'INTERMISSION')
                .fontFamily(TICKET_SERIF)
                .fontSize(this.u(24))
                .letterSpacing(this.u(1))
                .fontColor(this.accent())
            }
            Blank()
            this.circleStamp(this.u(60), this.u(14))
          }
          .width('100%')
          .height(this.u(56))
          .alignItems(VerticalAlign.Bottom)
          Text(this.ticket.review.trim() || ReadingTicketRules.summaryLine(this.ticket))
            .fontSize(this.u(11.5))
            .lineHeight(this.u(17))
            .fontColor(withAlpha(PAPER_INK, 'CC'))
            .maxLines(2)
            .textOverflow({ overflow: TextOverflow.Ellipsis })
            .width('100%')
            .margin({ top: this.u(8) })
          if (this.ticket.quote) {
            Text(this.ticket.quote)
              .fontSize(this.u(11))
              .lineHeight(this.u(16))
              .fontColor(withAlpha(this.accent(), '99'))
              .maxLines(1)
              .textOverflow({ overflow: TextOverflow.Ellipsis })
              .textAlign(TextAlign.End)
              .width('100%')
              .margin({ top: this.u(2) })
          }
        }
        .width('100%')
        .height(this.u(PAPER_BOTTOM))
        .padding({ bottom: this.u(30) })
        .clip(true)
      }
      .width('100%')
      .padding({ left: this.u(16), right: this.u(16), top: this.u(16) })
    }
    .width(this.cardWidth)
    .backgroundColor(PAPER)
    .backgroundImage($r('app.media.ticket_grain'), ImageRepeat.XY)
    .backgroundImageSize({ width: 96, height: 96 })
  }

  @Builder
  paperMeta(text: string) {
    Text(text)
      .fontSize(this.u(13))
      .lineHeight(this.u(21))
      .fontColor(PAPER_INK)
      .maxLines(1)
      .textOverflow({ overflow: TextOverflow.Ellipsis })
      .fontFeature('"tnum" 1')
  }

  @Builder
  paperField(label: string, value: string, weight: number) {
    Column({ space: this.u(2) }) {
      Text(label)
        .fontFamily(TICKET_SERIF)
        .fontSize(this.u(14))
        .letterSpacing(this.u(0.6))
        .fontColor(PAPER_INK)
      Text(value)
        .fontSize(this.u(12.5))
        .fontColor(PAPER_INK)
        .fontFeature('"tnum" 1')
        .maxLines(1)
        .textOverflow({ overflow: TextOverflow.Ellipsis })
    }
    .layoutWeight(weight)
    .alignItems(HorizontalAlign.Start)
  }

  // ---------- 暗场 ----------

  @Builder
  nightTicket() {
    Column() {
      Stack({ alignContent: Alignment.Bottom }) {
        this.cover('100%', '100%', 0)
        Column()
          .width('100%')
          .height(this.u(96))
          .linearGradient({ angle: 180, colors: [[withAlpha(NIGHT, '00'), 0], [NIGHT, 1]] })
          .hitTestBehavior(HitTestMode.None)
      }
      .width('100%')
      .height(this.u(NIGHT_POSTER))

      Column() {
        Row() {
          ForEach([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15], (index: number) => {
            Circle()
              .width(this.u(6))
              .height(this.u(6))
              .fill(NIGHT_INK)
              .fillOpacity(0.9)
          }, (index: number) => `${index}`)
        }
        .width('100%')
        .height(this.u(6))
        .justifyContent(FlexAlign.SpaceBetween)
        .padding({ left: this.u(14), right: this.u(14) })
        .margin({ top: this.u(12) })

        Text(this.ticket.bookName)
          .fontSize(this.u(32))
          .fontWeight(FontWeight.Bolder)
          .lineHeight(this.u(38))
          .letterSpacing(this.u(-0.5))
          .fontColor(NIGHT_INK)
          .textAlign(TextAlign.Center)
          .maxLines(2)
          .textOverflow({ overflow: TextOverflow.Ellipsis })
          .width('100%')
          .margin({ top: this.u(10) })

        Row() {
          Column({ space: this.u(1) }) {
            Text(`作者：${this.ticket.author || '佚名'}`)
              .fontSize(this.u(12.5))
              .lineHeight(this.u(20))
              .fontColor(NIGHT_INK)
              .maxLines(1)
              .textOverflow({ overflow: TextOverflow.Ellipsis })
            Text(this.ticket.endDayKey ? `${this.ticket.status === BookMarkStatus.READ ? '读完' : '放下'}：` +
              ReadingTicketRules.dottedDate(this.ticket.endDayKey) :
              `开读：${ReadingTicketRules.dottedDate(this.ticket.startDayKey) || '—'}`)
              .fontSize(this.u(12.5))
              .lineHeight(this.u(20))
              .fontColor(NIGHT_INK)
              .fontFeature('"tnum" 1')
              .maxLines(1)
          }
          .layoutWeight(1)
          .alignItems(HorizontalAlign.Start)
          .padding({ left: this.u(10), right: this.u(8), top: this.u(9), bottom: this.u(9) })
          Column()
            .width(Math.max(0.5, this.u(1)))
            .height('100%')
            .backgroundColor(withAlpha(NIGHT_INK, '66'))
          Column({ space: this.u(2) }) {
            Text(`“${this.ticket.review.trim() || this.ticket.quote || ReadingTicketRules.stampText(this.ticket.status)}”`)
              .fontSize(this.u(12.5))
              .lineHeight(this.u(19))
              .fontColor(NIGHT_INK)
              .maxLines(2)
              .textOverflow({ overflow: TextOverflow.Ellipsis })
              .width('100%')
            Text(`——《${this.ticket.bookName}》`)
              .fontSize(this.u(10.5))
              .fontColor(NIGHT_SUB)
              .maxLines(1)
              .textOverflow({ overflow: TextOverflow.Ellipsis })
              .textAlign(TextAlign.End)
              .width('100%')
          }
          .layoutWeight(1.25)
          .padding({ left: this.u(10), right: this.u(10), top: this.u(9), bottom: this.u(9) })
        }
        .width('100%')
        .height(this.u(66))
        .margin({ top: this.u(12) })
        .border({ width: { top: Math.max(0.5, this.u(1)), bottom: Math.max(0.5, this.u(1)) },
          color: withAlpha(NIGHT_INK, '66') })

        Text(ReadingTicketRules.summaryLine(this.ticket))
          .fontFamily(TICKET_SERIF)
          .fontSize(this.u(14))
          .fontColor(NIGHT_INK)
          .fontFeature('"tnum" 1')
          .textAlign(TextAlign.Center)
          .width('100%')
          .margin({ top: this.u(10) })
      }
      .width('100%')
      .height(this.u(NIGHT_BOTTOM))
      .padding({ left: this.u(12), right: this.u(12), bottom: this.u(30) })
      .clip(true)
    }
    .width(this.cardWidth)
    .backgroundColor(NIGHT)
  }

  @Builder
  circleStamp(size: number, fontSize: number) {
    Stack() {
      if (this.ticket.status === BookMarkStatus.READING) {
        Circle()
          .width(size)
          .height(size)
          .fillOpacity(0)
          .stroke(STAMP_READING)
          .strokeWidth(this.u(2))
          .strokeDashArray([this.u(5), this.u(4)])
      } else {
        Circle()
          .width(size)
          .height(size)
          .fillOpacity(0)
          .stroke(stampColor(this.ticket.status))
          .strokeWidth(this.u(this.ticket.status === BookMarkStatus.READ ? 2.5 : 2))
        if (this.ticket.status === BookMarkStatus.READ) {
          Circle()
            .width(size - this.u(8))
            .height(size - this.u(8))
            .fillOpacity(0)
            .stroke(STAMP_READ)
            .strokeWidth(Math.max(0.5, this.u(1)))
        }
      }
      Text(ReadingTicketRules.stampText(this.ticket.status))
        .fontSize(fontSize)
        .fontWeight(FontWeight.Bolder)
        .letterSpacing(this.u(1.5))
        .fontColor(stampColor(this.ticket.status))
    }
    .width(size)
    .height(size)
    .rotate({ angle: 12 })
    .opacity(0.88)
    .hitTestBehavior(HitTestMode.None)
  }
}

/** 背面各块的尺寸：先扣掉日历、页脚和留白，剩下的高度再分给短评和摘录。 */
class TicketBackLayout {
  height: number = 0;
  padTop: number = 0;
  padBottom: number = 0;
  space: number = 0;
  columns: number = 7;
  textAreaHeight: number = 0;
  reviewLines: number = 1;
  quoteLines: number = 0;
}

/**
 * 票的背面：短评、一条摘录、截至读完那天的 28 天阅读日历。高度始终跟正面一样，
 * 短评、摘录长了按剩下的行数截断，不会把卡片撑长；横向的票（车票）日历排成两行 14 格。
 */
@Component
export struct ReadingTicketBackFace {
  @Prop ticket: ReadingTicket = new ReadingTicket();
  @Prop back: ReadingTicketBack = new ReadingTicketBack();
  @Prop cardWidth: number = DESIGN_WIDTH;
  /** 正面量到的高度；0 时按竖向票的常见比例。 */
  @Prop cardHeight: number = 0;
  /** 跟正面同一个外形；影票、暗场的背面是一张空白票，撕口处一排圆点，标题用英文。 */
  @Prop ticketStyle: string = TicketAlbumStore.STYLE_PAPER;

  private resolvedPluginStyle(): ResolvedPluginTicketStyle | null {
    return isPluginTicketStyleId(this.ticketStyle)
      ? PluginTicketStyleBridge.getResolvedStyle(this.ticketStyle)
      : null;
  }

  private dieCut(): boolean {
    const custom = this.resolvedPluginStyle();
    if (custom) return custom.frontDoc.backEnglish;
    return this.ticketStyle === TicketAlbumStore.STYLE_PAPER || this.ticketStyle === TicketAlbumStore.STYLE_NIGHT;
  }

  private backPaperColor(): string {
    const custom = this.resolvedPluginStyle();
    if (custom && custom.frontDoc.backPaperColor) return custom.frontDoc.backPaperColor;
    return this.dieCut() ? '#FBFAF6' : BACK_PAPER;
  }

  private spec(): TicketShapeSpec | null {
    return ticketShapeSpec(this.ticketStyle, this.cardWidth, this.layout().height);
  }

  private notchY(): number {
    const spec = this.spec();
    return spec && spec.notchY >= 0 ? spec.notchY : -1;
  }

  private ticketOutline(): PathShape {
    return ticketClipShape(this.spec(), this.cardWidth, this.getUIContext().vp2px(1));
  }

  private title(cn: string, en: string): string {
    return this.dieCut() ? en : cn;
  }

  private u(value: number): number {
    return value * this.cardWidth / DESIGN_WIDTH;
  }

  private reviewText(): string {
    return this.ticket.review.trim() || '还没写短评。在书籍详情的“标记”里写一句，背面就会出现。';
  }

  /** 按每行能放几个字粗估要几行；英文和数字按半个字算，换行符另起一行。 */
  private estimateLines(text: string, fontSize: number, width: number): number {
    const perLine = Math.max(1, Math.floor(width / fontSize));
    let lines = 0;
    text.split('\n').forEach((part: string): void => {
      let units = 0;
      for (let i = 0; i < part.length; i++) units += part.charCodeAt(i) < 128 ? 0.55 : 1;
      lines += Math.max(1, Math.ceil(units / perLine));
    });
    return lines;
  }

  private layout(): TicketBackLayout {
    const layout = new TicketBackLayout();
    const height = this.cardHeight > 0 ? this.cardHeight : this.cardWidth * 1.45;
    const landscape = height < this.cardWidth;
    layout.height = height;
    layout.columns = landscape ? 14 : 7;
    layout.padTop = this.u(landscape ? 14 : 22);
    layout.padBottom = this.u(landscape ? 12 : 18);
    layout.space = this.u(landscape ? 8 : 12);
    const innerWidth = this.cardWidth - this.u(40);
    const gap = this.u(landscape ? 3 : 4);
    const cell = (innerWidth - gap * (layout.columns - 1)) / layout.columns;
    const rows = Math.ceil(28 / layout.columns);
    const gridHeight = rows * cell + (rows - 1) * gap;
    const headingHeight = this.u(16);
    const footerHeight = this.u(16);
    layout.textAreaHeight = Math.max(0, height - layout.padTop - layout.padBottom - headingHeight - gridHeight -
      footerHeight - layout.space * 3);
    // 空白票的文字停在撕口上方，日历在撕口下方。
    const shape = ticketShapeSpec(this.ticketStyle, this.cardWidth, height);
    if (this.dieCut() && shape && shape.notchY > 0) {
      layout.textAreaHeight = Math.min(layout.textAreaHeight, Math.max(0, shape.notchY - layout.padTop - this.u(18)));
    }

    const reviewLine = this.u(24);
    const quoteLine = this.u(22);
    const head = headingHeight + this.u(6);
    const reviewNeed = this.estimateLines(this.reviewText(), this.u(14), innerWidth);
    const reviewMax = Math.max(1, Math.floor((layout.textAreaHeight - head) / reviewLine));
    layout.reviewLines = Math.min(reviewNeed, reviewMax);
    if (this.back.quote) {
      const quoteNeed = this.estimateLines(this.back.quote, this.u(13), innerWidth - this.u(13));
      const quoteHead = this.u(10) + head;
      // 摘录至少留两行；放不下就只显示短评。
      const reviewRoom = Math.floor((layout.textAreaHeight - head - quoteHead - 2 * quoteLine) / reviewLine);
      if (reviewRoom >= 1) {
        layout.reviewLines = Math.min(reviewNeed, reviewRoom);
        const quoteRoom = Math.floor((layout.textAreaHeight - head - layout.reviewLines * reviewLine - quoteHead) /
          quoteLine);
        layout.quoteLines = Math.max(0, Math.min(quoteNeed, quoteRoom));
        if (layout.quoteLines < Math.min(2, quoteNeed)) layout.quoteLines = 0;
      }
    }
    return layout;
  }

  private weeks(columns: number): number[][] {
    const cells = this.back.calendar.length > 0 ? this.back.calendar : new Array<number>(28).fill(0);
    const rows: number[][] = [];
    for (let i = 0; i < cells.length; i += columns) rows.push(cells.slice(i, i + columns));
    return rows;
  }

  build() {
    Stack({ alignContent: Alignment.TopStart }) {
      Column()
        .width(this.cardWidth)
        .height(this.layout().height)
        .backgroundColor('#3A281E0F')
        .clipShape(this.ticketOutline())
        .blur(this.u(9))
        .offset({ y: this.u(6) })
        .hitTestBehavior(HitTestMode.None)
      if (this.resolvedPluginStyle() !== null && (this.resolvedPluginStyle() as ResolvedPluginTicketStyle).backDoc !== null) {
        Column() {
          PluginTicketTemplateView({
            ticket: this.ticket,
            back: this.back,
            style: this.resolvedPluginStyle() as ResolvedPluginTicketStyle,
            doc: (this.resolvedPluginStyle() as ResolvedPluginTicketStyle).backDoc!,
            cardWidth: this.cardWidth,
            fixedHeight: this.layout().height,
            renderSig: `${this.ticketStyle}|${this.ticket.workKey}|${this.back.annotationCount}|${this.back.quote.length}`
          })
        }
        .width(this.cardWidth)
        .height(this.layout().height)
        .clipShape(this.ticketOutline())
      } else {
        this.face()
        if (this.dieCut() && this.notchY() > 0) {
          Row() {
            ForEach([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17], (index: number) => {
              Circle()
                .width(this.u(5))
                .height(this.u(5))
                .fill(PAPER_INK)
                .fillOpacity(0.5)
            }, (index: number) => `${index}`)
          }
          .width(this.cardWidth)
          .height(this.u(5))
          .justifyContent(FlexAlign.SpaceBetween)
          .padding({ left: this.u(24), right: this.u(24) })
          .position({ x: 0, y: this.notchY() - this.u(2.5) })
          .hitTestBehavior(HitTestMode.None)
        }
      }
    }
  }

  @Builder
  face() {
    Column({ space: this.layout().space }) {
      Column({ space: this.u(6) }) {
        this.heading(this.title('短评', 'REVIEW'))
        Text(this.reviewText())
          .fontSize(this.u(14))
          .lineHeight(this.u(24))
          .fontColor(this.ticket.review.trim() ? BACK_TEXT : MOVIE_LABEL)
          .maxLines(this.layout().reviewLines)
          .textOverflow({ overflow: TextOverflow.Ellipsis })
          .width('100%')
        if (this.layout().quoteLines > 0) {
          Column() {
            this.heading(this.title('摘录', 'EXCERPT'))
          }
          .margin({ top: this.u(10) })
          Text(this.back.quote)
            .fontSize(this.u(13))
            .lineHeight(this.u(22))
            .fontColor('#4A4436')
            .maxLines(this.layout().quoteLines)
            .textOverflow({ overflow: TextOverflow.Ellipsis })
            .width('100%')
            .padding({ left: this.u(10) })
            .border({ width: { left: this.u(3) }, color: '#C9B48A' })
        }
      }
      .width('100%')
      .height(this.layout().textAreaHeight)
      .alignItems(HorizontalAlign.Start)
      .clip(true)

      Blank()
      this.heading(this.title(`阅读日历 · 截至 ${ReadingTicketRules.shortDate(this.back.calendarEndKey)}`,
        `CALENDAR · ${ReadingTicketRules.shortDate(this.back.calendarEndKey)}`))
      Column({ space: this.u(this.layout().columns > 7 ? 3 : 4) }) {
        ForEach(this.weeks(this.layout().columns), (week: number[], row: number) => {
          Row({ space: this.u(this.layout().columns > 7 ? 3 : 4) }) {
            ForEach(week, (level: number, col: number) => {
              Column()
                .layoutWeight(1)
                .aspectRatio(1)
                .borderRadius(this.u(this.layout().columns > 7 ? 2 : 3))
                .backgroundColor(HEAT_COLORS[Math.max(0, Math.min(4, level))])
            }, (level: number, col: number) => `${row}:${col}:${level}`)
          }
          .width('100%')
        }, (week: number[], row: number) => `${week.length}:${row}:${week.join('')}`)
      }
      .width('100%')
      Row() {
        Text(`划线 ${this.back.annotationCount} 条`)
          .fontSize(this.u(11))
          .fontColor(MOVIE_LABEL)
        Blank()
        Text(ReadingTicketRules.numberText(this.ticket) || ReadingTicketRules.stampText(this.ticket.status))
          .fontSize(this.u(11))
          .fontColor(MOVIE_LABEL)
          .fontFeature('"tnum" 1')
      }
      .width('100%')
      .height(this.u(16))
    }
    .width(this.cardWidth)
    .height(this.layout().height)
    .padding({ left: this.u(20), right: this.u(20), top: this.layout().padTop, bottom: this.layout().padBottom })
    .alignItems(HorizontalAlign.Start)
    .backgroundColor(this.backPaperColor())
    .clipShape(this.ticketOutline())
  }

  @Builder
  heading(text: string) {
    Text(text)
      .fontFamily(this.dieCut() ? TICKET_SERIF : '')
      .fontSize(this.u(this.dieCut() ? 12 : 11))
      .fontWeight(this.dieCut() ? FontWeight.Normal : FontWeight.Bold)
      .letterSpacing(this.u(this.dieCut() ? 1.8 : 2.5))
      .fontColor(MOVIE_LABEL)
      .height(this.u(16))
  }
}
