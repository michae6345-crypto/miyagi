#!/usr/bin/env bash
# The "mac" release's notes, as ship-mac.sh --publish writes them (gh release edit mac --notes-file).
# Prints to stdout; changes nothing. The update card reads the same release (features/updates/manifest.ts readRelease):
# the version from the title ("miyagi <version>") or the Version line, and as "What's new" the body's first plain lines
# (headings dropped, at most MAX_NOTES = 6). So "What's new" comes first and has exactly six lines: a seventh plain line
# before the next heading would never show, and fewer would let the next section's first line into the card.
# No "Miyagi" with a capital M (the brand is lowercase), no em dashes (test/shipRelease.test.ts).
#
#   bash scripts/release-notes.sh <version> <build sha>
set -euo pipefail
VERSION="${1:?version, e.g. 0.1.1}"
BUILD="${2:?build sha, e.g. 1d453ca0}"
case "$VERSION" in *[!0-9A-Za-z.-]*) echo "[notes] bad version: $VERSION" >&2; exit 1 ;; esac
case "$BUILD" in *[!0-9a-f]*) echo "[notes] bad build sha: $BUILD" >&2; exit 1 ;; esac

cat <<EOF
## What's new
- Notarized by Apple, so it opens like any other Mac app.
- Updates download on their own. Restart when you're ready.
- Click a lesson and one card tells you everything about it.
- Setup turns each permission green as soon as you allow it.
- Check my work reads the code you have, and Continue picks up where you left off.
- A Keychain password prompt no longer stops miyagi from opening.

## Install
miyagi is a tutor that walks you through a lesson inside the app you're learning.

You need a Mac with Apple Silicon and macOS 12 or later, and VS Code. miyagi is for people 13 and older.

1. Download the .dmg below.
2. Open it and drag miyagi to Applications.
3. Open miyagi from Applications, not from the disk image.

miyagi has no Dock icon. It lives in the menu bar. Press ⌥Space to open it.

## First run
1. Sign in with Google, or continue without an account.
2. Enter your birthday and agree to the terms.
3. Allow Screen Recording and Accessibility in System Settings. Each row turns green on its own.
4. Add the VS Code extension. It takes one click.
5. Start "A neural net from scratch". It takes about 15 minutes.

## Known issues
- Intel Macs aren't supported yet.
- Coming from an older test build? macOS may ask once for your password for "miyagi Safe Storage". Enter it and click Always Allow.
- If Screen Recording looks on but miyagi keeps asking, select miyagi in that list, press the minus button, then open miyagi again.

## Updates
miyagi checks for a new version when it starts and every 6 hours. It downloads the update in the background and installs it when you quit, never during a lesson. To finish sooner, click Restart on the card. You can turn this off in Settings, About, Updates.

## Help
Email support@miyagi.study. Privacy: [miyagi.study/privacy](https://miyagi.study/privacy)

Version: $VERSION
Build $BUILD
EOF
