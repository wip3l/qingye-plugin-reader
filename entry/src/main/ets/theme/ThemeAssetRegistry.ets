import { ThemeIds } from './ThemeModels';
import { InstalledThemePack, InstalledThemePackReader, ThemePackRegistry } from './ThemePackRegistry';
import {
  backdropFillFor,
  navigationPluginSlot,
  navigationSlotSelected,
  ThemeImageCrop,
  ThemePackageBackdropFill,
  ThemePackageShelfBackdropDisplay
} from './share/ThemePackageFormat';
import { AnimatedImagePolicy } from '../utils/AnimatedImagePolicy';
import { ThemeAccessPolicy } from '../account/ThemeAccessPolicy';

export class ThemeAssetRegistry {
  static readonly BACKGROUND_OBSIDIAN_ARCHIVE_LIGHT: string = 'obsidian-archive-light';
  static readonly BACKGROUND_OBSIDIAN_ARCHIVE_DARK: string = 'obsidian-archive-dark';
  static readonly BACKGROUND_CELESTIAL_VAULT_LIGHT: string = 'celestial-vault-light';
  static readonly BACKGROUND_CELESTIAL_VAULT_DARK: string = 'celestial-vault-dark';

  static readonly ICON_PACK_CLASSIC: string = 'classic';
  /** 简约主题：图标同 classic，底栏不显示文字。 */
  static readonly ICON_PACK_MINIMAL: string = 'minimal';
  static readonly ICON_PACK_OBSIDIAN_ARCHIVE: string = 'obsidian-archive';
  /** 位图图标、带选中态、底栏不显示文字（同主题包的 labels: hidden）。 */
  static readonly ICON_PACK_CELESTIAL_VAULT: string = 'celestial-vault';

  static readonly TAB_BOOKSHELF: string = 'bookshelf';
  static readonly TAB_EXPLORE: string = 'explore';
  static readonly TAB_MINE: string = 'mine';
  // 首页可选的第四个页签（外观 › 底栏）。
  static readonly TAB_LISTEN: string = 'listen';
  static readonly TAB_FOOTPRINT: string = 'footprint';
  // “轻应用”页签（同 HomeTabBarSettingsStore.EXTRA_HUB）：内置图标包都用 ic_tab_plugin，主题包可以换。
  static readonly TAB_HUB: string = 'plugin_hub';

  /** 主题包阅读背景（pack:<id>:light / :dark）对应的已安装包；不是主题包素材或缺包时返回 null。 */
  private static packReader(assetId: string): InstalledThemePack | null {
    return ThemePackRegistry.isPackId(assetId) ? ThemePackRegistry.get(assetId) : null;
  }

  /** 角饰模式和整图模式都可以带角饰；整图模式下角饰叠在整图上面。 */
  private static packReaderHasOrnaments(reader: InstalledThemePackReader): boolean {
    return reader.mode === 'ornaments' || reader.mode === 'image';
  }

  private static packReaderDark(assetId: string): boolean {
    return (assetId || '').endsWith(':dark');
  }

  /** 主题包整图模式的背景图 URI；角饰模式、内置素材和缺包时为空串。 */
  static readerBackgroundImage(assetId: string): string {
    const pack = ThemeAssetRegistry.packReader(assetId);
    if (!pack) return '';
    const reader = pack.reader(ThemeAssetRegistry.packReaderDark(assetId));
    return reader.mode === 'image' ? reader.image : '';
  }

  static readerBackgroundImageFit(assetId: string): string {
    const pack = ThemeAssetRegistry.packReader(assetId);
    if (!pack) return 'cover';
    return pack.reader(ThemeAssetRegistry.packReaderDark(assetId)).imageFit || 'cover';
  }

  /** 整图阅读背景所属主题包的 themeId（读者改显示方式按它记）；不是主题包整图背景时为空串。 */
  static readerBackgroundPackThemeId(assetId: string): string {
    if (!ThemeAssetRegistry.readerBackgroundImage(assetId)) return '';
    const pack = ThemeAssetRegistry.packReader(assetId);
    return pack ? pack.themeId : '';
  }

  static readerBackground(assetId: string): ResourceStr {
    const packImage = ThemeAssetRegistry.readerBackgroundImage(assetId);
    if (packImage) return packImage;
    switch (ThemeAssetRegistry.normalizeBackgroundAssetId(assetId)) {
      case ThemeAssetRegistry.BACKGROUND_OBSIDIAN_ARCHIVE_LIGHT:
        return $r('app.media.reader_bg_obsidian_archive_light');
      case ThemeAssetRegistry.BACKGROUND_OBSIDIAN_ARCHIVE_DARK:
        return $r('app.media.reader_bg_obsidian_archive_dark');
      case ThemeAssetRegistry.BACKGROUND_CELESTIAL_VAULT_LIGHT:
        return $r('app.media.reader_bg_celestial_vault_light');
      case ThemeAssetRegistry.BACKGROUND_CELESTIAL_VAULT_DARK:
        return $r('app.media.reader_bg_celestial_vault_dark');
      default:
        return '';
    }
  }

