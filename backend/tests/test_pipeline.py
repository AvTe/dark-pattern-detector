import json
import re
from pathlib import Path

from app.pipeline import Example, build_rules, compute_metrics, mine_pattern
from app.scoring import score
from tests.conftest import add_dataset
from tests.test_feedback import fb

FIXTURE_RS = json.loads(
    (Path(__file__).parent / "fixtures" / "static_root" / "extension" / "rules" / "default.json").read_text(
        encoding="utf-8"
    )
)


def rule(doc, rid):
    return next(r for r in doc["rules"] if r["id"] == rid)


# ------------------------------------------------------------------ pure functions


def test_evaluation_math():
    examples = [
        Example("Only 2 left", "scarcity", "seed", None),  # TP scarcity
        Example("Selling fast", "scarcity", "seed", None),  # TP scarcity
        Example("Only 9 left and hurry", "fake_urgency", "seed", None),  # TP urgency, FP scarcity
        Example("Service fee $2", "none", "seed", None),  # FP hidden_costs
        Example("Plain words", "forced_action", "seed", None),  # FN forced_action
    ]
    m = compute_metrics(FIXTURE_RS, examples)
    s = m["metrics"]["scarcity"]
    assert (s["tp"], s["fp"], s["fn"]) == (2, 1, 0)
    assert s["precision"] == round(2 / 3, 4) and s["recall"] == 1.0 and s["f1"] == 0.8
    u = m["metrics"]["fake_urgency"]
    assert (u["tp"], u["fp"], u["fn"], u["f1"]) == (1, 0, 0, 1.0)
    h = m["metrics"]["hidden_costs"]
    assert (h["tp"], h["fp"], h["fn"], h["precision"], h["recall"], h["f1"]) == (0, 1, 0, 0, 0, 0)
    f = m["metrics"]["forced_action"]
    assert (f["fn"], f["precision"], f["recall"]) == (1, 0, 0)
    assert m["dataset_size"] == 5
    assert m["precision"] == round((2 / 3 + 1 + 0 + 0 + 0) / 5, 4)
    assert m["recall"] == round((1 + 1) / 5, 4)
    assert m["f1"] == round((0.8 + 1) / 5, 4)


def test_empty_dataset_metrics_are_zero():
    m = compute_metrics(FIXTURE_RS, [])
    assert m["precision"] == m["recall"] == m["f1"] == 0 and m["dataset_size"] == 0


def test_weight_update_and_disable():
    examples = [
        Example("Only 2 left", "scarcity", "seed", None),
        Example("Only 3 left", "scarcity", "seed", None),
        Example("Only 4 left", "scarcity", "seed", None),
        Example("Order within 2 hours for same-day dispatch", "none", "seed", None),
        Example("Order within 3 hours for next-day delivery", "none", "seed", None),
        Example("Selling fast and only 1 left", "none", "seed", None),
    ]
    doc, changelog = build_rules(FIXTURE_RS, examples)
    # only_n_left: TP=3 FP=1 -> precision 4/6 -> 0.5*0.8 + 0.5*0.667 = 0.73
    assert rule(doc, "scarcity.only_n_left")["weight"] == 0.73
    assert rule(doc, "scarcity.only_n_left")["enabled"] is True
    # order_within: TP=0 FP=2 -> precision 0.25 -> 0.4, disabled
    ow = rule(doc, "fake_urgency.order_within")
    assert ow["weight"] == 0.4 and ow["enabled"] is False
    # selling_fast: TP=0 FP=1 -> 1/3 -> 0.52, still enabled (FP < 2)
    assert rule(doc, "scarcity.selling_fast")["weight"] == 0.52
    assert rule(doc, "scarcity.selling_fast")["enabled"] is True
    # rules without dataset evidence untouched
    assert rule(doc, "fake_urgency.hurry") == rule(FIXTURE_RS, "fake_urgency.hurry")
    assert any("Disabled rule fake_urgency.order_within" in line for line in changelog)
    assert any("Lowered the weight of rule scarcity.only_n_left" in line for line in changelog)
    # source doc not mutated
    assert rule(FIXTURE_RS, "fake_urgency.order_within")["enabled"] is True


def test_weight_clamped():
    rs = {"threshold": 0.5, "rules": [
        {"id": "a", "category": "scarcity", "pattern": "x", "weight": 0.99, "enabled": True},
        {"id": "b", "category": "scarcity", "pattern": "y", "weight": 0.1, "enabled": True},
    ]}
    ex = [Example("x", "scarcity", "seed", None)] * 50 + [Example("y", "none", "seed", None)] * 50
    doc, _ = build_rules(rs, ex)
    assert rule(doc, "a")["weight"] == 0.95
    assert rule(doc, "b")["weight"] == 0.3


