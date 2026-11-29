export function getAiSubtitleOverview() {
  const summary = qingye.aiSubtitle.getSummary();
  const env = qingye.env.info();
  return { summary, env };
}

export function openAudioBookSettingsAction() {
  qingye.aiSubtitle.openRoute('AudioBookSettings');
  return '已打开有声书设置';
}
