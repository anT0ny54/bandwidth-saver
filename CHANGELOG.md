# Changelog

All notable changes to this project are documented here. This file contains only the latest modification log.

## Unreleased

Changes on top of v0.2.7. The manifest version is unchanged.

### Fixed

- **Exclusion entries with a non-HTTP(S) scheme (`defaults.js`, `content.js`, `prehook.js`, `service-worker.js`):** only `http://` and `https://` were stripped. Any other scheme was kept as the host, so `ftp://example.com` or `ws://example.com/x` was normalized to the hostname `ftp` or `ws` and excluded the wrong site. Any URL scheme is now stripped, as the README already documented. The change is identical in all four copies of `normalizeDomainToken()`.
- **Build parity gate for `resolveImage()` (`build.sh`):** the extractor used a non-greedy regex that stopped at the first `;` inside the function body. Only the first statement was compared, so a divergent return expression in `content.js` or `prehook.js` passed the build. Shared functions and constants are now read up to their real terminating semicolon, skipping strings, comments, and nested brackets. A drift test confirmed the old gate passed the divergence and the new gate fails with the function name.

### Removed

- **Dead branch in the srcset proxy check (`content.js`, `prehook.js`):** `containsProxyUrl()` had a non-srcset path that no caller reached. It is replaced by `srcsetContainsProxyUrl()`, which only handles srcset values. The build's parity list was updated to match.
- **Unused parameter (`content.js`, `prehook.js`):** `safeURL()` accepted a `base` argument that was never passed. It now always resolves against `document.baseURI`.
- **Redundant wrappers (`popup.js`, `options.js`):** `setActivePreset()` and `highlightQuality()`/`highlightWidth()` only forwarded to `markPresetButtons()`. Call sites now use `markPresetButtons()` directly.

### Changed

- **Settings-page exclusion hint (`options.html`):** the hint now describes the optional URL scheme and path rule, matching the normalizer.
- **Documentation (`README.md`):** exclusion parsing now states that any URL scheme is dropped. The build-gate description now covers whole-body comparison, and the verification section lists only the checks run for this change set.

### Verification

- `build.sh` completes on the modified tree, including the parity gate, and produces a verified archive. The version is still `0.2.7`.
- The drift test (a tail-only change to `resolveImage()`) passes the old gate and fails the new one.
- Domain normalization was checked in Node for scheme, case, wildcard, trailing-dot, IDN, port, path, and credential inputs.
- The TypeScript unused-declaration audit reports no TS6133 or TS6196 diagnostics.

### Verification limits

The checks above run in Node without a browser. Live Chrome behaviour (DNR matching against real traffic, statistics across browser restarts, integrated popup and settings interactions), MAIN-world interception on real pages, and wsrv.nl responses remain unverified.
