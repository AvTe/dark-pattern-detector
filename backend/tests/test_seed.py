import json
from pathlib import Path

from app.config import get_settings
from app.models import DatasetEntry
from app.scoring import LABELS
from app.seed import seed_dataset

SEED = Path(__file__).resolve().parents[1] / "app" / "seed" / "seed_dataset.json"
GAP_MARKERS = ["rather pay full price", "surcharge", "almost gone", "too late"]


def test_seed_file_shape():
    items = json.loads(SEED.read_text(encoding="utf-8"))
    assert 80 <= len(items) <= 120
    labels = [i["label"] for i in items]
    assert set(labels) == set(LABELS)
    assert 25 <= labels.count("none") <= 35
    for i in items:
        assert 3 <= len(i["text"]) <= 500
        low = i["text"].lower()
        assert not any(m in low for m in GAP_MARKERS), i["text"]


def test_seed_dataset_loads_once(db):
    added = seed_dataset(db, get_settings().seed_dataset_path)
    assert added == db.query(DatasetEntry).count() > 80
    assert seed_dataset(db, get_settings().seed_dataset_path) == 0  # idempotent
