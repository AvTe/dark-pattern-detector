# API Documentation

Base URL: `http://localhost:8000`. All endpoints are under `/api`, accept and return JSON.
Interactive documentation (Swagger UI, generated from the code): **`http://localhost:8000/docs`**.

## Conventions

- **Admin endpoints** require the header `X-Admin-Key: <ADMIN_API_KEY>` (from `backend/.env`). Missing or wrong key → `401`.
- **Errors** always return `{"detail": "<human-readable message>"}`. Validation errors (`422`) also include an `errors` list.
- **Pagination**: list endpoints take `limit` (default 50, max 200) and `offset`, and return `{"items": [...], "total": <int>}`.
- **Categories**: `fake_urgency`, `scarcity`, `confirmshaming`, `hidden_costs`, `forced_action`. Dataset labels may also be `none` (not a dark pattern).

## Endpoints

| Method | Path | Auth | Purpose |
|---|---|---|---|
| GET | `/api/health` | – | Service and database health |
| GET | `/api/rulesets/active` | – | Active detection ruleset (fetched by the extension) |
| POST | `/api/scans` | – | Receive detection information from the extension |
| POST | `/api/feedback` | – | Submit user feedback |
| POST | `/api/explain` | – | AI explanation of a detection (Groq) |
| GET | `/api/scans` | admin | Detection history |
| GET | `/api/feedback` | admin | Retrieve feedback records |
| PATCH | `/api/admin/feedback/{id}` | admin | Validate feedback (approve / reject) |
| GET | `/api/admin/stats` | admin | Dashboard aggregates |
| GET | `/api/admin/dataset` | admin | Validated dataset |
| GET | `/api/admin/rulesets` | admin | Ruleset versions with latest evaluation |
| GET | `/api/admin/rulesets/{version}` | admin | One ruleset version, including its rules |
| POST | `/api/admin/rulesets/build` | admin | Build a new ruleset version from the dataset |
| POST | `/api/admin/rulesets/{version}/evaluate` | admin | Evaluate a version on the current dataset |
| POST | `/api/admin/rulesets/{version}/activate` | admin | Make a version active |
| GET | `/api/admin/evaluations` | admin | Performance history across versions |

---

### GET `/api/health`
`200 {"status": "ok", "db": "ok"}` — or `503 {"status": "degraded", "db": "error"}` when the database is unreachable.

### GET `/api/rulesets/active`
Returns the active ruleset document:
```json
{
  "version": 1,
  "threshold": 0.5,
  "rules": [
    {
      "id": "scarcity.only_n_left",
      "category": "scarcity",
      "pattern": "\\bonly\\s+\\d+\\s+(left|remaining)\\b",
      "weight": 0.8,
      "reason": "Claims very low stock to pressure a quick purchase.",
      "enabled": true,
      "source": "seed"
    }
  ]
}
```
Patterns are case-insensitive regular expressions valid in both JavaScript and Python. Text scoring: the confidence for a category is the highest weight among matching rules, plus 0.08 for each additional matching rule, capped at 0.99. A category is reported when its confidence is ≥ `threshold`.

### POST `/api/scans`
Stores one page scan and its detections (detection history). Request:
```json
{
  "url": "http://localhost:8000/demo/product.html",
  "page_title": "Merino Throw — Larkspur Supply",
  "ruleset_version": 1,
  "install_id": "5f0c…",
  "detections": [
    {
      "client_id": "d1",
      "category": "scarcity",
      "text": "Selling fast — only 3 left",
      "selector": "#stock-note",
      "confidence": 0.88,
      "reason": "Claims very low stock to pressure a quick purchase.",
      "rule_ids": ["scarcity.only_n_left", "scarcity.selling_fast"]
    }
  ]
}
```
Response `201`:
```json
{ "scan_id": "9b1e…", "detections": [{ "id": "c41a…", "client_id": "d1" }] }
```
The returned detection `id`s are used when submitting feedback. Over-long text fields are truncated rather than rejected, so one long element cannot drop a whole scan.

### POST `/api/feedback`
Request:
```json
{
  "detection_id": "c41a…",
  "type": "wrong_category",
  "category": "scarcity",
  "suggested_category": "fake_urgency",
  "url": "http://localhost:8000/demo/product.html",
  "text": "Selling fast — only 3 left",
  "selector": "#stock-note",
  "comment": "optional",
  "install_id": "5f0c…",
  "ruleset_version": 1
}
```
| `type` | Meaning | Required extra fields |
|---|---|---|
| `correct` | Detection is right | `detection_id` recommended |
| `incorrect` | Not a dark pattern (false positive) | `detection_id` recommended |
| `wrong_category` | Dark pattern, wrong category | `suggested_category` |
| `missed` | User reports an undetected dark pattern | `suggested_category`, `text` of the picked element |

