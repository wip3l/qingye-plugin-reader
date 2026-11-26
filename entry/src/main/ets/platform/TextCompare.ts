// 按语言规则比较文本（排序用）。
export function compareText(a: string, b: string, locale: string, options?: Intl.CollatorOptions): number {
  return options ? a.localeCompare(b, locale, options) : a.localeCompare(b, locale);
}
