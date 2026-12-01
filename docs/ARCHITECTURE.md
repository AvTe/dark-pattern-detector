# System Architecture

## Overview

```
┌─────────────────────── Chrome Extension (Manifest V3) ───────────────────────┐
│ popup/            summary, detections, feedback, settings, missed-pattern form│
│ content/content.js  DOM extraction → scoring → structural checks → highlights │
│ lib/scoring.js    rule scoring (same algorithm as backend/app/scoring.py)     │
│ lib/api.js        REST client (timeouts, readable errors)                     │
│ rules/default.json  ruleset v1 (offline fallback + backend seed)              │
└───────────────┬───────────────────────────────────────────────────────────────┘
                │  REST / JSON  (CORS: chrome-extension://*)
┌───────────────▼──────────────── FastAPI (backend/app) ────────────────────────┐
│ routers/public.py  health · active ruleset · scans · feedback · explain       │
│ routers/admin.py   stats · history · review · dataset · rulesets · evaluation │
│ pipeline.py        build new ruleset version from dataset · evaluate          │
│ scoring.py         rule scoring (parity-tested against the extension's JS)    │
│ groq_client.py     optional LLM explanations                                  │
│ static mounts      /admin (dashboard) · /demo (test store) · /design-system   │
└───────────────┬───────────────────────────────────────────────────────────────┘
                │  SQLAlchemy 2
┌───────────────▼──────────── PostgreSQL 16 (Docker) ───────────────────────────┐
│ rulesets · scans · detections · feedback · dataset_entries · evaluations      │
└───────────────────────────────────────────────────────────────────────────────┘
```

## Key design decision: rules are data

The detector is rule-based, as the assignment allows. Each **ruleset is a versioned JSON document stored in the database**: regex patterns per category, with weights, reasons and an enabled flag. Three consequences:

- Improving detection = publishing a new ruleset version. The extension fetches the active version, so no extension release is needed.
- Every detection and every feedback record stores the ruleset version that produced it.
- Versions can be evaluated on the same dataset, so performance is tracked across versions.

The extension and the backend use the **same scoring algorithm**. A test (`backend/tests/test_scoring.py`) runs the extension's `scoring.js` in Node and compares its output with the Python implementation.

## Detection (in the browser)

1. **Extract.** Collect visible elements with meaningful short text: buttons, links, labels, paragraphs, list items, leaf blocks. Hidden and `aria-hidden` elements are skipped.
2. **Score.** For each category, confidence = the highest matching rule weight + 0.08 per extra matching rule, capped at 0.99. Report the category when confidence ≥ the threshold.
3. **Apply structural checks** that text alone can't capture. Each adds to confidence and is explained in the reason:
   - **Fake urgency:** the countdown is really ticking (sampled twice), or the timer reset on revisit (remaining time is stored per URL and element).
   - **Confirmshaming:** the text sits on a decline button or link.
   - **Hidden costs:** the page is a cart or checkout.
   - **Forced action:** sign-up is required and there is no guest option.
4. **Deduplicate** nested matches, keeping the most specific element.
5. **Highlight.** An outline and category label inside a Shadow DOM overlay, isolated from the page CSS. A tooltip shows category, confidence and reason.
6. **Show results in the popup:** website summary (counts per category, risk level), plus a detection list with feedback actions.

## Feedback loop

```
 user feedback ──► POST /api/feedback ──► auto-validation ──► status: pending
                                           (422 / 409 / 429,
                                            soft flags, consensus)
                                                    │
                                        admin review (dashboard)
                                       ┌────────────┴────────────┐
                                   rejected                  approved
                                                                 │
                                                    dataset_entries (labeled)
                                                                 │
                                         POST /api/admin/rulesets/build
                                   re-weight rules by measured precision,
                                   disable noisy rules, learn missed phrases
                                                                 │
                                       draft v(N+1) + evaluation vs active
                                                                 │
                                            admin activates v(N+1)
                                                                 │
                                    extension fetches the new active ruleset
```

**Validation before training data.** As the assignment requires, feedback is never trusted automatically:

1. Automatic checks reject malformed, duplicate and rate-limited submissions.
2. Soft signals are stored for the reviewer: whether the detection exists, whether the text matches, and the consensus count.
3. Only an administrator's approval turns feedback into a dataset entry. The administrator can also override the label.

**Dataset.** It starts with a curated, labeled seed set of realistic dark-pattern and legitimate e-commerce phrases (`source: seed`) and grows with approved feedback (`source: feedback`).

**Evaluation.** Each dataset entry is scored by the ruleset version under test, giving per-category TP/FP/FN, precision, recall and F1, plus macro averages. Results are stored per version and charted in the admin dashboard.

## Data model

| Table | Purpose |
|---|---|
| `rulesets` | version, rules (JSON), status `draft/active/archived`, parent version, changelog |
| `scans` | one page scan: url, domain, title, ruleset version, install id |
| `detections` | category, text, CSS selector, confidence, reason, matched rule ids |
| `feedback` | type, categories, text, selector, url, ruleset version, status, validation flags, admin label and note |
| `dataset_entries` | labeled text (category or `none`), source, link to feedback |
| `evaluations` | per-version metrics on the dataset |

## Security and privacy

- **Data sent:** the extension only sends flagged snippets, CSS selectors and URLs, never full page content. The `install_id` is a random anonymous UUID.
- **Page text handling:** page text is always written with `textContent`, never `innerHTML`.
- **Overlay isolation:** the highlight overlay runs inside a Shadow DOM.
- **Minimal permissions:** `activeTab`, `scripting`, `storage`, plus host access to the local API only.
- **Admin access:** admin endpoints are protected by an API key, compared in constant time.
- **Input validation:** every input is checked for length and enum values, and feedback is rate-limited per install.
- **Groq key:** the key stays in the backend. The extension never sees it.

## Repository layout

```
extension/      Chrome extension (MV3, vanilla JS, no build step)
backend/        FastAPI app, tests, Dockerfile, admin dashboard (backend/admin)
demo-site/      "Larkspur Supply" test store containing each dark pattern
design-system/  shared tokens, components, icons, Manrope font
docs/           architecture, API, contract, QA report, screenshots
```
