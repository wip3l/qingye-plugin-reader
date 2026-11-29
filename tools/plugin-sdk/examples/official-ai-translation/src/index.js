export function getAiTranslateOverview() {
  const summary = qingye.aiTranslate.getSummary();
  const env = qingye.env.info();
  return { summary, env };
}

export function openComicSettingsAction() {
  qingye.aiTranslate.openRoute('ComicSettings');
  return '已打开漫画设置';
}
