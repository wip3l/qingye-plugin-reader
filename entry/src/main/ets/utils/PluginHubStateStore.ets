import { Context } from '@kit.AbilityKit';
import preferences from '@ohos.data.preferences';
import { isPluginHomeTabId } from '@legado/pluginengine';

/**
 * 轻应用收纳容器状态（我的常用置顶 + 最近使用记录），显式落盘并通过 AppStorage 驱动界面刷新。
 * 仅保存合法的 plugin:<pluginId>:<tabId> 标识，不存敏感数据。
 */
export class PluginHubStateStore {
  static readonly STORE_NAME: string = 'plugin_hub_state';
  static readonly KEY_PINNED: string = 'pluginHubPinnedIds';
  static readonly KEY_RECENT: string = 'pluginHubRecentIds';
  static readonly KEY_REVISION: string = 'pluginHubStateRevision';
  static readonly MAX_RECENT: number = 8;
  static readonly MAX_PINNED: number = 24;

  private static revision: number = 0;
  private static writes: Promise<void> = Promise.resolve();
  private static pinnedIds: string[] = [];
  private static recentIds: string[] = [];

  static parseIdList(raw: string | undefined | null, limit: number): string[] {
    if (!raw) return [];
    const out: string[] = [];
    try {
      const parsed: Object = JSON.parse(raw) as Object;
      if (Array.isArray(parsed)) {
        for (const item of parsed as Object[]) {
          if (typeof item !== 'string') continue;
          const clean = item.trim();
          if (!isPluginHomeTabId(clean) || out.includes(clean)) continue;
          out.push(clean);
          if (out.length >= limit) break;
        }
      }
    } catch (_) {
      return [];
    }
    return out;
  }

  static getPinnedIds(): string[] {
    return PluginHubStateStore.pinnedIds.slice();
  }

  static getRecentIds(): string[] {
    return PluginHubStateStore.recentIds.slice();
  }

  static isPinned(fullId: string | undefined | null): boolean {
    if (!fullId) return false;
    return PluginHubStateStore.pinnedIds.includes(fullId.trim());
  }

  static async load(context: Context): Promise<void> {
    const rev = PluginHubStateStore.revision;
    try {
      const store = await preferences.getPreferences(context, PluginHubStateStore.STORE_NAME);
      const pinnedRaw = String(await store.get(PluginHubStateStore.KEY_PINNED, '[]'));
      const recentRaw = String(await store.get(PluginHubStateStore.KEY_RECENT, '[]'));
      if (rev !== PluginHubStateStore.revision) return;
      PluginHubStateStore.pinnedIds = PluginHubStateStore.parseIdList(pinnedRaw, PluginHubStateStore.MAX_PINNED);
      PluginHubStateStore.recentIds = PluginHubStateStore.parseIdList(recentRaw, PluginHubStateStore.MAX_RECENT);
      PluginHubStateStore.publish();
    } catch (error) {
      console.warn('恢复轻应用状态失败:', error instanceof Error ? error.message : String(error));
    }
  }

  static async togglePinned(context: Context, fullId: string): Promise<boolean> {
    const clean = (fullId || '').trim();
    if (!isPluginHomeTabId(clean)) return false;
    const exists = PluginHubStateStore.pinnedIds.includes(clean);
    if (exists) {
      PluginHubStateStore.pinnedIds = PluginHubStateStore.pinnedIds.filter((id: string): boolean => id !== clean);
    } else {
      const next: string[] = [clean];
      for (const id of PluginHubStateStore.pinnedIds) {
        if (id !== clean && next.length < PluginHubStateStore.MAX_PINNED) next.push(id);
      }
      PluginHubStateStore.pinnedIds = next;
    }
    await PluginHubStateStore.persist(context, PluginHubStateStore.KEY_PINNED,
      JSON.stringify(PluginHubStateStore.pinnedIds));
    return !exists;
  }

  static async recordOpen(context: Context, fullId: string): Promise<void> {
    const clean = (fullId || '').trim();
    if (!isPluginHomeTabId(clean)) return;
    const next: string[] = [clean];
    for (const id of PluginHubStateStore.recentIds) {
      if (id !== clean && next.length < PluginHubStateStore.MAX_RECENT) next.push(id);
    }
    PluginHubStateStore.recentIds = next;
    await PluginHubStateStore.persist(context, PluginHubStateStore.KEY_RECENT,
      JSON.stringify(PluginHubStateStore.recentIds));
  }

  private static publish(): void {
    const nextRev = (AppStorage.get<number>(PluginHubStateStore.KEY_REVISION) || 0) + 1;
    AppStorage.setOrCreate(PluginHubStateStore.KEY_REVISION, nextRev);
  }

  private static persist(context: Context, key: string, serialized: string): Promise<void> {
    ++PluginHubStateStore.revision;
    PluginHubStateStore.publish();
    const write = PluginHubStateStore.writes.then(async (): Promise<void> => {
      const store = await preferences.getPreferences(context, PluginHubStateStore.STORE_NAME);
      await store.put(key, serialized);
      await store.flush();
    });
    PluginHubStateStore.writes = write.catch(() => {});
    return write;
  }
}
