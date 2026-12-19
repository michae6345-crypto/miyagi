#!/usr/bin/env bash
# Make the golden VM once: a clean macOS 27.3 that the harness can drive, with nothing of miyagi on it.
#
#   tools/clean-mac/make-golden.sh                     # latest macOS from Apple (tart create --from-ipsw latest)
#   tools/clean-mac/make-golden.sh --ipsw ~/27.3.ipsw  # a pinned macOS build
#   tools/clean-mac/make-golden.sh --name miyagi-clean-27.4
#
# About 40 minutes, most of it the macOS download and install. A person is needed for the parts macOS keeps for
# people: Setup Assistant, turning on Remote Login, and the harness's own privacy grants (macOS 27 moved the per-user
# TCC database where no script can write it, so Apple's own advice for CI is: approve once in a VM, then clone it;
# developer.apple.com/forums/thread/834560). The script pauses at each one and says exactly what to click.
#
# What the golden VM gets, and why:
#   - user admin / password admin, auto-login, never sleeps (a VM only; it never leaves this Mac)
#   - Remote Login + this Mac's key (~/.ssh/miyagi-clean-mac) + passwordless sudo, so run.sh can drive it
#   - Accessibility + Screen Recording for the harness (sshd-keygen-wrapper, Terminal), Automation of the browsers
#   - Chrome, Brave (Shields set to Aggressive by hand), Arc, each opened once so their welcome screens are gone
# What it never gets: miyagi, its settings folder, or any TCC row for dev.sandhacks.miyagi. stages.sh checks.
set -uo pipefail

NAME="miyagi-clean-27.3"; IPSW="latest"; DISK=80; CPU=4; MEM=8192
KEY="${MIYAGI_CLEAN_KEY:-$HOME/.ssh/miyagi-clean-mac}"
while [ $# -gt 0 ]; do
  case "$1" in
    --name) NAME="$2"; shift ;;
    --ipsw) IPSW="$2"; shift ;;
    -h|--help) sed -n '2,6p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
    *) echo "unknown option: $1" >&2; exit 3 ;;
  esac
  shift
done

say() { echo; echo "[golden] $*"; }
pause() { echo; echo "  ➜ $*"; printf "  Press Enter when done. "; read -r _; }
die() { echo "[golden] $*" >&2; exit 3; }

[ "$(uname -m)" = arm64 ] || die "needs an Apple Silicon Mac"
command -v tart >/dev/null || die "brew install cirruslabs/cli/tart"
grep -q "\"Name\" *: *\"$NAME\"" <<<"$(tart list --format json)" && die "$NAME already exists (tart delete $NAME to remake it)"

say "1/7 creating $NAME from $IPSW (downloads ~18 GB the first time)"
tart create --from-ipsw "$IPSW" --disk-size "$DISK" "$NAME" || die "tart create failed"
tart set "$NAME" --cpu "$CPU" --memory "$MEM" --display 1512x982

say "2/7 Setup Assistant"
tart run "$NAME" >/dev/null 2>&1 &
pause "In the VM window: finish Setup Assistant. Account: full name admin, account name admin, password admin.
     Skip Apple Account, Location, Analytics, Screen Time, Siri. Then System Settings › General › Sharing:
     turn on Remote Login. Leave everything else as macOS ships it (that is the point)."

IP=""
for _ in $(seq 1 60); do IP="$(tart ip "$NAME" 2>/dev/null || true)"; [ -n "$IP" ] && break; sleep 2; done
[ -n "$IP" ] || die "no IP for the VM"

say "3/7 SSH key, sudo, no sleep, auto-login (it asks for the password admin once)"
[ -f "$KEY" ] || ssh-keygen -q -t ed25519 -N "" -f "$KEY" -C miyagi-clean-mac
ssh-copy-id -i "$KEY.pub" -o StrictHostKeyChecking=no -o UserKnownHostsFile=/dev/null "admin@$IP" || die "ssh-copy-id failed"
SSH=(ssh -t -i "$KEY" -o StrictHostKeyChecking=no -o UserKnownHostsFile=/dev/null -o LogLevel=ERROR "admin@$IP")
"${SSH[@]}" 'echo admin | sudo -S sh -c "echo \"admin ALL=(ALL) NOPASSWD: ALL\" > /etc/sudoers.d/admin && chmod 440 /etc/sudoers.d/admin" &&
  sudo pmset -a sleep 0 displaysleep 0 disksleep 0 &&
  sudo sysadminctl -autologin set -userName admin -password admin &&
  defaults -currentHost write com.apple.screensaver idleTime 0 &&
  sudo softwareupdate --schedule off 2>/dev/null; true' || die "guest setup failed"

say "4/7 browsers (Chrome, Brave, Arc), from their vendors"
"${SSH[@]}" 'set -e; cd /tmp
  get() { curl -sSL -o "$1.dmg" "$2"; m=$(hdiutil attach -nobrowse -noautoopen "$1.dmg" | awk -F"\t" "/Volumes/{print \$NF; exit}");
          ditto "$m"/*.app "/Applications/$(basename "$m"/*.app)"; hdiutil detach -quiet "$m"; rm "$1.dmg"; }
  get chrome https://dl.google.com/chrome/mac/universal/stable/GGRO/googlechrome.dmg
  get brave  https://laptop-updates.brave.com/latest/osx
  get arc    https://releases.arc.net/release/Arc-latest.dmg
  ls /Applications' || echo "[golden] a browser download failed: install it by hand in the VM"
pause "In the VM: open Chrome, Brave and Arc once each and click through their welcome screens (no sign-in,
     don't make any of them the default). In Brave: Settings › Shields › Trackers & ads blocking: Aggressive."

say "5/7 the harness's own grants (never miyagi's)"
"${SSH[@]}" 'osascript -l JavaScript -e "Application(\"System Events\").processes[0].name()" >/dev/null 2>&1; screencapture -x /tmp/x.png 2>/dev/null; true'
pause "In the VM: System Settings › Privacy & Security.
     Accessibility: turn on sshd-keygen-wrapper (use + › ⇧⌘G › /usr/libexec/sshd-keygen-wrapper) and Terminal.
     Screen & System Audio Recording: the same two. If 27.3 shows System & App Protection Override, add both there too.
     Write down every pane name you see: MIC-193 wants them."

say "6/7 Automation of each browser (the harness reads the front tab's URL)"
for b in Safari "Google Chrome" "Brave Browser" Arc; do
  "${SSH[@]}" "osascript -e 'tell application \"$b\" to activate' -e 'delay 2' -e 'tell application \"$b\" to get name' >/dev/null 2>&1; osascript -e 'quit app \"$b\"'" &
done
pause "In the VM: press Allow on each \"Terminal/sshd wants to control …\" prompt (one per browser)."

say "7/7 checking, then shutting down"
"${SSH[@]}" 'rm -rf /tmp/cm && mkdir -p /tmp/cm'
scp -q -r -i "$KEY" -o StrictHostKeyChecking=no -o UserKnownHostsFile=/dev/null "$(dirname "$0")/guest" "$(dirname "$0")/flows" "admin@$IP:/tmp/cm/"
"${SSH[@]}" 'bash /tmp/cm/guest/stages.sh --out /tmp/cm/out --stages preflight; rm -rf /tmp/cm; rm -f ~/.zsh_history ~/.bash_history'
"${SSH[@]}" 'sudo shutdown -h now' >/dev/null 2>&1
sleep 10; tart stop "$NAME" >/dev/null 2>&1
say "done: $NAME. Every run clones it, so it stays clean. Try: tools/clean-mac/run.sh --attended"
