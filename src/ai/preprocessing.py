"""Stage 2: Data preprocessing, safe override merging, and Bayesian popularity scoring."""

from __future__ import annotations

import json
import re
from typing import Any

import numpy as np
import pandas as pd

import config

_HTML_TAG_RE = re.compile(r"<[^>]+>")
_NON_WORD_RE = re.compile(r"[^a-zA-Z0-9_\s\-]")
_MULTI_SPACE_RE = re.compile(r"\s+")


def load_admin_overrides() -> dict[str, Any]:
    """Load safe admin overrides without touching raw dataset files."""
    if not config.ADMIN_OVERRIDES_PATH.exists():
        return {"added": [], "updated": {}}
    with open(config.ADMIN_OVERRIDES_PATH, "r", encoding="utf-8") as f:
        data = json.load(f)
    return {
        "added": list(data.get("added", [])),
        "updated": dict(data.get("updated", {})),
    }


def _clean_text(text: str) -> str:
    if not text:
        return ""
    cleaned = _HTML_TAG_RE.sub(" ", str(text))
    cleaned = _NON_WORD_RE.sub(" ", cleaned)
    return _MULTI_SPACE_RE.sub(" ", cleaned).strip()


def _normalize_tag_token(tag: str) -> str:
    return re.sub(r"[^a-z0-9]+", "_", tag.lower()).strip("_")


def build_content_soup(title: str, tags: list[str], description: str) -> str:
    """Tạo chuỗi văn bản tổng hợp (weighted content soup) để đưa vào bộ vector hóa TF-IDF."""
    parts: list[str] = []
    clean_title = _clean_text(title)
    if clean_title:
        # Lặp lại tên game 2 lần để tăng trọng số (độ ưu tiên) cho tiêu đề khi so khớp TF-IDF
        parts.extend([clean_title, clean_title])

    if tags:
        tag_tokens: list[str] = []
        for t in tags:
            t_str = str(t).strip()
            if not t_str:
                continue
            tag_tokens.append(t_str)
            # Chuẩn hóa tag có dấu cách/ký tự đặc biệt (vd: "Open World" -> "open_world") để tránh tách rời nghĩa
            norm_tok = _normalize_tag_token(t_str)
            if norm_tok and norm_tok != t_str.lower():
                tag_tokens.append(norm_tok)
        if tag_tokens:
            joined_tags = " ".join(tag_tokens)
            # Lặp lại danh sách tag 3 lần vì thể loại (tags) là tín hiệu quan trọng nhất của game
            parts.extend([joined_tags, joined_tags, joined_tags])

    clean_desc = _clean_text(description)
    if clean_desc:
        # Mô tả chi tiết chỉ đưa vào 1 lần để bổ sung ngữ cảnh phụ
        parts.append(clean_desc)

    return " ".join(parts).strip() or "steam game"


def _load_metadata_map() -> dict[int, dict[str, Any]]:
    meta_map: dict[int, dict[str, Any]] = {}
    with open(config.GAMES_METADATA_PATH, "r", encoding="utf-8") as f:
        for line in f:
            line = line.strip()
            if not line:
                continue
            obj = json.loads(line)
            meta_map[int(obj["app_id"])] = {
                "description": str(obj.get("description") or ""),
                "tags": [str(t) for t in (obj.get("tags") or []) if str(t).strip()],
            }
    return meta_map


