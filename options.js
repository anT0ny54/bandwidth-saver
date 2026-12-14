import {
  DEFAULTS, markPresetButtons, normalizeQuality, normalizeSettingChanges,
  normalizeWidth, parseDomains, pickSettings, parseTypedInteger, reloadWebTab,
  withTimeout
} from "./defaults.js";

const $ = id => document.getElementById(id);

const enabledEl      = $("enabled");
const grayscaleEl    = $("grayscale");
const saveDataEl      = $("saveData");
const excludeEl      = $("excludeDomains");
const saveBtn        = $("save");
const resetAllBtn    = $("resetAll");
const resetStatsBtn  = $("resetStats");
const statImagesEl   = $("statImages");
const statBytesEl    = $("statBytes");
const statSavedEl    = $("statSaved");
const toastEl        = $("toast");
const versionEl      = $("extensionVersion");
const customQualityEl = $("customQuality");
const customWidthEl   = $("customWidth");

const EMPTY_STATS = { filesProcessed: 0, bytesProcessed: 0, bytesSaved: 0 };

const qualityPresets = Array.from(document.querySelectorAll("#qualityPresets .preset"));
const widthPresets   = Array.from(document.querySelectorAll("#widthPresets .preset"));

// Do not let an early click/save race the asynchronous initial storage read and
// overwrite saved custom values or the exclusion list with the UI defaults.
const startupControls = Array.from(document.querySelectorAll("button, input, textarea"));
const startupDisabledStates = new Map(startupControls.map(control => [control, control.disabled]));
startupControls.forEach(control => { control.disabled = true; });

// Single source of truth for preset values: derive them from the buttons'
// data-q / data-w attributes so the markup can never drift from the JS.
const QUALITY_PRESETS = qualityPresets.map(b => Number(b.dataset.q));
const WIDTH_PRESETS   = widthPresets.map(b => Number(b.dataset.w));
// Last values loaded from storage, used to restore preset highlights when a
// custom input is cleared (previously this wrongly restored DEFAULTS).
let savedQuality = DEFAULTS.quality;
let savedWidth   = DEFAULTS.maxWidth;
let initialLoadPending = true;
const initialSyncOverrides = Object.create(null);
let initialStatsLoadPending = true;
let initialStatsChanged = false;
// False when the initial settings read failed. Save would then write defaults
// over the stored quality, width and exclusion list, so it stays blocked.
let settingsLoaded = false;
// True while the exclusion list holds edits that have not been saved. A change
// arriving from the popup must not overwrite them, mirroring the custom
// quality and width fields.
let excludeDirty = false;

versionEl.textContent = `v${chrome.runtime.getManifest().version}`;

// ── Toast ─────────────────────────────────────────────────────────────────────

let toastTimer;
function showToast(msg, type = "") {
  clearTimeout(toastTimer);
  toastEl.textContent = msg;
  toastEl.className   = ["toast", "show", type].filter(Boolean).join(" ");
  toastTimer = setTimeout(() => { toastEl.className = "toast"; }, type === "err" ? 3500 : 1800);
}

// ── Formatting ────────────────────────────────────────────────────────────────

