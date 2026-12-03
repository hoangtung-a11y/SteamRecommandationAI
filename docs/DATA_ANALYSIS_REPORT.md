# Báo cáo Phân tích Dữ liệu (Stage 1 — EDA Report)

## 1. Tóm tắt điều hành & Hiện trạng thư mục
Thư mục dự án chứa 5 tệp dữ liệu gốc (được giữ nguyên trạng, chỉ đọc):

| Tên tệp | Kích thước | Số bản ghi | Trạng thái sử dụng |
|---|---:|---:|---|
| `games.csv` | 4.86 MB | 50,872 | Nguồn chính thông tin game |
| `games_metadata.json` | 17.5 MB | 50,872 (NDJSON) | Nguồn chính `description` & `tags` |
| `users.csv` | 193 MB | 14,306,064 | Thống kê user & lấy mẫu tập đánh giá |
| `recommendations.csv` | 2.02 GB | 41,154,794 | Tổng hợp thống kê theo `app_id` & tách tập Val/Test |
| `bo_nao_ai_steam.keras` | 75.2 MB | Functional NCF | **Không sử dụng** (giữ nguyên cho kiểm toán) |

### Đánh giá tệp `bo_nao_ai_steam.keras` (Rule 8)
- Kiến trúc: Keras 3 Functional Neural Collaborative Filtering (`User_Input` + `Game_Input` -> `User_Embedding(195413, 32)` + `Game_Embedding(211, 32)` -> `Concatenate` -> `Dense(64, relu)` -> `Dense(1, sigmoid)`).
- Lý do loại trừ: Mô hình chỉ mã hóa **211 chỉ số game** trên tổng số **50,872** game và **không có bảng ánh xạ ID** (`app_id`/`user_id` encoder) đi kèm. Tệp được giữ nguyên không chỉnh sửa.

---

## 2. Data Dictionary (Từ điển dữ liệu)

### 2.1. `games.csv` (50,872 dòng × 13 cột, 0 giá trị null, 0 trùng `app_id`)
- `app_id` (`int64`): Khóa chính định danh game trên Steam.
- `title` (`str`): Tên game (có 121 tên trùng lặp giữa các `app_id` khác nhau).
- `date_release` (`str`): Ngày phát hành (`1997-06-30` đến `2023-10-24`).
- `win`, `mac`, `linux`, `steam_deck` (`bool`): Hỗ trợ hệ điều hành / Steam Deck (`win`: 50,076; `mac`: 13,018; `linux`: 9,041; `steam_deck`: 50,870).
- `rating` (`str`): Nhãn đánh giá tổng hợp của Steam (9 mức: `Positive` 13,502; `Very Positive` 13,139; `Mixed` 12,157; `Mostly Positive` 8,738; `Mostly Negative` 1,849; `Overwhelmingly Positive` 1,110; `Negative` 303; `Very Negative` 60; `Overwhelmingly Negative` 14).
- `positive_ratio` (`int64`): Tỷ lệ đánh giá tích cực 0–100 (trung vị: 81.0, trung bình: 77.05).
- `user_reviews` (`int64`): Số lượng đánh giá trên Steam (min: 10, trung vị: 49.0, trung bình: 1,824.42, max: 7,494,460).
- `price_final`, `price_original`, `discount` (`float64`): Giá hiện tại, giá gốc (USD) và % giảm giá (`free`: 9,105; `<= $10`: 28,755; `$10-$25`: 10,295; `$25-$50`: 2,220; `> $50`: 497).

### 2.2. `games_metadata.json` (50,872 dòng NDJSON, khớp 100% `app_id` với `games.csv`)
- `app_id` (`int`): Khóa ngoại 1:1 với `games.csv`.
- `description` (`str`): Mô tả ngắn của game (**10,373** game có mô tả rỗng).
- `tags` (`list[str]`): Danh sách thể loại/tag (**1,244** game có danh sách rỗng; tổng cộng **441** tag duy nhất; phổ biến nhất: `Indie` 27,957, `Singleplayer` 22,566, `Action` 21,897, `Adventure` 20,183, `Casual` 17,844).

### 2.3. `users.csv` (14,306,064 dòng × 3 cột, 0 null, 0 trùng `user_id`)
- `user_id` (`int64`): Khóa chính người dùng.
- `products` (`int64`): Số lượng sản phẩm sở hữu.
- `reviews` (`int64`): Số lượng bài đánh giá (525,005 user có `reviews == 0`; 938,213 user có `8 <= reviews <= 60` đủ điều kiện lấy mẫu đánh giá).

### 2.4. `recommendations.csv` (41,154,794 dòng × 8 cột, 0 null)
- `app_id` (`int64`): Khóa ngoại tới `games.csv` (37,610 `app_id` duy nhất, 0 `app_id` mồ côi).
- `user_id` (`int64`): Khóa ngoại tới `users.csv`.
- `is_recommended` (`bool`): Khuyến nghị tích cực hay không (35,304,398 tích cực, tỷ lệ toàn cục `0.857844`).
- `hours` (`float32`): Số giờ chơi (`0.0` đến `1,000.0`, trung bình `100.6`).
- `helpful`, `funny` (`int32`): Số lượt bình chọn hữu ích/hài hước.
- `date` (`str`), `review_id` (`int64`): Thời gian (`2010-10-15` đến `2022-12-31`) và ID bài đánh giá.

---

## 3. Vấn đề chất lượng dữ liệu & Phương án tiền xử lý
1. **13,262 game không có dòng nào trong `recommendations.csv`:**
   - *Quy tắc 7:* Tuyệt đối không gán tỷ lệ tích cực bằng `0.0` (coi là tiêu cực).
   - *Giải pháp:* Dùng Bayesian smoothing với prior toàn cục $C \approx 0.857844$, độ mạnh $k = 50$. Khi `rec_count == 0`, sử dụng `positive_ratio / 100` từ `games.csv` làm mượt về prior $C$ theo `user_reviews`.
2. **10,373 game thiếu `description` và 1,244 game thiếu `tags`:**
   - *Giải pháp:* Chuẩn hóa `content_soup` bằng cách lặp `tags` 3 lần (gồm cả dạng gốc và dạng nối gạch dưới `open_world`), lặp `title` 2 lần, ghép với `description` đã làm sạch. Các game thiếu mô tả vẫn được biểu diễn bằng `title` + `tags` (không lỗi khi train).
3. **Kích thước `recommendations.csv` (2.02 GB / 41.15M dòng):**
   - *Giải pháp:* Đọc theo chunk 1,000,000 dòng một lần duy nhất để xuất cache `data/processed/rec_stats.csv` và `data/processed/eval_dataset.json` (250 user Validation + 250 user Test chia theo thời gian 70%/30%).
4. **121 `title` trùng lặp:**
   - *Giải pháp:* Luôn định danh duy nhất bằng `app_id` trong mọi pipeline và API.
