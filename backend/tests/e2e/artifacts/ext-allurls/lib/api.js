// Backend API client (CONTRACT section 4). All requests time out after 8s.
import { getSettings } from "./settings.js";

const TIMEOUT_MS = 8000;

export class ApiError extends Error {
  /** kind: "network" | "timeout" | "http" */
  constructor(message, { status = 0, kind = "http", detail = null } = {}) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.kind = kind;
    this.detail = detail;
  }
  get offline() {
    return this.kind === "network" || this.kind === "timeout";
  }
}

async function baseUrl() {
  const { apiBaseUrl } = await getSettings();
  return String(apiBaseUrl || "").replace(/\/+$/, "");
}

function detailText(detail) {
  if (!detail) return "";
  if (typeof detail === "string") return detail;
  if (Array.isArray(detail)) {
    // FastAPI 422: [{loc: [...], msg: "..."}]
    return detail
      .map((d) => {
        const field = Array.isArray(d?.loc) ? d.loc.filter((x) => x !== "body").join(".") : "";
        return field ? `${field}: ${d?.msg ?? "invalid"}` : d?.msg ?? String(d);
      })
      .join("; ");
  }
  return typeof detail === "object" ? JSON.stringify(detail) : String(detail);
}

function messageFor(status, data) {
  const detail = detailText(data?.detail);
  switch (status) {
    case 409:
      return detail || "You already sent this feedback.";
    case 429:
      return detail || "Too many feedback reports — please wait a while and try again.";
    case 422:
      return detail ? `Invalid request: ${detail}` : "The server rejected the request as invalid.";
    case 404:
      return detail || "Not found on the server.";
    case 502:
    case 503:
      return detail || "The service is temporarily unavailable.";
    default:
      return detail || `Server error (${status}).`;
  }
}

async function request(path, { method = "GET", body, timeout = TIMEOUT_MS } = {}) {
  const base = await baseUrl();
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeout);
  let res;
  try {
    res = await fetch(base + path, {
      method,
      headers: body !== undefined ? { "Content-Type": "application/json", Accept: "application/json" } : { Accept: "application/json" },
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: ctrl.signal,
      cache: "no-store",
    });
  } catch (e) {
    if (e?.name === "AbortError") {
      throw new ApiError(`The server at ${base} didn't respond within ${timeout / 1000}s.`, { kind: "timeout" });
    }
    throw new ApiError(`Can't reach the server at ${base}.`, { kind: "network" });
  } finally {
    clearTimeout(timer);
  }
  let data = null;
  const text = await res.text().catch(() => "");
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = null;
    }
  }
  if (!res.ok) throw new ApiError(messageFor(res.status, data), { status: res.status, detail: data?.detail ?? null });
  return data;
}

export const api = {
  health: () => request("/api/health", { timeout: 4000 }),
  activeRuleset: () => request("/api/rulesets/active"),
  postScan: (payload) => request("/api/scans", { method: "POST", body: payload }),
  postFeedback: (payload) => request("/api/feedback", { method: "POST", body: payload }),
  explain: (payload) => request("/api/explain", { method: "POST", body: payload, timeout: 20000 }),
};
