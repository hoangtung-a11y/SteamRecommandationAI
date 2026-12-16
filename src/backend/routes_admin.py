"""Admin Console Flask Blueprint: Dashboard, Data Management, Training, Testing, Evaluation."""

from __future__ import annotations

import time
from typing import Any

from flask import Blueprint, current_app, jsonify, render_template, request

from src.backend.testing_suite import (
    get_blackbox_report,
    get_whitebox_report,
    run_blackbox_tests,
    run_whitebox_tests,
)

admin_bp = Blueprint("admin_bp", __name__)


@admin_bp.get("/admin")
def admin_page() -> str:
    return render_template("admin.html")


@admin_bp.get("/api/admin/dashboard")
def admin_dashboard() -> Any:
    mm = current_app.extensions["model_manager"]
    dm = current_app.extensions["data_manager"]
    eda = dm.get_eda_summary()
    status = mm.get_status()
    rec = mm.get_recommender() if status["loaded"] else None

    games_meta = eda.get("games_and_metadata", {})
    users_meta = eda.get("users", {})
    rec_meta = eda.get("recommendations", {})

    return jsonify(
        {
            "total_games": status["games_count"] or games_meta.get("games_count", 0),
            "total_users": users_meta.get("users_count", 0),
            "total_reviews": rec_meta.get("total_rows", 0),
            "unreviewed_in_rec_count": rec_meta.get("games_without_recommendations", 0),
            "active_model": status,
            "top_genres": rec.get_popular_genres(limit=12) if rec else games_meta.get("top_30_tags", [])[:12],
            "rating_distribution": games_meta.get("rating_distribution", {}),
        }
    )


@admin_bp.get("/api/admin/data")
def admin_data_list() -> Any:
    dm = current_app.extensions["data_manager"]
    page = request.args.get("page", default=1, type=int)
    per_page = request.args.get("per_page", default=20, type=int)
    search = request.args.get("search", default="", type=str)
    genre = request.args.get("genre", default="", type=str)
    source = request.args.get("source", default="", type=str)
    return jsonify(dm.get_paginated_games(page=page, per_page=per_page, search=search, genre=genre, source=source))


@admin_bp.get("/api/admin/data/validate")
def admin_data_validate() -> Any:
    dm = current_app.extensions["data_manager"]
    return jsonify(dm.validate_data_quality())


@admin_bp.get("/api/admin/data/summary")
def admin_data_summary() -> Any:
    dm = current_app.extensions["data_manager"]
    eda = dm.get_eda_summary()
    games = {k: v for k, v in eda.get("games_and_metadata", {}).items() if k != "top_30_tags"}
    return jsonify(
        {
            "users": eda.get("users", {}),
            "reviews": eda.get("recommendations", {}),
            "games": games,
            "source": "data/processed/eda_summary.json",
        }
    )


@admin_bp.post("/api/admin/data/games")
def admin_add_game() -> Any:
    dm = current_app.extensions["data_manager"]
    payload = request.get_json(silent=True) or {}
    try:
        created = dm.add_game(payload)
        return jsonify({"message": "Đã thêm game vào danh mục an toàn (admin_overrides.json).", "game": created}), 201
    except (ValueError, TypeError) as exc:
        return jsonify({"error": str(exc)}), 400


@admin_bp.put("/api/admin/data/games/<int:app_id>")
def admin_update_game(app_id: int) -> Any:
    dm = current_app.extensions["data_manager"]
    payload = request.get_json(silent=True) or {}
    try:
        updated = dm.update_game(app_id, payload)
        return jsonify({"message": "Đã cập nhật game (có sao lưu tự động).", **updated})
    except KeyError as exc:
        return jsonify({"error": str(exc)}), 404
    except (ValueError, TypeError) as exc:
        return jsonify({"error": str(exc)}), 400


@admin_bp.post("/api/admin/preprocess")
def admin_preprocess() -> Any:
    dm = current_app.extensions["data_manager"]
    res = dm.rebuild_preprocessed_catalog()
    return jsonify({"message": "Tiền xử lý dữ liệu hoàn tất.", **res})


