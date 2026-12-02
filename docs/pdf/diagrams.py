"""SVG diagrams for the technical documentation PDF.

Every diagram is drawn from the actual implementation (see the file references in
each function's docstring). Palette follows emagine.org: ink #373C37, lime #D4FF52,
paper #F3F3F1, line #CCCCC7. Category colours come from design-system/tokens.css (light theme).
"""

from __future__ import annotations

from html import escape

INK = "#373C37"
INK_2 = "#5D625D"
MUTED = "#7A7F7A"
LIME = "#D4FF52"
LIME_DARK = "#8FB300"
PAPER = "#F3F3F1"
LINE = "#CCCCC7"
WHITE = "#FFFFFF"
RED = "#B3261E"

CAT = {
    "fake_urgency": ("Fake Urgency", "#cf2f3a"),
    "scarcity": ("Scarcity", "#c08a00"),
    "confirmshaming": ("Confirmshaming", "#d6409f"),
    "hidden_costs": ("Hidden Costs", "#1a9fd8"),
    "forced_action": ("Forced Action", "#6236c9"),
}

FONT = "Manrope, sans-serif"


class Svg:
    def __init__(self, w: int, h: int, title: str):
        self.w, self.h, self.title = w, h, title
        self.parts: list[str] = []

    # -- primitives -------------------------------------------------------
    def text(self, x, y, s, size=11, weight=500, fill=INK, anchor="start", italic=False, family=FONT):
        style = ' font-style="italic"' if italic else ""
        self.parts.append(
            f'<text x="{x}" y="{y}" font-family="{family}" font-size="{size}" font-weight="{weight}" '
            f'fill="{fill}" text-anchor="{anchor}"{style}>{escape(s)}</text>'
        )

    def mono(self, x, y, s, size=9.5, fill=INK, anchor="start", weight=500):
        self.text(x, y, s, size=size, fill=fill, anchor=anchor, weight=weight,
                  family="'JetBrains Mono', Consolas, monospace")

    def rect(self, x, y, w, h, fill=WHITE, stroke=LINE, r=10, sw=1, dash=None):
        d = f' stroke-dasharray="{dash}"' if dash else ""
        self.parts.append(
            f'<rect x="{x}" y="{y}" width="{w}" height="{h}" rx="{r}" fill="{fill}" stroke="{stroke}" stroke-width="{sw}"{d}/>'
        )

    def line(self, pts, color=INK_2, sw=1.3, arrow=True, dash=None, both=False):
        d = " ".join(f"{'M' if i == 0 else 'L'}{x},{y}" for i, (x, y) in enumerate(pts))
        m = ' marker-end="url(#ah)"' if arrow else ""
        if both:
            m += ' marker-start="url(#ahs)"'
        ds = f' stroke-dasharray="{dash}"' if dash else ""
        self.parts.append(f'<path d="{d}" fill="none" stroke="{color}" stroke-width="{sw}"{ds}{m}/>')

    def label(self, x, y, s, size=9, fill=INK_2, bg=WHITE, anchor="middle", weight=600):
        # label with a background pill so it stays readable over lines
        wpx = len(s) * size * 0.56 + 10
        x0 = x - wpx / 2 if anchor == "middle" else (x if anchor == "start" else x - wpx)
        self.rect(x0, y - size - 2, wpx, size + 7, fill=bg, stroke="none", r=4)
        tx = x if anchor == "middle" else (x0 + 5 if anchor == "start" else x - 5)
        self.text(tx, y + 1, s, size=size, weight=weight, fill=fill, anchor=anchor)

    # -- composite nodes ----------------------------------------------------
    def box(self, x, y, w, h, title, lines=(), kind="white", code=None, title_size=11.5, r=10, align="left"):
        fills = {
            "white": (WHITE, LINE, INK, INK_2),
            "paper": (PAPER, LINE, INK, INK_2),
            "ink": (INK, INK, WHITE, "#D9DBD6"),
            "lime": (LIME, "#B9E02F", INK, INK),
            "ghost": (WHITE, LINE, INK, INK_2),
        }
        fill, stroke, tc, sc = fills[kind]
        dash = "4 3" if kind == "ghost" else None
        self.rect(x, y, w, h, fill=fill, stroke=stroke, r=r, dash=dash)
        if align == "center":
            cx = x + w / 2
            n = 1 + len(lines) + (1 if code else 0)
            total = title_size + (n - 1) * 13
            ty = y + h / 2 - total / 2 + title_size - 2
            self.text(cx, ty, title, size=title_size, weight=700, fill=tc, anchor="middle")
            yy = ty
            for ln in lines:
                yy += 13
                self.text(cx, yy, ln, size=9.5, weight=500, fill=sc, anchor="middle")
            if code:
                yy += 13
                self.mono(cx, yy, code, fill=sc, anchor="middle")
            return
        ty = y + 18
        self.text(x + 12, ty, title, size=title_size, weight=700, fill=tc)
        yy = ty
        for ln in lines:
            yy += 13.5
            self.text(x + 12, yy, ln, size=9.5, weight=500, fill=sc)
        if code:
            yy += 14
            self.mono(x + 12, yy, code, fill=sc)

    def cat_box(self, x, y, w, h, cat, title, lines=()):
        name, color = CAT[cat]
        self.rect(x, y, w, h, fill=WHITE, stroke=LINE)
        self.parts.append(f'<rect x="{x}" y="{y + 8}" width="4" height="{h - 16}" rx="2" fill="{color}"/>')
        self.text(x + 14, y + 18, title, size=11, weight=700)
        yy = y + 18
        for ln in lines:
            yy += 13
            self.text(x + 14, yy, ln, size=9.5, fill=INK_2)

    def lane(self, x, y, w, h, title, fill=PAPER):
        self.rect(x, y, w, h, fill=fill, stroke=LINE, r=14)
        self.text(x + 14, y + 20, title.upper(), size=8.5, weight=800, fill=MUTED)

    def diamond(self, cx, cy, w, h, lines, fill=WHITE):
        pts = f"{cx},{cy - h / 2} {cx + w / 2},{cy} {cx},{cy + h / 2} {cx - w / 2},{cy}"
        self.parts.append(f'<polygon points="{pts}" fill="{fill}" stroke="{INK}" stroke-width="1.1"/>')
        y0 = cy - (len(lines) - 1) * 6 + 3.5
        for i, ln in enumerate(lines):
            self.text(cx, y0 + i * 12, ln, size=9.5, weight=650, anchor="middle")

    def pill(self, x, y, s, fill=LIME, fg=INK, size=9):
        w = len(s) * size * 0.6 + 14
        self.rect(x, y, w, size + 8, fill=fill, stroke="none", r=(size + 8) / 2)
        self.text(x + w / 2, y + size + 2.5, s, size=size, weight=750, fill=fg, anchor="middle")
        return w

    def step(self, cx, cy, n):
        self.parts.append(f'<circle cx="{cx}" cy="{cy}" r="8.5" fill="{INK}"/>')
        self.text(cx, cy + 3.3, str(n), size=9, weight=800, fill=LIME, anchor="middle")

    def render(self) -> str:
        defs = (
            "<defs>"
            f'<marker id="ah" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">'
            f'<path d="M0,0 L10,5 L0,10 z" fill="{INK_2}"/></marker>'
            f'<marker id="ahs" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">'
            f'<path d="M0,0 L10,5 L0,10 z" fill="{INK_2}"/></marker>'
            "</defs>"
        )
        return (
            f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {self.w} {self.h}" role="img" '
            f'aria-label="{escape(self.title)}" class="diagram">{defs}{"".join(self.parts)}</svg>'
        )


