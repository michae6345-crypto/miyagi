# Eyuel hide audit (Nov 25 evening build, lane app-hide-and-pause)

Tester bugs: (3) some overlays cannot be hidden, (2) the video plays when nobody can watch, (1) Check brings the
dashboard over VS Code / Blender / CAD.

## Hide: every surface a learner sees in a lesson

The global switch (main/overlayHide.ts, key from common/shortcuts hideOverlaysAccelerator, menu bar item) hides all
of these at once. Until this lane no surface had a visible control for it.

| Surface | Control | Status |
| --- | --- | --- |
| Lesson panel v2 (LessonPanel, Header) | collapse chevron (Esc), keys row "hide" | had it |
| Lesson panel v2 header | new Hide (eye) beside the chevron: hides everything, tip names the key and the menu bar | added |
| Drawer v1 (Drawer.tsx) | "Hide steps" button, Esc | had it |
| Island (notch pill) and Mini pill | the panel Hide, the key, the menu bar (island is core: no button added) | via switch |
| Island cards (Not yet, hint, explain, success) | round close button, Esc, auto-hide | had it |
| Setup cards (VSCodeSheet) | close / skip | had it |
| Setup gate panel (installing) | new Hide in its header (install keeps going) | added |
| Spotlight dim and box | new Hide on the caption chip (the dim had no control at all) | added |
| Circle layer | Close | had it |
| Annotate stroke | fades by itself, Esc | had it |
| Diagrams / Flyout | Close diagram, Esc | had it |
| Tips / coach marks | Got it, Esc | had it |
| Buddy | Got it on the bubble, Esc | had it |
| Player window | minimize to handle; hides with the switch | had it |
| Complete screen | close, Done, Esc | had it |
| Errors pill | Esc folds the card into a line | had it |

## Video pause cases

| Case | How | Status |
| --- | --- | --- |
| Overlays hidden | player window hides, player:visible false | had it |
| Minimized to the handle | shown() counts mini as off screen | had it |
| Panel collapsed while the player is also off | player already hidden or mini: paused | had it |
| Lesson ended | main hides the window | had it |
| Home window brought over it | cannot cover it: the player floats at screen-saver level | n/a |
| Player moved fully off screen, monitor unplugged | policy.ts onSomeDisplay (rule 8), told on moved and display changes | added |
| Screen lock, system sleep | powerMonitor lock-screen, suspend | had it |
| Display sleep without a lock | NSWorkspaceScreensDidSleepNotification -> away | added |
| Switch to another macOS user | powerMonitor user-did-resign-active -> away | added |
| Focus moves to the learner's app | keeps playing on purpose (review M5) | unchanged |

## Check hand-back

| Path | Status |
| --- | --- |
| Lesson panel Check / Enter | had it |
| Teach (v1) Check my work | had it |
| Player "Can I move on?" | had it |
| Card Check again (cards/store.ts) | had it |
| Queued check (errors/gate.ts queueCheck press and settleQueue send) | added |
| Shortcut bar / global key | no Check key exists | n/a |
| pickTarget | now the last non-miyagi front app, lesson app or not (Blender, CAD the engine never named); miyagi's bundle is never "previous" | changed |