  static readerBackgroundDecoration(assetId: string): ResourceStr {
    const pack = ThemeAssetRegistry.packReader(assetId);
    if (pack) {
      const reader = pack.reader(ThemeAssetRegistry.packReaderDark(assetId));
      return ThemeAssetRegistry.packReaderHasOrnaments(reader) ? reader.leading : '';
    }
    switch (ThemeAssetRegistry.normalizeBackgroundAssetId(assetId)) {
      case ThemeAssetRegistry.BACKGROUND_OBSIDIAN_ARCHIVE_LIGHT:
        return $r('app.media.reader_decor_obsidian_archive_light');
      case ThemeAssetRegistry.BACKGROUND_OBSIDIAN_ARCHIVE_DARK:
        return $r('app.media.reader_decor_obsidian_archive_dark');
      case ThemeAssetRegistry.BACKGROUND_CELESTIAL_VAULT_LIGHT:
        return $r('app.media.reader_decor_celestial_vault_light');
      case ThemeAssetRegistry.BACKGROUND_CELESTIAL_VAULT_DARK:
        return $r('app.media.reader_decor_celestial_vault_dark');
      default:
        return '';
    }
  }

  static readerBackgroundTrailingDecoration(assetId: string): ResourceStr {
    const pack = ThemeAssetRegistry.packReader(assetId);
    if (pack) {
      const reader = pack.reader(ThemeAssetRegistry.packReaderDark(assetId));
      // 主题包可以只有左上或只有右下一张角饰；空着的那角不画。
      return ThemeAssetRegistry.packReaderHasOrnaments(reader) ? reader.trailing : '';
    }
    switch (ThemeAssetRegistry.normalizeBackgroundAssetId(assetId)) {
      case ThemeAssetRegistry.BACKGROUND_OBSIDIAN_ARCHIVE_LIGHT:
        return $r('app.media.reader_decor_obsidian_archive_trailing_light');
      case ThemeAssetRegistry.BACKGROUND_OBSIDIAN_ARCHIVE_DARK:
        return $r('app.media.reader_decor_obsidian_archive_trailing_dark');
      case ThemeAssetRegistry.BACKGROUND_CELESTIAL_VAULT_LIGHT:
        return $r('app.media.reader_decor_celestial_vault_trailing_light');
      case ThemeAssetRegistry.BACKGROUND_CELESTIAL_VAULT_DARK:
        return $r('app.media.reader_decor_celestial_vault_trailing_dark');
      default:
        return '';
    }
  }

  /**
   * 章首装饰的图片（标题饰图、首字印章）给界面上的 Image 用：内置主题的 media:<资源名> 换成资源，
   * 主题包的本机地址原样返回。
   */
  static chapterArtwork(source: string): ResourceStr {
    switch (source) {
      case 'media:theme_chapter_head_obsidian_archive_light': return $r('app.media.theme_chapter_head_obsidian_archive_light');
      case 'media:theme_chapter_head_obsidian_archive_dark': return $r('app.media.theme_chapter_head_obsidian_archive_dark');
      case 'media:theme_drop_cap_obsidian_archive_light': return $r('app.media.theme_drop_cap_obsidian_archive_light');
      case 'media:theme_drop_cap_obsidian_archive_dark': return $r('app.media.theme_drop_cap_obsidian_archive_dark');
      case 'media:theme_chapter_head_celestial_vault_light': return $r('app.media.theme_chapter_head_celestial_vault_light');
      case 'media:theme_chapter_head_celestial_vault_dark': return $r('app.media.theme_chapter_head_celestial_vault_dark');
      case 'media:theme_drop_cap_celestial_vault_light': return $r('app.media.theme_drop_cap_celestial_vault_light');
      case 'media:theme_drop_cap_celestial_vault_dark': return $r('app.media.theme_drop_cap_celestial_vault_dark');
      case 'media:theme_chapter_head_plain_default_light': return $r('app.media.theme_chapter_head_plain_default_light');
      case 'media:theme_chapter_head_plain_default_dark': return $r('app.media.theme_chapter_head_plain_default_dark');
      default: return source;
    }
  }

  static readerBackgroundTrailingRotation(assetId: string): number {
    const trailing = ThemeAssetRegistry.readerBackgroundTrailingDecoration(assetId);
    return trailing && trailing === ThemeAssetRegistry.readerBackgroundDecoration(assetId) ? 180 : 0;
  }

