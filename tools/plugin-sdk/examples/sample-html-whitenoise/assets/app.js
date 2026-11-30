(function () {
  const TRACKS = [
    { id: 'rain', title: '夜雨', desc: '柔和雨滴声', path: 'data/sounds/rain_v1.wav', defaultVol: 0.55 },
    { id: 'wind', title: '松风', desc: '山林微风', path: 'data/sounds/wind_v1.wav', defaultVol: 0.45 },
    { id: 'fire', title: '壁炉', desc: '温暖柴火', path: 'data/sounds/fire_v1.wav', defaultVol: 0.50 },
    { id: 'white', title: '白噪', desc: '平稳专注', path: 'data/sounds/white_v1.wav', defaultVol: 0.35 }
  ];

  const SAMPLE_RATE = 22050;
  const DURATION_SEC = 4;
  const localVolumes = {};
  const busyTracks = {};
  let currentState = null;

  TRACKS.forEach(function (t) { localVolumes[t.id] = t.defaultVol; });

  const statusText = document.getElementById('statusText');
  const btnToggle = document.getElementById('btnToggle');
  const btnStopAll = document.getElementById('btnStopAll');
  const masterVolume = document.getElementById('masterVolume');
  const masterVal = document.getElementById('masterVal');
  const chkFollow = document.getElementById('chkFollow');
  const timerChips = document.getElementById('timerChips');
  const timerRemain = document.getElementById('timerRemain');
  const trackGrid = document.getElementById('trackGrid');

  function synthesizeLoopWav(kind) {
    const totalSamples = SAMPLE_RATE * DURATION_SEC;
    const raw = new Float32Array(totalSamples);
    let seed = kind === 'rain' ? 1337 : (kind === 'wind' ? 4242 : (kind === 'fire' ? 7777 : 9001));
    function nextRand() {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return (seed / 0xffffffff) * 2 - 1;
    }

    let b0 = 0, b1 = 0, b2 = 0, lp = 0;
    for (let i = 0; i < totalSamples; i++) {
      const w = nextRand();
      const t = i / SAMPLE_RATE;
      if (kind === 'rain') {
        b0 = 0.997 * b0 + w * 0.029;
        b1 = 0.985 * b1 + w * 0.032;
        b2 = 0.950 * b2 + w * 0.048;
        const drop = nextRand() > 0.9992 ? nextRand() * 0.25 : 0;
        raw[i] = (b0 + b1 + b2 + w * 0.06 + drop) * 0.65;
      } else if (kind === 'wind') {
        lp = lp * 0.985 + w * 0.08;
        const swell = 0.55 + 0.45 * Math.sin((2 * Math.PI * t) / DURATION_SEC);
        raw[i] = lp * swell * 1.4;
      } else if (kind === 'fire') {
        lp = lp * 0.97 + w * 0.09;
        const crackle = nextRand() > 0.9985 ? nextRand() * 0.5 : 0;
        raw[i] = lp * 0.9 + crackle * 0.5;
      } else {
        lp = lp * 0.72 + w * 0.28;
        raw[i] = lp * 0.45;
      }
    }

    // 首尾 0.25 秒交叉淡化，确保无缝循环无爆音。
    const fadeSamples = Math.floor(SAMPLE_RATE * 0.25);
    const out = new Float32Array(totalSamples - fadeSamples);
    const loopLen = out.length;
    for (let i = 0; i < loopLen; i++) {
      if (i < fadeSamples) {
        const k = i / fadeSamples;
        out[i] = raw[i] * k + raw[loopLen + i] * (1 - k);
      } else {
        out[i] = raw[i];
      }
    }

    const dataBytes = loopLen * 2;
    const buf = new ArrayBuffer(44 + dataBytes);
    const view = new DataView(buf);
    function writeStr(offset, s) {
      for (let i = 0; i < s.length; i++) view.setUint8(offset + i, s.charCodeAt(i));
    }
    writeStr(0, 'RIFF');
    view.setUint32(4, 36 + dataBytes, true);
    writeStr(8, 'WAVE');
    writeStr(12, 'fmt ');
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true);
    view.setUint16(22, 1, true);
    view.setUint32(24, SAMPLE_RATE, true);
    view.setUint32(28, SAMPLE_RATE * 2, true);
    view.setUint16(32, 2, true);
    view.setUint16(34, 16, true);
    writeStr(36, 'data');
    view.setUint32(40, dataBytes, true);

    let pos = 44;
    for (let i = 0; i < loopLen; i++) {
      const clamped = Math.max(-0.98, Math.min(0.98, out[i]));
      view.setInt16(pos, Math.round(clamped * 32767), true);
      pos += 2;
    }
    return new Uint8Array(buf);
  }

  async function ensureSoundFile(track) {
    const st = await window.qingye.fs.stat(track.path);
    if (st && st.exists && st.size > 44) return;
    const wav = synthesizeLoopWav(track.id);
    await window.qingye.fs.writeBytes(track.path, wav);
  }

  function formatRemain(sec) {
    if (!sec || sec <= 0) return '';
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return String(m).padStart(2, '0') + ':' + String(s).padStart(2, '0');
  }

  function buildTrackCards() {
    trackGrid.innerHTML = '';
    TRACKS.forEach(function (track) {
      const card = document.createElement('div');
      card.className = 'track';
      card.id = 'card_' + track.id;
      card.innerHTML =
        '<div class="track-head">' +
          '<div>' +
            '<div class="track-name">' + track.title + '</div>' +
            '<div class="track-desc">' + track.desc + '</div>' +
          '</div>' +
          '<button class="track-btn" id="btn_' + track.id + '">开启</button>' +
        '</div>' +
        '<div class="slider-row">' +
          '<input type="range" min="0" max="100" value="' + Math.round(track.defaultVol * 100) + '" id="vol_' + track.id + '" />' +
          '<span class="val" id="val_' + track.id + '">' + Math.round(track.defaultVol * 100) + '%</span>' +
        '</div>';
      trackGrid.appendChild(card);

      const btn = card.querySelector('#btn_' + track.id);
      const vol = card.querySelector('#vol_' + track.id);
      const val = card.querySelector('#val_' + track.id);

      btn.onclick = async function () {
        if (busyTracks[track.id]) return;
        const activeTrack = findActiveTrack(track.id);
        busyTracks[track.id] = true;
        btn.textContent = activeTrack ? '停止中' : '准备中';
        try {
          let next;
          if (activeTrack) {
            next = await window.qingye.audio.ambient.stop(track.id);
          } else {
            await ensureSoundFile(track);
            next = await window.qingye.audio.ambient.play({
              id: track.id,
              title: track.title,
              dataPath: track.path,
              volume: localVolumes[track.id],
              loop: true
            });
          }
          renderState(next);
        } catch (err) {
          window.qingye.ui.toast(err && err.message ? err.message : '伴音操作失败');
          renderState(currentState);
        } finally {
          busyTracks[track.id] = false;
        }
      };

      vol.oninput = function () {
        const pct = Number(vol.value);
        val.textContent = pct + '%';
        localVolumes[track.id] = pct / 100;
        if (findActiveTrack(track.id)) {
          window.qingye.audio.ambient.setVolume(track.id, localVolumes[track.id]).catch(function () {});
        }
      };
    });
  }

  function findActiveTrack(id) {
    if (!currentState || !currentState.isOwner || !Array.isArray(currentState.tracks)) return null;
    for (let i = 0; i < currentState.tracks.length; i++) {
      if (currentState.tracks[i].id === id) return currentState.tracks[i];
    }
    return null;
  }

  function renderState(state) {
    currentState = state || null;
    const owned = Boolean(state && state.active && state.isOwner);
    const tracks = owned && Array.isArray(state.tracks) ? state.tracks : [];
    const paused = Boolean(state && state.paused);

    if (owned && tracks.length > 0) {
      const names = tracks.map(function (t) { return t.title; }).join(' · ');
      statusText.textContent = paused ? ('已暂停 · ' + names) : ('后台伴听中 · ' + names);
    } else {
      statusText.textContent = '未开启 · 关闭面板后仍可在后台配合听书';
    }

    btnToggle.disabled = !owned;
    btnToggle.textContent = paused ? '恢复' : '暂停';
    btnStopAll.disabled = !owned;

    if (state && typeof state.masterVolume === 'number') {
      const mPct = Math.round(state.masterVolume * 100);
      masterVolume.value = String(mPct);
      masterVal.textContent = mPct + '%';
    }
    if (state) {
      chkFollow.checked = Boolean(state.followPrimary);
      const activeMin = Number(state.timerMinutes || 0);
      timerChips.querySelectorAll('button[data-min]').forEach(function (chip) {
        const m = Number(chip.getAttribute('data-min'));
        chip.classList.toggle('active', m === activeMin);
      });
      timerRemain.textContent = formatRemain(Number(state.timerRemainingSeconds || 0));
    }

    TRACKS.forEach(function (track) {
      const card = document.getElementById('card_' + track.id);
      const btn = document.getElementById('btn_' + track.id);
      const vol = document.getElementById('vol_' + track.id);
      const val = document.getElementById('val_' + track.id);
      const active = findActiveTrack(track.id);
      card.classList.toggle('active', Boolean(active));
      if (!busyTracks[track.id]) {
        btn.textContent = active ? '关闭' : '开启';
      }
      if (active) {
        const pct = Math.round(active.volume * 100);
        localVolumes[track.id] = active.volume;
        vol.value = String(pct);
        val.textContent = pct + '%';
      }
    });
  }

  btnToggle.onclick = async function () {
    if (!currentState || !currentState.isOwner) return;
    const next = currentState.paused
      ? await window.qingye.audio.ambient.resume()
      : await window.qingye.audio.ambient.pause();
    renderState(next);
  };

  btnStopAll.onclick = async function () {
    const next = await window.qingye.audio.ambient.stop();
    renderState(next);
  };

  masterVolume.oninput = function () {
    const pct = Number(masterVolume.value);
    masterVal.textContent = pct + '%';
    window.qingye.audio.ambient.setMasterVolume(pct / 100).catch(function () {});
  };

  chkFollow.onchange = async function () {
    const next = await window.qingye.audio.ambient.setFollowPrimary(chkFollow.checked);
    renderState(next);
  };

  timerChips.querySelectorAll('button[data-min]').forEach(function (chip) {
    chip.onclick = async function () {
      const min = Number(chip.getAttribute('data-min'));
      const next = await window.qingye.audio.ambient.setTimer(min);
      renderState(next);
    };
  });

  async function init() {
    buildTrackCards();
    window.qingye.audio.ambient.onStateChange(function (st) {
      renderState(st);
    });
    try {
      const state = await window.qingye.audio.ambient.getState();
      renderState(state);
    } catch (err) {
      statusText.textContent = '当前宿主版本暂不支持后台伴音';
    }
  }

  init();
})();
