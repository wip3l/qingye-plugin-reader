import preferences from '@ohos.data.preferences';
import { Context } from '@kit.AbilityKit';
import { Book } from '@legado/sourceengine';
import {
  InstalledPluginRecord,
  PluginRegistry,
  PluginStyleRule,
  PluginStyleRuleState,
  PluginStyleState
} from '@legado/pluginengine';
import { ReaderRegexFontCodec, ReaderRegexFontRule } from '../../model/reader/ReaderRegexFontRule';
import { ReaderCustomFontData, ReaderCustomFontItem } from '../reader/ReaderSettingsModels';
import { ReaderFontHelper, ReaderFontItem } from '../../utils/ReaderFontHelper';
import { ReaderRegexRuleHits } from '../reader/ReaderRegexRuleHits';
import { ReaderStyleRange } from '../reader/ReaderStyleRanges';
import { PluginBookScope } from './PluginBookScope';

const STORE_NAME: string = 'qingye_plugin_style_rules_v1';
const PERMISSION: string = 'reader.style';

/** 一组规则；bookUrl 为空的是对所有书通用的。 */
class PluginStyleSet {
  bookUrl: string = '';
  rules: PluginStyleRule[] = [];
}

/** 用户给这个插件选过的一款字体：插件只拿到 id，字体族名留在这里。 */
class PluginStyleFont {
  id: string = '';
  family: string = '';
}

class PluginStyleEntry {
  /** 用户在插件设置里关掉时为 false：规则留着，不套用。 */
  allowed: boolean = true;
  sets: PluginStyleSet[] = [];
  fonts: PluginStyleFont[] = [];
}

/**
 * 插件的正文样式规则（reader.setStyleRules）。按插件分开存，不进用户自己的“正则字体”规则；
 * 阅读时接在用户规则和人名上色后面，所以同一处文字总是用户的先算数。
 */
export class PluginStyleRules {
  /** 规则或开关变了就递增，阅读页据此重新取。 */
  static readonly KEY_REVISION: string = 'pluginStyleRuleRevision';
  private static readonly MAX_BOOKS: number = 100;
  private static readonly MAX_FONTS: number = 40;
  private static context: Context | null = null;
  private static store: preferences.Preferences | null = null;
  private static cache: Map<string, PluginStyleEntry> = new Map<string, PluginStyleEntry>();
  /** 正在按这些规则排版的书。 */
  private static appliedBook: string = '';

  static configure(context: Context): void {
    PluginStyleRules.context = context;
  }

  static declares(rec: InstalledPluginRecord | null): boolean {
    return !!rec && rec.manifest.permissions.some((item): boolean => item === PERMISSION);
  }

  static allowed(pluginId: string): boolean {
    return PluginStyleRules.entry(pluginId).allowed;
  }

  static async setAllowed(pluginId: string, allowed: boolean): Promise<void> {
    const entry = PluginStyleRules.entry(pluginId);
    if (entry.allowed === allowed) return;
    entry.allowed = allowed;
    await PluginStyleRules.save(pluginId, entry);
  }

  /** 整组替换；和现有的一样时什么也不做，插件可以每次开书都放心地设一遍。 */
  static async set(pluginId: string, bookUrl: string, rules: PluginStyleRule[]): Promise<void> {
    const entry = PluginStyleRules.entry(pluginId);
    const current = entry.sets.find((item: PluginStyleSet): boolean => item.bookUrl === bookUrl);
    if (JSON.stringify(current ? current.rules : []) === JSON.stringify(rules)) return;
    entry.sets = entry.sets.filter((item: PluginStyleSet): boolean => item.bookUrl !== bookUrl);
    if (rules.length > 0) {
      const next = new PluginStyleSet();
      next.bookUrl = bookUrl;
      next.rules = rules;
      entry.sets.push(next);
    }
    const books = entry.sets.filter((item: PluginStyleSet): boolean => item.bookUrl.length > 0);
    if (books.length > PluginStyleRules.MAX_BOOKS) {
      const oldest = books[0];
      entry.sets = entry.sets.filter((item: PluginStyleSet): boolean => item !== oldest);
    }
    await PluginStyleRules.save(pluginId, entry);
  }

  /** 用户导入的字体，按字体设置里的顺序；文件已经不在的不算。 */
  static installedFonts(): ReaderFontItem[] {
    const result: ReaderFontItem[] = [];
    const raw = AppStorage.get<string>('readerCustomFontsRaw') || '';
    if (!raw.trim()) return result;
    try {
      const parsed = JSON.parse(raw) as ReaderCustomFontData | ReaderCustomFontItem[];
      const source = Array.isArray(parsed) ? parsed as ReaderCustomFontItem[] : ((parsed as ReaderCustomFontData).fonts || []);
      for (const item of source) {
        if (!item || !item.filePath || !ReaderFontHelper.fontFileExists(item.filePath)) continue;
        const font = new ReaderFontItem();
        font.familyName = ReaderFontHelper.normalizeFontFamily(item.filePath);
        font.filePath = item.filePath;
        font.sourceName = ReaderFontHelper.resolveDisplayName(item.sourceName, item.filePath);
        result.push(font);
      }
    } catch (error) {
      console.warn('[PluginStyleRules] font list unreadable:', error);
    }
    return result;
  }