  /** 左上、右下至少有一张角饰。 */
  static readerBackgroundHasOrnaments(assetId: string): boolean {
    return !!ThemeAssetRegistry.readerBackgroundDecoration(assetId) ||
      !!ThemeAssetRegistry.readerBackgroundTrailingDecoration(assetId);
  }

  /**
   * 角饰的当前内容（左上|右下|大小|边距）。主题包素材改了但背景 ID 没变时，预览靠它判断要不要重画：
   * ReaderThemeBackground 的属性都没变就不会重新取图和尺寸。
   */
  static readerDecorationSignature(assetId: string): string {
    if (!ThemeAssetRegistry.packReader(assetId)) return '';
    return `${ThemeAssetRegistry.readerBackgroundDecoration(assetId)}|` +
      `${ThemeAssetRegistry.readerBackgroundTrailingDecoration(assetId)}|` +
      `${ThemeAssetRegistry.readerBackgroundOrnamentScale(assetId, false)}|` +
      `${ThemeAssetRegistry.readerBackgroundOrnamentScale(assetId, true)}|` +
      `${ThemeAssetRegistry.readerBackgroundOrnamentInset(assetId, false)}|` +
      `${ThemeAssetRegistry.readerBackgroundOrnamentInset(assetId, true)}`;
  }

  /** 左上（trailing 为 false）或右下角饰的显示大小倍数：主题包自己设的，内置背景一律 1。 */
  static readerBackgroundOrnamentScale(assetId: string, trailing: boolean): number {
    const pack = ThemeAssetRegistry.packReader(assetId);
    if (!pack) return 1;
    const reader = pack.reader(ThemeAssetRegistry.packReaderDark(assetId));
    if (!ThemeAssetRegistry.packReaderHasOrnaments(reader)) return 1;
    return trailing ? reader.trailingScale : reader.leadingScale;
  }

  /** 左上（trailing 为 false）或右下角饰离屏幕边缘的边距倍数（0 是贴边）：主题包自己设的，内置背景一律 1。 */
  static readerBackgroundOrnamentInset(assetId: string, trailing: boolean): number {
    const pack = ThemeAssetRegistry.packReader(assetId);
    if (!pack) return 1;
    const reader = pack.reader(ThemeAssetRegistry.packReaderDark(assetId));
    if (!ThemeAssetRegistry.packReaderHasOrnaments(reader)) return 1;
    return trailing ? reader.trailingInset : reader.leadingInset;
  }

  /** selected 为 true 时优先取主题包的选中态图标；默认内置图标不区分选中态。 */
  static navigationIcon(iconPackId: string, tabId: string, selected: boolean = false,
    darkMode: boolean = false): ResourceStr {
    const normalizedPackId = ThemeAssetRegistry.normalizeIconPackId(iconPackId);
    const normalizedTabId = ThemeAssetRegistry.normalizeTabId(tabId);
    if (ThemePackRegistry.isPackId(normalizedPackId)) {
      const pack = ThemePackRegistry.get(normalizedPackId);
      if (pack && pack.hasAnyNavigation()) {
        let key = 'bookshelf';
        let normal = pack.navBookshelf;
        let active = pack.navBookshelfSelected;
        if (normalizedTabId === ThemeAssetRegistry.TAB_EXPLORE) {
          key = 'explore';
          normal = pack.navExplore;
          active = pack.navExploreSelected;
        } else if (normalizedTabId === ThemeAssetRegistry.TAB_MINE) {
          key = 'mine';
          normal = pack.navMine;
          active = pack.navMineSelected;
        } else if (normalizedTabId === ThemeAssetRegistry.TAB_LISTEN) {
          key = 'listen';
          normal = pack.navListen;
          active = pack.navListenSelected;
        } else if (normalizedTabId === ThemeAssetRegistry.TAB_FOOTPRINT) {
          key = 'footprint';
          normal = pack.navFootprint;
          active = pack.navFootprintSelected;
        } else if (normalizedTabId === ThemeAssetRegistry.TAB_HUB) {
          key = 'hub';
          normal = pack.navHub;
          active = pack.navHubSelected;
        }
        if (darkMode && pack.navDark.size > 0) {
          const darkNormal = pack.navDark.get(key) || '';
          const darkActive = pack.navDark.get(`${key}Selected`) || '';
          if (darkNormal) {
            normal = darkNormal;
            active = darkActive;
          } else if (darkActive) {
            active = darkActive;
          }
        }
        if (selected && active) return active;
        if (normal) return normal;
        return ThemePackRegistry.isPackId(pack.navFallbackIconPackId) ?
          ThemeAssetRegistry.classicNavigationIcon(normalizedTabId) :
          ThemeAssetRegistry.navigationIcon(pack.navFallbackIconPackId, normalizedTabId, selected);
      }
      return ThemeAssetRegistry.classicNavigationIcon(normalizedTabId);
    }
    if (normalizedPackId === ThemeAssetRegistry.ICON_PACK_CELESTIAL_VAULT) {
      return ThemeAssetRegistry.celestialNavigationIcon(normalizedTabId, selected);
    }
    if (normalizedPackId === ThemeAssetRegistry.ICON_PACK_OBSIDIAN_ARCHIVE) {
      return ThemeAssetRegistry.obsidianNavigationIcon(normalizedTabId);
    }
    return ThemeAssetRegistry.classicNavigationIcon(normalizedTabId);
  }