Response `201`: the stored feedback object, with `status: "pending"` and a `validation` object.

**Automatic validation** (before admin review):
| Check | Result |
|---|---|
| Missing or invalid fields; text not 3–500 characters | `422` |
| Same install + detection (or same text for `missed`) + type within 24 h | `409` |
| More than 30 submissions per install per hour | `429` |
| Detection exists, text matches detection, number of agreeing reports | stored as soft flags in `validation` |

Feedback is **never** used as training data automatically: it stays `pending` until an administrator approves it.

### POST `/api/explain`
Request `{"category": "confirmshaming", "text": "No thanks, I don't like saving money", "reason": "…"}` → `200 {"explanation": "…"}`.
Uses the Groq API (`GROQ_API_KEY`, model `GROQ_MODEL`, default `openai/gpt-oss-120b`). `503` when no key is configured, `502` when Groq fails. Identical requests are cached in memory.

### GET `/api/scans` (admin)
Query: `domain`, `limit`, `offset`. Returns `{items, total}`. Each scan includes its detections.

### GET `/api/feedback` (admin)
Query: `status` (`pending|approved|rejected`), `type`, `category` (matches the detected or suggested category), `limit`, `offset`. Each item includes `consensus`: the number of feedback records with the same normalized text and type.

### PATCH `/api/admin/feedback/{id}` (admin)
Request: `{"status": "approved" | "rejected", "label": "<category|none>" (optional), "admin_note": "…" (optional)}`.

Approving creates a **dataset entry**. The default label is derived from the feedback type and can be overridden with `label`:
| Feedback type | Default dataset label |
|---|---|
| `correct` | detected category |
| `incorrect` | `none` |
| `wrong_category` | `suggested_category` |
| `missed` | `suggested_category` |

Reviewing an already-approved item → `409`. Unknown id → `404`.

### GET `/api/admin/stats` (admin)
```json
{
  "totals": {"scans": 0, "detections": 0, "feedback": 0, "pending": 0, "approved": 0, "rejected": 0, "dataset": 112},
  "detections_by_category": {"scarcity": 0},
  "feedback_by_type": {"missed": 0},
  "feedback_by_day": [{"date": "2026-12-01", "count": 0}],
  "top_domains": [{"domain": "localhost", "count": 0, "detections": 0}],
  "active_version": 1
}
```
`feedback_by_day` covers the last 14 days, zero-filled. All values are computed from the database.

### GET `/api/admin/dataset` (admin)
Query: `label`, `source` (`seed|feedback`), `limit`, `offset`. Returns `{items, total, counts_by_label}`.

### POST `/api/admin/rulesets/build` (admin)
Builds a new **draft** version from the active ruleset and the validated dataset:
1. **Re-weight rules.** For each rule, count the dataset entries it matches with the right label (TP) and with another label (FP). Precision = (TP+1)/(TP+FP+2). New weight = average of the old weight and that precision, clamped to [0.3, 0.95]. Rules that match nothing are left unchanged.
2. **Disable rules** with FP ≥ 2 and precision < 0.35.
3. **Learn missed patterns.** Every labeled entry that no enabled rule of its category detects becomes a new rule. Its pattern is the normalized phrase, with numbers generalized to `\d+`.
4. **Evaluate** the draft and the active version on the same dataset.

Response:
```json
{
  "version": 2, "parent_version": 1, "status": "draft", "rule_count": 44,
  "changelog": ["Added rule … learned from feedback …", "Lowered weight of fake_urgency.order_within 0.55 → 0.44 …"],
  "evaluation": {"ruleset_version": 2, "precision": 0.989, "recall": 1.0, "f1": 0.994, "metrics": {"scarcity": {"tp": 0, "fp": 0, "fn": 0, "precision": 0, "recall": 0, "f1": 0}}},
  "active_evaluation": {"ruleset_version": 1, "f1": 0.943}
}
```

### POST `/api/admin/rulesets/{version}/evaluate` (admin)
Scores every dataset entry with that version and stores per-category TP/FP/FN, precision, recall and F1, plus their macro averages.

### POST `/api/admin/rulesets/{version}/activate` (admin)
Sets the version as active and archives the previously active one. The extension fetches the new version on its next popup open. No extension update is needed.

### GET `/api/admin/evaluations` (admin)
All stored evaluations ordered by time. This is the performance history across ruleset versions.
