# Feature Status: Assignment Requirements vs Implementation

Status as of 2026-12-01, mapped one-to-one to the assignment PDF.

**Status meanings**
- ✅ **Done:** implemented and verified (automated tests, API calls or browser checks).
- 🟡 **Done, QA pending:** implemented and checked by the developer; independent QA in a real Chrome extension session is in progress.
- ❌ **Not done:** still to do.

---

## Task 1: Chrome Extension Development

| Requirement | Status | Implementation |
|---|---|---|
| Develop a Chrome extension using Manifest V3 | ✅ | `extension/manifest.json`. MV3, permissions `activeTab`, `scripting`, `storage`, no remote code. |
| Scan the currently active webpage | 🟡 | Opening the popup injects the content script into the active tab and scans it. |
| Extract relevant text and UI elements from the DOM | ✅ | `extension/content/content.js`. Collects visible buttons, links, labels, text blocks and list items; skips hidden and `aria-hidden` content. |
| Display detected dark patterns in the extension popup | 🟡 | `extension/popup/`. Detection list with summary, plus loading, empty, offline and restricted-page states. |

## Task 2: Dark Pattern Detection

| Requirement | Status | Implementation |
|---|---|---|
| **Fake Urgency** (misleading countdown timers) | ✅ | 11 rules. Extra checks: the timer is actually ticking, and the timer **resets on reload** (remembered per page). |
| **Scarcity** (misleading stock messages) | ✅ | 9 rules: "only N left", "N people viewing", "selling fast", etc. |
| **Confirmshaming** (manipulative opt-out text) | ✅ | 6 rules, plus a boost when the text sits on a decline button or link. |
| **Hidden Costs** (charges revealed at checkout) | ✅ | 6 rules, plus a boost on cart and checkout pages. |
| **Forced Action** (unnecessary registration) | ✅ | 7 rules, plus a boost when sign-up is required and there is no guest option. |
| Display the **category** | 🟡 | Popup detection card and the on-page label. |
| Display the **suspicious text / element** | 🟡 | Text shown in the popup; clicking it scrolls to the element on the page and pulses it. |
| Display the **confidence score** | 🟡 | Percentage plus a bar in the popup, and in the tooltip. |
| Display the **reason for detection** | 🟡 | The rule's reason, plus a note on any structural check. |

## Task 3: Visual Identification

| Requirement | Status | Implementation |
|---|---|---|
| Highlight suspicious elements on the webpage | 🟡 | Outline plus category label in category colors, inside a Shadow DOM overlay so page CSS can't break it. Can be switched off in settings. |
| Allow users to view the reason behind each detection | 🟡 | Hover or focus tooltip on the page (category, confidence, reason). Reason in the popup. Optional **"Explain with AI"** (Groq). |
| Website-level summary of detected patterns | 🟡 | Popup summary: domain, total, counts per category, overall risk level (None, Low, Medium, High). |

## Task 4: User Feedback Mechanism

| Requirement | Status | Implementation |
|---|---|---|
| Correct detection | 🟡 | "Correct" button on each detection. |
| Incorrect detection | 🟡 | "Incorrect" button on each detection. |
| Wrong category | 🟡 | "Wrong category" button with a category picker. |
| Report a missed dark pattern | 🟡 | "Report missed pattern": click any element on the page, pick a category, add an optional comment. |
| Store feedback with relevant detection metadata | ✅ | Stored fields: detection id, URL, domain, text, CSS selector, detected and suggested category, ruleset version, install id, timestamp, validation flags. |

## Task 5: Backend Integration

| Requirement | Status | Implementation |
|---|---|---|
| Receive detection information | ✅ | `POST /api/scans` |
| Submit user feedback | ✅ | `POST /api/feedback` |
| Retrieve feedback records | ✅ | `GET /api/feedback` with filters and pagination |
| Maintain detection history | ✅ | `scans` + `detections` tables, `GET /api/scans`, admin "Detection history" page |
| Support feedback validation | ✅ | Automatic checks (422 invalid, 409 duplicate within 24 h, 429 rate limit), soft flags, consensus count, then admin approve or reject |
| Python FastAPI | ✅ | `backend/app/` |
| PostgreSQL or MongoDB | ✅ | PostgreSQL 16 in Docker (`docker-compose.yml`) |

## Task 6: Feedback Loop and Continuous Improvement

| Requirement | Status | Implementation |
|---|---|---|
| Collect user feedback | ✅ | Extension → API |
| Store feedback in the database | ✅ | `feedback` table |
| Allow an administrator to review submitted feedback | ✅ | Admin dashboard **Feedback review** page: filters, detail drawer, approve or reject, label override, admin note. |
| Add validated feedback to a structured dataset | ✅ | Approving creates a labeled `dataset_entries` row. Admin **Dataset** page. |
| Use the updated dataset to improve detection rules | ✅ | **Build new version**: re-weights rules by measured precision, disables noisy rules, learns rules for missed phrases. The admin activates the new version and the extension picks it up automatically. |
| Track detection performance across model versions | ✅ | Per-version precision, recall and F1 per category, stored in `evaluations` and shown in the admin **Rulesets & performance** chart. |
| **Note:** don't auto-trust feedback; validate before adding to the dataset | ✅ | All feedback starts `pending`. Only admin approval adds it to the dataset. |

