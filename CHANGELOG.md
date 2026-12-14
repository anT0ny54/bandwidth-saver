# Changelog

All notable changes to this project will be documented in this file.

## v0.2.6

### Fixed

- `service-worker.js`: **`canonicalJson()` serializes `undefined` array entries as `null`.** Previously an `undefined` entry produced invalid text such as `[1,]`. The function is used to decide whether the settings mirror and the DNR ruleset actually changed, so the output now follows JSON semantics. Object output and the comparison results for all existing values are unchanged.

### Documentation

- `README.md`: documents exactly which layers normalize the `bhOpts` settings mirror. The service worker keeps type-checked values as written (for example a numeric string), and only the layers that read quality and width normalize them on read. The applied settings are unchanged.

### Version

- `manifest.json`: version bumped from `0.2.5` to `0.2.6`.
