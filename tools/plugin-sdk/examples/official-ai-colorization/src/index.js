export function getAiColorOverview() {
  const summary = qingye.aiColor.getSummary();
  const env = qingye.env.info();
  return { summary, env };
}

export function openComicSettingsAction() {
  qingye.aiColor.openRoute('ComicSettings');
  return '已打开漫画设置';
}
