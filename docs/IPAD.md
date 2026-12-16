# miyagi on iPad: what's possible and what to build first

Planning doc, Dec 5, 2026. Exploratory: no app code changed. The Mac launch comes first; nothing here should pull people off it.

**The short answer.** The Mac model (an overlay over your apps, global keys, a local engine that reads the screen and runs your code) mostly can't exist on iPad. What can exist:

1. **miyagi owns the workspace.** A self-contained iPad app with its own editor and Python. This is the one shape where checks are *exact*, not guessed.
2. **miyagi beside your app.** A window next to Juno, Pyto, Swift Playgrounds or Procreate. As of iPadOS 27 this is feasible: ScreenCaptureKit lets miyagi see the whole screen. It needs a prototype first.
3. **miyagi as the Mac's second screen.** Either Sidecar (almost no code) or a thin client of the Mac engine.

**Recommendation:** build the iPad app as a WKWebView shell (Capacitor) around the *same* renderer, with a third platform profile next to Mac and Windows. Ship shape 1 first, for Python and data lessons. Prototype shape 2 on iPadOS 27 in parallel. Test Sidecar for Mac users this month, because it's nearly free. Details and the phased plan are at the end.

**Status (Dec 6):** the first slice of shape A is built in `ipad/` (see `ipad/README.md`):
- **What runs:** a Capacitor shell around the unchanged renderer, Python on the device, and the real `server/checks` grading a bundled 4-step lesson.
- **Tested so far:** in Chromium at iPad size only. Not yet on a real iPad.
- **To ship:** a manual GitHub workflow uploads it to TestFlight.

Every platform fact below has a link. Anything we could not confirm is marked **unverified**.

---

## 1. Hard constraints on iPadOS vs the Mac model

