import { router } from '@kit.ArkUI';
import {
  InstalledPluginRecord,
  normalizePluginSettings,
  PluginEngineHost,
  PluginRegistry,
  PluginSettingAction,
  PluginSettingField,
  PluginSettingOption,
  PluginSettingRow,
  PluginSettingValue,
  requiresWebParseGate,
  visiblePluginSettings
} from '@legado/pluginengine';
import { PageScaffold } from '../components/common/PageScaffold';
import { ImmersiveHeaderAction } from '../components/ImmersiveHeaderAction';
import { AppFontSize } from '../theme/AppFontSize';
import { AppSpacing } from '../theme/AppSpacing';
import { ThemeRuntime } from '../theme/ThemeRuntime';
import { HdsFeedback } from '../utils/HdsFeedback';
import { syncSystemBars } from '../utils/SystemBars';
import { AppPluginHost } from '../core/plugin/AppPluginHost';
import { PluginDomainGrants } from '../core/plugin/PluginDomainGrants';
import { PluginSettingsStatus, PluginSettingsStatusLine } from '../core/plugin/PluginSettingsStatus';
import { PluginStyleRules } from '../core/plugin/PluginStyleRules';
import { ThemedDialog } from '../utils/ThemedDialog';
import { AdaptiveSwitch } from '../components/AdaptiveSwitch';

@Entry
@Component
struct PluginSettingsPage {
  @StorageLink('appDarkMode') appDarkMode: boolean = false;
  @StorageLink('themeRevision') themeRevision: number = 0;
  @StorageProp('webParseNoticeAccepted') webParseNoticeAccepted: boolean = false;
  @StorageProp('pluginStyleRuleRevision') pluginStyleRuleRevision: number = 0;
  @StorageProp('pluginDomainGrantRevision') pluginDomainGrantRevision: number = 0;

  @State pluginId: string = '';
  @State record: InstalledPluginRecord | null = null;
  @State formValues: Record<string, PluginSettingValue> = {};
  @State formRevision: number = 0;
  @State secretDrafts: Record<string, string> = {};
  @State secretExistsMap: Record<string, boolean> = {};
  @State runningActionId: string = '';
  /** 被用户在书源管理里删掉的、本插件提供的书源名称。 */
  @State missingSources: string[] = [];
  @State restoringSources: boolean = false;
  /** 插件的 settingsStatusHandler 给的只读状态；还没读到或没声明时为 null。 */
  @State status: PluginSettingsStatus | null = null;
  /** 说明超过两行时先收起，这里是读者展开了的那几项。 */
  @State openDescriptions: string[] = [];
  private statusRequest: number = 0;

  aboutToAppear(): void {
    this.syncBars();
    const params = router.getParams() as Record<string, Object> | undefined;
    this.pluginId = String(params?.['pluginId'] || '');
    this.loadData().then((): Promise<void> => this.loadStatus('open')).catch((error: Error): void => {
      console.warn('读取插件设置失败:', error);
    });
  }

  onPageShow(): void {
    this.syncBars();
    if (!this.record) return;
    this.loadMissingSources();
    // 从登录页、插件面板回来，状态可能变了。
    this.loadStatus('open');
  }

  /** 读不到就沿用上次的，不打扰读者；只认最后一次请求的结果。 */
  private async loadStatus(reason: 'open' | 'save' | 'action'): Promise<void> {
    const rec = this.record;
    if (!rec || !rec.enabled || !rec.manifest.settingsStatusHandler) return;
    const request = ++this.statusRequest;
    try {
      const next = await PluginSettingsStatus.load(rec.manifest, reason);
      if (request === this.statusRequest && next) this.status = next;
    } catch (error) {
      PluginRegistry.getInstance().appendLog(this.pluginId, 'warn',
        `设置页状态读取失败：${error instanceof Error ? error.message : String(error)}`);
    }
  }

  private async loadMissingSources(): Promise<void> {
    const rec = this.record;
    if (!rec) return;
    try {
      this.missingSources = await AppPluginHost.missingSources(rec.manifest);
    } catch (error) {
      console.warn('读取插件书源状态失败:', error);
    }
  }

  private async restoreSources(): Promise<void> {
    if (this.restoringSources) return;
    if (!this.record?.enabled) {
      HdsFeedback.showToast('插件已停用，启用后会自动补回');
      return;
    }
    this.restoringSources = true;
    try {
      const count = await PluginEngineHost.port().restorePluginSources?.(this.pluginId) || 0;
      HdsFeedback.showToast(count > 0 ? `已恢复 ${count} 个书源` : '书源都在，不用恢复');
      await this.loadMissingSources();
    } catch (error) {
      console.warn('恢复插件书源失败:', error);
      HdsFeedback.showToast('恢复失败，请重试');
    } finally {
      this.restoringSources = false;
    }
  }

  private syncBars(): void {
    syncSystemBars(getContext(this), this.appDarkMode, ThemeRuntime.pageColor(this.appDarkMode));
  }

