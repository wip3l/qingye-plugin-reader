import { ReaderInvisibleText } from '../../core/reader/ReaderInvisibleText';

/**
 * 正文划线（可带笔记）。位置记在章节正文（净化、替换后的分页源文本）里，同时存选中原文和前后文，
 * 章节文本变化（改净化规则、重新下载、换源）后按原文重新找位置，见 BookAnnotationAnchor。
 */
export class BookAnnotation {
  id: number = 0;
  bookUrl: string = '';
  bookName: string = '';
  chapterIndex: number = 0;
  chapterName: string = '';
  /** 章节源文本里的起止下标（左闭右开）。 */
  start: number = 0;
  end: number = 0;
  quote: string = '';
  prefix: string = '';
  suffix: string = '';
  /** '#RRGGBB'。 */
  color: string = BookAnnotationStyles.DEFAULT_COLOR;
  style: string = BookAnnotationStyles.SOLID;
  note: string = '';
  /** 收进“我的摘录”。删书时摘录留着，书再加回书架还能跳回原文。 */
  excerpt: boolean = false;
  /** 由哪个插件创建；用户自己划的为空。用户改了颜色、笔记后仍记着来源。 */
  sourcePluginId: string = '';
  /** 不透明度 0.1–1；背景色样式在原有的淡色基础上再乘。 */
  opacity: number = 1;
  /** 线宽（vp）；0 为跟随字号的默认粗细。 */
  lineWidth: number = 0;
  /** 插件画的装饰线可以不进划线列表和统计；写了笔记或收进摘录后照常列出，见 isListed。 */
  listed: boolean = true;
  /** 插件要求写了笔记也不列出（笔记是插件带来的，不是读者的）；读者改过或收进摘录后照常列出。 */
  hidden: boolean = false;
  /** 插件画的线被读者改过（颜色、样式、笔记、摘录）；插件重画时据此保留。 */
  userEdited: boolean = false;
  createTime: number = 0;
  updateTime: number = 0;

  clone(): BookAnnotation {
    const copy = new BookAnnotation();
    copy.id = this.id;
    copy.bookUrl = this.bookUrl;
    copy.bookName = this.bookName;
    copy.chapterIndex = this.chapterIndex;
    copy.chapterName = this.chapterName;
    copy.start = this.start;
    copy.end = this.end;
    copy.quote = this.quote;
    copy.prefix = this.prefix;
    copy.suffix = this.suffix;
    copy.color = this.color;
    copy.style = this.style;
    copy.note = this.note;
    copy.excerpt = this.excerpt;
    copy.sourcePluginId = this.sourcePluginId;
    copy.opacity = this.opacity;
    copy.lineWidth = this.lineWidth;
    copy.listed = this.listed;
    copy.hidden = this.hidden;
    copy.userEdited = this.userEdited;
    copy.createTime = this.createTime;
    copy.updateTime = this.updateTime;
    return copy;
  }

  /** 读者在划线面板、摘录页里动过这条线：插件画的从此算读者留下的。 */
  static markUserEdited(annotation: BookAnnotation): void {
    if (!annotation.sourcePluginId) return;
    annotation.userEdited = true;
    annotation.hidden = false;
  }

  static isListed(annotation: BookAnnotation): boolean {
    return annotation.excerpt || !annotation.hidden && (annotation.listed || annotation.note.trim().length > 0);
  }
}

export class BookAnnotationStyles {
  static readonly SOLID: string = 'solid';
  static readonly WAVY: string = 'wavy';
  static readonly DASHED: string = 'dashed';
  static readonly BACKGROUND: string = 'bg';
  static readonly TEXT: string = 'text';
  static readonly ALL: string[] = ['solid', 'wavy', 'dashed', 'bg', 'text'];
  static readonly DEFAULT_COLOR: string = '#3B82F6';
  static readonly PRESET_COLORS: string[] = [
    '#EF4444', '#22C55E', '#3B82F6', '#A855F7', '#F97316', '#EC4899', '#14B8A6', '#9A4F1A'
  ];

  static normalizeStyle(style: string): string {
    return BookAnnotationStyles.ALL.indexOf(style) >= 0 ? style : BookAnnotationStyles.SOLID;
  }

