import {
  BubbleFrameBreak,
  BubbleFrameRepeat,
  CommentImageBreak,
  CommentImageRepeat,
  COMMENT_IMAGE_NONE,
  DROP_CAP_RATIO_DEFAULT,
  NAVIGATION_ICON_KEYS,
  RADIUS_KEYS,
  SHELF_BACKDROP_KEYS,
  ThemeImageCrop,
  ThemePackageBook,
  ThemePackageBubble,
  ThemePackageBubbleSlice,
  ThemePackageChapterHead,
  ThemePackageCommentBubble,
  ThemePackageLimits,
  ThemePackageNavigation,
  ThemePackagePartColors,
  ThemePackagePartEmphasis,
  ThemePackagePartReader,
  ThemePackageParts,
  ThemePackageShelfBackdrop,
  ThemePackageStartup,
  ThemePackageTtsPanel,
  ThemePackageVariantParts,
  bookIsEmpty,
  chapterHeadIsEmpty,
  commentBubbleIsEmpty,
  navigationIsEmpty,
  normalizeBubbleFrameSlice,
  normalizeChapterHead,
  normalizeChapterHeadScale,
  normalizeCommentBubble,
  normalizeDropCapLines,
  normalizeDropCapRatio,
  normalizeDropCapStyle,
  normalizeOrnamentInset,
  normalizeOrnamentScale,
  normalizeShelfBackdropDisplay,
  titleEmphasisIsEmpty
} from './share/ThemePackageFormat';

const HEX6_RE: RegExp = /^#[0-9a-fA-F]{6}$/;
const HEX6_OR_8_RE: RegExp = /^#(?:[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/;
const VALID_IMAGE_FITS: string[] = ['cover', 'contain', 'fill', 'tile'];
const VALID_EMPHASIS_MODES: string[] = ['none', 'text', 'highlight', 'bubble'];
const VALID_BUILTIN_BUBBLES: string[] = ['qq-soft', 'qq-solid', 'capsule', 'paper', 'neon'];

export class PluginThemeReaderLayout {
  fontSize: number = 0;
  letterSpacing: number = -999;
  lineHeight: number = -999;
  paragraphSpacing: number = -999;
  marginLeft: number = -999;
  marginRight: number = -999;
  marginTop: number = -999;
  marginBottom: number = -999;
}

export class ParsedPluginThemeDoc {
  baseTheme: string = '';
  parts: ThemePackageParts = new ThemePackageParts();
  readerLayout: PluginThemeReaderLayout | null = null;
}

function isRecord(value: unknown): value is Record<string, Object> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function objField(record: Record<string, Object>, key: string): Record<string, Object> | null {
  const value = record[key];
  return isRecord(value) ? value : null;
}

function strField(record: Record<string, Object>, key: string): string {
  const value = record[key];
  return typeof value === 'string' ? value.trim() : '';
}

function numField(record: Record<string, Object>, key: string, fallback: number): number {
  const value = record[key];
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function normalizeColor(raw: string, allowAlpha: boolean): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  if (allowAlpha ? HEX6_OR_8_RE.test(trimmed) : HEX6_RE.test(trimmed)) {
    return trimmed.toUpperCase();
  }
  return '';
}

function clampString(value: string, maxLen: number): string {
  const clean = value.replace(/[\x00-\x1f\x7f]/g, '').trim();
  return clean.length > maxLen ? clean.slice(0, maxLen) : clean;
}

/**
 * 校验并规范化主题插件内的素材相对路径：禁止绝对路径、反斜杠、盘符、空字节与上级目录跳转。
 */
export function normalizePluginThemeAssetPath(raw: string): string {
  const trimmed = raw.trim().replace(/\\/g, '/');
  if (!trimmed) return '';
  if (trimmed.startsWith('/') || trimmed.includes(':') || trimmed.includes('\0')) {
    throw new Error(`非法的主题素材路径: ${raw}`);
  }
  const out: string[] = [];
  for (const seg of trimmed.split('/')) {
    if (!seg || seg === '.') continue;
    if (seg === '..') {
      throw new Error(`主题素材路径禁止包含上级目录跳转: ${raw}`);
    }
    out.push(seg);
  }
  if (out.length === 0) {
    throw new Error(`主题素材路径为空: ${raw}`);
  }
  return out.join('/');
}

