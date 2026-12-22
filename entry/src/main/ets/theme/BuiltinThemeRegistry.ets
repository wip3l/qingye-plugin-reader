import {
  ThemeBubbleStyles,
  ThemeColorTokens,
  ThemeGlassTokens,
  ThemeIds,
  ThemePack,
  ThemeRadiusTokens,
  ThemeReaderLayoutTokens,
  ThemeReaderTokens,
  ThemeRegexEmphasisModes,
  ThemeRegexEmphasisTokens,
  ThemeVariant
} from './ThemeModels';
import { ThemePackRegistry } from './ThemePackRegistry';
import { normalizeChapterHead, normalizeCommentBubble, ThemePackageChapterHead } from './share/ThemePackageFormat';

export class BuiltinThemeRegistry {
  static readonly DEFAULT_THEME_ID: string = ThemeIds.PLAIN_DEFAULT;
  static readonly THEMES: ThemePack[] = BuiltinThemeRegistry.createThemes();

  /** 主题列表里看到的内置主题；plain-base 只给旧方案打底，不列出来。 */
  static all(): ThemePack[] {
    const result: ThemePack[] = [];
    for (const theme of BuiltinThemeRegistry.THEMES) {
      if (theme.id === ThemeIds.PLAIN_BASE) continue;
      result.push(BuiltinThemeRegistry.cloneTheme(theme));
    }
    return result;
  }

  static findById(themeId: string): ThemePack {
    const normalized = (themeId || '').trim();
    if (normalized === ThemeIds.CUSTOM) {
      return BuiltinThemeRegistry.customTheme();
    }
    if (ThemePackRegistry.isPackId(normalized)) {
      // 已安装的主题包按主题使用；包被删掉或还没同步到这台设备时按默认主题显示，ID 不改写。
      const installed = ThemePackRegistry.get(normalized);
      if (installed) return BuiltinThemeRegistry.cloneTheme(installed.pack);
    }
    for (const theme of BuiltinThemeRegistry.THEMES) {
      if (theme.id === normalized) {
        return BuiltinThemeRegistry.cloneTheme(theme);
      }
    }
    for (const theme of BuiltinThemeRegistry.THEMES) {
      if (theme.id === BuiltinThemeRegistry.DEFAULT_THEME_ID) {
        return BuiltinThemeRegistry.cloneTheme(theme);
      }
    }
    return BuiltinThemeRegistry.cloneTheme(BuiltinThemeRegistry.THEMES[0]);
  }

  static normalizeId(themeId: string): string {
    const normalized = (themeId || '').trim();
    if (normalized === ThemeIds.CUSTOM) {
      return ThemeIds.CUSTOM;
    }
    if (ThemePackRegistry.isPackId(normalized)) {
      return normalized;
    }
    for (const theme of BuiltinThemeRegistry.THEMES) {
      if (theme.id === normalized) {
        return normalized;
      }
    }
    return BuiltinThemeRegistry.DEFAULT_THEME_ID;
  }

  static has(themeId: string): boolean {
    const normalized = (themeId || '').trim();
    if (normalized === ThemeIds.CUSTOM) {
      return true;
    }
    if (ThemePackRegistry.isPackId(normalized)) {
      return ThemePackRegistry.has(normalized);
    }
    for (const theme of BuiltinThemeRegistry.THEMES) {
      if (theme.id === normalized) {
        return true;
      }
    }
    return false;
  }

  static isFree(themeId: string): boolean {
    const normalized = (themeId || '').trim();
    return normalized === ThemeIds.PLAIN_DEFAULT || normalized === BuiltinThemeRegistry.DEFAULT_THEME_ID ||
      normalized === ThemeIds.MINIMAL || normalized === ThemeIds.PLAIN_BASE;
  }

  /** 主题包 ID（pack:<packageId>）原样保留：缺包时由 findById 回退，不把方案里的来源改写掉。 */
  static normalizeBuiltinId(themeId: string): string {
    const normalized = (themeId || '').trim();
    if (ThemePackRegistry.isPackId(normalized)) {
      return normalized;
    }
    for (const theme of BuiltinThemeRegistry.THEMES) {
      if (theme.id === normalized) {
        return normalized;
      }
    }
    return BuiltinThemeRegistry.DEFAULT_THEME_ID;
  }

