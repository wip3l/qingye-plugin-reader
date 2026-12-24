import { Book } from '@legado/sourceengine';
import { PluginRegistry } from '@legado/pluginengine';
import { BookAnnotation } from '../../model/reader/BookAnnotation';
import { PluginReaderEventBridge } from './PluginReaderEventBridge';

export type PluginAnnotationAction = 'add' | 'update' | 'delete';

interface PendingAnnotationChange {
  id: number;
  action: PluginAnnotationAction;
  chapterIndex: number;
  chapterTitle: string;
  sourcePluginId: string;
}

interface PendingAnnotationBatch {
  book: Book;
  actor: string;
  changes: Map<number, PendingAnnotationChange>;
}

/**
 * 划线增删改之后作为 readerEvents 的 annotationChange 发给插件。只说是哪几条、谁画的，不带原文和笔记，
 * 要内容的插件自己再读。云同步、恢复备份、换源搬家、删书带走的不算；改动是哪个插件做的就不发给它，免得来回触发。
 */
export class PluginAnnotationEvents {
  /** 划一条线与已有的合并会先加后删，插件也常连着写几批：攒一下，一本书发一次。 */
  private static readonly COALESCE_MS: number = 300;
  private static pending: Map<string, PendingAnnotationBatch> = new Map();

  /** 已经写好库之后调用；actor 是动手的插件，读者自己改的为空。 */
  static changed(book: Book | null, action: PluginAnnotationAction, annotations: BookAnnotation[], actor: string = ''): void {
    if (!book || annotations.length === 0) return;
    if (PluginRegistry.getInstance().getReaderEventListeners('annotationChange').length === 0) return;
    const key = `${actor}\n${book.bookUrl}`;
    let batch = PluginAnnotationEvents.pending.get(key);
    if (!batch) {
      batch = { book, actor, changes: new Map() };
      PluginAnnotationEvents.pending.set(key, batch);
      setTimeout((): void => PluginAnnotationEvents.flush(key), PluginAnnotationEvents.COALESCE_MS);
    }
    for (const item of annotations) {
      const known = batch.changes.get(item.id);
      if (known?.action === 'add' && action === 'delete') {
        batch.changes.delete(item.id);
        continue;
      }
      batch.changes.set(item.id, {
        id: item.id,
        action: known?.action === 'add' && action === 'update' ? 'add' : action,
        chapterIndex: item.chapterIndex,
        chapterTitle: item.chapterName,
        sourcePluginId: item.sourcePluginId
      });
    }
  }

  /** 相对收到的插件来说是谁画的；别的插件是哪一个不告诉它。 */
  static originOf(sourcePluginId: string, pluginId: string): string {
    if (!sourcePluginId) return 'user';
    return sourcePluginId === pluginId ? 'self' : 'plugin';
  }

  private static flush(key: string): void {
    const batch = PluginAnnotationEvents.pending.get(key);
    PluginAnnotationEvents.pending.delete(key);
    if (!batch || batch.changes.size === 0) return;
    const changes = Array.from(batch.changes.values());
    PluginReaderEventBridge.deliver('annotationChange', batch.book, changes[0].chapterIndex, changes[0].chapterTitle,
      batch.book.totalChapterNum, (pluginId: string): Record<string, unknown> => ({
        'changes': changes.map((item: PendingAnnotationChange): Record<string, unknown> => ({
          'id': `${item.id}`,
          'action': item.action,
          'chapterIndex': item.chapterIndex,
          'origin': PluginAnnotationEvents.originOf(item.sourcePluginId, pluginId)
        }))
      }), null, batch.actor);
  }
}