function optAssetPath(record: Record<string, Object>, key: string): string {
  const raw = strField(record, key);
  return raw ? normalizePluginThemeAssetPath(raw) : '';
}

function parseSlice(raw: unknown): ThemePackageBubbleSlice | null {
  if (!isRecord(raw)) return null;
  const slice = new ThemePackageBubbleSlice();
  slice.left = numField(raw, 'left', 0);
  slice.right = numField(raw, 'right', 0);
  slice.top = numField(raw, 'top', 0);
  slice.bottom = numField(raw, 'bottom', 0);
  return normalizeBubbleFrameSlice(slice);
}

function parseCrop(raw: unknown): ThemeImageCrop | null {
  if (!isRecord(raw)) return null;
  const image = optAssetPath(raw, 'image');
  if (!image) return null;
  const imageWidth = numField(raw, 'imageWidth', 0);
  const imageHeight = numField(raw, 'imageHeight', 0);
  const x = numField(raw, 'x', -1);
  const y = numField(raw, 'y', -1);
  const width = numField(raw, 'width', 0);
  const height = numField(raw, 'height', 0);
  if (imageWidth <= 0 || imageHeight <= 0 || width <= 0 || height <= 0 || x < 0 || y < 0 ||
    x + width > imageWidth + 0.5 || y + height > imageHeight + 0.5) {
    throw new Error(`主题素材裁剪区域无效: ${image}`);
  }
  const crop = new ThemeImageCrop();
  crop.image = image;
  crop.x = x;
  crop.y = y;
  crop.width = width;
  crop.height = height;
  crop.imageWidth = imageWidth;
  crop.imageHeight = imageHeight;
  return crop;
}

function parseBubble(record: Record<string, Object>): ThemePackageBubble | null {
  const bubble = new ThemePackageBubble();
  bubble.cap = optAssetPath(record, 'cap');
  bubble.frame = optAssetPath(record, 'frame');
  if (!bubble.cap && !bubble.frame) return null;
  if (bubble.frame) {
    bubble.frameSlice = parseSlice(record['frameSlice']);
    bubble.frameRepeat = strField(record, 'frameRepeat') === BubbleFrameRepeat.ROUND ? BubbleFrameRepeat.ROUND : '';
    bubble.frameBreak = strField(record, 'frameBreak') === BubbleFrameBreak.CUT ? BubbleFrameBreak.CUT : '';
    bubble.frameTint = record['frameTint'] === true;
  }
  return bubble;
}

function parseCommentBubble(record: Record<string, Object>): ThemePackageCommentBubble | null {
  const raw = new ThemePackageCommentBubble();
  raw.shape = strField(record, 'shape');
  raw.radius = numField(record, 'radius', -1);
  raw.fill = normalizeColor(strField(record, 'fill'), true);
  raw.stroke = normalizeColor(strField(record, 'stroke'), true);
  raw.text = normalizeColor(strField(record, 'text'), true);
  raw.ornament = strField(record, 'ornament');
  raw.ornamentColor = normalizeColor(strField(record, 'ornamentColor'), true);
  const imgRaw = strField(record, 'image');
  if (imgRaw === COMMENT_IMAGE_NONE) {
    raw.image = COMMENT_IMAGE_NONE;
  } else if (imgRaw) {
    raw.image = normalizePluginThemeAssetPath(imgRaw);
    raw.imageSlice = parseSlice(record['imageSlice']);
    raw.imageText = parseSlice(record['imageText']);
    raw.imageRepeat = strField(record, 'imageRepeat') === CommentImageRepeat.ROUND ? CommentImageRepeat.ROUND : '';
    raw.imageBreak = strField(record, 'imageBreak') === CommentImageBreak.FULL ? CommentImageBreak.FULL : '';
    raw.imageTint = record['imageTint'] === true;
  }
  raw.ornamentImage = optAssetPath(record, 'ornamentImage');
  raw.ornamentCorner = strField(record, 'ornamentCorner');
  raw.ornamentSize = numField(record, 'ornamentSize', -1);
  const normalized = normalizeCommentBubble(raw);
  return commentBubbleIsEmpty(normalized) ? null : normalized;
}

