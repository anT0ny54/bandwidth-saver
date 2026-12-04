# Changelog

All notable changes to this project will be documented in this file.

## v0.2.4

### Fixed

- `.github/workflows/Keep-Alive.yml`: run the keep-alive job only for branch refs; a manual dispatch against a tag now skips safely instead of trying to push a branch commit to the tag name.
- `service-worker.js`: reject excluded hostnames that exceed DNS label (63-character) or full-name (253-character) limits before sending the DNR ruleset, preventing one malformed exclusion from invalidating the complete update.
- `content.js`, `prehook.js`, and `service-worker.js`: filter settings snapshots to recognized keys with compatible value types. Unknown sync keys no longer enter the execution-world snapshot or local `bhOpts` mirror; a valid local mirror containing extra keys is cleaned on read. `options.js` and `popup.js` apply the same allowlist to their in-memory settings state.
- `content.js`: remove the redundant `opts` guard inside the `sameOpts()` branch, which already guarantees that both settings objects are present.
- `prehook.js`: remove optional chaining from `getAttribute()` after `isRestored()` has confirmed an element node.
- `README.md`: enable JavaScript checking in the optional unused-declaration audit, use `moduleResolution bundler`, and filter the result to `TS6133`/`TS6196`. Known broader Chrome/DOM typing gaps no longer make this focused audit fail.
- `content.js`: validates local `bhOpts` mirrors by recognized setting names and compatible primitive types before using them. Empty, unrelated, or malformed mirrors now fall back to `storage.sync`, while valid partial mirrors from older versions continue to merge with shared defaults.
- `content.js`, `popup.js`, and `options.js`: validate incremental sync changes before applying them; removed or malformed recognized values now resolve to shared defaults, and malformed values cannot be coerced into settings such as `saveData`.
- `service-worker.js`: derive the toolbar icon from the validated `enabled` boolean, not arbitrary truthiness, so corrupt string/number values cannot make the icon disagree with the effective default.
- `content.js`: when a lazy loader copies a proxied lazy attribute into `img.src`, a proxy error now restores `src` from the exact matching saved lazy source instead of leaving the failed proxy URL in place. The failed proxy URL is also remembered so an immediate lazy-loader retry is not proxied again.
- `popup.js` and `options.js`: disable settings controls until the initial storage read completes, preventing early actions from overwriting stored preferences with defaults.
- `content.js`: add a bounded watchdog for the initial `storage.local` read. If a Chromium fork silently drops its callback, the content script now falls back to `storage.sync`; generation checks discard a late local result instead of allowing it to overwrite the newer snapshot.
- `content.js` and `prehook.js`: recognize the DNS root-dot form `wsrv.nl.` as the proxy host, preventing a proxy URL from being wrapped again and preserving exact-source fallback matching.
- `content.js` and `prehook.js`: remove redundant boolean coercions after `pickSettings()` has validated primitive types; malformed truthy values continue to fall back to shared defaults instead of being accepted by coercion.

### Changed

- `popup.js`: skip UI refreshes for sync events containing only unknown keys; unchanged popup state is not needlessly reapplied.
- `content.js`: skip URL-bearing inline-style mutation records while compression is disabled or the current page is excluded; the next disabled-to-enabled transition already performs a full reconciliation.
- `content.js`: remove the last redundant truthiness conversions from `saveData` updates after strict settings validation; header-only changes still avoid invalidating image URL caches.
- `popup.js`: quality changes reload only when compression is enabled and the normalized quality actually changes. Grayscale and exclusion reload nudges are suppressed while compression is disabled. Startup-control restoration is shared between load success and failure paths.
- `options.js`: skips the grayscale reload warning while compression is disabled; the preference is retained for when compression is enabled again. Startup-control restoration is shared between load success and failure paths to avoid duplicated UI logic.
- `options.js`: normalize the current storage snapshot before deciding whether Save or Reset needs a page reload. Malformed values now use the same defaults/type filtering as runtime consumers, and Reset also reloads when the origin-fallback behavior changes.
- `options.html`: clarifies that quality changes reload the current page only when compression is enabled and the effective value changes.
- `README.md`: documents settings-mirror validation, lazy-image fallback recovery, forced full-page reconciliation behavior, startup handling, and the popup/settings reload behavior.
- `.github/workflows/`: updates checkout to `v7.0.1`, upload-artifact to `v7.0.2`, and download-artifact to `v8.0.2`; the build-only checkout no longer persists its read-only GitHub token. Both workflows scope concurrency by workflow and Git ref so independent branches do not replace one another's pending runs.
- `README.md`: documents the different checkout-credential requirements of the build and keep-alive workflows, plus per-ref serialization for both workflows.
- `README.md`: adds the optional TypeScript command for auditing unused JavaScript locals and parameters; TypeScript remains optional and is not a build dependency.
- `build.sh`: include the shared `isProxyHost()` helper in the MAIN-world/content-script parity check so trailing-dot handling cannot drift.

### Files modified

- `.github/workflows/Keep-Alive.yml`, `.github/workflows/build.yml`, `build.sh`, `defaults.js`, `content.js`, `prehook.js`, `service-worker.js`, `popup.js`, `options.js`, `options.html`, `README.md`, `CHANGELOG.md`
