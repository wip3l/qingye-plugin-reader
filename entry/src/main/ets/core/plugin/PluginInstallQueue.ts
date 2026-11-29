/** 一次最多允许选择的本地插件包数量。 */
export const PLUGIN_IMPORT_MAX_FILES: number = 50;

export interface PluginBatchFailure {
  fileName: string;
  reason: string;
}

export interface PluginBatchProgress {
  active: boolean;
  isBatch: boolean;
  total: number;
  currentIndex: number;
  remainingAfterCurrent: number;
  currentUri: string;
  currentFileName: string;
  installedCount: number;
  upgradedCount: number;
  skippedCount: number;
  failedCount: number;
}

export interface PluginBatchSummary {
  total: number;
  installedCount: number;
  upgradedCount: number;
  skippedCount: number;
  failedCount: number;
  abortedCount: number;
  failures: PluginBatchFailure[];
}

export interface NormalizedPluginImportUris {
  accepted: string[];
  truncatedCount: number;
}

export function extractPluginFileName(uri: string): string {
  const trimmed = (uri || '').trim();
  if (!trimmed) return '未知插件包';
  const queryIdx = trimmed.indexOf('?');
  const withoutQuery = queryIdx >= 0 ? trimmed.substring(0, queryIdx) : trimmed;
  const normalized = withoutQuery.replace(/\\/g, '/');
  const lastSlash = normalized.lastIndexOf('/');
  const rawName = lastSlash >= 0 ? normalized.substring(lastSlash + 1) : normalized;
  if (!rawName) return '未知插件包';
  try {
    return decodeURIComponent(rawName);
  } catch (_) {
    return rawName;
  }
}

export function normalizePluginImportUris(
  uris: string[],
  maxFiles: number = PLUGIN_IMPORT_MAX_FILES
): NormalizedPluginImportUris {
  const limit = maxFiles > 0 ? maxFiles : PLUGIN_IMPORT_MAX_FILES;
  const deduped: string[] = [];
  const seen: Set<string> = new Set();
  for (let i = 0; i < uris.length; i++) {
    const uri = (uris[i] || '').trim();
    if (!uri || seen.has(uri)) continue;
    seen.add(uri);
    deduped.push(uri);
  }
  if (deduped.length <= limit) {
    return { accepted: deduped, truncatedCount: 0 };
  }
  return {
    accepted: deduped.slice(0, limit),
    truncatedCount: deduped.length - limit
  };
}

export function formatBatchSummaryMessage(summary: PluginBatchSummary): string {
  if (
    summary.installedCount === 0 &&
    summary.upgradedCount === 0 &&
    summary.skippedCount === 0 &&
    summary.failedCount === 0 &&
    summary.abortedCount > 0
  ) {
    return '已取消批量安装';
  }
  const parts: string[] = [];
  if (summary.installedCount > 0) parts.push(`安装 ${summary.installedCount} 个`);
  if (summary.upgradedCount > 0) parts.push(`升级 ${summary.upgradedCount} 个`);
  if (summary.skippedCount > 0) parts.push(`跳过 ${summary.skippedCount} 个`);
  if (summary.failedCount > 0) parts.push(`失败 ${summary.failedCount} 个`);
  if (summary.abortedCount > 0) parts.push(`取消 ${summary.abortedCount} 个`);
  const prefix = summary.abortedCount > 0 ? '批量安装已停止：' : '批量安装完成：';
  if (parts.length === 0) return '批量安装完成';
  return `${prefix}${parts.join('，')}`;
}

export function formatBatchFailureDetails(failures: PluginBatchFailure[], maxVisible: number = 8): string {
  if (failures.length === 0) return '';
  const limit = maxVisible > 0 ? maxVisible : 8;
  const lines: string[] = [];
  const count = Math.min(failures.length, limit);
  for (let i = 0; i < count; i++) {
    const item = failures[i];
    lines.push(`• ${item.fileName}：${item.reason}`);
  }
  if (failures.length > limit) {
    lines.push(`…另外还有 ${failures.length - limit} 个失败`);
  }
  return lines.join('\n');
}

/**
 * 顺序安装队列：支持单选与多选（最多 50 个）插件包的逐项校验与依次确认。
 */
export class PluginInstallQueue {
  private pending: string[] = [];
  private active: boolean = false;
  private isBatch: boolean = false;
  private total: number = 0;
  private currentIndex: number = 0;
  private currentUri: string = '';
  private currentFileName: string = '';
  private installedCount: number = 0;
  private upgradedCount: number = 0;
  private skippedCount: number = 0;
  private failedCount: number = 0;
  private failures: PluginBatchFailure[] = [];

