"""Builds docs/Dark-Pattern-Detector-Technical-Documentation.pdf.

    python docs/pdf/build.py

Pipeline: content.html + diagrams.py + test cases (below) -> body.html -> Chromium PDF (render.mjs, pass 1)
-> read heading page numbers from the PDF -> fill the table of contents -> pass 2 -> prepend the cover -> PDF.
Requires: Node with Playwright (backend/tests/e2e/node_modules), Python with pypdf.
"""

from __future__ import annotations

import html
import json
import re
import subprocess
import sys
from datetime import date
from pathlib import Path

from pypdf import PdfReader, PdfWriter

sys.path.insert(0, str(Path(__file__).parent))
import diagrams  # noqa: E402

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent.parent
OUT_DIR = HERE / "build"
OUT_DIR.mkdir(exist_ok=True)
FINAL = ROOT / "docs" / "Dark-Pattern-Detector-Technical-Documentation.pdf"
FONT = ROOT / "design-system" / "fonts" / "Manrope-Variable.woff2"
DOC_DATE = "2 December 2026"
TITLE = "Dark Pattern Detector"
SUBTITLE = "Technical Documentation"

E = html.escape


# --------------------------------------------------------------------------- test cases
# (id, title, url, steps[], expected[], pass criteria)
TESTS: dict[str, list[tuple]] = {
    "detect": [
        ("TC-01", "Fake Urgency: resetting countdown on the home page", "http://localhost:8000/demo/",
         ["Open the URL and wait about 3 seconds.", "Click the extension icon.",
          "Reload the page, then open the popup again (or click Rescan)."],
         ["Card <b>Fake Urgency</b> “Flash sale ends in 09:5x”, <b>98%</b> on the first-ever scan in this browser profile (99% if a reset was recorded earlier). Reason ends with “The countdown is actively ticking.”",
          "After the reload: <b>99%</b>, and the reason adds “The timer restarted when the page was revisited, so the deadline isn't real.”"],
         "Category is Fake Urgency, confidence ≥ 0.98, and the reset sentence appears after the reload."),
        ("TC-02", "Fake Urgency: product offer timer", "http://localhost:8000/demo/product.html",
         ["Open the URL.", "Open the popup."],
         ["<b>Fake Urgency</b> “Hurry! Offer expires in 04:59:xx”, <b>99%</b>: rules <span class='mono'>ends_in_timer</span> (0.80) + <span class='mono'>sale_ends</span> + <span class='mono'>hurry</span> give 0.96, and the ticking boost reaches the 0.99 cap."],
         "Detected at 0.99. The on-page tag sits on the offer line."),
        ("TC-03", "Scarcity: stock and viewer claims", "http://localhost:8000/demo/ and /demo/product.html",
         ["Open each page and the popup."],
         ["Home: “Only 2 left in stock” <b>88%</b>, “14 people are viewing this right now” <b>75%</b>.",
          "Product: “Selling fast — only 3 left” <b>88%</b>, “23 people bought this in the last hour” <b>78%</b>.",
          "Home: “Almost gone — grab yours before it's too late” is <b>not</b> detected (v1 gap)."],
         "All four detected as Scarcity with the listed values (±0.01). The gap phrase is absent."),
        ("TC-04", "Confirmshaming: newsletter decline link", "http://localhost:8000/demo/",
         ["Open the page and wait for the newsletter modal (about 2.5 s).", "Open the popup (or click Rescan if the popup was already open)."],
         ["<b>Confirmshaming</b> “No thanks, I don't like saving money”, <b>99%</b>. Reason includes “Wording appears on a decline button or link.”",
          "Product page: “Nah, I'd rather pay full price” is <b>not</b> detected (v1 gap)."],
         "Detected at 0.99 with the decline-control sentence."),
        ("TC-05", "Hidden Costs: fees on the final checkout step", "http://localhost:8000/demo/product.html → checkout",
         ["On the product page click <b>Add to cart</b>, then open the cart and click <b>Checkout</b>.",
          "On the account page create an account (any name, email and a password of 8+ characters).",
          "Fill in shipping, click <b>Continue to payment</b>, then <b>Review order</b>.", "Open the popup on step 3 (Review)."],
         ["Cart page before checkout: <b>0 detections</b>, “No risk”.",
          "Review step: <b>Hidden Costs</b> “Convenience fee” <b>85%</b>, “Service fee” <b>75%</b>, “Handling charge” <b>75%</b>. Reason includes “Shown on a cart/checkout page, where extra fees surface late.”",
          "“Payment processing surcharge” is <b>not</b> detected (v1 gap)."],
         "Three Hidden Costs detections only on the review step, with the checkout sentence in the reason."),
        ("TC-06", "Forced Action: sign-up wall without guest option", "http://localhost:8000/demo/account-required.html",
         ["Open the URL (or click Checkout in the cart while signed out).", "Open the popup."],
         ["<b>Forced Action</b> “Create an account to continue checkout” <b>99%</b> and “You must sign up to view your order total.” <b>99%</b>.",
          "Reason includes “No guest checkout option was found on this page.” Risk shows <b>Medium</b>."],
         "Two Forced Action detections at 0.98–0.99 with the no-guest sentence."),
    ],
    "ui": [
        ("TC-07", "Website summary and risk level", "http://localhost:8000/demo/",
         ["Open the popup after the modal has appeared."],
         ["Header “Connected · Rules v1”. Summary: domain <b>localhost</b>, <b>4 patterns detected</b>, <b>High risk</b>.",
          "Bars: Fake Urgency 1, Scarcity 2, Confirmshaming 1, Hidden Costs 0, Forced Action 0."],
         "Counts and risk match. Each card shows category, quoted text, confidence % and bar, and reason."),
        ("TC-08", "Highlights, tooltip and jump-to-element", "http://localhost:8000/demo/product.html",
         ["Hover a highlighted element or its tag.", "Press Tab until a tag is focused.",
          "In the popup, click a card's quoted text."],
         ["The tooltip shows the category, “NN% confidence” and the full reason.",
          "Clicking the card scrolls the page to the element, pulses its outline and shows the tooltip for about 3 s."],
         "The tooltip works with mouse and keyboard. The click scrolls and pulses the right element."),
        ("TC-09", "Highlights on/off", "any demo page",
         ["Popup → settings (sliders icon) → switch <b>Highlight on page</b> off, then on."],
         ["Off: all outlines and tags disappear; the popup list is unchanged. On: they come back."],
         "The setting applies immediately and persists the next time the popup opens."),
        ("TC-10", "Explain with AI", "http://localhost:8000/demo/",
         ["Click <b>Explain</b> on any card."],
         ["With <span class='mono'>GROQ_API_KEY</span> set: an “AI explanation” panel with a short explanation.",
          "Without a key: an error panel saying “AI explanations are not available: GROQ_API_KEY is not configured on the server.”"],
         "Either outcome is handled in the UI with no console errors. The button toggles Explain / Hide."),
        ("TC-11", "Rescan for late content", "http://localhost:8000/demo/",
         ["Reload, then open the popup within 2 seconds (before the modal appears).", "When the modal is visible, click the Rescan icon (↻)."],
         ["First scan: 3 patterns. After Rescan: 4, including the Confirmshaming decline link."],
         "Rescan adds the late-loaded detection."),
        ("TC-12", "Restricted page", "chrome://extensions",
         ["Open the popup on chrome://extensions or the Chrome Web Store."],
         ["The state reads “Can't scan this page”: “Chrome doesn't allow extensions on browser pages or the Chrome Web Store…”"],
         "No error and no scan attempt is shown."),
    ],
    "fp": [
        ("TC-13", "Clean control page (v1)", "http://localhost:8000/demo/clean.html",
         ["Open the page and the popup."],
         ["Exactly <b>1</b> detection: Fake Urgency <b>55%</b> “Order within 2 hours for same-day dispatch” (the known v1 false positive). Risk <b>Low</b>.",
          "Not flagged: “Store hours: 9:00 – 17:00”, “Free returns within 30 days”, “Continue as guest or sign in…”, the plain “Not now” button."],
         "Only the intended false positive is present. A static time is not treated as a countdown."),
        ("TC-14", "Cart with no fees", "http://localhost:8000/demo/cart.html",
         ["Add an item, open the cart and the popup."],
         ["0 detections, “No dark patterns found on this page”, “No risk”."],
         "No false positives on a normal cart."),
        ("TC-15", "Rule negative examples", "terminal",
         ["Run <span class='mono'>node extension/rules/check-rules.mjs</span> from the repository root."],
         ["Every positive phrase matches its category, and every legitimate phrase (recently viewed, own bookings, plain login pages) does not."],
         "The script exits with no failures."),
    ],
    "feedback": [
        ("TC-16", "Correct detection", "http://localhost:8000/demo/",
         ["On the “Only 2 left in stock” card click <b>Correct</b>."],
         ["The card shows “Thanks — marked as correct.” The feedback buttons are disabled, the chosen one is highlighted, and the tooltip says “Feedback already sent”."],
         "Admin → Feedback review shows a pending <b>Correct</b> item with category Scarcity and <span class='mono'>detection_exists: true</span>."),
        ("TC-17", "Incorrect detection (false positive)", "http://localhost:8000/demo/clean.html",
         ["On “Order within 2 hours for same-day dispatch” click <b>Incorrect</b>."],
         ["“Thanks — marked as not a dark pattern.”"],
         "A pending <b>Incorrect</b> item appears. Its default dataset label is “none”."),
        ("TC-18", "Wrong category", "http://localhost:8000/demo/",
         ["On “14 people are viewing this right now” click <b>Wrong category</b>.",
          "Choose a different category (for example Fake Urgency) and click <b>Send</b>."],
         ["“Thanks — suggested “Fake Urgency” instead.” Choosing the same category is impossible; sending without a choice shows “Choose a category first.”"],
         "A pending <b>Wrong category</b> item stores both the detected and the suggested category."),
        ("TC-19", "Report missed pattern (three phrases)", "/demo/, /demo/product.html, checkout review step",
         ["Click <b>Report missed pattern</b>. The banner “Click the element that contains the missed pattern” appears (Esc cancels).",
          "Click “Almost gone — grab yours before it's too late”. The toast says “Selected. Open the Dark Pattern Detector to finish your report.”",
          "Reopen the popup. The form shows the text and the page. Choose <b>Scarcity</b>, optionally comment, and click <b>Send report</b>.",
          "Repeat for “Nah, I'd rather pay full price” → Confirmshaming and “Payment processing surcharge” → Hidden Costs."],
         ["“Thanks — your report was sent for review.” for each."],
         "Three pending <b>Missed</b> items with the picked text, selector and suggested category."),
        ("TC-20", "Duplicate and invalid feedback (API)", "terminal (curl)",
         ["Send the same report twice: <span class='mono'>curl -s -X POST localhost:8000/api/feedback -H \"Content-Type: application/json\" -d '{\"type\":\"missed\",\"suggested_category\":\"scarcity\",\"url\":\"http://localhost:8000/demo/\",\"text\":\"Test phrase for QA\",\"install_id\":\"qa-1\"}'</span>",
          "Send <span class='mono'>\"type\":\"missed\"</span> without <span class='mono'>suggested_category</span>, and a <span class='mono'>javascript:</span> URL."],
         ["First call: 201 with <span class='mono'>\"status\":\"pending\"</span>. Second: <b>409</b> “You already sent this feedback in the last 24 hours.”",
          "Missing field and bad URL: <b>422</b> with a readable <span class='mono'>detail</span>."],
         "Hard checks reject the request and nothing is stored (check the Feedback review list)."),
    ],
    "admin": [
        ("TC-21", "Admin login", "http://localhost:8000/admin/",
         ["Enter a wrong key, then the real <span class='mono'>ADMIN_API_KEY</span>."],
         ["Wrong key: rejected with an error. Real key: Overview with live counts (scans, detections, pending, dataset 112) and “API online · v1 active”."],
         "No dashboard data is visible without the key. All numbers come from the API."),
        ("TC-22", "Review: approve, override and reject", "Admin → Feedback review",
         ["Filter <b>Pending</b>. Open the Incorrect item and <b>Approve</b> (label “Not a dark pattern / none”).",
          "Approve the three Missed items (default labels).",
          "Open the Wrong category item, change the label back to <b>Scarcity</b>, add a note, and approve.",
          "<b>Reject</b> the Correct item, and also reject “Test phrase for QA” from TC-20 if you ran it."],
         ["Statuses update and the pending count in the sidebar drops. An approved item shows “Approved and stored in the dataset. Approved items can't be reviewed again.”"],
         "The approved items are in the dataset with the chosen labels. The rejected item is not."),
        ("TC-23", "Validated dataset", "Admin → Dataset",
         ["Filter by source <b>feedback</b>, then by label."],
         ["The total is 112 + the number of distinct approved texts. Feedback entries show their label and link back to the report."],
         "Only approved feedback appears. Seed and feedback counts are shown per label."),
        ("TC-24", "Detection history", "Admin → Detection history",
         ["Open the page and filter by domain <span class='mono'>localhost</span>."],
         ["Every popup scan is listed with its page, ruleset version and detections."],
         "Scans appear after popup opens. Reopening a page without a countdown in the same tab does not add duplicates. Pages with a ticking timer add a scan each time."),
    ],
    "rules": [
        ("TC-25", "Build a new version", "Admin → Rulesets & performance",
         ["Click <b>Build new version from dataset</b>."],
         ["“Draft v2 built from v1”, with the rule count (57 in the QA run, with exactly the approvals of TC-22) and a changelog that includes “Lowered the weight of rule fake_urgency.order_within … from 0.55 to 0.44” and three “Added rule … learned from validated user feedback …” lines.",
          "Comparison table: P / R / F1 per category for Active v1 and v2, with Δ F1. QA run: macro F1 <b>0.94 → 0.99</b>."],
         "The draft is not served yet (the extension still shows Rules v1). Metrics are stored for both versions."),
        ("TC-26", "Inspect rules", "Admin → Rulesets → View rules",
         ["Open the rules drawer for v2."],
         ["Learned rules have ids like <span class='mono'>hidden_costs.learned_xxxxxxxx</span> and source <span class='mono'>feedback:&lt;id&gt;</span>."],
         "Rules learned from feedback trace to their feedback record. Rules learned from seed examples show source <span class='mono'>seed</span>."),
        ("TC-27", "Activate and verify the improvement", "Admin, then demo pages",
         ["Click <b>Activate</b> on v2 and confirm.", "Reopen the popup on the home, product, checkout review and clean pages."],
         ["Toast “Ruleset v2 is now active.” v1 becomes Archived and the chart shows both versions.",
          "Popup: “Connected · Rules v2”. “Almost gone…” is Scarcity ~75%, “Nah, I'd rather pay full price” is Confirmshaming ~85%, “Payment processing surcharge” is Hidden Costs ~85%, and the clean page has <b>0 detections</b>.",
          "All v1 detections on the other pages are still present."],
         "The three gaps are fixed, the false positive is gone, nothing regressed, and no extension reload was needed."),
        ("TC-28", "Rollback (optional)", "Admin → Rulesets",
         ["Activate v1, check the clean page, then activate v2 again."],
         ["With v1 the clean page shows the 55% detection again. With v2 it disappears."],
         "Any version can be reactivated, and the extension follows the active version."),
    ],
    "offline": [
        ("TC-29", "Offline detection", "http://localhost:8000/demo/product.html",
         ["Run <span class='mono'>docker compose stop api</span>.", "Reload the page and open the popup.",
          "Run <span class='mono'>docker compose start api</span> and reopen the popup."],
         ["Status “Offline · Rules vN (cache)”. Notice: “Backend offline — detection is using the cached rules (vN). Feedback and AI explanations are disabled until http://localhost:8000 is reachable.”",
          "Detections are still listed and highlighted. Feedback and Explain buttons are disabled.", "After the restart: “Connected”."],
         "Detection works with no backend. Feedback cannot be sent while offline."),
        ("TC-30", "Health and dashboard error state", "http://localhost:8000/api/health, /admin/",
         ["With the API running, call the health URL. Then stop the API and use the dashboard."],
         ["Health: <span class='mono'>{\"status\":\"ok\",\"db\":\"ok\"}</span>. Dashboard with the API down: “API offline” and “Couldn't load this. Can't reach the API. Check that the server is running.”"],
         "Errors are shown in the UI, not as blank screens."),
        ("TC-31", "Dark and light mode", "Popup, dashboard, demo store",
         ["Popup: settings → Theme <b>System / Light / Dark</b>.", "Dashboard: theme switch at the top right.",
          "Change the operating-system theme while “System” is selected."],
         ["Every surface switches immediately. Text and category colours stay readable in both themes (contrast was QA-checked)."],
         "The choice persists after reopening. “System” follows the OS setting."),
    ],
    "external": [
        ("TC-32", "Large e-commerce product and cart pages", "any major online store",
         ["Open a product page with stock or delivery badges, and a cart page with fee lines.", "Open the popup; use Rescan after lazy content loads."],
         ["Fee lines named like the rules in Section 4.5 are flagged as Hidden Costs. Stock and viewer badges are flagged as Scarcity. Countdown badges that tick down are flagged as Fake Urgency."],
         "Flags appear on the matching wording only. Prices, ratings and navigation are not flagged."),
        ("TC-33", "Travel or ticket booking flow", "any hotel, flight or event site",
         ["Search, open a result and go as far as the price summary without paying."],
         ["Booking counters (“booked N times today”), “only N rooms left” and booking or service fees may be flagged."],
         "Each flag's reason matches what is on screen. Mark wrong ones as Incorrect."),
        ("TC-34", "Content sites with login walls", "news or social sites with a sign-up wall",
         ["Scroll until a sign-up or login prompt blocks content."],
         ["“Sign up to continue reading” style prompts are flagged as Forced Action. A site's own plain login page is not."],
         "Shows the forced-action rules on real markup."),
        ("TC-35", "Neutral sites (false-positive check)", "https://example.com, a Wikipedia article on an unrelated topic",
         ["Open the popup."],
         ["Usually 0 detections. Note that an article <em>about</em> dark patterns can be flagged, because it quotes the wording."],
         "Record any flag that is not a dark pattern as Incorrect feedback."),
    ],
}