  /** 记下用户给这个插件选的字体，返回给插件用的标识；同一款再选一次还是原来的标识。 */
  static async rememberFont(pluginId: string, font: ReaderFontItem): Promise<string> {
    const entry = PluginStyleRules.entry(pluginId);
    const known = entry.fonts.find((item: PluginStyleFont): boolean => item.family === font.familyName);
    if (known) return known.id;
    const next = new PluginStyleFont();
    let serial = entry.fonts.length + 1;
    while (entry.fonts.some((item: PluginStyleFont): boolean => item.id === `font_${serial}`)) serial++;
    next.id = `font_${serial}`;
    next.family = font.familyName;
    if (entry.fonts.length >= PluginStyleRules.MAX_FONTS) {
      // 满了先丢没有规则在用的；都在用时丢最早选的。
      const used = new Set<string>();
      entry.sets.forEach((set: PluginStyleSet): void => set.rules.forEach((rule: PluginStyleRule): void => {
        if (rule.fontId) used.add(rule.fontId);
      }));
      const idle = entry.fonts.findIndex((item: PluginStyleFont): boolean => !used.has(item.id));
      entry.fonts.splice(Math.max(0, idle), 1);
    }
    entry.fonts.push(next);
    await PluginStyleRules.save(pluginId, entry);
    return next.id;
  }

  static async clear(pluginId: string): Promise<void> {
    PluginStyleRules.cache.delete(pluginId);
    const prefs = PluginStyleRules.prefs();
    if (!prefs || !prefs.hasSync(pluginId)) return;
    prefs.deleteSync(pluginId);
    await prefs.flush();
    PluginStyleRules.changed();
  }

  static state(pluginId: string, book: Book | null): PluginStyleState {
    const bookUrl = book ? book.bookUrl : '';
    const reason = PluginStyleRules.inactiveReason(pluginId, book);
    const own = PluginStyleRules.rulesOf(pluginId, bookUrl);
    const fonts = PluginStyleRules.fontFamilies(pluginId, own);
    const rules = own.map((rule: PluginStyleRule): PluginStyleRuleState => {
      const slow = ReaderRegexRuleHits.isSlow(rule.pattern, rule.crossParagraph);
      return { id: rule.id, active: !reason && !slow, reason: slow ? 'slow' : '',
        fontMissing: !!rule.fontId && !fonts.has(rule.fontId) };
    });
    return { active: !reason && rules.some((item: PluginStyleRuleState): boolean => item.active), reason, rules };
  }

  /** 这本书该套用的全部插件规则，换算成阅读页用的样子；没写的字号、字重跟随正文。 */
  static rulesFor(book: Book, fontSize: number, fontWeight: number): ReaderRegexFontRule[] {
    PluginStyleRules.appliedBook = book.bookUrl;
    const off = PluginBookScope.disabledIds(book);
    const result: ReaderRegexFontRule[] = [];
    for (const rec of PluginRegistry.getInstance().listEnabled()) {
      const pluginId = rec.manifest.id;
      if (!PluginStyleRules.declares(rec) || off.includes(pluginId) || !PluginStyleRules.allowed(pluginId)) continue;
      const rules = PluginStyleRules.rulesOf(pluginId, book.bookUrl);
      const fonts = PluginStyleRules.fontFamilies(pluginId, rules);
      for (const rule of rules) {
        result.push(PluginStyleRules.convert(pluginId, rule, fontSize, fontWeight, fonts.get(rule.fontId ?? '') ?? ''));
      }
    }
    return result;
  }

  static left(bookUrl: string): void {
    if (PluginStyleRules.appliedBook === bookUrl) PluginStyleRules.appliedBook = '';
  }

  /** 这些规则用到、现在还在的字体：标识 → 字体族名。没有规则写 fontId 时不读字体列表。 */
  private static fontFamilies(pluginId: string, rules: PluginStyleRule[]): Map<string, string> {
    const result = new Map<string, string>();
    if (!rules.some((rule: PluginStyleRule): boolean => !!rule.fontId)) return result;
    const installed = PluginStyleRules.installedFonts();
    for (const font of PluginStyleRules.entry(pluginId).fonts) {
      if (installed.some((item: ReaderFontItem): boolean => item.familyName === font.family)) result.set(font.id, font.family);
    }
    return result;
  }

