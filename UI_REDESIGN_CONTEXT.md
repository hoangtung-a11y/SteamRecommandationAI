# UI REDESIGN CONTEXT — SteamPulse AI

## 1. Kiến trúc & Stack hiện tại (Audit)
- **Backend**: Flask (`app.py` -> `src/backend/app_factory.py`), Jinja2 templates (`templates/index.html`, `templates/admin.html`), static assets (`static/css/{tokens,user,admin}.css`, `static/js/{user,admin}.js`). Không dùng bundler hay framework JS. Admin sử dụng Chart.js 4.4.7 qua CDN.
- **API người dùng (giữ nguyên contract)**:
  - `GET /api/health` -> `{status, model:{loaded, active_version, created_at, games_count, vocab_size, default_mode, hybrid_alpha}}`
  - `GET /api/genres?limit=N` (`5..150`) -> `{genres:[{tag, count}]}`
  - `POST /api/chat` body `{message, genres[], top_k(1..20), mode(auto|content|hybrid|popularity), max_price|null, platforms[](win|mac|linux|steam_deck), min_positive_ratio?}` -> `{reply, model_used, model_version, hybrid_alpha, parsed_intent, latency_ms, recommendations[]}` (bắt buộc có `message` hoặc `genres`, rỗng trả 400).
  - `GET /api/games/<id>` -> `{game, similar_games[]}` (404 nếu không tồn tại).
- **Thay đổi backend duy nhất được phép**:
  - Thêm route read-only `GET /api/admin/data/summary` trong `src/backend/routes_admin.py` đọc từ `dm.get_eda_summary()` (`data/processed/eda_summary.json`) để phục vụ 2 tab mới trong Admin (Người dùng & Đánh giá) mà không đụng tới `src/ai/*`, `src/backend/services.py`, hay dữ liệu gốc.

## 2. Các vấn đề thiết kế đã phát hiện (Audit)
1. **Thiếu trang chủ / khám phá**: Toàn bộ `/` chỉ là 1 màn hình chat + rail lọc 310px ngang hàng; không có khu vực nổi bật hay duyệt theo thể loại.
2. **Màu sắc & typography kiểu template AI**: Accent cyan neon `#22d3ee` dùng tràn lan; 3 font (`Space Grotesk`, `Inter`, `JetBrains Mono`) với heading weight 700.
3. **Lạm dụng pill bo tròn 999px**: Status pill, genre chip, prompt pill, tag pill đều bo tròn 999px; 45 chip thể loại kèm số đếm trong hộp cuộn 200px gây nhiễu.
4. **Copy kỹ thuật & điều hướng thiếu phân cấp**: Welcome card nhắc TF-IDF với người dùng cuối; nút "Admin Console" đặt ngang hàng thao tác chính.
5. **Thẻ game đồng dạng & hiển thị sai ngữ nghĩa điểm**: Badge giá đè lên ảnh; 3 nút ngang hàng; hiển thị "% phù hợp" ngay cả khi `mode_used === 'popularity'`.
6. **Fallback ảnh kém**: Dùng SVG chứa chữ `"Steam Game Cover"` và `onerror` inline.
7. **Modal chi tiết hạn chế**: `<dialog>` nhỏ, có style inline, bỏ qua `similar_games` dù `/api/games/<id>` đã trả về.
8. **Trải nghiệm Chatbot/Finder**: Bong bóng chat lớn, nút reset xóa sạch lịch sử, lỗi xếp chồng banner, không hiển thị `parsed_intent`, trộn bộ lọc người dùng với chọn thuật toán AI.
9. **Admin Console**: Tab đánh số (`1. Dashboard`), trộn Anh/Việt, biểu đồ doughnut 9 màu cầu vồng, các KPI card giống hệt nhau, thiếu màn hình xem dữ liệu người dùng và đánh giá, dùng `alert()` và style inline.

