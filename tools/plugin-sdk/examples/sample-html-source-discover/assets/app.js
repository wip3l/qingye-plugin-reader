(function () {
  'use strict';

  const qy = window.qingye;
  const KV_LAST_SOURCE = 'last_source_id';
  const KV_SOURCE_PREFS = 'source_prefs_v1';
  const KV_MENU_PREFS = 'menu_prefs_v1';
  const KV_LAYOUT = 'home_layout_v1';
  const CACHE_TTL_MS = 10 * 60 * 1000;
  const GRID_SIZE = 8;
  const STRIP_SIZE = 12;
  const HERO_SIZE = 6;

  const $ = (id) => document.getElementById(id);
  const homeView = $('homeView');
  const listView = $('listView');
  const statusEl = $('status');
  const sectionsEl = $('sections');
  const chipsEl = $('sourceChips');
  const tabRowEl = $('tabRow');
  const tabsEl = $('tabChips');
  const btnMenuMgr = $('btnMenuMgr');
  const heroEl = $('hero');
  const heroTrack = $('heroTrack');
  const heroDots = $('heroDots');
  const activeSourceSub = $('activeSourceSub');
  const btnLayoutToggle = $('btnLayoutToggle');

  let allSources = [];
  let sourcePrefs = { order: [], hidden: [] };
  let menuPrefsMap = {};
  let layoutMode = 'grid';
  let maxSections = 8;
  let autoPlayHero = true;

  let currentSourceId = '';
  let currentPlatform = null;
  let currentRawMenus = [];
  let currentActiveGroup = '';
  let loadSeq = 0;
  let heroTimer = 0;
  let sheetItem = null;
  let sectionObserver = null;
  let sourceModalGroup = '__all__';
  let sourceModalSearch = '';

  const menuCache = new Map();
  const pageCache = new Map();
  const list = { menu: null, page: 1, seq: 0, rank: 0 };

  // 宿主导航协作（旧版宿主没有这些接口时静默跳过）
  const nav = qy && qy.ui && typeof qy.ui.setNavigation === 'function' ? qy.ui : null;

  function syncNav() {
    if (!nav) return;
    const inList = !listView.hidden;
    const modalOpen = !$('sheetMask').hidden || !$('sourceModal').hidden || !$('menuModal').hidden;
    nav.setNavigation({
      title: inList && list.menu ? list.menu.title : '',
      canGoBack: inList || modalOpen
    }).catch(() => {});
  }

  function toast(message) {
    if (qy && qy.ui) qy.ui.toast(String(message || '')).catch(() => {});
  }

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    // 书源返回的文字一律走 textContent，避免把站点内容当 HTML 解析。
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  }

  async function kvGetJson(key, fallback) {
    if (!qy || !qy.kv || typeof qy.kv.get !== 'function') return fallback;
    try {
      const val = await qy.kv.get(key);
      if (!val) return fallback;
      return typeof val === 'string' ? JSON.parse(val) : val;
    } catch (_) {
      return fallback;
    }
  }

  function kvSetJson(key, value) {
    if (!qy || !qy.kv || typeof qy.kv.set !== 'function') return;
    try {
      qy.kv.set(key, JSON.stringify(value)).catch(() => {});
    } catch (_) {}
  }

  async function loadPreferences() {
    let cfg = {};
    try {
      if (qy && qy.config && typeof qy.config.get === 'function') {
        cfg = (await qy.config.get()) || {};
      }
    } catch (_) {
      cfg = {};
    }
    if (typeof cfg.maxSections === 'number' && Number.isFinite(cfg.maxSections)) {
      maxSections = Math.max(4, Math.min(16, Math.round(cfg.maxSections)));
    }
    if (typeof cfg.autoPlayHero === 'boolean') {
      autoPlayHero = cfg.autoPlayHero;
    }
    const cfgLayout = cfg.homeLayout === 'strip' ? 'strip' : 'grid';
    const savedLayout = await kvGetJson(KV_LAYOUT, null);
    layoutMode = savedLayout === 'strip' || savedLayout === 'grid' ? savedLayout : cfgLayout;
    updateLayoutButton();

    const savedSourcePrefs = await kvGetJson(KV_SOURCE_PREFS, null);
    if (savedSourcePrefs && typeof savedSourcePrefs === 'object') {
      sourcePrefs = {
        order: Array.isArray(savedSourcePrefs.order) ? savedSourcePrefs.order.filter((x) => typeof x === 'string') : [],
        hidden: Array.isArray(savedSourcePrefs.hidden) ? savedSourcePrefs.hidden.filter((x) => typeof x === 'string') : []
      };
    }

    const savedMenuPrefs = await kvGetJson(KV_MENU_PREFS, null);
    if (savedMenuPrefs && typeof savedMenuPrefs === 'object') {
      menuPrefsMap = savedMenuPrefs;
    }
  }

  function updateLayoutButton() {
    if (!btnLayoutToggle) return;
    btnLayoutToggle.textContent = layoutMode === 'grid' ? '⊞' : '☰';
    btnLayoutToggle.title = layoutMode === 'grid' ? '当前：四列网格（点击切换横滑）' : '当前：横向封面条（点击切换四列网格）';
  }

  // ---------- 书源排序与筛选 ----------

  function orderedSources() {
    const byId = new Map();
    for (const s of allSources) byId.set(s.id, s);
    const out = [];
    const seen = new Set();
    for (const id of sourcePrefs.order) {
      const s = byId.get(id);
      if (s && !seen.has(id)) {
        seen.add(id);
        out.push(s);
      }
    }
    for (const s of allSources) {
      if (!seen.has(s.id)) {
        seen.add(s.id);
        out.push(s);
      }
    }
    return out;
  }

  function visibleSources() {
    const hiddenSet = new Set(sourcePrefs.hidden);
    const visible = orderedSources().filter((s) => !hiddenSet.has(s.id));
    return visible.length > 0 ? visible : orderedSources();
  }

  function saveSourcePrefs() {
    kvSetJson(KV_SOURCE_PREFS, sourcePrefs);
  }

  // ---------- 榜单分区排序与隐藏 ----------

  function menuPrefKey(sourceId, platform) {
    return platform && platform.selected ? sourceId + '::' + platform.selected : sourceId;
  }

  function getMenuPref(sourceId, platform) {
    const key = menuPrefKey(sourceId, platform);
    const raw = menuPrefsMap[key];
    if (raw && typeof raw === 'object') {
      return {
        order: Array.isArray(raw.order) ? raw.order : [],
        hidden: Array.isArray(raw.hidden) ? raw.hidden : []
      };
    }
    return { order: [], hidden: [] };
  }

  function setMenuPref(sourceId, platform, pref) {
    menuPrefsMap[menuPrefKey(sourceId, platform)] = pref;
    kvSetJson(KV_MENU_PREFS, menuPrefsMap);
  }

  function orderedMenus(menus, sourceId, platform) {
    const pref = getMenuPref(sourceId, platform);
    const byId = new Map();
    for (const m of menus) byId.set(m.id, m);
    const out = [];
    const seen = new Set();
    for (const id of pref.order) {
      const m = byId.get(id);
      if (m && !seen.has(id)) {
        seen.add(id);
        out.push(m);
      }
    }
    for (const m of menus) {
      if (!seen.has(m.id)) {
        seen.add(m.id);
        out.push(m);
      }
    }
    return out;
  }

  function visibleMenus(menus, sourceId, platform) {
    const pref = getMenuPref(sourceId, platform);
    const hiddenSet = new Set(pref.hidden);
    const ordered = orderedMenus(menus, sourceId, platform);
    const visible = ordered.filter((m) => !hiddenSet.has(m.id));
    return visible.length > 0 ? visible : ordered;
  }

  // ---------- 封面与排名角标 ----------

  function coverNode(item, rank) {
    const box = el('div', 'cover');
    const fallback = el('div', 'fallback', item.name);
    box.appendChild(fallback);
    if (item.coverUrl) {
      const img = document.createElement('img');
      img.loading = 'lazy';
      img.alt = '';
      img.addEventListener('load', () => fallback.remove());
      img.addEventListener('error', () => img.remove());
      img.src = item.coverUrl;
      box.appendChild(img);
    }
    if (rank) {
      const rankClass = rank <= 3 ? 'badge rank-' + rank : 'badge';
      box.appendChild(el('span', rankClass, rank));
    }
    return box;
  }

  // ---------- 初始化与切源 ----------

  async function init(forceRefresh) {
    if (!qy || !qy.source || typeof qy.source.list !== 'function') {
      statusEl.textContent = '当前应用版本不支持 source.read，请升级后再试';
      return;
    }
    if (forceRefresh) {
      menuCache.clear();
      pageCache.clear();
    }
    await loadPreferences();
    statusEl.hidden = false;
    statusEl.textContent = '正在读取书源…';
    try {
      const all = await qy.source.list();
      allSources = (all || []).filter((s) => s.canExplore);
    } catch (e) {
      statusEl.textContent = e && e.message ? e.message : '读取书源失败';
      return;
    }
    if (allSources.length === 0) {
      statusEl.textContent = '没有可浏览发现的书源，请先在书源管理里启用带「发现」的书源';
      chipsEl.replaceChildren();
      sectionsEl.replaceChildren();
      heroEl.hidden = true;
      tabRowEl.hidden = true;
      activeSourceSub.hidden = true;
      return;
    }
    const visible = visibleSources();
    let saved = '';
    try {
      saved = String((await qy.kv.get(KV_LAST_SOURCE)) || '');
    } catch (_) {}
    const initial = visible.some((s) => s.id === saved) ? saved : visible[0].id;
    renderSourceChips(initial);
    selectSource(initial, forceRefresh);
  }

  function renderSourceChips(activeId) {
    chipsEl.replaceChildren();
    const listToShow = visibleSources();
    for (const source of listToShow) {
      const chip = el('button', 'chip' + (source.id === activeId ? ' on' : ''), source.name);
      chip.type = 'button';
      chip.addEventListener('click', () => {
        if (source.id === currentSourceId) return;
        renderSourceChips(source.id);
        selectSource(source.id, false);
      });
      chipsEl.appendChild(chip);
    }
    const manageChip = el('button', 'chip ghost-chip', '筛选 / 排序');
    manageChip.type = 'button';
    manageChip.addEventListener('click', openSourceModal);
    chipsEl.appendChild(manageChip);
  }

  function updateTopSubtitle(sourceId) {
    const src = allSources.find((s) => s.id === sourceId);
    if (!src) {
      activeSourceSub.hidden = true;
      return;
    }
    activeSourceSub.textContent = src.group ? `${src.name} · ${src.group}` : src.name;
    activeSourceSub.hidden = false;
  }

  async function selectSource(sourceId, forceRefresh) {
    currentSourceId = sourceId;
    currentActiveGroup = '';
    updateTopSubtitle(sourceId);
    if (qy && qy.kv) qy.kv.set(KV_LAST_SOURCE, sourceId).catch(() => {});
    tabRowEl.hidden = true;
    tabsEl.replaceChildren();
    btnMenuMgr.hidden = true;

    const seq = beginLoad('正在读取发现菜单…');
    const cached = !forceRefresh ? menuCache.get(sourceId) : null;
    if (cached && Date.now() - cached.at < CACHE_TTL_MS) {
      currentPlatform = cached.platform;
      currentRawMenus = cached.menus;
      applyLoadedMenus(sourceId, cached.platform, cached.menus, seq);
      return;
    }

    let filters = [];
    try {
      filters = await qy.source.exploreFilters(sourceId);
    } catch (_) {
      filters = [];
    }
    if (seq !== loadSeq) return;
    const platform = (filters || []).find((f) => f.kind === 'platform') || null;
    await loadMenus(sourceId, seq, platform, forceRefresh);
  }

  function beginLoad(text) {
    const seq = ++loadSeq;
    if (sectionObserver) sectionObserver.disconnect();
    sectionsEl.replaceChildren();
    resetHero();
    statusEl.hidden = !text;
    statusEl.textContent = text || '';
    return seq;
  }

  async function loadMenus(sourceId, seq, platform, forceRefresh) {
    let menus = [];
    try {
      menus = await qy.source.exploreMenus(sourceId);
    } catch (e) {
      if (seq === loadSeq) {
        statusEl.hidden = false;
        statusEl.textContent = e && e.message ? e.message : '读取发现菜单失败';
      }
      return;
    }
    if (seq !== loadSeq) return;
    currentPlatform = platform;
    currentRawMenus = menus || [];
    menuCache.set(sourceId, { platform, menus: currentRawMenus, at: Date.now() });
    applyLoadedMenus(sourceId, platform, currentRawMenus, seq, forceRefresh);
  }

  function applyLoadedMenus(sourceId, platform, rawMenus, seq, forceRefresh) {
    if (!rawMenus || rawMenus.length === 0) {
      statusEl.hidden = false;
      statusEl.textContent = '这个书源没有发现菜单';
      renderTabs(platform, [], null);
      return;
    }
    statusEl.hidden = true;
    const activeMenus = visibleMenus(rawMenus, sourceId, platform);
    renderTabs(platform, activeMenus, seq);
    const picked = currentActiveGroup
      ? activeMenus.filter((m) => m.group === currentActiveGroup)
      : activeMenus;
    renderSections((picked.length > 0 ? picked : activeMenus).slice(0, maxSections), seq, forceRefresh);
  }

  // ---------- 平台 / 分组标签 ----------

  function renderTabs(platform, menus, seq) {
    tabsEl.replaceChildren();
    const canManageMenus = currentRawMenus.length > 1;
    btnMenuMgr.hidden = !canManageMenus;

    if (platform && platform.options && platform.options.length > 1) {
      for (const option of platform.options) {
        const tab = el('button', 'chip' + (option === platform.selected ? ' on' : ''), option);
        tab.type = 'button';
        tab.addEventListener('click', () => switchPlatform(platform, option));
        tabsEl.appendChild(tab);
      }
      tabRowEl.hidden = false;
      return;
    }

    const groups = [];
    for (const menu of menus) {
      if (menu.group && !groups.includes(menu.group)) groups.push(menu.group);
    }
    if (groups.length < 2 || seq === null) {
      tabRowEl.hidden = !canManageMenus;
      if (canManageMenus) {
        const label = el('span', 'chip on', '全部榜单 (' + menus.length + ')');
        tabsEl.appendChild(label);
      }
      return;
    }

    const addTab = (label, filter) => {
      const isOn = filter === currentActiveGroup;
      const tab = el('button', 'chip' + (isOn ? ' on' : ''), label);
      tab.type = 'button';
      tab.addEventListener('click', () => {
        currentActiveGroup = filter;
        Array.from(tabsEl.children).forEach((node) => node.classList.toggle('on', node === tab));
        const activeMenus = visibleMenus(currentRawMenus, currentSourceId, currentPlatform);
        const picked = filter ? activeMenus.filter((m) => m.group === filter) : activeMenus;
        const nextSeq = beginLoad('');
        statusEl.hidden = true;
        renderSections(picked.slice(0, maxSections), nextSeq, false);
      });
      tabsEl.appendChild(tab);
    };
    addTab('全部榜单', '');
    for (const group of groups) addTab(group, group);
    tabRowEl.hidden = false;
  }

  function switchPlatform(platform, option) {
    if (option === platform.selected) return;
    const sourceId = currentSourceId;
    currentActiveGroup = '';
    Array.from(tabsEl.children).forEach((node) => {
      node.disabled = true;
      node.classList.toggle('on', node.textContent === option);
    });
    const seq = beginLoad('正在切换到 ' + option + '…');
    // setExploreFilter 要求在点击回调里直接调用（宿主校验用户手势）。
    qy.source.setExploreFilter(sourceId, platform.title, option).then((filters) => {
      if (seq !== loadSeq) return;
      const next = (filters || []).find((f) => f.kind === 'platform') || platform;
      menuCache.delete(sourceId);
      return loadMenus(sourceId, seq, next, false);
    }).catch((e) => {
      if (seq !== loadSeq) return;
      toast(e && e.message ? e.message : '切换失败');
      loadMenus(sourceId, seq, platform, false);
    });
  }

  // ---------- 榜单分区渲染 ----------

  function renderSections(menus, seq, forceRefresh) {
    sectionObserver = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        sectionObserver.unobserve(entry.target);
        loadSection(entry.target, seq, forceRefresh);
      }
    }, { rootMargin: '420px 0px' });

    const source = allSources.find((s) => s.id === currentSourceId);
    menus.forEach((menu, index) => {
      const section = el('section', 'section');
      section._menu = menu;
      section._index = index;
      const head = el('div', 'section-head');
      const title = el('div', 'section-title');
      title.appendChild(el('span', '', menu.title));
      if (menu.group || source) {
        title.appendChild(el('small', '', menu.group || source.name));
      }
      const more = el('button', 'section-more', '查看全部 ›');
      more.type = 'button';
      more.addEventListener('click', () => openList(menu));
      head.append(title, more);
      section.append(head, el('div', 'skeleton'));
      sectionsEl.appendChild(section);
      sectionObserver.observe(section);
    });
  }

  function renderSectionBody(menu, items, sectionIndex) {
    const body = document.createElement('div');
    if (items.length === 0) {
      body.appendChild(el('div', 'status', '暂无内容'));
      return body;
    }

    const top = items[0];
    const lead = el('button', 'lead');
    lead.type = 'button';
    const info = el('div', 'lead-info');
    info.append(
      el('div', 'name', top.name),
      el('div', 'author', [top.author, top.kind, top.wordCount].filter(Boolean).join(' · ') || '热度榜首')
    );
    lead.append(el('span', 'rank', '1'), info, el('span', 'chev', '›'));
    lead.addEventListener('click', () => showSheet(top, 1, menu.title));
    body.appendChild(lead);

    if (layoutMode === 'grid') {
      const grid = el('div', 'section-grid');
      items.slice(0, GRID_SIZE).forEach((item, i) => {
        const card = el('button', 'cover-card');
        card.type = 'button';
        card.append(coverNode(item, i + 1), el('div', 'name', item.name));
        card.addEventListener('click', () => showSheet(item, i + 1, menu.title));
        grid.appendChild(card);
      });
      body.appendChild(grid);
    } else {
      const strip = el('div', 'strip');
      items.slice(0, STRIP_SIZE).forEach((item, i) => {
        const card = el('button', 'cover-card');
        card.type = 'button';
        card.append(coverNode(item, i + 1), el('div', 'name', item.name));
        card.addEventListener('click', () => showSheet(item, i + 1, menu.title));
        strip.appendChild(card);
      });
      body.appendChild(strip);
    }

    if (sectionIndex === 0) {
      fillHero(items.slice(0, HERO_SIZE), menu.title);
    }
    return body;
  }

  async function loadSection(section, seq, forceRefresh) {
    const menu = section._menu;
    const cacheKey = currentSourceId + '::' + (currentPlatform ? currentPlatform.selected : '') + '::' + menu.id;
    const cached = !forceRefresh ? pageCache.get(cacheKey) : null;
    if (cached && Date.now() - cached.at < CACHE_TTL_MS) {
      if (seq !== loadSeq) return;
      const holder = section.querySelector('.skeleton');
      if (holder) holder.replaceWith(renderSectionBody(menu, cached.items, section._index));
      return;
    }

    let page;
    try {
      page = await qy.source.explore(currentSourceId, menu.id, 1);
    } catch (e) {
      if (seq !== loadSeq) return;
      const holder = section.querySelector('.skeleton');
      if (holder) holder.replaceWith(el('div', 'status', e && e.message ? e.message : '加载失败'));
      return;
    }
    if (seq !== loadSeq) return;
    const items = (page && page.items) || [];
    if (items.length > 0) {
      pageCache.set(cacheKey, { items, at: Date.now() });
    }
    const holder = section.querySelector('.skeleton');
    if (holder) {
      const body = items.length > 0
        ? renderSectionBody(menu, items, section._index)
        : el('div', 'status', (page && page.notice) || '暂无内容');
      holder.replaceWith(body);
    }
  }

  // ---------- 顶部精选轮播 ----------

  function resetHero() {
    clearInterval(heroTimer);
    heroTimer = 0;
    heroTrack.replaceChildren();
    heroDots.replaceChildren();
    heroEl.hidden = true;
  }

  function fillHero(items, menuTitle) {
    resetHero();
    if (items.length === 0) return;
    items.forEach((item, i) => {
      const card = el('button', 'hero-card');
      card.type = 'button';
      const bg = el('div', 'bg');
      if (item.coverUrl) bg.style.backgroundImage = 'url("' + item.coverUrl.replace(/"/g, '%22') + '")';
      const scrim = el('div', 'scrim');
      const inner = el('div', 'inner');
      const text = el('div', 'text');
      text.append(
        el('div', 'eyebrow', menuTitle + ' · TOP ' + (i + 1)),
        el('div', 'name', item.name),
        el('div', 'author', [item.author, item.kind].filter(Boolean).join(' · ') || item.sourceName || '')
      );
      if (item.intro) {
        text.appendChild(el('div', 'intro', String(item.intro).replace(/\s+/g, ' ').trim()));
      }
      inner.appendChild(text);

      if (item.coverUrl) {
        const wrap = el('div', 'hero-cover-wrap');
        const img = document.createElement('img');
        img.alt = '';
        img.src = item.coverUrl;
        img.addEventListener('error', () => wrap.remove());
        wrap.appendChild(img);
        inner.appendChild(wrap);
      }

      card.append(bg, scrim, inner);
      card.addEventListener('click', () => showSheet(item, i + 1, menuTitle));
      heroTrack.appendChild(card);
      heroDots.appendChild(el('span', i === 0 ? 'on' : ''));
    });

    heroEl.hidden = false;
    if (autoPlayHero && items.length > 1) {
      heroTimer = setInterval(() => {
        if (!listView.hidden || !$('sheetMask').hidden || !$('sourceModal').hidden || !$('menuModal').hidden) return;
        const width = heroTrack.clientWidth;
        if (!width) return;
        const next = Math.round(heroTrack.scrollLeft / width) + 1;
        heroTrack.scrollTo({ left: next >= items.length ? 0 : next * width, behavior: 'smooth' });
      }, 5000);
    }
  }

  heroTrack.addEventListener('scroll', () => {
    const index = Math.round(heroTrack.scrollLeft / Math.max(1, heroTrack.clientWidth));
    Array.from(heroDots.children).forEach((dot, i) => dot.classList.toggle('on', i === index));
  }, { passive: true });

  // ---------- 书源筛选与排序抽屉 ----------

  function openSourceModal() {
    sourceModalGroup = '__all__';
    sourceModalSearch = '';
    $('sourceSearchInput').value = '';
    renderSourceModal();
    $('sourceModal').hidden = false;
    syncNav();
  }

  function closeSourceModal() {
    $('sourceModal').hidden = true;
    syncNav();
  }

  function moveInArray(arr, value, delta) {
    const idx = arr.indexOf(value);
    const target = idx + delta;
    if (idx < 0 || target < 0 || target >= arr.length) return false;
    const item = arr[idx];
    arr.splice(idx, 1);
    arr.splice(target, 0, item);
    return true;
  }

  function renderSourceModal() {
    const ordered = orderedSources();
    const hiddenSet = new Set(sourcePrefs.hidden);
    const visibleCount = ordered.filter((s) => !hiddenSet.has(s.id)).length;
    $('sourceModalSub').textContent = `已启用 ${visibleCount}/${ordered.length} 个源站，勾选控制显隐`;

    // 分组筛选胶囊
    const groupBar = $('sourceGroupChips');
    const groups = [];
    for (const s of ordered) {
      if (s.group && !groups.includes(s.group)) groups.push(s.group);
    }
    groupBar.replaceChildren();
    if (groups.length > 0) {
      const addGroupChip = (id, label) => {
        const chip = el('button', 'chip' + (sourceModalGroup === id ? ' on' : ''), label);
        chip.type = 'button';
        chip.addEventListener('click', () => {
          sourceModalGroup = id;
          renderSourceModal();
        });
        groupBar.appendChild(chip);
      };
      addGroupChip('__all__', '全部分组');
      for (const g of groups) addGroupChip(g, g);
      groupBar.hidden = false;
    } else {
      groupBar.hidden = true;
    }

    const kw = sourceModalSearch.trim().toLowerCase();
    const filtered = ordered.filter((s) => {
      if (sourceModalGroup !== '__all__' && (s.group || '') !== sourceModalGroup) return false;
      if (!kw) return true;
      return s.name.toLowerCase().includes(kw) || (s.group || '').toLowerCase().includes(kw);
    });

    const listEl = $('sourceMgrList');
    listEl.replaceChildren();
    if (filtered.length === 0) {
      listEl.appendChild(el('div', 'status', '没有匹配的书源'));
      return;
    }

    const fullOrder = ordered.map((s) => s.id);
    filtered.forEach((source) => {
      const isVisible = !hiddenSet.has(source.id);
      const globalIdx = fullOrder.indexOf(source.id);
      const row = el(
        'div',
        'mgr-row' + (!isVisible ? ' is-hidden' : '') + (source.id === currentSourceId ? ' is-active' : '')
      );

      const toggle = el('button', 'mgr-toggle' + (isVisible ? ' on' : ''), isVisible ? '✓' : '');
      toggle.type = 'button';
      toggle.setAttribute('aria-label', isVisible ? '隐藏 ' + source.name : '显示 ' + source.name);
      toggle.addEventListener('click', () => {
        if (isVisible) {
          if (visibleCount <= 1) {
            toast('至少保留一个显示中的书源');
            return;
          }
          if (!sourcePrefs.hidden.includes(source.id)) sourcePrefs.hidden.push(source.id);
        } else {
          sourcePrefs.hidden = sourcePrefs.hidden.filter((id) => id !== source.id);
        }
        saveSourcePrefs();
        renderSourceModal();
        applySourcePrefsToHome();
      });

      const main = el('button', 'mgr-main');
      main.type = 'button';
      main.append(
        el('div', 'mgr-name', source.name),
        el('div', 'mgr-meta', [source.group || '默认分组', source.id === currentSourceId ? '当前浏览' : ''].filter(Boolean).join(' · '))
      );
      main.addEventListener('click', () => {
        if (!isVisible) {
          sourcePrefs.hidden = sourcePrefs.hidden.filter((id) => id !== source.id);
          saveSourcePrefs();
        }
        closeSourceModal();
        renderSourceChips(source.id);
        if (source.id !== currentSourceId) {
          selectSource(source.id, false);
        }
      });

      const ops = el('div', 'mgr-ops');
      const topBtn = el('button', 'mgr-op-btn', '⤒');
      topBtn.type = 'button';
      topBtn.disabled = globalIdx <= 0;
      topBtn.title = '置顶';
      topBtn.addEventListener('click', () => {
        sourcePrefs.order = [source.id, ...fullOrder.filter((id) => id !== source.id)];
        saveSourcePrefs();
        renderSourceModal();
        renderSourceChips(currentSourceId);
      });

      const upBtn = el('button', 'mgr-op-btn', '↑');
      upBtn.type = 'button';
      upBtn.disabled = globalIdx <= 0;
      upBtn.title = '上移';
      upBtn.addEventListener('click', () => {
        const nextOrder = fullOrder.slice();
        if (moveInArray(nextOrder, source.id, -1)) {
          sourcePrefs.order = nextOrder;
          saveSourcePrefs();
          renderSourceModal();
          renderSourceChips(currentSourceId);
        }
      });

      const downBtn = el('button', 'mgr-op-btn', '↓');
      downBtn.type = 'button';
      downBtn.disabled = globalIdx >= fullOrder.length - 1;
      downBtn.title = '下移';
      downBtn.addEventListener('click', () => {
        const nextOrder = fullOrder.slice();
        if (moveInArray(nextOrder, source.id, 1)) {
          sourcePrefs.order = nextOrder;
          saveSourcePrefs();
          renderSourceModal();
          renderSourceChips(currentSourceId);
        }
      });

      ops.append(topBtn, upBtn, downBtn);
      row.append(toggle, main, ops);
      listEl.appendChild(row);
    });
  }

  function applySourcePrefsToHome() {
    const visible = visibleSources();
    if (!visible.some((s) => s.id === currentSourceId)) {
      const nextId = visible[0].id;
      renderSourceChips(nextId);
      selectSource(nextId, false);
    } else {
      renderSourceChips(currentSourceId);
    }
  }

  // ---------- 当前源榜单分区筛选与排序抽屉 ----------

  function openMenuModal() {
    if (currentRawMenus.length === 0) return;
    renderMenuModal();
    $('menuModal').hidden = false;
    syncNav();
  }

  function closeMenuModal() {
    $('menuModal').hidden = true;
    syncNav();
  }

  function renderMenuModal() {
    const ordered = orderedMenus(currentRawMenus, currentSourceId, currentPlatform);
    const pref = getMenuPref(currentSourceId, currentPlatform);
    const hiddenSet = new Set(pref.hidden);
    const visibleCount = ordered.filter((m) => !hiddenSet.has(m.id)).length;
    $('menuModalSub').textContent = `当前显示 ${visibleCount}/${ordered.length} 个榜单（前 ${maxSections} 个展示在首页）`;

    const listEl = $('menuMgrList');
    listEl.replaceChildren();
    const fullOrder = ordered.map((m) => m.id);

    ordered.forEach((menu, idx) => {
      const isVisible = !hiddenSet.has(menu.id);
      const row = el('div', 'mgr-row' + (!isVisible ? ' is-hidden' : ''));

      const toggle = el('button', 'mgr-toggle' + (isVisible ? ' on' : ''), isVisible ? '✓' : '');
      toggle.type = 'button';
      toggle.addEventListener('click', () => {
        const nextHidden = pref.hidden.slice();
        if (isVisible) {
          if (visibleCount <= 1) {
            toast('至少保留一个显示中的榜单');
            return;
          }
          if (!nextHidden.includes(menu.id)) nextHidden.push(menu.id);
        } else {
          const i = nextHidden.indexOf(menu.id);
          if (i >= 0) nextHidden.splice(i, 1);
        }
        setMenuPref(currentSourceId, currentPlatform, { order: fullOrder, hidden: nextHidden });
        renderMenuModal();
        rerenderCurrentSourceFromMemory();
      });

      const main = el('div', 'mgr-main');
      main.append(
        el('div', 'mgr-name', menu.title),
        el('div', 'mgr-meta', menu.group || '默认分类')
      );

      const ops = el('div', 'mgr-ops');
      const topBtn = el('button', 'mgr-op-btn', '⤒');
      topBtn.type = 'button';
      topBtn.disabled = idx <= 0;
      topBtn.addEventListener('click', () => {
        const nextOrder = [menu.id, ...fullOrder.filter((id) => id !== menu.id)];
        setMenuPref(currentSourceId, currentPlatform, { order: nextOrder, hidden: pref.hidden });
        renderMenuModal();
        rerenderCurrentSourceFromMemory();
      });

      const upBtn = el('button', 'mgr-op-btn', '↑');
      upBtn.type = 'button';
      upBtn.disabled = idx <= 0;
      upBtn.addEventListener('click', () => {
        const nextOrder = fullOrder.slice();
        if (moveInArray(nextOrder, menu.id, -1)) {
          setMenuPref(currentSourceId, currentPlatform, { order: nextOrder, hidden: pref.hidden });
          renderMenuModal();
          rerenderCurrentSourceFromMemory();
        }
      });

      const downBtn = el('button', 'mgr-op-btn', '↓');
      downBtn.type = 'button';
      downBtn.disabled = idx >= fullOrder.length - 1;
      downBtn.addEventListener('click', () => {
        const nextOrder = fullOrder.slice();
        if (moveInArray(nextOrder, menu.id, 1)) {
          setMenuPref(currentSourceId, currentPlatform, { order: nextOrder, hidden: pref.hidden });
          renderMenuModal();
          rerenderCurrentSourceFromMemory();
        }
      });

      ops.append(topBtn, upBtn, downBtn);
      row.append(toggle, main, ops);
      listEl.appendChild(row);
    });
  }

  function rerenderCurrentSourceFromMemory() {
    if (!currentSourceId || currentRawMenus.length === 0) return;
    const seq = beginLoad('');
    applyLoadedMenus(currentSourceId, currentPlatform, currentRawMenus, seq, false);
  }

  // ---------- 完整榜单 ----------

  function openList(menu) {
    list.menu = menu;
    list.page = 1;
    list.rank = 0;
    list.seq++;
    const source = allSources.find((s) => s.id === currentSourceId);
    $('listTitle').textContent = menu.title;
    $('listSub').textContent = [source ? source.name : '', menu.group || ''].filter(Boolean).join(' · ');
    $('listGrid').replaceChildren();
    homeView.hidden = true;
    listView.hidden = false;
    window.scrollTo(0, 0);
    syncNav();
    loadListPage();
  }

  async function loadListPage() {
    const seq = list.seq;
    const statusNode = $('listStatus');
    const more = $('btnMore');
    more.hidden = true;
    statusNode.textContent = '加载中…';
    let page;
    try {
      page = await qy.source.explore(currentSourceId, list.menu.id, list.page);
    } catch (e) {
      if (seq === list.seq) statusNode.textContent = e && e.message ? e.message : '加载失败';
      return;
    }
    if (seq !== list.seq) return;
    const items = (page && page.items) || [];
    const grid = $('listGrid');
    for (const item of items) {
      const rank = ++list.rank;
      const card = el('button', 'grid-card');
      card.type = 'button';
      card.append(coverNode(item, rank), el('div', 'name', item.name), el('div', 'author', item.author));
      card.addEventListener('click', () => showSheet(item, rank, list.menu.title));
      grid.appendChild(card);
    }
    statusNode.textContent = items.length === 0
      ? ((page && page.notice) || (list.page === 1 ? '暂无内容' : '没有更多了'))
      : '';
    if (items.length > 0) {
      list.page++;
      more.hidden = false;
    }
  }

  function closeList() {
    list.seq++;
    listView.hidden = true;
    homeView.hidden = false;
    syncNav();
  }

  // ---------- 书籍卡片 ----------

  function showSheet(item, rank, menuTitle) {
    sheetItem = item;
    const cover = $('sheetCover');
    const blur = $('sheetCoverBlur');
    cover.hidden = !item.coverUrl;
    cover.src = item.coverUrl || '';
    blur.style.backgroundImage = item.coverUrl
      ? 'url("' + item.coverUrl.replace(/"/g, '%22') + '")'
      : 'none';
    $('sheetName').textContent = item.name;
    $('sheetAuthor').textContent = item.author || '';
    $('sheetSource').textContent = item.sourceName || '';
    const tags = $('sheetTags');
    tags.replaceChildren();
    const tagTexts = ['#' + rank + ' ' + menuTitle];
    for (const t of String(item.kind || '').split(/[,，\s]+/)) if (t) tagTexts.push(t);
    if (item.status) tagTexts.push(item.status);
    if (item.wordCount) tagTexts.push(item.wordCount);
    for (const t of tagTexts.slice(0, 6)) tags.appendChild(el('span', '', t));
    const intro = $('sheetIntro');
    intro.textContent = item.intro || item.latestChapter || '暂无简介';
    intro.classList.add('clamp');
    $('sheetExpand').hidden = !item.intro || item.intro.length < 60;
    $('sheetMask').hidden = false;
    syncNav();
  }

  function hideSheet() {
    $('sheetMask').hidden = true;
    sheetItem = null;
    syncNav();
  }

  // ---------- 事件绑定 ----------

  $('sheetExpand').addEventListener('click', () => {
    $('sheetIntro').classList.remove('clamp');
    $('sheetExpand').hidden = true;
  });
  $('sheetClose').addEventListener('click', hideSheet);
  $('sheetMask').addEventListener('click', (e) => { if (e.target === $('sheetMask')) hideSheet(); });

  $('btnSourceMgr').addEventListener('click', openSourceModal);
  $('sourceModalClose').addEventListener('click', closeSourceModal);
  $('sourceModal').addEventListener('click', (e) => { if (e.target === $('sourceModal')) closeSourceModal(); });
  $('sourceSearchInput').addEventListener('input', (e) => {
    sourceModalSearch = e.target.value || '';
    renderSourceModal();
  });
  $('btnShowAllSources').addEventListener('click', () => {
    sourcePrefs.hidden = [];
    saveSourcePrefs();
    renderSourceModal();
    applySourcePrefsToHome();
  });
  $('btnResetSources').addEventListener('click', () => {
    sourcePrefs = { order: [], hidden: [] };
    saveSourcePrefs();
    renderSourceModal();
    applySourcePrefsToHome();
    toast('已恢复默认源站顺序');
  });

  btnMenuMgr.addEventListener('click', openMenuModal);
  $('menuModalClose').addEventListener('click', closeMenuModal);
  $('menuModal').addEventListener('click', (e) => { if (e.target === $('menuModal')) closeMenuModal(); });
  $('btnShowAllMenus').addEventListener('click', () => {
    const pref = getMenuPref(currentSourceId, currentPlatform);
    setMenuPref(currentSourceId, currentPlatform, { order: pref.order, hidden: [] });
    renderMenuModal();
    rerenderCurrentSourceFromMemory();
  });
  $('btnResetMenus').addEventListener('click', () => {
    setMenuPref(currentSourceId, currentPlatform, { order: [], hidden: [] });
    renderMenuModal();
    rerenderCurrentSourceFromMemory();
    toast('已恢复默认榜单顺序');
  });

  btnLayoutToggle.addEventListener('click', () => {
    layoutMode = layoutMode === 'grid' ? 'strip' : 'grid';
    kvSetJson(KV_LAYOUT, layoutMode);
    updateLayoutButton();
    rerenderCurrentSourceFromMemory();
    toast(layoutMode === 'grid' ? '已切换为四列封面网格' : '已切换为横向封面条');
  });

  // openBook / openSearch 要求在点击回调里直接调用（宿主校验用户手势）。
  $('sheetOpen').addEventListener('click', () => {
    if (!sheetItem) return;
    qy.source.openBook(sheetItem.id).then(hideSheet).catch((e) => toast(e && e.message ? e.message : '打开失败'));
  });
  $('sheetSearch').addEventListener('click', () => {
    if (!sheetItem) return;
    qy.source.openSearch(sheetItem.name).then(hideSheet).catch((e) => toast(e && e.message ? e.message : '搜索失败'));
  });

  $('btnBack').addEventListener('click', closeList);
  $('btnMore').addEventListener('click', loadListPage);

  function refresh() {
    if (!$('sheetMask').hidden) hideSheet();
    if (!$('sourceModal').hidden) closeSourceModal();
    if (!$('menuModal').hidden) closeMenuModal();
    if (!listView.hidden) closeList();
    init(true);
  }
  $('btnRefresh').addEventListener('click', refresh);

  if (nav) {
    nav.onBack(() => {
      if (!$('sheetMask').hidden) hideSheet();
      else if (!$('sourceModal').hidden) closeSourceModal();
      else if (!$('menuModal').hidden) closeMenuModal();
      else if (!listView.hidden) closeList();
    });
    nav.onRefresh(refresh);
  }

  init(false);
})();