  static customTheme(baseThemeId: string = ''): ThemePack {
    const theme = BuiltinThemeRegistry.findById(BuiltinThemeRegistry.normalizeBuiltinId(baseThemeId));
    theme.id = ThemeIds.CUSTOM;
    theme.name = '自定义主题';
    theme.description = '按浅色与深色模式自由组合已拥有主题';
    return theme;
  }

  /** Registers a compiled-in theme pack. Reusing an id replaces the previous pack. */
  static register(theme: ThemePack): boolean {
    const themeId = (theme.id || '').trim();
    if (!themeId || !theme.light || !theme.dark) {
      return false;
    }
    theme.id = themeId;
    for (let index = 0; index < BuiltinThemeRegistry.THEMES.length; index++) {
      if (BuiltinThemeRegistry.THEMES[index].id === themeId) {
        BuiltinThemeRegistry.THEMES[index] = BuiltinThemeRegistry.cloneTheme(theme);
        return true;
      }
    }
    BuiltinThemeRegistry.THEMES.push(BuiltinThemeRegistry.cloneTheme(theme));
    return true;
  }

  static registerAll(themes: ThemePack[]): number {
    let registered = 0;
    for (const theme of themes) {
      if (BuiltinThemeRegistry.register(theme)) {
        registered++;
      }
    }
    return registered;
  }

  private static createThemes(): ThemePack[] {
    const themes: ThemePack[] = [];
    themes.push(BuiltinThemeRegistry.plainDefault());
    themes.push(BuiltinThemeRegistry.minimal());
    themes.push(BuiltinThemeRegistry.plainBase());
    themes.push(BuiltinThemeRegistry.obsidianArchive());
    themes.push(BuiltinThemeRegistry.celestialVault());
    return themes;
  }

  /**
   * 默认主题“素笺”：暖白纸底、墨蓝强调，首页顶部一幅淡彩线描，章首一枝细枝。启动仍走系统启动页
   * （EntryAbility 对默认主题直接进首页，冷启动最快），所以没有启动封面。它也是所有令牌的回退来源。
   */
  private static plainDefault(): ThemePack {
    const theme = BuiltinThemeRegistry.theme(
      ThemeIds.PLAIN_DEFAULT,
      '素笺',
      '默认主题。暖白纸页，墨蓝淡彩，远山一枝，安静得像一页信笺',
      'sans-serif',
      'classic'
    );
    theme.light = BuiltinThemeRegistry.variant(
      BuiltinThemeRegistry.colors('#F5F3EE', '#FFFFFF', '#ECE8E0', '#1E2227', '#6A6E75', '#E3DED4',
        '#2E5A88', '#2E5A88', '#C0433C'),
      BuiltinThemeRegistry.reader('#F6F3EC', '', '#2B2A28', '#8A867E', 'light'),
      BuiltinThemeRegistry.regex(ThemeBubbleStyles.CAPSULE, '#DCE5EF', '#1F3F63')
    );
    theme.dark = BuiltinThemeRegistry.variant(
      BuiltinThemeRegistry.colors('#121316', '#1B1D21', '#25282D', '#ECEAE5', '#A3A19C', '#2E3036',
        '#8DB0D9', '#4A73A3', '#E57A72'),
      BuiltinThemeRegistry.reader('#17181A', '', '#DCD9D2', '#8E8B85', 'dark'),
      BuiltinThemeRegistry.regex(ThemeBubbleStyles.CAPSULE, '#2A3644', '#E6EEF8')
    );
    // 章首：标题下一道细墨线、中间一枚小菱形（960×100 透明 WebP，线宽为图高 1/10），0.5 倍时线宽约合 1vp。
    theme.light.regexEmphasis.chapterHead =
      BuiltinThemeRegistry.imageChapterHead('plain_default_light', 0.5, '#2E5A88', 'bottom');
    theme.dark.regexEmphasis.chapterHead =
      BuiltinThemeRegistry.imageChapterHead('plain_default_dark', 0.5, '#8DB0D9', 'bottom');
    theme.radius = BuiltinThemeRegistry.radius(6, 12, 20, 16, 22, 7);
    theme.readerLayout = BuiltinThemeRegistry.readerLayout(20, 14, 4, 22, 22, 22, 22);
    theme.glass = BuiltinThemeRegistry.glass(20, 16, 90, 80, 50, 22, 16, 4);
    return theme;
  }

