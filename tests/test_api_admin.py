"""Tests for Admin Flask routes and APIs (with isolated overrides in tmp_path)."""

from __future__ import annotations

import config
from app import app


def test_admin_page_and_readonly_endpoints():
    client = app.test_client()
    assert client.get("/admin").status_code == 200

    dash = client.get("/api/admin/dashboard")
    assert dash.status_code == 200
    assert dash.get_json()["total_games"] >= 50872

    data_res = client.get("/api/admin/data?page=1&per_page=5")
    assert data_res.status_code == 200
    assert len(data_res.get_json()["items"]) == 5

    val_res = client.get("/api/admin/data/validate")
    assert val_res.status_code == 200
    assert val_res.get_json()["raw_files_intact"] is True

    summary = client.get("/api/admin/data/summary")
    assert summary.status_code == 200
    assert "users_count" in summary.get_json()["users"]

    models_res = client.get("/api/admin/models")
    assert models_res.status_code == 200
    assert len(models_res.get_json()["versions"]) >= 1

    eval_res = client.get("/api/admin/evaluation")
    assert eval_res.status_code == 200
    assert "test_results" in eval_res.get_json()


def test_admin_testing_endpoint():
    client = app.test_client()
    res = client.post("/api/admin/test", json={"query": "co-op horror", "top_k": 5})
    assert res.status_code == 200
    assert len(res.get_json()["recommendations"]) == 5


def test_admin_add_and_update_isolated(tmp_path, monkeypatch):
    monkeypatch.setattr(config, "ADMIN_OVERRIDES_PATH", tmp_path / "admin_overrides.json")
    monkeypatch.setattr(config, "BACKUPS_DIR", tmp_path / "backups")
    monkeypatch.setattr(config, "GAMES_MERGED_PATH", tmp_path / "games_merged.csv")

    client = app.test_client()
    r_add = client.post(
        "/api/admin/data/games",
        json={"title": "API Test Game", "price_final": 5.0, "positive_ratio": 90, "tags": ["Indie"]},
    )
    assert r_add.status_code == 201
    new_id = r_add.get_json()["game"]["app_id"]

    r_put = client.put(f"/api/admin/data/games/{new_id}", json={"price_final": 3.5})
    assert r_put.status_code == 200
