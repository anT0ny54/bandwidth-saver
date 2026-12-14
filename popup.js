import {
  DEFAULTS, markPresetButtons, normalizeQuality, normalizeSettingChanges,
  parseDomains, pickSettings, reloadWebTab, withTimeout
} from "./defaults.js";

const $ = id => document.getElementById(id);

const enabledEl   = $("enabled");
const grayscaleEl = $("grayscale");
const ctrlCard    = $("ctrlCard");
const headerSub   = $("headerSub");
const statusState = $("statusState");
const statusText  = $("statusText");
const nudge       = $("nudge");
const reloadBtn   = $("reloadBtn");
const siteNameEl  = $("siteName");
const sitePillEl  = $("sitePill");
const excludeBtn  = $("excludeBtn");
const settingsBtn = $("settingsBtn");
const presetBtns  = Array.from(document.querySelectorAll("#qualityPresets .preset"));

// Prevent actions from using DEFAULTS before the first storage read completes.
// The exclusion action must never overwrite a stored list with an empty one.
const startupControls = Array.from(document.querySelectorAll("button, input"));
const startupDisabledStates = new Map(startupControls.map(control => [control, control.disabled]));
startupControls.forEach(control => { control.disabled = true; });

// Full settings state. Storage change events only carry the changed keys, so they
// must be merged into this — merging into DEFAULTS reset unchanged keys (e.g. a
// disabled extension appeared enabled after toggling grayscale).
let state = { ...DEFAULTS };
let initialLoadPending = true;
let settingsLoaded = false;
const initialSyncOverrides = Object.create(null);
// True once the stored exclusion list is known: after a successful initial read,
// or when a storage change carries excludeDomains. Writing the list while it is
// unknown would replace every stored entry with the defaults or the current host.
let excludeListKnown = false;
let currentHost  = "";
let currentIsWeb = false;

// ── Helpers ───────────────────────────────────────────────────────────────────

const coversHost = (host, domain) => host === domain || host.endsWith(`.${domain}`);

// Custom qualities should not masquerade as the closest built-in preset.
function setActivePreset(q) {
  markPresetButtons(presetBtns, "q", q);
}

function showNudge() {
  nudge.classList.add("show");
}

// ── UI state ──────────────────────────────────────────────────────────────────

function applyUI(d) {
  enabledEl.checked   = !!d.enabled;
  grayscaleEl.checked = !!d.grayscale;
  // Highlight the value the interception layers actually apply (truncated and
  // clamped), not the raw stored value, so a corrupt entry cannot hide the preset.
  setActivePreset(normalizeQuality(d.quality));
  updateEnabledUI(!!d.enabled);
}

function updateEnabledUI(enabled) {
  // Only the compression-settings card dims — the enable toggle itself is in a
  // separate card above and stays fully interactive at all times.
  ctrlCard.classList.toggle("card-dim", !enabled);
  headerSub.textContent = enabled ? "Active" : "Disabled";
  statusState.classList.toggle("active", enabled);
  statusText.textContent = enabled ? "Compression active" : "Compression disabled";
}

// ── Load ──────────────────────────────────────────────────────────────────────

async function load() {
  let stored;
  try {
    stored = await withTimeout(chrome.storage.sync.get(DEFAULTS), "Settings read");
    if (!stored || typeof stored !== "object" || Array.isArray(stored)) {
      throw new Error("Invalid settings snapshot");
    }
    settingsLoaded = true;
    excludeListKnown = true;
  } catch {
    // A failed or silently dropped storage read must not leave the popup stuck
    // on the "Checking status…" placeholder. The exclusion list stays unknown,
    // so its action remains disabled until a complete list is received.
    stored = DEFAULTS;
  }
  // A storage.onChanged event can beat this asynchronous read. Overlay those
  // newer values so the older snapshot cannot roll the UI back.
  state = { ...DEFAULTS, ...pickSettings(stored), ...pickSettings(initialSyncOverrides) };
  // The overlay map is only read by this first load; drop it so the stale
  // entries cannot linger for the life of the popup.
  for (const k of Object.keys(initialSyncOverrides)) delete initialSyncOverrides[k];
  initialLoadPending = false;
  applyUI(state);
  // Site detection is independent of settings readiness. If a browser fork
  // drops tabs.query's callback/promise, the rest of the popup must remain usable.
  void detectSite().then(() => {
    renderSiteUI(state);
    restoreStartupControls();
  }, () => restoreStartupControls());
}
function restoreStartupControls() {
  startupControls.forEach(control => {
    control.disabled = startupDisabledStates.get(control) ||
      (control === excludeBtn && (!currentIsWeb || !excludeListKnown));
  });
}
load().then(restoreStartupControls, restoreStartupControls);

// ── Enable toggle ─────────────────────────────────────────────────────────────

enabledEl.addEventListener("change", async () => {
  const enabled = enabledEl.checked;
  try {
    await chrome.storage.sync.set({ enabled });
  } catch {
    enabledEl.checked = !!state.enabled;
    updateEnabledUI(!!state.enabled);
    return;
  }
  state.enabled = enabled;
  updateEnabledUI(enabled);
  await reloadWebTab();
  window.close();
});

// ── Grayscale ─────────────────────────────────────────────────────────────────
// Grayscale is applied server-side by the proxy (filt=greyscale). Images already on
// the page can't change without a reload.

grayscaleEl.addEventListener("change", async () => {
  const grayscale = grayscaleEl.checked;
  try {
    await chrome.storage.sync.set({ grayscale });
  } catch {
    grayscaleEl.checked = !!state.grayscale;
    return;
  }
  state.grayscale = grayscale;
  if (!settingsLoaded || state.enabled) showNudge();
});

