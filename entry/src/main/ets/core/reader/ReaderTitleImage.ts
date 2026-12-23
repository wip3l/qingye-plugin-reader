import { ReaderActionMarker } from '@legado/sourceengine';
import { ReaderImageMarker } from '../book/ReaderImageMarker';

/**
 * 插件在章首放的图里已经画了章名（正文处理返回 titleInImage）时，这一章不再排原生标题。
 * 只在那张图确认能显示时登记；登记的是图片标记本身，正文换了、图没了就对不上，标题自然回来。
 */
export class ReaderTitleImage {
  private static readonly MAX_ENTRIES: number = 256;
  private static markers: Map<string, string> = new Map<string, string>();

  /** 正文开头独占一行的图片标记；前面只允许有章评入口。没有时返回空串。 */
  static leadingMarker(text: string): string {
    const body = ReaderTitleImage.afterChapterAction(text || '').trimStart();
    if (!body.startsWith(ReaderImageMarker.PREFIX)) return '';
    const suffix = body.indexOf(ReaderImageMarker.SUFFIX);
    if (suffix < 0) return '';
    const end = suffix + ReaderImageMarker.SUFFIX.length;
    return end >= body.length || body.charAt(end) === '\n' ? body.substring(0, end) : '';
  }

  /** marker 为空串表示这一章没有带章名的图。 */
  static set(bookUrl: string, chapterIndex: number, marker: string): void {
    const key = `${bookUrl}|${chapterIndex}`;
    ReaderTitleImage.markers.delete(key);
    if (!marker) return;
    ReaderTitleImage.markers.set(key, marker);
    if (ReaderTitleImage.markers.size > ReaderTitleImage.MAX_ENTRIES) {
      const oldest = ReaderTitleImage.markers.keys().next().value as string | undefined;
      if (oldest !== undefined) ReaderTitleImage.markers.delete(oldest);
    }
  }

  static has(bookUrl: string, chapterIndex: number): boolean {
    return ReaderTitleImage.markers.has(`${bookUrl}|${chapterIndex}`);
  }

  /** content 是这一章准备好的正文：开头还是登记的那张图才算数。 */
  static covers(bookUrl: string, chapterIndex: number, content: string): boolean {
    const marker = ReaderTitleImage.markers.get(`${bookUrl}|${chapterIndex}`);
    return !!marker && ReaderTitleImage.leadingMarker(content) === marker;
  }

  private static afterChapterAction(text: string): string {
    const action = ReaderActionMarker.findFirst(text);
    return action && action.start === 0 && action.data.title === '章评' ? text.substring(action.end) : text;
  }
}