  private static convert(pluginId: string, rule: PluginStyleRule, fontSize: number, fontWeight: number,
    fontFamily: string): ReaderRegexFontRule {
    const result = new ReaderRegexFontRule();
    result.id = ReaderStyleRange.pluginRuleKey(pluginId, rule.id);
    result.name = rule.id;
    result.pattern = rule.pattern;
    result.regexCrossParagraph = rule.crossParagraph;
    result.scope = 'body';
    result.fontSize = fontSize * (rule.sizeScale ?? 1);
    result.fontWeight = rule.weight ?? fontWeight;
    if (fontFamily) {
      result.fontMode = 'custom';
      result.fontFamily = fontFamily;
    }
    // 居中、靠右的一段没写缩进时按不缩进：带着段首的空格会偏。
    result.paragraphIndent = rule.indent ?? (rule.align === 'center' || rule.align === 'right' ? 0 : -1);
    result.emphasisMode = rule.color || rule.highlight ? 'custom' : 'none';
    result.customTextColorEnabled = !!rule.color;
    result.customTextColor = rule.color ?? '';
    result.customTextColorDark = rule.colorDark ?? '';
    result.customHighlightEnabled = !!rule.highlight;
    result.customHighlightColor = rule.highlight ?? '';
    result.customHighlightColorDark = rule.highlightDark ?? '';
    const clean = ReaderRegexFontCodec.cloneRule(result);
    clean.fromPlugin = true;
    clean.paragraphAlign = rule.align ?? '';
    clean.paragraphOnly = rule.weight === undefined && rule.sizeScale === undefined && !rule.color && !rule.highlight &&
      !fontFamily;
    return clean;
  }

  /** 编码规则（ReaderRegexFontCodec.encode）时不带的那几项，接在排版签名后面。 */
  static signatureOf(rules: ReaderRegexFontRule[]): string {
    return rules.map((rule: ReaderRegexFontRule): string => rule.paragraphAlign ?? '').join(',');
  }

  private static inactiveReason(pluginId: string, book: Book | null): string {
    if (!PluginStyleRules.allowed(pluginId)) return 'denied';
    if (!book) return 'noBook';
    if (PluginBookScope.disabledIds(book).includes(pluginId)) return 'bookOff';
    return PluginStyleRules.appliedBook === book.bookUrl ? '' : 'notApplied';
  }

  /** 这本书单独设过就用单独的那组，否则用通用的。 */
  private static rulesOf(pluginId: string, bookUrl: string): PluginStyleRule[] {
    const sets = PluginStyleRules.entry(pluginId).sets;
    const own = bookUrl ? sets.find((item: PluginStyleSet): boolean => item.bookUrl === bookUrl) : undefined;
    const used = own ?? sets.find((item: PluginStyleSet): boolean => !item.bookUrl);
    return used ? used.rules : [];
  }

  private static entry(pluginId: string): PluginStyleEntry {
    const cached = PluginStyleRules.cache.get(pluginId);
    if (cached) return cached;
    const entry = new PluginStyleEntry();
    const prefs = PluginStyleRules.prefs();
    if (!prefs) return entry;
    try {
      const raw = prefs.getSync(pluginId, '');
      const parsed = typeof raw === 'string' && raw ? JSON.parse(raw) as PluginStyleEntry : null;
      if (parsed && Array.isArray(parsed.sets)) {
        entry.allowed = parsed.allowed !== false;
        entry.sets = parsed.sets;
        entry.fonts = Array.isArray(parsed.fonts) ? parsed.fonts : [];
      }
    } catch (error) {
      console.warn('[PluginStyleRules] read failed:', error);
    }
    PluginStyleRules.cache.set(pluginId, entry);
    return entry;
  }

  private static async save(pluginId: string, entry: PluginStyleEntry): Promise<void> {
    PluginStyleRules.cache.set(pluginId, entry);
    PluginStyleRules.changed();
    const prefs = PluginStyleRules.prefs();
    if (!prefs) return;
    prefs.putSync(pluginId, JSON.stringify(entry));
    await prefs.flush();
  }

  private static changed(): void {
    AppStorage.setOrCreate<number>(PluginStyleRules.KEY_REVISION,
      (AppStorage.get<number>(PluginStyleRules.KEY_REVISION) || 0) + 1);
  }

  private static prefs(): preferences.Preferences | null {
    if (!PluginStyleRules.store && PluginStyleRules.context) {
      try {
        PluginStyleRules.store = preferences.getPreferencesSync(PluginStyleRules.context, { name: STORE_NAME });
      } catch (error) {
        console.warn('[PluginStyleRules] open failed:', error);
      }
    }
    return PluginStyleRules.store;
  }
}
