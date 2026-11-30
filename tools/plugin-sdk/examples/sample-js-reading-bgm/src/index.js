import { BUILTIN_SCENES, findLayerById, SOUND_LAYERS } from './presets.js';
import { ensureLayerFile } from './sound_gen.js';

const KV_CUSTOM_SCENES = 'bgm_custom_scenes_v1';
const KV_BOOK_BINDINGS = 'bgm_book_bindings_v1';
const KV_ACTIVE_SCENE = 'bgm_active_scene_v1';
const KV_AUTO_BOOK = 'bgm_auto_started_book_v1';

function getSettings() {
  const cfg = qingye.config.get() || {};
  const volPct = Number(cfg.voiceSafeMasterVolume);
  return {
    defaultFollowPrimary: cfg.defaultFollowPrimary !== false,
    voiceSafeMasterVolume: Number.isFinite(volPct) ? Math.max(0.1, Math.min(1, volPct / 100)) : 0.42,
    autoApplyBookScene: cfg.autoApplyBookScene !== false,
    autoStopOnBookClose: Boolean(cfg.autoStopOnBookClose)
  };
}

function loadCustomScenes() {
  const list = qingye.kv.get(KV_CUSTOM_SCENES, []);
  return Array.isArray(list) ? list : [];
}

function saveCustomScenes(list) {
  qingye.kv.set(KV_CUSTOM_SCENES, list.slice(0, 20));
}

function loadBookBindings() {
  const map = qingye.kv.get(KV_BOOK_BINDINGS, {});
  return map && typeof map === 'object' && !Array.isArray(map) ? map : {};
}

function saveBookBindings(map) {
  qingye.kv.set(KV_BOOK_BINDINGS, map);
}

function getAllScenes() {
  return BUILTIN_SCENES.concat(loadCustomScenes());
}

function findSceneById(sceneId) {
  const all = getAllScenes();
  for (let i = 0; i < all.length; i++) {
    if (all[i].id === sceneId) return all[i];
  }
  return null;
}

function readCurrentBook(fallbackReq) {
  let ctx = null;
  try {
    ctx = qingye.reader.getBookContext();
  } catch (_) {
    ctx = null;
  }
  if (ctx && ctx.bookUrl) {
    return {
      bookUrl: String(ctx.bookUrl),
      bookName: String(ctx.name || ''),
      author: String(ctx.author || ''),
      chapterTitle: String(ctx.chapterTitle || '')
    };
  }
  if (fallbackReq && fallbackReq.bookUrl) {
    return {
      bookUrl: String(fallbackReq.bookUrl),
      bookName: String(fallbackReq.bookName || ''),
      author: String(fallbackReq.author || ''),
      chapterTitle: String(fallbackReq.chapterTitle || '')
    };
  }
  return null;
}

function applySceneInternal(scene, followPrimaryOverride, masterVolumeOverride) {
  if (!scene || !Array.isArray(scene.tracks) || scene.tracks.length === 0) {
    throw new Error('场景未包含有效音轨');
  }
  const settings = getSettings();
  const desiredTracks = scene.tracks.slice(0, 4);
  const desiredIds = {};
  for (let i = 0; i < desiredTracks.length; i++) {
    desiredIds[desiredTracks[i].id] = true;
    ensureLayerFile(desiredTracks[i].id);
  }

  // 先停止不在目标场景中的旧音轨，避免超过 4 轨上限
  const prev = qingye.audio.ambient.getState();
  if (prev && prev.active && prev.isOwner && Array.isArray(prev.tracks)) {
    for (let i = 0; i < prev.tracks.length; i++) {
      const oldId = prev.tracks[i].id;
      if (!desiredIds[oldId]) {
        qingye.audio.ambient.stop(oldId);
      }
    }
  }

  const follow = followPrimaryOverride !== undefined
    ? Boolean(followPrimaryOverride)
    : settings.defaultFollowPrimary;
  qingye.audio.ambient.setFollowPrimary(follow);

  const targetMaster = masterVolumeOverride !== undefined
    ? masterVolumeOverride
    : (typeof scene.masterVolume === 'number' ? scene.masterVolume : settings.voiceSafeMasterVolume);
  qingye.audio.ambient.setMasterVolume(targetMaster);

  let latestState = null;
  for (let i = 0; i < desiredTracks.length; i++) {
    const spec = desiredTracks[i];
    const layer = findLayerById(spec.id);
    if (!layer) continue;
    latestState = qingye.audio.ambient.play({
      id: layer.id,
      title: layer.title,
      dataPath: layer.path,
      volume: typeof spec.volume === 'number' ? spec.volume : layer.defaultVolume,
      loop: true
    });
  }

  qingye.kv.set(KV_ACTIVE_SCENE, scene.id);
  return latestState || qingye.audio.ambient.getState();
}

