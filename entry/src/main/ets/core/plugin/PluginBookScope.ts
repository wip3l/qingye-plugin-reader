import { Book } from '@legado/sourceengine';
import { InstalledPluginRecord, PluginRegistry } from '@legado/pluginengine';

/** 阅读菜单“本书插件”里的一行。 */
export class PluginBookScopeItem {
  pluginId: string = '';
  name: string = '';
  description: string = '';
  on: boolean = true;
}

/**
 * 每本书单独关掉某些插件，存在书的变量里（关掉的插件 id 数组），默认全部启用。
 * 只管自动介入阅读的两类能力：正文处理（contentProcessor）和阅读事件（readerEvents）；
 * 用户自己点的菜单、面板不受影响。
 */
export class PluginBookScope {
  static readonly VARIABLE: string = 'pluginsOff';

  static disabledIds(book: Book | null | undefined): string[] {
    if (!book) return [];
    const raw = book.getVariable(PluginBookScope.VARIABLE);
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

  static list(book: Book | null): PluginBookScopeItem[] {
    const disabled = new Set<string>(PluginBookScope.disabledIds(book));
    return PluginRegistry.getInstance().listEnabled().filter(PluginBookScope.applies)
      .map((rec: InstalledPluginRecord): PluginBookScopeItem => {
        const item = new PluginBookScopeItem();
        item.pluginId = rec.manifest.id;
        item.name = rec.manifest.name;
        const contributes = rec.manifest.contributes;
        item.description = contributes.contentProcessor === undefined ? '接收打开、翻章等阅读事件' :
          (contributes.readerEvents === undefined ? '处理正文' : '处理正文，接收阅读事件');
        item.on = !disabled.has(rec.manifest.id);
        return item;
      });
  }

  private static applies(rec: InstalledPluginRecord): boolean {
    return rec.manifest.contributes.contentProcessor !== undefined || rec.manifest.contributes.readerEvents !== undefined;
  }
}