// ── Quality presets ───────────────────────────────────────────────────────────

presetBtns.forEach(btn => {
  btn.addEventListener("click", async () => {
    const quality = Number(btn.dataset.q);
    const previousQuality = normalizeQuality(state.quality);
    setActivePreset(quality);
    try {
      await chrome.storage.sync.set({ quality });
    } catch {
      // Revert to the last quality that actually reached storage. Keep state
      // current on success too, so this revert reflects the latest applied
      // preset even when the storage.onChanged echo has not arrived yet.
      setActivePreset(normalizeQuality(state.quality));
      return;
    }
    state.quality = quality;
    // When the initial read failed, state.quality is only a UI fallback, not
    // proof of the quality currently used by the open page. Reload after a
    // successful write rather than accidentally leaving stale proxy URLs.
    if (!settingsLoaded || (state.enabled && quality !== previousQuality)) {
      await reloadWebTab();
    }
    window.close();
  });
});

// ── Reload current tab ────────────────────────────────────────────────────────

reloadBtn.addEventListener("click", async () => {
  await reloadWebTab();
  window.close();
});

// ── Site card ─────────────────────────────────────────────────────────────────

// The active tab cannot change while the popup is open, so it is resolved once;
// later exclusion-list changes only re-render the pill/button.
async function detectSite() {
  let tab;
  try {
    [tab] = await withTimeout(
      chrome.tabs.query({ active: true, currentWindow: true }),
      "Active-tab lookup"
    );
  } catch {
    siteNameEl.textContent = "Unavailable";
    excludeBtn.disabled = true;
    return;
  }

  if (!tab?.url) {
    siteNameEl.textContent = "No active tab";
    excludeBtn.disabled = true;
    return;
  }

  let parsed;
  try { parsed = new URL(tab.url); }
  catch { siteNameEl.textContent = "Unknown"; excludeBtn.disabled = true; return; }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    siteNameEl.textContent = parsed.protocol.replace(":", "") + " page";
    sitePillEl.style.display = "none";
    excludeBtn.textContent = "Not a web page";
    excludeBtn.disabled = true;
    return;
  }

  currentIsWeb = true;
  // A fully qualified host ("example.com.") must match the same entry as
  // "example.com": content.js and the stored list both drop trailing dots.
  currentHost  = parsed.hostname.toLowerCase().replace(/\.+$/, "");
  siteNameEl.textContent = currentHost;
  excludeBtn.disabled = false;
}

function renderSiteUI(d) {
  if (!currentIsWeb) return;
  const excluded = parseDomains(d.excludeDomains);
  if (excluded.some(domain => coversHost(currentHost, domain))) {
    sitePillEl.textContent = "Excluded";
    sitePillEl.style.display = "";
    excludeBtn.textContent = "✕ Remove exclusion";
  } else {
    sitePillEl.style.display = "none";
    excludeBtn.textContent = "Exclude this site";
  }
}

// ── Exclude / re-include current site ────────────────────────────────────────

excludeBtn.addEventListener("click", async () => {
  if (!currentIsWeb || !currentHost || !excludeListKnown) return;
  // `state` is kept current by the storage.onChanged listener below, so no
  // redundant storage.sync read is needed here.
  const list = new Set(parseDomains(state.excludeDomains));
  const covering = Array.from(list).filter(domain => coversHost(currentHost, domain));
  // Re-including must drop EVERY entry that covers this host (e.g. both
  // "example.com" and "www.example.com"); removing only the first left the
  // site excluded while the button claimed otherwise.
  if (covering.length) covering.forEach(domain => list.delete(domain));
  else list.add(currentHost);
  const excludeDomains = Array.from(list).join(" ");
  try {
    await chrome.storage.sync.set({ excludeDomains });
  } catch {
    renderSiteUI(state); // storage did not change; restore the current pill/button
    return;
  }
  state.excludeDomains = excludeDomains;
  renderSiteUI(state); // refresh the pill/button immediately
  if (state.enabled) showNudge(); // active proxy URLs need a reload to reflect the change
});

// ── Open settings page ────────────────────────────────────────────────────────
// chrome.runtime.openOptionsPage() breaks on Kiwi/Cromite (popup opens as tab).
// tabs.create() works everywhere.

settingsBtn.addEventListener("click", () => {
  const fallback = () => {
    try {
      chrome.runtime.openOptionsPage?.(() => {
        // Read lastError inside the callback for older callback-only browsers.
        void chrome.runtime.lastError;
      });
    } catch {}
  };
  try {
    chrome.tabs.create({ url: chrome.runtime.getURL("options.html") }, () => {
      if (chrome.runtime.lastError) fallback();
    });
  } catch {
    fallback();
  }
});

// ── Sync with changes made on the settings page ───────────────────────────────

chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== "sync") return;
  // Apply directly from the change payload — no redundant storage re-read.
  // Unknown keys are ignored; removed or malformed known values use defaults.
  const changedSettings = normalizeSettingChanges(changes);
  // Ignore sync events containing only unrelated keys; there is no UI state to refresh.
  if (Object.keys(changedSettings).length === 0) return;
  for (const [key, value] of Object.entries(changedSettings)) {
    state[key] = value;
    if (initialLoadPending) initialSyncOverrides[key] = value;
  }
  applyUI(state);
  if (Object.prototype.hasOwnProperty.call(changedSettings, "excludeDomains")) {
    // The change carries the full list, so the exclude action can be used again.
    excludeListKnown = true;
    if (!initialLoadPending) restoreStartupControls();
    renderSiteUI(state);
  }
});
