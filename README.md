# Steam Game Recommendation Chatbot (SteamPulse AI)

Hệ thống Chatbot gợi ý trò chơi trên Steam sử dụng **Content-Based Filtering (TF-IDF + Cosine Similarity)** kết hợp đối chứng **Popularity-Based** và tinh chỉnh **Hybrid** dựa trên đánh giá thực nghiệm, đi kèm giao diện người dùng phong cách Gaming Dark Theme và trang Admin quản lý & đánh giá AI.

---

## 1. Công nghệ sử dụng
- **Backend & AI:** Python 3.12, Flask 3.1.3, Scikit-learn 1.9.1 (TF-IDF, Cosine Similarity), Pandas 3.1.2, NumPy 2.5.5, SciPy 1.18.1, Joblib 1.6.0.
- **Frontend:** HTML5, CSS3 (design tokens), Vanilla JavaScript, Chart.js 4.4.7.
- **Testing:** Pytest 9.2.0.

---

## 2. Cấu trúc hệ thống

```text
He_thong_goi_y_game_tren_Steam/
├── app.py                          # Entrypoint khởi chạy Flask web server (127.0.0.1:5000)
├── config.py                       # Cấu hình đường dẫn dữ liệu, tham số TF-IDF, Bayesian prior, seed & lưới alpha
├── requirements.txt                # Danh sách thư viện Python cần thiết
├── games.csv                       # Dữ liệu gốc danh mục game Steam (chỉ đọc)
├── games_metadata.json             # Dữ liệu gốc mô tả & tags của từng game (chỉ đọc)
├── recommendations.csv             # Dữ liệu gốc lịch sử đánh giá của người dùng (chỉ đọc)
├── users.csv                       # Dữ liệu gốc thông tin người dùng (chỉ đọc)
├── data/
│   ├── admin_overrides.json        # Lưu các game do Admin thêm/sửa an toàn (không sửa file gốc)
│   ├── backups/                    # Bản sao lưu tự động trước khi Admin cập nhật dữ liệu
│   └── processed/                  # Dữ liệu đã tiền xử lý:
│       ├── eda_summary.json        #   - Thống kê EDA tổng hợp
│       ├── rec_stats.csv           #   - Thống kê lượt review gộp theo từng app_id
│       ├── games_merged.csv        #   - Bảng danh mục game hoàn chỉnh sau khi gộp & làm sạch
│       └── eval_dataset.json       #   - Tập đánh giá độc lập (250 val_users / 250 test_users)
├── models/
│   ├── active_version.json         # Đánh dấu phiên bản mô hình AI đang được kích hoạt
│   └── versions/<version_id>/      # Thư mục lưu từng phiên bản mô hình:
│       ├── model_bundle.joblib     #   - Đối tượng SteamRecommender đã huấn luyện
│       ├── metadata.json           #   - Siêu tham số, số lượng game, kích thước từ điển, thời gian train
│       └── evaluation_report.json  #   - Báo cáo Precision@K, Recall@K, NDCG@K, Coverage@10
├── src/
│   ├── eda/
│   │   └── analyze_data.py         # Giai đoạn 1: EDA & quét chunked tạo rec_stats.csv + eval_dataset.json
│   ├── ai/
│   │   ├── preprocessing.py        # Gộp dữ liệu, làm sạch văn bản, build content_soup & Bayesian popularity
│   │   ├── query_parser.py         # Bộ phân tích câu hỏi song ngữ Việt-Anh (từ khóa, giá, nền tảng, game mẫu)
│   │   ├── recommender.py          # Lớp SteamRecommender: TF-IDF, Cosine Similarity, Hybrid & giải thích gợi ý
│   │   ├── evaluator.py            # Đánh giá offline chống rò rỉ dữ liệu & quét lưới chọn best_alpha
│   │   └── trainer.py              # Pipeline huấn luyện đầu-cuối, chạy đánh giá & lưu phiên bản mới
│   └── backend/
│       ├── app_factory.py          # Khởi tạo Flask app, đăng ký Blueprints & xử lý lỗi JSON
│       ├── services.py             # ModelManager (thread-safe RLock) & DataManager (CRUD an toàn, backup)
│       ├── routes_user.py          # API & giao diện người dùng (/, /api/chat, /api/genres, /api/games/...)
│       ├── routes_admin.py         # API & giao diện quản trị (/admin, /api/admin/...)
│       └── testing_suite.py        # Bộ kiểm thử Whitebox/Blackbox tích hợp trong Admin Console
├── templates/
│   ├── index.html                  # Giao diện Chatbot gợi ý game (User UI)
│   └── admin.html                  # Giao diện Bảng điều khiển quản trị (Admin Console)
├── static/                         # CSS, JS, icons cho User UI và Admin Console
├── tests/                          # Bộ kiểm thử tự động Pytest (data pipeline, recommender, user/admin APIs)
└── docs/                           # Báo cáo phân tích dữ liệu (DATA_ANALYSIS_REPORT.md) & kiểm thử (TEST_REPORT.md)
```