  /**
   * 素笺之前的默认主题，原样保留（ThemeIds.PLAIN_BASE）：灰白底、石板蓝强调，没有封面、文件夹、书架边框、
   * 首页背景和章首饰图。改版前做的方案、主题包靠它补齐没设置的部件，所以这里的数值不要再改。
   * 启动页沿用默认主题的系统启动页。
   */
  private static plainBase(): ThemePack {
    const theme = BuiltinThemeRegistry.theme(
      ThemeIds.PLAIN_BASE,
      '原默认主题',
      '素笺之前的默认外观：无纹理、低装饰，旧方案没设置的部分按它显示',
      'sans-serif',
      'classic'
    );
    theme.light = BuiltinThemeRegistry.variant(
      BuiltinThemeRegistry.colors('#F7F7F7', '#FFFFFF', '#F0F0F0', '#202124', '#73777F', '#E2E2E2',
        '#4A5F7E', '#435673', '#C93F3F'),
      BuiltinThemeRegistry.reader('#FAFAFA', '', '#262626', '#777777', 'light'),
      BuiltinThemeRegistry.regex(ThemeBubbleStyles.CAPSULE, '#E7E9EC', '#34383D')
    );
    theme.dark = BuiltinThemeRegistry.variant(
      BuiltinThemeRegistry.colors('#111111', '#1B1B1B', '#262626', '#F0F0F0', '#A0A0A0', '#343434',
        '#9DB1CF', '#62748F', '#E86A6A'),
      BuiltinThemeRegistry.reader('#161616', '', '#E1E1E1', '#9A9A9A', 'dark'),
      BuiltinThemeRegistry.regex(ThemeBubbleStyles.CAPSULE, '#34383D', '#E4E7EB')
    );
    theme.book.coverAssetId = '';
    theme.book.shelfFrameAssetId = '';
    theme.book.shelfFolderAssetId = '';
    theme.startup.styleId = ThemeIds.PLAIN_DEFAULT;
    theme.radius = BuiltinThemeRegistry.radius(6, 12, 20, 12, 24, 8);
    theme.readerLayout = BuiltinThemeRegistry.readerLayout(20, 12, 0, 18, 18, 18, 18);
    return theme;
  }

  /**
   * 简约：界面只有黑白灰，颜色留给书封，红色只用于提醒。卡片和页面同色，没有首页背景、书架边框、文件夹插画、
   * 章首饰图和听书插画，底栏只显示图标；启动和默认主题一样走系统启动页。免费。
   * 深色的强调色接近白，画在它上面的文字要用 ThemeRuntime.onFillColor()；开关和勾选框的滑块、对勾固定是白的，
   * 所以按钮色只能取中灰。
   */
  private static minimal(): ThemePack {
    const theme = BuiltinThemeRegistry.theme(
      ThemeIds.MINIMAL,
      '简约',
      '只有黑、白与灰，把颜色留给书封，把页面留给文字',
      'sans-serif',
      'minimal'
    );
    theme.light = BuiltinThemeRegistry.variant(
      BuiltinThemeRegistry.colors('#FFFFFF', '#FFFFFF', '#F4F4F4', '#111111', '#737373', '#E6E6E6',
        '#111111', '#111111', '#D2362E'),
      BuiltinThemeRegistry.reader('#FFFFFF', '', '#1A1A1A', '#767676', 'light'),
      BuiltinThemeRegistry.regex(ThemeBubbleStyles.CAPSULE, '#EFEFEF', '#1A1A1A')
    );
    theme.dark = BuiltinThemeRegistry.variant(
      BuiltinThemeRegistry.colors('#0A0A0A', '#131313', '#202020', '#EDEDED', '#949494', '#2A2A2A',
        '#EDEDED', '#6B6B6B', '#E5675F'),
      BuiltinThemeRegistry.reader('#0A0A0A', '', '#C6C6C6', '#808080', 'dark'),
      BuiltinThemeRegistry.regex(ThemeBubbleStyles.CAPSULE, '#262626', '#EDEDED')
    );
    // 对话只铺一层浅灰底，不画气泡。
    theme.light.regexEmphasis.emphasisMode = ThemeRegexEmphasisModes.HIGHLIGHT;
    theme.dark.regexEmphasis.emphasisMode = ThemeRegexEmphasisModes.HIGHLIGHT;
    theme.book.shelfFrameAssetId = '';
    theme.book.shelfFolderAssetId = '';
    theme.startup.styleId = ThemeIds.PLAIN_DEFAULT;
    theme.radius = BuiltinThemeRegistry.radius(8, 12, 16, 12, 22, 4);
    theme.readerLayout = BuiltinThemeRegistry.readerLayout(20, 16, 0, 28, 28, 22, 22);
    // 卡片没有描边和投影，浮在书封上的部件靠底色分开。
    theme.glass = BuiltinThemeRegistry.glass(20, 16, 94, 90, 0, 10, 0, 0);
    theme.glass.shadowEnabled = false;
    return theme;
  }