# ---------------------------------------------------------------------------
# D0 - the improvement loop at a glance (non-technical)
# ---------------------------------------------------------------------------
def loop_overview() -> str:
    """README improvement loop; backend/app/routers/admin.py + pipeline.py."""
    s = Svg(680, 250, "Detection and improvement loop")
    steps = [
        ("Detect", "Extension scans the page", "with the active ruleset"),
        ("Feedback", "User marks a detection", "or reports a miss"),
        ("Validate", "Automatic checks, then", "an admin approves"),
        ("Dataset", "Approved item becomes", "a labeled example"),
        ("Build", "New ruleset version", "derived from the dataset"),
        ("Evaluate", "Precision, recall, F1", "vs the active version"),
        ("Activate", "Admin publishes it;", "extension fetches it"),
    ]
    n = len(steps)
    w, gap, y = 86, 13, 60
    x0 = (680 - (n * w + (n - 1) * gap)) / 2
    for i, (t, a, b) in enumerate(steps):
        x = x0 + i * (w + gap)
        kind = "ink" if i in (0, 6) else ("lime" if i == 2 else "white")
        s.box(x, y, w, 92, t, (), kind=kind, align="center", title_size=12)
        s.text(x + w / 2, y + 118, a, size=8.6, fill=INK_2, anchor="middle")
        s.text(x + w / 2, y + 130, b, size=8.6, fill=INK_2, anchor="middle")
        s.step(x + 14, y + 14, i + 1)
        if i < n - 1:
            s.line([(x + w + 1, y + 46), (x + w + gap - 1, y + 46)])
    # return path
    xl = x0 + (n - 1) * (w + gap) + w / 2
    xf = x0 + w / 2
    s.line([(xl, y + 140), (xl, y + 168), (xf, y + 168), (xf, y + 144)], dash="4 3")
    s.label((xl + xf) / 2, y + 172, "Next scan uses the improved version - no extension release needed", size=9)
    s.text(340, 30, "Human approval (step 3) is the gate between user opinion and training data.",
           size=10, weight=600, fill=INK, anchor="middle")
    return s.render()


