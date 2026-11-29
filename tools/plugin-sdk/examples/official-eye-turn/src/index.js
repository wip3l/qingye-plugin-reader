export function getEyeTurnOverview() {
  const summary = qingye.eyeTurn.getSummary();
  const env = qingye.env.info();
  return { summary, env };
}

export function openNovelSettingsAction() {
  qingye.eyeTurn.openRoute('NovelSettings');
  return '已打开小说设置';
}
