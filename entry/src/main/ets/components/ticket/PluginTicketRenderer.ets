import { BookCover } from '../book/BookCover';
import { BookMarkStatus } from '../../model/book/BookMark';
import { ReadingTicket, ReadingTicketRules, TicketDay } from '../../core/ticket/ReadingTicket';
import { ReadingTicketBack } from '../../core/ticket/ReadingTicketLoader';
import {
  resolveTicketColor,
  TICKET_DESIGN_WIDTH,
  TicketTemplateBackInput,
  TicketTemplateContext,
  TicketTemplateDoc,
  TicketTemplateInsets,
  TicketTemplateNode
} from '../../core/ticket/TicketStyleTemplate';
import { PluginTicketStyleBridge, ResolvedPluginTicketStyle } from '../../core/plugin/PluginTicketStyleBridge';

const TICKET_SERIF: string = 'QingyeTicketSerif';
const DEFAULT_COVER_PLACEHOLDER: string = '#8C7B65';
const DEFAULT_HEAT_COLORS: string[] = ['#ECE5D6', '#E3C99A', '#D4A865', '#BB8236', '#8F5A1C'];
const STAMP_TILTS: number[] = [-2.5, 1.5, -1, 2.5, -2, 1, -1.5];

class TicketNodeCommonModifier implements AttributeModifier<CommonAttribute> {
  private readonly node: TicketTemplateNode;
  private readonly ticket: ReadingTicket;
  private readonly cardWidth: number;
  private readonly isDivider: boolean;
  private readonly notchColor: string;

  constructor(
    node: TicketTemplateNode,
    ticket: ReadingTicket,
    cardWidth: number,
    isDivider: boolean = false,
    notchColor: string = '#F5F5F5'
  ) {
    this.node = node;
    this.ticket = ticket;
    this.cardWidth = cardWidth;
    this.isDivider = isDivider;
    this.notchColor = notchColor;
  }

  private u(value: number): number {
    return value * this.cardWidth / TICKET_DESIGN_WIDTH;
  }

  private edgeWidth(raw: number): number {
    return raw > 0 ? Math.max(0.5, this.u(raw)) : 0;
  }

  private hasInsets(ins: TicketTemplateInsets): boolean {
    return ins.top !== 0 || ins.right !== 0 || ins.bottom !== 0 || ins.left !== 0;
  }

  private borderStyleOf(raw: string): BorderStyle {
    if (raw === 'dashed') return BorderStyle.Dashed;
    if (raw === 'dotted') return BorderStyle.Dotted;
    return BorderStyle.Solid;
  }

  applyNormalAttribute(instance: CommonAttribute): void {
    if (this.node.width < 0) {
      instance.width('100%');
    } else if (this.node.width > 0) {
      instance.width(this.u(this.node.width));
    }
    if (this.node.height < 0) {
      instance.height('100%');
    } else if (this.node.height > 0) {
      instance.height(this.u(this.node.height));
    }
    if (this.node.aspectRatio > 0) {
      instance.aspectRatio(this.node.aspectRatio);
    }
    if (this.node.weight > 0) {
      instance.layoutWeight(this.node.weight);
    }
    if (this.hasInsets(this.node.padding)) {
      instance.padding({
        top: this.u(this.node.padding.top),
        right: this.u(this.node.padding.right),
        bottom: this.u(this.node.padding.bottom),
        left: this.u(this.node.padding.left)
      });
    }
    if (this.hasInsets(this.node.margin)) {
      instance.margin({
        top: this.u(this.node.margin.top),
        right: this.u(this.node.margin.right),
        bottom: this.u(this.node.margin.bottom),
        left: this.u(this.node.margin.left)
      });
    }
    if (!this.isDivider) {
      const bg = resolveTicketColor(this.node.backgroundColor, this.ticket, '', this.notchColor);
      if (bg) {
        instance.backgroundColor(bg);
      }
      if (this.node.gradient && this.node.gradient.colors.length >= 2) {
        const stops: [ResourceColor, number][] = [];
        const total = this.node.gradient.colors.length;
        const customStops = this.node.gradient.stops;
        for (let i = 0; i < total; i++) {
          const stopColor = resolveTicketColor(this.node.gradient.colors[i], this.ticket, '#00000000', this.notchColor);
          const pos = customStops.length === total ? customStops[i] : (i / (total - 1));
          stops.push([stopColor, pos]);
        }
        instance.linearGradient({
          angle: this.node.gradient.angle,
          repeating: this.node.gradient.repeating,
          colors: stops
        });
      }
    }
    if (this.node.borderRadius > 0) {
      instance.borderRadius(this.u(this.node.borderRadius));
    }
    if (!this.isDivider) {
      const hasEdgeBorders = this.node.borderTop > 0 || this.node.borderRight > 0 ||
        this.node.borderBottom > 0 || this.node.borderLeft > 0;
      if (hasEdgeBorders) {
        instance.border({
          width: {
            top: this.edgeWidth(this.node.borderTop),
            right: this.edgeWidth(this.node.borderRight),
            bottom: this.edgeWidth(this.node.borderBottom),
            left: this.edgeWidth(this.node.borderLeft)
          },
          color: resolveTicketColor(this.node.borderColor, this.ticket, '#33000000', this.notchColor),
          style: this.borderStyleOf(this.node.borderStyle)
        });
      } else if (this.node.borderWidth > 0) {
        instance.border({
          width: this.edgeWidth(this.node.borderWidth),
          color: resolveTicketColor(this.node.borderColor, this.ticket, '#33000000', this.notchColor),
          style: this.borderStyleOf(this.node.borderStyle)
        });
      }
    }
    if (this.node.opacity < 1) {
      instance.opacity(this.node.opacity);
    }
    if (this.node.rotate !== 0) {
      instance.rotate({ angle: this.node.rotate });
    }
    if (this.node.clip) {
      instance.clip(true);
    }
    if (this.node.hasPosition) {
      instance.position({ x: this.u(this.node.posX), y: this.u(this.node.posY) });
    }
  }
}

