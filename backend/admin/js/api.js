// Thin fetch wrapper for the same-origin API. Admin key lives in sessionStorage only.

const KEY_STORAGE = "dpd-admin-key";

export class ApiError extends Error {
  constructor(status, detail) {
    super(detail || `Request failed (${status})`);
    this.status = status;
    this.detail = detail;
  }
}

export function getKey() {
  try { return sessionStorage.getItem(KEY_STORAGE) || ""; } catch { return ""; }
}
export function setKey(key) {
  try { sessionStorage.setItem(KEY_STORAGE, key); } catch { /* private mode */ }
}
export function clearKey() {
  try { sessionStorage.removeItem(KEY_STORAGE); } catch { /* ignore */ }
}

function detailFrom(body, status) {
  if (!body) return `Request failed (${status})`;
  const d = body.detail;
  if (typeof d === "string") return d;
  // FastAPI validation errors: [{loc, msg, type}]
  if (Array.isArray(d)) return d.map((e) => e.msg || JSON.stringify(e)).join("; ");
  return `Request failed (${status})`;
}

/**
 * request("/api/admin/stats", { admin: true })
 * Throws ApiError. A 401 on an admin call also dispatches "auth:required" on window.
 */
export async function request(path, { method = "GET", body, admin = false, query, key } = {}) {
  let url = path;
  if (query) {
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries(query)) {
      if (v !== undefined && v !== null && v !== "") qs.set(k, String(v));
    }
    const s = qs.toString();
    if (s) url += (url.includes("?") ? "&" : "?") + s;
  }
  const headers = { Accept: "application/json" };
  if (body !== undefined) headers["Content-Type"] = "application/json";
  if (admin) headers["X-Admin-Key"] = key ?? getKey();

  let res;
  try {
    res = await fetch(url, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined });
  } catch {
    window.dispatchEvent(new CustomEvent("api:unreachable"));
    throw new ApiError(0, "Can't reach the API. Check that the server is running.");
  }

  let data = null;
  const text = await res.text();
  if (text) {
    try { data = JSON.parse(text); } catch { data = null; }
  }

  if (!res.ok) {
    if (res.status === 401 && admin && key === undefined) {
      window.dispatchEvent(new CustomEvent("auth:required"));
    }
    throw new ApiError(res.status, detailFrom(data, res.status));
  }
  return data;
}

export const api = {
  health: () => request("/api/health"),
  stats: (key) => request("/api/admin/stats", { admin: true, key }),
  feedback: (query) => request("/api/feedback", { admin: true, query }),
  reviewFeedback: (id, body) => request(`/api/admin/feedback/${encodeURIComponent(id)}`, { method: "PATCH", admin: true, body }),
  dataset: (query) => request("/api/admin/dataset", { admin: true, query }),
  scans: (query) => request("/api/scans", { admin: true, query }),
  rulesets: () => request("/api/admin/rulesets", { admin: true }),
  ruleset: (v) => request(`/api/admin/rulesets/${encodeURIComponent(v)}`, { admin: true }),
  build: () => request("/api/admin/rulesets/build", { method: "POST", admin: true }),
  evaluate: (v) => request(`/api/admin/rulesets/${encodeURIComponent(v)}/evaluate`, { method: "POST", admin: true }),
  activate: (v) => request(`/api/admin/rulesets/${encodeURIComponent(v)}/activate`, { method: "POST", admin: true }),
  evaluations: () => request("/api/admin/evaluations", { admin: true }),
};
