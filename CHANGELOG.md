# Changelog

All notable changes to this project will be documented in this file.

## v0.2.3

Maintenance updates to the current release. The manifest version is unchanged.

### Modifications in this revision

- `options.js`: fixed a bug where clearing a custom quality or max-width field refilled it with the saved value. Backspacing to an empty field and typing a new number produced concatenated input (for example `5570` for quality, or `14401200` px for width, which was saved as the max width) instead of the intended value.
- `options.js`: typing a custom value that equals a preset now highlights that preset, so the highlight always matches the value that will be saved. A blank custom field uses the highlighted preset, or the saved value when none is highlighted, rather than silently falling back to the default.
- `options.js`, `popup.js`: preset buttons set `aria-pressed` to match their highlight, so the selected preset is exposed to assistive technology.
- `content.js`: the SVG, icon, and favicon skip rules now use the same named patterns as `prehook.js`, instead of regex literals rebuilt for every candidate image. The matched set is unchanged.
- `build.sh`: removed the GNU-only `touch -d @EPOCH` and `sha256sum` requirements. Timestamps are set with Python's `os.utime`, and the checksum falls back to `shasum -a 256`. The preflight now reports a missing tool before the build starts. The rebuilt archive is byte-identical to the previous build for the same inputs.
- `build.sh`: the parity check reads each shared source file once instead of re-reading it for each check. The checks themselves are unchanged.
- `options.html`: the exclusion hint now lists the `*.` prefix, which is already stripped by the code.
- `README.md`: documented the custom-field and preset-highlight behaviour, `aria-pressed`, and the build requirements.
- `.github/workflows/build.yml`: the build job now derives its version output from the archive produced by the successful, version-validating build. The release job consumes that output through an environment variable and reuses the downloaded artifact, rather than interpolating an unchecked manifest value or checking out the repository for a second read.
- `content.js`: late defaults-failsafe recovery now also restores a `srcset` copied from a proxied `data-srcset` when its candidates match the separately saved lazy original. Previously only `data-srcset` itself was restored, so the copied `srcset` could retain a URL built with temporary default settings.
- `content.js`: fallback cleanup and error recovery now verify that each proxied `src`, `srcset`, `data-srcset`, or lazy attribute still encodes its exact saved original. An unrelated `wsrv.nl` URL assigned while an image element is reused can no longer trigger restoration of stale content. The same cleanup pass prunes stale per-attribute originals, removing a redundant per-mutation scan.
- `content.js`: error recovery and picture-source-to-media restoration now test the ordinary `srcset` original and the separate `data-srcset` original independently. A stale ordinary marker can no longer mask a lazy-loader candidate list that still matches its saved lazy original.
- `README.md`: documented independent srcset fallback selection and the build-artifact-derived release version.

