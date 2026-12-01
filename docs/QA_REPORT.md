# QA Report

Independent testing ran against the Docker stack (FastAPI + PostgreSQL), with the **real unpacked extension loaded into Chromium through Playwright**, starting from a fresh database (ruleset v1 + seed dataset). The scripts are in `backend/tests/e2e/`. Raw results are in `backend/tests/e2e/artifacts/*-results.json`.

## Summary (final run)

| Area | Script | Result |
|---|---|---|
| Backend unit and integration tests | `backend/tests/` (pytest) | **55 / 55** |
| API: every endpoint, error paths, persistence, CORS, URL validation | `api.e2e.mjs` | **61 / 61** |
| Extension: popup, scanning, highlights, tooltip, feedback, duplicate handling, picker, offline mode, settings, themes, restricted pages, real sites | `extension.e2e.mjs --phase=submit` | **89 / 89** |
| Admin dashboard: login, every page, filters, review, build, activate, API-down states, mobile | `admin.e2e.mjs --review --error-state` | **69 / 69** |
| Acceptance flow: improved detection after the v2 build, in the real extension | `extension.e2e.mjs --phase=verify` | **11 / 11** |
| Design: Manrope in popup, admin and on-page overlay; contrast in both themes; overflow; colour consistency | `design.e2e.mjs` | **12 / 12** |
| Real-site markup: bare countdowns, inline label + link | `timers.e2e.mjs` | **6 / 6** |
| **Total end-to-end** | | **248 / 248** |

How to run it: reset the DB (`docker compose down -v && docker compose up -d --build`), then from `backend/tests/e2e` run in order: `extension.e2e.mjs --phase=submit`, `admin.e2e.mjs --review --error-state`, `extension.e2e.mjs --phase=verify --no-offline`, `api.e2e.mjs`, `design.e2e.mjs`, `timers.e2e.mjs`.

## Acceptance criteria

| # | Step | Result | Evidence |
|---|---|---|---|
| 1 | Open a website with a dark pattern | ✅ | Demo store pages |
| 2 | Extension identifies and highlights the element | ✅ | `docs/screenshots/page-highlights*.png` |
| 3 | User views the explanation | ✅ | `tooltip.png`, `extension-explain-ai.png` |
| 4 | User submits feedback | ✅ | Correct, Incorrect, Wrong category and Missed all submitted from the popup |
| 5 | Backend stores feedback | ✅ | Verified in PostgreSQL and in the admin UI |
| 6 | Admin reviews and validates | ✅ | Approved in the admin UI (`admin-feedback-review.png`) |
| 7 | Validated feedback enters the dataset | ✅ | `admin-dataset.png` |
| 8 | Detection improves | ✅ | v2 built from the dataset: **macro P/R/F1 0.975 / 0.904 / 0.938 → 0.989 / 1.000 / 0.994**. In the real extension, v2 detects the three missed phrases, no longer flags the "Order within 2 hours" false positive, and keeps every v1 true positive. |

## Issues found and fixed

| ID | Severity | Area | Issue | Fix |
|---|---|---|---|---|
| QA-1 | Minor | Backend | Duplicate check keyed on detection id; every popup open creates new ids, so the same feedback could be resent | Duplicate also matches the same page URL + text + type within 24 h |
| QA-2 | Minor | Extension | "Feedback sent" state lost when the popup reopened on pages with a ticking timer | State keyed by page + category + element selector and kept 24 h |
| QA-3 | Minor | Admin | Top bar kept saying "API online" after the API went down | A request that can't reach the API re-checks health immediately ("API offline") |
| QA-4 | Minor | Backend | `javascript:` / `data:` / `file:` page URLs accepted | Only `http(s)` URLs accepted (422 otherwise) |
| QA-5 | Minor | Extension | On-page tooltip used the system font | Bundled Manrope registered via `FontFace` (shadow roots ignore `@font-face`) |
| QA-6 | Minor | Design | White text on the dark-mode accent at 4.35:1 | Accent `#7c5cff` → `#7857fb` (4.61:1) |
| RS-1 | Major | Extension | Real sites: text of adjacent inline elements was glued together ("Platform Fee**Know** More"), so fee rules failed (e.g. Myntra cart) | Candidate text joins text nodes with spaces |
| RS-2 | Major | Extension | Real sites: bare countdown badges with no urgency wording (e.g. Meesho "00h : 16m : 37s") never detected | Short timer-only elements are flagged when they actually count down; static times, count-up clocks and frozen timers are ignored |
| RS-3 | Major | Rules | Real login walls ("Sign up to continue reading", "Log in to see more") and some common fee, booking and confirmshaming wording missed | Rules added and checked against legitimate text (recently-viewed lists, own bookings, plain login pages). 36 of 38 sampled real-site phrases detected. |
| UX-1 | Minor | Extension | Content that loads after the first scan (late popups, infinite scroll) was invisible until the popup was reopened | Rescan button in the popup |

## Expected behaviour (not defects)

- During the duplicate-feedback and offline tests, Chrome itself logs `409 (Conflict)` and `ERR_CONNECTION_REFUSED` in the popup console. Both are deliberate, handled in the UI ("You already sent this feedback…", offline mode), and excluded from the console check. Any other console error fails it.

## Not covered

- The real Chrome **toolbar** popup window. The popup page was driven in a Playwright tab targeting the demo tab; same code, different window chrome.
- Browsers other than Chromium.
- Large-scale false-positive measurement on real websites. Spot checks only: example.com, Wikipedia, and sampled phrases from major Indian e-commerce and travel sites.
