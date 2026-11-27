export function getSyncOverview() {
  const summary = qingye.sync.getSummary();
  const env = qingye.env.info();
  return {
    summary,
    env,
    stats: {
      manualSyncCount: Number(qingye.kv.get('manualSyncCount', 0)) || 0,
      lastManualSyncAt: Number(qingye.kv.get('lastManualSyncAt', 0)) || 0
    }
  };
}

export function syncNowAction() {
  const res = qingye.sync.syncNow();
  if (qingye.config.get('recordSyncCount') !== false) {
    const prev = Number(qingye.kv.get('manualSyncCount', 0)) || 0;
    qingye.kv.set('manualSyncCount', prev + 1);
    qingye.kv.set('lastManualSyncAt', Date.now());
  }
  if (res && res.warning) {
    return `同步完成（${res.warning}）`;
  }
  const uploaded = Number(res && res.uploaded) || 0;
  const downloaded = Number(res && res.downloaded) || 0;
  if (uploaded === 0 && downloaded === 0) {
    return '云端与本机已是最新状态';
  }
  return `同步完成：上传 ${uploaded} 项，下载 ${downloaded} 项`;
}

export function openDataSyncAction() {
  qingye.sync.openRoute('DataSync');
  return '已打开数据同步';
}

export function openCloudFilesAction() {
  qingye.sync.openRoute('CloudFiles');
  return '已打开我的云空间';
}
