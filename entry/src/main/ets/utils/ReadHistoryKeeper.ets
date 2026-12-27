import { Book } from '@legado/sourceengine';
import { appDb, UnshelvedReadBook } from '../model/data/AppDatabase';
import { ReadResume } from '../core/stats/ReadResume';
import { BookIdentity } from './BookIdentity';
import { ReadStatsSettingsStore } from './ReadStatsSettingsStore';
import { ReaderTtsFloatingSession } from './ReaderTtsFloatingSession';
import { SearchBookShelfHelper } from './SearchBookShelfHelper';

/**
 * 没在书架上的网络书的阅读进度：试读后选“不加入”、或移出书架时留一份续读信息，
 * 从阅读统计和足迹点开时还原成临时书接着读。只存本机，不进书架、不参与云同步。
 */
export class ReadHistoryKeeper {
  /** 没在书架上的书最多留这么多本的进度，更早的自动清掉。 */
  private static readonly KEEP_LIMIT: number = 50;
  /** 等批量删书、开书都忙完再清。 */
  private static readonly TRIM_DELAY_MS: number = 5000;
  /** 用户自己移出的才留；云端删除、重置隐私书架、换源清理、自动清理都不留。 */
  private static readonly KEEP_REASONS: string[] = ['temporary_read_declined', 'bookshelf_user_delete',
    'bookshelf_batch_delete', 'search_result_explicit_remove'];
  private static trimTimer: number = -1;
  /** 刚从阅读记录点开的那本：进度时间还是旧的，别在这时当成太久没读清掉。 */
  private static openedUrl: string = '';

  /** 删书前调用（AppDatabase.beforeBookDelete）。关掉“记录阅读时长”的人不要阅读痕迹，也不留。 */
  static async rememberDeletedBook(book: Book, reason: string): Promise<void> {
    if (!ReadHistoryKeeper.KEEP_REASONS.includes(reason) || !ReadStatsSettingsStore.isRecording() ||
      !ReadResume.keepable(book)) return;
    await appDb.saveReadResume(book.bookUrl, ReadResume.pack(book), book.durChapterTime);
    ReadHistoryKeeper.trimLater();
  }

  /**
   * 这些阅读记录对应的书里能直接接着读的一本，只留了续读信息的先还原成临时书。
   * 书源已经不在本机的打不开，不算；都不行返回空串。
   */
  static async prepareResume(bookKeys: string[]): Promise<string> {
    for (const bookUrl of await appDb.getResumableBookUrls(bookKeys)) {
      const stored = await appDb.getBook(bookUrl);
      const book = stored || ReadResume.unpack(await appDb.getReadResume(bookUrl));
      if (!book || !await appDb.getBookSource(book.origin)) continue;
      ReadHistoryKeeper.openedUrl = bookUrl;
      if (stored) return bookUrl;
      // 同一本书换了域名、又加回书架的，直接开书架上那本。
      const shelf = await SearchBookShelfHelper.findShelfBookByKey(BookIdentity.keyOfBook(book));
      if (shelf) return shelf.bookUrl;
      await appDb.insertBook(book, 'read_history_resume');
      AppStorage.setOrCreate('shelfUpdateTime', Date.now());
      return bookUrl;
    }
    return '';
  }

  /** 阅读记录全部删掉的书，留着的进度也清掉；有书签或划线的临时书、正在播放的不动。 */
  static async forgetWithoutRecords(bookKeys: string[]): Promise<void> {
    const urls = await appDb.getBookUrlsWithoutReadStats(bookKeys);
    if (urls.length === 0) return;
    await ReadHistoryKeeper.remove(await appDb.getUnshelvedReadBooks(urls), 'read_history_forget');
  }

  static trimLater(): void {
    if (ReadHistoryKeeper.trimTimer >= 0) clearTimeout(ReadHistoryKeeper.trimTimer);
    ReadHistoryKeeper.trimTimer = setTimeout((): void => {
      ReadHistoryKeeper.trimTimer = -1;
      ReadHistoryKeeper.trim().catch((error: Error): void => {
        console.warn('清理未上架书籍的阅读进度失败:', error);
      });
    }, ReadHistoryKeeper.TRIM_DELAY_MS);
  }

  private static async trim(): Promise<void> {
    const items = await appDb.getUnshelvedReadBooks();
    if (items.length <= ReadHistoryKeeper.KEEP_LIMIT) return;
    const outdated = items.slice(ReadHistoryKeeper.KEEP_LIMIT)
      .filter((item: UnshelvedReadBook): boolean => item.bookUrl !== ReadHistoryKeeper.openedUrl);
    await ReadHistoryKeeper.remove(outdated, 'read_history_trim');
  }

  private static async remove(items: UnshelvedReadBook[], reason: string): Promise<void> {
    let removedBook = false;
    for (const item of items) {
      if (!item.stored) {
        await appDb.deleteReadResume(item.bookUrl);
        continue;
      }
      if (item.marked || ReaderTtsFloatingSession.isPlayingBook(item.bookUrl)) continue;
      // 列表读出来之后可能刚被加进书架，删之前再看一眼。
      const book = await appDb.getBook(item.bookUrl);
      if (!book || !book.pendingAddToShelf) continue;
      await appDb.deleteBook(item.bookUrl, reason);
      removedBook = true;
    }
    if (removedBook) AppStorage.setOrCreate('shelfUpdateTime', Date.now());
  }
}
