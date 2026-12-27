import { Context } from '@kit.AbilityKit';
import { router } from '@kit.ArkUI';
import { Book, BookChapter, BookTypeSupport, ReaderActionMarker } from '@legado/sourceengine';
import {
  PluginBookContext,
  PluginBookInfo,
  PluginChapterText,
  PluginReadingSessionPage,
  PluginReadingSessionsRequest,
  PluginReadingStats,
  PluginReadingStatsRequest,
  PluginShelfBook,
  PluginShelfPage,
  PluginShelfRequest,
  PluginTextQuote,
  PluginTocEntry
} from '@legado/pluginengine';
import { AccountSessionStore } from '../../account/AccountSessionStore';
import { AppDatabase } from '../../model/data/AppDatabase';
import { ReaderProgressCheckpoint } from '../../utils/ReaderProgressCheckpoint';
import { ReaderReplaceRuleStore } from '../../utils/ReaderReplaceRuleStore';
import { RecentReadShortcut } from '../../utils/RecentReadShortcut';
import { VideoBookPlayer } from '../../utils/VideoBookPlayer';
import { EpubDuokanExtensions } from '../book/EpubDuokanExtensions';
import { LocalBookService } from '../book/LocalBookService';
import { LocalChapterContentLoader } from '../book/LocalChapterContentLoader';
import { ReadBookEngine } from '../book/ReadBookEngine';
import { ReaderQuoteJump, ReaderQuoteTarget } from '../reader/ReaderQuoteJump';
import { ReaderContentPreprocessor } from '../concurrency/ReaderContentPreprocessor';
import { readStatsTracker, ReadStatsTracker } from '../stats/ReadStatsTracker';
import { PluginEpubMetadata, PluginEpubMetadataFields } from './PluginEpubMetadata';
import { PluginReaderEventBridge } from './PluginReaderEventBridge';
import { PluginReaderSession, PluginReaderSnapshot } from './PluginReaderSession';
import { PluginReadingStatsBuilder } from './PluginReadingStatsBuilder';
import { PluginShelfCover } from './PluginShelfCover';
import { PluginWorkId } from './PluginWorkId';
import { PluginContentBridge } from './PluginContentBridge';

const HOST_MARKER_RE: RegExp = /\[\[LEGADO_[^\]]*\]\]/g;
/** 一次取章节正文的总字数上限；超出的章节只给章名，插件分批再取。 */
const MAX_CHAPTER_TEXT_CHARS: number = 2 * 1024 * 1024;

/**
 * 插件读书籍信息、目录、书架与已缓存正文。只读本机已有的数据，不联网，也不改阅读进度（openBook 除外）。
 * 私密书籍和还没加入书架的临时书，不出现在书架列表里，也不能按地址查到。
 */
export class PluginLibraryBridge {
  static snapshot(): PluginReaderSnapshot | null {
    const engine = ReadBookEngine.get();
    return PluginReaderSession.current(engine.book, engine.chapters, engine.curIdx);
  }

  static contextOf(snapshot: PluginReaderSnapshot): PluginBookContext {
    const book = snapshot.book;
    const outline = PluginReaderSession.outline(snapshot.chapters, snapshot.chapterIndex);
    return {
      bookUrl: book.bookUrl,
      name: book.name,
      author: book.author,
      origin: book.origin,
      chapterIndex: snapshot.chapterIndex,
      chapterTitle: snapshot.chapters[snapshot.chapterIndex]?.title || '',
      chapterCount: outline.count,
      prevChapterTitle: outline.prevTitle,
      nextChapterTitle: outline.nextTitle,
      open: PluginReaderSession.isOpen(book.bookUrl),
      workId: PluginWorkId.of(book)
    };
  }

  static async withShelf(context: Context, item: PluginBookContext): Promise<PluginBookContext> {
    const stored = await (await PluginLibraryBridge.db(context)).getBook(item.bookUrl);
    item.inShelf = !!stored && !stored.pendingAddToShelf;
    return item;
  }