  /**
   * 主题包给插件底栏页签换的图标：先找“插件 ID:页签 ID”，再找插件 ID。没有时返回空串，由调用方用插件自带的图标
   * （见 PluginHomeTabBridge.resolveThemedIcon）。内置图标包不换插件图标。
   */
  static pluginTabIcon(iconPackId: string, pluginId: string, tabId: string, selected: boolean = false,
    darkMode: boolean = false): string {
    const normalizedPackId = ThemeAssetRegistry.normalizeIconPackId(iconPackId);
    if (!pluginId || !ThemePackRegistry.isPackId(normalizedPackId)) return '';
    const pack = ThemePackRegistry.get(normalizedPackId);
    if (!pack || (pack.navPlugins.size === 0 && pack.navPluginsDark.size === 0)) return '';
    const keys: string[] = tabId ? [`${pluginId}:${tabId}`, pluginId] : [pluginId];
    for (const key of keys) {
      let normal = pack.navPlugins.get(navigationPluginSlot(key, false)) || '';
      let active = pack.navPlugins.get(navigationPluginSlot(key, true)) || '';
      // 深色那套同 navigationIcon：深色有普通图标时整套换成深色的，只有选中态时只换选中态。
      if (darkMode && pack.navPluginsDark.size > 0) {
        const darkNormal = pack.navPluginsDark.get(navigationPluginSlot(key, false)) || '';
        const darkActive = pack.navPluginsDark.get(navigationPluginSlot(key, true)) || '';
        if (darkNormal) {
          normal = darkNormal;
          active = darkActive;
        } else if (darkActive) {
          active = darkActive;
        }
      }
      if (selected && active) return active;
      if (normal) return normal;
    }
    return '';
  }

  static themeLogo(themeId: string): ResourceStr {
    if (ThemePackRegistry.isPackId(themeId)) {
      const pack = ThemePackRegistry.get(themeId);
      if (pack && pack.logo) return pack.logo;
      return $r('app.media.theme_logo_plain_default');
    }
    switch ((themeId || '').trim().toLowerCase()) {
      case ThemeIds.OBSIDIAN_ARCHIVE:
        return $r('app.media.theme_logo_obsidian_archive');
      case ThemeIds.CELESTIAL_VAULT:
        return $r('app.media.theme_logo_celestial_vault');
      case ThemeIds.MINIMAL:
        return $r('app.media.theme_logo_minimal');
      case ThemeIds.CUSTOM:
        return $r('app.media.theme_logo_custom');
      case ThemeIds.PLAIN_BASE:
        return $r('app.media.theme_logo_plain_base');
      default:
        return $r('app.media.theme_logo_plain_default');
    }
  }

  static startupBackground(themeId: string, darkMode: boolean = false): ResourceStr {
    if (ThemePackRegistry.isPackId(themeId)) {
      const pack = ThemePackRegistry.get(themeId);
      const startup = pack ? pack.startup(darkMode) : null;
      if (startup && startup.image) return startup.image;
      return '';
    }
    switch ((themeId || '').trim().toLowerCase()) {
      case ThemeIds.OBSIDIAN_ARCHIVE:
        return $r('app.media.theme_startup_obsidian_archive');
      case ThemeIds.CELESTIAL_VAULT:
        return $r('app.media.theme_startup_celestial_vault');
      default:
        return '';
    }
  }

  /** 主题包设的书架背景全屏显示方式；内置主题、没设或设成顶部淡出时为 null。 */
  static shelfBackdropDisplay(themeId: string): ThemePackageShelfBackdropDisplay | null {
    if (!ThemePackRegistry.isPackId(themeId)) return null;
    const pack = ThemePackRegistry.get(themeId);
    return pack ? pack.shelfBackdropDisplay : null;
  }

  /** 主题包设的书架纯色背景（只认主题包）；没设时为 null。 */
  static shelfBackdropFill(themeId: string, darkMode: boolean): ThemePackageBackdropFill | null {
    if (!ThemePackRegistry.isPackId(themeId)) return null;
    const pack = ThemePackRegistry.get(themeId);
    return pack ? backdropFillFor(pack.shelfBackdropFill, darkMode) : null;
  }

