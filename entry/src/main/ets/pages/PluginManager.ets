import { AppDatabase } from '../model/data/AppDatabase';
import { router } from '@kit.ArkUI';
import { common } from '@kit.AbilityKit';
import fs from '@ohos.file.fs';
import { HttpClient } from '@legado/sourceengine';
import {
  buildPluginHomeTabId,
  classifyPluginInstallError,
  formatSignerFingerprint,
  getManifestContentSources,
  InstalledPluginRecord,
  PluginHomeTabContribution,
  PluginInstallPreview,
  PluginPanelOpenSpec,
  PluginRegistry,
  PluginSortMode,
  PluginToolContribution,
  requiresWebParseGate
} from '@legado/pluginengine';
import { PageScaffold } from '../components/common/PageScaffold';
import { AdaptiveSwitch } from '../components/AdaptiveSwitch';
import { ImmersiveHeaderAction } from '../components/ImmersiveHeaderAction';
import { ImmersiveMaterialSurface } from '../components/ImmersiveMaterialSurface';
import { PopupMenuAction } from '../components/common/PopupMenuAction';
import { PluginSandboxWebView } from '../components/plugin/PluginSandboxWebView';
import { PluginPanelNavController, PluginPanelNavState } from '../core/plugin/PluginPanelNav';
import { AppPluginHost } from '../core/plugin/AppPluginHost';
import { PluginAccountBridge } from '../core/plugin/PluginAccountBridge';
import { PluginAiFeaturesBridge } from '../core/plugin/PluginAiFeaturesBridge';
import { PluginCastReadingBridge } from '../core/plugin/PluginCastReadingBridge';
import { PluginCloudSyncBridge } from '../core/plugin/PluginCloudSyncBridge';
import {
  formatBatchFailureDetails,
  formatBatchSummaryMessage,
  PLUGIN_IMPORT_MAX_FILES,
  PluginBatchSummary,
  PluginInstallQueue
} from '../core/plugin/PluginInstallQueue';
import { PluginMimoReadingBridge } from '../core/plugin/PluginMimoReadingBridge';
import { PluginHomeTabBridge } from '../core/plugin/PluginHomeTabBridge';
import { PendingPluginApiInstall, PluginManagerBridge } from '../core/plugin/PluginManagerBridge';
import { PluginOnlineReadingBridge } from '../core/plugin/PluginOnlineReadingBridge';
import { PluginVideoBridge } from '../core/plugin/PluginVideoBridge';
import { HomeTabBarSettingsStore } from '../utils/HomeTabBarSettingsStore';
import { copyFile, selectDocuments } from '../platform/Files';
import { fileUri } from '../platform/FileUri';
import { AppFontSize } from '../theme/AppFontSize';
import { AppSpacing } from '../theme/AppSpacing';
import { ThemeRuntime } from '../theme/ThemeRuntime';
import { HdsFeedback } from '../utils/HdsFeedback';
import { ImmersiveMaterialRuntime } from '../utils/ImmersiveMaterialRuntime';
import { ThemedDialog } from '../utils/ThemedDialog';
import { syncSystemBars } from '../utils/SystemBars';
import { WebParseSettingsStore } from '../utils/WebParseSettingsStore';

@Entry
@Component
struct PluginManagerPage {
  @StorageLink('appDarkMode') appDarkMode: boolean = false;
  @StorageLink('themeRevision') themeRevision: number = 0;
  @StorageProp('immersiveLightLevel') immersiveLightLevel: string = 'adaptive';
  @StorageProp('navBarHeight') navBarHeight: number = 0;
  @StorageProp('webParseEnabled') webParseEnabled: boolean = false;
  @StorageProp('webParseNoticeAccepted') webParseNoticeAccepted: boolean = false;
  @StorageProp('webParseNoticePending') webParseNoticePending: boolean = false;
  @StorageProp('pluginRegistryRevision') @Watch('reloadList') pluginRegistryRevision: number = 1;
  @StorageProp('homeTabBarLayout') homeTabBarLayout: string = '';
  @StorageProp('homeExtraTab') homeExtraTab: string = 'none';
  @StorageLink('pendingPluginImportUri') pendingPluginImportUri: string = '';
  @StorageProp('pendingPluginImportNonce') @Watch('checkPendingExternalImport') pendingPluginImportNonce: number = 0;
  @StorageProp('pendingPluginApiInstallNonce') @Watch('checkPendingApiInstall') pendingPluginApiInstallNonce: number = 0;

  @State plugins: InstalledPluginRecord[] = [];
  /** 上一次调用没成功的插件：插件 id → 一句话原因。 */
  @State pluginFailures: Record<string, string> = {};
  @State customGroups: string[] = [];
  @State selectedCategory: string = 'all';
  @State selectedGroup: string = '__all__';
  @State sortMode: PluginSortMode = 'updated';
  @State sortAscending: boolean = false;
  @State reorderMode: boolean = false;
  @State searchKeyword: string = '';
  @State busyMessage: string = '';
  @State showAddMenu: boolean = false;
  @State showPageMoreMenu: boolean = false;
  @State pageMoreSubmenu: string = '';
  /** 卡片「⋯」菜单正展开的插件 id，空串表示都没展开。 */
  @State actionPluginId: string = '';

  @State showGroupManagerSheet: boolean = false;
  @State newGroupNameInput: string = '';
  @State renamingGroupOld: string = '';
  @State renamingGroupInput: string = '';

  @State showGroupPickerSheet: boolean = false;
  @State groupPickerPluginId: string = '';
  @State quickGroupInput: string = '';

  @State showUrlImportDialog: boolean = false;
  @State importUrlInput: string = '';

  @State showPreviewSheet: boolean = false;
  @State activePreview: PluginInstallPreview | null = null;
  @State activeInstallSourceText: string = '';
  @State previewNoticeChecked: boolean = false;
  @State previewBusyMessage: string = '';
  @State batchMode: boolean = false;
  @State batchCurrentIndex: number = 0;
  @State batchTotalCount: number = 0;
  @State batchRemainingAfterCurrent: number = 0;
  @State batchCurrentFileName: string = '';
  @State batchCompletedCount: number = 0;

  @State showToolPanelSheet: boolean = false;
  // 工具面板的返回：先交给面板内部页 / WebView 历史，退到底才关 Sheet（与首页轻应用 Sheet 一致）。
  private toolPanelNav: PluginPanelNavController = new PluginPanelNavController();
  @State toolPanelNavState: PluginPanelNavState = new PluginPanelNavState();
  @State activePanelPluginId: string = '';
  @State activePanelTitle: string = '';
  @State activePanelPath: string = '';
  @State activePanelInitJson: string = '{}';

  private readonly installQueue: PluginInstallQueue = new PluginInstallQueue();
  private readonly previewScroller: Scroller = new Scroller();
  private batchTransitioning: boolean = false;
  private batchAbortedDuringWork: boolean = false;
  private programmaticSheetClose: boolean = false;
  private pageDisappeared: boolean = false;
  private activeApiInstallToken: number = 0;

  private unsubscribePanel: (() => void) | null = null;
  // 被别的页（如插件全屏面板）盖住时不接 ui.openPanel，免得在看不见的页上弹 Sheet。
  private pageVisible: boolean = true;
  private unsubscribePanelClose: (() => void) | null = null;
  private unsubscribePluginManagerPanelClose: (() => void) | null = null;
  private unsubscribeSyncPanelClose: (() => void) | null = null;
  private unsubscribeAccountPanelClose: (() => void) | null = null;
  private unsubscribeMimoPanelClose: (() => void) | null = null;
  private unsubscribeCastPanelClose: (() => void) | null = null;
  private unsubscribeAiPanelClose: (() => void) | null = null;
  private unsubscribeVideoPanelClose: (() => void) | null = null;
  private unsubscribeHomeTabPanelClose: (() => void) | null = null;

  aboutToAppear(): void {
    this.pageDisappeared = false;
    const params = router.getParams() as Record<string, Object> | undefined;
    if (params && typeof params['category'] === 'string' && params['category']) {
      this.selectedCategory = params['category'] as string;
    }
    if (params && params['openUrlImport'] === 'true') {
      this.showUrlImportDialog = true;
    }
    this.syncBars();
    this.unsubscribePanel = AppPluginHost.subscribePanelOpen((spec: PluginPanelOpenSpec): boolean => {
      if (!this.pageVisible) return false;
      this.activePanelPluginId = spec.pluginId;
      this.activePanelTitle = spec.title;
      this.activePanelPath = spec.panelPath;
      this.activePanelInitJson = JSON.stringify(spec.initialData ?? {});
      this.showToolPanelSheet = true;
      return true;
    });
    this.unsubscribePanelClose = PluginOnlineReadingBridge.subscribePanelClose(() => {
      this.showToolPanelSheet = false;
    });
    this.unsubscribePluginManagerPanelClose = PluginManagerBridge.subscribePanelClose(() => {
      this.showToolPanelSheet = false;
    });
    this.unsubscribeSyncPanelClose = PluginCloudSyncBridge.subscribePanelClose(() => {
      this.showToolPanelSheet = false;
    });
    this.unsubscribeAccountPanelClose = PluginAccountBridge.subscribePanelClose(() => {
      this.showToolPanelSheet = false;
    });
    this.unsubscribeMimoPanelClose = PluginMimoReadingBridge.subscribePanelClose(() => {
      this.showToolPanelSheet = false;
    });
    this.unsubscribeCastPanelClose = PluginCastReadingBridge.subscribePanelClose(() => {
      this.showToolPanelSheet = false;
    });
    this.unsubscribeAiPanelClose = PluginAiFeaturesBridge.subscribePanelClose(() => {
      this.showToolPanelSheet = false;
    });
    this.unsubscribeVideoPanelClose = PluginVideoBridge.subscribePanelClose(() => {
      this.showToolPanelSheet = false;
    });
    this.unsubscribeHomeTabPanelClose = PluginHomeTabBridge.subscribePanelClose(() => {
      this.showToolPanelSheet = false;
    });
    this.reloadList();
    this.checkPendingExternalImport();
    this.checkPendingApiInstall();
  }

  aboutToDisappear(): void {
    this.pageDisappeared = true;
    const pendingPreview = this.activePreview;
    this.activePreview = null;
    this.activeInstallSourceText = '';
    this.previewBusyMessage = '';
    if (this.activeApiInstallToken > 0) {
      const token = this.activeApiInstallToken;
      this.activeApiInstallToken = 0;
      PluginManagerBridge.resolvePendingInstall(token, {
        status: 'cancelled',
        pluginId: pendingPreview ? pendingPreview.manifest.id : undefined,
        name: pendingPreview ? pendingPreview.manifest.name : undefined,
        version: pendingPreview ? pendingPreview.manifest.version : undefined
      });
    }
    if (pendingPreview) {
      PluginRegistry.getInstance().discardInstall(pendingPreview).catch(() => {});
    }
    if (this.installQueue.isActive()) {
      this.installQueue.abortRemaining(false);
      this.syncBatchState();
    }
    if (this.unsubscribePanel) {
      this.unsubscribePanel();
      this.unsubscribePanel = null;
    }
    if (this.unsubscribePanelClose) {
      this.unsubscribePanelClose();
      this.unsubscribePanelClose = null;
    }
    if (this.unsubscribePluginManagerPanelClose) {
      this.unsubscribePluginManagerPanelClose();
      this.unsubscribePluginManagerPanelClose = null;
    }
    if (this.unsubscribeSyncPanelClose) {
      this.unsubscribeSyncPanelClose();
      this.unsubscribeSyncPanelClose = null;
    }
    if (this.unsubscribeAccountPanelClose) {
      this.unsubscribeAccountPanelClose();
      this.unsubscribeAccountPanelClose = null;
    }
    if (this.unsubscribeMimoPanelClose) {
      this.unsubscribeMimoPanelClose();
      this.unsubscribeMimoPanelClose = null;
    }
    if (this.unsubscribeCastPanelClose) {
      this.unsubscribeCastPanelClose();
      this.unsubscribeCastPanelClose = null;
    }
    if (this.unsubscribeAiPanelClose) {
      this.unsubscribeAiPanelClose();
      this.unsubscribeAiPanelClose = null;
    }
    if (this.unsubscribeVideoPanelClose) {
      this.unsubscribeVideoPanelClose();
      this.unsubscribeVideoPanelClose = null;
    }
    if (this.unsubscribeHomeTabPanelClose) {
      this.unsubscribeHomeTabPanelClose();
      this.unsubscribeHomeTabPanelClose = null;
    }
  }

  onPageShow(): void {
    this.pageVisible = true;
    this.syncBars();
    this.reloadList();
    this.checkPendingExternalImport();
    this.checkPendingApiInstall();
  }

  onPageHide(): void {
    this.pageVisible = false;
  }

  onBackPress(): boolean {
    if (this.actionPluginId || this.showAddMenu || this.showPageMoreMenu) {
      this.actionPluginId = '';
      this.showAddMenu = false;
      this.showPageMoreMenu = false;
      this.pageMoreSubmenu = '';
      return true;
    }
    if (this.reorderMode) {
      this.reorderMode = false;
      return true;
    }
    return false;
  }

  private syncBars(): void {
    syncSystemBars(getContext(this), this.appDarkMode, ThemeRuntime.pageColor(this.appDarkMode));
  }

