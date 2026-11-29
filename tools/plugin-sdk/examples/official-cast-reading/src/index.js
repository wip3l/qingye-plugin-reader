export function getCastOverview() {
  const summary = qingye.cast.getSummary();
  const env = qingye.env.info();
  return {
    summary,
    env
  };
}

export function openCastReadingAction() {
  qingye.cast.openRoute('CastReading');
  return '已打开多角色朗读设置';
}

export function openCastAnalysisAction() {
  qingye.cast.openRoute('CastAnalysisModel');
  return '已打开分析模型设置';
}

export function openCastVoiceTagsAction() {
  qingye.cast.openRoute('CastVoiceTags');
  return '已打开音色标签';
}

export function openCastBooksAction() {
  qingye.cast.openRoute('MimoBooks');
  return '已打开人物档案';
}

export function toggleCastEnabledAction(req) {
  const next = Boolean(req && req.enabled);
  qingye.cast.setEnabled(next);
  return next ? '已开启多角色朗读' : '已关闭多角色朗读';
}
