import relationalStore from '@ohos.data.relationalStore';
import { Book } from '@legado/sourceengine';

/** 一本书的几个时间点（毫秒）。0 表示还没有，或不知道是什么时候。 */
export class BookTimeline {
  bookUrl: string = '';
  /** 加入书架；本地书是导入的时间。 */
  addedAt: number = 0;
  /** 第一次留下阅读进度。 */
  startedAt: number = 0;
  /** 第一次读到最后一章的末尾。 */
  finishedAt: number = 0;
}

/**
 * 书的时间点单独存一张表：书籍对象在阅读页、后台任务里各留着一份，整行写回时会把别处刚记下的时间盖掉。
 * 库里 0 是还没发生，UNKNOWN 是已经发生、不知道什么时候（记录开始之前的旧书，别的设备或备份带来的书），
 * 所以旧书再翻到末尾不会被当成刚读完。每个时间只记第一次。
 *
 * 只在本机记，随备份走；记不下来只留日志，不影响存书和存进度。
 */
export class BookTimelineTable {
  static readonly UNKNOWN: number = -1;
  private static readonly BATCH: number = 200;
  static readonly CREATE_SQL: string = `CREATE TABLE IF NOT EXISTS book_timeline (
    bookUrl TEXT PRIMARY KEY, addedAt INTEGER NOT NULL DEFAULT 0,
    startedAt INTEGER NOT NULL DEFAULT 0, finishedAt INTEGER NOT NULL DEFAULT 0)`;
  /** 不是用户在这台设备上加的书：原来什么时候加的不知道。 */
  private static readonly CARRIED: string[] = ['cloud_restore_insert', 'cloud_restore_update', 'cloud_book_placeholder',
    'continuation'];
  /** 这次运行里已经记过的，翻页存进度时不再去碰库。 */
  private static readonly shelved: Set<string> = new Set();
  private static readonly started: Set<string> = new Set();
  private static readonly finished: Set<string> = new Set();

  /** 升级时给已有的书建行。读过的书，开始时间从阅读记录里找得到就用上。 */
  static async migrate(store: relationalStore.RdbStore, books: Book[]): Promise<void> {
    const readAt = new Map<string, number>();
    const rows = await store.querySql(
      'SELECT bookUrl, MIN(startedAt) FROM read_stats_records WHERE startedAt>0 AND deletedAt=0 GROUP BY bookUrl');
    try {
      while (rows.goToNextRow()) readAt.set(rows.getString(0), rows.getLong(1));
    } finally {
      rows.close();
    }
    // 上次升级到一半被打断的话，从头再来。
    await store.executeSql('DELETE FROM book_timeline');
    for (let from = 0; from < books.length; from += BookTimelineTable.BATCH) {
      await store.batchInsert('book_timeline', books.slice(from, from + BookTimelineTable.BATCH)
        .map((book: Book): relationalStore.ValuesBucket => BookTimelineTable.bucket(book,
          BookTimelineTable.importedAt(book) || BookTimelineTable.UNKNOWN,
          readAt.get(book.bookUrl) || BookTimelineTable.UNKNOWN)));
    }
  }

  /** 库里新增了一本书；试读占位还不算加入书架。 */
  static async inserted(store: relationalStore.RdbStore, book: Book, reason: string): Promise<void> {
    const carried = BookTimelineTable.CARRIED.includes(reason);
    const imported = reason === 'cloud_book_placeholder' ? 0 : BookTimelineTable.importedAt(book);
    await BookTimelineTable.guard(async (): Promise<void> => {
      BookTimelineTable.forget(book.bookUrl);
      const row = BookTimelineTable.bucket(book,
        imported || (carried ? BookTimelineTable.UNKNOWN : Date.now()), BookTimelineTable.UNKNOWN);
      await store.executeSql(
        'INSERT OR REPLACE INTO book_timeline (bookUrl, addedAt, startedAt, finishedAt) VALUES (?, ?, ?, ?)',
        [row['bookUrl'], row['addedAt'], row['startedAt'], row['finishedAt']]);
      if (!book.pendingAddToShelf) BookTimelineTable.shelved.add(book.bookUrl);
    });
  }

