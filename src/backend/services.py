"""Backend services: Thread-safe ModelManager and safe DataManager with backup/overrides."""

from __future__ import annotations

import json
import shutil
import threading
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import pandas as pd

import config
from src.ai.evaluator import run_offline_evaluation
from src.ai.preprocessing import build_catalog_dataframe, load_admin_overrides
from src.ai.recommender import SteamRecommender
from src.ai.trainer import run_training_pipeline


class ModelManager:
    """Quản lý phiên bản SteamRecommender đang chạy, hỗ trợ nạp lại, huấn luyện lại và đánh giá an toàn đa luồng."""

    def __init__(self) -> None:
        # Dùng RLock để đảm bảo an toàn khi nhiều request đồng thời truy cập hoặc retrain mô hình
        self._lock = threading.RLock()
        self._recommender: SteamRecommender | None = None
        self._active_version: str | None = None
        self._evaluation_report: dict[str, Any] | None = None
        self.load_active_model()

    def load_active_model(self) -> None:
        """Đọc active_version.json và nạp file model_bundle.joblib tương ứng vào RAM."""
        with self._lock:
            if not config.ACTIVE_VERSION_PATH.exists():
                self._recommender = None
                self._active_version = None
                self._evaluation_report = None
                return

            with open(config.ACTIVE_VERSION_PATH, "r", encoding="utf-8") as f:
                active_info = json.load(f)
            version_id = active_info.get("active_version")
            if not version_id:
                return

            version_dir = config.VERSIONS_DIR / version_id
            model_path = version_dir / "model_bundle.joblib"
            if not model_path.exists():
                return

            self._recommender = SteamRecommender.load(model_path)
            self._active_version = version_id
            eval_path = version_dir / "evaluation_report.json"
            if eval_path.exists():
                with open(eval_path, "r", encoding="utf-8") as f:
                    self._evaluation_report = json.load(f)
            else:
                self._evaluation_report = None

    def get_recommender(self) -> SteamRecommender:
        with self._lock:
            if self._recommender is None:
                self.load_active_model()
            if self._recommender is None:
                raise RuntimeError("No trained AI model available. Please run training first.")
            return self._recommender

    def get_status(self) -> dict[str, Any]:
        with self._lock:
            if self._recommender is None:
                return {
                    "loaded": False,
                    "active_version": None,
                    "games_count": 0,
                    "default_mode": None,
                    "hybrid_alpha": None,
                }
            return {
                "loaded": True,
                "active_version": self._active_version,
                "created_at": self._recommender.created_at,
                "games_count": int(len(self._recommender.catalog_df)),
                "vocab_size": int(len(self._recommender.vectorizer.vocabulary_)),
                "default_mode": self._recommender.default_mode,
                "hybrid_alpha": self._recommender.hybrid_alpha,
            }

    def list_versions(self) -> list[dict[str, Any]]:
        versions: list[dict[str, Any]] = []
        if not config.VERSIONS_DIR.exists():
            return versions
        for vdir in sorted(config.VERSIONS_DIR.iterdir(), reverse=True):
            if not vdir.is_dir():
                continue
            meta_path = vdir / "metadata.json"
            if meta_path.exists():
                with open(meta_path, "r", encoding="utf-8") as f:
                    meta = json.load(f)
            else:
                meta = {"version_id": vdir.name}
            meta["is_active"] = vdir.name == self._active_version
            meta["has_evaluation"] = (vdir / "evaluation_report.json").exists()
            versions.append(meta)
        return versions

    def activate_version(self, version_id: str) -> dict[str, Any]:
        with self._lock:
            version_dir = config.VERSIONS_DIR / version_id
            model_path = version_dir / "model_bundle.joblib"
            if not model_path.exists():
                raise FileNotFoundError(f"Model version '{version_id}' not found.")
            with open(config.ACTIVE_VERSION_PATH, "w", encoding="utf-8") as f:
                json.dump(
                    {
                        "active_version": version_id,
                        "updated_at": datetime.now(timezone.utc).isoformat(),
                    },
                    f,
                    indent=2,
                )
            self.load_active_model()
            return self.get_status()

    def retrain(
        self,
        max_features: int = config.TFIDF_MAX_FEATURES,
        min_df: int = config.TFIDF_MIN_DF,
        ngram_max: int = 2,
        run_eval: bool = True,
        note: str = "",
    ) -> dict[str, Any]:
        """Huấn luyện phiên bản mô hình mới, đánh giá (nếu bật) rồi tự động nạp lên RAM."""
        with self._lock:
            result = run_training_pipeline(
                max_features=max_features,
                min_df=min_df,
                ngram_max=ngram_max,
                run_eval=run_eval,
                note=note,
            )
            self.load_active_model()
            return result

    def get_evaluation(self) -> dict[str, Any] | None:
        with self._lock:
            return self._evaluation_report

    def run_evaluation_for_active(self) -> dict[str, Any]:
        with self._lock:
            rec = self.get_recommender()
            version_dir = config.VERSIONS_DIR / (self._active_version or rec.model_version)
            meta_path = version_dir / "metadata.json"
            max_features = config.TFIDF_MAX_FEATURES
            min_df = config.TFIDF_MIN_DF
            ngram_max = 2
            if meta_path.exists():
                with open(meta_path, "r", encoding="utf-8") as f:
                    hp = json.load(f).get("hyperparameters", {})
                    max_features = int(hp.get("max_features", max_features))
                    min_df = int(hp.get("min_df", min_df))
                    ngram_max = int(hp.get("ngram_max", ngram_max))

            report = run_offline_evaluation(
                max_features=max_features,
                min_df=min_df,
                ngram_max=ngram_max,
            )
            if version_dir.exists():
                with open(version_dir / "evaluation_report.json", "w", encoding="utf-8") as f:
                    json.dump(report, f, ensure_ascii=False, indent=2)
            self._evaluation_report = report
            return report


