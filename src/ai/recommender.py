"""Stage 2: Content-Based (TF-IDF + Cosine Similarity), Popularity-Based, and Hybrid Recommender."""

from __future__ import annotations

import collections
import re
from pathlib import Path
from typing import Any

import joblib
import numpy as np
import pandas as pd
from scipy.sparse import csr_matrix
from sklearn.feature_extraction.text import TfidfVectorizer

import config
from src.ai.query_parser import parse_user_query

STEAM_IMAGE_URL_TMPL = "https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/{app_id}/header.jpg"
STEAM_STORE_URL_TMPL = "https://store.steampowered.com/app/{app_id}/"

_TITLE_CLEAN_RE = re.compile(r"[^a-z0-9\s]+")
_PLATFORM_ALIASES = {
    "win": "win",
    "windows": "win",
    "mac": "mac",
    "macos": "mac",
    "linux": "linux",
    "steam_deck": "steam_deck",
    "steam deck": "steam_deck",
    "steamdeck": "steam_deck",
}


def _normalize_title(text: str) -> str:
    return " ".join(_TITLE_CLEAN_RE.sub(" ", (text or "").lower()).split())


class SteamRecommender:
    """Memory-efficient Steam game recommender using sparse float32 TF-IDF cosine similarity."""

    def __init__(
        self,
        vectorizer: TfidfVectorizer,
        tfidf_matrix: csr_matrix,
        catalog_df: pd.DataFrame,
        default_mode: str = "content",
        hybrid_alpha: float = 1.0,
        model_version: str = "unversioned",
        created_at: str = "",
    ) -> None:
        self.vectorizer = vectorizer
        self.tfidf_matrix = tfidf_matrix
        self.default_mode = default_mode
        self.hybrid_alpha = float(hybrid_alpha)
        self.model_version = model_version
        self.created_at = created_at

        # Store lightweight parallel arrays/columns for fast inference
        keep_cols = [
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
            "has_rec_reviews",
            "price_final",
            "price_original",
            "discount",
            "description",
            "tags_list",
            "popularity_score",
            "source",
        ]
        self.catalog_df = catalog_df[keep_cols].reset_index(drop=True)
        self.app_ids = self.catalog_df["app_id"].to_numpy(dtype=np.int64)
        self.app_id_to_idx: dict[int, int] = {int(aid): idx for idx, aid in enumerate(self.app_ids)}
        self.popularity_scores = self.catalog_df["popularity_score"].to_numpy(dtype=np.float32)
        self._titles_lower = [_normalize_title(str(t)) for t in self.catalog_df["title"].tolist()]
        self._tags_lower_sets = [
            {t.lower() for t in tags} for tags in self.catalog_df["tags_list"].tolist()
        ]

        tag_counter: collections.Counter[str] = collections.Counter()
        for tags in self.catalog_df["tags_list"].tolist():
            tag_counter.update(tags)
        self.tag_counts = tag_counter

    @classmethod
    def fit(
        cls,
        catalog_df: pd.DataFrame,
        max_features: int = config.TFIDF_MAX_FEATURES,
        min_df: int = config.TFIDF_MIN_DF,
        ngram_max: int = 2,
        model_version: str = "unversioned",
        created_at: str = "",
    ) -> "SteamRecommender":
        """Huấn luyện bộ vector hóa TF-IDF trên cột content_soup của toàn bộ danh mục game."""
        vectorizer = TfidfVectorizer(
            max_features=int(max_features),
            ngram_range=(1, int(ngram_max)),
            min_df=int(min_df),
            max_df=config.TFIDF_MAX_DF,
            stop_words="english",
            sublinear_tf=True,  # Dùng thang log(1 + tf) để tránh một từ lặp lại quá nhiều làm méo vector
            dtype=np.float32,   # Dùng float32 giúp tiết kiệm 50% RAM so với float64
        )
        # Biến đổi toàn bộ mô tả/tag game thành ma trận thưa (sparse CSR matrix) chuẩn hóa L2
        tfidf_matrix = vectorizer.fit_transform(catalog_df["content_soup"].tolist()).tocsr()
        return cls(
            vectorizer=vectorizer,
            tfidf_matrix=tfidf_matrix,
            catalog_df=catalog_df,
            default_mode="content",
            hybrid_alpha=1.0,
            model_version=model_version,
            created_at=created_at,
        )

    def get_popular_genres(self, limit: int = 40) -> list[dict[str, Any]]:
        """Return most common Steam tags/genres with real game counts."""
        return [{"tag": tag, "count": int(cnt)} for tag, cnt in self.tag_counts.most_common(limit)]

    def _find_game_by_title_hint(self, hint: str) -> int | None:
        hint_l = _normalize_title(hint)
        if not hint_l:
            return None
        # Exact normalized match first
        for idx, t in enumerate(self._titles_lower):
            if t == hint_l:
                return idx
        # Substring match picking highest popularity
        candidates = [idx for idx, t in enumerate(self._titles_lower) if hint_l in t]
        if not candidates:
            return None
        best_idx = max(candidates, key=lambda i: (float(self.popularity_scores[i]), -int(self.app_ids[i])))
        return best_idx

    def _rank_top_k(self, candidate_indices: np.ndarray, cand_scores: np.ndarray, k: int) -> np.ndarray:
        """Xếp hạng Top-K ứng viên ổn định (deterministic): ưu tiên điểm cao -> độ phổ biến -> app_id nhỏ."""
        if k <= 0 or len(candidate_indices) == 0:
            return np.array([], dtype=np.int64)
        k = min(k, len(candidate_indices))
        # np.lexsort sắp xếp tăng dần theo khóa cuối cùng trước, nên đảo dấu (-) để sắp xếp giảm dần theo điểm
        order = np.lexsort((
            self.app_ids[candidate_indices],
            -self.popularity_scores[candidate_indices],
            -cand_scores,
        ))
        return candidate_indices[order[:k]]

    def _build_explanation(
        self,
        row: pd.Series,
        matched_tags: list[str],
        sim_score: float,
        mode_used: str,
        anchor_title: str | None = None,
    ) -> str:
        reasons: list[str] = []
        if anchor_title:
            reasons.append(f"Tương đồng {sim_score * 100:.0f}% về nội dung và lối chơi với {anchor_title}.")
        elif matched_tags:
            reasons.append(f"Khớp thể loại {', '.join(matched_tags[:4])} với mức tương đồng {sim_score * 100:.0f}%.")
        elif sim_score > 0:
            reasons.append(f"Nội dung mô tả và từ khóa đạt độ tương đồng {sim_score * 100:.0f}% với yêu cầu.")
        elif mode_used == "popularity":
            reasons.append("Được xếp hạng cao theo mô hình đối chứng Popularity-Based.")

        pos_ratio = int(row["positive_ratio"])
        user_reviews = int(row["user_reviews"])
        rating_label = str(row["rating"])
        if user_reviews > 0:
            reasons.append(f"Đánh giá Steam: {rating_label} ({pos_ratio}% tích cực từ {user_reviews:,} lượt).")
        else:
            reasons.append("Game mới trong danh mục, chưa có đủ lượt đánh giá công khai.")

        price_final = float(row["price_final"])
        discount = float(row["discount"])
        if price_final == 0.0:
            reasons.append("Miễn phí (Free to Play).")
        elif discount > 0:
            reasons.append(f"Đang giảm {discount:.0f}%, giá còn ${price_final:.2f}.")
        return " ".join(reasons)

    def _format_item(
        self,
        idx: int,
        sim_score: float,
        final_score: float,
        selected_genres_lower: set[str],
        mode_used: str,
        anchor_title: str | None = None,
    ) -> dict[str, Any]:
        row = self.catalog_df.iloc[idx]
        app_id = int(row["app_id"])
        tags = list(row["tags_list"])
        matched_tags = [t for t in tags if t.lower() in selected_genres_lower] if selected_genres_lower else tags[:4]
        desc = str(row["description"] or "").strip()
        short_desc = desc if len(desc) <= 190 else desc[:187].rstrip() + "..."
        if not short_desc:
            short_desc = f"Trò chơi thuộc thể loại {', '.join(tags[:3])}." if tags else "Chưa có mô tả chi tiết từ Steam."

        platforms: list[str] = []
        if bool(row["win"]):
            platforms.append("Windows")
        if bool(row["mac"]):
            platforms.append("macOS")
        if bool(row["linux"]):
            platforms.append("Linux")
        if bool(row["steam_deck"]):
            platforms.append("Steam Deck")

        match_pct = int(round(min(99.0, max(5.0, final_score * 100.0))))
        return {
            "app_id": app_id,
            "title": str(row["title"]),
            "date_release": str(row["date_release"]),
            "short_description": short_desc,
            "full_description": desc or short_desc,
            "tags": tags,
            "matched_tags": matched_tags,
            "rating": str(row["rating"]),
            "positive_ratio": int(row["positive_ratio"]),
            "user_reviews": int(row["user_reviews"]),
            "rec_count": int(row["rec_count"]),
            "has_rec_reviews": bool(row["has_rec_reviews"]),
            "price_final": round(float(row["price_final"]), 2),
            "price_original": round(float(row["price_original"]), 2),
            "discount": round(float(row["discount"]), 1),
            "platforms": platforms,
            "steam_image_url": STEAM_IMAGE_URL_TMPL.format(app_id=app_id),
            "steam_store_url": STEAM_STORE_URL_TMPL.format(app_id=app_id),
            "similarity_score": round(float(sim_score), 4),
            "popularity_score": round(float(row["popularity_score"]), 4),
            "final_score": round(float(final_score), 4),
            "match_percent": match_pct,
            "explanation": self._build_explanation(row, matched_tags, sim_score, mode_used, anchor_title),
            "source": str(row["source"]),
        }

    def recommend_by_query(
        self,
        query: str = "",
        genres: list[str] | None = None,
        top_k: int = 10,
        mode: str = "auto",
        max_price: float | None = None,
        platforms: list[str] | None = None,
        min_positive_ratio: int | None = None,
        exclude_app_ids: set[int] | None = None,
    ) -> dict[str, Any]:
        """Recommend games for a Vietnamese/English query + optional genre/price/OS filters."""
        parsed = parse_user_query(query, genres)
        effective_max_price = max_price if max_price is not None else parsed["max_price"]
        effective_platforms = list(dict.fromkeys([*(platforms or []), *parsed["platforms"]]))
        selected_genres = parsed["selected_genres"]
        selected_genres_lower = {g.lower() for g in selected_genres}

        mode_used = self.default_mode if mode == "auto" else mode
        if mode_used not in {"content", "popularity", "hybrid"}:
            mode_used = self.default_mode

        # Tính vector độ tương đồng Cosine (vì ma trận TF-IDF đã chuẩn hóa L2 nên tích vô hướng = Cosine Similarity)
        anchor_title: str | None = None
        anchor_idx: int | None = None
        if parsed["similar_to_hint"]:
            anchor_idx = self._find_game_by_title_hint(parsed["similar_to_hint"])
            if anchor_idx is not None:
                anchor_title = str(self.catalog_df.iloc[anchor_idx]["title"])

        if parsed["tfidf_query"]:
            q_vec = self.vectorizer.transform([parsed["tfidf_query"]])
            if anchor_idx is not None:
                # Nếu người dùng hỏi "giống game X" kèm mô tả thêm: trộn 65% giống game X + 35% khớp từ khóa
                anchor_vec = self.tfidf_matrix[anchor_idx]
                sim_scores = (0.65 * (self.tfidf_matrix @ anchor_vec.T) + 0.35 * (self.tfidf_matrix @ q_vec.T)).toarray().ravel()
            else:
                sim_scores = (self.tfidf_matrix @ q_vec.T).toarray().ravel()
        elif anchor_idx is not None:
            sim_scores = (self.tfidf_matrix @ self.tfidf_matrix[anchor_idx].T).toarray().ravel()
        else:
            sim_scores = np.zeros(len(self.catalog_df), dtype=np.float32)

        sim_scores = np.clip(sim_scores.astype(np.float32), 0.0, 1.0)

        # Tạo mặt nạ lọc cứng (Hard filters): loại game gốc, game bị loại trừ, lọc theo giá & hệ điều hành
        mask = np.ones(len(self.catalog_df), dtype=bool)
        if anchor_idx is not None:
            mask[anchor_idx] = False
        if exclude_app_ids:
            for aid in exclude_app_ids:
                if aid in self.app_id_to_idx:
                    mask[self.app_id_to_idx[aid]] = False

        if effective_max_price is not None:
            mask &= self.catalog_df["price_final"].to_numpy(dtype=np.float32) <= float(effective_max_price)
        if min_positive_ratio is not None:
            mask &= self.catalog_df["positive_ratio"].to_numpy(dtype=np.int32) >= int(min_positive_ratio)
        for raw_plat in effective_platforms:
            plat = _PLATFORM_ALIASES.get(raw_plat.lower())
            if plat in {"win", "mac", "linux", "steam_deck"}:
                mask &= self.catalog_df[plat].to_numpy(dtype=bool)

        fallback_note: str | None = None
        if selected_genres_lower:
            genre_match_counts = np.array(
                [len(tags_set & selected_genres_lower) for tags_set in self._tags_lower_sets],
                dtype=np.float32,
            )
            strict_mask = mask & (genre_match_counts > 0)
            if int(strict_mask.sum()) >= 1:
                mask = strict_mask
            else:
                mode_hint = "độ phổ biến" if mode_used == "popularity" else "nội dung TF-IDF"
                fallback_note = f"Không có game nào khớp bộ lọc thể loại; hiển thị các kết quả gần nhất theo {mode_hint}."
            genre_ratio = genre_match_counts / float(len(selected_genres_lower))
        else:
            genre_ratio = np.zeros(len(self.catalog_df), dtype=np.float32)

        # Cổng lọc liên quan (Relevance gating): ở chế độ content/hybrid, chỉ giữ các game có độ tương đồng > 0
        # để tránh các game bom tấn không liên quan (sim=0) lọt vào top chỉ vì có popularity_score cao
        if mode_used in {"content", "hybrid"} and np.any(mask):
            pos_sim_mask = mask & (sim_scores > 0.0)
            if np.any(pos_sim_mask):
                mask = pos_sim_mask

        # Tính điểm xếp hạng cuối cùng theo từng thuật toán
        if mode_used == "popularity":
            final_scores = self.popularity_scores.copy()
        elif mode_used == "content":
            # Cộng thêm tối đa 0.08 điểm thưởng nếu khớp đúng các thể loại người dùng chọn
            final_scores = np.clip(sim_scores + 0.08 * genre_ratio, 0.0, 1.0)
        else:
            alpha = self.hybrid_alpha
            max_sim = float(sim_scores[mask].max()) if np.any(mask) else 1.0
            norm_sim = sim_scores / max_sim if max_sim > 0 else sim_scores
            # Nhân với norm_sim ở ngoài để game có sim=0 luôn nhận điểm 0 (tránh game phổ biến nhưng lạc đề vượt lên)
            final_scores = np.clip(
                norm_sim * (alpha + (1.0 - alpha) * self.popularity_scores) + 0.05 * genre_ratio,
                0.0,
                1.0,
            )

        candidate_indices = np.flatnonzero(mask)
        if len(candidate_indices) == 0:
            return {
                "mode_used": mode_used,
                "hybrid_alpha": self.hybrid_alpha,
                "parsed_intent": {**parsed, "effective_max_price": effective_max_price, "effective_platforms": effective_platforms},
                "fallback_note": "Không tìm thấy trò chơi nào thỏa mãn toàn bộ điều kiện lọc.",
                "recommendations": [],
            }

        k = max(1, min(int(top_k), len(candidate_indices)))
        cand_scores = final_scores[candidate_indices]
        top_indices = self._rank_top_k(candidate_indices, cand_scores, k)

        recommendations = [
            self._format_item(
                idx=int(idx),
                sim_score=float(sim_scores[idx]),
                final_score=float(final_scores[idx]),
                selected_genres_lower=selected_genres_lower,
                mode_used=mode_used,
                anchor_title=anchor_title,
            )
            for idx in top_indices
        ]

        return {
            "mode_used": mode_used,
            "hybrid_alpha": self.hybrid_alpha,
            "parsed_intent": {
                **parsed,
                "effective_max_price": effective_max_price,
                "effective_platforms": effective_platforms,
                "anchor_title": anchor_title,
            },
            "fallback_note": fallback_note,
            "recommendations": recommendations,
        }

    def recommend_similar_games(self, app_id: int, top_k: int = 8, mode: str = "auto") -> dict[str, Any]:
        """Recommend games similar to a specific app_id."""
        if app_id not in self.app_id_to_idx:
            raise KeyError(f"app_id {app_id} not found in catalog.")
        idx = self.app_id_to_idx[app_id]
        anchor_title = str(self.catalog_df.iloc[idx]["title"])
        anchor_tags = {t.lower() for t in self.catalog_df.iloc[idx]["tags_list"]}

        if len(self.catalog_df) <= 1:
            return {
                "anchor_app_id": app_id,
                "anchor_title": anchor_title,
                "mode_used": "content",
                "recommendations": [],
            }

        mode_used = self.default_mode if mode == "auto" else mode
        if mode_used not in {"content", "popularity", "hybrid"}:
            mode_used = self.default_mode

        sim_scores = (self.tfidf_matrix @ self.tfidf_matrix[idx].T).toarray().ravel()
        sim_scores = np.clip(sim_scores.astype(np.float32), 0.0, 1.0)
        sim_scores[idx] = -1.0

        cand_mask = np.ones(len(self.catalog_df), dtype=bool)
        cand_mask[idx] = False
        if mode_used in {"content", "hybrid"} and np.any(cand_mask & (sim_scores > 0.0)):
            cand_mask &= sim_scores > 0.0

        candidate_indices = np.flatnonzero(cand_mask)
        if mode_used == "popularity":
            final_scores = self.popularity_scores.copy()
            final_scores[idx] = -1.0
        elif mode_used == "content":
            final_scores = sim_scores
        else:
            max_sim = float(sim_scores[candidate_indices].max()) if len(candidate_indices) > 0 else 0.0
            norm_sim = np.where(sim_scores > 0.0, sim_scores / max_sim, 0.0) if max_sim > 0 else np.zeros_like(sim_scores)
            final_scores = np.clip(norm_sim * (0.55 + 0.45 * self.popularity_scores), 0.0, 1.0)
            final_scores[idx] = -1.0

        k = max(1, min(int(top_k), len(candidate_indices)))
        top_indices = self._rank_top_k(candidate_indices, final_scores[candidate_indices], k)

        recs = [
            self._format_item(
                idx=int(i),
                sim_score=float(max(0.0, sim_scores[i])),
                final_score=float(max(0.0, final_scores[i])),
                selected_genres_lower=anchor_tags,
                mode_used=mode_used,
                anchor_title=anchor_title,
            )
            for i in top_indices
        ]
        return {
            "anchor_app_id": app_id,
            "anchor_title": anchor_title,
            "mode_used": mode_used,
            "recommendations": recs,
        }

    def recommend_for_profile_vector(
        self,
        seed_app_ids: list[int],
        top_k: int = 20,
        alpha: float = 1.0,
    ) -> list[int]:
        """Xếp hạng nhanh theo hồ sơ sở thích người dùng (dùng trong đánh giá offline): trả về top_k app_id."""
        if top_k <= 0:
            return []
        valid_indices = [self.app_id_to_idx[aid] for aid in seed_app_ids if aid in self.app_id_to_idx]
        # Loại bỏ các game đã chơi trong tập seed_items khỏi danh sách ứng viên gợi ý
        cand_mask = np.ones(len(self.catalog_df), dtype=bool)
        if valid_indices:
            cand_mask[valid_indices] = False
        candidate_indices = np.flatnonzero(cand_mask)
        if len(candidate_indices) == 0:
            return []

        if alpha <= 0.0 or not valid_indices:
            scores = self.popularity_scores.copy()
        else:
            # Tính vector trung bình (centroid) đại diện cho gu chơi game từ các seed_items rồi chuẩn hóa L2
            profile_vec = np.asarray(self.tfidf_matrix[valid_indices].mean(axis=0)).ravel().astype(np.float32)
            norm = float(np.linalg.norm(profile_vec))
            if norm > 0:
                profile_vec /= norm
            sim_scores = np.clip((self.tfidf_matrix @ profile_vec).astype(np.float32), 0.0, 1.0)
            # Che điểm các game seed TRƯỚC khi tìm max_sim để tránh game seed làm sai lệch phép chuẩn hóa
            sim_scores[valid_indices] = -1.0
            if alpha >= 1.0:
                scores = sim_scores
            else:
                max_sim = float(sim_scores[candidate_indices].max())
                norm_sim = np.where(sim_scores > 0.0, sim_scores / max_sim, 0.0) if max_sim > 0 else np.zeros_like(sim_scores)
                # Công thức trộn tuyến tính giữa điểm nội dung chuẩn hóa và điểm độ phổ biến
                scores = alpha * norm_sim + (1.0 - alpha) * self.popularity_scores

        k = min(int(top_k), len(candidate_indices))
        top_idx = self._rank_top_k(candidate_indices, scores[candidate_indices], k)
        return [int(self.app_ids[i]) for i in top_idx]

    def save(self, path: Path) -> None:
        path.parent.mkdir(parents=True, exist_ok=True)
        joblib.dump(self, path, compress=3)

    @classmethod
    def load(cls, path: Path) -> "SteamRecommender":
        obj = joblib.load(path)
        if not isinstance(obj, cls):
            raise TypeError(f"Loaded object from {path} is not a SteamRecommender.")
        return obj