  /** 书在书架上：试读之后留下来的，这时才算加入。 */
  static async onShelf(store: relationalStore.RdbStore, bookUrl: string, reason: string): Promise<void> {
    if (BookTimelineTable.shelved.has(bookUrl)) return;
    await BookTimelineTable.guard(async (): Promise<void> => {
      await BookTimelineTable.first(store, 'addedAt', bookUrl,
        BookTimelineTable.CARRIED.includes(reason) ? BookTimelineTable.UNKNOWN : Date.now());
      BookTimelineTable.shelved.add(bookUrl);
    });
  }

  /** 存下了阅读进度：只改了排版设置、还停在开头的不算开始读。 */
  static async progressed(store: relationalStore.RdbStore, bookUrl: string, chapterIndex: number, chapterPos: number,
    variable: string, at: number): Promise<void> {
    if (BookTimelineTable.started.has(bookUrl)) return;
    const book = new Book();
    book.durChapterIndex = chapterIndex;
    book.durChapterPos = chapterPos;
    book.variable = variable;
    if (Book.hasStartedReading(book)) await BookTimelineTable.begun(store, bookUrl, at);
  }

  /** 开始读了；at 传 UNKNOWN 表示是在别的设备上、或备份之前开始的。 */
  static async begun(store: relationalStore.RdbStore, bookUrl: string, at: number): Promise<void> {
    if (BookTimelineTable.started.has(bookUrl)) return;
    await BookTimelineTable.guard(async (): Promise<void> => {
      await BookTimelineTable.first(store, 'startedAt', bookUrl, at);
      BookTimelineTable.started.add(bookUrl);
    });
  }

  /** 读到了全书末尾，返回是不是第一次。 */
  static async ended(store: relationalStore.RdbStore, bookUrl: string, at: number): Promise<boolean> {
    if (BookTimelineTable.finished.has(bookUrl)) return false;
    let first = false;
    await BookTimelineTable.guard(async (): Promise<void> => {
      first = await BookTimelineTable.first(store, 'finishedAt', bookUrl, at);
      BookTimelineTable.finished.add(bookUrl);
    });
    return first;
  }

  /** 换源后书的地址变了，时间跟着走。 */
  static async moved(store: relationalStore.RdbStore, from: string, to: string): Promise<void> {
    await BookTimelineTable.guard(async (): Promise<void> => {
      BookTimelineTable.forget(from);
      BookTimelineTable.forget(to);
      await store.executeSql('DELETE FROM book_timeline WHERE bookUrl=? AND EXISTS ' +
        '(SELECT 1 FROM book_timeline WHERE bookUrl=?)', [to, from]);
      await store.executeSql('UPDATE book_timeline SET bookUrl=? WHERE bookUrl=?', [to, from]);
    });
  }

  static async removed(store: relationalStore.RdbStore, bookUrl: string): Promise<void> {
    await BookTimelineTable.guard(async (): Promise<void> => {
      BookTimelineTable.forget(bookUrl);
      await store.executeSql('DELETE FROM book_timeline WHERE bookUrl=?', [bookUrl]);
    });
  }

  /** 给外面看的：不知道的一律是 0。 */
  static async read(store: relationalStore.RdbStore): Promise<Map<string, BookTimeline>> {
    const result = new Map<string, BookTimeline>();
    for (const item of await BookTimelineTable.rows(store)) {
      item.addedAt = Math.max(0, item.addedAt);
      item.startedAt = Math.max(0, item.startedAt);
      item.finishedAt = Math.max(0, item.finishedAt);
      result.set(item.bookUrl, item);
    }
    return result;
  }