  start(uris: string[], maxFiles: number = PLUGIN_IMPORT_MAX_FILES): NormalizedPluginImportUris {
    const normalized = normalizePluginImportUris(uris, maxFiles);
    this.pending = normalized.accepted.slice();
    this.active = normalized.accepted.length > 0;
    this.isBatch = normalized.accepted.length > 1;
    this.total = normalized.accepted.length;
    this.currentIndex = 0;
    this.currentUri = '';
    this.currentFileName = '';
    this.installedCount = 0;
    this.upgradedCount = 0;
    this.skippedCount = 0;
    this.failedCount = 0;
    this.failures = [];
    return normalized;
  }

  enqueue(uris: string[], maxFiles: number = PLUGIN_IMPORT_MAX_FILES): NormalizedPluginImportUris {
    if (!this.active) {
      return this.start(uris, maxFiles);
    }
    const limit = maxFiles > 0 ? maxFiles : PLUGIN_IMPORT_MAX_FILES;
    const remainingCapacity = Math.max(0, limit - this.total);
    const filtered: string[] = [];
    const seen: Set<string> = new Set();
    if (this.currentUri) seen.add(this.currentUri);
    for (let i = 0; i < this.pending.length; i++) {
      seen.add(this.pending[i]);
    }
    for (let i = 0; i < uris.length; i++) {
      const uri = (uris[i] || '').trim();
      if (!uri || seen.has(uri)) continue;
      seen.add(uri);
      filtered.push(uri);
    }
    const accepted = filtered.slice(0, remainingCapacity);
    const truncatedCount = Math.max(0, filtered.length - accepted.length);
    for (let i = 0; i < accepted.length; i++) {
      this.pending.push(accepted[i]);
    }
    this.total += accepted.length;
    if (this.total > 1) {
      this.isBatch = true;
    }
    return { accepted, truncatedCount };
  }

  isActive(): boolean {
    return this.active;
  }

  isBatchMode(): boolean {
    return this.isBatch;
  }

  hasMorePending(): boolean {
    return this.pending.length > 0;
  }

  takeNext(): PluginBatchProgress | null {
    if (!this.active || this.pending.length === 0) {
      this.currentUri = '';
      this.currentFileName = '';
      return null;
    }
    const nextUri = this.pending.shift() as string;
    this.currentIndex++;
    this.currentUri = nextUri;
    this.currentFileName = extractPluginFileName(nextUri);
    return this.snapshot();
  }

  recordInstalled(isUpgrade: boolean): void {
    if (isUpgrade) {
      this.upgradedCount++;
    } else {
      this.installedCount++;
    }
    this.currentUri = '';
    this.currentFileName = '';
  }

  recordSkipped(): void {
    this.skippedCount++;
    this.currentUri = '';
    this.currentFileName = '';
  }

  recordFailed(fileName: string, reason: string): void {
    this.failedCount++;
    this.failures.push({
      fileName: fileName || this.currentFileName || '未知插件包',
      reason: reason || '未知错误'
    });
    this.currentUri = '';
    this.currentFileName = '';
  }

  abortRemaining(includeCurrent: boolean): PluginBatchSummary {
    const abortedCount = this.pending.length + (includeCurrent && this.currentUri ? 1 : 0);
    const summary: PluginBatchSummary = {
      total: this.total,
      installedCount: this.installedCount,
      upgradedCount: this.upgradedCount,
      skippedCount: this.skippedCount,
      failedCount: this.failedCount,
      abortedCount,
      failures: this.failures.slice()
    };
    this.reset();
    return summary;
  }

  finish(): PluginBatchSummary {
    const summary: PluginBatchSummary = {
      total: this.total,
      installedCount: this.installedCount,
      upgradedCount: this.upgradedCount,
      skippedCount: this.skippedCount,
      failedCount: this.failedCount,
      abortedCount: 0,
      failures: this.failures.slice()
    };
    this.reset();
    return summary;
  }

  snapshot(): PluginBatchProgress {
    return {
      active: this.active,
      isBatch: this.isBatch,
      total: this.total,
      currentIndex: this.currentIndex,
      remainingAfterCurrent: this.pending.length,
      currentUri: this.currentUri,
      currentFileName: this.currentFileName,
      installedCount: this.installedCount,
      upgradedCount: this.upgradedCount,
      skippedCount: this.skippedCount,
      failedCount: this.failedCount
    };
  }

  private reset(): void {
    this.pending = [];
    this.active = false;
    this.isBatch = false;
    this.total = 0;
    this.currentIndex = 0;
    this.currentUri = '';
    this.currentFileName = '';
    this.installedCount = 0;
    this.upgradedCount = 0;
    this.skippedCount = 0;
    this.failedCount = 0;
    this.failures = [];
  }
}
