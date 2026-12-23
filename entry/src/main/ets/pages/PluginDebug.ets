import { router } from '@kit.ArkUI';
import fs from '@ohos.file.fs';
import picker from '@ohos.file.picker';
import { HttpClient } from '@legado/sourceengine';
import {
  InstalledPluginRecord,
  PluginLogEntry,
  PluginInvocationRecord,
  PluginKvKeyInfo,
  PluginNetworkTrace,
  PluginRegistry,
  PluginRuntimeMetrics,
  sanitizeExportFileName
} from '@legado/pluginengine';
import { saveDocuments, writeTextFile } from '../platform/Files';
import { PluginCookieJars } from '../core/plugin/PluginCookieJar';
import { PageScaffold } from '../components/common/PageScaffold';
import { AppFontSize } from '../theme/AppFontSize';
import { AppSpacing } from '../theme/AppSpacing';
import { ThemeRuntime } from '../theme/ThemeRuntime';
import { HdsFeedback } from '../utils/HdsFeedback';
import { syncSystemBars } from '../utils/SystemBars';

@Entry
@Component
struct PluginDebugPage {
  @StorageLink('appDarkMode') appDarkMode: boolean = false;
  @StorageLink('themeRevision') themeRevision: number = 0;

  private static readonly MAX_KV_LINES: number = 100;

  @State plugins: InstalledPluginRecord[] = [];
  @State selectedPluginId: string = '';
  @State handlerName: string = '';
  @State argsJson: string = '{"text":"hello world"}';
  @State devServerUrl: string = 'http://127.0.0.1:9527/bundle.qyplugin';

  @State running: boolean = false;
  @State outputText: string = '';
  @State metrics: PluginRuntimeMetrics | null = null;
  @State logs: PluginLogEntry[] = [];
  @State traces: PluginNetworkTrace[] = [];
  @State expandedTrace: number = -1;
  @State invocations: PluginInvocationRecord[] = [];
  /** 存储键名与 Cookie 名，只有名字，没有内容。 */
  @State kvLines: string[] = [];
  @State kvTotal: number = 0;
  @State cookieLines: string[] = [];

  aboutToAppear(): void {
    this.syncBars();
    const params = router.getParams() as Record<string, Object> | undefined;
    const initialId = String(params?.['pluginId'] || '');
    this.loadPlugins(initialId);
  }

  onPageShow(): void {
    this.syncBars();
  }

  private syncBars(): void {
    syncSystemBars(getContext(this), this.appDarkMode, ThemeRuntime.pageColor(this.appDarkMode));
  }

  private async loadPlugins(preferredId: string = ''): Promise<void> {
    await PluginRegistry.getInstance().ensureInitialized();
    const all = PluginRegistry.getInstance().listAll();
    this.plugins = all;
    if (preferredId && all.some((p) => p.manifest.id === preferredId)) {
      this.selectPlugin(preferredId);
    } else if (!this.selectedPluginId && all.length > 0) {
      this.selectPlugin(all[0].manifest.id);
    } else if (this.selectedPluginId) {
      this.refreshDiagnostics();
    }
  }

  private selectPlugin(pluginId: string): void {
    this.selectedPluginId = pluginId;
    const rec = PluginRegistry.getInstance().getPlugin(pluginId);
    if (rec) {
      const c = rec.manifest.contributes;
      this.handlerName =
        c.translation?.handler ||
        c.readerActions?.[0]?.handler ||
        c.contentProcessor?.handler ||
        c.tts?.handler ||
        c.formatImporters?.[0]?.handler ||
        c.contentSource?.handlers.search ||
        c.contentSources?.[0]?.handlers.search ||
        '';
    }
    this.refreshDiagnostics();
  }

  /** 「[来源] 方法 地址 → 结果 (耗时)」；插件自己的 qingye.http 不标来源。 */
  private traceTitle(t: PluginNetworkTrace): string {
    const via = t.via ? `[${t.via}] ` : '';
    const hop = t.hop ? `↪${t.hop} ` : '';
    let outcome: string;
    if (t.error) {
      outcome = t.status > 0 ? `HTTP ${t.status} · ${t.error}` : t.error;
    } else if (t.status > 0) {
      outcome = `HTTP ${t.status}`;
    } else {
      outcome = t.transport === 'WebView' ? 'WebView 完成（无状态码）' : '无状态码';
    }
    return `${via}${hop}${t.method} ${t.url} → ${outcome} (${t.durationMs}ms)`;
  }

