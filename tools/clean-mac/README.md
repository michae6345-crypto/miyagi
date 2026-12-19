# Clean-Mac first-run harness

Runs miyagi's whole first run (download, install, first launch, sign-in, setup) on a throwaway macOS VM that has
never seen miyagi, and writes a report with screenshots. Built for the Mac mini, so it can run on every ship and
every night without touching anyone's own Mac.

Linear: MIC-193 (clean macOS 27.3 test, the Accessibility split) and MIC-184 (sign-in redirect in Safari, Chrome,
Brave, Arc).

## Why a VM

Our own Macs keep their old privacy grants, a signed-in browser and a warm download cache, so they never show what a
new learner sees. macOS 27.3 (Dec 14 2026) split Accessibility in two, and old grants carry over, so a dev Mac
can't show that change at all. A VM cloned from a clean image starts from zero every time, and cloning takes seconds
(APFS copy-on-write).

## How it works

```
Mac mini (host)                                   clone of the golden VM (macOS 27.3, nothing of miyagi)
tools/clean-mac/run.sh  ── tart clone/run ──▶   guest/stages.sh, in the logged-in GUI session
                        ── ssh + scp ───────▶     preflight → download → verify → install → first-launch
                                                  → signin-probe (per browser) → onboarding (+ app-signin)
                                                  → permissions → state
                        ◀── results.jsonl, shots/, texts/, tcc.ndjson, logs/
report.mjs → report.md                           (VM deleted afterwards unless --keep)
```

- **tart** runs the VMs (Apple's Virtualization framework). `brew install cirruslabs/cli/tart`.
- **make-golden.sh** builds the golden VM once from Apple's IPSW. It pauses for the few things only a person may do.
- **run.sh** clones it, runs the stages, copies results back to `~/miyagi/state/clean-mac/<stamp>/`, and deletes the clone.
- **guest/stages.sh** is the test itself. Plain bash, `jq` (in macOS since 15), `osascript`, `screencapture`, `nc`.
- **guest/ui.js** clicks and reads the UI through Accessibility (JavaScript for Automation, no installs).
- **flows/first-run.json** lists the screens in order by the app's own button labels. When copy changes, fix it here.

## What each stage checks

| Stage | Checks | Pass means |
|---|---|---|
| preflight | macOS ≥ 27.3, the harness's own grants, miyagi absent, `tccutil reset All dev.sandhacks.miyagi` | a true first run |
| download | the public DMG link with curl, timed; a Range request | 200, real size; 206 means a stalled download can resume |
| verify | `codesign --verify --deep --strict`, `spctl` (Notarized Developer ID), `syspolicy_check distribution` | Gatekeeper will open it |
| install | mount, copy to /Applications with quarantine kept (what a drag does) | installed like a learner's |
| first-launch | `open`, Gatekeeper's Open, time to the first window | the app opens on a clean Mac |
| signin-probe | per browser: make it the default, open a public https page that 302s to `127.0.0.1` | the browser lets sign-in's last hop reach the app (MIC-184) |
| onboarding | the flow file up to the quick questions; app-signin presses the real Continue with Google and reads the browser's URL | every screen shows and moves on |
| permissions | the setup steps: every system prompt and System Settings pane, word for word, plus the TCC log stream | MIC-193's "which pane, every click" recorded |
| state | `userData/funnel/state.json` milestones, the app's logs (never `auth.bin`) | first_launch etc. written |

The **sign-in probe** uses a harness listener on port 47299, not the app's 47217, so it tests the browser alone:
Brave's Shields, Chrome's Local Network Access prompt, Arc. The app-signin step then checks the app opens the real
Supabase authorize page in that browser. A full Google sign-in needs a test Google account and a person (Google
blocks automated sign-ins), so it is part of the attended run.

## Two modes

- **Unattended** (CI, default): headless. Runs everything up to the Screen Recording grant and stops there with
  `needs a person`. macOS asks for the password to turn a grant on, and SecurityAgent ignores synthetic keys, so no
  script can grant miyagi. That's by design, and it's the point where a learner's own clicks begin.
- **Attended** (`--attended`): the VM window is open. At the grant the harness pauses, a person does the clicks, and
  the harness takes a screenshot every 3 s and records the TCC log. This is the MIC-193 run: the screenshots and
  `tcc.ndjson` show which pane and service 27.3 uses (Accessibility or System & App Protection Override), what
  "ask every time" does, and the menu bar indicator.

## Using it

```bash
tools/clean-mac/make-golden.sh                 # once, ~40 min, a person needed for a few clicks
tools/clean-mac/run.sh                         # public download, unattended
tools/clean-mac/run.sh --dmg dist/Miyagi-Mac.dmg --stages preflight,download,verify,install,first-launch
tools/clean-mac/run.sh --attended --browsers safari   # the MIC-193 run
node --test tools/clean-mac/test/*.test.mjs   # the report builder and flow-file checks (any OS)
```

Exit code 0 means every stage passed or stopped at a manual step; 1 means a stage failed.

## Running it as CI on the Mac mini

1. **Nightly and after each ship.** A launchd job on the mini runs `run.sh` against the public link at night, and
   `ship-mac.sh` (later, one line) runs it with `--dmg` on the build it just made before it publishes. The report
   goes to `~/miyagi/state/clean-mac/`; a failing run can post to Slack or Linear.
2. **Not a GitHub self-hosted runner while the repo is public.** GitHub warns that on a public repo a pull request
   from a fork can run code on a self-hosted runner. If the repo goes private again, a runner labeled `clean-mac`
   with a workflow on `workflow_dispatch` and on release is the cleaner way.
3. Apple's license allows two macOS VMs per Mac at a time, so the mini runs one clone at a time, plus one spare.
4. Each clone costs little disk (copy-on-write); the golden image is ~30 GB. Remake it for each macOS point release
   (`--name miyagi-clean-27.4`) and keep the last one.

## Limits and open questions

- The flow labels were written from the code on Dec 19 2026, before any real run. The first run's `texts/*.json`
  shows the real labels: fix `flows/first-run.json` from it.
- The system dialog processes (`AGENTS` in `ui.js`) are the ones macOS 26 used. 27.3's new Override prompt may come
  from another process; `dialogs` lists whatever it finds, so the first attended run tells us.
- macOS 27 moved the per-user TCC database where scripts can't write it, so the harness's own grants are made once by
  hand in the golden VM (Apple's advice for CI). That's also why miyagi can't be pre-granted for later stages.
  Phase 2: a second golden image made after one attended run (miyagi granted), for testing the first lesson.
- tart's license is Fair Source: free under a CPU-core limit that one Mac mini is far below. Check the current terms
  before relying on it.
- A **new macOS user account** on the mini is the fallback when a VM can't show something (for example a hardware
  camera or the notch). `sysadminctl -addUser` makes one; the stages run there by hand in Terminal.
- The probe's redirector is httpbin.org by default (`MIYAGI_CLEAN_REDIRECTOR` changes it). It only ever sees a
  loopback URL with a fake code.
