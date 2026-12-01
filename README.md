# Dark Pattern Detector — Chrome Extension with Feedback Loop

A Manifest V3 Chrome extension that detects deceptive UI/UX practices (dark patterns) on web pages, highlights them, explains why they were flagged, and collects user feedback. A FastAPI + PostgreSQL backend stores detections and feedback, lets an administrator validate feedback, turns validated feedback into a labeled dataset, and builds new versioned rulesets whose accuracy is tracked across versions.

> Status: **work in progress** — project scaffold. Sections marked _TBD_ are filled in as features land.

## Detected categories

| Category | What it looks for |
|---|---|
| Fake Urgency | Countdown timers, "offer ends in", timers that reset on reload |
| Scarcity | "Only 3 left", "12 people are viewing this", "selling fast" |
| Confirmshaming | Guilt-tripping opt-out text ("No thanks, I don't like saving money") |
| Hidden Costs | Service / convenience / handling fees revealed at checkout |
| Forced Action | "Sign up to continue", account required with no guest checkout |

Each detection shows: **category**, **suspicious text/element**, **confidence score**, and **reason**.

## Architecture

```
┌──────────── Chrome Extension (MV3, vanilla JS) ─────────────┐
│ content.js     extract DOM text → apply ruleset → highlight  │
│ popup/         site summary, detections, feedback buttons    │
│ background.js  API calls, active ruleset cache, install id   │
└───────────────┬──────────────────────────────────────────────┘
                │ REST / JSON
┌───────────────▼──────── FastAPI backend ─────────────────────┐
│ scans · feedback · admin review · rulesets · evaluation      │
│ Admin UI (static HTML served by FastAPI)                     │
│ Groq LLM (optional) — natural-language explanations          │
└───────────────┬──────────────────────────────────────────────┘
                │ SQLAlchemy
┌───────────────▼──────── PostgreSQL ──────────────────────────┐
│ scans · detections · feedback · dataset_entries ·            │
│ rulesets · evaluations                                       │
└──────────────────────────────────────────────────────────────┘
```

Detection rules are **data, not code**: each ruleset is a versioned JSON document stored in the database. The extension fetches the active ruleset, so improving detection means publishing a new ruleset version — no extension update needed.

### Feedback loop

1. **Collect** — per detection: Correct / Incorrect / Wrong category; plus "Report missed pattern".
2. **Store** — feedback saved with detection metadata (URL, text, selector, ruleset version, confidence).
3. **Validate** — automatic checks (required fields, dedupe, rate limit), then admin approves or rejects. Feedback is never used as training data until approved.
4. **Dataset** — approved feedback becomes a labeled `dataset_entries` row.
5. **Rebuild** — new ruleset version: rule weights re-tuned by measured precision, noisy rules disabled, new phrases added from validated missed-pattern reports.
6. **Evaluate** — every version scored (precision / recall / F1 per category) on the same dataset; results tracked across versions.

## Project structure

```
extension/          Chrome extension (Manifest V3)
  manifest.json
  background.js     service worker: API calls, ruleset cache
  content.js        DOM extraction, detection, highlighting
  content.css       highlight + tooltip styles
  popup/            popup UI (summary, detections, feedback)
  rules/            bundled default ruleset (offline fallback)
backend/            FastAPI service
  app/              application code (models, schemas, routers)
  admin/            admin review interface
  tests/
  Dockerfile
docker-compose.yml  Postgres + API
demo-site/          local test pages containing each dark pattern
docs/               architecture, API docs, screenshots
```

## Tech stack

- **Extension:** HTML, CSS, JavaScript, Chrome Manifest V3
- **Backend:** Python, FastAPI, SQLAlchemy
- **Database:** PostgreSQL 16 (Docker container via `docker-compose`)
- **Detection:** rule-based engine with data-driven weights
- **LLM (optional):** Groq API for human-readable explanations

## Setup

Prerequisites: Docker Desktop, Google Chrome.

```bash
cp backend/.env.example backend/.env   # set ADMIN_API_KEY, optional GROQ_API_KEY
docker compose up --build              # Postgres on :5432, API on :8000
```

_TBD — loading the unpacked extension, running the demo site._

Environment variables (see `backend/.env.example`):

| Variable | Purpose |
|---|---|
| `DATABASE_URL` | PostgreSQL connection string (set automatically inside docker-compose) |
| `ADMIN_API_KEY` | Protects admin endpoints |
| `GROQ_API_KEY` | Optional — enables LLM explanations |

## API documentation

_TBD — interactive docs available at `http://localhost:8000/docs` once the backend runs._

## Implemented features / Limitations / Future improvements

_TBD._