---

## 3. Cơ chế vận hành của hệ thống

Hệ thống vận hành theo 3 luồng chính: **Tiền xử lý & Chia tập đánh giá**, **Huấn luyện & Đánh giá chống rò rỉ**, và **Suy luận gợi ý thời gian thực**.

### 3.1. Tiền xử lý dữ liệu & Chia tập đánh giá độc lập (`src/eda/analyze_data.py`, `src/ai/preprocessing.py`)
1. **Quét dữ liệu lớn theo lô (Chunked Aggregation):** `recommendations.csv` được đọc theo từng lô 1.000.000 dòng để tổng hợp số lượt đánh giá, tỷ lệ tích cực, số giờ chơi theo `app_id` vào `rec_stats.csv`.
2. **Chia tập Validation/Test độc lập:** Lấy mẫu 500 người dùng hợp lệ (6+ review tích cực, `EVAL_SEED = 42`), sắp xếp lịch sử theo thời gian và chia từng người dùng theo tỷ lệ **70% `seed_items` (đầu vào) / 30% `holdout_items` (nhãn kiểm tra)**. Sau đó tách thành **250 `val_users`** và **250 `test_users`** hoàn toàn không giao nhau.
3. **Tạo đặc trưng nội dung (`content_soup`):** Làm sạch HTML/ký tự đặc biệt, sau đó ghép có trọng số: **Tên game (×2) + Tags đã chuẩn hóa (×3) + Mô tả (×1)** để làm đầu vào cho TF-IDF.
4. **Tính điểm phổ biến Bayesian (`popularity_score`):** Kết hợp 55% logarit số lượng review chuẩn hóa và 45% tỷ lệ tích cực đã làm mịn Bayesian (`prior_k = 50`). Các game chưa có review trong `recommendations.csv` không bị gán 0 điểm mà được đối chiếu qua `positive_ratio` trong `games.csv`.

### 3.2. Huấn luyện & Đánh giá chống rò rỉ (`src/ai/trainer.py`, `src/ai/evaluator.py`)
1. **Chống rò rỉ dữ liệu (Anti-leakage):** Khi đánh giá offline, hệ thống trừ toàn bộ **2.217 lượt review** nằm trong `holdout_items` khỏi `rec_count`, `rec_positive` và `user_reviews` trước khi tính `popularity_score` và fit mô hình đánh giá tạm (`eval_temp`).
2. **Tinh chỉnh siêu tham số:** Quét lưới `EVAL_ALPHA_GRID` trên tập `val_users` để chọn `best_alpha` tối ưu theo `NDCG@10`, sau đó đo hiệu năng khách quan trên tập `test_users` độc lập.
3. **Đóng gói phiên bản:** Mô hình hoàn chỉnh được fit trên toàn bộ danh mục (kèm `admin_overrides.json`), gắn `best_alpha` tối ưu và lưu thành thư mục phiên bản trong `models/versions/`.

