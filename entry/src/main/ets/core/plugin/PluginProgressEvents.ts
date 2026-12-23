import { Book } from '@legado/sourceengine';
import { PluginRegistry } from '@legado/pluginengine';
import { BookAnnotationAnchor } from '../../model/reader/BookAnnotation';
import { PluginReaderEventBridge } from './PluginReaderEventBridge';

export type PluginProgressReason = 'reading' | 'chapterChange' | 'close' | 'background';

/** 一次存好的阅读位置。 */
export interface PluginSavedPosition {
  chapterIndex: number;
  chapterTitle: string;
  chapterCount: number;
  chapterUrl: string;
  /** 这一章显示的正文与读到的位置（正文里的下标）。 */
  source: string;
  offset: number;
  /** 正文里的章节标题，不算进字数。 */
  title: string;
  /** 读到了这一章的最后一页。 */
  atEnd: boolean;
  /** 没有正文可算时的章内比例。 */
  fraction: number;
}

interface PendingProgress {
  book: Book;
  key: string;
  chapterIndex: number;
  read: () => PluginSavedPosition;
}

/**
 * 进度写进本机之后，作为 readerEvents 的 progressSave 发给插件。翻一页存一次，这里收拢：
 * 换章、关书、退到后台马上发，同一章里最多半分钟一次，位置没变不重复发。
 */
export class PluginProgressEvents {
  private static readonly INTERVAL_MS: number = 30000;
  /** 关书后阅读页还会再存一次，等它存完一起发。 */
  private static readonly CLOSE_DELAY_MS: number = 1500;
  private static pending: PendingProgress | null = null;
  private static lastKey: string = '';
  private static lastBookUrl: string = '';
  private static lastChapter: number = -1;
  private static lastSentAt: number = 0;
  private static timer: number = -1;
  private static closing: boolean = false;

  /** position 标识章内位置，用来判断动没动过；read 只在真要发的时候才调。 */
  static saved(book: Book, chapterIndex: number, position: number, read: () => PluginSavedPosition): void {
    if (PluginRegistry.getInstance().getReaderEventListeners('progressSave').length === 0) return;
    const key = `${book.bookUrl}|${chapterIndex}|${position}`;
    const previous = PluginProgressEvents.pending;
    if (previous && previous.book.bookUrl !== book.bookUrl) PluginProgressEvents.flush('close');
    if (key === PluginProgressEvents.lastKey) {
      PluginProgressEvents.pending = null;
      return;
    }
    const moved = PluginProgressEvents.lastBookUrl === book.bookUrl && PluginProgressEvents.lastChapter !== chapterIndex;
    if (PluginProgressEvents.lastBookUrl !== book.bookUrl) {
      PluginProgressEvents.lastBookUrl = book.bookUrl;
      PluginProgressEvents.lastSentAt = Date.now();
    }
    PluginProgressEvents.lastChapter = chapterIndex;
    PluginProgressEvents.pending = { book, key, chapterIndex, read };
    if (PluginProgressEvents.closing) return;
    if (moved) {
      PluginProgressEvents.flush('chapterChange');
      return;
    }
    if (PluginProgressEvents.timer >= 0) return;
    PluginProgressEvents.schedule('reading',
      Math.max(0, PluginProgressEvents.lastSentAt + PluginProgressEvents.INTERVAL_MS - Date.now()));
  }

  static opened(bookUrl: string, chapterIndex: number): void {
    if (PluginProgressEvents.closing) PluginProgressEvents.flush('close');
    PluginProgressEvents.lastBookUrl = bookUrl;
    PluginProgressEvents.lastChapter = chapterIndex;
    PluginProgressEvents.lastSentAt = Date.now();
  }

  static closed(bookUrl: string): void {
    if (PluginProgressEvents.lastBookUrl !== bookUrl) return;
    PluginProgressEvents.closing = true;
    PluginProgressEvents.schedule('close', PluginProgressEvents.CLOSE_DELAY_MS);
  }

  static flush(reason: PluginProgressReason): void {
    if (PluginProgressEvents.timer >= 0) clearTimeout(PluginProgressEvents.timer);
    PluginProgressEvents.timer = -1;
    PluginProgressEvents.closing = false;
    const pending = PluginProgressEvents.pending;
    PluginProgressEvents.pending = null;
    if (!pending) return;
    PluginProgressEvents.lastKey = pending.key;
    PluginProgressEvents.lastSentAt = Date.now();
    const position = pending.read();
    const book = pending.book;
    const counted = PluginProgressEvents.count(position);
    PluginReaderEventBridge.deliver('progressSave', book, position.chapterIndex, position.chapterTitle,
      position.chapterCount, (pluginId: string): Record<string, unknown> => {
        const extra: Record<string, unknown> = {
          reason,
          origin: book.origin,
          inShelf: !book.pendingAddToShelf,
          chapterProgress: counted.progress,
          textOffset: counted.offset,
          textLength: counted.length
        };
        if (position.chapterUrl && PluginReaderEventBridge.owns(pluginId, book)) extra['chapterUrl'] = position.chapterUrl;
        return extra;
      });
  }

  private static schedule(reason: PluginProgressReason, delayMs: number): void {
    if (PluginProgressEvents.timer >= 0) clearTimeout(PluginProgressEvents.timer);
    PluginProgressEvents.timer = setTimeout((): void => {
      PluginProgressEvents.timer = -1;
      PluginProgressEvents.flush(reason);
    }, delayMs);
  }

  /** 字数只数看得见的正文：标题、空白、插图和段评标记都不算，换字号、换排版、开关段评都不影响。 */
  private static count(position: PluginSavedPosition): { offset: number; length: number; progress: number } {
    const source = position.source;
    const titleEnd = position.title && source.startsWith(position.title) ? position.title.length : 0;
    const plain = (from: number, to: number): number =>
      BookAnnotationAnchor.stripMarkers(source.substring(from, Math.max(from, to))).replace(/\s+/g, '').length;
    const length = source ? plain(titleEnd, source.length) : 0;
    const offset = source ? Math.min(length, plain(titleEnd, position.offset)) : 0;
    const progress = position.atEnd ? 1 : (length > 0 ? offset / length : position.fraction);
    return { offset, length, progress: Math.round(Math.max(0, Math.min(1, progress)) * 10000) / 10000 };
  }
}
