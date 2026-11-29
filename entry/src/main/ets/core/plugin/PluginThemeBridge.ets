import { Context } from '@kit.AbilityKit';
import { util } from '@kit.ArkTS';
import fs from '@ohos.file.fs';
import preferences from '@ohos.data.preferences';
import {
  buildPluginThemeId,
  buildPluginThemePackageId,
  InstalledPluginRecord,
  isPluginThemeId,
  PluginRegistry,
  PluginThemeContribution
} from '@legado/pluginengine';
import { fileUri } from '../../platform/FileUri';
import { BuiltinThemeRegistry } from '../../theme/BuiltinThemeRegistry';
import { DefaultBaseRevision } from '../../theme/ThemeModels';
import { InstalledThemePack, ThemePackRecord, ThemePackRegistry } from '../../theme/ThemePackRegistry';
import { ThemeRuntime } from '../../theme/ThemeRuntime';
import {
  normalizePluginThemeAssetPath,
  parsePluginThemeDoc
} from '../../theme/PluginThemeParser';
import { checkSvgSource } from '../../theme/share/ThemePackageFormat';
import { AppThemeSettingsStore } from '../../utils/AppThemeSettingsStore';
import { ReaderFontBootstrap } from '../../utils/ReaderFontBootstrap';

const REGISTRY_PREFS_NAME: string = 'qingye_plugin_registry_v1';

interface PersistedPluginContributes {
  themes?: PluginThemeContribution[];
}

interface PersistedPluginManifest {
  id?: string;
  name?: string;
  version?: string;
  author?: string;
  description?: string;
  contributes?: PersistedPluginContributes;
}

interface PersistedPluginEntry {
  manifest?: PersistedPluginManifest;
  installDir?: string;
  enabled?: boolean;
}

interface PersistedRegistrySnapshot {
  plugins?: PersistedPluginEntry[];
}

/**
 * 主题插件桥接：将已启用插件声明的 `contributes.themes` 解析并注册到 `ThemePackRegistry`，
 * 同时维护插件自带字体的注册映射，并在插件增删/启停后即时同步当前激活主题。
 */
export class PluginThemeBridge {
  private static unsubscribeRegistry: (() => void) | null = null;
  private static appContext: Context | null = null;
  private static fontFiles: Map<string, string> = new Map<string, string>();
  private static syncedRevision: number = -1;

  static install(context: Context): void {
    PluginThemeBridge.appContext = context.getApplicationContext();
    if (PluginThemeBridge.unsubscribeRegistry) return;
    PluginThemeBridge.unsubscribeRegistry = PluginRegistry.getInstance().subscribe((rev: number) => {
      if (rev !== PluginThemeBridge.syncedRevision) {
        PluginThemeBridge.syncFromPlugins();
      }
    });
    PluginThemeBridge.syncFromPlugins();
  }

  /**
   * 同步当前全部已启用插件贡献的主题到 `ThemePackRegistry`。
   * 返回成功加载的插件主题数量。
   */
  static syncFromPlugins(): number {
    const registry = PluginRegistry.getInstance();
    PluginThemeBridge.syncedRevision = registry.getRevision();
    const contributed = registry.getThemes();
    const loaded: InstalledThemePack[] = [];
    const nextFonts = new Map<string, string>();

    for (const item of contributed) {
      const pack = PluginThemeBridge.loadThemeFromDisk(item.plugin, item.contribution, nextFonts);
      if (pack) {
        loaded.push(pack);
      }
    }

    PluginThemeBridge.fontFiles = nextFonts;
    ThemePackRegistry.replaceAll(loaded);
    PluginThemeBridge.reapplyActiveThemeIfNeeded();
    return loaded.length;
  }