### 3.3. Suy luận gợi ý khi người dùng chat (`src/ai/query_parser.py`, `src/ai/recommender.py`)
1. **Phân tích câu hỏi song ngữ:** `parse_user_query()` chuyển cụm từ tiếng Việt (vd: *"nhập vai"*, *"thế giới mở"*, *"chơi cùng bạn"*, *"miễn phí"*, *"dưới $15"*, *"trên steam deck"*, *"giống Witcher 3"*) thành từ khóa tiếng Anh chuẩn Steam và các bộ lọc cứng (giá tối đa, hệ điều hành, game mẫu).
2. **Tính tương đồng & Lọc cứng:** Vector hóa truy vấn bằng TF-IDF, tính **Cosine Similarity** (nếu hỏi *"giống game X"* sẽ kết hợp 65% vector của game X + 35% truy vấn văn bản), rồi áp dụng mặt nạ lọc theo giá, nền tảng và thể loại.
3. **Cổng lọc liên quan (Relevance Gating) & Xếp hạng:** Ở chế độ `content` và `hybrid`, hệ thống chỉ giữ các game có `similarity_score > 0` (nếu có) và nhân `norm_sim` với tổ hợp `alpha + (1 - alpha) * popularity_score` để game phổ biến nhưng lạc đề không thể vượt lên top. Cuối cùng sinh câu giải thích tiếng Việt tự động cho từng game.

---

## 4. Chức năng chính

### 4.1. Giao diện người dùng — Chatbot (`/`)
- **Tìm kiếm game bằng ngôn ngữ tự nhiên (Việt/Anh):** Nhập mô tả tự do, chọn nhanh thể loại (tags), lọc theo giá tối đa, hệ điều hành (Windows, macOS, Linux, Steam Deck) và tỷ lệ đánh giá tích cực tối thiểu.
- **Chuyển đổi chế độ thuật toán:** Hỗ trợ `auto` (theo cấu hình tối ưu), `hybrid`, `content` (TF-IDF), và `popularity` (đối chứng).
- **Xem chi tiết & Game tương tự:** Xem mô tả, tags, giá/giảm giá, phần trăm phù hợp, lý do gợi ý và danh sách game tương tự (`/api/games/<app_id>`).

### 4.2. Giao diện quản trị — Admin Console (`/admin`)
- **Dashboard tổng quan:** Thống kê số lượng game, người dùng, lượt đánh giá, phiên bản mô hình đang chạy và phân bố đánh giá/thể loại.
- **Quản lý dữ liệu an toàn:** Tìm kiếm, phân trang danh mục game; kiểm tra chất lượng dữ liệu (`/api/admin/data/validate`); thêm mới hoặc cập nhật thông tin game lưu vào `admin_overrides.json` kèm sao lưu tự động vào `data/backups/`.
- **Huấn luyện & Quản lý phiên bản AI:** Tùy chỉnh siêu tham số (`max_features`, `min_df`, `ngram_max`), kích hoạt retrain (`/api/admin/train`), xem bảng đánh giá/biểu đồ validation curve và chuyển đổi qua lại giữa các phiên bản mô hình (`/api/admin/models/<version_id>/activate`).
- **Kiểm thử hệ thống:** Thử nghiệm truy vấn trực tiếp và chạy bộ kiểm thử Whitebox/Blackbox ngay trên giao diện Admin.

---

## 5. Kết quả đánh giá mô hình thực nghiệm (250 Validation / 250 Test Users)
Phiên bản đang kích hoạt: `v_20261214_045446` (tất cả số liệu tính trực tiếp từ `src/ai/evaluator.py`, chống rò rỉ dữ liệu holdout):

| Mô hình | P@10 | R@10 | NDCG@10 | Coverage@10 |
|---|---:|---:|---:|---:|
| Popularity-Based (Đối chứng) | 0.0096 | 0.020325 | 0.012863 | 0.000275 |
| Content-Based (TF-IDF) | 0.0080 | 0.016807 | 0.013507 | 0.028876 |
| **Hybrid (`α = 0.2`)** | **0.0160** | **0.033763** | **0.028361** | **0.007548** |

---

## 6. Hướng dẫn cài đặt và chạy dự án

1. Cài đặt thư viện:
   ```powershell
   pip install -r requirements.txt
   ```
2. (Tùy chọn) Chạy lại phân tích dữ liệu & huấn luyện mô hình:
   ```powershell
   python -m src.eda.analyze_data
   python -m src.ai.trainer
   ```
3. Khởi chạy ứng dụng web:
   ```powershell
   python app.py
   ```
   - Giao diện Chatbot Người dùng: `http://127.0.0.1:5000/`
   - Trang Quản trị & Đánh giá AI: `http://127.0.0.1:5000/admin`
4. Chạy bộ kiểm thử tự động:
   ```powershell
   pytest -v
   ```
