#!/usr/bin/env python3
"""Second secret scan for tools/pre-public-check.sh: every blob reachable from any ref of a mirror clone.

gitleaks scans commit diffs with its default rules. This reads every file version once (all branches, tags and
refs/pull/*), with patterns for the keys this project actually uses (Anthropic, Gemini, Supabase, Render, Apple
notarization, Postgres/Tiger URLs, GitHub tokens), and lists files whose names alone are a risk (.env, .p8, .p12...).

A hit in a test or fixture path is listed as "test value" and does not fail. Any other hit fails, unless its value
starts with a prefix in tools/pre-public/allow.txt (one per line, checked by hand, with a comment saying why).

Usage: python3 -I tools/pre-public/blobscan.py <mirror.git> [allow.txt]     exit 0 clean, 1 findings to check
"""
import collections
import re
import subprocess
import sys

PATTERNS = {
    "anthropic": rb"sk-ant-[A-Za-z0-9_\-]{20,}",
    "openai": rb"sk-(?:proj-)?(?=[A-Za-z0-9_\-]*[0-9])[A-Za-z0-9_\-]{32,}",
    "google": rb"AIza[0-9A-Za-z_\-]{35}",
    "github": rb"(?:ghp|gho|ghs|ghu|ghr)_[A-Za-z0-9]{36}|github_pat_[A-Za-z0-9_]{60,}",
    "aws": rb"(?:AKIA|ASIA)[0-9A-Z]{16}",
    "slack": rb"xox[baprs]-[A-Za-z0-9\-]{10,}",
    "stripe": rb"(?:sk|rk)_live_[A-Za-z0-9]{20,}",
    "supabase-secret": rb"sb_secret_[A-Za-z0-9_\-]{20,}",
    "jwt": rb"eyJ[A-Za-z0-9_\-]{15,}\.eyJ[A-Za-z0-9_\-]{20,}\.[A-Za-z0-9_\-]{20,}",
    "render": rb"rnd_[A-Za-z0-9]{20,}",
    "db-url": rb"postgres(?:ql)?://[^:\s/]+:[^@\s]{6,}@[^\s'\"]+",
    "private-key": rb"-----BEGIN (?:RSA |EC |OPENSSH |ENCRYPTED |DSA )?PRIVATE KEY-----",
    "apple-app-password": rb"(?i)(?:apple|notar|altool|app.?specific)[^\n]{0,60}\b[a-z]{4}-[a-z]{4}-[a-z]{4}-[a-z]{4}\b",
    "resend": rb"re_[A-Za-z0-9]{8}_[A-Za-z0-9]{16,}",
    "linear": rb"lin_api_[A-Za-z0-9]{30,}",
    "notion": rb"(?:ntn|secret)_[A-Za-z0-9]{40,}",
    "env-assignment": rb"(?:GEMINI|GOOGLE|ANTHROPIC|OPENAI|ADMIN|SERVICE_ROLE|SUPABASE_SECRET|SUPABASE_JWT|RENDER|APPLE|NOTARY)"
                      rb"[A-Z_]*(?:KEY|TOKEN|SECRET|PASSWORD)\s*[=:]\s*[\"']?(?=[A-Za-z0-9_\-.]*[0-9])[A-Za-z0-9_\-.]{16,}",
}
RISKY_NAME = re.compile(
    r"(^|/)(\.env(\.(?!example$|sample$)[^/]*)?|[^/]*\.(p8|p12|pfx|pem|key|keystore|jks|mobileprovision|sqlite3?|db)"
    r"|id_(rsa|ed25519|ecdsa)[^/]*|credentials[^/]*\.json|[^/]*secrets?[^/]*\.(json|ya?ml|toml)|\.npmrc|\.pypirc|\.netrc)$",
    re.I,
)
TEST_PATH = re.compile(r"(^|/)(tests?|fixtures|__tests__|e2e)/|[._-]test\.|test_[^/]*\.py$|\.check\.ts$|/evals/", re.I)


def main() -> int:
    repo = sys.argv[1]
    allow = []
    if len(sys.argv) > 2:
        allow = [l.split("#")[0].strip() for l in open(sys.argv[2]) if l.split("#")[0].strip()]
    listing = subprocess.run(["git", "-C", repo, "rev-list", "--all", "--objects"], capture_output=True, check=True)
    paths: dict[str, str] = {}
    for line in listing.stdout.decode(errors="replace").splitlines():
        sha, _, path = line.partition(" ")
        if path:
            paths.setdefault(sha, path)
    all_paths = sorted(set(paths.values()))
    risky = [p for p in all_paths if RISKY_NAME.search(p)]
    compiled = {k: re.compile(v) for k, v in PATTERNS.items()}
    hits: dict[tuple[str, str], set[str]] = collections.defaultdict(set)
    cat = subprocess.Popen(["git", "-C", repo, "cat-file", "--batch"], stdin=subprocess.PIPE, stdout=subprocess.PIPE)
    for sha, path in paths.items():
        cat.stdin.write(sha.encode() + b"\n")
        cat.stdin.flush()
        header = cat.stdout.readline().split()
        if len(header) < 3:
            continue
        size = int(header[2])
        data = cat.stdout.read(size)
        cat.stdout.read(1)
        if header[1] != b"blob" or size > 5_000_000:
            continue
        for rule, rx in compiled.items():
            for m in rx.finditer(data):
                hits[(rule, m.group(0).decode("latin1"))].add(path)
    cat.stdin.close()

    print(f"blobs scanned: {len(paths)}, distinct paths: {len(all_paths)}")
    print(f"\n== risky file names ({len(risky)})")
    for p in risky:
        print("  FAIL", p)
    failing = len(risky)
    print(f"\n== pattern hits ({len(hits)})")
    for (rule, value), ps in sorted(hits.items()):
        shown = value[:12] + "…" + value[-4:] if len(value) > 20 else value
        allowed = any(value.startswith(a) for a in allow)
        only_tests = all(TEST_PATH.search(p) for p in ps)
        verdict = "allowed" if allowed else "test value" if only_tests else "FAIL"
        if verdict == "FAIL":
            failing += 1
        print(f"  {verdict:10} {rule:20} {shown:22} {len(ps)} file(s): {', '.join(sorted(ps)[:3])}")
    print(f"\n{failing} finding(s) to check by hand" if failing else "\nclean")
    return 1 if failing else 0


if __name__ == "__main__":
    sys.exit(main())
