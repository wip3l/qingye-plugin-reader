/**
 * 听书/朗读背景音 —— 音轨库与阅读场景预设
 */

export const SOUND_LAYERS = [
  {
    id: 'rain',
    title: '檐下雨滴',
    desc: '细密柔和雨声',
    path: 'data/bgm/rain_v1.wav',
    defaultVolume: 0.55
  },
  {
    id: 'wind',
    title: '竹林松风',
    desc: '缓慢起伏微风',
    path: 'data/bgm/wind_v1.wav',
    defaultVolume: 0.45
  },
  {
    id: 'fire',
    title: '暖炉柴火',
    desc: '温暖低频炉火',
    path: 'data/bgm/fire_v1.wav',
    defaultVolume: 0.50
  },
  {
    id: 'stream',
    title: '溪水潺潺',
    desc: '清润山涧流水',
    path: 'data/bgm/stream_v1.wav',
    defaultVolume: 0.42
  },
  {
    id: 'chime',
    title: '远寺禅韵',
    desc: '柔和颂钵低鸣',
    path: 'data/bgm/chime_v1.wav',
    defaultVolume: 0.40
  },
  {
    id: 'brown',
    title: '书房暖噪',
    desc: '低频屏蔽底噪',
    path: 'data/bgm/brown_v1.wav',
    defaultVolume: 0.35
  }
];

export const BUILTIN_SCENES = [
  {
    id: 'study_rain',
    name: '书房雨夜',
    subtitle: '现代小说 · 悬疑推理',
    masterVolume: 0.42,
    tracks: [
      { id: 'rain', volume: 0.58 },
      { id: 'brown', volume: 0.28 }
    ]
  },
  {
    id: 'bamboo_wind',
    name: '竹林听溪',
    subtitle: '古风仙侠 · 散文随笔',
    masterVolume: 0.40,
    tracks: [
      { id: 'wind', volume: 0.48 },
      { id: 'stream', volume: 0.42 }
    ]
  },
  {
    id: 'hearth_night',
    name: '壁炉冬夜',
    subtitle: '睡前听书 · 温暖治愈',
    masterVolume: 0.45,
    tracks: [
      { id: 'fire', volume: 0.62 },
      { id: 'rain', volume: 0.32 }
    ]
  },
  {
    id: 'zen_temple',
    name: '古刹禅韵',
    subtitle: '历史架空 · 奇幻史诗',
    masterVolume: 0.38,
    tracks: [
      { id: 'chime', volume: 0.46 },
      { id: 'wind', volume: 0.36 },
      { id: 'stream', volume: 0.24 }
    ]
  },
  {
    id: 'focus_room',
    name: '沉浸听书',
    subtitle: '人声优先 · 屏蔽杂音',
    masterVolume: 0.36,
    tracks: [
      { id: 'brown', volume: 0.46 },
      { id: 'fire', volume: 0.28 }
    ]
  }
];

export function findLayerById(id) {
  for (let i = 0; i < SOUND_LAYERS.length; i++) {
    if (SOUND_LAYERS[i].id === id) return SOUND_LAYERS[i];
  }
  return null;
}
