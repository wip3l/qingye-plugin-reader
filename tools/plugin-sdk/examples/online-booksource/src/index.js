import { normalizeBookSourceJsonText } from './normalizer.js';

export function preprocessSourceImport(payload) {
  const rawText = payload && typeof payload.text === 'string' ? payload.text : '';
  if (!rawText) {
    return { text: '' };
  }
  const stripCodeFences = qingye.config.get('stripCodeFences') !== false;
  const trimUrlFields = qingye.config.get('trimUrlFields') !== false;
  const res = normalizeBookSourceJsonText(rawText, {
    stripCodeFences,
    trimUrlFields
  });
  if (res.itemCount > 0) {
    const prevCount = Number(qingye.kv.get('preprocessedBatchCount', 0)) || 0;
    const prevSources = Number(qingye.kv.get('preprocessedSourceTotal', 0)) || 0;
    qingye.kv.set('preprocessedBatchCount', prevCount + 1);
    qingye.kv.set('preprocessedSourceTotal', prevSources + res.itemCount);
  }
  return {
    text: res.text,
    itemCount: res.itemCount
  };
}

export function getHubOverview() {
  const summary = qingye.source.getSummary();
  const env = qingye.env.info();
  return {
    summary,
    env,
    stats: {
      preprocessedBatchCount: Number(qingye.kv.get('preprocessedBatchCount', 0)) || 0,
      preprocessedSourceTotal: Number(qingye.kv.get('preprocessedSourceTotal', 0)) || 0
    },
    settings: {
      stripCodeFences: qingye.config.get('stripCodeFences') !== false,
      trimUrlFields: qingye.config.get('trimUrlFields') !== false
    }
  };
}

export function openBookSourceAction() {
  qingye.source.openRoute('BookSource');
  return '已打开书源管理';
}

export function openSearchSettingsAction() {
  qingye.source.openRoute('SearchExploreSettings');
  return '已打开搜索与发现设置';
}