class TicketTextStyleModifier implements AttributeModifier<TextAttribute> {
  private readonly common: TicketNodeCommonModifier;
  private readonly node: TicketTemplateNode;
  private readonly ticket: ReadingTicket;
  private readonly style: ResolvedPluginTicketStyle;
  private readonly cardWidth: number;
  private readonly notchColor: string;

  constructor(
    node: TicketTemplateNode,
    ticket: ReadingTicket,
    style: ResolvedPluginTicketStyle,
    cardWidth: number,
    notchColor: string = '#F5F5F5'
  ) {
    this.common = new TicketNodeCommonModifier(node, ticket, cardWidth, false, notchColor);
    this.node = node;
    this.ticket = ticket;
    this.style = style;
    this.cardWidth = cardWidth;
    this.notchColor = notchColor;
  }

  private u(value: number): number {
    return value * this.cardWidth / TICKET_DESIGN_WIDTH;
  }

  private fontWeightOf(raw: string): FontWeight {
    if (raw === 'medium') return FontWeight.Medium;
    if (raw === 'bold') return FontWeight.Bold;
    if (raw === 'bolder') return FontWeight.Bolder;
    return FontWeight.Normal;
  }

  private textAlignOf(raw: string): TextAlign {
    if (raw === 'center') return TextAlign.Center;
    if (raw === 'end') return TextAlign.End;
    return TextAlign.Start;
  }

  private resolveFontFamily(raw: string): string {
    if (!raw) return '';
    if (raw === 'serif') return TICKET_SERIF;
    const mapped = this.style.fontMap.get(raw);
    return mapped || raw;
  }

  applyNormalAttribute(instance: TextAttribute): void {
    this.common.applyNormalAttribute(instance);
    instance.fontSize(this.u(this.node.fontSize));
    instance.fontWeight(this.fontWeightOf(this.node.fontWeight));
    instance.fontColor(resolveTicketColor(this.node.color, this.ticket, '#222222'));
    const family = this.resolveFontFamily(this.node.fontFamily);
    if (family) {
      instance.fontFamily(family);
    }
    if (this.node.letterSpacing !== 0) {
      instance.letterSpacing(this.u(this.node.letterSpacing));
    }
    if (this.node.lineHeight > 0) {
      instance.lineHeight(this.u(this.node.lineHeight));
    }
    if (this.node.maxLines > 0) {
      instance.maxLines(this.node.maxLines);
      instance.textOverflow({ overflow: TextOverflow.Ellipsis });
    }
    instance.textAlign(this.textAlignOf(this.node.textAlign));
    if (this.node.tnum) {
      instance.fontFeature('"tnum" 1');
    }
  }
}

