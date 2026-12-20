import { PluginEngineHostPort } from './PluginHostPort';

/** qingye.cache：每插件 64 MiB 的文件缓存，满了淘汰最久没用的。不进备份，系统清缓存时可能整个消失。 */
export const PLUGIN_CACHE_LIMIT_BYTES: number = 64 * 1024 * 1024;
export const PLUGIN_CACHE_MAX_ENTRY_BYTES: number = 8 * 1024 * 1024;
const MAX_ENTRIES: number = 2000;
const INDEX_FILE: string = 'index.json';
const INDEX_FLUSH_DELAY_MS: number = 800;

interface CacheEntry {
  file: string;
  bytes: number;
  /** 0 表示不过期。 */
  expiresAt: number;
}

export interface PluginCacheUsage {
  bytes: number;
  limitBytes: number;
  keyCount: number;
}

class PluginCacheState {
  dir: string = '';
  /** 插入顺序就是使用顺序，最久没用的在最前。 */
  entries: Map<string, CacheEntry> = new Map();
  bytes: number = 0;
  flushTimer: ReturnType<typeof setTimeout> | null = null;
  closed: boolean = false;
}

/** 字符串按 UTF-8 写盘后的字节数。 */
function utf8Length(text: string): number {
  let bytes = text.length;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code < 0x80) continue;
    if (code < 0x800) {
      bytes++;
    } else if (code >= 0xd800 && code <= 0xdbff && i + 1 < text.length) {
      bytes += 2;
      i++;
    } else {
      bytes += 2;
    }
  }
  return bytes;
}

/**
 * 每个键一个文件，内容是值的 JSON；索引（键、文件名、大小、到期时间）在内存里，稍后合并落盘。
 * 写入总是用新文件名，写完才换索引，所以读到一半被改写、写到一半进程被杀都不会留下半截内容；
 * 索引里没有的文件在下次载入时删掉。
 */
export class PluginFileCache {
  private readonly port: PluginEngineHostPort;
  private readonly states: Map<string, Promise<PluginCacheState>> = new Map();
  private sequence: number = 0;

  constructor(port: PluginEngineHostPort) {
    this.port = port;
  }

  /** 值的 JSON；没有、已过期或文件已被清掉时为 null。 */
  async get(pluginId: string, key: string): Promise<string | null> {
    const state = await this.state(pluginId);
    const entry = state.entries.get(key);
    if (!entry) return null;
    if (entry.expiresAt > 0 && entry.expiresAt <= Date.now()) {
      await this.drop(state, [key]);
      return null;
    }
    state.entries.delete(key);
    state.entries.set(key, entry);
    try {
      const text = await this.port.readFileText(`${state.dir}/${entry.file}`);
      JSON.parse(text);
      return text;
    } catch (_) {
      // 读的时候正好被改写：用新的那份；否则是文件没了或坏了。
      const latest = state.entries.get(key);
      if (latest && latest !== entry) return this.get(pluginId, key);
      if (latest) await this.drop(state, [key]);
      return null;
    }
  }

  async set(pluginId: string, key: string, valueJson: string, expiresAt: number): Promise<void> {
    const bytes = utf8Length(valueJson);
    if (bytes > PLUGIN_CACHE_MAX_ENTRY_BYTES) {
      throw new Error(`cache 单个值超过 ${PLUGIN_CACHE_MAX_ENTRY_BYTES / 1024 / 1024} MiB 上限`);
    }
    const state = await this.state(pluginId);
    const file = `${Date.now().toString(36)}_${(this.sequence++).toString(36)}.json`;
    // 系统可能在运行期间清过缓存目录。
    await this.port.mkdirs(state.dir);
    await this.port.writeFileText(`${state.dir}/${file}`, valueJson);
    if (state.closed) {
      await this.removeFile(state, file);
      return;
    }
    const previous = state.entries.get(key);
    if (previous) {
      state.entries.delete(key);
      state.bytes -= previous.bytes;
    }
    state.entries.set(key, { file, bytes, expiresAt });
    state.bytes += bytes;
    this.scheduleFlush(state);
    if (previous) await this.removeFile(state, previous.file);
    await this.evict(state);
  }

  async delete(pluginId: string, keys: string[]): Promise<number> {
    const state = await this.state(pluginId);
    return this.drop(state, keys);
  }

  async clear(pluginId: string, prefix: string): Promise<number> {
    const state = await this.state(pluginId);
    return this.drop(state, Array.from(state.entries.keys()).filter((key: string): boolean => key.startsWith(prefix)));
  }