  /**
   * 主题包设的页签顶部纯色背景。shelfLayout 只有书架页会传：这种布局（或所有布局通用）有专属的书架图时
   * 书架照样用图，返回 null。
   */
  static homeBackdropFill(themeId: string, darkMode: boolean, shelfLayout: string = ''): ThemePackageBackdropFill | null {
    if (!ThemePackRegistry.isPackId(themeId)) return null;
    const pack = ThemePackRegistry.get(themeId);
    if (!pack) return null;
    const fill = backdropFillFor(pack.homeBackdropFill, darkMode);
    if (!fill) return null;
    return shelfLayout && pack.shelfBackdrop(shelfLayout, darkMode) ? null : fill;
  }

  /**
   * 首页三个页签顶部的主题背景图（宽高比 HOME_BACKDROP_ASPECT，画面集中在上部、向下淡成纯底色）；没有的主题返回 null。
   * 主题包只取对应模式那一张，深浅色不互相借用：浅色图放进深色模式会是一大块亮斑。
   * 主题包还可以按书架布局分别给图（parts.shelfBackdrop）；内置主题所有布局共用一张。
   */
  static homeBackdrop(themeId: string, darkMode: boolean = false, shelfLayout: string = ''): ResourceStr | null {
    if (ThemePackRegistry.isPackId(themeId)) {
      const pack = ThemePackRegistry.get(themeId);
      if (!pack) return null;
      const image = (shelfLayout ? pack.shelfBackdrop(shelfLayout, darkMode) : '') || pack.homeBackdrop(darkMode);
      if (image) return image;
      const fallback = pack.homeBackdropFallback(darkMode);
      return fallback && !ThemePackRegistry.isPackId(fallback) && ThemeAccessPolicy.hasThemeAccess(fallback) ?
        ThemeAssetRegistry.homeBackdrop(fallback, darkMode) : null;
    }
    // 两套超级会员专属主题的背景带一段循环动图（*_anim.webp）；“播放动图”关闭时退回同一画面的静图。
    const animated = AnimatedImagePolicy.enabled();
    switch ((themeId || '').trim().toLowerCase()) {
      case ThemeIds.OBSIDIAN_ARCHIVE:
        if (animated) {
          return darkMode ? $r('app.media.home_bg_obsidian_archive_dark_anim') :
            $r('app.media.home_bg_obsidian_archive_light_anim');
        }
        return darkMode ? $r('app.media.home_bg_obsidian_archive_dark') : $r('app.media.home_bg_obsidian_archive_light');
      case ThemeIds.CELESTIAL_VAULT:
        if (animated) {
          return darkMode ? $r('app.media.home_bg_celestial_vault_dark_anim') :
            $r('app.media.home_bg_celestial_vault_light_anim');
        }
        return darkMode ? $r('app.media.home_bg_celestial_vault_dark') : $r('app.media.home_bg_celestial_vault_light');
      case ThemeIds.PLAIN_DEFAULT:
        return darkMode ? $r('app.media.home_bg_plain_default_dark') : $r('app.media.home_bg_plain_default_light');
      default:
        return null;
    }
  }

  static readonly HOME_BACKDROP_ASPECT: number = 1080 / 1350;

  /**
   * 主题包素材的显示区域（动图取景）。src 可以是 AnimatedImagePolicy 换出来的第一帧静图，按原图查。
   * 内置主题和没有区域的素材返回 null，照常整张显示。
   */
  static imageCrop(slot: string, src: ResourceStr | null | undefined, darkMode: boolean = false,
    shelfLayout: string = ''): ThemeImageCrop | null {
    if (typeof src !== 'string' || !src) return null;
    return ThemePackRegistry.imageCrop(slot, src, darkMode, shelfLayout) ||
      ThemePackRegistry.imageCrop(slot, AnimatedImagePolicy.originalOf(src), darkMode, shelfLayout);
  }

  static themeBookCover(assetId: string, darkMode: boolean = false): ResourceStr {
    const covers = ThemeAssetRegistry.themeBookCovers(assetId, darkMode);
    return covers.length > 0 ? covers[0] : '';
  }

