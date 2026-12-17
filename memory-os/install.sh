#!/usr/bin/env bash
# memory-os now ships inside claude-accounts, and claude-accounts installs it.
# This script only hands over: it runs `claude-accounts memory install` if that is
# available, and otherwise tells you how to get it. Safe to re-run.
set -euo pipefail

here="$(cd -P "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
setup=""
for c in "$here/../setup.js" "$HOME/.claude-accounts/setup.js"; do
  [ -f "$c" ] && { setup="$c"; break; }
done

if [ -n "$setup" ] && command -v node >/dev/null 2>&1; then
  exec node "$setup" memory install
fi

cat <<'MSG'
memory-os is part of claude-accounts now. Install that and memory-os comes with it:

  brew install edunascimentt/tap/claude-accounts && claude-accounts
  npm i -g https://github.com/edunascimentt/claude-accounts/releases/latest/download/claude-accounts.tgz && claude-accounts
  curl -fsSL https://raw.githubusercontent.com/edunascimentt/claude-accounts/main/install.sh | bash

Your existing ~/.memory-os/memory is kept as it is.
MSG
exit 1