  private applyRegistrySnapshot(registry: PluginRegistry): void {
    this.plugins = registry.listAll();
    const failures: Record<string, string> = {};
    for (const rec of this.plugins) {
      const last = rec.enabled ? registry.getInvocations(rec.manifest.id).pop() : undefined;
      if (last && last.error) {
        failures[rec.manifest.id] = `上次调用 ${last.handler} ${last.timedOut ? '超时' : '失败'}：${last.error}`;
      }
    }
    this.pluginFailures = failures;
    const groups = registry.getCustomGroups();
    this.customGroups = groups;
    const pref = registry.getSortPreference();
    this.sortMode = pref.mode;
    this.sortAscending = pref.ascending;
    if (this.selectedGroup !== '__all__' && this.selectedGroup !== '__ungrouped__' && !groups.includes(this.selectedGroup)) {
      this.selectedGroup = '__all__';
    }
  }

  private reloadList(): void {
    const registry = PluginRegistry.getInstance();
    const cached = registry.listAll();
    if (cached.length > 0) {
      this.applyRegistrySnapshot(registry);
    }
    registry.ensureInitialized().then(() => {
      this.applyRegistrySnapshot(registry);
    }).catch(() => {});
  }

  private checkPendingExternalImport(): void {
    const uri = this.pendingPluginImportUri;
    if (!uri) return;
    this.pendingPluginImportUri = '';
    if (this.installQueue.isActive()) {
      const added = this.installQueue.enqueue([uri], PLUGIN_IMPORT_MAX_FILES);
      this.syncBatchState();
      if (added.truncatedCount > 0) {
        HdsFeedback.showToast(`单次最多安装 ${PLUGIN_IMPORT_MAX_FILES} 个插件`);
      }
      return;
    }
    if (this.busyMessage || this.activePreview) {
      return;
    }
    this.startLocalPluginImport([uri]);
  }

  private checkPendingApiInstall(): void {
    const req = PluginManagerBridge.takePendingInstall();
    if (!req) return;
    if (this.busyMessage || this.activePreview || this.installQueue.isActive()) {
      if (req.preview) {
        PluginRegistry.getInstance().discardInstall(req.preview).catch(() => {});
      }
      PluginManagerBridge.resolvePendingInstall(req.token, {
        status: 'rejected',
        code: 'busy',
        message: '插件管理页正忙，请稍后重试'
      });
      return;
    }
    if (req.kind === 'preview' && req.preview) {
      this.activeApiInstallToken = req.token;
      this.activeInstallSourceText = PluginManagerBridge.formatSourceAttribution(req.callerPluginName, req.sourceLabel);
      this.previewNoticeChecked = WebParseSettingsStore.isNoticeAccepted();
      this.activePreview = req.preview;
      this.openPreviewSheet();
      try {
        this.previewScroller.scrollEdge(Edge.Top);
      } catch (_) {}
      return;
    }
    if (req.kind === 'url' && req.installUrl) {
      this.downloadAndPrepareFromPluginRoute(req).catch(() => {});
    }
  }

  private async downloadAndPrepareFromPluginRoute(req: PendingPluginApiInstall): Promise<void> {
    const ctx = getContext(this);
    const tempZip = `${ctx.cacheDir}/plugin_route_dl_${Date.now()}.zip`;
    this.busyMessage = '正在下载并校验插件包…';
    try {
      if (!fs.accessSync(ctx.cacheDir)) {
        fs.mkdirSync(ctx.cacheDir, true);
      }
      const bytes = await PluginRegistry.getInstance().fetchPluginPackageBytes(
        req.callerPluginId,
        req.installUrl || '',
        25000
      );
      const fd = await fs.open(tempZip, fs.OpenMode.CREATE | fs.OpenMode.TRUNC | fs.OpenMode.WRITE_ONLY);
      try {
        const ab: ArrayBuffer = (bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength)
          ? bytes.buffer as ArrayBuffer
          : bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
        await fs.write(fd.fd, ab);
      } finally {
        await fs.close(fd);
      }
      const preview = await PluginRegistry.getInstance().prepareInstall(tempZip);
      if (preview.manifest.id === req.callerPluginId) {
        PluginRegistry.getInstance().discardInstall(preview).catch(() => {});
        HdsFeedback.showToast('插件禁止通过 API 升级自身，请在插件管理中手动更新');
        return;
      }
      if (this.pageDisappeared) {
        PluginRegistry.getInstance().discardInstall(preview).catch(() => {});
        return;
      }
      this.activeApiInstallToken = 0;
      this.activeInstallSourceText = PluginManagerBridge.formatSourceAttribution(req.callerPluginName, req.sourceLabel);
      this.previewNoticeChecked = WebParseSettingsStore.isNoticeAccepted();
      this.activePreview = preview;
      this.openPreviewSheet();
      try {
        this.previewScroller.scrollEdge(Edge.Top);
      } catch (_) {}
    } catch (e) {
      HdsFeedback.showToast(e instanceof Error ? e.message : '从链接安装插件失败');
    } finally {
      this.busyMessage = '';
      try {
        if (fs.accessSync(tempZip)) fs.unlinkSync(tempZip);
      } catch (_) {}
    }
  }

  private inCategory(rec: InstalledPluginRecord, category: string): boolean {
    const m = rec.manifest;
    const c = m.contributes;
    if (category === 'translation') return !!c.translation;
    if (category === 'reader') return !!c.readerActions || !!c.contentProcessor || !!c.interaction;
    if (category === 'tts') return !!c.tts || !!c.mimoManager || !!c.castManager;
    if (category === 'import') return !!c.formatImporters || !!c.catalogConnectors;
    if (category === 'source') return getManifestContentSources(m).length > 0 || !!c.sourceManager;
    if (category === 'sync') return !!c.syncManager;
    if (category === 'account') return !!c.accountManager;
    if (category === 'ai') {
      return !!c.aiSuperResManager || !!c.aiColorManager || !!c.aiTranslateManager ||
        !!c.aiSubtitleManager || !!c.eyeTurnManager;
    }
    if (category === 'tool') return !!c.tools || (!!c.homeTabs && c.homeTabs.length > 0);
    if (category === 'ticket') return !!c.ticketStyles && c.ticketStyles.length > 0;
    return true;
  }

  private inGroup(rec: InstalledPluginRecord, group: string): boolean {
    if (group === '__all__') return true;
    if (group === '__ungrouped__') return !rec.group;
    return rec.group === group;
  }

  private categoryCount(category: string): number {
    return this.plugins.filter((rec: InstalledPluginRecord): boolean =>
      this.inGroup(rec, this.selectedGroup) && this.inCategory(rec, category)
    ).length;
  }

  private groupCount(group: string): number {
    return this.plugins.filter((rec: InstalledPluginRecord): boolean => this.inGroup(rec, group)).length;
  }

  private sortModeLabel(): string {
    if (this.sortMode === 'custom') return '自定义排序';
    if (this.sortMode === 'installed') return this.sortAscending ? '安装时间 ↑' : '安装时间 ↓';
    if (this.sortMode === 'name') return this.sortAscending ? '名称 A-Z' : '名称 Z-A';
    return this.sortAscending ? '最近更新 ↑' : '最近更新 ↓';
  }

  private selectSortMode(mode: PluginSortMode): void {
    let nextAsc: boolean;
    if (mode === 'custom') {
      nextAsc = true;
    } else if (this.sortMode === mode) {
      nextAsc = !this.sortAscending;
    } else if (mode === 'name') {
      nextAsc = true;
    } else {
      nextAsc = false;
    }
    PluginRegistry.getInstance().setSortPreference(mode, nextAsc).then(() => {
      this.reloadList();
    }).catch((e: Object) => {
      HdsFeedback.showToast(e instanceof Error ? e.message : '切换排序失败');
    });
  }

  private movePluginInView(pluginId: string, delta: number): void {
    const visibleIds = this.filteredPlugins().map((rec: InstalledPluginRecord): string => rec.manifest.id);
    PluginRegistry.getInstance().movePluginByStep(pluginId, delta, visibleIds).then(() => {
      this.reloadList();
    }).catch((e: Object) => {
      HdsFeedback.showToast(e instanceof Error ? e.message : '调整顺序失败');
    });
  }

  private movePluginTop(pluginId: string, name: string): void {
    PluginRegistry.getInstance().movePluginToTop(pluginId).then(() => {
      this.reloadList();
      HdsFeedback.showToast(`已将「${name}」置顶`);
    }).catch((e: Object) => {
      HdsFeedback.showToast(e instanceof Error ? e.message : '置顶失败');
    });
  }

  private openGroupPicker(pluginId: string): void {
    this.groupPickerPluginId = pluginId;
    this.quickGroupInput = '';
    this.showGroupPickerSheet = true;
  }

  private assignPluginGroup(pluginId: string, groupName: string): void {
    PluginRegistry.getInstance().setPluginGroup(pluginId, groupName).then(() => {
      this.reloadList();
      this.showGroupPickerSheet = false;
      HdsFeedback.showToast(groupName ? `已移入分组「${groupName}」` : '已移出自定义分组');
    }).catch((e: Object) => {
      HdsFeedback.showToast(e instanceof Error ? e.message : '设置分组失败');
    });
  }

  private createGroupFromManager(): void {
    const name = this.newGroupNameInput.trim();
    if (!name) {
      HdsFeedback.showToast('请输入分组名称');
      return;
    }
    PluginRegistry.getInstance().createCustomGroup(name).then((created: string) => {
      this.newGroupNameInput = '';
      this.reloadList();
      HdsFeedback.showToast(`已创建分组「${created}」`);
    }).catch((e: Object) => {
      HdsFeedback.showToast(e instanceof Error ? e.message : '创建分组失败');
    });
  }

  private commitRenameGroup(): void {
    const oldName = this.renamingGroupOld;
    const nextName = this.renamingGroupInput.trim();
    if (!oldName || !nextName) {
      HdsFeedback.showToast('请输入新的分组名称');
      return;
    }
    PluginRegistry.getInstance().renameCustomGroup(oldName, nextName).then((renamed: string) => {
      if (this.selectedGroup === oldName) {
        this.selectedGroup = renamed;
      }
      this.renamingGroupOld = '';
      this.renamingGroupInput = '';
      this.reloadList();
      HdsFeedback.showToast(`已重命名为「${renamed}」`);
    }).catch((e: Object) => {
      HdsFeedback.showToast(e instanceof Error ? e.message : '重命名分组失败');
    });
  }

  private confirmDeleteGroup(groupName: string): void {
    ThemedDialog.showDialog(this.getUIContext(), {
      title: `删除分组「${groupName}」？`,
      message: '删除分组不会卸载插件，该分组内的插件将变为未分组。',
      buttons: [
        { text: '取消', color: ThemeRuntime.subTextColor(this.appDarkMode) },
        { text: '删除', color: ThemeRuntime.dangerColor(this.appDarkMode) }
      ]
    }, this.appDarkMode).then((res) => {
      if (res.index !== 1) return;
      PluginRegistry.getInstance().deleteCustomGroup(groupName).then(() => {
        if (this.selectedGroup === groupName) {
          this.selectedGroup = '__all__';
        }
        if (this.renamingGroupOld === groupName) {
          this.renamingGroupOld = '';
          this.renamingGroupInput = '';
        }
        this.reloadList();
        HdsFeedback.showToast(`已删除分组「${groupName}」`);
      }).catch((e: Object) => {
        HdsFeedback.showToast(e instanceof Error ? e.message : '删除分组失败');
      });
    }).catch(() => {});
  }

  /** 不搜索且非手动排序时按“已启用 / 已关闭”分组显示；两组都有插件才出组标题，否则就是一整列。 */
  private groupedView(list: InstalledPluginRecord[]): boolean {
    if (this.reorderMode || this.searchKeyword.trim()) return false;
    const enabled = list.filter((rec: InstalledPluginRecord): boolean => rec.enabled).length;
    return enabled > 0 && enabled < list.length;
  }

  private filteredPlugins(): InstalledPluginRecord[] {
    const kw = this.searchKeyword.trim().toLowerCase();
    return this.plugins.filter((rec: InstalledPluginRecord): boolean => {
      const m = rec.manifest;
      if (!this.inGroup(rec, this.selectedGroup)) return false;
      if (!this.inCategory(rec, this.selectedCategory)) return false;
      if (!kw) return true;
      return (
        m.name.toLowerCase().includes(kw) ||
        m.id.toLowerCase().includes(kw) ||
        m.description.toLowerCase().includes(kw) ||
        m.author.toLowerCase().includes(kw) ||
        rec.group.toLowerCase().includes(kw)
      );
    });
  }

  private filteredByEnabled(enabled: boolean): InstalledPluginRecord[] {
    return this.filteredPlugins().filter((rec: InstalledPluginRecord): boolean => rec.enabled === enabled);
  }

  private syncBatchState(): void {
    const snap = this.installQueue.snapshot();
    this.batchMode = snap.active && snap.isBatch;
    this.batchCurrentIndex = snap.currentIndex;
    this.batchTotalCount = snap.total;
    this.batchRemainingAfterCurrent = snap.remainingAfterCurrent;
    this.batchCurrentFileName = snap.currentFileName;
    this.batchCompletedCount = snap.installedCount + snap.upgradedCount;
  }

  private openPreviewSheet(): void {
    this.programmaticSheetClose = false;
    this.showPreviewSheet = true;
  }

  private closePreviewSheetProgrammatically(): void {
    if (!this.showPreviewSheet) return;
    this.programmaticSheetClose = true;
    this.showPreviewSheet = false;
  }

