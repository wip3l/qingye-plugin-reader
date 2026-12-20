import { Context } from '@kit.AbilityKit';
import fs from '@ohos.file.fs';
import { Book, HttpClient } from '@legado/sourceengine';
import {
  assertPluginUrlPermitted,
  BoundPluginContribution,
  isIpLiteralHost,
  isBlockedResolvedAddress,
  manifestWithDomains,
  normalizeSafePluginRelPath,
  PluginCatalogConnectorContribution,
  PluginEngineHost,
  PluginRegistry,
  sanitizeExportFileName,
  splitHostPort
} from '@legado/pluginengine';
import { LocalBookFile, LocalBookService } from '../book/LocalBookService';
import { fileUri } from '../../platform/FileUri';
import { PluginDomainGrants } from './PluginDomainGrants';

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

  private static async assertDownloadUrlSafe(
    conn: BoundPluginContribution<PluginCatalogConnectorContribution>,
    rawUrl: string
  ): Promise<void> {
    if (!conn.plugin.manifest.permissions.includes('network')) {
      throw new Error('通过 downloadUrl 下载书籍需要声明 "network" 权限');
    }
    // 用户运行时授权的域名（network.requestDomain）也算白名单，与宿主调用一致。
    assertPluginUrlPermitted(
      manifestWithDomains(conn.plugin.manifest, PluginDomainGrants.list(conn.plugin.manifest.id)), rawUrl);
    if (!conn.plugin.manifest.permissions.includes('network.lan') && PluginEngineHost.isInstalled()) {
      const resolver = PluginEngineHost.port().resolveHostAddresses;
      if (resolver) {
        const match = /^https?:\/\/([^/?#]+)/i.exec(rawUrl.trim());
        const host = match ? splitHostPort(match[1]).host : '';
        if (host && !isIpLiteralHost(host)) {
          try {
            const addrs = await resolver(host);
            const blocked = addrs.find((a: string) => isBlockedResolvedAddress(a));
            if (blocked) {
              throw new Error(`目标主机 "${host}" 解析到内网地址 ${blocked}（需声明 network.lan 权限）`);
            }
          } catch (err) {
            if (err instanceof Error && err.message.includes('network.lan')) throw err;
          }
        }
      }
    }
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

    const emptyData: Record<string, Object | null> = {};
    const dataObj: Record<string, Object | null> = (res.data && typeof res.data === 'object') ? res.data : emptyData;
    const ext = String(dataObj['format'] || item.format || 'epub').toLowerCase().replace(/^\./, '');
    const customName = typeof dataObj['fileName'] === 'string' && String(dataObj['fileName']).trim().length > 0
      ? sanitizeExportFileName(String(dataObj['fileName']), `${item.title}.${ext}`)
      : `${item.title}.${ext}`;

    let importSourcePath = '';
    let cleanupPath = '';

    const dataPathRaw = typeof dataObj['dataPath'] === 'string' ? String(dataObj['dataPath']).trim() : '';
    const downloadUrlRaw = typeof dataObj['downloadUrl'] === 'string' ? String(dataObj['downloadUrl']).trim() : '';

    if (dataPathRaw) {
      if (!conn.plugin.manifest.permissions.includes('storage')) {
        throw new Error('通过 dataPath 导入大文件需要声明 "storage" 权限');
      }
      const rel = normalizeSafePluginRelPath(dataPathRaw);
      if (!rel.startsWith('data/') || rel === 'data') {
        throw new Error('catalogConnectors 的 dataPath 仅限插件私有 data/ 目录');
      }
      const absPath = `${conn.plugin.installDir}/${rel}`;
      if (!fs.accessSync(absPath)) {
        throw new Error('插件指定的本地书籍文件不存在');
      }
      importSourcePath = absPath;
      if (dataObj['cleanup'] === true) {
        cleanupPath = absPath;
      }
    } else if (downloadUrlRaw) {
      await PluginCatalogBridge.assertDownloadUrlSafe(conn, downloadUrlRaw);
      const reqHeaders: Record<string, string> = {};
      if (dataObj['headers'] && typeof dataObj['headers'] === 'object') {
        const rawHeaders = dataObj['headers'] as Record<string, Object | null>;
        for (const k of Object.keys(rawHeaders)) {
          if (rawHeaders[k] !== null && rawHeaders[k] !== undefined) {
            reqHeaders[k] = String(rawHeaders[k]);
          }
        }
      }
      const client = new HttpClient(60000);
      const binResp = await client.executeBinary({
        url: downloadUrlRaw,
        method: 'GET',
        headers: reqHeaders,
        connectTimeout: 20000,
        readTimeout: 60000,
        cookieSource: `plugin://${pluginId}`
      });
      if (!binResp.success || !binResp.data || binResp.data.byteLength === 0) {
        throw new Error(binResp.error || `下载远程书籍失败 (HTTP ${binResp.statusCode})`);
      }
      if (binResp.finalUrl && binResp.finalUrl !== downloadUrlRaw) {
        await PluginCatalogBridge.assertDownloadUrlSafe(conn, binResp.finalUrl);
      }
      const tempFile = `${context.cacheDir}/plugin_cat_${Date.now()}.${ext}`;
      const fd = await fs.open(tempFile, fs.OpenMode.CREATE | fs.OpenMode.TRUNC | fs.OpenMode.WRITE_ONLY);
      try {
        const slice = binResp.data.buffer.slice(binResp.data.byteOffset, binResp.data.byteOffset + binResp.data.byteLength);
        await fs.write(fd.fd, slice);
      } finally {
        await fs.close(fd);
      }
      importSourcePath = tempFile;
      cleanupPath = tempFile;
    } else {
      const bytes = res.bytes;
      if (!bytes || bytes.byteLength === 0) {
        throw new Error('插件未返回有效的书籍文件字节流、downloadUrl 或 dataPath');
      }
      const tempFile = `${context.cacheDir}/plugin_cat_${Date.now()}.${ext}`;
      const fd = await fs.open(tempFile, fs.OpenMode.CREATE | fs.OpenMode.TRUNC | fs.OpenMode.WRITE_ONLY);
      try {
        const slice = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
        await fs.write(fd.fd, slice);
      } finally {
        await fs.close(fd);
      }
      importSourcePath = tempFile;
      cleanupPath = tempFile;
    }

    try {
      const fileItem = new LocalBookFile();
      fileItem.uri = fileUri.getUriFromPath(importSourcePath);
      fileItem.name = customName;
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
      if (cleanupPath) {
        try {
          if (fs.accessSync(cleanupPath)) fs.unlinkSync(cleanupPath);
        } catch (_) {}
      }
    }
  }
}
