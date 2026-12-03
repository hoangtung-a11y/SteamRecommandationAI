# Steam Game Recommendation Chatbot (SteamPulse AI)

Hệ thống Chatbot gợi ý trò chơi trên Steam sử dụng **Content-Based Filtering (TF-IDF + Cosine Similarity)** kết hợp đối chứng **Popularity-Based** và tinh chỉnh **Hybrid** dựa trên đánh giá thực nghiệm, đi kèm giao diện người dùng phong cách Gaming Dark Theme và trang Admin quản lý & đánh giá AI.

## 1. Công nghệ sử dụng
- **Backend & AI:** Python 3.12, Flask 3.1.3, Scikit-learn 1.9.1 (TF-IDF, Cosine Similarity), Pandas 3.1.2, NumPy 2.5.5, SciPy 1.18.1, Joblib 1.6.0.
- **Frontend:** HTML5, CSS3 (design tokens), Vanilla JavaScript, Chart.js 4.4.7.
- **Testing:** Pytest 9.2.0.

## 2. Cấu trúc thư mục
- `app.py` — Entrypoint khởi chạy Flask server (`127.0.0.1:5000`).
- `config.py` — Cấu hình đường dẫn dữ liệu, siêu tham số TF-IDF, Bayesian prior và tham số đánh giá.
- `src/eda/analyze_data.py` — Phân tích dữ liệu & quét chunked 1 lần trên `recommendations.csv` (2.02 GB).
- `src/ai/` — `preprocessing.py`, `query_parser.py`, `recommender.py`, `evaluator.py`, `trainer.py`.
- `src/backend/` — `app_factory.py`, `services.py`, `routes_user.py`, `routes_admin.py`.
- `templates/` & `static/` — Giao diện Chatbot (`/`) và Admin Console (`/admin`).
- `tests/` — Bộ kiểm thử tự động (`test_data_pipeline.py`, `test_recommender.py`, `test_api_user.py`, `test_api_admin.py`).
- `docs/` — Báo cáo phân tích dữ liệu (`DATA_ANALYSIS_REPORT.md`) và báo cáo kiểm thử (`TEST_REPORT.md`).

## 3. Kết quả đánh giá mô hình thực nghiệm (250 Validation / 250 Test Users)
Phiên bản đang kích hoạt: `v_20261203_145833` (tất cả số liệu tính trực tiếp từ `src/ai/evaluator.py`, chống rò rỉ dữ liệu holdout):

| Mô hình | P@10 | R@10 | NDCG@10 | Coverage@10 |
|---|---:|---:|---:|---:|
| Popularity-Based (Đối chứng) | 0.0096 | 0.020325 | 0.012863 | 0.000275 |
| Content-Based (TF-IDF) | 0.0080 | 0.016807 | 0.013507 | 0.028876 |
| **Hybrid (`α = 0.2`)** | **0.0160** | **0.033763** | **0.028361** | 0.007548 |

## 4. Hướng dẫn cài đặt và chạy dự án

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
