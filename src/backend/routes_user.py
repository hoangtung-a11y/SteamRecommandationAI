"""User-facing Flask Blueprint: Chatbot UI & Recommendation APIs."""

from __future__ import annotations

import time
from typing import Any

from flask import Blueprint, current_app, jsonify, render_template, request

user_bp = Blueprint("user_bp", __name__)


@user_bp.get("/")
def index() -> str:
    return render_template("index.html")


@user_bp.get("/api/health")
def health() -> Any:
    mm = current_app.extensions["model_manager"]
    status = mm.get_status()
    return jsonify({"status": "ok" if status["loaded"] else "degraded", "model": status})


@user_bp.get("/api/genres")
def genres() -> Any:
    limit = request.args.get("limit", default=40, type=int)
    limit = max(5, min(150, limit))
    mm = current_app.extensions["model_manager"]
    rec = mm.get_recommender()
    return jsonify({"genres": rec.get_popular_genres(limit=limit)})


@user_bp.post("/api/chat")
def chat() -> Any:
    """API chính cho Chatbot: nhận câu hỏi + bộ lọc, gọi SteamRecommender và trả về danh sách game gợi ý."""
    t0 = time.perf_counter()
    payload = request.get_json(silent=True) or {}
    message = str(payload.get("message") or "").strip()
    raw_genres = payload.get("genres") or []
    if not isinstance(raw_genres, list):
        return jsonify({"error": "Trường 'genres' phải là danh sách."}), 400
    genres_list = [str(g).strip() for g in raw_genres if str(g).strip()]

    if not message and not genres_list:
        return jsonify({"error": "Vui lòng nhập mô tả game hoặc chọn ít nhất một thể loại."}), 400

    # Giới hạn top_k trong khoảng [1, 20] và kiểm tra chế độ thuật toán hợp lệ
    top_k = int(payload.get("top_k") or 8)
    top_k = max(1, min(20, top_k))
    mode = str(payload.get("mode") or "auto").strip().lower()
    if mode not in {"auto", "content", "popularity", "hybrid"}:
        return jsonify({"error": "Chế độ 'mode' không hợp lệ."}), 400

    max_price = payload.get("max_price")
    if max_price is not None and max_price != "":
        try:
            max_price = float(max_price)
            if max_price < 0:
                return jsonify({"error": "Giá tối đa không thể âm."}), 400
        except (TypeError, ValueError):
            return jsonify({"error": "Giá tối đa không hợp lệ."}), 400
    else:
        max_price = None

    platforms = payload.get("platforms") or []
    if not isinstance(platforms, list):
        platforms = []
    platforms = [str(p).strip().lower() for p in platforms if str(p).strip()]

    min_positive_ratio = payload.get("min_positive_ratio")
    if min_positive_ratio is not None and min_positive_ratio != "":
        try:
            min_positive_ratio = int(min_positive_ratio)
        except (TypeError, ValueError):
            min_positive_ratio = None
    else:
        min_positive_ratio = None

    # Lấy bộ gợi ý đang hoạt động từ ModelManager và chạy truy vấn
    mm = current_app.extensions["model_manager"]
    rec = mm.get_recommender()
    result = rec.recommend_by_query(
        query=message,
        genres=genres_list,
        top_k=top_k,
        mode=mode,
        max_price=max_price,
        platforms=platforms,
        min_positive_ratio=min_positive_ratio,
    )

    recs = result["recommendations"]
    if recs:
        mode_label = {
            "content": "Content-Based (TF-IDF + Cosine Similarity)",
            "hybrid": f"Hybrid (α={result['hybrid_alpha']:.2f})",
            "popularity": "Popularity-Based (Đối chứng)",
        }.get(result["mode_used"], result["mode_used"])
        reply = f"Đã tìm thấy {len(recs)} trò chơi phù hợp nhất bằng thuật toán {mode_label}."
        if result.get("fallback_note"):
            reply += f" Lưu ý: {result['fallback_note']}"
    else:
        reply = result.get("fallback_note") or "Không tìm thấy trò chơi phù hợp với bộ lọc hiện tại."

    latency_ms = round((time.perf_counter() - t0) * 1000.0, 2)
    return jsonify(
        {
            "reply": reply,
            "model_used": result["mode_used"],
            "model_version": rec.model_version,
            "hybrid_alpha": result["hybrid_alpha"],
            "parsed_intent": result["parsed_intent"],
            "latency_ms": latency_ms,
            "recommendations": recs,
        }
    )


@user_bp.get("/api/games/<int:app_id>")
def get_game_detail(app_id: int) -> Any:
    mm = current_app.extensions["model_manager"]
    rec = mm.get_recommender()
    if app_id not in rec.app_id_to_idx:
        return jsonify({"error": f"Không tìm thấy game với app_id={app_id}."}), 404

    idx = rec.app_id_to_idx[app_id]
    game = rec._format_item(
        idx=idx,
        sim_score=1.0,
        final_score=float(rec.popularity_scores[idx]),
        selected_genres_lower=set(),
        mode_used=rec.default_mode,
    )
    similar = rec.recommend_similar_games(app_id=app_id, top_k=6, mode="auto")
    return jsonify({"game": game, "similar_games": similar["recommendations"]})


@user_bp.get("/api/games/<int:app_id>/similar")
def get_similar_games(app_id: int) -> Any:
    top_k = request.args.get("top_k", default=8, type=int)
    top_k = max(1, min(20, top_k))
    mode = request.args.get("mode", default="auto", type=str)
    mm = current_app.extensions["model_manager"]
    rec = mm.get_recommender()
    if app_id not in rec.app_id_to_idx:
        return jsonify({"error": f"Không tìm thấy game với app_id={app_id}."}), 404
    return jsonify(rec.recommend_similar_games(app_id=app_id, top_k=top_k, mode=mode))
