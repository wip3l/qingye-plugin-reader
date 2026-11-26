import { router } from '@kit.ArkUI';
import {
  InstalledPluginRecord,
  PluginEngineHost,
  PluginRegistry,
  PluginSettingAction,
  PluginSettingField,
  PluginSettingOption,
  requiresWebParseGate
} from '@legado/pluginengine';
import { PageScaffold } from '../components/common/PageScaffold';
import { AdaptiveSwitch } from '../components/AdaptiveSwitch';
import { AppFontSize } from '../theme/AppFontSize';
import { AppSpacing } from '../theme/AppSpacing';
import { ThemeRuntime } from '../theme/ThemeRuntime';
import { HdsFeedback } from '../utils/HdsFeedback';
import { syncSystemBars } from '../utils/SystemBars';

@Entry
@Component
struct PluginSettingsPage {
  @StorageLink('appDarkMode') appDarkMode: boolean = false;
  @StorageLink('themeRevision') themeRevision: number = 0;
  @StorageProp('webParseNoticeAccepted') webParseNoticeAccepted: boolean = false;

  @State pluginId: string = '';
  @State record: InstalledPluginRecord | null = null;
  @State formValues: Record<string, string | number | boolean> = {};
  @State secretDrafts: Record<string, string> = {};
  @State secretExistsMap: Record<string, boolean> = {};
  @State runningActionId: string = '';

  aboutToAppear(): void {
    this.syncBars();
    const params = router.getParams() as Record<string, Object> | undefined;
    this.pluginId = String(params?.['pluginId'] || '');
    this.loadData();
  }

  onPageShow(): void {
    this.syncBars();
  }

  private syncBars(): void {
    syncSystemBars(getContext(this), this.appDarkMode, ThemeRuntime.pageColor(this.appDarkMode));
  }

  private async loadData(): Promise<void> {
    await PluginRegistry.getInstance().ensureInitialized();
    const rec = PluginRegistry.getInstance().getPlugin(this.pluginId) || null;
    this.record = rec;
    if (!rec) return;
    this.formValues = PluginRegistry.getInstance().getSettings(this.pluginId);
    const existsNext: Record<string, boolean> = {};
    for (const f of rec.manifest.settings) {
      if (f.type === 'secret') {
        const current = await PluginEngineHost.port().getSecret(this.pluginId, f.key);
        existsNext[f.key] = current.length > 0;
      }
    }
    this.secretExistsMap = existsNext;
  }

  private async saveAll(): Promise<void> {
    if (!this.record) return;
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
      HdsFeedback.showToast('插件配置已保存');
    } catch (e) {
      HdsFeedback.showToast(e instanceof Error ? e.message : '保存失败');
    }
  }

  private updateFormValue(key: string, value: string | number | boolean): void {
    const next: Record<string, string | number | boolean> = {};
    for (const k of Object.keys(this.formValues)) {
      next[k] = this.formValues[k];
    }
    next[key] = value;
    this.formValues = next;
  }

  private updateSecretDraft(key: string, value: string): void {
    const next: Record<string, string> = {};
    for (const k of Object.keys(this.secretDrafts)) {
      next[k] = this.secretDrafts[k];
    }
    next[key] = value;
    this.secretDrafts = next;
  }

  private async runPluginAction(action: PluginSettingAction): Promise<void> {
    if (!this.record || this.runningActionId) return;
    this.runningActionId = action.id;
    try {
      await this.saveAll();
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
    } catch (e) {
      HdsFeedback.showToast(e instanceof Error ? e.message : '操作执行失败');
    } finally {
      this.runningActionId = '';
    }
  }

  @Builder
  headerActions() {
    Button('保存')
      .height(32)
      .fontSize(AppFontSize.CAPTION)
      .fontColor('#FFFFFF')
      .backgroundColor(ThemeRuntime.accentColor(this.appDarkMode))
      .onClick(() => {
        this.saveAll();
      })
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
                ? '#FFFFFF'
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
          }, (opt: PluginSettingOption) => opt.value)
        }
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
        }
        .width('100%')
        .alignItems(HorizontalAlign.Start)
        .padding(AppSpacing.LG)
        .borderRadius(ThemeRuntime.cardRadius())
        .backgroundColor(ThemeRuntime.cardColor(this.appDarkMode))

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
              .fontColor('#FFFFFF')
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

        if (this.record.manifest.settings.length === 0) {
          Text('该插件没有需要填写的设置项')
            .fontSize(AppFontSize.BODY)
            .fontColor(ThemeRuntime.subTextColor(this.appDarkMode))
            .width('100%')
            .padding(AppSpacing.LG)
            .borderRadius(ThemeRuntime.cardRadius())
            .backgroundColor(ThemeRuntime.cardColor(this.appDarkMode))
        } else {
          ForEach(this.record.manifest.settings, (field: PluginSettingField) => {
            this.settingFieldRow(field)
          }, (field: PluginSettingField) => field.key)
        }

        if (this.record.manifest.actions.length > 0) {
          Column({ space: AppSpacing.SM }) {
            Text('插件操作')
              .fontSize(AppFontSize.CAPTION)
              .fontColor(ThemeRuntime.subTextColor(this.appDarkMode))
            ForEach(this.record.manifest.actions, (act: PluginSettingAction) => {
              Button(this.runningActionId === act.id ? `${act.label}（执行中…）` : act.label)
                .width('100%')
                .height(40)
                .enabled(!this.runningActionId)
                .fontColor(ThemeRuntime.primaryTextColor(this.appDarkMode))
                .backgroundColor(ThemeRuntime.cardColor(this.appDarkMode))
                .onClick(() => {
                  this.runPluginAction(act);
                })
            }, (act: PluginSettingAction) => act.id)
          }
          .width('100%')
          .alignItems(HorizontalAlign.Start)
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
