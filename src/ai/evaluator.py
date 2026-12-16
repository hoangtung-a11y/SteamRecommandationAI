"""Stage 2: Anti-leakage offline evaluation (Precision@K, Recall@K, NDCG@K, Coverage)."""

from __future__ import annotations

import collections
import json
import math
from typing import Any

import numpy as np

import config
from src.ai.preprocessing import build_catalog_dataframe
from src.ai.recommender import SteamRecommender


def precision_at_k(recommended: list[int], relevant: set[int], k: int) -> float:
    """Tỷ lệ game gợi ý đúng trong Top-K trên tổng số K game được gợi ý."""
    if k <= 0:
        return 0.0
    top_k = recommended[:k]
    hits = sum(1 for item in top_k if item in relevant)
    return hits / float(k)


def recall_at_k(recommended: list[int], relevant: set[int], k: int) -> float:
    """Tỷ lệ game gợi ý đúng trong Top-K trên tổng số game thực tế user thích (holdout)."""
    if not relevant or k <= 0:
        return 0.0
    top_k = recommended[:k]
    hits = sum(1 for item in top_k if item in relevant)
    return hits / float(len(relevant))


def ndcg_at_k(recommended: list[int], relevant: set[int], k: int) -> float:
    """Đánh giá chất lượng xếp hạng Top-K (game đúng đứng càng cao thì điểm càng lớn)."""
    if not relevant or k <= 0:
        return 0.0
    top_k = recommended[:k]
    dcg = 0.0
    for rank, item in enumerate(top_k):
        if item in relevant:
            # Trọng số giảm dần theo log2(vị_trí + 2)
            dcg += 1.0 / math.log2(rank + 2.0)
    ideal_hits = min(len(relevant), k)
    idcg = sum(1.0 / math.log2(r + 2.0) for r in range(ideal_hits))
    return (dcg / idcg) if idcg > 0 else 0.0


def evaluate_alpha_on_users(
    recommender: SteamRecommender,
    users: list[dict[str, Any]],
    alpha: float,
    k_values: list[int],
) -> dict[str, Any]:
    """Evaluate a given alpha on a user split without any leakage."""
    max_k = max(k_values)
    p_scores: dict[int, list[float]] = {k: [] for k in k_values}
    r_scores: dict[int, list[float]] = {k: [] for k in k_values}
    n_scores: dict[int, list[float]] = {k: [] for k in k_values}
    recommended_at_10: set[int] = set()

    for u in users:
        seed_items = [int(x) for x in u["seed_items"]]
        relevant = {int(x) for x in u["holdout_items"]}
        if not seed_items or not relevant:
            continue
        recs = recommender.recommend_for_profile_vector(seed_items, top_k=max_k, alpha=alpha)
        recommended_at_10.update(recs[:10])
        for k in k_values:
            p_scores[k].append(precision_at_k(recs, relevant, k))
            r_scores[k].append(recall_at_k(recs, relevant, k))
            n_scores[k].append(ndcg_at_k(recs, relevant, k))

    total_catalog = max(1, len(recommender.app_ids))
    metrics: dict[str, float] = {}
    for k in k_values:
        metrics[f"precision@{k}"] = round(float(np.mean(p_scores[k])) if p_scores[k] else 0.0, 6)
        metrics[f"recall@{k}"] = round(float(np.mean(r_scores[k])) if r_scores[k] else 0.0, 6)
        metrics[f"ndcg@{k}"] = round(float(np.mean(n_scores[k])) if n_scores[k] else 0.0, 6)
    metrics["coverage@10"] = round(len(recommended_at_10) / float(total_catalog), 6)
    return metrics