  private presentBatchSummary(summary: PluginBatchSummary): void {
    const headline = formatBatchSummaryMessage(summary);
    if (summary.failures.length === 0) {
      HdsFeedback.showToast(headline);
      return;
    }
    const details = formatBatchFailureDetails(summary.failures, 8);
    ThemedDialog.showDialog(this.getUIContext(), {
      title: summary.abortedCount > 0 ? '批量安装已停止' : '批量安装完成',
      message: details ? `${headline}\n\n失败明细：\n${details}` : headline,
      buttons: [
        { text: '知道了', color: ThemeRuntime.accentColor(this.appDarkMode) }
      ]
    }, this.appDarkMode).catch(() => {
      HdsFeedback.showToast(headline);
    });
  }

  private async pickLocalPluginFile(): Promise<void> {
    if (this.busyMessage || this.activePreview || this.installQueue.isActive()) return;
    try {
      const picked = await selectDocuments(getContext(this) as common.UIAbilityContext, {
        maxSelectNumber: PLUGIN_IMPORT_MAX_FILES,
        fileSuffixFilters: ['插件包|.qyplugin,.zip']
      });
      if (!picked || picked.length === 0) return;
      await this.startLocalPluginImport(picked);
    } catch (e) {
      HdsFeedback.showToast(e instanceof Error ? e.message : '选择插件文件失败');
    }
  }

  private async startLocalPluginImport(uris: string[]): Promise<void> {
    const normalized = this.installQueue.start(uris, PLUGIN_IMPORT_MAX_FILES);
    if (normalized.accepted.length === 0) return;
    if (normalized.truncatedCount > 0) {
      HdsFeedback.showToast(`单次最多安装 ${PLUGIN_IMPORT_MAX_FILES} 个插件，已截取前 ${PLUGIN_IMPORT_MAX_FILES} 个`);
    }
    this.syncBatchState();
    this.batchTransitioning = true;
    this.batchAbortedDuringWork = false;
    try {
      await this.advanceImportQueue(false);
    } finally {
      this.batchTransitioning = false;
    }
  }

  private pathFromUri(value: string): string {
    if (value.startsWith('file://')) {
      try {
        return new fileUri.FileUri(value).path;
      } catch (_) {
        return decodeURIComponent(value.substring(7));
      }
    }
    return value;
  }

  private localPathExists(path: string): boolean {
    try {
      return !!path && fs.accessSync(path);
    } catch (_) {
      return false;
    }
  }

  private async prepareTempZipAndPreview(externalUri: string, indexSalt: number): Promise<PluginInstallPreview> {
    const ctx = getContext(this);
    const tempZip = `${ctx.cacheDir}/plugin_import_${Date.now()}_${indexSalt}_${Math.floor(Math.random() * 10000)}.zip`;
    try {
      if (!fs.accessSync(ctx.cacheDir)) {
        fs.mkdirSync(ctx.cacheDir, true);
      }
      const sourcePath = this.pathFromUri(externalUri);
      let copiedLocal = false;
      if (this.localPathExists(sourcePath)) {
        try {
          await fs.copyFile(sourcePath, tempZip);
          copiedLocal = true;
        } catch (_) {
          copiedLocal = false;
        }
      }
      if (!copiedLocal) {
        const srcUri = externalUri.startsWith('/') ? fileUri.getUriFromPath(externalUri) : externalUri;
        await copyFile(srcUri, fileUri.getUriFromPath(tempZip));
      }
      return await PluginRegistry.getInstance().prepareInstall(tempZip);
    } finally {
      try {
        if (fs.accessSync(tempZip)) fs.unlinkSync(tempZip);
      } catch (_) {}
    }
  }

  private async advanceImportQueue(keepSheetOpen: boolean): Promise<void> {
    const wasBatch = this.installQueue.isBatchMode();
    while (this.installQueue.hasMorePending()) {
      if (this.pageDisappeared || this.batchAbortedDuringWork) {
        const summary = this.installQueue.abortRemaining(false);
        this.syncBatchState();
        this.busyMessage = '';
        this.previewBusyMessage = '';
        this.closePreviewSheetProgrammatically();
        if (wasBatch && !this.pageDisappeared) {
          this.presentBatchSummary(summary);
        }
        return;
      }
      const item = this.installQueue.takeNext();
      if (!item) break;
      this.syncBatchState();
      const statusText = item.isBatch
        ? `正在校验第 ${item.currentIndex}/${item.total} 个插件包…`
        : '正在校验插件包…';
      if (keepSheetOpen && this.showPreviewSheet) {
        this.previewBusyMessage = statusText;
        this.busyMessage = '';
      } else {
        this.busyMessage = statusText;
        this.previewBusyMessage = '';
      }
      try {
        const preview = await this.prepareTempZipAndPreview(item.currentUri, item.currentIndex);
        if (this.pageDisappeared || this.batchAbortedDuringWork) {
          PluginRegistry.getInstance().discardInstall(preview).catch(() => {});
          const summary = this.installQueue.abortRemaining(true);
          this.syncBatchState();
          this.busyMessage = '';
          this.previewBusyMessage = '';
          this.closePreviewSheetProgrammatically();
          if (wasBatch && !this.pageDisappeared) {
            this.presentBatchSummary(summary);
          }
          return;
        }
        this.busyMessage = '';
        this.previewBusyMessage = '';
        this.previewNoticeChecked = WebParseSettingsStore.isNoticeAccepted();
        this.activePreview = preview;
        if (!this.showPreviewSheet) {
          this.openPreviewSheet();
        }
        try {
          this.previewScroller.scrollEdge(Edge.Top);
        } catch (_) {}
        return;
      } catch (e) {
        const errMsg = e instanceof Error ? e.message : '插件包校验失败';
        this.installQueue.recordFailed(item.currentFileName, errMsg);
        this.syncBatchState();
        if (!item.isBatch) {
          this.installQueue.finish();
          this.syncBatchState();
          this.busyMessage = '';
          this.previewBusyMessage = '';
          HdsFeedback.showToast(errMsg);
          return;
        }
        HdsFeedback.showToast(`第 ${item.currentIndex}/${item.total} 个校验失败（${item.currentFileName}）`);
      }
    }

    const summary = this.installQueue.finish();
    this.syncBatchState();
    this.busyMessage = '';
    this.previewBusyMessage = '';
    this.closePreviewSheetProgrammatically();
    if (wasBatch && !this.pageDisappeared) {
      this.presentBatchSummary(summary);
    }
  }

  private async downloadAndPrepareFromUrl(): Promise<void> {
    if (this.busyMessage || this.activePreview || this.installQueue.isActive()) return;
    const targetUrl = this.importUrlInput.trim();
    if (!/^https?:\/\//i.test(targetUrl)) {
      HdsFeedback.showToast('请输入以 http:// 或 https:// 开头的插件地址');
      return;
    }
    this.showUrlImportDialog = false;
    const ctx = getContext(this);
    const tempZip = `${ctx.cacheDir}/plugin_dl_${Date.now()}.zip`;
    this.busyMessage = '正在下载并校验插件包…';
    try {
      if (!fs.accessSync(ctx.cacheDir)) {
        fs.mkdirSync(ctx.cacheDir, true);
      }
      const client = new HttpClient(25000);
      const bin = await client.executeBinary({
        url: targetUrl,
        method: 'GET',
        headers: {},
        connectTimeout: 20000,
        readTimeout: 25000,
        maxResponseBytes: 64 * 1024 * 1024
      });
      if (!bin.success || bin.statusCode < 200 || bin.statusCode >= 300 || bin.data.byteLength === 0) {
        throw new Error(bin.error || `下载失败 (HTTP ${bin.statusCode})`);
      }
      const fd = await fs.open(tempZip, fs.OpenMode.CREATE | fs.OpenMode.TRUNC | fs.OpenMode.WRITE_ONLY);
      try {
        const ab: ArrayBuffer = (bin.data.byteOffset === 0 && bin.data.byteLength === bin.data.buffer.byteLength)
          ? bin.data.buffer as ArrayBuffer
          : bin.data.buffer.slice(bin.data.byteOffset, bin.data.byteOffset + bin.data.byteLength) as ArrayBuffer;
        await fs.write(fd.fd, ab);
      } finally {
        await fs.close(fd);
      }
      const preview = await PluginRegistry.getInstance().prepareInstall(tempZip);
      if (this.pageDisappeared) {
        PluginRegistry.getInstance().discardInstall(preview).catch(() => {});
        return;
      }
      this.previewNoticeChecked = WebParseSettingsStore.isNoticeAccepted();
      this.activePreview = preview;
      this.openPreviewSheet();
      try {
        this.previewScroller.scrollEdge(Edge.Top);
      } catch (_) {}
    } catch (e) {
      HdsFeedback.showToast(e instanceof Error ? e.message : '从链接安装插件失败');
    } finally {
      this.busyMessage = '';
      try {
        if (fs.accessSync(tempZip)) fs.unlinkSync(tempZip);
      } catch (_) {}
    }
  }

  private async confirmInstallPreview(): Promise<void> {
    if (this.batchTransitioning) return;
    const preview = this.activePreview;
    if (!preview) return;
    if (preview.requiresWebParse && !WebParseSettingsStore.isNoticeAccepted()) {
      if (!this.previewNoticeChecked) {
        HdsFeedback.showToast(`请先勾选“${WebParseSettingsStore.NOTICE_CHECK_LABEL}”`);
        return;
      }
      await WebParseSettingsStore.accept(getContext(this));
    }

    const queueActive = this.installQueue.isActive();
    const wasBatch = queueActive && this.installQueue.isBatchMode();
    const hasMore = queueActive && this.installQueue.hasMorePending();
    const currentIdx = this.batchCurrentIndex;
    const totalCnt = this.batchTotalCount;
    const currentName = preview.manifest.name || this.batchCurrentFileName;

    this.batchTransitioning = true;
    this.batchAbortedDuringWork = false;
    this.activePreview = null;
    this.activeInstallSourceText = '';
    const apiInstallToken = this.activeApiInstallToken;
    this.activeApiInstallToken = 0;

    if (hasMore) {
      this.previewBusyMessage = `正在安装第 ${currentIdx}/${totalCnt} 个插件…`;
      this.busyMessage = '';
    } else {
      this.closePreviewSheetProgrammatically();
      this.previewBusyMessage = '';
      this.busyMessage = wasBatch
        ? `正在安装第 ${currentIdx}/${totalCnt} 个插件…`
        : '正在安装插件…';
    }

    try {
      try {
        const rec = await PluginRegistry.getInstance().commitInstall(preview);
        this.reloadList();
        if (queueActive) {
          this.installQueue.recordInstalled(preview.isUpgrade);
          this.syncBatchState();
        }
        if (!wasBatch) {
          HdsFeedback.showToast(preview.isUpgrade
            ? `已升级插件：${rec.manifest.name} (${rec.manifest.version})`
            : `已安装插件：${rec.manifest.name}`);
        }
        if (apiInstallToken > 0) {
          PluginManagerBridge.resolvePendingInstall(apiInstallToken, {
            status: 'installed',
            pluginId: rec.manifest.id,
            name: rec.manifest.name,
            version: rec.manifest.version,
            isUpgrade: preview.isUpgrade
          });
        }
      } catch (e) {
        const errMsg = e instanceof Error ? e.message : '安装插件失败';
        PluginRegistry.getInstance().discardInstall(preview).catch(() => {});
        if (apiInstallToken > 0) {
          PluginManagerBridge.resolvePendingInstall(apiInstallToken, {
            status: 'rejected',
            pluginId: preview.manifest.id,
            name: preview.manifest.name,
            version: preview.manifest.version,
            code: classifyPluginInstallError(e),
            message: errMsg
          });
        }
        if (queueActive) {
          this.installQueue.recordFailed(currentName, errMsg);
          this.syncBatchState();
        }
        if (!wasBatch) {
          HdsFeedback.showToast(errMsg);
        } else {
          HdsFeedback.showToast(`第 ${currentIdx}/${totalCnt} 个安装失败：${currentName}`);
        }
      }

      if (!queueActive) {
        this.busyMessage = '';
        this.previewBusyMessage = '';
        return;
      }

      if (this.pageDisappeared || this.batchAbortedDuringWork) {
        const summary = this.installQueue.abortRemaining(false);
        this.syncBatchState();
        this.busyMessage = '';
        this.previewBusyMessage = '';
        this.closePreviewSheetProgrammatically();
        if (wasBatch && !this.pageDisappeared) {
          this.presentBatchSummary(summary);
        }
        return;
      }

      if (this.installQueue.hasMorePending()) {
        await this.advanceImportQueue(true);
      } else {
        const summary = this.installQueue.finish();
        this.syncBatchState();
        this.busyMessage = '';
        this.previewBusyMessage = '';
        this.closePreviewSheetProgrammatically();
        if (wasBatch && !this.pageDisappeared) {
          this.presentBatchSummary(summary);
        }
      }
    } finally {
      this.batchTransitioning = false;
    }
  }

  private async skipOrCancelCurrentPreview(): Promise<void> {
    if (this.batchTransitioning) return;
    const preview = this.activePreview;
    this.activePreview = null;
    this.activeInstallSourceText = '';
    if (this.activeApiInstallToken > 0) {
      const token = this.activeApiInstallToken;
      this.activeApiInstallToken = 0;
      PluginManagerBridge.resolvePendingInstall(token, {
        status: 'cancelled',
        pluginId: preview ? preview.manifest.id : undefined,
        name: preview ? preview.manifest.name : undefined,
        version: preview ? preview.manifest.version : undefined
      });
    }
    if (preview) {
      PluginRegistry.getInstance().discardInstall(preview).catch(() => {});
    }
    if (!this.installQueue.isActive()) {
      this.closePreviewSheetProgrammatically();
      return;
    }
    if (!this.installQueue.isBatchMode()) {
      this.installQueue.abortRemaining(true);
      this.syncBatchState();
      this.closePreviewSheetProgrammatically();
      return;
    }
    this.installQueue.recordSkipped();
    this.syncBatchState();
    if (this.installQueue.hasMorePending()) {
      this.batchTransitioning = true;
      this.batchAbortedDuringWork = false;
      try {
        await this.advanceImportQueue(true);
      } finally {
        this.batchTransitioning = false;
      }
      return;
    }
    const summary = this.installQueue.finish();
    this.syncBatchState();
    this.closePreviewSheetProgrammatically();
    if (!this.pageDisappeared) {
      this.presentBatchSummary(summary);
    }
  }