  private async loadData(): Promise<void> {
    await PluginRegistry.getInstance().ensureInitialized();
    const rec = PluginRegistry.getInstance().getPlugin(this.pluginId) || null;
    this.record = rec;
    if (!rec) return;
    this.loadMissingSources();
    this.formValues = PluginRegistry.getInstance().getSettings(this.pluginId);
    this.formRevision++;
    const existsNext: Record<string, boolean> = {};
    for (const f of rec.manifest.settings) {
      if (f.type === 'secret') {
        const current = await PluginEngineHost.port().getSecret(this.pluginId, f.key);
        existsNext[f.key] = current.length > 0;
      }
    }
    this.secretExistsMap = existsNext;
  }

  /** 用户运行时授权给这个插件的域名；读 pluginDomainGrantRevision 让授权或撤销后刷新。 */
  private grantedDomains(): string[] {
    if (this.pluginDomainGrantRevision < 0 || !this.pluginId) return [];
    return PluginDomainGrants.list(this.pluginId);
  }

  /** 读 pluginStyleRuleRevision 让开关改动后刷新。 */
  private stylesAllowed(): boolean {
    return this.pluginStyleRuleRevision >= 0 && PluginStyleRules.allowed(this.pluginId);
  }

  /** quiet：动作执行前顺手保存，成功了不提示。返回是否保存成功。 */
  private async saveAll(quiet: boolean = false): Promise<boolean> {
    if (!this.record) return false;
    try {
      await PluginRegistry.getInstance().saveSettingsBatch(this.pluginId, this.formValues);
      for (const field of this.record.manifest.settings) {
        if (field.type === 'secret' && this.secretDrafts[field.key] !== undefined) {
          const val = this.secretDrafts[field.key];
          await PluginEngineHost.port().setSecret(this.pluginId, field.key, val);
        }
      }
      this.secretDrafts = {};
      await this.loadData();
      if (!quiet) {
        HdsFeedback.showToast('插件配置已保存');
        this.loadStatus('save');
      }
      return true;
    } catch (e) {
      HdsFeedback.showToast(e instanceof Error ? e.message : '保存失败');
      return false;
    }
  }

  /** 只改表单，点保存才生效；密钥不动。 */
  private resetAllDefaults(): void {
    if (!this.record) return;
    this.formValues = normalizePluginSettings(this.record.manifest, null);
    this.formRevision++;
    HdsFeedback.showToast('已填回默认值，点保存后生效');
  }

  private updateFormValue(key: string, value: PluginSettingValue): void {
    const next: Record<string, PluginSettingValue> = {};
    for (const k of Object.keys(this.formValues)) {
      const existing = this.formValues[k];
      next[k] = Array.isArray(existing) ? existing.slice() : existing;
    }
    next[key] = Array.isArray(value) ? value.slice() : value;
    this.formValues = next;
    this.formRevision++;
  }

  private sliderMin(field: PluginSettingField): number {
    return field.min !== undefined && Number.isFinite(field.min) ? field.min : 0;
  }

  private sliderMax(field: PluginSettingField): number {
    const min = this.sliderMin(field);
    return field.max !== undefined && Number.isFinite(field.max) && field.max > min ? field.max : min + 100;
  }

  private sliderStep(field: PluginSettingField): number {
    return field.step !== undefined && Number.isFinite(field.step) && field.step > 0 ? field.step : 1;
  }

  private decimalPlaces(num: number): number {
    const text = String(num);
    const dot = text.indexOf('.');
    if (dot < 0 || text.includes('e') || text.includes('E')) return 0;
    return Math.min(6, text.length - dot - 1);
  }

  private formatSliderNumber(val: number, field: PluginSettingField): string {
    const digits = Math.max(this.decimalPlaces(this.sliderMin(field)), this.decimalPlaces(this.sliderStep(field)));
    const text = digits > 0 ? Number(val.toFixed(digits)).toString() : String(Math.round(val));
    return field.unit ? `${text}${field.unit}` : text;
  }

  private sliderValue(field: PluginSettingField): number {
    const raw = this.formValues[field.key];
    const min = this.sliderMin(field);
    const max = this.sliderMax(field);
    const fallback = typeof field.default === 'number' && Number.isFinite(field.default) ? field.default : min;
    const val = typeof raw === 'number' && Number.isFinite(raw) ? raw : fallback;
    return Math.max(min, Math.min(max, val));
  }

  private snapSliderValue(val: number, field: PluginSettingField): number {
    const min = this.sliderMin(field);
    const max = this.sliderMax(field);
    const step = this.sliderStep(field);
    const clamped = Math.max(min, Math.min(max, Number.isFinite(val) ? val : min));
    const steps = Math.round((clamped - min) / step);
    const digits = Math.max(this.decimalPlaces(min), this.decimalPlaces(step));
    const snapped = min + steps * step;
    const rounded = digits > 0 ? Number(snapped.toFixed(digits)) : Math.round(snapped);
    return Math.max(min, Math.min(max, rounded));
  }

  private stringArrayValue(key: string): string[] {
    const raw = this.formValues[key];
    if (!Array.isArray(raw)) return [];
    return raw.slice();
  }

  private isOptionSelected(key: string, value: string): boolean {
    const arr = this.formValues[key];
    return Array.isArray(arr) && arr.includes(value);
  }

  private toggleMultiSelectOption(field: PluginSettingField, value: string): void {
    const current = this.stringArrayValue(field.key);
    const idx = current.indexOf(value);
    if (idx >= 0) {
      current.splice(idx, 1);
    } else {
      current.push(value);
    }
    this.updateFormValue(field.key, current);
  }

