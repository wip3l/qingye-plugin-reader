(function () {
  'use strict';

  const qy = window.qingye;
  const LAST_SOURCE_KEY = 'last_source_id';
  const MAX_SECTIONS = 8;
  const STRIP_SIZE = 12;
  const HERO_SIZE = 6;

  const $ = (id) => document.getElementById(id);
  const homeView = $('homeView');
  const listView = $('listView');
  const statusEl = $('status');
  const sectionsEl = $('sections');
  const chipsEl = $('sourceChips');
  const tabsEl = $('tabChips');
  const heroEl = $('hero');
  const heroTrack = $('heroTrack');
  const heroDots = $('heroDots');

  let sources = [];
  let currentSourceId = '';
  let loadSeq = 0;
  let heroTimer = 0;
  let sheetItem = null;
  let sectionObserver = null;
  const list = { menu: null, page: 1, seq: 0, rank: 0 };

  // 宿主导航协作（旧版宿主没有这些接口时静默跳过）
  const nav = qy && qy.ui && typeof qy.ui.setNavigation === 'function' ? qy.ui : null;

  function syncNav() {
    if (!nav) return;
    const inList = !listView.hidden;
    nav.setNavigation({
      title: inList && list.menu ? list.menu.title : '',
      canGoBack: inList || !$('sheetMask').hidden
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

  /** 封面：宿主代理地址只能在本面板里加载；没有封面或加载失败时显示书名占位。 */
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
    if (rank) box.appendChild(el('span', 'badge', rank));
    return box;
  }

  // ---------- 书源 ----------

  async function init() {
    if (!qy || !qy.source || typeof qy.source.list !== 'function') {
      statusEl.textContent = '当前应用版本不支持 source.read，请升级后再试';
      return;
    }
    statusEl.textContent = '正在读取书源…';
    try {
      const all = await qy.source.list();
      sources = (all || []).filter((s) => s.canExplore);
    } catch (e) {
      statusEl.textContent = e && e.message ? e.message : '读取书源失败';
      return;
    }
    if (sources.length === 0) {
      statusEl.textContent = '没有可浏览发现的书源，请先在书源管理里启用带「发现」的书源';
      chipsEl.replaceChildren();
      sectionsEl.replaceChildren();
      heroEl.hidden = true;
      return;
    }
    let saved = '';
    try { saved = String((await qy.kv.get(LAST_SOURCE_KEY)) || ''); } catch (_) {}
    const initial = sources.some((s) => s.id === saved) ? saved : sources[0].id;
    renderChips(initial);
    selectSource(initial);
  }

  function renderChips(activeId) {
    chipsEl.replaceChildren();
    for (const source of sources) {
      const chip = el('button', 'chip' + (source.id === activeId ? ' on' : ''), source.name);
      chip.addEventListener('click', () => {
        if (source.id === currentSourceId) return;
        renderChips(source.id);
        selectSource(source.id);
      });
      chipsEl.appendChild(chip);
    }
  }

  async function selectSource(sourceId) {
    currentSourceId = sourceId;
    qy.kv.set(LAST_SOURCE_KEY, sourceId).catch(() => {});
    tabsEl.hidden = true;
    tabsEl.replaceChildren();
    const seq = beginLoad('正在读取发现菜单…');
    // 先读平台：聚合榜单书源的「平台 / 来源」决定了菜单是哪一家的榜单。
    let filters = [];
    try {
      filters = await qy.source.exploreFilters(sourceId);
    } catch (_) {
      filters = [];
    }
    if (seq !== loadSeq) return;
    await loadMenus(sourceId, seq, (filters || []).find((f) => f.kind === 'platform') || null);
  }

  function beginLoad(text) {
    const seq = ++loadSeq;
    if (sectionObserver) sectionObserver.disconnect();
    sectionsEl.replaceChildren();
    resetHero();
    statusEl.hidden = false;
    statusEl.textContent = text;
    return seq;
  }

  async function loadMenus(sourceId, seq, platform) {
    let menus = [];
    try {
      menus = await qy.source.exploreMenus(sourceId);
    } catch (e) {
      if (seq === loadSeq) statusEl.textContent = e && e.message ? e.message : '读取发现菜单失败';
      return;
    }
    if (seq !== loadSeq) return;
    if (!menus || menus.length === 0) {
      statusEl.textContent = '这个书源没有发现菜单';
      renderTabs(platform, [], null);
      return;
    }
    statusEl.hidden = true;
    renderTabs(platform, menus, seq);
    renderSections(menus.slice(0, MAX_SECTIONS), seq);
  }

  // ---------- 平台 / 分组标签 ----------

  /**
   * 书源带平台选择时，标签就是平台（切换会执行书源脚本，换一整套菜单）；
   * 否则菜单有两个以上分组（男频 / 女频 …）时，按分组在本地筛选分区。
   */
  function renderTabs(platform, menus, seq) {
    tabsEl.replaceChildren();
    if (platform && platform.options.length > 1) {
      for (const option of platform.options) {
        const tab = el('button', 'chip' + (option === platform.selected ? ' on' : ''), option);
        tab.addEventListener('click', () => switchPlatform(platform, option));
        tabsEl.appendChild(tab);
      }
      tabsEl.hidden = false;
      return;
    }
    const groups = [];
    for (const menu of menus) if (menu.group && !groups.includes(menu.group)) groups.push(menu.group);
    if (groups.length < 2 || seq === null) {
      tabsEl.hidden = true;
      return;
    }
    const addTab = (label, filter) => {
      const tab = el('button', 'chip' + (label === '全部' ? ' on' : ''), label);
      tab.addEventListener('click', () => {
        Array.from(tabsEl.children).forEach((node) => node.classList.toggle('on', node === tab));
        const picked = filter ? menus.filter((m) => m.group === filter) : menus;
        const nextSeq = beginLoad('');
        statusEl.hidden = true;
        renderSections(picked.slice(0, MAX_SECTIONS), nextSeq);
      });
      tabsEl.appendChild(tab);
    };
    addTab('全部', '');
    for (const group of groups) addTab(group, group);
    tabsEl.hidden = false;
  }

  function switchPlatform(platform, option) {
    if (option === platform.selected) return;
    const sourceId = currentSourceId;
    Array.from(tabsEl.children).forEach((node) => {
      node.disabled = true;
      node.classList.toggle('on', node.textContent === option);
    });
    const seq = beginLoad('正在切换到 ' + option + '…');
    // setExploreFilter 要求在点击回调里直接调用（宿主校验用户手势），所以不能先 await 别的。
    qy.source.setExploreFilter(sourceId, platform.title, option).then((filters) => {
      if (seq !== loadSeq) return;
      const next = (filters || []).find((f) => f.kind === 'platform') || platform;
      return loadMenus(sourceId, seq, next);
    }).catch((e) => {
      if (seq !== loadSeq) return;
      toast(e && e.message ? e.message : '切换失败');
      loadMenus(sourceId, seq, platform);
    });
  }

  // ---------- 分区 ----------

  function renderSections(menus, seq) {
    sectionObserver = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        sectionObserver.unobserve(entry.target);
        loadSection(entry.target, seq);
      }
    }, { rootMargin: '400px 0px' });

    menus.forEach((menu, index) => {
      const section = el('section', 'section');
      section._menu = menu;
      section._index = index;
      const head = el('div', 'section-head');
      const title = el('div', 'section-title', menu.title);
      const source = sources.find((s) => s.id === currentSourceId);
      if (menu.group || source) title.appendChild(el('small', '', '· ' + (menu.group || source.name)));
      const more = el('button', 'section-more', '查看榜单 ›');
      more.addEventListener('click', () => openList(menu));
      head.append(title, more);
      section.append(head, el('div', 'skeleton'));
      sectionsEl.appendChild(section);
      sectionObserver.observe(section);
    });
  }

  async function loadSection(section, seq) {
    const menu = section._menu;
    let page;
    try {
      page = await qy.source.explore(currentSourceId, menu.id, 1);
    } catch (e) {
      if (seq !== loadSeq) return;
      section.querySelector('.skeleton').replaceWith(el('div', 'status', e && e.message ? e.message : '加载失败'));
      return;
    }
    if (seq !== loadSeq) return;
    const items = (page && page.items) || [];
    const body = document.createElement('div');
    if (items.length === 0) {
      body.appendChild(el('div', 'status', (page && page.notice) || '暂无内容'));
    } else {
      const top = items[0];
      const lead = el('button', 'lead');
      const text = el('div', '');
      text.append(el('div', 'name', top.name), el('div', 'author', top.author || top.kind));
      lead.append(el('span', 'rank', '1'), text);
      lead.addEventListener('click', () => showSheet(top, 1, menu.title));
      body.appendChild(lead);

      const strip = el('div', 'strip');
      items.slice(0, STRIP_SIZE).forEach((item, i) => {
        const card = el('button', 'cover-card');
        card.append(coverNode(item, i + 1), el('div', 'name', item.name));
        card.addEventListener('click', () => showSheet(item, i + 1, menu.title));
        strip.appendChild(card);
      });
      body.appendChild(strip);
      if (section._index === 0) fillHero(items.slice(0, HERO_SIZE), menu.title);
    }
    section.querySelector('.skeleton').replaceWith(body);
  }

  // ---------- 轮播 ----------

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
      const bg = el('div', 'bg');
      if (item.coverUrl) bg.style.backgroundImage = 'url("' + item.coverUrl.replace(/"/g, '%22') + '")';
      const inner = el('div', 'inner');
      const text = el('div', 'text');
      text.append(el('div', 'name', item.name), el('div', 'author', item.author), el('div', 'menu', menuTitle + ' · 第 ' + (i + 1) + ' 名'));
      inner.appendChild(text);
      if (item.coverUrl) {
        const img = document.createElement('img');
        img.alt = '';
        img.src = item.coverUrl;
        img.addEventListener('error', () => img.remove());
        inner.appendChild(img);
      }
      card.append(bg, inner);
      card.addEventListener('click', () => showSheet(item, i + 1, menuTitle));
      heroTrack.appendChild(card);
      heroDots.appendChild(el('span', i === 0 ? 'on' : ''));
    });
    heroEl.hidden = false;
    heroTimer = setInterval(() => {
      if (!listView.hidden || !$('sheetMask').hidden) return;
      const width = heroTrack.clientWidth;
      const next = Math.round(heroTrack.scrollLeft / width) + 1;
      heroTrack.scrollTo({ left: next >= items.length ? 0 : next * width, behavior: 'smooth' });
    }, 5000);
  }

  heroTrack.addEventListener('scroll', () => {
    const index = Math.round(heroTrack.scrollLeft / Math.max(1, heroTrack.clientWidth));
    Array.from(heroDots.children).forEach((dot, i) => dot.classList.toggle('on', i === index));
  }, { passive: true });

  // ---------- 完整榜单 ----------

  function openList(menu) {
    list.menu = menu;
    list.page = 1;
    list.rank = 0;
    list.seq++;
    $('listTitle').textContent = menu.title;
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
      card.append(coverNode(item, rank), el('div', 'name', item.name), el('div', 'author', item.author));
      card.addEventListener('click', () => showSheet(item, rank, list.menu.title));
      grid.appendChild(card);
    }
    statusNode.textContent = items.length === 0 ? ((page && page.notice) || (list.page === 1 ? '暂无内容' : '没有更多了')) : '';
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
    cover.hidden = !item.coverUrl;
    cover.src = item.coverUrl || '';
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

  $('sheetExpand').addEventListener('click', () => {
    $('sheetIntro').classList.remove('clamp');
    $('sheetExpand').hidden = true;
  });
  $('sheetClose').addEventListener('click', hideSheet);
  $('sheetMask').addEventListener('click', (e) => { if (e.target === $('sheetMask')) hideSheet(); });

  // openBook / openSearch 都要求在点击回调里直接调用（宿主校验用户手势）。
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
    if (!listView.hidden) closeList();
    init();
  }
  $('btnRefresh').addEventListener('click', refresh);

  if (nav) {
    // 宿主的返回按钮 / 系统返回手势：先关书籍卡片，再退出完整榜单。
    nav.onBack(() => {
      if (!$('sheetMask').hidden) hideSheet();
      else if (!listView.hidden) closeList();
    });
    // 宿主菜单里的「刷新」只重新拉数据，不整页重载。
    nav.onRefresh(refresh);
  }

  init();
})();