# ---------------------------------------------------------------------------
# D1 - system context
# ---------------------------------------------------------------------------
def system_context() -> str:
    """docker-compose.yml, backend/app/main.py (routers + static mounts), extension/manifest.json."""
    s = Svg(680, 430, "System architecture overview")
    # Browser lane
    s.lane(10, 10, 220, 410, "Google Chrome")
    s.box(30, 40, 182, 70, "Extension popup", ["summary, detections, feedback"], kind="ink", code="popup/popup.js")
    s.box(30, 130, 182, 70, "Content script", ["extract, score, highlight"], kind="white", code="content/content.js")
    s.box(30, 220, 182, 46, "Web page (active tab)", ["any http(s) site or the demo"], kind="ghost")
    s.box(30, 282, 182, 46, "chrome.storage", ["settings, cache, state"], kind="paper")
    s.box(30, 348, 182, 60, "Admin dashboard tab", ["/admin  (X-Admin-Key)"], kind="lime")
    s.line([(121, 110), (121, 130)], both=True)
    s.label(160, 124, "messages", size=8.5, bg=PAPER)
    s.line([(121, 200), (121, 220)], dash="3 3", both=True)
    s.label(160, 214, "reads DOM", size=8.5, bg=PAPER)
    s.line([(30, 305), (20, 305), (20, 75), (30, 75)], both=True)
    s.line([(20, 165), (30, 165)])

    # Backend lane
    s.lane(250, 10, 260, 410, "Docker: api container (FastAPI)")
    s.box(264, 40, 232, 70, "Public API  /api/*", ["health, active ruleset, scans,", "feedback, explain"], kind="white",
          code="routers/public.py")
    s.box(264, 122, 232, 70, "Admin API  (X-Admin-Key)", ["stats, history, review, dataset,", "rulesets, evaluations"],
          kind="white", code="routers/admin.py")
    s.box(264, 204, 232, 70, "Pipeline + scoring", ["build draft, evaluate;", "same algorithm as extension"],
          kind="lime", code="pipeline.py  scoring.py")
    s.box(264, 286, 232, 56, "Static mounts", ["/admin   /demo   /design-system", "/docs (Swagger UI)"], kind="paper")
    s.box(264, 354, 232, 54, "Groq client (optional)", ["AI explanation text"], kind="ghost")

    # DB lane
    s.lane(530, 10, 140, 410, "Docker: db")
    s.box(542, 40, 116, 260, "PostgreSQL 16", ["rulesets", "scans", "detections", "feedback", "dataset_entries",
                                                 "evaluations"], kind="ink")
    s.box(542, 354, 116, 54, "Groq API", ["external, HTTPS"], kind="ghost")

    # arrows
    s.line([(212, 75), (264, 75)], both=True)
    s.label(238, 69, "REST", size=8.5, bg=WHITE)
    s.line([(212, 378), (240, 378), (240, 157), (264, 157)], both=True)
    s.label(240, 300, "REST", size=8.5, bg=WHITE)
    s.line([(496, 75), (542, 75)], both=True)
    s.line([(496, 157), (542, 157)], both=True)
    s.line([(496, 239), (542, 239)], both=True)
    s.label(519, 120, "SQL", size=8)
    s.line([(496, 381), (542, 381)])
    return s.render()


# ---------------------------------------------------------------------------
# D2 - extension MV3 components
# ---------------------------------------------------------------------------
def extension_components() -> str:
    """extension/manifest.json, popup/popup.js, lib/*.js, content/content.js."""
    s = Svg(680, 400, "Chrome extension Manifest V3 components")
    s.lane(10, 10, 660, 380, "extension/  (Manifest V3, vanilla JavaScript, no build step)")
    s.box(24, 40, 200, 120, "manifest.json", ["manifest_version 3", "permissions: activeTab,", "scripting, storage",
                                              "host: localhost:8000 only"], kind="paper")
    s.box(24, 172, 200, 96, "No background", ["service worker", "Nothing runs until the user", "opens the popup."],
          kind="ghost")
    s.box(24, 280, 200, 98, "rules/default.json", ["Ruleset v1, 49 rules.", "Offline fallback and the", "database seed."],
          kind="paper")

    s.box(244, 40, 200, 228, "Popup (ES modules)", [
        "popup.html / popup.js",
        "  UI, risk level, feedback,",
        "  missed-pattern form, rescan",
        "lib/rules.js",
        "  server > cache > bundled",
        "lib/api.js",
        "  REST client, 8 s timeout",
        "lib/settings.js",
        "  API URL, theme, highlights",
        "  install id (random UUID)",
        "lib/categories.js",
    ], kind="ink")

    s.box(464, 40, 192, 160, "Content script", [
        "Injected on demand with",
        "chrome.scripting",
        ".executeScript:",
        "  1. lib/scoring.js",
        "  2. content/content.js",
        "Classic scripts, one IIFE,",
        "guarded against re-injection",
    ], kind="white")
    s.box(464, 212, 192, 56, "Shadow DOM overlay", ["highlights, tags, tooltip,", "picker (closed root)"],
          kind="lime")

    s.box(244, 290, 412, 88, "chrome.storage", [
        "local:  dpdSettings, dpdInstallId, dpdRulesetCache, dpdFeedbackDone (24 h),",
        "           dpdPendingPick (missed-pattern selection), dpdTimer:<page>|<selector>",
        "session:  dpdScan:<tabId>  (server detection ids for the current scan)",
    ], kind="paper")
    s.line([(444, 120), (464, 120)], both=True)
    s.label(454, 112, "", size=1)
    s.line([(344, 268), (344, 290)], both=True)
    s.line([(560, 200), (560, 212)])
    s.line([(560, 268), (560, 290)], both=True)
    s.line([(224, 330), (244, 330)], dash="3 3")
    return s.render()


