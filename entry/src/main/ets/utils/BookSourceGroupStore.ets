import { Context } from '@kit.AbilityKit';
import preferences from '@ohos.data.preferences';
import { SearchExploreSettingsStore } from './SearchExploreSettingsStore';
import { SourceGroupMerge } from './SourceGroupMerge';
import { SourceGroupName } from './SourceGroupName';

/** 分组列表某一刻的样子，合并或批量删除后撤销时原样写回。 */
export class BookSourceGroupSnapshot {
  groups: string[] = [];
  /** 用户手动建的分组：没有书源也保留。 */
  userGroups: string[] = [];
}

export class BookSourceGroupStore {
  private static readonly STORE_NAME: string = 'book_source_groups';
  private static readonly KEY_GROUPS: string = 'groups';
  private static readonly KEY_USER_GROUPS: string = 'user_groups';
  private static readonly KEY_USER_GROUPS_READY: string = 'user_groups_ready';

  static async load(context: Context, sourceGroups: string[] = []): Promise<string[]> {
    const store = await preferences.getPreferences(context, BookSourceGroupStore.STORE_NAME);
    const raw = await store.get(BookSourceGroupStore.KEY_GROUPS, '');
    const storedGroups = BookSourceGroupStore.decode(typeof raw === 'string' ? raw : '');
    const normalizedSourceGroups = BookSourceGroupStore.normalize(sourceGroups);
    const userRaw = await store.get(BookSourceGroupStore.KEY_USER_GROUPS, '');
    const readyRaw = await store.get(BookSourceGroupStore.KEY_USER_GROUPS_READY, false);
    let userGroups = BookSourceGroupStore.decode(typeof userRaw === 'string' ? userRaw : '');
    if (readyRaw !== true) {
      // 旧版本没有记录分组来源：当前没有书源引用的持久分组只能来自用户手动创建。
      userGroups = storedGroups.filter((group: string) => !normalizedSourceGroups.includes(group));
    }
    const activeGroups = BookSourceGroupStore.normalize(userGroups.concat(normalizedSourceGroups));
    const groups = BookSourceGroupStore.normalize(
      storedGroups.filter((group: string) => activeGroups.includes(group)).concat(activeGroups));
    await BookSourceGroupStore.save(context, groups, userGroups);
    return groups;
  }

  static async add(context: Context, groupName: string, groups: string[], userCreated: boolean = true): Promise<string[]> {
    const next = BookSourceGroupStore.normalize(groups.concat([groupName]));
    const userGroups = await BookSourceGroupStore.loadUserGroups(context);
    const nextUserGroups = userCreated ? BookSourceGroupStore.normalize(userGroups.concat([groupName])) : userGroups;
    await BookSourceGroupStore.save(context, next, nextUserGroups);
    return next;
  }

  static async rename(context: Context, oldName: string, newName: string, groups: string[]): Promise<string[]> {
    const next = BookSourceGroupStore.normalize(groups.map((group: string) => group === oldName ? newName : group));
    const userGroups = await BookSourceGroupStore.loadUserGroups(context);
    const nextUserGroups = BookSourceGroupStore.normalize(
      userGroups.map((group: string) => group === oldName ? newName : group)
    );
    await BookSourceGroupStore.save(context, next, nextUserGroups);
    try {
      await SearchExploreSettingsStore.renameChangeSourceGroup(context, oldName, newName);
    } catch (e) {
      console.warn('同步换源范围分组名失败:', e);
    }
    return next;
  }

  /** 把 merged 里的分组并成 target：排在它们原来最靠前的位置，换源范围里选过的也换成 target。 */
  static async merge(context: Context, merged: string[], target: string, groups: string[]): Promise<string[]> {
    const next = BookSourceGroupStore.normalize(SourceGroupMerge.mergedOrder(groups, merged, target));
    const userGroups = await BookSourceGroupStore.loadUserGroups(context);
    // 参与合并的有手动建的，合并后的也算手动建的，书源都移走后仍然保留；全是书源自带的就不算。
    const nextUserGroups = userGroups.some((group: string) => group === target || merged.includes(group)) ?
      SourceGroupMerge.mergedOrder(userGroups, merged, target) : userGroups;
    await BookSourceGroupStore.save(context, next, nextUserGroups);
    try {
      await SearchExploreSettingsStore.mergeChangeSourceGroups(context, merged, target);
    } catch (e) {
      console.warn('同步换源范围合并的分组失败:', e);
    }
    return next;
  }

