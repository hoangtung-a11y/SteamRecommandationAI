"""Central configuration for Steam Game Recommendation Chatbot."""

from pathlib import Path

# Đường dẫn thư mục gốc của dự án
BASE_DIR = Path(__file__).resolve().parent

# Các file dữ liệu thô (CHỈ ĐỌC - tuyệt đối không sửa, ghi đè hoặc xóa)
GAMES_CSV_PATH = BASE_DIR / "games.csv"
GAMES_METADATA_PATH = BASE_DIR / "games_metadata.json"
RECOMMENDATIONS_CSV_PATH = BASE_DIR / "recommendations.csv"
USERS_CSV_PATH = BASE_DIR / "users.csv"

# Dữ liệu đã tiền xử lý & file ghi đè an toàn (dùng cho Admin chỉnh sửa mà không làm hỏng dữ liệu gốc)
DATA_DIR = BASE_DIR / "data"
DATA_PROCESSED_DIR = DATA_DIR / "processed"
REC_STATS_PATH = DATA_PROCESSED_DIR / "rec_stats.csv"          # Thống kê lượt đánh giá gộp theo từng app_id
EVAL_DATASET_PATH = DATA_PROCESSED_DIR / "eval_dataset.json"   # Tập dữ liệu val/test độc lập để đánh giá mô hình
EDA_SUMMARY_PATH = DATA_PROCESSED_DIR / "eda_summary.json"     # Báo cáo tổng hợp phân tích khám phá dữ liệu (EDA)
GAMES_MERGED_PATH = DATA_PROCESSED_DIR / "games_merged.csv"    # Bảng danh mục game hoàn chỉnh sau khi gộp & làm sạch

ADMIN_OVERRIDES_PATH = DATA_DIR / "admin_overrides.json"       # Lưu các game do Admin thêm mới hoặc chỉnh sửa
BACKUPS_DIR = DATA_DIR / "backups"                             # Thư mục sao lưu tự động trước khi Admin sửa dữ liệu

# Thư mục lưu các phiên bản mô hình AI đã huấn luyện (.joblib)
MODELS_DIR = BASE_DIR / "models"
VERSIONS_DIR = MODELS_DIR / "versions"
ACTIVE_VERSION_PATH = MODELS_DIR / "active_version.json"       # Đánh dấu phiên bản mô hình đang được sử dụng

# Tham số mặc định cho bộ vector hóa văn bản TF-IDF & bộ gợi ý
TFIDF_MAX_FEATURES = 25000   # Giới hạn tối đa 25.000 từ/cụm từ quan trọng nhất trong từ điển
TFIDF_NGRAM_RANGE = (1, 2)   # Xét cả từ đơn (unigram) và cụm 2 từ liên tiếp (bigram)
TFIDF_MIN_DF = 2             # Bỏ qua các từ chỉ xuất hiện ở 1 game duy nhất (giảm nhiễu)
TFIDF_MAX_DF = 0.85          # Bỏ qua các từ quá phổ biến xuất hiện ở >85% số game

# Tham số làm mịn Bayesian cho điểm độ phổ biến (tránh game ít review nhưng 100% tích cực đứng top)
BAYESIAN_PRIOR_STRENGTH = 50     # Trọng số giả định ban đầu (tương đương 50 lượt đánh giá trung bình)
FALLBACK_POSITIVE_RATE = 0.85    # Tỷ lệ tích cực mặc định nếu toàn bộ tập dữ liệu chưa có review

# Tham số phục vụ đánh giá mô hình ngoại tuyến (Offline Evaluation)
EVAL_SEED = 42                   # Hạt giống ngẫu nhiên cố định để tái lập kết quả chia tập val/test
EVAL_K_VALUES = [5, 10, 20]      # Các ngưỡng Top-K để đo Precision@K, Recall@K, NDCG@K
EVAL_ALPHA_GRID = [0.0, 0.2, 0.4, 0.5, 0.6, 0.7, 0.8, 0.85, 0.9, 0.95, 1.0]  # Lưới giá trị alpha thử nghiệm trên tập validation (0=chỉ phổ biến, 1=chỉ nội dung)
