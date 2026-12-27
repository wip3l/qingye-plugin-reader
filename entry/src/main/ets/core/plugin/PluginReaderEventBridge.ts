import { Book } from '@legado/sourceengine';
import {
  BoundPluginContribution,
  PluginManifest,
  PluginReaderEventName,
  PluginReaderEventsContribution,
  PluginRegistry,
  parsePluginShadowSourceUrl,
  pluginReaderContextFields
} from '@legado/pluginengine';
import { BookAnnotation } from '../../model/reader/BookAnnotation';
import { PluginAnnotationClickReply, PluginThoughtSheet } from './PluginThoughtSheet';
import { PluginBookScope } from './PluginBookScope';
import { PluginContentBridge } from './PluginContentBridge';
import { PluginProgressEvents } from './PluginProgressEvents';
import { PluginReaderSession } from './PluginReaderSession';

/** 一个阅读页从 bookOpen 到 bookClose。 */
interface PluginReaderEventSession {
  owner: string;
  bookUrl: string;
  id: string;
  openedAt: number;
}

export class PluginReaderEventBridge {
  private static chapterDebounceTimer: number = -1;
  private static pendingChapterBook: Book | null = null;
  private static pendingChapterIndex: number = -1;
  private static pendingChapterTitle: string = '';
  private static pendingChapterCount: number = 0;
  /** 最近一次投递时所在的书与章：翻页预览又退回来时不重复发 chapterChange。 */
  private static lastPosition: string = '';
  private static sequence: number = 0;
  /** 还开着的阅读页，后开的在后。换排版时新页可能先打开、旧页后关，同一本书会同时有两个。 */
  private static openSessions: PluginReaderEventSession[] = [];
  /** 最近打开的一次；关书后还在后台朗读的事件仍用它。 */
  private static lastSession: PluginReaderEventSession | null = null;
  private static annotationClickPending: boolean = false;
  private static readonly ANNOTATION_CLICK_TIMEOUT_MS: number = 8000;
  private static readonly CHAPTER_DEBOUNCE_MS: number = 300;
  /** 插件多半要在这些事件里联网同步，墙钟放宽。 */
  private static readonly SYNC_EVENTS: PluginReaderEventName[] = ['shelfAdd', 'shelfRemove', 'progressSave', 'bookSourceChange',
    'bookFinished'];

  /** owner 是发事件的阅读页，bookOpen 与 bookClose 按它配对。 */
  static emit(
    event: PluginReaderEventName,
    book: Book | null,
    chapterIndex: number,
    chapterTitle: string,
    chapterCount: number = 0,
    owner: string = ''
  ): void {
    if (!book) return;
    if (event === 'chapterChange') {
      PluginReaderEventBridge.pendingChapterBook = book;
      PluginReaderEventBridge.pendingChapterCount = chapterCount;
      PluginReaderEventBridge.pendingChapterIndex = chapterIndex;
      PluginReaderEventBridge.pendingChapterTitle = chapterTitle;
      if (PluginReaderEventBridge.chapterDebounceTimer >= 0) {
        clearTimeout(PluginReaderEventBridge.chapterDebounceTimer);
      }
      PluginReaderEventBridge.chapterDebounceTimer = setTimeout((): void => {
        PluginReaderEventBridge.chapterDebounceTimer = -1;
        const targetBook = PluginReaderEventBridge.pendingChapterBook;
        const targetIdx = PluginReaderEventBridge.pendingChapterIndex;
        const targetTitle = PluginReaderEventBridge.pendingChapterTitle;
        PluginReaderEventBridge.pendingChapterBook = null;
        if (targetBook && PluginReaderEventBridge.lastPosition !== `${targetBook.bookUrl}|${targetIdx}`) {
          PluginReaderEventBridge.dispatchNow('chapterChange', targetBook, targetIdx, targetTitle,
            PluginReaderEventBridge.pendingChapterCount);
        }
      }, PluginReaderEventBridge.CHAPTER_DEBOUNCE_MS);
      return;
    }

    if (event === 'bookClose' && PluginReaderEventBridge.chapterDebounceTimer >= 0 &&
      PluginReaderEventBridge.pendingChapterBook?.bookUrl === book.bookUrl) {
      clearTimeout(PluginReaderEventBridge.chapterDebounceTimer);
      PluginReaderEventBridge.chapterDebounceTimer = -1;
      PluginReaderEventBridge.pendingChapterBook = null;
    }
    if (event === 'bookOpen') {
      PluginReaderSession.markOpen(book.bookUrl);
      const openedAt = Date.now();
      const session: PluginReaderEventSession = {
        owner, bookUrl: book.bookUrl, openedAt,
        id: `${openedAt.toString(36)}-${(PluginReaderEventBridge.sequence + 1).toString(36)}`
      };
      PluginReaderEventBridge.openSessions.push(session);
      PluginReaderEventBridge.lastSession = session;
      PluginProgressEvents.opened(book.bookUrl, chapterIndex);
      PluginReaderEventBridge.dispatchNow(event, book, chapterIndex, chapterTitle, chapterCount);
      return;
    }
    PluginReaderSession.markClosed(book.bookUrl);
    PluginProgressEvents.closed(book.bookUrl);
    const session = PluginReaderEventBridge.takeSession(book.bookUrl, owner);
    if (PluginReaderSession.isOpen(book.bookUrl)) {
      // 这本书在另一个阅读页里还开着：它等着的后台补全、记下的位置都不动，只报这一次关闭。
      PluginReaderEventBridge.deliver(event, book, chapterIndex, chapterTitle, chapterCount, undefined, session);
      return;
    }
    PluginReaderEventBridge.dispatchNow(event, book, chapterIndex, chapterTitle, chapterCount, session);
  }

