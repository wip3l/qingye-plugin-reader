import {
  HostCallResult,
  PluginHostDispatcher,
  PluginKvKeyInfo,
  PluginLogEntry,
  PluginNetworkTrace
} from '../host/PluginCapabilityGuard';
import { PluginAudioTrackSourceUpdate, PluginEngineHost } from '../host/PluginHostPort';
import {
  PluginInstallPreview,
  PluginPackageInstaller
} from '../package/PluginPackageInstaller';
import { evaluateInstallTrust, PluginInstallBaseline } from '../package/PluginTrustPolicy';
import {
  PluginInvocationRecord,
  PluginInvokeOptions,
  PluginInvokeResult,
  PluginRuntimeMetrics,
  PluginSessionPool
} from '../runtime/PluginSessionPool';
import {
  getManifestContentSources,
  normalizePluginSettings,
  PluginAccountManagerContribution,
  PluginAiColorManagerContribution,
  PluginAiSubtitleManagerContribution,
  PluginAiSuperResManagerContribution,
  PluginAiTranslateManagerContribution,
  PluginBookCardContribution,
  PluginCastManagerContribution,
  PluginCatalogConnectorContribution,
  PluginContentProcessorContribution,
  PluginExporterContribution,
  PluginEyeTurnManagerContribution,
  PluginFormatImporterContribution,
  PluginHomeTabContribution,
  PluginInteractionContribution,
  PluginManifest,
  PluginMimoManagerContribution,
  PluginReaderActionContribution,
  PluginReaderEventName,
  PluginReaderEventsContribution,
  PluginSettingValue,
  PluginSourceManagerContribution,
  PluginSyncManagerContribution,
  PluginSubtitleContribution,
  PluginTicketStyleContribution,
  PluginToolContribution,
  PluginTranslationContribution,
  PluginTtsContribution,
  requiresWebParseGate,
  validatePluginManifest
} from '../spec/PluginManifest';

export type PluginSortMode = 'custom' | 'updated' | 'installed' | 'name';

export interface PluginSortPreference {
  mode: PluginSortMode;
  ascending: boolean;
}

export interface InstalledPluginRecord {
  manifest: PluginManifest;
  installDir: string;
  enabled: boolean;
  installedAt: number;
  updatedAt: number;
  settings: Record<string, PluginSettingValue>;
  /** 首次安装时绑定的签名者指纹；未签名为空串。之后的升级必须来自同一签名者。 */
  signer: string;
  /** 手动排序权重（越小越靠前）。 */
  sortOrder: number;
  /** 用户自定义分组名；空串表示未分组。 */
  group: string;
}

interface PersistedRegistryState {
  version: number;
  sortMode?: PluginSortMode;
  sortAscending?: boolean;
  customGroups?: string[];
  plugins: {
    manifest: PluginManifest;
    installDir: string;
    enabled: boolean;
    installedAt: number;
    updatedAt: number;
    settings: Record<string, PluginSettingValue>;
    signer?: string;
    sortOrder?: number;
    group?: string;
  }[];
}

export interface BoundPluginContribution<T> {
  plugin: InstalledPluginRecord;
  contribution: T;
}

export type PluginRegistryListener = (revision: number) => void;

export class PluginRegistry {
  private static instance: PluginRegistry | null = null;
  private records: Map<string, InstalledPluginRecord> = new Map();
  private customGroups: string[] = [];
  private sortMode: PluginSortMode = 'updated';
  private sortAscending: boolean = false;
  private dispatcher: PluginHostDispatcher | null = null;
  private pool: PluginSessionPool | null = null;
  private initialized: boolean = false;
  private initPromise: Promise<void> | null = null;
  /** 每次从持久化加载清单加一；后台影子书源同步据此判断自己是否已过期。 */
  private loadGeneration: number = 0;
  private revision: number = 1;
  private listeners: Set<PluginRegistryListener> = new Set();

  static getInstance(): PluginRegistry {
    if (!PluginRegistry.instance) {
      PluginRegistry.instance = new PluginRegistry();
    }
    return PluginRegistry.instance;
  }

  static resetForTests(): void {
    PluginRegistry.instance = null;
  }

  getRevision(): number {
    return this.revision;
  }

  /** 已从持久化读完插件清单（不含后台影子书源同步）。 */
  isInitialized(): boolean {
    return this.initialized;
  }

