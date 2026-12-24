# 🛡️ Bandwidth Saver

> Reduce image bandwidth usage by routing eligible image requests through [wsrv.nl](https://wsrv.nl/), an on-the-fly image optimization proxy.

**Bandwidth Saver** is a Manifest V3 browser extension designed around an early-interception architecture. Page JavaScript interception runs in the **MAIN world**, while extension storage and other extension APIs remain in the **isolated world**.

## ⚠️ Read this first

- **Privacy:** rewritten image URLs are sent to **wsrv.nl / Cloudflare**, which fetches the source image. Do not use proxying on sites you consider sensitive; add them to the exclusion list.
- **Publicly reachable sources:** wsrv.nl must be able to fetch the source image. When a proxied image request fails, the extension restores that image's original URL once and marks it with `data-bw-restored` so it is not immediately proxied again.
- **CSP:** the service worker removes CSP and CSP-Report-Only response headers from page/frame responses on non-excluded sites so proxy-domain images can load. This reduces the page's CSP protection and is an intentional trade-off.
- **HTML parser images:** parser-created `<img src>` attributes can begin loading before the isolated content script receives settings. The synchronous MAIN-world hooks cover page-JavaScript assignments; parser-created resources are handled by the content-script layer as soon as settings are available.
- **Grayscale:** enabled by default. Disable it in the popup/settings if colour is required.
- **Statistics:** non-cached successful wsrv.nl image responses are counted from response headers. `Content-Length` measures processed bytes delivered to the browser; `X-Upstream-Response-Length` measures source bytes received by wsrv.nl. When both are present, estimated savings are upstream bytes minus delivered bytes. The custom header may be absent, so savings are only accumulated for responses with both usable headers.

## ✨ Features

- **MAIN-world early interception** at `document_start`.
- **JSON/DOM-event settings bridge** from isolated `content.js` to MAIN-world `prehook.js`.
- **Temporary parking** of page-created images, `srcset`, image preloads (`href` and responsive `imagesrcset`), and loading assignments until settings arrive. A newer assignment replaces its queued value, while removing `src`, `srcset`, `loading`, an image-preload `href`, or `imagesrcset` cancels the corresponding pending restore; the final flush also checks that the parked placeholder is still present before restoring an image value.
- **Normal images and `srcset`** including `<picture>` / `<source>` candidates. Candidate separators follow the HTML spec: ASCII whitespace and commas only, so non-ASCII spaces such as U+00A0 remain part of a URL.
- **Lazy-loading attributes:** `data-src`, `data-iurl`, `data-lazy-src`, `data-original`, `data-url`, `data-hi-res`, `data-lazy`, `data-echo`, and `data-srcset` — rewritten **only** on `<img>` and `<picture><source>` elements, and only when the value looks like a URL or path (contains a `/` or `.`), so flag-style values such as `data-lazy="true"` are never turned into a proxied `https://host/true`. Generic elements are left untouched (their `data-*` payloads can be video, pages, or scripts), and media `<source>` elements inside `<video>`/`<audio>` pass through untouched, including while settings are still loading. Eligibility is re-checked when queued work is flushed, so a `<source>` moved out of `<picture>` before settings arrive is not proxied as media. A previously proxied source moved into `<video>`/`<audio>` restores only attributes that still contain a proxy URL. If a lazy loader copies a proxied `data-srcset` into `srcset`, its original is promoted to the regular `srcset` fallback before the MAIN-world setter clears a restored element's stale markers, but only after every proxy candidate, descriptor, and encoded source URL matches that saved original. A same-task change to the lazy source therefore cannot promote an unrelated stale fallback; a later proxy error can still restore both the copied `srcset` and the still-proxied `data-srcset`, even when there was no independent `srcset` fallback. Regular and lazy `srcset` originals are checked independently, so a stale regular marker cannot hide the exact matching lazy fallback. A newer non-proxy `src` or `data-srcset` is preserved. Each rewritten lazy `data-*` URL is also restored only while it still contains the proxy URL. A source moved into a `<picture>` becomes eligible when inserted there.
- **Image preloads:** `<link rel="preload" as="image">`, including `href` and responsive `imagesrcset` candidate lists, dynamically assigned through properties, attributes, or `relList` token operations (`add`, `remove`, `replace`, `toggle`, and `.value`). `toggle(token)` and `toggle(token, undefined)` toggle exactly as the native `DOMTokenList` does; any other `force` value is converted to a boolean, as the native method converts it. HTML preload token matching is ASCII case-insensitive, so forms such as `rel="PreLoad"` are also discovered. The MAIN-world hook rewrites or parks both URL sources before activating a preload when possible; an `imagesrcset`-only responsive hint is covered even without `href`, and its empty placeholder attribute is retained while the original candidates are parked (even when no `imagesrcset` attribute existed yet). If proxy URL construction fails for an otherwise eligible preload, its original `href` / `imagesrcset` is parked rather than passed through unoptimized; the pending value is retried when settings are next applied. Both layers retain the original values and restore them if the link is repurposed, including values parked while settings were loading. A `href` or `imagesrcset` that the page writes directly, for example with `Attr.value`, which bypasses the element hooks, becomes the new original, so the URL the page last set is the one that is proxied. The isolated layer never restores a parked preload before settings are known, so parking cannot be undone early by a mutation batch racing the storage read. Removing either preload attribute clears its saved/parked state; if removal and link repurposing happen in the same task, the removed attribute is not resurrected.
- **Inline CSS backgrounds:** best-effort rewriting of HTTP(S) `url(...)` values in inline `background-image`.
- **Dynamic DOM support:** mutation observers process inserted and changed elements.
- **Per-image proxy fallback:** failed proxy image loads restore only `src`, `srcset`, `data-srcset`, and lazy attributes that still contain a proxy URL; a saved `data-srcset` original can also restore `srcset` when a lazy loader copied the proxied candidate there, and is retained separately if `data-srcset` is later reassigned. Mixed `srcset` lists keep unchanged non-HTTP candidates (such as `data:` URLs) while matching and restoring the exact proxied HTTP candidates. Newer non-proxy attribute values are preserved. Immediate retries of the same failed proxy URL are ignored, while the element can be reused for a different image. Reassigned lazy-image URLs refresh their saved fallback, so a later proxy failure cannot restore a stale URL from the previous assignment; this also works after the element has already been restored, without re-proxying its unchanged failed source.
- **Configurable quality, grayscale, maximum width, and excluded domains.**
- **Consistent exclusion parsing:** excluded domains accept space, comma, or any whitespace separation; optional URL schemes (any scheme, such as `https://`, `ftp://`, or `ws://`) and paths, a leading `*.` or dots, and trailing dots are normalized identically by `normalizeDomainToken()` in `defaults.js`, `content.js`, `prehook.js`, and `service-worker.js`. Each entry is converted to its ASCII (punycode) hostname, so an internationalized name such as `bücher.de` matches the `xn--bcher-kva.de` hostname that the browser reports. The popup, settings page, isolated content script, MAIN-world prehook, and DNR rules therefore agree. Entries that normalize to nothing, such as a bare `https://` or a lone `*` (which is not a hostname), are dropped. The DNR rule code additionally drops entries that are not plain DNS hostnames or exceed DNS presentation limits (63 characters per label and 253 characters for the full name), because one invalid domain would reject the whole rules update. Entries already covered by a listed parent domain (for example `www.example.com` under `example.com`) are also dropped from the DNR conditions, because DNR already matches subdomains; the service worker checks label-boundary suffixes against a set instead of comparing every pair, while the content layers keep matching them through their own suffix check. Trailing dots are removed everywhere, so `example.com.` matches the same entry as `example.com` in the popup, the settings page, and the content layers. **Known limitation:** a bracketed IPv6 literal such as `[::1]` is therefore not in the DNR exclusion lists. Its image proxying is still skipped by the content layers, but its CSP-stripping and `Save-Data` rules still apply.
- **Double-proxy protection:** wsrv.nl URLs are never wrapped again, including the fully qualified DNS form `wsrv.nl.`; both interception worlds canonicalize that root-dot form before proxy checks and saved-source matching.
- **Bounded URL/cache work:** proxy URL caches are capped, srcset work is cached per element, the device-pixel-ratio clamp is computed once per settings change, generic non-image `data-*` lazy attributes are never scanned, nested added DOM roots are skipped because an ancestor's scan already covers them (no quadratic rescans while the parser streams a deep subtree), mutation records that cannot affect any rewrite (e.g. `<a href>`, `<script src>`, `<iframe src>`, `<video src>` churn and media `<source>` elements outside `<picture>`) are filtered out before they reach the bounded queue (a changed `srcset`/`data-srcset` is kept when **any** candidate is still rewriteable, not just the first), elements with nothing left to rewrite stay marked done between ordinary mutation batches; forced full-page reconciliation scans deliberately re-arm candidates to recover missed changes, `<source>` elements are reconsidered when moved into a `<picture>`, `srcset`/`data-srcset` attributes are written only when the rewritten value differs (so a mixed list such as `icon.svg 1x, photo.jpg 2x` cannot make the content script re-trigger itself), the original `data-srcset` fallback is kept separately from a real `srcset` fallback, fragment-only CSS URLs are left untouched; the last inspected style attribute is remembered, so the script's own inline-background rewrite and unrelated style changes that leave the proxied background unchanged are not re-parsed; non-image elements and elements without a `style` attribute are skipped before any image/background work, and inline `style` records that contain no `url(...)` are dropped before queueing (rewriting only acts on the current value, and animation churn would otherwise overflow the queue into full-page rescans); URL-bearing style records are also skipped while compression is disabled or the current page is excluded, since no background rewrite can occur in either state, and a later disabled-to-enabled transition schedules a full reconciliation. The MAIN-world `setAttribute` hook exits immediately for every attribute it does not intercept. The isolated mutation queue admits each observer batch in a single pass (pending-state cleanup runs inline with queue filtering), and after the bounded queue overflows it keeps cleaning later records while queuing nothing more. Lazy URL extension filtering uses the resolved URL pathname (not query-string text), and `.php` endpoints remain eligible because they can serve images. Original-source fallback metadata is retained or restored only while the current proxy URL still encodes the exact saved original source. An unrelated `wsrv.nl` URL assigned when a page reuses an image element cannot inherit or trigger a stale fallback; cleanup also runs when a lazy element is revisited but none of its current lazy attributes are rewriteable, and stale per-attribute originals are pruned during that same pass, so orphaned fallback markers cannot survive a source swap. The rare image-error path checks saved lazy fallbacks in one pass without allocating temporary entry arrays.
- **Fast settings mirror:** `storage.sync` is mirrored to `storage.local` as `bhOpts`, so content scripts can use a worker-maintained local snapshot without waiting for a sync-storage read on every page; actual storage latency depends on the browser and device. A mirror is accepted only when it is a non-array object that contains at least one recognized setting and in which every recognized setting it contains has a compatible primitive type. A single malformed recognized value makes the whole mirror invalid, so the reader falls back to `storage.sync` rather than trusting a partly corrupt snapshot. Empty or unrelated-only mirrors also fall back to `storage.sync`. Valid partial mirrors from older versions are still merged with the shared defaults before use. The mirror's watchdog also invalidates a late-arriving sync snapshot after a timeout, so a stale read can never overwrite a newer mirror (the same stale-callback protection as the DNR-refresh and statistics guards). The mirror is rewritten only when its contents differ, and the content script mirrors the normalized settings snapshot, never raw sync values. An explicit local-mirror write error is logged and triggers best-effort removal of the stale `bhOpts` snapshot, so new pages can fall back to `storage.sync` instead of trusting outdated but otherwise-valid cached settings; a late callback requests a fresh mirror pass. The startup toolbar-icon read also falls back to the shared default when sync storage reports an error or silently drops its callback. Because the worker wakes on every proxied image response, the DNR ruleset is likewise rewritten only when it differs from the one Chrome already holds.
- **Batched statistics:** proxy response sizes are accumulated and flushed about every 750 ms; a failed read or an explicitly failed write keeps the batch for a bounded retry (at most 3 consecutive attempts, after which it is dropped with one warning) instead of overwriting the stored totals. If the watchdog expires before a write is issued, the batch is retained for retry. If `storage.local.set()` has already been issued but its callback times out, the result is ambiguous, so the batch is not replayed: the write may already have committed, and replaying it could double-count. An ambiguous timeout does not clear the consecutive-failure counter; only a confirmed successful write does. A late callback that explicitly reports a write failure can retry the batch unless a statistics reset has superseded it. Malformed/non-finite stored totals (including a primitive or array in place of the stats object) are normalized before the next write; resetting statistics clears the worker's pending batch and invalidates retries from pre-reset flushes. Storage failures release the worker's internal locks without leaving later settings updates stuck; storage callbacks that are silently dropped are covered by watchdog timers on the mirror, flush, reset, and DNR rule-refresh guards.
- **Live settings updates:** an open settings page follows synced setting changes, resets, and newly flushed statistics. The toolbar icon follows the `enabled` setting, and a removed `enabled` key falls back to the default (on).
- **CSP handling:** Declarative Net Request removes CSP response headers for eligible page/frame URLs while image compression is enabled, including non-excluded frames and popups opened from excluded sites.
- **Independent Save-Data hint:** the optional `Save-Data: on` request header remains active when enabled, even if image compression is turned off. It is sent on every HTTP(S) request type, including top-level page navigations, via two DNR rules: rule 3 covers all types except `main_frame`, and rule 4 covers `main_frame`. DNR rules without `resourceTypes` skip `main_frame`, which is why the second rule exists. Excluded domains are the one exception: requests to an excluded domain, and requests initiated from one, are left without the header.
- **Reproducible build:** `build.sh` validates, stages, timestamps, packages, and verifies the extension deterministically.

### Default settings

The shared defaults in `defaults.js` are:

```text
Enabled:            true
Save-Data header:   on
Quality:            60
Max width:          768 px
Grayscale:          true
Fallback to origin: enabled (failed proxy images restore the original URL once)
Excluded domains:   empty
```

Stored settings are normalized before use: missing, blank, non-numeric, non-finite, or values whose type is neither a number nor a string fall back to `60`; finite quality values are truncated and clamped to `1..100`. Missing, blank, negative (including negative fractions), non-finite, unsupported-type, or unsafe max-width values fall back to `768`; non-negative fractional max-width values are truncated to integers, and `0` intentionally disables the width cap. The settings page applies the same type and numeric normalization when displaying stored values, so a corrupt legacy value cannot make the UI disagree with the value used for proxy URLs. Typed custom quality and width values are checked with a stricter rule than stored values: only a plain run of digits is accepted, so values such as `55abc`, `1e2`, `6e1`, or `1.5` are rejected. The highlight follows the same rule as saving, so a value that would be rejected never highlights a preset.

On the settings page the highlighted preset always matches the value that will be saved. Typing a valid number equal to a preset highlights that preset; typing any other valid number highlights none. A blank custom field does not change the saved value: the highlighted preset applies, or the saved value when no preset is highlighted. Clearing a custom field and typing a new number therefore works as expected, and the highlighted buttons expose their state through `aria-pressed`.

The proxy URL is fixed to:

```text
https://wsrv.nl/
```

When maximum width is enabled, the request includes `w=<maxWidth>`, `fit=inside`, `we=1`, and a DPR value clamped to `1..2`. The request also uses `q=<quality>`, optional `filt=greyscale`, `maxage=1d`, `page=-1`, `n=-1`, `output=webp`, and `default=1`.

`default=1` asks wsrv.nl to fall back to the source image if its own processing fails. The extension's `data-bw-restored` fallback is a second, browser-side fallback for a failed proxy image request.

## 🧩 Execution-world architecture

The execution-world boundary is intentional:

```text
Page JavaScript / HTML parser
          │
          ▼
   prehook.js — MAIN world
   synchronous native DOM hooks
          │
          │ JSON string in DOM event
          ▼
   content.js — ISOLATED world
   chrome.storage + DOM processing
          │
          ▼
   service-worker.js
   settings mirror / CSP / stats / icon
```

### `prehook.js` — MAIN world

Injected at `document_start`, in the MAIN execution world (`"world": "MAIN"` is declared explicitly in `manifest.json`), before page JavaScript runs. It captures native descriptors before patching and hooks:

- `HTMLImageElement.prototype.src`
- `HTMLImageElement.prototype.srcset`
- `HTMLSourceElement.prototype.srcset`
- `HTMLSourceElement.prototype.src`
- `HTMLImageElement.prototype.loading`
- `HTMLLinkElement.prototype.href`
- `HTMLLinkElement.prototype.imageSrcset`
- `HTMLLinkElement.prototype.relList` and the `DOMTokenList` mutation methods used by `relList`
- `Element.prototype.setAttribute`

It also observes parser-created and dynamically inserted image preloads with a `MutationObserver`. For script-created preload links, `href` and `imagesrcset` are rewritten or parked before activation through `rel`, `relList`, `as`, or `type`, when possible. The original values are retained while the link is an image preload and restored if the page changes the link's purpose.

`new Image()` does not need a separate constructor replacement: its `src` assignment reaches the patched `HTMLImageElement.prototype.src` setter.

If settings have not arrived, eligible page-created image URLs are temporarily replaced with `about:blank` (or an empty `srcset`/`imagesrcset`) and stored in element-local `data-bh-pending-*` state. A later page assignment supersedes the queued value; removal of an image `src`, `srcset`, or `loading` attribute clears its parked value. Removing an image-preload `href` or `imagesrcset` also clears its saved/parked URL, so a later settings update cannot resurrect the removed resource. Once the settings event arrives, only still-pending work is flushed.

MAIN-world code **does not use `chrome.*` APIs**.

### Settings bridge

`content.js` reads the settings from `storage.local` first. It then publishes a JSON-serialized snapshot through:

```text
__BANDWIDTH_SAVER_SETTINGS__
```

No JavaScript object, storage object, or `chrome.*` API crosses the world boundary. The bridge sends only the six settings consumed by `prehook.js`; the independent Save-Data preference is not included because the service worker applies that header through Declarative Net Request.

**Privacy and integrity note:** a page script that listens before a settings update can inspect the DOM event's serialized payload. The excluded-domain list is required in MAIN world to skip image URLs on excluded hosts and is therefore visible to the current page; do not treat that list as confidential. Page scripts can also dispatch a same-named event and alter the MAIN-world interceptor's in-memory settings for that page (this does not change saved extension settings). The bridge is a compatibility channel, not a security boundary.

The service worker maintains the `bhOpts` local mirror from `storage.sync`. It keeps only recognized keys whose values pass the type check, but it does not numerically normalize them: a numeric string such as `"80"` is stored as written. The consumers that read quality and width (the content script on load and on every change, the MAIN-world hook when it applies a snapshot, and the popup and settings page) normalize on read, so the applied values are the same either way. The service worker never reads its settings from the mirror: the DNR rules and the toolbar icon are derived from `storage.sync`, and it reads `bhOpts` only to skip rewriting a snapshot that is already current. If the mirror is missing, malformed, or the `storage.local` read fails, `content.js` falls back to `storage.sync`, writes the mirror, and publishes the settings. Both the service worker and the content-script fallback handle a reported local-mirror write error conservatively: they re-read `bhOpts` and remove it only when the exact pre-write snapshot is still present. A concurrent newer mirror or a snapshot that already contains the requested settings is preserved, rather than being deleted by a stale failure callback. Deleted or malformed mirror change events clear the content script's deduplication marker and trigger a full sync read instead of allowing a failed snapshot to suppress the retry. The content-script mirror write also has a 5-second callback watchdog; a silently dropped callback clears the unconfirmed write-deduplication marker, while generation checks prevent an older completion from changing newer state. A 1.2-second watchdog also starts the sync fallback when a Chromium fork silently drops the initial local-read callback; the generation guard discards a late local result so it cannot overwrite the newer sync snapshot. A short failsafe timer is registered before the first storage read and publishes the shared defaults when neither storage read returns, so a synchronous storage failure or delayed callback cannot strand images parked on `about:blank`. The initial transition from unknown settings to enabled settings schedules a deferred reconciliation. The defaults failsafe uses that same scan (not a second queued scan) because mutation records may already have been processed while settings were unavailable, so parser-created resources are revisited even if both storage callbacks are dropped. If a late storage snapshot supersedes the failsafe after its scan has already rewritten resources, the isolated layer restores only extension-tracked proxy URLs whose saved original still matches, then rebuilds image, lazy-load, srcset, and inline-background URLs with the real settings. Newer page assignments and unrelated wsrv.nl URLs are left untouched. Same-task scan requests are coalesced without dropping a stronger restore-and-rebuild request. Until a complete storage snapshot arrives, sync change events trigger a full sync read rather than merging a partial change payload over defaults. Generation checks prevent stale callbacks from replacing a newer mirror, icon state, settings snapshot, or DNR ruleset after overlapping updates or watchdog timeouts. If a DNR settings read or local-mirror read completes only after its watchdog has expired, its stale result is discarded and a fresh read is started only when no newer operation has already taken over. A stale DNR response also releases its refresh guard before rescheduling, so later rules refreshes are never queued behind an already-finished operation waiting for the watchdog; whether a newer refresh is already running is captured before the guard is released, so rescheduling is skipped
entirely in that case instead of queueing a guaranteed no-op rules rebuild behind the newer refresh. The startup toolbar-icon read also has a watchdog: if a Chromium fork silently drops that callback, the icon falls back to the shared default instead of retaining an indefinitely stale state; a late callback cannot override the fallback or a newer icon update. Both worlds merge incoming settings with the shared defaults so a partial mirror from an older version does not prevent the MAIN-world hooks from becoming ready.

Settings are filtered against supported keys and primitive types before they
enter either execution world's snapshot. Boolean values must already be actual
booleans; strings and numbers are not made valid by truthiness coercion. Unknown
keys from sync storage or an older local `bhOpts` mirror are ignored; a valid
mirror containing extra keys is rewritten with only the recognized settings.
Incremental storage changes use the same validation: removed or malformed
recognized values fall back to their shared defaults, and the toolbar icon uses
the normalized boolean `enabled` value rather than coercing arbitrary values by
truthiness. Header-only `saveData` updates retain that validated boolean directly
and do not invalidate the image URL caches.

### `content.js` — ISOLATED world

This layer handles work the MAIN-world hooks cannot see directly, especially parser-created DOM resources and broad DOM scanning:

- parser-created `<img src>` and `srcset`
- `<picture><source srcset>`
- lazy `data-*` attributes
- `data-srcset`
- inline `background-image`
- parser-created and dynamic image preloads
- dynamically inserted/changed elements

Its `MutationObserver` batches mutation records into a macrotask and bounds queued records to avoid unbounded memory use during pathological DOM churn. Only `<source>` elements currently under `<picture>` are scanned as image candidates; media sources are filtered before queueing, and a source moved into a picture is re-armed for processing.

### Proxy failure fallback

When the MAIN-world layer changes an image to a proxy URL, it retains the original source on that element. If the image emits an error while the candidate that failed (`currentSrc`, including a `<picture>` source) is a wsrv.nl URL, the extension:

1. sets `data-bw-restored="1"`;
2. restores the saved original `src` or `srcset` when available;
3. restores saved `<picture><source>` candidates when needed;
4. lets subsequent content-script scans skip that failed image.

This prevents a failed proxy request from becoming a permanent broken image while avoiding an immediate proxy loop. A broken placeholder that is not a proxy URL (for example a `data:` URI in `src` while `data-src` holds the proxied real image) triggers no restoration, so its lazy attributes stay proxied for the lazy loader.
Reassigning `src` or `srcset` on a restored element clears stale fallback markers in both execution worlds. The MAIN-world hook preserves a separate `data-srcset` original only when the new `srcset` is an exact proxied copy: all candidates and descriptors must match, and each proxy URL must encode its corresponding saved original. A different proxy URL cannot inherit that stale fallback. `prehook.js` handles writes that pass through its hooks; `content.js` handles writes that bypass them (for example via `Attr.value`). A later change to a supported lazy attribute is compared with the restored-value snapshot and only the changed lazy source is reprocessed; the unchanged failed `src`/`srcset` stays protected. An immediate retry of the failed proxy URL is ignored in both layers: `prehook.js` drops the page's write, and `content.js` undoes it when the write bypasses the hooks (for example via `Attr.value`), restoring the saved original. The element therefore never keeps a proxy URL that has already failed. A retried `src` is compared by its resolved absolute URL in both layers.

If proxy URL construction unexpectedly throws during an otherwise eligible
`img.src`, `<picture><source>.src`, or image `srcset` assignment, the MAIN-world
hook fails closed: `src` is parked at `about:blank` and `srcset` is made empty,
so the original HTTP(S) URL cannot bypass compression. This also covers
relative HTTP(S) URLs resolved against the document base URL. Image-preload
`href` and responsive `imagesrcset` assignments follow the same rule: the
original candidate is retained in pending state while the browser-facing
attribute is parked, including when a preload is activated through `relList`.
The original image, picture-source, or preload value remains in pending state
and is retried when settings are next published; a failed queued rewrite does
not drop its source or spin in an immediate retry loop. In every case, parking
is limited to otherwise eligible URLs; excluded hosts, skipped assets,
already-proxied URLs, restored elements, and non-HTTP(S) values remain
untouched.

On elements carrying multiple lazy attributes, the original preserved for
restore is the first one remembered — normally the true `<img src>` — never a
later lazy-attribute rewrite. A `data-srcset` original is tracked separately
from the element's actual `srcset`, so one cannot overwrite the other's
fallback when both are present. During late recovery from the defaults failsafe,
a `srcset` copied from a proxied `data-srcset` is also matched against that saved
original and rebuilt with the real stored settings; it cannot retain a proxy URL
generated with the temporary defaults.

### Keeping the shared code identical

Because MAIN-world scripts cannot import modules, the helpers both worlds
need (`WSRV_PROXY`, `TINY_DIM_RE`, `SVG_URL_RE`, `ICON_URL_RE`, `isProxyHost()`,
`parseSrcset`, `buildProxyUrl`, `updateProxyConfig`, `excludedHost()`, the preload original-URL resolvers
`preloadHrefOriginal()` and `preloadImagesrcsetOriginal()`, and the settings-comparison
`sameOpts()`) are duplicated between `content.js` and `prehook.js`. `DEFAULTS` is additionally copied into
`defaults.js`, `content.js`, `prehook.js`, and `service-worker.js` because the
classic service worker and MAIN world cannot import the shared ES module. The
settings validator (`pickSettings()`, `isValidSettingValue()`) and its key sets
(`BOOLEAN_SETTING_KEYS`, `NUMERIC_SETTING_KEYS`) are copied into those same four
files. `build.sh` text-compares all of those shared pieces and the four `DEFAULTS`
copies, and fails the build when they drift. Shared functions and constants are extracted up to their real terminating semicolon, with strings, comments, and nested brackets skipped, so a change anywhere in a body (not only its first statement) is detected. It also compares every string constant declared in both interception layers under the same name (the settings event name, the proxy URL, and the `data-bw-*` / `data-bh-*` attribute names that carry restore and preload state), and requires the restored-state marker `RESTORED_ATTR` to be declared in both — always apply shared fixes to
both interception layers. The skip logic is intentionally adapted to each
world's job rather than text-compared; when changing it, keep behavior aligned
and run the build checks.

## Why image redirects are not done with DNR

An earlier DNR `regexSubstitution` approach could not safely URL-encode a captured source URL. Image URLs containing their own query strings could therefore produce malformed proxy URLs.

Image URL rewriting is consequently performed by `prehook.js` and `content.js`, where `encodeURIComponent()` is available. DNR is retained for CSP response-header handling and the independent `Save-Data` request header (rules 3 and 4). Legacy image redirect Rule 1 is removed on service-worker refresh.

## 🎯 Image-loading coverage and limits

The extension covers the main DOM-driven image paths: `<img src>`,
responsive `srcset` on `<img>` and `<picture><source>`, picture-source `src`
property/attribute assignments, image preload `href` and responsive
`imagesrcset` candidate lists, the supported
lazy-load `data-*` attributes, inline `background-image` URLs, and changes to
those resources made through common DOM properties/attributes, `relList` token
operations, or inserted DOM nodes. `srcset` candidate descriptors are preserved,
and each candidate is classified independently. Failed proxy state is limited to
the failed source; reusing that element for a different URL can be intercepted
normally.

This is not a universal network-level image filter. Browser-native parser loads
can begin before extension storage is available, and DOM rewriting may cancel
those requests only after they have started. Likewise, HTML strings parsed and
inserted through APIs such as `innerHTML` or `insertAdjacentHTML` are observed
after insertion; Chromium can begin a preload before the observer rewrites its
URL. Direct page-script property, attribute, and `relList` operations are
intercepted synchronously, but parser-driven insertion remains best-effort. The
patched DOM entry points also preserve Web IDL string conversion: `Symbol` inputs
throw `TypeError`, URL and responsive-candidate properties (`src`, `srcset`, `href`,
and `imageSrcset`) normalize lone UTF-16 surrogates as `USVString`, while
`setAttribute` keeps its `DOMString` behavior. Custom stringifiers for intercepted
`setAttribute` names/values run only once. URLs
inside external or cross-origin
CSS stylesheets, shadow roots, CSS `image-set()` options written as bare strings,
and image bytes fetched through `fetch`/XHR and later turned into blob URLs or
canvas/WebGL content are not reliably discoverable by the current DOM hooks.
The extension intentionally does not rewrite arbitrary network requests, since
that would also affect scripts, documents, API responses, and other non-image
resources.

Two behaviours confirmed by the v0.2.7 review are known limitations and are intentionally unchanged. First, CSS background images have no failed-proxy fallback. The restore path depends on an `error` event on an `<img>` or `<source>`, which CSS backgrounds do not emit, so a background whose proxy request fails stays broken. Restoring it would require probing each background URL, which would load off-screen images eagerly and defeat lazy loading. Second, while settings are loading, a parked image preload temporarily uses `about:blank` as its `href` (see `prehook.js`). The browser then reports a failed request and logs `net::ERR_UNKNOWN_URL_SCHEME` to the console. The placeholder does not fetch the image, but the console message is expected until settings arrive.

## 🚫 Images intentionally skipped

The URL classifier skips:

- non-HTTP(S) resources such as `data:` and `blob:`
- already-proxied `wsrv.nl` URLs
- excluded domains (after domain normalization) and their subdomains
- SVG URLs, favicon URLs (any URL containing `favicon`), and `.ico` files
- URLs with tiny dimensions (≤ 32) in common width/height query parameters

The extension makes these decisions from URLs; it does not download an image merely to inspect its dimensions.

## 📊 Statistics

Popup and settings-page startup reads also merge any newer `storage.onChanged`
values that arrive while the initial asynchronous read is pending; an older
snapshot cannot roll a just-updated control back. The settings page normalizes
stored quality and width values using the same rules as the interception
layers. Settings and statistics reads settle independently: a slow or failed
statistics read cannot keep the settings controls disabled after the settings
snapshot has loaded. Both reads have a 5-second watchdog for Chromium forks
that silently drop storage callbacks; a timed-out settings read leaves Save
disabled rather than allowing defaults to overwrite unread preferences, while
a timed-out statistics read uses empty totals unless a newer statistics update
has already arrived, and does not block settings. The separate settings read
performed before Save is also bounded; if that prior snapshot is unavailable,
the page reloads conservatively after saving URL-shaping options. The popup also
releases its settings controls independently of active-tab lookup. The site lookup has its own 5-second watchdog; a failed or stalled query
shows an unavailable site and leaves only the current-site exclusion action
disabled instead of locking the entire popup.

The settings page shows:

- **Images:** successful, non-cached wsrv.nl image responses with a usable `Content-Length`
- **Proxy bytes:** the sum of `Content-Length`, representing processed image bytes delivered to the browser
- **Bytes saved:** the sum of `X-Upstream-Response-Length - Content-Length` for responses where both headers contain valid byte counts (the result can be negative when processing enlarges an image)

`X-Upstream-Response-Length` represents the number of bytes wsrv.nl received from the original image server; `Content-Length` represents the processed response size delivered by wsrv.nl. For example, 100,000 upstream bytes and 30,000 delivered bytes means 70,000 bytes saved (70%). Savings are an estimate for observed individual responses, not total account usage. If the custom upstream header is missing, that response contributes to image/proxy-byte totals but not to the savings total. Savings can be negative when the processed image is larger than its source. Browser JavaScript CORS visibility is separate from this extension statistic: the extension reads response headers through the browser extension `webRequest` API. Headers delivered only as raw bytes (`binaryValue`, with no string `value`) are decoded before parsing.

## ⚙️ Settings and UI

### Popup

The popup provides:

- enable/disable
- grayscale (the reload nudge appears while compression is enabled, or while the current state is unknown after a failed settings read)
- quality presets (the highlight shows the normalized value that is actually applied, so a corrupt stored value cannot leave every preset unhighlighted; selecting the current value does not reload, and quality changes do not reload while compression is disabled)
- current-site exclusion (the active tab is resolved once per popup session; re-including a site removes every exclusion entry that covers it, e.g. both `example.com` and `www.example.com`; the reload nudge appears only while compression is enabled)
- page reload
- settings-page access

The popup and settings-page controls remain disabled until the initial settings read finishes, preventing a fast first action from writing placeholder defaults over saved preferences. If that read fails, the settings page's Save button (and Enter in its custom fields) is blocked and shows a notice, and the popup's Exclude-this-site button stays disabled until the stored exclusion list is known. Neither action can then replace stored values with defaults or with a list containing only the current site. Reset to defaults and the individual toggles remain available, since each writes only the setting it names or an explicit reset. A popup quality change reloads conservatively after a failed settings read because the previous applied quality is unknown. A successful settings-page reset establishes a known defaults snapshot and re-enables Save without requiring the page to be reopened.

### Settings page

The settings page provides:

- enable/disable (reloads the active web page so current resources match the new state;
  when the settings tab itself is active, it falls back to the most recently
  accessed HTTP(S) tab in the same window, but only when every eligible tab
  provides a finite access timestamp. If any candidate lacks one (as on
  Chromium versions before 121), it uses the nearest eligible web tab by
  tab-strip position; equal-distance ties prefer the tab immediately before
  the settings tab)
- grayscale
- `Save-Data: on` header toggle
- quality presets or custom 1–100 (the highlighted preset matches the value that will be saved)
- maximum-width presets or custom values ≥ 0 (same highlighting rules as quality)
- excluded domains
- statistics and reset, with live updates while the page is open (resetting statistics does not discard unsaved form edits)
- keyboard shortcuts: Enter saves from the custom quality and width fields; Ctrl/⌘+Enter saves from the excluded-sites list, where Enter inserts a newline. A quality, width, or exclusion-list change made elsewhere does not erase a custom value or unsaved exclusion-list edit you are typing.
- reset-to-defaults

Quality, width, and excluded-domain saves reload the active HTTP(S) page only when compression is enabled and the normalized URL-shaping settings actually changed; while compression is disabled, those saves do not trigger an unnecessary reload. Enable/disable and reset-to-defaults reload the active HTTP(S) page when needed. Save and Reset compare against the same filtered, default-completed settings snapshot used by the runtime, so malformed stored values do not produce inconsistent reload decisions; Reset also accounts for the origin-fallback behavior. Grayscale changes show a reload prompt while compression is enabled because already-loaded proxy images cannot be recoloured in place; while compression is disabled, the preference is saved for when compression is next enabled. Existing resources are not retroactively guaranteed to change without a reload. The popup asks the browser only for the active tab when it reloads; the settings tab lists the window, because it needs the most recent web tab when it is itself the active tab. The shared reload helper uses callback-based tab APIs with independent 5-second watchdogs, so a browser fork that drops a tab-query or reload callback cannot leave a popup or settings action pending indefinitely; on failure, the user can reload the page manually. Save-Data changes apply to subsequent HTTP(S) requests without requiring a page reload, and the header setting remains independent of whether image compression is enabled.

## 🔐 Permissions

From `manifest.json`:

- `storage` — settings, local mirror, and statistics
- `declarativeNetRequestWithHostAccess` — CSP response-header removal and Save-Data request-header modification
- `webRequest` — read-only observation of wsrv.nl image responses for statistics
- `<all_urls>` host access — required for document-start interception on websites; also exposes active-tab URLs to the popup/settings reload helpers (no `tabs` permission needed)

## 📦 Installation

### From source

1. Download or clone the repository.
2. Open the extensions page:
   - Chromium (also works in Kiwi, Cromite, and other Chromium forks): `chrome://extensions`
3. Enable Developer mode.
4. Load the project directory as an unpacked extension.

This extension is Chromium-only and requires **Chrome 111 or newer**. The
manifest declares `minimum_chrome_version: "111"` because MAIN-world content
scripts (the early-interception layer) are only supported from Chrome 111 —
older builds would silently skip `prehook.js` and run half-functional. The
manifest uses a classic callback-based service worker (not an ES module) so it
also runs on Chromium-derived mobile browsers such as Kiwi/Cromite.

## 🏗️ Build

```bash
bash build.sh
```

Requirements: Node.js, Python 3, `zip`, `unzip`, and either `sha256sum` or `shasum`. The script avoids GNU-only commands: archive timestamps are set with Python's `os.utime` rather than `touch -d`, and the SHA-256 report uses whichever of `sha256sum` or `shasum` is installed. CI runs it on Linux.

The script:

1. reads and validates the three-part release version in `manifest.json`, including Chrome’s inclusive 0–65,535 limit for each numeric component and the no-leading-zero rule;
2. validates JavaScript syntax according to the manifest's script/module split (service worker and content scripts in CommonJS parsing mode to reject module-only syntax; popup/options/defaults as ES modules);
3. verifies that every helper duplicated between `content.js` and `prehook.js` is identical: the proxy URL, the tiny-dimension, SVG and favicon/`.ico` skip patterns, the resolved-URL helper, the `srcset` parser and separators, proxy-candidate matching, the proxy URL builder, the settings normalizer, `excludedHost()`, the preload original-URL resolvers (`preloadHrefOriginal()` and `preloadImagesrcsetOriginal()`), and the settings-comparison helper (`sameOpts`). It also checks that `normalizeDomainToken()`, `pickSettings()`, `isValidSettingValue()`, and the two settings key sets are identical in all four files, that every string constant declared in both `content.js` and `prehook.js` has the same value, and that all four `DEFAULTS` copies match;
4. stages only files required by the manifest/package;
5. verifies manifest references;
6. applies a fixed `SOURCE_DATE_EPOCH`;
7. creates a sorted zip without extra timestamps;
8. tests the resulting archive; and
9. prints the SHA-256 hash.

This is a syntax, consistency, and packaging check—not a browser end-to-end
test. The repository does not currently include a standalone runtime test
suite, and `build.sh` does not execute Chrome extension APIs, inspect live DNR
rules, or make network requests to wsrv.nl. Those behaviors need separate
browser/network validation.

### Verification of this change set

Every project file was read in full before this change set was judged. The manifest version is unchanged at `0.2.7`.

What was run for this change set:

- `bash build.sh` completes on the modified tree, including the shared-code parity gate.
- Drift test against a scratch copy: a change limited to the tail of the `resolveImage()` body in `prehook.js` passed the previous build gate, which compared only the first statement. The updated gate fails with a message naming `resolveImage`.
- Domain normalization was run in Node on the shipped `defaults.js`. Non-HTTP(S) schemes (`ftp://`, `ws://`, `chrome-extension://`) now resolve to the host the user typed instead of the scheme name. Case, wildcard, trailing-dot, IDN, port, path, and credential forms are unchanged.
- Settings normalizers, typed-integer parsing, DNR domain validation, and covered-domain pruning were rechecked in Node against the shipped sources.
- The unused-declaration audit (TypeScript, `noUnusedLocals`/`noUnusedParameters`) reports no TS6133 or TS6196 diagnostics.

Not verified here: live Chrome behaviour (DNR matching against real traffic, statistics across browser restarts, integrated popup and settings interactions), MAIN-world interception on real pages, and wsrv.nl responses. Those behaviours still need a browser test.

For an optional unused-declaration audit, run the following command when
TypeScript is installed. `--checkJs` is required for TypeScript to inspect
JavaScript files, and `bundler` module resolution is compatible with the
ES-module source without relying on the `node` resolution mode. The project does
not ship Chrome API or complete DOM JSDoc typings, so this command can emit
unrelated TypeScript diagnostics as well as unused-declaration diagnostics.
Treat TS6133 and TS6196 as the unused-declaration signal, and compare other
diagnostics with a known baseline instead of treating this command as a full
type-check. TypeScript remains optional and is not a build dependency. This
audit is separate from `build.sh` and GitHub Actions; it is not required to
produce a release artifact.

```bash
diagnostics="$(tsc --allowJs --checkJs --noEmit --noUnusedLocals --noUnusedParameters \
  --target ES2022 --module ESNext --moduleResolution bundler --skipLibCheck \
  --lib ES2022,DOM --pretty false \
  defaults.js popup.js options.js content.js prehook.js service-worker.js 2>&1 || true)"
# Ignore the project's known broader Chrome/DOM typing gaps; this is an
# unused-declaration audit, not a full type-check.
unused_errors="$(printf '%s\n' "$diagnostics" | grep -E 'error TS(6133|6196):' || true)"
if [[ -n "$unused_errors" ]]; then
  printf '%s\n' "$unused_errors"
  exit 1
fi
echo "No unused-local or unused-parameter diagnostics (TS6133/TS6196)."
```

Custom output directory:

```bash
bash build.sh --out /path/to/dir
```

GitHub Actions runs the same build on pull requests targeting `main`, pushes to `main`, and manual
dispatch. Pull requests build and upload an artifact but never publish; pushes to `main` upload the
artifact and publish/replace the manifest-version release asset. After a successful build, the build
job derives its version output from the generated, validated archive filename; the release job reuses
that version and artifact without checking out the repository or rereading the manifest; it sets `GH_REPO` so `gh` can resolve the repository without a checkout. Manual
dispatches on other branches build and upload an artifact but do not publish a release. Both
workflows use concurrency groups scoped by workflow and Git ref, so independent branches do not
replace one another's pending runs. The build workflow disables persisted checkout credentials
because its build job only reads source files and uploads an artifact; the keep-alive workflow
retains checkout credentials for its authenticated commit push and runs only for branch refs. A
manual keep-alive dispatch against a tag is skipped rather than attempting to push a commit to a tag.
All third-party actions are pinned to full commit SHAs, with the corresponding upstream release
tags retained as comments for readability. This prevents a moved action tag from silently
changing the code executed by the workflows.

## 📁 Project structure

```text
bandwidth-saver/
├── manifest.json
├── defaults.js            # shared DEFAULTS, normalizeQuality/normalizeWidth, normalizeSettingChanges(), parseDomains(), parseTypedInteger(), pickSettings(), markPresetButtons(), reloadWebTab(), withTimeout() for popup/options
├── prehook.js             # MAIN-world synchronous interception
├── content.js             # ISOLATED-world storage + DOM processing
├── service-worker.js      # settings mirror, icon, stats, DNR CSP + Save-Data rules
├── popup.html / popup.js
├── options.html / options.js
├── icons/
├── _locales/en/
├── build.sh
├── .github/               # workflows (build/release, keep-alive) and keep-alive.txt
├── CHANGELOG.md
└── LICENSE
```

## 🙏 Credits

Bandwidth Saver builds on ideas and techniques from the open-source bandwidth-saving ecosystem, including:

- [Bandwidth Hero](https://github.com/ayastreb/bandwidth-hero)
- [bandwidth-hero-proxy2](https://github.com/himshim/bandwidth-hero-proxy2)
- [wsrv.nl](https://wsrv.nl/)

See `LICENSE` and the source files for applicable third-party licensing and attribution.

## 🔗 Related projects (not part of this repository)

The services below are maintained separately and are **not** part of this repository, its build pipeline, or its release cycle. They are listed here for convenience only.

### 🌐 Free DNS Services

High-performance DNS utilizing HaGeZi Blocklists (Multi Pro + TIF).

| Blocklist | DNS-over-HTTPS (DoH) |
| :--- | :--- |
| Multi Pro + TIF | `https://freedns.koyeb.app/dns-query` (Recommended) |
| Multi Pro + TIF | `https://dns.mydoh.workers.dev/dns-query` (Recommended) |
| Multi Pro + TIF | `https://dns-pi.vercel.app/api/doh/dns-query` (Recommended) |
| Multi Pro + TIF | `https://dnssix.netlify.app/api/doh/dns-query` |
| Multi Pro + TIF | `https://dns-93aca.containers.snapdeploy.app/dns-query` |
| Multi Pro + TIF | `https://doh-93aca.containers.snapdeploy.app/dns-query` |

### ⚡ Bandwidth Hero Server

A lightweight image optimization proxy designed to slash bandwidth usage and accelerate web browsing.

Bandwidth Hero Server fetches remote images, compresses them on the fly, and delivers optimized versions to the client. This significantly reduces data consumption while improving page load performance.

🖥️ **Live Demo:** [Bandwidth Hero](https://bhserv.netlify.app/).

## Supporting the Project

If you find this project useful, donations are appreciated:

- **Bitcoin**: `1HntwKxyqGCfnSGvGLMUTRAqLnTvLarAQP`

## License

See [`LICENSE`](LICENSE). Recent changes are listed in [`CHANGELOG.md`](CHANGELOG.md).