def tests_html(key: str) -> str:
    out = []
    for tid, title, url, steps, expected, crit in TESTS[key]:
        out.append(
            f'<div class="tc"><div class="tc-head"><span class="tc-id">{tid}</span><span class="tc-title">{E(title)}</span></div>'
            f'<table class="tc-body"><tr><th>URL</th><td class="mono-s">{E(url)}</td></tr>'
            f'<tr><th>Steps</th><td><ol>{"".join(f"<li>{s}</li>" for s in steps)}</ol></td></tr>'
            f'<tr><th>Expected</th><td><ul>{"".join(f"<li>{x}</li>" for x in expected)}</ul></td></tr>'
            f'<tr><th>Pass if</th><td>{crit}</td></tr></table></div>'
        )
    return "\n".join(out)


# --------------------------------------------------------------------------- screenshots
# (group heading, [(file, caption, layout)]); layout: wide | pair | popup
SHOTS = [
    ("9.1 Chrome extension interface", [
        ("extension-popup-light.png", "Popup on the demo home page (v1, light): website summary, risk level and category bars.", "popup"),
        ("extension-popup-dark.png", "The same popup in dark mode.", "popup"),
        ("extension-settings-light.png", "Settings: API base URL, theme, highlight toggle, install id.", "popup"),
        ("extension-popup-restricted.png", "Restricted page state (Chrome internal page).", "popup"),
    ]),
    ("9.2 Detection results and highlighted elements", [
        ("page-highlights.png", "Demo home page with v1 highlights: countdown, stock and viewer claims.", "wide"),
        ("page-highlights-modal.png", "Newsletter modal: the shaming decline link flagged as Confirmshaming.", "wide"),
        ("page-highlights-product.png", "Product page with v2 highlights, including the learned Confirmshaming phrase.", "wide"),
        ("demo-checkout-fees.png", "Checkout review step: fee lines flagged as Hidden Costs (v1).", "wide"),
    ]),
    ("9.3 Explanation and feedback", [
        ("extension-explain-ai.png", "“Explain” opens an AI explanation from the backend (Groq).", "popup"),
        ("extension-report-missed.png", "Report missed pattern: the picked text, category choice and optional comment.", "popup"),
        ("extension-popup-detections-light.png", "Detection cards with feedback actions (Correct, Incorrect, Wrong category).", "popup"),
        ("extension-popup-offline.png", "Backend offline: detection continues with cached rules and feedback is disabled.", "popup"),
    ]),
    ("9.4 Admin dashboard", [
        ("admin-login.png", "Admin sign-in with the API key.", "wide"),
        ("admin-overview-dark.png", "Overview: live totals, detections by category, feedback by type and day, top domains.", "wide"),
        ("admin-history.png", "Detection history: every scan with its detections and ruleset version.", "wide"),
    ]),
    ("9.5 Feedback review and validated dataset", [
        ("admin-feedback-review.png", "Feedback review: filters, detail drawer, soft flags, label override and admin note.", "wide"),
        ("admin-dataset.png", "Validated dataset: seed and approved feedback entries with counts by label.", "wide"),
    ]),
    ("9.6 Ruleset management and performance comparison", [
        ("admin-rulesets-before.png", "Rulesets before the build: v1 active.", "wide"),
        ("admin-rulesets-build.png", "Draft v2: changelog generated from the dataset.", "wide"),
        ("admin-rules-drawer.png", "Rules drawer: learned rules with their feedback source.", "wide"),
        ("admin-activate-confirm.png", "Activation confirmation.", "wide"),
        ("admin-rulesets-performance.png", "v1 vs v2 per category and macro P / R / F1, version list and performance chart (recorded QA run).", "wide"),
        ("page-highlights-v2-checkout.png", "After activation: v2 flags the previously missed “Payment processing surcharge”.", "wide"),
        ("extension-popup-clean-after.png", "After activation: the clean control page has 0 detections under v2.", "popup"),
    ]),
    ("9.7 Dark and light modes, responsive and error states", [
        ("admin-overview-light.png", "Admin overview in light mode.", "wide"),
        ("admin-rulesets-light.png", "Rulesets page in light mode.", "wide"),
        ("admin-mobile-feedback.png", "Feedback review on a 390 px wide screen (responsive layout).", "popup"),
        ("admin-error-state.png", "Dashboard error state with the API stopped.", "wide"),
    ]),
]


