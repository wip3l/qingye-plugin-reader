import { bundleManager, Context } from '@kit.AbilityKit';
import { deviceInfo } from '@kit.BasicServicesKit';
import { AppIconSettings, AppIconSettingsStore } from './AppIconSettingsStore';
import { BuiltinThemeRegistry } from '../theme/BuiltinThemeRegistry';
import { SuperExclusiveThemes, ThemeIds } from '../theme/ThemeModels';
import { AccountSessionStore } from '../account/AccountSessionStore';

export class AppIconOption {
  id: string = '';
  title: string = '';
  desc: string = '';
  alternateIconName: string = '';
  preview: Resource = $r('app.media.icon');
}

export class AppIconManager {
  static readonly UNSUPPORTED_MESSAGE: string = '该能力需要鸿蒙7及以上';
  /**
   * setAlternateIcon's generic failure. Seen in the field when the system theme supplies its own icon for this
   * app: the launcher gives theme icons priority and rejects the switch (AppGallery's selectDynamicIcon reports
   * the same situation as 1006800013). No API tells whether a theme icon is active, so it is only a likely cause.
   */
  static readonly SET_FAILED_CODE: number = 17700310;
  static readonly THEME_ICON_NOTE: string =
    '若系统主题替换了本应用的桌面图标，将无法在此更换。可在系统设置的主题中换回默认主题后再试。';
  static readonly DEFAULT_ONLY_ICON_NOTE: string =
    '当前仅提供应用默认桌面图标。';
  static readonly OPTIONS: AppIconOption[] = [
    AppIconManager.option('default', '默认图标', '应用默认桌面图标', '', $r('app.media.icon')),
    AppIconManager.themeOption(ThemeIds.OBSIDIAN_ARCHIVE, 'theme_obsidian_archive',
      $r('app.media.ic_app_theme_obsidian_archive')),
    AppIconManager.themeOption(ThemeIds.CELESTIAL_VAULT, 'theme_celestial_vault',
      $r('app.media.ic_app_theme_celestial_vault')),
    AppIconManager.themeOption(ThemeIds.MINIMAL, 'theme_minimal', $r('app.media.ic_app_theme_minimal'))
  ];
  private static changeRevision: number = 0;
  private static applying: boolean = false;

  /** 默认图标和免费主题（简约）的图标人人可用；专属主题的图标只给已领取的终身超级会员。 */
  static visibleOptions(): AppIconOption[] {
    return AppIconManager.OPTIONS.filter((option: AppIconOption): boolean => {
      const exclusiveTheme = SuperExclusiveThemes.IDS.find(
        (id: string) => SuperExclusiveThemes.appIconId(id) === option.id);
      return !exclusiveTheme || AccountSessionStore.hasOwnedEntitlement(exclusiveTheme);
    });
  }

  static isSupported(): boolean {
    return deviceInfo.sdkApiVersion >= 26;
  }

  /** Reconcile with the system, including resets after an update or restored backup. */
  static async syncCurrentIcon(context: Context): Promise<string[]> {
    if (!AppIconManager.isSupported()) return [];
    const revision = AppIconManager.changeRevision;
    let icons: bundleManager.AlternateIconInfo[] = [];
    try {
      icons = await bundleManager.getAlternateIcons();
    } catch (_) {
      icons = [];
    }
    const ids: string[] = [];
    let selectedId = AppIconSettingsStore.DEFAULT_ICON_ID;
    for (const icon of icons) {
      ids.push(icon.iconName);
      if (icon.enabled) selectedId = AppIconManager.optionById(icon.iconName).id;
    }
    if (!AppIconManager.applying && revision === AppIconManager.changeRevision) {
      await AppIconManager.rememberIcon(context, selectedId);
    }
    return ids;
  }

