"""Application settings, read from environment variables (and backend/.env when present)."""

from __future__ import annotations

import os
from dataclasses import dataclass
from pathlib import Path

from dotenv import load_dotenv

BACKEND_DIR = Path(__file__).resolve().parent.parent
REPO_ROOT = BACKEND_DIR.parent

# Values already present in the environment win over backend/.env.
load_dotenv(BACKEND_DIR / ".env", override=False)

# Groq retired its Llama 3.x chat models for this account; gpt-oss is the current general chat model.
DEFAULT_GROQ_MODEL = "openai/gpt-oss-120b"


def _normalize_db_url(url: str) -> str:
    """Accept plain postgres URLs and point them at the psycopg (v3) driver."""
    if url.startswith("postgres://"):
        url = "postgresql://" + url[len("postgres://"):]
    if url.startswith("postgresql://"):
        url = "postgresql+psycopg://" + url[len("postgresql://"):]
    return url


@dataclass(frozen=True)
class Settings:
    database_url: str
    admin_api_key: str
    groq_api_key: str
    groq_model: str
    static_root: Path

    @property
    def seed_ruleset_path(self) -> Path:
        return self.static_root / "extension" / "rules" / "default.json"

    @property
    def seed_dataset_path(self) -> Path:
        return Path(__file__).resolve().parent / "seed" / "seed_dataset.json"

    @property
    def admin_dir(self) -> Path:
        return self.static_root / "backend" / "admin"

    @property
    def demo_dir(self) -> Path:
        return self.static_root / "demo-site"

    @property
    def design_system_dir(self) -> Path:
        return self.static_root / "design-system"


def load_settings() -> Settings:
    database_url = os.environ.get("DATABASE_URL", "").strip()
    if not database_url:
        raise RuntimeError(
            "DATABASE_URL is not set. Example: "
            "postgresql+psycopg://darkpattern:darkpattern@localhost:5432/darkpattern"
        )
    return Settings(
        database_url=_normalize_db_url(database_url),
        admin_api_key=os.environ.get("ADMIN_API_KEY", "").strip(),
        groq_api_key=os.environ.get("GROQ_API_KEY", "").strip(),
        groq_model=os.environ.get("GROQ_MODEL", "").strip() or DEFAULT_GROQ_MODEL,
        static_root=Path(os.environ.get("STATIC_ROOT", "").strip() or REPO_ROOT).resolve(),
    )


_settings: Settings | None = None


def get_settings() -> Settings:
    global _settings
    if _settings is None:
        _settings = load_settings()
    return _settings
