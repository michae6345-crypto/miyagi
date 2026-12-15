#!/usr/bin/env python3
"""PreToolUse hook: stop agents from pushing to the branches that ship.

`main` builds every Mac download, and every push to `claude/eng-proxy` deploys the
production cloud on Render (see CLAUDE.md). Agents push feature branches and open
PRs; Michael merges and deploys.

Claude Code passes the tool call as JSON on stdin. Exit 2 blocks the call and shows
stderr to the agent; exit 0 lets it run. This is a guardrail against mistakes, not
a security boundary: a person can still push from a terminal, and only branch
protection on GitHub enforces the rule for everyone.
"""
import json
import os
import re
import shlex
import subprocess
import sys

PROTECTED = {"main", "claude/eng-proxy"}
SEPARATORS = {"&&", "||", ";", "|", "&", "\n", "(", ")"}
# git push options that take a separate value
PUSH_OPTS_WITH_VALUE = {"--repo", "-o", "--push-option", "--receive-pack", "--exec"}
# git global options that take a separate value
GIT_OPTS_WITH_VALUE = {"-C", "-c", "--git-dir", "--work-tree", "--namespace"}


def branch_name(ref):
    ref = ref.lstrip("+")
    for prefix in ("refs/heads/", "heads/"):
        if ref.startswith(prefix):
            return ref[len(prefix):]
    return ref


def current_branch(cwd):
    try:
        out = subprocess.run(
            ["git", "symbolic-ref", "--quiet", "--short", "HEAD"],
            cwd=cwd or None, capture_output=True, text=True, timeout=5,
        )
        return out.stdout.strip() if out.returncode == 0 else None
    except Exception:
        return None


def segments(command):
    lexer = shlex.shlex(command.replace("\n", " ; "), posix=True, punctuation_chars=True)
    lexer.whitespace_split = True
    seg = []
    for tok in lexer:
        if tok in SEPARATORS or set(tok) <= set("&|;()"):
            if seg:
                yield seg
            seg = []
        else:
            seg.append(tok)
    if seg:
        yield seg


def push_targets(tokens, cwd):
    """Return the protected branches a `git ... push ...` token list would update."""
    while tokens and re.match(r"^[A-Za-z_][A-Za-z0-9_]*=", tokens[0]):
        tokens = tokens[1:]  # leading VAR=value assignments
    if not tokens or os.path.basename(tokens[0]) != "git":
        return set()
    i, git_dir = 1, cwd
    while i < len(tokens) and tokens[i].startswith("-"):
        if tokens[i] == "-C" and i + 1 < len(tokens):
            git_dir = os.path.join(cwd or ".", tokens[i + 1])
        i += 2 if tokens[i] in GIT_OPTS_WITH_VALUE else 1
    if i >= len(tokens) or tokens[i] != "push":
        return set()
    args, positional, everything = tokens[i + 1:], [], False
    j = 0
    while j < len(args):
        a = args[j]
        if a in ("--all", "--mirror", "--branches"):
            everything = True
        elif a in PUSH_OPTS_WITH_VALUE:
            j += 1
        elif not a.startswith("-"):
            positional.append(a)
        j += 1
    if everything:
        return {"(all branches)"}
    refspecs = positional[1:]
    if not refspecs:  # `git push` / `git push origin`: pushes the current branch
        refspecs = ["HEAD"]
    hit = set()
    for spec in refspecs:
        src, _, dst = spec.partition(":")
        target = dst if dst else src
        if branch_name(target) == "HEAD":
            target = current_branch(git_dir) or ""
        if branch_name(target) in PROTECTED:
            hit.add(branch_name(target))
    return hit


def protected_pushes(command, cwd):
    try:
        hits = set()
        for seg in segments(command):
            if seg[0] == "cd" and len(seg) > 1:  # follow `cd <dir> && git push`
                cwd = os.path.join(cwd or os.getcwd(), os.path.expanduser(seg[1]))
                continue
            hits |= push_targets(seg, cwd)
        return hits
    except ValueError:
        # Unparseable shell (unbalanced quotes etc.): fall back to a plain pattern.
        pattern = r"\bgit\b.*\bpush\b.*(?<![\w/-])(main|claude/eng-proxy)(?![\w/-])"
        m = re.search(pattern, command)
        return {m.group(1)} if m else set()


def main():
    try:
        data = json.load(sys.stdin)
    except Exception:
        return 0
    if data.get("tool_name") != "Bash":
        return 0
    command = (data.get("tool_input") or {}).get("command") or ""
    hits = protected_pushes(command, data.get("cwd"))
    if hits:
        print(
            f"Blocked: this would push to {', '.join(sorted(hits))}. "
            "`main` ships to users and `claude/eng-proxy` deploys production. "
            "Push your own branch and open a PR into main (cloud work goes to "
            "claude/eng-proxy-next). Michael merges and deploys. See CLAUDE.md.",
            file=sys.stderr,
        )
        return 2
    return 0


if __name__ == "__main__":
    sys.exit(main())
