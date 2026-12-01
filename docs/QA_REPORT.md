# QA Report

Independent testing ran against the Docker stack (FastAPI + PostgreSQL), with the **real unpacked extension loaded into Chromium through Playwright**. The scripts are in `backend/tests/e2e/`. Raw results are saved as `backend/tests/e2e/artifacts/*-results.json`.

## Summary

| Area | Script | Result |
|---|---|---|
| Backend unit and integration tests | `backend/tests/` (pytest) | **53 / 53 pass** |
| API (all endpoints, error paths, persistence) | `api.e2e.mjs` | **60 / 61 pass** |
| Extension: popup, scanning, highlights, feedback, picker, offline mode, settings | `extension.e2e.mjs` (submit phase) | **87 / 90 pass** |
| Acceptance flow after the v2 build (improved detection in the real extension) | `extension.e2e.mjs` (verify phase) | **11 / 11 pass** |
| Admin dashboard (login, every page, filters, review, build, evaluate, activate, mobile) | `admin.e2e.mjs` | **68 / 70 pass** |
| Design checks (font, contrast, overflow) | `design.e2e.mjs` | 7 / 12 pass |
| **Total (end-to-end)** | | **233 / 244** |

## Acceptance criteria

| # | Step | Result | Evidence |
|---|---|---|---|
| 1 | Open a website with a dark pattern | ✅ | Demo store pages |
| 2 | Extension identifies and highlights the element | ✅ | `docs/screenshots/page-highlights*.png` |
| 3 | User views the explanation | ✅ | `tooltip.png`, `extension-explain-ai.png` |
| 4 | User submits feedback | ✅ | `extension-report-missed.png`; rows created via the popup |
| 5 | Backend stores feedback | ✅ | Verified in PostgreSQL and in the admin UI |
| 6 | Admin reviews and validates | ✅ | `admin-feedback-review.png` |
| 7 | Validated feedback enters the dataset | ✅ | `admin-dataset.png` |
| 8 | Detection improves | ✅ | Two changes, then confirmed in the real extension (11/11 checks): the v2 build learns the three missed phrases, and the "Order within 2 hours" false positive drops below the threshold. Screenshots: `admin-rulesets-build.png`, `admin-rulesets-performance.png`, `page-highlights-v2-checkout.png`, `extension-popup-clean-after.png` |

## Open issues

| ID | Severity | Owner | Issue | Repro | Expected → Actual |
|---|---|---|---|---|---|
| QA-1 | Minor | Backend | Duplicate check is keyed on detection id; every popup open creates a new scan with new detection ids | Send "Correct" on a detection, close and reopen the popup, send "Correct" again | `409` → `201`; a second identical feedback row is stored |
| QA-2 | Minor | Extension | "Feedback sent" state is not restored after the popup reopens | Same as QA-1 | Buttons disabled → buttons enabled |
| QA-3 | Minor | Admin | Pages already rendered don't switch to an error state when the API goes down | Open Feedback, stop the `api` container, re-open the page | Error panel with retry → stale content |
| QA-4 | Minor | Backend | `POST /api/scans` accepts non-http URLs such as `javascript:` | POST a scan with `url: "javascript:alert(1)"` | `422` → `201`. Not exploitable: the admin UI only links http(s) URLs |
| QA-5 | Minor | Extension | On-page tooltip and labels use the system font instead of Manrope | Hover a highlight | Manrope → system-ui. The Shadow DOM overlay doesn't load the extension font |
| QA-6 | Minor | Design | A few token pairs sit just under the WCAG target, e.g. white text on the violet accent (4.35 : 1 against 4.5) | Contrast script | ≥ 4.5 → 4.35 |
| QA-7 | Info | Extension | Popup console shows network errors for expected `409` and offline responses | Duplicate feedback or API stopped | These are expected responses, already handled in the UI; Chrome logs them anyway |

None of these blocks the acceptance workflow.

## Not covered

- The real Chrome toolbar popup. The popup page was driven in a Playwright tab that targets the demo tab; same code, different window chrome.
- Browsers other than Chromium.
- Load and performance testing beyond single-page scans (a scan takes about 1.2 s, almost all of it the timer re-sampling wait).
