export function getAccountOverview() {
  const summary = qingye.account.getSummary();
  const env = qingye.env.info();
  return {
    summary,
    env
  };
}

export function openAccountCenterAction() {
  qingye.account.openRoute('AccountCenter');
  return '已打开账号中心';
}

export function openPasswordLoginAction() {
  qingye.account.openRoute('AccountPasswordLogin');
  return '已打开用户名登录';
}

export function openAccountSecurityAction() {
  qingye.account.openRoute('AccountSecurity');
  return '已打开账号安全设置';
}

export function openCloudFilesAction() {
  qingye.account.openRoute('CloudFiles');
  return '已打开我的云空间';
}

export function logoutAction() {
  qingye.account.logout();
  return '已退出登录';
}