  static normalizeColor(color: string): string {
    const text = (color || '').trim();
    return /^#[0-9a-fA-F]{6}$/.test(text) ? text.toUpperCase() : BookAnnotationStyles.DEFAULT_COLOR;
  }

  /**
   * 插件给的颜色：'#RRGGBB'、'#RRGGBBAA'（透明度在末尾，与 CSS 一致）、rgb() 与 rgba()。
   * 返回 ['#RRGGBB', 不透明度]，认不出时为默认颜色、不透明。
   */
  static parseColor(color: string): [string, number] {
    const text = (color || '').trim();
    const hex = /^#([0-9a-fA-F]{6})([0-9a-fA-F]{2})?$/.exec(text);
    if (hex) return [`#${hex[1].toUpperCase()}`, hex[2] === undefined ? 1 : parseInt(hex[2], 16) / 255];
    const rgb = /^rgba?\(\s*(\d{1,3})\s*[,\s]\s*(\d{1,3})\s*[,\s]\s*(\d{1,3})\s*(?:[,/]\s*(\d*\.?\d+)(%?)\s*)?\)$/i.exec(text);
    if (!rgb) return [BookAnnotationStyles.DEFAULT_COLOR, 1];
    const channels = [rgb[1], rgb[2], rgb[3]].map((part: string): string =>
      Math.min(255, Number(part)).toString(16).padStart(2, '0'));
    const alpha = rgb[4] === undefined ? 1 : Number(rgb[4]) / (rgb[5] ? 100 : 1);
    return [`#${channels.join('').toUpperCase()}`, alpha];
  }

  static normalizeOpacity(value: number): number {
    return Number.isFinite(value) && value > 0 ? Math.round(Math.max(0.1, Math.min(1, value)) * 100) / 100 : 1;
  }

  static normalizeLineWidth(value: number): number {
    return Number.isFinite(value) && value > 0 ? Math.round(Math.max(0.5, Math.min(4, value)) * 100) / 100 : 0;
  }

  static label(style: string): string {
    switch (style) {
      case 'wavy': return '波浪线';
      case 'dashed': return '虚线';
      case 'bg': return '背景色';
      case 'text': return '字体色';
      default: return '单实线';
    }
  }

  /** 不透明 ARGB。 */
  static argb(color: string): number {
    const normalized = BookAnnotationStyles.normalizeColor(color);
    return (0xFF000000 | parseInt(normalized.substring(1), 16)) >>> 0;
  }
}

/** 一条划线在某章当前文本里解析出的位置。 */
export class BookAnnotationRange {
  annotation: BookAnnotation;
  start: number;
  end: number;

  constructor(annotation: BookAnnotation, start: number, end: number) {
    this.annotation = annotation;
    this.start = start;
    this.end = end;
  }
}

export class BookAnnotationCompactText {
  text: string = '';
  offsets: number[] = [];
}

/** 去掉宿主标记后的正文，以及每一段在原文里的起点。 */
class BookAnnotationPlainText {
  source: string = '';
  text: string = '';
  /** 依次为 [去标记后的起点, 原文起点]。 */
  segments: number[][] = [];

  sourceOffset(offset: number): number {
    let low = 0;
    let high = this.segments.length - 1;
    while (low < high) {
      const middle = (low + high + 1) >> 1;
      if (this.segments[middle][0] <= offset) low = middle;
      else high = middle - 1;
    }
    return this.segments[low][1] + offset - this.segments[low][0];
  }
}