@admin_bp.post("/api/admin/train")
def admin_train() -> Any:
    """API huấn luyện lại mô hình AI từ giao diện Admin với các siêu tham số tùy chỉnh."""
    mm = current_app.extensions["model_manager"]
    payload = request.get_json(silent=True) or {}
    try:
        max_features = int(payload.get("max_features", 25000))
        min_df = int(payload.get("min_df", 2))
        ngram_max = int(payload.get("ngram_max", 2))
        run_eval = bool(payload.get("run_eval", True))
        note = str(payload.get("note") or "Admin UI retrain").strip()
    except (TypeError, ValueError):
        return jsonify({"error": "Tham số huấn luyện không hợp lệ."}), 400

    # Ràng buộc ngưỡng an toàn cho siêu tham số TF-IDF trước khi train
    max_features = max(1000, min(60000, max_features))
    min_df = max(1, min(20, min_df))
    ngram_max = 1 if ngram_max <= 1 else 2

    res = mm.retrain(
        max_features=max_features,
        min_df=min_df,
        ngram_max=ngram_max,
        run_eval=run_eval,
        note=note,
    )
    return jsonify({"message": f"Huấn luyện thành công phiên bản {res['version_id']}.", **res})


@admin_bp.get("/api/admin/models")
def admin_models() -> Any:
    mm = current_app.extensions["model_manager"]
    return jsonify({"versions": mm.list_versions(), "active": mm.get_status()})


@admin_bp.post("/api/admin/models/<version_id>/activate")
def admin_activate_model(version_id: str) -> Any:
    mm = current_app.extensions["model_manager"]
    try:
        status = mm.activate_version(version_id)
        return jsonify({"message": f"Đã kích hoạt phiên bản {version_id}.", "active": status})
    except FileNotFoundError as exc:
        return jsonify({"error": str(exc)}), 404


@admin_bp.post("/api/admin/test")
def admin_test_query() -> Any:
    t0 = time.perf_counter()
    payload = request.get_json(silent=True) or {}
    query = str(payload.get("query") or "").strip()
    genres = payload.get("genres") or []
    if isinstance(genres, str):
        genres = [g.strip() for g in genres.split(",") if g.strip()]
    if not query and not genres:
        return jsonify({"error": "Vui lòng nhập truy vấn hoặc thể loại thử nghiệm."}), 400

    top_k = max(1, min(30, int(payload.get("top_k") or 10)))
    mode = str(payload.get("mode") or "auto").strip().lower()
    max_price = payload.get("max_price")
    max_price = float(max_price) if max_price not in (None, "") else None
    platforms = payload.get("platforms") or []
    if isinstance(platforms, str):
        platforms = [p.strip().lower() for p in platforms.split(",") if p.strip()]
    elif isinstance(platforms, list):
        platforms = [str(p).strip().lower() for p in platforms if str(p).strip()]
    else:
        platforms = []

    mm = current_app.extensions["model_manager"]
    rec = mm.get_recommender()
    res = rec.recommend_by_query(
        query=query,
        genres=genres,
        top_k=top_k,
        mode=mode,
        max_price=max_price,
        platforms=platforms,
    )
    return jsonify(
        {
            "latency_ms": round((time.perf_counter() - t0) * 1000.0, 2),
            "model_version": rec.model_version,
            **res,
        }
    )


@admin_bp.get("/api/admin/testing/whitebox")
def admin_testing_whitebox_get() -> Any:
    return jsonify(get_whitebox_report())


@admin_bp.post("/api/admin/testing/whitebox/run")
def admin_testing_whitebox_run() -> Any:
    payload = request.get_json(silent=True) or {}
    suite = str(payload.get("suite") or "all").strip()
    try:
        return jsonify(run_whitebox_tests(suite=suite))
    except ValueError as exc:
        return jsonify({"error": str(exc)}), 400
    except RuntimeError as exc:
        return jsonify({"error": str(exc)}), 500


@admin_bp.get("/api/admin/testing/blackbox")
def admin_testing_blackbox_get() -> Any:
    return jsonify(get_blackbox_report())


@admin_bp.post("/api/admin/testing/blackbox/run")
def admin_testing_blackbox_run() -> Any:
    app_obj = current_app._get_current_object()
    return jsonify(run_blackbox_tests(app_obj))


@admin_bp.get("/api/admin/evaluation")
def admin_evaluation_get() -> Any:
    mm = current_app.extensions["model_manager"]
    report = mm.get_evaluation()
    if report is None:
        return jsonify({"error": "Chưa có báo cáo đánh giá cho phiên bản hiện tại."}), 404
    return jsonify(report)


@admin_bp.post("/api/admin/evaluation/run")
def admin_evaluation_run() -> Any:
    mm = current_app.extensions["model_manager"]
    report = mm.run_evaluation_for_active()
    return jsonify(report)