# ---------------------------------------------------------------------------
# D3 - popup / content / backend sequence
# ---------------------------------------------------------------------------
def scan_sequence() -> str:
    """popup.js init() -> loadRuleset() -> scanTab() -> ensureInjected() -> dpd:scan -> syncScan()."""
    s = Svg(680, 560, "Popup, content script and backend message sequence")
    cols = [("Popup", 90), ("chrome.storage", 245), ("Content script (tab)", 420), ("Backend API", 590)]
    for name, x in cols:
        s.box(x - 72, 10, 144, 34, name, (), kind="ink" if name == "Popup" else "white", align="center", title_size=10.5)
        s.line([(x, 44), (x, 550)], color=LINE, arrow=False, dash="3 4")
    rows = [
        (90, 590, "GET /api/rulesets/active", "1"),
        (590, 90, "ruleset JSON (or error)", None),
        (90, 245, "cache ruleset  /  fall back to cache or bundled v1", "2"),
        (90, 420, "tabs.sendMessage  dpd:ping", "3"),
        (90, 420, "if no reply: scripting.executeScript(scoring.js, content.js)", None),
        (90, 420, "dpd:scan { ruleset, highlights }", "4"),
        (420, 420, "extract > score > checks > highlight", "5"),
        (420, 245, "read/write timer memory dpdTimer:*", None),
        (420, 90, "{ detections, url, page_title, ms }", None),
        (90, 590, "POST /api/scans { detections[] }", "6"),
        (590, 90, "201 { scan_id, detections:[{id, client_id}] }", None),
        (90, 245, "session: dpdScan:<tabId> id map", None),
        (90, 590, "POST /api/feedback (on button click)", "7"),
        (90, 420, "dpd:focus / dpd:highlights / dpd:pick", "8"),
    ]
    y = 70
    for a, b, lab, n in rows:
        if a == b:
            s.rect(a - 6, y - 8, 12, 26, fill=LIME, stroke=INK, r=3)
            s.label(a - 14, y + 9, lab, size=8.8, anchor="end", bg=WHITE)
        else:
            s.line([(a, y), (b - (6 if b > a else -6), y)], dash=None if n or b != 90 else "4 3")
            s.label((a + b) / 2, y - 4, lab, size=8.8)
        if n:
            s.step(18, y - 2, n)
        y += 34 if a != b else 38
    return s.render()


# ---------------------------------------------------------------------------
# D4 - DOM extraction pipeline
# ---------------------------------------------------------------------------
def extraction_pipeline() -> str:
    """content.js collectCandidates(), candidateText(), scan()."""
    s = Svg(680, 380, "DOM extraction and scanning pipeline")
    steps = [
        ("Walk the DOM", ["TreeWalker over <body>", "max 20,000 elements"], "white"),
        ("Skip", ["script, style, svg, iframe,", "img, video, textarea...", "hidden / aria-hidden / inert"], "paper"),
        ("Take text", ["leaf-like block <= 300 chars:", "whole text, spaced nodes", "else: own text nodes only"], "white"),
        ("Keep if", [">= 3 chars with a letter", "or a hh:mm time; visible", "(checkVisibility, size > 0)"], "paper"),
    ]
    x, y, w, h, g = 16, 40, 152, 92, 12
    for i, (t, lines, k) in enumerate(steps):
        s.box(x + i * (w + g), y, w, h, t, lines, kind=k, title_size=11)
        s.step(x + i * (w + g) + w - 14, y + 14, i + 1)
        if i < 3:
            s.line([(x + i * (w + g) + w, y + h / 2), (x + (i + 1) * (w + g), y + h / 2)])
    s.line([(x + 3 * (w + g) + w / 2, y + h), (x + 3 * (w + g) + w / 2, 170), (590, 170)], arrow=False)
    steps2 = [
        ("Score text", ["each candidate x each", "category (max 3,000)"], "lime"),
        ("De-duplicate", ["nested same-category hits:", "keep innermost element"], "white"),
        ("Structural checks", ["timers, decline control,", "checkout page, guest option"], "white"),
        ("Bare countdowns", ["timer-only text <= 48 chars,", "kept only if counting down"], "white"),
    ]
    y2 = 186
    for i, (t, lines, k) in enumerate(reversed(steps2)):
        xi = x + i * (w + g)
        s.box(xi, y2, w, h - 10, t, lines, kind=k, title_size=11)
        s.step(xi + w - 14, y2 + 14, 8 - i)
        if i < 3:
            s.line([(xi + w + g, y2 + 41), (xi + w, y2 + 41)])
    s.line([(590, 170), (590, y2)])
    s.line([(x + w / 2, y2 + h - 10), (x + w / 2, 300), (x + w / 2 + 40, 300)], arrow=True)
    s.box(x + w / 2 + 40, 278, 236, 86, "Render", ["outline + category tag per element", "tooltip on hover / keyboard focus",
                                                 "max 150 detections per page"], kind="ink")
    s.box(x + w / 2 + 290, 278, 250, 86, "Return to popup", ["url, domain, title, checkout flag,",
                                                            "detections: text, selector, confidence,",
                                                            "reason, rule_ids, boosts"], kind="paper")
    s.line([(x + w / 2 + 276, 321), (x + w / 2 + 290, 321)])
    return s.render()


