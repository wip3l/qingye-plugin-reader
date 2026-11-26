// 系统栏文字颜色与导航条显隐的统一出口。
import { window } from '@kit.ArkUI';

/** 状态栏文字颜色。鸿蒙按给的颜色画。 */
export function systemBarContentColor(_lightIcons: boolean, color: string): string {
  return color;
}

/** 隐藏或恢复底部导航条。 */
export function setNavigationHidden(mainWindow: window.Window, hidden: boolean): Promise<void> {
  return mainWindow.setSpecificSystemBarEnabled('navigationIndicator', !hidden);
}
