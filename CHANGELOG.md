# Changelog

All notable changes to this project will be documented in this file.

## v0.2.5

Maintenance pass on v0.2.5 (version not bumped). This section lists only the latest modifications.

### Fixed

- `content.js`: **Mixed `srcset` lists now retain their original fallback when one candidate is a non-HTTP URL.** The fallback matcher previously rejected the whole list when it encountered an unchanged `data:` / `blob:` candidate, even if another candidate had been proxied. It now matches unchanged non-HTTP candidates verbatim and continues validating proxied HTTP candidates against their exact saved source. This also lets late settings recovery rebuild mixed lists correctly.
- `options.js`: **Reset defaults now restores the ability to save after the initial settings read fails.** A successful full reset establishes a known settings snapshot and re-enables the Save control in the current settings tab; previously Save stayed disabled until the page was reopened.
- `popup.js`: **Quality changes no longer skip a required reload when the initial settings read fails.** The popup's default-valued UI state was not evidence of the quality actually used by the open page, so a successful quality write now reloads conservatively in that case. The grayscale reload nudge is likewise shown conservatively when the active state is unknown.

### Security / privacy

- `content.js`: the MAIN-world settings event now publishes only the six settings consumed by `prehook.js`; the Save-Data preference is no longer unnecessarily exposed in the DOM-event payload.

### Documentation

- `README.md`: documented the bridge's observable payload and its privacy/integrity limitations, along with the recovery and conservative-reload behavior.