  private abortBatchInstall(): void {
    if (this.batchTransitioning) {
      this.batchAbortedDuringWork = true;
      this.closePreviewSheetProgrammatically();
      return;
    }
    const preview = this.activePreview;
    const hadPreview = preview !== null;
    this.activePreview = null;
    this.activeInstallSourceText = '';
    this.previewBusyMessage = '';
    if (this.activeApiInstallToken > 0) {
      const token = this.activeApiInstallToken;
      this.activeApiInstallToken = 0;
      PluginManagerBridge.resolvePendingInstall(token, {
        status: 'cancelled',
        pluginId: preview ? preview.manifest.id : undefined,
        name: preview ? preview.manifest.name : undefined,
        version: preview ? preview.manifest.version : undefined
      });
    }
    this.closePreviewSheetProgrammatically();
    if (preview) {
      PluginRegistry.getInstance().discardInstall(preview).catch(() => {});
    }
    if (!this.installQueue.isActive()) {
      return;
    }
    const wasBatch = this.installQueue.isBatchMode();
    const summary = this.installQueue.abortRemaining(hadPreview);
    this.syncBatchState();
    if (wasBatch && !this.pageDisappeared) {
      this.presentBatchSummary(summary);
    }
  }

  private runtimeBadgeText(runtime: string): string {
    if (runtime === 'python') return 'Python';
    if (runtime === 'html') return 'HTML';
    if (runtime === 'declarative') return '模板';
    return 'JS';
  }

  @Builder
  headerActions() {
    Row({ space: AppSpacing.MD }) {
      ImmersiveHeaderAction({
        icon: $r('sys.symbol.more'),
        accessibilityLabel: '更多',
        onTap: (): void => {
          this.pageMoreSubmenu = '';
          this.showPageMoreMenu = !this.showPageMoreMenu;
        }
      })
        .bindPopup(this.showPageMoreMenu, ImmersiveMaterialRuntime.popupMenuOptions(this.immersiveLightLevel,
          (): void => {
            this.pageMoreMenu();
          }, Placement.BottomRight, this.appDarkMode, ThemeRuntime.accentColor(this.appDarkMode), (): void => {
            this.showPageMoreMenu = false;
            this.pageMoreSubmenu = '';
          }))
    }
    .margin({ right: AppSpacing.XL })
  }

  /** 右下角悬浮的“＋”，样式与书源页、OPDS 书库页的新增按钮一致，点开向上弹出安装方式。 */
  @Builder
  addPluginFloatingButton() {
    Stack() {
      ImmersiveMaterialSurface({
        surfaceWidth: 52,
        surfaceHeight: 52,
        darkMode: this.appDarkMode,
        fallbackColor: ThemeRuntime.cardColor(this.appDarkMode),
        glowColor: `#40${ThemeRuntime.accentColor(this.appDarkMode).substring(1)}`
      }) {
        SymbolGlyph($r('sys.symbol.plus'))
          .fontSize(25)
          .fontColor([ThemeRuntime.accentColor(this.appDarkMode)])
      }
    }
    .width(52)
    .height(52)
    .margin({ right: AppSpacing.XXL, bottom: this.navBarHeight + 22 })
    .accessibilityText('安装插件')
    .accessibilityRole(AccessibilityRoleType.BUTTON)
    .onClick(() => {
      this.showAddMenu = !this.showAddMenu;
    })
    .bindPopup(this.showAddMenu, ImmersiveMaterialRuntime.popupMenuOptions(this.immersiveLightLevel, (): void => {
      this.addMenu();
    }, Placement.TopRight, this.appDarkMode, ThemeRuntime.accentColor(this.appDarkMode), (): void => {
      this.showAddMenu = false;
    }))
  }

  @Builder
  addMenu() {
    Column() {
      PopupMenuAction($r('sys.symbol.square_and_arrow_down'), '从文件导入', ThemeRuntime.primaryTextColor(this.appDarkMode),
        () => {
          this.showAddMenu = false;
          this.pickLocalPluginFile();
        })
      PopupMenuAction($r('sys.symbol.link'), '从链接安装', ThemeRuntime.primaryTextColor(this.appDarkMode), () => {
        this.showAddMenu = false;
        this.importUrlInput = '';
        this.showUrlImportDialog = true;
      })
    }
    .width(180)
    .padding(ImmersiveMaterialRuntime.POPUP_MENU_PADDING)
  }

  @Builder
  sortOptionRow(mode: PluginSortMode, title: string, directionHint: string) {
    Row({ space: AppSpacing.SM }) {
      Text(title)
        .fontSize(AppFontSize.BODY)
        .fontColor(this.sortMode === mode
          ? ThemeRuntime.accentColor(this.appDarkMode)
          : ThemeRuntime.primaryTextColor(this.appDarkMode))
        .fontWeight(this.sortMode === mode ? FontWeight.Medium : FontWeight.Regular)
        .layoutWeight(1)
      if (this.sortMode === mode && directionHint) {
        Text(directionHint)
          .fontSize(11)
          .fontColor(ThemeRuntime.accentColor(this.appDarkMode))
      }
      if (this.sortMode === mode) {
        SymbolGlyph($r('sys.symbol.checkmark'))
          .fontSize(14)
          .fontColor([ThemeRuntime.accentColor(this.appDarkMode)])
      }
    }
    .width('100%')
    .height(40)
    .padding({ left: 12, right: 12 })
    .borderRadius(8)
    .onClick(() => {
      this.selectSortMode(mode);
    })
  }

  @Builder
  pageMoreMenu() {
    Column() {
      if (this.pageMoreSubmenu === 'sort') {
        Row({ space: AppSpacing.XS }) {
          SymbolGlyph($r('sys.symbol.chevron_left'))
            .fontSize(15)
            .fontColor([ThemeRuntime.subTextColor(this.appDarkMode)])
          Text('排序方式')
            .fontSize(AppFontSize.CAPTION)
            .fontWeight(FontWeight.Medium)
            .fontColor(ThemeRuntime.subTextColor(this.appDarkMode))
        }
        .width('100%')
        .height(34)
        .padding({ left: 10, right: 10 })
        .onClick(() => {
          this.pageMoreSubmenu = '';
        })

        Divider()
          .strokeWidth(0.5)
          .color(ThemeRuntime.hairlineColor(this.appDarkMode))
          .margin({ left: 10, right: 10, bottom: 4 })

        this.sortOptionRow('custom', '自定义排序', '')
        this.sortOptionRow('updated', '最近更新', this.sortAscending ? '旧→新' : '新→旧')
        this.sortOptionRow('installed', '安装时间', this.sortAscending ? '旧→新' : '新→旧')
        this.sortOptionRow('name', '插件名称', this.sortAscending ? 'A→Z' : 'Z→A')
      } else {
        PopupMenuAction($r('sys.symbol.sort'), '排序方式', ThemeRuntime.primaryTextColor(this.appDarkMode), () => {
          this.pageMoreSubmenu = 'sort';
        })
        PopupMenuAction(
          $r('sys.symbol.text_arrow_up_and_down'),
          this.reorderMode ? '完成排序' : '手动排序',
          this.reorderMode ? ThemeRuntime.accentColor(this.appDarkMode) : ThemeRuntime.primaryTextColor(this.appDarkMode),
          () => {
            this.showPageMoreMenu = false;
            this.pageMoreSubmenu = '';
            this.reorderMode = !this.reorderMode;
          }
        )
        PopupMenuAction($r('sys.symbol.folder'), '分组管理', ThemeRuntime.primaryTextColor(this.appDarkMode), () => {
          this.showPageMoreMenu = false;
          this.pageMoreSubmenu = '';
          this.newGroupNameInput = '';
          this.renamingGroupOld = '';
          this.renamingGroupInput = '';
          this.showGroupManagerSheet = true;
        })
        Divider()
          .strokeWidth(0.5)
          .color(ThemeRuntime.hairlineColor(this.appDarkMode))
          .margin({ left: 12, right: 12, top: 4, bottom: 4 })
        PopupMenuAction($r('sys.symbol.doc_text'), '插件调试', ThemeRuntime.primaryTextColor(this.appDarkMode), () => {
          this.showPageMoreMenu = false;
          this.pageMoreSubmenu = '';
          router.pushUrl({ url: 'pages/PluginDebug' }).catch(() => {});
        })
      }
    }
    .width(196)
    .padding(ImmersiveMaterialRuntime.POPUP_MENU_PADDING)
  }

  @Builder
  groupChip(id: string, label: string) {
    Text(`${label} ${this.groupCount(id)}`)
      .fontSize(AppFontSize.CAPTION)
      .fontColor(this.selectedGroup === id ? ThemeRuntime.onFillColor(ThemeRuntime.accentColor(this.appDarkMode)) : ThemeRuntime.primaryTextColor(this.appDarkMode))
      .padding({ left: 12, right: 12, top: 5, bottom: 5 })
      .borderRadius(14)
      .backgroundColor(this.selectedGroup === id
        ? ThemeRuntime.accentColor(this.appDarkMode)
        : ThemeRuntime.inputColor(this.appDarkMode))
      .onClick(() => {
        this.selectedGroup = id;
      })
  }

  @Builder
  categoryChip(id: string, label: string) {
    if (id === 'all' || id === this.selectedCategory || this.categoryCount(id) > 0) {
      // 计数必须在 Text 内直接读取 this.plugins：按值传入子 @Builder 的字符串不会随状态刷新。
      Text(`${label} ${this.categoryCount(id)}`)
        .fontSize(AppFontSize.CAPTION)
        .fontColor(this.selectedCategory === id ? ThemeRuntime.onFillColor(ThemeRuntime.accentColor(this.appDarkMode)) : ThemeRuntime.subTextColor(this.appDarkMode))
        .padding({ left: 12, right: 12, top: 6, bottom: 6 })
        .borderRadius(16)
        .backgroundColor(this.selectedCategory === id
          ? ThemeRuntime.accentColor(this.appDarkMode)
          : ThemeRuntime.cardColor(this.appDarkMode))
        .onClick(() => {
          this.selectedCategory = id;
        })
    }
  }

  @Builder
  groupTitle(enabled: boolean) {
    Text(`${enabled ? '已启用' : '已关闭'} · ${this.filteredByEnabled(enabled).length}`)
      .fontSize(AppFontSize.CAPTION)
      .fontColor(ThemeRuntime.subTextColor(this.appDarkMode))
      .width('100%')
      .padding({ left: AppSpacing.XS, top: AppSpacing.XS })
  }

  /** 卡片点按的主动作：有工具面板或底栏面板时打开面板，有票夹样式时去票夹；都没有（或已停用）返回空串，点按改为进配置。 */
  /** 清单 primaryAction 点名的工具面板；没点名工具时为 null。 */
  private primaryTool(rec: InstalledPluginRecord): PluginToolContribution | null {
    const c = rec.manifest.contributes;
    const action = c.primaryAction || '';
    if (!c.tools || c.tools.length === 0) return null;
    if (action.startsWith('tool:')) {
      const id = action.slice('tool:'.length);
      for (const t of c.tools) {
        if (t.id === id) return t;
      }
      return null;
    }
    return action ? null : c.tools[0];
  }

  private primaryHomeTab(rec: InstalledPluginRecord): PluginHomeTabContribution | null {
    const c = rec.manifest.contributes;
    const action = c.primaryAction || '';
    if (!c.homeTabs || c.homeTabs.length === 0) return null;
    if (action.startsWith('homeTab:')) {
      const id = action.slice('homeTab:'.length);
      for (const t of c.homeTabs) {
        if (t.id === id) return t;
      }
      return null;
    }
    return action ? null : c.homeTabs[0];
  }

  private mainActionLabel(rec: InstalledPluginRecord): string {
    if (!rec.enabled) return '';
    const c = rec.manifest.contributes;
    // primaryAction: "settings" 时卡片直接进配置页（返回空串即走配置页）。
    if (c.primaryAction === 'settings') return '';
    const tool = this.primaryTool(rec);
    if (tool) return tool.title || '打开面板';
    const tab = this.primaryHomeTab(rec);
    if (tab) return tab.panelTitle || tab.title || '打开面板';
    if (!c.primaryAction && c.ticketStyles && c.ticketStyles.length > 0) return '去票夹';
    return '';
  }

  private openPluginPanelWithOptionalHandler(
    rec: InstalledPluginRecord,
    title: string,
    panelPath: string,
    basePayload: Record<string, Object>,
    handler?: string
  ): void {
    const show = (initJson: string): void => {
      this.activePanelPluginId = rec.manifest.id;
      this.activePanelTitle = title;
      this.activePanelPath = panelPath;
      this.activePanelInitJson = initJson;
      this.showToolPanelSheet = true;
    };
    if (!handler || rec.manifest.runtime === 'html') {
      show(JSON.stringify(basePayload));
      return;
    }
    PluginRegistry.getInstance()
      .invokePlugin<Object | null>(rec.manifest.id, handler, basePayload, { cpuTimeoutMs: 4000, wallTimeoutMs: 30000 })
      .then((res) => {
        if (res.data && typeof res.data === 'object') {
          show(JSON.stringify(res.data));
        } else {
          show(JSON.stringify(basePayload));
        }
      })
      .catch(() => {
        show(JSON.stringify(basePayload));
      });
  }