| The Mac model relies on | On iPad | Source |
|---|---|---|
| A transparent, always-on-top, click-through overlay over every app (pill, cards, spotlight, buddy stroke) | **Not possible.** No public API lets an app draw over other apps. The only floating surface is Picture in Picture, which is built for video and video calls. Non-video PiP has been rejected before: Pop Out Timer was approved for 2+ years, then rejected, and only came back after an appeal. Treat PiP for text as high risk. | [DTS on screen-reading apps](https://developer.apple.com/forums/thread/818940), [AVPictureInPictureVideoCallViewController](https://developer.apple.com/documentation/avkit/avpictureinpicturevideocallviewcontroller), [WWDC21 AVKit](https://developer.apple.com/videos/play/wwdc2021/10290/), [Pop Out Timer](https://mjtsai.com/blog/2020/09/30/pop-out-timer-rejected-from-the-app-store/) |
| The notch island, where every surface is born | No notch, and nothing of ours shows outside our own window. The island can only live inside miyagi's own window. | (follows from the row above) |
| Global hotkeys (⌥Space, ⌃⌥E/D/S/H, push to talk on ⌃⌥) | **Not possible.** `UIKeyCommand` goes through the responder chain of the app that has focus, and only with a hardware keyboard attached. We found no system-wide key binding for third-party apps (**unverified as an absolute**). | [UIKeyCommand](https://developer.apple.com/documentation/uikit/uikeycommand) |
| Reading other apps: ScreenCaptureKit + Vision OCR + Accessibility | **Changed in iPadOS 27.** ScreenCaptureKit now runs on iOS/iPadOS 27. Apple says it "replaces ReplayKit for screen streaming and mirroring. A broadcast extension is no longer necessary." The person picks full display (or in-app content) in the system picker, `SCContentSharingPicker`. Frames arrive **in our own app**, not in a 50 MB extension. The `screen-capture` background mode keeps a full-display stream alive. A DTS engineer says no entitlement is needed on iOS. **Limits:** no frontmost-app info (`SCRunningApplication` is Mac only); per-window filtering is reported missing on iOS; there is no Accessibility API for other apps. Before 27, the only route was a ReplayKit broadcast extension: started from the system picker, a ~50 MB memory ceiling that developers report but Apple doesn't document, and DTS calls the UX "designed for… broadcasting". | [ScreenCaptureKit](https://developer.apple.com/documentation/screencapturekit), [Capturing screen content on iOS](https://developer.apple.com/documentation/screencapturekit/capturing-screen-content-on-ios), [SCContentSharingPicker](https://developer.apple.com/documentation/screencapturekit/sccontentsharingpicker), [Apple engineer: use the picker in place of the broadcast extension](https://developer.apple.com/forums/thread/831465), [no entitlement](https://developer.apple.com/forums/thread/856067), [SCRunningApplication](https://developer.apple.com/documentation/screencapturekit/scrunningapplication), [ReplayKit 50 MB reports](https://developer.apple.com/forums/thread/651367) |
| The local Python engine (`server/`, ~158k lines) as a background process, running the learner's code (`tut run`, terminal runs), watching files | **Not possible as-is.** "iOS apps are not allowed to spawn child processes." There is no JIT outside the system web view. CPython itself is now an official iOS platform (PEP 730, 3.13+), so Python can be *embedded*, but not as a daemon and not running other programs. | [no child processes](https://developer.apple.com/forums/thread/747499), [no JIT](https://developer.apple.com/forums/thread/759238), [PEP 730](https://peps.python.org/pep-0730/) |
| Running the learner's code | Only inside our own app: Python in WebAssembly (Pyodide) in the web view, or embedded CPython. App Review 2.5.2 has an explicit carve-out for us (quoted below). | [Guidelines](https://developer.apple.com/app-store/review/guidelines/) |
| Staying alive while the learner works elsewhere | Fine while our window is **visible**: a visible scene stays `foregroundActive` "as long as it can still receive user interaction". Fully backgrounded, the socket is not kept alive, except under the `screen-capture` background mode or a finite `BGContinuedProcessingTask`. | [activeAppearance / scene states](https://developer.apple.com/documentation/uikit/uitraitcollection/activeappearance), [BGContinuedProcessingTask](https://developer.apple.com/documentation/backgroundtasks/bgcontinuedprocessingtask) |
| "Docks beside your editor" | **Split View is gone.** iPadOS 26 replaced Split View and Slide Over with freely resizable windows and tiling. Slide Over came back in 26.1, one app at a time and resizable; Split View did not. "Side by side" on iPad now means two windows, or our app in Slide Over. | [iPadOS 26](https://www.apple.com/newsroom/2025/06/ipados-26-introduces-powerful-new-features-that-push-ipad-even-further/), [26.1 Slide Over](https://www.macrumors.com/2025/11/03/apple-releases-ipados-26-1/), [Split View still missing](https://www.techradar.com/tablets/ipad/ipados-26-1-just-brought-back-a-popular-multitasking-feature-but-im-still-waiting-for-this-useful-mode-to-return) |

**App Review, the lines that matter** ([guidelines](https://developer.apple.com/app-store/review/guidelines/)):

- **2.5.2:** "…nor may they download, install, or execute code which introduces or changes features or functionality of the app… *Educational apps designed to teach, develop, or allow students to test executable code may, in limited circumstances, download code provided that such code is not used for other purposes. Such apps must make the source code provided by the app completely viewable and editable by the user.*" This is our door. Lesson code must be visible and editable, which it already is.
- **4.2:** "Your app should include features, content, and UI that elevate it beyond a repackaged website." A WKWebView shell gets scrutiny. Capacitor apps have been rejected under 4.2 even with native plugins ([example](https://developer.apple.com/forums/thread/812889)). Offline Python, checks, screen capture and the Pencil are what make us "app-like".
- **2.5.4:** background modes only "for their intended purposes". Whether review accepts `screen-capture` for a tutor, rather than for screen sharing, is **unverified**. Ask early through App Review contact or a TestFlight external build.
- **4.7 / 4.7.2:** HTML5 and JS mini apps are allowed, but may not "extend or expose native platform APIs… without prior permission". Relevant only if lessons ever ship their own JS.

## 2. How people actually code and learn on an iPad (late 2026)

| Tool | What it is now | Can miyagi check work done in it? |
|---|---|---|
| **Swift Playgrounds** 4.7 | Swift 6, iOS 26 SDK; builds apps and uploads them to App Store Connect. We found no plugin points. [App Store](https://apps.apple.com/app/id908519492), [release notes](https://developer.apple.com/swift-playgrounds/release-notes/) | Screen only (iPadOS 27), or files the learner shares |
| **Juno** 4.4 (Jupyter, on-device Python 3.13) | numpy, pandas, matplotlib, SciPy, scikit-learn, OpenCV bundled; pip for pure-Python only. [App Store](https://apps.apple.com/app/juno/id6739004233) | Screen; `.ipynb` shared to miyagi |
| **Carnets** 1.9 (Jupyter) | numpy, pandas, matplotlib, sympy (a separate build adds scipy/sklearn). [App Store](https://apps.apple.com/us/app/carnets-jupyter/id1450994949) | Same |
| **Pyto** 20 (Python 3.14) | Full version bundles torch, numpy, pandas, matplotlib. Updated this month. [App Store](https://apps.apple.com/us/app/pyto-ide/id1436650069) | Screen; files |
| **a-Shell** 2.4 | Terminal with Python 3.13 + numpy/scipy/sklearn. [App Store](https://apps.apple.com/us/app/a-shell/id1473805438) | Screen |
| **Pythonista 3** | Last updated Apr 2023, Python 3.10: stale. [App Store](https://apps.apple.com/us/app/pythonista-3/id1085978097) | Not a target |
| **vscode.dev in Safari** | Microsoft says it "can run on tablets, like iPads": no terminal, no debugger, web extensions only, single files (no local folders) in Safari. [docs](https://code.visualstudio.com/docs/setup/vscode-web) | A *web* build of our companion extension could post editor text to miyagi-cloud |
| **Codespaces in Safari** | GitHub lists Safari as supported; no explicit iPad statement (**unverified**). [browsers](https://docs.github.com/en/get-started/using-github/supported-browsers) | Same as vscode.dev, plus a real terminal in the cloud |
| **Blender** | The iPad port is **on hold** (Jan 2026); Blender is doing Android tablets first. [MacRumors](https://www.macrumors.com/2026/02/27/blender-ipad-pro-app-development-halted/), [AppleInsider](https://appleinsider.com/articles/26/02/26/blender-shelves-ipad-app-says-its-focusing-on-android-tablets-first) | No Blender lessons on iPad for now |
| **Procreate, Nomad Sculpt, Shapr3D** | No public API, URL scheme or App Intents found (absence of evidence, **unverified**) | Screen only. Drawing is hard to grade from pixels |
| **Final Cut Pro / Logic Pro for iPad** | Subscription via Apple Creator Studio for new customers. [MacRumors](https://www.macrumors.com/2026/01/28/final-cut-pro-and-logic-pro-updated/) | Screen only |
| **Excel for iPad** | Office.js add-ins run there (Office Scripts don't). [docs](https://learn.microsoft.com/en-us/office/dev/add-ins/excel/excel-add-ins-overview) | A miyagi Excel add-in could read the workbook: a real hook |

Takeaways:

- **No package installs.** Every on-device Python app ships a fixed set of compiled packages. Lessons need to declare what they need, and the library should be filtered to what the iPad can run.
- **Nobody ships "a tutor beside your app" on iPad.** We found none (**unverified**). The gap is real, but so is the reason: until iPadOS 27 it wasn't buildable.
- **Pyodide works on iPad.** Python in WebAssembly in WebKit is proven by a shipping App Store app ([Pyodios](https://apps.apple.com/ca/app/pyodios/id6762922366), numpy and matplotlib, iPadOS 26). Its reported ~300 MB WASM heap is **unverified**. **JupyterLite in iPad Safari is untested** (its docs only list Firefox and Chromium): we need to try it ourselves.

## 3. Three product shapes

Mockups of each are in the published page. The brand rules hold: black island, green only on a passed check, pastels only on the five help options, one white primary per surface, no gradients, no emoji.

### A. miyagi owns the workspace ("Workspace")

**What the learner sees.** One miyagi window. On the left, an editor or notebook (CodeMirror, cells for notebook lessons) with a run button and an output pane. On the right, the same lesson panel as on the Mac (step, Copy, *Check my work*, Explain · Hint · Show me · Diagram · Watch). The video player sits above it for video lessons. The island sits at the top of the window and grows the cards, as on the Mac. Apple Pencil gives circle-to-ask over the editor. Hardware-keyboard shortcuts work in-app with the same keycaps (⌃⌥E…), via `UIKeyCommand`.

**What the engine can check.** Everything in `server/checks` except the screen types, and **more exactly than the Mac**. We hold the buffer (`file_exists`, `file_contains`, notebook cells), the run (`command_exit_ok`, `output_contains`), and the metrics stream (`metric_threshold`, `metric_trend`). This is the Mac's "precision mode" all the time, with no OCR guesswork. The evaluator is standard-library Python. Only `safety/regex_worker.py` (a subprocess regex timeout) needs a Web Worker shim to run in Pyodide.

**What's lost.** The learner's *own* tools: no VS Code, no Blender, no real terminal, no pip beyond Pyodide's packages (no torch: PINN-style lessons need a cloud kernel or a smaller lesson). The screen-first identity ("inside the apps you already use") becomes "inside miyagi". Ambient error-catching in other apps is gone.

**Effort (rough).** 8 to 12 engineer-weeks to a TestFlight build, plus the cloud build service (section 4):

- Capacitor shell and iPad platform profile: 1–2 wk
- Editor, notebook and Pyodide runner: 3–4 wk
- Checks in Pyodide: 1 wk
- Layout and touch pass on the shared renderer: 2–3 wk
- App Review prep: 1 wk

### B. miyagi beside your app ("Beside", iPadOS 27+)

**What the learner sees.** Two windows tiled: Juno, Pyto, Swift Playgrounds, a-Shell or Procreate on the left, miyagi's lesson panel on the right. miyagi can also sit in Slide Over. On the first *Check my work*, the system screen-sharing picker asks to share the full display, once per session. The island lives at the top of miyagi's window. Nothing points into the other app: no spotlight, no buddy stroke. "Where?" becomes a cropped screenshot inside miyagi's panel, with the spot circled.

**What the engine can check.**
- **Screen checks.** `screen_contains` and `screen_absent` work on Vision OCR of the full display, done on-device in Swift. iPadOS 27 Foundation Models can also call Vision OCR as a tool ([WWDC26 iPadOS guide](https://developer.apple.com/wwdc26/guides/ipados/)).
- **File checks.** These need the learner to *send* the file (share sheet "Send to miyagi", or a shared Files folder).
- **Visual judgments.** `visual` checks (the small model judging a frame) work, via cloud or Foundation Models with image input.
- **What it can't do.** Without frontmost-app info, miyagi has to infer the app from the OCR text.

**What's lost.** The overlay, global keys and the always-there pill. Any iPad on iPadOS 26 or earlier. Run-output checks for apps that don't show output on screen. Drawing lessons (Procreate) are weakly checkable from pixels.

**Risks.** App Review on the `screen-capture` background mode (**unverified**). Battery and heat of continuous capture plus OCR, so capture only on *Check my work* and step start, not continuously. Reported iOS 27 bugs (60 fps cap, audio) are irrelevant to us.

**Effort.** 2 to 3 weeks for a prototype answering three questions: does capture survive while the other app is focused, what does OCR cost, does review accept it. Then 6 to 8 weeks on top of A's shell. B **reuses A's whole shell**, so it is a mode, not a second app.

### C. miyagi as the Mac's second screen ("Second screen")

**C1. Sidecar, almost no code.** macOS lets you drag a window to an iPad or use it as an extended display ([Sidecar](https://support.apple.com/102597)). The learner codes on the Mac, and the lesson panel and video sit on the iPad. **To test:** our overlay windows each cover a whole display, so moving "just the panel" probably needs a placement option in `platform.ts` (overlay on display A, drawer on display B). That's about 1 week if the test shows it's wanted.

**C2. Thin iPad client of the Mac engine.** The iPad app (A's shell) connects to the Mac's engine over the local network. It shows the panel, video, diagrams and progress, and can be a remote for *Check my work* and Hint from the couch. The engine has every Mac check. The engine socket is `localhost` + token today, so this needs pairing (QR code), LAN binding and a security review. 3 to 5 weeks on top of A's shell.

**What's lost.** It needs a Mac, so it grows Mac users' value, not the market. It's the cheapest way to have an "iPad story" at launch.

### Side by side

| | A. Workspace | B. Beside | C1. Sidecar | C2. Thin client |
|---|---|---|---|---|
| Needs a Mac | no | no | yes | yes |
| Min iPadOS | 26 (Pyodide verified there) | **27** | any Sidecar iPad | 26 |
| Checks | exact: files, runs, metrics | screen OCR + shared files | all Mac checks | all Mac checks |
| Learner's own tools | no | yes | yes (on Mac) | yes (on Mac) |
| Brand moments kept | island in window, cards, Pencil circle | island in window, cards | everything | cards, panel |
| Review risk | 4.2 (shell) | 4.2 + background mode | none | 4.2 + local network |
| Rough effort | 8–12 wk + cloud | +8–11 wk on A | ~1 wk | +3–5 wk on A |

## 4. Code sharing and where the engine runs

### The renderer

Today `app/src/renderer` is about **75k lines in `features/`** plus **6.6k in `core/`**. Bucketed by hand from file sizes:

- **~54k lines (~70%)** are content and state that don't care about the desktop: library, skills, progress, plans, cards, the drawer, diagrams, the player, onboarding, account, errors.
- **~9k** exist only because we sit over other apps: spotlight, annotate, circle, loupe, push to talk, notch home, overview, ambient, the shortcut bar, quit confirm.
- **~12k** are mixed: buddy, settings, pill, voice.

57 files rely on hover (the pill's hover card, for example) and need a touch equivalent. The renderer already runs in a plain browser (`npm run dev:web`), with `bridge.ts` choosing Electron IPC or a web bus. That browser path is the proof that a web-view shell works.

| Option | Shared with Mac/Windows | "A UI change once shows up everywhere" | Native feel | Cost |
|---|---|---|---|---|
| **Capacitor (WKWebView)** around the same renderer; Swift plugins for ScreenCaptureKit + Vision, Keychain, Pencil, share sheet. Capacitor 8.x, UIScene since 8.5 ([8](https://ionic.io/blog/announcing-capacitor-8), [8.5](https://ionic.io/blog/capacitor-8-5-released)) | ~70% of features as-is; zustand stores, `core/lesson.ts`, the contract and the theme 100% | **Yes.** Same `features/` tree; iPad is a third profile, like Windows | Good if we do the touch pass; 4.2 scrutiny | lowest |
| **Plain WKWebView shell** (no Capacitor) | same | yes | same | same as Capacitor, minus the plugin ecosystem; more Swift glue to write |
| **React Native / Expo**, DOM components for unported screens ([Expo DOM](https://docs.expo.dev/guides/dom-components/), [react-strict-dom](https://facebook.github.io/react-strict-dom/), still WIP) | stores and contract ~100%; UI little unless rewritten to strict-dom | **No.** Two UI trees drift; DOM components are a web view anyway | better | high |
| **Native SwiftUI** | contract types only (regenerate from `events.ts`) | **No.** A third UI to keep in step by hand | best | highest; a second team's worth |

**Recommendation: Capacitor.** It's the only option that keeps the Windows rule. Concretely:

- `describePlatform('ipados')` joins `darwin` and `win32` in `main/platform.ts`: keycaps, "this iPad" copy, no notch, island in the window.
- `bridge.ts` gets a third backend (`capacitor`), next to `electron` and the web bus.
- Features declare where they run. Island modes and overlay layers that need the screen simply don't register on iPad. This is a registry flag, so no feature forks.
- New copy goes through the existing `onboarding/device.ts` and `settings/here.ts` helpers, so "this Mac / this computer / this iPad" stays in one place.

### The engine

`cloud/` is only an AI key proxy today. The engine (lesson builder, orchestrator, checks, screen, workspace) is local Python. Two pieces, two homes:

| Piece | iPad home | Why |
|---|---|---|
| **Building lessons** (`server/lesson/*`: transcripts, Claude/Gemini calls, outline, steps, checks) | **miyagi-cloud, new "build" service** | It's model calls and text work, with nothing local about it. It runs server-side as a job with the same code. It helps the Mac too (cache and share built lessons; there is a `cloud_cache.py` already). It costs us compute and needs auth tied to an account. |
| **Checking** (`server/checks`) and **running the learner's code** | **On-device**, in Pyodide inside the same web view | Pure function, stdlib only. Same Python as the Mac, not a port. Works offline and costs nothing per check. Only `regex_worker`'s subprocess timeout needs a Worker shim. |
| Hints, explain, ask, diagrams (orchestrator AI calls) | miyagi-cloud, through the same proxy | Already cloud calls on the Mac |
| Screen OCR (shape B) | On-device Swift (Vision), feeding the same `screen_contains` evaluator | Frames never leave the iPad, matching the Mac's privacy story |
| Orchestration (the session state machine, `server/orchestrator`) | **Decision needed:** hosted per session, or ported to run on-device in Pyodide | Hosted is faster to build but stateful and costly. On-device keeps one engine but needs its network, file and process assumptions cut out. A 1-week spike should tell. |

The app still speaks only `shared/contracts/events.ts`. Whether the other end is a local engine, a hosted one or an in-web-view one is invisible to the UI. That's the existing rule, and it's what makes all of this possible.

## 5. Recommendation and phased plan

**Phase 0, launch week to January (no iPad app):**
- Try **Sidecar** with the Mac build on a real iPad. Does the lesson panel and player on the iPad feel good? If yes, a `platform.ts` option to put the drawer on another display is about 1 week, and gives Mac users an iPad story at almost zero cost.
- Ask App Review (or file a TestFlight external build later) about 2.5.2 plus `screen-capture`.

**Phase 1, about Q1: the shared foundation + "Workspace" for Python and data lessons**
- The renderer gets the `ipados` profile, a `capacitor` bridge backend and the touch/hover pass. Every one of these improves the Mac and Windows build too: no forks.
- miyagi-cloud gets a lesson **build service** (needed for A, and useful for the Mac's cache).
- On-device: editor, notebook and Pyodide; `server/checks` in Pyodide. Library filtered to lessons whose packages Pyodide has.
- **Prerequisite: accounts with synced progress.** Today progress lives "on this Mac" and the Account page is mock data. Cross-device progress is the main reason someone would want both.
- Ship to TestFlight, then the App Store.

**Phase 2, after a 2–3 week prototype says yes: "Beside" on iPadOS 27**
- Swift plugin: ScreenCaptureKit full-display capture plus Vision OCR, used only on *Check my work* and step start.
- Share-sheet "Send to miyagi" for file checks. Lessons for Juno/Carnets, Pyto, Swift Playgrounds.

**Later, if the data asks for it:**
- C2, the thin client of the Mac engine.
- A web build of the VS Code companion for vscode.dev and Codespaces.
- An Excel add-in.
- Blender, if its iPad port resumes.

**What waits or is out:** the overlay, global keys, spotlight into other apps, the buddy stroke over other apps, ambient error-catching, and PiP-as-overlay (review risk).

## 6. Open questions for the founders

1. **Who is the iPad learner?** Students whose only computer is an iPad (A/B grow the market), or Mac users with an iPad (C is enough)? This picks the phase order.
2. **Is "miyagi owns the workspace" on-brand?** The Mac promise is "inside the apps you already use". A says "inside miyagi" on iPad, while B keeps the promise but only on iPadOS 27 and with weaker checks.
3. **Hosted lesson builds cost real money per build.** Free tier limits on iPad? The same "Help this month" meter as the Mac?
4. **Accounts first?** Synced progress and plans need the account backend that is still mock data on the Mac.
5. **Minimum iPadOS:** 26 for A, 27 for B. Is requiring 27 for B acceptable (it shipped about Sept 2026)?
6. **Pro on iPad:** selling a subscription inside an iOS app generally means Apple's in-app purchase (guideline 3.1, not re-checked for this doc). Pricing and cut need a decision.
7. **The island without a notch:** proposal is a black pill at the top center of miyagi's window, where every surface is born and returns. OK, or a different home?
8. **Orchestrator: hosted or on-device?** (Section 4.) A one-week spike before Phase 1 decides it.
9. **Who builds it?** The plan assumes the shared renderer stays one codebase. Should an iPad owner join the integrator rotation the way Windows did?

---

### What was checked and how

- **Repo:** `app/README.md`, `app/UI-PACKAGE.md`, `app/WINDOWS.md`, `app/brand/BRAND.md`, `app/CLAUDE.md`, `shared/contracts/events.ts`, `cloud/README.md`, `server/checks/README.md`, `vscode-ext/README.md`; line counts over `app/src/renderer/src`; imports of `server/checks/*.py`.
- **Platform:** Apple developer docs, App Review Guidelines, Apple developer forums (DTS answers), WWDC26 iPadOS guide, Apple newsroom and support pages, App Store listings, plus MacRumors, TechRadar, AppleInsider and mjtsai for news. Dates as of Dec 5, 2026.
- **Unverified and worth testing ourselves:**
  - App Review's view of `screen-capture` for a tutor
  - JupyterLite in iPad Safari
  - Pyodide's real memory ceiling in WKWebView
  - Whether ScreenCaptureKit capture keeps running while another app's window has focus
  - Codespaces on iPad Safari