  private static obsidianArchive(): ThemePack {
    const theme = BuiltinThemeRegistry.theme(
      ThemeIds.OBSIDIAN_ARCHIVE, '曜金藏书',
      '曜黑藏书，香槟描金。献给把阅读珍藏一生的你。', 'serif', 'obsidian-archive');
    theme.light = BuiltinThemeRegistry.variant(
      BuiltinThemeRegistry.colors('#F3EFE7', '#FFFCF6', '#EAE3D7', '#242320', '#71685B', '#DCD2C0',
        '#795A2F', '#75562D', '#A6423C'),
      BuiltinThemeRegistry.reader('#F5EFE3', 'obsidian-archive-light', '#302C26', '#746B5D', 'light'),
      BuiltinThemeRegistry.regex(ThemeBubbleStyles.GILDED_ORBIT, '#292620', '#F2DEAE'));
    theme.dark = BuiltinThemeRegistry.variant(
      BuiltinThemeRegistry.colors('#121418', '#1D2025', '#272A30', '#EFE7D9', '#B4AA99', '#3A3731',
        '#D6B878', '#80613C', '#E79086'),
      BuiltinThemeRegistry.reader('#1C1C1B', 'obsidian-archive-dark', '#DED6C8', '#AEA492', 'dark'),
      BuiltinThemeRegistry.regex(ThemeBubbleStyles.GILDED_ORBIT, '#463B2A', '#F4E3BF'));
    // 章首装饰：装饰艺术风的书签挂饰（浅色曜黑漆面、深色象牙漆面）和同款藏书印牌。
    theme.light.regexEmphasis.chapterHead = BuiltinThemeRegistry.chapterHead('obsidian_archive_light', 1.6,
      '#A07C3A', '#E2C98F', 0.56);
    theme.dark.regexEmphasis.chapterHead = BuiltinThemeRegistry.chapterHead('obsidian_archive_dark', 1.6,
      '#C9AE74', '#2A2622', 0.56);
    theme.radius = BuiltinThemeRegistry.radius(6, 12, 20, 14, 18, 7);
    theme.readerLayout = BuiltinThemeRegistry.readerLayout(21, 14, 8, 25, 25, 26, 26);
    theme.glass = BuiltinThemeRegistry.glass(20, 16, 92, 86, 48, 24, 14, 3);
    return theme;
  }

