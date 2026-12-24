/** 正文段首缩进的字符数；旧设置未保存此项时保持两字符。 */
export class ReaderParagraphIndent {
  static readonly DEFAULT: number = 2;

  static normalize(value: number): number {
    return Number.isFinite(value) ? Math.max(0, Math.min(4, Math.round(value))) : ReaderParagraphIndent.DEFAULT;
  }

  /** 缩进改变了正文字符偏移，按相同行内的正文位置恢复阅读锚点。 */
  static remapOffset(source: string, target: string, offset: number): number {
    if (!source || source === target) return offset;
    const sourceLines = source.split('\n');
    const targetLines = target.split('\n');
    if (sourceLines.length !== targetLines.length) return offset;
    let sourceStart = 0;
    let targetStart = 0;
    for (let index = 0; index < sourceLines.length; index++) {
      const before = sourceLines[index];
      const after = targetLines[index];
      const beforeText = before.replace(/^[\t 　]+/, '');
      const afterText = after.replace(/^[\t 　]+/, '');
      if (beforeText !== afterText) return offset;
      if (offset <= sourceStart + before.length) {
        const contentOffset = offset - sourceStart - (before.length - beforeText.length);
        return targetStart + (contentOffset < 0 ? 0 : after.length - afterText.length + contentOffset);
      }
      sourceStart += before.length + 1;
      targetStart += after.length + 1;
    }
    return target.length;
  }
}

/** 一段另设的排法；没设的那项跟随全局。 */
export class ReaderParagraphFormat {
  static readonly LEFT: string = 'left';
  static readonly CENTER: string = 'center';
  static readonly RIGHT: string = 'right';

  /** 段首缩进字符数；-1 没设。 */
  indent: number;
  /** left、center、right；空串没设。 */
  align: string;

  constructor(indent: number = -1, align: string = '') {
    this.indent = indent >= 0 ? ReaderParagraphIndent.normalize(indent) : -1;
    this.align = align;
  }

  isEmpty(): boolean {
    return this.indent < 0 && !this.align;
  }

  /** 自己没设的项用 other 的。 */
  filledBy(other: ReaderParagraphFormat): ReaderParagraphFormat {
    return new ReaderParagraphFormat(this.indent >= 0 ? this.indent : other.indent, this.align || other.align);
  }
}

/** 一条“以这个正则命中的文字开头的段落，用这样的缩进和对齐”的设定，来自正则字体规则和插件的样式规则。 */
export class ReaderParagraphIndentOverride {
  pattern: string = '';
  /** -1 不改缩进。 */
  indent: number = -1;
  /** 见 ReaderParagraphFormat.align，空串不改对齐。 */
  align: string = '';
  /** 插件的规则：排在插件按范围点名的那些之后。 */
  late: boolean = false;
}

/** 按顺序试各条设定，缩进、对齐分别用第一条在段落开头命中又设了这一项的；都没有用全局的。正则只编译一次。 */
export class ReaderParagraphIndentMatcher {
  private patterns: RegExp[] = [];
  private formats: ReaderParagraphFormat[] = [];
  private lates: boolean[] = [];

  constructor(overrides: ReaderParagraphIndentOverride[]) {
    for (const item of overrides) {
      const source = (item.pattern || '').trim();
      if (!source) continue;
      try {
        // 粘连匹配只在段落开头试一次，不扫整段。
        this.patterns.push(new RegExp(source, 'y'));
        this.formats.push(new ReaderParagraphFormat(item.indent, item.align || ''));
        this.lates.push(item.late === true);
      } catch (_) {
      }
    }
  }

  isEmpty(): boolean {
    return this.patterns.length === 0;
  }

  /** 有没有哪条设了对齐；没有时排版不用逐段再问。 */
  hasAlign(): boolean {
    return this.formats.some((format: ReaderParagraphFormat): boolean => !!format.align);
  }

  /** content 是去掉行首空白后的段落。 */
  indentFor(content: string, fallback: number): number {
    const indent = this.formatFor(content).indent;
    return indent >= 0 ? indent : fallback;
  }

  /** placed 是插件按范围给这一段点名的排法：用户的规则先算，然后是它，最后才是插件的正则。 */
  formatFor(content: string, placed: ReaderParagraphFormat | null = null): ReaderParagraphFormat {
    let result = new ReaderParagraphFormat();
    let pending = placed;
    for (let index = 0; index < this.patterns.length; index++) {
      if (pending && this.lates[index]) {
        result = result.filledBy(pending);
        pending = null;
      }
      if (result.indent >= 0 && result.align) break;
      const pattern = this.patterns[index];
      pattern.lastIndex = 0;
      const match = pattern.exec(content);
      if (match && match[0].length > 0) result = result.filledBy(this.formats[index]);
    }
    return pending ? result.filledBy(pending) : result;
  }
}
