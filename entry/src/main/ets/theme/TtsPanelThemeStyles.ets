import { ThemeIds } from './ThemeModels';
import { ThemePackRegistry } from './ThemePackRegistry';

/** Background of the TTS / audiobook player panel for one theme and mode. */
export class TtsPanelThemeStyle {
  // Empty: a plain panel in surfaceColor, no scene and no sky.
  artwork: ResourceStr;
  // Sky colour behind the artwork; it blends into surfaceColor at the artwork's bottom edge.
  skyColor: string;
  // Opaque panel colour under the controls.
  surfaceColor: string;
  // Soft light behind the playback controls.
  glowColor: string;

  constructor(artwork: ResourceStr, skyColor: string, surfaceColor: string, glowColor: string) {
    this.artwork = artwork;
    this.skyColor = skyColor;
    this.surfaceColor = surfaceColor;
    this.glowColor = glowColor;
  }
}

export class TtsPanelThemeStyles {
  static readonly ARTWORK_ASPECT_RATIO: number = 720 / 520;

  static resolve(themeId: string, darkMode: boolean): TtsPanelThemeStyle {
    if (ThemePackRegistry.isPackId(themeId)) {
      const pack = ThemePackRegistry.get(themeId);
      const panel = pack ? pack.ttsPanel(darkMode) : null;
      if (panel && panel.artwork) {
        return new TtsPanelThemeStyle(panel.artwork, panel.skyColor, panel.surfaceColor, panel.glowColor);
      }
      // 包里没带面板插画时用基底主题的；基底也没有就是默认主题的面板。
      return TtsPanelThemeStyles.resolve(pack ? pack.baseTheme : '', darkMode);
    }
    switch ((themeId || '').trim().toLowerCase()) {
      case ThemeIds.OBSIDIAN_ARCHIVE:
        return darkMode ?
          new TtsPanelThemeStyle($r('app.media.tts_panel_obsidian_archive_dark'), '#24262B', '#121418', '#24D6B878') :
          new TtsPanelThemeStyle($r('app.media.tts_panel_obsidian_archive_light'), '#EDE4D4', '#F3EFE7', '#26795A2F');
      case ThemeIds.CELESTIAL_VAULT:
        return darkMode ?
          new TtsPanelThemeStyle($r('app.media.tts_panel_celestial_vault_dark'), '#141C36', '#0E1428', '#26D8BB7A') :
          new TtsPanelThemeStyle($r('app.media.tts_panel_celestial_vault_light'), '#EFE7D6', '#F5F0E5', '#248E6E33');
      // 简约没有插画，整块面板就是页面色，也不打柔光。
      case ThemeIds.MINIMAL:
        return darkMode ? new TtsPanelThemeStyle('', '#0A0A0A', '#0A0A0A', '#00EDEDED') :
          new TtsPanelThemeStyle('', '#FFFFFF', '#FFFFFF', '#00111111');
      // 原默认主题（只给旧方案打底）保留素笺之前的同心圆面板。
      case ThemeIds.PLAIN_BASE:
        return darkMode ?
          new TtsPanelThemeStyle($r('app.media.tts_panel_plain_base_dark'), '#1B1D20', '#111111', '#1F9DB1CF') :
          new TtsPanelThemeStyle($r('app.media.tts_panel_plain_base_light'), '#E9ECEF', '#F7F7F7', '#1F4A5F7E');
      default:
        return darkMode ?
          new TtsPanelThemeStyle($r('app.media.tts_panel_plain_default_dark'), '#2A2C30', '#121316', '#1F8DB0D9') :
          new TtsPanelThemeStyle($r('app.media.tts_panel_plain_default_light'), '#F5EFE3', '#F5F3EE', '#1F2E5A88');
    }
  }
}
