import { ReaderInvisibleText } from './ReaderInvisibleText';
import { ReaderParagraphFormat } from './ReaderParagraphIndent';

/**
 * 正文里看得见的字，连同每个字在原文里的位置。空白、不可见字符、宿主标记（图片、段评入口）和处理时的占位符都不算：
 * 合并断行、段首缩进、量图片尺寸只动这些，按“第几个字”记位置就不受影响。
 */
export class ReaderSolidText {
  private static readonly MARKER: RegExp =
    /\[\[(?:LEGADO_READER_ACTION[^\]]*|LEGADO_EPUB_IMAGE:[^\]]*)\]\]|\uE000QYM_\d+_\uE001/g;

  text: string = '';
  /** 每个字在原文里的下标。 */
  offsets: number[] = [];
  /** 每个有字的行，第一个字的序号。 */
  heads: number[] = [];
  /** 与 heads 对应的行首在原文里的下标。 */
  lineStarts: number[] = [];

  static of(source: string): ReaderSolidText {
    const result = new ReaderSolidText();
    const parts: string[] = [];
    let lineStart = 0;
    let fresh = true;
    const append = (from: number, to: number): void => {
      let runStart = -1;
      for (let at = from; at < to; at++) {
        const code = source.charCodeAt(at);
        if (ReaderSolidText.isSolid(code)) {
          if (runStart < 0) runStart = at;
          if (fresh) {
            fresh = false;
            result.heads.push(result.offsets.length);
            result.lineStarts.push(lineStart);
          }
          result.offsets.push(at);
          continue;
        }
        if (runStart >= 0) parts.push(source.substring(runStart, at));
        runStart = -1;
        if (code === 0x0A) {
          lineStart = at + 1;
          fresh = true;
        }
      }
      if (runStart >= 0) parts.push(source.substring(runStart, to));
    };
    ReaderSolidText.MARKER.lastIndex = 0;
    let cursor = 0;
    let match = ReaderSolidText.MARKER.exec(source);
    while (match) {
      append(cursor, match.index);
      cursor = match.index + match[0].length;
      match = ReaderSolidText.MARKER.exec(source);
    }
    append(cursor, source.length);
    result.text = parts.join('');
    return result;
  }

  /** 原文下标 offset 之前有几个字。 */
  ordinalAt(offset: number): number {
    return ReaderSolidText.lowerBound(this.offsets, offset);
  }

  /** 第一个不小于 value 的下标；values 从小到大。 */
  static lowerBound(values: number[], value: number): number {
    let low = 0;
    let high = values.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (values[middle] < value) low = middle + 1;
      else high = middle;
    }
    return low;
  }

  private static isSolid(code: number): boolean {
    if ((code > 0x20 && code < 0x7F) || (code > 0x3000 && code < 0xD800)) return true;
    const char = String.fromCharCode(code);
    return char.trim() !== '' && !ReaderInvisibleText.isInvisible(char);
  }
}

/** 插件点名用某条样式规则的一段文字；起止是“第几个字”（见 ReaderSolidText），不含终点。 */
export class ReaderStyleRange {
  /** 插件的规则在宿主里的 id，见 pluginRuleKey。 */
  ruleKey: string;
  start: number;
  end: number;

  constructor(ruleKey: string, start: number, end: number) {
    this.ruleKey = ruleKey;
    this.start = start;
    this.end = end;
  }

  /** 两边的 id 都不含冒号，不同插件的规则不会撞上。 */
  static pluginRuleKey(pluginId: string, ruleId: string): string {
    return `plugin:${pluginId}:${ruleId}`;
  }
}

/**
 * 正文又被改过（后面的插件、去掉重复标题、加上章名）之后，把范围挪到新的位置。
 * 开头和结尾没变的部分按位置换算；落在改动处的，起点、终点各按前后十几个字去找，找不到就放弃，不猜。
 */
export class ReaderStyleRangeMapper {
  private static readonly CONTEXT: number = 16;
  /** 十几个字中间插进了别的（段间加译文）时，改用紧挨起点、终点的这几个字找，其余的仍算前后文。 */
  private static readonly SHORT_PIECE: number = 4;
  private static readonly MIN_EVIDENCE: number = 8;
  private static readonly MAX_CANDIDATES: number = 400;
  private from: string;
  private to: string;
  private prefix: number = 0;
  private suffix: number = 0;