  /** 终身超级会员的第二套专属主题：午夜蓝漆面、香槟金浑天仪与星轨，底栏是带选中态的位图图标、不显示文字。 */
  private static celestialVault(): ThemePack {
    const theme = BuiltinThemeRegistry.theme(
      ThemeIds.CELESTIAL_VAULT, '星穹御藏',
      '午夜蓝穹顶下，香槟金星轨绕着书架缓缓转动。以星为签，此生所读皆珍藏。', 'serif', 'celestial-vault');
    theme.light = BuiltinThemeRegistry.variant(
      BuiltinThemeRegistry.colors('#F5F0E5', '#FFFCF5', '#EAE2D0', '#1B2340', '#6E6A60', '#DDD3BF',
        '#8E6E33', '#1E2A4F', '#A6423C'),
      BuiltinThemeRegistry.reader('#F6F1E6', 'celestial-vault-light', '#22283A', '#6F6B62', 'light'),
      BuiltinThemeRegistry.regex(ThemeBubbleStyles.CELESTIAL_ORBIT, '#1E2A4F', '#F1E3BF'));
    theme.dark = BuiltinThemeRegistry.variant(
      BuiltinThemeRegistry.colors('#0E1428', '#161E38', '#212A48', '#EFE6D2', '#A7A190', '#2A3352',
        '#D8BB7A', '#8A6D38', '#E79086'),
      BuiltinThemeRegistry.reader('#10162A', 'celestial-vault-dark', '#DCD6C8', '#A39D8D', 'dark'),
      BuiltinThemeRegistry.regex(ThemeBubbleStyles.CELESTIAL_ORBIT, '#2C3866', '#F4E3BF'));
    // 章首装饰：浑天仪星杖（浅色午夜蓝珐琅、深色象牙珐琅）和同款星象徽章。
    theme.light.regexEmphasis.chapterHead = BuiltinThemeRegistry.chapterHead('celestial_vault_light', 1.6,
      '#A07C3A', '#EAD9A8', 0.54);
    theme.dark.regexEmphasis.chapterHead = BuiltinThemeRegistry.chapterHead('celestial_vault_dark', 1.6,
      '#C9B27A', '#1F2A4A', 0.54);
    theme.radius = BuiltinThemeRegistry.radius(6, 12, 20, 14, 22, 9);
    theme.readerLayout = BuiltinThemeRegistry.readerLayout(21, 14, 8, 25, 25, 26, 26);
    theme.glass = BuiltinThemeRegistry.glass(20, 16, 92, 86, 48, 24, 14, 3);
    return theme;
  }

  private static theme(id: string, name: string, description: string, fontFamily: string,
    iconPackId: string): ThemePack {
    const theme = new ThemePack();
    theme.schemaVersion = 3;
    theme.id = id;
    theme.name = name;
    theme.description = description;
    theme.typography.appFontFamily = fontFamily;
    theme.navigation.iconPackId = iconPackId;
    theme.book.coverAssetId = id;
    theme.book.shelfFrameAssetId = id;
    theme.book.shelfFolderAssetId = id;
    theme.startup.styleId = id;
    return theme;
  }

  private static readerLayout(fontSize: number, lineHeight: number, paragraphSpacing: number,
    marginLeft: number, marginRight: number, marginTop: number, marginBottom: number,
    letterSpacing: number = 0): ThemeReaderLayoutTokens {
    const layout = new ThemeReaderLayoutTokens();
    layout.fontSize = fontSize;
    layout.letterSpacing = letterSpacing;
    layout.lineHeight = lineHeight;
    layout.paragraphSpacing = paragraphSpacing;
    layout.marginLeft = marginLeft;
    layout.marginRight = marginRight;
    layout.marginTop = marginTop;
    layout.marginBottom = marginBottom;
    return layout;
  }

  private static colors(pageColor: string, cardColor: string, inputColor: string, primaryTextColor: string,
    subTextColor: string, dividerColor: string, accentColor: string, buttonColor: string,
    dangerColor: string): ThemeColorTokens {
    const colors = new ThemeColorTokens();
    colors.pageColor = pageColor;
    colors.cardColor = cardColor;
    colors.inputColor = inputColor;
    colors.primaryTextColor = primaryTextColor;
    colors.subTextColor = subTextColor;
    colors.dividerColor = dividerColor;
    colors.accentColor = accentColor;
    colors.buttonColor = buttonColor;
    colors.dangerColor = dangerColor;
    return colors;
  }

  private static reader(backgroundColor: string, backgroundAssetId: string, textColor: string,
    subTextColor: string, contentTone: string): ThemeReaderTokens {
    const reader = new ThemeReaderTokens();
    reader.backgroundColor = backgroundColor;
    reader.backgroundAssetId = backgroundAssetId;
    reader.backgroundImageFit = 'cover';
    reader.textColor = textColor;
    reader.subTextColor = subTextColor;
    reader.contentTone = contentTone;
    return reader;
  }

  private static regex(bubbleStyle: string, emphasisColor: string,
    emphasisTextColor: string): ThemeRegexEmphasisTokens {
    const regex = new ThemeRegexEmphasisTokens();
    regex.emphasisMode = ThemeRegexEmphasisModes.BUBBLE;
    regex.bubbleStyle = bubbleStyle;
    regex.emphasisColor = emphasisColor;
    regex.emphasisTextColor = emphasisTextColor;
    return regex;
  }

