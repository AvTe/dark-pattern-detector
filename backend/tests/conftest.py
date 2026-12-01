"""Test setup: points the app at a dedicated PostgreSQL test database.

Uses TEST_DATABASE_URL, falling back to the docker-compose Postgres on localhost
(database `darkpattern_test`, created automatically when missing).
"""

from __future__ import annotations

import os
import sys
from pathlib import Path

import pytest

BACKEND_DIR = Path(__file__).resolve().parent.parent
FIXTURES = Path(__file__).resolve().parent / "fixtures"
sys.path.insert(0, str(BACKEND_DIR))

TEST_DATABASE_URL = os.environ.get(
    "TEST_DATABASE_URL",
    "postgresql+psycopg://darkpattern:darkpattern@localhost:5432/darkpattern_test",
)
ADMIN_KEY = "test-admin-key"

# Must be set before the app (and its settings) are imported.
os.environ["DATABASE_URL"] = TEST_DATABASE_URL
os.environ["STATIC_ROOT"] = str(FIXTURES / "static_root")
os.environ["ADMIN_API_KEY"] = ADMIN_KEY
os.environ["GROQ_API_KEY"] = ""


def _ensure_database(url: str) -> None:
    from sqlalchemy.engine import make_url

    u = make_url(url)
    if not u.drivername.startswith("postgresql"):
        return
    import psycopg

    with psycopg.connect(
        host=u.host or "localhost",
        port=u.port or 5432,
        user=u.username,
        password=u.password,
        dbname="postgres",
        autocommit=True,
    ) as conn:
        exists = conn.execute("SELECT 1 FROM pg_database WHERE datname = %s", (u.database,)).fetchone()
        if not exists:
            conn.execute(f'CREATE DATABASE "{u.database}"')


_ensure_database(TEST_DATABASE_URL)

from fastapi.testclient import TestClient  # noqa: E402

from app.config import get_settings  # noqa: E402
from app.db import Base, get_engine, session_factory  # noqa: E402
from app.main import app  # noqa: E402
from app.models import DatasetEntry, Detection, Evaluation, Feedback, Ruleset, Scan  # noqa: E402
from app.seed import seed_ruleset  # noqa: E402


def _wipe() -> None:
    with session_factory()() as db:
        for model in (Feedback, Detection, Scan, DatasetEntry, Evaluation, Ruleset):
            db.query(model).delete()
        db.commit()


@pytest.fixture(scope="session")
def client():
    Base.metadata.drop_all(get_engine())
    with TestClient(app) as c:
        yield c


@pytest.fixture(autouse=True)
def clean_db(client):
    """Each test starts with only the fixture ruleset v1 (active) and an empty dataset."""
    _wipe()
    with session_factory()() as db:
        seed_ruleset(db, get_settings().seed_ruleset_path)
    yield


@pytest.fixture
def db():
    with session_factory()() as session:
        yield session


@pytest.fixture
def admin():
    return {"X-Admin-Key": ADMIN_KEY}


def add_dataset(db, *items, source="seed"):
    for text, label in items:
        db.add(DatasetEntry(text=text, label=label, source=source))
    db.commit()
