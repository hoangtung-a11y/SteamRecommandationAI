# PROJECT CONTEXT — Steam Game Recommendation Chatbot

## 1. Project Overview
- **Name:** Steam Game Recommendation Chatbot
- **Goal:** Build an interactive Vietnamese/English Steam game recommendation chatbot with a modern dark gaming UI, explainable recommendations, and a full Admin Console (Dashboard, Data Management, AI Training, AI Testing, Real Model Evaluation).
- **Primary AI Algorithm:** Content-Based Filtering (TF-IDF Vectorization + Cosine Similarity) compared against Popularity-Based baseline and evaluated Hybrid blending.

## 2. Model & Platform Transparency (Section II)
- **Planner Model:** Gemini 4 Neon (High)
- **Executor Model:** Antigravity execution model
- **Subagents:**
  - `research` (`Model="pro"`): Senior AI Reviewer role for auditing AI logic, anti-leakage, and metric math.
  - `browser` (`Model="flash"`): Live UI integration verification.
- **Platform Limits:** The platform cannot directly invoke models named `Gemini Carbon` or `Claude Opus` by string name; supported Antigravity execution/pro/flash tiers are used instead and reported transparently.

## 3. Verified Raw Data Inventory (READ-ONLY)
All 5 raw files in the workspace root are strictly read-only:
1. `games.csv` (4.86 MB): 50,872 rows × 13 columns (`app_id, title, date_release, win, mac, linux, rating, positive_ratio, user_reviews, price_final, price_original, discount, steam_deck`). 0 nulls, 0 duplicate `app_id`, 121 duplicate titles.
2. `games_metadata.json` (17.5 MB): NDJSON (50,872 lines), 1:1 `app_id` match with `games.csv`. 10,373 empty `description`, 1,244 empty `tags`, 441 unique tags.
3. `users.csv` (193 MB): 14,306,064 rows × 3 columns (`user_id, products, reviews`). 0 nulls, 0 duplicate `user_id`. 525,005 users have `reviews == 0`.
4. `recommendations.csv` (2.02 GB): 41,154,794 rows × 8 columns (`app_id, helpful, funny, date, is_recommended, hours, user_id, review_id`). 0 nulls, 37,610 unique `app_id`s (all present in `games.csv`). **13,262 games in `games.csv` have 0 rows in `recommendations.csv`** — per Rule 7, these are NEVER treated as negative.
5. `bo_nao_ai_steam.keras` (75.2 MB): Keras 3 Functional NCF (`User_Embedding(195413, 32)` + `Game_Embedding(211, 32)` -> `Dense(64, relu)` -> `Dense(1, sigmoid)`). Covers only 211 encoded game indices with no saved `app_id` mapping. Kept untouched and excluded from inference (Rule 8).

## 4. Key Architecture Decisions
- **Memory Safety:** Never materialize a 50,872 × 50,872 dense similarity matrix (~10 GB). Use `float32` sparse CSR `tfidf_matrix @ q_vec.T` for < 20 ms query latency.
- **Chunked Processing:** `recommendations.csv` (2.02 GB) is scanned once in 1,000,000-row chunks and cached to `data/processed/rec_stats.csv` + `data/processed/eval_dataset.json`.
- **Safe Data Edits:** Admin additions/updates create timestamped backups in `data/backups/` and write only to `data/admin_overrides.json`.
- **Versioned Models:** Trained models and evaluation reports are saved under `models/versions/v_<timestamp>/` and tracked via `models/active_version.json`.
