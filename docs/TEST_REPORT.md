# Báo cáo Kiểm thử & Nghiệm thu (Stage 7 — Test Report)

## 1. Kết quả chạy bộ kiểm thử tự động (`pytest -v`)
- **Tổng số test:** 14/14 PASSED (`14 passed in 57.02s`, 0 failed, 0 skipped).
- **Phạm vi kiểm thử:**
  - `tests/test_data_pipeline.py` (4 passed): kiểm tra nguyên vẹn 5 tệp gốc, xử lý mô tả/tags rỗng, tuân thủ Rule 7 cho 13,262 game chưa có review trong `recommendations.csv`, và thêm/sửa dữ liệu an toàn qua `admin_overrides.json` có sao lưu.
  - `tests/test_recommender.py` (5 passed): kiểm tra bộ phân tích truy vấn song ngữ Việt/Anh (`query_parser`), cả 3 chế độ (`content`, `popularity`, `hybrid`), lưu/tải `joblib`, công thức `Precision@K` / `Recall@K` / `NDCG@K`, và hồi quy relevance gating cho `recommend_similar_games` + `hybrid`.
  - `tests/test_api_user.py` (2 passed): kiểm tra `/`, `/api/health`, `/api/genres`, `/api/chat` (200 OK & 400 cho input rỗng), `/api/games/<id>` (200 & 404).
  - `tests/test_api_admin.py` (3 passed): kiểm tra `/admin`, `/api/admin/dashboard`, `/api/admin/data`, `/api/admin/data/validate`, `/api/admin/models`, `/api/admin/evaluation`, `/api/admin/test`, và CRUD an toàn.

## 2. Hiệu năng suy luận (Latency Benchmark)
Đo trên phiên bản mô hình `v_20261203_145833` (50,872 game, ma trận TF-IDF thưa `float32` kích thước `50,872 × 25,000`):
- **Min:** `12.8 ms`
- **Median (p50):** `18.31 ms`
- **Max:** `49.3 ms`

## 3. Kiểm toán AI & Các lỗi đã phát hiện, khắc phục
Từ đánh giá của Senior AI Reviewer (`research` subagent, `pro` tier) và Browser UI Verifier (`browser` subagent, `flash` tier):
1. **[HIGH — Đã sửa]** `recommend_similar_games` trước đây thiếu chuẩn hóa `sim_scores` và dùng `alpha=0.2` khiến các game phổ biến nhưng `sim=0.0` (như CS:GO, Terraria) lọt top tương tự *The Witcher 3*. Đã chuẩn hóa theo `max_sim` và áp dụng relevance gating (`sim_scores > 0`); kiểm tra lại *The Witcher 3* (`292030`) trả về 5/5 kết quả `sim >= 0.8029`.
2. **[HIGH — Đã sửa]** `recommend_by_query` ở chế độ `hybrid` cho phép game `sim=0.0` vượt mặt game khớp truy vấn. Đã áp dụng relevance-gated hybrid (`norm_sim * (alpha + (1 - alpha) * popularity_score)`).
3. **[MEDIUM-HIGH — Đã sửa]** `recommend_for_profile_vector` tính `max_sim` trước khi loại bỏ `seed_items`. Đã sửa thứ tự masking trước khi chuẩn hóa, giúp `test_ndcg@10` tăng từ `0.020368` lên `0.028361`.
4. **[MEDIUM — Đã sửa]** Tie-breaking chưa xác định ở `np.argpartition` và `user_reviews` chưa trừ holdout khi đánh giá offline. Đã thêm `np.lexsort` xác định và trừ holdout trên cả `rec_count` lẫn `user_reviews`, đồng thời tách `apply_overrides=False` trong `evaluator.py`.
5. **[LOW — Đã sửa]** Chuẩn hóa tiêu đề (`®`/`™`) khi tìm game neo (`"Witcher 3"` -> `"The Witcher® 3: Wild Hunt"`), hỗ trợ alias nền tảng (`windows`, `macos`, `steam deck`), và sửa responsive header ở màn hình hẹp `352px` + bảng màu biểu đồ `chart-ratings`.

## 4. Kiểm thử giao diện trực tiếp trên trình duyệt
- Verified `http://127.0.0.1:5000/` và `http://127.0.0.1:5000/admin` (cả 5 tab: Dashboard, Data Management, AI Training, AI Testing, Model Evaluation) với **0 lỗi console** và **0 lỗi API**.

## 5. Vấn đề còn tồn tại / Giới hạn đã biết
- Không có lỗi nghiêm trọng còn tồn tại.
- Ảnh bìa game tải từ Steam CDN (`shared.fastly.steamstatic.com`); khi offline hoàn toàn, thẻ game tự động hiển thị SVG fallback tối giản.
- `bo_nao_ai_steam.keras` được giữ nguyên trạng theo Rule 8 (chỉ có 211 game embeddings, không có bảng ánh xạ ID).
