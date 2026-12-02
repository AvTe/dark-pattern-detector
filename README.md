# Dark Pattern Detector

A Manifest V3 Chrome extension that detects deceptive UI/UX practices (dark patterns) on web pages. It highlights each suspicious element, explains why it was flagged and collects user feedback.

A FastAPI + PostgreSQL backend stores detections and feedback. An administrator validates the feedback, validated feedback becomes a labeled dataset, and that dataset is used to build improved, versioned rulesets whose accuracy is tracked across versions.

![Highlights on a product page](docs/screenshots/page-highlights-product.png)

## Features

| | |
|---|---|
| **5 categories** | Fake Urgency, Scarcity, Confirmshaming, Hidden Costs, Forced Action |
| **Per detection** | Category, suspicious text/element, confidence score, reason |
| **On the page** | Highlights with category labels; hover tooltip with reason and confidence |
| **Website summary** | Counts per category and an overall risk level in the popup; **Rescan** for content that loads later |
| **Feedback** | Correct · Incorrect · Wrong category · Report missed pattern (click an element on the page) |
| **Validation** | Automatic checks (invalid / duplicate / rate limit), then admin approval. Feedback is never trusted automatically. |
| **Improvement loop** | Approved feedback → labeled dataset → new ruleset version (re-weighted, noisy rules disabled, missed phrases learned) → evaluation → activation. The extension picks up the new version automatically. |
| **Performance tracking** | Precision / recall / F1 per category for every ruleset version |
| **Admin dashboard** | Overview, Feedback review, Dataset, Rulesets & performance, Detection history; dark and light themes; responsive |
| **AI explanations (optional)** | "Explain" button powered by Groq |

The full mapping of PDF requirements to implementation is in **[docs/FEATURES.md](docs/FEATURES.md)**.

## Quick start

**Prerequisites:** Docker Desktop, Google Chrome.

```bash
git clone https://github.com/AvTe/dark-pattern-detector.git
cd dark-pattern-detector
cp backend/.env.example backend/.env     # set ADMIN_API_KEY; GROQ_API_KEY is optional
docker compose up --build                # PostgreSQL + API on http://localhost:8000
```

On first start the database is seeded with ruleset **v1** and a labeled seed dataset.

**Load the extension**
1. Open `chrome://extensions` and turn on **Developer mode**.
2. Click **Load unpacked** and select the `extension/` folder.
3. Pin "Dark Pattern Detector" to the toolbar.

**Open**
| URL | What |
|---|---|
| http://localhost:8000/demo/ | Demo store "Larkspur Supply" with each dark pattern |
| http://localhost:8000/admin/ | Admin dashboard (log in with `ADMIN_API_KEY`) |
| http://localhost:8000/docs | Interactive API documentation (Swagger) |

The extension works without the backend for detection only: it falls back to its bundled rules. Feedback needs the backend.

## Demo walkthrough (acceptance criteria 1–8)

1. Open `http://localhost:8000/demo/` and click the extension icon. The popup scans the page and the elements are highlighted.
2. Hover a highlight, or read the popup card, to see the category, confidence and reason. Click **Explain** for an AI explanation.
3. Send feedback:
   - On `clean.html`, mark **"Order within 2 hours for same-day dispatch"** as **Incorrect**. This is a v1 false positive.
   - Use **Report missed pattern** on three phrases v1 doesn't catch, and pick the category shown:
     - "Almost gone — grab yours before it's too late" (home) → Scarcity
     - "Nah, I'd rather pay full price" (product) → Confirmshaming
     - "Payment processing surcharge" (checkout final step) → Hidden Costs
4. In the admin dashboard, go to **Feedback review** and approve the four reports. They appear in **Dataset**.
5. Go to **Rulesets & performance**, click **Build new version**, and compare the v2 and v1 metrics. Then **Activate** v2.
6. Reopen the popup on the demo pages. v2 now detects the three phrases and no longer flags the false positive.

## Architecture

```
Chrome extension (MV3) ──REST──► FastAPI ──SQLAlchemy──► PostgreSQL
 content script: extract → score → highlight      scans · feedback · dataset · rulesets · evaluations
 popup: summary, feedback, settings               admin dashboard, demo store, Swagger
```

Rules are **data**: each ruleset is a versioned JSON document in the database. The extension and the backend share one scoring algorithm, and a test checks that both produce identical output.

