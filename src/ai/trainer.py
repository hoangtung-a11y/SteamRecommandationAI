"""Stage 2: End-to-end training pipeline with versioned Joblib persistence."""

from __future__ import annotations

import json
import time
from datetime import datetime, timezone
from typing import Any

import config
from src.ai.evaluator import run_offline_evaluation
from src.ai.preprocessing import build_catalog_dataframe
from src.ai.recommender import SteamRecommender


def run_training_pipeline(
    max_features: int = config.TFIDF_MAX_FEATURES,
    min_df: int = config.TFIDF_MIN_DF,
    ngram_max: int = 2,
    run_eval: bool = True,
    note: str = "",
) -> dict[str, Any]:
    """Preprocess, train TF-IDF SteamRecommender, run real evaluation, and save version."""
    t0 = time.perf_counter()
    now_utc = datetime.now(timezone.utc)
    version_id = f"v_{now_utc.strftime('%Y%m%d_%H%M%S')}"
    created_at = now_utc.isoformat()

    version_dir = config.VERSIONS_DIR / version_id
    version_dir.mkdir(parents=True, exist_ok=True)

    # Bước 1: Tạo catalog hoàn chỉnh (bao gồm cả admin overrides) và lưu snapshot games_merged.csv
    catalog_df = build_catalog_dataframe(exclude_holdout_counts=None, save_snapshot=True)
    # Bước 2: Huấn luyện bộ vector TF-IDF trên toàn bộ danh mục game
    recommender = SteamRecommender.fit(
        catalog_df=catalog_df,
        max_features=max_features,
        min_df=min_df,
        ngram_max=ngram_max,
        model_version=version_id,
        created_at=created_at,
    )

    # Bước 3: Chạy đánh giá ngoại tuyến (nếu bật) để tìm best_alpha và chế độ mặc định tối ưu
    eval_report: dict[str, Any] | None = None
    if run_eval and config.EVAL_DATASET_PATH.exists():
        eval_report = run_offline_evaluation(
            max_features=max_features,
            min_df=min_df,
            ngram_max=ngram_max,
        )
        recommender.default_mode = eval_report["recommended_default_mode"]
        recommender.hybrid_alpha = float(eval_report["best_alpha"])
    else:
        recommender.default_mode = "content"
        recommender.hybrid_alpha = 1.0

    # Bước 4: Đóng gói mô hình thành file .joblib và cập nhật active_version.json
    model_path = version_dir / "model_bundle.joblib"
    recommender.save(model_path)

    if eval_report is not None:
        with open(version_dir / "evaluation_report.json", "w", encoding="utf-8") as f:
            json.dump(eval_report, f, ensure_ascii=False, indent=2)

    elapsed = round(time.perf_counter() - t0, 2)
    metadata = {
        "version_id": version_id,
        "created_at": created_at,
        "training_seconds": elapsed,
        "games_count": int(len(catalog_df)),
        "vocab_size": int(len(recommender.vectorizer.vocabulary_)),
        "tfidf_shape": [int(recommender.tfidf_matrix.shape[0]), int(recommender.tfidf_matrix.shape[1])],
        "default_mode": recommender.default_mode,
        "hybrid_alpha": recommender.hybrid_alpha,
        "hyperparameters": {
            "max_features": int(max_features),
            "min_df": int(min_df),
            "ngram_max": int(ngram_max),
        },
        "note": note,
        "test_ndcg@10": (
            eval_report["test_results"]["hybrid_tuned"]["ndcg@10"]
            if eval_report is not None
            else None
        ),
    }
    with open(version_dir / "metadata.json", "w", encoding="utf-8") as f:
        json.dump(metadata, f, ensure_ascii=False, indent=2)

    config.MODELS_DIR.mkdir(parents=True, exist_ok=True)
    with open(config.ACTIVE_VERSION_PATH, "w", encoding="utf-8") as f:
        json.dump({"active_version": version_id, "updated_at": created_at}, f, indent=2)

    return {
        "version_id": version_id,
        "metadata": metadata,
        "evaluation": eval_report,
    }


if __name__ == "__main__":
    res = run_training_pipeline(note="Initial baseline training and evaluation")
    print(json.dumps(res["metadata"], indent=2))
    if res["evaluation"]:
        print("Test Results:", json.dumps(res["evaluation"]["test_results"], indent=2))