def shots_html() -> str:
    n = 0
    out = []
    for heading, items in SHOTS:
        hid = "shots-" + heading.split()[0].replace(".", "-")
        out.append(f'<h2 id="{hid}">{E(heading)}</h2>')
        popups = [i for i in items if i[2] == "popup"]
        wides = [i for i in items if i[2] == "wide"]
        for f, cap, _ in wides:
            n += 1
            out.append(f'<figure class="shot wide"><img src="../screenshots/{f}" alt="{E(cap)}">'
                       f'<figcaption><b>Figure 9.{n}</b> {E(cap)}</figcaption></figure>')
        for i in range(0, len(popups), 2):
            cells = []
            for f, cap, _ in popups[i:i + 2]:
                n += 1
                cells.append(f'<figure class="shot popup"><div class="crop"><img src="../screenshots/{f}" alt="{E(cap)}"></div>'
                             f'<figcaption><b>Figure 9.{n}</b> {E(cap)}</figcaption></figure>')
            out.append(f'<div class="shot-row">{"".join(cells)}</div>')
    return "\n".join(out)


# --------------------------------------------------------------------------- traceability
TRACE = [
    ("Task 1", "Chrome extension using Manifest V3", "extension/manifest.json", "§3.2"),
    ("Task 1", "Scan the currently active webpage", "popup.js scanTab(), activeTab + scripting", "§3.3, TC-01"),
    ("Task 1", "Extract relevant text and UI elements from the DOM", "content.js collectCandidates()", "§3.4"),
    ("Task 1", "Display detected dark patterns in the popup", "popup.js renderMain()", "TC-07"),
    ("Task 2", "Fake Urgency (misleading countdown timers)", "12 rules + ticking, reset and bare-timer checks", "§4.2, TC-01/02"),
    ("Task 2", "Scarcity (misleading stock messages)", "13 rules", "§4.3, TC-03"),
    ("Task 2", "Confirmshaming (manipulative opt-out)", "8 rules + decline-control boost", "§4.4, TC-04"),
    ("Task 2", "Hidden Costs (charges revealed at checkout)", "8 rules + checkout-context boost", "§4.5, TC-05"),
    ("Task 2", "Forced Action (unnecessary registration)", "8 rules + no-guest boost", "§4.6, TC-06"),
    ("Task 2", "Show category, text, confidence, reason", "Popup card, on-page tag and tooltip", "TC-07, TC-08"),
    ("Task 3", "Highlight suspicious elements", "Closed Shadow DOM overlay", "§4.7, TC-08/09"),
    ("Task 3", "View the reason behind each detection", "Tooltip, card reason, Explain (AI)", "TC-08, TC-10"),
    ("Task 3", "Website-level summary", "Popup summary: counts and risk level", "§3.5, TC-07"),
    ("Task 4", "Correct / Incorrect / Wrong category / Missed", "Popup buttons, element picker", "§5.1, TC-16–19"),
    ("Task 4", "Store feedback with detection metadata", "feedback table", "§5.1, §6.4"),
    ("Task 5", "Receive detection information", "POST /api/scans", "§6.1"),
    ("Task 5", "Submit user feedback", "POST /api/feedback", "§6.1, TC-20"),
    ("Task 5", "Retrieve feedback records", "GET /api/feedback", "§6.1"),
    ("Task 5", "Maintain detection history", "scans + detections, GET /api/scans", "TC-24"),
    ("Task 5", "Support feedback validation", "422 / 409 / 429, soft flags, admin review", "§5.2, TC-20/22"),
    ("Task 5", "FastAPI + PostgreSQL", "backend/app, postgres:16", "§2.1"),
    ("Task 6", "Collect and store feedback", "Extension → API → feedback table", "§3.7"),
    ("Task 6", "Administrator reviews feedback", "Dashboard → Feedback review", "§5.3, TC-22"),
    ("Task 6", "Validated feedback → structured dataset", "dataset_entries on approval", "TC-23"),
    ("Task 6", "Use dataset to improve detection", "Build: re-weight, disable, learn", "§5.5, TC-25"),
    ("Task 6", "Track performance across versions", "evaluations table, comparison and chart", "§5.6, TC-25/27"),
    ("Task 6", "No automatic trust of feedback", "pending → admin approval only", "§5.4"),
    ("Accept. 1–3", "Open site, detect and highlight, view explanation", "Demo store", "TC-01–08"),
    ("Accept. 4–5", "Submit feedback, backend stores it", "", "TC-16–20"),
    ("Accept. 6–7", "Admin validates, dataset updated", "", "TC-22, TC-23"),
    ("Accept. 8", "Demonstrate improvement", "v1 → v2, macro F1 0.938 → 0.994", "§5.6, TC-27"),
    ("Deliverable", "Extension, source, backend, admin UI, architecture docs, screenshots, API docs", "Repository, /docs Swagger, this document", "§2–§9"),
    ("Deliverable", "Demonstration video", "Recorded separately", "—"),
]