  /** 这本书来自某个插件的内容源。 */
  static hasOwner(book: Book): boolean {
    return parsePluginShadowSourceUrl(book.origin).pluginId !== '';
  }

  static owns(pluginId: string, book: Book): boolean {
    return parsePluginShadowSourceUrl(book.origin).pluginId === pluginId;
  }

  /** 书架上的事不只关系到正在读的那本：别人书源的书，要能读书架的插件才收得到。 */
  private static mayReceive(event: PluginReaderEventName, manifest: PluginManifest, book: Book): boolean {
    // 正在读的（或刚关掉的）书按当前书的权限，从“我的摘录”改到的别的书按跨书的权限。
    if (event === 'annotationChange') {
      return manifest.permissions.includes('annotations.read') && PluginReaderEventBridge.sessionOf(book.bookUrl) !== null ||
        manifest.permissions.includes('annotations.list') && !book.isPrivate && !book.pendingAddToShelf;
    }
    // 换源事件里有另一个书源的地址，换到自己内容源的也不例外。
    if (event === 'bookSourceChange') return manifest.permissions.includes('bookshelf.list');
    if (event !== 'shelfAdd' && event !== 'shelfRemove') return true;
    return manifest.permissions.includes('bookshelf.list') || PluginReaderEventBridge.owns(manifest.id, book);
  }

  private static sessionOf(bookUrl: string): PluginReaderEventSession | null {
    const sessions = PluginReaderEventBridge.openSessions;
    for (let i = sessions.length - 1; i >= 0; i--) {
      if (sessions[i].bookUrl === bookUrl) return sessions[i];
    }
    const last = PluginReaderEventBridge.lastSession;
    return last?.bookUrl === bookUrl ? last : null;
  }

  private static takeSession(bookUrl: string, owner: string): PluginReaderEventSession | null {
    const sessions = PluginReaderEventBridge.openSessions;
    for (let i = sessions.length - 1; i >= 0; i--) {
      if (sessions[i].bookUrl === bookUrl && sessions[i].owner === owner) return sessions.splice(i, 1)[0];
    }
    return null;
  }

  /** 这条划线是插件画的，且那个插件要自己处理点击；在这本书里关掉了的插件不算。 */
  static handlesAnnotationClick(book: Book | null, annotation: BookAnnotation): boolean {
    return !!book && PluginReaderEventBridge.annotationListener(book, annotation) !== null;
  }

  private static annotationListener(book: Book, annotation: BookAnnotation):
    BoundPluginContribution<PluginReaderEventsContribution> | null {
    if (!annotation.sourcePluginId || PluginBookScope.disabledIds(book).includes(annotation.sourcePluginId)) return null;
    return PluginRegistry.getInstance().getReaderEventListeners('annotationClick')
      .find((bound): boolean => bound.plugin.manifest.id === annotation.sourcePluginId) || null;
  }