def build_catalog_dataframe(
    exclude_holdout_counts: dict[int, int] | None = None,
    save_snapshot: bool = True,
    apply_overrides: bool = True,
) -> pd.DataFrame:
    """Merge games.csv, games_metadata.json, rec_stats.csv, and admin_overrides.json."""
    games_df = pd.read_csv(config.GAMES_CSV_PATH)
    meta_map = _load_metadata_map()

    if config.REC_STATS_PATH.exists():
        rec_stats = pd.read_csv(config.REC_STATS_PATH)
    else:
        rec_stats = pd.DataFrame(
            columns=["app_id", "rec_count", "rec_positive", "rec_hours_sum", "rec_helpful_sum"]
        )

    df = games_df.merge(rec_stats, on="app_id", how="left")
    df["rec_count"] = df["rec_count"].fillna(0).astype("int64")
    df["rec_positive"] = df["rec_positive"].fillna(0).astype("int64")
    df["rec_hours_sum"] = df["rec_hours_sum"].fillna(0.0).astype("float64")
    df["rec_helpful_sum"] = df["rec_helpful_sum"].fillna(0).astype("int64")

    # Chống rò rỉ dữ liệu (Anti-leakage) khi đánh giá offline:
    # Trừ đi số lượt đánh giá tích cực nằm trong tập holdout để mô hình không "nhìn thấy" dữ liệu kiểm thử
    if exclude_holdout_counts:
        holdout_series = df["app_id"].map(exclude_holdout_counts).fillna(0).astype("int64")
        df["rec_count"] = np.maximum(0, df["rec_count"] - holdout_series)
        df["rec_positive"] = np.maximum(0, df["rec_positive"] - holdout_series)

    # Attach metadata
    descriptions: list[str] = []
    tags_list: list[list[str]] = []
    for aid in df["app_id"].tolist():
        m = meta_map.get(int(aid), {})
        descriptions.append(m.get("description", ""))
        tags_list.append(m.get("tags", []))

    df["description"] = descriptions
    df["tags_list"] = tags_list
    df["source"] = "raw"

    # Apply safe Admin overrides
    if apply_overrides:
        overrides = load_admin_overrides()
        updated_map: dict[str, dict[str, Any]] = overrides.get("updated", {})
        if updated_map:
            app_id_to_idx = {int(aid): idx for idx, aid in enumerate(df["app_id"].tolist())}
            for aid_str, patch in updated_map.items():
                try:
                    aid = int(aid_str)
                except ValueError:
                    continue
                if aid not in app_id_to_idx:
                    continue
                idx = app_id_to_idx[aid]
                for field in [
                    "title",
                    "date_release",
                    "win",
                    "mac",
                    "linux",
                    "steam_deck",
                    "rating",
                    "positive_ratio",
                    "user_reviews",
                    "price_final",
                    "price_original",
                    "discount",
                    "description",
                ]:
                    if field in patch and patch[field] is not None:
                        df.at[idx, field] = patch[field]
                if "tags" in patch and isinstance(patch["tags"], list):
                    df.at[idx, "tags_list"] = [str(t).strip() for t in patch["tags"] if str(t).strip()]
                df.at[idx, "source"] = "updated"

        added_items: list[dict[str, Any]] = overrides.get("added", [])
        if added_items:
            existing_ids = set(df["app_id"].astype(int).tolist())
            new_rows: list[dict[str, Any]] = []
            for item in added_items:
                aid = int(item["app_id"])
                if aid in existing_ids:
                    continue
                existing_ids.add(aid)
                new_rows.append(
                    {
                        "app_id": aid,
                        "title": str(item.get("title", f"Custom Game {aid}")),
                        "date_release": str(item.get("date_release", "2026-01-01")),
                        "win": bool(item.get("win", True)),
                        "mac": bool(item.get("mac", False)),
                        "linux": bool(item.get("linux", False)),
                        "rating": str(item.get("rating", "Positive")),
                        "positive_ratio": int(item.get("positive_ratio", 85)),
                        "user_reviews": int(item.get("user_reviews", 0)),
                        "price_final": float(item.get("price_final", 0.0)),
                        "price_original": float(item.get("price_original", item.get("price_final", 0.0))),
                        "discount": float(item.get("discount", 0.0)),
                        "steam_deck": bool(item.get("steam_deck", True)),
                        "rec_count": 0,
                        "rec_positive": 0,
                        "rec_hours_sum": 0.0,
                        "rec_helpful_sum": 0,
                        "description": str(item.get("description", "")),
                        "tags_list": [str(t).strip() for t in (item.get("tags") or []) if str(t).strip()],
                        "source": "custom",
                    }
                )
            if new_rows:
                df = pd.concat([df, pd.DataFrame(new_rows)], ignore_index=True)

    # Quy tắc 7: Game chưa có review trong recommendations.csv KHÔNG ĐƯỢC coi là đánh giá tiêu cực (0 điểm)
    # Tính tỷ lệ tích cực trung bình toàn cục (global_c) làm điểm neo cho làm mịn Bayesian
    total_rec = int(df["rec_count"].sum())
    total_pos = int(df["rec_positive"].sum())
    global_c = (total_pos / total_rec) if total_rec > 0 else config.FALLBACK_POSITIVE_RATE
    prior_k = config.BAYESIAN_PRIOR_STRENGTH

    rec_cnt = df["rec_count"].to_numpy(dtype=np.float64)
    rec_pos = df["rec_positive"].to_numpy(dtype=np.float64)
    usr_rev = df["user_reviews"].to_numpy(dtype=np.float64)
    if exclude_holdout_counts:
        holdout_arr = df["app_id"].map(exclude_holdout_counts).fillna(0).to_numpy(dtype=np.float64)
        usr_rev = np.maximum(0.0, usr_rev - holdout_arr)
    pos_ratio_frac = np.clip(df["positive_ratio"].to_numpy(dtype=np.float64) / 100.0, 0.0, 1.0)

    has_rec = rec_cnt > 0
    # Công thức làm mịn Bayesian: (số_tích_cực + k * trung_bình_chung) / (tổng_review + k)
    # Nếu game không có trong recommendations.csv thì fallback sang cột user_reviews & positive_ratio của games.csv
    bayesian_rate = np.where(
        has_rec,
        (rec_pos + prior_k * global_c) / (rec_cnt + prior_k),
        np.where(
            usr_rev > 0,
            (pos_ratio_frac * usr_rev + prior_k * global_c) / (usr_rev + prior_k),
            global_c,
        ),
    )

    # Chuẩn hóa số lượng review theo thang logarit [0, 1] để giảm chênh lệch quá lớn giữa game bom tấn và game indie
    effective_reviews = np.maximum(rec_cnt, usr_rev)
    log_reviews = np.log1p(effective_reviews)
    max_log_reviews = float(log_reviews.max()) if len(log_reviews) else 1.0
    norm_reviews = log_reviews / (max_log_reviews if max_log_reviews > 0 else 1.0)

    # Điểm độ phổ biến tổng hợp: 55% độ lớn cộng đồng (log review) + 45% chất lượng đánh giá (Bayesian rate)
    popularity_score = (0.55 * norm_reviews + 0.45 * bayesian_rate).astype(np.float32)

    df["has_rec_reviews"] = has_rec
    df["bayesian_positive_rate"] = np.round(bayesian_rate, 6)
    df["popularity_score"] = popularity_score
    df["tags_str"] = ["|".join(tags) for tags in df["tags_list"].tolist()]
    df["content_soup"] = [
        build_content_soup(t, tags, desc)
        for t, tags, desc in zip(df["title"].tolist(), df["tags_list"].tolist(), df["description"].tolist())
    ]

    if save_snapshot:
        config.DATA_PROCESSED_DIR.mkdir(parents=True, exist_ok=True)
        snapshot_cols = [
            "app_id",
            "title",
            "date_release",
            "win",
            "mac",
            "linux",
            "steam_deck",
            "rating",
            "positive_ratio",
            "user_reviews",
            "rec_count",
            "rec_positive",
            "has_rec_reviews",
            "price_final",
            "price_original",
            "discount",
            "tags_str",
            "description",
            "popularity_score",
            "source",
        ]
        df[snapshot_cols].to_csv(config.GAMES_MERGED_PATH, index=False)

    return df