  /** 备份用，“发生过但不知道时间”也照原样带上。 */
  static async rows(store: relationalStore.RdbStore): Promise<BookTimeline[]> {
    const result: BookTimeline[] = [];
    const rows = await store.querySql('SELECT bookUrl, addedAt, startedAt, finishedAt FROM book_timeline');
    try {
      while (rows.goToNextRow()) {
        const item = new BookTimeline();
        item.bookUrl = rows.getString(0);
        item.addedAt = rows.getLong(1);
        item.startedAt = rows.getLong(2);
        item.finishedAt = rows.getLong(3);
        result.push(item);
      }
    } finally {
      rows.close();
    }
    return result;
  }

  /** 恢复备份：书已经在库里的才并进去，两边都有时取更早的。没选恢复进度时只恢复加入时间。 */
  static async restore(store: relationalStore.RdbStore, saved: BookTimeline[], withProgress: boolean): Promise<void> {
    await BookTimelineTable.guard(async (): Promise<void> => {
      const current = new Map<string, BookTimeline>();
      for (const item of await BookTimelineTable.rows(store)) current.set(item.bookUrl, item);
      for (const item of saved) {
        const row = item && typeof item.bookUrl === 'string' ? current.get(item.bookUrl) : undefined;
        if (!row) continue;
        await store.executeSql('UPDATE book_timeline SET addedAt=?, startedAt=?, finishedAt=? WHERE bookUrl=?', [
          BookTimelineTable.earlier(row.addedAt, item.addedAt),
          withProgress ? BookTimelineTable.earlier(row.startedAt, item.startedAt) : row.startedAt,
          withProgress ? BookTimelineTable.earlier(row.finishedAt, item.finishedAt) : row.finishedAt, row.bookUrl]);
        BookTimelineTable.forget(row.bookUrl);
      }
    });
  }

  private static earlier(current: number, saved: number): number {
    const other = Number.isFinite(saved) ? Math.floor(saved) : 0;
    if (other > 0) return current > 0 ? Math.min(current, other) : other;
    return current === 0 && other < 0 ? BookTimelineTable.UNKNOWN : current;
  }

  /** 本地书导入时记在书里的时间。 */
  private static importedAt(book: Book): number {
    const time = Number(book.getVariable('bookAddTime'));
    return Number.isFinite(time) && time > 0 ? Math.floor(time) : 0;
  }

  /** 照书现在的样子建一行：试读的还没加入，没读过的还没开始；停在末章末尾的早就读完了，之后再翻到也不算刚读完。 */
  private static bucket(book: Book, addedAt: number, startedAt: number): relationalStore.ValuesBucket {
    const started = Book.hasStartedReading(book);
    const pages = Number(book.getVariable('readProgressPageCount')) || 0;
    const ended = started && book.totalChapterNum > 0 && book.durChapterIndex >= book.totalChapterNum - 1 &&
      book.durChapterPos >= pages - 1;
    return {
      bookUrl: book.bookUrl,
      addedAt: book.pendingAddToShelf ? 0 : addedAt,
      startedAt: started ? startedAt : 0,
      finishedAt: ended ? BookTimelineTable.UNKNOWN : 0
    };
  }

  private static async first(store: relationalStore.RdbStore, column: string, bookUrl: string, at: number): Promise<boolean> {
    const bucket: relationalStore.ValuesBucket = {};
    bucket[column] = at > 0 ? Math.floor(at) : BookTimelineTable.UNKNOWN;
    const predicates = new relationalStore.RdbPredicates('book_timeline');
    predicates.equalTo('bookUrl', bookUrl);
    predicates.equalTo(column, 0);
    return await store.update(bucket, predicates) > 0;
  }

  private static forget(bookUrl: string): void {
    BookTimelineTable.shelved.delete(bookUrl);
    BookTimelineTable.started.delete(bookUrl);
    BookTimelineTable.finished.delete(bookUrl);
  }

  private static async guard(work: () => Promise<void>): Promise<void> {
    try {
      await work();
    } catch (error) {
      console.warn('[BookTimeline] 记录书籍时间失败:', error);
    }
  }
}