# ---------------------------------------------------------------------------
# D5 - confidence scoring worked example
# ---------------------------------------------------------------------------
def confidence_example() -> str:
    """scoring.js score() + content.js boosts; values match the QA run on index.html."""
    s = Svg(680, 300, "Confidence score calculation example")
    s.text(16, 22, 'Element text: "Flash sale ends in 09:59"  (demo home page banner)', size=11, weight=700)
    # bars
    items = [
        ("Rule fake_urgency.ends_in_timer", 0.80, "highest matching weight", INK),
        ("Rule fake_urgency.sale_ends", 0.75, "second match: +0.08", INK_2),
        ("Text score  0.80 + 0.08 x 1", 0.88, ">= threshold 0.50, so reported", LIME_DARK),
        ("+ countdown is ticking (sampled 1.2 s apart)", 0.98, "+0.10", LIME_DARK),
        ("+ timer restarted on revisit", 1.13, "+0.15, capped at 0.99", LIME_DARK),
    ]
    x0, bw, y = 250, 330, 44
    s.line([(x0 + bw * 0.5, 36), (x0 + bw * 0.5, 248)], color=RED, arrow=False, dash="3 3")
    s.text(x0 + bw * 0.5 + 4, 258, "threshold 0.50", size=8.5, fill=RED, weight=700)
    s.line([(x0 + bw * 0.99, 36), (x0 + bw * 0.99, 248)], color=INK, arrow=False, dash="2 3")
    s.text(x0 + bw * 0.99, 258, "cap 0.99", size=8.5, fill=INK, weight=700, anchor="middle")
    for name, v, note, col in items:
        s.text(16, y + 25, name, size=9.8, weight=650)
        s.rect(x0, y + 12, bw, 18, fill=PAPER, stroke="none", r=4)
        vv = min(v, 0.99)
        fill = LIME if col == LIME_DARK else (INK if col == INK else "#8A8F8A")
        s.rect(x0, y + 12, bw * vv, 18, fill=fill, stroke="none", r=4)
        s.text(x0 + bw * vv - 6, y + 25, f"{vv:.2f}", size=9.5, weight=800,
               fill=INK if fill == LIME else WHITE, anchor="end")
        s.text(x0 + bw + 8, y + 25, note if len(note) < 18 else "", size=8.5, fill=INK_2)
        if len(note) >= 18:
            s.text(x0 + 4, y + 42, note, size=8.5, fill=INK_2)
        y += 40
    s.text(16, 288, "Text score is computed identically in the browser and the backend; structural boosts exist only in "
                    "the browser.", size=9.3, fill=INK_2)
    return s.render()