function finiteStat(value) {
  if (typeof value !== "number" && typeof value !== "string") return 0;
  if (typeof value === "string" && value.trim() === "") return 0;
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

function fmtBytes(value) {
  const n = finiteStat(value);
  const sign = n < 0 ? "-" : "";
  const abs = Math.abs(n);
  if (abs >= 1 << 30) return sign + (abs / (1 << 30)).toFixed(2) + " GB";
  if (abs >= 1 << 20) return sign + (abs / (1 << 20)).toFixed(2) + " MB";
  if (abs >= 1 << 10) return sign + (abs / (1 << 10)).toFixed(2) + " KB";
  return sign + abs + " B";
}

function applySettings(d) {
  enabledEl.checked    = !!d.enabled;
  grayscaleEl.checked = !!d.grayscale;
  saveDataEl.checked   = !!d.saveData;
  excludeEl.value      = d.excludeDomains || "";
  excludeDirty         = false;
  savedQuality = normalizeQuality(d.quality);
  savedWidth   = normalizeWidth(d.maxWidth);
  setQualityUI(savedQuality);
  setWidthUI(savedWidth);
}

function renderStats(stats = {}) {
  const files = Math.max(0, Math.trunc(finiteStat(stats.filesProcessed)));
  statImagesEl.textContent = files.toLocaleString();
  statBytesEl.textContent  = fmtBytes(stats.bytesProcessed);
  statSavedEl.textContent  = fmtBytes(stats.bytesSaved);
}

// ── Preset helpers ────────────────────────────────────────────────────────────

// Highlights the preset whose value matches q (none when q matches no preset).
// The highlight always reflects the value readQuality()/readWidth() will use.
function highlightQuality(q) {
  markPresetButtons(qualityPresets, "q", q);
}

function highlightWidth(w) {
  markPresetButtons(widthPresets, "w", w);
}

// Quality: presets highlight their value, or none for custom. keepTypedValue
// leaves a custom field alone while the user is editing it, so a change that
// arrives from another page cannot erase their unsaved input. The highlight is
// owned by the typed value in that case, so it is not touched either.
function setQualityUI(q, { keepTypedValue = false } = {}) {
  q = Number(q);
  if (keepTypedValue && customQualityEl.value.trim() !== "") return;
  highlightQuality(q);
  customQualityEl.value = QUALITY_PRESETS.includes(q) ? "" : q;
}

// Width presets: same pattern.
function setWidthUI(w, { keepTypedValue = false } = {}) {
  w = Number(w);
  if (keepTypedValue && customWidthEl.value.trim() !== "") return;
  highlightWidth(w);
  customWidthEl.value = WIDTH_PRESETS.includes(w) ? "" : w;
}

// Read the currently selected quality. A valid custom value wins. A blank field
// uses the highlighted preset, or the saved value when no preset is highlighted.
// Falling back to the saved value (not DEFAULTS) keeps a cleared custom field
// from silently changing the stored quality on save.
function readQuality() {
  const custom = parseTypedInteger(customQualityEl.value);
  if (Number.isSafeInteger(custom) && custom >= 1 && custom <= 100) return custom;
  const active = qualityPresets.find(b => b.classList.contains("active"));
  return active ? Number(active.dataset.q) : savedQuality;
}

// Read the currently selected width (same rules as readQuality).
function readWidth() {
  const custom = parseTypedInteger(customWidthEl.value);
  if (Number.isSafeInteger(custom) && custom >= 0) return custom;
  const active = widthPresets.find(b => b.classList.contains("active"));
  return active ? Number(active.dataset.w) : savedWidth;
}

// ── Load ──────────────────────────────────────────────────────────────────────

function callStorage(read) {
  try { return Promise.resolve(read()); }
  catch (error) { return Promise.reject(error); }
}


// Read the effective settings snapshot used by the interception layers. A raw
// storage object may contain malformed primitive values; reload decisions must
// compare against the same defaults/type filtering as the runtime consumers.
async function readCurrentSettings() {
  try {
    const stored = await withTimeout(
      callStorage(() => chrome.storage.sync.get(DEFAULTS)),
      "Settings read"
    );
    if (!stored || typeof stored !== "object" || Array.isArray(stored)) return null;
    return { ...DEFAULTS, ...pickSettings(stored) };
  } catch {
    return null;
  }
}

function finishInitialSettingsLoad(stored, succeeded) {
  settingsLoaded = succeeded && !!stored && typeof stored === "object" && !Array.isArray(stored);
  const snapshot = settingsLoaded ? stored : DEFAULTS;
  applySettings({ ...DEFAULTS, ...pickSettings(snapshot), ...pickSettings(initialSyncOverrides) });
  // Only read during this first overlay; clear so stale entries do not
  // linger for the life of the settings tab.
  for (const k of Object.keys(initialSyncOverrides)) delete initialSyncOverrides[k];
  initialLoadPending = false;
  if (!settingsLoaded) showToast("Couldn't load saved settings. Reload to edit.", "err");
  // Settings readiness must not wait for the unrelated statistics read.
  restoreStartupControls();
}

function load() {
  // Start both reads together, but settle each independently. A stalled stats
  // request must never keep the settings controls disabled after settings load.
  withTimeout(
    callStorage(() => chrome.storage.sync.get(DEFAULTS)),
    "Settings read"
  ).then(
    stored => finishInitialSettingsLoad(stored, true),
    () => finishInitialSettingsLoad(DEFAULTS, false)
  );

  withTimeout(
    callStorage(() => chrome.storage.local.get({ stats: EMPTY_STATS })),
    "Statistics read"
  ).then(
    stats => {
      if (!initialStatsChanged) renderStats(stats?.stats || EMPTY_STATS);
      initialStatsLoadPending = false;
    },
    () => {
      if (!initialStatsChanged) renderStats(EMPTY_STATS);
      initialStatsLoadPending = false;
    }
  );
}
function restoreStartupControls() {
  startupControls.forEach(control => {
    control.disabled = startupDisabledStates.get(control);
  });
  if (!settingsLoaded) saveBtn.disabled = true;
}
load();

// Keep the page synchronized with changes made in the popup, reset flows, or
// service-worker statistics flushes while this tab remains open.
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "sync") {
    // Treat incremental updates like initial snapshots: unknown keys are
    // ignored, while removed or malformed known values fall back to defaults.
    const changedSettings = normalizeSettingChanges(changes);
    if (initialLoadPending) Object.assign(initialSyncOverrides, changedSettings);
    if (Object.prototype.hasOwnProperty.call(changedSettings, "enabled")) {
      enabledEl.checked = !!changedSettings.enabled;
    }
    if (Object.prototype.hasOwnProperty.call(changedSettings, "grayscale")) {
      grayscaleEl.checked = !!changedSettings.grayscale;
    }
    if (Object.prototype.hasOwnProperty.call(changedSettings, "saveData")) {
      saveDataEl.checked = !!changedSettings.saveData;
    }
    if (Object.prototype.hasOwnProperty.call(changedSettings, "excludeDomains") && !excludeDirty) {
      excludeEl.value = changedSettings.excludeDomains;
    }
    if (Object.prototype.hasOwnProperty.call(changedSettings, "quality")) {
      savedQuality = normalizeQuality(changedSettings.quality);
      setQualityUI(savedQuality, { keepTypedValue: true });
    }
    if (Object.prototype.hasOwnProperty.call(changedSettings, "maxWidth")) {
      savedWidth = normalizeWidth(changedSettings.maxWidth);
      setWidthUI(savedWidth, { keepTypedValue: true });
    }
  } else if (area === "local" && changes.stats) {
    if (initialStatsLoadPending) initialStatsChanged = true;
    renderStats(changes.stats.newValue || {});
  }
});

