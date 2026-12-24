#!/usr/bin/env bash
# Bandwidth Saver — reproducible extension build

set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
OUTDIR="$ROOT_DIR/dist"

while [[ $# -gt 0 ]]; do
  case "$1" in
    --out)
      [[ $# -ge 2 ]] || { echo "ERROR: --out requires a directory" >&2; exit 2; }
      OUTDIR="$2"
      shift 2
      ;;
    *)
      echo "Usage: bash build.sh [--out DIR]" >&2
      exit 2
      ;;
  esac
done

OUTDIR="$(mkdir -p "$OUTDIR" && cd "$OUTDIR" && pwd)"

for tool in node python3 zip unzip; do
  command -v "$tool" >/dev/null 2>&1 || { echo "ERROR: required tool not found: $tool" >&2; exit 1; }
done
# GNU coreutils ships sha256sum; macOS ships shasum. Use whichever exists.
if command -v sha256sum >/dev/null 2>&1; then
  SHA256_CMD=(sha256sum)
elif command -v shasum >/dev/null 2>&1; then
  SHA256_CMD=(shasum -a 256)
else
  echo "ERROR: required tool not found: sha256sum or shasum" >&2
  exit 1
fi

# The manifest is the single source of truth for the extension version. Read
# and validate it in one interpreter run. Do not hard-code a release version
# here: every well-formed manifest version must build.
VERSION="$(python3 - "$ROOT_DIR/manifest.json" <<'PY'
import json, re, sys
with open(sys.argv[1], encoding='utf-8') as f:
    version = json.load(f).get('version')
parts = version.split('.') if isinstance(version, str) else []
valid_parts = (
    len(parts) == 3
    and all(
        re.fullmatch(r"(?:0|[1-9][0-9]*)", part) is not None
        and int(part) <= 65535
        for part in parts
    )
)
if not valid_parts:
    raise SystemExit(
        f"ERROR: invalid extension version: {version!r}; expected three "
        "dot-separated integers in the range 0–65535 without leading zeros"
    )
print(version)
PY
)"

# Fast preflight: validate every shipped JavaScript file against the
# manifest's script/module split. The service worker and both content scripts
# must reject module-only syntax; popup/options/defaults are ES modules.
for js in service-worker.js prehook.js content.js; do
  node --check --input-type=commonjs < "$ROOT_DIR/$js" >/dev/null || {
    echo "ERROR: classic JavaScript syntax check failed: $js" >&2
    exit 1
  }
done
for js in popup.js options.js defaults.js; do
  node --check --input-type=module < "$ROOT_DIR/$js" >/dev/null || {
    echo "ERROR: ES module JavaScript syntax check failed: $js" >&2
    exit 1
  }
done

# Shared-code parity check. content.js and prehook.js intentionally duplicate
# several helpers/constants because MAIN-world code cannot import modules —
# but that means a fix in one file can silently miss the other. Fail the build
# if the duplicated pieces drift apart.
python3 - "$ROOT_DIR/content.js" "$ROOT_DIR/prehook.js" \
  "$ROOT_DIR/defaults.js" "$ROOT_DIR/service-worker.js" <<'PYPARITY'
import re, sys

def strip_comments(s):
    """Strip JavaScript comments without mistaking quoted URLs for comments."""
    out = []
    i = 0
    quote = None
    while i < len(s):
        ch = s[i]
        if quote:
            out.append(ch)
            if ch == "\\" and i + 1 < len(s):
                i += 1
                out.append(s[i])
            elif ch == quote:
                quote = None
        elif ch in ("'", '"', "`"):
            quote = ch
            out.append(ch)
        elif s.startswith("//", i):
            end = s.find("\n", i)
            if end < 0:
                break
            out.append("\n")
            i = end
        elif s.startswith("/*", i):
            end = s.find("*/", i + 2)
            if end < 0:
                break
            out.append(" ")
            i = end + 1
        else:
            out.append(ch)
        i += 1
    return "".join(out)

def expr_to_semicolon(src, start):
    """Return the expression beginning at `start` up to its terminating ';'.

    Strings, template literals, and comments are skipped, and a ';' only ends
    the expression at bracket depth 0, so semicolons inside a function body
    (e.g. `const resolveImage = u => { ...; ...; }`) do not truncate it. Regex
    literals in the compared constants contain no quotes or unbalanced brackets.
    """
    depth = 0
    quote = None
    i, n = start, len(src)
    while i < n:
        ch = src[i]
        nxt = src[i + 1] if i + 1 < n else ""
        if quote:
            if ch == "\\":
                i += 2
                continue
            if ch == quote:
                quote = None
            i += 1
            continue
        if ch == "/" and nxt == "/":
            end = src.find("\n", i)
            i = n if end < 0 else end
            continue
        if ch == "/" and nxt == "*":
            end = src.find("*/", i + 2)
            i = n if end < 0 else end + 2
            continue
        if ch in "'\"`":
            quote = ch
        elif ch in "([{":
            depth += 1
        elif ch in ")]}":
            depth -= 1
        elif ch == ";" and depth == 0:
            return src[start:i]
        i += 1
    return None

def const_block(src, name):
    if name == "DEFAULTS":
        # This object has inline comments containing semicolons, so remove
        # comments before extracting its literal.
        clean = strip_comments(src)
        m = re.search(r"const\s+DEFAULTS\s*=\s*(\{.*?\})\s*;", clean, re.S)
        return m.group(1) if m else None
    m = re.search(rf"const\s+{name}\s*=\s*", src)
    if not m:
        return None
    # Read to the statement's own terminating semicolon. The previous
    # non-greedy regex stopped at the first ';' inside a function body, so
    # only the start of e.g. resolveImage was compared.
    expr = expr_to_semicolon(src, m.end())
    if expr is None:
        return None
    # Do not parse `//` as a comment inside a quoted URL such as
    # `https://wsrv.nl/`; compare that string literal verbatim.
    return expr if name == "WSRV_PROXY" else strip_comments(expr)

def fn_block(src, name):
    # Match the function's OWN closing brace. Ignore braces in strings and
    # comments so source text cannot truncate the parity comparison. Template
    # literal ${...} interpolations are scanned as code (they can contain
    # string/comment delimiters and braces), so drift hidden inside an
    # interpolation is caught instead of being swallowed as opaque text.
    m = re.search(rf"function\s+{name}\s*\([^)]*\)\s*\{{", src)
    if not m:
        return None
    depth, i = 1, m.end()
    quote = None        # current '…' / "…" / `…` literal, or None
    escaped = False     # previous char was a backslash inside a literal
    line_comment = False
    block_comment = False
    tpl_stack = []      # brace depth at each nested ${...} inside a template
    while i < len(src) and depth:
        ch = src[i]
        nxt = src[i + 1] if i + 1 < len(src) else ""
        if line_comment:
            if ch == "\n": line_comment = False
            i += 1
            continue
        if block_comment:
            if ch == "*" and nxt == "/":
                block_comment = False
                i += 2
            else:
                i += 1
            continue
        if quote:
            if escaped:
                escaped = False
            elif ch == "\\":
                escaped = True
            elif quote == "`" and ch == "$" and nxt == "{":
                # Enter a ${...} interpolation: resume code scanning at the
                # opening brace so nested strings/comments/braces count.
                tpl_stack.append(depth)
                depth += 1
                quote = None
                i += 2
                continue
            elif ch == quote:
                quote = None
            i += 1
            continue
        if ch == "/" and nxt == "/":
            line_comment = True
            i += 2
            continue
        if ch == "/" and nxt == "*":
            block_comment = True
            i += 2
            continue
        if ch in ("'", '"', "`"):
            quote = ch
        elif ch == "{":
            depth += 1
        elif ch == "}":
            depth -= 1
            if tpl_stack and depth == tpl_stack[-1]:
                # Closing brace of a ${...} interpolation: back to the
                # surrounding template literal.
                tpl_stack.pop()
                quote = "`"
        i += 1
    return strip_comments(src[m.start():i]) if not depth else None

content_src = open(sys.argv[1], encoding="utf-8").read()
prehook_src = open(sys.argv[2], encoding="utf-8").read()
defaults_src = open(sys.argv[3], encoding="utf-8").read()
service_worker_src = open(sys.argv[4], encoding="utf-8").read()
# Every execution context that carries a copy of shared code, read once.
all_sources = [
    ("content.js", content_src),
    ("prehook.js", prehook_src),
    ("defaults.js", defaults_src),
    ("service-worker.js", service_worker_src),
]

for name, grab in (("WSRV_PROXY", const_block), ("TINY_DIM_RE", const_block),
                   ("SVG_URL_RE", const_block), ("ICON_URL_RE", const_block),
                   ("isProxyHost", const_block), ("sameOpts", const_block),
                   ("resolveImage", const_block), ("parseSrcset", fn_block),
                   ("srcsetContainsProxyUrl", fn_block),
                   ("proxySrcsetMatchesOriginal", fn_block),
                   ("buildProxyUrl", fn_block), ("updateProxyConfig", fn_block),
                   ("excludedHost", fn_block),
                   ("preloadHrefOriginal", fn_block),
                   ("preloadImagesrcsetOriginal", fn_block)):
    a, b = grab(content_src, name), grab(prehook_src, name)
    if a is None or b is None:
        raise SystemExit(f"ERROR: could not extract '{name}' for parity check")
    norm = lambda s: re.sub(r"\s+", " ", s).strip()
    if norm(a) != norm(b):
        raise SystemExit(
            f"ERROR: shared code '{name}' differs between content.js and "
            "prehook.js — apply the same fix to both."
        )

# Domain normalization and srcset separator helpers are shared by all four
# files that parse exclusion lists or srcset values; compare every copy.
copies = [(label, fn_block(src, "normalizeDomainToken")) for label, src in all_sources]
missing = [label for label, body in copies if body is None]
if missing:
    raise SystemExit(f"ERROR: could not extract 'normalizeDomainToken' from {', '.join(missing)}")
if len({re.sub(r"\s+", " ", body).strip() for _, body in copies}) != 1:
    raise SystemExit("ERROR: shared code 'normalizeDomainToken' differs across the four files")
# The settings validator and its key sets are copied into all four files (the
# classic service worker and MAIN world cannot import defaults.js). Compare every
# copy so a fix to one cannot silently miss the others.
for name in ("isValidSettingValue", "pickSettings"):
    bodies = [fn_block(src, name) for _, src in all_sources]
    if None in bodies or len({re.sub(r"\s+", " ", b).strip() for b in bodies}) != 1:
        raise SystemExit(f"ERROR: shared code '{name}' differs across the four files")
for name in ("BOOLEAN_SETTING_KEYS", "NUMERIC_SETTING_KEYS"):
    bodies = [const_block(src, name) for _, src in all_sources]
    if None in bodies or len({re.sub(r"\s+", " ", b).strip() for b in bodies}) != 1:
        raise SystemExit(f"ERROR: shared constant '{name}' differs across the four files")
for name in ("isSrcsetSpace", "isSrcsetSeparator"):
    bodies = [const_block(src, name) for src in (content_src, prehook_src)]
    if None in bodies or len({re.sub(r"\s+", " ", b).strip() for b in bodies}) != 1:
        raise SystemExit(f"ERROR: shared code '{name}' differs between content.js and prehook.js")

# DEFAULTS is copied into each execution context because the classic service
# worker and MAIN world cannot import the shared ES module. Compare all copies.
normalized_defaults = []
for label, src in all_sources:
    block = const_block(src, "DEFAULTS")
    if block is None:
        raise SystemExit(f"ERROR: could not extract 'DEFAULTS' from {label}")
    block = re.sub(r",\s*}", "}", block)
    block = re.sub(r"\s*}", "}", block)
    normalized_defaults.append((label, re.sub(r"\s+", " ", block).strip()))
if len({block for _, block in normalized_defaults}) != 1:
    details = ", ".join(label for label, _ in normalized_defaults)
    raise SystemExit(f"ERROR: shared DEFAULTS differ across {details}")
PYPARITY

# String constants shared by name between the two interception layers (the
# settings event name, proxy URL, and the data-bw-*/data-bh-* attribute names
# that carry restore and preload state across worlds). Each layer declares its
# own copy, so a renamed or edited value in only one file would silently break
# the handoff. Compare every same-named literal, and require the restored-state
# marker in both files because the isolated and MAIN-world hooks read it.
python3 - "$ROOT_DIR/content.js" "$ROOT_DIR/prehook.js" <<'PYCONST'
import re, sys

def string_consts(path):
    src = open(path, encoding="utf-8").read()
    return {m.group(1): m.group(2)
            for m in re.finditer(r'const\s+([A-Za-z_][A-Za-z0-9_]*)\s*=\s*("[^"\n]*")\s*;', src)}

content = string_consts(sys.argv[1])
prehook = string_consts(sys.argv[2])
for label, consts in (("content.js", content), ("prehook.js", prehook)):
    if "RESTORED_ATTR" not in consts:
        raise SystemExit(f"ERROR: {label} must declare RESTORED_ATTR (the shared restored-state marker)")
shared = sorted(set(content) & set(prehook))
if not shared:
    raise SystemExit("ERROR: no shared string constants found between content.js and prehook.js")
drift = [name for name in shared if content[name] != prehook[name]]
if drift:
    details = ", ".join(f"{n} ({content[n]} vs {prehook[n]})" for n in drift)
    raise SystemExit(f"ERROR: shared string constant(s) differ between content.js and prehook.js: {details}")
PYCONST

ZIPFILE="$OUTDIR/bandwidth-saver-$VERSION.zip"
SOURCE_DATE_EPOCH=1709856000

INCLUDE=(
  manifest.json
  defaults.js
  service-worker.js
  prehook.js
  content.js
  popup.html
  popup.js
  options.html
  options.js
  _locales
  icons
  LICENSE
)

STAGING="$(mktemp -d)"
trap 'rm -rf "$STAGING"' EXIT

for item in "${INCLUDE[@]}"; do
  if [[ ! -e "$ROOT_DIR/$item" ]]; then
    echo "ERROR: required build file is missing: $item" >&2
    exit 1
  fi
  cp -R "$ROOT_DIR/$item" "$STAGING/"
done

python3 - "$STAGING/manifest.json" <<'PY'
import json, os, sys
manifest_path = sys.argv[1]
with open(manifest_path, encoding='utf-8') as f:
    manifest = json.load(f)
assert manifest.get('manifest_version') == 3, 'Manifest V3 required'
version = manifest.get('version')
assert isinstance(version, str) and version, 'Manifest version missing'
root = os.path.dirname(manifest_path)

# Every file the manifest references must be in the package.
refs = set()
def collect(v):
    if isinstance(v, str):
        if v.endswith(('.js', '.html', '.png', '.json')):
            refs.add(v)
    elif isinstance(v, dict):
        for x in v.values(): collect(x)
    elif isinstance(v, list):
        for x in v: collect(x)
collect({k: v for k, v in manifest.items() if k != 'browser_specific_settings'})
for ref in sorted(refs):
    if not os.path.exists(os.path.join(root, ref)):
        raise SystemExit(f'Manifest references missing file: {ref}')
PY

python3 - "$STAGING" "$SOURCE_DATE_EPOCH" <<'PYTIME'
import os, sys
root, epoch = sys.argv[1], int(sys.argv[2])
os.utime(root, (epoch, epoch))
for dirpath, dirnames, filenames in os.walk(root):
    for name in dirnames + filenames:
        os.utime(os.path.join(dirpath, name), (epoch, epoch), follow_symlinks=False)
PYTIME
rm -f "$ZIPFILE"
(
  cd "$STAGING"
  find . -type f -print | sed 's#^\./##' | LC_ALL=C sort | zip -X -q "$ZIPFILE" -@
)

unzip -tq "$ZIPFILE" >/dev/null
ZIP_ENTRIES="$(unzip -Z1 "$ZIPFILE")"
# Bare greps would abort via set -e without saying why — report each failure.
grep -Fxq 'manifest.json' <<< "$ZIP_ENTRIES" || { echo "ERROR: manifest.json missing from archive" >&2; exit 1; }
grep -Fxq 'popup.html'    <<< "$ZIP_ENTRIES" || { echo "ERROR: popup.html missing from archive" >&2; exit 1; }
grep -Fxq 'options.html'  <<< "$ZIP_ENTRIES" || { echo "ERROR: options.html missing from archive" >&2; exit 1; }

echo "Built: $ZIPFILE"
echo "SHA256: $("${SHA256_CMD[@]}" "$ZIPFILE" | awk '{print $1}')"