  static themeBookCovers(assetId: string, darkMode: boolean = false): ResourceStr[] {
    if (ThemePackRegistry.isPackId(assetId)) {
      const pack = ThemePackRegistry.get(assetId);
      const covers: ResourceStr[] = [];
      if (pack) {
        for (const cover of pack.coversFor(darkMode)) covers.push(cover);
      }
      return covers;
    }
    if (darkMode) {
      const dark = ThemeAssetRegistry.builtinDarkBookCovers(assetId);
      if (dark.length > 0) return dark;
    }
    switch ((assetId || '').trim().toLowerCase()) {
      case '':
      case ThemeIds.PLAIN_BASE:
        return [];
      case ThemeIds.OBSIDIAN_ARCHIVE:
        return [
          $r('app.media.theme_cover_obsidian_archive_light_01'), $r('app.media.theme_cover_obsidian_archive_light_02'),
          $r('app.media.theme_cover_obsidian_archive_light_03'), $r('app.media.theme_cover_obsidian_archive_light_04'),
          $r('app.media.theme_cover_obsidian_archive_light_05'), $r('app.media.theme_cover_obsidian_archive_light_06')
        ];
      case ThemeIds.CELESTIAL_VAULT:
        return [
          $r('app.media.theme_cover_celestial_vault_light_01'), $r('app.media.theme_cover_celestial_vault_light_02'),
          $r('app.media.theme_cover_celestial_vault_light_03'), $r('app.media.theme_cover_celestial_vault_light_04'),
          $r('app.media.theme_cover_celestial_vault_light_05'), $r('app.media.theme_cover_celestial_vault_light_06')
        ];
      case ThemeIds.MINIMAL:
        return [
          $r('app.media.theme_cover_minimal_01'), $r('app.media.theme_cover_minimal_02'),
          $r('app.media.theme_cover_minimal_03'), $r('app.media.theme_cover_minimal_04')
        ];
      default:
        return [
          $r('app.media.theme_cover_plain_default_01'), $r('app.media.theme_cover_plain_default_02'),
          $r('app.media.theme_cover_plain_default_03'), $r('app.media.theme_cover_plain_default_04')
        ];
    }
  }

  private static builtinDarkBookCovers(assetId: string): ResourceStr[] {
    switch ((assetId || '').trim().toLowerCase()) {
      case ThemeIds.OBSIDIAN_ARCHIVE:
        return [
          $r('app.media.theme_cover_obsidian_archive_01'), $r('app.media.theme_cover_obsidian_archive_02'),
          $r('app.media.theme_cover_obsidian_archive_03'), $r('app.media.theme_cover_obsidian_archive_04'),
          $r('app.media.theme_cover_obsidian_archive_05'), $r('app.media.theme_cover_obsidian_archive_06')
        ];
      case ThemeIds.CELESTIAL_VAULT:
        return [
          $r('app.media.theme_cover_celestial_vault_01'), $r('app.media.theme_cover_celestial_vault_02'),
          $r('app.media.theme_cover_celestial_vault_03'), $r('app.media.theme_cover_celestial_vault_04'),
          $r('app.media.theme_cover_celestial_vault_05'), $r('app.media.theme_cover_celestial_vault_06')
        ];
      default:
        return [];
    }
  }

  static themeShelfFrame(assetId: string, darkMode: boolean = false, depth: number = 0): ResourceStr {
    if (ThemePackRegistry.isPackId(assetId)) {
      const pack = ThemePackRegistry.get(assetId);
      if (!pack) return '';
      const own = pack.shelfFrameFor(darkMode);
      if (own || pack.shelfFrameOff(darkMode) || !pack.shelfFrameFallbackId || depth > 2) return own;
      return ThemeAssetRegistry.themeShelfFrame(pack.shelfFrameFallbackId, darkMode, depth + 1);
    }
    switch ((assetId || '').trim().toLowerCase()) {
      case '':
      case ThemeIds.PLAIN_BASE:
        return '';
      case ThemeIds.OBSIDIAN_ARCHIVE:
        return darkMode ? $r('app.media.theme_frame_obsidian_archive') :
          $r('app.media.theme_frame_obsidian_archive_light');
      case ThemeIds.CELESTIAL_VAULT:
        return darkMode ? $r('app.media.theme_frame_celestial_vault_dark') :
          $r('app.media.theme_frame_celestial_vault');
      default:
        return $r('app.media.theme_frame_plain_default');
    }
  }

  static themeShelfFolder(assetId: string, darkMode: boolean = false, depth: number = 0): ResourceStr {
    if (ThemePackRegistry.isPackId(assetId)) {
      const pack = ThemePackRegistry.get(assetId);
      if (!pack) return '';
      const own = pack.shelfFolderFor(darkMode);
      if (own || pack.shelfFolderOff(darkMode) || !pack.shelfFolderFallbackId || depth > 2) return own;
      return ThemeAssetRegistry.themeShelfFolder(pack.shelfFolderFallbackId, darkMode, depth + 1);
    }
    switch ((assetId || '').trim().toLowerCase()) {
      case '':
      case ThemeIds.PLAIN_BASE:
        return '';
      case ThemeIds.OBSIDIAN_ARCHIVE:
        return darkMode ? $r('app.media.theme_folder_art_obsidian_archive') :
          $r('app.media.theme_folder_art_obsidian_archive_light');
      case ThemeIds.CELESTIAL_VAULT:
        return darkMode ? $r('app.media.theme_folder_art_celestial_vault') :
          $r('app.media.theme_folder_art_celestial_vault_light');
      default:
        return $r('app.media.theme_folder_art_plain_default');
    }
  }

