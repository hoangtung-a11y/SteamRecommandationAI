(() => {
  const numFmt = new Intl.NumberFormat('vi-VN');
  const PRIORITY_SHELF_TAGS = [
    'Action',
    'Adventure',
    'RPG',
    'Strategy',
    'Simulation',
    'Casual',
    'Puzzle',
    'Horror',
    'Shooter',
    'Survival',
    'Open World',
    'Racing',
    'Sports',
  ];
  const MODE_LABELS = {
    auto: 'Tự động',
    content: 'Theo nội dung',
    hybrid: 'Kết hợp (Hybrid)',
    popularity: 'Theo độ phổ biến',
  };

  const state = {
    health: null,
    genres: [],
    selectedGenres: new Set(),
    filters: { maxPrice: null, platforms: [], mode: 'auto' },
    turns: [],
    activeTurnId: null,
    recCache: new Map(),
    shelfCache: new Map(),
    shelfTags: [],
    activeGenreTag: '',
    heroGames: [],
    heroIndex: 0,
    prevRoute: null,
    currentRoute: null,
    homeInitialized: false,
  };

  const el = {
    navLinks: document.querySelectorAll('.topnav-link'),
    views: document.querySelectorAll('section[data-view]'),
    topbarSearchForm: document.getElementById('topbar-search-form'),
    topbarSearchInput: document.getElementById('topbar-search-input'),
    // Home
    heroMedia: document.getElementById('hero-media'),
    heroSubtitle: document.getElementById('hero-subtitle'),
    heroSearchForm: document.getElementById('hero-search-form'),
    heroSearchInput: document.getElementById('hero-search-input'),
    heroAside: document.getElementById('hero-aside'),
    heroSpotlight: document.getElementById('hero-spotlight'),
    heroThumbs: document.getElementById('hero-thumbs'),
    shelfTabs: document.getElementById('shelf-tabs'),
    shelfPanel: document.getElementById('shelf-panel'),
    shelfFooter: document.getElementById('shelf-footer'),
    homeFooterInfo: document.getElementById('home-footer-info'),
    // Finder
    finderForm: document.getElementById('finder-form'),
    finderInput: document.getElementById('finder-input'),
    finderError: document.getElementById('finder-error'),
    finderSubmit: document.getElementById('finder-submit'),
    newSessionBtn: document.getElementById('new-session-btn'),
    threadList: document.getElementById('thread-list'),
    ddGenres: document.getElementById('dd-genres'),
    ddGenresLabel: document.getElementById('dd-genres-label'),
    genreDdSearch: document.getElementById('genre-dd-search'),
    genreDdList: document.getElementById('genre-dd-list'),
    ddPrice: document.getElementById('dd-price'),
    ddPriceLabel: document.getElementById('dd-price-label'),
    ddPlatforms: document.getElementById('dd-platforms'),
    ddPlatformsLabel: document.getElementById('dd-platforms-label'),
    ddMode: document.getElementById('dd-mode'),
    ddModeLabel: document.getElementById('dd-mode-label'),
    applyFiltersBtn: document.getElementById('apply-filters-btn'),
    selectedGenresBar: document.getElementById('selected-genres-bar'),
    results: document.getElementById('results'),
    // Detail
    detailContent: document.getElementById('detail-content'),
  };

  function esc(val) {
    return String(val ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  async function fetchJSON(url, opts) {
    let res;
    try {
      res = await fetch(url, opts);
    } catch {
      throw new Error('Không kết nối được máy chủ');
    }
    let data = {};
    try {
      data = await res.json();
    } catch {
      data = {};
    }
    if (!res.ok) {
      throw new Error(data.error || `Lỗi máy chủ (${res.status})`);
    }
    return data;
  }

  function fmtInt(n) {
    return numFmt.format(Number(n) || 0);
  }

  function fmtPrice(val) {
    const num = Number(val || 0);
    return num === 0 ? 'Miễn phí' : `$${num.toFixed(2)}`;
  }

  function fmtDate(str) {
    if (!str) return '—';
    const d = new Date(str);
    if (Number.isNaN(d.getTime())) return str;
    return d.toLocaleDateString('vi-VN', { timeZone: 'UTC' });
  }

  function ratingTone(label) {
    const l = String(label || '').toLowerCase();
    if (l.includes('positive')) return 'pos';
    if (l.includes('mixed')) return 'mix';
    return 'neg';
  }

  function steamAsset(appId, file) {
    return `https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/${appId}/${file}`;
  }

  function iconHTML(name, cls = '') {
    return `<svg class="icon ${cls}" aria-hidden="true"><use href="/static/img/icons.svg#${name}" /></svg>`;
  }

  function mediaHTML({ srcs, alt, w, h, ratioClass = 'ratio-header', title = '', priority = false }) {
    const primary = srcs[0] || '';
    const fallbacks = srcs.slice(1).join('|');
    const loadingAttr = priority ? 'fetchpriority="high"' : 'loading="lazy"';
    return `
      <div class="media ${ratioClass}">
        <img src="${esc(primary)}" alt="${esc(alt)}" width="${w}" height="${h}" ${loadingAttr} decoding="async" data-fallback="${esc(fallbacks)}" />
        <div class="media-fallback" aria-hidden="true">
          ${iconHTML('i-image-off')}
          ${title ? `<span>${esc(title)}</span>` : ''}
        </div>
      </div>
    `;
  }

  function meterHTML(percent, tone = '') {
    const filled = Math.max(0, Math.min(10, Math.round(Number(percent || 0) / 10)));
    const cls = tone ? `meter meter--${tone}` : 'meter';
    let cells = '';
    for (let i = 0; i < 10; i += 1) {
      cells += `<i${i < filled ? ' class="on"' : ''}></i>`;
    }
    return `<div class="${cls}" aria-hidden="true">${cells}</div>`;
  }

  function tagsHTML(tags, matched = [], limit = 5) {
    const mSet = new Set((matched || []).map((t) => String(t).toLowerCase()));
    const list = limit ? (tags || []).slice(0, limit) : tags || [];
    return list
      .map((t) => `<span class="tag${mSet.has(String(t).toLowerCase()) ? ' is-match' : ''}">${esc(t)}</span>`)
      .join('');
  }

  function priceHTML(game) {
    const isFree = Number(game.price_final) === 0;
    const oldHtml =
      Number(game.discount) > 0 && Number(game.price_original) > Number(game.price_final)
        ? `<span class="price-old">$${Number(game.price_original).toFixed(2)}</span><span class="price-discount">-${Math.round(game.discount)}%</span>`
        : '';
    return `<span class="price-group">${oldHtml}<span class="${isFree ? 'price-free' : ''}">${esc(fmtPrice(game.price_final))}</span></span>`;
  }

  function ratingHTML(game) {
    const tone = ratingTone(game.rating);
    return `<span class="rating rating--${tone}"><span class="rating-dot" aria-hidden="true"></span><span>${esc(game.rating || 'Chưa xếp hạng')}</span></span>`;
  }

  // Global image fallback handler (no inline onerror)
  document.addEventListener(
    'error',
    (e) => {
      const img = e.target;
      if (!(img instanceof HTMLImageElement)) return;
      const queue = (img.dataset.fallback || '').split('|').filter(Boolean);
      if (queue.length > 0) {
        img.dataset.fallback = queue.slice(1).join('|');
        img.src = queue[0];
      } else {
        img.closest('.media')?.classList.add('is-missing');
      }
    },
    true
  );

  // Dropdown management
  const allDropdowns = Array.from(document.querySelectorAll('details.dd'));
  allDropdowns.forEach((dd) => {
    dd.addEventListener('toggle', () => {
      if (dd.open) {
        allDropdowns.forEach((other) => {
          if (other !== dd && other.open) other.open = false;
        });
      }
    });
  });

  document.addEventListener('click', (e) => {
    allDropdowns.forEach((dd) => {
      if (dd.open && !dd.contains(e.target)) {
        dd.open = false;
      }
    });
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      allDropdowns.forEach((dd) => {
        if (dd.open) dd.open = false;
      });
    }
  });

  // Hash Router
  function parseHash() {
    const raw = window.location.hash || '#/';
    const cleaned = raw.startsWith('#') ? raw.slice(1) : raw;
    const qIdx = cleaned.indexOf('?');
    const path = qIdx >= 0 ? cleaned.slice(0, qIdx) : cleaned;
    const queryStr = qIdx >= 0 ? cleaned.slice(qIdx + 1) : '';
    const params = new URLSearchParams(queryStr);

    if (path === '/tim-game') {
      return { view: 'finder', id: null, params };
    }
    const gameMatch = path.match(/^\/game\/(\d+)$/);
    if (gameMatch) {
      return { view: 'detail', id: Number(gameMatch[1]), params };
    }
    return { view: 'home', id: null, params };
  }

  function applyRoute(route) {
    state.prevRoute = state.currentRoute;
    state.currentRoute = route;

    el.views.forEach((sec) => {
      sec.hidden = sec.dataset.view !== route.view;
    });

    el.navLinks.forEach((link) => {
      const isMatch = link.dataset.nav === route.view;
      link.classList.toggle('is-active', isMatch);
      if (isMatch) link.setAttribute('aria-current', 'page');
      else link.removeAttribute('aria-current');
    });

    el.topbarSearchForm.hidden = route.view === 'finder';

    if (route.view === 'home') {
      initHome();
      window.scrollTo(0, 0);
    } else if (route.view === 'finder') {
      handleFinderRoute(route);
      window.scrollTo(0, 0);
    } else if (route.view === 'detail') {
      window.scrollTo(0, 0);
      loadGameDetail(route.id);
    }

    const activeSection = document.querySelector(`section[data-view="${route.view}"]`);
    const heading = activeSection?.querySelector('h1[tabindex="-1"], h2[tabindex="-1"]');
    if (heading) {
      heading.focus({ preventScroll: true });
    }
  }

  window.addEventListener('hashchange', () => {
    applyRoute(parseHash());
  });

  // Health & Genres bootstrap
  async function loadCoreMetadata() {
    const [healthRes, genresRes] = await Promise.allSettled([
      fetchJSON('/api/health'),
      fetchJSON('/api/genres?limit=40'),
    ]);

    if (healthRes.status === 'fulfilled') {
      state.health = healthRes.value;
      const m = state.health.model || {};
      if (m.loaded) {
        const countStr = fmtInt(m.games_count);
        el.heroSubtitle.textContent = `Nhập thể loại, cảm giác chơi hoặc tên một game bạn thích. Hệ thống so khớp với ${countStr} game trên Steam và nói rõ lý do cho từng gợi ý.`;
        el.homeFooterInfo.textContent = `SteamPulse AI · Dữ liệu Steam: ${countStr} game · Mô hình ${m.active_version} (${m.default_mode})`;
      } else {
        el.homeFooterInfo.textContent = 'SteamPulse AI · Mô hình chưa sẵn sàng';
      }
    } else {
      el.homeFooterInfo.textContent = 'Chưa kết nối được máy chủ mô hình';
    }

    if (genresRes.status === 'fulfilled') {
      state.genres = genresRes.value.genres || [];
      renderGenreDropdownList('');
    }
  }

  // HOME VIEW
  async function initHome() {
    if (state.homeInitialized) return;
    state.homeInitialized = true;

    if (state.genres.length === 0) {
      try {
        const gData = await fetchJSON('/api/genres?limit=40');
        state.genres = gData.genres || [];
        renderGenreDropdownList('');
      } catch {
        // handled below
      }
    }

    buildShelfTabs();
    loadHeroGames();
  }

  async function loadHeroGames() {
    el.heroAside.hidden = false;
    el.heroSpotlight.innerHTML = `<div class="skel" style="height:24px;width:70%"></div><div class="skel" style="height:16px;width:90%"></div><div class="skel" style="height:18px;width:45%"></div>`;
    el.heroThumbs.innerHTML = '';

    const seedGenres = state.genres.slice(0, 6).map((g) => g.tag);
    if (seedGenres.length === 0) {
      seedGenres.push('Action', 'Adventure', 'RPG', 'Strategy');
    }

    try {
      const data = await fetchJSON('/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: '', genres: seedGenres, mode: 'popularity', top_k: 5 }),
      });
      const list = data.recommendations || [];
      if (list.length === 0) {
        el.heroAside.hidden = true;
        return;
      }
      state.heroGames = list.slice(0, 4);
      state.heroIndex = 0;
      renderHeroSpotlight();
    } catch {
      el.heroAside.hidden = true;
    }
  }

  function renderHeroSpotlight() {
    const game = state.heroGames[state.heroIndex];
    if (!game) return;

    const heroSrcs = [
      steamAsset(game.app_id, 'library_hero.jpg'),
      steamAsset(game.app_id, 'capsule_616x353.jpg'),
      game.steam_image_url,
    ];
    el.heroMedia.innerHTML = mediaHTML({
      srcs: heroSrcs,
      alt: game.title,
      w: 1920,
      h: 620,
      ratioClass: '',
      title: '',
      priority: true,
    });
    const mediaBox = el.heroMedia.querySelector('.media');
    if (mediaBox) {
      mediaBox.style.width = '100%';
      mediaBox.style.height = '100%';
      mediaBox.style.borderRadius = '0';
    }

    el.heroSpotlight.innerHTML = `
      <span class="spotlight-kicker">Đánh giá cao trên Steam</span>
      <h2 class="spotlight-title">${esc(game.title)}</h2>
      <div class="spotlight-meta">
        ${ratingHTML(game)}
        <span class="num">${game.positive_ratio}% tích cực</span>
        <span class="mono">${esc(fmtPrice(game.price_final))}</span>
      </div>
      <a class="spotlight-link" href="#/game/${game.app_id}">
        <span>Xem chi tiết</span>
        ${iconHTML('i-arrow-right')}
      </a>
    `;

    el.heroThumbs.innerHTML = state.heroGames
      .map(
        (g, idx) => `
        <button type="button" class="hero-thumb-btn" data-hero-idx="${idx}" aria-pressed="${idx === state.heroIndex ? 'true' : 'false'}" aria-label="Xem ${esc(g.title)}">
          ${mediaHTML({
            srcs: [g.steam_image_url],
            alt: g.title,
            w: 112,
            h: 52,
            ratioClass: 'ratio-header',
            title: g.title,
          })}
        </button>
      `
      )
      .join('');
  }

  function buildShelfTabs() {
    const availableMap = new Map(state.genres.map((g) => [g.tag.toLowerCase(), g]));
    const picked = [];
    PRIORITY_SHELF_TAGS.forEach((tag) => {
      const found = availableMap.get(tag.toLowerCase());
      if (found) picked.push(found);
    });
    const finalTags = picked.length >= 5 ? picked.slice(0, 9) : state.genres.slice(0, 9);
    state.shelfTags = finalTags;

    if (finalTags.length === 0) {
      el.shelfTabs.innerHTML = '';
      el.shelfPanel.innerHTML = `
        <div class="state state--error">
          <div class="state-icon">${iconHTML('i-alert', 'icon-18')}</div>
          <h3 class="state-title">Chưa tải được danh sách thể loại</h3>
          <p class="state-desc">Không kết nối được với máy chủ dữ liệu Steam.</p>
          <div class="state-actions">
            <button type="button" class="btn btn-secondary btn-sm js-retry-shelf">Thử lại</button>
          </div>
        </div>
      `;
      return;
    }

    if (!state.activeGenreTag || !finalTags.some((g) => g.tag === state.activeGenreTag)) {
      state.activeGenreTag = finalTags[0].tag;
    }

    renderShelfTabs();
    loadShelfGenre(state.activeGenreTag);
  }

  function renderShelfTabs() {
    el.shelfTabs.innerHTML = state.shelfTags
      .map((g) => {
        const selected = g.tag === state.activeGenreTag;
        return `
          <button
            type="button"
            class="shelf-tab"
            role="tab"
            aria-selected="${selected ? 'true' : 'false'}"
            tabindex="${selected ? '0' : '-1'}"
            data-shelf-tag="${esc(g.tag)}"
          >
            <span>${esc(g.tag)}</span>
            <span class="shelf-tab-count">${fmtInt(g.count)}</span>
          </button>
        `;
      })
      .join('');
  }

  async function loadShelfGenre(tag) {
    state.activeGenreTag = tag;
    renderShelfTabs();
    el.shelfFooter.innerHTML = `
      <a class="text-link" href="#/tim-game?genre=${encodeURIComponent(tag)}">
        <span>Xem thêm game ${esc(tag)} trong công cụ tìm</span>
        ${iconHTML('i-arrow-right')}
      </a>
    `;

    if (state.shelfCache.has(tag)) {
      renderShelfGames(state.shelfCache.get(tag));
      return;
    }

    el.shelfPanel.innerHTML = `
      <div class="shelf-grid">
        <div class="skel" style="height:360px"></div>
        <div class="skel" style="height:360px"></div>
      </div>
    `;

    try {
      const data = await fetchJSON('/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: '', genres: [tag], mode: 'popularity', top_k: 8 }),
      });
      const list = data.recommendations || [];
      state.shelfCache.set(tag, list);
      if (state.activeGenreTag === tag) {
        renderShelfGames(list);
      }
    } catch (err) {
      if (state.activeGenreTag !== tag) return;
      el.shelfPanel.innerHTML = `
        <div class="state state--error">
          <div class="state-icon">${iconHTML('i-alert', 'icon-18')}</div>
          <h3 class="state-title">Không tải được kệ thể loại ${esc(tag)}</h3>
          <p class="state-desc">${esc(err.message)}</p>
          <div class="state-actions">
            <button type="button" class="btn btn-secondary btn-sm js-retry-shelf">Thử lại</button>
          </div>
        </div>
      `;
    }
  }

  function renderShelfGames(games) {
    if (!games || games.length === 0) {
      el.shelfPanel.innerHTML = `
        <div class="state">
          <h3 class="state-title">Chưa có dữ liệu cho thể loại này</h3>
        </div>
      `;
      return;
    }
    const lead = games[0];
    const rest = games.slice(1, 8);
    const leadYear = lead.date_release ? String(lead.date_release).slice(0, 4) : '';

    const leadHtml = `
      <article class="shelf-lead">
        <a href="#/game/${lead.app_id}">
          ${mediaHTML({
            srcs: [steamAsset(lead.app_id, 'capsule_616x353.jpg'), lead.steam_image_url],
            alt: lead.title,
            w: 616,
            h: 353,
            ratioClass: 'ratio-capsule',
            title: lead.title,
          })}
        </a>
        <h3 class="shelf-lead-title"><a href="#/game/${lead.app_id}">${esc(lead.title)}</a></h3>
        <div class="shelf-lead-meta">
          ${ratingHTML(lead)}
          <span class="num">${lead.positive_ratio}% tích cực</span>
          <span class="num">${fmtInt(lead.user_reviews)} đánh giá</span>
          ${leadYear ? `<span class="mono">${esc(leadYear)}</span>` : ''}
        </div>
        <p class="shelf-lead-desc">${esc(lead.short_description)}</p>
        <div class="shelf-lead-tags">${tagsHTML(lead.tags, [], 4)}</div>
        <div class="shelf-lead-foot">
          ${priceHTML(lead)}
          <a class="text-link" href="#/game/${lead.app_id}">
            <span>Xem chi tiết</span>
            ${iconHTML('i-arrow-right')}
          </a>
        </div>
      </article>
    `;

    const restHtml = `
      <ol class="shelf-rank-list">
        ${rest
          .map(
            (g, i) => `
          <li class="shelf-rank-item">
            <a class="shelf-rank-link" href="#/game/${g.app_id}">
              <span class="shelf-rank-num">0${i + 2}</span>
              ${mediaHTML({
                srcs: [g.steam_image_url],
                alt: g.title,
                w: 120,
                h: 56,
                ratioClass: 'ratio-header',
                title: g.title,
              })}
              <div class="shelf-rank-info">
                <div class="shelf-rank-title">${esc(g.title)}</div>
                <div class="shelf-rank-tags">${esc((g.tags || []).slice(0, 3).join(' · '))}</div>
              </div>
              <div class="shelf-rank-right">
                <div class="shelf-rank-pct">${g.positive_ratio}%</div>
                <div>${esc(fmtPrice(g.price_final))}</div>
              </div>
            </a>
          </li>
        `
          )
          .join('')}
      </ol>
    `;

    el.shelfPanel.innerHTML = `<div class="shelf-grid">${leadHtml}${restHtml}</div>`;
  }

  // FINDER VIEW
  function handleFinderRoute(route) {
    const q = route.params.get('q');
    const genre = route.params.get('genre');

    if (genre) {
      state.selectedGenres.clear();
      state.selectedGenres.add(genre);
      syncFilterControls();
      renderGenreDropdownList(el.genreDdSearch.value);
      history.replaceState(null, '', '#/tim-game');
      submitQuery({ message: '', genres: [genre] });
      return;
    }

    if (q !== null && q.trim() !== '') {
      el.finderInput.value = q;
      autoSizeTextarea();
      history.replaceState(null, '', '#/tim-game');
      submitQuery({ message: q.trim(), genres: Array.from(state.selectedGenres) });
      return;
    }

    renderFinderState();
  }

  function autoSizeTextarea() {
    el.finderInput.style.height = 'auto';
    el.finderInput.style.height = `${Math.min(150, Math.max(54, el.finderInput.scrollHeight))}px`;
  }

  function renderGenreDropdownList(filterText) {
    const q = (filterText || '').trim().toLowerCase();
    const list = state.genres.filter((g) => !q || g.tag.toLowerCase().includes(q));
    if (list.length === 0) {
      el.genreDdList.innerHTML = '<div class="dd-caption">Không tìm thấy thể loại khớp</div>';
      return;
    }
    el.genreDdList.innerHTML = list
      .map((g) => {
        const checked = state.selectedGenres.has(g.tag) ? 'checked' : '';
        return `
          <label class="dd-option">
            <input type="checkbox" class="genre-cb" value="${esc(g.tag)}" ${checked} />
            <span>${esc(g.tag)}</span>
            <span class="dd-count">${fmtInt(g.count)}</span>
          </label>
        `;
      })
      .join('');
  }

  function syncFilterControls() {
    // Price radios
    document.querySelectorAll('input[name="price-filter"]').forEach((r) => {
      r.checked =
        (state.filters.maxPrice === null && r.value === '') ||
        (state.filters.maxPrice !== null && Number(r.value) === state.filters.maxPrice);
    });
    // Platform checkboxes
    document.querySelectorAll('.platform-cb').forEach((cb) => {
      cb.checked = state.filters.platforms.includes(cb.value);
    });
    // Mode radios
    document.querySelectorAll('input[name="mode-filter"]').forEach((r) => {
      r.checked = r.value === state.filters.mode;
    });
    // Genre checkboxes
    document.querySelectorAll('.genre-cb').forEach((cb) => {
      cb.checked = state.selectedGenres.has(cb.value);
    });

    updateToolbarLabels();
    renderSelectedGenresBar();
    updateApplyButtonVisibility();
  }

  function updateToolbarLabels() {
    const gCount = state.selectedGenres.size;
    el.ddGenresLabel.textContent = gCount > 0 ? `Thể loại · ${gCount}` : 'Thể loại';

    if (state.filters.maxPrice === null) el.ddPriceLabel.textContent = 'Giá';
    else if (state.filters.maxPrice === 0) el.ddPriceLabel.textContent = 'Giá: miễn phí';
    else el.ddPriceLabel.textContent = `Giá: dưới $${state.filters.maxPrice}`;

    const pCount = state.filters.platforms.length;
    el.ddPlatformsLabel.textContent = pCount > 0 ? `Nền tảng · ${pCount}` : 'Nền tảng';

    el.ddModeLabel.textContent =
      state.filters.mode === 'auto' ? 'Nâng cao' : `Nâng cao: ${MODE_LABELS[state.filters.mode] || state.filters.mode}`;
  }

  function renderSelectedGenresBar() {
    if (state.selectedGenres.size === 0) {
      el.selectedGenresBar.hidden = true;
      el.selectedGenresBar.innerHTML = '';
      return;
    }
    el.selectedGenresBar.hidden = false;
    el.selectedGenresBar.innerHTML = Array.from(state.selectedGenres)
      .map(
        (tag) => `
        <button type="button" class="chip is-selected js-remove-genre" data-tag="${esc(tag)}" aria-label="Bỏ thể loại ${esc(tag)}">
          <span>${esc(tag)}</span>
          ${iconHTML('i-x')}
        </button>
      `
      )
      .join('');
  }

  function getActiveTurn() {
    return state.turns.find((t) => t.id === state.activeTurnId) || null;
  }

  function filtersDifferFromTurn(turn) {
    if (!turn) return false;
    const p = turn.payload;
    const curGenres = Array.from(state.selectedGenres).sort().join('|');
    const turnGenres = [...(p.genres || [])].sort().join('|');
    const curPlats = [...state.filters.platforms].sort().join('|');
    const turnPlats = [...(p.platforms || [])].sort().join('|');
    return (
      curGenres !== turnGenres ||
      state.filters.maxPrice !== (p.max_price ?? null) ||
      curPlats !== turnPlats ||
      state.filters.mode !== (p.mode || 'auto')
    );
  }

  function updateApplyButtonVisibility() {
    const turn = getActiveTurn();
    el.applyFiltersBtn.hidden = !(turn && filtersDifferFromTurn(turn));
  }

  function renderThreadList() {
    if (state.turns.length === 0) {
      el.threadList.innerHTML = '<li class="thread-empty">Các lần tìm trong phiên sẽ hiện ở đây</li>';
      return;
    }
    el.threadList.innerHTML = state.turns
      .map((t) => {
        let meta = 'Đang tìm…';
        if (t.status === 'done' && t.data) {
          const n = (t.data.recommendations || []).length;
          meta = `${n} kết quả · ${t.data.model_used} · ${t.data.latency_ms ?? 0} ms`;
        } else if (t.status === 'error') {
          meta = 'Lỗi kết nối';
        }
        const active = t.id === state.activeTurnId ? ' is-active' : '';
        return `
          <li>
            <button type="button" class="thread-item-btn${active}" data-turn-id="${t.id}">
              <span class="thread-q">${esc(t.label)}</span>
              <span class="thread-meta">${esc(meta)}</span>
            </button>
          </li>
        `;
      })
      .join('');
  }

  function renderFinderState() {
    renderThreadList();
    updateApplyButtonVisibility();
    const turn = getActiveTurn();

    if (!turn) {
      el.results.innerHTML = `
        <div class="state">
          <div class="state-icon">${iconHTML('i-search', 'icon-18')}</div>
          <h2 class="state-title">Chưa có tìm kiếm nào</h2>
          <p class="state-desc">Nhập mô tả game ở khung bên trái hoặc chọn nhanh một gợi ý dưới đây để xem danh sách đề xuất kèm lý do.</p>
          <div class="state-actions">
            <button class="chip" type="button" data-prompt="game nhập vai thế giới mở cốt truyện hay">Nhập vai thế giới mở</button>
            <button class="chip" type="button" data-prompt="game kinh dị sinh tồn chơi cùng bạn">Kinh dị chơi cùng bạn</button>
            <button class="chip" type="button" data-prompt="tương tự Stardew Valley thư giãn nhẹ nhàng">Giống Stardew Valley</button>
            <button class="chip" type="button" data-prompt="miễn phí bắn súng đồng đội">Bắn súng miễn phí</button>
          </div>
        </div>
      `;
      return;
    }

    if (turn.status === 'loading') {
      el.results.innerHTML = `
        <div class="results-list">
          <div class="skel skel-lead"></div>
          <div class="skel skel-row"></div>
          <div class="skel skel-row"></div>
          <div class="skel skel-row"></div>
        </div>
      `;
      return;
    }

    if (turn.status === 'error') {
      el.results.innerHTML = `
        <div class="state state--error">
          <div class="state-icon">${iconHTML('i-alert', 'icon-18')}</div>
          <h2 class="state-title">Không thể lấy gợi ý</h2>
          <p class="state-desc">${esc(turn.error || 'Không kết nối được máy chủ')}</p>
          <div class="state-actions">
            <button type="button" class="btn btn-secondary btn-sm js-retry">Thử lại</button>
          </div>
        </div>
      `;
      return;
    }

    const data = turn.data;
    const recs = data.recommendations || [];
    const modeUsed = data.model_used || 'hybrid';
    const intent = data.parsed_intent || {};
    const intentTags = [];
    (intent.selected_genres || []).forEach((g) => intentTags.push(g));
    if (intent.anchor_title) intentTags.push(`Tương tự: ${intent.anchor_title}`);
    if (intent.effective_max_price !== null && intent.effective_max_price !== undefined) {
      intentTags.push(Number(intent.effective_max_price) === 0 ? 'Miễn phí' : `Giá ≤ $${intent.effective_max_price}`);
    }
    (intent.effective_platforms || []).forEach((p) => intentTags.push(p));
    if (Array.isArray(intent.expanded_terms) && intent.expanded_terms.length > 0) {
      intentTags.push(`Từ khóa: ${intent.expanded_terms.slice(0, 4).join(', ')}`);
    }

    const intentHtml =
      intentTags.length > 0
        ? `<div class="intent-row"><span class="intent-label">Hệ thống hiểu:</span>${intentTags
            .map((t) => `<span class="tag">${esc(t)}</span>`)
            .join('')}</div>`
        : '';

    const noteHtml =
      data.reply && data.reply.includes('Lưu ý') ? `<p class="reply-note">${esc(data.reply)}</p>` : '';

    const hasActiveFilters =
      state.filters.maxPrice !== null || state.filters.platforms.length > 0 || state.selectedGenres.size > 0;
    const refineHtml = `
      <div class="refine-row" aria-label="Điều chỉnh nhanh">
        <button type="button" class="chip js-refine" data-refine="free" aria-pressed="${state.filters.maxPrice === 0}">Chỉ game miễn phí</button>
        <button type="button" class="chip js-refine" data-refine="p10" aria-pressed="${state.filters.maxPrice === 10}">Dưới $10</button>
        <button type="button" class="chip js-refine" data-refine="p25" aria-pressed="${state.filters.maxPrice === 25}">Dưới $25</button>
        <button type="button" class="chip js-refine" data-refine="deck" aria-pressed="${state.filters.platforms.includes('steam_deck')}">Chạy trên Steam Deck</button>
        ${hasActiveFilters ? '<button type="button" class="chip js-refine" data-refine="clear">Bỏ lọc</button>' : ''}
      </div>
    `;

    const headerHtml = `
      <div class="results-header">
        <div class="results-title-row">
          <h2 class="results-title">Kết quả cho “${esc(turn.label)}”</h2>
          <span class="results-meta">${recs.length} game · ${esc(MODE_LABELS[modeUsed] || modeUsed)} · ${data.latency_ms ?? 0} ms</span>
        </div>
        ${intentHtml}
        ${noteHtml}
      </div>
      ${refineHtml}
    `;

    if (recs.length === 0) {
      el.results.innerHTML = `
        ${headerHtml}
        <div class="state">
          <h3 class="state-title">Không có game khớp toàn bộ điều kiện</h3>
          <p class="state-desc">${esc(data.reply || 'Hãy thử nới lỏng mức giá, nền tảng hoặc bỏ bớt thể loại.')}</p>
          <div class="state-actions">
            <button type="button" class="btn btn-secondary btn-sm js-refine" data-refine="clear-price-plat">Bỏ lọc giá và nền tảng</button>
            <button type="button" class="btn btn-ghost btn-sm js-refine" data-refine="clear-genres">Bỏ chọn thể loại</button>
          </div>
        </div>
      `;
      return;
    }

    const showMatch = modeUsed === 'content' || modeUsed === 'hybrid';
    const lead = recs[0];
    const rest = recs.slice(1);

    el.results.innerHTML = `
      ${headerHtml}
      <div class="results-list">
        ${renderLeadResult(lead, showMatch)}
        ${rest.map((g, idx) => renderRowResult(g, idx + 2, showMatch)).join('')}
      </div>
    `;
  }

  function renderLeadResult(game, showMatch) {
    const year = game.date_release ? String(game.date_release).slice(0, 4) : '';
    const matchHtml = showMatch
      ? `
      <div class="match-box">
        <div class="match-num-row">
          <span class="match-num">${game.match_percent}%</span>
          <span class="match-lbl">phù hợp</span>
        </div>
        ${meterHTML(game.match_percent)}
      </div>
    `
      : '';

    return `
      <article class="result--lead">
        <a href="#/game/${game.app_id}">
          ${mediaHTML({
            srcs: [steamAsset(game.app_id, 'capsule_616x353.jpg'), game.steam_image_url],
            alt: game.title,
            w: 616,
            h: 353,
            ratioClass: 'ratio-capsule',
            title: game.title,
          })}
        </a>
        <div class="result-body">
          <div class="result-top">
            <h3 class="result-title"><a href="#/game/${game.app_id}">${esc(game.title)}</a></h3>
            ${priceHTML(game)}
          </div>
          <div class="result-meta">
            ${ratingHTML(game)}
            <span class="num">${game.positive_ratio}% tích cực</span>
            <span class="num">${fmtInt(game.user_reviews)} đánh giá</span>
            ${year ? `<span class="mono">${esc(year)}</span>` : ''}
          </div>
          <p class="result-desc">${esc(game.short_description)}</p>
          <div class="tag-row">${tagsHTML(game.tags, game.matched_tags, 5)}</div>
          <div class="why-box">
            <span class="why-label">Vì sao gợi ý</span>
            <p class="why-text">${esc(game.explanation)}</p>
          </div>
          <div class="lead-foot">
            ${matchHtml}
            <div class="lead-actions">
              <a class="btn btn-secondary btn-sm" href="#/game/${game.app_id}">Xem chi tiết</a>
              <button type="button" class="btn btn-ghost btn-sm js-similar" data-title="${esc(game.title)}">
                ${iconHTML('i-layers')}
                <span>Tương tự</span>
              </button>
              <a class="btn btn-ghost btn-icon btn-sm" href="${esc(game.steam_store_url)}" target="_blank" rel="noopener noreferrer" aria-label="Mở trên Steam">
                ${iconHTML('i-external')}
              </a>
            </div>
          </div>
        </div>
      </article>
    `;
  }

  function renderRowResult(game, rank, showMatch) {
    const rankStr = String(rank).padStart(2, '0');
    const year = game.date_release ? String(game.date_release).slice(0, 4) : '';
    const matchHtml = showMatch
      ? `
      <div class="match-box">
        <div class="match-num-row">
          <span class="match-num">${game.match_percent}%</span>
          <span class="match-lbl">phù hợp</span>
        </div>
        ${meterHTML(game.match_percent)}
      </div>
    `
      : '';

    return `
      <article class="result">
        <span class="result-rank">${rankStr}</span>
        <a class="result-thumb" href="#/game/${game.app_id}">
          ${mediaHTML({
            srcs: [game.steam_image_url],
            alt: game.title,
            w: 240,
            h: 112,
            ratioClass: 'ratio-header',
            title: game.title,
          })}
        </a>
        <div class="result-body">
          <div class="result-top">
            <h3 class="result-title"><a href="#/game/${game.app_id}">${esc(game.title)}</a></h3>
            ${priceHTML(game)}
          </div>
          <div class="result-meta">
            ${ratingHTML(game)}
            <span class="num">${game.positive_ratio}% tích cực</span>
            <span class="num">${fmtInt(game.user_reviews)} đánh giá</span>
            ${year ? `<span class="mono">${esc(year)}</span>` : ''}
          </div>
          <p class="result-desc">${esc(game.short_description)}</p>
          <div class="tag-row">${tagsHTML(game.tags, game.matched_tags, 5)}</div>
          <div class="why-box">
            <span class="why-label">Vì sao gợi ý</span>
            <p class="why-text">${esc(game.explanation)}</p>
          </div>
        </div>
        <div class="result-side">
          ${matchHtml}
          <div class="result-actions">
            <a class="btn btn-secondary btn-sm" href="#/game/${game.app_id}">Xem chi tiết</a>
            <div class="result-actions-sub">
              <button type="button" class="btn btn-ghost btn-sm js-similar" data-title="${esc(game.title)}">
                ${iconHTML('i-layers')}
                <span>Tương tự</span>
              </button>
              <a class="btn btn-ghost btn-icon btn-sm" href="${esc(game.steam_store_url)}" target="_blank" rel="noopener noreferrer" aria-label="Mở trên Steam">
                ${iconHTML('i-external')}
              </a>
            </div>
          </div>
        </div>
      </article>
    `;
  }

  async function submitQuery({ message, genres, payloadOverride = null }) {
    el.finderError.hidden = true;
    const cleanMsg = (message || '').trim();
    const genreList = Array.isArray(genres) ? genres : Array.from(state.selectedGenres);

    if (!payloadOverride && !cleanMsg && genreList.length === 0) {
      el.finderError.textContent = 'Nhập mô tả hoặc chọn ít nhất một thể loại';
      el.finderError.hidden = false;
      return;
    }

    const payload = payloadOverride || {
      message: cleanMsg,
      genres: genreList,
      top_k: 8,
      mode: state.filters.mode,
      max_price: state.filters.maxPrice,
      platforms: [...state.filters.platforms],
    };

    const label = payload.message || `Thể loại: ${(payload.genres || []).join(', ')}`;
    const turnId = `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const turn = { id: turnId, label, payload, status: 'loading', data: null, error: null };
    state.turns.push(turn);
    state.activeTurnId = turnId;
    el.finderSubmit.disabled = true;
    renderFinderState();

    try {
      const data = await fetchJSON('/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      turn.status = 'done';
      turn.data = data;
      (data.recommendations || []).forEach((item) => {
        state.recCache.set(item.app_id, {
          item,
          label: turn.label,
          model_used: data.model_used,
        });
      });
    } catch (err) {
      turn.status = 'error';
      turn.error = err.message || 'Không kết nối được máy chủ';
    } finally {
      el.finderSubmit.disabled = false;
      if (state.activeTurnId === turnId) {
        renderFinderState();
      } else {
        renderThreadList();
      }
    }
  }

  // DETAIL VIEW
  async function loadGameDetail(appId) {
    el.detailContent.innerHTML = `
      <div class="detail-hero"><div class="skel" style="width:100%;height:100%;border-radius:0"></div></div>
      <div class="container detail-wrap">
        <div class="detail-grid">
          <div class="detail-main"><div class="skel" style="height:260px"></div></div>
          <div class="skel" style="height:360px"></div>
        </div>
      </div>
    `;

    try {
      const data = await fetchJSON(`/api/games/${appId}`);
      renderGameDetail(data.game, data.similar_games || []);
    } catch (err) {
      const is404 = err.message.includes('404') || err.message.toLowerCase().includes('không tìm thấy');
      el.detailContent.innerHTML = `
        <div class="container" style="padding-top:40px;padding-bottom:64px">
          <div class="state ${is404 ? '' : 'state--error'}">
            <div class="state-icon">${iconHTML(is404 ? 'i-search' : 'i-alert', 'icon-18')}</div>
            <h1 class="state-title" tabindex="-1">${is404 ? 'Không tìm thấy game này' : 'Không tải được thông tin game'}</h1>
            <p class="state-desc">${esc(err.message)}</p>
            <div class="state-actions">
              ${is404 ? '' : `<button type="button" class="btn btn-secondary btn-sm js-retry-detail" data-appid="${appId}">Thử lại</button>`}
              <a class="btn btn-primary btn-sm" href="#/">Về trang khám phá</a>
            </div>
          </div>
        </div>
      `;
    }
  }

  function renderGameDetail(game, similarGames) {
    const fromFinder = state.prevRoute?.view === 'finder';
    const backHref = fromFinder ? '#/tim-game' : '#/';
    const backText = fromFinder ? 'Quay lại kết quả' : 'Về trang khám phá';

    const cached = state.recCache.get(game.app_id);
    const showMatchBlock = Boolean(cached);
    const showMatchScore = cached && (cached.model_used === 'content' || cached.model_used === 'hybrid');
    const tone = ratingTone(game.rating);

    const matchSectionHtml = showMatchBlock
      ? `
      <section class="detail-section">
        <h2>Phù hợp với yêu cầu của bạn</h2>
        <div class="panel detail-match-card">
          <div class="intent-label">Từ tìm kiếm “${esc(cached.label)}”</div>
          ${
            showMatchScore
              ? `
            <div class="match-num-row">
              <span class="match-num">${cached.item.match_percent}%</span>
              <span class="match-lbl">phù hợp</span>
            </div>
            ${meterHTML(cached.item.match_percent)}
          `
              : ''
          }
          <p class="why-text">${esc(cached.item.explanation)}</p>
          ${
            (cached.item.matched_tags || []).length > 0
              ? `<div class="tag-row">${tagsHTML(cached.item.matched_tags, cached.item.matched_tags, 8)}</div>`
              : ''
          }
        </div>
      </section>
    `
      : '';

    const similarHtml =
      similarGames.length > 0
        ? `
      <section class="similar-section container">
        <h2 class="section-title">Game tương tự</h2>
        <div class="similar-grid">
          ${similarGames
            .slice(0, 6)
            .map(
              (s) => `
            <a class="similar-card" href="#/game/${s.app_id}">
              ${mediaHTML({
                srcs: [s.steam_image_url],
                alt: s.title,
                w: 460,
                h: 215,
                ratioClass: 'ratio-header',
                title: s.title,
              })}
              <div>
                <div class="similar-title">${esc(s.title)}</div>
                <div class="similar-meta num">${Math.round((s.similarity_score || 0) * 100)}% tương đồng nội dung · ${s.positive_ratio}% tích cực</div>
                <div class="similar-price">${esc(fmtPrice(s.price_final))}</div>
              </div>
            </a>
          `
            )
            .join('')}
        </div>
      </section>
    `
        : '';

    const heroMedia = mediaHTML({
      srcs: [
        steamAsset(game.app_id, 'library_hero.jpg'),
        steamAsset(game.app_id, 'capsule_616x353.jpg'),
        game.steam_image_url,
      ],
      alt: game.title,
      w: 1920,
      h: 620,
      ratioClass: '',
      title: '',
      priority: true,
    });

    el.detailContent.innerHTML = `
      <div class="detail-hero">
        ${heroMedia}
        <div class="detail-hero-scrim" aria-hidden="true"></div>
      </div>

      <div class="container detail-wrap">
        <div class="detail-grid">
          <div class="detail-main">
            <a class="back-link js-back-link" href="${backHref}">
              ${iconHTML('i-arrow-left')}
              <span>${backText}</span>
            </a>

            <h1 class="detail-title" tabindex="-1">${esc(game.title)}</h1>

            <div class="detail-submeta">
              <span>Phát hành: ${esc(fmtDate(game.date_release))}</span>
              <span>·</span>
              <span>${esc((game.platforms || []).join(', ') || 'Chưa rõ nền tảng')}</span>
            </div>

            ${matchSectionHtml}

            <section class="detail-section">
              <h2>Giới thiệu</h2>
              <p class="detail-desc">${esc(game.full_description || 'Steam chưa cung cấp mô tả cho game này.')}</p>
            </section>

            ${
              (game.tags || []).length > 0
                ? `<section class="detail-section"><h2>Thẻ trên Steam</h2><div class="tag-row">${tagsHTML(game.tags, [], 0)}</div></section>`
                : ''
            }
          </div>

          <aside class="detail-aside panel">
            ${mediaHTML({
              srcs: [game.steam_image_url],
              alt: game.title,
              w: 460,
              h: 215,
              ratioClass: 'ratio-header',
              title: game.title,
            })}

            <div class="aside-price">
              ${priceHTML(game)}
            </div>

            <div class="aside-block">
              <span class="aside-label">Đánh giá Steam</span>
              ${ratingHTML(game)}
              ${meterHTML(game.positive_ratio, tone)}
              <span class="num" style="font-size:12px;color:var(--text-2)">${game.positive_ratio}% trong ${fmtInt(game.user_reviews)} đánh giá</span>
              ${
                Number(game.rec_count) > 0
                  ? `<span class="num" style="font-size:12px;color:var(--text-3)">Trong tập dữ liệu: ${fmtInt(game.rec_count)} lượt đánh giá</span>`
                  : ''
              }
            </div>

            <div class="aside-block">
              <span class="aside-label">Nền tảng hỗ trợ</span>
              <span style="font-size:14px;color:var(--text-2)">${esc((game.platforms || []).join(', ') || '—')}</span>
            </div>

            <div class="aside-actions">
              <a class="btn btn-primary btn-lg" href="${esc(game.steam_store_url)}" target="_blank" rel="noopener noreferrer">
                <span>Mở trên Steam</span>
                ${iconHTML('i-external')}
              </a>
              <button type="button" class="btn btn-secondary js-similar" data-title="${esc(game.title)}">
                ${iconHTML('i-layers')}
                <span>Tìm game tương tự</span>
              </button>
            </div>
          </aside>
        </div>
      </div>

      ${similarHtml}
    `;

    const heroMediaInner = el.detailContent.querySelector('.detail-hero .media');
    if (heroMediaInner) {
      heroMediaInner.style.width = '100%';
      heroMediaInner.style.height = '100%';
      heroMediaInner.style.borderRadius = '0';
    }
  }

  // Event wiring
  el.topbarSearchForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const q = el.topbarSearchInput.value.trim();
    if (!q) {
      window.location.hash = '#/tim-game';
      return;
    }
    el.topbarSearchInput.value = '';
    window.location.hash = `#/tim-game?q=${encodeURIComponent(q)}`;
  });

  el.heroSearchForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const q = el.heroSearchInput.value.trim();
    window.location.hash = q ? `#/tim-game?q=${encodeURIComponent(q)}` : '#/tim-game';
  });

  el.finderForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const msg = el.finderInput.value;
    submitQuery({ message: msg, genres: Array.from(state.selectedGenres) });
    if (msg.trim()) {
      el.finderInput.value = '';
      autoSizeTextarea();
    }
  });

  el.finderInput.addEventListener('input', autoSizeTextarea);
  el.finderInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      el.finderForm.requestSubmit();
    }
  });

  el.newSessionBtn.addEventListener('click', () => {
    state.turns = [];
    state.activeTurnId = null;
    el.finderError.hidden = true;
    renderFinderState();
  });

  el.genreDdSearch.addEventListener('input', (e) => {
    renderGenreDropdownList(e.target.value);
  });

  el.genreDdList.addEventListener('change', (e) => {
    const cb = e.target.closest('.genre-cb');
    if (!cb) return;
    if (cb.checked) state.selectedGenres.add(cb.value);
    else state.selectedGenres.delete(cb.value);
    syncFilterControls();
  });

  el.ddPrice.addEventListener('change', (e) => {
    const r = e.target.closest('input[name="price-filter"]');
    if (!r) return;
    state.filters.maxPrice = r.value === '' ? null : Number(r.value);
    syncFilterControls();
  });

  el.ddPlatforms.addEventListener('change', (e) => {
    const cb = e.target.closest('.platform-cb');
    if (!cb) return;
    state.filters.platforms = Array.from(document.querySelectorAll('.platform-cb:checked')).map((x) => x.value);
    syncFilterControls();
  });

  el.ddMode.addEventListener('change', (e) => {
    const r = e.target.closest('input[name="mode-filter"]');
    if (!r) return;
    state.filters.mode = r.value;
    syncFilterControls();
  });

  el.applyFiltersBtn.addEventListener('click', () => {
    const turn = getActiveTurn();
    if (!turn) return;
    submitQuery({ message: turn.payload.message || '', genres: Array.from(state.selectedGenres) });
  });

  el.shelfTabs.addEventListener('keydown', (e) => {
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
    const tabs = Array.from(el.shelfTabs.querySelectorAll('[role="tab"]'));
    const idx = tabs.indexOf(document.activeElement);
    if (idx < 0) return;
    e.preventDefault();
    const nextIdx = e.key === 'ArrowRight' ? (idx + 1) % tabs.length : (idx - 1 + tabs.length) % tabs.length;
    const nextTab = tabs[nextIdx];
    nextTab.focus();
    loadShelfGenre(nextTab.dataset.shelfTag);
  });

  document.addEventListener('click', (e) => {
    const heroThumb = e.target.closest('[data-hero-idx]');
    if (heroThumb) {
      state.heroIndex = Number(heroThumb.dataset.heroIdx);
      renderHeroSpotlight();
      return;
    }

    const shelfTab = e.target.closest('[data-shelf-tag]');
    if (shelfTab) {
      loadShelfGenre(shelfTab.dataset.shelfTag);
      return;
    }

    if (e.target.closest('.js-retry-shelf')) {
      if (state.genres.length === 0) {
        state.homeInitialized = false;
        loadCoreMetadata().then(() => initHome());
      } else {
        loadShelfGenre(state.activeGenreTag);
      }
      return;
    }

    const promptEl = e.target.closest('[data-prompt]');
    if (promptEl) {
      const prompt = promptEl.dataset.prompt;
      if (state.currentRoute?.view === 'finder') {
        el.finderInput.value = prompt;
        autoSizeTextarea();
        submitQuery({ message: prompt, genres: Array.from(state.selectedGenres) });
      } else {
        window.location.hash = `#/tim-game?q=${encodeURIComponent(prompt)}`;
      }
      return;
    }

    const threadBtn = e.target.closest('[data-turn-id]');
    if (threadBtn) {
      state.activeTurnId = threadBtn.dataset.turnId;
      renderFinderState();
      return;
    }

    const removeGenreBtn = e.target.closest('.js-remove-genre');
    if (removeGenreBtn) {
      state.selectedGenres.delete(removeGenreBtn.dataset.tag);
      syncFilterControls();
      renderGenreDropdownList(el.genreDdSearch.value);
      return;
    }

    const simBtn = e.target.closest('.js-similar');
    if (simBtn) {
      const title = simBtn.dataset.title;
      if (state.currentRoute?.view !== 'finder') {
        window.location.hash = '#/tim-game';
      }
      submitQuery({
        message: `Game tương tự ${title}`,
        genres: [],
        payloadOverride: {
          message: `Game tương tự ${title}`,
          genres: [],
          top_k: 8,
          mode: state.filters.mode,
        },
      });
      return;
    }

    const refineBtn = e.target.closest('.js-refine');
    if (refineBtn) {
      const turn = getActiveTurn();
      const action = refineBtn.dataset.refine;
      if (action === 'free') {
        state.filters.maxPrice = state.filters.maxPrice === 0 ? null : 0;
      } else if (action === 'p10') {
        state.filters.maxPrice = state.filters.maxPrice === 10 ? null : 10;
      } else if (action === 'p25') {
        state.filters.maxPrice = state.filters.maxPrice === 25 ? null : 25;
      } else if (action === 'deck') {
        const has = state.filters.platforms.includes('steam_deck');
        state.filters.platforms = has
          ? state.filters.platforms.filter((p) => p !== 'steam_deck')
          : [...state.filters.platforms, 'steam_deck'];
      } else if (action === 'clear') {
        state.filters.maxPrice = null;
        state.filters.platforms = [];
        state.selectedGenres.clear();
      } else if (action === 'clear-price-plat') {
        state.filters.maxPrice = null;
        state.filters.platforms = [];
      } else if (action === 'clear-genres') {
        state.selectedGenres.clear();
      }
      syncFilterControls();
      renderGenreDropdownList(el.genreDdSearch.value);
      if (turn) {
        submitQuery({ message: turn.payload.message || '', genres: Array.from(state.selectedGenres) });
      }
      return;
    }

    if (e.target.closest('.js-retry')) {
      const turn = getActiveTurn();
      if (turn) {
        submitQuery({ message: turn.payload.message || '', genres: turn.payload.genres || [], payloadOverride: turn.payload });
      }
      return;
    }

    const retryDetail = e.target.closest('.js-retry-detail');
    if (retryDetail) {
      loadGameDetail(Number(retryDetail.dataset.appid));
      return;
    }

    const backLink = e.target.closest('.js-back-link');
    if (backLink && state.prevRoute?.view === 'finder') {
      e.preventDefault();
      window.history.back();
    }
  });

  // Boot
  loadCoreMetadata().then(() => {
    if (state.currentRoute?.view === 'home') {
      buildShelfTabs();
    }
  });
  applyRoute(parseHash());
})();
