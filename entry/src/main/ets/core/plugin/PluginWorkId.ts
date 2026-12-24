import { Book } from '@legado/sourceengine';
import { BookIdentity } from '../../utils/BookIdentity';

/** 给插件的作品标识：换书源、换设备都不变，也看不出书名。 */
export class PluginWorkId {
  /** 本地书按文件内容认，网络书按媒体类型 + 书名 + 作者认；认不出（多半是缺作者）为空串。 */
  static of(book: Book): string {
    if (book.origin === 'local') {
      const contentHash = (book.getVariable('localContentHash') || '').trim();
      return contentHash ? PluginWorkId.digest(`local\n${contentHash}`) : '';
    }
    const key = BookIdentity.workKeyOf(book);
    return key ? PluginWorkId.digest(`work\n${key}`) : '';
  }

  private static digest(text: string): string {
    return `w1${PluginWorkId.hash32(text, 0x811c9dc5)}${PluginWorkId.hash32(text, 0x9e3779b9)}`;
  }

  private static hash32(text: string, seed: number): string {
    let hash = seed >>> 0;
    for (let i = 0; i < text.length; i++) {
      hash = Math.imul(hash ^ text.charCodeAt(i), 0x01000193) >>> 0;
    }
    // FNV 的高位扩散差，末尾再搅一遍。
    hash = Math.imul(hash ^ (hash >>> 16), 0x85ebca6b) >>> 0;
    hash = Math.imul(hash ^ (hash >>> 13), 0xc2b2ae35) >>> 0;
    return ((hash ^ (hash >>> 16)) >>> 0).toString(16).padStart(8, '0');
  }
}
