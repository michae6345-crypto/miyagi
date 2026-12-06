# miyagi for iPad

The first build of shape A in `docs/IPAD.md`: **miyagi owns the workspace.** The learner gets an editor beside the lesson panel, Python runs on the iPad, and the real `server/checks` grade every step on the iPad itself.

It's the same app as on the Mac. The renderer (`app/src/renderer`) is built unchanged, and the iPad shell plugs in where Electron does (`window.tut`). A UI change made once shows up on Mac, Windows and iPad.

```
ipad/
  src/host.ts            the bridge (Electron's preload + main, for one web view)
  src/engine.ts          speaks shared/contracts/events.ts: lesson, steps, Check my work, Hint, Explain
  src/python.ts          runs Python in a worker; a program that never ends is stopped after 10 s
  src/python.worker.ts   Pyodide + the real server/checks (copied in at build time, unchanged)
  src/lessons/           bundled lessons (one for now: a tip calculator, 4 steps)
  scripts/build.mjs      builds ipad/www (renderer + shell + Python)
  scripts/smoke.mjs      plays a lesson step in Chromium at iPad size
  ios/                   the Xcode project (Capacitor 8, iPad only, iPadOS 17+)
app/src/renderer/src/features/workspace/   the editor, Run and output; draws nothing on Mac or Windows
.github/workflows/ipad.yml                 web build + smoke on every PR; TestFlight upload on demand
```

## Work on it from Windows (or any computer)

No Mac and no Xcode are needed for this part:

```bash
cd app  && npm ci          # set ELECTRON_SKIP_BINARY_DOWNLOAD=1 to skip Electron's download
cd ../ipad && npm ci
npm run build              # -> ipad/www
npm run smoke              # Not yet -> pass -> next step, at 1180x820, in Chromium (needs Playwright)
```

To click through it yourself, serve `ipad/www` with any static server (`npx serve www`) and open it in Chrome at iPad size: DevTools, device toolbar, iPad Air. It needs a real web server, not a `file://` page, because the Python worker won't start there.

The UI itself is the normal app: `npm run dev:web` in `app/` and add `?ipad` to the URL to see the editor layer in the browser stage. The stage's mock engine doesn't run Python, though, so use the steps above for that.

## Ship a TestFlight build (no Mac needed)

GitHub builds the app on one of its Mac machines and uploads it to Apple. This needs some one-time setup in Michael's Apple Developer account. All of it is done in a browser, so Windows is fine.

1. **Register the app.**
   - In App Store Connect, go to Apps, then **+**, then **New App**.
   - Platform: iOS. Name: miyagi. Bundle ID: `study.miyagi.ipad`.
   - If that ID isn't in the list, create it first under Certificates, Identifiers & Profiles, then Identifiers.
   - The ID is set in `capacitor.config.json` and in `ios/App/App.xcodeproj`. If you pick a different one, change both.
2. **Make an API key.**
   - Go to Users and Access, then Integrations, then App Store Connect API, then **Generate API Key**.
   - Give it the **Admin** role: the first build creates the signing certificate, and that needs Admin.
   - Download the `.p8` file. Apple only lets you download it once.
3. **Add four repository secrets** (GitHub, Settings, Secrets and variables, Actions):

   | Secret | What goes in it |
   |---|---|
   | `ASC_KEY_ID` | the key's ID, from the API keys list |
   | `ASC_ISSUER_ID` | the Issuer ID, shown above that list |
   | `ASC_KEY_P8` | the whole text of the `.p8` file, including the BEGIN/END lines |
   | `APPLE_TEAM_ID` | the 10-character Team ID (developer.apple.com, Account, Membership) |

4. **Run it.** Go to GitHub Actions, then **ipad**, then **Run workflow**. About 15 to 25 minutes later the build is in App Store Connect. Apple then processes it, which usually takes 5 to 30 minutes.

The build number is the workflow's run number, so every upload is a new build. To change the version people see (1.0), edit `MARKETING_VERSION` in the Xcode project.

## How people get it onto an iPad

All three ways go through Apple. There's no "download from our website" on iPad.

| Who | How they install it | Review? | Limits |
|---|---|---|---|
| **Us** (anyone on the App Store Connect team) | Add them under TestFlight, Internal Testing. They get an email, install the free **TestFlight** app and tap Install. | None. A build can be installed as soon as Apple finishes processing it | Up to 100 people. Each build expires after 90 days |
| **Students in a pilot or beta** | Under TestFlight, External Testing, make a group and turn on the **public link**. Anyone with the link installs TestFlight, taps the link, then Install. Share it in a class, a Discord, or a QR code on a slide | The first build of a version goes through a short Beta App Review (often about a day) | Up to 10,000 testers. Builds expire after 90 days. Fill in a test description and a contact email |
| **Everyone** | The App Store: search "miyagi" and tap Get | Full App Review: screenshots, privacy details, an age rating, and a demo note for the reviewer | — |
| **Schools** | The school's IT adds it through Apple School Manager and pushes it to student iPads | Same as the App Store | Comes after the App Store listing |

For high school students, the realistic order is internal TestFlight (us), then a public TestFlight link for a pilot class, then the App Store.

For the App Store listing, say plainly that miyagi teaches coding and runs the learner's own code, which they can see and edit. That's what App Review guideline 2.5.2 allows for education apps (see `docs/IPAD.md`).

## What works today

- **One full lesson.** Build a tip calculator in Python, in 4 steps.
- **The lesson panel is the Mac's own.** Check my work, the "Not yet" ring, Hint (two levels), Explain and Show me all work, and the green pass.
- **Real checks.** Python runs on the iPad, and `server/checks` grades the file, the output and the exit code. These are the same checks the Mac engine runs.
- **A runaway program can't freeze the app.** A program that never ends is stopped after 10 seconds.
- **Progress survives closing the app.** The learner's code and step are saved on the iPad.
- **Hardware keyboard.** ⌃⌥E, ⌃⌥H and ⌃⌥S work while miyagi is open, and ⌘↵ runs the code.

## Not done yet

In rough order:

1. **Try it on a real iPad.** Everything so far ran in Chromium at iPad size. The first TestFlight build is the first time it runs in Safari's engine on a device. Pyodide in an App Store app is shown to work, but not by us yet.
2. **Touch pass.** Some panels expect a mouse, for example hover to preview a step.
3. **Model-written help.** Hint and Explain currently use text written into the lesson. Real model help needs the iPad to talk to miyagi-cloud with an install token, like the Mac app.
4. **More lessons.** Bundle a few more by hand now. Later, build them in the cloud: that's the build service in `docs/IPAD.md`.
5. **numpy and pandas.** Pyodide can load them, but the build has to bundle their packages, which makes the download bigger.
6. **Accounts and synced progress,** shared with the Mac app. Then the home screen, library and skills pages on iPad.
7. **A better editor.** Syntax colors and line numbers would mean adding CodeMirror to `app/package.json`, which the integrator owns.