class DataManager:
    """Safe data viewer, quality validator, and controlled overrides manager."""

    def __init__(self) -> None:
        self._lock = threading.RLock()

    def _load_merged_df(self) -> pd.DataFrame:
        if config.GAMES_MERGED_PATH.exists():
            return pd.read_csv(config.GAMES_MERGED_PATH)
        df = build_catalog_dataframe(save_snapshot=True)
        return df

    def get_eda_summary(self) -> dict[str, Any]:
        if not config.EDA_SUMMARY_PATH.exists():
            return {}
        with open(config.EDA_SUMMARY_PATH, "r", encoding="utf-8") as f:
            return json.load(f)

    def get_paginated_games(
        self,
        page: int = 1,
        per_page: int = 20,
        search: str = "",
        genre: str = "",
        source: str = "",
    ) -> dict[str, Any]:
        df = self._load_merged_df()
        df["description"] = df["description"].fillna("")
        df["tags_str"] = df["tags_str"].fillna("")

        if search:
            q = search.strip().lower()
            mask = df["title"].astype(str).str.lower().str.contains(q, regex=False) | df["app_id"].astype(str).str.contains(q, regex=False)
            df = df[mask]
        if genre:
            g = genre.strip().lower()
            df = df[df["tags_str"].str.lower().str.contains(g, regex=False)]
        if source in {"raw", "updated", "custom"}:
            df = df[df["source"] == source]

        total = int(len(df))
        per_page = max(1, min(100, int(per_page)))
        total_pages = max(1, (total + per_page - 1) // per_page)
        page = max(1, min(total_pages, int(page)))

        start = (page - 1) * per_page
        slice_df = df.iloc[start : start + per_page]

        items = []
        for _, r in slice_df.iterrows():
            tags = [t for t in str(r["tags_str"]).split("|") if t]
            items.append(
                {
                    "app_id": int(r["app_id"]),
                    "title": str(r["title"]),
                    "date_release": str(r["date_release"]),
                    "rating": str(r["rating"]),
                    "positive_ratio": int(r["positive_ratio"]),
                    "user_reviews": int(r["user_reviews"]),
                    "rec_count": int(r["rec_count"]),
                    "has_rec_reviews": bool(r["has_rec_reviews"]),
                    "price_final": round(float(r["price_final"]), 2),
                    "discount": round(float(r["discount"]), 1),
                    "tags": tags,
                    "description": str(r["description"]),
                    "win": bool(r["win"]),
                    "mac": bool(r["mac"]),
                    "linux": bool(r["linux"]),
                    "steam_deck": bool(r["steam_deck"]),
                    "source": str(r["source"]),
                }
            )

        return {
            "items": items,
            "total": total,
            "page": page,
            "per_page": per_page,
            "total_pages": total_pages,
        }

    def validate_data_quality(self) -> dict[str, Any]:
        df = self._load_merged_df()
        overrides = load_admin_overrides()
        missing_desc = int((df["description"].fillna("").str.strip() == "").sum())
        missing_tags = int((df["tags_str"].fillna("").str.strip() == "").sum())
        unreviewed_rec = int((df["rec_count"].fillna(0) == 0).sum())
        dup_titles = int(df["title"].duplicated().sum())
        neg_prices = int((df["price_final"] < 0).sum())
        return {
            "total_games": int(len(df)),
            "missing_description": missing_desc,
            "missing_tags": missing_tags,
            "games_without_recommendations_csv": unreviewed_rec,
            "duplicate_titles": dup_titles,
            "negative_prices": neg_prices,
            "admin_added_count": len(overrides.get("added", [])),
            "admin_updated_count": len(overrides.get("updated", {})),
            "raw_files_intact": all(
                p.exists()
                for p in [
                    config.GAMES_CSV_PATH,
                    config.GAMES_METADATA_PATH,
                    config.RECOMMENDATIONS_CSV_PATH,
                    config.USERS_CSV_PATH,
                ]
            ),
        }

    def _backup_overrides(self) -> None:
        if config.ADMIN_OVERRIDES_PATH.exists():
            config.BACKUPS_DIR.mkdir(parents=True, exist_ok=True)
            ts = datetime.now(timezone.utc).strftime("%Y%m%d_%H%M%S_%f")
            dst = config.BACKUPS_DIR / f"admin_overrides_{ts}.json"
            shutil.copy2(config.ADMIN_OVERRIDES_PATH, dst)

    def _save_overrides(self, overrides: dict[str, Any]) -> None:
        config.DATA_DIR.mkdir(parents=True, exist_ok=True)
        self._backup_overrides()
        with open(config.ADMIN_OVERRIDES_PATH, "w", encoding="utf-8") as f:
            json.dump(overrides, f, ensure_ascii=False, indent=2)

    def add_game(self, payload: dict[str, Any]) -> dict[str, Any]:
        with self._lock:
            title = str(payload.get("title") or "").strip()
            if not title:
                raise ValueError("Title is required.")
            price_final = float(payload.get("price_final", 0.0))
            if price_final < 0:
                raise ValueError("price_final cannot be negative.")
            pos_ratio = int(payload.get("positive_ratio", 85))
            if not (0 <= pos_ratio <= 100):
                raise ValueError("positive_ratio must be between 0 and 100.")

            df = self._load_merged_df()
            existing_ids = set(df["app_id"].astype(int).tolist())
            if payload.get("app_id") is not None:
                app_id = int(payload["app_id"])
                if app_id in existing_ids:
                    raise ValueError(f"app_id {app_id} already exists.")
            else:
                app_id = max(existing_ids) + 1 if existing_ids else 9000000

            tags = payload.get("tags") or []
            if isinstance(tags, str):
                tags = [t.strip() for t in tags.split(",") if t.strip()]

            new_entry = {
                "app_id": app_id,
                "title": title,
                "date_release": str(payload.get("date_release") or datetime.now(timezone.utc).strftime("%Y-%m-%d")),
                "win": bool(payload.get("win", True)),
                "mac": bool(payload.get("mac", False)),
                "linux": bool(payload.get("linux", False)),
                "steam_deck": bool(payload.get("steam_deck", True)),
                "rating": str(payload.get("rating") or "Positive"),
                "positive_ratio": pos_ratio,
                "user_reviews": max(0, int(payload.get("user_reviews", 0))),
                "price_final": round(price_final, 2),
                "price_original": round(float(payload.get("price_original", price_final)), 2),
                "discount": round(float(payload.get("discount", 0.0)), 1),
                "description": str(payload.get("description") or "").strip(),
                "tags": tags,
            }

            overrides = load_admin_overrides()
            overrides["added"].append(new_entry)
            self._save_overrides(overrides)
            build_catalog_dataframe(save_snapshot=True)
            return new_entry

    def update_game(self, app_id: int, payload: dict[str, Any]) -> dict[str, Any]:
        with self._lock:
            df = self._load_merged_df()
            if app_id not in set(df["app_id"].astype(int).tolist()):
                raise KeyError(f"app_id {app_id} not found.")

            patch: dict[str, Any] = {}
            if "title" in payload:
                t = str(payload["title"]).strip()
                if not t:
                    raise ValueError("Title cannot be empty.")
                patch["title"] = t
            if "price_final" in payload:
                pf = float(payload["price_final"])
                if pf < 0:
                    raise ValueError("price_final cannot be negative.")
                patch["price_final"] = round(pf, 2)
            if "positive_ratio" in payload:
                pr = int(payload["positive_ratio"])
                if not (0 <= pr <= 100):
                    raise ValueError("positive_ratio must be between 0 and 100.")
                patch["positive_ratio"] = pr
            if "rating" in payload:
                patch["rating"] = str(payload["rating"]).strip()
            if "description" in payload:
                patch["description"] = str(payload["description"]).strip()
            if "tags" in payload:
                raw_tags = payload["tags"]
                if isinstance(raw_tags, str):
                    patch["tags"] = [t.strip() for t in raw_tags.split(",") if t.strip()]
                elif isinstance(raw_tags, list):
                    patch["tags"] = [str(t).strip() for t in raw_tags if str(t).strip()]
            for bfield in ["win", "mac", "linux", "steam_deck"]:
                if bfield in payload:
                    patch[bfield] = bool(payload[bfield])

            overrides = load_admin_overrides()
            # Check if custom added game
            updated_custom = False
            for item in overrides["added"]:
                if int(item["app_id"]) == app_id:
                    item.update(patch)
                    updated_custom = True
                    break
            if not updated_custom:
                existing_patch = overrides["updated"].get(str(app_id), {})
                existing_patch.update(patch)
                overrides["updated"][str(app_id)] = existing_patch

            self._save_overrides(overrides)
            build_catalog_dataframe(save_snapshot=True)
            return {"app_id": app_id, "updated_fields": patch}

    def rebuild_preprocessed_catalog(self) -> dict[str, Any]:
        with self._lock:
            t0 = time.perf_counter()
            df = build_catalog_dataframe(save_snapshot=True)
            return {
                "games_count": int(len(df)),
                "elapsed_seconds": round(time.perf_counter() - t0, 2),
            }
