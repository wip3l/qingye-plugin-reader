import { Book } from '@legado/sourceengine';
import {
  BoundPluginContribution,
  PluginPanelOpenSpec,
  PluginReaderActionContribution,
  PluginRegistry,
  pluginReaderContextFields
} from '@legado/pluginengine';
import { HdsFeedback } from '../../utils/HdsFeedback';

export interface ReaderActionInvokeContext {
  book: Book | null;
  chapterIndex: number;
  chapterTitle: string;
  selectedText: string;
  bookType: 'text' | 'epub' | 'comic' | 'pdf';
}

export interface ParsedPluginMenuId {
  pluginId: string;
  actionId: string;
}

export class PluginReaderActionBridge {
  static menuItemId(pluginId: string, actionId: string): string {
    return `qy_plugin_act:${pluginId}:${actionId}`;
  }

  static parseMenuItemId(rawId: string): ParsedPluginMenuId | null {
    const prefix = 'qy_plugin_act:';
    if (!rawId.startsWith(prefix)) return null;
    const rest = rawId.slice(prefix.length);
    const sep = rest.lastIndexOf(':');
    if (sep <= 0) return null;
    return {
      pluginId: rest.slice(0, sep),
      actionId: rest.slice(sep + 1)
    };
  }

  static getSelectionActions(
    bookType: 'text' | 'epub' | 'comic' | 'pdf'
  ): BoundPluginContribution<PluginReaderActionContribution>[] {
    return PluginRegistry.getInstance().getReaderActions('selection', bookType);
  }

  static getOverflowMenuActions(
    bookType: 'text' | 'epub' | 'comic' | 'pdf'
  ): BoundPluginContribution<PluginReaderActionContribution>[] {
    return PluginRegistry.getInstance().getReaderActions('menu', bookType);
  }

  static async execute(
    pluginId: string,
    actionId: string,
    ctx: ReaderActionInvokeContext
  ): Promise<PluginPanelOpenSpec | null> {
    const all: BoundPluginContribution<PluginReaderActionContribution>[] = [
      ...PluginRegistry.getInstance().getReaderActions('selection', ctx.bookType),
      ...PluginRegistry.getInstance().getReaderActions('menu', ctx.bookType)
    ];
    const target = all.find(
      (item: BoundPluginContribution<PluginReaderActionContribution>) =>
        item.plugin.manifest.id === pluginId && item.contribution.id === actionId
    );
    if (!target) return null;

    // 书籍身份要 bookshelf.read，选中文字要 reader.selection，没有权限的字段给空串。
    const contextFields = pluginReaderContextFields(target.plugin.manifest, {
      bookUrl: ctx.book?.bookUrl || '',
      bookName: ctx.book?.name || '',
      author: ctx.book?.author || '',
      chapterTitle: ctx.chapterTitle,
      selectedText: ctx.selectedText
    });
    const payload: Record<string, Object> = {};
    payload['actionId'] = target.contribution.id;
    for (const key of Object.keys(contextFields)) {
      payload[key] = contextFields[key];
    }
    payload['chapterIndex'] = ctx.chapterIndex;
    payload['bookType'] = ctx.bookType;

    if (target.plugin.manifest.runtime === 'html') {
      if (target.contribution.panel) {
        return {
          pluginId: pluginId,
          title: target.contribution.title,
          panelPath: target.contribution.panel,
          initialData: payload
        };
      }
      return null;
    }

    if (target.contribution.handler) {
      const res = await PluginRegistry.getInstance().invokePlugin<Object | null>(
        pluginId,
        target.contribution.handler,
        payload,
        { cpuTimeoutMs: 4000, wallTimeoutMs: 30000 }
      );
      if (target.contribution.panel) {
        let panelData: Object | null = payload;
        if (res.data && typeof res.data === 'object') {
          panelData = res.data;
        } else if (res.data !== null && res.data !== undefined) {
          const merged: Record<string, Object> = {};
          for (const k of Object.keys(payload)) {
            merged[k] = payload[k];
          }
          merged['result'] = String(res.data);
          panelData = merged;
        }
        return {
          pluginId: pluginId,
          title: target.contribution.title,
          panelPath: target.contribution.panel,
          initialData: panelData
        };
      }
      if (typeof res.data === 'string' && res.data.trim()) {
        HdsFeedback.showToast(res.data.trim());
      }
      return null;
    }

    if (target.contribution.panel) {
      return {
        pluginId: pluginId,
        title: target.contribution.title,
        panelPath: target.contribution.panel,
        initialData: payload
      };
    }
    return null;
  }
}