function parseChapterHead(record: Record<string, Object>): ThemePackageChapterHead | null {
  const head = new ThemePackageChapterHead();
  head.image = optAssetPath(record, 'image');
  const placement = strField(record, 'placement');
  head.placement = placement === 'top' || placement === 'bottom' ? placement : '';
  head.scale = normalizeChapterHeadScale(numField(record, 'scale', 1));
  head.numberColor = normalizeColor(strField(record, 'numberColor'), true);
  head.dropCapImage = optAssetPath(record, 'dropCapImage');
  const rawLines = record['dropCapLines'];
  head.dropCapLines = normalizeDropCapLines(
    typeof rawLines === 'number' || typeof rawLines === 'string' ? rawLines : 0,
    !!head.dropCapImage
  );
  head.dropCapStyle = normalizeDropCapStyle(strField(record, 'dropCapStyle'));
  head.dropCapColor = normalizeColor(strField(record, 'dropCapColor'), true);
  head.dropCapRatio = normalizeDropCapRatio(numField(record, 'dropCapRatio', DROP_CAP_RATIO_DEFAULT));
  const normalized = normalizeChapterHead(head);
  return chapterHeadIsEmpty(normalized) ? null : normalized;
}

function parseVariant(record: Record<string, Object>): ThemePackageVariantParts {
  const variant = new ThemePackageVariantParts();
  const colors = objField(record, 'colors');
  if (colors) {
    const out = new ThemePackagePartColors();
    out.pageColor = normalizeColor(strField(colors, 'pageColor'), false);
    out.cardColor = normalizeColor(strField(colors, 'cardColor'), false);
    out.inputColor = normalizeColor(strField(colors, 'inputColor'), false);
    out.primaryTextColor = normalizeColor(strField(colors, 'primaryTextColor'), false);
    out.subTextColor = normalizeColor(strField(colors, 'subTextColor'), false);
    out.dividerColor = normalizeColor(strField(colors, 'dividerColor'), false);
    out.accentColor = normalizeColor(strField(colors, 'accentColor'), false);
    out.buttonColor = normalizeColor(strField(colors, 'buttonColor'), false);
    out.dangerColor = normalizeColor(strField(colors, 'dangerColor'), false);
    variant.colors = out;
  }
  const reader = objField(record, 'reader');
  if (reader) {
    const out = new ThemePackagePartReader();
    out.backgroundColor = normalizeColor(strField(reader, 'backgroundColor'), false);
    out.textColor = normalizeColor(strField(reader, 'textColor'), false);
    out.subTextColor = normalizeColor(strField(reader, 'subTextColor'), false);
    const tone = strField(reader, 'contentTone');
    out.contentTone = tone === 'light' || tone === 'dark' ? tone : '';
    const mode = strField(reader, 'backgroundMode');
    if (mode === 'ornaments' || mode === 'image' || mode === 'none') {
      out.backgroundMode = mode;
    }
    out.leading = optAssetPath(reader, 'leading');
    out.trailing = optAssetPath(reader, 'trailing');
    out.image = optAssetPath(reader, 'image');
    const fit = strField(reader, 'imageFit');
    out.imageFit = VALID_IMAGE_FITS.includes(fit) ? fit : 'cover';
    out.leadingScale = normalizeOrnamentScale(numField(reader, 'leadingScale', 1));
    out.trailingScale = normalizeOrnamentScale(numField(reader, 'trailingScale', 1));
    out.leadingInset = normalizeOrnamentInset(numField(reader, 'leadingInset', 1));
    out.trailingInset = normalizeOrnamentInset(numField(reader, 'trailingInset', 1));
    if (!out.backgroundMode) {
      if (out.image) out.backgroundMode = 'image';
      else if (out.leading || out.trailing) out.backgroundMode = 'ornaments';
    }
    variant.reader = out;
  }
  const emphasis = objField(record, 'emphasis');
  if (emphasis) {
    const out = new ThemePackagePartEmphasis();
    const mode = strField(emphasis, 'mode');
    out.mode = VALID_EMPHASIS_MODES.includes(mode) ? mode : '';
    const bubbleStyle = strField(emphasis, 'bubbleStyle');
    out.bubbleStyle = VALID_BUILTIN_BUBBLES.includes(bubbleStyle) ? bubbleStyle : '';
    out.color = normalizeColor(strField(emphasis, 'color'), true);
    out.textColor = normalizeColor(strField(emphasis, 'textColor'), true);
    variant.emphasis = out;
  }
  const comment = objField(record, 'commentBubble');
  if (comment) {
    variant.commentBubble = parseCommentBubble(comment);
  }
  const titleEmphasis = objField(record, 'titleEmphasis');
  if (titleEmphasis) {
    const out = new ThemePackagePartEmphasis();
    const mode = strField(titleEmphasis, 'mode');
    out.mode = VALID_EMPHASIS_MODES.includes(mode) ? mode : '';
    const bubbleStyle = strField(titleEmphasis, 'bubbleStyle');
    out.bubbleStyle = bubbleStyle === 'emphasis' || VALID_BUILTIN_BUBBLES.includes(bubbleStyle) ? bubbleStyle : '';
    out.color = normalizeColor(strField(titleEmphasis, 'color'), true);
    out.textColor = normalizeColor(strField(titleEmphasis, 'textColor'), true);
    if (!titleEmphasisIsEmpty(out)) variant.titleEmphasis = out;
  }
  const chapterHead = objField(record, 'chapterHead');
  if (chapterHead) {
    variant.chapterHead = parseChapterHead(chapterHead);
  }
  return variant;
}

