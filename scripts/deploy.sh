#!/bin/zsh
# Deploys omnibots from this Mac to the host Mac over SSH (works over Tailscale).
#   scripts/deploy.sh [host]        or set OMNIBOTS_DEPLOY_HOST
#
# Copies the app (with node_modules: all pure JavaScript, no native builds) and this
# Mac's Node.js binary, so the host needs nothing installed beforehand.
set -euo pipefail

HOST="${1:-${OMNIBOTS_DEPLOY_HOST:-}}"
[[ -n "$HOST" ]] || { echo "Usage: scripts/deploy.sh <ssh-host>  (or set OMNIBOTS_DEPLOY_HOST)" >&2; exit 1; }
APP_DIR="${0:A:h:h}"
REMOTE_APP="omnibots"                       # ~/omnibots on the host
NODE_BIN="$(node -p 'process.execPath')"

echo "→ Deploying to $HOST"
[[ "$(ssh "$HOST" uname -m)" == "$(uname -m)" ]] || { echo "CPU architecture differs; cannot reuse this Node binary" >&2; exit 1; }

ssh "$HOST" "mkdir -p ~/$REMOTE_APP ~/.omnibots/runtime/bin && chmod 700 ~/.omnibots"

rsync -az --delete \
  --exclude '.git' --exclude '.DS_Store' --exclude 'design/' --exclude 'build/' \
  --exclude 'node_modules/typescript' --exclude 'node_modules/@typescript' --exclude 'node_modules/@types' \
  --exclude 'node_modules/@anthropic-ai/claude-agent-sdk-*' \
  "$APP_DIR/" "$HOST:$REMOTE_APP/"

rsync -az "$NODE_BIN" "$HOST:.omnibots/runtime/bin/node"
echo "  Node $("$NODE_BIN" -v) copied"

# Native computer-use helper (mouse/keyboard events + permission checks)
HELPER="$APP_DIR/build/omnibots-input"
if [[ ! -x "$HELPER" || "$APP_DIR/computer/omnibots-input.swift" -nt "$HELPER" ]]; then
  mkdir -p "$APP_DIR/build"
  swiftc -O -target "$(uname -m)-apple-macos13" "$APP_DIR/computer/omnibots-input.swift" -o "$HELPER"
fi
rsync -az "$HELPER" "$HOST:.omnibots/runtime/bin/omnibots-input"
echo "  computer-use helper copied"

ssh "$HOST" "~/$REMOTE_APP/scripts/install-launchd.sh"
echo "✓ Done. Status: ssh $HOST ~/$REMOTE_APP/bin/omnibots status"
