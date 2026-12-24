import { Context } from '@kit.AbilityKit';
import { Book } from '@legado/sourceengine';
import { BookCoverCache } from '../../utils/BookCoverCache';
import { BookDisplayHelper } from '../../utils/BookDisplayHelper';
import { PluginSourceAccessBridge } from './PluginSourceAccessBridge';
import { PLUGIN_VIRTUAL_ORIGIN } from './PluginWebAssetPolicy';

const SHELF_COVER_SEGMENT: string = '__shelf_cover';

/**
 * 书架上的书给插件面板看的封面地址。原地址不交给插件：书源封面的域名写不进插件的 domains，
 * 有的还要按书源规则带请求头或解密，自己设的封面又多是本机文件，都由宿主取好图片再给。
 */
export class PluginShelfCover {
  /** 面板常常一次要整面书架的封面，同时取太多会把大图都压在内存里，其余的排队。 */
  private static readonly MAX_LOADING: number = 6;
  private static loading: number = 0;
  private static waiting: (() => void)[] = [];

  /** 这本书没有自己的封面时为空串。 */
  static urlOf(pluginId: string, book: Book): string {
    const cover = BookDisplayHelper.getCoverList(book)[0] || '';
    if (!cover) return '';
    // v 只负责让换过的封面不被面板的缓存挡住，取图时总按书的现状来。
    return `${PLUGIN_VIRTUAL_ORIGIN}/${encodeURIComponent(pluginId)}/${SHELF_COVER_SEGMENT}` +
      `?bookUrl=${encodeURIComponent(book.bookUrl)}&v=${PluginShelfCover.version(cover)}`;
  }

  /** 封面地址 → 书籍地址；不是本插件的封面地址返回空串。 */
  static parse(url: string, expectedPluginId: string): string {
    const prefix = `${PLUGIN_VIRTUAL_ORIGIN}/${encodeURIComponent(expectedPluginId)}/${SHELF_COVER_SEGMENT}?`;
    if (!expectedPluginId || !url || !url.startsWith(prefix)) return '';
    const query = url.slice(prefix.length).split('#')[0];
    const part = query.split('&').find((item: string): boolean => item.startsWith('bookUrl='));
    if (!part) return '';
    try {
      return decodeURIComponent(part.slice('bookUrl='.length));
    } catch (_) {
      return '';
    }
  }

  /** 依次试这本书的封面，网络封面没缓存时会下载；都取不到为 null。 */
  static async load(context: Context, book: Book): Promise<Uint8Array | null> {
    if (PluginShelfCover.loading >= PluginShelfCover.MAX_LOADING) {
      // 名额由上一个直接让过来，计数不变。
      await new Promise<void>((resolve: () => void): void => { PluginShelfCover.waiting.push(resolve); });
    } else {
      PluginShelfCover.loading++;
    }
    try {
      for (const cover of BookDisplayHelper.getCoverList(book)) {
        try {
          const path = await BookCoverCache.prepareCoverFile(context, cover);
          if (path) return await PluginSourceAccessBridge.readCoverFile(path);
        } catch (error) {
          console.warn('[PluginShelfCover] 封面读取失败:', String(error));
        }
      }
      return null;
    } finally {
      const next = PluginShelfCover.waiting.shift();
      if (next) next();
      else PluginShelfCover.loading--;
    }
  }

  private static version(cover: string): string {
    let hash = 0x811c9dc5;
    for (let i = 0; i < cover.length; i++) {
      hash = Math.imul(hash ^ cover.charCodeAt(i), 0x01000193) >>> 0;
    }
    return hash.toString(36);
  }
}
