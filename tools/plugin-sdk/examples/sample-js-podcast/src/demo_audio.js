/**
 * 离线体验播客电台（「轻页夜读电台」）与本地合成 WAV 音源生成
 * 让插件在无网或未添加 RSS 订阅时也可开箱即用，完整演示播客队列、快进快退、倍速与锁屏播控。
 */

const SAMPLE_RATE = 16000;
const TABLE_SIZE = 1024;
const SIN_TABLE = new Float32Array(TABLE_SIZE);
for (let i = 0; i < TABLE_SIZE; i++) {
  SIN_TABLE[i] = Math.sin((2 * Math.PI * i) / TABLE_SIZE);
}

function fastSin(phase) {
  const norm = phase - Math.floor(phase);
  return SIN_TABLE[Math.floor(norm * TABLE_SIZE) & (TABLE_SIZE - 1)];
}

export const DEMO_FEED_ID = 'demo_qingye_radio';
export const DEMO_COVER_ASSET = 'assets/cover_demo.png';

export const DEMO_EPISODES = [
  {
    id: 'demo_ep_01',
    title: 'EP.01 声音里的书房：播客后台托管演示',
    artist: '轻页电台',
    album: '轻页夜读电台（离线演示）',
    description: '本期为离线内置演示音频（约 24 秒柔和电钢和弦），用于免联网体验播客播放队列、快进/快退 15 秒、倍速调节、定时关闭、首页悬浮条以及锁屏播控卡片。点击原生播放面板底部「回插件」可随时返回此处。',
    durationMs: 24000,
    pubDate: '离线体验',
    dataPath: 'data/demo/ep01_study_v1.wav',
    coverAssetPath: DEMO_COVER_ASSET,
    chords: [
      [261.63, 329.63, 392.0, 493.88],
      [220.0, 261.63, 329.63, 392.0],
      [174.61, 220.0, 261.63, 329.63],
      [196.0, 246.94, 293.66, 392.0]
    ],
    melody: [523.25, 587.33, 659.25, 587.33, 523.25, 440.0, 392.0, 440.0]
  },
  {
    id: 'demo_ep_02',
    title: 'EP.02 深夜漫谈：与听书伴音无缝混音',
    artist: '轻页电台',
    album: '轻页夜读电台（离线演示）',
    description: '演示播客主音频与「听书/朗读背景音」插件的 SHARE_MODE 共存混音能力：打开背景音插件播放细雨或壁炉声，再启动本集播客，两者将自动叠加不抢音频焦点；开启伴音「跟随主播放」后，暂停播客时背景音也会同步暂停。',
    durationMs: 24000,
    pubDate: '离线体验',
    dataPath: 'data/demo/ep02_night_v1.wav',
    coverAssetPath: DEMO_COVER_ASSET,
    chords: [
      [293.66, 349.23, 440.0, 523.25],
      [246.94, 293.66, 392.0, 493.88],
      [261.63, 329.63, 392.0, 493.88],
      [220.0, 261.63, 329.63, 440.0]
    ],
    melody: [587.33, 659.25, 783.99, 659.25, 587.33, 523.25, 493.88, 440.0]
  },
  {
    id: 'demo_ep_03',
    title: 'EP.03 RSS 订阅指南：接入你的专属节目单',
    artist: '轻页电台',
    album: '轻页夜读电台（离线演示）',
    description: '点击上方「+ 订阅 RSS」，粘贴任意合规的 RSS 2.0 播客订阅地址即可拉取节目单与 Shownotes。若你正在二次开发面向固定播客平台的插件，建议将 manifest.json 中的 domains 收窄为具体域名，免触发在线内容扩展须知。',
    durationMs: 24000,
    pubDate: '离线体验',
    dataPath: 'data/demo/ep03_guide_v1.wav',
    coverAssetPath: DEMO_COVER_ASSET,
    chords: [
      [196.0, 246.94, 293.66, 392.0],
      [220.0, 261.63, 329.63, 440.0],
      [174.61, 220.0, 261.63, 349.23],
      [261.63, 329.63, 392.0, 523.25]
    ],
    melody: [392.0, 440.0, 523.25, 587.33, 659.25, 587.33, 523.25, 392.0]
  }
];

