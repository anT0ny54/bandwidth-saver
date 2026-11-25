# Changelog

All notable changes to this project will be documented in this file.

## v0.2.4

### Fixed

- `content.js`: validates local `bhOpts` mirrors by recognized setting names and compatible primitive types before using them. Empty, unrelated, or malformed mirrors now fall back to `storage.sync`, while valid partial mirrors from older versions continue to merge with shared defaults.
- `content.js`: when a lazy loader copies a proxied lazy attribute into `img.src`, a proxy error now restores `src` from the exact matching saved lazy source instead of leaving the failed proxy URL in place. The failed proxy URL is also remembered so an immediate lazy-loader retry is not proxied again.
- `popup.js` and `options.js`: disable settings controls until the initial storage read completes, preventing early actions from overwriting stored preferences with defaults.

### Changed

- `popup.js`: quality changes reload only when compression is enabled and the normalized quality actually changes. Grayscale and exclusion reload nudges are suppressed while compression is disabled. Startup-control restoration is shared between load success and failure paths.
- `options.js`: skips the grayscale reload warning while compression is disabled; the preference is retained for when compression is enabled again. Startup-control restoration is shared between load success and failure paths to avoid duplicated UI logic.
- `options.html`: clarifies that quality changes reload the current page only when compression is enabled and the effective value changes.
- `README.md`: documents settings-mirror validation, lazy-image fallback recovery, forced full-page reconciliation behavior, startup handling, and the popup/settings reload behavior.
- `.github/workflows/`: updates checkout to `v7.0.1`, upload-artifact to `v7.0.2`, and download-artifact to `v8.0.2`; the build-only checkout no longer persists its read-only GitHub token. Both workflows scope concurrency by workflow and Git ref so independent branches do not replace one another's pending runs.
- `README.md`: documents the different checkout-credential requirements of the build and keep-alive workflows, plus per-ref serialization for both workflows.
- `README.md`: adds the optional TypeScript command for auditing unused JavaScript locals and parameters; TypeScript remains optional and is not a build dependency.

### Files modified

- `.github/workflows/Keep-Alive.yml`, `.github/workflows/build.yml`, `content.js`, `popup.js`, `options.js`, `options.html`, `README.md`, `CHANGELOG.md`