  private selectAllMultiSelect(field: PluginSettingField): void {
    const opts = field.options || [];
    this.updateFormValue(field.key, opts.map((o: PluginSettingOption): string => o.value));
  }

  private clearMultiSelect(field: PluginSettingField): void {
    this.updateFormValue(field.key, []);
  }

  private sortableEnabledOptions(field: PluginSettingField): PluginSettingOption[] {
    const opts = field.options || [];
    const map: Map<string, PluginSettingOption> = new Map();
    for (const o of opts) map.set(o.value, o);
    const order = this.stringArrayValue(field.key);
    const out: PluginSettingOption[] = [];
    for (const val of order) {
      const found = map.get(val);
      if (found) out.push(found);
    }
    return out;
  }

  private sortableHiddenOptions(field: PluginSettingField): PluginSettingOption[] {
    if (field.toggleable === false) return [];
    const opts = field.options || [];
    const enabledSet: Set<string> = new Set(this.stringArrayValue(field.key));
    return opts.filter((o: PluginSettingOption): boolean => !enabledSet.has(o.value));
  }

  private moveSortableOption(field: PluginSettingField, value: string, delta: number): void {
    const list = this.stringArrayValue(field.key);
    const idx = list.indexOf(value);
    const target = idx + delta;
    if (idx < 0 || target < 0 || target >= list.length) return;
    const item = list[idx];
    list.splice(idx, 1);
    list.splice(target, 0, item);
    this.updateFormValue(field.key, list);
  }

  private moveSortableOptionToTop(field: PluginSettingField, value: string): void {
    const list = this.stringArrayValue(field.key);
    const idx = list.indexOf(value);
    if (idx <= 0) return;
    const item = list[idx];
    list.splice(idx, 1);
    list.unshift(item);
    this.updateFormValue(field.key, list);
  }

  private toggleSortableOption(field: PluginSettingField, value: string, enable: boolean): void {
    if (field.toggleable === false) return;
    const list = this.stringArrayValue(field.key);
    const idx = list.indexOf(value);
    if (enable) {
      if (idx < 0) list.push(value);
    } else if (idx >= 0) {
      list.splice(idx, 1);
    }
    this.updateFormValue(field.key, list);
  }

  private resetSortableDefault(field: PluginSettingField): void {
    const opts = field.options || [];
    const allowed: Set<string> = new Set(opts.map((o: PluginSettingOption): string => o.value));
    if (Array.isArray(field.default)) {
      const defaults = field.default.filter((v: string): boolean => allowed.has(v));
      if (field.toggleable === false) {
        const present: Set<string> = new Set(defaults);
        for (const o of opts) {
          if (!present.has(o.value)) defaults.push(o.value);
        }
      }
      this.updateFormValue(field.key, defaults);
      return;
    }
    this.updateFormValue(field.key, opts.map((o: PluginSettingOption): string => o.value));
  }

  private updateSecretDraft(key: string, value: string): void {
    const next: Record<string, string> = {};
    for (const k of Object.keys(this.secretDrafts)) {
      next[k] = this.secretDrafts[k];
    }
    next[key] = value;
    this.secretDrafts = next;
  }

  private async confirmPluginAction(action: PluginSettingAction): Promise<boolean> {
    if (!action.danger && !action.confirm) return true;
    try {
      const res = await ThemedDialog.showDialog(this.getUIContext(), {
        title: `${action.label}？`,
        message: action.confirm || action.description || '执行后可能无法恢复。',
        buttons: [
          { text: '取消', color: ThemeRuntime.subTextColor(this.appDarkMode) },
          { text: '继续', color: action.danger ? ThemeRuntime.dangerColor(this.appDarkMode) :
            ThemeRuntime.accentColor(this.appDarkMode) }
        ]
      }, this.appDarkMode);
      return res.index === 1;
    } catch (_) {
      return false;
    }
  }

  private async runPluginAction(action: PluginSettingAction): Promise<void> {
    if (!this.record || this.runningActionId || !await this.confirmPluginAction(action)) return;
    if (this.runningActionId) return;
    this.runningActionId = action.id;
    try {
      if (!await this.saveAll(true)) return;
      const revision = this.formRevision;
      const wallTimeoutMs = this.record.manifest.permissions.includes('webview.verify') ? 300000 : undefined;
      const res = await PluginRegistry.getInstance().invokePlugin<Object | null>(
        this.pluginId,
        action.handler,
        { actionId: action.id },
        { wallTimeoutMs }
      );
      if (typeof res.data === 'string' && res.data.trim()) {
        HdsFeedback.showToast(res.data.trim());
      } else {
        HdsFeedback.showToast(`已执行：${action.label}`);
      }
      // 动作可能改了自己的设置（退出登录、清空来源）；读者在它执行时又动了表单就不覆盖。
      if (revision === this.formRevision) await this.loadData();
    } catch (e) {
      HdsFeedback.showToast(e instanceof Error ? e.message : '操作执行失败');
    } finally {
      this.runningActionId = '';
      this.loadStatus('action');
    }
  }

