"""Tests for User-facing Flask routes and APIs."""

from __future__ import annotations

from app import app


def test_user_home_and_health():
    client = app.test_client()
    r_home = client.get("/")
    assert r_home.status_code == 200
    assert b"SteamPulse AI" in r_home.data

    r_health = client.get("/api/health")
    assert r_health.status_code == 200
    data = r_health.get_json()
    assert data["status"] == "ok"
    assert data["model"]["loaded"] is True
    assert data["model"]["games_count"] >= 50872


def test_genres_and_chat_endpoints():
    client = app.test_client()
    r_genres = client.get("/api/genres?limit=10")
    assert r_genres.status_code == 200
    assert len(r_genres.get_json()["genres"]) == 10

    r_bad = client.post("/api/chat", json={"message": ""})
    assert r_bad.status_code == 400

    r_chat = client.post("/api/chat", json={"message": "nhập vai thế giới mở", "top_k": 4})
    assert r_chat.status_code == 200
    body = r_chat.get_json()
    assert len(body["recommendations"]) == 4
    first_id = body["recommendations"][0]["app_id"]

    r_detail = client.get(f"/api/games/{first_id}")
    assert r_detail.status_code == 200
    assert r_detail.get_json()["game"]["app_id"] == first_id

    r_404 = client.get("/api/games/999999999")
    assert r_404.status_code == 404