  private runMainAction(rec: InstalledPluginRecord): void {
    const c = rec.manifest.contributes;
    const t = this.primaryTool(rec);
    if (t) {
      const payload: Record<string, Object> = {};
      payload['toolId'] = t.id;
      this.openPluginPanelWithOptionalHandler(rec, t.title, t.panel, payload, t.handler);
      return;
    }
    const tab = this.primaryHomeTab(rec);
    if (tab) {
      const payload: Record<string, Object> = {};
      payload['tabId'] = tab.id;
      payload['source'] = 'pluginManager';
      this.openPluginPanelWithOptionalHandler(rec, tab.panelTitle || tab.title, tab.panel, payload, tab.handler);
      return;
    }
    if (!c.primaryAction && c.ticketStyles && c.ticketStyles.length > 0) {
      router.pushUrl({ url: 'pages/TicketAlbum' }).catch(() => {});
    }
  }

  private isHomeTabPinned(pluginId: string, tabId: string): boolean {
    return HomeTabBarSettingsStore.isTabPinned(
      this.homeTabBarLayout,
      this.homeExtraTab,
      this.webParseEnabled,
      buildPluginHomeTabId(pluginId, tabId)
    );
  }

  private pinnableHomeTabs(rec: InstalledPluginRecord): PluginHomeTabContribution[] {
    const list = rec.manifest.contributes.homeTabs || [];
    const out: PluginHomeTabContribution[] = [];
    for (const tab of list) {
      if (tab.slot !== 'toolsOnly') {
        out.push(tab);
      }
    }
    return out;
  }

  private pinHomeTabLabel(rec: InstalledPluginRecord, tab: PluginHomeTabContribution): string {
    const multi = this.pinnableHomeTabs(rec).length > 1;
    if (this.isHomeTabPinned(rec.manifest.id, tab.id)) {
      return multi ? `从底栏移除「${tab.title}」` : '从底栏移除';
    }
    return multi ? `添加「${tab.title}」到底栏` : '添加到底栏';
  }

  private togglePinHomeTab(rec: InstalledPluginRecord, tab: PluginHomeTabContribution): void {
    if (tab.slot === 'toolsOnly') {
      HdsFeedback.showToast('该轻应用仅限在轻应用入口中使用');
      return;
    }
    const fullId = buildPluginHomeTabId(rec.manifest.id, tab.id);
    const pinned = this.isHomeTabPinned(rec.manifest.id, tab.id);
    if (pinned) {
      HomeTabBarSettingsStore.unpinTab(getContext(this), fullId, this.webParseEnabled).then(() => {
        HdsFeedback.showToast(`已从底栏移除「${tab.title}」`);
      }).catch((error: Error) => {
        console.warn('更新插件底栏项失败:', error);
        HdsFeedback.showToast('保存底栏设置失败');
      });
      return;
    }
    HomeTabBarSettingsStore.pinTab(getContext(this), fullId, this.webParseEnabled).then((res) => {
      if (res === 'full') {
        HdsFeedback.showToast('底栏已满 3 个自定义项，请在「外观 › 底栏设置」中调整');
      } else {
        HdsFeedback.showToast(`已将「${tab.title}」添加到底栏`);
      }
    }).catch((error: Error) => {
      console.warn('更新插件底栏项失败:', error);
      HdsFeedback.showToast('保存底栏设置失败');
    });
  }

  private openPluginSettings(pluginId: string): void {
    router.pushUrl({ url: 'pages/PluginSettings', params: { pluginId: pluginId } }).catch(() => {});
  }

  private openPluginDebug(pluginId: string): void {
    router.pushUrl({ url: 'pages/PluginDebug', params: { pluginId: pluginId } }).catch(() => {});
  }

  /** 插件在书里留过划线时问一句要不要一起删；返回 null 表示用户关掉了弹窗，不卸载。 */
  private async askRemovePluginAnnotations(rec: InstalledPluginRecord): Promise<boolean | null> {
    let count = 0;
    try {
      const db = AppDatabase.getInstance();
      await db.initWithContext(getContext(this));
      count = await db.countPluginAnnotations(rec.manifest.id);
    } catch (error) {
      console.warn('统计插件划线失败:', String(error));
    }
    if (count === 0) return false;
    try {
      const res = await ThemedDialog.showDialog(this.getUIContext(), {
        title: '删除它留下的划线？',
        message: `「${rec.manifest.name}」在书里创建了 ${count} 条划线或笔记。保留的话，卸载后仍会显示在书里；已收进“我的摘录”的不受影响。`,
        buttons: [
          { text: '保留', color: ThemeRuntime.primaryTextColor(this.appDarkMode) },
          { text: '一并删除', color: ThemeRuntime.dangerColor(this.appDarkMode) }
        ]
      }, this.appDarkMode);
      return res.index === 1;
    } catch (_) {
      return null;
    }
  }

  private async confirmUninstall(rec: InstalledPluginRecord): Promise<void> {
    const removesSources = getManifestContentSources(rec.manifest).length > 0;
    let index = -1;
    try {
      const res = await ThemedDialog.showDialog(this.getUIContext(), {
        title: `卸载「${rec.manifest.name}」？`,
        message: removesSources
          ? '插件文件、配置和保存的密钥会一并删除，它提供的书源也会移除，无法恢复。'
          : '插件文件、配置和保存的密钥会一并删除，无法恢复。',
        buttons: [
          { text: '取消', color: ThemeRuntime.subTextColor(this.appDarkMode) },
          { text: '卸载', color: ThemeRuntime.dangerColor(this.appDarkMode) }
        ]
      }, this.appDarkMode);
      index = res.index;
    } catch (_) {
      return;
    }
    if (index !== 1) return;
    const removeAnnotations = await this.askRemovePluginAnnotations(rec);
    if (removeAnnotations === null) return;
    try {
      await PluginRegistry.getInstance().uninstallPlugin(rec.manifest.id);
      if (removeAnnotations) await AppDatabase.getInstance().deletePluginAnnotations(rec.manifest.id);
      this.reloadList();
      HdsFeedback.showToast(`已卸载 ${rec.manifest.name}`);
    } catch (e) {
      HdsFeedback.showToast(e instanceof Error ? e.message : '卸载失败');
    }
  }

  @Builder
  pluginActionMenu(rec: InstalledPluginRecord) {
    Column() {
      if (rec.enabled && this.pinnableHomeTabs(rec).length > 0) {
        ForEach(this.pinnableHomeTabs(rec), (tab: PluginHomeTabContribution) => {
          PopupMenuAction(
            $r('sys.symbol.pin'),
            this.pinHomeTabLabel(rec, tab),
            this.isHomeTabPinned(rec.manifest.id, tab.id)
              ? ThemeRuntime.accentColor(this.appDarkMode)
              : ThemeRuntime.primaryTextColor(this.appDarkMode),
            () => {
              this.actionPluginId = '';
              this.togglePinHomeTab(rec, tab);
            }
          )
        }, (tab: PluginHomeTabContribution) => tab.id)
        Divider()
          .strokeWidth(0.5)
          .color(ThemeRuntime.hairlineColor(this.appDarkMode))
          .margin({ left: 12, right: 12, top: 4, bottom: 4 })
      }
      PopupMenuAction($r('sys.symbol.arrow_up_to_line'), '移至顶部', ThemeRuntime.primaryTextColor(this.appDarkMode), () => {
        this.actionPluginId = '';
        this.movePluginTop(rec.manifest.id, rec.manifest.name);
      })
      PopupMenuAction($r('sys.symbol.folder'), rec.group ? `分组：${rec.group}` : '设置分组',
        rec.group ? ThemeRuntime.accentColor(this.appDarkMode) : ThemeRuntime.primaryTextColor(this.appDarkMode), () => {
        this.actionPluginId = '';
        this.openGroupPicker(rec.manifest.id);
      })
      Divider()
        .strokeWidth(0.5)
        .color(ThemeRuntime.hairlineColor(this.appDarkMode))
        .margin({ left: 12, right: 12, top: 4, bottom: 4 })
      PopupMenuAction($r('sys.symbol.gearshape'), '配置', ThemeRuntime.primaryTextColor(this.appDarkMode), () => {
        this.actionPluginId = '';
        this.openPluginSettings(rec.manifest.id);
      })
      PopupMenuAction($r('sys.symbol.doc_text'), '调试', ThemeRuntime.primaryTextColor(this.appDarkMode), () => {
        this.actionPluginId = '';
        this.openPluginDebug(rec.manifest.id);
      })
      Divider()
        .strokeWidth(0.5)
        .color(ThemeRuntime.hairlineColor(this.appDarkMode))
        .margin({ left: 12, right: 12, top: 4, bottom: 4 })
      PopupMenuAction($r('sys.symbol.trash'), '卸载', ThemeRuntime.dangerColor(this.appDarkMode), () => {
        this.actionPluginId = '';
        this.confirmUninstall(rec);
      })
    }
    .width(180)
    .padding(ImmersiveMaterialRuntime.POPUP_MENU_PADDING)
  }

  @Builder
  pluginCard(rec: InstalledPluginRecord, reorderIndex: number = -1, reorderTotal: number = 0) {
    Column({ space: AppSpacing.SM }) {
      Row({ space: AppSpacing.MD }) {
        Column({ space: 4 }) {
          Row({ space: 6 }) {
            Text(rec.manifest.name)
              .fontSize(AppFontSize.BODY_LARGE)
              .fontWeight(FontWeight.Medium)
              .fontColor(rec.enabled
                ? ThemeRuntime.primaryTextColor(this.appDarkMode)
                : ThemeRuntime.subTextColor(this.appDarkMode))
              .maxLines(1)
              .textOverflow({ overflow: TextOverflow.Ellipsis })
              .flexShrink(1)
            Text(this.runtimeBadgeText(rec.manifest.runtime))
              .fontSize(11)
              .fontColor(rec.enabled ? ThemeRuntime.accentColor(this.appDarkMode) : ThemeRuntime.subTextColor(this.appDarkMode))
              .padding({ left: 6, right: 6, top: 2, bottom: 2 })
              .borderRadius(6)
              .backgroundColor(rec.enabled
                ? (this.appDarkMode ? '#24344D' : '#EBF3FF')
                : ThemeRuntime.inputColor(this.appDarkMode))
              .maxLines(1)
              .flexShrink(0)
          }
          .width('100%')
          if (rec.manifest.description) {
            Text(rec.manifest.description)
              .fontSize(AppFontSize.CAPTION)
              .fontColor(ThemeRuntime.subTextColor(this.appDarkMode))
              .maxLines(2)
              .textOverflow({ overflow: TextOverflow.Ellipsis })
          }
        }
        .alignItems(HorizontalAlign.Start)
        .layoutWeight(1)
        .opacity(rec.enabled ? 1 : 0.6)

        if (this.reorderMode) {
          Row({ space: 6 }) {
            Stack({ alignContent: Alignment.Center }) {
              SymbolGlyph($r('sys.symbol.arrow_up_to_line'))
                .fontSize(15)
                .fontColor([reorderIndex > 0 ? ThemeRuntime.primaryTextColor(this.appDarkMode) : ThemeRuntime.subTextColor(this.appDarkMode)])
            }
            .width(30)
            .height(30)
            .borderRadius(15)
            .backgroundColor(ThemeRuntime.inputColor(this.appDarkMode))
            .opacity(reorderIndex > 0 ? 1 : 0.35)
            .enabled(reorderIndex > 0)
            .accessibilityText(`置顶${rec.manifest.name}`)
            .onClick(() => this.movePluginTop(rec.manifest.id, rec.manifest.name))

            Stack({ alignContent: Alignment.Center }) {
              SymbolGlyph($r('sys.symbol.chevron_up'))
                .fontSize(15)
                .fontColor([reorderIndex > 0 ? ThemeRuntime.primaryTextColor(this.appDarkMode) : ThemeRuntime.subTextColor(this.appDarkMode)])
            }
            .width(30)
            .height(30)
            .borderRadius(15)
            .backgroundColor(ThemeRuntime.inputColor(this.appDarkMode))
            .opacity(reorderIndex > 0 ? 1 : 0.35)
            .enabled(reorderIndex > 0)
            .accessibilityText(`上移${rec.manifest.name}`)
            .onClick(() => this.movePluginInView(rec.manifest.id, -1))

            Stack({ alignContent: Alignment.Center }) {
              SymbolGlyph($r('sys.symbol.chevron_down'))
                .fontSize(15)
                .fontColor([reorderIndex >= 0 && reorderIndex < reorderTotal - 1
                  ? ThemeRuntime.primaryTextColor(this.appDarkMode)
                  : ThemeRuntime.subTextColor(this.appDarkMode)])
            }
            .width(30)
            .height(30)
            .borderRadius(15)
            .backgroundColor(ThemeRuntime.inputColor(this.appDarkMode))
            .opacity(reorderIndex >= 0 && reorderIndex < reorderTotal - 1 ? 1 : 0.35)
            .enabled(reorderIndex >= 0 && reorderIndex < reorderTotal - 1)
            .accessibilityText(`下移${rec.manifest.name}`)
            .onClick(() => this.movePluginInView(rec.manifest.id, 1))
          }
          .flexShrink(0)
        } else {
          AdaptiveSwitch({
            isOn: rec.enabled,
            // 每张卡片一个开关，挂沉浸材质时一屏六七块逐帧重算，滑动掉帧。
            immersive: false,
            onChange: (isOn: boolean) => {
              PluginRegistry.getInstance().setPluginEnabled(rec.manifest.id, isOn).then(() => {
                this.reloadList();
                if (isOn && requiresWebParseGate(rec.manifest) && !WebParseSettingsStore.isNoticeAccepted()) {
                  router.pushUrl({ url: 'pages/WebParseNotice', params: { mode: 'accept' } }).catch(() => {});
                }
              }).catch((e: Object) => {
                HdsFeedback.showToast(e instanceof Error ? e.message : '切换状态失败');
              });
            }
          })
        }
      }
      .width('100%')

      if (this.pluginFailures[rec.manifest.id] && !this.reorderMode) {
        Text(this.pluginFailures[rec.manifest.id])
          .fontSize(11)
          .fontColor(ThemeRuntime.dangerColor(this.appDarkMode))
          .maxLines(2)
          .textOverflow({ overflow: TextOverflow.Ellipsis })
          .width('100%')
          .accessibilityText(`${this.pluginFailures[rec.manifest.id]}，点按查看调试台`)
          .onClick(() => this.openPluginDebug(rec.manifest.id))
      }

      Row({ space: AppSpacing.SM }) {
        Text(`${rec.manifest.author || rec.manifest.id} · v${rec.manifest.version}`)
          .fontSize(11)
          .fontColor(ThemeRuntime.subTextColor(this.appDarkMode))
          .maxLines(1)
          .textOverflow({ overflow: TextOverflow.Ellipsis })
          .layoutWeight(1)
          .opacity(rec.enabled ? 1 : 0.6)

        if (rec.group) {
          Row({ space: 3 }) {
            SymbolGlyph($r('sys.symbol.folder'))
              .fontSize(10)
              .fontColor([ThemeRuntime.accentColor(this.appDarkMode)])
            Text(rec.group)
              .fontSize(10)
              .fontColor(ThemeRuntime.accentColor(this.appDarkMode))
              .maxLines(1)
          }
          .padding({ left: 6, right: 6, top: 2, bottom: 2 })
          .borderRadius(8)
          .backgroundColor(ThemeRuntime.inputColor(this.appDarkMode))
          .flexShrink(0)
          .onClick(() => {
            if (!this.reorderMode) {
              this.selectedGroup = rec.group;
            }
          })
        }

        if (!this.reorderMode) {
          Stack() {
            SymbolGlyph($r('sys.symbol.dot_grid_1x2'))
              .fontSize(16)
              .fontColor([ThemeRuntime.subTextColor(this.appDarkMode)])
          }
          .width(28)
          .height(28)
          .flexShrink(0)
          .borderRadius(14)
          .backgroundColor(ThemeRuntime.inputColor(this.appDarkMode))
          .accessibilityText('更多操作')
          .onClick(() => {
            this.actionPluginId = this.actionPluginId === rec.manifest.id ? '' : rec.manifest.id;
          })
          .bindPopup(this.actionPluginId === rec.manifest.id,
            ImmersiveMaterialRuntime.popupMenuOptions(this.immersiveLightLevel, (): void => {
              this.pluginActionMenu(rec);
            }, Placement.BottomRight, this.appDarkMode, ThemeRuntime.accentColor(this.appDarkMode), (): void => {
              if (this.actionPluginId === rec.manifest.id) this.actionPluginId = '';
            }))
        }
      }
      .width('100%')
    }
    .width('100%')
    .padding(AppSpacing.LG)
    .borderRadius(ThemeRuntime.cardRadius())
    .backgroundColor(ThemeRuntime.cardColor(this.appDarkMode))
    .onClick(() => {
      if (this.reorderMode) return;
      // 点卡片优先进插件主页（工具面板 / 底栏面板 / 票夹）；没有主页或已停用时回落到配置页。
      if (this.mainActionLabel(rec)) {
        this.runMainAction(rec);
      } else {
        this.openPluginSettings(rec.manifest.id);
      }
    })
  }

