import { appDb } from '../model/data/AppDatabase';
import { ReadStatsRank } from '../core/stats/ReadStatsSummary';
import { ReadRecordEdition, ReadResume } from '../core/stats/ReadResume';
import { AppIntentActions } from './AppIntentActions';
import { HdsFeedback } from './HdsFeedback';
import { ReadHistoryKeeper } from './ReadHistoryKeeper';
import { WebParseSettingsStore } from './WebParseSettingsStore';

/** 足迹、车机足迹和阅读统计点一本读过的书，三处走同一套规则。 */
export class ReadHistoryOpener {
  private static opening: boolean = false;

  /**
   * 书架上的书回到阅读页；没在书架上、本机还留着进度的接着读；没留进度但书源还在的打开详情页；
   * 都不行按书名发起全局搜索。网页解析关闭时，不在书架上的书只提示。
   */
  static async open(ui: UIContext, item: ReadStatsRank): Promise<void> {
    if (ReadHistoryOpener.opening) return;
    ReadHistoryOpener.opening = true;
    try {
      if (item.onShelf && item.bookUrl) {
        await ReadHistoryOpener.openReader(ui, item.bookUrl);
        return;
      }
      if (!WebParseSettingsStore.enabled()) {
        HdsFeedback.showToast('这本书不在本机书架');
        return;
      }
      if (await ReadHistoryOpener.openUnshelved(ui, item)) return;
      const name = ReadHistoryOpener.keptName(item);
      if (!name) {
        HdsFeedback.showToast('这本书不在本机书架，书名也没有留存');
        return;
      }
      AppIntentActions.search(name);
    } catch (error) {
      console.error('打开读过的书失败:', error);
      HdsFeedback.showToast('打开失败，请重试');
    } finally {
      ReadHistoryOpener.opening = false;
    }
  }

  private static async openUnshelved(ui: UIContext, item: ReadStatsRank): Promise<boolean> {
    const bookUrl = await ReadHistoryKeeper.prepareResume(item.recordBookKeys);
    if (bookUrl) {
      await ReadHistoryOpener.openReader(ui, bookUrl);
      return true;
    }
    for (const bookKey of item.recordBookKeys) {
      const edition = ReadResume.editionOf(bookKey);
      const source = edition ? await appDb.getBookSource(edition.origin) : null;
      if (!edition || !source) continue;
      await ReadHistoryOpener.openDetail(ui, item, edition, source.bookSourceName);
      return true;
    }
    return false;
  }

  /** 阅读页按书的进度打开，有声书、视频和 PDF 由阅读页自己转过去。 */
  private static async openReader(ui: UIContext, bookUrl: string): Promise<void> {
    await ui.getRouter().pushUrl({ url: 'pages/ReadBook', params: { bookUrl: bookUrl } });
  }

  private static async openDetail(ui: UIContext, item: ReadStatsRank, edition: ReadRecordEdition,
    originName: string): Promise<void> {
    const params: Record<string, string> = {
      'bookUrl': edition.bookUrl,
      'origin': edition.origin,
      'originName': originName,
      'name': ReadHistoryOpener.keptName(item),
      'author': item.author,
      'coverUrl': item.coverUrl,
      'promptAddToShelfOnBack': 'true'
    };
    await ui.getRouter().pushUrl({ url: 'pages/SearchBookDetail', params: params });
  }

  private static keptName(item: ReadStatsRank): string {
    const name = (item.name || '').trim();
    return name === '书名未留存' ? '' : name;
  }
}