  /**
   * 桌面卡片进程（FormExtensionAbility）不启动完整插件运行时，直接读取持久化插件清单加载主题包。
   */
  static async reloadForForm(context: Context): Promise<number> {
    const loaded: InstalledThemePack[] = [];
    const nextFonts = new Map<string, string>();
    try {
      const store = await preferences.getPreferences(context, REGISTRY_PREFS_NAME);
      const raw = await store.get('registry_state', '');
      if (typeof raw === 'string' && raw) {
        const snapshot = JSON.parse(raw) as PersistedRegistrySnapshot;
        for (const entry of snapshot.plugins || []) {
          if (!entry || !entry.enabled || !entry.installDir || !entry.manifest?.id) continue;
          const themes = entry.manifest.contributes?.themes;
          if (!Array.isArray(themes) || themes.length === 0) continue;
          const fakePlugin = {
            manifest: {
              id: entry.manifest.id,
              name: entry.manifest.name || entry.manifest.id,
              version: entry.manifest.version || '1.0.0',
              author: entry.manifest.author || '',
              description: entry.manifest.description || ''
            },
            installDir: entry.installDir
          } as InstalledPluginRecord;
          for (const contrib of themes) {
            if (!contrib || !contrib.id || !contrib.name || !contrib.theme) continue;
            const pack = PluginThemeBridge.loadThemeFromDisk(fakePlugin, contrib, nextFonts);
            if (pack) loaded.push(pack);
          }
        }
      }
    } catch (e) {
      console.warn('[PluginThemeBridge] 桌面卡片加载插件主题失败:', e instanceof Error ? e.message : String(e));
    }
    PluginThemeBridge.fontFiles = nextFonts;
    ThemePackRegistry.replaceAll(loaded);
    return loaded.length;
  }

  /** 插件主题附带字体的本机绝对路径（供 ReaderFontBootstrap 注册字体）。 */
  static fontFileForFamily(family: string): string {
    return family ? (PluginThemeBridge.fontFiles.get(family) || '') : '';
  }

  static listInstalledPacks(): InstalledThemePack[] {
    return ThemePackRegistry.all();
  }

  static themeIdFor(pluginId: string, themeId: string): string {
    return buildPluginThemeId(pluginId, themeId);
  }

  static isPluginTheme(themeId: string): boolean {
    return isPluginThemeId(themeId);
  }

  private static reapplyActiveThemeIfNeeded(): void {
    const activeId = AppStorage.get<string>(ThemeRuntime.KEY_THEME_ID) || '';
    if (!ThemePackRegistry.isPackId(activeId)) return;
    const ctx = PluginThemeBridge.appContext;
    if (!ctx) return;
    AppThemeSettingsStore.load(ctx).then((settings) => {
      if (settings.themeId !== activeId) return;
      AppThemeSettingsStore.applyToStorage(settings);
      ReaderFontBootstrap.applyApplicationFont(ctx, 'plugin-theme-sync');
    }).catch((err: Error) => {
      console.warn('[PluginThemeBridge] 重新应用插件主题失败:', err.message);
    });
  }

  private static readTextSync(absPath: string): string {
    const stat = fs.statSync(absPath);
    if (!stat.isFile() || stat.size <= 0 || stat.size > 2 * 1024 * 1024) {
      throw new Error(`主题配置文件大小异常: ${absPath}`);
    }
    const fd = fs.openSync(absPath, fs.OpenMode.READ_ONLY);
    try {
      const buf = new ArrayBuffer(stat.size);
      fs.readSync(fd.fd, buf);
      return util.TextDecoder.create('utf-8').decodeToString(new Uint8Array(buf));
    } finally {
      fs.closeSync(fd);
    }
  }

  private static fileExists(absPath: string): boolean {
    try {
      return !!absPath && fs.accessSync(absPath);
    } catch (_) {
      return false;
    }
  }

