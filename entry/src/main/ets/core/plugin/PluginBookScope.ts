import { Book } from '@legado/sourceengine';
import { InstalledPluginRecord, PluginRegistry } from '@legado/pluginengine';

/** 阅读菜单“本书插件”里的一行。 */
export class PluginBookScopeItem {
  pluginId: string = '';
  name: string = '';
  description: string = '';
  on: boolean = true;
  /** 会处理正文，可以单独让本章跳过它。 */
  processes: boolean = false;
  skipsChapter: boolean = false;
  /** 会在正文里放段评，可以单独关掉气泡（或画线）、留着热评卡。 */
  hasBubbles: boolean = false;
  bubblesOn: boolean = true;
}

/**
 * 每本书单独关掉某些插件，存在书的变量里（关掉的插件 id 数组），默认全部启用。
 * 只管自动介入阅读的两类能力：正文处理（contentProcessor）和阅读事件（readerEvents）；
 * 用户自己点的菜单、面板不受影响。
 */
export class PluginBookScope {
  static readonly VARIABLE: string = 'pluginsOff';
  /** 这本书关掉了哪些来源的段评（气泡或画线）：插件 id，或 source 表示书源自己的。 */
  static readonly BUBBLES_VARIABLE: string = 'commentBubblesOff';

  static disabledIds(book: Book | null | undefined): string[] {
    return PluginBookScope.ids(book, PluginBookScope.VARIABLE);
  }

  static hiddenBubbles(book: Book | null | undefined): string[] {
    return PluginBookScope.ids(book, PluginBookScope.BUBBLES_VARIABLE);
  }

  static setBubbles(book: Book, source: string, on: boolean): void {
    const ids = PluginBookScope.hiddenBubbles(book).filter((id: string): boolean => id !== source);
    if (!on) ids.push(source);
    book.putVariable(PluginBookScope.BUBBLES_VARIABLE, ids.length > 0 ? JSON.stringify(ids) : '');
  }

  private static ids(book: Book | null | undefined, variable: string): string[] {
    if (!book) return [];
    const raw = book.getVariable(variable);
    if (!raw) return [];
    try {
      const parsed = JSON.parse(raw) as Object;
      return Array.isArray(parsed) ? parsed.map((id: Object): string => String(id)) : [];
    } catch (_) {
      return [];
    }
  }

  static isOn(book: Book | null | undefined, pluginId: string): boolean {
    return !PluginBookScope.disabledIds(book).includes(pluginId);
  }

  /** 已卸载插件的记录留着：重新装回来时仍按用户原来的选择。 */
  static set(book: Book, pluginId: string, on: boolean): void {
    const ids = PluginBookScope.disabledIds(book).filter((id: string): boolean => id !== pluginId);
    if (!on) ids.push(pluginId);
    book.putVariable(PluginBookScope.VARIABLE, ids.length > 0 ? JSON.stringify(ids) : '');
  }

  static hasItems(): boolean {
    return PluginRegistry.getInstance().listEnabled().some(PluginBookScope.applies);
  }

  /** skipped 是当前章暂时跳过的插件。 */
  static list(book: Book | null, skipped: string[] = []): PluginBookScopeItem[] {
    const disabled = new Set<string>(PluginBookScope.disabledIds(book));
    const hidden = PluginBookScope.hiddenBubbles(book);
    return PluginRegistry.getInstance().listEnabled().filter(PluginBookScope.applies)
      .map((rec: InstalledPluginRecord): PluginBookScopeItem => {
        const item = new PluginBookScopeItem();
        item.pluginId = rec.manifest.id;
        item.name = rec.manifest.name;
        const contributes = rec.manifest.contributes;
        const roles: string[] = [];
        if (contributes.contentProcessor !== undefined) roles.push('处理正文');
        if (PluginBookScope.styles(rec)) roles.push('改变部分正文的样式');
        if (contributes.readerEvents !== undefined) roles.push(roles.length > 0 ? '接收阅读事件' : '接收打开、翻章等阅读事件');
        item.description = roles.join('，');
        item.on = !disabled.has(rec.manifest.id);
        item.processes = contributes.contentProcessor !== undefined;
        item.skipsChapter = skipped.includes(rec.manifest.id);
        item.hasBubbles = contributes.interaction !== undefined;
        item.bubblesOn = !hidden.includes(rec.manifest.id);
        return item;
      });
  }

  private static applies(rec: InstalledPluginRecord): boolean {
    return rec.manifest.contributes.contentProcessor !== undefined || rec.manifest.contributes.readerEvents !== undefined ||
      PluginBookScope.styles(rec);
  }

  private static styles(rec: InstalledPluginRecord): boolean {
    return rec.manifest.permissions.some((item): boolean => item === 'reader.style');
  }
}