  /** 问插件要不要处理这次点击；返回 false、出错或超时都由宿主照常弹划线菜单。上一次还没答复时直接当作已处理。 */
  static async annotationClick(book: Book, annotation: BookAnnotation, chapterCount: number): Promise<PluginAnnotationClickReply> {
    const bound = PluginReaderEventBridge.annotationListener(book, annotation);
    if (!bound) return new PluginAnnotationClickReply(false);
    if (PluginReaderEventBridge.annotationClickPending) return new PluginAnnotationClickReply(true);
    PluginReaderEventBridge.annotationClickPending = true;
    try {
      const fields = pluginReaderContextFields(bound.plugin.manifest, {
        bookUrl: book.bookUrl, bookName: book.name, author: book.author, chapterTitle: annotation.chapterName
      });
      const res = await PluginRegistry.getInstance().invokePlugin<unknown>(annotation.sourcePluginId,
        bound.contribution.handler, {
          event: 'annotationClick',
          bookUrl: fields['bookUrl'],
          bookName: fields['bookName'],
          author: fields['author'],
          chapterIndex: annotation.chapterIndex,
          chapterTitle: fields['chapterTitle'],
          chapterCount,
          timestamp: Date.now(),
          seq: ++PluginReaderEventBridge.sequence,
          annotationId: `${annotation.id}`,
          own: true,
          style: annotation.style,
          color: annotation.color,
          selectedText: annotation.quote,
          noteText: annotation.note,
          startOffset: annotation.start,
          endOffset: annotation.end,
          prefix: annotation.prefix,
          suffix: annotation.suffix
        }, { cpuTimeoutMs: 2000, wallTimeoutMs: PluginReaderEventBridge.ANNOTATION_CLICK_TIMEOUT_MS, interactive: true });
      const data = res.data as Record<string, unknown> | boolean | null;
      const record = !!data && typeof data === 'object' ? data : null;
      const sheet = PluginThoughtSheet.parse(annotation.sourcePluginId, record ? record['sheet'] : null, annotation.quote, {
        ...fields, chapterIndex: annotation.chapterIndex, annotationId: `${annotation.id}`
      });
      return new PluginAnnotationClickReply(sheet !== null || data === true || (!!record && record['handled'] === true), sheet);
    } catch (error) {
      PluginRegistry.getInstance().appendLog(annotation.sourcePluginId, 'warn',
        `annotationClick 处理失败，已改弹划线菜单：${error instanceof Error ? error.message : String(error)}`);
      return new PluginAnnotationClickReply(false);
    } finally {
      PluginReaderEventBridge.annotationClickPending = false;
    }
  }

  private static dispatchNow(
    event: PluginReaderEventName,
    book: Book,
    chapterIndex: number,
    chapterTitle: string,
    chapterCount: number,
    session: PluginReaderEventSession | null = null
  ): void {
    PluginReaderEventBridge.lastPosition = `${book.bookUrl}|${chapterIndex}`;
    PluginContentBridge.readerMoved(book.bookUrl, event === 'bookClose' ? -1 : chapterIndex);
    PluginReaderEventBridge.deliver(event, book, chapterIndex, chapterTitle, chapterCount, undefined, session);
  }

  /**
   * 发给订阅了这个事件、且没在这本书里关掉的插件；extra 按插件给出要并进去的字段；
   * closing 是 bookClose 关掉的那一次；skip 是不用通知的插件。
   */
  static deliver(
    event: PluginReaderEventName,
    book: Book,
    chapterIndex: number,
    chapterTitle: string,
    chapterCount: number,
    extra?: (pluginId: string) => Record<string, unknown>,
    closing: PluginReaderEventSession | null = null,
    skip: string = ''
  ): void {
    const seq = ++PluginReaderEventBridge.sequence;
    const reg = PluginRegistry.getInstance();
    const disabled = PluginBookScope.disabledIds(book);
    const listeners = reg.getReaderEventListeners(event)
      .filter((bound): boolean => bound.plugin.manifest.id !== skip && !disabled.includes(bound.plugin.manifest.id) &&
        PluginReaderEventBridge.mayReceive(event, bound.plugin.manifest, book));
    if (listeners.length === 0) return;

    const timestamp = Date.now();
    const session = closing || PluginReaderEventBridge.sessionOf(book.bookUrl);
    for (const bound of listeners) {
      const ctxFields = pluginReaderContextFields(bound.plugin.manifest, {
        bookUrl: book.bookUrl,
        bookName: book.name,
        author: book.author,
        chapterTitle
      });
      const payload: Record<string, unknown> = {
        event,
        bookUrl: ctxFields['bookUrl'],
        bookName: ctxFields['bookName'],
        author: ctxFields['author'],
        chapterIndex,
        chapterTitle: ctxFields['chapterTitle'],
        chapterCount,
        timestamp,
        seq
      };
      if (session) {
        payload['sessionId'] = session.id;
        // 从打开到关闭的时长，含中途切到后台的时间。
        if (event === 'bookClose') payload['durationMs'] = Math.max(0, timestamp - session.openedAt);
      }
      if (extra) Object.assign(payload, extra(bound.plugin.manifest.id));
      reg.invokePlugin(
        bound.plugin.manifest.id,
        bound.contribution.handler,
        payload,
        { cpuTimeoutMs: 1000, wallTimeoutMs: PluginReaderEventBridge.SYNC_EVENTS.includes(event) ? 20000 : 10000,
          interactive: false }
      ).catch(() => {
        // 生命周期事件采用尽力投递策略，异常仅记录在插件运行指标/日志中，不干扰阅读体验。
      });
    }
  }
}