## Suggested technology stack

| Item | Status | Used |
|---|---|---|
| Frontend HTML, CSS, JavaScript | ✅ | Vanilla HTML/CSS/JS, no build step |
| Chrome Manifest V3 | ✅ | |
| Python FastAPI | ✅ | |
| PostgreSQL / MongoDB | ✅ | PostgreSQL 16 |
| Detection: rule-based / NLP / ML | ✅ | Rule-based, with weights learned from validated data (the PDF says rule-based is acceptable) |
| Optional: LLM explanations | ✅ | Groq (`/api/explain`, "Explain with AI" button) |

## Acceptance criteria (end-to-end workflow)

| # | Step | Status |
|---|---|---|
| 1 | Open a website containing a potential dark pattern | ✅ Demo store "Larkspur Supply" at `/demo/` (6 pages covering all 5 categories plus a clean control page) |
| 2 | Extension identifies and highlights the suspicious element | 🟡 Detection is verified on all demo pages; highlighting in real Chrome is in QA |
| 3 | User views the detection explanation | 🟡 Tooltip, popup reason, "Explain with AI" |
| 4 | User submits feedback | 🟡 API verified; QA is testing the popup flow |
| 5 | Backend stores the feedback | ✅ |
| 6 | Admin reviews and validates the feedback | ✅ |
| 7 | Validated feedback is incorporated into an updated dataset | ✅ |
| 8 | Demonstrate how detection improves | ✅ v1 misses three planted patterns and flags one false positive. After feedback, approval and a build, v2 detects them and drops the false positive. Developer test: **macro F1 0.94 → 0.99**. |

## Expected deliverables

| Deliverable | Status | Where |
|---|---|---|
| Working Chrome extension | 🟡 | `extension/` (QA in progress) |
| Complete source code, clear folder structure | ✅ | GitHub repo |
| Backend APIs and database integration | ✅ | `backend/`, `docker-compose.yml` |
| Dark pattern detection implementation | ✅ | `extension/content/`, `extension/lib/scoring.js`, `backend/app/scoring.py` |
| User feedback functionality | 🟡 | Popup and API (QA in progress) |
| Basic feedback review / admin interface | ✅ | `http://localhost:8000/admin/` |
| Documentation explaining the system architecture | ✅ | `docs/ARCHITECTURE.md` |
| Demonstration video | ❌ | **To record** after QA fixes |

## Submission guidelines

| Guideline | Status | Notes |
|---|---|---|
| Source code in a GitHub repository | 🟡 | Pushed to `AvTe/dark-pattern-detector`. Still **private**; must be made public or shared with reviewers. |
| Setup and execution instructions | 🟡 | README Setup section to be finalised after QA |
| Screenshots of the extension | 🟡 | Being captured by QA into `docs/screenshots/` |
| API documentation | ✅ | `docs/API.md` and Swagger at `/docs` |
| Short demonstration video | ❌ | To record |
| Implemented features, limitations, future improvements | 🟡 | This file. The README summary is added after QA. |

---

## Remaining work

1. **QA results and fixes.** Finish independent testing of the real extension in Chrome (popup, highlights, feedback, picker, offline mode), then fix the reported issues and retest.
2. **Screenshots** of the extension popup, highlights, tooltip and admin pages in `docs/screenshots/`.
3. **README finalisation:** setup steps, feature summary, screenshots, limitations, link to the video.
4. **Reset the database** to a clean state (rules v1 plus the seed dataset) before recording.
5. **Record the demonstration video** of acceptance steps 1–8.
6. **Make the GitHub repository public**, or share it with reviewers.

## Known limitations

- **Rule-based detection.** It relies on English phrasing. Reworded or image-based dark patterns (text inside images) are not detected.
- **Narrow learned rules.** A rule learned from a missed report is a generalized version of that phrase (numbers become `\d+`). It catches the same wording, not semantically similar wording.
- **Top-level page only.** Content inside iframes or closed shadow roots is not scanned.
- **Multi-step checkouts.** Hidden costs are detected on the page where the fee appears. Prices are not compared across checkout steps.
- **Feedback needs the backend.** Detection works offline with cached or bundled rules, but offline feedback is not queued.
- **Simple admin auth.** It uses one shared API key. There are no user accounts or roles.
- **Changing the API address.** A backend address other than `localhost:8000` also needs that host added to `host_permissions` in `manifest.json`.

## Future improvements

- Train a lightweight text classifier (e.g. TF-IDF plus logistic regression) on the validated dataset alongside the rules, and compare the two in the existing evaluation table.
- Track prices across checkout steps to detect hidden costs added late.
- Use the LLM to suggest generalized patterns for missed reports. The admin would still approve each one.
- Queue feedback offline and sync it when the backend is back.
- Scan iframes, and add more languages.
- Admin user accounts with roles, and an audit log of review decisions.
- Deploy the backend so reviewers don't need Docker.
