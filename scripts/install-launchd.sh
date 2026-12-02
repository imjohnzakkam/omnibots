#!/bin/zsh
# Installs omnibots as a per-user background service (launchd LaunchAgent) on this Mac.
# It starts at login, restarts if it crashes, and keeps the Mac from idle-sleeping.
set -euo pipefail

APP_DIR="${0:A:h:h}"
LABEL="dev.omnibots.server"
DOMAIN="gui/$(id -u)"
PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"
LOG_DIR="$HOME/.omnibots/logs"
NODE="${OMNIBOTS_NODE:-$HOME/.omnibots/runtime/bin/node}"
[[ -x "$NODE" ]] || NODE="$(command -v node || true)"
[[ -x "$NODE" ]] || { echo "Node.js not found. Expected it at ~/.omnibots/runtime/bin/node" >&2; exit 1; }

# Settings: any OMNIBOTS_* variable set when this runs is saved into the service
# (launchd services don't see your shell's environment), e.g.  OMNIBOTS_MAX_RUNS=3 omnibots start
xml_escape() { local v=${1//&/&amp;}; v=${v//</&lt;}; v=${v//>/&gt;}; print -r -- "$v"; }
EXTRA_ENV=""
for name in ${(ko)parameters[(I)OMNIBOTS_*]}; do
  [[ $name == OMNIBOTS_NODE || $name == OMNIBOTS_DEPLOY_HOST ]] && continue
  EXTRA_ENV+="    <key>$name</key><string>$(xml_escape "${(P)name}")</string>"$'\n'
done

mkdir -p "$HOME/Library/LaunchAgents" "$LOG_DIR"
chmod 700 "$HOME/.omnibots"

cat > "$PLIST" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>$LABEL</string>
  <key>ProgramArguments</key>
  <array>
    <string>$NODE</string>
    <string>--disable-warning=ExperimentalWarning</string>
    <string>$APP_DIR/server/index.ts</string>
  </array>
  <key>WorkingDirectory</key><string>$APP_DIR</string>
  <key>EnvironmentVariables</key>
  <dict>
    <key>PATH</key><string>$HOME/.omnibots/runtime/bin:$HOME/.local/bin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin</string>
    <key>NODE_ENV</key><string>production</string>
$EXTRA_ENV  </dict>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>ThrottleInterval</key><integer>10</integer>
  <key>ProcessType</key><string>Interactive</string>
  <key>StandardOutPath</key><string>$LOG_DIR/server.log</string>
  <key>StandardErrorPath</key><string>$LOG_DIR/server.log</string>
</dict>
</plist>
EOF

launchctl bootout "$DOMAIN/$LABEL" 2>/dev/null || true
# bootout returns before the old job is fully gone; bootstrapping too early fails with error 5.
for _ in {1..40}; do
  launchctl print "$DOMAIN/$LABEL" >/dev/null 2>&1 || break
  sleep 0.25
done
for attempt in 1 2 3; do
  launchctl bootstrap "$DOMAIN" "$PLIST" && break
  [[ $attempt == 3 ]] && { echo "launchctl bootstrap failed" >&2; exit 1; }
  sleep 1
done
launchctl enable "$DOMAIN/$LABEL"

for _ in {1..20}; do
  if curl -fsS -m 1 "http://127.0.0.1:${OMNIBOTS_PORT:-4317}/healthz" >/dev/null 2>&1; then
    echo "omnibots is running (launchd: $LABEL)"
    exit 0
  fi
  sleep 0.5
done
echo "omnibots did not come up. Check $LOG_DIR/server.log" >&2
exit 1
