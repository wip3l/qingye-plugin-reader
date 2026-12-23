import { preferences } from '@kit.ArkData';
import { common } from '@kit.AbilityKit';
import {
  BoundPluginContribution,
  InstalledPluginRecord,
  normalizePluginTtsVoices,
  pluginReaderContextFields,
  PluginRegistry,
  PluginTtsContribution,
  PluginTtsVoiceSpec
} from '@legado/pluginengine';
import { TtsCustomVoices } from '../../utils/TtsVoiceModels';

/** 为哪里列音色：阅读页带上当前书与章，音色管理等不属于某本书的地方不带。 */
export interface PluginVoiceScope {
  bookUrl: string;
  bookName: string;
  chapterIndex: number;
}

/**
 * voicesHandler 给出的音色列表。列音色要跑插件（多半还要联网），而各处取音色都是同步的，
 * 所以平时用上次取到的那份，打开音色列表时在后台更新；存在本机，冷启动后选中的音色照样认得。
 */
export class PluginTtsVoiceCache {
  private static readonly STORE_NAME: string = 'plugin_tts_voices';
  private static readonly FRESH_MS: number = 5 * 60 * 1000;
  private static readonly CPU_TIMEOUT_MS: number = 4000;
  private static readonly WALL_TIMEOUT_MS: number = 20000;
  private static context: common.UIAbilityContext | null = null;
  private static lists: Map<string, PluginTtsVoiceSpec[]> = new Map<string, PluginTtsVoiceSpec[]>();
  /** 上次成功取列表时的插件版本、所在的书与时间；都没变且不久前才取过就不再取。 */
  private static fetched: Map<string, string> = new Map<string, string>();
  private static fetchedAt: Map<string, number> = new Map<string, number>();
  private static running: Map<string, Promise<void>> = new Map<string, Promise<void>>();
  private static scope: PluginVoiceScope | null = null;

  static async load(context: common.UIAbilityContext): Promise<void> {
    PluginTtsVoiceCache.context = context;
    try {
      const store = await preferences.getPreferences(context, PluginTtsVoiceCache.STORE_NAME);
      const all = await store.getAll() as Record<string, string>;
      for (const pluginId of Object.keys(all)) {
        // 启动这会儿已经取到新的就不拿旧的盖掉。
        if (PluginTtsVoiceCache.lists.has(pluginId)) continue;
        PluginTtsVoiceCache.lists.set(pluginId, normalizePluginTtsVoices(JSON.parse(all[pluginId])));
      }
    } catch (error) {
      console.warn('[PluginTts] load voice lists failed:', error);
    }
    PluginRegistry.getInstance().subscribe((): void => PluginTtsVoiceCache.forgetRemoved());
    if (PluginTtsVoiceCache.lists.size > 0) PluginTtsVoiceCache.announce();
  }

  static voicesOf(bound: BoundPluginContribution<PluginTtsContribution>): PluginTtsVoiceSpec[] {
    if (!bound.contribution.voicesHandler) return bound.contribution.voices;
    return PluginTtsVoiceCache.lists.get(bound.plugin.manifest.id) || bound.contribution.voices;
  }

  /** 打开音色列表时调用；列表有变化会给 PLUGIN_VOICES_REVISION_KEY 加一。 */
  static refresh(scope: PluginVoiceScope | null): void {
    PluginTtsVoiceCache.scope = scope;
    for (const bound of PluginRegistry.getInstance().getTtsProviders()) {
      PluginTtsVoiceCache.refreshOne(bound, false);
    }
  }

  /** 插件自己说列表变了（qingye.tts.refreshVoices）。没有声明 voicesHandler 时返回 false。 */
  static refreshPlugin(pluginId: string): boolean {
    const bound = PluginRegistry.getInstance().getTtsProviders()
      .find((item): boolean => item.plugin.manifest.id === pluginId);
    if (!bound || !bound.contribution.voicesHandler) return false;
    PluginTtsVoiceCache.refreshOne(bound, true);
    return true;
  }