  static async applyIcon(context: Context, option: AppIconOption): Promise<void> {
    const exclusiveTheme = SuperExclusiveThemes.IDS.find(
      (id: string) => SuperExclusiveThemes.appIconId(id) === option.id);
    if (exclusiveTheme && !AccountSessionStore.hasOwnedEntitlement(exclusiveTheme)) {
      throw new Error('请先领取终身超级会员专属主题');
    }
    if (!AppIconManager.isSupported()) throw new Error(AppIconManager.UNSUPPORTED_MESSAGE);
    if (AppIconManager.applying) throw new Error('桌面图标正在切换，请稍后重试');
    AppIconManager.applying = true;
    AppIconManager.changeRevision++;
    try {
      // An already-default icon reports 17700309 when reset; treat it as a no-op.
      if (!option.alternateIconName) {
        let icons: bundleManager.AlternateIconInfo[] = [];
        try {
          icons = await bundleManager.getAlternateIcons();
        } catch (_) {
          icons = [];
        }
        if (icons.some((icon: bundleManager.AlternateIconInfo) => icon.enabled)) {
          await bundleManager.setAlternateIcon('');
        }
      } else {
        await bundleManager.setAlternateIcon(option.alternateIconName);
      }
      await AppIconManager.rememberIcon(context, option.id);
    } finally {
      AppIconManager.changeRevision++;
      AppIconManager.applying = false;
    }
  }

  static isSetFailed(error: Object): boolean {
    return AppIconManager.errorCode(error) === `${AppIconManager.SET_FAILED_CODE}`;
  }

  static failureMessage(error: Object): string {
    if (AppIconManager.isSetFailed(error)) {
      return '系统暂时无法更换桌面图标，可能是系统主题替换了本应用图标。请在系统设置的主题中换回默认主题，或重启手机后再试';
    }
    const code = AppIconManager.errorCode(error);
    if (code) {
      return `桌面图标切换失败(${code})，请稍后重试`;
    }
    // Our own guards throw plain Errors whose message is already user-facing.
    const message = error instanceof Error ? error.message : '';
    return message || '桌面图标切换失败，请稍后重试';
  }

  private static errorCode(error: Object): string {
    if (!error) {
      return '';
    }
    const code = (error as Record<string, Object>)['code'];
    return code === undefined || code === null ? '' : `${code}`;
  }

  static optionById(iconId: string): AppIconOption {
    const normalized = AppIconSettingsStore.normalizeIconId(iconId);
    const matched = AppIconManager.OPTIONS.find((option: AppIconOption) => option.id === normalized);
    return matched || AppIconManager.OPTIONS[0];
  }

  static optionForTheme(themeId: string): AppIconOption {
    const normalized = (themeId || '').trim();
    if (SuperExclusiveThemes.has(normalized)) {
      return AppIconManager.optionById(SuperExclusiveThemes.appIconId(normalized));
    }
    if (normalized === ThemeIds.MINIMAL) return AppIconManager.optionById('theme_minimal');
    return AppIconManager.OPTIONS[0];
  }

  private static themeOption(themeId: string, id: string, preview: Resource): AppIconOption {
    const name = BuiltinThemeRegistry.findById(themeId).name;
    return AppIconManager.option(id, name, `${name}主题桌面图标`, id, preview);
  }

  private static async rememberIcon(context: Context, iconId: string): Promise<void> {
    const settings = new AppIconSettings();
    settings.iconId = iconId;
    // Publish only after system success; persistence failure cannot undo the actual icon.
    AppIconSettingsStore.applyToStorage(settings);
    try {
      await AppIconSettingsStore.save(context, settings);
    } catch (error) {
      console.warn('保存桌面图标设置失败，下次进入时将从系统恢复:', error);
    }
  }

  private static option(id: string, title: string, desc: string,
    alternateIconName: string, preview: Resource): AppIconOption {
    const option = new AppIconOption();
    option.id = id;
    option.title = title;
    option.desc = desc;
    option.alternateIconName = alternateIconName;
    option.preview = preview;
    return option;
  }
}