export function getInitialState(req) {
  const book = readCurrentBook(req);
  const bindings = loadBookBindings();
  const boundSceneId = book && bindings[book.bookUrl] ? String(bindings[book.bookUrl]) : '';
  let ambientState = null;
  try {
    ambientState = qingye.audio.ambient.getState();
  } catch (_) {
    ambientState = null;
  }
  return {
    layers: SOUND_LAYERS,
    scenes: getAllScenes(),
    activeSceneId: String(qingye.kv.get(KV_ACTIVE_SCENE, '') || ''),
    book: book,
    boundSceneId: boundSceneId,
    settings: getSettings(),
    ambientState: ambientState
  };
}

export function applyScene(req) {
  const sceneId = String((req && req.sceneId) || '');
  const scene = findSceneById(sceneId);
  if (!scene) {
    throw new Error('未找到指定场景: ' + sceneId);
  }
  const follow = req && typeof req.followPrimary === 'boolean' ? req.followPrimary : undefined;
  const ambientState = applySceneInternal(scene, follow, undefined);
  qingye.kv.set(KV_AUTO_BOOK, '');
  return {
    activeSceneId: scene.id,
    ambientState: ambientState
  };
}

export function toggleLayer(req) {
  const layerId = String((req && req.layerId) || '');
  const layer = findLayerById(layerId);
  if (!layer) {
    throw new Error('未知音轨: ' + layerId);
  }
  const st = qingye.audio.ambient.getState();
  const activeTracks = st && st.isOwner && Array.isArray(st.tracks) ? st.tracks : [];
  const exists = activeTracks.some(function (t) { return t.id === layerId; });

  if (exists) {
    const next = qingye.audio.ambient.stop(layerId);
    qingye.kv.set(KV_ACTIVE_SCENE, '');
    return { activeSceneId: '', ambientState: next };
  }

  if (activeTracks.length >= 4) {
    throw new Error('最多同时叠加 4 条背景音轨，请先关闭一条再开启');
  }

  ensureLayerFile(layerId);
  const settings = getSettings();
  if (!st || !st.active || !st.isOwner) {
    qingye.audio.ambient.setFollowPrimary(settings.defaultFollowPrimary);
    qingye.audio.ambient.setMasterVolume(settings.voiceSafeMasterVolume);
  }
  const volume = req && typeof req.volume === 'number' ? req.volume : layer.defaultVolume;
  const next = qingye.audio.ambient.play({
    id: layer.id,
    title: layer.title,
    dataPath: layer.path,
    volume: volume,
    loop: true
  });
  qingye.kv.set(KV_ACTIVE_SCENE, '');
  qingye.kv.set(KV_AUTO_BOOK, '');
  return { activeSceneId: '', ambientState: next };
}

