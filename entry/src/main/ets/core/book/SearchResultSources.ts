import { SearchBook } from '@legado/sourceengine';

/** 一组搜索结果里的一个书源，和它给出的结果。 */
export class SearchSourceRow {
  url: string = '';
  name: string = '';
  detail: string = '';
  count: number = 0;
  locked: boolean = false;
}

/**
 * 这次搜索的全部结果，以及其中刚被禁用或删除的书源。搜索页和同名结果页共用一份：在哪一页去掉书源，
 * 两页都不再显示它的结果，搜索没结束时它后面返回的也一样。原始结果留着，撤销就能放回来；新一轮搜索时清空。
 */
export class SearchResultSources {
  /** 去掉或放回书源时加一，两个页面监听它重新筛一遍结果。 */
  static readonly REVISION_KEY: string = 'searchResultSourcesRevision';
  private static results: SearchBook[] = [];
  private static hidden: Set<string> = new Set<string>();

  static track(results: SearchBook[]): void {
    SearchResultSources.results = results;
  }

  /** 插件提供的书源：规则在插件里，不能当普通书源编辑；删了下次启动插件又会补回来。 */
  static fromPlugin(url: string): boolean {
    return url.startsWith('plugin://');
  }

  /** 这个书源这次一共搜出几条。 */
  static countOf(url: string): number {
    return SearchResultSources.results.filter((book: SearchBook): boolean => book.origin === url).length;
  }

  static visible(books: SearchBook[]): SearchBook[] {
    if (SearchResultSources.hidden.size === 0) return books;
    return books.filter((book: SearchBook): boolean => !SearchResultSources.hidden.has(book.origin));
  }

  static hide(url: string): void {
    SearchResultSources.hidden.add(url);
    SearchResultSources.notify();
  }

  static show(urls: string[]): void {
    for (const url of urls) SearchResultSources.hidden.delete(url);
    SearchResultSources.notify();
  }

  static reset(): void {
    SearchResultSources.results = [];
    if (SearchResultSources.hidden.size === 0) return;
    SearchResultSources.hidden.clear();
    SearchResultSources.notify();
  }

  /** 按书源归并，顺序跟结果一致；说明写最新章节，同一书源给出好几条时先写条数。 */
  static rowsOf(books: SearchBook[]): SearchSourceRow[] {
    const rows: Map<string, SearchSourceRow> = new Map<string, SearchSourceRow>();
    const latest: Map<string, string> = new Map<string, string>();
    for (const book of books) {
      if (!book.origin) continue;
      let row = rows.get(book.origin);
      if (!row) {
        row = new SearchSourceRow();
        row.url = book.origin;
        rows.set(book.origin, row);
      }
      row.count++;
      if (!row.name) row.name = (book.originName || '').trim();
      if (!latest.get(book.origin)) latest.set(book.origin, (book.latestChapterTitle || '').trim());
    }
    const result = Array.from(rows.values());
    for (const row of result) {
      if (!row.name) row.name = row.url;
      const parts: string[] = row.count > 1 ? [`${row.count} 条结果`] : [];
      const chapter = latest.get(row.url) || '';
      if (chapter) parts.push(`最新：${chapter}`);
      row.detail = parts.join(' · ') || '没有最新章节信息';
    }
    return result;
  }

  /** 撤销胶囊的标题。一次处理了几个书源时只写个数。 */
  static removedTitle(names: string[], deleted: number): string {
    const verb = deleted === names.length ? '已删除' : (deleted === 0 ? '已禁用' : '已处理');
    return names.length === 1 ? `${verb}“${names[0]}”` : `${verb} ${names.length} 个书源`;
  }

  /** 删除前的提醒：titles 只含能写出来的书名（隐私书不写），total 是用着这个书源的全部本数。 */
  static inUseText(titles: string[], total: number): string {
    const shown = titles.slice(0, 3);
    const list = shown.length === 0 ? '' : `：${shown.join('、')}${total > shown.length ? ' 等' : ''}`;
    return `书架上有 ${total} 本书在用它${list}。删除后这${total === 1 ? '本' : '几本'}不能更新，没缓存的章节也打不开。`;
  }

  private static notify(): void {
    AppStorage.setOrCreate(SearchResultSources.REVISION_KEY,
      (AppStorage.get<number>(SearchResultSources.REVISION_KEY) || 0) + 1);
  }
}
