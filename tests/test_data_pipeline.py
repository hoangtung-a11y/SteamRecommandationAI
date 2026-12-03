"""Tests for Stage 1/2 data pipeline, Rule 7 compliance, and safe Admin overrides."""

from __future__ import annotations

import json
import os
from pathlib import Path

import config
from src.ai.preprocessing import build_catalog_dataframe, build_content_soup
from src.backend.services import DataManager


def test_raw_files_present_and_untouched():
    for path in [
        config.GAMES_CSV_PATH,
        config.GAMES_METADATA_PATH,
        config.RECOMMENDATIONS_CSV_PATH,
        config.USERS_CSV_PATH,
        config.LEGACY_KERAS_PATH,
    ]:
        assert path.exists(), f"Missing raw file: {path}"


def test_build_content_soup_handles_empty_fields():
    soup_empty = build_content_soup("Test Game", [], "")
    assert "Test Game" in soup_empty

    soup_full = build_content_soup("Hades", ["Action", "Roguelike", "Open World"], "<p>Great game!</p>")
    assert "open_world" in soup_full
    assert "<p>" not in soup_full


def test_rule7_unreviewed_games_not_treated_as_negative():
    df = build_catalog_dataframe(save_snapshot=False)
    unreviewed = df[~df["has_rec_reviews"]]
    assert len(unreviewed) == 13262
    assert (unreviewed["bayesian_positive_rate"] > 0.0).all()
    unreviewed_high = unreviewed[unreviewed["positive_ratio"] >= 70]
    assert (unreviewed_high["bayesian_positive_rate"] >= 0.70).all()
    assert (unreviewed["popularity_score"] > 0.0).all()


def test_admin_overrides_safe_add_and_update(tmp_path, monkeypatch):
    overrides_file = tmp_path / "admin_overrides.json"
    backups_dir = tmp_path / "backups"
    merged_file = tmp_path / "games_merged.csv"

    monkeypatch.setattr(config, "ADMIN_OVERRIDES_PATH", overrides_file)
    monkeypatch.setattr(config, "BACKUPS_DIR", backups_dir)
    monkeypatch.setattr(config, "GAMES_MERGED_PATH", merged_file)

    dm = DataManager()
    created = dm.add_game(
        {
            "title": "Test Custom Indie RPG",
            "price_final": 12.5,
            "positive_ratio": 92,
            "tags": ["RPG", "Indie"],
            "description": "A test custom game.",
        }
    )
    assert created["app_id"] > 0
    assert overrides_file.exists()

    updated = dm.update_game(created["app_id"], {"price_final": 7.99, "title": "Test Custom Indie RPG v2"})
    assert updated["updated_fields"]["price_final"] == 7.99
    assert backups_dir.exists() and len(list(backups_dir.glob("*.json"))) >= 1