  static async onShelf(context: Context, bookUrl: string, pluginId: string, allowAny: boolean): Promise<boolean> {
    const current = PluginLibraryBridge.snapshot()?.book.bookUrl === bookUrl;
    const stored = await (await PluginLibraryBridge.db(context)).getBook(bookUrl);
    if (current) return !!stored && !stored.pendingAddToShelf;
    if (stored && PluginReaderEventBridge.owns(pluginId, stored)) return PluginLibraryBridge.isVisible(stored);
    if (!allowAny) {
      // 不说“不在书架上”，否则拿地址一本本试就能知道书架上有什么。
      throw new Error('查询其他书源的书需要声明 bookshelf.list 权限');
    }
    return !!stored && PluginLibraryBridge.isVisible(stored);
  }

  /** 冷启动后还没打开过书时，只有能读书架的插件才从书架里找最近读的一本。 */
  static async lastContext(context: Context, allowShelf: boolean): Promise<PluginBookContext | null> {
    const snapshot = PluginLibraryBridge.snapshot();
    if (snapshot) return PluginLibraryBridge.contextOf(snapshot);
    if (!allowShelf) return null;
    const db = await PluginLibraryBridge.db(context);
    const recent = (await db.getAllBooks()).find((book: Book): boolean =>
      PluginLibraryBridge.isVisible(book) && Book.hasStartedReading(book));
    if (!recent) return null;
    return PluginLibraryBridge.contextOf({
      book: recent,
      chapters: await db.getBookChapters(recent.bookUrl),
      chapterIndex: recent.durChapterIndex
    });
  }

  static async toc(context: Context, bookUrl: string, allowShelf: boolean): Promise<PluginTocEntry[]> {
    const target = await PluginLibraryBridge.resolve(context, bookUrl, allowShelf);
    return target.chapters.map((chapter: BookChapter, index: number): PluginTocEntry => {
      const entry: PluginTocEntry = {
        index: index,
        title: chapter.title || '',
        cached: target.book.origin === LocalBookService.ORIGIN || chapter.cacheDate > 0
      };
      const volume = BookChapter.volumeTitleOf(chapter);
      if (volume) entry.volume = volume;
      return entry;
    });
  }

  static async info(context: Context, bookUrl: string, allowShelf: boolean, pluginId: string): Promise<PluginBookInfo> {
    const target = await PluginLibraryBridge.resolve(context, bookUrl, allowShelf);
    const book = target.book;
    const isLocal = book.origin === LocalBookService.ORIGIN;
    const format = isLocal ? LocalBookService.formatOf(book) : '';
    const metadata = format === 'epub' ? await PluginLibraryBridge.epubMetadata(book) : PluginEpubMetadata.parse('');
    return {
      bookUrl: book.bookUrl,
      name: book.name,
      author: book.author,
      kind: book.kind,
      status: book.status,
      intro: book.customIntro || book.intro,
      wordCount: book.wordCount,
      origin: book.origin,
      originName: book.originName,
      isLocal: isLocal,
      format: format,
      mediaType: BookTypeSupport.mediaCategoryOf(book),
      chapterCount: target.chapters.length || book.totalChapterNum,
      chapterIndex: target.chapterIndex,
      chapterTitle: target.chapters[target.chapterIndex]?.title || book.durChapterTitle,
      latestChapterTitle: book.latestChapterTitle,
      isbn: metadata.isbn,
      language: metadata.language,
      publisher: metadata.publisher,
      coverUrl: PluginShelfCover.urlOf(pluginId, book),
      workId: PluginWorkId.of(book)
    };
  }

  private static async epubMetadata(book: Book): Promise<PluginEpubMetadataFields> {
    try {
      const root = book.getVariable('localExtractRoot');
      if (root) {
        const opfPath = EpubDuokanExtensions.opfPath(
          await LocalChapterContentLoader.readHtmlFile(`${root}/META-INF/container.xml`));
        if (opfPath) return PluginEpubMetadata.parse(await LocalChapterContentLoader.readHtmlFile(`${root}/${opfPath}`));
      }
    } catch (error) {
      console.warn('[PluginLibraryBridge] 读取 EPUB 书目信息失败:', String(error));
    }
    return PluginEpubMetadata.parse('');
  }

