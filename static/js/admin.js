(() => {
  const numFmt = new Intl.NumberFormat('vi-VN');
  const charts = {};
  let currentPage = 1;
  let cachedGames = [];
  let cachedSummary = null;
  let chartThemed = false;

  const RATING_ORDER = [
    'Overwhelmingly Positive',
    'Very Positive',
    'Positive',
    'Mostly Positive',
    'Mixed',
    'Mostly Negative',
    'Negative',
    'Very Negative',
    'Overwhelmingly Negative',
  ];

  function esc(val) {
    return String(val ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function fmtInt(n) {
    return numFmt.format(Number(n) || 0);
  }

  function ratingTone(label) {
    const l = String(label || '').toLowerCase();
    if (l.includes('positive')) return 'pos';
    if (l.includes('mixed')) return 'mix';
    return 'neg';
  }

  function steamHeaderUrl(appId) {
    return `https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/${appId}/header.jpg`;
  }

  function thumbHTML(appId, title) {
    return `
      <div class="media ratio-header">
        <img src="${esc(steamHeaderUrl(appId))}" alt="${esc(title)}" width="64" height="30" loading="lazy" decoding="async" />
        <div class="media-fallback" aria-hidden="true"></div>
      </div>
    `;
  }

  document.addEventListener(
    'error',
    (e) => {
      const img = e.target;
      if (img instanceof HTMLImageElement) {
        img.closest('.media')?.classList.add('is-missing');
      }
    },
    true
  );

  function applyChartTheme() {
    if (chartThemed || !window.Chart) return;
    Chart.defaults.color = '#a7adb6';
    Chart.defaults.borderColor = 'rgba(236, 232, 225, 0.06)';
    Chart.defaults.font.family = "'Be Vietnam Pro', system-ui, sans-serif";
    chartThemed = true;
  }

  function destroyChart(key) {
    if (charts[key]) {
      charts[key].destroy();
      delete charts[key];
    }
  }

  async function fetchJSON(url, opts) {
    const res = await fetch(url, opts);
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

  function errorBoxHTML(msg) {
    return `
      <div class="state state--error">
        <p class="state-title">Không tải được dữ liệu</p>
        <p class="state-desc">${esc(msg)}</p>
      </div>
    `;
  }

  // Tab switching
  document.querySelectorAll('.nav-tab').forEach((btn) => {
    btn.addEventListener('click', () => {
      const target = btn.dataset.tab;
      document.querySelectorAll('.nav-tab').forEach((b) => b.classList.toggle('is-active', b === btn));
      document.querySelectorAll('.tab-panel').forEach((p) => {
        p.hidden = p.id !== `tab-${target}`;
      });
      if (target === 'data') loadDataList();
      if (target === 'users') loadUsersSummary();
      if (target === 'reviews') loadReviewsSummary();
      if (target === 'training') loadModels();
      if (target === 'evaluation') loadEvaluation();
    });
  });

  // 1. DASHBOARD
  async function loadDashboard() {
    try {
      const d = await fetchJSON('/api/admin/dashboard');
      document.getElementById('kpi-games').textContent = fmtInt(d.total_games);
      document.getElementById('kpi-games-sub').textContent = `${fmtInt(d.unreviewed_in_rec_count)} game chưa có review trong recommendations.csv`;
      document.getElementById('kpi-users').textContent = fmtInt(d.total_users);
      document.getElementById('kpi-reviews').textContent = fmtInt(d.total_reviews);

      const m = d.active_model || {};
      document.getElementById('kpi-model').textContent = m.loaded ? `${m.default_mode} (α=${m.hybrid_alpha})` : 'Chưa tải';
      document.getElementById('kpi-model-meta').textContent = m.loaded
        ? `${m.active_version} · ${fmtInt(m.games_count)} games · ${fmtInt(m.vocab_size)} từ khóa`
        : 'Chưa có mô hình kích hoạt';
      document.getElementById('admin-active-badge').textContent = m.loaded
        ? `${m.active_version} · ${fmtInt(m.games_count)} games`
        : 'Chưa có mô hình';
      document.getElementById('keras-audit-text').textContent =
        (d.legacy_keras_info && d.legacy_keras_info.reason) || 'Không có thông tin.';

      // Rating distribution list
      const rDist = d.rating_distribution || {};
      const totalRated = Object.values(rDist).reduce((a, b) => a + Number(b || 0), 0) || 1;
      const orderedKeys = [
        ...RATING_ORDER.filter((k) => k in rDist),
        ...Object.keys(rDist).filter((k) => !RATING_ORDER.includes(k)),
      ];
      document.getElementById('rating-dist-list').innerHTML = orderedKeys
        .map((label) => {
          const cnt = Number(rDist[label] || 0);
          const pct = Math.max(1, Math.round((cnt / totalRated) * 100));
          const tone = ratingTone(label);
          return `
            <div class="dist-row">
              <div class="dist-row-head">
                <span class="dist-row-label">${esc(label)}</span>
                <span class="dist-row-val">${fmtInt(cnt)}</span>
              </div>
              <div class="dist-track"><div class="dist-fill dist-fill--${tone}" style="width:${pct}%"></div></div>
            </div>
          `;
        })
        .join('');

      if (window.Chart) {
        applyChartTheme();
        destroyChart('genres');
        const topG = d.top_genres || [];
        charts.genres = new Chart(document.getElementById('chart-genres'), {
          type: 'bar',
          data: {
            labels: topG.map((x) => x.tag),
            datasets: [
              {
                label: 'Số game',
                data: topG.map((x) => x.count),
                backgroundColor: '#4c9dff',
                borderRadius: 2,
                maxBarThickness: 16,
              },
            ],
          },
          options: {
            indexAxis: 'y',
            responsive: true,
            maintainAspectRatio: false,
            plugins: { legend: { display: false } },
            scales: {
              x: { grid: { color: 'rgba(236, 232, 225, 0.06)' } },
              y: { grid: { display: false } },
            },
          },
        });
      }
    } catch (err) {
      document.getElementById('keras-audit-text').textContent = err.message;
    }
  }

  // 2. DATA MANAGEMENT (GAMES)
  async function loadDataList() {
    const search = document.getElementById('data-search-input').value.trim();
    const source = document.getElementById('data-source-filter').value;
    const params = new URLSearchParams({ page: currentPage, per_page: 15, search, source });
    try {
      const data = await fetchJSON(`/api/admin/data?${params}`);
      cachedGames = data.items || [];
      document.getElementById('page-info').textContent = `Trang ${data.page} / ${data.total_pages} (${fmtInt(data.total)} game)`;
      document.getElementById('data-table-body').innerHTML = cachedGames
        .map((g) => {
          const tone = ratingTone(g.rating);
          return `
            <tr>
              <td class="col-num">${g.app_id}</td>
              <td>
                <div class="game-cell">
                  ${thumbHTML(g.app_id, g.title)}
                  <span class="game-cell-title">${esc(g.title)}</span>
                </div>
              </td>
              <td class="mono">${esc(g.date_release)}</td>
              <td><span class="rating rating--${tone}"><span class="rating-dot" aria-hidden="true"></span><span>${esc(g.rating)}</span></span></td>
              <td class="col-num">${g.positive_ratio}%</td>
              <td class="col-num">${fmtInt(g.user_reviews)}</td>
              <td class="col-num">${fmtInt(g.rec_count)}</td>
              <td class="col-num">${g.price_final === 0 ? 'Miễn phí' : '$' + g.price_final.toFixed(2)}</td>
              <td><span class="tag">${esc(g.source)}</span></td>
              <td><button type="button" class="btn btn-secondary btn-sm js-edit-game" data-appid="${g.app_id}">Sửa</button></td>
            </tr>
          `;
        })
        .join('');
    } catch (err) {
      document.getElementById('data-table-body').innerHTML = `<tr><td colspan="10">${esc(err.message)}</td></tr>`;
    }
  }

  document.getElementById('validate-data-btn').addEventListener('click', async () => {
    const box = document.getElementById('data-quality-box');
    box.hidden = false;
    box.textContent = 'Đang kiểm tra chất lượng dữ liệu...';
    try {
      const q = await fetchJSON('/api/admin/data/validate');
      box.innerHTML = `
        <h2>Kết quả kiểm tra chất lượng dữ liệu</h2>
        <dl class="kv-grid">
          <div class="kv-item"><dt>Tổng số game</dt><dd>${fmtInt(q.total_games)}</dd></div>
          <div class="kv-item"><dt>Thiếu mô tả</dt><dd>${fmtInt(q.missing_description)}</dd></div>
          <div class="kv-item"><dt>Thiếu tags</dt><dd>${fmtInt(q.missing_tags)}</dd></div>
          <div class="kv-item"><dt>Chưa có trong recommendations.csv</dt><dd>${fmtInt(q.games_without_recommendations_csv)}</dd></div>
          <div class="kv-item"><dt>Trùng tên</dt><dd>${fmtInt(q.duplicate_titles)}</dd></div>
          <div class="kv-item"><dt>Overrides (thêm / sửa)</dt><dd>${q.admin_added_count} / ${q.admin_updated_count}</dd></div>
          <div class="kv-item"><dt>Tệp gốc nguyên vẹn</dt><dd>${q.raw_files_intact ? 'Có' : 'Không'}</dd></div>
        </dl>
      `;
    } catch (err) {
      box.innerHTML = errorBoxHTML(err.message);
    }
  });

  const gameModal = document.getElementById('game-form-modal');
  const gmError = document.getElementById('gm-error');

  document.getElementById('open-add-game-btn').addEventListener('click', () => {
    gmError.hidden = true;
    document.getElementById('game-modal-title').textContent = 'Thêm trò chơi mới';
    document.getElementById('gm-mode').value = 'add';
    document.getElementById('gm-appid').value = '';
    document.getElementById('gm-title').value = '';
    document.getElementById('gm-price').value = '9.99';
    document.getElementById('gm-ratio').value = '85';
    document.getElementById('gm-rating').value = 'Positive';
    document.getElementById('gm-tags').value = '';
    document.getElementById('gm-desc').value = '';
    gameModal.showModal();
  });

  document.getElementById('data-table-body').addEventListener('click', (e) => {
    const btn = e.target.closest('.js-edit-game');
    if (!btn) return;
    const appId = Number(btn.dataset.appid);
    const g = cachedGames.find((x) => x.app_id === appId);
    if (!g) return;
    gmError.hidden = true;
    document.getElementById('game-modal-title').textContent = `Chỉnh sửa game #${appId}`;
    document.getElementById('gm-mode').value = 'edit';
    document.getElementById('gm-appid').value = String(appId);
    document.getElementById('gm-title').value = g.title;
    document.getElementById('gm-price').value = String(g.price_final);
    document.getElementById('gm-ratio').value = String(g.positive_ratio);
    document.getElementById('gm-rating').value = g.rating;
    document.getElementById('gm-tags').value = (g.tags || []).join(', ');
    document.getElementById('gm-desc').value = g.description || '';
    gameModal.showModal();
  });

  document.getElementById('game-modal-close').addEventListener('click', () => gameModal.close());
  document.getElementById('game-modal-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    gmError.hidden = true;
    const mode = document.getElementById('gm-mode').value;
    const appId = document.getElementById('gm-appid').value;
    const payload = {
      title: document.getElementById('gm-title').value.trim(),
      price_final: Number(document.getElementById('gm-price').value),
      positive_ratio: Number(document.getElementById('gm-ratio').value),
      rating: document.getElementById('gm-rating').value.trim(),
      tags: document.getElementById('gm-tags').value,
      description: document.getElementById('gm-desc').value.trim(),
    };
    const url = mode === 'add' ? '/api/admin/data/games' : `/api/admin/data/games/${appId}`;
    const method = mode === 'add' ? 'POST' : 'PUT';
    try {
      await fetchJSON(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      gameModal.close();
      loadDataList();
    } catch (err) {
      gmError.textContent = err.message || 'Lỗi lưu dữ liệu.';
      gmError.hidden = false;
    }
  });

  document.getElementById('data-search-btn').addEventListener('click', () => {
    currentPage = 1;
    loadDataList();
  });
  document.getElementById('data-search-input').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      currentPage = 1;
      loadDataList();
    }
  });
  document.getElementById('prev-page-btn').addEventListener('click', () => {
    if (currentPage > 1) {
      currentPage--;
      loadDataList();
    }
  });
  document.getElementById('next-page-btn').addEventListener('click', () => {
    currentPage++;
    loadDataList();
  });

  // 2B & 2C. USERS & REVIEWS (READ-ONLY)
  async function getSummary() {
    if (!cachedSummary) {
      cachedSummary = await fetchJSON('/api/admin/data/summary');
    }
    return cachedSummary;
  }

  async function loadUsersSummary() {
    const container = document.getElementById('users-summary');
    container.innerHTML = '<div class="skel" style="height:180px"></div>';
    try {
      const s = await getSummary();
      const u = s.users || {};
      const r = s.reviews || {};
      const cols = u.users_columns || [];
      const nulls = u.users_nulls || {};
      container.innerHTML = `
        <article class="card-box panel">
          <h2>Thống kê tập người dùng</h2>
          <dl class="kv-grid">
            <div class="kv-item"><dt>Tổng số người dùng</dt><dd>${fmtInt(u.users_count)}</dd></div>
            <div class="kv-item"><dt>Có ít nhất 1 đánh giá</dt><dd>${fmtInt(u.users_with_reviews)}</dd></div>
            <div class="kv-item"><dt>Chưa có đánh giá</dt><dd>${fmtInt(u.users_zero_reviews)}</dd></div>
            <div class="kv-item"><dt>User ID trùng lặp</dt><dd>${fmtInt(u.users_duplicate_user_id)}</dd></div>
            <div class="kv-item"><dt>Đủ điều kiện đánh giá mô hình</dt><dd>${fmtInt(u.eligible_eval_users_count)}</dd></div>
            <div class="kv-item"><dt>Mẫu ứng viên đánh giá</dt><dd>${fmtInt(u.sampled_eval_candidates)}</dd></div>
            <div class="kv-item"><dt>Tập Validation / Test</dt><dd>${fmtInt(r.eval_val_users_count)} / ${fmtInt(r.eval_test_users_count)}</dd></div>
          </dl>
        </article>
        <article class="card-box panel table-scroll">
          <h2>Cấu trúc cột trong users.csv</h2>
          <table class="data-table">
            <thead><tr><th>Tên cột</th><th class="col-num">Giá trị thiếu (null)</th></tr></thead>
            <tbody>
              ${cols.map((c) => `<tr><td class="mono">${esc(c)}</td><td class="col-num">${fmtInt(nulls[c])}</td></tr>`).join('')}
            </tbody>
          </table>
        </article>
      `;
    } catch (err) {
      container.innerHTML = errorBoxHTML(err.message);
    }
  }

  async function loadReviewsSummary() {
    const container = document.getElementById('reviews-summary');
    container.innerHTML = '<div class="skel" style="height:180px"></div>';
    try {
      const s = await getSummary();
      const r = s.reviews || {};
      const posPct = ((Number(r.global_positive_rate) || 0) * 100).toFixed(2);
      const cols = r.columns || [];
      const nulls = r.nulls || {};
      container.innerHTML = `
        <article class="card-box panel">
          <h2>Thống kê tập đánh giá</h2>
          <dl class="kv-grid">
            <div class="kv-item"><dt>Tổng số dòng đánh giá</dt><dd>${fmtInt(r.total_rows)}</dd></div>
            <div class="kv-item"><dt>Đánh giá tích cực</dt><dd>${fmtInt(r.positive_rows)}</dd></div>
            <div class="kv-item"><dt>Tỉ lệ tích cực toàn cục</dt><dd>${posPct}%</dd></div>
            <div class="kv-item"><dt>Khoảng thời gian</dt><dd>${esc(r.date_min)} → ${esc(r.date_max)}</dd></div>
            <div class="kv-item"><dt>Giờ chơi TB / Tối đa</dt><dd>${r.hours_mean ?? '—'} / ${r.hours_max ?? '—'}</dd></div>
            <div class="kv-item"><dt>Số game có đánh giá</dt><dd>${fmtInt(r.unique_app_ids)}</dd></div>
            <div class="kv-item"><dt>Game chưa có trong tập này</dt><dd>${fmtInt(r.games_without_recommendations)}</dd></div>
            <div class="kv-item"><dt>App ID ngoài danh mục</dt><dd>${fmtInt(r.rec_app_ids_not_in_games)}</dd></div>
          </dl>
          <div class="ratio-bar" style="margin-top:20px">
            <div class="dist-row-head">
              <span class="dist-row-label">Tỉ lệ đánh giá khuyến nghị tích cực</span>
              <span class="dist-row-val">${posPct}%</span>
            </div>
            <div class="ratio-bar-track"><div class="ratio-bar-fill" style="width:${posPct}%"></div></div>
          </div>
        </article>
        <article class="card-box panel table-scroll">
          <h2>Cấu trúc cột trong recommendations.csv</h2>
          <table class="data-table">
            <thead><tr><th>Tên cột</th><th class="col-num">Giá trị thiếu (null)</th></tr></thead>
            <tbody>
              ${cols.map((c) => `<tr><td class="mono">${esc(c)}</td><td class="col-num">${fmtInt(nulls[c])}</td></tr>`).join('')}
            </tbody>
          </table>
        </article>
      `;
    } catch (err) {
      container.innerHTML = errorBoxHTML(err.message);
    }
  }

  // 3. AI TRAINING
  function setTrainStatus(modeClass, text) {
    const box = document.getElementById('train-status-box');
    box.hidden = false;
    box.className = `status-banner ${modeClass}`;
    box.textContent = text;
  }

  async function loadModels() {
    try {
      const data = await fetchJSON('/api/admin/models');
      document.getElementById('models-table-body').innerHTML = (data.versions || [])
        .map(
          (v) => `
          <tr>
            <td class="mono">${esc(v.version_id)}</td>
            <td class="mono">${esc((v.created_at || '').slice(0, 19).replace('T', ' '))}</td>
            <td class="col-num">${fmtInt(v.games_count)}</td>
            <td>${esc(v.default_mode || '—')}</td>
            <td class="col-num">${v.hybrid_alpha ?? '—'}</td>
            <td class="col-num">${v['test_ndcg@10'] != null ? Number(v['test_ndcg@10']).toFixed(5) : '—'}</td>
            <td>
              <span class="status-dot-label">
                <span class="status-dot ${v.is_active ? 'status-dot--active' : ''}" aria-hidden="true"></span>
                <span>${v.is_active ? 'Đang dùng' : 'Lưu trữ'}</span>
              </span>
            </td>
            <td>${v.is_active ? '—' : `<button type="button" class="btn btn-secondary btn-sm js-activate-model" data-vid="${esc(v.version_id)}">Kích hoạt</button>`}</td>
          </tr>
        `
        )
        .join('');
    } catch (err) {
      document.getElementById('models-table-body').innerHTML = `<tr><td colspan="8">${esc(err.message)}</td></tr>`;
    }
  }

  document.getElementById('run-preprocess-btn').addEventListener('click', async () => {
    const btn = document.getElementById('run-preprocess-btn');
    btn.disabled = true;
    setTrainStatus('is-busy', 'Đang tiền xử lý danh mục...');
    try {
      const d = await fetchJSON('/api/admin/preprocess', { method: 'POST' });
      setTrainStatus('is-ok', `${d.message} (${fmtInt(d.games_count)} games trong ${d.elapsed_seconds}s)`);
    } catch (err) {
      setTrainStatus('is-error', err.message);
    } finally {
      btn.disabled = false;
    }
  });

  document.getElementById('train-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = document.getElementById('train-submit-btn');
    btn.disabled = true;
    setTrainStatus('is-busy', 'Đang huấn luyện mô hình TF-IDF và chạy đánh giá thực nghiệm...');
    try {
      const d = await fetchJSON('/api/admin/train', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          max_features: Number(document.getElementById('train-max-features').value),
          min_df: Number(document.getElementById('train-min-df').value),
          ngram_max: Number(document.getElementById('train-ngram').value),
          run_eval: document.getElementById('train-run-eval').checked,
          note: document.getElementById('train-note').value.trim(),
        }),
      });
      setTrainStatus('is-ok', `${d.message} (${d.metadata.training_seconds}s)`);
      loadModels();
      loadDashboard();
    } catch (err) {
      setTrainStatus('is-error', err.message || 'Lỗi huấn luyện.');
    } finally {
      btn.disabled = false;
    }
  });

  document.getElementById('models-table-body').addEventListener('click', async (e) => {
    const btn = e.target.closest('.js-activate-model');
    if (!btn) return;
    btn.disabled = true;
    try {
      await fetchJSON(`/api/admin/models/${encodeURIComponent(btn.dataset.vid)}/activate`, { method: 'POST' });
      loadModels();
      loadDashboard();
    } catch (err) {
      setTrainStatus('is-error', err.message);
      btn.disabled = false;
    }
  });

  // 4. AI TESTING
  document.getElementById('test-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = document.getElementById('test-submit-btn');
    const metaBox = document.getElementById('test-meta-box');
    btn.disabled = true;
    try {
      const d = await fetchJSON('/api/admin/test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          query: document.getElementById('test-query').value.trim(),
          genres: document.getElementById('test-genres').value,
          mode: document.getElementById('test-mode').value,
          top_k: Number(document.getElementById('test-topk').value),
        }),
      });
      metaBox.textContent = `Phiên bản: ${d.model_version} · Chế độ: ${d.mode_used} · Thời gian phản hồi: ${d.latency_ms} ms · Mở rộng từ khóa: ${(d.parsed_intent.expanded_terms || []).join(', ') || 'Không'}`;
      document.getElementById('test-table-body').innerHTML = (d.recommendations || [])
        .map(
          (r, i) => `
          <tr>
            <td class="col-num">${i + 1}</td>
            <td>${esc(r.title)}</td>
            <td class="col-num">${r.similarity_score}</td>
            <td class="col-num">${r.popularity_score}</td>
            <td class="col-num"><strong>${r.final_score}</strong></td>
            <td>${esc((r.matched_tags || []).join(', '))}</td>
            <td>${esc(r.explanation)}</td>
          </tr>
        `
        )
        .join('');
    } catch (err) {
      metaBox.textContent = err.message || 'Lỗi kiểm thử.';
    } finally {
      btn.disabled = false;
    }
  });

  // 5. MODEL EVALUATION
  async function loadEvaluation() {
    try {
      const ev = await fetchJSON('/api/admin/evaluation');
      document.getElementById('eval-protocol-box').innerHTML = `
        <h2>Giao thức đánh giá thực tế</h2>
        <dl class="kv-grid">
          <div class="kv-item"><dt>Phương pháp</dt><dd style="font-family:var(--font-ui);font-size:14px">${esc(ev.protocol)}</dd></div>
          <div class="kv-item"><dt>Validation users</dt><dd>${fmtInt(ev.val_users_count)}</dd></div>
          <div class="kv-item"><dt>Test users</dt><dd>${fmtInt(ev.test_users_count)}</dd></div>
          <div class="kv-item"><dt>Review loại trừ (anti-leakage)</dt><dd>${fmtInt(ev.anti_leakage_excluded_reviews)}</dd></div>
          <div class="kv-item"><dt>Alpha tối ưu</dt><dd>${ev.best_alpha}</dd></div>
          <div class="kv-item"><dt>Chế độ mặc định</dt><dd>${esc(ev.recommended_default_mode)}</dd></div>
        </dl>
      `;

      const labels = {
        popularity_baseline: 'Popularity-Based (Đối chứng)',
        content_based: 'Content-Based (TF-IDF)',
        hybrid_tuned: `Hybrid (α=${ev.best_alpha})`,
      };
      const keys = ['popularity_baseline', 'content_based', 'hybrid_tuned'];
      let bestKey = keys[0];
      let bestNdcg = -1;
      keys.forEach((k) => {
        const val = Number(ev.test_results[k]?.['ndcg@10'] || 0);
        if (val > bestNdcg) {
          bestNdcg = val;
          bestKey = k;
        }
      });

      document.getElementById('eval-table-body').innerHTML = keys
        .map((key) => {
          const m = ev.test_results[key];
          return `
            <tr class="${key === bestKey ? 'is-best' : ''}">
              <td><strong>${esc(labels[key])}</strong></td>
              <td class="col-num">${m['precision@5']}</td>
              <td class="col-num">${m['recall@5']}</td>
              <td class="col-num">${m['ndcg@5']}</td>
              <td class="col-num">${m['precision@10']}</td>
              <td class="col-num">${m['recall@10']}</td>
              <td class="col-num"><strong>${m['ndcg@10']}</strong></td>
              <td class="col-num">${m['precision@20']}</td>
              <td class="col-num">${m['recall@20']}</td>
              <td class="col-num">${m['ndcg@20']}</td>
              <td class="col-num">${m['coverage@10']}</td>
            </tr>
          `;
        })
        .join('');

      if (window.Chart) {
        applyChartTheme();
        destroyChart('evalCompare');
        const t = ev.test_results;
        charts.evalCompare = new Chart(document.getElementById('chart-eval-compare'), {
          type: 'bar',
          data: {
            labels: ['Precision@10', 'Recall@10', 'NDCG@10'],
            datasets: [
              {
                label: 'Popularity',
                data: [t.popularity_baseline['precision@10'], t.popularity_baseline['recall@10'], t.popularity_baseline['ndcg@10']],
                backgroundColor: '#5b636e',
              },
              {
                label: 'Content-Based',
                data: [t.content_based['precision@10'], t.content_based['recall@10'], t.content_based['ndcg@10']],
                backgroundColor: '#8a929c',
              },
              {
                label: `Hybrid (α=${ev.best_alpha})`,
                data: [t.hybrid_tuned['precision@10'], t.hybrid_tuned['recall@10'], t.hybrid_tuned['ndcg@10']],
                backgroundColor: '#4c9dff',
              },
            ],
          },
          options: {
            responsive: true,
            maintainAspectRatio: false,
            plugins: { legend: { labels: { color: '#a7adb6' } } },
          },
        });

        destroyChart('evalAlpha');
        const curve = ev.validation_curve || [];
        charts.evalAlpha = new Chart(document.getElementById('chart-eval-alpha'), {
          type: 'line',
          data: {
            labels: curve.map((c) => c.alpha),
            datasets: [
              { label: 'Val NDCG@10', data: curve.map((c) => c['ndcg@10']), borderColor: '#4c9dff', tension: 0.2 },
              { label: 'Val Recall@10', data: curve.map((c) => c['recall@10']), borderColor: '#8a929c', tension: 0.2 },
            ],
          },
          options: {
            responsive: true,
            maintainAspectRatio: false,
            plugins: { legend: { labels: { color: '#a7adb6' } } },
          },
        });
      }
    } catch (err) {
      document.getElementById('eval-protocol-box').innerHTML = errorBoxHTML(err.message);
    }
  }

  document.getElementById('rerun-eval-btn').addEventListener('click', async () => {
    const btn = document.getElementById('rerun-eval-btn');
    btn.disabled = true;
    btn.textContent = 'Đang đánh giá...';
    try {
      await fetchJSON('/api/admin/evaluation/run', { method: 'POST' });
      await loadEvaluation();
    } catch (err) {
      document.getElementById('eval-protocol-box').innerHTML = errorBoxHTML(err.message);
    } finally {
      btn.disabled = false;
      btn.textContent = 'Chạy lại đánh giá';
    }
  });

  document.getElementById('refresh-dashboard-btn').addEventListener('click', loadDashboard);
  loadDashboard();
})();
