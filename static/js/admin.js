(() => {
  const charts = {};
  let currentPage = 1;
  let cachedGames = [];

  function esc(val) {
    return String(val ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function destroyChart(key) {
    if (charts[key]) {
      charts[key].destroy();
      delete charts[key];
    }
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
      if (target === 'training') loadModels();
      if (target === 'evaluation') loadEvaluation();
    });
  });

  // 1. DASHBOARD
  async function loadDashboard() {
    const res = await fetch('/api/admin/dashboard');
    const d = await res.json();
    document.getElementById('kpi-games').textContent = (d.total_games || 0).toLocaleString();
    document.getElementById('kpi-users').textContent = (d.total_users || 0).toLocaleString();
    document.getElementById('kpi-reviews').textContent = (d.total_reviews || 0).toLocaleString();

    const m = d.active_model || {};
    document.getElementById('kpi-model').textContent = m.loaded ? `${m.default_mode} (α=${m.hybrid_alpha})` : 'Chưa tải';
    document.getElementById('admin-active-badge').textContent = m.loaded ? `${m.active_version} · ${m.games_count.toLocaleString()} games` : 'Chưa có mô hình';
    document.getElementById('keras-audit-text').textContent = (d.legacy_keras_info && d.legacy_keras_info.reason) || 'Không có thông tin.';

    if (window.Chart) {
      destroyChart('genres');
      const topG = d.top_genres || [];
      charts.genres = new Chart(document.getElementById('chart-genres'), {
        type: 'bar',
        data: {
          labels: topG.map((x) => x.tag),
          datasets: [{ label: 'Số game', data: topG.map((x) => x.count), backgroundColor: '#22d3ee' }],
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          plugins: { legend: { display: false } },
          scales: { x: { ticks: { color: '#94a3b8' } }, y: { ticks: { color: '#94a3b8' } } },
        },
      });

      destroyChart('ratings');
      const rDist = d.rating_distribution || {};
      charts.ratings = new Chart(document.getElementById('chart-ratings'), {
        type: 'doughnut',
        data: {
          labels: Object.keys(rDist),
          datasets: [
            {
              data: Object.values(rDist),
              backgroundColor: ['#10b981', '#22d3ee', '#38bdf8', '#f59e0b', '#a3e635', '#fb923c', '#f43f5e', '#e11d48', '#94a3b8'],
            },
          ],
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          plugins: { legend: { position: 'right', labels: { color: '#94a3b8', boxWidth: 12 } } },
        },
      });
    }
  }

  // 2. DATA MANAGEMENT
  async function loadDataList() {
    const search = document.getElementById('data-search-input').value.trim();
    const source = document.getElementById('data-source-filter').value;
    const params = new URLSearchParams({ page: currentPage, per_page: 15, search, source });
    const res = await fetch(`/api/admin/data?${params}`);
    const data = await res.json();
    cachedGames = data.items || [];
    document.getElementById('page-info').textContent = `Trang ${data.page} / ${data.total_pages} (${data.total.toLocaleString()} game)`;
    document.getElementById('data-table-body').innerHTML = cachedGames
      .map(
        (g) => `
      <tr>
        <td>${g.app_id}</td>
        <td>${esc(g.title)}</td>
        <td>${esc(g.date_release)}</td>
        <td>${esc(g.rating)}</td>
        <td>${g.positive_ratio}%</td>
        <td>${g.user_reviews.toLocaleString()}</td>
        <td>${g.price_final === 0 ? 'Free' : '$' + g.price_final.toFixed(2)}</td>
        <td>${esc(g.source)}</td>
        <td><button type="button" class="btn-sm js-edit-game" data-appid="${g.app_id}">Sửa</button></td>
      </tr>`
      )
      .join('');
  }

  document.getElementById('validate-data-btn').addEventListener('click', async () => {
    const res = await fetch('/api/admin/data/validate');
    const q = await res.json();
    const box = document.getElementById('data-quality-box');
    box.hidden = false;
    box.innerHTML = `
      <strong>Kiểm tra chất lượng dữ liệu:</strong>
      Tổng: ${q.total_games.toLocaleString()} · Thiếu mô tả: ${q.missing_description.toLocaleString()} · Thiếu tags: ${q.missing_tags.toLocaleString()} ·
      Chưa có trong recommendations.csv: ${q.games_without_recommendations_csv.toLocaleString()} · Trùng tên: ${q.duplicate_titles} ·
      Overrides (thêm/sửa): ${q.admin_added_count}/${q.admin_updated_count} · File gốc nguyên vẹn: ${q.raw_files_intact ? 'Có' : 'Không'}
    `;
  });

  const gameModal = document.getElementById('game-form-modal');
  document.getElementById('open-add-game-btn').addEventListener('click', () => {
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
    const res = await fetch(url, {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    if (res.ok) {
      gameModal.close();
      loadDataList();
    } else {
      const err = await res.json();
      alert(err.error || 'Lỗi lưu dữ liệu.');
    }
  });

  document.getElementById('data-search-btn').addEventListener('click', () => {
    currentPage = 1;
    loadDataList();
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

  // 3. AI TRAINING
  async function loadModels() {
    const res = await fetch('/api/admin/models');
    const data = await res.json();
    document.getElementById('models-table-body').innerHTML = (data.versions || [])
      .map(
        (v) => `
      <tr>
        <td><code>${esc(v.version_id)}</code></td>
        <td>${esc((v.created_at || '').slice(0, 19).replace('T', ' '))}</td>
        <td>${(v.games_count || 0).toLocaleString()}</td>
        <td>${esc(v.default_mode || '—')}</td>
        <td>${v.hybrid_alpha ?? '—'}</td>
        <td>${v['test_ndcg@10'] != null ? Number(v['test_ndcg@10']).toFixed(5) : '—'}</td>
        <td>${v.is_active ? 'Đang kích hoạt' : 'Lưu trữ'}</td>
        <td>${v.is_active ? '—' : `<button type="button" class="btn-sm js-activate-model" data-vid="${esc(v.version_id)}">Kích hoạt</button>`}</td>
      </tr>`
      )
      .join('');
  }

  document.getElementById('run-preprocess-btn').addEventListener('click', async () => {
    const box = document.getElementById('train-status-box');
    box.hidden = false;
    box.textContent = 'Đang tiền xử lý danh mục...';
    const res = await fetch('/api/admin/preprocess', { method: 'POST' });
    const d = await res.json();
    box.textContent = `${d.message} (${d.games_count.toLocaleString()} games trong ${d.elapsed_seconds}s)`;
  });

  document.getElementById('train-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = document.getElementById('train-submit-btn');
    const box = document.getElementById('train-status-box');
    btn.disabled = true;
    box.hidden = false;
    box.textContent = 'Đang huấn luyện mô hình TF-IDF và chạy đánh giá thực nghiệm...';
    try {
      const res = await fetch('/api/admin/train', {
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
      const d = await res.json();
      box.textContent = res.ok ? `${d.message} (${d.metadata.training_seconds}s)` : d.error || 'Lỗi huấn luyện.';
      loadModels();
      loadDashboard();
    } finally {
      btn.disabled = false;
    }
  });

  document.getElementById('models-table-body').addEventListener('click', async (e) => {
    const btn = e.target.closest('.js-activate-model');
    if (!btn) return;
    await fetch(`/api/admin/models/${encodeURIComponent(btn.dataset.vid)}/activate`, { method: 'POST' });
    loadModels();
    loadDashboard();
  });

  // 4. AI TESTING
  document.getElementById('test-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const res = await fetch('/api/admin/test', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        query: document.getElementById('test-query').value.trim(),
        genres: document.getElementById('test-genres').value,
        mode: document.getElementById('test-mode').value,
        top_k: Number(document.getElementById('test-topk').value),
      }),
    });
    const d = await res.json();
    if (!res.ok) {
      document.getElementById('test-meta-box').textContent = d.error || 'Lỗi kiểm thử.';
      return;
    }
    document.getElementById('test-meta-box').textContent =
      `Phiên bản: ${d.model_version} · Chế độ: ${d.mode_used} · Thời gian phản hồi: ${d.latency_ms} ms · Mở rộng từ khóa: ${(d.parsed_intent.expanded_terms || []).join(', ') || 'Không'}`;
    document.getElementById('test-table-body').innerHTML = (d.recommendations || [])
      .map(
        (r, i) => `
      <tr>
        <td>${i + 1}</td>
        <td>${esc(r.title)}</td>
        <td>${r.similarity_score}</td>
        <td>${r.popularity_score}</td>
        <td><strong>${r.final_score}</strong></td>
        <td>${esc((r.matched_tags || []).join(', '))}</td>
        <td>${esc(r.explanation)}</td>
      </tr>`
      )
      .join('');
  });

  // 5. MODEL EVALUATION
  async function loadEvaluation() {
    const res = await fetch('/api/admin/evaluation');
    const ev = await res.json();
    if (!res.ok) {
      document.getElementById('eval-protocol-box').textContent = ev.error || 'Chưa có dữ liệu đánh giá.';
      return;
    }

    document.getElementById('eval-protocol-box').innerHTML = `
      <strong>Giao thức đánh giá thực tế:</strong> ${esc(ev.protocol)} ·
      Validation users: <strong>${ev.val_users_count}</strong> · Test users: <strong>${ev.test_users_count}</strong> ·
      Loại trừ review rò rỉ: <strong>${ev.anti_leakage_excluded_reviews}</strong> ·
      Alpha tối ưu: <strong>${ev.best_alpha}</strong> · Chế độ mặc định được chọn: <strong>${esc(ev.recommended_default_mode)}</strong>
    `;

    const labels = {
      popularity_baseline: 'Popularity-Based (Đối chứng)',
      content_based: 'Content-Based (TF-IDF)',
      hybrid_tuned: `Hybrid (α=${ev.best_alpha})`,
    };
    const rows = ['popularity_baseline', 'content_based', 'hybrid_tuned'].map((key) => {
      const m = ev.test_results[key];
      return `
        <tr>
          <td><strong>${esc(labels[key])}</strong></td>
          <td>${m['precision@5']}</td><td>${m['recall@5']}</td><td>${m['ndcg@5']}</td>
          <td>${m['precision@10']}</td><td>${m['recall@10']}</td><td><strong>${m['ndcg@10']}</strong></td>
          <td>${m['precision@20']}</td><td>${m['recall@20']}</td><td>${m['ndcg@20']}</td>
          <td>${m['coverage@10']}</td>
        </tr>`;
    });
    document.getElementById('eval-table-body').innerHTML = rows.join('');

    if (window.Chart) {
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
              backgroundColor: '#64748b',
            },
            {
              label: 'Content-Based',
              data: [t.content_based['precision@10'], t.content_based['recall@10'], t.content_based['ndcg@10']],
              backgroundColor: '#22d3ee',
            },
            {
              label: `Hybrid (α=${ev.best_alpha})`,
              data: [t.hybrid_tuned['precision@10'], t.hybrid_tuned['recall@10'], t.hybrid_tuned['ndcg@10']],
              backgroundColor: '#10b981',
            },
          ],
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          plugins: { legend: { labels: { color: '#94a3b8' } } },
          scales: { x: { ticks: { color: '#94a3b8' } }, y: { ticks: { color: '#94a3b8' } } },
        },
      });

      destroyChart('evalAlpha');
      const curve = ev.validation_curve || [];
      charts.evalAlpha = new Chart(document.getElementById('chart-eval-alpha'), {
        type: 'line',
        data: {
          labels: curve.map((c) => c.alpha),
          datasets: [
            { label: 'Val NDCG@10', data: curve.map((c) => c['ndcg@10']), borderColor: '#10b981', tension: 0.2 },
            { label: 'Val Recall@10', data: curve.map((c) => c['recall@10']), borderColor: '#22d3ee', tension: 0.2 },
          ],
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          plugins: { legend: { labels: { color: '#94a3b8' } } },
          scales: { x: { ticks: { color: '#94a3b8' } }, y: { ticks: { color: '#94a3b8' } } },
        },
      });
    }
  }

  document.getElementById('rerun-eval-btn').addEventListener('click', async () => {
    const btn = document.getElementById('rerun-eval-btn');
    btn.disabled = true;
    btn.textContent = 'Đang đánh giá...';
    try {
      await fetch('/api/admin/evaluation/run', { method: 'POST' });
      await loadEvaluation();
    } finally {
      btn.disabled = false;
      btn.textContent = 'Chạy lại đánh giá';
    }
  });

  document.getElementById('refresh-dashboard-btn').addEventListener('click', loadDashboard);
  loadDashboard();
})();
