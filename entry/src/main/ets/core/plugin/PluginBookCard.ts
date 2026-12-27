import { BoundPluginContribution, PluginBookCardContribution, PluginRegistry } from '@legado/pluginengine';
import { PluginThoughtSheet } from './PluginThoughtSheet';

/** 详情页正在看的那本书。 */
export interface PluginBookCardBook {
  bookUrl: string;
  bookName: string;
  author: string;
  sourceUrl: string;
  sourceName: string;
  inShelf: boolean;
}

export interface PluginBookCardPair {
  label: string;
  value: string;
  copyable: boolean;
}

export interface PluginBookCardItem {
  title: string;
  subtitle: string;
  meta: string;
  content: string;
  badge: string;
  image: string;
}

/** 一块内容；type 决定用哪几个字段。 */
export class PluginBookCardBlock {
  type: string = '';
  title: string = '';
  pairs: PluginBookCardPair[] = [];
  tags: string[] = [];
  content: string = '';
  collapsed: boolean = false;
  items: PluginBookCardItem[] = [];
}

export interface PluginBookCardButton {
  id: string;
  label: string;
  primary: boolean;
}

export class PluginBookCardContent {
  title: string = '';
  subtitle: string = '';
  badge: string = '';
  image: string = '';
  blocks: PluginBookCardBlock[] = [];
  buttons: PluginBookCardButton[] = [];
  /** 没有内容时插件给的说明，例如“请先登录”。 */
  message: string = '';
}

/** 书籍详情页的一张信息卡：插件给纯数据，宿主画。关掉再打开还是上次的内容，要新的由读者点刷新。 */
export class PluginBookCard {
  static readonly METRICS: string = 'metrics';
  static readonly FIELDS: string = 'fields';
  static readonly TEXT: string = 'text';
  static readonly TAGS: string = 'tags';
  static readonly LIST: string = 'list';
  private static readonly MAX_BLOCKS: number = 20;
  private static readonly MAX_BATCH: number = 50;
  private static readonly MAX_ITEMS: number = 500;

  readonly pluginId: string;
  readonly pluginName: string;
  readonly cardId: string;
  readonly label: string;
  content: PluginBookCardContent | null = null;
  hasMore: boolean = false;
  private readonly handler: string;
  private readonly slowActions: boolean;
  private readonly book: PluginBookCardBook;
  private state: unknown = null;
  private loading: Promise<string> | null = null;

  constructor(bound: BoundPluginContribution<PluginBookCardContribution>, book: PluginBookCardBook) {
    const manifest = bound.plugin.manifest;
    this.pluginId = manifest.id;
    this.pluginName = manifest.name;
    this.cardId = bound.contribution.id;
    this.label = bound.contribution.title;
    this.handler = bound.contribution.handler;
    this.slowActions = manifest.permissions.includes('webview.verify');
    this.book = book;
  }

  /** 取整张卡；正在取的时候再调只等同一次。返回要顺便提示的一句话，没有则为空串。 */
  load(refresh: boolean): Promise<string> {
    if (!this.loading) {
      this.loading = this.ask(refresh ? 'refresh' : 'open', {}).then((data: unknown): string => {
        this.replace(data);
        return this.content?.message ? '' : PluginBookCard.toast(data);
      }).finally((): void => {
        this.loading = null;
      });
    }
    return this.loading;
  }

  /** 给最后一个列表块续上一批，返回这一批。 */
  async more(): Promise<PluginBookCardItem[]> {
    const content = this.content;
    const list = PluginBookCard.lastList(content);
    if (!list) return [];
    const data = PluginBookCard.record(await this.ask('more', { loaded: list.items.length }));
    // 等的时候整张卡被换掉了，这一批不属于新的列表。
    if (this.content !== content) return [];
    const added = this.items(data['items']).slice(0, PluginBookCard.MAX_ITEMS - list.items.length);
    list.items = list.items.concat(added);
    if (data['state'] !== undefined) this.state = data['state'];
    // 说还有却一条都没给：不再继续要，免得一直转。
    this.hasMore = data['hasMore'] === true && added.length > 0 && list.items.length < PluginBookCard.MAX_ITEMS;
    return added;
  }

  /** 点了卡片底部的按钮。返回要提示的一句话。 */
  async act(actionId: string): Promise<string> {
    const data = await this.ask('action', { actionId });
    if (Array.isArray(PluginBookCard.record(data)['blocks'])) this.replace(data);
    return PluginBookCard.toast(data);
  }

  private async ask(reason: string, extra: Record<string, unknown>): Promise<unknown> {
    // 声明 bookCards 必须有 bookshelf.read，书籍身份可以直接给。
    const result = await PluginRegistry.getInstance().invokePlugin<unknown>(this.pluginId, this.handler,
      { ...this.book, cardId: this.cardId, reason, state: this.state, ...extra },
      { cpuTimeoutMs: 3000, wallTimeoutMs: reason === 'action' && this.slowActions ? 300000 : 30000, interactive: true });
    return result.data;
  }

