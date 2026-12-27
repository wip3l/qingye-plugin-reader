/** 选中的文件夹里要导入的一个文件，path 是相对所选文件夹的路径。 */
export class PluginFolderFile {
  path: string = '';
  size: number = 0;
}

export class PluginFolderSkip {
  path: string = '';
  /** size：单个太大；total：合计超了；count：数量超了。 */
  reason: string = '';
}

export class PluginFolderStat {
  directory: boolean = false;
  size: number = 0;
}

export interface PluginFolderReader {
  list(path: string): Promise<string[]>;
  stat(path: string): Promise<PluginFolderStat>;
}

export class PluginFolderLimits {
  extensions: string[] = [];
  maxFiles: number = 0;
  maxBytes: number = 0;
  maxTotalBytes: number = 0;
}

/** 翻一个文件夹，挑出要导入的文件：先按文件夹和文件名排好，再按数量与大小取，结果与系统列目录的顺序无关。 */
export class PluginFolderScan {
  static readonly MAX_DEPTH: number = 5;
  static readonly MAX_ENTRIES: number = 5000;

  files: PluginFolderFile[] = [];
  skipped: PluginFolderSkip[] = [];
  /** 文件夹太深、东西太多或有子文件夹打不开，没有看全。 */
  truncated: boolean = false;
  private entries: number = 0;
  private total: number = 0;

  static async run(root: string, reader: PluginFolderReader, limits: PluginFolderLimits): Promise<PluginFolderScan> {
    const scan = new PluginFolderScan();
    await scan.visit(await reader.list(root), root, '', 1, reader, limits);
    return scan;
  }

  private async visit(names: string[], root: string, parent: string, depth: number, reader: PluginFolderReader,
    limits: PluginFolderLimits): Promise<void> {
    const sorted = names.filter((name: string): boolean => !!name && !name.startsWith('.'))
      .sort((a: string, b: string): number => a.localeCompare(b, 'zh-CN', { numeric: true }));
    const folders: string[] = [];
    for (const name of sorted) {
      if (this.entries >= PluginFolderScan.MAX_ENTRIES) {
        this.truncated = true;
        return;
      }
      this.entries++;
      const path = parent ? `${parent}/${name}` : name;
      let stat: PluginFolderStat;
      try {
        stat = await reader.stat(`${root}/${path}`);
      } catch (_) {
        this.truncated = true;
        continue;
      }
      if (stat.directory) {
        folders.push(path);
      } else {
        this.take(path, name, stat.size, limits);
      }
    }
    for (const folder of folders) {
      if (depth >= PluginFolderScan.MAX_DEPTH) {
        this.truncated = true;
        return;
      }
      let children: string[] = [];
      try {
        children = await reader.list(`${root}/${folder}`);
      } catch (_) {
        this.truncated = true;
        continue;
      }
      await this.visit(children, root, folder, depth + 1, reader, limits);
    }
  }

  private take(path: string, name: string, size: number, limits: PluginFolderLimits): void {
    const dot = name.lastIndexOf('.');
    if (limits.extensions.length > 0 && !limits.extensions.includes(dot >= 0 ? name.slice(dot + 1).toLowerCase() : '')) return;
    const reason = size > limits.maxBytes ? 'size' : this.files.length >= limits.maxFiles ? 'count' :
      this.total + size > limits.maxTotalBytes ? 'total' : '';
    if (reason) {
      const skip = new PluginFolderSkip();
      skip.path = path;
      skip.reason = reason;
      this.skipped.push(skip);
      return;
    }
    const file = new PluginFolderFile();
    file.path = path;
    file.size = size;
    this.files.push(file);
    this.total += size;
  }
}