  /** 书源名 / 传输方式、重定向目标、最终地址；没有就返回空串。 */
  private traceDetail(t: PluginNetworkTrace): string {
    const parts: string[] = [];
    const tags: string[] = [];
    if (t.note) tags.push(t.note);
    if (t.transport && t.transport !== 'HTTP') tags.push(t.transport);
    if (tags.length > 0) parts.push(tags.join(' · '));
    if (t.location) parts.push(`重定向到 ${t.location}`);
    if (t.finalUrl) parts.push(`最终地址 ${t.finalUrl}`);
    return parts.join('\n');
  }

  private traceHeaderText(t: PluginNetworkTrace): string {
    if (!t.responseHeaders) return '没有记录到响应头（WebView 请求或请求未完成）';
    return Object.keys(t.responseHeaders).map((key: string): string => `${key}: ${t.responseHeaders![key]}`).join('\n');
  }

  private refreshDiagnostics(): void {
    if (!this.selectedPluginId) return;
    const reg = PluginRegistry.getInstance();
    this.metrics = reg.getMetrics(this.selectedPluginId);
    this.logs = reg.getLogs(this.selectedPluginId);
    this.traces = reg.getNetworkTraces(this.selectedPluginId);
    this.expandedTrace = -1;
    this.invocations = reg.getInvocations(this.selectedPluginId).reverse();
    this.refreshStoredNames(this.selectedPluginId);
  }

  private async refreshStoredNames(pluginId: string): Promise<void> {
    let cookies: string[] = [];
    let keys: PluginKvKeyInfo[] = [];
    try {
      cookies = PluginCookieJars.forPlugin(pluginId).namesByDomain();
      keys = await PluginRegistry.getInstance().listKvKeys(pluginId);
    } catch (e) {
      console.warn('[PluginDebug] 读取存储键名失败:', String(e));
    }
    if (pluginId !== this.selectedPluginId) return;
    this.cookieLines = cookies;
    this.kvTotal = keys.length;
    this.kvLines = keys.slice(0, PluginDebugPage.MAX_KV_LINES).map((item: PluginKvKeyInfo): string => {
      const size = item.size < 1024 ? `${item.size} B` : `${(item.size / 1024).toFixed(1)} KiB`;
      return `${item.key} · ${size}${item.expiresAt > 0 ? ` · ${new Date(item.expiresAt).toLocaleString()} 过期` : ''}`;
    });
  }

  /** 一次函数调用：函数名、耗时拆分、是否后台、失败原因。 */
  private invocationText(item: PluginInvocationRecord): string {
    const parts: string[] = [`CPU ${Math.round(item.cpuMs)}ms`, `宿主 ${Math.round(item.hostWaitMs)}ms/${item.hostCalls} 次`];
    if (item.queuedMs >= 5) parts.push(`排队 ${item.queuedMs}ms`);
    if (!item.interactive) parts.push('后台');
    const state = item.timedOut ? '超时' : (item.error ? '失败' : '完成');
    return `${item.handler} → ${state} ${item.durationMs}ms（${parts.join('，')}）${item.error ? `\n${item.error}` : ''}`;
  }

  private async runHandlerTest(): Promise<void> {
    if (!this.selectedPluginId || !this.handlerName.trim() || this.running) {
      HdsFeedback.showToast('请选择插件并填写要调用的导出函数名');
      return;
    }
    let parsedArgs: Record<string, Object | null> = {};
    try {
      parsedArgs = JSON.parse(this.argsJson || '{}') as Record<string, Object | null>;
    } catch (_) {
      HdsFeedback.showToast('测试入参必须是合法 JSON 对象');
      return;
    }

    this.running = true;
    this.outputText = '运行中…';
    try {
      const res = await PluginRegistry.getInstance().invokePlugin<Object | null>(
        this.selectedPluginId,
        this.handlerName.trim(),
        parsedArgs,
        { cpuTimeoutMs: 5000, wallTimeoutMs: 30000 }
      );
      const binNote = res.bytes ? `\n[二进制返回: ${res.bytes.byteLength} bytes]` : '';
      this.outputText =
        `耗时：CPU ${res.cpuMs.toFixed(1)} ms | 总计 ${res.wallMs.toFixed(1)} ms | 宿主等待 ${res.hostWaitMs.toFixed(1)} ms | 内存 ${(res.memoryBytes / 1024).toFixed(1)} KiB\n` +
        JSON.stringify(res.data, null, 2) + binNote;
    } catch (e) {
      this.outputText = `执行报错：\n${e instanceof Error ? e.message : String(e)}`;
    } finally {
      this.running = false;
      this.refreshDiagnostics();
    }
  }