export function saveCustomScene(req) {
  const name = String((req && req.name) || '').trim().slice(0, 16);
  if (!name) {
    throw new Error('请输入自定义场景名称');
  }
  const st = qingye.audio.ambient.getState();
  if (!st || !st.active || !st.isOwner || !Array.isArray(st.tracks) || st.tracks.length === 0) {
    throw new Error('请先开启至少一条背景音轨后再保存场景');
  }
  const custom = loadCustomScenes();
  const id = 'custom_' + Date.now().toString(36);
  const trackSummary = st.tracks.map(function (t) { return t.title; }).join(' + ');
  const scene = {
    id: id,
    name: name,
    subtitle: '自定义 · ' + trackSummary,
    isCustom: true,
    masterVolume: typeof st.masterVolume === 'number' ? st.masterVolume : 0.42,
    tracks: st.tracks.slice(0, 4).map(function (t) {
      return { id: t.id, volume: t.volume };
    })
  };
  custom.unshift(scene);
  saveCustomScenes(custom);
  qingye.kv.set(KV_ACTIVE_SCENE, id);
  return {
    scene: scene,
    scenes: getAllScenes(),
    activeSceneId: id
  };
}

export function deleteCustomScene(req) {
  const sceneId = String((req && req.sceneId) || '');
  const next = loadCustomScenes().filter(function (s) { return s.id !== sceneId; });
  saveCustomScenes(next);
  const bindings = loadBookBindings();
  let changed = false;
  Object.keys(bindings).forEach(function (k) {
    if (bindings[k] === sceneId) {
      delete bindings[k];
      changed = true;
    }
  });
  if (changed) saveBookBindings(bindings);
  return { scenes: getAllScenes() };
}

export function bindSceneToBook(req) {
  const book = readCurrentBook(req);
  if (!book || !book.bookUrl) {
    throw new Error('当前未打开书籍，请在阅读页菜单进入后再绑定');
  }
  const sceneId = String((req && req.sceneId) || '').trim();
  const bindings = loadBookBindings();
  if (!sceneId) {
    delete bindings[book.bookUrl];
    saveBookBindings(bindings);
    return { boundSceneId: '', book: book };
  }
  const scene = findSceneById(sceneId);
  if (!scene) {
    throw new Error('未找到要绑定的背景音场景');
  }
  // 预生成音轨文件，确保后续 bookOpen 回调极速启动
  for (let i = 0; i < scene.tracks.length; i++) {
    ensureLayerFile(scene.tracks[i].id);
  }
  bindings[book.bookUrl] = scene.id;
  saveBookBindings(bindings);
  return { boundSceneId: scene.id, book: book, sceneName: scene.name };
}

export function onReaderEvent(req) {
  if (!req || typeof req !== 'object') return { handled: false };
  const event = String(req.event || '');
  const bookUrl = String(req.bookUrl || '');
  const settings = getSettings();

  if (event === 'bookOpen' && bookUrl && settings.autoApplyBookScene) {
    const bindings = loadBookBindings();
    const sceneId = bindings[bookUrl];
    if (!sceneId) return { handled: false };
    const scene = findSceneById(sceneId);
    if (!scene) return { handled: false };
    applySceneInternal(scene, settings.defaultFollowPrimary, undefined);
    qingye.kv.set(KV_AUTO_BOOK, bookUrl);
    return { handled: true, sceneId: scene.id };
  }

  if (event === 'bookClose' && bookUrl && settings.autoStopOnBookClose) {
    const autoBook = String(qingye.kv.get(KV_AUTO_BOOK, '') || '');
    if (autoBook && autoBook === bookUrl) {
      qingye.audio.ambient.stop();
      qingye.kv.set(KV_AUTO_BOOK, '');
      return { handled: true, stopped: true };
    }
  }
  return { handled: false };
}

export function quickStartRainAction() {
  const scene = BUILTIN_SCENES[0];
  applySceneInternal(scene, undefined, undefined);
  return '已开启「' + scene.name + '」听书背景音';
}

export function stopAllBgmAction() {
  qingye.audio.ambient.stop();
  qingye.kv.set(KV_AUTO_BOOK, '');
  return '已关闭听书背景音';
}
