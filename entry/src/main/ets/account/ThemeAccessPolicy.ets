import { AccountSessionStore } from './AccountSessionStore';
import { BuiltinThemeRegistry } from '../theme/BuiltinThemeRegistry';
import { SuperExclusiveThemes, ThemeBubbleStyleLabels, ThemeBubbleStyles, ThemeIds } from '../theme/ThemeModels';
import { ThemePackRegistry } from '../theme/ThemePackRegistry';

export class ThemeAccessPolicy {
  static hasThemeAccess(themeId: string): boolean {
    const normalized = (themeId || '').trim();
    if (!normalized || normalized === ThemeIds.CUSTOM) {
      return true;
    }
    if (BuiltinThemeRegistry.isFree(normalized)) {
      return true;
    }
    // 已安装的主题包随方案走，不另设权益；缺包时按默认主题显示。
    if (ThemePackRegistry.isPackId(normalized)) {
      return ThemePackRegistry.has(normalized);
    }
    if (SuperExclusiveThemes.has(normalized)) return AccountSessionStore.hasOwnedEntitlement(normalized);
    const activeThemeId = AppStorage.get<string>('appThemeId') || '';
    // The currently applied theme must retain its complete runtime appearance,
    // including during a timed trial. Theme selection and component-source
    // screens perform their own entitlement checks, so this does not grant
    // ownership of the trial theme.
    return activeThemeId === normalized || AccountSessionStore.hasValidEntitlement(normalized);
  }

  static requiredThemeForBubbleStyle(styleId: string): string {
    const normalized = (styleId || '').trim();
    if (ThemePackRegistry.isPackId(normalized)) return '';
    if (normalized === ThemeBubbleStyles.GILDED_ORBIT) return ThemeIds.OBSIDIAN_ARCHIVE;
    if (normalized === ThemeBubbleStyles.CELESTIAL_ORBIT) return ThemeIds.CELESTIAL_VAULT;
    return '';
  }

  static canUseBubbleStyle(styleId: string): boolean {
    const normalized = (styleId || '').trim();
    if (!normalized || normalized === ThemeBubbleStyles.INHERIT) {
      return true;
    }
    if (ThemePackRegistry.isPackId(normalized)) {
      const pack = ThemePackRegistry.get(normalized);
      return !!pack && pack.hasBubbleForStyle(normalized);
    }
    if (ThemeBubbleStyleLabels.BUILTIN_IDS.indexOf(normalized) < 0) {
      return false;
    }
    const requiredThemeId = ThemeAccessPolicy.requiredThemeForBubbleStyle(normalized);
    return !requiredThemeId || ThemeAccessPolicy.hasThemeAccess(requiredThemeId);
  }

  static accessibleBubbleStyle(styleId: string, inheritedStyleId: string = 'qq-soft'): string {
    const normalized = (styleId || '').trim() || 'qq-soft';
    if (normalized !== ThemeBubbleStyles.INHERIT && ThemeAccessPolicy.canUseBubbleStyle(normalized)) {
      return normalized;
    }
    const inherited = (inheritedStyleId || '').trim() || 'qq-soft';
    if (inherited !== ThemeBubbleStyles.INHERIT && ThemeAccessPolicy.canUseBubbleStyle(inherited)) {
      return inherited;
    }
    return 'qq-soft';
  }

  static requiredThemeNameForBubbleStyle(styleId: string): string {
    const themeId = ThemeAccessPolicy.requiredThemeForBubbleStyle(styleId);
    return themeId ? BuiltinThemeRegistry.findById(themeId).name : '';
  }
}
