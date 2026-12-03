"""Stage 1: Read-only Exploratory Data Analysis & single-pass chunked aggregation."""

from __future__ import annotations

import collections
import json
import math
import zipfile
from pathlib import Path
from typing import Any

import numpy as np
import pandas as pd

import config


def inspect_legacy_keras(keras_path: Path) -> dict[str, Any]:
    """Inspect .keras zip archive without loading weights into TensorFlow."""
    info: dict[str, Any] = {
        "exists": keras_path.exists(),
        "size_bytes": keras_path.stat().st_size if keras_path.exists() else 0,
        "is_zipfile": False,
        "used_in_production": False,
        "reason": "",
    }
    if not keras_path.exists():
        info["reason"] = "File not found."
        return info

    info["is_zipfile"] = zipfile.is_zipfile(keras_path)
    if not info["is_zipfile"]:
        info["reason"] = "Not a valid Keras v3 zip archive."
        return info

    with zipfile.ZipFile(keras_path, "r") as zf:
        info["archive_contents"] = zf.namelist()
        if "metadata.json" in zf.namelist():
            info["metadata"] = json.loads(zf.read("metadata.json").decode("utf-8", errors="replace"))
        if "config.json" in zf.namelist():
            cfg = json.loads(zf.read("config.json").decode("utf-8", errors="replace"))
            info["class_name"] = cfg.get("class_name")
            layers = cfg.get("config", {}).get("layers", [])
            layer_summary = []
            for layer in layers:
                l_cfg = layer.get("config", {})
                layer_summary.append(
                    {
                        "class_name": layer.get("class_name"),
                        "name": l_cfg.get("name"),
                        "input_dim": l_cfg.get("input_dim"),
                        "output_dim": l_cfg.get("output_dim"),
                        "units": l_cfg.get("units"),
                        "activation": l_cfg.get("activation"),
                    }
                )
            info["layers"] = layer_summary

    info["reason"] = (
        "Legacy NCF model (User_Embedding=195,413, Game_Embedding=211). "
        "Covers only 211 encoded game indices out of 50,872 games and lacks saved ID encoders/mappings. "
        "Preserved untouched for auditability and excluded from inference per Rule 8."
    )
    return info


def analyze_games_and_metadata() -> tuple[dict[str, Any], set[int]]:
    """Analyze games.csv and games_metadata.json (strictly read-only)."""
    games = pd.read_csv(config.GAMES_CSV_PATH)
    valid_app_ids = set(games["app_id"].astype(int).tolist())

    # Metadata NDJSON scan
    meta_ids: list[int] = []
    empty_desc = 0
    empty_tags = 0
    tag_counter: collections.Counter[str] = collections.Counter()
    with open(config.GAMES_METADATA_PATH, "r", encoding="utf-8") as f:
        for line in f:
            line = line.strip()
            if not line:
                continue
            obj = json.loads(line)
            meta_ids.append(int(obj["app_id"]))
            if not (obj.get("description") or "").strip():
                empty_desc += 1
            tags = obj.get("tags") or []
            if not tags:
                empty_tags += 1
            tag_counter.update(tags)

    price = games["price_final"]
    price_tiers = {
        "free": int((price == 0).sum()),
        "under_10": int(((price > 0) & (price <= 10)).sum()),
        "10_to_25": int(((price > 10) & (price <= 25)).sum()),
        "25_to_50": int(((price > 25) & (price <= 50)).sum()),
        "over_50": int((price > 50).sum()),
    }

    summary = {
        "games_count": int(len(games)),
        "games_columns": list(games.columns),
        "games_nulls": {k: int(v) for k, v in games.isnull().sum().items()},
        "games_duplicate_app_id": int(games["app_id"].duplicated().sum()),
        "games_duplicate_titles": int(games["title"].duplicated().sum()),
        "date_release_min": str(games["date_release"].min()),
        "date_release_max": str(games["date_release"].max()),
        "positive_ratio_stats": {
            "min": int(games["positive_ratio"].min()),
            "median": float(games["positive_ratio"].median()),
            "mean": round(float(games["positive_ratio"].mean()), 2),
            "max": int(games["positive_ratio"].max()),
        },
        "user_reviews_stats": {
            "min": int(games["user_reviews"].min()),
            "median": float(games["user_reviews"].median()),
            "mean": round(float(games["user_reviews"].mean()), 2),
            "max": int(games["user_reviews"].max()),
        },
        "rating_distribution": {str(k): int(v) for k, v in games["rating"].value_counts().items()},
        "platforms": {
            "win": int(games["win"].sum()),
            "mac": int(games["mac"].sum()),
            "linux": int(games["linux"].sum()),
            "steam_deck": int(games["steam_deck"].sum()),
        },
        "price_tiers": price_tiers,
        "metadata_count": len(meta_ids),
        "metadata_unique_app_id": len(set(meta_ids)),
        "metadata_overlap_with_games": len(valid_app_ids & set(meta_ids)),
        "metadata_empty_description": empty_desc,
        "metadata_empty_tags": empty_tags,
        "unique_tags_count": len(tag_counter),
        "top_30_tags": [{"tag": t, "count": int(c)} for t, c in tag_counter.most_common(30)],
    }
    return summary, valid_app_ids


