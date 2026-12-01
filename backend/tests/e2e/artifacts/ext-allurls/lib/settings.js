// Settings + install id, persisted in chrome.storage.local.

export const DEFAULT_SETTINGS = Object.freeze({
  apiBaseUrl: "http://localhost:8000",
  theme: "system", // system | light | dark
  highlights: true,
});

const SETTINGS_KEY = "dpdSettings";
const INSTALL_KEY = "dpdInstallId";

export async function getSettings() {
  const { [SETTINGS_KEY]: saved } = await chrome.storage.local.get(SETTINGS_KEY);
  return { ...DEFAULT_SETTINGS, ...(saved || {}) };
}

export async function saveSettings(partial) {
  const next = { ...(await getSettings()), ...partial };
  await chrome.storage.local.set({ [SETTINGS_KEY]: next });
  return next;
}

/** Validates and normalises an API base URL. Returns null when invalid. */
export function normalizeBaseUrl(value) {
  try {
    const u = new URL(String(value).trim());
    if (u.protocol !== "http:" && u.protocol !== "https:") return null;
    return (u.origin + u.pathname).replace(/\/+$/, "");
  } catch {
    return null;
  }
}

export async function getInstallId() {
  const { [INSTALL_KEY]: existing } = await chrome.storage.local.get(INSTALL_KEY);
  if (existing) return existing;
  const id = crypto.randomUUID();
  await chrome.storage.local.set({ [INSTALL_KEY]: id });
  return id;
}
