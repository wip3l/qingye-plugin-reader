(function () {
  let layers = [];
  let scenes = [];
  let activeSceneId = '';
  let currentBook = null;
  let boundSceneId = '';
  let settings = { defaultFollowPrimary: true, voiceSafeMasterVolume: 0.42 };
  let ambientState = null;
  const localVolumes = {};
  let busy = false;

  const statusText = document.getElementById('statusText');
  const btnToggle = document.getElementById('btnToggle');
  const btnStopAll = document.getElementById('btnStopAll');
  const masterVolume = document.getElementById('masterVolume');
  const masterVal = document.getElementById('masterVal');
  const voiceTip = document.getElementById('voiceTip');
  const chkFollow = document.getElementById('chkFollow');
  const timerChips = document.getElementById('timerChips');
  const timerRemain = document.getElementById('timerRemain');
  const bookCard = document.getElementById('bookCard');
  const bookTitle = document.getElementById('bookTitle');
  const bookBindStatus = document.getElementById('bookBindStatus');
  const btnBindBook = document.getElementById('btnBindBook');
  const btnUnbindBook = document.getElementById('btnUnbindBook');
  const btnToggleSave = document.getElementById('btnToggleSave');
  const saveSceneBox = document.getElementById('saveSceneBox');
  const sceneNameInput = document.getElementById('sceneNameInput');
  const btnSaveScene = document.getElementById('btnSaveScene');
  const btnCancelSave = document.getElementById('btnCancelSave');
  const sceneList = document.getElementById('sceneList');
  const trackQuota = document.getElementById('trackQuota');
  const layerGrid = document.getElementById('layerGrid');

  function formatRemain(sec) {
    if (!sec || sec <= 0) return '';
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return String(m).padStart(2, '0') + ':' + String(s).padStart(2, '0');
  }

  function findActiveTrack(id) {
    if (!ambientState || !ambientState.isOwner || !Array.isArray(ambientState.tracks)) return null;
    for (let i = 0; i < ambientState.tracks.length; i++) {
      if (ambientState.tracks[i].id === id) return ambientState.tracks[i];
    }
    return null;
  }

  function findScene(id) {
    for (let i = 0; i < scenes.length; i++) {
      if (scenes[i].id === id) return scenes[i];
    }
    return null;
  }

  function updateVoiceTip(pct) {
    if (pct > 65) {
      voiceTip.textContent = '当前伴音偏大，听书或朗读时建议调低至 30%–50% 以保证人声清晰';
    } else {
      voiceTip.textContent = '推荐保持 30%–50%，让朗读人声与有声书对白更清晰';
    }
  }

  function renderHeader() {
    const owned = Boolean(ambientState && ambientState.active && ambientState.isOwner);
    const tracks = owned && Array.isArray(ambientState.tracks) ? ambientState.tracks : [];
    const paused = Boolean(ambientState && ambientState.paused);

    if (owned && tracks.length > 0) {
      const names = tracks.map(function (t) { return t.title; }).join(' · ');
      const scene = activeSceneId ? findScene(activeSceneId) : null;
      const prefix = scene ? ('「' + scene.name + '」') : '';
      statusText.textContent = paused
        ? ('伴音已暂停 · ' + prefix + names)
        : ('伴听运行中 · ' + prefix + names);
    } else {
      statusText.textContent = '未开启 · 可与听书、TTS 朗读、播客叠加混音';
    }

    btnToggle.disabled = !owned;
    btnToggle.textContent = paused ? '恢复' : '暂停';
    btnStopAll.disabled = !owned;

    const masterPct = owned && typeof ambientState.masterVolume === 'number'
      ? Math.round(ambientState.masterVolume * 100)
      : Math.round((settings.voiceSafeMasterVolume || 0.42) * 100);
    masterVolume.value = String(masterPct);
    masterVal.textContent = masterPct + '%';
    updateVoiceTip(masterPct);

    chkFollow.checked = ambientState && ambientState.isOwner
      ? Boolean(ambientState.followPrimary)
      : Boolean(settings.defaultFollowPrimary);

    const activeMin = owned ? Number(ambientState.timerMinutes || 0) : 0;
    timerChips.querySelectorAll('button[data-min]').forEach(function (chip) {
      const m = Number(chip.getAttribute('data-min'));
      chip.classList.toggle('active', m === activeMin);
    });
    timerRemain.textContent = owned ? formatRemain(ambientState.timerRemainingSeconds) : '';

    trackQuota.textContent = '已开启 ' + tracks.length + ' / 4 条音轨（支持任意组合）';
  }

  function renderBookCard() {
    if (!currentBook || !currentBook.bookUrl) {
      bookCard.classList.add('hidden');
      return;
    }
    bookCard.classList.remove('hidden');
    bookTitle.textContent = currentBook.bookName || '当前书籍';
    const bound = boundSceneId ? findScene(boundSceneId) : null;
    if (bound) {
      bookBindStatus.textContent = '已绑定场景：「' + bound.name + '」（打开本书时自动开启）';
      btnUnbindBook.classList.remove('hidden');
    } else {
      bookBindStatus.textContent = '未绑定专属场景 · 先选好下方场景再点绑定';
      btnUnbindBook.classList.add('hidden');
    }
    btnBindBook.disabled = !activeSceneId;
  }

  function renderScenes() {
    sceneList.innerHTML = '';
    const owned = Boolean(ambientState && ambientState.active && ambientState.isOwner);
    scenes.forEach(function (sc) {
      const card = document.createElement('div');
      card.className = 'scene-card' + (owned && activeSceneId === sc.id ? ' active' : '');

      const top = document.createElement('div');
      top.className = 'scene-top';

      const nameEl = document.createElement('div');
      nameEl.className = 'scene-name';
      nameEl.textContent = sc.name;
      top.appendChild(nameEl);

      if (sc.isCustom) {
        const delBtn = document.createElement('button');
        delBtn.className = 'scene-del';
        delBtn.textContent = '删除';
        delBtn.onclick = async function (ev) {
          ev.stopPropagation();
          try {
            const res = await window.qingye.callPlugin('deleteCustomScene', { sceneId: sc.id });
            if (res && Array.isArray(res.scenes)) scenes = res.scenes;
            if (activeSceneId === sc.id) activeSceneId = '';
            if (boundSceneId === sc.id) boundSceneId = '';
            renderAll();
          } catch (e) {
            window.qingye.ui.toast(e && e.message ? e.message : '删除失败');
          }
        };
        top.appendChild(delBtn);
      }

      const subEl = document.createElement('div');
      subEl.className = 'scene-sub';
      subEl.textContent = sc.subtitle || '';

      card.appendChild(top);
      card.appendChild(subEl);

      card.onclick = async function () {
        if (busy) return;
        busy = true;
        try {
          const res = await window.qingye.callPlugin('applyScene', {
            sceneId: sc.id,
            followPrimary: chkFollow.checked
          });
          activeSceneId = sc.id;
          if (res && res.ambientState) ambientState = res.ambientState;
          renderAll();
        } catch (err) {
          window.qingye.ui.toast(err && err.message ? err.message : '切换场景失败');
        } finally {
          busy = false;
        }
      };

      sceneList.appendChild(card);
    });
  }

  function renderLayers() {
    layerGrid.innerHTML = '';
    layers.forEach(function (layer) {
      const active = findActiveTrack(layer.id);
      if (active) {
        localVolumes[layer.id] = active.volume;
      } else if (localVolumes[layer.id] === undefined) {
        localVolumes[layer.id] = layer.defaultVolume;
      }
      const volPct = Math.round((localVolumes[layer.id] || layer.defaultVolume) * 100);

      const card = document.createElement('div');
      card.className = 'track' + (active ? ' active' : '');

      const head = document.createElement('div');
      head.className = 'track-head';
      const info = document.createElement('div');
      const nameEl = document.createElement('div');
      nameEl.className = 'track-name';
      nameEl.textContent = layer.title;
      const descEl = document.createElement('div');
      descEl.className = 'track-desc';
      descEl.textContent = layer.desc;
      info.appendChild(nameEl);
      info.appendChild(descEl);

      const btn = document.createElement('button');
      btn.className = 'track-btn';
      btn.textContent = active ? '关闭' : '开启';
      btn.onclick = async function () {
        if (busy) return;
        busy = true;
        btn.textContent = active ? '停止中' : '准备中';
        try {
          const res = await window.qingye.callPlugin('toggleLayer', {
            layerId: layer.id,
            volume: localVolumes[layer.id]
          });
          activeSceneId = '';
          if (res && res.ambientState) ambientState = res.ambientState;
          renderAll();
        } catch (err) {
          window.qingye.ui.toast(err && err.message ? err.message : '音轨操作失败');
          renderLayers();
        } finally {
          busy = false;
        }
      };

      head.appendChild(info);
      head.appendChild(btn);
      card.appendChild(head);

      const sliderRow = document.createElement('div');
      sliderRow.className = 'slider-row';
      const range = document.createElement('input');
      range.type = 'range';
      range.min = '0';
      range.max = '100';
      range.value = String(volPct);
      const valEl = document.createElement('span');
      valEl.className = 'val';
      valEl.textContent = volPct + '%';

      range.oninput = function () {
        const p = Number(range.value);
        valEl.textContent = p + '%';
        localVolumes[layer.id] = p / 100;
        if (findActiveTrack(layer.id)) {
          window.qingye.audio.ambient.setVolume(layer.id, localVolumes[layer.id]).catch(function () {});
        }
      };

      sliderRow.appendChild(range);
      sliderRow.appendChild(valEl);
      card.appendChild(sliderRow);
      layerGrid.appendChild(card);
    });
  }

  function renderAll() {
    renderHeader();
    renderBookCard();
    renderScenes();
    renderLayers();
  }

  btnToggle.onclick = async function () {
    if (!ambientState || !ambientState.isOwner) return;
    try {
      ambientState = ambientState.paused
        ? await window.qingye.audio.ambient.resume()
        : await window.qingye.audio.ambient.pause();
      renderAll();
    } catch (_) {}
  };

  btnStopAll.onclick = async function () {
    try {
      ambientState = await window.qingye.audio.ambient.stop();
      renderAll();
    } catch (_) {}
  };

  masterVolume.oninput = function () {
    const pct = Number(masterVolume.value);
    masterVal.textContent = pct + '%';
    settings.voiceSafeMasterVolume = pct / 100;
    updateVoiceTip(pct);
    window.qingye.audio.ambient.setMasterVolume(pct / 100).catch(function () {});
  };

  chkFollow.onchange = async function () {
    settings.defaultFollowPrimary = chkFollow.checked;
    try {
      ambientState = await window.qingye.audio.ambient.setFollowPrimary(chkFollow.checked);
      renderHeader();
    } catch (_) {}
  };

  timerChips.querySelectorAll('button[data-min]').forEach(function (chip) {
    chip.onclick = async function () {
      const min = Number(chip.getAttribute('data-min'));
      try {
        ambientState = await window.qingye.audio.ambient.setTimer(min);
        renderHeader();
      } catch (_) {}
    };
  });

  btnToggleSave.onclick = function () {
    saveSceneBox.classList.toggle('hidden');
    if (!saveSceneBox.classList.contains('hidden')) sceneNameInput.focus();
  };

  btnCancelSave.onclick = function () {
    saveSceneBox.classList.add('hidden');
  };

  btnSaveScene.onclick = async function () {
    const name = String(sceneNameInput.value || '').trim();
    if (!name) {
      window.qingye.ui.toast('请输入自定义场景名称');
      return;
    }
    try {
      const res = await window.qingye.callPlugin('saveCustomScene', { name: name });
      if (res && Array.isArray(res.scenes)) scenes = res.scenes;
      if (res && res.activeSceneId) activeSceneId = res.activeSceneId;
      sceneNameInput.value = '';
      saveSceneBox.classList.add('hidden');
      renderAll();
      window.qingye.ui.toast('已保存场景「' + name + '」');
    } catch (err) {
      window.qingye.ui.toast(err && err.message ? err.message : '保存失败');
    }
  };

  btnBindBook.onclick = async function () {
    if (!currentBook || !activeSceneId) return;
    try {
      const res = await window.qingye.callPlugin('bindSceneToBook', {
        bookUrl: currentBook.bookUrl,
        bookName: currentBook.bookName,
        sceneId: activeSceneId
      });
      boundSceneId = res && res.boundSceneId ? res.boundSceneId : '';
      renderBookCard();
      window.qingye.ui.toast('已为《' + currentBook.bookName + '》绑定背景音');
    } catch (err) {
      window.qingye.ui.toast(err && err.message ? err.message : '绑定失败');
    }
  };

  btnUnbindBook.onclick = async function () {
    if (!currentBook) return;
    try {
      await window.qingye.callPlugin('bindSceneToBook', {
        bookUrl: currentBook.bookUrl,
        bookName: currentBook.bookName,
        sceneId: ''
      });
      boundSceneId = '';
      renderBookCard();
      window.qingye.ui.toast('已取消本书背景音绑定');
    } catch (err) {
      window.qingye.ui.toast(err && err.message ? err.message : '取消失败');
    }
  };

  function applyBootstrap(data) {
    if (!data || typeof data !== 'object') return;
    if (Array.isArray(data.layers)) layers = data.layers;
    if (Array.isArray(data.scenes)) scenes = data.scenes;
    if (typeof data.activeSceneId === 'string') activeSceneId = data.activeSceneId;
    if (data.book) currentBook = data.book;
    if (typeof data.boundSceneId === 'string') boundSceneId = data.boundSceneId;
    if (data.settings && typeof data.settings === 'object') settings = Object.assign(settings, data.settings);
    if (data.ambientState) ambientState = data.ambientState;
  }

  async function init() {
    applyBootstrap(window.qingye.initData);
    if (layers.length === 0) {
      try {
        const fresh = await window.qingye.callPlugin('getInitialState', {});
        applyBootstrap(fresh);
      } catch (err) {
        statusText.textContent = err && err.message ? err.message : '初始化失败';
      }
    }

    window.qingye.audio.ambient.onStateChange(function (st) {
      ambientState = st;
      renderAll();
    });

    try {
      ambientState = await window.qingye.audio.ambient.getState();
    } catch (_) {}

    renderAll();
  }

  init();
})();