# ---------------------------------------------------------------------------
# D6 - extension <-> backend <-> database
# ---------------------------------------------------------------------------
def data_flow() -> str:
    """routers/public.py, routers/admin.py, models.py."""
    s = Svg(680, 380, "Extension, API and database data flow")
    s.lane(10, 10, 170, 360, "Clients")
    s.box(22, 42, 146, 132, "Extension", ["rulesets/active", "scans", "feedback", "explain"], kind="ink")
    s.box(22, 214, 146, 140, "Admin dashboard", ["stats, history", "feedback review", "dataset", "rulesets, evaluations"],
          kind="lime")
    s.lane(200, 10, 260, 360, "FastAPI endpoints")
    eps = [
        ("GET  /api/rulesets/active", 44), ("POST /api/scans", 74), ("POST /api/feedback", 104),
        ("POST /api/explain", 134),
        ("GET  /api/scans,  /api/feedback", 196), ("PATCH /api/admin/feedback/{id}", 226),
        ("GET  /api/admin/dataset", 256), ("POST /api/admin/rulesets/build", 286),
        ("POST .../{v}/evaluate | /activate", 316),
    ]
    for t, y in eps:
        s.rect(212, y, 236, 24, fill=WHITE, stroke=LINE, r=6)
        s.mono(222, y + 16, t, size=9)
    s.lane(480, 10, 190, 360, "PostgreSQL tables")
    tbl = [("rulesets", 44), ("scans", 74), ("detections", 104), ("feedback", 164), ("dataset_entries", 236),
           ("evaluations", 296)]
    ty = {}
    for t, y in tbl:
        s.rect(492, y, 166, 24, fill=INK, stroke=INK, r=6)
        s.mono(502, y + 16, t, fill=WHITE, size=9.5)
        ty[t] = y + 12
    s.text(500, 352, "Groq (optional) <- /api/explain", size=8.5, fill=INK_2)
    # client -> endpoints
    for y in (56, 86, 116, 146):
        s.line([(168, y), (212, y)])
    for y in (208, 238, 268, 298, 328):
        s.line([(168, y), (212, y)])
    # endpoints -> tables
    s.line([(448, 56), (492, ty["rulesets"])])
    s.line([(448, 86), (492, ty["scans"])])
    s.line([(448, 86), (470, 86), (470, ty["detections"]), (492, ty["detections"])])
    s.line([(448, 116), (460, 116), (460, ty["feedback"]), (492, ty["feedback"])])
    s.line([(448, 208), (476, 208), (476, ty["feedback"] + 6), (492, ty["feedback"] + 6)])
    s.line([(448, 238), (492, ty["dataset_entries"])])
    s.line([(448, 268), (492, ty["dataset_entries"] + 6)], dash="3 3")
    s.line([(448, 298), (492, ty["evaluations"])])
    s.line([(448, 328), (484, 328), (484, ty["evaluations"] + 6), (492, ty["evaluations"] + 6)])
    s.line([(448, 300), (464, 300), (464, 66), (492, 60)], dash="3 3")
    return s.render()


# ---------------------------------------------------------------------------
# D7 - feedback submission + automatic validation
# ---------------------------------------------------------------------------
def feedback_validation() -> str:
    """routers/public.py create_feedback(); schemas.FeedbackIn."""
    s = Svg(680, 540, "Feedback submission and automatic validation")
    s.box(250, 8, 180, 46, "POST /api/feedback", ["from popup button or report form"], kind="ink", align="center",
          title_size=11)
    checks = [
        (["Schema valid?", "type, URL http(s),", "lengths, enums"], "422"),
        (["Text 3-500 chars and", "type-specific fields", "present?"], "422"),
        (["< 30 reports from this", "install in the last hour?"], "429"),
        (["Not a duplicate within", "24 h (same install, type,", "detection or URL+text)?"], "409"),
    ]
    y = 104
    for i, (lines, code) in enumerate(checks):
        s.diamond(340, y, 220, 70, lines)
        s.line([(340, y - 35 - (18 if i == 0 else 30)), (340, y - 35)])
        s.line([(450, y), (520, y)])
        s.rect(520, y - 16, 140, 32, fill="#FBE9E7", stroke="#E7B3AC", r=8)
        s.text(590, y + 4, f"{code}  rejected", size=10, weight=750, fill=RED, anchor="middle")
        s.label(485, y - 4, "no", size=8.5)
        s.label(352, y + 49, "yes", size=8.5, anchor="start")
        y += 100
    s.line([(340, y - 65), (340, y - 50)])
    s.box(200, y - 50, 280, 74, "Store as status = pending", ["soft flags kept for the reviewer:",
                                                             "detection_exists, text_matches_detection,",
                                                             "consensus (same text + type count)"], kind="lime")
    s.box(20, y - 50, 160, 74, "201 Created", ["feedback object returned;", "popup marks it as sent", "(kept 24 h locally)"],
          kind="white")
    s.line([(200, y - 13), (180, y - 13)])
    s.box(20, 130, 160, 120, "Popup feedback", ["Correct", "Incorrect", "Wrong category (+ pick)",
                                                "Report missed pattern", "  (click element, pick", "  category, comment)"],
          kind="paper")
    s.line([(180, 150), (250, 31)], dash="3 3")
    return s.render()


