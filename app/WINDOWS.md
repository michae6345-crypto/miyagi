# Miyagi on Windows

Same app as on the Mac: one codebase, every OS difference in `src/main/platform.ts` (keys, pill position, window flags). The Windows installer is built from `main`, like the Mac one.

## Build the installer

From `main`, on a Windows runner: `.github/workflows/win-build.yml` (nightly, or Actions > win-build > Run workflow).
It bundles this commit's engine with the Windows Python (`bundle-engine.mjs --windows`, precompiled and import-checked
there), stamps the version from `scripts/build-version.sh`, builds the one-click installer, checks that the engine is
inside and answers `/health`, and uploads the `win-installer` artifact (`Miyagi-Windows-Setup.exe` + `BUILD.txt`).

By hand on a Windows PC:

```bash
npm ci
node scripts/bundle-engine.mjs --windows
npx electron-vite build && npx electron-builder --win nsis --x64 --publish never
# -> dist/Miyagi-Windows-Setup.exe (one-click, per-user, no admin prompt)
```

## Ship it

`tools/ship-win.sh` takes the latest green win-build run on `main`, checks it (built from main, sha256 matches), saves
it to `~/miyagi/app-backups.noindex/exe/`, and with `--yes` tags `ship/<version>-win` and uploads it to the `windows`
release. `tools/ship-win.sh --saved <version> --yes` puts a saved build back.

## Where it's published

- Release `windows` in the public repo `adrian-erlikhman/miyagi`, asset `Miyagi-Windows-Setup.exe`.
- miyagi.study links straight to it: `https://github.com/adrian-erlikhman/miyagi/releases/download/windows/Miyagi-Windows-Setup.exe`.
- Before Dec 2026 it came from the `adrian/windows` sync branch, not `main`. Builds now come from `main` only.

## Differences from the Mac, on purpose

| | Mac | Windows |
|---|---|---|
| Launcher | ⌥Space | Ctrl+Shift+Space (Alt+Space is the system menu) |
| Actions | ⌥E ⌥D ⌥S ⌥H ⌥V ⌥← | Alt+E Alt+D Alt+S Alt+H Alt+V Alt+← |
| Quit | ⌥Q | Alt+Q |
| Pill | under the notch (top 40) | top center (top 8) |
| Window | `panel`, every Space | always on top (`screen-saver` level) |
| Second launch | macOS focuses the running app | the installed app keeps one instance (`src/main/features/windows.ts`) |

## Known limits

- Unsigned: SmartScreen asks once (More info > Run anyway). PCs with Smart App Control on can block it outright; only code signing fixes that.
- Checked on Adrian's laptop (Sat Nov 14, packaged build, `DEMO=1`): the pill shows Ctrl⇧Space, Ctrl+Shift+Space opens the launcher, Esc closes it, a second launch exits. Smart App Control let the first two builds run and blocked the third (Code Integrity event 3118), so the sync agent's smoke test skips a blocked build instead of failing it.
- The installer carries the engine, and the app starts it as on the Mac. The engine's screen reader is macOS-only for now (`server/screen`), so on Windows `/health` says `"screen": "off"` and the screen checks don't run.
- Push to talk is a Swift helper (`native/listen`), Mac only.
