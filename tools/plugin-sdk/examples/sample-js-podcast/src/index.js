import { parsePodcastRss } from './rss.js';
import {
  buildDemoFeed,
  DEMO_EPISODES,
  DEMO_FEED_ID,
  ensureDemoEpisodeFile
} from './demo_audio.js';

const KV_FEEDS = 'podcast_feeds_v1';
const KV_PROGRESS = 'podcast_progress_v1';
const KV_ACTIVE_FEED = 'podcast_active_feed_v1';
const PANEL_PATH = 'assets/index.html';
const HOME_TAB_ID = 'podcast_tab';

function loadUserFeeds() {
  const saved = qingye.kv.get(KV_FEEDS, []);
  return Array.isArray(saved) ? saved : [];
}

function saveUserFeeds(feeds) {
  qingye.kv.set(KV_FEEDS, feeds);
}

function loadProgressMap() {
  const saved = qingye.kv.get(KV_PROGRESS, {});
  return saved && typeof saved === 'object' && !Array.isArray(saved) ? saved : {};
}

function saveProgressMap(map) {
  const keys = Object.keys(map);
  if (keys.length > 200) {
    keys.sort(function (a, b) {
      return Number((map[b] && map[b].updatedAt) || 0) - Number((map[a] && map[a].updatedAt) || 0);
    });
    const trimmed = {};
    for (let i = 0; i < 160; i++) {
      trimmed[keys[i]] = map[keys[i]];
    }
    qingye.kv.set(KV_PROGRESS, trimmed);
    return trimmed;
  }
  qingye.kv.set(KV_PROGRESS, map);
  return map;
}

function getAllFeeds() {
  return [buildDemoFeed()].concat(loadUserFeeds());
}

function findFeedById(feedId) {
  const all = getAllFeeds();
  for (let i = 0; i < all.length; i++) {
    if (all[i].id === feedId) return all[i];
  }
  return all[0];
}

function getSettings() {
  const cfg = qingye.config.get() || {};
  const speed = Number(cfg.defaultSpeed || 1);
  const skipSec = Number(cfg.skipSeconds || 15);
  return {
    defaultSpeed: Number.isFinite(speed) && speed >= 0.5 && speed <= 3 ? speed : 1,
    skipSeconds: Number.isFinite(skipSec) ? Math.max(5, Math.min(60, Math.round(skipSec))) : 15,
    autoResumeProgress: cfg.autoResumeProgress !== false,
    maxEpisodesPerFeed: Math.max(10, Math.min(200, Number(cfg.maxEpisodesPerFeed || 50)))
  };
}

function toAudioTrack(ep, feed) {
  const track = {
    id: ep.id,
    title: ep.title,
    artist: ep.artist || feed.author || feed.title,
    album: ep.album || feed.title,
    description: ep.description || '',
    durationMs: Number(ep.durationMs || 0)
  };
  if (ep.dataPath) {
    track.dataPath = ep.dataPath;
  } else if (ep.assetPath) {
    track.assetPath = ep.assetPath;
  } else {
    track.url = ep.url;
  }
  if (ep.coverAssetPath) {
    track.coverAssetPath = ep.coverAssetPath;
  } else if (ep.coverUrl) {
    track.coverUrl = ep.coverUrl;
  } else if (feed.coverAssetPath) {
    track.coverAssetPath = feed.coverAssetPath;
  } else if (feed.coverUrl) {
    track.coverUrl = feed.coverUrl;
  }
  return track;
}

export function getInitialState() {
  const feeds = getAllFeeds();
  const savedActiveId = String(qingye.kv.get(KV_ACTIVE_FEED, '') || '');
  const activeFeed = feeds.find(function (f) { return f.id === savedActiveId; }) || feeds[0];
  let playerState = null;
  try {
    playerState = qingye.audio.player.getState();
  } catch (_) {
    playerState = null;
  }
  return {
    feeds: feeds,
    activeFeedId: activeFeed.id,
    progressMap: loadProgressMap(),
    settings: getSettings(),
    playerState: playerState
  };
}

export function selectFeed(req) {
  const feedId = String((req && req.feedId) || DEMO_FEED_ID);
  const feed = findFeedById(feedId);
  qingye.kv.set(KV_ACTIVE_FEED, feed.id);
  return { activeFeedId: feed.id, feed: feed };
}

export function subscribeFeed(req) {
  const rawUrl = String((req && req.url) || '').trim();
  if (!/^https?:\/\//i.test(rawUrl)) {
    throw new Error('请输入以 http:// 或 https:// 开头的 RSS 2.0 播客订阅地址');
  }
  const settings = getSettings();
  const resp = qingye.http.get(rawUrl, {
    timeoutMs: 20000,
    headers: {
      Accept: 'application/rss+xml, application/xml, text/xml;q=0.9, */*;q=0.8',
      'User-Agent': 'QingYe-Podcast-Sample/1.0'
    }
  });
  if (resp.status < 200 || resp.status >= 400 || !resp.text) {
    throw new Error('拉取 RSS 失败（HTTP ' + resp.status + '）');
  }
  const parsed = parsePodcastRss(resp.text, resp.finalUrl || rawUrl, settings.maxEpisodesPerFeed);
  if (!parsed.episodes || parsed.episodes.length === 0) {
    throw new Error('未在该 RSS 地址中解析到包含音频 enclosure 的播客单集');
  }

  const userFeeds = loadUserFeeds();
  const existingIdx = userFeeds.findIndex(function (f) { return f.id === parsed.id || f.url === parsed.url; });
  if (existingIdx >= 0) {
    userFeeds[existingIdx] = parsed;
  } else {
    userFeeds.unshift(parsed);
  }
  saveUserFeeds(userFeeds);
  qingye.kv.set(KV_ACTIVE_FEED, parsed.id);
  return {
    feed: parsed,
    feeds: getAllFeeds(),
    activeFeedId: parsed.id
  };
}