function parseTtsPanel(record: Record<string, Object> | null): ThemePackageTtsPanel | null {
  if (!record) return null;
  const artwork = optAssetPath(record, 'artwork');
  if (!artwork) return null;
  const panel = new ThemePackageTtsPanel();
  panel.artwork = artwork;
  panel.skyColor = normalizeColor(strField(record, 'skyColor'), false) || '#F5EFE3';
  panel.surfaceColor = normalizeColor(strField(record, 'surfaceColor'), false) || '#F5F3EE';
  panel.glowColor = normalizeColor(strField(record, 'glowColor'), true) || '#1F2E5A88';
  return panel;
}

function parseStartup(record: Record<string, Object> | null): ThemePackageStartup | null {
  if (!record) return null;
  const image = optAssetPath(record, 'image');
  if (!image) return null;
  const startup = new ThemePackageStartup();
  startup.image = image;
  startup.title = clampString(strField(record, 'title'), ThemePackageLimits.MAX_STARTUP_TEXT_LENGTH);
  startup.subtitle = clampString(strField(record, 'subtitle'), ThemePackageLimits.MAX_STARTUP_TEXT_LENGTH);
  return startup;
}

function parseReaderLayout(record: Record<string, Object> | null): PluginThemeReaderLayout | null {
  if (!record) return null;
  const layout = new PluginThemeReaderLayout();
  let hasAny = false;
  const setClamp = (key: string, min: number, max: number, assign: (v: number) => void): void => {
    const val = record[key];
    if (typeof val === 'number' && Number.isFinite(val)) {
      assign(Math.round(Math.max(min, Math.min(max, val))));
      hasAny = true;
    }
  };
  setClamp('fontSize', 12, 42, (v) => { layout.fontSize = v; });
  setClamp('letterSpacing', -2, 12, (v) => { layout.letterSpacing = v; });
  setClamp('lineHeight', 0, 40, (v) => { layout.lineHeight = v; });
  setClamp('paragraphSpacing', 0, 40, (v) => { layout.paragraphSpacing = v; });
  setClamp('marginLeft', 4, 60, (v) => { layout.marginLeft = v; });
  setClamp('marginRight', 4, 60, (v) => { layout.marginRight = v; });
  setClamp('marginTop', 4, 60, (v) => { layout.marginTop = v; });
  setClamp('marginBottom', 4, 60, (v) => { layout.marginBottom = v; });
  return hasAny ? layout : null;
}

/**
 * 解析主题插件的 JSON 配置（支持直接写部件字段，也兼容包裹在顶层 `parts` 键里的格式）。
 */
