// Ruleset loading: server (active) -> cached copy -> bundled rules/default.json.
import { api } from "./api.js";

const CACHE_KEY = "dpdRulesetCache";

function isValidRuleset(rs) {
  return rs && typeof rs === "object" && Number.isInteger(rs.version) && Array.isArray(rs.rules);
}

async function loadBundled() {
  const res = await fetch(chrome.runtime.getURL("rules/default.json"));
  return res.json();
}

/**
 * Returns { ruleset, source: "server"|"cache"|"bundled", online, error }.
 * `online` is true when the backend answered (even if the active ruleset itself failed).
 */
export async function loadRuleset() {
  try {
    const rs = await api.activeRuleset();
    if (!isValidRuleset(rs)) throw new Error("Server returned an invalid ruleset.");
    await chrome.storage.local.set({ [CACHE_KEY]: { ruleset: rs, fetched_at: Date.now() } });
    return { ruleset: rs, source: "server", online: true, error: null };
  } catch (error) {
    // Backend may be reachable even if /rulesets/active failed (e.g. no active version yet).
    let online = false;
    if (!error?.offline) {
      online = await api.health().then(() => true, () => false);
    }
    const { [CACHE_KEY]: cached } = await chrome.storage.local.get(CACHE_KEY);
    if (cached && isValidRuleset(cached.ruleset)) {
      return { ruleset: cached.ruleset, source: "cache", online, error };
    }
    return { ruleset: await loadBundled(), source: "bundled", online, error };
  }
}