def test_mine_pattern():
    p = mine_pattern("  Nah, I'd rather pay   FULL price (really) 99.99 today  ")
    assert p == r"nah,\s+i['’]d\s+rather\s+pay\s+full\s+price\s+\(really\)\s+\d+\.\d+\s+today"
    rx = re.compile(p, re.I)
    assert rx.search("Nah, I’d rather pay full price (really) 12.50 today")
    long = "word " * 40
    assert len(mine_pattern(long).replace(r"\s+", " ")) <= 80
    assert not mine_pattern(long).endswith(r"\s+")


# ------------------------------------------------------------------ API flow


def test_build_mines_rule_from_missed_feedback_then_activate(client, admin, db):
    gap = "Payment processing surcharge"
    assert score(gap, client.get("/api/rulesets/active").json()) == {}
    add_dataset(db, ("Only 2 left", "scarcity"), ("Free returns within 30 days", "none"))

    f = fb(client, type="missed", category=None, suggested_category="hidden_costs", text=gap).json()
    assert client.patch(f"/api/admin/feedback/{f['id']}", json={"status": "approved"}, headers=admin).status_code == 200
    fp = fb(client, type="incorrect", category="fake_urgency",
            text="Order within 2 hours for same-day dispatch").json()
    assert client.patch(f"/api/admin/feedback/{fp['id']}", json={"status": "approved"}, headers=admin).status_code == 200

    r = client.post("/api/admin/rulesets/build", headers=admin)
    assert r.status_code == 200, r.text
    out = r.json()
    assert out["version"] == 2 and out["parent_version"] == 1 and out["status"] == "draft"
    assert any("Added rule hidden_costs.learned_" in c for c in out["changelog"])
    assert any("fake_urgency.order_within" in c for c in out["changelog"])
    assert out["evaluation"]["ruleset_version"] == 2
    assert out["active_evaluation"]["ruleset_version"] == 1
    assert out["evaluation"]["dataset_size"] == 4
    assert out["evaluation"]["f1"] > out["active_evaluation"]["f1"]
    assert out["evaluation"]["metrics"]["hidden_costs"]["tp"] == 1
    assert out["active_evaluation"]["metrics"]["hidden_costs"]["fn"] == 1

    draft = client.get("/api/admin/rulesets/2", headers=admin).json()
    mined = [x for x in draft["rules"] if x["source"] == f"feedback:{f['id']}"]
    assert len(mined) == 1 and mined[0]["weight"] == 0.75 and mined[0]["category"] == "hidden_costs"
    assert "hidden_costs" in score(gap, draft)
    assert "fake_urgency" not in score("Order within 2 hours for same-day dispatch", draft)

    # still v1 until activated
    assert client.get("/api/rulesets/active").json()["version"] == 1
    listing = client.get("/api/admin/rulesets", headers=admin).json()
    assert [(x["version"], x["status"]) for x in listing] == [(2, "draft"), (1, "active")]
    assert listing[0]["latest_evaluation"]["f1"] == out["evaluation"]["f1"]

    r = client.post("/api/admin/rulesets/2/activate", headers=admin)
    assert r.status_code == 200 and r.json()["status"] == "active"
    active = client.get("/api/rulesets/active").json()
    assert active["version"] == 2 and "hidden_costs" in score(gap, active)
    listing = client.get("/api/admin/rulesets", headers=admin).json()
    assert [(x["version"], x["status"]) for x in listing] == [(2, "active"), (1, "archived")]

    # evaluate endpoint + evaluations list
    e = client.post("/api/admin/rulesets/1/evaluate", headers=admin).json()
    assert e["ruleset_version"] == 1 and e["dataset_size"] == 4
    evals = client.get("/api/admin/evaluations", headers=admin).json()
    assert len(evals) == 3 and evals[-1]["id"] == e["id"]
    assert client.post("/api/admin/rulesets/99/evaluate", headers=admin).status_code == 404
    assert client.post("/api/admin/rulesets/abc/activate", headers=admin).status_code == 422

    # building again from v2 creates v3 based on the new active version
    out3 = client.post("/api/admin/rulesets/build", headers=admin).json()
    assert out3["version"] == 3 and out3["parent_version"] == 2


def test_build_without_active_409(client, admin, db):
    from app.models import Ruleset

    db.query(Ruleset).update({Ruleset.status: "archived"})
    db.commit()
    r = client.post("/api/admin/rulesets/build", headers=admin)
    assert r.status_code == 409
    assert client.get("/api/rulesets/active").status_code == 404