  private async hotReloadFromDevServer(): Promise<void> {
    const url = this.devServerUrl.trim();
    if (!/^https?:\/\//i.test(url) || this.running) {
      HdsFeedback.showToast('请输入开发服务器 .qyplugin 地址');
      return;
    }
    this.running = true;
    const cacheDir = getContext(this).cacheDir;
    const tempZip = `${cacheDir}/plugin_hotreload_${Date.now()}.zip`;
    try {
      if (!fs.accessSync(cacheDir)) {
        fs.mkdirSync(cacheDir, true);
      }
      const client = new HttpClient(10000);
      const bin = await client.executeBinary({
        url,
        method: 'GET',
        headers: {},
        connectTimeout: 8000,
        readTimeout: 10000
      });
      if (!bin.success || bin.data.byteLength === 0) {
        throw new Error(bin.error || `拉取失败 (HTTP ${bin.statusCode})`);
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
      const rec = await PluginRegistry.getInstance().commitInstall(preview);
      await this.loadPlugins(rec.manifest.id);
      HdsFeedback.showToast(`已热重载：${rec.manifest.name} (${rec.manifest.version})`);
    } catch (e) {
      HdsFeedback.showToast(e instanceof Error ? e.message : '热重载失败');
    } finally {
      this.running = false;
      try {
        if (fs.accessSync(tempZip)) fs.unlinkSync(tempZip);
      } catch (_) {}
    }
  }

  private async exportDiagnosticsLogs(): Promise<void> {
    if (!this.selectedPluginId) {
      HdsFeedback.showToast('请先选择要导出日志的插件');
      return;
    }
    const lines: string[] = [];
    lines.push(`# 万象轻页插件调试日志 (${this.selectedPluginId})`);
    lines.push(`导出时间: ${new Date().toISOString()}`);
    if (this.metrics) {
      lines.push(`调用次数: ${this.metrics.totalInvocations}, 上次 CPU: ${this.metrics.lastCpuMs.toFixed(1)} ms, 宿主等待: ${this.metrics.lastHostWaitMs.toFixed(1)} ms, 堆内存: ${(this.metrics.lastMemoryBytes / 1024).toFixed(1)} KiB`);
      if (this.metrics.lastError) lines.push(`上次错误: ${this.metrics.lastError}`);
    }
    lines.push('');
    lines.push(`## 控制台日志 (${this.logs.length})`);
    for (const entry of this.logs) {
      lines.push(`[${new Date(entry.timestamp).toISOString()}] [${entry.level.toUpperCase()}] ${entry.message}`);
    }
    lines.push('');
    lines.push(`## 最近调用 (${this.invocations.length})`);
    for (const item of this.invocations) {
      lines.push(`[${new Date(item.timestamp).toISOString()}] ${this.invocationText(item).split('\n').join('\n    ')}`);
    }
    lines.push('');
    lines.push(`## 网络请求轨迹 (${this.traces.length})`);
    for (const t of this.traces) {
      lines.push(`[${new Date(t.timestamp).toISOString()}] ${this.traceTitle(t)}`);
      const detail = this.traceDetail(t);
      if (detail) lines.push(`    ${detail.split('\n').join('\n    ')}`);
      if (t.responseHeaders) {
        for (const key of Object.keys(t.responseHeaders)) lines.push(`    < ${key}: ${t.responseHeaders[key]}`);
      }
    }
    lines.push('');
    lines.push(`## 存储键名 (${this.kvTotal})`);
    for (const line of this.kvLines) lines.push(line);
    lines.push('');
    lines.push('## Cookie 名');
    for (const line of this.cookieLines) lines.push(line);
    const content = lines.join('\n') + '\n';
    const fileName = sanitizeExportFileName(`plugin_debug_${this.selectedPluginId}_${Date.now()}.log`, 'plugin_debug.log');
    try {
      const opts = new picker.DocumentSaveOptions();
      opts.newFileNames = [fileName];
      const uris = await saveDocuments(getContext(this), opts);
      if (!uris || uris.length === 0 || !uris[0]) {
        HdsFeedback.showToast('已取消导出日志');
        return;
      }
      await writeTextFile(getContext(this), uris[0], content);
      HdsFeedback.showToast(`已导出日志：${fileName}`);
    } catch (e) {
      HdsFeedback.showToast(e instanceof Error ? e.message : '导出日志失败');
    }
  }

  @Builder
  pageContent() {
    Column({ space: AppSpacing.MD }) {
      Column({ space: AppSpacing.SM }) {
        Text('开发热重载（配合 qyplugin serve）')
          .fontSize(AppFontSize.CAPTION)
          .fontColor(ThemeRuntime.subTextColor(this.appDarkMode))
        Row({ space: AppSpacing.SM }) {
          TextInput({ text: this.devServerUrl, placeholder: 'http://192.168.x.x:9527/bundle.qyplugin' })
            .height(38)
            .layoutWeight(1)
            .backgroundColor(ThemeRuntime.inputColor(this.appDarkMode))
            .fontColor(ThemeRuntime.primaryTextColor(this.appDarkMode))
            .onChange((v: string) => {
              this.devServerUrl = v;
            })
          Button('热重载')
            .height(38)
            .enabled(!this.running)
            .fontColor(ThemeRuntime.onFillColor(ThemeRuntime.accentColor(this.appDarkMode)))
            .backgroundColor(ThemeRuntime.accentColor(this.appDarkMode))
            .onClick(() => {
              this.hotReloadFromDevServer();
            })
        }
      }
      .width('100%')
      .padding(AppSpacing.LG)
      .borderRadius(ThemeRuntime.cardRadius())
      .backgroundColor(ThemeRuntime.cardColor(this.appDarkMode))

      if (this.plugins.length > 0) {
        Column({ space: AppSpacing.SM }) {
          Text('选择调试插件')
            .fontSize(AppFontSize.CAPTION)
            .fontColor(ThemeRuntime.subTextColor(this.appDarkMode))
          Scroll() {
            Row({ space: AppSpacing.SM }) {
              ForEach(this.plugins, (p: InstalledPluginRecord) => {
                Text(`${p.manifest.name} (${p.manifest.runtime.toUpperCase()})`)
                  .fontSize(AppFontSize.CAPTION)
                  .fontColor(this.selectedPluginId === p.manifest.id
                    ? ThemeRuntime.onFillColor(ThemeRuntime.accentColor(this.appDarkMode))
                    : ThemeRuntime.primaryTextColor(this.appDarkMode))
                  .padding({ left: 10, right: 10, top: 6, bottom: 6 })
                  .borderRadius(14)
                  .backgroundColor(this.selectedPluginId === p.manifest.id
                    ? ThemeRuntime.accentColor(this.appDarkMode)
                    : ThemeRuntime.inputColor(this.appDarkMode))
                  .onClick(() => {
                    this.selectPlugin(p.manifest.id);
                  })
              }, (p: InstalledPluginRecord) => p.manifest.id)
            }
          }
          .scrollable(ScrollDirection.Horizontal)
          .scrollBar(BarState.Off)
          .width('100%')

          TextInput({ placeholder: '导出函数名（如 onTranslate / onLookup）', text: this.handlerName })
            .height(38)
            .backgroundColor(ThemeRuntime.inputColor(this.appDarkMode))
            .fontColor(ThemeRuntime.primaryTextColor(this.appDarkMode))
            .onChange((v: string) => {
              this.handlerName = v;
            })

          TextArea({ placeholder: 'JSON 入参', text: this.argsJson })
            .height(84)
            .backgroundColor(ThemeRuntime.inputColor(this.appDarkMode))
            .fontColor(ThemeRuntime.primaryTextColor(this.appDarkMode))
            .onChange((v: string) => {
              this.argsJson = v;
            })

          Row({ space: AppSpacing.SM }) {
            Button(this.running ? '正在执行…' : '调用函数')
              .layoutWeight(1)
              .height(38)
              .enabled(!this.running)
              .fontColor(ThemeRuntime.onFillColor(ThemeRuntime.accentColor(this.appDarkMode)))
              .backgroundColor(ThemeRuntime.accentColor(this.appDarkMode))
              .onClick(() => {
                this.runHandlerTest();
              })
            Button('导出日志')
              .height(38)
              .fontColor(ThemeRuntime.primaryTextColor(this.appDarkMode))
              .backgroundColor(ThemeRuntime.inputColor(this.appDarkMode))
              .onClick(() => {
                this.exportDiagnosticsLogs();
              })
            Button('清空日志')
              .height(38)
              .fontColor(ThemeRuntime.primaryTextColor(this.appDarkMode))
              .backgroundColor(ThemeRuntime.inputColor(this.appDarkMode))
              .onClick(() => {
                if (this.selectedPluginId) {
                  PluginRegistry.getInstance().clearLogs(this.selectedPluginId);
                  this.refreshDiagnostics();
                }
              })
          }
        }
        .width('100%')
        .alignItems(HorizontalAlign.Start)
        .padding(AppSpacing.LG)
        .borderRadius(ThemeRuntime.cardRadius())
        .backgroundColor(ThemeRuntime.cardColor(this.appDarkMode))
      }

      if (this.metrics) {
        Column({ space: 4 }) {
          Text('最近运行指标')
            .fontSize(AppFontSize.CAPTION)
            .fontColor(ThemeRuntime.subTextColor(this.appDarkMode))
          Text(`会话常驻：${this.metrics.activeSession ? '活跃' : '已回收'} · 累计调用：${this.metrics.totalInvocations} 次`)
            .fontSize(AppFontSize.CAPTION)
            .fontColor(ThemeRuntime.primaryTextColor(this.appDarkMode))
          Text(`上次 CPU：${this.metrics.lastCpuMs.toFixed(1)} ms · 宿主等待：${this.metrics.lastHostWaitMs.toFixed(1)} ms · 堆内存：${(this.metrics.lastMemoryBytes / 1024).toFixed(1)} KiB`)
            .fontSize(AppFontSize.CAPTION)
            .fontColor(ThemeRuntime.primaryTextColor(this.appDarkMode))
        }
        .width('100%')
        .alignItems(HorizontalAlign.Start)
        .padding(AppSpacing.LG)
        .borderRadius(ThemeRuntime.cardRadius())
        .backgroundColor(ThemeRuntime.cardColor(this.appDarkMode))
      }

      if (this.outputText) {
        Column({ space: 4 }) {
          Text('执行返回结果')
            .fontSize(AppFontSize.CAPTION)
            .fontColor(ThemeRuntime.subTextColor(this.appDarkMode))
          Text(this.outputText)
            .fontSize(12)
            .fontColor(ThemeRuntime.primaryTextColor(this.appDarkMode))
        }
        .width('100%')
        .alignItems(HorizontalAlign.Start)
        .padding(AppSpacing.LG)
        .borderRadius(ThemeRuntime.cardRadius())
        .backgroundColor(ThemeRuntime.cardColor(this.appDarkMode))
      }

      Column({ space: 4 }) {
        Text(`控制台日志 (${this.logs.length})`)
          .fontSize(AppFontSize.CAPTION)
          .fontColor(ThemeRuntime.subTextColor(this.appDarkMode))
        if (this.logs.length === 0) {
          Text('暂无日志输出')
            .fontSize(12)
            .fontColor(ThemeRuntime.subTextColor(this.appDarkMode))
        } else {
          ForEach(this.logs, (entry: PluginLogEntry, idx: number) => {
            Text(`[${entry.level.toUpperCase()}] ${entry.message}`)
              .fontSize(12)
              .fontColor(entry.level === 'error'
                ? ThemeRuntime.dangerColor(this.appDarkMode)
                : ThemeRuntime.primaryTextColor(this.appDarkMode))
          }, (_entry: PluginLogEntry, idx: number) => `${idx}`)
        }
      }
      .width('100%')
      .alignItems(HorizontalAlign.Start)
      .padding(AppSpacing.LG)
      .borderRadius(ThemeRuntime.cardRadius())
      .backgroundColor(ThemeRuntime.cardColor(this.appDarkMode))

      if (this.invocations.length > 0) {
        Column({ space: 4 }) {
          Text(`最近调用 (${this.invocations.length})`)
            .fontSize(AppFontSize.CAPTION)
            .fontColor(ThemeRuntime.subTextColor(this.appDarkMode))
          ForEach(this.invocations, (item: PluginInvocationRecord) => {
            Text(this.invocationText(item))
              .fontSize(12)
              .fontColor(item.error ? ThemeRuntime.dangerColor(this.appDarkMode) :
                ThemeRuntime.primaryTextColor(this.appDarkMode))
              .wordBreak(WordBreak.BREAK_ALL)
          }, (item: PluginInvocationRecord, idx: number) => `inv_${idx}_${item.timestamp}_${item.handler}`)
        }
        .width('100%')
        .alignItems(HorizontalAlign.Start)
        .padding(AppSpacing.LG)
        .borderRadius(ThemeRuntime.cardRadius())
        .backgroundColor(ThemeRuntime.cardColor(this.appDarkMode))
      }

      if (this.kvLines.length > 0 || this.cookieLines.length > 0) {
        Column({ space: 4 }) {
          Text(`存储键名 (${this.kvTotal})${this.kvTotal > this.kvLines.length ? `，只列最大的 ${this.kvLines.length} 个` : ''}`)
            .fontSize(AppFontSize.CAPTION)
            .fontColor(ThemeRuntime.subTextColor(this.appDarkMode))
          ForEach(this.kvLines, (line: string) => {
            Text(line)
              .fontSize(12)
              .fontColor(ThemeRuntime.primaryTextColor(this.appDarkMode))
              .wordBreak(WordBreak.BREAK_ALL)
          }, (line: string, idx: number) => `kv_${idx}_${line}`)
          if (this.cookieLines.length > 0) {
            Text('Cookie 名')
              .fontSize(AppFontSize.CAPTION)
              .fontColor(ThemeRuntime.subTextColor(this.appDarkMode))
              .margin({ top: 6 })
            ForEach(this.cookieLines, (line: string) => {
              Text(line)
                .fontSize(12)
                .fontColor(ThemeRuntime.primaryTextColor(this.appDarkMode))
                .wordBreak(WordBreak.BREAK_ALL)
            }, (line: string, idx: number) => `ck_${idx}_${line}`)
          }
        }
        .width('100%')
        .alignItems(HorizontalAlign.Start)
        .padding(AppSpacing.LG)
        .borderRadius(ThemeRuntime.cardRadius())
        .backgroundColor(ThemeRuntime.cardColor(this.appDarkMode))
      }

      if (this.traces.length > 0) {
        Column({ space: 4 }) {
          Text(`网络请求轨迹 (${this.traces.length})`)
            .fontSize(AppFontSize.CAPTION)
            .fontColor(ThemeRuntime.subTextColor(this.appDarkMode))
          Text('[source.*] 为宿主替插件代发的书源请求；点一条展开响应头')
            .fontSize(11)
            .fontColor(ThemeRuntime.subTextColor(this.appDarkMode))
          ForEach(this.traces, (t: PluginNetworkTrace, idx: number) => {
            Column({ space: 2 }) {
              Text(this.traceTitle(t))
                .fontSize(12)
                .fontColor(t.error || t.status >= 400 ? ThemeRuntime.dangerColor(this.appDarkMode) : ThemeRuntime.primaryTextColor(this.appDarkMode))
                .wordBreak(WordBreak.BREAK_ALL)
              if (this.traceDetail(t)) {
                Text(this.traceDetail(t))
                  .fontSize(11)
                  .fontColor(ThemeRuntime.subTextColor(this.appDarkMode))
                  .wordBreak(WordBreak.BREAK_ALL)
              }
              if (this.expandedTrace === idx) {
                Text(this.traceHeaderText(t))
                  .fontSize(11)
                  .fontFamily('monospace')
                  .fontColor(ThemeRuntime.subTextColor(this.appDarkMode))
                  .wordBreak(WordBreak.BREAK_ALL)
                  .copyOption(CopyOptions.LocalDevice)
              }
            }
            .width('100%')
            .alignItems(HorizontalAlign.Start)
            .padding({ top: 4, bottom: 4 })
            .onClick(() => {
              this.expandedTrace = this.expandedTrace === idx ? -1 : idx;
            })
          }, (t: PluginNetworkTrace, idx: number) => `tr_${idx}_${t.timestamp}_${this.expandedTrace === idx ? 1 : 0}`)
        }
        .width('100%')
        .alignItems(HorizontalAlign.Start)
        .padding(AppSpacing.LG)
        .borderRadius(ThemeRuntime.cardRadius())
        .backgroundColor(ThemeRuntime.cardColor(this.appDarkMode))
      }
    }
    .width('calc(100% - 24vp)')
    .margin({ left: AppSpacing.LG, right: AppSpacing.LG, top: AppSpacing.MD })
  }

  build() {
    Stack() {
      PageScaffold({
        title: '插件调试台',
        content: () => {
          this.pageContent();
        }
      })
    }
    .width('100%')
    .height('100%')
  }
}
