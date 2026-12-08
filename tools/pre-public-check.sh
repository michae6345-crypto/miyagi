#!/usr/bin/env bash
# Pre-public check: run this, read every line, and only then decide whether michae6345-crypto/miyagi may be public.
# It changes nothing on GitHub: it only reads. Making the repo public (or private again) is a separate, manual step,
# and public is one-way for whatever gets copied while it is public (docs/PUBLIC-WINDOW.md says why).
#
# What it checks, each as PASS / FAIL / CHECK (CHECK: a person has to look):
#   1. A fresh mirror clone: every branch, every tag and every PR ref (refs/pull/*), the full history.
#   2. gitleaks (pinned, checksum checked) over all of it, with .gitleaks.toml and .gitleaksignore.
#   3. tools/pre-public/blobscan.py: every file version once, with this project's key patterns and risky file names.
#   4. GitHub settings that matter once the repo is public: self-hosted runners (must be none), the default
#      GITHUB_TOKEN permission (must be read), workflows on pull_request_target (must be none), Actions secrets
#      (listed by name), Pages, and forks.
#   5. Issue, PR and comment text (public too), with the same key patterns.
#   6. Commit author emails, which become public with the history.
#
# Usage: tools/pre-public-check.sh [--repo owner/name] [--keep]
#   Needs git, gh (signed in, with admin on the repo for the settings reads), python3, curl, and Linux x64 or macOS
#   arm64 for gitleaks. Writes to a temp dir; --keep leaves it. Exit 0 only when nothing FAILs.
set -uo pipefail

REPO="michae6345-crypto/miyagi"
KEEP=0
while [ $# -gt 0 ]; do
  case "$1" in
    --repo) REPO="$2"; shift 2 ;;
    --keep) KEEP=1; shift ;;
    *) echo "unknown argument: $1" >&2; exit 2 ;;
  esac
done

HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$HERE/.." && pwd)"
WORK="$(mktemp -d -t pre-public.XXXXXX)"
[ "$KEEP" = 1 ] || trap 'rm -rf "$WORK"' EXIT
FAILS=0
CHECKS=0
pass() { printf '  PASS  %s\n' "$*"; }
fail() { printf '  FAIL  %s\n' "$*"; FAILS=$((FAILS + 1)); }
check() { printf '  CHECK %s\n' "$*"; CHECKS=$((CHECKS + 1)); }
section() { printf '\n== %s\n' "$*"; }
# gh api's answer, or "?" when the call fails (gh prints the error body on stdout, so the status decides)
ghq() { local o; if o=$(gh api "$1" --jq "$2" 2>/dev/null); then printf '%s' "$o"; else printf '?'; fi; }

section "1. mirror clone of $REPO (all branches, tags, PR refs)"
if ! git clone -q --mirror "https://github.com/$REPO.git" "$WORK/mirror.git" 2>"$WORK/clone.err"; then
  cat "$WORK/clone.err"; echo "clone failed"; exit 3
fi
git -C "$WORK/mirror.git" for-each-ref --format='%(refname)' | sed -E 's#^(refs/[^/]+).*#\1#' | sort | uniq -c
echo "  commits: $(git -C "$WORK/mirror.git" rev-list --all | wc -l | tr -d ' ')"

section "2. gitleaks over every commit of every ref"
GL_VERSION=8.30.1
case "$(uname -s)-$(uname -m)" in
  Linux-x86_64) GL_ASSET=linux_x64; GL_SHA=551f6fc83ea457d62a0d98237cbad105af8d557003051f41f3e7ca7b3f2470eb ;;
  Darwin-arm64) GL_ASSET=darwin_arm64; GL_SHA="" ;;
  *) GL_ASSET=""; GL_SHA="" ;;
esac
GL="$(command -v gitleaks || true)"
if [ -z "$GL" ] && [ -n "$GL_ASSET" ]; then
  curl -sSfL -o "$WORK/gl.tgz" \
    "https://github.com/gitleaks/gitleaks/releases/download/v${GL_VERSION}/gitleaks_${GL_VERSION}_${GL_ASSET}.tar.gz"
  if [ -n "$GL_SHA" ]; then
    (cd "$WORK" && echo "$GL_SHA  gl.tgz" | (sha256sum -c - 2>/dev/null || shasum -a 256 -c -)) >/dev/null || { echo "gitleaks checksum mismatch"; exit 3; }
  else
    curl -sSfL "https://github.com/gitleaks/gitleaks/releases/download/v${GL_VERSION}/gitleaks_${GL_VERSION}_checksums.txt" \
      | grep "_${GL_ASSET}.tar.gz" | awk '{print $1"  gl.tgz"}' > "$WORK/gl.sum"
    (cd "$WORK" && shasum -a 256 -c gl.sum) >/dev/null || { echo "gitleaks checksum mismatch"; exit 3; }
  fi
  tar -xzf "$WORK/gl.tgz" -C "$WORK" gitleaks && GL="$WORK/gitleaks"
fi
if [ -z "$GL" ]; then
  fail "no gitleaks for $(uname -sm): install it (brew install gitleaks) and run again"
