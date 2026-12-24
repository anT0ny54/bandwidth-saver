// Bandwidth Saver — shared defaults
// Single source of truth. options.js and popup.js import this.
// content.js, prehook.js and service-worker.js inline a copy (search "KEEP IN SYNC").
//
// Defaults mirror the original extension (ayastreb/bandwidth-hero):
//   convertBw: true  → grayscale: true
//   Normal quality preset: 60

export const DEFAULTS = {
  enabled:          true,
  saveData:         true,   // Send Save-Data: on on web requests
  quality:          60,     // Normal preset
  grayscale:        true,   // matches original convertBw: true — grayscale ON by default
  maxWidth:         768,    // HD preset; 0 = no limit
  excludeDomains:   "",
  fallbackToOrigin: true,   // always restore original URL if the proxied image errors
};

const BOOLEAN_SETTING_KEYS = new Set([
  "enabled", "saveData", "grayscale", "fallbackToOrigin"
]);
const NUMERIC_SETTING_KEYS = new Set(["quality", "maxWidth"]);

function isValidSettingValue(key, value) {
  if (BOOLEAN_SETTING_KEYS.has(key)) return typeof value === "boolean";
  if (NUMERIC_SETTING_KEYS.has(key)) {
    if (typeof value === "number") return Number.isFinite(value);
    return typeof value === "string" && value.trim() !== "" &&
      Number.isFinite(Number(value));
  }
  return typeof value === "string";
}

// Keep only recognized settings with compatible primitive values. Storage can
// contain keys left by older/newer builds or unrelated integrations; allowing
// those keys into the UI state or local mirror makes snapshots grow unchecked.
export function pickSettings(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const picked = {};
  for (const key of Object.keys(DEFAULTS)) {
    if (Object.prototype.hasOwnProperty.call(value, key) &&
        isValidSettingValue(key, value[key])) {
      picked[key] = value[key];
    }
  }
  return picked;
}

// Reduces one exclusion entry to the bare hostname that page hosts are matched
// against. Optional scheme and path, a leading "*." or dots, and trailing dots
// are dropped. Internationalized names are converted to their ASCII (punycode)
// form, because location.hostname and DNR use that form.
// KEEP IN SYNC across defaults.js, content.js, prehook.js and service-worker.js.
function normalizeDomainToken(token) {
  const host = String(token).toLowerCase()
    .replace(/^[a-z][a-z0-9+.-]*:\/\//, "").split("/")[0]
    .replace(/^(?:\*\.|\.)+/, "").replace(/\.+$/, "");
  if (!host || host === "*") return "";
  try { return new URL("http://" + host).hostname.replace(/\.+$/, ""); }
  catch { return host; }
}

// Stored numeric settings. Read leniently (numbers and numeric strings), exactly
// as prehook.js and content.js read them, so every surface agrees on the value
// that is actually applied. Returns NaN for booleans, null, blank or non-finite.
function storedNumber(value) {
  if (typeof value !== "number" && typeof value !== "string") return NaN;
  if (typeof value === "string" && value.trim() === "") return NaN;
  const n = Number(value);
  return Number.isFinite(n) ? n : NaN;
}

// Quality as applied by the interception layers: truncated and clamped to 1..100.
// Corrupt values fall back to the default instead of highlighting nothing.
export function normalizeQuality(value) {
  const n = storedNumber(value);
  return Number.isFinite(n) ? Math.max(1, Math.min(100, Math.trunc(n))) : DEFAULTS.quality;
}

// Max width as applied by the interception layers: a safe, non-negative whole
// number. Negative and unsafe values fall back to the default; 0 means no limit.
export function normalizeWidth(value) {
  const n = storedNumber(value);
  // Check the untruncated value first: Math.trunc(-0.5) is -0, which compares
  // >= 0 and would otherwise make a negative width look valid.
  return Number.isFinite(n) && n >= 0 && Number.isSafeInteger(Math.trunc(n))
    ? Math.trunc(n)
    : DEFAULTS.maxWidth;
}

// Highlights the preset button whose data attribute (data-q or data-w) equals
// value. No button is highlighted when value matches none of them.
export function markPresetButtons(buttons, dataKey, value) {
  buttons.forEach(b => {
    const on = Number(b.dataset[dataKey]) === Number(value);
    b.classList.toggle("active", on);
    b.setAttribute("aria-pressed", String(on));
  });
}

// Typed custom values are stricter than stored values: only a plain run of
// digits counts, so "6e1", "1.5", "55abc" and " " are all rejected (NaN).
export function parseTypedInteger(text) {
  const trimmed = String(text ?? "").trim();
  return /^\d+$/.test(trimmed) ? Number(trimmed) : NaN;
}

// Normalizes the keys of a storage.onChanged payload exactly like a full snapshot:
// unknown keys are ignored, and a removed or malformed recognized value resolves
// to its shared default. Returns { key: normalizedValue } for recognized keys only.
// Used by popup.js and options.js; content.js and service-worker.js keep their own
// copies because classic scripts cannot import this module.
export function normalizeSettingChanges(changes) {
  const normalized = {};
  for (const [key, change] of Object.entries(changes)) {
    if (!Object.prototype.hasOwnProperty.call(DEFAULTS, key)) continue;
    const value = change.newValue === undefined ? DEFAULTS[key] : change.newValue;
    const picked = pickSettings({ [key]: value });
    normalized[key] = Object.prototype.hasOwnProperty.call(picked, key)
      ? picked[key]
      : DEFAULTS[key];
  }
  return normalized;
}

// Normalizes an exclusion list (space/comma/whitespace separated) into bare
// lowercase hostnames: optional scheme, path, and leading/trailing dots are
// stripped. Shared by popup.js and options.js.
export function parseDomains(text) {
  return String(text || "")
    .split(/[,\s]+/)
    .map(normalizeDomainToken)
    .filter(Boolean);
}

// Bounds a storage or extension-API read so a Chromium fork that drops its
// callback cannot leave a settings action pending forever. Shared by popup.js
// and options.js; a late settlement is ignored once the timeout has fired.
export function withTimeout(promise, label, ms = 5000) {
  let timer;
  return Promise.race([
    Promise.resolve(promise),
    new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error(`${label} timed out`)), ms);
    })
  ]).finally(() => clearTimeout(timer));
}

