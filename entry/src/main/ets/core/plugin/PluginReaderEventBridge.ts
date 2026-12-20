import { Book } from '@legado/sourceengine';
import {
  PluginReaderEventName,
  PluginRegistry,
  pluginReaderContextFields
} from '@legado/pluginengine';
import { PluginBookScope } from './PluginBookScope';

export class PluginReaderEventBridge {
  private static chapterDebounceTimer: number = -1;
  private static pendingChapterBook: Book | null = null;
  private static pendingChapterIndex: number = -1;
  private static pendingChapterTitle: string = '';
  private static readonly CHAPTER_DEBOUNCE_MS: number = 300;

  static emit(
    event: PluginReaderEventName,
    book: Book | null,
    chapterIndex: number,
    chapterTitle: string
  ): void {
    if (!book) return;
    if (event === 'chapterChange') {
      PluginReaderEventBridge.pendingChapterBook = book;
      PluginReaderEventBridge.pendingChapterIndex = chapterIndex;
      PluginReaderEventBridge.pendingChapterTitle = chapterTitle;
      if (PluginReaderEventBridge.chapterDebounceTimer >= 0) {
        clearTimeout(PluginReaderEventBridge.chapterDebounceTimer);
      }
      PluginReaderEventBridge.chapterDebounceTimer = setTimeout((): void => {
        PluginReaderEventBridge.chapterDebounceTimer = -1;
        const targetBook = PluginReaderEventBridge.pendingChapterBook;
        const targetIdx = PluginReaderEventBridge.pendingChapterIndex;
        const targetTitle = PluginReaderEventBridge.pendingChapterTitle;
        PluginReaderEventBridge.pendingChapterBook = null;
        if (targetBook) {
          PluginReaderEventBridge.dispatchNow('chapterChange', targetBook, targetIdx, targetTitle);
        }
      }, PluginReaderEventBridge.CHAPTER_DEBOUNCE_MS);
      return;
    }

    if (event === 'bookClose' && PluginReaderEventBridge.chapterDebounceTimer >= 0) {
      clearTimeout(PluginReaderEventBridge.chapterDebounceTimer);
      PluginReaderEventBridge.chapterDebounceTimer = -1;
      PluginReaderEventBridge.pendingChapterBook = null;
    }
    PluginReaderEventBridge.dispatchNow(event, book, chapterIndex, chapterTitle);
  }

  private static dispatchNow(
    event: PluginReaderEventName,
    book: Book,
    chapterIndex: number,
    chapterTitle: string
  ): void {
    const reg = PluginRegistry.getInstance();
    const disabled = PluginBookScope.disabledIds(book);
    const listeners = reg.getReaderEventListeners(event)
      .filter((bound): boolean => !disabled.includes(bound.plugin.manifest.id));
    if (listeners.length === 0) return;

    const timestamp = Date.now();
    for (const bound of listeners) {
      const ctxFields = pluginReaderContextFields(bound.plugin.manifest, {
        bookUrl: book.bookUrl,
        bookName: book.name,
        author: book.author,
        chapterTitle
      });
      const payload: Record<string, unknown> = {
        event,
        bookUrl: ctxFields['bookUrl'],
        bookName: ctxFields['bookName'],
        author: ctxFields['author'],
        chapterIndex,
        chapterTitle: ctxFields['chapterTitle'],
        timestamp
      };
      reg.invokePlugin(
        bound.plugin.manifest.id,
        bound.contribution.handler,
        payload,
        { cpuTimeoutMs: 1000, wallTimeoutMs: 5000, interactive: false }
      ).catch(() => {
        // 生命周期事件采用尽力投递策略，异常仅记录在插件运行指标/日志中，不干扰阅读体验。
      });
    }
  }
}