def analyze_users_and_sample() -> tuple[dict[str, Any], set[int]]:
    """Analyze users.csv and sample 1,000 eligible users for evaluation split."""
    users = pd.read_csv(config.USERS_CSV_PATH)
    eligible = users[(users["reviews"] >= 8) & (users["reviews"] <= 60)]
    sampled = eligible.sample(n=min(1000, len(eligible)), random_state=config.EVAL_SEED)
    sampled_user_ids = set(sampled["user_id"].astype(int).tolist())

    summary = {
        "users_count": int(len(users)),
        "users_columns": list(users.columns),
        "users_nulls": {k: int(v) for k, v in users.isnull().sum().items()},
        "users_duplicate_user_id": int(users["user_id"].duplicated().sum()),
        "users_zero_reviews": int((users["reviews"] == 0).sum()),
        "users_with_reviews": int((users["reviews"] > 0).sum()),
        "eligible_eval_users_count": int(len(eligible)),
        "sampled_eval_candidates": len(sampled_user_ids),
    }
    return summary, sampled_user_ids


def process_recommendations_single_pass(
    valid_app_ids: set[int],
    sampled_user_ids: set[int],
) -> tuple[dict[str, Any], pd.DataFrame, dict[str, Any]]:
    """Scan recommendations.csv once in chunks to build rec_stats and eval_dataset."""
    total_rows = 0
    positive_rows = 0
    null_counts: dict[str, int] = {}
    date_min: str | None = None
    date_max: str | None = None
    hours_min = float("inf")
    hours_max = float("-inf")
    hours_sum = 0.0

    app_count: dict[int, int] = {}
    app_pos: dict[int, int] = {}
    app_hours: dict[int, float] = {}
    app_helpful: dict[int, int] = {}

    user_histories: dict[int, list[tuple[str, int, int]]] = collections.defaultdict(list)

    usecols = ["app_id", "helpful", "funny", "date", "is_recommended", "hours", "user_id", "review_id"]
    dtypes = {
        "app_id": "int64",
        "helpful": "int32",
        "funny": "int32",
        "date": "str",
        "is_recommended": "bool",
        "hours": "float32",
        "user_id": "int64",
        "review_id": "int64",
    }

    for chunk in pd.read_csv(
        config.RECOMMENDATIONS_CSV_PATH,
        usecols=usecols,
        dtype=dtypes,
        chunksize=1_000_000,
    ):
        total_rows += len(chunk)
        positive_rows += int(chunk["is_recommended"].sum())

        for col, cnt in chunk.isnull().sum().items():
            null_counts[col] = null_counts.get(col, 0) + int(cnt)

        c_dmin = str(chunk["date"].min())
        c_dmax = str(chunk["date"].max())
        date_min = c_dmin if date_min is None or c_dmin < date_min else date_min
        date_max = c_dmax if date_max is None or c_dmax > date_max else date_max

        hours_min = min(hours_min, float(chunk["hours"].min()))
        hours_max = max(hours_max, float(chunk["hours"].max()))
        hours_sum += float(chunk["hours"].sum())

        # Aggregate per app_id
        grp = chunk.groupby("app_id", sort=False).agg(
            rec_count=("is_recommended", "count"),
            rec_positive=("is_recommended", "sum"),
            rec_hours_sum=("hours", "sum"),
            rec_helpful_sum=("helpful", "sum"),
        )
        for aid, row in grp.iterrows():
            iaid = int(aid)
            app_count[iaid] = app_count.get(iaid, 0) + int(row["rec_count"])
            app_pos[iaid] = app_pos.get(iaid, 0) + int(row["rec_positive"])
            app_hours[iaid] = app_hours.get(iaid, 0.0) + float(row["rec_hours_sum"])
            app_helpful[iaid] = app_helpful.get(iaid, 0) + int(row["rec_helpful_sum"])

        # Collect positive reviews for sampled eval users
        sub = chunk[
            chunk["user_id"].isin(sampled_user_ids)
            & chunk["is_recommended"]
            & chunk["app_id"].isin(valid_app_ids)
        ]
        if not sub.empty:
            for uid, d, rid, aid in zip(
                sub["user_id"].tolist(),
                sub["date"].tolist(),
                sub["review_id"].tolist(),
                sub["app_id"].tolist(),
            ):
                user_histories[int(uid)].append((str(d), int(rid), int(aid)))

    rec_df = pd.DataFrame(
        {
            "app_id": list(app_count.keys()),
            "rec_count": [app_count[k] for k in app_count],
            "rec_positive": [app_pos[k] for k in app_count],
            "rec_hours_sum": [round(app_hours[k], 2) for k in app_count],
            "rec_helpful_sum": [app_helpful[k] for k in app_count],
        }
    ).sort_values("app_id").reset_index(drop=True)

    # Build chronological val/test split (250 val, 250 test)
    eval_records: list[dict[str, Any]] = []
    for uid in sorted(user_histories.keys()):
        events = sorted(user_histories[uid], key=lambda x: (x[0], x[1]))
        # Deduplicate app_id preserving chronological order
        seen: set[int] = set()
        unique_apps: list[int] = []
        for _, _, aid in events:
            if aid not in seen:
                seen.add(aid)
                unique_apps.append(aid)
        if len(unique_apps) < 6:
            continue

        split_idx = max(3, int(math.floor(len(unique_apps) * 0.7)))
        if len(unique_apps) - split_idx < 2:
            split_idx = len(unique_apps) - 2
        seed_items = unique_apps[:split_idx]
        holdout_items = unique_apps[split_idx:]
        eval_records.append(
            {
                "user_id": uid,
                "seed_items": seed_items,
                "holdout_items": holdout_items,
            }
        )
        if len(eval_records) >= 500:
            break

    val_users = eval_records[:250]
    test_users = eval_records[250:500]
    eval_dataset = {
        "seed": config.EVAL_SEED,
        "protocol": "Chronological per-user split (70% seed / 30% holdout, min 6 positive reviews per user)",
        "val_users": val_users,
        "test_users": test_users,
    }

    rec_app_ids = set(app_count.keys())
    rec_summary = {
        "total_rows": total_rows,
        "positive_rows": positive_rows,
        "global_positive_rate": round(positive_rows / total_rows, 6) if total_rows else 0.0,
        "columns": usecols,
        "nulls": null_counts,
        "date_min": date_min,
        "date_max": date_max,
        "hours_min": round(hours_min, 2),
        "hours_max": round(hours_max, 2),
        "hours_mean": round(hours_sum / total_rows, 2) if total_rows else 0.0,
        "unique_app_ids": len(rec_app_ids),
        "games_without_recommendations": len(valid_app_ids - rec_app_ids),
        "rec_app_ids_not_in_games": len(rec_app_ids - valid_app_ids),
        "eval_val_users_count": len(val_users),
        "eval_test_users_count": len(test_users),
    }
    return rec_summary, rec_df, eval_dataset