  static async snapshot(context: Context, groups: string[]): Promise<BookSourceGroupSnapshot> {
    const snapshot = new BookSourceGroupSnapshot();
    snapshot.groups = groups.slice();
    snapshot.userGroups = await BookSourceGroupStore.loadUserGroups(context);
    return snapshot;
  }

  static async restore(context: Context, snapshot: BookSourceGroupSnapshot): Promise<string[]> {
    await BookSourceGroupStore.save(context, snapshot.groups, snapshot.userGroups);
    return BookSourceGroupStore.normalize(snapshot.groups);
  }

  static async remove(context: Context, groupName: string, groups: string[]): Promise<string[]> {
    return BookSourceGroupStore.removeAll(context, [groupName], groups);
  }

  static async removeAll(context: Context, groupNames: string[], groups: string[]): Promise<string[]> {
    const next = BookSourceGroupStore.normalize(groups.filter((group: string) => !groupNames.includes(group)));
    const userGroups = await BookSourceGroupStore.loadUserGroups(context);
    const nextUserGroups = BookSourceGroupStore.normalize(
      userGroups.filter((group: string) => !groupNames.includes(group))
    );
    await BookSourceGroupStore.save(context, next, nextUserGroups);
    return next;
  }

  /** 只读取顺序；发现/搜索只包含部分书源，不能用它们清理全局分组。 */
  static async loadOrder(context: Context): Promise<string[]> {
    const store = await preferences.getPreferences(context, BookSourceGroupStore.STORE_NAME);
    const raw = await store.get(BookSourceGroupStore.KEY_GROUPS, '');
    const groups = BookSourceGroupStore.decode(typeof raw === 'string' ? raw : '');
    AppStorage.setOrCreate('bookSourceGroupOrder', JSON.stringify(groups));
    return groups;
  }

  static currentOrder(): string[] {
    return BookSourceGroupStore.decode(AppStorage.get<string>('bookSourceGroupOrder') || '');
  }

  static async reorder(context: Context, groups: string[]): Promise<string[]> {
    const next = BookSourceGroupStore.normalize(groups);
    const userGroups = await BookSourceGroupStore.loadUserGroups(context);
    await BookSourceGroupStore.save(context, next, userGroups);
    return next;
  }

  private static async loadUserGroups(context: Context): Promise<string[]> {
    const store = await preferences.getPreferences(context, BookSourceGroupStore.STORE_NAME);
    const raw = await store.get(BookSourceGroupStore.KEY_USER_GROUPS, '');
    return BookSourceGroupStore.decode(typeof raw === 'string' ? raw : '');
  }

  private static async save(context: Context, groups: string[], userGroups: string[]): Promise<void> {
    const store = await preferences.getPreferences(context, BookSourceGroupStore.STORE_NAME);
    await store.put(BookSourceGroupStore.KEY_GROUPS, BookSourceGroupStore.encode(groups));
    await store.put(BookSourceGroupStore.KEY_USER_GROUPS, BookSourceGroupStore.encode(userGroups));
    await store.put(BookSourceGroupStore.KEY_USER_GROUPS_READY, true);
    await store.flush();
    AppStorage.setOrCreate('bookSourceGroupOrder', BookSourceGroupStore.encode(groups));
  }

  private static normalize(groups: string[]): string[] {
    const result: string[] = [];
    for (const item of groups) {
      const group = SourceGroupName.clean(item);
      if (group && !result.includes(group)) {
        result.push(group);
      }
    }
    return result;
  }

  private static decode(raw: string): string[] {
    if (!raw) {
      return [];
    }
    try {
      const parsed = JSON.parse(raw) as string[];
      return Array.isArray(parsed) ? BookSourceGroupStore.normalize(parsed) : [];
    } catch (e) {
      return [];
    }
  }

  private static encode(groups: string[]): string {
    return JSON.stringify(BookSourceGroupStore.normalize(groups));
  }
}
