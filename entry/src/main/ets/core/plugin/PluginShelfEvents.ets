import { Book } from '@legado/sourceengine';
import { PluginRegistry } from '@legado/pluginengine';
import { AppDatabase } from '../../model/data/AppDatabase';
import { PluginReaderEventBridge } from './PluginReaderEventBridge';
import { PluginWorkId } from './PluginWorkId';

/**
 * 用户把书加入、移出书架，作为 readerEvents 的 shelfAdd / shelfRemove 发给插件。
 * 跟着 SourceShelfEvents 走（本地书是导入时），所以云同步、恢复备份、换源清理、试读占位都不算；那边在写库之前就通知，
 * 这里等书架真的变成那样再发，没保存成功或马上又撤销的不发。
 */
export class PluginShelfEvents {
  private static readonly CONFIRM_DELAYS_MS: number[] = [200, 400, 800, 1600, 3000];

  static changed(book: Book, added: boolean): void {
    if (!book.bookUrl || book.isPrivate) return;
    if (PluginRegistry.getInstance().getReaderEventListeners(added ? 'shelfAdd' : 'shelfRemove').length === 0) return;
    PluginShelfEvents.confirm(book, added, 0);
  }

  /**
   * 书架上的一本书换了书源，已经写好库。换源后地址就变了，按 bookUrl 存东西的插件靠它把旧地址接到新地址上。
   */
  static sourceChanged(previous: Book, book: Book): void {
    if (book.pendingAddToShelf || book.isPrivate || previous.bookUrl === book.bookUrl) return;
    PluginReaderEventBridge.deliver('bookSourceChange', book, book.durChapterIndex, book.durChapterTitle, book.totalChapterNum,
      (): Record<string, Object> => ({
        'origin': book.origin,
        'previousBookUrl': previous.bookUrl,
        'previousOrigin': previous.origin,
        'previousWorkId': PluginWorkId.of(previous),
        'workId': PluginWorkId.of(book)
      }));
  }

  /** 读到了最后一章的末尾。每本书只有第一次才记下时间、发 bookFinished，追更后又读到新的末尾也不再发。 */
  static async reachedEnd(book: Book, chapterIndex: number, chapterTitle: string, chapterCount: number): Promise<void> {
    const finishedAt = Date.now();
    if (!await AppDatabase.getInstance().markBookFinished(book.bookUrl, finishedAt)) return;
    PluginReaderEventBridge.deliver('bookFinished', book, chapterIndex, chapterTitle, chapterCount,
      (): Record<string, Object> => ({
        'origin': book.origin, 'inShelf': !book.pendingAddToShelf, 'status': book.status || '', 'finishedAt': finishedAt
      }));
  }

  private static confirm(book: Book, added: boolean, attempt: number): void {
    if (attempt >= PluginShelfEvents.CONFIRM_DELAYS_MS.length) return;
    setTimeout((): void => {
      PluginShelfEvents.check(book, added).then((settled: boolean): void => {
        if (!settled) PluginShelfEvents.confirm(book, added, attempt + 1);
      }).catch((error: Error): void => {
        console.warn('[PluginShelfEvents] 读取书架状态失败:', error);
      });
    }, PluginShelfEvents.CONFIRM_DELAYS_MS[attempt]);
  }

  private static async check(book: Book, added: boolean): Promise<boolean> {
    const db = AppDatabase.getInstance();
    const stored = await db.getBook(book.bookUrl);
    if ((!!stored && !stored.pendingAddToShelf) !== added) return false;
    const target = stored || book;
    const chapterUrl = added && PluginReaderEventBridge.hasOwner(target) ?
      (await db.getBookChapters(book.bookUrl))[target.durChapterIndex]?.url || '' : '';
    const addedAt = added ? (await db.getBookTimelines()).get(book.bookUrl)?.addedAt || 0 : 0;
    PluginReaderEventBridge.deliver(added ? 'shelfAdd' : 'shelfRemove', target, target.durChapterIndex,
      target.durChapterTitle, target.totalChapterNum, (pluginId: string): Record<string, Object> => {
        const extra: Record<string, Object> = { 'origin': target.origin, 'started': Book.hasStartedReading(target) };
        if (addedAt > 0) extra['addedAt'] = addedAt;
        if (chapterUrl && PluginReaderEventBridge.owns(pluginId, target)) extra['chapterUrl'] = chapterUrl;
        return extra;
      });
    return true;
  }
}