@Component
struct PluginTicketNodeView {
  node: TicketTemplateNode = new TicketTemplateNode();
  ticket: ReadingTicket = new ReadingTicket();
  back: ReadingTicketBack | null = null;
  ctx: TicketTemplateContext = new TicketTemplateContext();
  style: ResolvedPluginTicketStyle = new ResolvedPluginTicketStyle();
  @Prop cardWidth: number = TICKET_DESIGN_WIDTH;
  @Prop renderSig: string = '';
  @Prop notchColor: string = '#F5F5F5';
  @Prop srCover: string = '';
  @Prop originalCover: boolean = false;
  @Prop coverDecodeWidth: number = 320;
  onReadyCover: (url: ResourceStr) => void = (_url: ResourceStr): void => {};

  private u(value: number): number {
    return value * this.cardWidth / TICKET_DESIGN_WIDTH;
  }

  private horizontalAlignOf(raw: string): HorizontalAlign {
    if (raw === 'center') return HorizontalAlign.Center;
    if (raw === 'end') return HorizontalAlign.End;
    return HorizontalAlign.Start;
  }

  private verticalAlignOf(raw: string): VerticalAlign {
    if (raw === 'center') return VerticalAlign.Center;
    if (raw === 'end') return VerticalAlign.Bottom;
    return VerticalAlign.Top;
  }

  private stackAlignOf(raw: string): Alignment {
    if (raw === 'center') return Alignment.Center;
    if (raw === 'end') return Alignment.BottomEnd;
    return Alignment.TopStart;
  }

  private flexAlignOf(raw: string): FlexAlign {
    if (raw === 'center') return FlexAlign.Center;
    if (raw === 'end') return FlexAlign.End;
    if (raw === 'between') return FlexAlign.SpaceBetween;
    if (raw === 'around') return FlexAlign.SpaceAround;
    return FlexAlign.Start;
  }

  private imageFitOf(raw: string): ImageFit {
    if (raw === 'cover') return ImageFit.Cover;
    if (raw === 'fill') return ImageFit.Fill;
    return ImageFit.Contain;
  }

  private resolvedText(): string {
    const out = this.ctx.interpolate(this.node.text, this.node.fallback);
    return this.node.uppercase ? out.toUpperCase() : out;
  }

  private commonMod(isDivider: boolean = false): TicketNodeCommonModifier {
    return new TicketNodeCommonModifier(this.node, this.ticket, this.cardWidth, isDivider, this.notchColor);
  }

  private textMod(): TicketTextStyleModifier {
    return new TicketTextStyleModifier(this.node, this.ticket, this.style, this.cardWidth, this.notchColor);
  }

  private qrRows(): boolean[][] {
    const size = Math.max(7, this.node.cells);
    const seed = `${this.ticket.workKey || this.ticket.bookName}:${this.ticket.author}`;
    const flat = ReadingTicketRules.qrCells(seed, size);
    const rows: boolean[][] = [];
    for (let y = 0; y < size; y++) {
      rows.push(flat.slice(y * size, (y + 1) * size));
    }
    return rows;
  }

  private barcodeWidths(): number[] {
    const seed = `${this.ticket.workKey || this.ticket.bookName}:${this.ticket.author}`;
    return ReadingTicketRules.barcode(seed, this.node.count);
  }

  private dotIndices(): number[] {
    const arr: number[] = [];
    for (let i = 0; i < this.node.dotCount; i++) arr.push(i);
    return arr;
  }

  private heatWeeks(): number[][] {
    const cols = this.node.columns >= 12 ? 14 : 7;
    const raw = this.back && this.back.calendar.length > 0
      ? this.back.calendar
      : new Array<number>(28).fill(0);
    const weeks: number[][] = [];
    for (let i = 0; i < raw.length; i += cols) {
      weeks.push(raw.slice(i, i + cols));
    }
    return weeks;
  }

  private heatPalette(): string[] {
    return this.node.heatColors.length === 5 ? this.node.heatColors : DEFAULT_HEAT_COLORS;
  }

  private logRows(): TicketDay[] {
    if (this.node.fixedRows > 0) {
      const rows = this.ticket.log.slice();
      const finishKey = this.node.showFinishRow && this.ticket.status === BookMarkStatus.READ
        ? this.ticket.endDayKey
        : '';
      if (finishKey && !rows.some((day: TicketDay): boolean => day.dayKey === finishKey)) {
        if (rows.length >= ReadingTicketRules.LOG_DAYS) rows.shift();
        const finish = new TicketDay();
        finish.dayKey = finishKey;
        rows.push(finish);
      }
      while (rows.length < this.node.fixedRows) rows.push(new TicketDay());
      return rows.slice(0, this.node.fixedRows);
    }
    const rows = this.ticket.log;
    if (rows.length <= this.node.maxRows) return rows;
    return rows.slice(rows.length - this.node.maxRows);
  }