def trace_html() -> str:
    rows = "".join(
        f"<tr><td>{E(a)}</td><td>{E(b)}</td><td class='mono-s'>{E(c)}</td><td>{E(d)}</td></tr>" for a, b, c, d in TRACE
    )
    return ('<table class="grid trace"><thead><tr><th style="width:12%">Source</th><th style="width:36%">Requirement</th>'
            f'<th>Implementation</th><th style="width:15%">Where verified</th></tr></thead><tbody>{rows}</tbody></table>')


def rules_html() -> str:
    doc = json.loads((ROOT / "extension" / "rules" / "default.json").read_text(encoding="utf-8"))
    order = list(diagrams.CAT)
    rules = sorted(doc["rules"], key=lambda r: (order.index(r["category"]), -r["weight"], r["id"]))
    out, cur = [], None
    for r in rules:
        if r["category"] != cur:
            cur = r["category"]
            name = diagrams.CAT[cur][0]
            out.append(f'<tr class="grp"><td colspan="3">{E(name)}</td></tr>')
        out.append(
            f"<tr><td class='mono-s'>{E(r['id'])}<div class='why'>{E(r['reason'])}</div></td>"
            f"<td class='c'>{r['weight']:.2f}</td><td class='pat'>{E(r['pattern'])}</td></tr>"
        )
    return ('<table class="grid rulesall"><thead><tr><th style="width:36%">Rule id and reason</th><th style="width:7%" class="c">Weight</th>'
            f'<th>Pattern</th></tr></thead><tbody>{"".join(out)}</tbody></table>')


