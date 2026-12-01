# Shared Architecture Contract (TL-owned — do not change without TL)

Every agent builds against this file. If something here is wrong or missing, report it to the TL in your final summary instead of silently diverging.

## 0. Ground rules

- **No dummy data.** No hardcoded stats, fake charts, placeholder dates, lorem ipsum. Every number in the admin UI comes from the API. Empty DB → proper empty states.
- The only intentionally authored "content" is: (a) the demo-site shop pages (they exist to contain dark patterns), (b) the v1 ruleset `extension/rules/default.json`, (c) the labeled seed dataset `backend/app/seed/seed_dataset.json` (curated, realistic labeled examples; `source: "seed"`). These are legitimate inputs, not fake analytics.
- **Do not git commit.** TL commits.
- Stay inside the files you own (section 9). Need a change elsewhere → say so in your final report.
- Simple, readable code. No frameworks on the frontend (vanilla HTML/CSS/JS, ES modules). No chart libraries — hand-written SVG.

## 1. Categories (exact ids)

| id | label |
|---|---|
| `fake_urgency` | Fake Urgency |
| `scarcity` | Scarcity |
| `confirmshaming` | Confirmshaming |
| `hidden_costs` | Hidden Costs |
| `forced_action` | Forced Action |

Dataset label may additionally be `none` (= not a dark pattern).

## 2. Ruleset format (shared by extension + backend)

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

- `pattern` is a regex string, always applied **case-insensitive**. Use only syntax valid in BOTH JavaScript and Python `re`: no lookbehind, no named groups, no `(?i)` inline flags, no possessive quantifiers. `\b \d \s [] () | ? * + {n,m}` are fine.
- `source`: `seed` (v1) or `feedback:<feedback_id>` (mined from validated feedback).
- `extension/rules/default.json` = ruleset **v1**. Backend seeds the `rulesets` table from this exact file on first startup. Single source of truth.

### 2.1 Text scoring (identical in JS and Python)

```
score(text, ruleset):
  t = text normalized: collapse whitespace, trim
  for each category:
    matches = enabled rules of that category whose pattern matches t
    if none: skip
    conf = max(weight of matches) + 0.08 * (len(matches) - 1)
    conf = min(conf, 0.99), round to 2 decimals
  return {category: (conf, [rule ids])}  for categories with conf >= ruleset.threshold
```

The extension may then add **structural boosts** (only in the browser, documented in the `reason`):
- fake_urgency: element text is a countdown that ticks (+0.1) / timer value reset on revisit (+0.15)
- confirmshaming: matched element is a button/link/decline control (+0.1)
- hidden_costs: page looks like cart/checkout (URL or headings contain cart|checkout|basket|payment) (+0.1)
- forced_action: page has no guest-checkout option while requiring sign-in (+0.1)
Cap at 0.99.

## 3. Database (PostgreSQL, SQLAlchemy, `create_all` on startup)

- `rulesets`: id, version (int, unique), rules (JSON — full ruleset doc), status (`draft|active|archived`), parent_version (int null), changelog (JSON list of strings), created_at
- `scans`: id (uuid str), url, domain, page_title, ruleset_version, install_id, detection_count, created_at
- `detections`: id (uuid str), scan_id (fk), category, text, selector, confidence (float), reason, rule_ids (JSON list), created_at
- `feedback`: id (uuid str), detection_id (fk null), type (`correct|incorrect|wrong_category|missed`), category (the detected category, null for missed), suggested_category (null), url, domain, text, selector (null), comment (null), install_id, ruleset_version, status (`pending|approved|rejected`), validation (JSON — auto-check results), admin_label (null), admin_note (null), reviewed_at (null), created_at
- `dataset_entries`: id, text, label (category id or `none`), source (`seed|feedback`), feedback_id (null), url (null), created_at. Unique on (text, label).
- `evaluations`: id, ruleset_version, dataset_size, metrics (JSON: per category {tp,fp,fn,precision,recall,f1}), precision, recall, f1 (macro), created_at

## 4. API (FastAPI, all under `/api`, JSON, snake_case)

Admin endpoints require header `X-Admin-Key: <ADMIN_API_KEY>` → 401 otherwise. CORS allows `chrome-extension://*` and `http://localhost:8000`.

