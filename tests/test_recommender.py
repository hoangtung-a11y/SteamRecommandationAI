"""Tests for AI recommender, bilingual query parser, Joblib round-trip, and metric math."""

from __future__ import annotations

import json
import math
from pathlib import Path

import config
from src.ai.evaluator import ndcg_at_k, precision_at_k, recall_at_k
from src.ai.query_parser import parse_user_query
from src.ai.recommender import SteamRecommender


def _load_active_recommender() -> SteamRecommender:
    with open(config.ACTIVE_VERSION_PATH, "r", encoding="utf-8") as f:
        vid = json.load(f)["active_version"]
    return SteamRecommender.load(config.VERSIONS_DIR / vid / "model_bundle.joblib")


def test_query_parser_bilingual_and_constraints():
    parsed = parse_user_query("game nhập vai thế giới mở dưới $15 trên steam deck", ["RPG"])
    assert "RPG Role-Playing" in parsed["expanded_terms"]
    assert "Open World" in parsed["expanded_terms"]
    assert parsed["max_price"] == 15.0
    assert "steam_deck" in parsed["platforms"]
    assert "RPG" in parsed["selected_genres"]

    parsed_free = parse_user_query("game bắn súng miễn phí")
    assert parsed_free["max_price"] == 0.0


def test_recommender_modes_and_constraints():
    rec = _load_active_recommender()

    for mode in ["content", "popularity", "hybrid"]:
        res = rec.recommend_by_query("action rpg", genres=["RPG"], top_k=5, mode=mode, max_price=20.0)
        assert res["mode_used"] == mode
        assert len(res["recommendations"]) == 5
        for item in res["recommendations"]:
            assert item["price_final"] <= 20.0
            assert item["explanation"]
            assert item["steam_image_url"].startswith("https://")


def test_joblib_save_and_reload(tmp_path):
    rec = _load_active_recommender()
    out_path = tmp_path / "test_bundle.joblib"
    rec.save(out_path)
    reloaded = SteamRecommender.load(out_path)
    res = reloaded.recommend_by_query("horror survival", top_k=3)
    assert len(res["recommendations"]) == 3


def test_evaluation_metric_math():
    recs = [10, 20, 30, 40, 50]
    relevant = {20, 40, 99}
    assert math.isclose(precision_at_k(recs, relevant, 5), 2 / 5)
    assert math.isclose(recall_at_k(recs, relevant, 5), 2 / 3)
    expected_dcg = (1.0 / math.log2(3)) + (1.0 / math.log2(5))
    expected_idcg = (1.0 / math.log2(2)) + (1.0 / math.log2(3)) + (1.0 / math.log2(4))
    assert math.isclose(ndcg_at_k(recs, relevant, 5), expected_dcg / expected_idcg, rel_tol=1e-6)


def test_similar_games_and_hybrid_relevance_gating():
    rec = _load_active_recommender()

    # The Witcher 3 (292030): all top-5 similar games must have similarity_score > 0
    sim_res = rec.recommend_similar_games(292030, top_k=5, mode="auto")
    assert len(sim_res["recommendations"]) == 5
    for item in sim_res["recommendations"]:
        assert item["similarity_score"] > 0.0

    # Hybrid query must not let sim=0.0 mega-hits outrank genuine matches
    q_res = rec.recommend_by_query("co-op survival horror", top_k=5, mode="hybrid")
    assert len(q_res["recommendations"]) == 5
    for item in q_res["recommendations"]:
        assert item["similarity_score"] > 0.0

    # Platform alias & deterministic tie-breaking
    r1 = rec.recommend_by_query("action rpg", platforms=["windows", "steam deck"], top_k=5)
    r2 = rec.recommend_by_query("action rpg", platforms=["windows", "steam deck"], top_k=5)
    assert [x["app_id"] for x in r1["recommendations"]] == [x["app_id"] for x in r2["recommendations"]]
