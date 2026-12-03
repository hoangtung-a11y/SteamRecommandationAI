(() => {
  const FALLBACK_SVG =
    'data:image/svg+xml;utf8,' +
    encodeURIComponent(
      '<svg xmlns="http://www.w3.org/2000/svg" width="460" height="215" viewBox="0 0 460 215">' +
        '<rect width="460" height="215" fill="#0e141c"/>' +
        '<rect x="16" y="16" width="428" height="183" rx="10" fill="none" stroke="#1e293b" stroke-width="2"/>' +
        '<text x="230" y="112" text-anchor="middle" fill="#64748b" font-family="sans-serif" font-size="16">Steam Game Cover</text>' +
      '</svg>'
    );

  const state = {
    allGenres: [],
    selectedGenres: new Set(),
    lastPayload: null,
  };

  const el = {
    statusPill: document.getElementById('model-status-pill'),
    filterRail: document.getElementById('filter-rail'),
    toggleFiltersBtn: document.getElementById('toggle-filters-btn'),
    genreSearch: document.getElementById('genre-search'),
    genreChips: document.getElementById('genre-chips'),
    clearGenresBtn: document.getElementById('clear-genres-btn'),
    priceFilter: document.getElementById('price-filter'),
    modeSelect: document.getElementById('mode-select'),
    chatStream: document.getElementById('chat-stream'),
    chatForm: document.getElementById('chat-form'),
    chatInput: document.getElementById('chat-input'),
    sendBtn: document.getElementById('send-btn'),
    resetChatBtn: document.getElementById('reset-chat-btn'),
    selectedSummary: document.getElementById('selected-summary'),
    modal: document.getElementById('game-detail-modal'),
    modalTitle: document.getElementById('modal-game-title'),
    modalBody: document.getElementById('modal-body'),
    modalCloseBtn: document.getElementById('modal-close-btn'),
  };

  function esc(val) {
    return String(val ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  async function initHealthAndGenres() {
    try {
      const [hRes, gRes] = await Promise.all([fetch('/api/health'), fetch('/api/genres?limit=45')]);
      const health = await hRes.json();
      if (health.model && health.model.loaded) {
        el.statusPill.textContent = `${health.model.games_count.toLocaleString()} games · ${health.model.default_mode} (${health.model.active_version})`;
      } else {
        el.statusPill.textContent = 'Mô hình chưa sẵn sàng';
      }
      const gData = await gRes.json();
      state.allGenres = gData.genres || [];
      renderGenreChips('');
    } catch (err) {
      el.statusPill.textContent = 'Mất kết nối API';
    }
  }

  function renderGenreChips(filterText) {
    const q = (filterText || '').trim().toLowerCase();
    const list = state.allGenres.filter((g) => !q || g.tag.toLowerCase().includes(q));
    el.genreChips.innerHTML = list
      .map((g) => {
        const active = state.selectedGenres.has(g.tag) ? 'is-selected' : '';
        return `<button type="button" class="genre-chip ${active}" data-tag="${esc(g.tag)}">${esc(g.tag)} (${g.count.toLocaleString()})</button>`;
      })
      .join('');
  }

  function updateSelectedSummary() {
    if (state.selectedGenres.size === 0) {
      el.selectedSummary.hidden = true;
      el.selectedSummary.textContent = '';
    } else {
      el.selectedSummary.hidden = false;
      el.selectedSummary.textContent = 'Thể loại đang chọn: ' + Array.from(state.selectedGenres).join(', ');
    }
  }

  function getSelectedPlatforms() {
    return Array.from(document.querySelectorAll('.platform-cb:checked')).map((cb) => cb.value);
  }

  function renderGameCard(game) {
    const priceLabel = game.price_final === 0 ? 'Miễn phí' : `$${game.price_final.toFixed(2)}`;
    const priceClass = game.price_final === 0 ? 'is-free' : '';
    const matchedSet = new Set((game.matched_tags || []).map((t) => t.toLowerCase()));
    const tagsHtml = (game.tags || [])
      .slice(0, 5)
      .map((t) => `<span class="tag-pill ${matchedSet.has(t.toLowerCase()) ? 'is-matched' : ''}">${esc(t)}</span>`)
      .join('');

    return `
      <article class="game-card">
        <div class="game-thumb-wrap">
          <img class="game-thumb" src="${esc(game.steam_image_url)}" alt="${esc(game.title)}" loading="lazy" onerror="this.onerror=null;this.src='${FALLBACK_SVG}'" />
          <span class="game-price-badge ${priceClass}">${esc(priceLabel)}${game.discount > 0 ? ` (-${game.discount}%)` : ''}</span>
        </div>
        <div class="game-body">
          <div class="game-title-row">
            <h3 class="game-title">${esc(game.title)}</h3>
            <span class="match-badge">${game.match_percent}% phù hợp</span>
          </div>
          <p class="game-desc">${esc(game.short_description)}</p>
          <div class="tag-row">${tagsHtml}</div>
          <div class="explanation-box"><strong>Lý do đề xuất:</strong> ${esc(game.explanation)}</div>
          <div class="game-actions">
            <button type="button" class="btn-sm js-similar-btn" data-appid="${game.app_id}" data-title="${esc(game.title)}">Game tương tự</button>
            <button type="button" class="btn-sm js-detail-btn" data-appid="${game.app_id}">Chi tiết</button>
            <a class="btn-sm" href="${esc(game.steam_store_url)}" target="_blank" rel="noopener noreferrer">Steam</a>
          </div>
        </div>
      </article>
    `;
  }

  function appendUserBubble(text) {
    const node = document.createElement('div');
    node.className = 'msg-user';
    node.textContent = text;
    el.chatStream.appendChild(node);
    node.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }

  function appendLoadingSkeleton() {
    const node = document.createElement('div');
    node.className = 'skeleton-grid';
    node.innerHTML = '<div class="skeleton-card"></div><div class="skeleton-card"></div><div class="skeleton-card"></div>';
    el.chatStream.appendChild(node);
    node.scrollIntoView({ behavior: 'smooth', block: 'end' });
    return node;
  }

  function appendBotReply(data) {
    const wrap = document.createElement('div');
    wrap.className = 'msg-bot';
    const cardsHtml = (data.recommendations || []).map(renderGameCard).join('');
    wrap.innerHTML = `
      <div class="bot-header">
        <span>${esc(data.reply)}</span>
        <span class="bot-meta">${esc(data.model_used)} · ${data.latency_ms ?? 0} ms</span>
      </div>
      ${cardsHtml ? `<div class="game-grid">${cardsHtml}</div>` : ''}
    `;
    el.chatStream.appendChild(wrap);
    wrap.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  function appendErrorBanner(msg) {
    const node = document.createElement('div');
    node.className = 'error-banner';
    node.innerHTML = `<span>${esc(msg)}</span><button type="button" class="btn-sm js-retry-btn">Thử lại</button>`;
    el.chatStream.appendChild(node);
  }

  async function submitRecommendation(customPayload = null) {
    const message = customPayload ? customPayload.message : el.chatInput.value.trim();
    const genres = customPayload ? customPayload.genres : Array.from(state.selectedGenres);
    if (!message && genres.length === 0) {
      appendErrorBanner('Vui lòng nhập yêu cầu hoặc chọn ít nhất một thể loại ở cột bên trái.');
      return;
    }

    const payload = customPayload || {
      message,
      genres,
      top_k: 6,
      mode: el.modeSelect.value,
      max_price: el.priceFilter.value === '' ? null : Number(el.priceFilter.value),
      platforms: getSelectedPlatforms(),
    };
    state.lastPayload = payload;

    const label = message || `Thể loại: ${genres.join(', ')}`;
    appendUserBubble(label);
    if (!customPayload) {
      el.chatInput.value = '';
    }

    el.sendBtn.disabled = true;
    const loader = appendLoadingSkeleton();
    try {
      const res = await fetch('/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      loader.remove();
      if (!res.ok) {
        appendErrorBanner(data.error || 'Không thể xử lý yêu cầu.');
        return;
      }
      appendBotReply(data);
    } catch (err) {
      loader.remove();
      appendErrorBanner('Lỗi kết nối tới máy chủ Flask.');
    } finally {
      el.sendBtn.disabled = false;
    }
  }

  async function openGameDetail(appId) {
    el.modalTitle.textContent = 'Đang tải thông tin...';
    el.modalBody.innerHTML = '';
    el.modal.showModal();
    try {
      const res = await fetch(`/api/games/${appId}`);
      const data = await res.json();
      if (!res.ok) {
        el.modalTitle.textContent = 'Không tìm thấy trò chơi';
        el.modalBody.textContent = data.error || '';
        return;
      }
      const g = data.game;
      el.modalTitle.textContent = g.title;
      el.modalBody.innerHTML = `
        <img class="game-thumb" style="border-radius:8px;max-height:220px;" src="${esc(g.steam_image_url)}" alt="${esc(g.title)}" onerror="this.onerror=null;this.src='${FALLBACK_SVG}'" />
        <p>${esc(g.full_description)}</p>
        <div class="tag-row">${(g.tags || []).map((t) => `<span class="tag-pill">${esc(t)}</span>`).join('')}</div>
        <p class="bot-meta">Phát hành: ${esc(g.date_release)} · Đánh giá: ${esc(g.rating)} (${g.positive_ratio}% / ${g.user_reviews.toLocaleString()} lượt) · Nền tảng: ${esc((g.platforms || []).join(', '))}</p>
        <a class="btn-primary" href="${esc(g.steam_store_url)}" target="_blank" rel="noopener noreferrer">Mở trang Steam</a>
      `;
    } catch (err) {
      el.modalTitle.textContent = 'Lỗi tải dữ liệu';
    }
  }

  // Event wiring
  el.genreSearch.addEventListener('input', (e) => renderGenreChips(e.target.value));
  el.genreChips.addEventListener('click', (e) => {
    const btn = e.target.closest('.genre-chip');
    if (!btn) return;
    const tag = btn.dataset.tag;
    if (state.selectedGenres.has(tag)) state.selectedGenres.delete(tag);
    else state.selectedGenres.add(tag);
    renderGenreChips(el.genreSearch.value);
    updateSelectedSummary();
  });

  el.clearGenresBtn.addEventListener('click', () => {
    state.selectedGenres.clear();
    renderGenreChips(el.genreSearch.value);
    updateSelectedSummary();
  });

  el.toggleFiltersBtn.addEventListener('click', () => {
    const open = el.filterRail.classList.toggle('is-open');
    el.toggleFiltersBtn.setAttribute('aria-expanded', String(open));
  });

  el.chatForm.addEventListener('submit', (e) => {
    e.preventDefault();
    submitRecommendation();
  });

  el.chatInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      submitRecommendation();
    }
  });

  el.resetChatBtn.addEventListener('click', () => {
    const welcome = el.chatStream.querySelector('.welcome-card');
    el.chatStream.innerHTML = '';
    if (welcome) el.chatStream.appendChild(welcome);
  });

  document.body.addEventListener('click', (e) => {
    const promptBtn = e.target.closest('[data-prompt]');
    if (promptBtn) {
      el.chatInput.value = promptBtn.dataset.prompt;
      submitRecommendation();
      return;
    }
    const simBtn = e.target.closest('.js-similar-btn');
    if (simBtn) {
      const title = simBtn.dataset.title;
      submitRecommendation({
        message: `Game tương tự ${title}`,
        genres: [],
        top_k: 6,
        mode: el.modeSelect.value,
      });
      return;
    }
    const detBtn = e.target.closest('.js-detail-btn');
    if (detBtn) {
      openGameDetail(Number(detBtn.dataset.appid));
      return;
    }
    if (e.target.closest('.js-retry-btn') && state.lastPayload) {
      submitRecommendation(state.lastPayload);
    }
  });

  el.modalCloseBtn.addEventListener('click', () => el.modal.close());
  el.modal.addEventListener('click', (e) => {
    if (e.target === el.modal) el.modal.close();
  });

  initHealthAndGenres();
})();