  static regexBubbleFrame(styleId: string, darkMode: boolean = false): ResourceStr {
    if (ThemePackRegistry.isPackId(styleId)) {
      const pack = ThemePackRegistry.get(styleId);
      return pack ? pack.bubbleForStyle(styleId, darkMode).frame : '';
    }
    switch ((styleId || '').trim().toLowerCase()) {
      case 'gilded-orbit':
        return darkMode ? $r('app.media.regex_frame_gilded_orbit_dark') :
          $r('app.media.regex_frame_gilded_orbit');
      case 'celestial-orbit':
        return darkMode ? $r('app.media.regex_frame_celestial_orbit_dark') :
          $r('app.media.regex_frame_celestial_orbit');
      default:
        return '';
    }
  }

  static hasRegexBubbleFrame(styleId: string, darkMode: boolean = false): boolean {
    return !!ThemeAssetRegistry.regexBubbleFrame(styleId, darkMode);
  }

  static regexBubbleCap(styleId: string, darkMode: boolean = false): ResourceStr {
    if (ThemePackRegistry.isPackId(styleId)) {
      const pack = ThemePackRegistry.get(styleId);
      return pack ? pack.bubbleForStyle(styleId, darkMode).cap : '';
    }
    switch ((styleId || '').trim().toLowerCase()) {
      case 'gilded-orbit':
        return darkMode ? $r('app.media.regex_cap_gilded_orbit_dark') :
          $r('app.media.regex_cap_gilded_orbit');
      case 'celestial-orbit':
        return darkMode ? $r('app.media.regex_cap_celestial_orbit_dark') :
          $r('app.media.regex_cap_celestial_orbit');
      default:
        return '';
    }
  }

  static hasRegexBubbleCap(styleId: string, darkMode: boolean = false): boolean {
    return !!ThemeAssetRegistry.regexBubbleCap(styleId, darkMode);
  }

  static normalizeBackgroundAssetId(assetId: string): string {
    if (ThemePackRegistry.isPackId(assetId)) {
      return ThemePackRegistry.has(assetId) ? assetId.trim() : '';
    }
    const normalized = (assetId || '').trim().toLowerCase();
    switch (normalized) {
      case ThemeAssetRegistry.BACKGROUND_OBSIDIAN_ARCHIVE_LIGHT:
      case ThemeAssetRegistry.BACKGROUND_OBSIDIAN_ARCHIVE_DARK:
      case ThemeAssetRegistry.BACKGROUND_CELESTIAL_VAULT_LIGHT:
      case ThemeAssetRegistry.BACKGROUND_CELESTIAL_VAULT_DARK:
        return normalized;
      default:
        return '';
    }
  }

  static normalizeIconPackId(iconPackId: string): string {
    if (ThemePackRegistry.isPackId(iconPackId)) {
      return ThemePackRegistry.has(iconPackId) ? iconPackId.trim() : ThemeAssetRegistry.ICON_PACK_CLASSIC;
    }
    const normalized = (iconPackId || '').trim().toLowerCase();
    if (normalized === ThemeAssetRegistry.ICON_PACK_MINIMAL ||
      normalized === ThemeAssetRegistry.ICON_PACK_OBSIDIAN_ARCHIVE ||
      normalized === ThemeAssetRegistry.ICON_PACK_CELESTIAL_VAULT) {
      return normalized;
    }
    return ThemeAssetRegistry.ICON_PACK_CLASSIC;
  }

  /** 主题包或内置图标包带了选中态图标；没有时底栏不必在切换页签时重设图标。 */
  static navigationHasSelectedIcons(iconPackId: string): boolean {
    const normalizedPackId = ThemeAssetRegistry.normalizeIconPackId(iconPackId);
    if (normalizedPackId === ThemeAssetRegistry.ICON_PACK_CELESTIAL_VAULT) return true;
    if (!ThemePackRegistry.isPackId(normalizedPackId)) return false;
    const pack = ThemePackRegistry.get(normalizedPackId);
    if (!pack || !pack.hasAnyNavigation()) return false;
    if (pack.navBookshelfSelected || pack.navExploreSelected || pack.navMineSelected || pack.navListenSelected ||
      pack.navFootprintSelected || pack.navHubSelected) {
      return true;
    }
    if (['bookshelfSelected', 'exploreSelected', 'mineSelected', 'listenSelected', 'footprintSelected', 'hubSelected']
      .some((key: string): boolean => pack.navDark.has(key))) {
      return true;
    }
    const pluginSelected = (map: Map<string, string>): boolean =>
      Array.from(map.keys()).some((key: string): boolean => navigationSlotSelected(key));
    if (pluginSelected(pack.navPlugins) || pluginSelected(pack.navPluginsDark)) return true;
    // 包里没给的页签用基底主题的内置图标（见 navigationIcon），基底带选中态时这些页签也要跟着换。
    return !!pack.navFallbackIconPackId && !ThemePackRegistry.isPackId(pack.navFallbackIconPackId) &&
      ThemeAssetRegistry.navigationHasSelectedIcons(pack.navFallbackIconPackId);
  }