  subscribe(listener: PluginRegistryListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  /**
   * 宿主侧的启用门槛变了（如在线内容须知的确认状态）：listEnabled() 的结果随之变化，
   * 按插件清单变化通知订阅方，底栏插件页签等按版本号缓存的结果才会重算。清单还没读完时不通知，读完会通知一次。
   */
  notifyEnabledGateChanged(): void {
    if (!this.initialized) return;
    this.bumpRevision();
  }

  /** 影子书源在登记表之外被补回：让书源、发现等页面重新读一遍。 */
  notifySourcesChanged(): void {
    this.bumpRevision();
  }

  private bumpRevision(): void {
    this.revision++;
    for (const fn of this.listeners) {
      try {
        fn(this.revision);
      } catch (_) {}
    }
  }

  private ensureRuntime(): { dispatcher: PluginHostDispatcher; pool: PluginSessionPool } {
    if (!this.dispatcher || !this.pool) {
      const port = PluginEngineHost.port();
      this.dispatcher = new PluginHostDispatcher(
        port,
        (pluginId: string) => this.getSettings(pluginId),
        async (pluginId: string, key: string, val: unknown) => {
          await this.updateSettingValue(pluginId, key, val);
        }
      );
      this.pool = new PluginSessionPool(this.dispatcher);
    }
    return { dispatcher: this.dispatcher, pool: this.pool };
  }

  async ensureInitialized(): Promise<void> {
    if (this.initialized) return;
    if (this.initPromise) return this.initPromise;
    this.initPromise = this.loadFromPersistence().finally(() => {
      this.initPromise = null;
    });
    return this.initPromise;
  }

  /** 数据备份恢复后重新从持久化存储加载已安装插件清单与设置。 */
  async reloadFromPersistence(): Promise<void> {
    if (this.pool) {
      for (const id of this.records.keys()) {
        this.pool.releasePlugin(id);
      }
    }
    if (this.dispatcher) this.dispatcher.forgetAllKv();
    this.initialized = false;
    await this.ensureInitialized();
  }

  private async loadFromPersistence(): Promise<void> {
    const port = PluginEngineHost.port();
    await port.mkdirs(port.pluginsRootDir());
    const raw = await port.loadRegistryJson();
    this.records.clear();
    this.customGroups = [];
    this.sortMode = 'updated';
    this.sortAscending = false;
    if (raw) {
      try {
        const parsed = JSON.parse(raw) as PersistedRegistryState;
        if (parsed) {
          if (parsed.sortMode === 'custom' || parsed.sortMode === 'updated' ||
            parsed.sortMode === 'installed' || parsed.sortMode === 'name') {
            this.sortMode = parsed.sortMode;
          }
          if (typeof parsed.sortAscending === 'boolean') {
            this.sortAscending = parsed.sortAscending;
          }
          if (Array.isArray(parsed.customGroups)) {
            for (const g of parsed.customGroups) {
              const name = this.normalizeGroupName(g);
              if (name && !this.customGroups.includes(name)) {
                this.customGroups.push(name);
              }
            }
          }
        }
        if (parsed && Array.isArray(parsed.plugins)) {
          const loaded: InstalledPluginRecord[] = [];
          let hasMissingOrder = false;
          for (const item of parsed.plugins) {
            try {
              const manifest = validatePluginManifest(item.manifest);
              if (await port.exists(item.installDir)) {
                const group = this.normalizeGroupName(item.group);
                if (group && !this.customGroups.includes(group)) {
                  this.customGroups.push(group);
                }
                const orderValid = typeof item.sortOrder === 'number' && Number.isFinite(item.sortOrder);
                if (!orderValid) hasMissingOrder = true;
                loaded.push({
                  manifest,
                  installDir: item.installDir,
                  enabled: Boolean(item.enabled),
                  installedAt: Number(item.installedAt) || Date.now(),
                  updatedAt: Number(item.updatedAt) || Date.now(),
                  settings: normalizePluginSettings(manifest, item.settings),
                  signer: typeof item.signer === 'string' ? item.signer : '',
                  sortOrder: orderValid ? Number(item.sortOrder) : Number.MAX_SAFE_INTEGER,
                  group
                });
              }
            } catch (_) {}
          }
          if (hasMissingOrder) {
            const byUpdated = loaded.slice().sort((a, b) => b.updatedAt - a.updatedAt);
            let nextOrder = 0;
            for (const rec of loaded) {
              if (rec.sortOrder !== Number.MAX_SAFE_INTEGER && rec.sortOrder >= nextOrder) {
                nextOrder = rec.sortOrder + 1;
              }
            }
            for (const rec of byUpdated) {
              if (rec.sortOrder === Number.MAX_SAFE_INTEGER) {
                rec.sortOrder = nextOrder++;
              }
            }
          }
          for (const rec of loaded) {
            this.records.set(rec.manifest.id, rec);
          }
        }
      } catch (_) {}
    }
    this.initialized = true;
    // 先通知界面插件清单已就绪：底栏插件页签、轻应用等不必等影子书源写库。
    // 书源多时逐个同步可能很慢，若把通知压到同步之后，冷启动时首页会一直拿着空的插件清单。
    this.bumpRevision();
    const generation = ++this.loadGeneration;
    this.syncShadowSourcesInBackground(generation).catch(() => {});
  }

  /** 单个插件影子书源同步的最长等待；超时只是不再等它，不影响其余插件和界面。 */
  static readonly SHADOW_SYNC_TIMEOUT_MS: number = 15000;

  /**
   * 启动后在后台逐个同步带 contentSources 插件的影子书源。每个插件单独限时、单独兜错；
   * 同步时取插件当下的启用状态。期间若重新加载了清单（恢复备份等），旧的一轮直接作废。
   */
  private async syncShadowSourcesInBackground(generation: number): Promise<void> {
    const port = PluginEngineHost.port();
    const ids = Array.from(this.records.keys());
    let changed = false;
    for (const id of ids) {
      if (generation !== this.loadGeneration) return;
      const rec = this.records.get(id);
      if (!rec || getManifestContentSources(rec.manifest).length === 0) continue;
      try {
        const result = await PluginRegistry.withTimeout(
          port.syncShadowBookSource(rec.manifest, rec.enabled),
          PluginRegistry.SHADOW_SYNC_TIMEOUT_MS
        );
        if (result !== false) changed = true;
      } catch (_) {}
    }
    if (changed && generation === this.loadGeneration) {
      this.bumpRevision();
    }
  }

  /** 超时返回 false（视作没有改动），原 Promise 继续在后台跑完。 */
  private static withTimeout(task: Promise<boolean>, ms: number): Promise<boolean> {
    return new Promise<boolean>((resolve, reject) => {
      const timer = setTimeout(() => resolve(false), ms);
      task.then((value) => {
        clearTimeout(timer);
        resolve(value);
      }, (err: Object) => {
        clearTimeout(timer);
        reject(err);
      });
    });
  }

  private normalizeGroupName(raw: unknown): string {
    if (typeof raw !== 'string') return '';
    const clean = raw.trim();
    return clean.length > 20 ? clean.slice(0, 20) : clean;
  }

  private nextTopSortOrder(): number {
    if (this.records.size === 0) return 0;
    let min = Number.MAX_SAFE_INTEGER;
    for (const rec of this.records.values()) {
      if (rec.sortOrder < min) min = rec.sortOrder;
    }
    return min === Number.MAX_SAFE_INTEGER ? 0 : min - 1;
  }

  private async persist(): Promise<void> {
    const port = PluginEngineHost.port();
    const state: PersistedRegistryState = {
      version: 1,
      sortMode: this.sortMode,
      sortAscending: this.sortAscending,
      customGroups: this.customGroups.slice(),
      plugins: Array.from(this.records.values()).map((r) => ({
        manifest: r.manifest,
        installDir: r.installDir,
        enabled: r.enabled,
        installedAt: r.installedAt,
        updatedAt: r.updatedAt,
        settings: r.settings,
        signer: r.signer,
        sortOrder: r.sortOrder,
        group: r.group
      }))
    };
    await port.saveRegistryJson(JSON.stringify(state));
  }

  getSortPreference(): PluginSortPreference {
    return {
      mode: this.sortMode,
      ascending: this.sortAscending
    };
  }

  async setSortPreference(mode: PluginSortMode, ascending?: boolean): Promise<void> {
    await this.ensureInitialized();
    this.sortMode = mode;
    if (typeof ascending === 'boolean') {
      this.sortAscending = ascending;
    } else if (mode === 'name') {
      this.sortAscending = true;
    } else if (mode === 'custom') {
      this.sortAscending = true;
    } else {
      this.sortAscending = false;
    }
    await this.persist();
    this.bumpRevision();
  }

  getCustomGroups(): string[] {
    return this.customGroups.slice();
  }

  async createCustomGroup(rawName: string): Promise<string> {
    await this.ensureInitialized();
    const name = this.normalizeGroupName(rawName);
    if (!name) {
      throw new Error('分组名称不能为空');
    }
    if (!this.customGroups.includes(name)) {
      this.customGroups.push(name);
      await this.persist();
      this.bumpRevision();
    }
    return name;
  }

  async renameCustomGroup(oldName: string, rawNewName: string): Promise<string> {
    await this.ensureInitialized();
    const prev = this.normalizeGroupName(oldName);
    const next = this.normalizeGroupName(rawNewName);
    if (!prev || !next) {
      throw new Error('分组名称不能为空');
    }
    if (prev === next) return next;
    if (this.customGroups.includes(next)) {
      throw new Error(`分组「${next}」已存在`);
    }
    const idx = this.customGroups.indexOf(prev);
    if (idx >= 0) {
      this.customGroups[idx] = next;
    } else {
      this.customGroups.push(next);
    }
    for (const rec of this.records.values()) {
      if (rec.group === prev) {
        rec.group = next;
      }
    }
    await this.persist();
    this.bumpRevision();
    return next;
  }

  async deleteCustomGroup(groupName: string): Promise<void> {
    await this.ensureInitialized();
    const target = this.normalizeGroupName(groupName);
    if (!target) return;
    this.customGroups = this.customGroups.filter((g) => g !== target);
    for (const rec of this.records.values()) {
      if (rec.group === target) {
        rec.group = '';
      }
    }
    await this.persist();
    this.bumpRevision();
  }

  async setPluginGroup(pluginId: string, rawGroup: string): Promise<void> {
    await this.ensureInitialized();
    const rec = this.records.get(pluginId);
    if (!rec) return;
    const nextGroup = this.normalizeGroupName(rawGroup);
    if (nextGroup && !this.customGroups.includes(nextGroup)) {
      this.customGroups.push(nextGroup);
    }
    rec.group = nextGroup;
    await this.persist();
    this.bumpRevision();
  }

  async reorderPlugins(orderedIds: string[]): Promise<void> {
    await this.ensureInitialized();
    const current = this.listAll();
    const seen: Set<string> = new Set();
    const merged: InstalledPluginRecord[] = [];
    for (const id of orderedIds) {
      const rec = this.records.get(id);
      if (rec && !seen.has(id)) {
        seen.add(id);
        merged.push(rec);
      }
    }
    for (const rec of current) {
      if (!seen.has(rec.manifest.id)) {
        seen.add(rec.manifest.id);
        merged.push(rec);
      }
    }
    for (let i = 0; i < merged.length; i++) {
      merged[i].sortOrder = i;
    }
    this.sortMode = 'custom';
    this.sortAscending = true;
    await this.persist();
    this.bumpRevision();
  }

  async movePluginToTop(pluginId: string): Promise<void> {
    await this.ensureInitialized();
    if (!this.records.has(pluginId)) return;
    const ids = this.listAll().map((r) => r.manifest.id);
    const next = [pluginId, ...ids.filter((id) => id !== pluginId)];
    await this.reorderPlugins(next);
  }

  async movePluginByStep(pluginId: string, delta: number, scopedIds?: string[]): Promise<void> {
    await this.ensureInitialized();
    if (!this.records.has(pluginId) || delta === 0) return;
    const fullIds = this.listAll().map((r) => r.manifest.id);
    if (!scopedIds || scopedIds.length === 0) {
      const idx = fullIds.indexOf(pluginId);
      const target = idx + delta;
      if (idx < 0 || target < 0 || target >= fullIds.length) return;
      const item = fullIds[idx];
      fullIds.splice(idx, 1);
      fullIds.splice(target, 0, item);
      await this.reorderPlugins(fullIds);
      return;
    }
    const scopeIdx = scopedIds.indexOf(pluginId);
    const scopeTarget = scopeIdx + delta;
    if (scopeIdx < 0 || scopeTarget < 0 || scopeTarget >= scopedIds.length) return;
    const neighborId = scopedIds[scopeTarget];
    const fullA = fullIds.indexOf(pluginId);
    const fullB = fullIds.indexOf(neighborId);
    if (fullA < 0 || fullB < 0) return;
    fullIds[fullA] = neighborId;
    fullIds[fullB] = pluginId;
    await this.reorderPlugins(fullIds);
  }

  listAll(): InstalledPluginRecord[] {
    const arr = Array.from(this.records.values());
    const asc = this.sortAscending;
    if (this.sortMode === 'custom') {
      return arr.sort((a, b) => {
        if (a.sortOrder !== b.sortOrder) return a.sortOrder - b.sortOrder;
        return b.updatedAt - a.updatedAt;
      });
    }
    if (this.sortMode === 'installed') {
      return arr.sort((a, b) => {
        const diff = asc ? (a.installedAt - b.installedAt) : (b.installedAt - a.installedAt);
        return diff !== 0 ? diff : a.manifest.id.localeCompare(b.manifest.id);
      });
    }
    if (this.sortMode === 'name') {
      return arr.sort((a, b) => {
        const cmp = a.manifest.name.localeCompare(b.manifest.name, 'zh-CN');
        const diff = asc ? cmp : -cmp;
        return diff !== 0 ? diff : a.manifest.id.localeCompare(b.manifest.id);
      });
    }
    return arr.sort((a, b) => {
      const diff = asc ? (a.updatedAt - b.updatedAt) : (b.updatedAt - a.updatedAt);
      return diff !== 0 ? diff : a.manifest.id.localeCompare(b.manifest.id);
    });
  }

  listEnabled(webParseEnabled: boolean = PluginEngineHost.isInstalled() ? PluginEngineHost.port().isWebParseEnabled() : false): InstalledPluginRecord[] {
    return this.listAll().filter((rec) => {
      if (!rec.enabled) return false;
      if (requiresWebParseGate(rec.manifest) && !webParseEnabled) return false;
      return true;
    });
  }

  getPlugin(pluginId: string): InstalledPluginRecord | undefined {
    return this.records.get(pluginId);
  }

  getSettings(pluginId: string): Record<string, PluginSettingValue> {
    const rec = this.records.get(pluginId);
    if (!rec) return {};
    const copy: Record<string, PluginSettingValue> = {};
    for (const k of Object.keys(rec.settings)) {
      const val = rec.settings[k];
      copy[k] = Array.isArray(val) ? val.slice() : val;
    }
    return copy;
  }

  async updateSettingValue(pluginId: string, key: string, value: unknown): Promise<void> {
    const rec = this.records.get(pluginId);
    if (!rec) return;
    const nextRaw: Record<string, unknown> = { ...rec.settings, [key]: value };
    rec.settings = normalizePluginSettings(rec.manifest, nextRaw);
    await this.persist();
    this.bumpRevision();
  }

  async saveSettingsBatch(pluginId: string, values: Record<string, unknown>): Promise<void> {
    const rec = this.records.get(pluginId);
    if (!rec) return;
    rec.settings = normalizePluginSettings(rec.manifest, { ...rec.settings, ...values });
    await this.persist();
    this.bumpRevision();
  }

  async prepareInstall(zipAbsPath: string): Promise<PluginInstallPreview> {
    await this.ensureInitialized();
    const existing = new Map<string, PluginInstallBaseline>();
    for (const [id, rec] of this.records.entries()) {
      existing.set(id, PluginRegistry.baselineOf(rec));
    }
    return PluginPackageInstaller.prepareFromZipFile(zipAbsPath, PluginEngineHost.port(), existing);
  }

  private static baselineOf(rec: InstalledPluginRecord): PluginInstallBaseline {
    return {
      version: rec.manifest.version,
      signer: rec.signer,
      permissions: rec.manifest.permissions.slice(),
      domains: rec.manifest.domains.slice()
    };
  }

  async commitInstall(preview: PluginInstallPreview): Promise<InstalledPluginRecord> {
    await this.ensureInitialized();
    const port = PluginEngineHost.port();
    const { pool } = this.ensureRuntime();
    const prev = this.records.get(preview.manifest.id);
    // 预览之后已安装状态可能变了（另一次安装、调试页直接安装），提交前按当前记录再判一次。
    evaluateInstallTrust(preview.manifest, preview.signerFingerprint, prev ? PluginRegistry.baselineOf(prev) : undefined);
    if (prev) {
      pool.releasePlugin(prev.manifest.id);
    }

    const installDir = await PluginPackageInstaller.commitPreview(preview, port);
    const now = Date.now();
    const record: InstalledPluginRecord = {
      manifest: preview.manifest,
      installDir,
      enabled: prev ? prev.enabled : true,
      installedAt: prev ? prev.installedAt : now,
      updatedAt: now,
      settings: normalizePluginSettings(preview.manifest, prev ? prev.settings : null),
      signer: preview.signerFingerprint,
      sortOrder: prev ? prev.sortOrder : this.nextTopSortOrder(),
      group: prev ? prev.group : ''
    };
    this.records.set(record.manifest.id, record);
    await this.persist();
    if (getManifestContentSources(record.manifest).length > 0) {
      await port.syncShadowBookSource(record.manifest, record.enabled);
    } else if (prev && getManifestContentSources(prev.manifest).length > 0) {
      await port.removeShadowBookSource(record.manifest.id);
    }
    this.bumpRevision();
    return record;
  }

  async discardInstall(preview: PluginInstallPreview): Promise<void> {
    await PluginPackageInstaller.discardPreview(preview, PluginEngineHost.port());
  }

  async setPluginEnabled(pluginId: string, enabled: boolean): Promise<void> {
    await this.ensureInitialized();
    const rec = this.records.get(pluginId);
    if (!rec || rec.enabled === enabled) return;
    rec.enabled = enabled;
    if (!enabled) {
      const { dispatcher, pool } = this.ensureRuntime();
      pool.releasePlugin(pluginId);
      dispatcher.releaseConnections(pluginId);
    }
    await this.persist();
    if (getManifestContentSources(rec.manifest).length > 0) {
      await PluginEngineHost.port().syncShadowBookSource(rec.manifest, enabled);
    }
    this.bumpRevision();
  }

  async uninstallPlugin(pluginId: string): Promise<void> {
    await this.ensureInitialized();
    const rec = this.records.get(pluginId);
    if (!rec) return;
    const port = PluginEngineHost.port();
    const { dispatcher, pool } = this.ensureRuntime();
    pool.releasePlugin(pluginId);
    this.records.delete(pluginId);
    await this.persist();

    if (getManifestContentSources(rec.manifest).length > 0) {
      await port.removeShadowBookSource(pluginId);
    }
    try {
      await port.clearPluginSecrets(pluginId);
    } catch (_) {}
    try {
      if (port.clearPluginCookies) await port.clearPluginCookies(pluginId);
    } catch (_) {}
    try {
      if (port.clearPluginStyleRules) await port.clearPluginStyleRules(pluginId);
    } catch (_) {}
    try {
      if (port.setPluginDomainGrants) await port.setPluginDomainGrants(pluginId, []);
    } catch (_) {}
    try {
      await port.savePluginKvJson(pluginId, '');
    } catch (_) {}
    dispatcher.forgetPlugin(pluginId);
    try {
      await dispatcher.removePluginCache(pluginId);
    } catch (_) {}
    pool.clearInvocations(pluginId);
    const basePluginDir = `${port.pluginsRootDir()}/${pluginId}`;
    if (await port.exists(basePluginDir)) {
      await port.removePath(basePluginDir);
    }
    this.bumpRevision();
  }

  async invokePlugin<T = unknown>(
    pluginId: string,
    handlerName: string,
    args: Record<string, unknown>,
    options: PluginInvokeOptions = {}
  ): Promise<PluginInvokeResult<T>> {
    await this.ensureInitialized();
    const rec = this.records.get(pluginId);
    if (!rec) {
      throw new Error(`插件未安装: ${pluginId}`);
    }
    if (!rec.enabled) {
      throw new Error(`插件已禁用: ${rec.manifest.name}`);
    }
    if (requiresWebParseGate(rec.manifest) && !PluginEngineHost.port().isWebParseEnabled()) {
      throw new Error('请先在插件管理中确认使用须知并启用对应插件');
    }
    const { pool } = this.ensureRuntime();
    return pool.invoke<T>(rec.manifest, rec.installDir, handlerName, args, options);
  }

  async dispatchPanelHostCall(
    pluginId: string,
    method: string,
    metaJson: string,
    bytes?: Uint8Array
  ): Promise<HostCallResult> {
    await this.ensureInitialized();
    const rec = this.records.get(pluginId);
    if (!rec || !rec.enabled) {
      throw new Error('插件不存在或未启用');
    }
    if (method === 'plugin.call') {
      const parsed = metaJson ? (JSON.parse(metaJson) as Record<string, unknown>) : {};
      const handler = String(parsed['handler'] || '');
      const payload = (parsed['payload'] && typeof parsed['payload'] === 'object')
        ? (parsed['payload'] as Record<string, unknown>)
        : {};
      if (!handler) throw new Error('plugin.call 缺少 handler 函数名');
      const needsInteractiveTimeout =
        rec.manifest.permissions.includes('webview.verify') ||
        rec.manifest.permissions.includes('file.export') ||
        rec.manifest.permissions.includes('file.import');
      // 面板可自己给 timeoutMs（1 秒到 5 分钟）；不给时沿用默认。
      const requested = Number(parsed['timeoutMs']);
      const wallTimeoutMs = Number.isFinite(requested) && requested > 0 ?
        Math.min(300000, Math.max(1000, Math.floor(requested))) : (needsInteractiveTimeout ? 300000 : undefined);
      // 面板只在最近有真实点按时标 interactive；页面加载时调的 handler 按后台处理（不能弹授权 / 登录 / 保存等窗口）。
      const interactive = parsed['interactive'] !== false;
      const res = await this.invokePlugin(pluginId, handler, payload, { bytes, wallTimeoutMs, interactive });
      return { metaJson: JSON.stringify(res.data), bytes: res.bytes };
    }
    const { dispatcher } = this.ensureRuntime();
    return dispatcher.dispatch(rec.manifest, rec.installDir, method, metaJson, bytes, { interactive: true });
  }

  /** 代表插件通过能力守卫（domains / SSRF / Cookie 隔离）下载二进制资源（如封面）。 */
  async fetchPluginHttpBytes(
    pluginId: string,
    url: string,
    headers?: Record<string, string>,
    timeoutMs: number = 15000
  ): Promise<Uint8Array> {
    await this.ensureInitialized();
    const rec = this.records.get(pluginId);
    if (!rec || !rec.enabled) {
      throw new Error('插件不存在或未启用');
    }
    const { dispatcher } = this.ensureRuntime();
    const res = await dispatcher.dispatch(
      rec.manifest,
      rec.installDir,
      'http.request',
      JSON.stringify({
        url,
        method: 'GET',
        headers,
        responseType: 'bytes',
        timeoutMs
      }),
      undefined,
      { interactive: false }
    );
    return res.bytes || new Uint8Array(0);
  }

  /** 校验懒解析 handler 返回的音源（白名单、DNS、本地文件），规则与 audio.player.play 的曲目相同。 */
  async resolvePluginAudioSource(pluginId: string, raw: Record<string, unknown>,
    label: string): Promise<PluginAudioTrackSourceUpdate> {
    await this.ensureInitialized();
    const rec = this.records.get(pluginId);
    if (!rec || !rec.enabled) {
      throw new Error('插件不存在或未启用');
    }
    const { dispatcher } = this.ensureRuntime();
    return dispatcher.resolveAudioTrackSource(rec.manifest, rec.installDir, raw, label);
  }

  /** 代表声明了 network 的插件通过完整域名白名单 / 逐跳重定向 / DNS 防护下载 .qyplugin 包（≤ 64 MiB）。 */
  async fetchPluginPackageBytes(
    pluginId: string,
    url: string,
    timeoutMs: number = 25000
  ): Promise<Uint8Array> {
    await this.ensureInitialized();
    const rec = this.records.get(pluginId);
    if (!rec || !rec.enabled) {
      throw new Error('插件不存在或未启用');
    }
    const { dispatcher } = this.ensureRuntime();
    return await dispatcher.fetchProtectedBinaryForPlugin(rec.manifest, url, 64 * 1024 * 1024, timeoutMs);
  }

  getLogs(pluginId: string): PluginLogEntry[] {
    return this.ensureRuntime().dispatcher.getLogs(pluginId);
  }

  appendLog(pluginId: string, level: 'info' | 'warn' | 'error', message: string): void {
    this.ensureRuntime().dispatcher.appendLog(pluginId, level, message);
  }

  clearLogs(pluginId: string): void {
    const { dispatcher, pool } = this.ensureRuntime();
    dispatcher.clearLogs(pluginId);
    pool.clearInvocations(pluginId);
  }

  /** 最近的函数调用（耗时、是否超时、失败原因），供调试台查看。 */
  getInvocations(pluginId: string): PluginInvocationRecord[] {
    return this.ensureRuntime().pool.getInvocations(pluginId);
  }

  /** 插件存储里的键名与占用，不含内容，供调试台查看。 */
  listKvKeys(pluginId: string): Promise<PluginKvKeyInfo[]> {
    return this.ensureRuntime().dispatcher.listKvKeys(pluginId);
  }

  getNetworkTraces(pluginId: string): PluginNetworkTrace[] {
    return this.ensureRuntime().dispatcher.getNetworkTraces(pluginId);
  }

  /** 宿主替插件代发的请求（书源引擎、封面代理）记进该插件的网络轨迹，供调试台查看。 */
  recordHostTraces(pluginId: string, traces: PluginNetworkTrace[]): void {
    this.ensureRuntime().dispatcher.recordHostTraces(pluginId, traces);
  }

  getMetrics(pluginId: string): PluginRuntimeMetrics {
    return this.ensureRuntime().pool.getMetrics(pluginId);
  }

  onMemoryPressure(): void {
    if (this.pool) this.pool.onMemoryPressure();
  }

  // --- Typed Contribution Queries ---

  getTranslationProviders(): BoundPluginContribution<PluginTranslationContribution>[] {
    return this.listEnabled()
      .filter((r) => r.manifest.contributes.translation !== undefined)
      .map((r) => ({ plugin: r, contribution: r.manifest.contributes.translation! }));
  }

  getReaderActions(
    placement: 'selection' | 'menu',
    bookType?: 'text' | 'epub' | 'comic' | 'pdf'
  ): BoundPluginContribution<PluginReaderActionContribution>[] {
    const out: BoundPluginContribution<PluginReaderActionContribution>[] = [];
    for (const rec of this.listEnabled()) {
      const list = rec.manifest.contributes.readerActions || [];
      for (const act of list) {
        if (act.placement !== placement) continue;
        if (bookType && act.bookTypes && act.bookTypes.length > 0 && !act.bookTypes.includes(bookType)) {
          continue;
        }
        out.push({ plugin: rec, contribution: act });
      }
    }
    return out;
  }

  getBookCards(): BoundPluginContribution<PluginBookCardContribution>[] {
    const out: BoundPluginContribution<PluginBookCardContribution>[] = [];
    for (const rec of this.listEnabled()) {
      for (const card of rec.manifest.contributes.bookCards || []) out.push({ plugin: rec, contribution: card });
    }
    return out;
  }

  getContentProcessors(): BoundPluginContribution<PluginContentProcessorContribution>[] {
    return this.listEnabled()
      .filter((r) => r.manifest.contributes.contentProcessor !== undefined)
      .map((r) => ({ plugin: r, contribution: r.manifest.contributes.contentProcessor! }))
      .sort((a, b) => (a.contribution.order ?? 100) - (b.contribution.order ?? 100));
  }

  /** excluded：本书关掉的插件，不计入。 */
  contentProcessorSignature(excluded: string[] = []): string {
    const processors = this.getContentProcessors()
      .filter((p): boolean => !excluded.includes(p.plugin.manifest.id));
    if (processors.length === 0) return '';
    return processors
      .map((p) => `${p.plugin.manifest.id}@${p.plugin.manifest.version}:${JSON.stringify(p.plugin.settings)}`)
      .join('|');
  }

  getInteractionProviders(): BoundPluginContribution<PluginInteractionContribution>[] {
    return this.listEnabled()
      .filter((r) => r.manifest.contributes.interaction !== undefined)
      .map((r) => ({ plugin: r, contribution: r.manifest.contributes.interaction! }));
  }

  getTtsProviders(): BoundPluginContribution<PluginTtsContribution>[] {
    return this.listEnabled()
      .filter((r) => r.manifest.contributes.tts !== undefined)
      .map((r) => ({ plugin: r, contribution: r.manifest.contributes.tts! }));
  }

  getFormatImporters(): BoundPluginContribution<PluginFormatImporterContribution>[] {
    const out: BoundPluginContribution<PluginFormatImporterContribution>[] = [];
    for (const rec of this.listEnabled()) {
      for (const imp of rec.manifest.contributes.formatImporters || []) {
        out.push({ plugin: rec, contribution: imp });
      }
    }
    return out;
  }

  findFormatImporterByExtension(ext: string): BoundPluginContribution<PluginFormatImporterContribution> | null {
    const clean = ext.trim().toLowerCase().replace(/^\./, '');
    for (const item of this.getFormatImporters()) {
      if (item.contribution.extensions.includes(clean)) return item;
    }
    return null;
  }

  getCatalogConnectors(): BoundPluginContribution<PluginCatalogConnectorContribution>[] {
    const out: BoundPluginContribution<PluginCatalogConnectorContribution>[] = [];
    for (const rec of this.listEnabled()) {
      for (const cat of rec.manifest.contributes.catalogConnectors || []) {
        out.push({ plugin: rec, contribution: cat });
      }
    }
    return out;
  }

  getToolPanels(): BoundPluginContribution<PluginToolContribution>[] {
    const out: BoundPluginContribution<PluginToolContribution>[] = [];
    for (const rec of this.listEnabled()) {
      for (const tool of rec.manifest.contributes.tools || []) {
        out.push({ plugin: rec, contribution: tool });
      }
    }
    return out;
  }

  getHomeTabs(): BoundPluginContribution<PluginHomeTabContribution>[] {
    const out: BoundPluginContribution<PluginHomeTabContribution>[] = [];
    for (const rec of this.listEnabled()) {
      for (const tab of rec.manifest.contributes.homeTabs || []) {
        out.push({ plugin: rec, contribution: tab });
      }
    }
    return out;
  }

  hasActiveOnlineReadingPlugin(): boolean {
    for (const rec of this.records.values()) {
      if (!rec.enabled) continue;
      if (
        rec.manifest.contributes.sourceManager !== undefined ||
        getManifestContentSources(rec.manifest).length > 0
      ) {
        return true;
      }
    }
    return false;
  }

  hasActiveSourceManager(): boolean {
    for (const rec of this.records.values()) {
      if (!rec.enabled) continue;
      if (rec.manifest.contributes.sourceManager !== undefined) {
        return true;
      }
    }
    return false;
  }

  hasActiveWebParseGatedPlugin(): boolean {
    for (const rec of this.records.values()) {
      if (!rec.enabled) continue;
      if (requiresWebParseGate(rec.manifest)) {
        return true;
      }
    }
    return false;
  }

  getSourceManagers(): BoundPluginContribution<PluginSourceManagerContribution>[] {
    return this.listEnabled()
      .filter((r) => r.manifest.contributes.sourceManager !== undefined)
      .map((r) => ({ plugin: r, contribution: r.manifest.contributes.sourceManager! }));
  }

  hasActiveSyncManager(): boolean {
    for (const rec of this.records.values()) {
      if (!rec.enabled) continue;
      if (rec.manifest.contributes.syncManager !== undefined) {
        return true;
      }
    }
    return false;
  }

  hasActiveFileSyncManager(): boolean {
    for (const rec of this.records.values()) {
      if (!rec.enabled) continue;
      const sm = rec.manifest.contributes.syncManager;
      if (sm !== undefined && sm.enableFileSync !== false) {
        return true;
      }
    }
    return false;
  }

  getSyncManagers(): BoundPluginContribution<PluginSyncManagerContribution>[] {
    return this.listEnabled()
      .filter((r) => r.manifest.contributes.syncManager !== undefined)
      .map((r) => ({ plugin: r, contribution: r.manifest.contributes.syncManager! }));
  }

  hasActiveAccountManager(): boolean {
    for (const rec of this.records.values()) {
      if (!rec.enabled) continue;
      if (rec.manifest.contributes.accountManager !== undefined) {
        return true;
      }
    }
    return false;
  }

  getAccountManagers(): BoundPluginContribution<PluginAccountManagerContribution>[] {
    return this.listEnabled()
      .filter((r) => r.manifest.contributes.accountManager !== undefined)
      .map((r) => ({ plugin: r, contribution: r.manifest.contributes.accountManager! }));
  }

  hasActiveMimoManager(): boolean {
    for (const rec of this.records.values()) {
      if (!rec.enabled) continue;
      if (rec.manifest.contributes.mimoManager !== undefined) {
        return true;
      }
    }
    return false;
  }

  getMimoManagers(): BoundPluginContribution<PluginMimoManagerContribution>[] {
    return this.listEnabled()
      .filter((r) => r.manifest.contributes.mimoManager !== undefined)
      .map((r) => ({ plugin: r, contribution: r.manifest.contributes.mimoManager! }));
  }

  hasActiveCastManager(): boolean {
    for (const rec of this.records.values()) {
      if (!rec.enabled) continue;
      if (rec.manifest.contributes.castManager !== undefined) {
        return true;
      }
    }
    return false;
  }

  getCastManagers(): BoundPluginContribution<PluginCastManagerContribution>[] {
    return this.listEnabled()
      .filter((r) => r.manifest.contributes.castManager !== undefined)
      .map((r) => ({ plugin: r, contribution: r.manifest.contributes.castManager! }));
  }

  hasActiveAiSuperResManager(): boolean {
    for (const rec of this.records.values()) {
      if (!rec.enabled) continue;
      if (rec.manifest.contributes.aiSuperResManager !== undefined) {
        return true;
      }
    }
    return false;
  }

  getAiSuperResManagers(): BoundPluginContribution<PluginAiSuperResManagerContribution>[] {
    return this.listEnabled()
      .filter((r) => r.manifest.contributes.aiSuperResManager !== undefined)
      .map((r) => ({ plugin: r, contribution: r.manifest.contributes.aiSuperResManager! }));
  }

  hasActiveAiColorManager(): boolean {
    for (const rec of this.records.values()) {
      if (!rec.enabled) continue;
      if (rec.manifest.contributes.aiColorManager !== undefined) {
        return true;
      }
    }
    return false;
  }

  getAiColorManagers(): BoundPluginContribution<PluginAiColorManagerContribution>[] {
    return this.listEnabled()
      .filter((r) => r.manifest.contributes.aiColorManager !== undefined)
      .map((r) => ({ plugin: r, contribution: r.manifest.contributes.aiColorManager! }));
  }

  hasActiveAiTranslateManager(): boolean {
    for (const rec of this.records.values()) {
      if (!rec.enabled) continue;
      if (rec.manifest.contributes.aiTranslateManager !== undefined) {
        return true;
      }
    }
    return false;
  }

  getAiTranslateManagers(): BoundPluginContribution<PluginAiTranslateManagerContribution>[] {
    return this.listEnabled()
      .filter((r) => r.manifest.contributes.aiTranslateManager !== undefined)
      .map((r) => ({ plugin: r, contribution: r.manifest.contributes.aiTranslateManager! }));
  }

  hasActiveAiSubtitleManager(): boolean {
    for (const rec of this.records.values()) {
      if (!rec.enabled) continue;
      if (rec.manifest.contributes.aiSubtitleManager !== undefined) {
        return true;
      }
    }
    return false;
  }

  getAiSubtitleManagers(): BoundPluginContribution<PluginAiSubtitleManagerContribution>[] {
    return this.listEnabled()
      .filter((r) => r.manifest.contributes.aiSubtitleManager !== undefined)
      .map((r) => ({ plugin: r, contribution: r.manifest.contributes.aiSubtitleManager! }));
  }

  hasActiveEyeTurnManager(): boolean {
    for (const rec of this.records.values()) {
      if (!rec.enabled) continue;
      if (rec.manifest.contributes.eyeTurnManager !== undefined) {
        return true;
      }
    }
    return false;
  }

  getEyeTurnManagers(): BoundPluginContribution<PluginEyeTurnManagerContribution>[] {
    return this.listEnabled()
      .filter((r) => r.manifest.contributes.eyeTurnManager !== undefined)
      .map((r) => ({ plugin: r, contribution: r.manifest.contributes.eyeTurnManager! }));
  }

  getTicketStyles(): BoundPluginContribution<PluginTicketStyleContribution>[] {
    const out: BoundPluginContribution<PluginTicketStyleContribution>[] = [];
    for (const rec of this.listEnabled()) {
      for (const style of rec.manifest.contributes.ticketStyles || []) {
        out.push({ plugin: rec, contribution: style });
      }
    }
    return out;
  }

  getExporters(): BoundPluginContribution<PluginExporterContribution>[] {
    const out: BoundPluginContribution<PluginExporterContribution>[] = [];
    for (const rec of this.listEnabled()) {
      for (const exp of rec.manifest.contributes.exporters || []) {
        out.push({ plugin: rec, contribution: exp });
      }
    }
    return out;
  }

  getReaderEventListeners(event: PluginReaderEventName): BoundPluginContribution<PluginReaderEventsContribution>[] {
    return this.listEnabled()
      .filter((r) => r.manifest.contributes.readerEvents !== undefined &&
        r.manifest.contributes.readerEvents.events.includes(event))
      .map((r) => ({ plugin: r, contribution: r.manifest.contributes.readerEvents! }));
  }

  getSubtitleProviders(): BoundPluginContribution<PluginSubtitleContribution>[] {
    return this.listEnabled()
      .filter((r) => r.manifest.contributes.subtitle !== undefined)
      .map((r) => ({ plugin: r, contribution: r.manifest.contributes.subtitle! }));
  }
}
