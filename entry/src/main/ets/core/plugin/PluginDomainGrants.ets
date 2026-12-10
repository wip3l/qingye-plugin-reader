import preferences from '@ohos.data.preferences';
import { Context } from '@kit.AbilityKit';
import { PluginManifest } from '@legado/pluginengine';

const PLUGIN_DOMAIN_GRANT_STORE_NAME: string = 'qingye_plugin_domain_grants_v1';
const MAX_GRANTS_PER_PLUGIN: number = 32;

/**
 * 用户在运行时给插件授权的域名（network.requestDomain，如用户自己填的镜像站）。
 * 一个 preferences 文件，键为插件 id，值为主机数组的 JSON；内存里缓存，宿主每次调用都会同步读取。
 * 改动后递增 AppStorage `pluginDomainGrantRevision`，插件设置页据此刷新。
 */
export class PluginDomainGrants {
  static readonly KEY_REVISION: string = 'pluginDomainGrantRevision';
  private static context: Context | null = null;
  private static store: preferences.Preferences | null = null;
  private static cache: Map<string, string[]> = new Map<string, string[]>();

  static configure(context: Context): void {
    PluginDomainGrants.context = context;
  }

  static list(pluginId: string): string[] {
    if (!pluginId) return [];
    const cached = PluginDomainGrants.cache.get(pluginId);
    if (cached) return cached.slice();
    const prefs = PluginDomainGrants.prefs();
    let hosts: string[] = [];
    if (prefs) {
      try {
        const raw = prefs.getSync(pluginId, '');
        const parsed: Object = typeof raw === 'string' && raw ? JSON.parse(raw) as Object : [];
        if (Array.isArray(parsed)) {
          hosts = (parsed as Object[])
            .filter((item: Object): boolean => typeof item === 'string' && (item as string).length > 0)
            .map((item: Object): string => item as string)
            .slice(0, MAX_GRANTS_PER_PLUGIN);
        }
      } catch (_) {
        hosts = [];
      }
    }
    PluginDomainGrants.cache.set(pluginId, hosts);
    return hosts.slice();
  }

  static async set(pluginId: string, hosts: string[]): Promise<void> {
    if (!pluginId) return;
    const unique: string[] = [];
    for (const host of hosts) {
      const clean = (host || '').trim().toLowerCase();
      if (clean && unique.indexOf(clean) < 0) unique.push(clean);
    }
    const next = unique.slice(0, MAX_GRANTS_PER_PLUGIN);
    PluginDomainGrants.cache.set(pluginId, next);
    const prefs = PluginDomainGrants.prefs();
    if (prefs) {
      if (next.length === 0) {
        if (prefs.hasSync(pluginId)) prefs.deleteSync(pluginId);
      } else {
        prefs.putSync(pluginId, JSON.stringify(next));
      }
      try {
        await prefs.flush();
      } catch (e) {
        console.warn('[PluginDomainGrants] flush failed:', e instanceof Error ? e.message : String(e));
      }
    }
    AppStorage.setOrCreate<number>(PluginDomainGrants.KEY_REVISION,
      (AppStorage.get<number>(PluginDomainGrants.KEY_REVISION) || 0) + 1);
  }

  static async revoke(pluginId: string, host: string): Promise<void> {
    await PluginDomainGrants.set(pluginId, PluginDomainGrants.list(pluginId).filter((item: string): boolean => item !== host));
  }

  /** 清单声明的 domains 加上运行时授权的域名：宿主在守卫之外自己核对白名单时用。 */
  static effectiveDomains(manifest: PluginManifest): string[] {
    return manifest.domains.concat(PluginDomainGrants.list(manifest.id));
  }

  private static prefs(): preferences.Preferences | null {
    if (PluginDomainGrants.store) return PluginDomainGrants.store;
    if (!PluginDomainGrants.context) return null;
    try {
      PluginDomainGrants.store = preferences.getPreferencesSync(PluginDomainGrants.context,
        { name: PLUGIN_DOMAIN_GRANT_STORE_NAME });
    } catch (e) {
      console.warn('[PluginDomainGrants] open failed:', e instanceof Error ? e.message : String(e));
    }
    return PluginDomainGrants.store;
  }
}