export function buildDemoFeed() {
  return {
    id: DEMO_FEED_ID,
    url: '',
    title: '轻页夜读电台（离线演示）',
    author: '轻页电台',
    description: '内置 3 期离线体验音频，无需联网即可完整体验播客队列、倍速、快进快退、断点续播与锁屏播控。',
    coverAssetPath: DEMO_COVER_ASSET,
    coverUrl: '',
    isDemo: true,
    updatedAt: 0,
    episodes: DEMO_EPISODES.map(function (ep) {
      return {
        id: ep.id,
        title: ep.title,
        artist: ep.artist,
        album: ep.album,
        description: ep.description,
        durationMs: ep.durationMs,
        pubDate: ep.pubDate,
        dataPath: ep.dataPath,
        coverAssetPath: ep.coverAssetPath
      };
    })
  };
}

export function synthesizeDemoWav(episodeSpec) {
  const durationSec = Math.max(8, Math.round((episodeSpec.durationMs || 24000) / 1000));
  const totalSamples = SAMPLE_RATE * durationSec;
  const dataBytes = totalSamples * 2;
  const buf = new ArrayBuffer(44 + dataBytes);
  const view = new DataView(buf);

  function writeAscii(offset, text) {
    for (let i = 0; i < text.length; i++) {
      view.setUint8(offset + i, text.charCodeAt(i));
    }
  }

  writeAscii(0, 'RIFF');
  view.setUint32(4, 36 + dataBytes, true);
  writeAscii(8, 'WAVE');
  writeAscii(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, SAMPLE_RATE, true);
  view.setUint32(28, SAMPLE_RATE * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeAscii(36, 'data');
  view.setUint32(40, dataBytes, true);

  const chords = episodeSpec.chords || DEMO_EPISODES[0].chords;
  const melody = episodeSpec.melody || DEMO_EPISODES[0].melody;
  const chordSec = 3.0;
  const noteSec = 1.5;

  let pos = 44;
  for (let i = 0; i < totalSamples; i++) {
    const t = i / SAMPLE_RATE;
    const chordIdx = Math.floor(t / chordSec) % chords.length;
    const chordLocal = t - Math.floor(t / chordSec) * chordSec;
    const chordEnv = Math.min(1, chordLocal / 0.18) * Math.exp(-chordLocal * 0.45);
    const notes = chords[chordIdx];

    let pad = 0;
    for (let k = 0; k < notes.length; k++) {
      pad += fastSin(notes[k] * t) * 0.13 + fastSin(notes[k] * 2 * t) * 0.03;
    }

    const melIdx = Math.floor(t / noteSec) % melody.length;
    const melLocal = t - Math.floor(t / noteSec) * noteSec;
    const melEnv = Math.min(1, melLocal / 0.03) * Math.exp(-melLocal * 2.4);
    const bell = (fastSin(melody[melIdx] * t) + fastSin(melody[melIdx] * 2 * t) * 0.25) * melEnv * 0.18;

    let globalFade = 1;
    if (t < 0.25) globalFade = t / 0.25;
    else if (t > durationSec - 0.5) globalFade = Math.max(0, (durationSec - t) / 0.5);

    const sample = (pad * chordEnv + bell) * globalFade;
    const clamped = Math.max(-0.95, Math.min(0.95, sample));
    view.setInt16(pos, Math.round(clamped * 32767), true);
    pos += 2;
  }

  return new Uint8Array(buf);
}

export function ensureDemoEpisodeFile(episodeId) {
  const spec = DEMO_EPISODES.find(function (ep) { return ep.id === episodeId; });
  if (!spec) return;
  const st = qingye.fs.stat(spec.dataPath);
  if (st && st.exists && st.size > 44) return;
  const wavBytes = synthesizeDemoWav(spec);
  qingye.fs.writeBytes(spec.dataPath, wavBytes);
}
