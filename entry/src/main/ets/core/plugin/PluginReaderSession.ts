import { Book, BookChapter } from '@legado/sourceengine';

/** 插件眼里“正在读的书”：书、目录与当前章来自同一时刻。 */
export interface PluginReaderSnapshot {
  book: Book;
  chapters: BookChapter[];
  chapterIndex: number;
}

/** 交给正文处理与事件的章节位置信息；没有目录时 count 为 0。 */
export interface PluginChapterOutline {
  count: number;
  prevTitle: string;
  nextTitle: string;
}

/**
 * 普通阅读页的书在 ReadBookEngine 里，文件排版的 EPUB 页不经过它。文件排版页打开期间在这里登记自己，
 * 关掉后留一份快照当“最近一本书”，直到有别的书打开。
 */
export class PluginReaderSession {
  private static liveOwner: Object | null = null;
  private static liveRead: (() => PluginReaderSnapshot | null) | null = null;
  private static closed: PluginReaderSnapshot | null = null;
  /** 文件排版页关闭时引擎里的书；引擎换了书说明之后又打开了别的，快照作废。 */
  private static closedEngineBookUrl: string = '';
  private static openCounts: Map<string, number> = new Map();

  static enter(owner: Object, read: () => PluginReaderSnapshot | null): void {
    PluginReaderSession.liveOwner = owner;
    PluginReaderSession.liveRead = read;
    PluginReaderSession.closed = null;
  }

  static leave(owner: Object, engineBookUrl: string): void {
    if (PluginReaderSession.liveOwner !== owner) return;
    PluginReaderSession.closed = PluginReaderSession.liveRead?.() || null;
    PluginReaderSession.closedEngineBookUrl = engineBookUrl;
    PluginReaderSession.liveOwner = null;
    PluginReaderSession.liveRead = null;
  }

  /** 普通阅读页打开了一本书：以引擎里的为准。 */
  static engineOpened(): void {
    PluginReaderSession.liveOwner = null;
    PluginReaderSession.liveRead = null;
    PluginReaderSession.closed = null;
  }

  static markOpen(bookUrl: string): void {
    PluginReaderSession.openCounts.set(bookUrl, (PluginReaderSession.openCounts.get(bookUrl) || 0) + 1);
  }

  static markClosed(bookUrl: string): void {
    const left = (PluginReaderSession.openCounts.get(bookUrl) || 0) - 1;
    if (left > 0) PluginReaderSession.openCounts.set(bookUrl, left);
    else PluginReaderSession.openCounts.delete(bookUrl);
  }

  static isOpen(bookUrl: string): boolean {
    return (PluginReaderSession.openCounts.get(bookUrl) || 0) > 0;
  }

  static current(engineBook: Book | null, engineChapters: BookChapter[], engineIndex: number): PluginReaderSnapshot | null {
    const live = PluginReaderSession.liveRead?.();
    if (live) return live;
    if (PluginReaderSession.closed && (engineBook?.bookUrl || '') === PluginReaderSession.closedEngineBookUrl) {
      return PluginReaderSession.closed;
    }
    return engineBook ? { book: engineBook, chapters: engineChapters, chapterIndex: engineIndex } : null;
  }

  static outline(chapters: BookChapter[], chapterIndex: number): PluginChapterOutline {
    return {
      count: chapters.length,
      prevTitle: chapters[chapterIndex - 1]?.title || '',
      nextTitle: chapters[chapterIndex + 1]?.title || ''
    };
  }
}
