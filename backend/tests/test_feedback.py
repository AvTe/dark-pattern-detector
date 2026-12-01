from datetime import timedelta

from app.models import Feedback, utcnow

URL = "http://localhost:8000/demo/index.html"


def make_scan(client, texts=("Only 2 left in stock",), category="scarcity", install="inst-1"):
    body = {
        "url": URL,
        "page_title": "Larkspur Supply",
        "ruleset_version": 1,
        "install_id": install,
        "detections": [
            {
                "client_id": f"c{i}",
                "category": category,
                "text": t,
                "selector": f"#el{i}",
                "confidence": 0.8,
                "reason": "Low stock claim.",
                "rule_ids": ["scarcity.only_n_left"],
            }
            for i, t in enumerate(texts)
        ],
    }
    r = client.post("/api/scans", json=body)
    assert r.status_code == 201, r.text
    return r.json()


def fb(client, **overrides):
    body = {
        "type": "correct",
        "category": "scarcity",
        "url": URL,
        "text": "Only 2 left in stock",
        "install_id": "inst-1",
        "ruleset_version": 1,
    }
    body.update(overrides)
    return client.post("/api/feedback", json=body)


def test_scan_create_returns_ids(client):
    out = make_scan(client, texts=("Only 2 left", "Only 3 left"))
    assert out["scan_id"]
    assert [d["client_id"] for d in out["detections"]] == ["c0", "c1"]
    assert all(len(d["id"]) == 36 for d in out["detections"])


def test_scan_truncates_long_text_and_rejects_bad_category(client):
    out = make_scan(client, texts=("x" * 900,))
    assert out["detections"]
    r = client.post("/api/scans", json={"url": URL, "install_id": "i", "detections": [
        {"client_id": "a", "category": "nope", "text": "t", "confidence": 0.5}]})
    assert r.status_code == 422
    assert isinstance(r.json()["detail"], str)


def test_feedback_created_with_soft_flags(client):
    det = make_scan(client)["detections"][0]["id"]
    r = fb(client, detection_id=det, selector="#el0")
    assert r.status_code == 201, r.text
    body = r.json()
    assert body["status"] == "pending"
    assert body["domain"] == "localhost"
    assert body["validation"] == {"detection_exists": True, "text_matches_detection": True, "consensus": 1}


def test_unknown_detection_is_soft_flag(client):
    r = fb(client, detection_id="00000000-0000-0000-0000-000000000000")
    assert r.status_code == 201
    v = r.json()["validation"]
    assert v["detection_exists"] is False
    assert r.json()["detection_id"] is None


def test_feedback_validation_422(client):
    assert fb(client, type="missed", category=None).status_code == 422  # no suggested_category
    assert fb(client, type="wrong_category").status_code == 422  # no suggested_category
    assert fb(client, type="wrong_category", suggested_category="scarcity").status_code == 422  # same
    assert fb(client, category=None).status_code == 422  # correct needs category
    assert fb(client, text="  ab  ").status_code == 422  # too short
    assert fb(client, text="x" * 501).status_code == 422  # too long
    assert fb(client, type="bogus").status_code == 422
    assert fb(client, suggested_category="bogus", type="missed").status_code == 422
    assert fb(client, url="x" * 2049).status_code == 422
    assert fb(client, comment="x" * 1001).status_code == 422
    r = client.post("/api/feedback", content=b"{not json", headers={"content-type": "application/json"})
    assert r.status_code == 422
    assert isinstance(r.json()["detail"], str)


def test_feedback_duplicate_409(client, db):
    det = make_scan(client)["detections"][0]["id"]
    assert fb(client, detection_id=det).status_code == 201
    r = fb(client, detection_id=det)
    assert r.status_code == 409
    assert "detail" in r.json()
    # different type on the same detection is fine
    assert fb(client, detection_id=det, type="incorrect").status_code == 201
    # missed: duplicate is by text
    missed = dict(type="missed", category=None, suggested_category="scarcity", text="Almost  out of stock")
    assert fb(client, **missed).status_code == 201
    assert fb(client, **{**missed, "text": "almost out of stock"}).status_code == 409
    # another install may send the same
    assert fb(client, **missed, install_id="inst-2").status_code == 201
    # older than 24h is not a duplicate
    db.query(Feedback).update({Feedback.created_at: utcnow() - timedelta(hours=25)})
    db.commit()
    assert fb(client, **missed).status_code == 201


