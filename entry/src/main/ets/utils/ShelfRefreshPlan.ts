import type { Book } from '@legado/sourceengine';

/** 检查更新时因同一个原因跳过的书，胶囊清单里占一行。 */
export class ShelfRefreshSkipGroup {
  static readonly FINISHED: string = '已完结';
  static readonly LOCAL: string = '本地书';
  static readonly DISABLED: string = '已关闭检查';

  readonly label: string;
  readonly books: Book[] = [];

  constructor(label: string) {
    this.label = label;
  }

  /** 清单一行放得下的几本书名，放不下的由界面省略。 */
  names(): string {
    return this.books.slice(0, 6).map((book: Book): string => book.name).join('、');
  }
}

/** 一批书里哪些要检查新章节、哪些跳过。每本书只归一处，要检查的加跳过的等于书架标题旁的本数。 */
export class ShelfRefreshPlan {
  readonly targets: Book[] = [];
  readonly skipped: ShelfRefreshSkipGroup[] = [];

  static of(books: Book[], isLocal: (book: Book) => boolean): ShelfRefreshPlan {
    const plan = new ShelfRefreshPlan();
    const finished = new ShelfRefreshSkipGroup(ShelfRefreshSkipGroup.FINISHED);
    const local = new ShelfRefreshSkipGroup(ShelfRefreshSkipGroup.LOCAL);
    const disabled = new ShelfRefreshSkipGroup(ShelfRefreshSkipGroup.DISABLED);
    for (const book of books) {
      if (!book.bookUrl || isLocal(book)) {
        local.books.push(book);
      } else if (!book.canUpdate) {
        disabled.books.push(book);
      } else if (ShelfRefreshPlan.statusMarker(book.kind || '', book.status || '', book.customTag || '') === 'finished') {
        finished.books.push(book);
      } else {
        plan.targets.push(book);
      }
    }
    for (const group of [finished, local, disabled]) {
      if (group.books.length > 0) plan.skipped.push(group);
    }
    return plan;
  }

  static countOf(groups: ShelfRefreshSkipGroup[], label: string = ''): number {
    let count = 0;
    for (const group of groups) {
      if (!label || group.label === label) count += group.books.length;
    }
    return count;
  }

  /** 从分类、书源状态和自定义标签里读出的完结标记：'finished'、'ongoing'，读不出时为空串。 */
  static statusMarker(kind: string, status: string, customTag: string): string {
    const text = `${kind},${status},${customTag}`.replace(/\s+/g, '');
    if (!text.replace(/,/g, '')) return '';
    if (/(连载中|連載中|连载|連載|未完结|未完結|未完|更新中|ongoing|serializing)/i.test(text)) return 'ongoing';
    // 只有书源状态按含字判断。分类里常塞着一串标签（聚合书源尤其多），自定义标签是用户随手起的，都只认整个标签
    // 就是“完结”一类的，免得“全本推荐”“看完”“等完结”把连载书当成完结、检查更新时跳过。
    if (/(已完结|已完結|完结|完結|完本|全本|^已?完$|completed|complete|finished)/i.test(status.replace(/\s+/g, ''))) {
      return 'finished';
    }
    const finishedTag = /^(状态[:：]?)?(已完结|已完結|完结|完結|已完本|完本|全本|已完|completed|complete|finished)$/i;
    return `${kind},${customTag}`.split(/[,，、|/;；\s]+/).some((tag: string): boolean => finishedTag.test(tag)) ?
      'finished' : '';
  }
}

/**
 * 一轮检查更新的派书队列：同一书源限几本同时查。
 * 胶囊和清单只算 show() 过的书。静默检查查的是全部书（含隐私书架和别的分组），下拉接手时只把眼前这页书架的书算进来，
 * 没排进这一轮的补上并排到最前，其余的在后面接着查、不露面。
 */
export class ShelfRefreshQueue {
  private readonly perSource: number;
  private pending: Book[] = [];
  private known: Set<string> = new Set();
  private finished: Set<string> = new Set();
  private shown: Set<string> = new Set();
  private sourceActive: Map<string, number> = new Map();

  constructor(books: Book[], perSource: number) {
    this.perSource = perSource;
    this.enlist(books);
  }

  /** 改按这些书计数，没在这一轮里的补进队列。 */
  show(books: Book[]): void {
    this.enlist(books);
    this.shown = new Set(books.map((book: Book): string => book.bookUrl));
    const first = this.pending.filter((book: Book): boolean => this.shown.has(book.bookUrl));
    const rest = this.pending.filter((book: Book): boolean => !this.shown.has(book.bookUrl));
    this.pending = first.concat(rest);
  }

  hasAll(books: Book[]): boolean {
    return books.every((book: Book): boolean => this.known.has(book.bookUrl));
  }

  /** 取下一本所属书源还没满额的书；剩下的都满额时返回 null。 */
  take(): Book | null {
    const index = this.pending.findIndex((book: Book): boolean =>
      (this.sourceActive.get(book.origin) || 0) < this.perSource);
    if (index < 0) return null;
    const book = this.pending.splice(index, 1)[0];
    this.sourceActive.set(book.origin, (this.sourceActive.get(book.origin) || 0) + 1);
    return book;
  }

  finish(book: Book): void {
    this.sourceActive.set(book.origin, Math.max(0, (this.sourceActive.get(book.origin) || 0) - 1));
    this.finished.add(book.bookUrl);
  }

  pendingCount(): number {
    return this.pending.length;
  }

  isShown(bookUrl: string): boolean {
    return this.shown.has(bookUrl);
  }

  shownTotal(): number {
    return this.shown.size;
  }

  shownChecked(): number {
    let count = 0;
    this.shown.forEach((url: string): void => {
      if (this.finished.has(url)) count++;
    });
    return count;
  }

  /** 眼前的书都查完了，别处的还没有。 */
  onlyHiddenLeft(): boolean {
    return this.shown.size > 0 && this.shownChecked() === this.shown.size && this.finished.size < this.known.size;
  }

  private enlist(books: Book[]): void {
    for (const book of books) {
      if (this.known.has(book.bookUrl)) continue;
      this.known.add(book.bookUrl);
      this.pending.push(book);
    }
  }
}