def run_offline_evaluation(
    max_features: int = config.TFIDF_MAX_FEATURES,
    min_df: int = config.TFIDF_MIN_DF,
    ngram_max: int = 2,
) -> dict[str, Any]:
    """Run full validation alpha tuning and held-out test comparison."""
    if not config.EVAL_DATASET_PATH.exists():
        raise FileNotFoundError(f"Missing evaluation dataset: {config.EVAL_DATASET_PATH}")

    with open(config.EVAL_DATASET_PATH, "r", encoding="utf-8") as f:
        eval_data = json.load(f)

    val_users = eval_data.get("val_users", [])
    test_users = eval_data.get("test_users", [])

    # Chống rò rỉ dữ liệu: đếm toàn bộ lượt review trong holdout (của cả val + test)
    # để trừ khỏi rec_stats trước khi tính popularity_score cho mô hình đánh giá
    holdout_counts: collections.Counter[int] = collections.Counter()
    for u in val_users + test_users:
        for aid in u.get("holdout_items", []):
            holdout_counts[int(aid)] += 1

    # Dựng bảng dữ liệu tạm chỉ phục vụ đánh giá (không lưu snapshot, không áp dụng override của admin)
    eval_catalog_df = build_catalog_dataframe(
        exclude_holdout_counts=dict(holdout_counts),
        save_snapshot=False,
        apply_overrides=False,
    )
    eval_rec = SteamRecommender.fit(
        catalog_df=eval_catalog_df,
        max_features=max_features,
        min_df=min_df,
        ngram_max=ngram_max,
        model_version="eval_temp",
    )

    # Bước 1: Quét lưới alpha trên tập validation (val_users) để tìm trọng số trộn tối ưu
    k_values = config.EVAL_K_VALUES
    validation_curve: list[dict[str, Any]] = []
    for alpha in config.EVAL_ALPHA_GRID:
        m = evaluate_alpha_on_users(eval_rec, val_users, alpha=float(alpha), k_values=k_values)
        validation_curve.append({"alpha": float(alpha), **m})

    # Chọn best_alpha có NDCG@10 cao nhất trên tập validation (nếu bằng nhau thì ưu tiên Recall@10, rồi alpha cao hơn)
    best_row = max(
        validation_curve,
        key=lambda row: (row["ndcg@10"], row["recall@10"], row["alpha"]),
    )
    best_alpha = float(best_row["alpha"])

    # Xác định chế độ mặc định tốt nhất (hybrid nếu vượt qua content thuần túy)
    val_content_row = next(r for r in validation_curve if abs(r["alpha"] - 1.0) < 1e-6)
    if 0.0 < best_alpha < 1.0 and best_row["ndcg@10"] > val_content_row["ndcg@10"]:
        recommended_default_mode = "hybrid"
    elif best_alpha <= 0.0 and best_row["ndcg@10"] > val_content_row["ndcg@10"]:
        recommended_default_mode = "popularity"
        best_alpha = 0.0
    else:
        recommended_default_mode = "content"
        best_alpha = 1.0

    # Bước 2: Đánh giá khách quan trên tập test độc lập (test_users) cho cả 3 chế độ đối chứng
    test_popularity = evaluate_alpha_on_users(eval_rec, test_users, alpha=0.0, k_values=k_values)
    test_content = evaluate_alpha_on_users(eval_rec, test_users, alpha=1.0, k_values=k_values)
    test_hybrid = evaluate_alpha_on_users(eval_rec, test_users, alpha=best_alpha, k_values=k_values)

    return {
        "protocol": eval_data.get("protocol", ""),
        "val_users_count": len(val_users),
        "test_users_count": len(test_users),
        "k_values": k_values,
        "anti_leakage_excluded_reviews": int(sum(holdout_counts.values())),
        "best_alpha": best_alpha,
        "recommended_default_mode": recommended_default_mode,
        "validation_curve": validation_curve,
        "test_results": {
            "popularity_baseline": test_popularity,
            "content_based": test_content,
            "hybrid_tuned": test_hybrid,
        },
        "deltas_vs_popularity_at_10": {
            "content_ndcg@10_diff": round(test_content["ndcg@10"] - test_popularity["ndcg@10"], 6),
            "hybrid_ndcg@10_diff": round(test_hybrid["ndcg@10"] - test_popularity["ndcg@10"], 6),
            "hybrid_vs_content_ndcg@10_diff": round(test_hybrid["ndcg@10"] - test_content["ndcg@10"], 6),
        },
    }