  private isFinishRow(day: TicketDay): boolean {
    return this.node.showFinishRow && !!day.dayKey &&
      this.ticket.status === BookMarkStatus.READ && day.dayKey === this.ticket.endDayKey;
  }

  private hairline(): number {
    return Math.max(0.5, this.u(1));
  }

  build() {
    if (!this.ctx.evaluateWhen(this.node.when)) {
      // 条件不满足时不渲染节点。
    } else if (this.node.type === 'column') {
      Column({ space: this.u(this.node.space) }) {
        ForEach(this.node.children, (child: TicketTemplateNode, idx: number) => {
          PluginTicketNodeView({
            node: child,
            ticket: this.ticket,
            back: this.back,
            ctx: this.ctx,
            style: this.style,
            cardWidth: this.cardWidth,
            renderSig: this.renderSig,
            notchColor: this.notchColor,
            srCover: this.srCover,
            originalCover: this.originalCover,
            coverDecodeWidth: this.coverDecodeWidth,
            onReadyCover: this.onReadyCover
          })
        }, (child: TicketTemplateNode, idx: number) => `${idx}:${child.type}:${child.text}:${child.src}`)
      }
      .alignItems(this.horizontalAlignOf(this.node.align))
      .justifyContent(this.flexAlignOf(this.node.justify))
      .attributeModifier(this.commonMod())
    } else if (this.node.type === 'row') {
      Row({ space: this.u(this.node.space) }) {
        ForEach(this.node.children, (child: TicketTemplateNode, idx: number) => {
          PluginTicketNodeView({
            node: child,
            ticket: this.ticket,
            back: this.back,
            ctx: this.ctx,
            style: this.style,
            cardWidth: this.cardWidth,
            renderSig: this.renderSig,
            notchColor: this.notchColor,
            srCover: this.srCover,
            originalCover: this.originalCover,
            coverDecodeWidth: this.coverDecodeWidth,
            onReadyCover: this.onReadyCover
          })
        }, (child: TicketTemplateNode, idx: number) => `${idx}:${child.type}:${child.text}:${child.src}`)
      }
      .alignItems(this.verticalAlignOf(this.node.align))
      .justifyContent(this.flexAlignOf(this.node.justify))
      .attributeModifier(this.commonMod())
    } else if (this.node.type === 'stack') {
      Stack({ alignContent: this.stackAlignOf(this.node.align) }) {
        ForEach(this.node.children, (child: TicketTemplateNode, idx: number) => {
          PluginTicketNodeView({
            node: child,
            ticket: this.ticket,
            back: this.back,
            ctx: this.ctx,
            style: this.style,
            cardWidth: this.cardWidth,
            renderSig: this.renderSig,
            notchColor: this.notchColor,
            srCover: this.srCover,
            originalCover: this.originalCover,
            coverDecodeWidth: this.coverDecodeWidth,
            onReadyCover: this.onReadyCover
          })
        }, (child: TicketTemplateNode, idx: number) => `${idx}:${child.type}:${child.text}:${child.src}`)
      }
      .attributeModifier(this.commonMod())
    } else if (this.node.type === 'box') {
      Column() {
        ForEach(this.node.children, (child: TicketTemplateNode, idx: number) => {
          PluginTicketNodeView({
            node: child,
            ticket: this.ticket,
            back: this.back,
            ctx: this.ctx,
            style: this.style,
            cardWidth: this.cardWidth,
            renderSig: this.renderSig,
            notchColor: this.notchColor,
            srCover: this.srCover,
            originalCover: this.originalCover,
            coverDecodeWidth: this.coverDecodeWidth,
            onReadyCover: this.onReadyCover
          })
        }, (child: TicketTemplateNode, idx: number) => `${idx}:${child.type}:${child.text}:${child.src}`)
      }
      .alignItems(this.horizontalAlignOf(this.node.align))
      .justifyContent(this.flexAlignOf(this.node.justify))
      .attributeModifier(this.commonMod())
    } else if (this.node.type === 'spacer') {
      Blank()
        .attributeModifier(this.commonMod())
    } else if (this.node.type === 'text') {
      Text(this.resolvedText())
        .attributeModifier(this.textMod())
    } else if (this.node.type === 'cover') {
      Column() {
        BookCover({
          bookUrl: this.ticket.bookUrl,
          origin: this.ticket.origin,
          coverUrl: this.ticket.coverUrl,
          name: this.ticket.bookName,
          author: this.ticket.author,
          useBookshelfCover: !this.originalCover,
          placeholderColor: resolveTicketColor(this.node.backgroundColor, this.ticket, DEFAULT_COVER_PLACEHOLDER),
          cornerRadius: this.u(this.node.borderRadius),
          decodeWidth: this.coverDecodeWidth,
          decodeHeight: Math.round(this.coverDecodeWidth * 4 / 3),
          enhancedCover: this.srCover,
          onReadyCover: (url: ResourceStr): void => {
            this.onReadyCover(url);
          }
        })
          .width('100%')
          .height('100%')
      }
      .attributeModifier(this.commonMod())
    } else if (this.node.type === 'image') {
      if (PluginTicketStyleBridge.resolveAssetUri(this.style.installDir, this.node.src)) {
        Image(PluginTicketStyleBridge.resolveAssetUri(this.style.installDir, this.node.src))
          .objectFit(this.imageFitOf(this.node.fit))
          .fillColor(this.node.tint ? resolveTicketColor(this.node.tint, this.ticket) : undefined)
          .attributeModifier(this.commonMod())
      }
    } else if (this.node.type === 'divider') {
      if (this.node.dots) {
        Row() {
          ForEach(this.dotIndices(), (i: number) => {
            Column()
              .width(this.u(this.node.dotSize))
              .height(this.u(this.node.dotSize))
              .borderRadius(this.u(this.node.dotSize / 2))
              .backgroundColor(resolveTicketColor(this.node.color, this.ticket, '#802B2620'))
          }, (i: number) => `${i}`)
        }
        .width('100%')
        .justifyContent(FlexAlign.SpaceBetween)
        .attributeModifier(this.commonMod(true))
      } else {
        Column()
          .width('100%')
          .height(0)
          .border({
            width: { bottom: this.u(this.node.thickness) },
            color: resolveTicketColor(this.node.color, this.ticket, '#CFC6B6'),
            style: this.node.dashed ? BorderStyle.Dashed : BorderStyle.Solid
          })
          .attributeModifier(this.commonMod(true))
      }
    } else if (this.node.type === 'barcode') {
      Row({ space: this.u(1.4) }) {
        ForEach(this.barcodeWidths(), (barW: number, idx: number) => {
          Column()
            .width(this.u(barW))
            .height(this.u(this.node.height > 0 ? this.node.height : 24))
            .backgroundColor(resolveTicketColor(this.node.color, this.ticket, '#2B2620'))
        }, (barW: number, idx: number) => `${idx}:${barW}`)
      }
      .alignItems(VerticalAlign.Bottom)
      .attributeModifier(this.commonMod())
    } else if (this.node.type === 'qrcode') {
      Column({ space: 0 }) {
        ForEach(this.qrRows(), (rowCells: boolean[], rIdx: number) => {
          Row({ space: 0 }) {
            ForEach(rowCells, (dark: boolean, cIdx: number) => {
              Column()
                .width(this.u((this.node.size - 6) / Math.max(7, this.node.cells)))
                .height(this.u((this.node.size - 6) / Math.max(7, this.node.cells)))
                .backgroundColor(dark
                  ? resolveTicketColor(this.node.color, this.ticket, '#13283A')
                  : resolveTicketColor(this.node.bgColor, this.ticket, '#FFFFFF'))
            }, (dark: boolean, cIdx: number) => `${rIdx}:${cIdx}:${dark}`)
          }
        }, (rowCells: boolean[], rIdx: number) => `${rIdx}:${rowCells.join(',')}`)
      }
      .padding(this.u(3))
      .backgroundColor(resolveTicketColor(this.node.bgColor, this.ticket, '#FFFFFF'))
      .attributeModifier(this.commonMod())
    } else if (this.node.type === 'stamp') {
      Stack() {
        if (this.node.stampShape === 'oval') {
          Column()
            .width('100%')
            .height('100%')
            .borderRadius(this.ticket.status === BookMarkStatus.READING
              ? this.u(10)
              : this.u((this.node.height > 0 ? this.node.height : 46) / 2))
            .border({
              width: this.u(this.ticket.status === BookMarkStatus.READ ? 2.5 : 2),
              color: resolveTicketColor(this.node.color || '@statusColor', this.ticket, '#B3352E'),
              style: this.ticket.status === BookMarkStatus.READING ? BorderStyle.Dashed : BorderStyle.Solid
            })
          if (this.ticket.status === BookMarkStatus.READ) {
            Column()
              .width(this.u((this.node.width > 0 ? this.node.width : 84) - 8))
              .height(this.u((this.node.height > 0 ? this.node.height : 46) - 8))
              .borderRadius(this.u(((this.node.height > 0 ? this.node.height : 46) - 8) / 2))
              .border({
                width: this.hairline(),
                color: resolveTicketColor(this.node.color || '@statusColor', this.ticket, '#B3352E')
              })
          }
        } else if (this.node.stampShape === 'circle') {
          Column()
            .width('100%')
            .height('100%')
            .borderRadius(this.u(this.node.size / 2))
            .border({
              width: this.u(this.ticket.status === BookMarkStatus.READ ? 2.5 : 2),
              color: resolveTicketColor(this.node.color || '@statusColor', this.ticket, '#B3352E'),
              style: this.ticket.status === BookMarkStatus.READING ? BorderStyle.Dashed : BorderStyle.Solid
            })
          if (this.ticket.status === BookMarkStatus.READ) {
            Column()
              .width(this.u(this.node.size - 8))
              .height(this.u(this.node.size - 8))
              .borderRadius(this.u((this.node.size - 8) / 2))
              .border({
                width: this.hairline(),
                color: resolveTicketColor(this.node.color || '@statusColor', this.ticket, '#B3352E')
              })
          }
        }
        Text(this.ctx.interpolate(this.node.text || '{{stampText}}'))
          .fontSize(this.u(this.node.fontSize !== 12
            ? this.node.fontSize
            : Math.max(9, (this.node.stampShape === 'oval' ? 18 : this.node.size * 0.24))))
          .fontWeight(FontWeight.Bolder)
          .letterSpacing(this.u(1.5))
          .fontColor(resolveTicketColor(this.node.color || '@statusColor', this.ticket, '#B3352E'))
          .maxLines(1)
      }
      .width(this.node.stampShape === 'circle'
        ? this.u(this.node.size)
        : (this.node.stampShape === 'oval'
          ? this.u(this.node.width > 0 ? this.node.width : 84)
          : undefined))
      .height(this.node.stampShape === 'circle'
        ? this.u(this.node.size)
        : (this.node.stampShape === 'oval'
          ? this.u(this.node.height > 0 ? this.node.height : 46)
          : undefined))
      .padding(this.node.stampShape === 'rect'
        ? { left: this.u(8), right: this.u(8), top: this.u(3), bottom: this.u(3) }
        : 0)
      .borderRadius(this.node.stampShape === 'rect' ? this.u(4) : 0)
      .border(this.node.stampShape === 'rect'
        ? {
            width: this.u(1.5),
            color: resolveTicketColor(this.node.color || '@statusColor', this.ticket, '#B3352E')
          }
        : undefined)
      .rotate({ angle: this.node.rotate !== 0 ? this.node.rotate : -10 })
      .opacity(this.node.opacity < 1 ? this.node.opacity : 0.88)
      .hitTestBehavior(HitTestMode.None)
      .attributeModifier(this.commonMod(true))
    } else if (this.node.type === 'logTable') {
      Column({ space: 0 }) {
        Row() {
          Text('日期')
            .fontSize(this.u(this.node.fixedRows > 0 ? 11 : 9))
            .letterSpacing(this.u(this.node.fixedRows > 0 ? 2 : 0))
            .fontColor(resolveTicketColor(this.node.headerColor, this.ticket, '#6D5229'))
            .textAlign(this.node.fixedRows > 0 ? TextAlign.Center : TextAlign.Start)
            .padding(this.node.fixedRows > 0 ? { top: this.u(4), bottom: this.u(4) } : 0)
            .layoutWeight(1)
          Text(this.node.fixedRows > 0 ? '时长' : '当日')
            .fontSize(this.u(this.node.fixedRows > 0 ? 11 : 9))
            .letterSpacing(this.u(this.node.fixedRows > 0 ? 2 : 0))
            .fontColor(resolveTicketColor(this.node.headerColor, this.ticket, '#6D5229'))
            .textAlign(this.node.fixedRows > 0 ? TextAlign.Center : TextAlign.End)
            .padding(this.node.fixedRows > 0 ? { top: this.u(4), bottom: this.u(4) } : 0)
            .width(this.node.fixedRows > 0 ? undefined : this.u(68))
            .layoutWeight(this.node.fixedRows > 0 ? 1 : 0)
          Text('累计')
            .fontSize(this.u(this.node.fixedRows > 0 ? 11 : 9))
            .letterSpacing(this.u(this.node.fixedRows > 0 ? 2 : 0))
            .fontColor(resolveTicketColor(this.node.headerColor, this.ticket, '#6D5229'))
            .textAlign(this.node.fixedRows > 0 ? TextAlign.Center : TextAlign.End)
            .padding(this.node.fixedRows > 0 ? { top: this.u(4), bottom: this.u(4) } : 0)
            .width(this.node.fixedRows > 0 ? undefined : this.u(68))
            .layoutWeight(this.node.fixedRows > 0 ? 1 : 0)
        }
        .width('100%')
        .padding(this.node.fixedRows > 0 ? 0 : { bottom: this.u(4) })
        .border({
          width: { bottom: this.u(this.node.fixedRows > 0 ? 1.5 : 1) },
          color: resolveTicketColor(this.node.borderColor || this.node.lineColor, this.ticket, '#8B6A35')
        })

        ForEach(this.logRows(), (day: TicketDay, idx: number) => {
          Row() {
            Text(day.dayKey
              ? (this.node.fixedRows > 0 ? ReadingTicketRules.shortDate(day.dayKey) : ReadingTicketRules.dottedDate(day.dayKey))
              : '')
              .fontSize(this.u(this.node.fixedRows > 0 ? 11.5 : 10))
              .fontWeight(this.node.fixedRows > 0 ? FontWeight.Medium : FontWeight.Normal)
              .fontColor(this.isFinishRow(day)
                ? '#B3352E'
                : resolveTicketColor(this.node.dateColor, this.ticket, '#5A2D82'))
              .fontFeature('"tnum" 1')
              .rotate({ angle: this.node.stampTilt ? STAMP_TILTS[idx % STAMP_TILTS.length] : 0 })
              .textAlign(this.node.fixedRows > 0 ? TextAlign.Center : TextAlign.Start)
              .layoutWeight(1)
            Text(day.durationMs > 0 ? ReadingTicketRules.durationValue(day.durationMs).join(' ').trim() : '')
              .fontSize(this.u(this.node.fixedRows > 0 ? 11.5 : 10))
              .fontColor(resolveTicketColor(this.node.color, this.ticket, '#2C2112'))
              .fontFeature('"tnum" 1')
              .textAlign(this.node.fixedRows > 0 ? TextAlign.Center : TextAlign.End)
              .width(this.node.fixedRows > 0 ? undefined : this.u(68))
              .layoutWeight(this.node.fixedRows > 0 ? 1 : 0)
              .height(this.node.fixedRows > 0 ? '100%' : undefined)
              .border(this.node.fixedRows > 0
                ? {
                    width: { left: this.hairline(), right: this.hairline() },
                    color: resolveTicketColor(this.node.lineColor, this.ticket, '#C4A56F')
                  }
                : undefined)
            Text(this.isFinishRow(day)
              ? '读完'
              : (day.cumulativeMs > 0 ? ReadingTicketRules.durationValue(day.cumulativeMs).join(' ').trim() : ''))
              .fontSize(this.u(this.node.fixedRows > 0 ? 11 : 10))
              .fontWeight(this.isFinishRow(day) ? FontWeight.Bold : FontWeight.Normal)
              .fontColor(this.isFinishRow(day)
                ? '#B3352E'
                : resolveTicketColor(this.node.color, this.ticket, '#4A3518'))
              .fontFeature('"tnum" 1')
              .textAlign(this.node.fixedRows > 0 ? TextAlign.Center : TextAlign.End)
              .width(this.node.fixedRows > 0 ? undefined : this.u(68))
              .layoutWeight(this.node.fixedRows > 0 ? 1 : 0)
          }
          .width('100%')
          .height(this.node.fixedRows > 0 ? this.u(25) : undefined)
          .padding(this.node.fixedRows > 0 ? 0 : { top: this.u(4), bottom: this.u(4) })
          .border({
            width: { top: (this.node.fixedRows > 0 && idx > 0) ? this.hairline() : 0, bottom: this.node.fixedRows > 0 ? 0 : this.u(0.5) },
            color: resolveTicketColor(this.node.lineColor, this.ticket, '#C4A56F')
          })
        }, (day: TicketDay, idx: number) => `${idx}:${day.dayKey}:${day.durationMs}`)
      }
      .width('100%')
      .attributeModifier(this.commonMod())
    } else if (this.node.type === 'heatmap') {
      Column({ space: this.u(this.node.columns > 7 ? 3 : 4) }) {
        ForEach(this.heatWeeks(), (week: number[], rIdx: number) => {
          Row({ space: this.u(this.node.columns > 7 ? 3 : 4) }) {
            ForEach(week, (level: number, cIdx: number) => {
              Column()
                .layoutWeight(1)
                .aspectRatio(1)
                .borderRadius(this.u(this.node.columns > 7 ? 2 : 3))
                .backgroundColor(this.heatPalette()[Math.max(0, Math.min(4, level))])
            }, (level: number, cIdx: number) => `${rIdx}:${cIdx}:${level}`)
          }
          .width('100%')
        }, (week: number[], rIdx: number) => `${week.length}:${rIdx}:${week.join('')}`)
      }
      .width('100%')
      .attributeModifier(this.commonMod())
    }
  }
}

