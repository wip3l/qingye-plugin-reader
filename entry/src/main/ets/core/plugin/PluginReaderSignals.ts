/** 插件改了阅读数据之后通知正在打开的阅读页。放在页面与插件宿主之间，两边互不引用。 */
export type PluginAnnotationsChangedListener = (bookUrl: string) => void;

export class PluginReaderSignals {
  private static annotationListeners: Set<PluginAnnotationsChangedListener> = new Set();

  /** 插件写入或删除了划线；返回取消订阅函数。 */
  static subscribeAnnotationsChanged(listener: PluginAnnotationsChangedListener): () => void {
    PluginReaderSignals.annotationListeners.add(listener);
    return (): void => {
      PluginReaderSignals.annotationListeners.delete(listener);
    };
  }

  static emitAnnotationsChanged(bookUrl: string): void {
    for (const listener of Array.from(PluginReaderSignals.annotationListeners)) {
      try {
        listener(bookUrl);
      } catch (error) {
        console.warn('[PluginReaderSignals] 通知划线变化失败:', String(error));
      }
    }
  }
}