// ── Quality preset buttons ────────────────────────────────────────────────────

qualityPresets.forEach(btn => {
  btn.addEventListener("click", () => setQualityUI(Number(btn.dataset.q)));
});

// Custom quality input. The highlight follows the typed value: a value equal to
// a preset highlights that preset, any other valid value highlights none. While
// the field is blank the saved value applies, so its preset (if any) is shown.
// The field itself is never rewritten here: refilling it on clear made the user
// unable to type a new number (backspacing to empty re-inserted the old value).
customQualityEl.addEventListener("input", () => {
  const text = customQualityEl.value.trim();
  const v = parseTypedInteger(text);
  if (Number.isSafeInteger(v) && v >= 1 && v <= 100) highlightQuality(v);
  else if (text === "") highlightQuality(savedQuality);
  else highlightQuality(NaN); // invalid input: save() rejects it, nothing is highlighted
});

// ── Max-width preset buttons ──────────────────────────────────────────────────

widthPresets.forEach(btn => {
  btn.addEventListener("click", () => setWidthUI(Number(btn.dataset.w)));
});

// Custom width input: same rules as the quality input above.
customWidthEl.addEventListener("input", () => {
  const text = customWidthEl.value.trim();
  const v = parseTypedInteger(text);
  if (Number.isSafeInteger(v) && v >= 0) highlightWidth(v);
  else if (text === "") highlightWidth(savedWidth);
  else highlightWidth(NaN);
});

// Any edit to the exclusion list is unsaved until save() runs.
excludeEl.addEventListener("input", () => { excludeDirty = true; });

// ── Auto-save: enable + grayscale ────────────────────────────────────────────
// These two feel like instant switches; everything else uses the Save button.

enabledEl.addEventListener("change", async () => {
  const enabled = !!enabledEl.checked;
  try {
    await chrome.storage.sync.set({ enabled });
  } catch {
    enabledEl.checked = !enabled;
    showToast("Couldn't update compression", "err");
    return;
  }
  await reloadWebTab({ fallbackToRecent: true });
  showToast(enabled ? "Compression enabled" : "Compression disabled", "ok");
});

grayscaleEl.addEventListener("change", async () => {
  const grayscale = !!grayscaleEl.checked;
  try {
    await chrome.storage.sync.set({ grayscale });
  } catch {
    grayscaleEl.checked = !grayscale;
    showToast("Couldn't update grayscale", "err");
    return;
  }
  if (enabledEl.checked) showToast("Reload the page to apply", "warn");
  else showToast("Saved; applies when compression is enabled", "ok");
});

saveDataEl.addEventListener("change", async () => {
  const saveData = !!saveDataEl.checked;
  try {
    await chrome.storage.sync.set({ saveData });
  } catch {
    saveDataEl.checked = !saveData;
    showToast("Couldn't update Save-Data", "err");
    return;
  }
  showToast(saveData ? "Save-Data header enabled" : "Save-Data header disabled", "ok");
});

// ── Save ──────────────────────────────────────────────────────────────────────

// Compare exclusion lists by effect, not spelling: separator style, whitespace,
// casing, duplicates, and entry order don't change which sites are skipped, so
// they must not force a page reload.
const normalizeDomainsKey = text => Array.from(new Set(parseDomains(text))).sort().join(" ");

