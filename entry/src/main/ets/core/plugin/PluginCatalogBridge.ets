import { Context } from '@kit.AbilityKit';
import fs from '@ohos.file.fs';
import { Book } from '@legado/sourceengine';
import {
  BoundPluginContribution,
  PluginCatalogConnectorContribution,
  PluginRegistry
} from '@legado/pluginengine';
import { LocalBookFile, LocalBookService } from '../book/LocalBookService';
import { fileUri } from '../../platform/FileUri';

export interface PluginCatalogItem {
  id: string;
  title: string;
  subtitle?: string;
  author?: string;
  kind: 'folder' | 'book';
  path: string;
  format?: string;
  sizeBytes?: number;
}

export interface PluginCatalogPage {
  title: string;
  items: PluginCatalogItem[];
}

export class PluginCatalogBridge {
  static listConnectors(): BoundPluginContribution<PluginCatalogConnectorContribution>[] {
    return PluginRegistry.getInstance().getCatalogConnectors();
  }

  static findConnector(
    pluginId: string,
    connectorId: string
  ): BoundPluginContribution<PluginCatalogConnectorContribution> | null {
    return PluginCatalogBridge.listConnectors().find(
      (c) => c.plugin.manifest.id === pluginId && c.contribution.id === connectorId
    ) || null;
  }

  static async browse(
    pluginId: string,
    connectorId: string,
    remotePath: string
  ): Promise<PluginCatalogPage> {
    const conn = PluginCatalogBridge.findConnector(pluginId, connectorId);
    if (!conn) throw new Error('远程书库插件不存在或未启用');
    const res = await PluginRegistry.getInstance().invokePlugin<PluginCatalogPage>(
      pluginId,
      conn.contribution.browseHandler,
      { connectorId, path: remotePath }
    );
    return {
      title: res.data?.title || conn.contribution.name,
      items: Array.isArray(res.data?.items) ? res.data.items : []
    };
  }

  static async search(
    pluginId: string,
    connectorId: string,
    keyword: string,
    remotePath: string
  ): Promise<PluginCatalogItem[]> {
    const conn = PluginCatalogBridge.findConnector(pluginId, connectorId);
    if (!conn || !conn.contribution.searchHandler) {
      throw new Error('该远程书库插件不支持站内搜索');
    }
    const res = await PluginRegistry.getInstance().invokePlugin<PluginCatalogPage | PluginCatalogItem[]>(
      pluginId,
      conn.contribution.searchHandler,
      { connectorId, keyword, path: remotePath }
    );
    if (Array.isArray(res.data)) return res.data;
    return Array.isArray(res.data?.items) ? res.data.items : [];
  }

  static async downloadAndImport(
    context: Context,
    pluginId: string,
    connectorId: string,
    item: PluginCatalogItem
  ): Promise<Book> {
    const conn = PluginCatalogBridge.findConnector(pluginId, connectorId);
    if (!conn) throw new Error('远程书库插件不存在或未启用');

    const res = await PluginRegistry.getInstance().invokePlugin<Record<string, Object | null>>(
      pluginId,
      conn.contribution.downloadHandler,
      {
        connectorId: connectorId,
        id: item.id,
        path: item.path,
        title: item.title,
        format: item.format || ''
      },
      { cpuTimeoutMs: 8000, wallTimeoutMs: 120000 }
    );

    const bytes = res.bytes;
    if (!bytes || bytes.byteLength === 0) {
      throw new Error('插件未返回有效的书籍文件字节流');
    }

    const ext = String(res.data?.['format'] || item.format || 'epub').toLowerCase().replace(/^\./, '');
    const tempFile = `${context.cacheDir}/plugin_cat_${Date.now()}.${ext}`;
    const fd = await fs.open(tempFile, fs.OpenMode.CREATE | fs.OpenMode.TRUNC | fs.OpenMode.WRITE_ONLY);
    try {
      const slice = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
      await fs.write(fd.fd, slice);
    } finally {
      await fs.close(fd);
    }

    try {
      const fileItem = new LocalBookFile();
      fileItem.uri = fileUri.getUriFromPath(tempFile);
      fileItem.name = `${item.title}.${ext}`;
      fileItem.addedAt = Date.now();
      const scanRes = await LocalBookService.importSelectedFiles(context, [fileItem]);
      if (scanRes.failed > 0 && scanRes.imported === 0 && scanRes.duplicates.length === 0) {
        throw new Error(scanRes.failures[0] || '导入远程书籍失败');
      }
      const book = new Book();
      book.name = item.title;
      book.author = item.author || '';
      return book;
    } finally {
      try {
        if (fs.accessSync(tempFile)) fs.unlinkSync(tempFile);
      } catch (_) {}
    }
  }
}