export function parsePluginThemeDoc(rawJson: string): ParsedPluginThemeDoc {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch (e) {
    throw new Error(`主题配置 JSON 解析失败: ${e instanceof Error ? e.message : String(e)}`);
  }
  if (!isRecord(parsed)) {
    throw new Error('主题配置顶层必须是 JSON 对象');
  }
  const doc = new ParsedPluginThemeDoc();
  doc.baseTheme = strField(parsed, 'baseTheme');
  doc.readerLayout = parseReaderLayout(objField(parsed, 'readerLayout'));

  const partsSource = objField(parsed, 'parts') || parsed;
  const parts = new ThemePackageParts();

  const light = objField(partsSource, 'light');
  if (light) parts.light = parseVariant(light);
  const dark = objField(partsSource, 'dark');
  if (dark) parts.dark = parseVariant(dark);

  const ttsPanel = objField(partsSource, 'ttsPanel');
  if (ttsPanel) {
    parts.ttsPanelLight = parseTtsPanel(objField(ttsPanel, 'light'));
    parts.ttsPanelDark = parseTtsPanel(objField(ttsPanel, 'dark'));
  }

  const navigation = objField(partsSource, 'navigation');
  if (navigation) {
    const nav = new ThemePackageNavigation();
    const navRec = nav as Object as Record<string, string>;
    for (const key of NAVIGATION_ICON_KEYS) {
      navRec[key] = optAssetPath(navigation, key);
    }
    nav.labels = strField(navigation, 'labels') === 'hidden' ? 'hidden' : '';
    if (!navigationIsEmpty(nav)) {
      parts.navigation = nav;
      const navigationDark = objField(partsSource, 'navigationDark');
      if (navigationDark) {
        const darkNav = new ThemePackageNavigation();
        const darkRec = darkNav as Object as Record<string, string>;
        for (const key of NAVIGATION_ICON_KEYS) {
          darkRec[key] = optAssetPath(navigationDark, key);
        }
        if (!navigationIsEmpty(darkNav)) parts.navigationDark = darkNav;
      }
    }
  }

  const book = objField(partsSource, 'book');
  if (book) {
    const out = new ThemePackageBook();
    const parseCovers = (key: string): string[] => {
      const list = book[key];
      if (!Array.isArray(list)) return [];
      const res: string[] = [];
      for (const item of list.slice(0, ThemePackageLimits.MAX_COVERS)) {
        if (typeof item === 'string' && item.trim()) {
          res.push(normalizePluginThemeAssetPath(item));
        }
      }
      return res;
    };
    const parseCrops = (key: string): ThemeImageCrop[] => {
      const list = book[key];
      if (!Array.isArray(list)) return [];
      const res: ThemeImageCrop[] = [];
      for (const item of list.slice(0, ThemePackageLimits.MAX_COVERS)) {
        const crop = parseCrop(item);
        if (crop) res.push(crop);
      }
      return res;
    };
    out.covers = parseCovers('covers');
    out.coversDark = parseCovers('coversDark');
    out.shelfFrame = optAssetPath(book, 'shelfFrame');
    out.shelfFrameDark = optAssetPath(book, 'shelfFrameDark');
    out.shelfFolder = optAssetPath(book, 'shelfFolder');
    out.shelfFolderDark = optAssetPath(book, 'shelfFolderDark');
    out.coverCrops = parseCrops('coverCrops');
    out.coverCropsDark = parseCrops('coverCropsDark');
    out.shelfFolderCrop = parseCrop(book['shelfFolderCrop']);
    out.shelfFolderCropDark = parseCrop(book['shelfFolderCropDark']);
    out.noShelfFrame = book['noShelfFrame'] === true && !out.shelfFrame;
    out.noShelfFrameDark = book['noShelfFrameDark'] === true && !out.shelfFrameDark;
    out.noShelfFolder = book['noShelfFolder'] === true && !out.shelfFolder;
    out.noShelfFolderDark = book['noShelfFolderDark'] === true && !out.shelfFolderDark;
    if (!bookIsEmpty(out)) parts.book = out;
  }

  const startup = objField(partsSource, 'startup');
  if (startup) {
    parts.startupLight = parseStartup(objField(startup, 'light'));
    parts.startupDark = parseStartup(objField(startup, 'dark'));
  }

  const bubble = objField(partsSource, 'bubble');
  if (bubble) parts.bubble = parseBubble(bubble);
  const bubbleDark = objField(partsSource, 'bubbleDark');
  if (bubbleDark) parts.bubbleDark = parseBubble(bubbleDark);
  const titleBubble = objField(partsSource, 'titleBubble');
  if (titleBubble) parts.titleBubble = parseBubble(titleBubble);
  const titleBubbleDark = objField(partsSource, 'titleBubbleDark');
  if (titleBubbleDark) parts.titleBubbleDark = parseBubble(titleBubbleDark);

  const homeBackdrop = objField(partsSource, 'homeBackdrop');
  if (homeBackdrop) {
    parts.homeBackdropLight = optAssetPath(homeBackdrop, 'light');
    parts.homeBackdropDark = optAssetPath(homeBackdrop, 'dark');
    parts.homeBackdropLightCrop = parseCrop(homeBackdrop['lightCrop']);
    parts.homeBackdropDarkCrop = parseCrop(homeBackdrop['darkCrop']);
  }

  const shelfBackdrop = objField(partsSource, 'shelfBackdrop');
  if (shelfBackdrop) {
    for (const layoutKey of SHELF_BACKDROP_KEYS) {
      const entry = objField(shelfBackdrop, layoutKey);
      if (!entry) continue;
      const item = new ThemePackageShelfBackdrop();
      item.layout = layoutKey;
      item.light = optAssetPath(entry, 'light');
      item.dark = optAssetPath(entry, 'dark');
      item.lightCrop = parseCrop(entry['lightCrop']);
      item.darkCrop = parseCrop(entry['darkCrop']);
      if (item.light || item.dark) parts.shelfBackdrops.push(item);
    }
  }

  const shelfBackdropDisplay = objField(partsSource, 'shelfBackdropDisplay');
  if (shelfBackdropDisplay) {
    parts.shelfBackdropDisplay = normalizeShelfBackdropDisplay(shelfBackdropDisplay);
  }

  parts.logo = optAssetPath(partsSource, 'logo');
  parts.preview = optAssetPath(partsSource, 'preview');

  const radius = objField(partsSource, 'radius');
  if (radius) {
    const out: Record<string, number> = {};
    let hasRadius = false;
    for (const key of RADIUS_KEYS) {
      const val = radius[key];
      if (typeof val === 'number' && Number.isFinite(val)) {
        out[key] = Math.round(Math.max(0, Math.min(48, val)));
        hasRadius = true;
      }
    }
    if (hasRadius) parts.radius = out;
  }

  const typography = objField(partsSource, 'typography');
  if (typography) {
    parts.appFont = optAssetPath(typography, 'appFont');
    parts.appFontFamily = clampString(strField(typography, 'appFontFamily'), 120);
  }

  doc.parts = parts;
  return doc;
}