// Tab callbacks are deliberately bounded. A few Chromium forks can leave an
// extension API operation pending without invoking its callback; callers must
// not wait forever after a setting has already been saved. Callback form also
// works in classic/older extension contexts that do not expose Promise APIs.
const TAB_API_TIMEOUT_MS = 5000;
function callTabsApi(invoke) {
  return new Promise(resolve => {
    let settled = false;
    let timer;
    const finish = (ok, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ ok, value });
    };
    timer = setTimeout(() => finish(false), TAB_API_TIMEOUT_MS);
    try {
      invoke(value => {
        const error = chrome.runtime.lastError;
        finish(!error, value);
      });
    } catch {
      finish(false);
    }
  });
}

// Reloads the web page the user is working on. The active tab wins when it is
// an HTTP(S) page. With fallbackToRecent (used by the settings tab, which is
// itself the active tab after opening from the popup) the most recently
// accessed HTTP(S) tab in the same window is reloaded instead. Chromium added
// Tab.lastAccessed in version 121; on older versions, use the nearest web tab
// by tab-strip index rather than treating every candidate as equally recent.
// Query and reload callbacks have independent watchdogs; errors/timeouts are
// swallowed because the user can still reload the page manually.
export async function reloadWebTab({ fallbackToRecent = false } = {}) {
  const isHttpUrl = url => /^https?:\/\//i.test(String(url || ""));
  const reload = async tabId => {
    await callTabsApi(callback => chrome.tabs.reload(tabId, {}, callback));
  };
  try {
    if (!fallbackToRecent) {
      // Popup path: only the active tab can be reloaded, so ask for that tab
      // alone instead of listing every tab in the window.
      const activeQuery = await callTabsApi(callback =>
        chrome.tabs.query({ active: true, currentWindow: true }, callback)
      );
      if (!activeQuery.ok || !Array.isArray(activeQuery.value)) return;
      const activeTab = activeQuery.value[0];
      if (activeTab?.id != null && isHttpUrl(activeTab.url)) {
        await reload(activeTab.id);
      }
      return;
    }

    // Settings-tab path: the active tab is the settings page itself, so the
    // full window listing is needed to choose the recent or nearest web tab.
    const query = await callTabsApi(callback =>
      chrome.tabs.query({ currentWindow: true }, callback)
    );
    if (!query.ok || !Array.isArray(query.value)) return;
    const tabs = query.value;
    const active = tabs.find(t => t.active);
    if (active?.id != null && isHttpUrl(active.url)) {
      await reload(active.id);
      return;
    }

    const pages = tabs.filter(tab => tab.id != null && isHttpUrl(tab.url));
    // Use timestamps only when the API supplied one for every candidate.
    // A partial set must not silently rank tabs without timestamps last.
    const hasCompleteAccessTimestamps = pages.length > 0 &&
      pages.every(tab => Number.isFinite(tab.lastAccessed));
    pages.sort((a, b) => {
      if (hasCompleteAccessTimestamps && a.lastAccessed !== b.lastAccessed) {
        return b.lastAccessed - a.lastAccessed;
      }

      // Tab.lastAccessed is unavailable before Chrome 121. The settings tab
      // is active in this case, so the closest eligible tab is the best
      // available approximation of the page the user came from. When two
      // tabs are equally close, prefer the tab immediately before settings:
      // options pages are commonly opened next to their source tab.
      if (Number.isInteger(active?.index) && Number.isInteger(a.index) && Number.isInteger(b.index)) {
        const distance = Math.abs(a.index - active.index) - Math.abs(b.index - active.index);
        if (distance) return distance;
      }
      return (Number(a.index) || 0) - (Number(b.index) || 0);
    });

    const page = pages[0];
    if (page?.id != null) await reload(page.id);
  } catch {}
}
