/* Shared text scoring — CONTRACT section 2.1 (must stay identical to the backend's Python version).
 *
 * Written as a plain script (no import/export) so the same file can be:
 *   - injected as a classic content script (chrome.scripting.executeScript({files}))
 *   - imported for side effects by ES modules / Node (`import "./scoring.js"`)
 * It exposes `globalThis.DPScoring` (and `module.exports` under CommonJS).
 */
(function (root) {
  "use strict";

  var CATEGORIES = ["fake_urgency", "scarcity", "confirmshaming", "hidden_costs", "forced_action"];

  /** Collapse whitespace and trim. */
  function normalizeText(text) {
    return String(text == null ? "" : text).replace(/\s+/g, " ").trim();
  }

  function round2(x) {
    return Math.round(x * 100) / 100;
  }

  /**
   * Pre-compile a ruleset's regexes once. Rules with an invalid pattern are skipped
   * (a bad server-side rule must never break detection).
   */
  function compileRuleset(ruleset) {
    if (ruleset && ruleset.__compiled) return ruleset;
    var rules = [];
    var list = (ruleset && Array.isArray(ruleset.rules)) ? ruleset.rules : [];
    for (var i = 0; i < list.length; i++) {
      var r = list[i];
      if (!r || r.enabled === false || typeof r.pattern !== "string") continue;
      if (CATEGORIES.indexOf(r.category) === -1) continue;
      var re;
      try {
        re = new RegExp(r.pattern, "i");
      } catch (e) {
        if (typeof console !== "undefined") console.warn("[DPScoring] invalid pattern skipped:", r.id, e && e.message);
        continue;
      }
      rules.push({ id: r.id, category: r.category, weight: Number(r.weight) || 0, reason: r.reason || "", re: re });
    }
    return {
      __compiled: true,
      version: ruleset ? ruleset.version : null,
      threshold: ruleset && typeof ruleset.threshold === "number" ? ruleset.threshold : 0.5,
      rules: rules
    };
  }

  /**
   * score(text, ruleset) -> { [category]: { confidence, rule_ids } }
   * Only categories with confidence >= threshold are returned.
   */
  function score(text, ruleset) {
    var rs = compileRuleset(ruleset);
    var t = normalizeText(text);
    var out = {};
    if (!t) return out;
    for (var c = 0; c < CATEGORIES.length; c++) {
      var cat = CATEGORIES[c];
      var maxW = -1;
      var ids = [];
      for (var i = 0; i < rs.rules.length; i++) {
        var r = rs.rules[i];
        if (r.category !== cat) continue;
        if (r.re.test(t)) {
          ids.push(r.id);
          if (r.weight > maxW) maxW = r.weight;
        }
      }
      if (!ids.length) continue;
      var conf = maxW + 0.08 * (ids.length - 1);
      conf = round2(Math.min(conf, 0.99));
      if (conf >= rs.threshold) out[cat] = { confidence: conf, rule_ids: ids };
    }
    return out;
  }

  /** Human-readable reason for a category match: the reason of the strongest matching rule. */
  function reasonFor(ruleIds, ruleset) {
    var rs = compileRuleset(ruleset);
    var best = null;
    for (var i = 0; i < rs.rules.length; i++) {
      var r = rs.rules[i];
      if (ruleIds.indexOf(r.id) !== -1 && (!best || r.weight > best.weight)) best = r;
    }
    return best ? best.reason : "";
  }

  var api = {
    CATEGORIES: CATEGORIES,
    normalizeText: normalizeText,
    compileRuleset: compileRuleset,
    score: score,
    reasonFor: reasonFor,
    round2: round2
  };

  root.DPScoring = api;
  if (typeof module === "object" && module && module.exports) module.exports = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