/** 收集主题配置里引用的全部包内素材相对路径（去重）。 */
export function collectPluginThemeAssetPaths(parts: ThemePackageParts): string[] {
  const seen: Set<string> = new Set();
  const add = (p: string): void => {
    if (p && p !== COMMENT_IMAGE_NONE) seen.add(p);
  };
  for (const variant of [parts.light, parts.dark]) {
    if (!variant) continue;
    add(variant.reader.leading);
    add(variant.reader.trailing);
    add(variant.reader.image);
    if (variant.commentBubble) {
      add(variant.commentBubble.image);
      add(variant.commentBubble.ornamentImage);
    }
    if (variant.chapterHead) {
      add(variant.chapterHead.image);
      add(variant.chapterHead.dropCapImage);
    }
  }
  if (parts.ttsPanelLight) add(parts.ttsPanelLight.artwork);
  if (parts.ttsPanelDark) add(parts.ttsPanelDark.artwork);
  for (const nav of [parts.navigation, parts.navigationDark]) {
    if (!nav) continue;
    const rec = nav as Object as Record<string, string>;
    for (const key of NAVIGATION_ICON_KEYS) add(rec[key] || '');
  }
  if (parts.book) {
    for (const c of parts.book.covers) add(c);
    for (const c of parts.book.coversDark) add(c);
    add(parts.book.shelfFrame);
    add(parts.book.shelfFrameDark);
    add(parts.book.shelfFolder);
    add(parts.book.shelfFolderDark);
  }
  if (parts.startupLight) add(parts.startupLight.image);
  if (parts.startupDark) add(parts.startupDark.image);
  for (const b of [parts.bubble, parts.bubbleDark, parts.titleBubble, parts.titleBubbleDark]) {
    if (!b) continue;
    add(b.cap);
    add(b.frame);
  }
  add(parts.homeBackdropLight);
  add(parts.homeBackdropDark);
  for (const sb of parts.shelfBackdrops) {
    add(sb.light);
    add(sb.dark);
  }
  add(parts.logo);
  add(parts.preview);
  add(parts.appFont);
  return Array.from(seen);
}