  private static variant(colors: ThemeColorTokens, reader: ThemeReaderTokens,
    regexEmphasis: ThemeRegexEmphasisTokens): ThemeVariant {
    const variant = new ThemeVariant();
    variant.colors = colors;
    variant.reader = reader;
    variant.regexEmphasis = regexEmphasis;
    return variant;
  }

  private static radius(small: number, medium: number, large: number, card: number, button: number,
    bubble: number): ThemeRadiusTokens {
    const radius = new ThemeRadiusTokens();
    radius.small = small;
    radius.medium = medium;
    radius.large = large;
    radius.card = card;
    radius.button = button;
    radius.bubble = bubble;
    return radius;
  }

  private static glass(blur: number, cornerRadius: number, lightTintOpacity: number,
    darkTintOpacity: number, lightBorderOpacity: number, darkBorderOpacity: number,
    shadowRadius: number, shadowOffsetY: number): ThemeGlassTokens {
    const glass = new ThemeGlassTokens();
    glass.panel.blurRadius = blur;
    glass.popover.blurRadius = Math.max(0, blur - 4);
    glass.button.blurRadius = Math.max(0, blur - 8);
    glass.overlay.blurRadius = Math.min(40, blur + 4);
    glass.menu.blurRadius = Math.max(0, blur - 10);
    glass.panel.cornerRadius = cornerRadius;
    glass.popover.cornerRadius = Math.max(0, cornerRadius - 2);
    glass.button.cornerRadius = Math.min(32, cornerRadius + 6);
    glass.overlay.cornerRadius = Math.min(32, cornerRadius + 4);
    glass.menu.cornerRadius = Math.max(0, cornerRadius - 4);
    glass.lightTintOpacity = lightTintOpacity;
    glass.darkTintOpacity = darkTintOpacity;
    glass.lightBorderOpacity = lightBorderOpacity;
    glass.darkBorderOpacity = darkBorderOpacity;
    glass.shadowRadius = shadowRadius;
    glass.shadowOffsetY = shadowOffsetY;
    return glass;
  }

  static cloneTheme(source: ThemePack): ThemePack {
    const theme = new ThemePack();
    theme.schemaVersion = source.schemaVersion;
    theme.id = source.id;
    theme.name = source.name;
    theme.description = source.description;
    theme.light = BuiltinThemeRegistry.cloneVariant(source.light);
    theme.dark = BuiltinThemeRegistry.cloneVariant(source.dark);
    theme.typography.appFontFamily = source.typography.appFontFamily;
    theme.readerLayout = BuiltinThemeRegistry.readerLayout(source.readerLayout.fontSize,
      source.readerLayout.lineHeight, source.readerLayout.paragraphSpacing, source.readerLayout.marginLeft,
      source.readerLayout.marginRight, source.readerLayout.marginTop, source.readerLayout.marginBottom,
      source.readerLayout.letterSpacing);
    theme.book.coverAssetId = source.book.coverAssetId;
    theme.book.shelfFrameAssetId = source.book.shelfFrameAssetId;
    theme.book.shelfFolderAssetId = source.book.shelfFolderAssetId;
    theme.navigation.iconPackId = source.navigation.iconPackId;
    theme.startup.styleId = source.startup.styleId;
    theme.radius = BuiltinThemeRegistry.radius(source.radius.small, source.radius.medium, source.radius.large,
      source.radius.card, source.radius.button, source.radius.bubble);
    theme.glass = BuiltinThemeRegistry.cloneGlass(source.glass || new ThemeGlassTokens());
    return theme;
  }

  /**
   * 内置主题的章首装饰：标题饰图 theme_chapter_head_<key>、首字印章 theme_drop_cap_<key>（都在 media 里，
   * 写成 media:<资源名>，见 ThemeAssetRegistry.chapterArtwork），饰图在标题左侧，首字占两行。
   */
  private static chapterHead(key: string, scale: number, numberColor: string, dropCapColor: string,
    dropCapRatio: number): ThemePackageChapterHead {
    const head = new ThemePackageChapterHead();
    head.image = `media:theme_chapter_head_${key}`;
    head.scale = scale;
    head.numberColor = numberColor;
    head.dropCapLines = 2;
    head.dropCapImage = `media:theme_drop_cap_${key}`;
    head.dropCapColor = dropCapColor;
    head.dropCapRatio = dropCapRatio;
    return head;
  }