async function save() {
  // Reject invalid custom values instead of silently falling back to a preset.
  const cq = customQualityEl.value.trim();
  const cw = customWidthEl.value.trim();
  const typedQuality = parseTypedInteger(cq);
  const typedWidth = parseTypedInteger(cw);
  if (!settingsLoaded) {
    // Enter in a custom field reaches save() even while its button is disabled.
    showToast("Settings haven't loaded; reload to save", "err");
    return;
  }
  if (cq !== "" && !(typedQuality >= 1 && typedQuality <= 100)) {
    showToast("Quality must be a whole number from 1 to 100", "err");
    return;
  }
  if (cw !== "" && !Number.isSafeInteger(typedWidth)) {
    showToast("Width must be a whole number, 0 or greater", "err");
    return;
  }
  const quality = readQuality();
  const maxWidth = readWidth();
  const excludeDomains = (excludeEl.value || "").trim();
  const current = await readCurrentSettings();
  try {
    await chrome.storage.sync.set({
      quality,
      maxWidth,
      excludeDomains,
    });
  } catch {
    showToast("Couldn't save settings", "err");
    return;
  }

  // Reload whenever a URL-shaping setting changed. If the prior state could not
  // be read, reload conservatively rather than risk leaving the page stale.
  const previousQuality = normalizeQuality(current?.quality);
  const previousMaxWidth = normalizeWidth(current?.maxWidth);
  const urlSettingsChanged = !current || quality !== previousQuality ||
    maxWidth !== previousMaxWidth ||
    normalizeDomainsKey(excludeDomains) !== normalizeDomainsKey(current.excludeDomains);
  // Quality, width, and image-exclusion changes cannot affect the current page
  // while compression is disabled. Save them without an unnecessary reload;
  // if the previous settings could not be read, reload conservatively.
  const compressionWasEnabled = !current || current.enabled;
  if (urlSettingsChanged && compressionWasEnabled) {
    await reloadWebTab({ fallbackToRecent: true });
  }

  // The saved exclusion list is now the one in the field.
  excludeDirty = false;
  // Keep the "restore on clear" values and preset highlights in step with storage.
  savedQuality = quality;
  savedWidth   = maxWidth;
  setQualityUI(quality);
  setWidthUI(maxWidth);
  showToast("Saved", "ok");
}

// ── Reset ─────────────────────────────────────────────────────────────────────

async function resetAll() {
  const current = await readCurrentSettings();
  try {
    await chrome.storage.sync.set(DEFAULTS);
  } catch {
    showToast("Couldn't reset settings", "err");
    return;
  }
  // A successful full reset establishes a complete, known settings snapshot
  // even when the initial read failed. Let the user continue editing without
  // having to close and reopen the settings page.
  settingsLoaded = true;
  const affectsCurrentPage = !current ||
    current.enabled !== DEFAULTS.enabled ||
    normalizeQuality(current.quality) !== DEFAULTS.quality ||
    normalizeWidth(current.maxWidth) !== DEFAULTS.maxWidth ||
    normalizeDomainsKey(current.excludeDomains) !== normalizeDomainsKey(DEFAULTS.excludeDomains) ||
    current.grayscale !== DEFAULTS.grayscale ||
    current.fallbackToOrigin !== DEFAULTS.fallbackToOrigin;
  applySettings(DEFAULTS);
  restoreStartupControls();
  if (affectsCurrentPage) await reloadWebTab({ fallbackToRecent: true });
  showToast("Reset to defaults");
}

async function resetStats() {
  try {
    const result = await chrome.runtime.sendMessage({ type: "BW_RESET_STATS" });
    if (!result?.ok) throw new Error(result?.error || "The service worker could not reset statistics.");
    // Only the statistics changed; a full load() would also overwrite any
    // unsaved edits in the settings form. Ignore any older startup read that
    // may still be pending so it cannot resurrect the pre-reset totals.
    initialStatsChanged = true;
    renderStats();
    showToast("Stats cleared");
  } catch {
    showToast("Couldn't reset stats", "err");
  }
}

// ── Event wiring ──────────────────────────────────────────────────────────────

saveBtn.addEventListener("click", save);
resetAllBtn.addEventListener("click", resetAll);
resetStatsBtn.addEventListener("click", resetStats);


// Enter saves from the single-line fields. The exclusion list is multi-line, so
// there Enter must insert a newline and Ctrl/⌘+Enter saves instead.
[customQualityEl, customWidthEl].forEach(el => {
  el.addEventListener("keydown", e => { if (e.key === "Enter") { e.preventDefault(); save(); } });
});
excludeEl.addEventListener("keydown", e => {
  if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); save(); }
});