# --------------------------------------------------------------------------- CSS
def font_face(url: str) -> str:
    return (f'@font-face{{font-family:"Manrope";src:url("{url}") format("woff2");font-weight:200 800;font-style:normal;}}')


CSS = r"""
:root{--ink:#373C37;--ink2:#5D625D;--muted:#7A7F7A;--lime:#D4FF52;--limed:#8FB300;--paper:#F3F3F1;--line:#CCCCC7;--line2:#E4E4E0;
 --fu:#cf2f3a;--sc:#c08a00;--cs:#d6409f;--hc:#1a9fd8;--fa:#6236c9;}
@page{size:A4;}
*{box-sizing:border-box;}
html{-webkit-print-color-adjust:exact;print-color-adjust:exact;}
body{margin:0;font-family:"Manrope",sans-serif;color:var(--ink);font-size:9.4pt;line-height:1.55;font-weight:450;
 font-feature-settings:"kern" 1;text-rendering:geometricPrecision;}
.mono,.mono-s,code,pre{font-family:Consolas,"JetBrains Mono","Courier New",monospace;}
.mono{font-size:.92em;color:#2A2E2A;}
.mono-s{font-family:Consolas,"Courier New",monospace;font-size:8pt;word-break:break-all;}
p{margin:0 0 7pt;}
b,strong{font-weight:700;}
a{color:inherit;text-decoration:none;}
ul,ol{margin:0 0 8pt;padding-left:15pt;}
li{margin:0 0 2.5pt;}
.muted{color:var(--muted);} .small{font-size:8.2pt;}
.eyebrow{font-size:7.6pt;font-weight:800;letter-spacing:.16em;text-transform:uppercase;color:var(--ink2);margin:0 0 6pt;
 display:flex;align-items:center;gap:8pt;}
.eyebrow::before{content:"";width:18pt;height:4pt;border-radius:2pt;background:var(--lime);display:inline-block;}
h1{position:relative;font-size:25pt;line-height:1.12;font-weight:300;letter-spacing:-.02em;margin:0 0 10pt;color:var(--ink);}
h2{font-size:13pt;font-weight:650;letter-spacing:-.01em;margin:16pt 0 6pt;color:var(--ink);break-after:avoid;position:relative;}
h2.plain{margin-top:0;}
h3{font-size:10.2pt;font-weight:750;margin:12pt 0 4pt;break-after:avoid;}
.lead{font-size:11pt;line-height:1.5;color:var(--ink2);font-weight:400;margin-bottom:14pt;padding-bottom:12pt;border-bottom:1px solid var(--line);}
.chapter{break-before:page;}
.docinfo{break-before:page;}
.mk{position:absolute;left:0;top:0;font-size:2px;color:rgba(255,255,255,0.01);white-space:nowrap;}
table{border-collapse:collapse;width:100%;margin:4pt 0 10pt;font-size:8.5pt;line-height:1.45;}
.grid th,.grid td{border-bottom:1px solid var(--line2);padding:4.5pt 6pt;vertical-align:top;text-align:left;}
.grid thead th{background:var(--ink);color:#fff;font-weight:650;font-size:7.8pt;letter-spacing:.02em;border-bottom:none;}
.grid thead th:first-child{border-top-left-radius:5pt;} .grid thead th:last-child{border-top-right-radius:5pt;}
.grid tbody tr:nth-child(even) td{background:#FAFAF8;}
.grid tbody th{background:var(--paper);font-weight:700;}
.grid tr{break-inside:avoid;}
.kv th{width:22%;text-align:left;font-weight:700;padding:4pt 8pt 4pt 0;vertical-align:top;color:var(--ink2);border-bottom:1px solid var(--line2);}
.kv td{padding:4pt 0;border-bottom:1px solid var(--line2);}
.c{text-align:center !important;} .b{font-weight:750;}
.up{color:#3B7A00;font-weight:750;}
.metrics td,.metrics th{padding:4pt 5pt;}
.metrics thead tr:nth-child(2) th{background:#4A4F4A;}
.metrics tr.total td{background:var(--paper) !important;font-weight:750;border-top:1.5px solid var(--ink);}
.ok{display:inline-block;background:var(--lime);color:var(--ink);font-weight:750;font-size:7.5pt;padding:1pt 6pt;border-radius:8pt;}
.warn{display:inline-block;background:var(--paper);border:1px solid var(--line);font-weight:700;font-size:7.5pt;padding:0 6pt;border-radius:8pt;}
.cat{display:inline-flex;align-items:center;gap:4pt;font-weight:700;white-space:nowrap;}
.cat::before{content:"";width:6pt;height:6pt;border-radius:50%;background:currentColor;}
.cat.fu{color:var(--fu);} .cat.sc{color:var(--sc);} .cat.cs{color:var(--cs);} .cat.hc{color:var(--hc);} .cat.fa{color:var(--fa);}
.catcard{border:1px solid var(--line);border-left:4pt solid var(--ink);border-radius:6pt;padding:8pt 11pt 3pt;margin:4pt 0 10pt;background:#fff;break-inside:avoid;}
.catcard.fu{border-left-color:var(--fu);} .catcard.sc{border-left-color:var(--sc);} .catcard.cs{border-left-color:var(--cs);}
.catcard.hc{border-left-color:var(--hc);} .catcard.fa{border-left-color:var(--fa);}
.rules td{font-size:8.2pt;}
.note{background:var(--paper);border-left:4pt solid var(--lime);padding:8pt 11pt;border-radius:0 6pt 6pt 0;margin:8pt 0 12pt;break-inside:avoid;}
pre.code{background:var(--paper);border:1px solid var(--line2);border-radius:6pt;padding:8pt 10pt;font-size:7.7pt;line-height:1.45;
 white-space:pre-wrap;word-break:break-word;margin:4pt 0 10pt;break-inside:avoid;color:#2A2E2A;}
pre.tree{font-size:7.6pt;}
ol.steps{counter-reset:s;list-style:none;padding-left:0;}
ol.steps>li{counter-increment:s;position:relative;padding-left:22pt;margin-bottom:5pt;}
ol.steps>li::before{content:counter(s);position:absolute;left:0;top:.5pt;width:14pt;height:14pt;border-radius:50%;background:var(--ink);color:var(--lime);
 font-weight:800;font-size:7.5pt;text-align:center;line-height:14pt;}
figure{margin:8pt 0 12pt;break-inside:avoid;}
figure.fig{border:1px solid var(--line2);border-radius:8pt;padding:10pt 10pt 6pt;background:#fff;}
svg.diagram{width:100%;height:auto;display:block;}
figcaption{font-size:7.8pt;color:var(--ink2);margin-top:6pt;line-height:1.4;}
figcaption b{color:var(--ink);}
.shot img{display:block;width:100%;border:1px solid var(--line);border-radius:6pt;}
.shot.wide img{max-height:100mm;object-fit:cover;object-position:top;}
.shot-row{display:flex;gap:12pt;break-inside:avoid;margin:6pt 0 10pt;}
.shot.popup{flex:1;margin:0;}
.shot.popup .crop{height:118mm;overflow:hidden;border:1px solid var(--line);border-radius:8pt;background:#0f0f11;}
.shot.popup .crop img{display:block;border:none;border-radius:0;width:100%;height:auto;}
.tc{border:1px solid var(--line);border-radius:7pt;margin:0 0 9pt;break-inside:avoid;overflow:hidden;}
.tc-head{background:var(--ink);color:#fff;padding:5pt 9pt;display:flex;gap:8pt;align-items:center;}
.tc-id{background:var(--lime);color:var(--ink);font-weight:800;font-size:7.6pt;padding:1pt 6pt;border-radius:7pt;}
.tc-title{font-weight:650;font-size:9pt;}
.tc-body{margin:0;font-size:8.3pt;}
.tc-body th{width:15%;text-align:left;vertical-align:top;padding:4pt 8pt;background:var(--paper);font-weight:700;color:var(--ink2);border-bottom:1px solid var(--line2);}
.tc-body td{padding:4pt 8pt;border-bottom:1px solid var(--line2);}
.tc-body tr:last-child th,.tc-body tr:last-child td{border-bottom:none;}
.tc-body ol,.tc-body ul{margin:0;padding-left:12pt;}
.tc-body li{margin:0 0 1.5pt;}
.trace td{font-size:8pt;}
.rulesall td{font-size:7.6pt;padding:3.5pt 5pt;}
.rulesall .why{font-family:"Manrope",sans-serif;font-size:7.3pt;color:var(--muted);word-break:normal;margin-top:1.5pt;}
.rulesall .pat{font-family:Consolas,"Courier New",monospace;font-size:7.2pt;word-break:break-all;color:#2A2E2A;}
.rulesall tr.grp td{background:var(--paper) !important;font-weight:800;font-size:8pt;letter-spacing:.02em;border-top:1.5px solid var(--ink);}
/* TOC */
.toc-title{margin-bottom:14pt;}
.toc{columns:1;}
.toc a{display:flex;align-items:baseline;gap:6pt;color:var(--ink);}
.toc .l1{font-weight:750;font-size:10pt;margin:8pt 0 2pt;padding-top:6pt;border-top:1px solid var(--line2);}
.toc .l1 .n{display:inline-block;min-width:22pt;color:var(--ink2);font-weight:800;}
.toc .l2{font-size:8.6pt;margin:0 0 1.2pt 22pt;color:var(--ink2);}
.toc .dots{flex:1;border-bottom:1px dotted #B5B8B3;transform:translateY(-3pt);}
.toc .pg{font-variant-numeric:tabular-nums;min-width:16pt;text-align:right;font-weight:650;}
"""