  /** 面板来取的封面：插件看得到的书才给，看不到、没有封面或取不到都为 null。 */
  static async coverBytes(context: Context, bookUrl: string, allowShelf: boolean): Promise<Uint8Array | null> {
    const target = await PluginLibraryBridge.resolve(context, bookUrl, allowShelf);
    return await PluginShelfCover.load(context, target.book);
  }

  /** 若干章的原文，替换净化后、插件处理前，与 contentProcessor 收到的 text 一致（去掉了图片等宿主标记）。 */
  static async chapterTexts(context: Context, indexes: number[], bookUrl: string,
    allowShelf: boolean, masked: boolean): Promise<PluginChapterText[]> {
    if (!bookUrl && !PluginLibraryBridge.snapshot()) return [];
    const snapshot = await PluginLibraryBridge.resolve(context, bookUrl, allowShelf);
    const book = snapshot.book;
    const db = await PluginLibraryBridge.db(context);
    const rules = ReaderReplaceRuleStore.rulesForBook(await ReaderReplaceRuleStore.load(context), book);
    const out: PluginChapterText[] = [];
    let total = 0;
    for (const index of indexes) {
      const chapter = snapshot.chapters[index];
      if (!chapter) continue;
      const item: PluginChapterText = { chapterIndex: index, chapterTitle: chapter.title || '', text: null };
      out.push(item);
      if (total >= MAX_CHAPTER_TEXT_CHARS) continue;
      let raw = await db.getCachedChapterContent(book.bookUrl, index);
      if (!raw && book.origin === LocalBookService.ORIGIN) raw = await LocalChapterContentLoader.load(book, chapter);
      if (!raw) continue;
      const cleaned = await ReaderContentPreprocessor.apply(raw, rules, book);
      // 要和 contentProcessor 收到的一字不差，步骤须与阅读页 produceReaderPreparedContent 一致。
      const mask = masked ? PluginContentBridge.maskMarkers(ReaderActionMarker.limit(cleaned)) : null;
      const text = mask ? mask.text : cleaned.replace(HOST_MARKER_RE, '');
      if (total > 0 && total + text.length > MAX_CHAPTER_TEXT_CHARS) {
        total = MAX_CHAPTER_TEXT_CHARS;
        continue;
      }
      total += text.length;
      item.text = text;
      if (mask) item.markerOffsets = mask.offsets;
    }
    return out;
  }

  static async readingStats(context: Context, request: PluginReadingStatsRequest): Promise<PluginReadingStats> {
    const db = await PluginLibraryBridge.statsDb(context);
    const rows = await db.getReadStatsSpans(ReadStatsTracker.dayKeyOf(request.from), ReadStatsTracker.dayKeyOf(request.to - 1),
      await PluginLibraryBridge.ownerId(context), request.bookUrl, request.includeHours ? 'quarter' : 'day');
    return PluginReadingStatsBuilder.stats(rows, request.includeHours, request.includeBooks);
  }

  static async readingSessions(context: Context, request: PluginReadingSessionsRequest): Promise<PluginReadingSessionPage> {
    const db = await PluginLibraryBridge.statsDb(context);
    const rows = await db.getReadStatsSpans(ReadStatsTracker.dayKeyOf(request.from), ReadStatsTracker.dayKeyOf(request.to - 1),
      await PluginLibraryBridge.ownerId(context), request.bookUrl, 'record');
    return PluginReadingStatsBuilder.sessions(rows, request.offset, request.limit);
  }

  /** 正在读的这一段还没入库，先结算再查。 */
  private static async statsDb(context: Context): Promise<AppDatabase> {
    const db = await PluginLibraryBridge.db(context);
    await readStatsTracker.flushAndWait().catch((error: Error): void => {
      console.warn('[PluginLibraryBridge] 结算阅读时长失败:', error);
    });
    return db;
  }

