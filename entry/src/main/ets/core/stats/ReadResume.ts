import { Book, ReadConfig } from '@legado/sourceengine';

/** 阅读记录键里带的书源地址和书的地址。 */
export class ReadRecordEdition {
  origin: string = '';
  bookUrl: string = '';
}

interface ReadResumePayload {
  version: number;
  bookUrl: string;
  tocUrl: string;
  origin: string;
  originName: string;
  name: string;
  author: string;
  kind: string;
  status: string;
  coverUrl: string;
  intro: string;
  charset: string;
  type: number;
  originOrder: number;
  latestChapterTitle: string;
  updateTime: string;
  wordCount: string;
  totalChapterNum: number;
  chapterTitle: string;
  chapterIndex: number;
  chapterPos: number;
  readAt: number;
  variable: string;
  readConfig: ReadConfig | null;
}

/**
 * 续读信息的读写：不在书架上的网络书，只留打开它要用的几项和读到的位置，从阅读统计、足迹里点开能接着读。
 * 目录和正文不留，打开时重新取。分组、标签、置顶、自定义封面和简介属于书架，移出书架就不带了。
 */
export class ReadResume {
  private static readonly VERSION: number = 1;
  /** 书源变量偶尔会塞进整页内容，太大的不留，点开时改走详情页。 */
  private static readonly MAX_LENGTH: number = 256 * 1024;

  /** 只留读过的网络书；隐私书不留痕迹。 */
  static keepable(book: Book): boolean {
    return !!book.bookUrl && !!book.origin && book.origin !== 'local' && !book.isPrivate && Book.hasStartedReading(book);
  }

  static pack(book: Book): string {
    const payload: ReadResumePayload = {
      version: ReadResume.VERSION,
      bookUrl: book.bookUrl,
      tocUrl: book.tocUrl,
      origin: book.origin,
      originName: book.originName,
      name: book.name,
      author: book.author,
      kind: book.kind,
      status: book.status,
      coverUrl: book.coverUrl,
      intro: book.intro,
      charset: book.charset,
      type: book.type,
      originOrder: book.originOrder,
      latestChapterTitle: book.latestChapterTitle,
      updateTime: book.updateTime,
      wordCount: book.wordCount,
      totalChapterNum: book.totalChapterNum,
      chapterTitle: book.durChapterTitle,
      chapterIndex: book.durChapterIndex,
      chapterPos: book.durChapterPos,
      readAt: book.durChapterTime,
      variable: book.variable,
      readConfig: book.readConfig
    };
    const raw = JSON.stringify(payload);
    return raw.length <= ReadResume.MAX_LENGTH ? raw : '';
  }

  /** 还原成一本临时书（不在书架上）；内容不完整返回 null。 */
  static unpack(raw: string): Book | null {
    let source: ReadResumePayload | null = null;
    try {
      source = JSON.parse(raw || 'null') as ReadResumePayload | null;
    } catch (_) {
      return null;
    }
    if (!source || source.version !== ReadResume.VERSION || !source.bookUrl || !source.origin) return null;
    const book = new Book();
    book.bookUrl = source.bookUrl;
    book.tocUrl = source.tocUrl || '';
    book.origin = source.origin;
    book.originName = source.originName || '';
    book.name = source.name || '';
    book.author = source.author || '';
    book.kind = source.kind || '';
    book.status = source.status || '';
    book.coverUrl = source.coverUrl || '';
    book.intro = source.intro || '';
    book.charset = source.charset || '';
    book.type = source.type || 0;
    book.originOrder = source.originOrder || 0;
    book.latestChapterTitle = source.latestChapterTitle || '';
    book.updateTime = source.updateTime || '';
    book.wordCount = source.wordCount || '';
    book.totalChapterNum = source.totalChapterNum || 0;
    book.durChapterTitle = source.chapterTitle || '';
    book.durChapterIndex = Math.max(0, source.chapterIndex || 0);
    book.durChapterPos = Math.max(0, source.chapterPos || 0);
    book.durChapterTime = source.readAt || Date.now();
    book.variable = source.variable || '';
    book.readConfig = source.readConfig || null;
    // 目录没留，打开时要按书源重新取详情和目录，不能当成刚解析过。
    book.lastCheckTime = 0;
    book.pendingAddToShelf = true;
    return book;
  }

  /**
   * 记录键多数是“书源地址 + 换行 + 书的地址”（BookIdentity.cloudIdentityValue），没留续读信息的旧记录、
   * 别的设备同步来的记录靠它找回书源。本地书、按书号认的键（stable-v2）和更早只有地址的键取不出来，返回 null。
   */
  static editionOf(bookKey: string): ReadRecordEdition | null {
    const parts = (bookKey || '').split('\n');
    if (parts.length !== 2 || !parts[0] || !parts[1]) return null;
    if (parts[0] === 'local' || parts[0] === 'local-content-v1' || parts[0] === 'stable-v2') return null;
    const edition = new ReadRecordEdition();
    edition.origin = parts[0];
    edition.bookUrl = parts[1];
    return edition;
  }
}
