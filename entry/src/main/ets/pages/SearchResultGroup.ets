import { router } from '@kit.ArkUI';
import { SearchBook } from '@legado/sourceengine';
import { SearchBookResultList, searchResultElementId, searchResultKeyOf } from '../components/book/SearchBookResultList';
import { SearchSourceActionController, SearchSourceActionLayer } from '../components/home/SearchSourceActionLayer';
import { DeleteParticleBurst, DeleteParticleLayer } from '../components/common/DeleteParticles';
import { SearchResultSources } from '../core/book/SearchResultSources';
import { ListDissolve } from '../utils/ListDissolve';
import { PageScaffold } from '../components/common/PageScaffold';
import { CollapsingHeader } from '../utils/CollapsingHeader';
import { SearchResultAggregationStore, SearchResultGroupSnapshot } from '../utils/SearchResultAggregationStore';
import { SearchBookShelfChange, SearchBookShelfHelper } from '../utils/SearchBookShelfHelper';
import { ThemeRuntime } from '../theme/ThemeRuntime';
import { syncSystemBars } from '../utils/SystemBars';
import { HdsFeedback } from '../utils/HdsFeedback';
import { AppFontSize } from '../theme/AppFontSize';
import { AppSpacing } from '../theme/AppSpacing';

@Entry
@Component
struct SearchResultGroupPage {
  @StorageLink('appDarkMode') appDarkMode: boolean = false;
  @StorageLink('themeRevision') themeRevision: number = 0;
  @StorageLink('searchExploreShowResultCover') showResultCover: boolean = true;
  @StorageLink('searchExploreShowResultCoverBackground') showResultCoverBackground: boolean = true;
  @StorageLink('searchExploreUseBookshelfCoverGallery') useBookshelfCoverGallery: boolean = false;
  @StorageLink('searchExploreShowResultTags') showResultTags: boolean = true;
  @StorageLink('searchExplorePromptAddToShelfOnBack') promptAddToShelfOnBack: boolean = true;
  @StorageProp('statusBarHeight') statusBarHeight: number = 0;
  @StorageProp('navBarHeight') navBarHeight: number = 0;
  @StorageProp('headerFrosted') headerFrosted: boolean = true;
  @State headerCollapse: number = 0;
  @State books: SearchBook[] = [];
  @State groupTitle: string = '同名书籍';
  @State shelfBookKeys: string[] = [];
  @State busyBookKeys: string[] = [];
  /** 正在消散的结果（刚禁用或删除了它们的书源）。 */
  @State dissolvingResults: string[] = [];
  @State deleteParticleBursts: DeleteParticleBurst[] = [];
  @StorageProp('searchResultSourcesRevision') @Watch('onResultSourcesChanged') resultSourcesRevision: number = 0;
  /** 这一组的全部结果；books 是去掉已禁用、已删除书源后显示的那些。 */
  private allBooks: SearchBook[] = [];
  private sourceActions: SearchSourceActionController = new SearchSourceActionController();
  private token: string = '';
  private scroller: ListScroller = new ListScroller();
  private headerTimer: number = -1;

  aboutToAppear(): void {
    const params = router.getParams() as Record<string, string>;
    this.token = params['token'] || '';
    const snapshot = SearchResultAggregationStore.get(this.token);
    if (snapshot) this.applySnapshot(snapshot);
    else this.groupTitle = params['title'] || '同名书籍';
    this.syncBars();
    this.refreshShelfKeys();
  }

  aboutToDisappear(): void {
    if (this.headerTimer >= 0) clearTimeout(this.headerTimer);
  }

  onPageShow(): void {
    this.syncBars();
    this.refreshShelfKeys();
  }

  build() {
    Stack({ alignContent: Alignment.TopStart }) {
      PageScaffold({
        title: this.groupTitle,
        titleNote: this.allBooks.length > 0 ? `${this.books.length} 个同名结果` : '',
        scrollable: false,
        edgeToEdge: true,
        externalCollapse: this.headerCollapse,
        content: () => {
          this.resultContent()
        }
      })

      // 下面两个浮层靠声明顺序盖在上面，不要给它们加 zIndex 等属性：自定义组件外面挂属性会多包一层铺满整页、
      // 默认接触摸的节点，浮层自己的 HitTestMode.None 管不到它，整页会点不动、滑不动。
      if (this.deleteParticleBursts.length > 0) {
        DeleteParticleLayer({ bursts: this.deleteParticleBursts })
      }

      SearchSourceActionLayer({
        layerId: 'search_group_source_actions',
        controller: this.sourceActions,
        bottomInset: this.navBarHeight,
        insideHome: false,
        removeResults: (url: string): Promise<void> => this.removeSourceResults(url)
      })
    }
    .id('search_result_group_root')
    .width('100%')
    .height('100%')
    .backgroundColor(this.pageColor())
    .expandSafeArea([SafeAreaType.SYSTEM], [SafeAreaEdge.TOP, SafeAreaEdge.BOTTOM])
  }