  private constructor(from: string, to: string) {
    this.from = from;
    this.to = to;
    const limit = Math.min(from.length, to.length);
    while (this.prefix < limit && from.charCodeAt(this.prefix) === to.charCodeAt(this.prefix)) this.prefix++;
    while (this.suffix < limit &&
      from.charCodeAt(from.length - 1 - this.suffix) === to.charCodeAt(to.length - 1 - this.suffix)) this.suffix++;
    // 只有几个字相同（都以句号收尾）是碰巧，不算没改过；原文整个都在的除外。
    const least = Math.min(ReaderStyleRangeMapper.MIN_EVIDENCE, from.length);
    if (this.prefix < least) this.prefix = 0;
    if (this.suffix < least) this.suffix = 0;
  }

  /** before、after 是同一段正文改动前后的样子。 */
  static follow(before: string, after: string, ranges: ReaderStyleRange[]): ReaderStyleRange[] {
    if (ranges.length === 0 || before === after) return ranges;
    return ReaderStyleRangeMapper.map(ReaderSolidText.of(before).text, ReaderSolidText.of(after).text, ranges);
  }

  /** from、to 都是 ReaderSolidText.text。结果保持原来的先后，先写的先算数。 */
  static map(from: string, to: string, ranges: ReaderStyleRange[]): ReaderStyleRange[] {
    if (from === to) return ranges;
    const mapper = new ReaderStyleRangeMapper(from, to);
    const order = ranges.map((_: ReaderStyleRange, index: number): number => index)
      .sort((left: number, right: number): number => ranges[left].start - ranges[right].start || left - right);
    const mapped: (ReaderStyleRange | null)[] = ranges.map((): ReaderStyleRange | null => null);
    let cursor = 0;
    for (const index of order) {
      const range = ranges[index];
      if (mapper.inPlace(range)) {
        mapped[index] = range;
        cursor = range.start;
        continue;
      }
      const start = mapper.startOf(range, cursor);
      if (start < 0) continue;
      const end = mapper.endOf(range, start);
      if (end <= start || end - start > (range.end - range.start) * 3 + 64) continue;
      mapped[index] = new ReaderStyleRange(range.ruleKey, start, end);
      cursor = start;
    }
    return mapped.filter((item: ReaderStyleRange | null): boolean => item !== null) as ReaderStyleRange[];
  }

  /** 总字数没变、这一处连同前后文大半对得上：是逐字替换（换掉个别字），位置照旧。 */
  private inPlace(range: ReaderStyleRange): boolean {
    if (this.from.length !== this.to.length) return false;
    const start = Math.max(0, range.start - ReaderStyleRangeMapper.CONTEXT);
    const end = Math.min(this.from.length, range.end + ReaderStyleRangeMapper.CONTEXT);
    let same = 0;
    for (let index = start; index < end; index++) {
      if (this.from.charCodeAt(index) === this.to.charCodeAt(index)) same++;
    }
    return same * 5 >= (end - start) * 3;
  }

  private startOf(range: ReaderStyleRange, cursor: number): number {
    const kept = this.keptAt(range.start);
    if (kept >= 0) return kept;
    const head = this.from.substring(range.start, Math.min(range.end, range.start + ReaderStyleRangeMapper.CONTEXT));
    const at = this.search(head, range.start, cursor);
    return at >= 0 || head.length <= ReaderStyleRangeMapper.SHORT_PIECE ? at :
      this.search(head.substring(0, ReaderStyleRangeMapper.SHORT_PIECE), range.start, cursor);
  }

  private endOf(range: ReaderStyleRange, start: number): number {
    const kept = this.keptAt(range.end - 1);
    if (kept >= 0) return kept + 1;
    const length = Math.min(range.end - range.start, ReaderStyleRangeMapper.CONTEXT);
    const at = this.search(this.from.substring(range.end - length, range.end), range.end - length, start);
    if (at >= 0) return at + length;
    const short = ReaderStyleRangeMapper.SHORT_PIECE;
    if (length <= short) return -1;
    const near = this.search(this.from.substring(range.end - short, range.end), range.end - short, start);
    return near < 0 ? -1 : near + short;
  }

  /** 第 index 个字在没改动的开头或结尾里时，它的新序号；否则 -1。两头都算时跟着相同部分更长的那头。 */
  private keptAt(index: number): number {
    const atStart = index < this.prefix;
    const atEnd = index >= this.from.length - this.suffix;
    if (atStart && (!atEnd || this.prefix > this.suffix)) return index;
    return atEnd ? index + this.to.length - this.from.length : -1;
  }

