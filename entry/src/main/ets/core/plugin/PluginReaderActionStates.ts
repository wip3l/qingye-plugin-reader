import { Book } from '@legado/sourceengine';
import {
  BoundPluginContribution,
  PluginReaderActionContribution,
  PluginRegistry,
  pluginReaderContextFields
} from '@legado/pluginengine';

/** 阅读菜单里一项当下该怎么显示；空串表示用清单里的标题、没有副标题。 */
export interface PluginReaderActionState {
  title: string;
  subtitle: string;
  visible: boolean;
  enabled: boolean;
}

export interface PluginReaderActionStateContext {
  book: Book | null;
  chapterIndex: number;
  chapterTitle: string;
  bookType: string;
}

/**
 * readerActions 的 stateHandler：每次打开菜单时问一遍，先显示上次的结果，有变化再更新，菜单不等插件。
 * 返回 refresh: true 表示这只是手里的缓存，宿主显示后再带着 refresh: true 问一次，让它联网取最新的。
 */
export class PluginReaderActionStates {
  private static readonly MAX_ENTRIES: number = 128;
  private static states: Map<string, PluginReaderActionState> = new Map<string, PluginReaderActionState>();
  private static running: Set<string> = new Set<string>();

  static get(bound: BoundPluginContribution<PluginReaderActionContribution>, book: Book | null): PluginReaderActionState {
    const saved = bound.contribution.stateHandler ?
      PluginReaderActionStates.states.get(PluginReaderActionStates.key(bound, book)) : undefined;
    return saved || { title: '', subtitle: '', visible: true, enabled: true };
  }

  static refresh(actions: BoundPluginContribution<PluginReaderActionContribution>[],
    context: PluginReaderActionStateContext, onChange: () => void): void {
    for (const bound of actions) {
      if (!bound.contribution.stateHandler) continue;
      const key = PluginReaderActionStates.key(bound, context.book);
      if (PluginReaderActionStates.running.has(key)) continue;
      PluginReaderActionStates.running.add(key);
      PluginReaderActionStates.ask(bound, context, key, false, onChange).then(async (again: boolean): Promise<void> => {
        if (again) await PluginReaderActionStates.ask(bound, context, key, true, onChange);
      }).catch((error: unknown): void => {
        PluginRegistry.getInstance().appendLog(bound.plugin.manifest.id, 'warn',
          `菜单状态读取失败（${bound.contribution.id}），沿用上次的显示：${error instanceof Error ? error.message : String(error)}`);
      }).finally((): void => {
        PluginReaderActionStates.running.delete(key);
      });
    }
  }

  private static key(bound: BoundPluginContribution<PluginReaderActionContribution>, book: Book | null): string {
    return `${bound.plugin.manifest.id}|${bound.contribution.id}|${book?.bookUrl || ''}`;
  }

  private static async ask(bound: BoundPluginContribution<PluginReaderActionContribution>,
    context: PluginReaderActionStateContext, key: string, refresh: boolean, onChange: () => void): Promise<boolean> {
    const fields = pluginReaderContextFields(bound.plugin.manifest, {
      bookUrl: context.book?.bookUrl || '',
      bookName: context.book?.name || '',
      author: context.book?.author || '',
      chapterTitle: context.chapterTitle
    });
    const result = await PluginRegistry.getInstance().invokePlugin<unknown>(
      bound.plugin.manifest.id, bound.contribution.stateHandler || '',
      { ...fields, actionId: bound.contribution.id, chapterIndex: context.chapterIndex, bookType: context.bookType, refresh },
      { cpuTimeoutMs: 1000, wallTimeoutMs: refresh ? 15000 : 5000, interactive: false });
    // 没返回对象表示没什么要改的，沿用上次的。
    if (!result.data || typeof result.data !== 'object' || Array.isArray(result.data)) return false;
    const record = result.data as Record<string, unknown>;
    const next: PluginReaderActionState = {
      title: PluginReaderActionStates.text(record['title'], 24),
      subtitle: PluginReaderActionStates.text(record['subtitle'], 60),
      visible: record['visible'] !== false,
      enabled: record['enabled'] !== false
    };
    const previous = PluginReaderActionStates.get(bound, context.book);
    PluginReaderActionStates.states.delete(key);
    PluginReaderActionStates.states.set(key, next);
    if (PluginReaderActionStates.states.size > PluginReaderActionStates.MAX_ENTRIES) {
      const oldest = PluginReaderActionStates.states.keys().next().value as string | undefined;
      if (oldest !== undefined) PluginReaderActionStates.states.delete(oldest);
    }
    if (previous.title !== next.title || previous.subtitle !== next.subtitle || previous.visible !== next.visible ||
      previous.enabled !== next.enabled) onChange();
    return !refresh && record['refresh'] === true;
  }

  private static text(value: unknown, limit: number): string {
    return typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, limit) : '';
  }
}