  static async shelf(context: Context, request: PluginShelfRequest, pluginId: string): Promise<PluginShelfPage> {
    const db = await PluginLibraryBridge.db(context);
    // 库里已按最近阅读时间倒序。
    const books = (await db.getAllBooks()).filter((book: Book): boolean => PluginLibraryBridge.isVisible(book) &&
      (!request.startedOnly || Book.hasStartedReading(book)));
    const page = books.slice(request.offset, request.offset + request.limit);
    const readMs = request.includeReadTime ?
      await db.getReadMsByBook(page.map((book: Book): string => book.bookUrl), await PluginLibraryBridge.ownerId(context)) :
      new Map<string, number>();
    const timelines = await db.getBookTimelines();
    return {
      total: books.length,
      hasMore: request.offset + page.length < books.length,
      books: page.map((book: Book): PluginShelfBook => {
        const started = Book.hasStartedReading(book);
        const timeline = timelines.get(book.bookUrl);
        const item: PluginShelfBook = {
          bookUrl: book.bookUrl,
          name: book.name,
          author: book.author,
          kind: book.kind,
          status: book.status,
          originName: book.originName,
          isLocal: book.origin === LocalBookService.ORIGIN,
          mediaType: BookTypeSupport.mediaCategoryOf(book),
          chapterIndex: book.durChapterIndex,
          chapterTitle: book.durChapterTitle,
          chapterCount: book.totalChapterNum,
          latestChapterTitle: book.latestChapterTitle,
          started: started,
          reachedLastChapter: started && book.totalChapterNum > 0 && book.durChapterIndex >= book.totalChapterNum - 1,
          lastReadAt: started ? book.durChapterTime : 0,
          wordCount: book.wordCount || '',
          coverUrl: PluginShelfCover.urlOf(pluginId, book),
          workId: PluginWorkId.of(book),
          addedAt: timeline?.addedAt || 0,
          startedAt: timeline?.startedAt || 0,
          finishedAt: timeline?.finishedAt || 0,
          latestChapterUpdatedAt: book.confirmedChapterUpdateTime || 0
        };
        if (request.includeReadTime) item.readMs = readMs.get(book.bookUrl) || 0;
        return item;
      })
    };
  }

  /**
   * 从书架打开一本书；给了 chapterIndex 就从那一章开头读，否则接着上次的位置。
   * 已经有阅读页时换掉它，不再叠一层：叠着的旧页会把自己的位置写回去，返回后也不再存进度。阅读页在最上层时直接换
   * （与桌面卡片换书一样），压在插件整页下面时退回去换。
   * quote：打开后跳到那一章里的这句话。只有文字书认；正开着的就是这本时不重新载入，由阅读页自己跳过去。
   */
  static async openBook(context: Context, bookUrl: string, chapterIndex: number,
    quote: PluginTextQuote | null = null): Promise<boolean> {
    // 上一次指定的句子还没跳的，以这次为准。
    ReaderQuoteJump.cancel();
    try {
      const opened = await PluginLibraryBridge.openBookAt(context, bookUrl, chapterIndex, quote);
      if (!opened) ReaderQuoteJump.cancel();
      return opened;
    } catch (error) {
      ReaderQuoteJump.cancel();
      throw error instanceof Error ? error : new Error(String(error));
    }
  }