  @Builder
  previewSheetContent() {
    Column({ space: AppSpacing.MD }) {
      if (this.activePreview) {
        Column({ space: 4 }) {
          Row({ space: AppSpacing.SM }) {
            Text(this.activePreview.isUpgrade ? '确认升级插件' : '确认安装插件')
              .fontSize(AppFontSize.TITLE)
              .fontWeight(FontWeight.Bold)
              .fontColor(ThemeRuntime.primaryTextColor(this.appDarkMode))
              .layoutWeight(1)
            if (this.batchMode) {
              Text(`${this.batchCurrentIndex} / ${this.batchTotalCount}`)
                .fontSize(AppFontSize.CAPTION)
                .fontWeight(FontWeight.Medium)
                .fontColor(ThemeRuntime.accentColor(this.appDarkMode))
                .padding({ left: 10, right: 10, top: 4, bottom: 4 })
                .borderRadius(12)
                .backgroundColor(this.appDarkMode ? '#24344D' : '#EBF3FF')
            }
          }
          .width('100%')
          .alignItems(VerticalAlign.Center)

          if (this.batchMode) {
            Row({ space: AppSpacing.SM }) {
              Text(this.batchCurrentFileName)
                .fontSize(AppFontSize.CAPTION)
                .fontColor(ThemeRuntime.subTextColor(this.appDarkMode))
                .maxLines(1)
                .textOverflow({ overflow: TextOverflow.Ellipsis })
                .layoutWeight(1)
              if (this.batchCompletedCount > 0) {
                Text(`已完成 ${this.batchCompletedCount} 个`)
                  .fontSize(AppFontSize.CAPTION)
                  .fontColor(ThemeRuntime.accentColor(this.appDarkMode))
                  .flexShrink(0)
              }
            }
            .width('100%')
          }
        }
        .width('100%')

        Scroll(this.previewScroller) {
          Column({ space: AppSpacing.MD }) {
            Column({ space: 6 }) {
              Text(`${this.activePreview.manifest.name} (${this.activePreview.manifest.runtime.toUpperCase()})`)
                .fontSize(AppFontSize.BODY_LARGE)
                .fontWeight(FontWeight.Medium)
                .fontColor(ThemeRuntime.primaryTextColor(this.appDarkMode))
              Text(this.activePreview.isUpgrade
                ? `标识：${this.activePreview.manifest.id} · 版本 ${this.activePreview.previousVersion} → ${this.activePreview.manifest.version}`
                : `标识：${this.activePreview.manifest.id} · 版本 ${this.activePreview.manifest.version}`)
                .fontSize(AppFontSize.CAPTION)
                .fontColor(ThemeRuntime.subTextColor(this.appDarkMode))
              if (this.activePreview.manifest.description) {
                Text(this.activePreview.manifest.description)
                  .fontSize(AppFontSize.BODY)
                  .fontColor(ThemeRuntime.primaryTextColor(this.appDarkMode))
              }
            }
            .width('100%')
            .alignItems(HorizontalAlign.Start)
            .padding(AppSpacing.MD)
            .borderRadius(ThemeRuntime.mediumRadius())
            .backgroundColor(ThemeRuntime.cardColor(this.appDarkMode))

            Column({ space: 4 }) {
              Text('来源与签名')
                .fontSize(AppFontSize.CAPTION)
                .fontColor(ThemeRuntime.subTextColor(this.appDarkMode))
              if (this.activeInstallSourceText) {
                Text(this.activeInstallSourceText)
                  .fontSize(AppFontSize.CAPTION)
                  .fontWeight(FontWeight.Medium)
                  .fontColor(ThemeRuntime.accentColor(this.appDarkMode))
              }
              Text(this.activePreview.signed
                ? `已签名 · 签名者 ${formatSignerFingerprint(this.activePreview.signerFingerprint)}`
                : '未签名')
                .fontSize(AppFontSize.BODY)
                .fontColor(this.activePreview.signed
                  ? ThemeRuntime.primaryTextColor(this.appDarkMode)
                  : ThemeRuntime.warningColor(this.appDarkMode))
              ForEach(this.activePreview.trustNotes, (note: string) => {
                Text(`• ${note}`)
                  .fontSize(AppFontSize.CAPTION)
                  .fontColor(ThemeRuntime.warningColor(this.appDarkMode))
              }, (note: string, idx: number) => `${this.batchCurrentIndex}:trust:${idx}:${note}`)
            }
            .width('100%')
            .alignItems(HorizontalAlign.Start)

            if (this.activePreview.addedPermissions.length > 0 || this.activePreview.addedDomains.length > 0) {
              Column({ space: 4 }) {
                Text('本次升级新增')
                  .fontSize(AppFontSize.CAPTION)
                  .fontColor(ThemeRuntime.subTextColor(this.appDarkMode))
                if (this.activePreview.addedPermissions.length > 0) {
                  Text(`权限：${this.activePreview.addedPermissions.join(', ')}`)
                    .fontSize(AppFontSize.BODY)
                    .fontColor(ThemeRuntime.dangerColor(this.appDarkMode))
                }
                if (this.activePreview.addedDomains.length > 0) {
                  Text(`联网域名：${this.activePreview.addedDomains.join(', ')}`)
                    .fontSize(AppFontSize.BODY)
                    .fontColor(ThemeRuntime.dangerColor(this.appDarkMode))
                }
              }
              .width('100%')
              .alignItems(HorizontalAlign.Start)
            }

            if (this.activePreview.contributionLabels.length > 0) {
              Column({ space: 4 }) {
                Text('提供的扩展能力')
                  .fontSize(AppFontSize.CAPTION)
                  .fontColor(ThemeRuntime.subTextColor(this.appDarkMode))
                Text(this.activePreview.contributionLabels.join(' · '))
                  .fontSize(AppFontSize.BODY)
                  .fontColor(ThemeRuntime.primaryTextColor(this.appDarkMode))
              }
              .width('100%')
              .alignItems(HorizontalAlign.Start)
            }

            Column({ space: 4 }) {
              Text('申请权限与安全说明')
                .fontSize(AppFontSize.CAPTION)
                .fontColor(ThemeRuntime.subTextColor(this.appDarkMode))
              Text(this.activePreview.manifest.permissions.length > 0
                ? `权限项：${this.activePreview.manifest.permissions.join(', ')}`
                : '零特殊系统权限（纯沙箱运行）')
                .fontSize(AppFontSize.BODY)
                .fontColor(ThemeRuntime.primaryTextColor(this.appDarkMode))
              ForEach(this.activePreview.highRiskNotes, (note: string) => {
                Text(`• ${note}`)
                  .fontSize(AppFontSize.CAPTION)
                  .fontColor(ThemeRuntime.accentColor(this.appDarkMode))
              }, (note: string, idx: number) => `${this.batchCurrentIndex}:risk:${idx}:${note}`)
            }
            .width('100%')
            .alignItems(HorizontalAlign.Start)

            if (this.activePreview.requiresWebParse && !this.webParseNoticeAccepted) {
              Column({ space: AppSpacing.SM }) {
                Row() {
                  Text('在线内容扩展使用须知')
                    .fontSize(AppFontSize.CAPTION)
                    .fontWeight(FontWeight.Medium)
                    .fontColor(ThemeRuntime.primaryTextColor(this.appDarkMode))
                    .layoutWeight(1)
                  Text('查看全文')
                    .fontSize(AppFontSize.CAPTION)
                    .fontColor(ThemeRuntime.accentColor(this.appDarkMode))
                    .onClick(() => {
                      router.pushUrl({ url: 'pages/WebParseNotice', params: { mode: 'view' } });
                    })
                }
                .width('100%')

                Text(WebParseSettingsStore.NOTICE_INTRO)
                  .fontSize(12)
                  .lineHeight(18)
                  .fontColor(ThemeRuntime.subTextColor(this.appDarkMode))

                Row({ space: AppSpacing.SM }) {
                  Checkbox()
                    .select(this.previewNoticeChecked)
                    .selectedColor(ThemeRuntime.accentColor(this.appDarkMode))
                    .onChange((val: boolean) => {
                      this.previewNoticeChecked = val;
                    })
                  Text(WebParseSettingsStore.NOTICE_CHECK_LABEL)
                    .fontSize(AppFontSize.CAPTION)
                    .fontColor(ThemeRuntime.primaryTextColor(this.appDarkMode))
                    .layoutWeight(1)
                    .onClick(() => {
                      this.previewNoticeChecked = !this.previewNoticeChecked;
                    })
                }
                .width('100%')
                .alignItems(VerticalAlign.Center)
              }
              .width('100%')
              .padding(AppSpacing.MD)
              .borderRadius(ThemeRuntime.mediumRadius())
              .backgroundColor(ThemeRuntime.cardColor(this.appDarkMode))
            }
          }
          .width('100%')
        }
        .width('100%')
        .constraintSize({ maxHeight: 420 })
        .scrollBar(BarState.Off)
        .edgeEffect(EdgeEffect.Spring)

        Row({ space: AppSpacing.MD }) {
          Button(this.batchMode ? '跳过' : '取消')
            .layoutWeight(1)
            .height(42)
            .fontColor(ThemeRuntime.primaryTextColor(this.appDarkMode))
            .backgroundColor(ThemeRuntime.cardColor(this.appDarkMode))
            .onClick(() => {
              this.skipOrCancelCurrentPreview();
            })
          Button(this.activePreview.isUpgrade ? '覆盖升级' : '确认安装')
            .layoutWeight(1)
            .height(42)
            .fontColor(ThemeRuntime.onFillColor(ThemeRuntime.accentColor(this.appDarkMode)))
            .backgroundColor(ThemeRuntime.accentColor(this.appDarkMode))
            .onClick(() => {
              this.confirmInstallPreview();
            })
        }
        .width('100%')
        .margin({ top: AppSpacing.SM })

        if (this.batchMode && this.batchRemainingAfterCurrent > 0) {
          Text(`取消剩余全部安装（含当前共 ${this.batchRemainingAfterCurrent + 1} 个）`)
            .fontSize(AppFontSize.CAPTION)
            .fontColor(ThemeRuntime.subTextColor(this.appDarkMode))
            .textAlign(TextAlign.Center)
            .width('100%')
            .padding({ top: 4, bottom: 2 })
            .onClick(() => {
              this.abortBatchInstall();
            })
        }
      } else if (this.previewBusyMessage) {
        Column({ space: AppSpacing.MD }) {
          if (this.batchMode) {
            Row({ space: AppSpacing.SM }) {
              Text('批量安装插件')
                .fontSize(AppFontSize.TITLE)
                .fontWeight(FontWeight.Bold)
                .fontColor(ThemeRuntime.primaryTextColor(this.appDarkMode))
                .layoutWeight(1)
              Text(`${this.batchCurrentIndex} / ${this.batchTotalCount}`)
                .fontSize(AppFontSize.CAPTION)
                .fontWeight(FontWeight.Medium)
                .fontColor(ThemeRuntime.accentColor(this.appDarkMode))
                .padding({ left: 10, right: 10, top: 4, bottom: 4 })
                .borderRadius(12)
                .backgroundColor(this.appDarkMode ? '#24344D' : '#EBF3FF')
            }
            .width('100%')
            .alignItems(VerticalAlign.Center)
          }

          Row({ space: AppSpacing.MD }) {
            LoadingProgress()
              .width(24)
              .height(24)
              .color(ThemeRuntime.accentColor(this.appDarkMode))
            Text(this.previewBusyMessage)
              .fontSize(AppFontSize.BODY)
              .fontColor(ThemeRuntime.primaryTextColor(this.appDarkMode))
              .layoutWeight(1)
          }
          .width('100%')
          .padding({ top: AppSpacing.XL, bottom: AppSpacing.XL, left: AppSpacing.LG, right: AppSpacing.LG })
          .borderRadius(ThemeRuntime.mediumRadius())
          .backgroundColor(ThemeRuntime.cardColor(this.appDarkMode))
        }
        .width('100%')
      }
    }
    .width('100%')
    .padding({
      left: AppSpacing.XL,
      right: AppSpacing.XL,
      top: AppSpacing.XL,
      bottom: Math.max(this.navBarHeight, AppSpacing.LG) + AppSpacing.MD
    })
  }

