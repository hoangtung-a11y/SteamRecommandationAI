"""Central configuration for Steam Game Recommendation Chatbot."""

from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent

# Raw data files (STRICTLY READ-ONLY — never modify, overwrite, or delete)
GAMES_CSV_PATH = BASE_DIR / "games.csv"
GAMES_METADATA_PATH = BASE_DIR / "games_metadata.json"
RECOMMENDATIONS_CSV_PATH = BASE_DIR / "recommendations.csv"
USERS_CSV_PATH = BASE_DIR / "users.csv"
LEGACY_KERAS_PATH = BASE_DIR / "bo_nao_ai_steam.keras"

# Processed data & safe overrides
DATA_DIR = BASE_DIR / "data"
DATA_PROCESSED_DIR = DATA_DIR / "processed"
REC_STATS_PATH = DATA_PROCESSED_DIR / "rec_stats.csv"
EVAL_DATASET_PATH = DATA_PROCESSED_DIR / "eval_dataset.json"
EDA_SUMMARY_PATH = DATA_PROCESSED_DIR / "eda_summary.json"
GAMES_MERGED_PATH = DATA_PROCESSED_DIR / "games_merged.csv"

ADMIN_OVERRIDES_PATH = DATA_DIR / "admin_overrides.json"
BACKUPS_DIR = DATA_DIR / "backups"

# Versioned AI model artifacts
MODELS_DIR = BASE_DIR / "models"
VERSIONS_DIR = MODELS_DIR / "versions"
ACTIVE_VERSION_PATH = MODELS_DIR / "active_version.json"

# TF-IDF & Recommender defaults
TFIDF_MAX_FEATURES = 25000
TFIDF_NGRAM_RANGE = (1, 2)
TFIDF_MIN_DF = 2
TFIDF_MAX_DF = 0.85

# Bayesian popularity smoothing
BAYESIAN_PRIOR_STRENGTH = 50
FALLBACK_POSITIVE_RATE = 0.85

# Evaluation parameters
EVAL_SEED = 42
EVAL_K_VALUES = [5, 10, 20]
EVAL_ALPHA_GRID = [0.0, 0.2, 0.4, 0.5, 0.6, 0.7, 0.8, 0.85, 0.9, 0.95, 1.0]
