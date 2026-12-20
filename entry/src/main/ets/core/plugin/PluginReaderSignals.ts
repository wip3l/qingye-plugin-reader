/** 插件改了阅读数据之后通知正在打开的阅读页。放在页面与插件宿主之间，两边互不引用。 */
export type PluginAnnotationsChangedListener = (bookUrl: string) => void;
/**
 * 某一章处理后的正文作废。refresh 为 true 时有新数据可显示，正开着这一章的页面要重新处理并就地重排；
 * 为 false 时只是不能再沿用旧的缓存结果。返回 true 表示页面接手了（包括清缓存）。
 */
export type PluginContentInvalidatedListener = (bookUrl: string, chapterIndex: number, refresh: boolean) => boolean;

export class PluginReaderSignals {
  private static annotationListeners: Set<PluginAnnotationsChangedListener> = new Set();
  private static changedBooks: Set<string> = new Set();
  private static readonly ANNOTATION_COALESCE_MS: number = 120;
  private static contentListeners: Set<PluginContentInvalidatedListener> = new Set();
  private static contentFallback: ((bookUrl: string, chapterIndex: number) => void) | null = null;

  /** 插件写入或删除了划线；返回取消订阅函数。 */
  static subscribeAnnotationsChanged(listener: PluginAnnotationsChangedListener): () => void {
    PluginReaderSignals.annotationListeners.add(listener);
    return (): void => {
      PluginReaderSignals.annotationListeners.delete(listener);
    };
  }

  /** 插件常在一个循环里连着加几十条：合并成一次通知，阅读页只重读一遍。 */
  static emitAnnotationsChanged(bookUrl: string): void {
    if (PluginReaderSignals.changedBooks.has(bookUrl)) return;
    PluginReaderSignals.changedBooks.add(bookUrl);
    setTimeout((): void => {
      PluginReaderSignals.changedBooks.delete(bookUrl);
      PluginReaderSignals.notifyAnnotationsChanged(bookUrl);
    }, PluginReaderSignals.ANNOTATION_COALESCE_MS);
  }

  private static notifyAnnotationsChanged(bookUrl: string): void {
    for (const listener of Array.from(PluginReaderSignals.annotationListeners)) {
      try {
        listener(bookUrl);
      } catch (error) {
        console.warn('[PluginReaderSignals] 通知划线变化失败:', String(error));
      }
    }
  }

  static subscribeContentInvalidated(listener: PluginContentInvalidatedListener): () => void {
    PluginReaderSignals.contentListeners.add(listener);
    return (): void => {
      PluginReaderSignals.contentListeners.delete(listener);
    };
  }

  /** 没有页面接手时（书已关掉）由它清掉这一章的准备缓存。 */
  static setContentFallback(fallback: (bookUrl: string, chapterIndex: number) => void): void {
    PluginReaderSignals.contentFallback = fallback;
  }

  static emitContentInvalidated(bookUrl: string, chapterIndex: number, refresh: boolean): void {
    let handled = false;
    for (const listener of Array.from(PluginReaderSignals.contentListeners)) {
      try {
        if (listener(bookUrl, chapterIndex, refresh)) handled = true;
      } catch (error) {
        console.warn('[PluginReaderSignals] 通知正文变化失败:', String(error));
      }
    }
    if (!handled) PluginReaderSignals.contentFallback?.(bookUrl, chapterIndex);
  }
}
