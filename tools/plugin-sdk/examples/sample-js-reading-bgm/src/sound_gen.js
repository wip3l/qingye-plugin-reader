/**
 * 纯离线无缝循环背景音 WAV 合成器（针对听书/朗读人声频段做柔和衰减处理）
 */

import { findLayerById } from './presets.js';

const SAMPLE_RATE = 16000;
const DURATION_SEC = 4;
const TABLE_SIZE = 1024;
const SIN_TABLE = new Float32Array(TABLE_SIZE);
for (let i = 0; i < TABLE_SIZE; i++) {
  SIN_TABLE[i] = Math.sin((2 * Math.PI * i) / TABLE_SIZE);
}

function fastSin(phase) {
  const norm = phase - Math.floor(phase);
  return SIN_TABLE[Math.floor(norm * TABLE_SIZE) & (TABLE_SIZE - 1)];
}

export function synthesizeAmbientWav(layerId) {
  const totalSamples = SAMPLE_RATE * DURATION_SEC;
  const raw = new Float32Array(totalSamples);
  let seed = 1337;
  for (let i = 0; i < layerId.length; i++) {
    seed = ((seed * 131) + layerId.charCodeAt(i)) >>> 0;
  }
  function nextRand() {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return (seed / 0xffffffff) * 2 - 1;
  }

  let b0 = 0, b1 = 0, b2 = 0, lp = 0, lp2 = 0;
  for (let i = 0; i < totalSamples; i++) {
    const w = nextRand();
    const t = i / SAMPLE_RATE;

    if (layerId === 'rain') {
      b0 = 0.996 * b0 + w * 0.030;
      b1 = 0.980 * b1 + w * 0.035;
      b2 = 0.930 * b2 + w * 0.042;
      const drop = nextRand() > 0.9991 ? nextRand() * 0.22 : 0;
      raw[i] = (b0 + b1 + b2 + w * 0.045 + drop) * 0.62;
    } else if (layerId === 'wind') {
      lp = lp * 0.986 + w * 0.075;
      lp2 = lp2 * 0.96 + lp * 0.04;
      const swell = 0.52 + 0.48 * fastSin(t / DURATION_SEC);
      raw[i] = (lp * 0.65 + lp2 * 1.1) * swell * 1.35;
    } else if (layerId === 'fire') {
      lp = lp * 0.975 + w * 0.085;
      const crackle = nextRand() > 0.9986 ? nextRand() * 0.42 : 0;
      raw[i] = lp * 0.88 + crackle * 0.45;
    } else if (layerId === 'stream') {
      lp = lp * 0.92 + w * 0.14;
      lp2 = lp2 * 0.985 + lp * 0.05;
      const ripple = 0.65 + 0.35 * fastSin(t * 0.75);
      raw[i] = (lp * 0.45 + lp2 * 0.9) * ripple * 0.78;
    } else if (layerId === 'chime') {
      // 低频颂钵双谐波余韵 + 极轻风底，适合古风/历史听书
      const env = 0.55 + 0.45 * fastSin(t * 0.5);
      const tone =
        fastSin(174.61 * t) * 0.24 +
        fastSin(261.63 * t) * 0.12 +
        fastSin(349.23 * t) * 0.06;
      lp = lp * 0.988 + w * 0.04;
      raw[i] = tone * env + lp * 0.35;
    } else {
      // 柔和布朗/暖噪声：压低中高频，突出听书人声清晰度
      lp = lp * 0.985 + w * 0.055;
      lp2 = lp2 * 0.94 + lp * 0.06;
      raw[i] = lp2 * 1.6;
    }
  }

  // 首尾 0.3 秒交叉淡化，确保无缝循环无接缝爆音
  const fadeSamples = Math.floor(SAMPLE_RATE * 0.3);
  const loopLen = totalSamples - fadeSamples;
  const dataBytes = loopLen * 2;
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

  let pos = 44;
  for (let i = 0; i < loopLen; i++) {
    let s = raw[i];
    if (i < fadeSamples) {
      const k = i / fadeSamples;
      s = raw[i] * k + raw[loopLen + i] * (1 - k);
    }
    const clamped = Math.max(-0.95, Math.min(0.95, s));
    view.setInt16(pos, Math.round(clamped * 32767), true);
    pos += 2;
  }

  return new Uint8Array(buf);
}

export function ensureLayerFile(layerId) {
  const layer = findLayerById(layerId);
  if (!layer) {
    throw new Error('未知的背景音轨: ' + layerId);
  }
  const st = qingye.fs.stat(layer.path);
  if (st && st.exists && st.size > 44) {
    return layer;
  }
  const wavBytes = synthesizeAmbientWav(layer.id);
  qingye.fs.writeBytes(layer.path, wavBytes);
  return layer;
}
