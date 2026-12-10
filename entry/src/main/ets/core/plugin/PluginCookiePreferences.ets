import preferences from '@ohos.data.preferences';
import { Context } from '@kit.AbilityKit';
import { PluginCookieStorage } from './PluginCookieJar';

const PLUGIN_COOKIE_STORE_NAME: string = 'qingye_plugin_cookies_v1';

/**
 * 插件 Cookie 的持久化：一个 preferences 文件，键为插件 id，值为该插件持久 Cookie 的 JSON。
 * 引擎读 Cookie 是同步调用，所以用同步接口；首次用到某个插件的 Cookie 时才打开文件。
 */
export class PluginCookiePreferences implements PluginCookieStorage {
  private context: Context;
  private store: preferences.Preferences | null = null;

  constructor(context: Context) {
    this.context = context;
  }

  load(pluginId: string): string {
    const value = this.prefs().getSync(pluginId, '');
    return typeof value === 'string' ? value : '';
  }

  save(pluginId: string, json: string): void {
    this.prefs().putSync(pluginId, json);
    this.flush();
  }

  remove(pluginId: string): void {
    const prefs = this.prefs();
    if (!prefs.hasSync(pluginId)) return;
    prefs.deleteSync(pluginId);
    this.flush();
  }

  private prefs(): preferences.Preferences {
    if (!this.store) {
      this.store = preferences.getPreferencesSync(this.context, { name: PLUGIN_COOKIE_STORE_NAME });
    }
    return this.store;
  }

  private flush(): void {
    this.prefs().flush().catch((error: Error): void => {
      console.warn('[PluginCookiePreferences] flush failed:', error.message);
    });
  }
}