  private replace(data: unknown): void {
    const record = PluginBookCard.record(data);
    const next = new PluginBookCardContent();
    next.title = PluginBookCard.text(record['title'], 40) || this.label;
    next.subtitle = PluginBookCard.text(record['subtitle'], 80);
    next.badge = PluginBookCard.text(record['badge'], 12);
    next.image = this.images()(record['image']);
    const blocks = record['blocks'];
    for (const raw of (Array.isArray(blocks) ? blocks : []) as unknown[]) {
      if (next.blocks.length >= PluginBookCard.MAX_BLOCKS) break;
      const block = this.block(raw);
      if (block) next.blocks.push(block);
    }
    const actions = record['actions'];
    for (const raw of (Array.isArray(actions) ? actions : []) as unknown[]) {
      const item = PluginBookCard.record(raw);
      const id = PluginBookCard.text(item['id'], 48);
      const label = PluginBookCard.text(item['label'], 12);
      if (id && label && next.buttons.length < 4) next.buttons.push({ id, label, primary: item['style'] === 'primary' });
    }
    if (next.blocks.length === 0) next.message = PluginBookCard.toast(data);
    this.content = next;
    this.state = record['state'] ?? null;
    this.hasMore = record['hasMore'] === true && PluginBookCard.lastList(next) !== null;
  }

  /** 空的和不认识的块返回 null，新版本加的类型在旧宿主上只是不显示。 */
  private block(raw: unknown): PluginBookCardBlock | null {
    const record = PluginBookCard.record(raw);
    const items = (Array.isArray(record['items']) ? record['items'] : []) as unknown[];
    const block = new PluginBookCardBlock();
    block.type = PluginBookCard.text(record['type'], 16);
    block.title = PluginBookCard.text(record['title'], 24);
    switch (block.type) {
      case PluginBookCard.METRICS:
        block.pairs = PluginBookCard.pairs(items, 6, 16);
        return block.pairs.length > 0 ? block : null;
      case PluginBookCard.FIELDS:
        block.pairs = PluginBookCard.pairs(items, 20, 200);
        return block.pairs.length > 0 ? block : null;
      case PluginBookCard.TEXT:
        block.content = PluginBookCard.text(record['content'], 10000);
        block.collapsed = record['collapsed'] === true;
        return block.content ? block : null;
      case PluginBookCard.TAGS:
        block.tags = items.map((item: unknown): string => PluginBookCard.text(item, 16))
          .filter((item: string, index: number, all: string[]): boolean => !!item && all.indexOf(item) === index).slice(0, 20);
        return block.tags.length > 0 ? block : null;
      case PluginBookCard.LIST:
        block.items = this.items(items);
        return block.items.length > 0 ? block : null;
      default:
        return null;
    }
  }

  private items(raw: unknown): PluginBookCardItem[] {
    if (!Array.isArray(raw)) return [];
    const image = this.images();
    return (raw as unknown[]).slice(0, PluginBookCard.MAX_BATCH).map((value: unknown): PluginBookCardItem => {
      const item = PluginBookCard.record(value);
      return {
        title: PluginBookCard.text(item['title'], 80),
        subtitle: PluginBookCard.text(item['subtitle'], 80),
        meta: PluginBookCard.text(item['meta'], 60),
        content: PluginBookCard.text(item['content'], 5000),
        badge: PluginBookCard.text(item['badge'], 12),
        image: image(item['image'])
      };
    }).filter((item: PluginBookCardItem): boolean => !!item.title || !!item.content);
  }

  private images(): (raw: unknown) => string {
    return PluginThoughtSheet.imageFilter(this.pluginId);
  }

  private static lastList(content: PluginBookCardContent | null): PluginBookCardBlock | null {
    const lists = (content?.blocks || []).filter((block: PluginBookCardBlock): boolean => block.type === PluginBookCard.LIST);
    return lists.length > 0 ? lists[lists.length - 1] : null;
  }

  private static pairs(raw: unknown[], count: number, limit: number): PluginBookCardPair[] {
    return raw.map((value: unknown): PluginBookCardPair => {
      const item = PluginBookCard.record(value);
      return {
        label: PluginBookCard.text(item['label'], 16),
        value: PluginBookCard.text(item['value'], limit),
        copyable: item['copyable'] === true
      };
    }).filter((item: PluginBookCardPair): boolean => !!item.label && !!item.value).slice(0, count);
  }

  /** 返回值是一句话，或对象里带的 toast。 */
  private static toast(data: unknown): string {
    return PluginBookCard.text(typeof data === 'string' ? data : PluginBookCard.record(data)['toast'], 100);
  }

  private static record(raw: unknown): Record<string, unknown> {
    return raw && typeof raw === 'object' && !Array.isArray(raw) ? raw as Record<string, unknown> : {};
  }

  private static text(raw: unknown, limit: number): string {
    const value = typeof raw === 'number' && Number.isFinite(raw) ? `${raw}` : raw;
    return typeof value === 'string' ? value.trim().slice(0, limit) : '';
  }
}