  private static refreshOne(bound: BoundPluginContribution<PluginTtsContribution>, force: boolean): void {
    const handler = bound.contribution.voicesHandler;
    if (!handler) return;
    const pluginId = bound.plugin.manifest.id;
    const scope = PluginTtsVoiceCache.scope;
    const stamp = `${bound.plugin.manifest.version}|${scope ? scope.bookUrl : ''}`;
    const fresh = PluginTtsVoiceCache.fetched.get(pluginId) === stamp &&
      Date.now() - (PluginTtsVoiceCache.fetchedAt.get(pluginId) || 0) < PluginTtsVoiceCache.FRESH_MS;
    if (fresh && !force) return;
    const previous = PluginTtsVoiceCache.running.get(pluginId);
    if (previous && !force) return;
    // 插件要求刷新时，正在取的那份可能还是旧的：排在它后面再取一次。
    const task = (previous || Promise.resolve())
      .then((): Promise<void> => PluginTtsVoiceCache.fetch(bound, handler, scope, stamp))
      .catch((error: Error): void => {
        PluginRegistry.getInstance().appendLog(pluginId, 'warn',
          `voicesHandler 没有给出音色列表，继续用上一次的：${error.message || String(error)}`);
      })
      .finally((): void => {
        if (PluginTtsVoiceCache.running.get(pluginId) === task) PluginTtsVoiceCache.running.delete(pluginId);
      });
    PluginTtsVoiceCache.running.set(pluginId, task);
  }

  private static async fetch(bound: BoundPluginContribution<PluginTtsContribution>, handler: string,
    scope: PluginVoiceScope | null, stamp: string): Promise<void> {
    const pluginId = bound.plugin.manifest.id;
    const request: Record<string, Object> = { 'scope': scope ? 'book' : 'global' };
    if (scope) {
      const fields = pluginReaderContextFields(bound.plugin.manifest, {
        bookUrl: scope.bookUrl, bookName: scope.bookName, author: '', chapterTitle: ''
      });
      request['bookUrl'] = fields['bookUrl'];
      request['bookName'] = fields['bookName'];
      request['chapterIndex'] = scope.chapterIndex;
    }
    const res = await PluginRegistry.getInstance().invokePlugin<Object | null>(pluginId, handler, request, {
      cpuTimeoutMs: PluginTtsVoiceCache.CPU_TIMEOUT_MS,
      wallTimeoutMs: PluginTtsVoiceCache.WALL_TIMEOUT_MS,
      interactive: false
    });
    const data = res.data;
    const raw = Array.isArray(data) ? data as Object :
      (data && typeof data === 'object' ? (data as Record<string, Object>)['voices'] : undefined);
    if (!Array.isArray(raw)) throw new Error('返回值必须是音色数组或 { voices: [...] }');
    // 等待期间插件可能已被卸载或停用。
    if (!PluginRegistry.getInstance().getTtsProviders().some((item): boolean => item.plugin.manifest.id === pluginId)) return;
    const voices = normalizePluginTtsVoices(raw);
    PluginTtsVoiceCache.fetched.set(pluginId, stamp);
    PluginTtsVoiceCache.fetchedAt.set(pluginId, Date.now());
    const text = JSON.stringify(voices);
    const old = PluginTtsVoiceCache.lists.get(pluginId);
    if (old && JSON.stringify(old) === text) return;
    PluginTtsVoiceCache.lists.set(pluginId, voices);
    PluginTtsVoiceCache.announce();
    await PluginTtsVoiceCache.persist(pluginId, text);
  }

  private static async persist(pluginId: string, text: string): Promise<void> {
    const context = PluginTtsVoiceCache.context;
    if (!context) return;
    try {
      const store = await preferences.getPreferences(context, PluginTtsVoiceCache.STORE_NAME);
      if (text) await store.put(pluginId, text); else await store.delete(pluginId);
      await store.flush();
    } catch (error) {
      console.warn('[PluginTts] save voice list failed:', error);
    }
  }

  private static forgetRemoved(): void {
    const registry = PluginRegistry.getInstance();
    if (!registry.isInitialized()) return;
    for (const pluginId of Array.from(PluginTtsVoiceCache.lists.keys())) {
      const record: InstalledPluginRecord | undefined = registry.getPlugin(pluginId);
      if (record) continue;
      PluginTtsVoiceCache.lists.delete(pluginId);
      PluginTtsVoiceCache.fetched.delete(pluginId);
      PluginTtsVoiceCache.fetchedAt.delete(pluginId);
      PluginTtsVoiceCache.persist(pluginId, '');
    }
  }

  private static announce(): void {
    AppStorage.setOrCreate(TtsCustomVoices.PLUGIN_VOICES_REVISION_KEY,
      (AppStorage.get<number>(TtsCustomVoices.PLUGIN_VOICES_REVISION_KEY) || 0) + 1);
  }
}