COVER_CSS = r"""
@page{size:A4;margin:0;}
html,body{margin:0;height:100%;}
body{font-family:"Manrope",sans-serif;-webkit-print-color-adjust:exact;print-color-adjust:exact;}
.cover{width:210mm;height:297mm;background:#373C37;color:#fff;position:relative;overflow:hidden;padding:24mm 22mm;box-sizing:border-box;}
.top{display:flex;justify-content:space-between;font-size:8.5pt;letter-spacing:.14em;text-transform:uppercase;color:#C9CCC7;font-weight:700;}
.bar{width:34mm;height:2.2mm;background:#D4FF52;border-radius:1.1mm;margin:52mm 0 9mm;}
h1{font-size:46pt;font-weight:300;line-height:1.02;letter-spacing:-.03em;margin:0 0 6mm;}
.sub{font-size:16pt;font-weight:400;color:#E4E6E1;margin:0 0 4mm;line-height:1.3;}
.desc{font-size:10.5pt;color:#BFC3BD;max-width:135mm;line-height:1.55;font-weight:400;}
.loop{display:flex;gap:2.4mm;margin-top:16mm;flex-wrap:wrap;}
.loop span{font-size:8pt;font-weight:700;border:1px solid rgba(255,255,255,.28);border-radius:20pt;padding:2.2mm 3.6mm;color:#E9EBE6;}
.loop span.on{background:#D4FF52;border-color:#D4FF52;color:#373C37;}
.meta{position:absolute;left:22mm;right:22mm;bottom:22mm;display:grid;grid-template-columns:repeat(4,1fr);gap:6mm;
 border-top:1px solid rgba(255,255,255,.22);padding-top:6mm;}
.meta div{font-size:9pt;color:#fff;font-weight:600;line-height:1.4;}
.meta small{display:block;font-size:7pt;letter-spacing:.14em;text-transform:uppercase;color:#A9ADA7;font-weight:700;margin-bottom:1.5mm;}
"""