def run_eda() -> dict[str, Any]:
    """Execute full read-only Stage 1 EDA and save processed caches."""
    config.DATA_PROCESSED_DIR.mkdir(parents=True, exist_ok=True)
    config.BACKUPS_DIR.mkdir(parents=True, exist_ok=True)

    keras_info = inspect_legacy_keras(config.LEGACY_KERAS_PATH)
    games_summary, valid_app_ids = analyze_games_and_metadata()
    users_summary, sampled_user_ids = analyze_users_and_sample()
    rec_summary, rec_df, eval_dataset = process_recommendations_single_pass(
        valid_app_ids=valid_app_ids,
        sampled_user_ids=sampled_user_ids,
    )

    rec_df.to_csv(config.REC_STATS_PATH, index=False)
    with open(config.EVAL_DATASET_PATH, "w", encoding="utf-8") as f:
        json.dump(eval_dataset, f, ensure_ascii=False, indent=2)

    eda_summary = {
        "games_and_metadata": games_summary,
        "users": users_summary,
        "recommendations": rec_summary,
        "legacy_keras": keras_info,
    }
    with open(config.EDA_SUMMARY_PATH, "w", encoding="utf-8") as f:
        json.dump(eda_summary, f, ensure_ascii=False, indent=2)

    return eda_summary


if __name__ == "__main__":
    result = run_eda()
    print(json.dumps(
        {
            "games_count": result["games_and_metadata"]["games_count"],
            "users_count": result["users"]["users_count"],
            "recommendations_total": result["recommendations"]["total_rows"],
            "games_without_recommendations": result["recommendations"]["games_without_recommendations"],
            "val_users": result["recommendations"]["eval_val_users_count"],
            "test_users": result["recommendations"]["eval_test_users_count"],
        },
        indent=2,
    ))