  async usage(pluginId: string): Promise<PluginCacheUsage> {
    const state = await this.state(pluginId);
    await this.drop(state, this.expiredKeys(state));
    return { bytes: state.bytes, limitBytes: PLUGIN_CACHE_LIMIT_BYTES, keyCount: state.entries.size };
  }

  /** 插件卸载：整个目录删掉，还没落盘的索引作废。 */
  async forget(pluginId: string): Promise<void> {
    const loading = this.states.get(pluginId);
    this.states.delete(pluginId);
    if (loading) {
      const state = await loading;
      state.closed = true;
      if (state.flushTimer !== null) clearTimeout(state.flushTimer);
      state.flushTimer = null;
    }
    const dir = this.directory(pluginId);
    if (dir && await this.port.exists(dir)) await this.port.removePath(dir);
  }

  private directory(pluginId: string): string {
    return this.port.pluginCacheDir ? this.port.pluginCacheDir(pluginId) : '';
  }

  private state(pluginId: string): Promise<PluginCacheState> {
    let state = this.states.get(pluginId);
    if (!state) {
      state = this.load(pluginId);
      this.states.set(pluginId, state);
      state.catch((): void => {
        this.states.delete(pluginId);
      });
    }
    return state;
  }

  private async load(pluginId: string): Promise<PluginCacheState> {
    const state = new PluginCacheState();
    state.dir = this.directory(pluginId);
    if (!state.dir) throw new Error('当前环境不支持 qingye.cache');
    await this.port.mkdirs(state.dir);
    const files = new Set(await this.port.listDir(state.dir));
    if (files.has(INDEX_FILE)) {
      try {
        const rows = JSON.parse(await this.port.readFileText(`${state.dir}/${INDEX_FILE}`)) as Object[][];
        for (const row of rows) {
          const key = String(row[0]);
          const entry: CacheEntry = { file: String(row[1]), bytes: Number(row[2]) || 0, expiresAt: Number(row[3]) || 0 };
          if (!files.has(entry.file) || entry.file === INDEX_FILE || state.entries.has(key)) continue;
          files.delete(entry.file);
          state.entries.set(key, entry);
          state.bytes += entry.bytes;
        }
      } catch (_) {
        state.entries.clear();
        state.bytes = 0;
        for (const name of await this.port.listDir(state.dir)) files.add(name);
      }
    }
    files.delete(INDEX_FILE);
    for (const orphan of Array.from(files)) await this.removeFile(state, orphan);
    return state;
  }

  private expiredKeys(state: PluginCacheState): string[] {
    const now = Date.now();
    const out: string[] = [];
    state.entries.forEach((entry: CacheEntry, key: string): void => {
      if (entry.expiresAt > 0 && entry.expiresAt <= now) out.push(key);
    });
    return out;
  }

  private async evict(state: PluginCacheState): Promise<void> {
    if (state.bytes <= PLUGIN_CACHE_LIMIT_BYTES && state.entries.size <= MAX_ENTRIES) return;
    await this.drop(state, this.expiredKeys(state));
    const victims: string[] = [];
    let bytes = state.bytes;
    let count = state.entries.size;
    for (const key of Array.from(state.entries.keys())) {
      if (bytes <= PLUGIN_CACHE_LIMIT_BYTES && count <= MAX_ENTRIES) break;
      bytes -= state.entries.get(key)!.bytes;
      count--;
      victims.push(key);
    }
    await this.drop(state, victims);
  }

  private async drop(state: PluginCacheState, keys: string[]): Promise<number> {
    const files: string[] = [];
    for (const key of keys) {
      const entry = state.entries.get(key);
      if (!entry) continue;
      state.entries.delete(key);
      state.bytes -= entry.bytes;
      files.push(entry.file);
    }
    if (files.length > 0) this.scheduleFlush(state);
    for (const file of files) await this.removeFile(state, file);
    return files.length;
  }

  private async removeFile(state: PluginCacheState, file: string): Promise<void> {
    try {
      await this.port.removePath(`${state.dir}/${file}`);
    } catch (_) {}
  }

  private scheduleFlush(state: PluginCacheState): void {
    if (state.flushTimer !== null || state.closed) return;
    state.flushTimer = setTimeout((): void => {
      state.flushTimer = null;
      if (state.closed) return;
      const rows: (string | number)[][] = [];
      state.entries.forEach((entry: CacheEntry, key: string): void => {
        rows.push([key, entry.file, entry.bytes, entry.expiresAt]);
      });
      this.port.mkdirs(state.dir)
        .then((): Promise<void> => this.port.writeFileText(`${state.dir}/${INDEX_FILE}`, JSON.stringify(rows)))
        .catch((): void => {});
    }, INDEX_FLUSH_DELAY_MS);
  }
}