  private static loadThemeFromDisk(
    plugin: InstalledPluginRecord,
    contribution: PluginThemeContribution,
    fontFilesOut: Map<string, string>
  ): InstalledThemePack | null {
    try {
      const safeConfigPath = normalizePluginThemeAssetPath(contribution.theme);
      const configAbs = `${plugin.installDir}/${safeConfigPath}`;
      const rawJson = PluginThemeBridge.readTextSync(configAbs);
      const parsed = parsePluginThemeDoc(rawJson);

      const packageId = buildPluginThemePackageId(plugin.manifest.id, contribution.id);
      const record = new ThemePackRecord();
      record.packageId = packageId;
      record.name = contribution.name;
      record.author = contribution.author || plugin.manifest.author || '';
      record.version = plugin.manifest.version || '';
      record.description = contribution.description || plugin.manifest.description || '';
      const requestedBase = contribution.baseTheme || parsed.baseTheme || BuiltinThemeRegistry.DEFAULT_THEME_ID;
      record.baseTheme = ThemePackRegistry.isPackId(requestedBase)
        ? BuiltinThemeRegistry.DEFAULT_THEME_ID
        : BuiltinThemeRegistry.normalizeBuiltinId(requestedBase);
      record.baseRevision = DefaultBaseRevision.CURRENT;
      record.installedAt = plugin.updatedAt || Date.now();
      record.parts = parsed.parts;

      // 如果主题附带了字体文件，生成稳定的唯一字体族名并登记绝对路径。
      if (record.parts.appFont) {
        const fontRel = normalizePluginThemeAssetPath(record.parts.appFont);
        const fontAbs = `${plugin.installDir}/${fontRel}`;
        if (PluginThemeBridge.fileExists(fontAbs)) {
          const uniqueFamily = `qy_ptf_${plugin.manifest.id.replace(/[^a-zA-Z0-9]/g, '_')}_${contribution.id.replace(/[^a-zA-Z0-9]/g, '_')}`;
          record.parts.appFontFamily = uniqueFamily;
          fontFilesOut.set(uniqueFamily, fontAbs);
        } else {
          record.parts.appFont = '';
        }
      }

      const base = BuiltinThemeRegistry.findById(record.baseTheme);
      const installed = ThemePackRegistry.build(record, base, (relativePath: string): string => {
        try {
          const safe = normalizePluginThemeAssetPath(relativePath);
          const abs = `${plugin.installDir}/${safe}`;
          if (!PluginThemeBridge.fileExists(abs)) return '';
          if (safe.toLowerCase().endsWith('.svg')) {
            const problem = checkSvgSource(PluginThemeBridge.readTextSync(abs));
            if (problem) {
              console.warn(`[PluginThemeBridge] 忽略不安全 SVG (${safe}): ${problem}`);
              return '';
            }
          }
          return fileUri.getUriFromPath(abs);
        } catch (_) {
          return '';
        }
      });

      if (parsed.readerLayout) {
        const layout = parsed.readerLayout;
        if (layout.fontSize > 0) installed.pack.readerLayout.fontSize = layout.fontSize;
        if (layout.letterSpacing > -999) installed.pack.readerLayout.letterSpacing = layout.letterSpacing;
        if (layout.lineHeight > -999) installed.pack.readerLayout.lineHeight = layout.lineHeight;
        if (layout.paragraphSpacing > -999) installed.pack.readerLayout.paragraphSpacing = layout.paragraphSpacing;
        if (layout.marginLeft > -999) installed.pack.readerLayout.marginLeft = layout.marginLeft;
        if (layout.marginRight > -999) installed.pack.readerLayout.marginRight = layout.marginRight;
        if (layout.marginTop > -999) installed.pack.readerLayout.marginTop = layout.marginTop;
        if (layout.marginBottom > -999) installed.pack.readerLayout.marginBottom = layout.marginBottom;
      }

      installed.dir = plugin.installDir;
      installed.pluginId = plugin.manifest.id;
      installed.pluginThemeId = contribution.id;
      installed.pluginName = plugin.manifest.name;
      return installed;
    } catch (e) {
      console.warn(
        '[PluginThemeBridge] 加载插件主题失败:',
        plugin.manifest.id,
        contribution.id,
        e instanceof Error ? e.message : String(e)
      );
      return null;
    }
  }
}