# ---------------------------------------------------------------------------
# D8 - admin review state machine
# ---------------------------------------------------------------------------
def admin_review() -> str:
    """routers/admin.py review_feedback(); DEFAULT_LABEL."""
    s = Svg(680, 300, "Admin feedback review and validation")
    s.box(16, 104, 130, 70, "pending", ["after automatic", "checks"], kind="paper", align="center")
    s.box(250, 30, 170, 92, "approved", ["label = override or default", "final: re-review gives 409"], kind="lime",
          align="center")
    s.box(250, 170, 170, 92, "rejected", ["kept for audit,", "never used for training;", "can be reviewed again"],
          kind="white", align="center")
    s.line([(146, 128), (250, 76)])
    s.label(196, 92, "Approve", size=9)
    s.line([(146, 150), (250, 214)])
    s.label(196, 194, "Reject", size=9)
    s.line([(335, 170), (335, 122)], dash="3 3")
    s.label(335, 150, "re-review", size=8.5)
    s.box(484, 30, 180, 92, "dataset_entries", ["text, label, source=feedback,", "feedback_id, url;",
                                                "unique on (text, label)"], kind="ink")
    s.line([(420, 76), (484, 76)])
    s.text(16, 230, "Default label on approval", size=10, weight=800)
    rows = [("correct", "detected category"), ("incorrect", "none"), ("wrong_category", "suggested category"),
            ("missed", "suggested category")]
    for i, (a, b) in enumerate(rows):
        s.mono(16, 248 + i * 13, a, size=9)
        s.text(120, 248 + i * 13, "->  " + b, size=9.2, fill=INK_2)
    s.text(484, 150, "The admin sees the soft flags,", size=9.2, fill=INK_2)
    s.text(484, 163, "the consensus count, the page", size=9.2, fill=INK_2)
    s.text(484, 176, "link and can add a note.", size=9.2, fill=INK_2)
    return s.render()


# ---------------------------------------------------------------------------
# D9 - build pipeline
# ---------------------------------------------------------------------------
def build_pipeline() -> str:
    """pipeline.py build_rules(), build_draft(), compute_metrics(); routers/admin.py build_ruleset()."""
    s = Svg(680, 400, "Dataset generation and ruleset improvement")
    s.box(16, 20, 190, 64, "Active ruleset vN", ["copied, never edited in place"], kind="ink")
    s.box(16, 98, 190, 64, "Validated dataset", ["seed + approved feedback"], kind="ink")
    s.line([(206, 52), (238, 52), (238, 90)], arrow=False)
    s.line([(206, 130), (238, 130), (238, 90), (256, 90)])
    stages = [
        ("1  Re-weight rules", ["TP / FP per rule on the dataset", "p = (TP + 1) / (TP + FP + 2)",
                                "w' = round(0.5 w + 0.5 p), clamp 0.30-0.95", "rules with no matches: unchanged"]),
        ("2  Disable noisy rules", ["FP >= 2 and p < 0.35", "-> enabled: false"]),
        ("3  Learn missed phrases", ["labeled example no enabled rule of", "its category catches -> new rule:",
                                     "escaped lowercase text, digits -> \\d+,", "spaces -> \\s+, weight 0.75"]),
    ]
    y = 20
    for t, lines in stages:
        hh = 30 + 13.5 * len(lines)
        s.box(256, y, 250, hh, t, lines, kind="white")
        y += hh + 12
    s.line([(381, 20 + 84 + 0), (381, 20 + 84 + 12)])
    s.line([(381, 168), (381, 180)])
    s.box(256, 280, 250, 52, "4  Save draft v(N+1)", ["parent_version = N, plain-English changelog"], kind="lime")
    s.line([(381, 262), (381, 280)])
    s.box(256, 344, 250, 48, "5  Evaluate draft and active", ["same dataset, stored in evaluations"], kind="lime")
    s.line([(381, 332), (381, 344)])
    s.box(530, 180, 136, 212, "Admin decides", ["Compares P / R / F1", "per category and macro", "", "Activate:",
                                                "  draft -> active,", "  old active -> archived", "", "Or keep the",
                                                "current version"], kind="paper")
    s.line([(506, 368), (518, 368), (518, 286), (530, 286)])
    return s.render()


# ---------------------------------------------------------------------------
# D10 - version lifecycle
# ---------------------------------------------------------------------------
def version_lifecycle() -> str:
    """seed.py (v1 active), pipeline.build_draft (draft), routers/admin.activate."""
    s = Svg(680, 210, "Ruleset version lifecycle")
    s.box(16, 70, 150, 70, "draft", ["created by Build;", "evaluated, not served"], kind="white", align="center")
    s.box(264, 70, 150, 70, "active", ["exactly one; served at", "/api/rulesets/active"], kind="lime", align="center")
    s.box(512, 70, 150, 70, "archived", ["kept with metrics;", "can be re-activated"], kind="paper", align="center")
    s.line([(166, 105), (264, 105)])
    s.label(215, 99, "Activate", size=9)
    s.line([(414, 105), (512, 105)])
    s.label(463, 99, "another version activated", size=8.5)
    s.line([(587, 140), (587, 172), (339, 172), (339, 140)], dash="4 3")
    s.label(463, 176, "Activate (rollback)", size=8.5)
    s.box(264, 8, 150, 40, "v1 seeded active", (), kind="ink", align="center", title_size=10.5)
    s.line([(339, 48), (339, 70)])
    s.text(16, 196, "Extension: fetches the active version each time the popup opens; offline it uses the cached copy, "
                    "then bundled v1.", size=9.3, fill=INK_2)
    return s.render()


