# Making the repo public for CI: risks and the checklist

Written Dec 8, 2026, when Actions stopped on a billing block. The idea: make `michae6345-crypto/miyagi` public while CI
runs (standard runners are free in public repos), then private again. This page is what that costs, and the steps if
Michael decides to do it anyway. **Only Michael flips the visibility.** No script here does.

## What "public for a few minutes" really means

- **Anything public can be copied for good.** Bots watch GitHub's public event feed and clone new public repos within
  minutes; leaked keys get used in under a minute in published tests. Going private again hides the repo, not the
  copies.
- **Forks stay public.** A fork made while public is detached into its own network and stays public after the repo
  goes private. We can't delete someone else's fork.
- **The whole history goes, not just `main`.** All ~690 branches, ~400 PR refs (`refs/pull/*`, including closed PRs),
  every past commit, tags, issue and PR text and comments, and the Actions run history and logs.
- **Commit author emails go with it** (Adrian's, another contributor's, and a laptop hostname). Ask them first.
- **Unreleased code becomes readable.** Most of the app and engine ship inside the DMG anyway, but `cloud/` on the
  `claude/eng-proxy*` branches is the server that spends our Anthropic credit. Its routes, caps and auth checks become
  easy to study, as do the research and launch notes on side branches.
- **Side effects of the flip itself** (GitHub docs): stars and watchers are erased on each change; push rulesets are
  disabled when the repo goes public (check `main: PRs only` is still active after flipping back); a Pages site is
  unpublished when it goes private; private forks are detached.
- **Never with a self-hosted runner.** In a public repo anyone's PR can run code on it. If the Mac ever becomes a
  runner, the repo must stay private.
- **Terms.** I found nothing in GitHub's terms that forbids changing visibility back and forth. Doing it on purpose to
  avoid Actions billing is untested ground, so don't build the release process on it.

The secret scan on Dec 8 (gitleaks plus a pattern scan of every file version on every branch and PR ref, and all
issue/PR text) found **no real key**: every hit was a made-up test value. So the risk today is the code, the history
and the emails becoming public, not a leaked key.

## Cheaper than toggling

Measured Nov 26 to Dec 8: about 5,100 Linux and 1,170 Mac minutes, roughly $100 at GitHub's rates ($0.006 a Linux
minute, $0.062 a Mac minute), so about $250 a month. That is what hit the limit. After the Dec 8 workflow trim
(.github/CI.md) the estimate is 2,500 to 3,000 billed Linux-equivalent minutes a month, about $15 to $18. GitHub Free
includes $12 of compute a month and Pro (about $4 a month) includes $18. With a payment method on file and a budget
of about $25, CI stays private for a few dollars a month. A self-hosted runner on the Mac is free for private repos
today (GitHub postponed its planned $0.002 a minute fee).

## If Michael decides to go public anyway

Before each window:
1. `tools/pre-public-check.sh` on the Mac (it needs admin to read runners, token permission and secrets). It must end
   with 0 FAIL. Read every CHECK.
2. No self-hosted runners. Default workflow permission: read. Fork PR workflows need approval
   (Settings › Actions › General › "Require approval for all external contributors").
3. Adrian and the other contributors are OK with their commit emails being public.
4. Decide on the branches: deleting merged and stale branches first (the cleanup manifest in project files) shrinks
   what goes public. Closed PR refs can't be deleted.
5. Have the PR list ready, so the window is as short as possible.

The window:
1. Settings › General › Change visibility › Public.
2. Re-run only the checks you need (`Re-run failed jobs` on each PR, or `gh workflow run`). Don't push new branches.
3. As soon as they finish: Change visibility › Private.
4. After: Settings › Rules: `main: PRs only` still active. `gh api repos/michae6345-crypto/miyagi --jq .forks_count`:
   if it isn't 0, someone kept a copy.