## 3. Quy tắc dữ liệu thật (Không hiển thị số giả)
- `match_percent` chỉ có ý nghĩa "% phù hợp" khi `model_used` là `content` hoặc `hybrid`. Ở `popularity` đây là điểm phổ biến -> **không** hiển thị là "% phù hợp".
- `/api/games/<id>` trả `match_percent` tính từ `popularity_scores` -> **không** hiển thị "% phù hợp" ở trang chi tiết (chỉ hiện khối "Phù hợp với yêu cầu của bạn" khi có cache từ phiên tìm kiếm `recCache` với `model_used !== 'popularity'`).
- Ở chế độ `popularity`, `explanation` có câu mẫu liên quan độ tương đồng -> **không** hiển thị `explanation` trên kệ/hero trang chủ.
- `popularity_score` = `0.55 * norm_reviews + 0.45 * bayesian_rate` -> mô tả chính xác: "Xếp theo số lượt đánh giá và tỉ lệ đánh giá tích cực trên Steam".
- `similarity_score` trong `similar_games` là cosine similarity thật -> hiển thị `{round(similarity_score * 100)}% tương đồng nội dung`.

## 4. Direction & Design System (Giai đoạn 2)
- **Direction**:
  - *Product*: Công cụ tiếng Việt giúp người chơi mô tả kiểu game muốn chơi và nhận gợi ý Steam có lý do rõ ràng.
  - *Character*: Chính xác, về đêm, có xúc giác.
  - *World*: Thư viện game Steam lúc khuya — artwork thật, kệ game, keycap.
  - *Moments*: (1) Hero artwork thật (`library_hero.jpg`) của game nổi bật, (2) Kết quả #1 dạng lớn với ảnh capsule (`capsule_616x353.jpg`).
  - *Signature*: Thanh đo phân đoạn 10 ô (segmented `.meter`) dùng duy nhất cho `% phù hợp` (khi có thật) và `% đánh giá tích cực`.
- **Palette**:
  - Canvas/Surfaces: `--bg: #0e1217`, `--surface-1: #141920`, `--surface-2: #1a2029`, `--surface-3: #222a35`.
  - Lines: `--line: rgba(236,232,225,.08)`, `--line-strong: rgba(236,232,225,.14)`.
  - Text: `--text-1: #ece8e1`, `--text-2: #a7adb6`, `--text-3: #6e7681`.
  - Primary accent: `--accent: #4c9dff` (`hover: #6aaeff`, `ink: #06101d`).
  - Semantic tones: `--tone-pos: #7cc49a`, `--tone-mix: #c8a96a`, `--tone-neg: #d27a6a`.
- **Typography**: `Be Vietnam Pro` (400, 500, 600) + `JetBrains Mono` (400, 500). Sentence case, `tabular-nums` cho số, không italic nhấn mạnh, không uppercase tracking.
- **IA & Routes (`templates/index.html`)**:
  - `#/` -> Trang Khám phá (Home): Hero artwork + tìm kiếm + 4 thumbnail chuyển game; Kệ "Duyệt theo thể loại" (tablist + lead + ranked list #2–#8); Danh sách "Bắt đầu từ một ý tưởng"; Footer thông tin mô hình.
  - `#/tim-game` -> Công cụ Tìm game / Chatbot (Finder): Cột trái composer + lịch sử phiên tìm kiếm; Cột phải toolbar dropdown (`<details class="dd">`: Thể loại, Giá, Nền tảng, Nâng cao), chip đã chọn, chip điều chỉnh nhanh, kết quả #1 lead + #2..n rows + giải thích "Hệ thống hiểu".
  - `#/game/<appId>` -> Trang Chi tiết game (Detail): Band artwork `library_hero.jpg`, nội dung giới thiệu, tags, khối phù hợp từ phiên tìm kiếm (nếu có), aside giá/đánh giá/nền tảng/Steam/tìm tương tự, và lưới Game tương tự.