def test_feedback_rate_limit_429(client):
    for i in range(30):
        r = fb(client, type="missed", category=None, suggested_category="scarcity", text=f"Pattern number {i}")
        assert r.status_code == 201, (i, r.text)
    r = fb(client, type="missed", category=None, suggested_category="scarcity", text="One too many")
    assert r.status_code == 429
    # other installs unaffected
    assert fb(client, install_id="other", type="missed", category=None, suggested_category="scarcity",
              text="One too many").status_code == 201


def test_feedback_list_consensus_and_filters(client, admin):
    for inst in ("a", "b", "c"):
        assert fb(client, install_id=inst, type="incorrect", text="Order within 2 hours for same-day dispatch",
                  category="fake_urgency").status_code == 201
    assert fb(client, install_id="d", type="missed", category=None, suggested_category="hidden_costs",
              text="Payment processing surcharge").status_code == 201
    r = client.get("/api/feedback", headers=admin)
    assert r.status_code == 200
    body = r.json()
    assert body["total"] == 4
    cons = {(i["text"], i["install_id"]): i["consensus"] for i in body["items"]}
    assert cons[("Order within 2 hours for same-day dispatch", "a")] == 3
    assert cons[("Payment processing surcharge", "d")] == 1
    r = client.get("/api/feedback?type=missed&limit=1&offset=0", headers=admin).json()
    assert r["total"] == 1 and len(r["items"]) == 1
    assert client.get("/api/feedback?category=hidden_costs", headers=admin).json()["total"] == 1
    assert client.get("/api/feedback?status=approved", headers=admin).json()["total"] == 0
    assert client.get("/api/feedback?limit=500", headers=admin).status_code == 422
    assert client.get("/api/feedback?status=weird", headers=admin).status_code == 422


def test_explain_without_key_503(client):
    r = client.post("/api/explain", json={"category": "scarcity", "text": "Only 2 left", "reason": "x"})
    assert r.status_code == 503
    assert "GROQ_API_KEY" in r.json()["detail"]


def test_explain_with_key(client, monkeypatch):
    import dataclasses

    from app import config, groq_client

    monkeypatch.setattr(config, "_settings", dataclasses.replace(config.get_settings(), groq_api_key="k"))

    async def ok(*args):
        return "This stock claim may be invented to rush you."

    monkeypatch.setattr(groq_client, "explain", ok)
    r = client.post("/api/explain", json={"category": "scarcity", "text": "Only 2 left", "reason": "x"})
    assert r.status_code == 200 and r.json()["explanation"].startswith("This stock claim")

    async def boom(*args):
        raise groq_client.GroqError("The AI explanation service returned an error (401): Invalid API Key")

    monkeypatch.setattr(groq_client, "explain", boom)
    r = client.post("/api/explain", json={"category": "scarcity", "text": "Only 2 left", "reason": "x"})
    assert r.status_code == 502 and "Invalid API Key" in r.json()["detail"]
    assert client.post("/api/explain", json={"category": "bad", "text": "t"}).status_code == 422


def test_duplicate_detected_across_rescans_of_same_page(client):
    # Reopening the popup rescans the page: same element, new detection id.
    first = make_scan(client)["detections"][0]["id"]
    second = make_scan(client)["detections"][0]["id"]
    assert first != second
    assert fb(client, detection_id=first).status_code == 201
    r = fb(client, detection_id=second)
    assert r.status_code == 409
    # Same text on a different page is separate feedback.
    assert fb(client, url="http://localhost:8000/demo/product.html").status_code == 201


def test_non_http_urls_rejected(client):
    for bad in ("javascript:alert(1)", "data:text/html,hi", "file:///etc/passwd"):
        assert fb(client, url=bad).status_code == 422
        r = client.post("/api/scans", json={"url": bad, "install_id": "i", "detections": []})
        assert r.status_code == 422
    assert fb(client, url="HTTPS://example.com/x").status_code == 201
