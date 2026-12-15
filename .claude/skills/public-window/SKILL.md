---
name: public-window
description: Check every branch, PR and the full history of the miyagi repo for API keys and other secrets, then make it public so GitHub Actions runs for free, and follow CI. Use when Michael says to make the repo public, asks for a secret or API key check, or wants CI to run while Actions billing is blocked.
---

# Public window

Public is one-way for whatever gets copied. Read `docs/PUBLIC-WINDOW.md` first. Run from the repo root, on the Mac:
the settings checks need an admin `gh` login.

1. **Ask.** Michael must have asked, in this conversation, to make the repo public. A secret check alone is not that.
2. **Check.** `tools/public-window.sh check` (about 2 minutes). It plants a made-up key to prove the scanners work,
   then scans every branch, tag, PR ref and issue text, and reads the GitHub settings.
   - Any FAIL: stop. Don't flip. Tell Michael the file and the kind of key, never its value. A real key gets rotated
     first; deleting it from a branch doesn't help, because the history and PR refs keep it.
   - Never add to `.gitleaksignore` or `allow.txt` just to pass. Read the hit first and write down why it is fake.
   - CHECK lines (forks, author emails) go in your report to Michael.
3. **Gate.** Right before the flip: `tools/public-window.sh gate`. It says NO when the scan is over an hour old or a
   branch moved since, because a newer push was not scanned. Run check again.
4. **Flip.** Only after OK:
   `gh repo edit michae6345-crypto/miyagi --visibility public --accept-visibility-change-consequences`
   If it is refused, leave it to Michael.
5. **Follow.** `tools/public-window.sh after`. Re-run the checks that billing blocked: `gh run rerun <id>`, or
   `gh workflow run engine-ci --ref main`. Fix what is red on a branch with a PR.
   `engine-ci` green on `main` is what the ship and install scripts wait for. If one of them is running, a green
   run publishes the next build.
6. **Close or keep.** Going private again is Michael's call. It hides the repo, not the copies, and it blocks Actions
   again until billing is fixed. Run `after` once more if it changes.

While the repo is public, every push is public at once. Run `gitleaks git --log-opts="origin/main..HEAD"` before each
push, and never put a self-hosted runner on the repo.
