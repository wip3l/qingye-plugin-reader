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
import { ReaderRegexRuleHits } from '../reader/ReaderRegexRuleHits';
import { PluginBookScope } from './PluginBookScope';

const STORE_NAME: string = 'qingye_plugin_style_rules_v1';
const PERMISSION: string = 'reader.style';

/** 一组规则；bookUrl 为空的是对所有书通用的。 */
class PluginStyleSet {
  bookUrl: string = '';
  rules: PluginStyleRule[] = [];
}

class PluginStyleEntry {
  /** 用户在插件设置里关掉时为 false：规则留着，不套用。 */
  allowed: boolean = true;
  sets: PluginStyleSet[] = [];
}

/**
 * 插件的正文样式规则（reader.setStyleRules）。按插件分开存，不进用户自己的“正则字体”规则；
 * 阅读时接在用户规则和人名上色后面，所以同一处文字总是用户的先算数。
 */
export class PluginStyleRules {
  /** 规则或开关变了就递增，阅读页据此重新取。 */
  static readonly KEY_REVISION: string = 'pluginStyleRuleRevision';
  private static readonly MAX_BOOKS: number = 100;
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
    const rules = PluginStyleRules.rulesOf(pluginId, bookUrl).map((rule: PluginStyleRule): PluginStyleRuleState => {
      const slow = ReaderRegexRuleHits.isSlow(rule.pattern, rule.crossParagraph);
      return { id: rule.id, active: !reason && !slow, reason: slow ? 'slow' : '' };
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
      for (const rule of PluginStyleRules.rulesOf(pluginId, book.bookUrl)) {
        result.push(PluginStyleRules.convert(pluginId, rule, fontSize, fontWeight));
      }
    }
    return result;
  }

  static left(bookUrl: string): void {
    if (PluginStyleRules.appliedBook === bookUrl) PluginStyleRules.appliedBook = '';
  }

  private static convert(pluginId: string, rule: PluginStyleRule, fontSize: number, fontWeight: number): ReaderRegexFontRule {
    const result = new ReaderRegexFontRule();
    result.id = `plugin_${pluginId}_${rule.id}`;
    result.name = rule.id;
    result.pattern = rule.pattern;
    result.regexCrossParagraph = rule.crossParagraph;
    result.scope = 'body';
    result.fontSize = fontSize * (rule.sizeScale ?? 1);
    result.fontWeight = rule.weight ?? fontWeight;
    result.paragraphIndent = rule.indent ?? -1;
    result.emphasisMode = rule.color || rule.highlight ? 'custom' : 'none';
    result.customTextColorEnabled = !!rule.color;
    result.customTextColor = rule.color ?? '';
    result.customTextColorDark = rule.colorDark ?? '';
    result.customHighlightEnabled = !!rule.highlight;
    result.customHighlightColor = rule.highlight ?? '';
    result.customHighlightColorDark = rule.highlightDark ?? '';
    return ReaderRegexFontCodec.cloneRule(result);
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