  private actionDescription(action: PluginSettingAction): string {
    return this.status?.action(action.id).description || action.description || '';
  }

  private actionEnabled(action: PluginSettingAction): boolean {
    return !this.runningActionId && (this.status?.action(action.id).enabled ?? true);
  }

  private visibleActions(): PluginSettingAction[] {
    return (this.record?.manifest.actions || []).filter((action: PluginSettingAction): boolean =>
      this.status?.action(action.id).visible ?? true);
  }

  private statusColor(line: PluginSettingsStatusLine): string {
    if (line.tone === 'ok') return ThemeRuntime.accentColor(this.appDarkMode);
    if (line.tone === 'warn') return ThemeRuntime.dangerColor(this.appDarkMode);
    return ThemeRuntime.primaryTextColor(this.appDarkMode);
  }

  private toggleDescription(key: string): void {
    this.openDescriptions = this.openDescriptions.includes(key) ?
      this.openDescriptions.filter((item: string): boolean => item !== key) : this.openDescriptions.concat([key]);
  }

  @Builder
  sectionTitle(title: string) {
    Text(title)
      .fontSize(AppFontSize.CAPTION)
      .fontColor(ThemeRuntime.subTextColor(this.appDarkMode))
      .width('100%')
      .padding({ left: AppSpacing.SM, top: AppSpacing.SM })
  }

  @Builder
  actionCard(action: PluginSettingAction) {
    Row({ space: AppSpacing.MD }) {
      Column({ space: 2 }) {
        Text(action.label)
          .fontSize(AppFontSize.BODY)
          .fontWeight(FontWeight.Medium)
          .fontColor(action.danger ? ThemeRuntime.dangerColor(this.appDarkMode) :
            ThemeRuntime.primaryTextColor(this.appDarkMode))
        if (this.actionDescription(action)) {
          Text(this.actionDescription(action))
            .fontSize(AppFontSize.CAPTION)
            .fontColor(ThemeRuntime.subTextColor(this.appDarkMode))
        }
      }
      .alignItems(HorizontalAlign.Start)
      .layoutWeight(1)

      if (this.runningActionId === action.id) {
        LoadingProgress()
          .width(20)
          .height(20)
          .color(ThemeRuntime.accentColor(this.appDarkMode))
      } else {
        SymbolGlyph($r('sys.symbol.chevron_right'))
          .fontSize(16)
          .fontColor([ThemeRuntime.subTextColor(this.appDarkMode)])
      }
    }
    .width('100%')
    .constraintSize({ minHeight: 48 })
    .padding({ left: AppSpacing.LG, right: AppSpacing.LG, top: AppSpacing.MD, bottom: AppSpacing.MD })
    .borderRadius(ThemeRuntime.cardRadius())
    .backgroundColor(ThemeRuntime.cardColor(this.appDarkMode))
    .enabled(this.actionEnabled(action))
    .opacity(this.actionEnabled(action) || this.runningActionId === action.id ? 1 : 0.5)
    .accessibilityGroup(true)
    .accessibilityText(this.runningActionId === action.id ? `${action.label}，执行中` : action.label)
    .onClick(() => {
      this.runPluginAction(action);
    })
  }

  @Builder
  headerActions() {
    ImmersiveHeaderAction({
      label: '保存',
      tint: ThemeRuntime.accentColor(this.appDarkMode),
      accessibilityLabel: '保存插件设置',
      onTap: () => {
        this.saveAll();
      }
    })
      .margin({ right: AppSpacing.XL })
  }