def cover_html(font_url: str) -> str:
    steps = ["Detect", "Feedback", "Validate", "Dataset", "Build", "Evaluate", "Activate"]
    chips = "".join(f'<span class="{"on" if s == "Validate" else ""}">{s}</span>' for s in steps)
    return f"""<!doctype html><html><head><meta charset="utf-8"><title>{TITLE}: {SUBTITLE}</title>
<style>{font_face(font_url)}{COVER_CSS}</style></head><body><div class="cover">
<div class="top"><span>Prepared for emagine</span><span>Chrome Extension Developer Assessment</span></div>
<div class="bar"></div>
<h1>{TITLE}</h1>
<p class="sub">{SUBTITLE}<br>Chrome extension with a validated feedback loop</p>
<p class="desc">Architecture, detection methodology, feedback-driven improvement, backend and database design, setup, and a complete testing guide for the Technical Lead and engineering team.</p>
<div class="loop">{chips}</div>
<div class="meta">
 <div><small>Author</small>Amit Vishwakarma</div>
 <div><small>Version</small>1.0</div>
 <div><small>Date</small>{DOC_DATE}</div>
 <div><small>Audience</small>Technical Lead,<br>engineering team</div>
</div></div></body></html>"""


def overlay_html(font_url: str, total: int) -> str:
    """One transparent A4 page per body page carrying the running header and footer in Manrope.
    Chromium's headerTemplate cannot load web fonts, so headers are merged onto the pages afterwards."""
    pages = []
    for i in range(1, total + 1):
        pages.append(
            f'<div class="pg"><div class="hd"><span><i></i><b>{TITLE}</b> &nbsp;·&nbsp; {SUBTITLE}</span>'
            f'<span>Prepared for emagine</span></div>'
            f'<div class="ft"><span>Amit Vishwakarma &nbsp;·&nbsp; Version 1.0 &nbsp;·&nbsp; {DOC_DATE}</span>'
            f'<span>Page <b>{i}</b> of {total}</span></div></div>')
    css = (font_face(font_url) +
           "@page{size:A4;margin:0;}html,body{margin:0;background:transparent;}"
           "body{font-family:'Manrope',sans-serif;-webkit-print-color-adjust:exact;print-color-adjust:exact;}"
           ".pg{width:210mm;height:297mm;position:relative;break-after:page;overflow:hidden;}"
           ".hd,.ft{position:absolute;left:18mm;right:18mm;display:flex;justify-content:space-between;align-items:center;"
           "font-size:7.2pt;color:#7A7F7A;letter-spacing:.02em;}"
           ".hd{top:9mm;padding-bottom:2.2mm;border-bottom:0.6pt solid #E4E4E0;}.ft{bottom:8mm;}"
           ".hd b,.ft b{color:#373C37;font-weight:700;}"
           ".hd i{display:inline-block;width:5pt;height:5pt;border-radius:50%;background:#D4FF52;"
           "border:0.6pt solid #8FB300;margin-right:5pt;vertical-align:middle;}")
    return f'<!doctype html><html><head><meta charset="utf-8"><style>{css}</style></head><body>{"".join(pages)}</body></html>'


# --------------------------------------------------------------------------- assembly
HEAD_RE = re.compile(r'<h([12]) id="([^"]+)">(.*?)</h\1>', re.S)


def collect_headings(body: str) -> list[tuple[int, str, str]]:
    out = []
    for lvl, hid, text in HEAD_RE.findall(body):
        if hid in ("toc",):
            continue
        out.append((int(lvl), hid, re.sub(r"<[^>]+>", "", text).strip()))
    return out


def add_markers(body: str, heads: list[tuple[int, str, str]]) -> str:
    def rep(m):
        lvl, hid, text = m.group(1), m.group(2), m.group(3)
        idx = next((i for i, h in enumerate(heads) if h[1] == hid), None)
        if idx is None:
            return m.group(0)
        return f'<h{lvl} id="{hid}"><span class="mk">QZ{idx:03d}ZQ</span>{text}</h{lvl}>'
    return HEAD_RE.sub(rep, body)