# ---------------------------------------------------------------------------
# D11 - ERD
# ---------------------------------------------------------------------------
def erd() -> str:
    """backend/app/models.py."""
    s = Svg(680, 470, "Entity relationship diagram")

    def table(x, y, name, cols, w=200):
        h = 26 + 14.5 * len(cols) + 8
        s.rect(x, y, w, h, fill=WHITE, stroke=INK, r=8)
        s.parts.append(f'<path d="M{x},{y + 8} a8,8 0 0 1 8,-8 h{w - 16} a8,8 0 0 1 8,8 v18 h-{w} z" fill="{INK}"/>')
        s.mono(x + 10, y + 17, name, fill=LIME, size=10.5, weight=700)
        for i, (c, t, k) in enumerate(cols):
            yy = y + 40 + i * 14.5
            if k:
                s.text(x + 10, yy, k, size=7.5, weight=800, fill=LIME_DARK if k == "PK" else "#1a7fb0")
            s.mono(x + 30, yy, c, size=9)
            s.mono(x + w - 8, yy, t, size=8.2, fill=MUTED, anchor="end")
        return h

    table(10, 10, "scans", [("id", "str(36)", "PK"), ("url", "text", ""), ("domain", "varchar", ""),
                            ("page_title", "text", ""), ("ruleset_version", "int", ""), ("install_id", "varchar", ""),
                            ("detection_count", "int", ""), ("created_at", "timestamptz", "")])
    table(240, 10, "detections", [("id", "str(36)", "PK"), ("scan_id", "str(36)", "FK"), ("category", "varchar", ""),
                                  ("text", "text", ""), ("selector", "text", ""), ("confidence", "float", ""),
                                  ("reason", "text", ""), ("rule_ids", "json", ""), ("created_at", "timestamptz", "")])
    table(470, 10, "feedback", [("id", "str(36)", "PK"), ("detection_id", "str(36)?", "FK"), ("type", "varchar", ""),
                                ("category", "varchar?", ""), ("suggested_category", "varchar?", ""),
                                ("url / domain", "text", ""), ("text / selector", "text", ""),
                                ("comment", "text?", ""), ("install_id", "varchar", ""),
                                ("ruleset_version", "int?", ""), ("status", "varchar", ""),
                                ("validation", "json", ""), ("admin_label", "varchar?", ""),
                                ("admin_note", "text?", ""), ("reviewed_at", "timestamptz?", ""),
                                ("created_at", "timestamptz", "")])
    table(470, 290 + 20, "dataset_entries", [("id", "int", "PK"), ("text", "text", "UQ1"), ("label", "varchar", "UQ1"),
                                             ("source", "seed|feedback", ""), ("feedback_id", "str(36)?", ""),
                                             ("url", "text?", ""), ("created_at", "timestamptz", "")], w=200)
    table(10, 180, "rulesets", [("id", "int", "PK"), ("version", "int unique", ""), ("rules", "json doc", ""),
                                ("status", "draft|active|archived", ""), ("parent_version", "int?", ""),
                                ("changelog", "json list", ""), ("created_at", "timestamptz", "")], w=210)
    table(240, 230, "evaluations", [("id", "int", "PK"), ("ruleset_version", "int", ""), ("dataset_size", "int", ""),
                                    ("metrics", "json", ""), ("precision", "float", ""), ("recall", "float", ""),
                                    ("f1", "float", ""), ("created_at", "timestamptz", "")])
    # relationships
    s.line([(210, 46), (240, 46)], arrow=False, sw=1.4)
    s.text(213, 40, "1", size=9, weight=800)
    s.text(229, 40, "N", size=9, weight=800)
    s.label(225, 66, "CASCADE", size=7.5)
    s.line([(440, 48), (470, 48)], arrow=False, sw=1.4)
    s.text(443, 42, "1", size=9, weight=800)
    s.text(458, 42, "N", size=9, weight=800)
    s.label(455, 66, "SET NULL", size=7.5)
    s.line([(570, 290 - 4 + 4), (570, 310)], arrow=False, sw=1.4, dash="4 3")
    s.label(570, 300, "feedback_id (logical link, no FK)", size=7.5)
    s.line([(220, 300), (240, 300)], arrow=False, sw=1.4, dash="4 3")
    s.label(230, 352 - 30, "by version", size=7.5)
    s.text(10, 395, "Solid line: database foreign key.  Dashed: logical link by value (version number or feedback id).",
           size=9, fill=INK_2)
    s.text(10, 409, "scans.ruleset_version and feedback.ruleset_version record which ruleset produced the detection.",
           size=9, fill=INK_2)
    s.text(10, 423, "Tables are created with SQLAlchemy create_all on startup; there is no migration tool.",
           size=9, fill=INK_2)
    return s.render()


ALL = {
    "loop": loop_overview,
    "context": system_context,
    "extension": extension_components,
    "sequence": scan_sequence,
    "extraction": extraction_pipeline,
    "confidence": confidence_example,
    "dataflow": data_flow,
    "feedback": feedback_validation,
    "review": admin_review,
    "build": build_pipeline,
    "lifecycle": version_lifecycle,
    "erd": erd,
}