  @Builder
  settingFieldRow(field: PluginSettingField) {
    Column({ space: 6 }) {
      Row() {
        Column({ space: 2 }) {
          Text(field.label)
            .fontSize(AppFontSize.BODY)
            .fontWeight(FontWeight.Medium)
            .fontColor(ThemeRuntime.primaryTextColor(this.appDarkMode))
          if (field.description) {
            Text(field.description)
              .fontSize(AppFontSize.CAPTION)
              .fontColor(ThemeRuntime.subTextColor(this.appDarkMode))
              .maxLines(this.openDescriptions.includes(field.key) ? 10 : 2)
              .textOverflow({ overflow: TextOverflow.Ellipsis })
              .onClick(() => this.toggleDescription(field.key))
          }
        }
        .alignItems(HorizontalAlign.Start)
        .layoutWeight(1)

        if (field.type === 'boolean') {
          AdaptiveSwitch({
            isOn: this.formValues[field.key] === true,
            onChange: (v: boolean) => {
              this.updateFormValue(field.key, v);
            }
          })
        } else if (field.type === 'slider') {
          Text(this.formatSliderNumber(this.sliderValue(field), field))
            .fontSize(AppFontSize.BODY)
            .fontWeight(FontWeight.Medium)
            .fontColor(ThemeRuntime.accentColor(this.appDarkMode))
            .fontFeature('"tnum" on')
        } else if (field.type === 'multiselect' && field.options && field.options.length > 0) {
          Row({ space: 10 }) {
            Text('全选')
              .fontSize(AppFontSize.CAPTION)
              .fontColor(ThemeRuntime.accentColor(this.appDarkMode))
              .onClick(() => this.selectAllMultiSelect(field))
            Text('清空')
              .fontSize(AppFontSize.CAPTION)
              .fontColor(ThemeRuntime.subTextColor(this.appDarkMode))
              .onClick(() => this.clearMultiSelect(field))
          }
        } else if (field.type === 'sortable' && field.options && field.options.length > 0) {
          Text('恢复默认')
            .fontSize(AppFontSize.CAPTION)
            .fontColor(ThemeRuntime.accentColor(this.appDarkMode))
            .onClick(() => this.resetSortableDefault(field))
        }
      }
      .width('100%')

      if (field.type === 'text' || field.type === 'number') {
        TextInput({
          placeholder: field.placeholder || '',
          text: String(this.formValues[field.key] ?? '')
        })
          .height(40)
          .backgroundColor(ThemeRuntime.inputColor(this.appDarkMode))
          .fontColor(ThemeRuntime.primaryTextColor(this.appDarkMode))
          .onChange((val: string) => {
            this.updateFormValue(field.key, field.type === 'number' ? (Number(val) || 0) : val);
          })
      } else if (field.type === 'slider') {
        Column({ space: 2 }) {
          Slider({
            value: this.sliderValue(field),
            min: this.sliderMin(field),
            max: this.sliderMax(field),
            step: this.sliderStep(field),
            style: SliderStyle.OutSet
          })
            .width('100%')
            .selectedColor(ThemeRuntime.accentColor(this.appDarkMode))
            .trackColor(ThemeRuntime.inputColor(this.appDarkMode))
            .blockColor(ThemeRuntime.accentColor(this.appDarkMode))
            .onChange((val: number) => {
              this.updateFormValue(field.key, this.snapSliderValue(val, field));
            })
          Row() {
            Text(this.formatSliderNumber(this.sliderMin(field), field))
              .fontSize(11)
              .fontColor(ThemeRuntime.subTextColor(this.appDarkMode))
              .fontFeature('"tnum" on')
            Blank()
            Text(this.formatSliderNumber(this.sliderMax(field), field))
              .fontSize(11)
              .fontColor(ThemeRuntime.subTextColor(this.appDarkMode))
              .fontFeature('"tnum" on')
          }
          .width('100%')
        }
        .width('100%')
      } else if (field.type === 'textarea') {
        TextArea({
          placeholder: field.placeholder || '',
          text: String(this.formValues[field.key] ?? '')
        })
          .height(92)
          .backgroundColor(ThemeRuntime.inputColor(this.appDarkMode))
          .fontColor(ThemeRuntime.primaryTextColor(this.appDarkMode))
          .onChange((val: string) => {
            this.updateFormValue(field.key, val);
          })
      } else if (field.type === 'secret') {
        TextInput({
          placeholder: this.secretExistsMap[field.key] ? '已加密保存（留空保持不变，输入新值覆盖）' : (field.placeholder || '输入密钥，由系统密钥库加密存储'),
          text: this.secretDrafts[field.key] || ''
        })
          .type(InputType.Password)
          .height(40)
          .backgroundColor(ThemeRuntime.inputColor(this.appDarkMode))
          .fontColor(ThemeRuntime.primaryTextColor(this.appDarkMode))
          .onChange((val: string) => {
            this.updateSecretDraft(field.key, val);
          })
      } else if (field.type === 'select' && field.options && field.options.length > 0) {
        Flex({ wrap: FlexWrap.Wrap }) {
          ForEach(field.options, (opt: PluginSettingOption) => {
            Text(opt.label)
              .fontSize(AppFontSize.CAPTION)
              .fontColor(String(this.formValues[field.key]) === opt.value
                ? ThemeRuntime.onFillColor(ThemeRuntime.accentColor(this.appDarkMode))
                : ThemeRuntime.primaryTextColor(this.appDarkMode))
              .padding({ left: 12, right: 12, top: 6, bottom: 6 })
              .margin({ right: 8, bottom: 8 })
              .borderRadius(14)
              .backgroundColor(String(this.formValues[field.key]) === opt.value
                ? ThemeRuntime.accentColor(this.appDarkMode)
                : ThemeRuntime.inputColor(this.appDarkMode))
              .onClick(() => {
                this.updateFormValue(field.key, opt.value);
              })
          }, (opt: PluginSettingOption) => `${opt.value}:${this.formRevision}`)
        }
      } else if (field.type === 'multiselect' && field.options && field.options.length > 0) {
        Flex({ wrap: FlexWrap.Wrap }) {
          ForEach(field.options, (opt: PluginSettingOption) => {
            Row({ space: 4 }) {
              if (this.isOptionSelected(field.key, opt.value)) {
                SymbolGlyph($r('sys.symbol.checkmark'))
                  .fontSize(11)
                  .fontColor([ThemeRuntime.onFillColor(ThemeRuntime.accentColor(this.appDarkMode))])
              }
              Text(opt.label)
                .fontSize(AppFontSize.CAPTION)
                .fontColor(this.isOptionSelected(field.key, opt.value)
                  ? ThemeRuntime.onFillColor(ThemeRuntime.accentColor(this.appDarkMode))
                  : ThemeRuntime.primaryTextColor(this.appDarkMode))
            }
            .padding({ left: 12, right: 12, top: 6, bottom: 6 })
            .margin({ right: 8, bottom: 8 })
            .borderRadius(14)
            .backgroundColor(this.isOptionSelected(field.key, opt.value)
              ? ThemeRuntime.accentColor(this.appDarkMode)
              : ThemeRuntime.inputColor(this.appDarkMode))
            .onClick(() => {
              this.toggleMultiSelectOption(field, opt.value);
            })
          }, (opt: PluginSettingOption) => `${opt.value}:${this.formRevision}`)
        }
      } else if (field.type === 'sortable' && field.options && field.options.length > 0) {
        Column({ space: 6 }) {
          if (this.sortableEnabledOptions(field).length === 0) {
            Text('当前未启用任何项，可在下方重新显示')
              .fontSize(AppFontSize.CAPTION)
              .fontColor(ThemeRuntime.subTextColor(this.appDarkMode))
              .width('100%')
              .padding({ top: 6, bottom: 6 })
          } else {
            ForEach(this.sortableEnabledOptions(field), (opt: PluginSettingOption, idx: number) => {
              Row({ space: 8 }) {
                Text(`${idx + 1}`)
                  .fontSize(11)
                  .fontWeight(FontWeight.Medium)
                  .fontColor(ThemeRuntime.accentColor(this.appDarkMode))
                  .width(20)
                  .textAlign(TextAlign.Center)
                  .fontFeature('"tnum" on')

                Text(opt.label)
                  .fontSize(AppFontSize.BODY)
                  .fontColor(ThemeRuntime.primaryTextColor(this.appDarkMode))
                  .maxLines(1)
                  .textOverflow({ overflow: TextOverflow.Ellipsis })
                  .layoutWeight(1)

                Stack({ alignContent: Alignment.Center }) {
                  SymbolGlyph($r('sys.symbol.arrow_up_to_line'))
                    .fontSize(14)
                    .fontColor([idx > 0 ? ThemeRuntime.primaryTextColor(this.appDarkMode) : ThemeRuntime.subTextColor(this.appDarkMode)])
                }
                .width(28)
                .height(28)
                .borderRadius(14)
                .backgroundColor(ThemeRuntime.cardColor(this.appDarkMode))
                .opacity(idx > 0 ? 1 : 0.35)
                .enabled(idx > 0)
                .accessibilityText(`置顶${opt.label}`)
                .onClick(() => this.moveSortableOptionToTop(field, opt.value))

                Stack({ alignContent: Alignment.Center }) {
                  SymbolGlyph($r('sys.symbol.chevron_up'))
                    .fontSize(14)
                    .fontColor([idx > 0 ? ThemeRuntime.primaryTextColor(this.appDarkMode) : ThemeRuntime.subTextColor(this.appDarkMode)])
                }
                .width(28)
                .height(28)
                .borderRadius(14)
                .backgroundColor(ThemeRuntime.cardColor(this.appDarkMode))
                .opacity(idx > 0 ? 1 : 0.35)
                .enabled(idx > 0)
                .accessibilityText(`上移${opt.label}`)
                .onClick(() => this.moveSortableOption(field, opt.value, -1))

                Stack({ alignContent: Alignment.Center }) {
                  SymbolGlyph($r('sys.symbol.chevron_down'))
                    .fontSize(14)
                    .fontColor([idx < this.sortableEnabledOptions(field).length - 1
                      ? ThemeRuntime.primaryTextColor(this.appDarkMode)
                      : ThemeRuntime.subTextColor(this.appDarkMode)])
                }
                .width(28)
                .height(28)
                .borderRadius(14)
                .backgroundColor(ThemeRuntime.cardColor(this.appDarkMode))
                .opacity(idx < this.sortableEnabledOptions(field).length - 1 ? 1 : 0.35)
                .enabled(idx < this.sortableEnabledOptions(field).length - 1)
                .accessibilityText(`下移${opt.label}`)
                .onClick(() => this.moveSortableOption(field, opt.value, 1))

                if (field.toggleable !== false) {
                  Stack({ alignContent: Alignment.Center }) {
                    SymbolGlyph($r('sys.symbol.minus_circle'))
                      .fontSize(16)
                      .fontColor([ThemeRuntime.subTextColor(this.appDarkMode)])
                  }
                  .width(28)
                  .height(28)
                  .accessibilityText(`隐藏${opt.label}`)
                  .onClick(() => this.toggleSortableOption(field, opt.value, false))
                }
              }
              .width('100%')
              .padding({ left: 8, right: 8, top: 8, bottom: 8 })
              .borderRadius(10)
              .backgroundColor(ThemeRuntime.inputColor(this.appDarkMode))
              .alignItems(VerticalAlign.Center)
            }, (opt: PluginSettingOption, idx: number) => `${opt.value}:${idx}:${this.formRevision}`)
          }

          if (this.sortableHiddenOptions(field).length > 0) {
            Column({ space: 6 }) {
              Text(`已隐藏（${this.sortableHiddenOptions(field).length}）`)
                .fontSize(11)
                .fontColor(ThemeRuntime.subTextColor(this.appDarkMode))
                .width('100%')
                .margin({ top: 4 })
              Flex({ wrap: FlexWrap.Wrap }) {
                ForEach(this.sortableHiddenOptions(field), (opt: PluginSettingOption) => {
                  Row({ space: 4 }) {
                    SymbolGlyph($r('sys.symbol.plus'))
                      .fontSize(11)
                      .fontColor([ThemeRuntime.subTextColor(this.appDarkMode)])
                    Text(opt.label)
                      .fontSize(AppFontSize.CAPTION)
                      .fontColor(ThemeRuntime.subTextColor(this.appDarkMode))
                  }
                  .padding({ left: 10, right: 10, top: 5, bottom: 5 })
                  .margin({ right: 8, bottom: 8 })
                  .borderRadius(12)
                  .backgroundColor(ThemeRuntime.inputColor(this.appDarkMode))
                  .onClick(() => this.toggleSortableOption(field, opt.value, true))
                }, (opt: PluginSettingOption) => `hidden:${opt.value}:${this.formRevision}`)
              }
            }
            .width('100%')
            .alignItems(HorizontalAlign.Start)
          }
        }
        .width('100%')
      }
    }
    .width('100%')
    .padding(AppSpacing.LG)
    .borderRadius(ThemeRuntime.cardRadius())
    .backgroundColor(ThemeRuntime.cardColor(this.appDarkMode))
  }

