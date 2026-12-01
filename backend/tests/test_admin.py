from datetime import timedelta

import pytest

from app.models import DatasetEntry, Feedback
from tests.test_feedback import fb, make_scan


@pytest.mark.parametrize(
    "method,path",
    [
        ("get", "/api/admin/stats"),
        ("get", "/api/scans"),
        ("get", "/api/feedback"),
        ("patch", "/api/admin/feedback/x"),
        ("get", "/api/admin/dataset"),
        ("get", "/api/admin/rulesets"),
        ("get", "/api/admin/rulesets/1"),
        ("post", "/api/admin/rulesets/build"),
        ("post", "/api/admin/rulesets/1/evaluate"),
        ("post", "/api/admin/rulesets/1/activate"),
        ("get", "/api/admin/evaluations"),
    ],
)
def test_admin_requires_key(client, method, path):
    for headers in ({}, {"X-Admin-Key": "wrong"}):
        r = getattr(client, method)(path, headers=headers)
        assert r.status_code == 401, (path, r.status_code)
        assert isinstance(r.json()["detail"], str)


def test_public_endpoints(client):
    assert client.get("/api/health").json() == {"status": "ok", "db": "ok"}
    rs = client.get("/api/rulesets/active").json()
    assert rs["version"] == 1 and rs["threshold"] == 0.5 and len(rs["rules"]) == 8


def test_cors_extension_origin(client):
    r = client.options(
        "/api/feedback",
        headers={"Origin": "chrome-extension://abcdef", "Access-Control-Request-Method": "POST"},
    )
    assert r.headers.get("access-control-allow-origin") == "chrome-extension://abcdef"
    r = client.get("/api/health", headers={"Origin": "https://evil.example"})
    assert "access-control-allow-origin" not in r.headers


@pytest.mark.parametrize(
    "ftype,extra,expected_label",
    [
        ("correct", {"category": "scarcity"}, "scarcity"),
        ("incorrect", {"category": "fake_urgency"}, "none"),
        ("wrong_category", {"category": "scarcity", "suggested_category": "fake_urgency"}, "fake_urgency"),
        ("missed", {"category": None, "suggested_category": "hidden_costs"}, "hidden_costs"),
    ],
)
def test_approve_creates_dataset_entry_with_default_label(client, admin, db, ftype, extra, expected_label):
    f = fb(client, type=ftype, text="Some   example text", **extra).json()
    r = client.patch(f"/api/admin/feedback/{f['id']}", json={"status": "approved", "admin_note": "ok"}, headers=admin)
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["status"] == "approved" and body["admin_label"] == expected_label and body["reviewed_at"]
    assert body["dataset_entry"]["label"] == expected_label
    entries = db.query(DatasetEntry).all()
    assert [(e.text, e.label, e.source, e.feedback_id) for e in entries] == [
        ("Some example text", expected_label, "feedback", f["id"])
    ]
    # re-reviewing an approved item -> 409
    r = client.patch(f"/api/admin/feedback/{f['id']}", json={"status": "rejected"}, headers=admin)
    assert r.status_code == 409


def test_label_override_and_reject(client, admin, db):
    f1 = fb(client, type="incorrect", category="scarcity", text="Back in stock soon").json()
    r = client.patch(f"/api/admin/feedback/{f1['id']}", json={"status": "approved", "label": "fake_urgency"}, headers=admin)
    assert r.json()["admin_label"] == "fake_urgency"
    f2 = fb(client, type="correct", category="scarcity", text="Another text").json()
    r = client.patch(f"/api/admin/feedback/{f2['id']}", json={"status": "rejected"}, headers=admin)
    assert r.status_code == 200 and r.json()["dataset_entry"] is None
    assert db.query(DatasetEntry).count() == 1
    # a rejected item can still be approved later
    r = client.patch(f"/api/admin/feedback/{f2['id']}", json={"status": "approved"}, headers=admin)
    assert r.status_code == 200 and db.query(DatasetEntry).count() == 2
    assert client.patch(f"/api/admin/feedback/{f2['id']}x", json={"status": "approved"}, headers=admin).status_code == 404
    assert client.patch(f"/api/admin/feedback/{f2['id']}", json={"status": "maybe"}, headers=admin).status_code == 422
    assert client.patch(f"/api/admin/feedback/{f2['id']}", json={"status": "approved", "label": "x"},
                        headers=admin).status_code == 422


def test_dataset_listing(client, admin, db):
    from tests.conftest import add_dataset

    add_dataset(db, ("Only 2 left", "scarcity"), ("Store hours", "none"), ("Hurry", "fake_urgency"))
    r = client.get("/api/admin/dataset?label=none", headers=admin).json()
    assert r["total"] == 1 and r["items"][0]["text"] == "Store hours"
    assert r["counts_by_label"] == {
        "fake_urgency": 1, "scarcity": 1, "confirmshaming": 0, "hidden_costs": 0, "forced_action": 0, "none": 1,
    }
    assert client.get("/api/admin/dataset?source=other", headers=admin).status_code == 422


def test_stats_real_aggregates(client, admin, db):
    make_scan(client, texts=("Only 2 left", "Only 3 left"))
    make_scan(client, texts=("Only 4 left",))
    det = make_scan(client)["detections"][0]["id"]
    fb(client, detection_id=det)
    old = fb(client, type="missed", category=None, suggested_category="scarcity", text="Older feedback").json()
    db.query(Feedback).filter(Feedback.id == old["id"]).update(
        {Feedback.created_at: Feedback.created_at - timedelta(days=3)}
    )
    db.commit()
    s = client.get("/api/admin/stats", headers=admin).json()
    assert s["totals"] == {"scans": 3, "detections": 4, "feedback": 2, "pending": 2, "approved": 0,
                           "rejected": 0, "dataset": 0}
    assert s["detections_by_category"]["scarcity"] == 4 and s["detections_by_category"]["hidden_costs"] == 0
    assert s["feedback_by_type"] == {"correct": 1, "incorrect": 0, "wrong_category": 0, "missed": 1}
    days = s["feedback_by_day"]
    assert len(days) == 14 and sum(d["count"] for d in days) == 2
    assert days[-1]["count"] == 1 and days[-4]["count"] == 1
    assert s["top_domains"] == [{"domain": "localhost", "count": 3, "detections": 4}]
    assert s["active_version"] == 1


def test_scans_listing(client, admin):
    make_scan(client, texts=("Only 2 left", "Only 3 left"))
    make_scan(client)
    r = client.get("/api/scans?limit=1", headers=admin).json()
    assert r["total"] == 2 and len(r["items"]) == 1
    assert "detections" in r["items"][0]
    assert client.get("/api/scans?domain=localhost", headers=admin).json()["total"] == 2
    assert client.get("/api/scans?domain=example.com", headers=admin).json()["total"] == 0
    assert client.get("/api/scans?limit=201", headers=admin).status_code == 422
    assert client.get("/api/scans?offset=-1", headers=admin).status_code == 422
