import relationalStore from '@ohos.data.relationalStore';
import { AppDatabase } from '../model/data/AppDatabase';
import { SearchResultSources } from '../core/book/SearchResultSources';
import { ExploreResultCache } from './ExploreResultCache';

/** 刚去掉的一个书源，撤销时按它恢复。 */
export class SearchSourceRemovalEntry {
  url: string = '';
  name: string = '';
  /** 去掉的结果条数。 */
  count: number = 0;
  deleted: boolean = false;
  /** 删掉的整行原始数据；禁用时为空。 */
  row: relationalStore.ValuesBucket | null = null;
}

/**
 * 在搜索结果里禁用、删除书源，以及随后几秒内的撤销。改动立即写库，撤销再写回去：这期间退出应用也不会丢。
 * 待撤销的内容放在这里而不是页面里，从同名结果页返回搜索页后撤销胶囊还在。
 */
export class SearchSourceRemoval {
  static readonly REVISION_KEY: string = 'searchSourceRemovalRevision';
  static readonly UNDO_MS: number = 6000;
  private static entries: SearchSourceRemovalEntry[] = [];
  private static timer: number = -1;
  /** 已经改了库、撤销胶囊还没出来（结果正在消散，或面板还没关），以及正在撤销的书源。 */
  private static leaving: Set<string> = new Set<string>();

  /** 返回空表示没有改成：书源不在了，或者已锁定。 */
  static async remove(context: Context, url: string, name: string, deleting: boolean):
    Promise<SearchSourceRemovalEntry | null> {
    const db = AppDatabase.getInstance();
    await db.initWithContext(context);
    const entry = new SearchSourceRemovalEntry();
    entry.url = url;
    entry.name = name;
    entry.count = SearchResultSources.countOf(url);
    entry.deleted = deleting;
    SearchSourceRemoval.leaving.add(url);
    let removed = false;
    try {
      if (deleting) {
        entry.row = await db.takeBookSource(url);
        removed = !!entry.row;
      } else {
        const source = await db.getBookSource(url);
        if (source && !source.isLocked) {
          await db.updateBookSourceListFields(url, { 'enabled': 0 });
          removed = true;
        }
      }
    } finally {
      if (!removed) SearchSourceRemoval.leaving.delete(url);
    }
    if (!removed) return null;
    // 只清发现页的缓存，不挡后面的界面反馈。
    ExploreResultCache.invalidateSources(context, [url]);
    return entry;
  }

  static pending(): SearchSourceRemovalEntry[] {
    return SearchSourceRemoval.entries;
  }

  /** 还能撤销的书源：自选的搜索范围里先留着，撤销后仍在范围内。 */
  static undoable(url: string): boolean {
    return SearchSourceRemoval.leaving.has(url) ||
      SearchSourceRemoval.entries.some((entry: SearchSourceRemovalEntry): boolean => entry.url === url);
  }

  /** 显示撤销胶囊；上一次的还没消失就被这次顶掉。 */
  static offerUndo(entries: SearchSourceRemovalEntry[]): void {
    if (entries.length === 0) return;
    SearchSourceRemoval.stopTimer();
    SearchSourceRemoval.entries = entries.slice();
    for (const entry of entries) SearchSourceRemoval.leaving.delete(entry.url);
    SearchSourceRemoval.timer = setTimeout((): void => {
      SearchSourceRemoval.timer = -1;
      SearchSourceRemoval.dismiss();
    }, SearchSourceRemoval.UNDO_MS);
    SearchSourceRemoval.notify();
  }

  static dismiss(): void {
    SearchSourceRemoval.stopTimer();
    if (SearchSourceRemoval.entries.length === 0) return;
    SearchSourceRemoval.entries = [];
    SearchSourceRemoval.notify();
  }

  static async undo(context: Context): Promise<void> {
    const entries = SearchSourceRemoval.entries;
    for (const entry of entries) SearchSourceRemoval.leaving.add(entry.url);
    SearchSourceRemoval.dismiss();
    if (entries.length === 0) return;
    const db = AppDatabase.getInstance();
    const urls: string[] = [];
    try {
      await db.initWithContext(context);
      for (const entry of entries) {
        if (entry.row) await db.putBackBookSource(entry.row);
        else await db.updateBookSourceListFields(entry.url, { 'enabled': 1 });
        urls.push(entry.url);
      }
    } finally {
      for (const entry of entries) SearchSourceRemoval.leaving.delete(entry.url);
      // 中途失败时，已经恢复的照样放回结果。
      if (urls.length > 0) {
        SearchResultSources.show(urls);
        ExploreResultCache.invalidateSources(context, urls);
      }
    }
  }

  private static stopTimer(): void {
    if (SearchSourceRemoval.timer >= 0) clearTimeout(SearchSourceRemoval.timer);
    SearchSourceRemoval.timer = -1;
  }

  private static notify(): void {
    AppStorage.setOrCreate(SearchSourceRemoval.REVISION_KEY,
      (AppStorage.get<number>(SearchSourceRemoval.REVISION_KEY) || 0) + 1);
  }
}