  /** 主题包带了深色模式单独的图标。 */
  static navigationHasDarkIcons(iconPackId: string): boolean {
    const normalizedPackId = ThemeAssetRegistry.normalizeIconPackId(iconPackId);
    if (!ThemePackRegistry.isPackId(normalizedPackId)) return false;
    const pack = ThemePackRegistry.get(normalizedPackId);
    return !!pack && pack.hasAnyNavigation() && (pack.navDark.size > 0 || pack.navPluginsDark.size > 0);
  }

  /** 主题包或内置图标包要求底栏只显示图标。 */
  static navigationHidesLabels(iconPackId: string): boolean {
    const normalizedPackId = ThemeAssetRegistry.normalizeIconPackId(iconPackId);
    if (normalizedPackId === ThemeAssetRegistry.ICON_PACK_CELESTIAL_VAULT ||
      normalizedPackId === ThemeAssetRegistry.ICON_PACK_MINIMAL) return true;
    if (!ThemePackRegistry.isPackId(normalizedPackId)) return false;
    const pack = ThemePackRegistry.get(normalizedPackId);
    return !!pack && pack.hasAnyNavigation() && pack.navHideLabels;
  }

  static normalizeTabId(tabId: string): string {
    const normalized = (tabId || '').trim().toLowerCase();
    if (normalized === ThemeAssetRegistry.TAB_EXPLORE || normalized === ThemeAssetRegistry.TAB_MINE ||
      normalized === ThemeAssetRegistry.TAB_LISTEN || normalized === ThemeAssetRegistry.TAB_FOOTPRINT ||
      normalized === ThemeAssetRegistry.TAB_HUB) {
      return normalized;
    }
    return ThemeAssetRegistry.TAB_BOOKSHELF;
  }

  private static celestialNavigationIcon(tabId: string, selected: boolean): Resource {
    switch (tabId) {
      case ThemeAssetRegistry.TAB_EXPLORE:
        return selected ? $r('app.media.ic_theme_celestial_vault_explore_selected') :
          $r('app.media.ic_theme_celestial_vault_explore');
      case ThemeAssetRegistry.TAB_LISTEN:
        return selected ? $r('app.media.ic_theme_celestial_vault_listen_selected') :
          $r('app.media.ic_theme_celestial_vault_listen');
      case ThemeAssetRegistry.TAB_FOOTPRINT:
        return selected ? $r('app.media.ic_theme_celestial_vault_footprint_selected') :
          $r('app.media.ic_theme_celestial_vault_footprint');
      case ThemeAssetRegistry.TAB_MINE:
        return selected ? $r('app.media.ic_theme_celestial_vault_mine_selected') :
          $r('app.media.ic_theme_celestial_vault_mine');
      case ThemeAssetRegistry.TAB_HUB:
        return $r('app.media.ic_tab_plugin');
      default:
        return selected ? $r('app.media.ic_theme_celestial_vault_bookshelf_selected') :
          $r('app.media.ic_theme_celestial_vault_bookshelf');
    }
  }

  private static obsidianNavigationIcon(tabId: string): Resource {
    switch (tabId) {
      case ThemeAssetRegistry.TAB_EXPLORE:
        return $r('app.media.ic_theme_obsidian_archive_explore');
      case ThemeAssetRegistry.TAB_LISTEN:
        return $r('app.media.ic_theme_obsidian_archive_listen');
      case ThemeAssetRegistry.TAB_FOOTPRINT:
        return $r('app.media.ic_theme_obsidian_archive_footprint');
      case ThemeAssetRegistry.TAB_MINE:
        return $r('app.media.ic_theme_obsidian_archive_mine');
      case ThemeAssetRegistry.TAB_HUB:
        return $r('app.media.ic_tab_plugin');
      default:
        return $r('app.media.ic_theme_obsidian_archive_bookshelf');
    }
  }

  private static classicNavigationIcon(tabId: string): Resource {
    switch (tabId) {
      case ThemeAssetRegistry.TAB_EXPLORE:
        return $r('app.media.ic_tab_explore');
      case ThemeAssetRegistry.TAB_LISTEN:
        return $r('app.media.ic_tab_listen');
      case ThemeAssetRegistry.TAB_FOOTPRINT:
        return $r('app.media.ic_tab_footprint');
      case ThemeAssetRegistry.TAB_MINE:
        return $r('app.media.ic_tab_mine');
      case ThemeAssetRegistry.TAB_HUB:
        return $r('app.media.ic_tab_plugin');
      default:
        return $r('app.media.ic_tab_bookshelf');
    }
  }
}
