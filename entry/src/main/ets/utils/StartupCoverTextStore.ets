import { Context } from '@kit.AbilityKit';
import preferences from '@ohos.data.preferences';
import { CloudSyncChangeTracker } from '../account/CloudSyncChangeTracker';
import { ThemeIds } from '../theme/ThemeModels';

export class StartupCoverTextEntry {
  themeId: string = '';
  title: string = '';
  subtitle: string = '';
}

export class StartupCoverTextStore {
  static readonly STORAGE_RAW: string = 'startupCoverTextsRaw';
  static readonly STORAGE_REVISION: string = 'startupCoverTextsRevision';
  private static readonly STORE_NAME: string = 'startup_cover_texts';
  private static readonly KEY_RAW: string = 'texts';

  static async load(context: Context): Promise<string> {
    const store = await preferences.getPreferences(context, StartupCoverTextStore.STORE_NAME);
    const value = await store.get(StartupCoverTextStore.KEY_RAW, '');
    const raw = typeof value === 'string' ? value : '';
    StartupCoverTextStore.applyToStorage(raw);
    return raw;
  }

  static applyToStorage(raw: string): void {
    AppStorage.setOrCreate(StartupCoverTextStore.STORAGE_RAW, raw || '');
    AppStorage.setOrCreate(StartupCoverTextStore.STORAGE_REVISION,
      AppStorage.get<number>(StartupCoverTextStore.STORAGE_REVISION) || 0);
  }

  static title(themeId: string, fallback: string): string {
    const entry = StartupCoverTextStore.find(StartupCoverTextStore.entries(), themeId);
    return entry ? entry.title : fallback;
  }

  static subtitle(themeId: string, fallback: string): string {
    const entry = StartupCoverTextStore.find(StartupCoverTextStore.entries(), themeId);
    return entry ? entry.subtitle : fallback;
  }

  static defaultSubtitle(themeId: string): string {
    if (themeId === ThemeIds.OBSIDIAN_ARCHIVE) return '字里山河，耳畔书声';
    if (themeId === ThemeIds.CELESTIAL_VAULT) return '以星为签，此生珍藏';
    return '';
  }

  static async update(context: Context, themeId: string, title: string, subtitle: string): Promise<void> {
    const normalizedId = (themeId || '').trim();
    if (!normalizedId) return;
    const entries = StartupCoverTextStore.entries();
    let entry = StartupCoverTextStore.find(entries, normalizedId);
    if (!entry) {
      entry = new StartupCoverTextEntry();
      entry.themeId = normalizedId;
      entries.push(entry);
    }
    entry.title = (title || '').trim();
    entry.subtitle = (subtitle || '').trim();
    const raw = JSON.stringify(entries);
    const store = await preferences.getPreferences(context, StartupCoverTextStore.STORE_NAME);
    await store.put(StartupCoverTextStore.KEY_RAW, raw);
    await store.flush();
    AppStorage.setOrCreate(StartupCoverTextStore.STORAGE_RAW, raw);
    AppStorage.setOrCreate(StartupCoverTextStore.STORAGE_REVISION,
      (AppStorage.get<number>(StartupCoverTextStore.STORAGE_REVISION) || 0) + 1);
    CloudSyncChangeTracker.markApplicationPreferenceChanged();
  }

  private static entries(): StartupCoverTextEntry[] {
    const raw = AppStorage.get<string>(StartupCoverTextStore.STORAGE_RAW) || '';
    if (!raw) return [];
    try {
      const parsed = JSON.parse(raw) as StartupCoverTextEntry[];
      return Array.isArray(parsed) ? parsed : [];
    } catch (_) {
      return [];
    }
  }

  private static find(entries: StartupCoverTextEntry[], themeId: string): StartupCoverTextEntry | null {
    for (const entry of entries) {
      if (entry && entry.themeId === themeId) return entry;
    }
    return null;
  }
}