export class BookAnnotationAnchor {
  static readonly CONTEXT_LENGTH: number = 16;
  private static readonly MAX_CANDIDATES: number = 256;
  /** 正文里的插图与互动标记，以及插件处理正文时看到的对应占位符。都不是正文文字，找位置时跳过。 */
  private static readonly MARKER_RE: RegExp = /\[\[LEGADO_[^\]]*\]\]|\uE000QYM_\d+_\uE001/g;
  private static plainCache: BookAnnotationPlainText | null = null;

  static stripMarkers(value: string): string {
    return value.replace(BookAnnotationAnchor.MARKER_RE, '');
  }

  /** 一章里的划线连着定位，只去一次标记。 */
  private static plainOf(source: string): BookAnnotationPlainText {
    const cached = BookAnnotationAnchor.plainCache;
    if (cached && cached.source === source) return cached;
    const plain = new BookAnnotationPlainText();
    plain.source = source;
    const parts: string[] = [];
    let length = 0;
    let cursor = 0;
    const push = (end: number): void => {
      if (end <= cursor) return;
      plain.segments.push([length, cursor]);
      parts.push(source.substring(cursor, end));
      length += end - cursor;
    };
    for (const match of source.matchAll(BookAnnotationAnchor.MARKER_RE)) {
      push(match.index as number);
      cursor = (match.index as number) + match[0].length;
    }
    push(source.length);
    plain.text = parts.join('');
    BookAnnotationAnchor.plainCache = plain;
    return plain;
  }

  /** 按章节源文本取选中原文和前后文。 */
  static capture(annotation: BookAnnotation, source: string, start: number, end: number): void {
    const safeStart = Math.max(0, Math.min(source.length, start));
    const safeEnd = Math.max(safeStart, Math.min(source.length, end));
    annotation.start = safeStart;
    annotation.end = safeEnd;
    annotation.quote = source.substring(safeStart, safeEnd);
    annotation.prefix = source.substring(Math.max(0, safeStart - BookAnnotationAnchor.CONTEXT_LENGTH), safeStart);
    annotation.suffix = source.substring(safeEnd, Math.min(source.length, safeEnd + BookAnnotationAnchor.CONTEXT_LENGTH));
  }

  /**
   * 原位置上的文字没变就用原位置；否则在全章里找同样的原文，前后文吻合多的、离原位置近的优先。
   * 找不到返回 null，这条划线不画。
   */
  static resolve(annotation: BookAnnotation, source: string): number[] | null {
    const quote = annotation.quote;
    if (!quote || !source) return null;
    if (annotation.start >= 0 && annotation.end <= source.length &&
      source.substring(annotation.start, annotation.end) === quote) {
      return [annotation.start, annotation.end];
    }
    if (!source.includes('[[LEGADO_') && !quote.includes('\uE000QYM_')) {
      return BookAnnotationAnchor.search(annotation, source);
    }
    // 原文跨过插图、段评入口，或前后文里夹着它们：都去掉标记再比，找到后换算回来。
    const plain = BookAnnotationAnchor.plainOf(source);
    const target = annotation.clone();
    target.quote = BookAnnotationAnchor.stripMarkers(quote);
    target.prefix = BookAnnotationAnchor.stripMarkers(annotation.prefix);
    target.suffix = BookAnnotationAnchor.stripMarkers(annotation.suffix);
    if (!target.quote || !plain.text) return null;
    target.start = BookAnnotationAnchor.stripMarkers(source.substring(0, Math.max(0, annotation.start))).length;
    const range = BookAnnotationAnchor.search(target, plain.text);
    return range ? [plain.sourceOffset(range[0]), plain.sourceOffset(range[1] - 1) + 1] : null;
  }

  private static search(annotation: BookAnnotation, source: string): number[] | null {
    const quote = annotation.quote;
    let best = -1;
    let bestScore = -1;
    let bestDistance = Number.MAX_VALUE;
    let from = 0;
    for (let count = 0; count < BookAnnotationAnchor.MAX_CANDIDATES; count++) {
      const index = source.indexOf(quote, from);
      if (index < 0) break;
      const score = BookAnnotationAnchor.suffixMatch(source.substring(0, index), annotation.prefix) +
        BookAnnotationAnchor.prefixMatch(source.substring(index + quote.length), annotation.suffix);
      const distance = Math.abs(index - annotation.start);
      if (score > bestScore || (score === bestScore && distance < bestDistance)) {
        best = index;
        bestScore = score;
        bestDistance = distance;
      }
      from = index + 1;
    }
    return best >= 0 ? [best, best + quote.length] : BookAnnotationAnchor.resolveCompact(annotation, source);
  }

  /**
   * 原样找不到时，去掉空白、不可见字符并统一上下标数字后再找：
   * 文件排版里划的线存的是网页里的文字，段落之间的换行、缩进与应用排版的正文不一样。
   */
  private static resolveCompact(annotation: BookAnnotation, source: string): number[] | null {
    const quote = BookAnnotationAnchor.compact(annotation.quote);
    if (!quote.text) return null;
    const text = BookAnnotationAnchor.compact(source);
    const prefix = BookAnnotationAnchor.compact(annotation.prefix).text;
    const suffix = BookAnnotationAnchor.compact(annotation.suffix).text;
    const expected = source.length > 0 ? annotation.start / source.length * text.text.length : 0;
    let best = -1;
    let bestScore = -1;
    let from = 0;
    for (let count = 0; count < BookAnnotationAnchor.MAX_CANDIDATES; count++) {
      const index = text.text.indexOf(quote.text, from);
      if (index < 0) break;
      const score = BookAnnotationAnchor.suffixMatch(text.text.substring(0, index), prefix) +
        BookAnnotationAnchor.prefixMatch(text.text.substring(index + quote.text.length), suffix);
      if (score > bestScore || (score === bestScore && Math.abs(index - expected) < Math.abs(best - expected))) {
        best = index;
        bestScore = score;
      }
      from = index + 1;
    }
    if (best < 0) return null;
    return [text.offsets[best], text.offsets[best + quote.text.length - 1] + 1];
  }

  private static readonly SUPERSCRIPTS: string = '⁰¹²³⁴⁵⁶⁷⁸⁹';
  private static readonly SUBSCRIPTS: string = '₀₁₂₃₄₅₆₇₈₉';

  /** 紧凑文字与每个字在原文里的下标。 */
  static compact(value: string): BookAnnotationCompactText {
    const result = new BookAnnotationCompactText();
    const chars: string[] = [];
    const source = value || '';
    for (let index = 0; index < source.length; index++) {
      const char = source.charAt(index);
      if (/\s/.test(char) || ReaderInvisibleText.isInvisible(char)) continue;
      const superscript = BookAnnotationAnchor.SUPERSCRIPTS.indexOf(char);
      const subscript = BookAnnotationAnchor.SUBSCRIPTS.indexOf(char);
      chars.push(superscript >= 0 ? `${superscript}` : (subscript >= 0 ? `${subscript}` : char));
      result.offsets.push(index);
    }
    result.text = chars.join('');
    return result;
  }

  /** 一章内所有能定位的划线，按起点排序。 */
  static resolveAll(annotations: BookAnnotation[], source: string): BookAnnotationRange[] {
    const result: BookAnnotationRange[] = [];
    for (const annotation of annotations) {
      const range = BookAnnotationAnchor.resolve(annotation, source);
      if (range) result.push(new BookAnnotationRange(annotation, range[0], range[1]));
    }
    result.sort((left: BookAnnotationRange, right: BookAnnotationRange): number =>
      left.start - right.start || left.annotation.createTime - right.annotation.createTime);
    return result;
  }

  /** 去掉选区首尾的空白和换行。返回 [start, end]，空选区返回 null。 */
  static trim(source: string, start: number, end: number): number[] | null {
    let safeStart = Math.max(0, Math.min(source.length, start));
    let safeEnd = Math.max(safeStart, Math.min(source.length, end));
    const blank = (char: string): boolean => /[\s\uFFFC]/.test(char) || ReaderInvisibleText.isInvisible(char);
    while (safeStart < safeEnd && blank(source.charAt(safeStart))) safeStart++;
    while (safeEnd > safeStart && blank(source.charAt(safeEnd - 1))) safeEnd--;
    return safeEnd > safeStart ? [safeStart, safeEnd] : null;
  }

  private static suffixMatch(text: string, expected: string): number {
    let count = 0;
    while (count < expected.length && count < text.length &&
      text.charAt(text.length - 1 - count) === expected.charAt(expected.length - 1 - count)) {
      count++;
    }
    return count;
  }

  private static prefixMatch(text: string, expected: string): number {
    let count = 0;
    while (count < expected.length && count < text.length && text.charAt(count) === expected.charAt(count)) count++;
    return count;
  }
}