  /**
   * 只有标题饰图、不带首字装饰的章首（饰图 theme_chapter_head_<key>，写成 media:<资源名>）。
   * placement 同主题包格式：''=标题左侧、'top'、'bottom'。
   */
  private static imageChapterHead(key: string, scale: number, numberColor: string,
    placement: string = ''): ThemePackageChapterHead {
    const head = new ThemePackageChapterHead();
    head.image = `media:theme_chapter_head_${key}`;
    head.placement = placement;
    head.scale = scale;
    head.numberColor = numberColor;
    return head;
  }

  private static cloneGlass(source: ThemeGlassTokens): ThemeGlassTokens {
    const glass = new ThemeGlassTokens();
    glass.enabled = source.enabled;
    glass.panel.blurRadius = source.panel.blurRadius;
    glass.panel.cornerRadius = source.panel.cornerRadius;
    glass.popover.blurRadius = source.popover.blurRadius;
    glass.popover.cornerRadius = source.popover.cornerRadius;
    glass.button.blurRadius = source.button.blurRadius;
    glass.button.cornerRadius = source.button.cornerRadius;
    glass.overlay.blurRadius = source.overlay.blurRadius;
    glass.overlay.cornerRadius = source.overlay.cornerRadius;
    glass.menu.blurRadius = source.menu.blurRadius;
    glass.menu.cornerRadius = source.menu.cornerRadius;
    glass.lightTintOpacity = source.lightTintOpacity;
    glass.darkTintOpacity = source.darkTintOpacity;
    glass.lightBorderOpacity = source.lightBorderOpacity;
    glass.darkBorderOpacity = source.darkBorderOpacity;
    glass.borderWidth = source.borderWidth;
    glass.shadowEnabled = source.shadowEnabled;
    glass.lightShadowOpacity = source.lightShadowOpacity;
    glass.darkShadowOpacity = source.darkShadowOpacity;
    glass.shadowRadius = source.shadowRadius;
    glass.shadowOffsetX = source.shadowOffsetX;
    glass.shadowOffsetY = source.shadowOffsetY;
    glass.adaptiveColor = source.adaptiveColor;
    glass.materialScale = source.materialScale;
    return glass;
  }

  private static cloneVariant(source: ThemeVariant): ThemeVariant {
    const variant = BuiltinThemeRegistry.variant(
      BuiltinThemeRegistry.colors(source.colors.pageColor, source.colors.cardColor, source.colors.inputColor,
        source.colors.primaryTextColor, source.colors.subTextColor, source.colors.dividerColor,
        source.colors.accentColor, source.colors.buttonColor, source.colors.dangerColor),
      BuiltinThemeRegistry.reader(source.reader.backgroundColor, source.reader.backgroundAssetId,
        source.reader.textColor, source.reader.subTextColor, source.reader.contentTone),
      BuiltinThemeRegistry.regex(source.regexEmphasis.bubbleStyle, source.regexEmphasis.emphasisColor,
        source.regexEmphasis.emphasisTextColor)
    );
    variant.reader.backgroundImageFit = source.reader.backgroundImageFit || 'cover';
    variant.regexEmphasis.emphasisMode = source.regexEmphasis.emphasisMode || ThemeRegexEmphasisModes.BUBBLE;
    variant.regexEmphasis.commentBubble = normalizeCommentBubble(source.regexEmphasis.commentBubble);
    // 本机旧数据和旧格式的主题没有标题强调。
    const title = source.regexEmphasis.title;
    if (title) {
      variant.regexEmphasis.title.mode = title.mode || '';
      variant.regexEmphasis.title.bubbleStyle = title.bubbleStyle || '';
      variant.regexEmphasis.title.color = title.color || '';
      variant.regexEmphasis.title.textColor = title.textColor || '';
    }
    variant.regexEmphasis.chapterHead = normalizeChapterHead(source.regexEmphasis.chapterHead);
    return variant;
  }
}
