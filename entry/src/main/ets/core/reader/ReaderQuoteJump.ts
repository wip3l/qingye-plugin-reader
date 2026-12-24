import { BookAnnotation, BookAnnotationAnchor } from '../../model/reader/BookAnnotation';
import { ReaderInvisibleText } from './ReaderInvisibleText';

/** 打开书后要跳到的一句话。 */
export class ReaderQuoteTarget {
  bookUrl: string = '';
  chapterIndex: number = 0;
  text: string = '';
  /** 前后各十几个字，同样的话出现几次时用来认是哪一处。 */
  prefix: string = '';
  suffix: string = '';
  /** 大概在章内哪个字符，-1 不知道。 */
  startOffset: number = -1;
  requestedAt: number = 0;

  /** 在排版用的整章源文本里找，返回 [起, 止)；找不到返回 null。 */
  locate(source: string): number[] | null {
    const annotation = new BookAnnotation();
    annotation.quote = this.text;
    annotation.prefix = this.prefix;
    annotation.suffix = this.suffix;
    annotation.start = Math.max(0, this.startOffset);
    annotation.end = annotation.start + this.text.length;
    return BookAnnotationAnchor.resolve(annotation, source) ?? this.locateLoosely(source);
  }

  /** 不同版本常常只差标点和空白：只比文字再找一遍。太短的不找，免得跳到不相干的地方。 */
  private locateLoosely(source: string): number[] | null {
    const quote = ReaderQuoteTarget.lettersOf(this.text);
    if (quote.length < 8) return null;
    // 标记换成等长空白，位置不变。
    const blanked = source.replace(/\[\[LEGADO_[^\]]*\]\]/g, (marker: string): string => ' '.repeat(marker.length));
    const offsets: number[] = [];
    const letters = ReaderQuoteTarget.lettersOf(blanked, offsets);
    const prefix = ReaderQuoteTarget.lettersOf(this.prefix);
    const suffix = ReaderQuoteTarget.lettersOf(this.suffix);
    let best = -1;
    let bestScore = -1;
    let found = letters.indexOf(quote);
    for (let count = 0; found >= 0 && count < 256; count++) {
      let score = 0;
      while (score < prefix.length && found - score > 0 &&
        prefix.charAt(prefix.length - 1 - score) === letters.charAt(found - 1 - score)) score++;
      let after = 0;
      while (after < suffix.length && suffix.charAt(after) === letters.charAt(found + quote.length + after)) after++;
      if (score + after > bestScore) {
        best = found;
        bestScore = score + after;
      }
      found = letters.indexOf(quote, found + 1);
    }
    return best < 0 ? null : [offsets[best], offsets[best + quote.length - 1] + 1];
  }

  private static lettersOf(value: string, offsets: number[] | null = null): string {
    const chars: string[] = [];
    for (let index = 0; index < value.length; index++) {
      const char = value.charAt(index);
      if (ReaderInvisibleText.isInvisible(char) || ReaderQuoteTarget.IGNORED.test(char)) continue;
      chars.push(char);
      if (offsets) offsets.push(index);
    }
    return chars.join('');
  }

  private static readonly IGNORED: RegExp =
    /[\s!-\/:-@\[-`{-~、。，．：；！？…—–―·‧・“”‘’「」『』《》〈〉【】〔〕（）［］｛｝＂＇｀〜～｜／＼]/;
}

/**
 * 插件打开书时指定的那句话（bookshelf.openBook 的 quote）。书可能还没打开、压在插件整页下面，或正开着：
 * 都先记在这里，由那本书的阅读页在正文就绪、重新露出来或收到通知时取走。
 */
export class ReaderQuoteJump {
  /** 书一直没打开成的，过了这么久就不再跳。 */
  private static readonly EXPIRE_MS: number = 60000;
  private static pending: ReaderQuoteTarget | null = null;
  private static listeners: Map<string, () => void> = new Map<string, () => void>();

  static request(target: ReaderQuoteTarget): void {
    target.requestedAt = Date.now();
    ReaderQuoteJump.pending = target;
  }

  /** 取走了却没跳成：放回去等下一次。这期间又有新的要求时以新的为准。 */
  static putBack(target: ReaderQuoteTarget): void {
    if (!ReaderQuoteJump.pending) ReaderQuoteJump.pending = target;
  }

  /** 正开着的阅读页不会重新载入，通知它来取。 */
  static notify(): void {
    for (const listener of Array.from(ReaderQuoteJump.listeners.values())) listener();
  }

  /** 有没有等着这本书来取的。 */
  static has(bookUrl: string): boolean {
    const target = ReaderQuoteJump.pending;
    return !!target && !!bookUrl && target.bookUrl === bookUrl &&
      Date.now() - target.requestedAt <= ReaderQuoteJump.EXPIRE_MS;
  }

  static cancel(): void {
    ReaderQuoteJump.pending = null;
  }

  static take(bookUrl: string): ReaderQuoteTarget | null {
    const target = ReaderQuoteJump.has(bookUrl) ? ReaderQuoteJump.pending : null;
    if (target) ReaderQuoteJump.pending = null;
    return target;
  }

  static subscribe(owner: string, listener: () => void): void {
    ReaderQuoteJump.listeners.set(owner, listener);
  }

  static unsubscribe(owner: string): void {
    ReaderQuoteJump.listeners.delete(owner);
  }
}
