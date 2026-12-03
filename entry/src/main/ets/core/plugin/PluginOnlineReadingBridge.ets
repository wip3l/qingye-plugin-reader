import { Context } from '@kit.AbilityKit';
import { router } from '@kit.ArkUI';
import { Book, BookSource } from '@legado/sourceengine';
import {
  PluginRegistry,
  PluginSourceRouteTarget,
  PluginSourceSummary
} from '@legado/pluginengine';
import { AppDatabase } from '../../model/data/AppDatabase';
import { AppIntentActions } from '../../utils/AppIntentActions';
import { WebParseSettingsStore } from '../../utils/WebParseSettingsStore';
import { PluginContentSourceBridge } from './PluginContentSourceBridge';

export class PluginOnlineReadingBridge {
  private static unsubscribeRegistry: (() => void) | null = null;
  private static panelCloseCallbacks: Set<() => void> = new Set();

  static install(): void {
    if (PluginOnlineReadingBridge.unsubscribeRegistry) {
      return;
    }
    PluginOnlineReadingBridge.unsubscribeRegistry = PluginRegistry.getInstance().subscribe(() => {
      WebParseSettingsStore.syncFromPlugins();
    });
    WebParseSettingsStore.syncFromPlugins();
  }

  static subscribePanelClose(fn: () => void): () => void {
    PluginOnlineReadingBridge.panelCloseCallbacks.add(fn);
    return () => {
      PluginOnlineReadingBridge.panelCloseCallbacks.delete(fn);
    };
  }

  private static requestClosePanels(): void {
    for (const fn of PluginOnlineReadingBridge.panelCloseCallbacks) {
      try {
        fn();
      } catch (_) {}
    }
  }

  static hasLegacyBackupImport(): boolean {
    if (!WebParseSettingsStore.sourceManagerEnabled()) return false;
    const managers = PluginRegistry.getInstance().getSourceManagers();
    return managers.some((m) => m.contribution.enableLegacyBackupImport !== false);
  }

  static async preprocessSourceImportText(rawText: string): Promise<string> {
    if (!rawText || !WebParseSettingsStore.sourceManagerEnabled()) {
      return rawText;
    }
    const managers = PluginRegistry.getInstance().getSourceManagers();
    for (const item of managers) {
      const handler = item.contribution.preprocessImportHandler;
      if (!handler) continue;
      try {
        const res = await PluginRegistry.getInstance().invokePlugin<Object | null>(
          item.plugin.manifest.id,
          handler,
          { text: rawText },
          { cpuTimeoutMs: 3000, wallTimeoutMs: 8000 }
        );
        if (typeof res.data === 'string' && res.data.trim().length > 0) {
          return res.data;
        }
        if (res.data && typeof res.data === 'object') {
          const obj = res.data as Record<string, Object | null>;
          const normalized = typeof obj['text'] === 'string' ? (obj['text'] as string).trim() : '';
          if (normalized.length > 0) {
            return normalized;
          }
        }
      } catch (_) {
        // 插件预处理失败或超时时回退宿主原始解析，不阻断用户导入。
      }
    }
    return rawText;
  }

  static async getSourceSummary(context: Context): Promise<PluginSourceSummary> {
    const db = AppDatabase.getInstance();
    await db.initWithContext(context);
    const sources: BookSource[] = await db.getAllBookSources();
    const books: Book[] = await db.getAllBooks();

    let enabledSources = 0;
    let nativeSources = 0;
    let compatSources = 0;
    let pluginSources = 0;
    const groups: Set<string> = new Set();

    for (const src of sources) {
      if (src.enabled) enabledSources++;
      if (PluginContentSourceBridge.isPluginSource(src)) {
        pluginSources++;
      } else if (src.sourceFormat === 'native') {
        nativeSources++;
      } else {
        compatSources++;
      }
      const rawGroup = (src.bookSourceGroup || '').trim();
      if (rawGroup) {
        for (const seg of rawGroup.split(/[,，]/)) {
          const g = seg.trim();
          if (g) groups.add(g);
        }
      }
    }

    const onlineBooks = books.filter((b: Book): boolean => !b.pendingAddToShelf && b.origin !== 'local').length;
    return {
      totalSources: sources.length,
      enabledSources,
      nativeSources,
      compatSources,
      pluginSources,
      groupCount: groups.size,
      onlineBooks
    };
  }

  static async openSourceRoute(target: PluginSourceRouteTarget): Promise<boolean> {
    if (target === 'BookSource') {
      if (!WebParseSettingsStore.sourceManagerEnabled()) {
        throw new Error('请先启用书源管理扩展插件');
      }
      PluginOnlineReadingBridge.requestClosePanels();
      await router.pushUrl({ url: 'pages/BookSource' });
      return true;
    }
    if (target === 'SearchExploreSettings') {
      if (!WebParseSettingsStore.enabled()) {
        throw new Error('请先启用在线阅读扩展插件');
      }
      PluginOnlineReadingBridge.requestClosePanels();
      await router.pushUrl({ url: 'pages/SearchExploreSettings' });
      return true;
    }
    if (target === 'LegadoBackupImport') {
      if (!WebParseSettingsStore.sourceManagerEnabled()) {
        throw new Error('请先启用书源管理扩展插件');
      }
      PluginOnlineReadingBridge.requestClosePanels();
      await router.pushUrl({
        url: 'pages/DataBackup',
        params: { mode: 'import', sourceFormat: 'legado-android' }
      });
      return true;
    }
    if (target === 'WebParseNotice') {
      PluginOnlineReadingBridge.requestClosePanels();
      await router.pushUrl({
        url: 'pages/WebParseNotice',
        params: { mode: 'view' }
      });
      return true;
    }
    return false;
  }

  /**
   * 插件面板带关键词打开全网搜索：沿用书籍详情「搜作者」与小艺意图的 AppStorage 通道，
   * 先收起插件面板，首页再切到发现页签并打开搜索层。
   */
  static async openGlobalSearch(keyword: string): Promise<boolean> {
    if (!WebParseSettingsStore.enabled()) {
      throw new Error('请先启用在线阅读扩展插件');
    }
    PluginOnlineReadingBridge.requestClosePanels();
    AppIntentActions.search(keyword);
    return true;
  }
}