Public (extension):
| Method | Path | Body / query | Returns |
|---|---|---|---|
| GET | `/api/health` | – | `{status:"ok", db:"ok"}` |
| GET | `/api/rulesets/active` | – | ruleset doc (section 2) |
| POST | `/api/scans` | `{url, page_title, ruleset_version, install_id, detections:[{client_id, category, text, selector, confidence, reason, rule_ids}]}` | 201 `{scan_id, detections:[{id, client_id}]}` |
| POST | `/api/feedback` | `{detection_id?, type, category?, suggested_category?, url, text, selector?, comment?, install_id, ruleset_version}` | 201 feedback object; 422 invalid; 409 duplicate; 429 rate limited |
| POST | `/api/explain` | `{category, text, reason}` | `{explanation}` via Groq; 503 `{detail}` if no `GROQ_API_KEY` |

Admin:
| Method | Path | Notes |
|---|---|---|
| GET | `/api/admin/stats` | `{totals:{scans, detections, feedback, pending, approved, rejected, dataset}, detections_by_category:{cat:n}, feedback_by_type:{type:n}, feedback_by_day:[{date, count}] (last 14 days, real), top_domains:[{domain, count}], active_version}` |
| GET | `/api/scans` | `?domain=&limit=50&offset=0` → `{items, total}` (detection history; each item includes its detections) |
| GET | `/api/feedback` | `?status=&type=&category=&limit=&offset=` → `{items, total}`; each item has `consensus` = number of feedback rows with same normalized text + type |
| PATCH | `/api/admin/feedback/{id}` | `{status:"approved"|"rejected", label?, admin_note?}`. Approve → creates dataset entry. Default label: correct→category, incorrect→`none`, wrong_category→suggested_category, missed→suggested_category. `label` overrides. Re-reviewing an approved item → 409. |
| GET | `/api/admin/dataset` | `?label=&source=&limit=&offset=` → `{items, total, counts_by_label}` |
| GET | `/api/admin/rulesets` | list (version, status, rule count, parent, changelog, created_at, latest evaluation summary) |
| GET | `/api/admin/rulesets/{version}` | full doc |
| POST | `/api/admin/rulesets/build` | build new **draft** from active ruleset + dataset (section 5), evaluate it and the active one, return `{version, changelog, evaluation}` |
| POST | `/api/admin/rulesets/{version}/evaluate` | run evaluation on current dataset, store, return it |
| POST | `/api/admin/rulesets/{version}/activate` | set active (previous → archived) |
| GET | `/api/admin/evaluations` | all evaluations, ordered by created_at |

Errors: `{detail: "human readable message"}`.

## 5. Feedback validation + improvement pipeline

Auto-checks on POST /api/feedback (stored in `validation`; hard failures reject the request):
- required fields per type; `wrong_category`/`missed` need valid `suggested_category`; text 3–500 chars (hard)
- duplicate: same install_id + detection_id (or same text for missed) + type within 24h → 409 (hard)
- rate limit: > 30 feedback per install_id per hour → 429 (hard)
- soft flags stored in `validation`: `{detection_exists, text_matches_detection, consensus}`
- Status always starts `pending`. **Only admin approval creates a dataset entry.**

Build (`POST /api/admin/rulesets/build`):
1. Copy active ruleset.
2. Per rule, on dataset: TP = matches entries labeled its category; FP = matches entries with any other label. precision = (TP+1)/(TP+FP+2). New weight = round(0.5*old + 0.5*precision, 2), clamped [0.3, 0.95]. If FP ≥ 2 and precision < 0.35 → `enabled:false`.
3. Missed patterns: for each dataset entry with a category label that no enabled rule of that category matches → add rule: pattern = escaped normalized lowercase text with digit runs → `\d+` and whitespace → `\s+` (truncate to first 80 chars at word boundary), weight 0.75, source `feedback:<feedback_id>` (or `seed`).
4. Version = max+1, status `draft`, changelog lists each change in plain English.
5. Evaluate (section 6) new + active, return both.

## 6. Evaluation

For each dataset entry: predicted = categories from `score()` (section 2.1, no structural boosts). For each category c: TP if c predicted and label==c; FP if c predicted and label!=c; FN if label==c and c not predicted. Precision/recall/F1 per category (0 when undefined), macro average over the 5 categories.

## 7. Extension behaviour (summary)

- Popup open → inject content script into active tab (`chrome.scripting`, activeTab) → scan → highlights on page → results in popup.
- Ruleset: fetch `/api/rulesets/active`, cache in `chrome.storage.local`; fallback to bundled `rules/default.json` when offline. Popup shows backend status + ruleset version.
- After scan, POST `/api/scans` to get server detection ids (needed for feedback). Offline → detection still works, feedback disabled with clear message.
- Per detection: category, text, confidence, reason; buttons Correct / Incorrect / Wrong category (choose category); "Explain with AI" (calls `/api/explain`).
- "Report missed pattern": pick an element on the page (hover outline, click), choose category, optional comment → POST feedback type `missed`.
- Website-level summary: counts per category + overall risk.
- Settings: API base URL (default `http://localhost:8000`), theme (system/light/dark), highlights on/off.
- `install_id`: random UUID generated once, stored in `chrome.storage.local`.