  @Builder
  pageContent() {
    Column({ space: AppSpacing.MD }) {
      if (!this.record) {
        Text('未找到对应插件')
          .fontSize(AppFontSize.BODY)
          .fontColor(ThemeRuntime.subTextColor(this.appDarkMode))
          .padding(AppSpacing.XL)
      } else {
        Column({ space: 4 }) {
          Text(`${this.record.manifest.name} · v${this.record.manifest.version}`)
            .fontSize(AppFontSize.BODY_LARGE)
            .fontWeight(FontWeight.Medium)
            .fontColor(ThemeRuntime.primaryTextColor(this.appDarkMode))
          Text(`ID: ${this.record.manifest.id} · Runtime: ${this.record.manifest.runtime.toUpperCase()}`)
            .fontSize(AppFontSize.CAPTION)
            .fontColor(ThemeRuntime.subTextColor(this.appDarkMode))
          if (this.record.manifest.permissions.length > 0) {
            Text(`已声明权限：${this.record.manifest.permissions.join(', ')}`)
              .fontSize(AppFontSize.CAPTION)
              .fontColor(ThemeRuntime.subTextColor(this.appDarkMode))
          }
          if (this.record.manifest.domains.length > 0) {
            Text(`网络白名单：${this.record.manifest.domains.join(', ')}`)
              .fontSize(AppFontSize.CAPTION)
              .fontColor(ThemeRuntime.subTextColor(this.appDarkMode))
          }
          if (this.grantedDomains().length > 0) {
            Text('你允许访问的网站（可随时撤销）')
              .fontSize(AppFontSize.CAPTION)
              .fontColor(ThemeRuntime.subTextColor(this.appDarkMode))
              .margin({ top: AppSpacing.SM })
            ForEach(this.grantedDomains(), (host: string) => {
              Row({ space: AppSpacing.SM }) {
                Text(host)
                  .fontSize(AppFontSize.CAPTION)
                  .fontColor(ThemeRuntime.primaryTextColor(this.appDarkMode))
                  .maxLines(1)
                  .textOverflow({ overflow: TextOverflow.Ellipsis })
                  .layoutWeight(1)
                Text('撤销')
                  .fontSize(AppFontSize.CAPTION)
                  .fontColor(ThemeRuntime.accentColor(this.appDarkMode))
                  .padding({ left: AppSpacing.SM, right: AppSpacing.SM, top: 4, bottom: 4 })
                  .accessibilityText(`撤销对 ${host} 的访问授权`)
                  .onClick(() => {
                    PluginDomainGrants.revoke(this.pluginId, host).then(() => {
                      HdsFeedback.showToast(`已撤销对 ${host} 的访问`);
                    });
                  })
              }
              .width('100%')
            }, (host: string) => host)
          }
        }
        .width('100%')
        .alignItems(HorizontalAlign.Start)
        .padding(AppSpacing.LG)
        .borderRadius(ThemeRuntime.cardRadius())
        .backgroundColor(ThemeRuntime.cardColor(this.appDarkMode))

        if (PluginStyleRules.declares(this.record)) {
          Row({ space: AppSpacing.MD }) {
            Column({ space: 2 }) {
              Text('允许改变部分正文的样式')
                .fontSize(AppFontSize.BODY)
                .fontWeight(FontWeight.Medium)
                .fontColor(ThemeRuntime.primaryTextColor(this.appDarkMode))
              Text('只改字体、字重、字号、颜色和缩进；你自己的正则字体规则优先')
                .fontSize(AppFontSize.CAPTION)
                .fontColor(ThemeRuntime.subTextColor(this.appDarkMode))
            }
            .alignItems(HorizontalAlign.Start)
            .layoutWeight(1)

            AdaptiveSwitch({
              isOn: this.stylesAllowed(),
              selectedColor: ThemeRuntime.accentColor(this.appDarkMode),
              immersive: false,
              accessibilityLabel: '允许改变部分正文的样式',
              onChange: (on: boolean): void => {
                PluginStyleRules.setAllowed(this.pluginId, on).catch((error: Error): void => {
                  console.warn('保存插件样式开关失败:', error);
                });
              }
            })
          }
          .width('100%')
          .padding(AppSpacing.LG)
          .borderRadius(ThemeRuntime.cardRadius())
          .backgroundColor(ThemeRuntime.cardColor(this.appDarkMode))
        }

        if (requiresWebParseGate(this.record.manifest) && !this.webParseNoticeAccepted) {
          Row({ space: AppSpacing.MD }) {
            Column({ space: 2 }) {
              Text('需先确认使用须知')
                .fontSize(AppFontSize.BODY)
                .fontWeight(FontWeight.Medium)
                .fontColor(ThemeRuntime.primaryTextColor(this.appDarkMode))
              Text('该插件申请了网页验证或扩展网络权限，确认使用须知后即可正常运行')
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

        if (this.missingSources.length > 0) {
          Row({ space: AppSpacing.MD }) {
            Column({ space: 2 }) {
              Text('有书源被删除')
                .fontSize(AppFontSize.BODY)
                .fontWeight(FontWeight.Medium)
                .fontColor(ThemeRuntime.primaryTextColor(this.appDarkMode))
              Text(`${this.missingSources.join('、')}不在书源列表里，搜索、发现和榜单都用不了它`)
                .fontSize(AppFontSize.CAPTION)
                .fontColor(ThemeRuntime.subTextColor(this.appDarkMode))
            }
            .alignItems(HorizontalAlign.Start)
            .layoutWeight(1)

            Button(this.restoringSources ? '恢复中…' : '恢复书源')
              .height(32)
              .fontSize(AppFontSize.CAPTION)
              .fontColor(ThemeRuntime.onAccentColor(ThemeRuntime.accentColor(this.appDarkMode)))
              .backgroundColor(ThemeRuntime.accentColor(this.appDarkMode))
              .enabled(!this.restoringSources)
              .onClick(() => {
                this.restoreSources();
              })
          }
          .width('100%')
          .padding(AppSpacing.LG)
          .borderRadius(ThemeRuntime.cardRadius())
          .backgroundColor(ThemeRuntime.cardColor(this.appDarkMode))
        }

        if (this.status !== null && this.status.lines.length > 0) {
          Column({ space: AppSpacing.SM }) {
            ForEach(this.status.lines, (line: PluginSettingsStatusLine) => {
              Row({ space: AppSpacing.MD }) {
                Text(line.label)
                  .fontSize(AppFontSize.CAPTION)
                  .fontColor(ThemeRuntime.subTextColor(this.appDarkMode))
                Text(line.value)
                  .fontSize(AppFontSize.BODY)
                  .fontColor(this.statusColor(line))
                  .textAlign(TextAlign.End)
                  .layoutWeight(1)
              }
              .width('100%')
            }, (line: PluginSettingsStatusLine, index: number) => `${index}:${line.label}:${line.value}:${line.tone}`)
          }
          .width('100%')
          .padding(AppSpacing.LG)
          .borderRadius(ThemeRuntime.cardRadius())
          .backgroundColor(ThemeRuntime.cardColor(this.appDarkMode))
        }

        if (this.record.manifest.settings.length === 0) {
          Text('该插件没有需要填写的设置项')
            .fontSize(AppFontSize.BODY)
            .fontColor(ThemeRuntime.subTextColor(this.appDarkMode))
            .width('100%')
            .padding(AppSpacing.LG)
            .borderRadius(ThemeRuntime.cardRadius())
            .backgroundColor(ThemeRuntime.cardColor(this.appDarkMode))
        } else {
          ForEach(visiblePluginSettings(this.record.manifest.settings, this.formValues), (row: PluginSettingRow) => {
            Column({ space: AppSpacing.SM }) {
              if (row.title) {
                this.sectionTitle(row.title)
              }
              this.settingFieldRow(row.field)
            }
            .width('100%')
          }, (row: PluginSettingRow) => `${row.field.key}:${row.title}`)
        }

        if (this.visibleActions().length > 0) {
          Column({ space: AppSpacing.SM }) {
            this.sectionTitle('插件操作')
            ForEach(this.visibleActions(), (act: PluginSettingAction) => {
              this.actionCard(act)
            }, (act: PluginSettingAction) => act.id)
          }
          .width('100%')
          .alignItems(HorizontalAlign.Start)
        }

        if (this.record.manifest.settings.some((field: PluginSettingField): boolean => field.type !== 'secret')) {
          Text('全部恢复默认')
            .fontSize(AppFontSize.CAPTION)
            .fontColor(ThemeRuntime.accentColor(this.appDarkMode))
            .width('100%')
            .textAlign(TextAlign.Center)
            .padding({ top: AppSpacing.MD, bottom: AppSpacing.XL })
            .onClick(() => this.resetAllDefaults())
        }
      }
    }
    .width('calc(100% - 24vp)')
    .margin({ left: AppSpacing.LG, right: AppSpacing.LG, top: AppSpacing.MD })
  }

  build() {
    Stack() {
      PageScaffold({
        title: this.record ? `${this.record.manifest.name} 设置` : '插件设置',
        content: () => {
          this.pageContent();
        },
        actions: () => {
          this.headerActions();
        }
      })
    }
    .width('100%')
    .height('100%')
  }
}
