/* Dark Pattern Detector — content script.
 * Injected on demand by the popup (chrome.scripting.executeScript) after lib/scoring.js.
 * Classic script (no modules): everything lives inside this IIFE.
 * Security: page text is only ever written with textContent — never innerHTML.
 */
(() => {
  "use strict";
  if (window.__dpdContentLoaded) return; // guard against double injection
  window.__dpdContentLoaded = true;

  const S = globalThis.DPScoring;

  // Category colors copied from design tokens (dark-theme values: bright, readable on any page with dark text).
  const CAT = {
    fake_urgency: { label: "Fake Urgency", color: "#ef5a5a" },
    scarcity: { label: "Scarcity", color: "#cc9214" },
    confirmshaming: { label: "Confirmshaming", color: "#df5aa8" },
    hidden_costs: { label: "Hidden Costs", color: "#3aa6ea" },
    forced_action: { label: "Forced Action", color: "#8460ea" },
  };
  const ACCENT = "#7857fb";
  const HOST_TAG = "dpd-root";

  const MAX_VISITED = 20000; // elements walked
  const MAX_CANDIDATES = 3000; // text blocks scored
  const MAX_MATCHES = 600;
  const MAX_DETECTIONS = 150;
  const MAX_BLOCK_TEXT = 300;
  const MAX_TEXT = 500;
  const TICK_DELAY_MS = 1200;
  const RESET_TOLERANCE_S = 5;

  const SKIP = new Set([
    "script", "style", "noscript", "template", "svg", "canvas", "iframe", "object", "embed",
    "video", "audio", "img", "picture", "select", "textarea", "head", "math", "link", "meta", HOST_TAG,
  ]);
  // "Leaf-ish" blocks whose short subtree text is taken as one unit (when they have no block children).
  const LEAFISH = new Set([
    "a", "button", "label", "p", "span", "li", "div", "td", "th", "h1", "h2", "h3", "h4", "h5", "h6",
    "dt", "dd", "summary", "strong", "b", "em", "i", "small", "legend", "figcaption", "caption", "mark", "font", "output",
  ]);
  const DECLINE_SELECTOR =
    'button, a, [role="button"], [role="link"], [role="menuitem"], input[type="button"], input[type="submit"], input[type="reset"], label, summary';

  const state = {
    detections: [], // { client_id, el, category, text, selector, confidence, reason, rule_ids, boosts }
    highlightsOn: true,
    ui: null,
    picker: null,
    scanPromise: null,
    pageListeners: [],
  };

  const norm = (t) => S.normalizeText(t);
  const meaningful = (t) => t.length >= 3 && (/[a-z]/i.test(t) || /\d{1,2}\s*:\s*\d{2}/.test(t));
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const prefersReducedMotion = () => window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  // ---------------------------------------------------------------------------
  // Candidate extraction
  // ---------------------------------------------------------------------------

  function isOurs(node) {
    return !!(state.ui && (node === state.ui.host));
  }

  function hiddenByAttr(el) {
    return el.hidden || el.getAttribute("aria-hidden") === "true" || el.hasAttribute("inert");
  }

  function isVisible(el) {
    if (typeof el.checkVisibility === "function") {
      if (!el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) return false;
    }
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  }

  function hasBlockChild(el) {
    for (const c of el.children) {
      const tag = c.localName;
      if (tag === "br" || tag === "wbr" || SKIP.has(tag)) continue;
      const d = getComputedStyle(c).display;
      if (d === "none" || d === "contents" || d.startsWith("inline")) continue;
      return true;
    }
    return false;
  }

  function ownText(el) {
    let s = "";
    for (const n of el.childNodes) if (n.nodeType === Node.TEXT_NODE) s += n.nodeValue + " ";
    return norm(s);
  }

  // Text of a subtree with a space between text nodes. textContent glues adjacent elements together
  // ("Platform Fee<span>Know More</span>" → "Platform FeeKnow More"), which breaks word boundaries.
  function spacedText(el) {
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT, {
      acceptNode: (n) => (n.parentElement && SKIP.has(n.parentElement.localName) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT),
    });
    const parts = [];
    for (let n = walker.nextNode(); n; n = walker.nextNode()) parts.push(n.nodeValue);
    return norm(parts.join(" "));
  }

  function candidateText(el) {
    const tag = el.localName;
    if (tag === "input") {
      const type = (el.getAttribute("type") || "").toLowerCase();
      if (type === "submit" || type === "button" || type === "reset") {
        const v = norm(el.value);
        return meaningful(v) ? v : null;
      }
      return null;
    }
    const raw = el.textContent;
    if (!raw) return null;
    if (LEAFISH.has(tag) && raw.length <= MAX_BLOCK_TEXT * 5) {
      const t = spacedText(el);
      if (t.length <= MAX_BLOCK_TEXT && !hasBlockChild(el)) return meaningful(t) ? t : null;
    }
    const own = ownText(el);
    return meaningful(own) ? own.slice(0, MAX_TEXT) : null;
  }

  function collectCandidates() {
    const root = document.body || document.documentElement;
    const out = [];
    let visited = 0;
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT, {
      acceptNode(n) {
        if (SKIP.has(n.localName) || isOurs(n) || hiddenByAttr(n)) return NodeFilter.FILTER_REJECT;
        return NodeFilter.FILTER_ACCEPT;
      },
    });
    let el;
    while ((el = walker.nextNode())) {
      if (++visited > MAX_VISITED || out.length >= MAX_CANDIDATES) break;
      const text = candidateText(el);
      if (!text || !isVisible(el)) continue;
      out.push({ el, text });
    }
    return out;
  }

  // ---------------------------------------------------------------------------
  // Stable selectors
  // ---------------------------------------------------------------------------

  function isUnique(sel) {
    try {
      return document.querySelectorAll(sel).length === 1;
    } catch {
      return false;
    }
  }

  function selectorFor(el) {
    if (el.id) {
      const s = "#" + CSS.escape(el.id);
      if (isUnique(s)) return s;
    }
    const parts = [];
    let n = el;
    while (n && n.nodeType === Node.ELEMENT_NODE && n !== document.documentElement) {
      if (n !== el && n.id) {
        const s = "#" + CSS.escape(n.id);
        if (isUnique(s)) {
          parts.unshift(s);
          break;
        }
      }
      let part = n.localName;
      const parent = n.parentElement;
      if (parent) {
        const same = [];
        for (const c of parent.children) if (c.localName === n.localName) same.push(c);
        if (same.length > 1) part += `:nth-of-type(${same.indexOf(n) + 1})`;
      }
      parts.unshift(part);
      n = parent;
    }
    return parts.join(" > ");
  }

  // ---------------------------------------------------------------------------
  // Structural signals
  // ---------------------------------------------------------------------------

  const TIME_RE = /(\d{1,2})\s*:\s*(\d{2})(?:\s*:\s*(\d{2}))?/g;
  const HMS_RE = /(\d+)\s*h(?:ours?|rs?)?\s*:?\s*(\d+)\s*m(?:in(?:utes?)?|ins?)?(?:\s*:?\s*(\d+)\s*s(?:ec(?:onds?)?|ecs?)?)?/gi;

  function parseRemainingSeconds(text) {
    const colon = [...text.matchAll(TIME_RE)];
    if (colon.length) {
      const m = colon[colon.length - 1];
      return m[3] != null ? +m[1] * 3600 + +m[2] * 60 + +m[3] : +m[1] * 60 + +m[2];
    }
    const hms = [...text.matchAll(HMS_RE)];
    if (hms.length) {
      const m = hms[hms.length - 1];
      return +m[1] * 3600 + +m[2] * 60 + (m[3] != null ? +m[3] : 0);
    }
    return null;
  }

  /**
   * The element holding the countdown digits: the detection itself, or a close ancestor that adds
   * little more than the digits (e.g. <div><span>Sale ends in</span><span>09:59</span></div>).
   */
  function timerSource(el) {
    const own = norm(el.textContent).length;
    let n = el;
    for (let i = 0; n && i < 3; i++, n = n.parentElement) {
      const t = norm(n.textContent || "");
      if (t.length > own + 24) break;
      if (parseRemainingSeconds(t) != null) return n;
    }
    return null;
  }

  function isDeclineControl(el) {
    let n = el;
    for (let i = 0; n && i < 3; i++, n = n.parentElement) {
      if (n.matches && n.matches(DECLINE_SELECTOR)) return true;
    }
    return false;
  }

  function pageContext() {
    const re = /cart|checkout|basket|payment/i;
    let checkout = re.test(location.href) || re.test(document.title || "");
    if (!checkout) {
      for (const h of document.querySelectorAll("h1, h2, h3")) {
        if (re.test((h.textContent || "").slice(0, 200))) {
          checkout = true;
          break;
        }
      }
    }
    const bodyText = ((document.body && document.body.innerText) || "").slice(0, 200000);
    const hasGuest = /\bguest\b|continue\s+without\s+(an\s+)?account|skip\s+(sign|log)\s*-?\s*(in|up)/i.test(bodyText);
    return { checkout, hasGuest };
  }

  // ---------------------------------------------------------------------------
  // Scan
  // ---------------------------------------------------------------------------

  async function scan(ruleset, highlights) {
    if (typeof highlights === "boolean") state.highlightsOn = highlights;
    const t0 = performance.now();
    const compiled = S.compileRuleset(ruleset);
    const candidates = collectCandidates();

    const matches = [];
    for (const c of candidates) {
      const res = S.score(c.text, compiled);
      for (const cat in res) {
        matches.push({ el: c.el, text: c.text, category: cat, confidence: res[cat].confidence, rule_ids: res[cat].rule_ids });
        if (matches.length >= MAX_MATCHES) break;
      }
      if (matches.length >= MAX_MATCHES) break;
    }

    // Dedupe nested matches of the same category: keep the most specific (innermost) element.
    const kept = matches
      .filter((d) => !matches.some((o) => o !== d && o.category === d.category && o.el !== d.el && d.el.contains(o.el)))
      .slice(0, MAX_DETECTIONS);

    const ctx = pageContext();
    for (const d of kept) {
      d.base_confidence = d.confidence;
      d.boosts = [];
      d.baseReason = S.reasonFor(d.rule_ids, compiled);
      if (d.category === "confirmshaming" && isDeclineControl(d.el)) {
        d.boosts.push({ amount: 0.1, note: "Wording appears on a decline button or link." });
      }
      if (d.category === "hidden_costs" && ctx.checkout) {
        d.boosts.push({ amount: 0.1, note: "Shown on a cart/checkout page, where extra fees surface late." });
      }
      if (d.category === "forced_action" && !ctx.hasGuest) {
        d.boosts.push({ amount: 0.1, note: "No guest checkout option was found on this page." });
      }
    }

    const urgency = kept.filter((d) => d.category === "fake_urgency");
    const standalone = standaloneTimers(candidates, urgency);
    await applyTimerBoosts(urgency, standalone);
    // Bare countdowns (no urgency wording) count only if they really ticked down while sampled.
    for (const d of standalone) if (d.ticked && kept.length < MAX_DETECTIONS) kept.push(d);

    state.detections = kept.map((d, i) => {
      const bonus = d.boosts.reduce((s, b) => s + b.amount, 0);
      return {
        client_id: "d" + (i + 1),
        el: d.el,
        category: d.category,
        text: d.text.slice(0, MAX_TEXT),
        selector: selectorFor(d.el),
        base_confidence: d.base_confidence,
        confidence: S.round2(Math.min(d.base_confidence + bonus, 0.99)),
        reason: [d.baseReason, ...d.boosts.map((b) => b.note)].filter(Boolean).join(" "),
        rule_ids: d.rule_ids,
        boosts: d.boosts.map((b) => ({ amount: b.amount, note: b.note })),
      };
    });

    render();

    return {
      url: location.href,
      domain: location.hostname,
      page_title: document.title || "",
      checkout_context: ctx.checkout,
      candidates: candidates.length,
      ms: Math.round(performance.now() - t0),
      detections: state.detections.map(({ el, ...rest }) => rest),
    };
  }

  // A short element that is essentially just a countdown (e.g. "00h : 16m : 37s", "02:15:09").
  const STANDALONE_TIMER_RE =
    /^\D{0,16}(\d{1,2}\s*:\s*\d{2}\s*:\s*\d{2}|\d{1,3}\s*h\w*\s*:?\s*\d{1,2}\s*m\w*(\s*:?\s*\d{1,2}\s*s\w*)?|\d{1,2}\s*m\w*\s*:?\s*\d{1,2}\s*s\w*)\D{0,16}$/i;

  function standaloneTimers(candidates, urgency) {
    const found = candidates.filter(
      (c) =>
        c.text.length <= 48 &&
        STANDALONE_TIMER_RE.test(c.text) &&
        !urgency.some((d) => d.el === c.el || d.el.contains(c.el) || c.el.contains(d.el))
    );
    return found
      .filter((c) => !found.some((o) => o !== c && c.el.contains(o.el)))
      .map((c) => ({
        el: c.el,
        text: c.text,
        category: "fake_urgency",
        confidence: 0.6,
        base_confidence: 0.6,
        rule_ids: ["structural.countdown_timer"],
        boosts: [],
        baseReason: "A live countdown timer pressures you to buy before time runs out.",
        standalone: true,
        ticked: false,
      }));
  }

  async function applyTimerBoosts(urgency, standalone = []) {
    const items = [];
    for (const d of urgency) {
      const src = timerSource(d.el);
      if (!src) continue;
      const text = norm(src.textContent);
      items.push({ d, src, text, seconds: parseRemainingSeconds(text), ts: Date.now() });
    }
    for (const d of standalone) {
      const text = norm(d.el.textContent);
      items.push({ d, src: d.el, text, seconds: parseRemainingSeconds(text), ts: Date.now() });
    }
    if (!items.length) return;

    // 1) Reset across visits: compare with the remaining time stored on the previous visit.
    const pageKey = location.origin + location.pathname;
    const keys = items.map((it) => "dpdTimer:" + pageKey + "|" + selectorFor(it.src));
    let stored = {};
    try {
      stored = await chrome.storage.local.get(keys);
    } catch {
      stored = {};
    }
    const updates = {};
    items.forEach((it, i) => {
      if (it.seconds == null) return;
      const prev = stored[keys[i]];
      let resets = (prev && prev.resets) || 0;
      if (prev && typeof prev.remaining === "number" && typeof prev.ts === "number") {
        const elapsed = (it.ts - prev.ts) / 1000;
        const expected = prev.remaining - elapsed;
        if (it.seconds > expected + RESET_TOLERANCE_S) resets += 1;
      }
      updates[keys[i]] = { remaining: it.seconds, ts: it.ts, resets };
      if (resets > 0) {
        it.d.boosts.push({ amount: 0.15, note: "The timer restarted when the page was revisited, so the deadline isn't real." });
      }
    });
    try {
      await chrome.storage.local.set(updates);
    } catch {
      /* storage unavailable: skip persistence */
    }

    // 2) Ticking: sample the timer text again after a short delay.
    await sleep(TICK_DELAY_MS);
    for (const it of items) {
      const now = norm(it.src.textContent);
      const secondsNow = parseRemainingSeconds(now);
      if (now === it.text || secondsNow == null) continue;
      if (it.d.standalone) {
        // Must count DOWN (rules out video players / clocks counting up).
        if (it.seconds != null && secondsNow < it.seconds) {
          it.d.ticked = true;
          it.d.boosts.unshift({ amount: 0.1, note: "It is actively counting down." });
        }
      } else {
        it.d.boosts.unshift({ amount: 0.1, note: "The countdown is actively ticking." });
      }
    }
  }

  // ---------------------------------------------------------------------------
  // Overlay UI (Shadow DOM)
  // ---------------------------------------------------------------------------

  const OVERLAY_CSS = `
    :host { all: initial; }
    .layer { position: absolute; inset: 0; pointer-events: none; overflow: hidden;
      font-family: "DPD Manrope", system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; }
    .box { position: absolute; box-sizing: border-box; border: 2px solid var(--c); border-radius: 6px;
      background: color-mix(in srgb, var(--c) 7%, transparent); pointer-events: none; }
    .tags { position: absolute; right: 6px; top: 0; transform: translateY(-60%); display: flex; gap: 4px; }
    .box.below .tags { transform: translateY(3px); }
    .tag { display: inline-flex; align-items: center; gap: 5px; height: 17px; padding: 0 7px; border-radius: 999px;
      background: var(--c); color: #0b0b0d; font-size: 10.5px; font-weight: 650; line-height: 17px; letter-spacing: 0.01em;
      white-space: nowrap; pointer-events: auto; cursor: help; box-shadow: 0 1px 3px rgba(0,0,0,0.35); outline: none; }
    .tag:focus-visible { box-shadow: 0 0 0 2px #fff, 0 0 0 4px ${ACCENT}; }
    .tag .pct { font-weight: 500; opacity: 0.75; font-variant-numeric: tabular-nums; }
    .tip { position: absolute; max-width: 300px; box-sizing: border-box; padding: 10px 12px; border-radius: 12px;
      background: #141417; color: #f3f3f5; border: 1px solid rgba(255,255,255,0.1);
      box-shadow: 0 12px 32px rgba(0,0,0,0.45); font-size: 12px; line-height: 1.45; pointer-events: none; }
    .tip[hidden] { display: none; }
    .tip-head { display: flex; align-items: center; gap: 6px; font-weight: 650; margin-bottom: 4px; }
    .tip-dot { width: 8px; height: 8px; border-radius: 50%; background: var(--c); flex: none; }
    .tip-pct { margin-left: auto; color: #a1a1aa; font-weight: 500; font-variant-numeric: tabular-nums; }
    .tip-reason { color: #c9c9d1; }
    .pickbox { position: absolute; box-sizing: border-box; border: 2px dashed ${ACCENT}; border-radius: 6px;
      background: rgba(124,92,255,0.10); pointer-events: none; display: none; }
    .banner { position: absolute; top: 14px; left: 50%; transform: translateX(-50%); display: flex; align-items: center; gap: 8px;
      padding: 8px 14px; border-radius: 999px; background: #141417; color: #f3f3f5; font-size: 13px; font-weight: 550;
      border: 1px solid rgba(255,255,255,0.1); box-shadow: 0 12px 32px rgba(0,0,0,0.45); pointer-events: none; white-space: nowrap; }
    .banner .dot { width: 8px; height: 8px; border-radius: 50%; background: ${ACCENT}; }
    .banner kbd { font: inherit; font-size: 11px; padding: 1px 6px; border-radius: 6px; border: 1px solid rgba(255,255,255,0.2); color: #c9c9d1; }
    .toast { position: absolute; bottom: 20px; left: 50%; transform: translateX(-50%); padding: 10px 16px; border-radius: 12px;
      background: #141417; color: #f3f3f5; font-size: 13px; border: 1px solid rgba(255,255,255,0.1);
      box-shadow: 0 12px 32px rgba(0,0,0,0.45); pointer-events: none; max-width: 80vw; }
  `;

  // @font-face inside a shadow root is ignored by Chrome, so the bundled Manrope is registered on the
  // page's FontFaceSet under a private family name. If the page blocks it, the system font stack is used.
  let overlayFontRequested = false;
  function loadOverlayFont() {
    if (overlayFontRequested || !document.fonts || typeof FontFace !== "function") return;
    overlayFontRequested = true;
    try {
      const url = chrome.runtime.getURL("fonts/Manrope-Variable.woff2");
      const face = new FontFace("DPD Manrope", `url("${url}") format("woff2")`, { weight: "200 800" });
      document.fonts.add(face);
      face.load().catch(() => {});
    } catch {
      /* runtime unavailable or font blocked: keep the fallback stack */
    }
  }

  function ensureUI() {
    if (state.ui && state.ui.host.isConnected) return state.ui;
    loadOverlayFont();
    const host = document.createElement(HOST_TAG);
    host.setAttribute(
      "style",
      "all: initial !important; position: fixed !important; inset: 0 !important; display: block !important;" +
        " pointer-events: none !important; z-index: 2147483647 !important; contain: layout style !important;"
    );
    const shadow = host.attachShadow({ mode: "closed" });
    const style = document.createElement("style");
    style.textContent = OVERLAY_CSS;
    const layer = document.createElement("div");
    layer.className = "layer";
    const tip = document.createElement("div");
    tip.className = "tip";
    tip.id = "dpd-tip";
    tip.setAttribute("role", "tooltip");
    tip.hidden = true;
    layer.appendChild(tip);
    shadow.append(style, layer);
    document.documentElement.appendChild(host);

    let scheduled = false;
    const schedule = () => {
      if (scheduled) return;
      scheduled = true;
      requestAnimationFrame(() => {
        scheduled = false;
        positionAll();
      });
    };
    window.addEventListener("scroll", schedule, { capture: true, passive: true });
    window.addEventListener("resize", schedule, { passive: true });
    // Catch layout changes (lazy content, animations) cheaply.
    setInterval(() => {
      if (state.ui && state.ui.groups.length) schedule();
    }, 700);

    state.ui = { host, shadow, layer, tip, groups: [], schedule, tipOwner: null };
    return state.ui;
  }

  function clearHighlights() {
    for (const { el, type, fn } of state.pageListeners) el.removeEventListener(type, fn);
    state.pageListeners = [];
    if (!state.ui) return;
    for (const g of state.ui.groups) g.box.remove();
    state.ui.groups = [];
    hideTip();
  }

  function render() {
    clearHighlights();
    if (!state.highlightsOn || !state.detections.length) return;
    const ui = ensureUI();
    // Group detections by element so one element gets one outline and a row of tags.
    const byEl = new Map();
    for (const d of state.detections) {
      if (!byEl.has(d.el)) byEl.set(d.el, []);
      byEl.get(d.el).push(d);
    }
    for (const [el, dets] of byEl) {
      dets.sort((a, b) => b.confidence - a.confidence);
      const box = document.createElement("div");
      box.className = "box";
      box.style.setProperty("--c", CAT[dets[0].category].color);
      const tags = document.createElement("div");
      tags.className = "tags";
      for (const d of dets) {
        const tag = document.createElement("span");
        tag.className = "tag";
        tag.tabIndex = 0;
        tag.style.setProperty("--c", CAT[d.category].color);
        tag.setAttribute("role", "note");
        tag.setAttribute("aria-label", `${CAT[d.category].label}, ${Math.round(d.confidence * 100)}% confidence. ${d.reason}`);
        tag.setAttribute("aria-describedby", "dpd-tip");
        const name = document.createElement("span");
        name.textContent = CAT[d.category].label;
        const pct = document.createElement("span");
        pct.className = "pct";
        pct.textContent = Math.round(d.confidence * 100) + "%";
        tag.append(name, pct);
        tag.addEventListener("mouseenter", () => showTip(d, box));
        tag.addEventListener("mouseleave", hideTip);
        tag.addEventListener("focus", () => showTip(d, box));
        tag.addEventListener("blur", hideTip);
        tags.appendChild(tag);
      }
      box.appendChild(tags);
      ui.layer.insertBefore(box, ui.tip);
      const group = { el, dets, box };
      ui.groups.push(group);

      const enter = () => showTip(dets[0], box);
      el.addEventListener("mouseenter", enter);
      el.addEventListener("mouseleave", hideTip);
      state.pageListeners.push({ el, type: "mouseenter", fn: enter }, { el, type: "mouseleave", fn: hideTip });
    }
    positionAll();
  }

  function placeBox(box, rect) {
    const pad = 3;
    box.style.left = rect.left - pad + "px";
    box.style.top = rect.top - pad + "px";
    box.style.width = rect.width + pad * 2 + "px";
    box.style.height = rect.height + pad * 2 + "px";
  }

  function positionAll() {
    if (!state.ui) return;
    for (const g of state.ui.groups) {
      const r = g.el.isConnected ? g.el.getBoundingClientRect() : null;
      if (!r || (r.width === 0 && r.height === 0)) {
        g.box.style.display = "none";
        continue;
      }
      g.box.style.display = "";
      placeBox(g.box, r);
      g.box.classList.toggle("below", r.top < 12);
    }
    if (state.ui.tipOwner) positionTip(state.ui.tipOwner);
  }

  function showTip(d, box) {
    const ui = ensureUI();
    const tip = ui.tip;
    tip.replaceChildren();
    tip.style.setProperty("--c", CAT[d.category].color);
    const head = document.createElement("div");
    head.className = "tip-head";
    const dot = document.createElement("span");
    dot.className = "tip-dot";
    const label = document.createElement("span");
    label.textContent = CAT[d.category].label;
    const pct = document.createElement("span");
    pct.className = "tip-pct";
    pct.textContent = Math.round(d.confidence * 100) + "% confidence";
    head.append(dot, label, pct);
    const reason = document.createElement("div");
    reason.className = "tip-reason";
    reason.textContent = d.reason;
    tip.append(head, reason);
    tip.hidden = false;
    ui.tipOwner = box;
    positionTip(box);
  }

  function positionTip(box) {
    const tip = state.ui.tip;
    const b = box.getBoundingClientRect();
    const t = tip.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    let top = b.bottom + 8;
    if (top + t.height > vh - 8) top = Math.max(8, b.top - t.height - 30);
    const left = Math.min(Math.max(8, b.left), Math.max(8, vw - t.width - 8));
    tip.style.left = left + "px";
    tip.style.top = top + "px";
  }

  function hideTip() {
    if (!state.ui) return;
    state.ui.tip.hidden = true;
    state.ui.tipOwner = null;
  }

  function pulse(box, color) {
    if (prefersReducedMotion()) {
      box.animate([{ opacity: 1 }, { opacity: 0.3 }, { opacity: 1 }], { duration: 900, iterations: 2 });
      return;
    }
    box.animate(
      [
        { boxShadow: `0 0 0 0 color-mix(in srgb, ${color} 70%, transparent)` },
        { boxShadow: `0 0 0 14px color-mix(in srgb, ${color} 0%, transparent)` },
      ],
      { duration: 800, iterations: 3, easing: "ease-out" }
    );
  }

  function focusDetection(clientId) {
    const d = state.detections.find((x) => x.client_id === clientId);
    if (!d || !d.el.isConnected) return false;
    d.el.scrollIntoView({ block: "center", inline: "nearest", behavior: prefersReducedMotion() ? "auto" : "smooth" });
    const color = CAT[d.category].color;
    const group = state.ui && state.ui.groups.find((g) => g.el === d.el);
    if (group) {
      // Wait for smooth scrolling to settle before pulsing.
      setTimeout(() => {
        positionAll();
        pulse(group.box, color);
        showTip(d, group.box);
        setTimeout(hideTip, 3000);
      }, 450);
      return true;
    }
    // Highlights are off: show a temporary outline.
    const ui = ensureUI();
    const box = document.createElement("div");
    box.className = "box";
    box.style.setProperty("--c", color);
    ui.layer.insertBefore(box, ui.tip);
    const follow = () => placeBox(box, d.el.getBoundingClientRect());
    follow();
    const iv = setInterval(follow, 50);
    setTimeout(() => pulse(box, color), 450);
    setTimeout(() => {
      clearInterval(iv);
      box.remove();
    }, 3200);
    return true;
  }

  function toast(message, ms = 3500) {
    const ui = ensureUI();
    const t = document.createElement("div");
    t.className = "toast";
    t.setAttribute("role", "status");
    t.textContent = message;
    ui.layer.appendChild(t);
    setTimeout(() => t.remove(), ms);
  }

  // ---------------------------------------------------------------------------
  // "Report missed pattern" picker
  // ---------------------------------------------------------------------------

  function startPicker() {
    if (state.picker) return;
    const ui = ensureUI();
    const box = document.createElement("div");
    box.className = "pickbox";
    const banner = document.createElement("div");
    banner.className = "banner";
    banner.setAttribute("role", "status");
    const dot = document.createElement("span");
    dot.className = "dot";
    const msg = document.createElement("span");
    msg.textContent = "Click the element that contains the missed pattern";
    const kbd = document.createElement("kbd");
    kbd.textContent = "Esc";
    const cancel = document.createElement("span");
    cancel.textContent = "to cancel";
    banner.append(dot, msg, kbd, cancel);
    ui.layer.append(box, banner);
    hideTip();

    let target = null;
    const isPage = (t) => t instanceof Element && t !== ui.host && t !== document.documentElement && t !== document.body;
    const onOver = (e) => {
      const t = e.target;
      if (!isPage(t)) return;
      target = t;
      const r = t.getBoundingClientRect();
      box.style.display = "block";
      placeBox(box, r);
    };
    const swallow = (e) => {
      e.preventDefault();
      e.stopPropagation();
      e.stopImmediatePropagation();
    };
    const onClick = (e) => {
      swallow(e);
      const t = isPage(e.target) ? e.target : target;
      if (!t) return;
      const text = norm(t.innerText || t.textContent || "").slice(0, MAX_TEXT);
      if (text.length < 3) {
        toast("That element has no readable text — pick another one.", 2500);
        return;
      }
      const pick = { text, selector: selectorFor(t), url: location.href, page_title: document.title || "", ts: Date.now() };
      stop();
      chrome.storage.local
        .set({ dpdPendingPick: pick })
        .then(() => toast("Selected. Open the Dark Pattern Detector to finish your report.", 5000))
        .catch(() => toast("Couldn't save the selection — please try again.", 4000));
    };
    const onKey = (e) => {
      if (e.key === "Escape") {
        swallow(e);
        stop();
        toast("Report cancelled.", 2000);
      }
    };
    const blockers = ["mousedown", "mouseup", "pointerdown", "pointerup", "dblclick", "auxclick", "contextmenu"];
    const opts = { capture: true };
    window.addEventListener("mouseover", onOver, opts);
    window.addEventListener("click", onClick, opts);
    window.addEventListener("keydown", onKey, opts);
    for (const b of blockers) window.addEventListener(b, swallow, opts);

    function stop() {
      window.removeEventListener("mouseover", onOver, opts);
      window.removeEventListener("click", onClick, opts);
      window.removeEventListener("keydown", onKey, opts);
      for (const b of blockers) window.removeEventListener(b, swallow, opts);
      box.remove();
      banner.remove();
      state.picker = null;
    }
    state.picker = { stop };
  }

  // ---------------------------------------------------------------------------
  // Messaging
  // ---------------------------------------------------------------------------

  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (!msg || typeof msg.type !== "string" || !msg.type.startsWith("dpd:")) return;
    if (sender.id !== chrome.runtime.id) return;
    switch (msg.type) {
      case "dpd:ping":
        sendResponse({ ok: true });
        return;
      case "dpd:scan": {
        if (state.picker) state.picker.stop();
        if (!state.scanPromise) {
          state.scanPromise = scan(msg.ruleset, msg.highlights).finally(() => {
            state.scanPromise = null;
          });
        }
        state.scanPromise.then(
          (result) => sendResponse({ ok: true, ...result }),
          (err) => sendResponse({ ok: false, error: String((err && err.message) || err) })
        );
        return true; // async response
      }
      case "dpd:focus":
        sendResponse({ ok: focusDetection(msg.client_id) });
        return;
      case "dpd:highlights":
        state.highlightsOn = !!msg.enabled;
        render();
        sendResponse({ ok: true });
        return;
      case "dpd:pick":
        startPicker();
        sendResponse({ ok: true });
        return;
      default:
        return;
    }
  });
})();