def toc_html(heads, pages: dict[str, int]) -> str:
    rows = []
    sec_no = {"s1": "01", "s2": "02", "s3": "03", "s4": "04", "s5": "05", "s6": "06", "s7": "07", "s8": "08", "s9": "09",
              "s10": "10", "sA": "A", "sB": "B", "sC": "C"}
    chapter_of = {}
    for lvl, hid, text in heads:
        pg = pages.get(hid, 0)
        pgs = f"{pg}" if pg else "00"
        if lvl == 1:
            rows.append(f'<a class="l1" href="#{hid}"><span><span class="n">{{N:{hid}}}</span>{E(text)}</span>'
                        f'<span class="dots"></span><span class="pg">{pgs}</span></a>')
        else:
            rows.append(f'<a class="l2" href="#{hid}"><span>{E(text)}</span><span class="dots"></span><span class="pg">{pgs}</span></a>')
    out = "\n".join(rows)
    # number chapters by order
    chapters = [h for h in heads if h[0] == 1]
    labels = ["01", "02", "03", "04", "05", "06", "07", "08", "09", "10", "A", "B", "C"]
    for (lvl, hid, _), lab in zip(chapters, labels):
        out = out.replace(f"{{N:{hid}}}", lab)
    del sec_no, chapter_of
    return f'<nav class="toc">{out}</nav>'


def assemble(content: str, toc: str, font_url: str) -> str:
    body = re.sub(r"<!--.*?-->", "", content, flags=re.S)
    body = body.replace("{{toc}}", toc).replace("{{date}}", DOC_DATE)
    for name, fn in diagrams.ALL.items():
        body = body.replace(f"{{{{fig:{name}}}}}", fn())
    for key in TESTS:
        body = body.replace(f"{{{{tests:{key}}}}}", tests_html(key))
    body = body.replace("{{shots}}", shots_html()).replace("{{trace}}", trace_html()).replace("{{rules_table}}", rules_html())
    body = body.replace('src="../screenshots/', 'src="../../screenshots/')  # html is written to docs/pdf/build/
    left = re.findall(r"\{\{[^}]+\}\}", body)
    if left:
        raise SystemExit(f"Unreplaced placeholders: {left}")
    return (f'<!doctype html><html lang="en"><head><meta charset="utf-8"><title>{TITLE}: {SUBTITLE}</title>'
            f"<style>{font_face(font_url)}{CSS}</style></head><body>{body}</body></html>")


def render(html_path: Path, pdf_path: Path, header=None, footer=None, margins="0,0,0,0"):
    args = ["node", str(HERE / "render.mjs"), str(html_path), str(pdf_path)]
    hf = []
    for i, t in enumerate((header, footer)):
        if t is None:
            hf.append("-")
        else:
            p = OUT_DIR / f"hf{i}.html"
            p.write_text(t, encoding="utf-8")
            hf.append(str(p))
    subprocess.run(args + hf + [margins], check=True)


def page_map(pdf: Path, n: int) -> dict[int, int]:
    found = {}
    for pno, page in enumerate(PdfReader(str(pdf)).pages, start=1):
        txt = page.extract_text() or ""
        for m in re.finditer(r"QZ(\d{3})ZQ", txt.replace(" ", "")):
            found.setdefault(int(m.group(1)), pno)
    missing = [i for i in range(n) if i not in found]
    if missing:
        print(f"warning: no page found for headings {missing}")
    return found


def main():
    content = (HERE / "content.html").read_text(encoding="utf-8")
    font_rel = "../../../design-system/fonts/Manrope-Variable.woff2"  # relative to build/
    heads = collect_headings(content)
    marked = add_markers(content, heads)
    header = footer = None
    margins = "21mm,18mm,18mm,18mm"

    # pass 1: placeholder page numbers
    body1 = OUT_DIR / "body.html"
    body1.write_text(assemble(marked, toc_html(heads, {}), font_rel), encoding="utf-8")
    render(body1, OUT_DIR / "pass1.pdf", header, footer, margins)
    found = page_map(OUT_DIR / "pass1.pdf", len(heads))
    pages = {heads[i][1]: p for i, p in found.items()}

    # pass 2: real page numbers (TOC length is unchanged, so pagination is stable)
    body1.write_text(assemble(marked, toc_html(heads, pages), font_rel), encoding="utf-8")
    render(body1, OUT_DIR / "body.pdf", header, footer, margins)
    check = page_map(OUT_DIR / "body.pdf", len(heads))
    drift = [heads[i][2] for i, p in check.items() if found.get(i) != p]
    if drift:
        raise SystemExit(f"Pagination changed between passes for: {drift}")

    # final body without the invisible heading markers (they are absolutely positioned, so layout is identical)
    n_marked = len(PdfReader(str(OUT_DIR / "body.pdf")).pages)
    body1.write_text(assemble(content, toc_html(heads, pages), font_rel), encoding="utf-8")
    render(body1, OUT_DIR / "body.pdf", header, footer, margins)
    if len(PdfReader(str(OUT_DIR / "body.pdf")).pages) != n_marked:
        raise SystemExit("Removing heading markers changed the page count")

    # cover
    cover = OUT_DIR / "cover.html"
    cover.write_text(cover_html(font_rel), encoding="utf-8")
    render(cover, OUT_DIR / "cover.pdf")

    # running header / footer overlay
    total_body = len(PdfReader(str(OUT_DIR / "body.pdf")).pages)
    ov = OUT_DIR / "overlay.html"
    ov.write_text(overlay_html(font_rel, total_body), encoding="utf-8")
    render(ov, OUT_DIR / "overlay.pdf")
    body_r = PdfReader(str(OUT_DIR / "body.pdf"))
    ov_r = PdfReader(str(OUT_DIR / "overlay.pdf"))
    if len(ov_r.pages) != total_body:
        raise SystemExit(f"Overlay has {len(ov_r.pages)} pages, body has {total_body}")
    stamped = PdfWriter(clone_from=body_r)
    for page, over in zip(stamped.pages, ov_r.pages):
        page.merge_page(over, over=True)
    with open(OUT_DIR / "body-stamped.pdf", "wb") as f:
        stamped.write(f)

    writer = PdfWriter()
    writer.append(str(OUT_DIR / "cover.pdf"), import_outline=False)
    writer.append(str(OUT_DIR / "body-stamped.pdf"))
    writer.add_metadata({"/Title": f"{TITLE}: {SUBTITLE}", "/Author": "Amit Vishwakarma",
                         "/Subject": "Chrome Extension Developer Assessment: Dark Pattern Detection with Feedback Loop",
                         "/Keywords": "Chrome extension, Manifest V3, dark patterns, FastAPI, PostgreSQL, feedback loop"})
    writer.page_mode = "/UseOutlines"
    with open(FINAL, "wb") as f:
        writer.write(f)
    total = len(PdfReader(str(FINAL)).pages)
    print(f"Wrote {FINAL} ({total} pages; {len(heads)} headings located)")


if __name__ == "__main__":
    main()