  @Builder
  resultContent() {
    if (this.books.length > 0) {
      SearchBookResultList({
        books: this.books,
        markTraditional: true,
        scroller: this.scroller,
        shelfBookKeys: this.shelfBookKeys,
        busyBookKeys: this.busyBookKeys,
        showResultCover: this.showResultCover,
        showResultCoverBackground: this.showResultCoverBackground,
        useBookshelfCoverGallery: this.useBookshelfCoverGallery,
        showResultTags: this.showResultTags,
        pageColor: this.pageColor(),
        cardColor: this.cardColor(),
        itemBorderColor: this.groupBorderColor(),
        itemBorderWidth: 1,
        shadowColor: '#00000000',
        primaryTextColor: this.primaryTextColor(),
        secondaryTextColor: this.subTextColor(),
        subTextColor: this.subTextColor(),
        topPadding: PageScaffold.BAR_HEIGHT + this.statusBarHeight,
        bottomPadding: 20 + this.navBarHeight,
        onOpenBook: (book: SearchBook) => this.openBook(book),
        onReadBook: (book: SearchBook) => this.readBook(book),
        onToggleShelf: (book: SearchBook) => this.toggleShelf(book),
        onLongPressBook: (book: SearchBook, x: number, y: number) =>
          this.sourceActions.open(book.name, [book], x, y),
        dissolvingKeys: this.dissolvingResults,
        elementScope: 'group',
        onListScroll: (delta: number, offset: number) => this.followHeader(delta, offset),
        onListScrollStop: (offset: number) => this.settleHeader(offset)
      })
    } else if (this.allBooks.length === 0) {
      Column({ space: AppSpacing.MD }) {
        Text('聚合结果已失效，请返回重新搜索')
          .fontSize(AppFontSize.BODY_LARGE)
          .fontColor(this.subTextColor())
      }
      .width('100%')
      .height('100%')
      .justifyContent(FlexAlign.Center)
    }
  }

  /** 标题跟手收起、展开。关掉“顶部磨砂”时标题没有底，往回滑提前出来会和卡片叠字，改成回到顶部才出来。 */
  private followHeader(delta: number, offset: number): void {
    // 结果不够一屏时往上拽只是回弹，标题不动。
    if (delta > 0 && this.scroller.isAtEnd()) return;
    this.headerCollapse = this.headerFrosted ? CollapsingHeader.next(this.headerCollapse, delta, offset) :
      this.topCollapse(offset);
  }

  /** 列表不上报越过末尾后的回弹，停下后按实际位置校正，免得列表已在顶部、标题和返回键却还收着。 */
  private settleHeader(offset: number): void {
    const target = this.headerFrosted ?
      Math.min(CollapsingHeader.settle(this.headerCollapse, offset), this.topCollapse(offset)) : this.topCollapse(offset);
    if (target === this.headerCollapse) return;
    this.getUIContext().animateTo({ duration: 200, curve: Curve.FastOutSlowIn }, () => {
      this.headerCollapse = target;
    });
  }

  /** 列表顶部留白滑走了多少，收起量不能超过它。 */
  private topCollapse(offset: number): number {
    return Math.round(Math.max(0, Math.min(CollapsingHeader.DISTANCE, offset)));
  }

  /** 去掉或放回一批结果后列表可能缩到不足一屏，等补位动画放完再校正标题。 */
  private settleHeaderLater(): void {
    if (this.headerTimer >= 0) clearTimeout(this.headerTimer);
    this.headerTimer = setTimeout(() => {
      this.headerTimer = -1;
      if (this.books.length > 0) this.settleHeader(this.scroller.currentOffset().yOffset);
    }, 500);
  }

  applySnapshot(snapshot: SearchResultGroupSnapshot): void {
    this.groupTitle = snapshot.title || '同名书籍';
    this.allBooks = snapshot.books.slice();
    this.books = SearchResultSources.visible(this.allBooks);
  }

  onResultSourcesChanged(): void {
    this.books = SearchResultSources.visible(this.allBooks);
    this.settleHeaderLater();
  }

  /** 这组结果播完消散再拿掉；一条都不剩时退回搜索页，撤销胶囊在那里接着显示。 */
  async removeSourceResults(url: string): Promise<void> {
    const keys = this.books.filter((book: SearchBook): boolean => book.origin === url)
      .map((book: SearchBook): string => searchResultKeyOf(book));
    await ListDissolve.fadeOutBatch(this.getUIContext(), keys, (batch: string[]): void => {
      this.dissolvingResults = [...this.dissolvingResults, ...batch];
    }, ListDissolve.particles('search_result_group_root',
      [ThemeRuntime.accentColor(this.appDarkMode), this.primaryTextColor(), this.subTextColor()],
      (key: string): string => searchResultElementId('group', key),
      (): DeleteParticleBurst[] => this.deleteParticleBursts,
      (bursts: DeleteParticleBurst[]): void => { this.deleteParticleBursts = bursts; }));
    ListDissolve.commit(this.getUIContext(), (): void => SearchResultSources.hide(url), (): void => {
      this.dissolvingResults = ListDissolve.without(this.dissolvingResults, keys);
    });
    if (SearchResultSources.visible(this.allBooks).length === 0) router.back();
  }