  /** 从 cursor 起找 piece（原在 at 处），取前后文对得上最多的一处；证据不够时返回 -1。 */
  private search(piece: string, at: number, cursor: number): number {
    let best = -1;
    let bestScore = -1;
    const full = Math.min(ReaderStyleRangeMapper.CONTEXT, at) +
      Math.min(ReaderStyleRangeMapper.CONTEXT, this.from.length - at - piece.length);
    let found = this.to.indexOf(piece, cursor);
    for (let count = 0; found >= 0 && count < ReaderStyleRangeMapper.MAX_CANDIDATES; count++) {
      const score = this.contextScore(at, found, piece.length);
      if (score > bestScore) {
        best = found;
        bestScore = score;
        if (score >= full) break;
      }
      found = this.to.indexOf(piece, found + 1);
    }
    return bestScore + piece.length >= ReaderStyleRangeMapper.MIN_EVIDENCE ? best : -1;
  }

  private contextScore(at: number, found: number, length: number): number {
    let before = 0;
    while (before < ReaderStyleRangeMapper.CONTEXT && at - before > 0 && found - before > 0 &&
      this.from.charCodeAt(at - before - 1) === this.to.charCodeAt(found - before - 1)) before++;
    let after = 0;
    while (after < ReaderStyleRangeMapper.CONTEXT && at + length + after < this.from.length &&
      found + length + after < this.to.length &&
      this.from.charCodeAt(at + length + after) === this.to.charCodeAt(found + length + after)) after++;
    return before + after;
  }
}

/** 落到某份文本里的一段，不跨行；起止是文本下标。 */
export class ReaderPlacedStyleRange {
  ruleKey: string = '';
  start: number = 0;
  end: number = 0;
  /** 从这一行的第一个字开始：段首缩进、对齐对这一段生效。 */
  head: boolean = false;
  /** 第一个字的序号，只加减空白后不变。 */
  solid: number = 0;
  lineStart: number = 0;
}

/** 一章的范围落到某份文本里的结果。 */
export class ReaderPlacedStyleRanges {
  source: string = '';
  /** 排版缓存键用：范围变了，同样的文字也要重排。 */
  identity: string = '';
  items: ReaderPlacedStyleRange[] = [];

  /** 各段另设的缩进、对齐，键是行首下标；同一段先写的先算数。 */
  paragraphFormats(rules: Map<string, ReaderParagraphFormat>): Map<number, ReaderParagraphFormat> {
    return this.formatsBy(rules, (item: ReaderPlacedStyleRange): number => item.lineStart);
  }

  /** 按顺序逐行问这一行另设的排法（ReaderTextNormalizer.indentChapterBody 的 placedOf）；都没有时返回 null。 */
  lineFormats(rules: Map<string, ReaderParagraphFormat>): ((line: string) => ReaderParagraphFormat | null) | null {
    // 按字的序号认行：缩进那一步会先规整一遍换行，下标可能对不上。
    const formats = this.formatsBy(rules, (item: ReaderPlacedStyleRange): number => item.solid);
    if (formats.size === 0) return null;
    let passed = 0;
    return (line: string): ReaderParagraphFormat | null => {
      const count = ReaderSolidText.of(line).offsets.length;
      const format = count > 0 ? formats.get(passed) ?? null : null;
      passed += count;
      return format;
    };
  }

  private formatsBy(rules: Map<string, ReaderParagraphFormat>, keyOf: (item: ReaderPlacedStyleRange) => number):
    Map<number, ReaderParagraphFormat> {
    const result = new Map<number, ReaderParagraphFormat>();
    for (const item of this.items) {
      const format = item.head ? rules.get(item.ruleKey) : undefined;
      if (!format) continue;
      const known = result.get(keyOf(item));
      result.set(keyOf(item), known ? known.filledBy(format) : format);
    }
    return result;
  }
}

class ReaderStyleRangeChapter {
  bookUrl: string = '';
  chapterIndex: number = -1;
  content: string = '';
  identity: string = '';
  ranges: ReaderStyleRange[] = [];
  placements: ReaderPlacedStyleRanges[] = [];
}

/**
 * 正文处理插件返回的样式范围（styleRanges），进程内按“这一章准备好的正文”登记：正文换了就对不上，范围自然不用。
 * 条数与 ReaderPreparedContentCache 相当，缓存里还在的正文，范围也还在。
 */
export class ReaderStyleRanges {
  private static readonly MAX_CHAPTERS: number = 40;
  private static readonly MAX_CHARS: number = 3000000;
  private static readonly MAX_PLACEMENTS: number = 3;
  private static chapters: ReaderStyleRangeChapter[] = [];

