/**
 * 书源导入文本清洗与格式规范化模块
 */

export function stripBomAndFences(rawText, stripFences) {
  let text = String(rawText || '').replace(/^\uFEFF/, '').trim();
  if (!stripFences) {
    return text;
  }
  const fenceMatch = /^```(?:json|json5|javascript|js|txt)?\s*\r?\n([\s\S]*?)\r?\n```\s*$/i.exec(text);
  if (fenceMatch && fenceMatch[1]) {
    text = fenceMatch[1].trim();
  }
  return text;
}

function sanitizeSourceItem(item, trimUrlFields) {
  if (!item || typeof item !== 'object' || Array.isArray(item)) {
    return item;
  }
  if (!trimUrlFields) {
    return item;
  }
  const out = Object.assign({}, item);
  if (typeof out.bookSourceUrl === 'string') {
    out.bookSourceUrl = out.bookSourceUrl.trim();
  }
  if (typeof out.baseUrl === 'string') {
    out.baseUrl = out.baseUrl.trim();
  }
  if (typeof out.bookSourceName === 'string') {
    out.bookSourceName = out.bookSourceName.trim();
  }
  if (typeof out.name === 'string') {
    out.name = out.name.trim();
  }
  return out;
}

export function normalizeBookSourceJsonText(rawText, options = {}) {
  const stripFences = options.stripCodeFences !== false;
  const trimUrls = options.trimUrlFields !== false;
  const cleaned = stripBomAndFences(rawText, stripFences);
  if (!cleaned) {
    return { text: rawText, itemCount: 0, modified: false };
  }

  let parsed;
  try {
    parsed = JSON.parse(cleaned);
  } catch (_) {
    return { text: cleaned, itemCount: 0, modified: cleaned !== rawText };
  }

  if (Array.isArray(parsed)) {
    const mapped = parsed.map((entry) => sanitizeSourceItem(entry, trimUrls));
    return {
      text: JSON.stringify(mapped),
      itemCount: mapped.length,
      modified: true
    };
  }

  if (parsed && typeof parsed === 'object') {
    if (Array.isArray(parsed.value)) {
      const next = Object.assign({}, parsed, {
        value: parsed.value.map((entry) => sanitizeSourceItem(entry, trimUrls))
      });
      return {
        text: JSON.stringify(next),
        itemCount: next.value.length,
        modified: true
      };
    }
    const single = sanitizeSourceItem(parsed, trimUrls);
    return {
      text: JSON.stringify(single),
      itemCount: 1,
      modified: true
    };
  }

  return { text: cleaned, itemCount: 0, modified: cleaned !== rawText };
}
