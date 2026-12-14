(() => {
  const numFmt = new Intl.NumberFormat('vi-VN');
  const charts = {};
  let currentPage = 1;
  let cachedGames = [];
  let chartThemed = false;
  let totalCatalogGames = 50872;

  let wbReport = null;
  let bbReport = null;
  let evalReport = null;
  let activeEvalK = '10';
  let toastTimer = null;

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

  const RATING_VI = {
    'Overwhelmingly Positive': 'Cực kỳ tích cực',
    'Very Positive': 'Rất tích cực',
    Positive: 'Tích cực',
    'Mostly Positive': 'Khá tích cực',
    Mixed: 'Trái chiều',
    'Mostly Negative': 'Khá tiêu cực',
    Negative: 'Tiêu cực',
    'Very Negative': 'Rất tiêu cực',
    'Overwhelmingly Negative': 'Cực kỳ tiêu cực',
  };

  const SOURCE_VI = {
    raw: 'Dữ liệu gốc',
    updated: 'Đã sửa',
    custom: 'Mới thêm',
  };

  const MODE_VI = {
    hybrid: 'Hybrid (Kết hợp)',
    content: 'Content-Based (Nội dung)',
    popularity: 'Popularity (Phổ biến)',
  };

  const COMPONENT_VI = {
    'Data Pipeline & Overrides': 'Xử lý dữ liệu & Lưu an toàn',
    'AI Recommender & Metrics': 'Thuật toán gợi ý & Công thức điểm',
    'User Web & Chatbot API': 'Giao diện & API Người dùng',
    'Admin Console API': 'Giao diện & API Quản trị',
  };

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

  function inferRatingFromRatio(ratio) {
    const r = Number(ratio) || 0;
    if (r >= 95) return 'Overwhelmingly Positive';
    if (r >= 80) return 'Very Positive';
    if (r >= 70) return 'Mostly Positive';
    if (r >= 40) return 'Mixed';
    if (r >= 20) return 'Mostly Negative';
    return 'Negative';
  }

  function showToast(message) {
    const el = document.getElementById('admin-toast');
    if (!el) return;
    el.textContent = message;
    el.hidden = false;
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      el.hidden = true;
    }, 3000);
  }

  async function copyText(text, successMsg) {
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(text);
      } else {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        ta.remove();
      }
      showToast(successMsg);
    } catch {
      showToast('Trình duyệt không hỗ trợ sao chép tự động.');
    }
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
        <img src="${esc(steamHeaderUrl(appId))}" alt="${esc(title)}" width="68" height="32" loading="lazy" decoding="async" />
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
      const err = new Error(data.error || `Lỗi máy chủ (${res.status})`);
      err.status = res.status;
      throw err;
    }
    return data;
  }

  function testStatusBadgeHTML(status) {
    if (status === 'passed') return '<span class="test-badge test-badge--pass">Đạt</span>';
    if (status === 'failed' || status === 'error') return '<span class="test-badge test-badge--fail">Không đạt</span>';
    return '<span class="test-badge test-badge--idle">Chưa chạy</span>';
  }

  function setBanner(id, modeClass, text) {
    const box = document.getElementById(id);
    if (!box) return;
    box.hidden = false;
    const isInset = box.classList.contains('status-banner--inset');
    box.className = `status-banner ${isInset ? 'status-banner--inset ' : ''}${modeClass}`;
    box.textContent = text;
  }

  // Navigation
  function activateTab(target) {
    document.querySelectorAll('.nav-tab').forEach((b) => {
      b.classList.toggle('is-active', b.dataset.tab === target);
    });
    document.querySelectorAll('.tab-panel').forEach((p) => {
      p.hidden = p.id !== `tab-${target}`;
    });
    if (target === 'data') loadDataList();
    if (target === 'training') loadModels();
    if (target === 'testing') loadSoftwareTestingTab();
    if (target === 'evaluation') loadEvaluation();
  }

  document.querySelectorAll('.nav-tab').forEach((btn) => {
    btn.addEventListener('click', () => activateTab(btn.dataset.tab));
  });

  // 1. TỔNG QUAN (DASHBOARD)
  async function loadDashboard() {
    try {
      const d = await fetchJSON('/api/admin/dashboard');
      totalCatalogGames = Number(d.total_games) || 50872;
      document.getElementById('kpi-games').textContent = fmtInt(d.total_games);
      document.getElementById('kpi-users').textContent = fmtInt(d.total_users);
      document.getElementById('kpi-reviews').textContent = fmtInt(d.total_reviews);

      const m = d.active_model || {};
      const modeLabel = MODE_VI[m.default_mode] || m.default_mode || 'Chưa tải';
      document.getElementById('kpi-model').textContent = m.loaded ? modeLabel : 'Chưa kích hoạt';
      document.getElementById('kpi-model-meta').textContent = m.loaded
        ? `Phiên bản ${m.active_version} · Đang hoạt động`
        : 'Vui lòng huấn luyện mô hình';
      document.getElementById('admin-active-badge').textContent = m.loaded
        ? `Đang chạy: ${modeLabel}`
        : 'Chưa có mô hình';

      const rDist = d.rating_distribution || {};
      const totalRated = Object.values(rDist).reduce((a, b) => a + Number(b || 0), 0) || 1;
      const orderedKeys = [
        ...RATING_ORDER.filter((k) => k in rDist),
        ...Object.keys(rDist).filter((k) => !RATING_ORDER.includes(k)),
      ];
      document.getElementById('rating-dist-list').innerHTML = orderedKeys
        .map((label) => {
          const cnt = Number(rDist[label] || 0);
          const pctNum = ((cnt / totalRated) * 100).toFixed(1);
          const barW = Math.max(1, Math.round((cnt / totalRated) * 100));
          const tone = ratingTone(label);
          const viLabel = RATING_VI[label] ? `${RATING_VI[label]} (${label})` : label;
          return `
            <div class="dist-row">
              <div class="dist-row-head">
                <span class="dist-row-label">${esc(viLabel)}</span>
                <span class="dist-row-val">${fmtInt(cnt)} (${pctNum}%)</span>
              </div>
              <div class="dist-track"><div class="dist-fill dist-fill--${tone}" style="width:${barW}%"></div></div>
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
                label: 'Số lượng game',
                data: topG.map((x) => x.count),
                backgroundColor: '#4c9dff',
                borderRadius: 3,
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
      showToast(err.message);
    }
  }

  // 2. QUẢN LÝ GAME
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
          const viRating = RATING_VI[g.rating] || g.rating;
          return `
            <tr>
              <td>
                <div class="game-cell">
                  ${thumbHTML(g.app_id, g.title)}
                  <div class="game-cell-info">
                    <span class="game-cell-title">${esc(g.title)}</span>
                    <span class="cell-sub mono">#${g.app_id}</span>
                  </div>
                </div>
              </td>
              <td class="mono">${esc(g.date_release)}</td>
              <td>
                <div class="cell-stack">
                  <span class="rating rating--${tone}"><span class="rating-dot" aria-hidden="true"></span><span>${esc(viRating)} (${g.positive_ratio}%)</span></span>
                  <span class="cell-sub">${fmtInt(g.user_reviews)} lượt đánh giá</span>
                </div>
              </td>
              <td class="col-num">${g.price_final === 0 ? 'Miễn phí' : '$' + g.price_final.toFixed(2)}</td>
              <td><span class="tag">${esc(SOURCE_VI[g.source] || g.source)}</span></td>
              <td class="col-action"><button type="button" class="btn btn-secondary btn-sm js-edit-game" data-appid="${g.app_id}">Chỉnh sửa</button></td>
            </tr>
          `;
        })
        .join('');
    } catch (err) {
      document.getElementById('data-table-body').innerHTML = `<tr><td colspan="6">${esc(err.message)}</td></tr>`;
    }
  }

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
    document.getElementById('game-modal-title').textContent = `Chỉnh sửa: ${g.title}`;
    document.getElementById('gm-mode').value = 'edit';
    document.getElementById('gm-appid').value = String(appId);
    document.getElementById('gm-title').value = g.title;
    document.getElementById('gm-price').value = String(g.price_final);
    document.getElementById('gm-ratio').value = String(g.positive_ratio);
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
    const ratioVal = Number(document.getElementById('gm-ratio').value);
    const payload = {
      title: document.getElementById('gm-title').value.trim(),
      price_final: Number(document.getElementById('gm-price').value),
      positive_ratio: ratioVal,
      rating: inferRatingFromRatio(ratioVal),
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
      showToast(mode === 'add' ? 'Đã thêm trò chơi mới thành công.' : 'Đã lưu thay đổi thông tin trò chơi.');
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
  document.getElementById('data-source-filter').addEventListener('change', () => {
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

  // 3. HUẤN LUYỆN AI
  async function loadModels() {
    try {
      const data = await fetchJSON('/api/admin/models');
      document.getElementById('models-table-body').innerHTML = (data.versions || [])
        .map((v) => {
          const modeText = MODE_VI[v.default_mode] || v.default_mode || '—';
          return `
            <tr>
              <td class="mono">${esc(v.version_id)}</td>
              <td class="mono">${esc((v.created_at || '').slice(0, 16).replace('T', ' '))}</td>
              <td class="col-num">${fmtInt(v.games_count)}</td>
              <td>${esc(modeText)}${v.hybrid_alpha != null ? ` (α=${v.hybrid_alpha})` : ''}</td>
              <td class="col-num">${v['test_ndcg@10'] != null ? Number(v['test_ndcg@10']).toFixed(4) : '—'}</td>
              <td>
                <span class="status-dot-label">
                  <span class="status-dot ${v.is_active ? 'status-dot--active' : ''}" aria-hidden="true"></span>
                  <span>${v.is_active ? 'Đang sử dụng' : 'Bản lưu'}</span>
                </span>
              </td>
              <td class="col-action">${
                v.is_active
                  ? '<span class="cell-sub">Đang chạy</span>'
                  : `<button type="button" class="btn btn-secondary btn-sm js-activate-model" data-vid="${esc(v.version_id)}">Sử dụng bản này</button>`
              }</td>
            </tr>
          `;
        })
        .join('');
    } catch (err) {
      document.getElementById('models-table-body').innerHTML = `<tr><td colspan="7">${esc(err.message)}</td></tr>`;
    }
  }

  document.getElementById('train-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = document.getElementById('train-submit-btn');
    btn.disabled = true;
    setBanner('train-status-box', 'is-busy', 'Đang huấn luyện mô hình mới và kiểm tra độ chính xác... Vui lòng đợi trong giây lát.');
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
      setBanner('train-status-box', 'is-ok', `${d.message} (Hoàn tất sau ${d.metadata.training_seconds} giây)`);
      evalReport = null;
      loadModels();
      loadDashboard();
    } catch (err) {
      setBanner('train-status-box', 'is-error', err.message || 'Lỗi huấn luyện mô hình.');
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
      evalReport = null;
      loadModels();
      loadDashboard();
      showToast(`Đã chuyển sang sử dụng phiên bản ${btn.dataset.vid}.`);
    } catch (err) {
      setBanner('train-status-box', 'is-error', err.message);
      btn.disabled = false;
    }
  });

  // 4. KIỂM THỬ HỆ THỐNG (HỘP ĐEN + HỘP TRẮNG + THỬ NHANH)
  function updateTestingKPIs() {
    if (bbReport && bbReport.summary) {
      const s = bbReport.summary;
      const ran = s.total - s.not_run;
      document.getElementById('bb-kpi-score').textContent = ran > 0 ? `${s.passed} / ${s.total} đạt` : `${s.total} kịch bản`;
      document.getElementById('bb-kpi-meta').textContent =
        s.avg_latency_ms != null ? `Phản hồi trung bình ${s.avg_latency_ms} ms` : '12 kịch bản Giao diện & API';
    }

    if (wbReport && wbReport.summary) {
      const s = wbReport.summary;
      const ran = s.total - s.not_run;
      document.getElementById('wb-kpi-score').textContent = ran > 0 ? `${s.passed} / ${s.total} đạt` : `${s.total} bài test`;
      document.getElementById('wb-kpi-meta').textContent =
        wbReport.total_duration_ms != null
          ? `Đã kiểm tra ${s.total_assertions} điều kiện trong code`
          : 'Chưa chạy Pytest';
    }

    const wbExec = wbReport ? wbReport.summary.total - wbReport.summary.not_run : 0;
    const wbPass = wbReport ? wbReport.summary.passed : 0;
    const bbExec = bbReport ? bbReport.summary.total - bbReport.summary.not_run : 0;
    const bbPass = bbReport ? bbReport.summary.passed : 0;
    const totalExec = wbExec + bbExec;
    const totalPass = wbPass + bbPass;
    const totalFail = (wbReport?.summary?.failed || 0) + (bbReport?.summary?.failed || 0);

    if (totalExec > 0) {
      document.getElementById('testing-kpi-rate').textContent =
        totalFail === 0 ? 'Ổn định (100% đạt)' : `Có ${totalFail} mục lỗi`;
      document.getElementById('testing-kpi-status').textContent = `Đã vượt qua ${totalPass}/${totalExec} bài kiểm tra tự động`;
    } else {
      document.getElementById('testing-kpi-rate').textContent = 'Sẵn sàng kiểm tra';
      document.getElementById('testing-kpi-status').textContent = 'Bấm nút chạy kiểm thử bên dưới';
    }
  }

  function renderBlackboxTable() {
    const rows = bbReport?.cases || [];
    const tbody = document.getElementById('bb-table-body');
    if (!rows.length) {
      tbody.innerHTML = '<tr><td colspan="6" class="muted-text">Chưa có dữ liệu Test Case.</td></tr>';
      return;
    }
    tbody.innerHTML = rows
      .map(
        (tc) => `
        <tr>
          <td class="mono"><strong>${esc(tc.id)}</strong></td>
          <td>
            <div class="cell-stack">
              <span class="cell-title">${esc(tc.title)}</span>
              <span class="cell-sub">${esc(tc.category)}</span>
            </div>
          </td>
          <td><span class="cell-code">${esc(tc.input)}</span></td>
          <td>${esc(tc.expected)}</td>
          <td>
            <div class="cell-stack">
              <span>${esc(tc.actual)}</span>
              ${tc.latency_ms != null ? `<span class="cell-sub mono">${tc.latency_ms} ms</span>` : ''}
            </div>
          </td>
          <td>${testStatusBadgeHTML(tc.status)}</td>
        </tr>
      `
      )
      .join('');
  }

  function renderWhiteboxTable() {
    const rows = wbReport?.tests || [];
    const tbody = document.getElementById('wb-table-body');
    if (!rows.length) {
      tbody.innerHTML = '<tr><td colspan="5" class="muted-text">Chưa tải được danh sách Pytest.</td></tr>';
      return;
    }
    tbody.innerHTML = rows
      .map(
        (t) => `
        <tr>
          <td class="mono"><strong>${esc(t.id)}</strong></td>
          <td>
            <div class="cell-stack">
              <span class="cell-title">${esc(COMPONENT_VI[t.component] || t.component)}</span>
              <span class="cell-sub mono">${esc(t.file)}</span>
            </div>
          </td>
          <td>
            <div class="cell-stack">
              <span>${esc(t.description)}</span>
              <span class="cell-sub mono">Hàm: ${esc(t.function)}</span>
              ${t.message ? `<div class="cell-err">${esc(t.message)}</div>` : ''}
            </div>
          </td>
          <td class="col-num">${t.duration_ms != null ? `${t.duration_ms} ms` : '—'}</td>
          <td>${testStatusBadgeHTML(t.status)}</td>
        </tr>
      `
      )
      .join('');
  }

  async function loadSoftwareTestingTab() {
    try {
      const [wb, bb] = await Promise.all([
        fetchJSON('/api/admin/testing/whitebox'),
        fetchJSON('/api/admin/testing/blackbox'),
      ]);
      wbReport = wb;
      bbReport = bb;
      renderBlackboxTable();
      renderWhiteboxTable();
      updateTestingKPIs();
      if (bbReport.summary && bbReport.summary.not_run === bbReport.summary.total) {
        await executeBlackboxSuite();
      }
    } catch (err) {
      setBanner('bb-status-banner', 'is-error', err.message);
    }
  }

  async function executeBlackboxSuite() {
    const btn = document.getElementById('bb-run-btn');
    btn.disabled = true;
    setBanner('bb-status-banner', 'is-busy', 'Đang chạy 12 Test Case kiểm thử hộp đen...');
    try {
      bbReport = await fetchJSON('/api/admin/testing/blackbox/run', { method: 'POST' });
      renderBlackboxTable();
      updateTestingKPIs();
      const s = bbReport.summary;
      setBanner(
        'bb-status-banner',
        s.failed === 0 ? 'is-ok' : 'is-error',
        `Đã kiểm tra xong: ${s.passed}/${s.total} Test Case đạt yêu cầu (tốc độ phản hồi trung bình ${s.avg_latency_ms} ms).`
      );
    } catch (err) {
      setBanner('bb-status-banner', 'is-error', err.message);
    } finally {
      btn.disabled = false;
    }
  }

  async function executeWhiteboxSuite() {
    const btn = document.getElementById('wb-run-btn');
    btn.disabled = true;
    setBanner('wb-status-banner', 'is-busy', 'Đang chạy bộ kiểm thử mã nguồn Pytest... Quá trình này mất khoảng 30–60 giây.');
    try {
      wbReport = await fetchJSON('/api/admin/testing/whitebox/run', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ suite: 'all' }),
      });
      renderWhiteboxTable();
      updateTestingKPIs();
      const s = wbReport.summary;
      setBanner(
        'wb-status-banner',
        s.failed === 0 ? 'is-ok' : 'is-error',
        `Đã chạy xong Pytest: ${s.passed}/${s.total} bài kiểm thử mã nguồn đạt yêu cầu.`
      );
    } catch (err) {
      setBanner('wb-status-banner', 'is-error', err.message);
    } finally {
      btn.disabled = false;
    }
  }

  // Sub-tab switcher (only 1 section visible at a time -> super clean!)
  document.querySelectorAll('.js-testing-subtab').forEach((btn) => {
    btn.addEventListener('click', () => {
      const sub = btn.dataset.subtab;
      document.querySelectorAll('.js-testing-subtab').forEach((b) => {
        const active = b === btn;
        b.classList.toggle('is-selected', active);
        b.setAttribute('aria-selected', active ? 'true' : 'false');
      });
      document.getElementById('testing-sec-blackbox').hidden = sub !== 'blackbox';
      document.getElementById('testing-sec-whitebox').hidden = sub !== 'whitebox';
      document.getElementById('testing-sec-sandbox').hidden = sub !== 'sandbox';
      if (sub === 'sandbox' && !document.getElementById('test-table-body').children.length) {
        runSandboxQuery();
      }
    });
  });

  document.getElementById('bb-run-btn').addEventListener('click', executeBlackboxSuite);
  document.getElementById('wb-run-btn').addEventListener('click', executeWhiteboxSuite);

  document.getElementById('bb-copy-md-btn').addEventListener('click', () => {
    const rows = bbReport?.cases || [];
    if (!rows.length) return;
    const st = (s) => (s === 'passed' ? 'Đạt' : s === 'failed' ? 'Không đạt' : 'Chưa chạy');
    const lines = [
      '| Mã TC | Chức năng | Đầu vào | Kết quả mong đợi | Kết quả thực tế | Kết luận |',
      '|---|---|---|---|---|---|',
      ...rows.map((tc) => `| ${tc.id} | ${tc.title} | \`${tc.input}\` | ${tc.expected} | ${tc.actual} | ${st(tc.status)} |`),
    ];
    copyText(lines.join('\n'), 'Đã sao chép bảng Test Case hộp đen để dán vào báo cáo.');
  });

  document.getElementById('wb-copy-md-btn').addEventListener('click', () => {
    const rows = wbReport?.tests || [];
    if (!rows.length) return;
    const st = (s) => (s === 'passed' ? 'Đạt' : s === 'failed' || s === 'error' ? 'Không đạt' : 'Chưa chạy');
    const lines = [
      '| Mã | Nhóm mã nguồn | Hàm kiểm thử | Nội dung kiểm tra | Kết luận |',
      '|---|---|---|---|---|',
      ...rows.map(
        (t) => `| ${t.id} | ${COMPONENT_VI[t.component] || t.component} | \`${t.function}\` | ${t.description} | ${st(t.status)} |`
      ),
    ];
    copyText(lines.join('\n'), 'Đã sao chép bảng Kiểm thử hộp trắng để dán vào báo cáo.');
  });

  // Sandbox quick query test
  async function runSandboxQuery() {
    const btn = document.getElementById('test-submit-btn');
    const metaBox = document.getElementById('test-meta-box');
    const tbody = document.getElementById('test-table-body');
    btn.disabled = true;
    try {
      const d = await fetchJSON('/api/admin/test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          query: document.getElementById('test-query').value.trim(),
          mode: document.getElementById('test-mode').value,
          top_k: 8,
        }),
      });
      const intent = d.parsed_intent || {};
      const understood = (intent.expanded_terms || []).join(', ') || 'Theo từ khóa gốc';
      metaBox.className = 'test-meta-box muted-text';
      metaBox.textContent = `Hệ thống hiểu chủ đề: ${understood}${
        intent.max_price != null ? ` · Giới hạn giá: <= $${intent.max_price}` : ''
      } · Phản hồi trong ${d.latency_ms} ms.`;

      tbody.innerHTML = (d.recommendations || [])
        .map((r, i) => {
          const scoreLabel =
            d.mode_used === 'popularity'
              ? `${Number(r.popularity_score).toFixed(3)} (độ phổ biến)`
              : `${r.match_percent}%`;
          return `
            <tr>
              <td class="col-num">${i + 1}</td>
              <td><strong>${esc(r.title)}</strong></td>
              <td class="col-num">${r.price_final === 0 ? 'Miễn phí' : '$' + Number(r.price_final).toFixed(2)}</td>
              <td class="col-num"><strong>${esc(scoreLabel)}</strong></td>
              <td>${esc(r.explanation)}</td>
            </tr>
          `;
        })
        .join('');
    } catch (err) {
      metaBox.className = 'test-meta-box delta-neg';
      metaBox.textContent = `Kiểm tra bắt lỗi đầu vào (HTTP ${err.status || 400}): ${err.message}`;
      tbody.innerHTML = `<tr><td colspan="5" class="muted-text">Hệ thống đã chặn truy vấn không hợp lệ và trả thông báo rõ ràng cho người dùng.</td></tr>`;
    } finally {
      btn.disabled = false;
    }
  }

  document.getElementById('test-form').addEventListener('submit', (e) => {
    e.preventDefault();
    runSandboxQuery();
  });

  document.querySelectorAll('.js-test-preset').forEach((chip) => {
    chip.addEventListener('click', () => {
      document.getElementById('test-query').value = chip.dataset.query || '';
      document.getElementById('test-mode').value = chip.dataset.mode || 'hybrid';
      runSandboxQuery();
    });
  });

  // 5. ĐÁNH GIÁ MÔ HÌNH AI (OFFLINE TOP-K)
  function pctLiftText(val, base) {
    const v = Number(val) || 0;
    const b = Number(base) || 0;
    if (b <= 0) return '—';
    const pct = ((v - b) / b) * 100;
    return `${pct >= 0 ? '+' : ''}${pct.toFixed(1)}%`;
  }

  function renderAlphaCurveChart() {
    if (!evalReport || !window.Chart) return;
    applyChartTheme();
    destroyChart('evalAlpha');
    const curve = evalReport.validation_curve || [];
    charts.evalAlpha = new Chart(document.getElementById('chart-eval-alpha'), {
      type: 'line',
      data: {
        labels: curve.map((c) => `α = ${c.alpha}`),
        datasets: [
          {
            label: 'Điểm xếp hạng Validation (NDCG@10)',
            data: curve.map((c) => c['ndcg@10']),
            borderColor: '#4c9dff',
            pointRadius: curve.map((c) => (Number(c.alpha) === Number(evalReport.best_alpha) ? 6 : 3)),
            tension: 0.2,
          },
          {
            label: 'Tỷ lệ tìm thấy game thích (Recall@10)',
            data: curve.map((c) => c['recall@10']),
            borderColor: '#7cc49a',
            pointRadius: 3,
            tension: 0.2,
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: { legend: { labels: { color: '#a7adb6' } } },
      },
    });
  }

  function renderEvaluationView() {
    if (!evalReport) return;
    const ev = evalReport;
    const k = activeEvalK;
    const t = ev.test_results || {};
    const pop = t.popularity_baseline || {};
    const cb = t.content_based || {};
    const hyb = t.hybrid_tuned || {};

    const liftVsCb = pctLiftText(hyb[`ndcg@${k}`], cb[`ndcg@${k}`]);
    const liftVsPop = pctLiftText(hyb[`ndcg@${k}`], pop[`ndcg@${k}`]);

    document.getElementById('eval-winner-title').textContent = `Mô hình hiệu quả nhất: Hybrid — Kết hợp Nội dung & Độ phổ biến (α = ${ev.best_alpha})`;
    document.getElementById('eval-winner-desc').textContent = `Ở mức Top ${k}, mô hình Hybrid đạt điểm chất lượng xếp hạng NDCG@${k} = ${Number(
      hyb[`ndcg@${k}`] || 0
    ).toFixed(4)}, cao hơn ${liftVsCb} so với Content-Based và cao hơn ${liftVsPop} so với Popularity trên tập ${fmtInt(
      ev.test_users_count
    )} người chơi kiểm thử độc lập.`;

    // Simple, clear 6-column comparison table
    document.getElementById('eval-table-head').innerHTML = `
      <tr>
        <th scope="col">Mô hình so sánh</th>
        <th scope="col" class="col-num">Precision@${k}<span class="th-hint">Tỷ lệ gợi ý trúng</span></th>
        <th scope="col" class="col-num">Recall@${k}<span class="th-hint">Độ phủ sở thích</span></th>
        <th scope="col" class="col-num">NDCG@${k}<span class="th-hint">Chất lượng thứ tự</span></th>
        <th scope="col" class="col-num">Coverage@10<span class="th-hint">Độ đa dạng game</span></th>
        <th scope="col">Đánh giá kết quả</th>
      </tr>
    `;

    const rows = [
      {
        key: 'popularity_baseline',
        name: 'Popularity-Based',
        sub: 'Chỉ gợi ý theo độ phổ biến trên Steam',
        note: 'Mô hình cơ sở 1',
        noteCls: 'muted-text',
      },
      {
        key: 'content_based',
        name: 'Content-Based (TF-IDF)',
        sub: 'Chỉ so khớp nội dung & thể loại game',
        note: 'Mô hình cơ sở 2',
        noteCls: 'muted-text',
      },
      {
        key: 'hybrid_tuned',
        name: `Hybrid (α = ${ev.best_alpha})`,
        sub: 'Kết hợp độ khớp nội dung và độ phổ biến',
        note: `Tốt nhất (${liftVsCb} so với Content)`,
        noteCls: 'delta-pos',
      },
    ];

    document.getElementById('eval-table-body').innerHTML = rows
      .map((r) => {
        const m = t[r.key] || {};
        const covPct = ((Number(m['coverage@10']) || 0) * 100).toFixed(2);
        const covGames = Math.max(1, Math.round((Number(m['coverage@10']) || 0) * totalCatalogGames));
        const isBest = r.key === 'hybrid_tuned';
        return `
          <tr class="${isBest ? 'is-best' : ''}">
            <td>
              <div class="cell-stack">
                <span class="cell-title">${esc(r.name)}</span>
                <span class="cell-sub">${esc(r.sub)}</span>
              </div>
            </td>
            <td class="col-num">${Number(m[`precision@${k}`] || 0).toFixed(4)}</td>
            <td class="col-num">${Number(m[`recall@${k}`] || 0).toFixed(4)}</td>
            <td class="col-num"><strong>${Number(m[`ndcg@${k}`] || 0).toFixed(4)}</strong></td>
            <td class="col-num">${covPct}% <span class="cell-sub">(~${fmtInt(covGames)} game)</span></td>
            <td class="${r.noteCls}">${esc(r.note)}</td>
          </tr>
        `;
      })
      .join('');

    // Coverage visual bars
    const maxCov = Math.max(Number(cb['coverage@10']) || 0.001, Number(hyb['coverage@10']) || 0.001, Number(pop['coverage@10']) || 0.001);
    const covRows = [
      { label: 'Content-Based (Đa dạng nhất)', raw: Number(cb['coverage@10']) || 0, tone: 'pos' },
      { label: `Hybrid (α = ${ev.best_alpha}) — Cân bằng chính xác & đa dạng`, raw: Number(hyb['coverage@10']) || 0, tone: 'mix' },
      { label: 'Popularity (Chỉ lặp lại ít game nổi tiếng)', raw: Number(pop['coverage@10']) || 0, tone: 'neg' },
    ];
    document.getElementById('eval-coverage-bars').innerHTML = covRows
      .map((c) => {
        const w = Math.max(2, Math.round((c.raw / maxCov) * 100));
        const gamesCnt = Math.max(1, Math.round(c.raw * totalCatalogGames));
        return `
          <div class="dist-row">
            <div class="dist-row-head">
              <span class="dist-row-label">${esc(c.label)}</span>
              <span class="dist-row-val">${(c.raw * 100).toFixed(2)}% (~${fmtInt(gamesCnt)} game)</span>
            </div>
            <div class="dist-track"><div class="dist-fill dist-fill--${c.tone}" style="width:${w}%"></div></div>
          </div>
        `;
      })
      .join('');

    // Comparison Bar Chart
    if (window.Chart) {
      applyChartTheme();
      document.getElementById('eval-compare-chart-title').textContent = `Biểu đồ so sánh 3 mô hình (Top ${k})`;
      destroyChart('evalCompare');
      charts.evalCompare = new Chart(document.getElementById('chart-eval-compare'), {
        type: 'bar',
        data: {
          labels: [`Precision@${k}`, `Recall@${k}`, `NDCG@${k}`],
          datasets: [
            {
              label: 'Popularity',
              data: [pop[`precision@${k}`], pop[`recall@${k}`], pop[`ndcg@${k}`]],
              backgroundColor: '#5b636e',
              borderRadius: 3,
            },
            {
              label: 'Content-Based',
              data: [cb[`precision@${k}`], cb[`recall@${k}`], cb[`ndcg@${k}`]],
              backgroundColor: '#8a929c',
              borderRadius: 3,
            },
            {
              label: `Hybrid (α=${ev.best_alpha})`,
              data: [hyb[`precision@${k}`], hyb[`recall@${k}`], hyb[`ndcg@${k}`]],
              backgroundColor: '#4c9dff',
              borderRadius: 3,
            },
          ],
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          plugins: { legend: { labels: { color: '#a7adb6' } } },
        },
      });
    }

    document.getElementById('eval-protocol-note').textContent = `Hệ thống thử các mức α từ 0.0 (chỉ tính độ phổ biến) đến 1.0 (chỉ tính nội dung) trên ${fmtInt(
      ev.val_users_count
    )} người dùng Validation (đã loại trừ ${fmtInt(
      ev.anti_leakage_excluded_reviews
    )} đánh giá ẩn để chống rò rỉ dữ liệu). Mức α = ${ev.best_alpha} cho kết quả NDCG@10 cao nhất.`;

    if (document.getElementById('eval-alpha-details').open) {
      renderAlphaCurveChart();
    }
  }

  document.getElementById('eval-alpha-details').addEventListener('toggle', (e) => {
    if (e.target.open) {
      renderAlphaCurveChart();
    }
  });

  async function loadEvaluation() {
    try {
      evalReport = await fetchJSON('/api/admin/evaluation');
      renderEvaluationView();
    } catch (err) {
      document.getElementById('eval-winner-title').textContent = 'Không tải được dữ liệu đánh giá';
      document.getElementById('eval-winner-desc').textContent = err.message;
    }
  }

  document.querySelectorAll('.js-eval-kview').forEach((btn) => {
    btn.addEventListener('click', () => {
      activeEvalK = btn.dataset.k || '10';
      document.querySelectorAll('.js-eval-kview').forEach((b) => {
        const active = b === btn;
        b.classList.toggle('is-selected', active);
        b.setAttribute('aria-selected', active ? 'true' : 'false');
      });
      renderEvaluationView();
    });
  });

  document.getElementById('eval-copy-md-btn').addEventListener('click', () => {
    if (!evalReport || !evalReport.test_results) return;
    const t = evalReport.test_results;
    const k = activeEvalK;
    const rows = [
      ['Popularity-Based (Đối chứng)', t.popularity_baseline],
      ['Content-Based (TF-IDF)', t.content_based],
      [`**Hybrid (α = ${evalReport.best_alpha} — Đề xuất)**`, t.hybrid_tuned],
    ];
    const lines = [
      `| Mô hình | Precision@${k} | Recall@${k} | NDCG@${k} | Coverage@10 |`,
      '|---|---:|---:|---:|---:|',
      ...rows.map(
        ([name, m]) =>
          `| ${name} | ${Number(m[`precision@${k}`] || 0).toFixed(6)} | ${Number(m[`recall@${k}`] || 0).toFixed(6)} | ${Number(
            m[`ndcg@${k}`] || 0
          ).toFixed(6)} | ${Number(m['coverage@10'] || 0).toFixed(6)} |`
      ),
    ];
    copyText(lines.join('\n'), `Đã sao chép bảng kết quả Top ${k} để dán vào báo cáo.`);
  });

  document.getElementById('rerun-eval-btn').addEventListener('click', async () => {
    const btn = document.getElementById('rerun-eval-btn');
    btn.disabled = true;
    btn.textContent = 'Đang chấm điểm...';
    try {
      evalReport = await fetchJSON('/api/admin/evaluation/run', { method: 'POST' });
      renderEvaluationView();
      showToast('Đã cập nhật kết quả đánh giá mô hình.');
    } catch (err) {
      showToast(err.message);
    } finally {
      btn.disabled = false;
      btn.textContent = 'Đánh giá lại';
    }
  });

  document.getElementById('refresh-dashboard-btn').addEventListener('click', loadDashboard);
  loadDashboard();
})();
