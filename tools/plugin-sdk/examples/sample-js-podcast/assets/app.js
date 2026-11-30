(function () {
  let feeds = [];
  let activeFeedId = '';
  let progressMap = {};
  let settings = { defaultSpeed: 1, skipSeconds: 15, autoResumeProgress: true };
  let playerState = null;
  let draggingSeek = false;
  let shownotesOpen = false;
  let lastSavedKey = '';
  let lastSavedAt = 0;

  const nowCover = document.getElementById('nowCover');
  const stateBadge = document.getElementById('stateBadge');
  const queuePos = document.getElementById('queuePos');
  const nowTitle = document.getElementById('nowTitle');
  const nowSub = document.getElementById('nowSub');
  const seekRange = document.getElementById('seekRange');
  const timePos = document.getElementById('timePos');
  const timeDur = document.getElementById('timeDur');
  const btnPrev = document.getElementById('btnPrev');
  const btnBack = document.getElementById('btnBack');
  const btnPlayToggle = document.getElementById('btnPlayToggle');
  const btnFwd = document.getElementById('btnFwd');
  const btnNext = document.getElementById('btnNext');
  const speedChips = document.getElementById('speedChips');
  const timerChips = document.getElementById('timerChips');
  const timerRemain = document.getElementById('timerRemain');
  const btnShownotes = document.getElementById('btnShownotes');
  const btnStop = document.getElementById('btnStop');
  const shownotesBox = document.getElementById('shownotesBox');
  const btnToggleAdd = document.getElementById('btnToggleAdd');
  const addFeedBox = document.getElementById('addFeedBox');
  const rssInput = document.getElementById('rssInput');
  const btnSubscribe = document.getElementById('btnSubscribe');
  const btnCancelAdd = document.getElementById('btnCancelAdd');
  const feedTabs = document.getElementById('feedTabs');
  const feedName = document.getElementById('feedName');
  const feedDesc = document.getElementById('feedDesc');
  const btnRefreshFeed = document.getElementById('btnRefreshFeed');
  const btnRemoveFeed = document.getElementById('btnRemoveFeed');
  const episodeList = document.getElementById('episodeList');

  function formatMs(ms) {
    const totalSec = Math.max(0, Math.floor(Number(ms || 0) / 1000));
    const h = Math.floor(totalSec / 3600);
    const m = Math.floor((totalSec % 3600) / 60);
    const s = totalSec % 60;
    if (h > 0) {
      return h + ':' + String(m).padStart(2, '0') + ':' + String(s).padStart(2, '0');
    }
    return String(m).padStart(2, '0') + ':' + String(s).padStart(2, '0');
  }

  function formatRemain(sec) {
    if (!sec || sec <= 0) return '';
    return formatMs(sec * 1000);
  }

  function getActiveFeed() {
    for (let i = 0; i < feeds.length; i++) {
      if (feeds[i].id === activeFeedId) return feeds[i];
    }
    return feeds[0] || null;
  }

  function findEpisodeById(epId) {
    if (!epId) return null;
    for (let i = 0; i < feeds.length; i++) {
      const eps = feeds[i].episodes || [];
      for (let j = 0; j < eps.length; j++) {
        if (eps[j].id === epId) {
          return { episode: eps[j], feed: feeds[i] };
        }
      }
    }
    return null;
  }

  function resolveCoverSrc(ep, feed) {
    if (ep && ep.coverAssetPath) return ep.coverAssetPath.replace(/^assets\//, '');
    if (ep && ep.coverUrl) {
      const proxied = window.qingye.ui.proxyImageUrl(ep.coverUrl);
      if (proxied) return proxied;
    }
    if (feed && feed.coverAssetPath) return feed.coverAssetPath.replace(/^assets\//, '');
    if (feed && feed.coverUrl) {
      const proxiedFeed = window.qingye.ui.proxyImageUrl(feed.coverUrl);
      if (proxiedFeed) return proxiedFeed;
    }
    return 'cover_demo.png';
  }

  function stateLabel(st) {
    if (!st || !st.active || !st.isOwner) return '空闲';
    if (st.state === 'playing') return '播放中';
    if (st.state === 'loading') return '缓冲中';
    if (st.state === 'paused') return '已暂停';
    if (st.state === 'completed') return '已播完';
    if (st.state === 'error') return '播放出错';
    return '就绪';
  }

  function maybePersistProgress(st, force) {
    if (!settings.autoResumeProgress) return;
    if (!st || !st.active || !st.isOwner || !st.currentTrack) return;
    const epId = st.currentTrack.id;
    const pos = Math.floor(Number(st.positionMs || 0));
    const dur = Math.floor(Number(st.durationMs || 0));
    if (!epId || pos <= 0) return;

    const now = Date.now();
    const key = epId + ':' + Math.floor(pos / 5000);
    if (!force && (key === lastSavedKey || now - lastSavedAt < 5000)) return;
    lastSavedKey = key;
    lastSavedAt = now;

    progressMap[epId] = {
      positionMs: dur > 0 && pos >= dur - 2000 ? 0 : pos,
      durationMs: dur,
      completed: dur > 0 && pos >= dur - 2000,
      updatedAt: now
    };
    window.qingye.callPlugin('saveEpisodeProgress', {
      episodeId: epId,
      positionMs: pos,
      durationMs: dur
    }).catch(function () {});
  }

  function renderPlayer() {
    const owned = Boolean(playerState && playerState.active && playerState.isOwner && playerState.currentTrack);
    const track = owned ? playerState.currentTrack : null;
    const skipSec = Number(settings.skipSeconds || 15);
    btnBack.textContent = '-' + skipSec + 's';
    btnFwd.textContent = '+' + skipSec + 's';

    stateBadge.textContent = stateLabel(playerState);
    stateBadge.classList.toggle('playing', owned && (playerState.state === 'playing' || playerState.state === 'loading'));

    if (owned && track) {
      queuePos.textContent = (playerState.index + 1) + ' / ' + playerState.trackCount;
      nowTitle.textContent = track.title || '未命名单集';
      nowSub.textContent = [track.album, track.artist].filter(Boolean).join(' · ') || '轻页播客';
      const hit = findEpisodeById(track.id);
      nowCover.src = resolveCoverSrc(hit ? hit.episode : null, hit ? hit.feed : getActiveFeed());
      const dur = Number(playerState.durationMs || track.durationMs || 0);
      const pos = Number(playerState.positionMs || 0);
      if (!draggingSeek) {
        seekRange.disabled = dur <= 0;
        seekRange.value = dur > 0 ? String(Math.min(1000, Math.round((pos / dur) * 1000))) : '0';
        timePos.textContent = formatMs(pos);
        timeDur.textContent = formatMs(dur);
      }
      btnPlayToggle.disabled = false;
      btnPlayToggle.textContent = playerState.state === 'playing' ? '暂停' : '继续';
      btnPrev.disabled = playerState.index <= 0;
      btnNext.disabled = playerState.index >= playerState.trackCount - 1;
      btnBack.disabled = false;
      btnFwd.disabled = false;
      btnStop.disabled = false;
      btnShownotes.disabled = !track.description;
      shownotesBox.textContent = track.description || '本集暂无 Shownotes 简介。';
      shownotesBox.classList.toggle('hidden', !shownotesOpen || !track.description);
    } else {
      const feed = getActiveFeed();
      queuePos.textContent = '';
      nowTitle.textContent = '点击下方任意单集开始收听';
      nowSub.textContent = playerState && playerState.error
        ? ('上次错误：' + playerState.error)
        : '关闭面板或锁屏后由宿主原生后台继续播放';
      nowCover.src = resolveCoverSrc(null, feed);
      seekRange.disabled = true;
      seekRange.value = '0';
      timePos.textContent = '00:00';
      timeDur.textContent = '00:00';
      btnPlayToggle.disabled = true;
      btnPlayToggle.textContent = '播放';
      btnPrev.disabled = true;
      btnNext.disabled = true;
      btnBack.disabled = true;
      btnFwd.disabled = true;
      btnStop.disabled = true;
      btnShownotes.disabled = true;
      shownotesBox.classList.add('hidden');
    }

    const activeSpeed = owned && playerState.speed ? Number(playerState.speed) : Number(settings.defaultSpeed || 1);
    speedChips.querySelectorAll('button[data-speed]').forEach(function (chip) {
      const s = Number(chip.getAttribute('data-speed'));
      chip.classList.toggle('active', Math.abs(s - activeSpeed) < 0.05);
    });

    const activeTimer = owned ? Number(playerState.timerMinutes || 0) : 0;
    timerChips.querySelectorAll('button[data-min]').forEach(function (chip) {
      const m = Number(chip.getAttribute('data-min'));
      chip.classList.toggle('active', m === activeTimer);
    });
    timerRemain.textContent = owned ? formatRemain(playerState.timerRemainingSeconds) : '';
  }

  function renderFeeds() {
    feedTabs.innerHTML = '';
    feeds.forEach(function (f) {
      const btn = document.createElement('button');
      btn.className = 'feed-tab' + (f.id === activeFeedId ? ' active' : '');
      btn.textContent = f.title;
      btn.onclick = async function () {
        activeFeedId = f.id;
        renderFeeds();
        renderEpisodes();
        window.qingye.callPlugin('selectFeed', { feedId: f.id }).catch(function () {});
      };
      feedTabs.appendChild(btn);
    });

    const feed = getActiveFeed();
    if (!feed) return;
    feedName.textContent = feed.title + (feed.author && feed.author !== feed.title ? (' · ' + feed.author) : '');
    feedDesc.textContent = feed.description || ('共 ' + (feed.episodes ? feed.episodes.length : 0) + ' 期单集');
    btnRefreshFeed.classList.toggle('hidden', Boolean(feed.isDemo));
    btnRemoveFeed.classList.toggle('hidden', Boolean(feed.isDemo));
  }

  function renderEpisodes() {
    const feed = getActiveFeed();
    episodeList.innerHTML = '';
    if (!feed || !Array.isArray(feed.episodes) || feed.episodes.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'sub';
      empty.textContent = '该节目单暂无可播放单集。';
      episodeList.appendChild(empty);
      return;
    }

    const playingId = playerState && playerState.active && playerState.isOwner && playerState.currentTrack
      ? playerState.currentTrack.id
      : '';
    const isPlayingNow = Boolean(playerState && playerState.state === 'playing');

    feed.episodes.forEach(function (ep) {
      const isCurrent = ep.id === playingId;
      const item = document.createElement('div');
      item.className = 'ep-item' + (isCurrent ? ' active' : '');

      const prog = progressMap[ep.id];
      const metaParts = [];
      if (ep.pubDate) metaParts.push(ep.pubDate);
      if (ep.durationMs > 0) metaParts.push(formatMs(ep.durationMs));
      if (prog && prog.completed) metaParts.push('已听完');
      else if (prog && prog.positionMs > 2000) metaParts.push('上次 ' + formatMs(prog.positionMs));

      const top = document.createElement('div');
      top.className = 'ep-top';

      const left = document.createElement('div');
      const titleEl = document.createElement('div');
      titleEl.className = 'ep-title';
      titleEl.textContent = ep.title;
      const metaEl = document.createElement('div');
      metaEl.className = 'ep-meta';
      metaEl.textContent = metaParts.join(' · ');
      left.appendChild(titleEl);
      if (metaParts.length > 0) left.appendChild(metaEl);

      const playBtn = document.createElement('button');
      playBtn.className = 'ep-play-btn';
      playBtn.textContent = isCurrent ? (isPlayingNow ? '暂停' : '继续') : '播放';
      playBtn.onclick = async function () {
        if (isCurrent) {
          try {
            playerState = await window.qingye.audio.player.toggle();
            maybePersistProgress(playerState, true);
            renderAll();
          } catch (e) {
            window.qingye.ui.toast(e && e.message ? e.message : '操作失败');
          }
          return;
        }
        playBtn.disabled = true;
        playBtn.textContent = '准备中';
        try {
          const res = await window.qingye.callPlugin('playEpisode', {
            feedId: feed.id,
            episodeId: ep.id
          });
          if (res && res.playerState) {
            playerState = res.playerState;
          }
          renderAll();
        } catch (err) {
          window.qingye.ui.toast(err && err.message ? err.message : '起播失败');
          renderEpisodes();
        }
      };

      top.appendChild(left);
      top.appendChild(playBtn);
      item.appendChild(top);

      if (ep.description) {
        const descEl = document.createElement('div');
        descEl.className = 'ep-desc';
        descEl.textContent = ep.description;
        item.appendChild(descEl);
      }
      episodeList.appendChild(item);
    });
  }

  function renderAll() {
    renderPlayer();
    renderFeeds();
    renderEpisodes();
  }

  seekRange.oninput = function () {
    draggingSeek = true;
    const dur = Number((playerState && playerState.durationMs) || 0);
    const previewPos = Math.round((Number(seekRange.value) / 1000) * dur);
    timePos.textContent = formatMs(previewPos);
  };

  seekRange.onchange = async function () {
    draggingSeek = false;
    const dur = Number((playerState && playerState.durationMs) || 0);
    if (dur <= 0) return;
    const targetMs = Math.round((Number(seekRange.value) / 1000) * dur);
    try {
      playerState = await window.qingye.audio.player.seek(targetMs);
      maybePersistProgress(playerState, true);
      renderPlayer();
    } catch (_) {}
  };

  btnPlayToggle.onclick = async function () {
    try {
      playerState = await window.qingye.audio.player.toggle();
      maybePersistProgress(playerState, true);
      renderAll();
    } catch (e) {
      window.qingye.ui.toast(e && e.message ? e.message : '播放切换失败');
    }
  };

  btnPrev.onclick = async function () {
    try {
      maybePersistProgress(playerState, true);
      playerState = await window.qingye.audio.player.previous();
      renderAll();
    } catch (_) {}
  };

  btnNext.onclick = async function () {
    try {
      maybePersistProgress(playerState, true);
      playerState = await window.qingye.audio.player.next();
      renderAll();
    } catch (_) {}
  };

  btnBack.onclick = async function () {
    const ms = -Math.round(Number(settings.skipSeconds || 15) * 1000);
    try {
      playerState = await window.qingye.audio.player.seekBy(ms);
      renderPlayer();
    } catch (_) {}
  };

  btnFwd.onclick = async function () {
    const ms = Math.round(Number(settings.skipSeconds || 15) * 1000);
    try {
      playerState = await window.qingye.audio.player.seekBy(ms);
      renderPlayer();
    } catch (_) {}
  };

  btnStop.onclick = async function () {
    try {
      maybePersistProgress(playerState, true);
      playerState = await window.qingye.audio.player.stop();
      renderAll();
    } catch (_) {}
  };

  btnShownotes.onclick = function () {
    shownotesOpen = !shownotesOpen;
    renderPlayer();
  };

  speedChips.querySelectorAll('button[data-speed]').forEach(function (chip) {
    chip.onclick = async function () {
      const spd = Number(chip.getAttribute('data-speed'));
      settings.defaultSpeed = spd;
      if (playerState && playerState.active && playerState.isOwner) {
        try {
          playerState = await window.qingye.audio.player.setSpeed(spd);
        } catch (_) {}
      }
      renderPlayer();
    };
  });

  timerChips.querySelectorAll('button[data-min]').forEach(function (chip) {
    chip.onclick = async function () {
      const min = Number(chip.getAttribute('data-min'));
      if (playerState && playerState.active && playerState.isOwner) {
        try {
          playerState = await window.qingye.audio.player.setTimer(min);
          renderPlayer();
        } catch (_) {}
      } else {
        window.qingye.ui.toast('请先开始播放播客再设置定时关闭');
      }
    };
  });

  btnToggleAdd.onclick = function () {
    addFeedBox.classList.toggle('hidden');
    if (!addFeedBox.classList.contains('hidden')) {
      rssInput.focus();
    }
  };

  btnCancelAdd.onclick = function () {
    addFeedBox.classList.add('hidden');
  };

  btnSubscribe.onclick = async function () {
    const url = String(rssInput.value || '').trim();
    if (!url) {
      window.qingye.ui.toast('请先输入 RSS 2.0 播客订阅地址');
      return;
    }
    btnSubscribe.disabled = true;
    btnSubscribe.textContent = '解析中…';
    try {
      const res = await window.qingye.callPlugin('subscribeFeed', { url: url });
      if (res && Array.isArray(res.feeds)) {
        feeds = res.feeds;
        activeFeedId = res.activeFeedId || feeds[0].id;
      }
      rssInput.value = '';
      addFeedBox.classList.add('hidden');
      renderAll();
      window.qingye.ui.toast('已订阅：' + (res && res.feed ? res.feed.title : '播客'));
    } catch (err) {
      window.qingye.ui.toast(err && err.message ? err.message : '订阅失败');
    } finally {
      btnSubscribe.disabled = false;
      btnSubscribe.textContent = '拉取并订阅';
    }
  };

  btnRefreshFeed.onclick = async function () {
    const feed = getActiveFeed();
    if (!feed || feed.isDemo) return;
    btnRefreshFeed.disabled = true;
    btnRefreshFeed.textContent = '刷新中';
    try {
      const res = await window.qingye.callPlugin('refreshFeed', { feedId: feed.id });
      if (res && Array.isArray(res.feeds)) {
        feeds = res.feeds;
      }
      renderAll();
      window.qingye.ui.toast('已刷新节目列表');
    } catch (err) {
      window.qingye.ui.toast(err && err.message ? err.message : '刷新失败');
    } finally {
      btnRefreshFeed.disabled = false;
      btnRefreshFeed.textContent = '刷新';
    }
  };

  btnRemoveFeed.onclick = async function () {
    const feed = getActiveFeed();
    if (!feed || feed.isDemo) return;
    try {
      const res = await window.qingye.callPlugin('removeFeed', { feedId: feed.id });
      if (res && Array.isArray(res.feeds)) {
        feeds = res.feeds;
        activeFeedId = res.activeFeedId || feeds[0].id;
      }
      renderAll();
      window.qingye.ui.toast('已退订该播客');
    } catch (err) {
      window.qingye.ui.toast(err && err.message ? err.message : '退订失败');
    }
  };

  function applyBootstrap(data) {
    if (!data || typeof data !== 'object') return;
    if (Array.isArray(data.feeds)) feeds = data.feeds;
    if (data.activeFeedId) activeFeedId = data.activeFeedId;
    if (data.progressMap && typeof data.progressMap === 'object') progressMap = data.progressMap;
    if (data.settings && typeof data.settings === 'object') settings = Object.assign(settings, data.settings);
    if (data.playerState) playerState = data.playerState;
  }

  async function init() {
    applyBootstrap(window.qingye.initData);
    if (feeds.length === 0) {
      try {
        const fresh = await window.qingye.callPlugin('getInitialState', {});
        applyBootstrap(fresh);
      } catch (err) {
        nowSub.textContent = err && err.message ? err.message : '初始化失败';
      }
    }

    window.qingye.audio.player.onStateChange(function (st) {
      playerState = st;
      maybePersistProgress(st, st && (st.state === 'paused' || st.state === 'completed'));
      renderAll();
    });

    try {
      playerState = await window.qingye.audio.player.getState();
    } catch (_) {}

    renderAll();
  }

  init();
})();