  /** ranges 为空表示这份正文没有点名样式；和上次一样时保留原来那份。 */
  static set(bookUrl: string, chapterIndex: number, content: string, ranges: ReaderStyleRange[]): void {
    const identity = ReaderStyleRanges.identityOf(ranges);
    const known = ReaderStyleRanges.find(bookUrl, chapterIndex, content);
    if ((known ? known.identity : '') === identity) return;
    ReaderStyleRanges.chapters = ReaderStyleRanges.chapters.filter((item: ReaderStyleRangeChapter): boolean =>
      item !== known);
    if (ranges.length === 0) return;
    const chapter = new ReaderStyleRangeChapter();
    chapter.bookUrl = bookUrl;
    chapter.chapterIndex = chapterIndex;
    chapter.content = content;
    chapter.identity = identity;
    chapter.ranges = ranges;
    ReaderStyleRanges.chapters.unshift(chapter);
    let chars = 0;
    ReaderStyleRanges.chapters = ReaderStyleRanges.chapters.filter((item: ReaderStyleRangeChapter, index: number): boolean => {
      chars += item.content.length;
      return index === 0 || (index < ReaderStyleRanges.MAX_CHAPTERS && chars <= ReaderStyleRanges.MAX_CHARS);
    });
  }

  /** 这份正文的范围；没有时为空串。同样的正文换了一组范围时跟着变。 */
  static identity(bookUrl: string, chapterIndex: number, content: string): string {
    return ReaderStyleRanges.find(bookUrl, chapterIndex, content)?.identity ?? '';
  }

  /** 把 content 的范围落到 text（由它排出来的文本）里。没有范围时返回 null。 */
  static locate(bookUrl: string, chapterIndex: number, content: string, text: string): ReaderPlacedStyleRanges | null {
    const chapter = ReaderStyleRanges.find(bookUrl, chapterIndex, content);
    if (!chapter) return null;
    const placed = new ReaderPlacedStyleRanges();
    placed.source = text;
    placed.identity = chapter.identity;
    const target = ReaderSolidText.of(text);
    const mapped = ReaderStyleRangeMapper.map(ReaderSolidText.of(chapter.content).text, target.text, chapter.ranges);
    for (const range of mapped) ReaderStyleRanges.split(target, range, placed.items);
    return placed;
  }

  /** 与 locate 相同并记住结果，之后只凭 source（排版用的整章文本）就能用 placedFor 取到。 */
  static place(bookUrl: string, chapterIndex: number, content: string, source: string): void {
    const chapter = ReaderStyleRanges.find(bookUrl, chapterIndex, content);
    if (!chapter || chapter.placements.some((item: ReaderPlacedStyleRanges): boolean => item.source === source)) return;
    const placed = ReaderStyleRanges.locate(bookUrl, chapterIndex, content, source);
    if (placed) chapter.placements = [placed].concat(chapter.placements).slice(0, ReaderStyleRanges.MAX_PLACEMENTS);
  }

  /** 已经用 place 落好的那份；source 是排版用的整章文本。 */
  static placedFor(bookUrl: string, chapterIndex: number, source: string): ReaderPlacedStyleRanges | null {
    for (const chapter of ReaderStyleRanges.chapters) {
      if (chapter.chapterIndex !== chapterIndex || chapter.bookUrl !== bookUrl) continue;
      const placed = chapter.placements.find((item: ReaderPlacedStyleRanges): boolean => item.source === source);
      if (placed) return placed;
    }
    return null;
  }

  /** 检查脚本用。 */
  static clear(): void {
    ReaderStyleRanges.chapters = [];
  }

  private static find(bookUrl: string, chapterIndex: number, content: string): ReaderStyleRangeChapter | null {
    return ReaderStyleRanges.chapters.find((item: ReaderStyleRangeChapter): boolean =>
      item.chapterIndex === chapterIndex && item.bookUrl === bookUrl && item.content === content) ?? null;
  }

  private static split(target: ReaderSolidText, range: ReaderStyleRange, out: ReaderPlacedStyleRange[]): void {
    let line = ReaderSolidText.lowerBound(target.heads, range.start + 1) - 1;
    let start = range.start;
    while (start < range.end && line >= 0 && line < target.heads.length) {
      const next = line + 1 < target.heads.length ? target.heads[line + 1] : target.offsets.length;
      const end = Math.min(range.end, next);
      const item = new ReaderPlacedStyleRange();
      item.ruleKey = range.ruleKey;
      item.start = target.offsets[start];
      item.end = target.offsets[end - 1] + 1;
      item.head = start === target.heads[line];
      item.solid = start;
      item.lineStart = target.lineStarts[line];
      out.push(item);
      start = end;
      line++;
    }
  }

  private static identityOf(ranges: ReaderStyleRange[]): string {
    if (ranges.length === 0) return '';
    let hash = 0;
    for (const range of ranges) {
      const text = `${range.ruleKey}|${range.start}|${range.end};`;
      for (let index = 0; index < text.length; index++) hash = ((hash * 31) + text.charCodeAt(index)) & 0x7fffffff;
    }
    return `s${ranges.length}_${hash}`;
  }
}