  async refreshShelfKeys(): Promise<void> {
    try {
      this.shelfBookKeys = await SearchBookShelfHelper.syncShelfKeys(getContext(this), this.books);
    } catch (e) {
      console.warn('同步聚合搜索结果书架状态失败:', e);
    }
  }

  async toggleShelf(book: SearchBook): Promise<void> {
    const key = SearchBookShelfHelper.keyOf(book);
    if (!key || this.busyBookKeys.includes(key)) return;
    this.busyBookKeys = SearchBookShelfHelper.withAddedKey(this.busyBookKeys, key);
    try {
      let change: SearchBookShelfChange;
      if (SearchBookShelfHelper.isInShelf(book, this.shelfBookKeys)) {
        change = await SearchBookShelfHelper.removeFromShelf(getContext(this), book);
        this.shelfBookKeys = SearchBookShelfHelper.withoutKey(this.shelfBookKeys, change.requestKey);
      } else {
        change = await SearchBookShelfHelper.addToShelf(getContext(this), book, this.getUIContext());
        this.applyAddedChange(change);
      }
    } catch (e) {
      console.error('更新聚合搜索结果书架状态失败:', e);
      HdsFeedback.showToast('操作失败');
    } finally {
      this.busyBookKeys = SearchBookShelfHelper.withoutKey(this.busyBookKeys, key);
    }
  }

  async readBook(book: SearchBook): Promise<void> {
    const key = SearchBookShelfHelper.keyOf(book);
    if (!key || this.busyBookKeys.includes(key)) return;
    let shelfKey = key;
    if (!SearchBookShelfHelper.isInShelf(book, this.shelfBookKeys)) {
      this.busyBookKeys = SearchBookShelfHelper.withAddedKey(this.busyBookKeys, key);
      try {
        const change = await SearchBookShelfHelper.addToShelf(getContext(this), book, this.getUIContext());
        this.applyAddedChange(change);
        // Declined switching the shelf copy of the same work to this result.
        if (!change.shelfKey) return;
        shelfKey = change.shelfKey;
      } catch (e) {
        console.error('准备阅读书籍失败:', e);
        HdsFeedback.showToast('书籍准备失败，请稍后重试');
        return;
      } finally {
        this.busyBookKeys = SearchBookShelfHelper.withoutKey(this.busyBookKeys, key);
      }
    }
    const shelfBook = await SearchBookShelfHelper.findShelfBookByKey(shelfKey, true);
    if (!shelfBook?.bookUrl) {
      HdsFeedback.showToast('书籍准备失败，请稍后重试');
      return;
    }
    router.pushUrl({ url: 'pages/ReadBook', params: { bookUrl: shelfBook.bookUrl } });
  }

  applyAddedChange(change: SearchBookShelfChange): void {
    let keys = this.shelfBookKeys;
    if (change.replacedKey && change.replacedKey !== change.shelfKey) {
      keys = SearchBookShelfHelper.withoutKey(keys, change.replacedKey);
    }
    this.shelfBookKeys = SearchBookShelfHelper.withAddedKey(keys, change.shelfKey);
  }

  openBook(book: SearchBook): void {
    router.pushUrl({
      url: 'pages/SearchBookDetail',
      params: {
        bookUrl: book.bookUrl,
        tocUrl: book.tocUrl,
        origin: book.origin,
        originName: book.originName,
        name: book.name,
        author: book.author,
        kind: book.kind,
        status: book.status,
        coverUrl: book.coverUrl,
        intro: book.intro,
        latestChapterTitle: book.latestChapterTitle,
        wordCount: book.wordCount,
        updateTime: book.updateTime,
        type: String(book.type || 0),
        variable: book.variable || '',
        promptAddToShelfOnBack: this.promptAddToShelfOnBack ? 'true' : 'false'
      }
    });
  }

  syncBars(): void {
    syncSystemBars(getContext(this), this.appDarkMode, this.pageColor());
  }

  pageColor(): string { return ThemeRuntime.pageColor(this.appDarkMode); }
  cardColor(): string { return ThemeRuntime.cardColor(this.appDarkMode); }
  primaryTextColor(): string { return ThemeRuntime.primaryTextColor(this.appDarkMode); }
  subTextColor(): string { return ThemeRuntime.subTextColor(this.appDarkMode); }
  groupBorderColor(): string { return this.appDarkMode ? '#262A31' : '#FFFFFF'; }
}