## 8. Design system (Agent 2 owns values, names are fixed)

- Font: **Manrope** (variable woff2 bundled locally, no remote font loading in the extension).
- Tokens file: `design-system/tokens.css` (canonical) — copied verbatim to `extension/styles/tokens.css`. Uses CSS custom properties, `[data-theme="dark"]` / `[data-theme="light"]` on `<html>`, default follows `prefers-color-scheme`.
- Direction (from references): near-black surfaces in dark mode, soft off-white in light mode, 1px subtle borders, generous spacing, one accent (violet) + category colors for data only, pill-shaped segmented controls, rounded cards (radius ~16px), large calm numbers for KPIs, minimal badges, no decorative gradients.
- Fixed token names: `--font-sans --bg --surface --surface-2 --border --text --text-muted --accent --accent-contrast --success --warning --danger --cat-fake_urgency --cat-scarcity --cat-confirmshaming --cat-hidden_costs --cat-forced_action --radius-sm --radius-md --radius-lg --radius-pill --space-1..--space-8 --shadow-sm --shadow-md --focus-ring`.

## 9. File ownership

| Agent | Owns |
|---|---|
| TL | `docs/CONTRACT.md`, `README.md`, `docker-compose.yml`, root `.dockerignore`, git |
| Designer (2) | `design-system/**`, `extension/styles/tokens.css`, `extension/fonts/**`, `demo-site/**`, `backend/admin/**` (full admin dashboard: HTML/CSS/JS using the API) |
| Extension (3) | `extension/**` except `styles/tokens.css` and `fonts/**` |
| Backend (4) | `backend/**` except `backend/admin/**` |
| QA (5) | `backend/tests/e2e/**`, `docs/QA_REPORT.md` |

## 11. Demo scenario (aligns demo-site ↔ v1 rules ↔ seed dataset)

Demo store name: **"Larkspur Supply"** (fictional). Pages under `demo-site/`:

| Page | Must contain (v1 SHOULD detect) |
|---|---|
| `index.html` home | Banner countdown "Flash sale ends in 09:59" (real JS timer that **restarts from 09:59 on every reload** → fake urgency); product cards "Only 2 left in stock", "14 people are viewing this right now"; newsletter modal with decline link "No thanks, I don't like saving money" |
| `product.html` | "Hurry! Offer expires in 04:59:12" ticking timer; "Selling fast — only 3 left"; "23 people bought this in the last hour" |
| `cart.html` | Clean subtotal/total, no fees shown (sets up hidden costs) |
| `checkout.html` | Final review step reveals "Service fee", "Convenience fee", "Handling charge" lines not shown in cart; total jumps |
| `account-required.html` | "Create an account to continue checkout" / "You must sign up to view your order total" — no guest option |
| `clean.html` | Control page, legitimate copy that must NOT be flagged: "Store hours: 9:00 – 17:00", "Free returns within 30 days", "Continue as guest or sign in", a plain "Not now" button, "Order within 2 hours for same-day dispatch" (this one IS flagged by v1's broad urgency rule → intentional **false positive** used in the feedback demo) |

**Known v1 gaps (v1 must NOT detect these; they exist so the feedback loop can fix them):**
- `product.html`: confirmshaming decline "Nah, I'd rather pay full price" (on a discount prompt)
- `checkout.html`: "Payment processing surcharge" line (hidden cost wording v1 doesn't know)
- `index.html`: "Almost gone — grab yours before it's too late" (scarcity wording v1 doesn't know)

The seed dataset must not contain these three gap phrases (or near-identical ones), so the improvement after admin validation is visible in the metrics.

## 10. Serving (single origin, http://localhost:8000)

- `/api/*` API, `/docs` Swagger
- `/admin/` → `backend/admin/` (static)
- `/demo/` → `demo-site/` (static)
- `/design-system/` → `design-system/` (static; admin + demo link `/design-system/tokens.css` and fonts)
- Docker build context is the repo root (`backend/Dockerfile` copies `backend/`, `demo-site/`, `design-system/`, `extension/rules/`). Paths resolved via env `STATIC_ROOT` (default = repo root when running locally).