  @Builder
  toolPanelSheetContent() {
    Column() {
      Row() {
        Text(this.toolPanelNavState.title || this.activePanelTitle || '插件面板')
          .fontSize(AppFontSize.BODY_LARGE)
          .fontWeight(FontWeight.Medium)
          .fontColor(ThemeRuntime.primaryTextColor(this.appDarkMode))
          .layoutWeight(1)
        Button('关闭')
          .height(30)
          .fontSize(AppFontSize.CAPTION)
          .fontColor(ThemeRuntime.subTextColor(this.appDarkMode))
          .backgroundColor(Color.Transparent)
          .onClick(() => {
            this.showToolPanelSheet = false;
          })
      }
      .width('100%')
      .padding({ left: AppSpacing.LG, right: AppSpacing.MD, top: AppSpacing.SM, bottom: AppSpacing.SM })

      PluginSandboxWebView({
        pluginId: this.activePanelPluginId,
        panelPath: this.activePanelPath,
        initialDataJson: this.activePanelInitJson,
        darkMode: this.appDarkMode,
        navController: this.toolPanelNav,
        onCloseRequest: () => {
          this.showToolPanelSheet = false;
        },
        onNavigationChange: (state: PluginPanelNavState): void => {
          this.toolPanelNavState = state;
        }
      })
        .layoutWeight(1)
        .width('100%')
    }
    .width('100%')
    .height('100%')
    .backgroundColor(ThemeRuntime.pageColor(this.appDarkMode))
  }

  private groupPickerTargetRecord(): InstalledPluginRecord | null {
    if (!this.groupPickerPluginId) return null;
    return this.plugins.find((rec: InstalledPluginRecord): boolean => rec.manifest.id === this.groupPickerPluginId) || null;
  }

  @Builder
  groupManagerSheetContent() {
    Column({ space: AppSpacing.MD }) {
      Row() {
        Text('插件分组管理')
          .fontSize(AppFontSize.TITLE)
          .fontWeight(FontWeight.Bold)
          .fontColor(ThemeRuntime.primaryTextColor(this.appDarkMode))
          .layoutWeight(1)
        Button('关闭')
          .height(30)
          .fontSize(AppFontSize.CAPTION)
          .fontColor(ThemeRuntime.subTextColor(this.appDarkMode))
          .backgroundColor(Color.Transparent)
          .onClick(() => {
            this.showGroupManagerSheet = false;
          })
      }
      .width('100%')

      Row({ space: AppSpacing.SM }) {
        TextInput({ placeholder: '输入新分组名称（最多 20 字）', text: this.newGroupNameInput })
          .height(40)
          .layoutWeight(1)
          .backgroundColor(ThemeRuntime.cardColor(this.appDarkMode))
          .fontColor(ThemeRuntime.primaryTextColor(this.appDarkMode))
          .borderRadius(ThemeRuntime.mediumRadius())
          .onChange((val: string) => {
            this.newGroupNameInput = val;
          })
        Button('新建')
          .height(40)
          .fontSize(AppFontSize.BODY)
          .fontColor(ThemeRuntime.onFillColor(ThemeRuntime.accentColor(this.appDarkMode)))
          .backgroundColor(ThemeRuntime.accentColor(this.appDarkMode))
          .onClick(() => this.createGroupFromManager())
      }
      .width('100%')

      if (this.customGroups.length === 0) {
        Text('还没有自定义分组，可先在上方新建分组，或在插件卡片的「⋯」菜单里直接分组。')
          .fontSize(AppFontSize.CAPTION)
          .fontColor(ThemeRuntime.subTextColor(this.appDarkMode))
          .width('100%')
          .padding(AppSpacing.LG)
          .borderRadius(ThemeRuntime.cardRadius())
          .backgroundColor(ThemeRuntime.cardColor(this.appDarkMode))
      } else {
        Scroll() {
          Column({ space: AppSpacing.SM }) {
            ForEach(this.customGroups, (groupName: string) => {
              Column({ space: AppSpacing.SM }) {
                if (this.renamingGroupOld === groupName) {
                  Row({ space: AppSpacing.SM }) {
                    TextInput({ placeholder: '新分组名', text: this.renamingGroupInput })
                      .height(36)
                      .layoutWeight(1)
                      .backgroundColor(ThemeRuntime.inputColor(this.appDarkMode))
                      .fontColor(ThemeRuntime.primaryTextColor(this.appDarkMode))
                      .onChange((val: string) => {
                        this.renamingGroupInput = val;
                      })
                    Button('保存')
                      .height(34)
                      .fontSize(AppFontSize.CAPTION)
                      .fontColor(ThemeRuntime.onFillColor(ThemeRuntime.accentColor(this.appDarkMode)))
                      .backgroundColor(ThemeRuntime.accentColor(this.appDarkMode))
                      .onClick(() => this.commitRenameGroup())
                    Button('取消')
                      .height(34)
                      .fontSize(AppFontSize.CAPTION)
                      .fontColor(ThemeRuntime.subTextColor(this.appDarkMode))
                      .backgroundColor(ThemeRuntime.inputColor(this.appDarkMode))
                      .onClick(() => {
                        this.renamingGroupOld = '';
                        this.renamingGroupInput = '';
                      })
                  }
                  .width('100%')
                } else {
                  Row({ space: AppSpacing.SM }) {
                    SymbolGlyph($r('sys.symbol.folder'))
                      .fontSize(18)
                      .fontColor([ThemeRuntime.accentColor(this.appDarkMode)])
                    Column({ space: 2 }) {
                      Text(groupName)
                        .fontSize(AppFontSize.BODY)
                        .fontWeight(FontWeight.Medium)
                        .fontColor(ThemeRuntime.primaryTextColor(this.appDarkMode))
                      Text(`${this.groupCount(groupName)} 个插件`)
                        .fontSize(11)
                        .fontColor(ThemeRuntime.subTextColor(this.appDarkMode))
                    }
                    .alignItems(HorizontalAlign.Start)
                    .layoutWeight(1)

                    Stack({ alignContent: Alignment.Center }) {
                      SymbolGlyph($r('sys.symbol.square_and_pencil'))
                        .fontSize(16)
                        .fontColor([ThemeRuntime.primaryTextColor(this.appDarkMode)])
                    }
                    .width(32)
                    .height(32)
                    .borderRadius(16)
                    .backgroundColor(ThemeRuntime.inputColor(this.appDarkMode))
                    .accessibilityText(`重命名分组${groupName}`)
                    .onClick(() => {
                      this.renamingGroupOld = groupName;
                      this.renamingGroupInput = groupName;
                    })

                    Stack({ alignContent: Alignment.Center }) {
                      SymbolGlyph($r('sys.symbol.trash'))
                        .fontSize(16)
                        .fontColor([ThemeRuntime.dangerColor(this.appDarkMode)])
                    }
                    .width(32)
                    .height(32)
                    .borderRadius(16)
                    .backgroundColor(ThemeRuntime.inputColor(this.appDarkMode))
                    .accessibilityText(`删除分组${groupName}`)
                    .onClick(() => this.confirmDeleteGroup(groupName))
                  }
                  .width('100%')
                  .alignItems(VerticalAlign.Center)
                }
              }
              .width('100%')
              .padding(AppSpacing.MD)
              .borderRadius(ThemeRuntime.cardRadius())
              .backgroundColor(ThemeRuntime.cardColor(this.appDarkMode))
            }, (groupName: string) => `${groupName}:${this.renamingGroupOld}:${this.plugins.length}`)
          }
          .width('100%')
        }
        .constraintSize({ maxHeight: 360 })
        .width('100%')
      }
    }
    .width('100%')
    .padding({
      left: AppSpacing.XL,
      right: AppSpacing.XL,
      top: AppSpacing.XL,
      bottom: Math.max(this.navBarHeight, AppSpacing.LG) + AppSpacing.MD
    })
  }

  @Builder
  groupPickerSheetContent() {
    Column({ space: AppSpacing.MD }) {
      Row() {
        Text(this.groupPickerTargetRecord()
          ? `设置「${this.groupPickerTargetRecord()!.manifest.name}」分组`
          : '设置插件分组')
          .fontSize(AppFontSize.SUBTITLE)
          .fontWeight(FontWeight.Bold)
          .fontColor(ThemeRuntime.primaryTextColor(this.appDarkMode))
          .maxLines(1)
          .textOverflow({ overflow: TextOverflow.Ellipsis })
          .layoutWeight(1)
        Button('关闭')
          .height(30)
          .fontSize(AppFontSize.CAPTION)
          .fontColor(ThemeRuntime.subTextColor(this.appDarkMode))
          .backgroundColor(Color.Transparent)
          .onClick(() => {
            this.showGroupPickerSheet = false;
          })
      }
      .width('100%')

      Row({ space: AppSpacing.SM }) {
        TextInput({ placeholder: '新建分组并直接移入', text: this.quickGroupInput })
          .height(40)
          .layoutWeight(1)
          .backgroundColor(ThemeRuntime.cardColor(this.appDarkMode))
          .fontColor(ThemeRuntime.primaryTextColor(this.appDarkMode))
          .borderRadius(ThemeRuntime.mediumRadius())
          .onChange((val: string) => {
            this.quickGroupInput = val;
          })
        Button('移入')
          .height(40)
          .fontSize(AppFontSize.BODY)
          .fontColor(ThemeRuntime.onFillColor(ThemeRuntime.accentColor(this.appDarkMode)))
          .backgroundColor(ThemeRuntime.accentColor(this.appDarkMode))
          .onClick(() => {
            const name = this.quickGroupInput.trim();
            if (!name) {
              HdsFeedback.showToast('请输入分组名称');
              return;
            }
            if (this.groupPickerPluginId) {
              this.assignPluginGroup(this.groupPickerPluginId, name);
            }
          })
      }
      .width('100%')

      Flex({ wrap: FlexWrap.Wrap }) {
        Text('不分组')
          .fontSize(AppFontSize.CAPTION)
          .fontColor((this.groupPickerTargetRecord()?.group || '') === ''
            ? ThemeRuntime.onFillColor(ThemeRuntime.accentColor(this.appDarkMode))
            : ThemeRuntime.primaryTextColor(this.appDarkMode))
          .padding({ left: 14, right: 14, top: 8, bottom: 8 })
          .margin({ right: 8, bottom: 8 })
          .borderRadius(16)
          .backgroundColor((this.groupPickerTargetRecord()?.group || '') === ''
            ? ThemeRuntime.accentColor(this.appDarkMode)
            : ThemeRuntime.cardColor(this.appDarkMode))
          .onClick(() => {
            if (this.groupPickerPluginId) {
              this.assignPluginGroup(this.groupPickerPluginId, '');
            }
          })

        ForEach(this.customGroups, (groupName: string) => {
          Text(groupName)
            .fontSize(AppFontSize.CAPTION)
            .fontColor((this.groupPickerTargetRecord()?.group || '') === groupName
              ? ThemeRuntime.onFillColor(ThemeRuntime.accentColor(this.appDarkMode))
              : ThemeRuntime.primaryTextColor(this.appDarkMode))
            .padding({ left: 14, right: 14, top: 8, bottom: 8 })
            .margin({ right: 8, bottom: 8 })
            .borderRadius(16)
            .backgroundColor((this.groupPickerTargetRecord()?.group || '') === groupName
              ? ThemeRuntime.accentColor(this.appDarkMode)
              : ThemeRuntime.cardColor(this.appDarkMode))
            .onClick(() => {
              if (this.groupPickerPluginId) {
                this.assignPluginGroup(this.groupPickerPluginId, groupName);
              }
            })
        }, (groupName: string) => `${groupName}:${this.groupPickerPluginId}`)
      }
      .width('100%')
    }
    .width('100%')
    .padding({
      left: AppSpacing.XL,
      right: AppSpacing.XL,
      top: AppSpacing.XL,
      bottom: Math.max(this.navBarHeight, AppSpacing.LG) + AppSpacing.MD
    })
  }