  private static async openBookAt(context: Context, bookUrl: string, chapterIndex: number,
    quote: PluginTextQuote | null): Promise<boolean> {
    const db = await PluginLibraryBridge.db(context);
    const overReader = PluginLibraryBridge.readerOnTop();
    const reading = overReader || RecentReadShortcut.hasReaderBelow();
    const reopening = reading && ReaderProgressCheckpoint.activeBookUrl() === bookUrl;
    // 先让阅读页把当前位置存好，下面读到的才是最新的。
    if (reading) await ReaderProgressCheckpoint.request('plugin-open-book');
    const book = await db.getBook(bookUrl);
    if (!book || !PluginLibraryBridge.isVisible(book)) throw new Error('书架里没有这本书');
    const jumping = !!quote && chapterIndex >= 0 && !LocalBookService.isPdfBook(book) &&
      BookTypeSupport.mediaCategoryOf(book) === BookTypeSupport.CATEGORY_NOVEL;
    if (quote && jumping) {
      if (!(await db.getBookChapters(bookUrl))[chapterIndex]) throw new Error('这本书没有这一章');
      const target = new ReaderQuoteTarget();
      target.bookUrl = bookUrl;
      target.chapterIndex = chapterIndex;
      target.text = quote.text;
      target.prefix = quote.prefix;
      target.suffix = quote.suffix;
      target.startOffset = quote.startOffset;
      ReaderQuoteJump.request(target);
    }
    if (reopening && (jumping || chapterIndex < 0 || chapterIndex === book.durChapterIndex)) {
      if (!overReader) await RecentReadShortcut.openFromPage(bookUrl);
      if (jumping) ReaderQuoteJump.notify();
      return true;
    }
    let restore: (() => void) | null = null;
    if (chapterIndex >= 0) {
      const chapter = (await db.getBookChapters(bookUrl))[chapterIndex];
      if (!chapter) throw new Error('这本书没有这一章');
      if (BookTypeSupport.isVideo(book)) {
        await VideoBookPlayer.open(bookUrl, chapterIndex);
        return true;
      }
      if (book.durChapterIndex !== chapterIndex) {
        // 阅读页只按 durChapterIndex 决定从哪一章开始；章内位置要一起清零，否则会停在上一章的页码上。
        book.durChapterIndex = chapterIndex;
        book.durChapterPos = 0;
        book.durChapterTitle = chapter.title;
        if (reopening) restore = ReaderProgressCheckpoint.handOver();
        try {
          await db.updateBook(book, true, 'open_chapter_from_plugin');
        } catch (error) {
          restore?.();
          throw error instanceof Error ? error : new Error(String(error));
        }
      }
    } else if (BookTypeSupport.isVideo(book)) {
      await VideoBookPlayer.open(bookUrl, book.durChapterIndex);
      return true;
    }
    if (overReader) {
      const opened = await RecentReadShortcut.openBook(bookUrl, true);
      if (!opened) restore?.();
      return opened;
    }
    await RecentReadShortcut.openFromPage(bookUrl, reopening, null, restore);
    return true;
  }

  private static readerOnTop(): boolean {
    if (!ReaderProgressCheckpoint.activeBookUrl()) return false;
    try {
      return ['ReadBook', 'EpubOriginalReadBook', 'PdfReadBook'].includes(router.getState()?.name || '');
    } catch (_) {
      return false;
    }
  }

  private static isVisible(book: Book): boolean {
    return !book.pendingAddToShelf && !book.isPrivate;
  }

  /** 空地址或当前书的地址指当前书；别的书要能读书架，且在书架上、不是私密书。 */
  private static async resolve(context: Context, bookUrl: string, allowShelf: boolean): Promise<PluginReaderSnapshot> {
    const current = PluginLibraryBridge.snapshot();
    if (current && (!bookUrl || bookUrl === current.book.bookUrl)) return current;
    if (!bookUrl) throw new Error('当前没有打开的书');
    if (!allowShelf) throw new Error('读取其他书籍需要声明 bookshelf.list 权限');
    const db = await PluginLibraryBridge.db(context);
    const book = await db.getBook(bookUrl);
    if (!book || !PluginLibraryBridge.isVisible(book)) throw new Error('书架里没有这本书');
    return { book: book, chapters: await db.getBookChapters(bookUrl), chapterIndex: book.durChapterIndex };
  }

  private static async ownerId(context: Context): Promise<string> {
    await AccountSessionStore.load(context);
    return AccountSessionStore.isLoggedIn() ? AccountSessionStore.account().userId : '';
  }

  private static async db(context: Context): Promise<AppDatabase> {
    const db = AppDatabase.getInstance();
    await db.initWithContext(context);
    return db;
  }
}