Details: **[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)** · API: **[docs/API.md](docs/API.md)** · QA: **[docs/QA_REPORT.md](docs/QA_REPORT.md)**

## Project structure

```
extension/       Chrome extension (Manifest V3, vanilla JS, no build step)
  content/       DOM extraction, detection, highlights, element picker
  popup/         popup UI
  lib/           scoring (shared algorithm), API client, settings
  rules/         ruleset v1 (offline fallback + database seed) and rule checks
backend/
  app/           FastAPI app: routers, models, scoring, pipeline (build/evaluate), Groq client
  admin/         admin dashboard (served at /admin)
  tests/         pytest suite; e2e/ Playwright tests with the real extension
  Dockerfile
demo-site/       test store with each dark pattern + a clean control page
design-system/   tokens, components, icons, Manrope font (shared by extension, admin, demo)
docs/            architecture, API, features, QA report, screenshots
docker-compose.yml
```

## Tests

```bash
# Backend (needs the compose Postgres running)
cd backend && python -m venv .venv && .venv/Scripts/pip install -r requirements-dev.txt
.venv/Scripts/python -m pytest -q          # 55 tests

# Ruleset expectations
node extension/rules/check-rules.mjs

# End-to-end with the real extension (Playwright)
cd backend/tests/e2e && npm install && npx playwright install chromium && npm test
```

Full end-to-end run order (248 checks, fresh database): see [docs/QA_REPORT.md](docs/QA_REPORT.md).

## Screenshots

| | |
|---|---|
| ![Popup dark](docs/screenshots/extension-popup-detections-dark.png) | ![Popup light](docs/screenshots/extension-popup-detections-light.png) |
| Popup: website summary and detections | Light theme |
| ![Tooltip](docs/screenshots/tooltip.png) | ![Report missed](docs/screenshots/extension-report-missed.png) |
| Highlight tooltip with reason | Report a missed pattern |
| ![Admin overview](docs/screenshots/admin-overview-dark.png) | ![Feedback review](docs/screenshots/admin-feedback-review.png) |
| Admin overview | Feedback review and validation |
| ![Rulesets](docs/screenshots/admin-rulesets-performance.png) | ![Checkout v2](docs/screenshots/page-highlights-v2-checkout.png) |
| Ruleset versions and performance | v2 detecting a previously missed hidden cost |

More screenshots are in [docs/screenshots/](docs/screenshots/).

## Configuration

| Variable (`backend/.env`) | Purpose |
|---|---|
| `ADMIN_API_KEY` | Protects admin endpoints and the dashboard |
| `GROQ_API_KEY` | Optional: enables AI explanations |
| `GROQ_MODEL` | Optional: Groq model (default `openai/gpt-oss-120b`) |
| `DATABASE_URL` | Set automatically by docker-compose; needed only when running the API outside Docker |

## Limitations

- **Rule-based detection.** It relies on English phrasing. Reworded patterns, or text inside images, can be missed.
- **Narrow learned rules.** Rules learned from missed-pattern reports match the same wording (numbers generalized), not paraphrases.
- **Top-level page only.** Content inside iframes and closed shadow roots is not scanned.
- **Hidden costs** are detected from fee wording on the page. Prices are not compared across checkout steps.
- **Feedback needs the backend.** It is not queued while offline.
- **Admin auth** is a single shared API key.
- **Content loaded after the scan** (late popups, infinite scroll) needs the popup's **Rescan** button; there is no automatic re-scan.
- **Login walls** are flagged as forced action wherever content is locked behind sign-up; a site's own plain login page is not flagged.

## Future improvements

- A lightweight text classifier (TF-IDF + logistic regression) trained on the validated dataset, compared with the rules in the existing evaluation table.
- Comparing prices across checkout steps to catch late-added costs.
- AI-suggested generalized patterns for missed reports, still approved by the admin.
- An offline feedback queue, iframe scanning, more languages.
- Admin accounts with roles and an audit log; a hosted backend so reviewers don't need Docker.

## Demo video

**[Watch the demo video (Google Drive)](https://drive.google.com/file/d/1AZv1GNppy0jKr-Q2094dq2MhDmmDcMVG/view?usp=sharing)**

It walks through the full acceptance workflow:
1. Detection and highlights on the demo store.
2. Explanations.
3. Feedback.
4. Admin validation.
5. Building and activating ruleset v2.
6. The improved detection in the extension.
7. A real website (Meesho).