export function refreshFeed(req) {
  const feedId = String((req && req.feedId) || '');
  const userFeeds = loadUserFeeds();
  const target = userFeeds.find(function (f) { return f.id === feedId; });
  if (!target || !target.url) {
    return { feeds: getAllFeeds(), activeFeedId: DEMO_FEED_ID, refreshed: false };
  }
  const res = subscribeFeed({ url: target.url });
  return Object.assign({}, res, { refreshed: true });
}

export function removeFeed(req) {
  const feedId = String((req && req.feedId) || '');
  if (!feedId || feedId === DEMO_FEED_ID) {
    throw new Error('内置离线体验电台不可删除');
  }
  const next = loadUserFeeds().filter(function (f) { return f.id !== feedId; });
  saveUserFeeds(next);
  const all = getAllFeeds();
  const nextActive = all[0].id;
  qingye.kv.set(KV_ACTIVE_FEED, nextActive);
  return { feeds: all, activeFeedId: nextActive };
}

export function playEpisode(req) {
  const feedId = String((req && req.feedId) || DEMO_FEED_ID);
  const episodeId = String((req && req.episodeId) || '');
  const feed = findFeedById(feedId);
  if (!feed || !Array.isArray(feed.episodes) || feed.episodes.length === 0) {
    throw new Error('当前节目单暂无可播放单集');
  }

  if (feed.isDemo) {
    for (let i = 0; i < DEMO_EPISODES.length; i++) {
      ensureDemoEpisodeFile(DEMO_EPISODES[i].id);
    }
  }

  let index = 0;
  if (episodeId) {
    const found = feed.episodes.findIndex(function (e) { return e.id === episodeId; });
    if (found >= 0) index = found;
  }

  const settings = getSettings();
  const progressMap = loadProgressMap();
  const ep = feed.episodes[index];
  let startMs = 0;
  if (req && typeof req.positionMs === 'number' && req.positionMs >= 0) {
    startMs = Math.floor(req.positionMs);
  } else if (settings.autoResumeProgress && progressMap[ep.id]) {
    const savedPos = Number(progressMap[ep.id].positionMs || 0);
    const savedDur = Number(progressMap[ep.id].durationMs || ep.durationMs || 0);
    if (savedPos > 2000 && (savedDur <= 0 || savedPos < savedDur - 3000)) {
      startMs = savedPos;
    }
  }

  const tracks = feed.episodes.slice(0, 200).map(function (item) {
    return toAudioTrack(item, feed);
  });

  const currentPlayer = qingye.audio.player.getState();
  const speed = currentPlayer && currentPlayer.isOwner && currentPlayer.speed
    ? currentPlayer.speed
    : settings.defaultSpeed;

  const state = qingye.audio.player.play({
    showTitle: feed.title,
    panel: PANEL_PATH,
    tabId: HOME_TAB_ID,
    tracks: tracks,
    index: index,
    positionMs: startMs,
    speed: speed,
    autoNext: true
  });

  qingye.kv.set(KV_ACTIVE_FEED, feed.id);
  return { playerState: state, activeFeedId: feed.id };
}

export function saveEpisodeProgress(req) {
  const episodeId = String((req && req.episodeId) || '').trim();
  if (!episodeId) return { saved: false };
  const positionMs = Math.max(0, Math.floor(Number((req && req.positionMs) || 0)));
  const durationMs = Math.max(0, Math.floor(Number((req && req.durationMs) || 0)));
  const map = loadProgressMap();
  const completed = durationMs > 0 && positionMs >= durationMs - 2000;
  map[episodeId] = {
    positionMs: completed ? 0 : positionMs,
    durationMs: durationMs,
    completed: completed,
    updatedAt: Date.now()
  };
  saveProgressMap(map);
  return { saved: true, progress: map[episodeId] };
}

export function refreshAllFeedsAction() {
  const userFeeds = loadUserFeeds();
  if (userFeeds.length === 0) {
    return '暂无自定义 RSS 订阅，打开「轻页播客」即可添加';
  }
  let okCount = 0;
  for (let i = 0; i < userFeeds.length; i++) {
    try {
      subscribeFeed({ url: userFeeds[i].url });
      okCount++;
    } catch (e) {
      qingye.log.warn('刷新播客失败:', userFeeds[i].title, e && e.message ? e.message : String(e));
    }
  }
  return '已刷新 ' + okCount + '/' + userFeeds.length + ' 档播客订阅';
}

export function stopPodcastAction() {
  qingye.audio.player.stop();
  return '已停止播客播放';
}