else
  "$GL" git "$WORK/mirror.git" --log-opts="--all" --config "$ROOT/.gitleaks.toml" \
    --gitleaks-ignore-path "$ROOT/.gitleaksignore" --redact --no-banner \
    --report-format json --report-path "$WORK/gitleaks.json" >"$WORK/gitleaks.log" 2>&1
  n=$(python3 -c "import json,sys; print(len(json.load(open(sys.argv[1]))))" "$WORK/gitleaks.json" 2>/dev/null || echo error)
  if [ "$n" = 0 ]; then pass "gitleaks: no findings"
  else
    fail "gitleaks: $n finding(s). Read each; a real key is rotated first, a false one goes in .gitleaksignore"
    python3 -c "
import json,sys
for f in json.load(open(sys.argv[1])): print('        ', f['RuleID'], f['File'], f['Commit'][:8], f['Fingerprint'])" "$WORK/gitleaks.json"
  fi
fi

section "3. every file version: key patterns and risky file names"
if python3 -I "$HERE/pre-public/blobscan.py" "$WORK/mirror.git" "$HERE/pre-public/allow.txt" > "$WORK/blobscan.txt"; then
  pass "blobscan: clean ($(head -1 "$WORK/blobscan.txt"))"
else
  fail "blobscan: findings below"; grep -E 'FAIL|to check' "$WORK/blobscan.txt" | sed 's/^/      /'
fi

section "4. GitHub settings that matter in public"
runners=$(ghq "repos/$REPO/actions/runners" '.total_count')
case "$runners" in
  0) pass "no self-hosted runners (a public repo's PRs could run code on them)" ;;
  "?") check "could not read self-hosted runners (needs admin): Settings > Actions > Runners must be empty" ;;
  *) fail "$runners self-hosted runner(s) attached: remove them before going public" ;;
esac
perm=$(ghq "repos/$REPO/actions/permissions/workflow" '.default_workflow_permissions')
case "$perm" in
  read) pass "default GITHUB_TOKEN permission: read" ;;
  "?") check "could not read the default GITHUB_TOKEN permission: Settings > Actions > General > Workflow permissions = read" ;;
  *) fail "default GITHUB_TOKEN permission is '$perm': set it to read" ;;
esac
prt=$(git -C "$WORK/mirror.git" grep -l -E '^\s*pull_request_target\s*:' refs/heads/main -- .github/workflows 2>/dev/null || true)
if [ -z "$prt" ]; then pass "no workflow on main runs on pull_request_target"
else fail "pull_request_target on main (runs fork PRs with secrets): $prt"; fi
secrets=$(ghq "repos/$REPO/actions/secrets" '[.secrets[].name]|join(", ")')
if [ -z "$secrets" ]; then pass "no Actions secrets"
elif [ "$secrets" = "?" ]; then check "could not read Actions secrets (needs admin): Settings > Secrets and variables > Actions"
else check "Actions secrets: ${secrets}. Fork PRs never get them, but check no workflow prints one"; fi
pages=$(ghq "repos/$REPO" '.has_pages')
[ "$pages" = false ] && pass "no Pages site" || check "Pages: $pages (a Pages site is unpublished when the repo goes private again)"
forks=$(ghq "repos/$REPO" '.forks_count')
check "forks right now: $forks. Any fork made while public stays public after you flip back"

section "5. issue, PR and comment text"
{
  for kind in issues pulls; do
    p=1
    while :; do
      out=$(gh api "repos/$REPO/$kind?state=all&per_page=100&page=$p" --jq '.[] | (.title // "") + "\n" + (.body // "")' 2>/dev/null) || break
      [ -z "$out" ] && break; printf '%s\n' "$out"; p=$((p + 1))
    done
  done
  for kind in issues/comments pulls/comments; do
    p=1
    while :; do
      out=$(gh api "repos/$REPO/$kind?per_page=100&page=$p" --jq '.[].body // ""' 2>/dev/null) || break
      [ -z "$out" ] && break; printf '%s\n' "$out"; p=$((p + 1))
    done
  done
} > "$WORK/text.txt"
hits=$(python3 -I - "$WORK/text.txt" "$HERE/pre-public/blobscan.py" <<'PY'
import importlib.util, re, sys
spec = importlib.util.spec_from_file_location("b", sys.argv[2]); b = importlib.util.module_from_spec(spec); spec.loader.exec_module(b)
data = open(sys.argv[1], "rb").read()
for rule, rx in b.PATTERNS.items():
    for m in re.finditer(rx, data):
        v = m.group(0).decode("latin1"); print(f"{rule}: {v[:12]}…{v[-4:]}")
PY
)
if [ -z "$hits" ]; then pass "no key patterns in $(wc -l < "$WORK/text.txt" | tr -d ' ') lines of issue/PR text"
else check "key patterns in issue/PR text (test values in PR descriptions are common; read each):"; echo "$hits" | sort -u | sed 's/^/        /'; fi

section "6. commit author emails (public with the history)"
git -C "$WORK/mirror.git" log --all --format='%ae' | sort | uniq -c | sort -rn | sed 's/^/        /'
check "every email above becomes public: ask the people behind them (Adrian, other contributors) first"

section "result"
echo "  $FAILS FAIL, $CHECKS CHECK"
[ "$KEEP" = 1 ] && echo "  work dir kept: $WORK"
if [ "$FAILS" -gt 0 ]; then echo "  NOT ready to go public."; exit 1; fi
echo "  No FAIL. Read every CHECK, then follow docs/PUBLIC-WINDOW.md."