  @Builder
  pageContent() {
    Column({ space: AppSpacing.MD }) {
      TextInput({ placeholder: '搜索已安装插件（名称 / ID / 描述 / 分组）', text: this.searchKeyword })
        .height(40)
        .width('100%')
        .backgroundColor(ThemeRuntime.cardColor(this.appDarkMode))
        .fontColor(ThemeRuntime.primaryTextColor(this.appDarkMode))
        .borderRadius(ThemeRuntime.mediumRadius())
        .onChange((val: string) => {
          this.searchKeyword = val;
        })

      Scroll() {
        Row({ space: AppSpacing.SM }) {
          this.categoryChip('all', '全部')
          this.categoryChip('translation', '翻译')
          this.categoryChip('reader', '阅读增强')
          this.categoryChip('tts', '朗读音色')
          this.categoryChip('import', '格式与书库')
          this.categoryChip('source', '在线与书源')
          this.categoryChip('sync', '数据同步')
          this.categoryChip('account', '账号登录')
          this.categoryChip('ai', 'AI 功能')
          this.categoryChip('ticket', '票夹样式')
          this.categoryChip('tool', '独立工具')
        }
      }
      .scrollable(ScrollDirection.Horizontal)
      .scrollBar(BarState.Off)
      .width('100%')

      if (this.customGroups.length > 0) {
        Scroll() {
          Row({ space: AppSpacing.SM }) {
            this.groupChip('__all__', '全部分组')
            ForEach(this.customGroups, (groupName: string) => {
              this.groupChip(groupName, groupName)
            }, (groupName: string) => `${groupName}:${this.selectedGroup}:${this.plugins.length}`)
            if (this.groupCount('__ungrouped__') > 0 || this.selectedGroup === '__ungrouped__') {
              this.groupChip('__ungrouped__', '未分组')
            }
          }
        }
        .scrollable(ScrollDirection.Horizontal)
        .scrollBar(BarState.Off)
        .width('100%')
      }

      if (this.reorderMode) {
        Row({ space: AppSpacing.SM }) {
          SymbolGlyph($r('sys.symbol.text_arrow_up_and_down'))
            .fontSize(16)
            .fontColor([ThemeRuntime.accentColor(this.appDarkMode)])
          Text('正在手动排序（点右侧按钮调整顺序，自动保存）')
            .fontSize(AppFontSize.CAPTION)
            .fontColor(ThemeRuntime.primaryTextColor(this.appDarkMode))
            .layoutWeight(1)
          Button('完成')
            .height(28)
            .fontSize(AppFontSize.CAPTION)
            .fontColor(ThemeRuntime.onFillColor(ThemeRuntime.accentColor(this.appDarkMode)))
            .backgroundColor(ThemeRuntime.accentColor(this.appDarkMode))
            .onClick(() => {
              this.reorderMode = false;
            })
        }
        .width('100%')
        .padding({ left: AppSpacing.MD, right: AppSpacing.MD, top: AppSpacing.SM, bottom: AppSpacing.SM })
        .borderRadius(ThemeRuntime.mediumRadius())
        .backgroundColor(ThemeRuntime.cardColor(this.appDarkMode))
      } else if (this.plugins.length > 0) {
        Row({ space: AppSpacing.MD }) {
          Text(`排序：${this.sortModeLabel()}`)
            .fontSize(AppFontSize.CAPTION)
            .fontColor(ThemeRuntime.subTextColor(this.appDarkMode))
            .layoutWeight(1)
          Text('手动排序')
            .fontSize(AppFontSize.CAPTION)
            .fontColor(ThemeRuntime.accentColor(this.appDarkMode))
            .onClick(() => {
              this.reorderMode = true;
            })
          Text('分组管理')
            .fontSize(AppFontSize.CAPTION)
            .fontColor(ThemeRuntime.accentColor(this.appDarkMode))
            .onClick(() => {
              this.newGroupNameInput = '';
              this.renamingGroupOld = '';
              this.renamingGroupInput = '';
              this.showGroupManagerSheet = true;
            })
        }
        .width('100%')
        .padding({ left: AppSpacing.XS, right: AppSpacing.XS })
      }

      if (this.showUrlImportDialog) {
        Column({ space: AppSpacing.SM }) {
          Text('从网络链接安装 .qyplugin')
            .fontSize(AppFontSize.BODY)
            .fontWeight(FontWeight.Medium)
            .fontColor(ThemeRuntime.primaryTextColor(this.appDarkMode))
          TextInput({ placeholder: 'https://example.com/demo.qyplugin', text: this.importUrlInput })
            .height(40)
            .backgroundColor(ThemeRuntime.inputColor(this.appDarkMode))
            .fontColor(ThemeRuntime.primaryTextColor(this.appDarkMode))
            .onChange((v: string) => {
              this.importUrlInput = v;
            })
          Row({ space: AppSpacing.SM }) {
            Button('取消')
              .height(34)
              .layoutWeight(1)
              .fontColor(ThemeRuntime.subTextColor(this.appDarkMode))
              .backgroundColor(ThemeRuntime.inputColor(this.appDarkMode))
              .onClick(() => {
                this.showUrlImportDialog = false;
              })
            Button('下载校验')
              .height(34)
              .layoutWeight(1)
              .fontColor(ThemeRuntime.onFillColor(ThemeRuntime.accentColor(this.appDarkMode)))
              .backgroundColor(ThemeRuntime.accentColor(this.appDarkMode))
              .onClick(() => {
                this.downloadAndPrepareFromUrl();
              })
          }
        }
        .width('100%')
        .padding(AppSpacing.LG)
        .borderRadius(ThemeRuntime.cardRadius())
        .backgroundColor(ThemeRuntime.cardColor(this.appDarkMode))
      }

      if (this.webParseNoticePending) {
        Row({ space: AppSpacing.MD }) {
          Column({ space: 2 }) {
            Text('有已启用插件待确认使用须知')
              .fontSize(AppFontSize.BODY)
              .fontWeight(FontWeight.Medium)
              .fontColor(ThemeRuntime.primaryTextColor(this.appDarkMode))
            Text('确认《在线内容扩展使用须知》后，相关扩展能力将立即生效')
              .fontSize(AppFontSize.CAPTION)
              .fontColor(ThemeRuntime.subTextColor(this.appDarkMode))
          }
          .alignItems(HorizontalAlign.Start)
          .layoutWeight(1)

          Button('去确认')
            .height(32)
            .fontSize(AppFontSize.CAPTION)
            .fontColor(ThemeRuntime.onFillColor(ThemeRuntime.accentColor(this.appDarkMode)))
            .backgroundColor(ThemeRuntime.accentColor(this.appDarkMode))
            .onClick(() => {
              router.pushUrl({ url: 'pages/WebParseNotice', params: { mode: 'accept' } }).catch(() => {});
            })
        }
        .width('100%')
        .padding(AppSpacing.LG)
        .borderRadius(ThemeRuntime.cardRadius())
        .backgroundColor(ThemeRuntime.cardColor(this.appDarkMode))
      }

      if (this.busyMessage) {
        Row({ space: AppSpacing.SM }) {
          LoadingProgress().width(20).height(20).color(ThemeRuntime.accentColor(this.appDarkMode))
          Text(this.busyMessage)
            .fontSize(AppFontSize.BODY)
            .fontColor(ThemeRuntime.primaryTextColor(this.appDarkMode))
        }
        .width('100%')
        .padding(AppSpacing.MD)
        .borderRadius(ThemeRuntime.mediumRadius())
        .backgroundColor(ThemeRuntime.cardColor(this.appDarkMode))
      }

      if (this.filteredPlugins().length === 0) {
        Column() {
          Text('暂未安装匹配的插件')
            .fontSize(AppFontSize.BODY_LARGE)
            .fontColor(ThemeRuntime.primaryTextColor(this.appDarkMode))
        }
        .width('100%')
        .padding(AppSpacing.XXL)
        .borderRadius(ThemeRuntime.cardRadius())
        .backgroundColor(ThemeRuntime.cardColor(this.appDarkMode))
      } else if (this.groupedView(this.filteredPlugins())) {
        this.groupTitle(true)
        ForEach(this.filteredByEnabled(true),
          (rec: InstalledPluginRecord) => {
            this.pluginCard(rec)
          }, (rec: InstalledPluginRecord) => `${rec.manifest.id}:${rec.updatedAt}:${rec.enabled}:${rec.sortOrder}:${rec.group}`)
        this.groupTitle(false)
        ForEach(this.filteredByEnabled(false),
          (rec: InstalledPluginRecord) => {
            this.pluginCard(rec)
          }, (rec: InstalledPluginRecord) => `${rec.manifest.id}:${rec.updatedAt}:${rec.enabled}:${rec.sortOrder}:${rec.group}`)
      } else {
        ForEach(this.filteredPlugins(), (rec: InstalledPluginRecord, idx: number) => {
          this.pluginCard(rec, idx, this.filteredPlugins().length)
        }, (rec: InstalledPluginRecord, idx: number) => `${rec.manifest.id}:${rec.updatedAt}:${rec.enabled}:${rec.sortOrder}:${rec.group}:${this.reorderMode}:${idx}`)
      }
    }
    .width('calc(100% - 24vp)')
    .margin({ left: AppSpacing.LG, right: AppSpacing.LG, top: AppSpacing.MD })
  }

  build() {
    Stack() {
      PageScaffold({
        title: '插件管理',
        // 给右下角悬浮“＋”让出位置，最后一张卡片的按钮不被挡住。
        bottomInset: 96,
        content: () => {
          this.pageContent();
        },
        actions: () => {
          this.headerActions();
        }
      })

      if (!this.busyMessage) {
        Stack({ alignContent: Alignment.BottomEnd }) {
          this.addPluginFloatingButton()
        }
        .width('100%')
        .height('100%')
        .hitTestBehavior(HitTestMode.None)
      }

      // 一个组件只认最后一个 bindSheet：安装确认半模态与工具面板半模态各挂独立节点，避免后者覆盖前者导致弹窗瞬间关闭。
      Column()
        .width(1)
        .height(1)
        .position({ x: 0, y: 0 })
        .hitTestBehavior(HitTestMode.None)
        .bindSheet($$this.showPreviewSheet, this.previewSheetContent(), {
          height: SheetSize.FIT_CONTENT,
          showClose: false,
          backgroundColor: ThemeRuntime.pageColor(this.appDarkMode),
          onDisappear: () => {
            if (this.programmaticSheetClose) {
              this.programmaticSheetClose = false;
              return;
            }
            this.showPreviewSheet = false;
            if (this.batchTransitioning) {
              this.batchAbortedDuringWork = true;
              return;
            }
            if (this.activePreview || this.installQueue.isActive()) {
              this.abortBatchInstall();
            }
          }
        })

      Column()
        .width(1)
        .height(1)
        .position({ x: 0, y: 0 })
        .hitTestBehavior(HitTestMode.None)
        .bindSheet($$this.showToolPanelSheet, this.toolPanelSheetContent(), {
          height: '82%',
          showClose: false,
          backgroundColor: ThemeRuntime.pageColor(this.appDarkMode),
          onWillDismiss: (action: DismissSheetAction): void => {
            if (action.reason === DismissReason.PRESS_BACK && this.toolPanelNav.dispatchBack()) {
              return;
            }
            this.showToolPanelSheet = false;
          },
          onDisappear: () => {
            this.toolPanelNavState = new PluginPanelNavState();
          }
        })

      Column()
        .width(1)
        .height(1)
        .position({ x: 0, y: 0 })
        .hitTestBehavior(HitTestMode.None)
        .bindSheet($$this.showGroupManagerSheet, this.groupManagerSheetContent(), {
          height: SheetSize.FIT_CONTENT,
          showClose: false,
          backgroundColor: ThemeRuntime.pageColor(this.appDarkMode),
          onDisappear: () => {
            this.showGroupManagerSheet = false;
            this.renamingGroupOld = '';
            this.renamingGroupInput = '';
          }
        })

      Column()
        .width(1)
        .height(1)
        .position({ x: 0, y: 0 })
        .hitTestBehavior(HitTestMode.None)
        .bindSheet($$this.showGroupPickerSheet, this.groupPickerSheetContent(), {
          height: SheetSize.FIT_CONTENT,
          showClose: false,
          backgroundColor: ThemeRuntime.pageColor(this.appDarkMode),
          onDisappear: () => {
            this.showGroupPickerSheet = false;
            this.groupPickerPluginId = '';
          }
        })
    }
    .width('100%')
    .height('100%')
  }
}