@Component
export struct PluginTicketTemplateView {
  ticket: ReadingTicket = new ReadingTicket();
  back: ReadingTicketBack | null = null;
  style: ResolvedPluginTicketStyle = new ResolvedPluginTicketStyle();
  doc: TicketTemplateDoc = new TicketTemplateDoc();
  @Prop cardWidth: number = TICKET_DESIGN_WIDTH;
  @Prop fixedHeight: number = 0;
  @Prop renderSig: string = '';
  @Prop notchColor: string = '#F5F5F5';
  @Prop srCover: string = '';
  @Prop originalCover: boolean = false;
  @Prop coverDecodeWidth: number = 320;
  onReadyCover: (url: ResourceStr) => void = (_url: ResourceStr): void => {};

  aboutToAppear(): void {
    PluginTicketStyleBridge.ensureFontsRegistered(this.getUIContext(), this.style);
  }

  private buildCtx(): TicketTemplateContext {
    let backInput: TicketTemplateBackInput | null = null;
    if (this.back) {
      backInput = new TicketTemplateBackInput();
      backInput.quote = this.back.quote;
      backInput.annotationCount = this.back.annotationCount;
      backInput.calendar = this.back.calendar;
      backInput.calendarEndKey = this.back.calendarEndKey;
    }
    return TicketTemplateContext.build(this.ticket, this.style.settings, backInput);
  }

