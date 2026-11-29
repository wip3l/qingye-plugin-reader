export function getMimoOverview() {
  const summary = qingye.mimo.getSummary();
  const env = qingye.env.info();
  return {
    summary,
    env
  };
}

export function openMimoSettingsAction() {
  qingye.mimo.openRoute('MimoSettings');
  return '已打开 MiMo 朗读设置';
}

export function openMimoVoicesAction() {
  qingye.mimo.openRoute('MimoVoices');
  return '已打开音色与提示词';
}

export function openMimoSchemesAction() {
  qingye.mimo.openRoute('MimoSchemes');
  return '已打开默认音色方案';
}

export function openMimoBooksAction() {
  qingye.mimo.openRoute('MimoBooks');
  return '已打开人物档案';
}

export function toggleMimoEnabledAction(req) {
  const next = Boolean(req && req.enabled);
  qingye.mimo.setEnabled(next);
  return next ? '已开启 MiMo 朗读' : '已关闭 MiMo 朗读';
}

export function clearMimoCacheAction() {
  qingye.mimo.clearCache();
  return 'MiMo 缓存已清理';
}
