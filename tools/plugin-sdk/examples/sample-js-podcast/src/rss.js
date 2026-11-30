/**
 * 纯 JS 播客 RSS 2.0 / iTunes XML 解析器（无 DOM 依赖，适用于 QuickJS 沙箱）
 */

function decodeXmlEntities(raw) {
  if (!raw) return '';
  return String(raw)
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;|&#39;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/&#x([0-9a-fA-F]+);/g, function (_, hex) {
      const code = parseInt(hex, 16);
      return Number.isFinite(code) ? String.fromCodePoint(code) : '';
    })
    .replace(/&#(\d+);/g, function (_, dec) {
      const code = parseInt(dec, 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : '';
    })
    .replace(/&amp;/g, '&');
}

function stripHtmlTags(raw) {
  if (!raw) return '';
  return decodeXmlEntities(raw)
    .replace(/<\s*br\s*\/?>/gi, '\n')
    .replace(/<\/\s*(p|div|li|h[1-6])\s*>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/\r\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function extractTagText(xml, tagNames) {
  for (let i = 0; i < tagNames.length; i++) {
    const tag = tagNames[i].replace(/:/g, '\\:');
    const re = new RegExp('<' + tag + '(?:\\s[^>]*)?>([\\s\\S]*?)<\\/' + tag + '>', 'i');
    const m = re.exec(xml);
    if (m && m[1] !== undefined) {
      const text = decodeXmlEntities(m[1]).trim();
      if (text) return text;
    }
  }
  return '';
}

function extractAttr(tagStr, attrName) {
  const re = new RegExp('\\b' + attrName + '\\s*=\\s*(?:"([^"]*)"|\'([^\']*)\')', 'i');
  const m = re.exec(tagStr);
  if (!m) return '';
  return decodeXmlEntities(m[1] !== undefined ? m[1] : (m[2] || '')).trim();
}

function extractImageUrl(xml) {
  const itunesImg = /<itunes:image\b[^>]*>/i.exec(xml);
  if (itunesImg) {
    const href = extractAttr(itunesImg[0], 'href');
    if (/^https?:\/\//i.test(href)) return href;
  }
  const mediaThumb = /<media:(?:thumbnail|content)\b[^>]*>/i.exec(xml);
  if (mediaThumb) {
    const url = extractAttr(mediaThumb[0], 'url');
    if (/^https?:\/\//i.test(url)) return url;
  }
  const imageBlock = /<image\b[^>]*>([\s\S]*?)<\/image>/i.exec(xml);
  if (imageBlock) {
    const u = extractTagText(imageBlock[1], ['url']);
    if (/^https?:\/\//i.test(u)) return u;
  }
  return '';
}

export function parseDurationMs(raw) {
  const text = String(raw || '').trim();
  if (!text) return 0;
  if (/^\d+(?:\.\d+)?$/.test(text)) {
    return Math.max(0, Math.round(Number(text) * 1000));
  }
  const parts = text.split(':').map(function (p) { return Number(p.trim()); });
  if (parts.some(function (n) { return !Number.isFinite(n) || n < 0; })) {
    return 0;
  }
  if (parts.length === 3) {
    return Math.round((parts[0] * 3600 + parts[1] * 60 + parts[2]) * 1000);
  }
  if (parts.length === 2) {
    return Math.round((parts[0] * 60 + parts[1]) * 1000);
  }
  return 0;
}

function formatPubDate(raw) {
  const s = String(raw || '').trim();
  if (!s) return '';
  const ts = Date.parse(s);
  if (!Number.isFinite(ts)) return s.slice(0, 24);
  const d = new Date(ts);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return y + '-' + m + '-' + day;
}

function extractEnclosure(itemXml) {
  const encMatch = /<enclosure\b[^>]*>/i.exec(itemXml);
  if (encMatch) {
    const url = extractAttr(encMatch[0], 'url');
    const type = extractAttr(encMatch[0], 'type');
    if (/^https?:\/\//i.test(url)) {
      return { url: url, type: type };
    }
  }
  const mediaMatch = /<media:content\b[^>]*>/i.exec(itemXml);
  if (mediaMatch) {
    const url = extractAttr(mediaMatch[0], 'url');
    const type = extractAttr(mediaMatch[0], 'type');
    if (/^https?:\/\//i.test(url)) {
      return { url: url, type: type };
    }
  }
  return null;
}

function hashShort(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h.toString(36);
}

/**
 * 解析 RSS 2.0 播客 XML
 * @param {string} xmlText
 * @param {string} feedUrl
 * @param {number} maxEpisodes
 */
export function parsePodcastRss(xmlText, feedUrl, maxEpisodes) {
  const limit = Math.max(1, Math.min(200, Number(maxEpisodes) || 50));
  const raw = String(xmlText || '');
  const channelMatch = /<channel\b[^>]*>([\s\S]*?)<\/channel>/i.exec(raw);
  const channelXml = channelMatch ? channelMatch[1] : raw;

  const firstItemIdx = channelXml.search(/<item\b/i);
  const headerXml = firstItemIdx >= 0 ? channelXml.slice(0, firstItemIdx) : channelXml;

  const title = stripHtmlTags(extractTagText(headerXml, ['title'])) || '未命名播客';
  const author = stripHtmlTags(extractTagText(headerXml, ['itunes:author', 'author', 'dc:creator', 'managingEditor'])) || title;
  const description = stripHtmlTags(extractTagText(headerXml, ['itunes:summary', 'description'])).slice(0, 400);
  const coverUrl = extractImageUrl(headerXml);

  const episodes = [];
  const itemRe = /<item\b[^>]*>([\s\S]*?)<\/item>/gi;
  let match;
  while ((match = itemRe.exec(channelXml)) !== null && episodes.length < limit) {
    const itemXml = match[1];
    const enc = extractEnclosure(itemXml);
    if (!enc) continue;

    const epTitle = stripHtmlTags(extractTagText(itemXml, ['title'])) || ('第 ' + (episodes.length + 1) + ' 期');
    const epAuthor = stripHtmlTags(extractTagText(itemXml, ['itunes:author', 'dc:creator', 'author'])) || author;
    const rawDesc = extractTagText(itemXml, ['content:encoded', 'itunes:summary', 'description', 'itunes:subtitle']);
    const epDesc = stripHtmlTags(rawDesc).slice(0, 1800);
    const epCover = extractImageUrl(itemXml) || coverUrl;
    const durationMs = parseDurationMs(extractTagText(itemXml, ['itunes:duration']));
    const pubDate = formatPubDate(extractTagText(itemXml, ['pubDate', 'dc:date', 'published']));
    const guid = extractTagText(itemXml, ['guid']) || enc.url;
    const epId = 'rss_' + hashShort(feedUrl + '|' + guid);

    episodes.push({
      id: epId.slice(0, 64),
      title: epTitle.slice(0, 120),
      artist: epAuthor.slice(0, 80),
      album: title.slice(0, 80),
      description: epDesc,
      durationMs: durationMs,
      pubDate: pubDate,
      url: enc.url,
      coverUrl: epCover || ''
    });
  }

  return {
    id: 'feed_' + hashShort(feedUrl),
    url: feedUrl,
    title: title.slice(0, 80),
    author: author.slice(0, 80),
    description: description,
    coverUrl: coverUrl,
    isDemo: false,
    updatedAt: Date.now(),
    episodes: episodes
  };
}