  private bgFitOf(raw: string): ImageFit {
    if (raw === 'contain') return ImageFit.Contain;
    if (raw === 'fill') return ImageFit.Fill;
    return ImageFit.Cover;
  }

  private resolvedBgUri(): string {
    return this.doc.backgroundImage
      ? PluginTicketStyleBridge.resolveAssetUri(this.style.installDir, this.doc.backgroundImage)
      : '';
  }

  build() {
    Stack({ alignContent: Alignment.TopStart }) {
      if (this.doc.backgroundFit !== 'tile' && this.resolvedBgUri()) {
        Image(this.resolvedBgUri())
          .width('100%')
          .height(this.fixedHeight > 0 ? this.fixedHeight : '100%')
          .objectFit(this.bgFitOf(this.doc.backgroundFit))
          .hitTestBehavior(HitTestMode.None)
      }
      PluginTicketNodeView({
        node: this.doc.root,
        ticket: this.ticket,
        back: this.back,
        ctx: this.buildCtx(),
        style: this.style,
        cardWidth: this.cardWidth,
        renderSig: `${this.renderSig}:${this.style.revisionKey}`,
        notchColor: this.notchColor,
        srCover: this.srCover,
        originalCover: this.originalCover,
        coverDecodeWidth: this.coverDecodeWidth,
        onReadyCover: this.onReadyCover
      })
        .width('100%')
        .height(this.fixedHeight > 0 ? this.fixedHeight : undefined)
    }
    .width(this.cardWidth)
    .height(this.fixedHeight > 0 ? this.fixedHeight : undefined)
    .backgroundColor(resolveTicketColor(this.doc.backgroundColor, this.ticket, '#F7F1E3', this.notchColor))
    .backgroundImage(this.doc.backgroundFit === 'tile' && this.resolvedBgUri() ? this.resolvedBgUri() : undefined,
      ImageRepeat.XY)
    .backgroundImageSize(this.doc.backgroundFit === 'tile' && this.resolvedBgUri() ? { width: 96, height: 96 } : undefined)
  }
}
