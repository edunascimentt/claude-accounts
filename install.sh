#!/usr/bin/env bash
# claude-accounts installer for macOS, Linux and git-bash.
#
#   curl -fsSL https://raw.githubusercontent.com/edunascimentt/claude-accounts/main/install.sh | bash
#   bash install.sh            (from a checkout or an unpacked release)
#
# Piped: downloads the latest release to ~/.local/share/claude-accounts (replacing the old
# copy with two renames), links ~/.local/bin/claude-accounts, then runs the setup.
# Extra arguments go to `setup.js install` (for example --no-memory, -y);
# `--sync` runs `setup.js sync` instead (used by `claude-accounts update`).
#
# Environment: CLAUDE_ACCOUNTS_TARBALL_URL  override the download (any URL curl understands)
#              CLAUDE_ACCOUNTS_NO_TTY=1     never read prompts from /dev/tty
set -euo pipefail

URL="${CLAUDE_ACCOUNTS_TARBALL_URL:-https://github.com/edunascimentt/claude-accounts/releases/latest/download/claude-accounts.tgz}"
SHARE="$HOME/.local/share/claude-accounts"
BINDIR="$HOME/.local/bin"

say() { printf '  %s\n' "$*"; }
die() { printf '  claude-accounts: %s\n' "$*" >&2; exit 1; }

command -v node >/dev/null 2>&1 || die "Node.js 16+ is required. Install it from https://nodejs.org and run this again."
node -e 'process.exit(+process.versions.node.split(".")[0] >= 16 ? 0 : 1)' || die "Node.js 16+ is required (found $(node -v))."

mode=install
args=()
for a in "$@"; do
  if [ "$a" = "--sync" ]; then mode=sync; else args+=("$a"); fi
done

# Prompts need a terminal. When piped, stdin is this script, so read answers from
# /dev/tty if there is one; otherwise run non-interactively.
run_setup() {
  local setup="$1"; shift
  local yes=0 a
  for a in "$@"; do case "$a" in -y|--yes) yes=1 ;; esac; done
  if [ "$mode" = sync ]; then
    node "$setup" sync "$@" </dev/null
  elif [ "$yes" = 0 ] && [ -z "${CLAUDE_ACCOUNTS_NO_TTY:-}" ] && (: </dev/tty) 2>/dev/null; then
    node "$setup" install "$@" </dev/tty
  else
    node "$setup" install "$@" </dev/null
  fi
}

# From a checkout or unpacked release: no download.
src="${BASH_SOURCE[0]:-}"
if [ -n "$src" ] && [ -f "$(dirname "$src")/setup.js" ]; then
  dir="$(cd "$(dirname "$src")" && pwd)"
  run_setup "$dir/setup.js" ${args[@]+"${args[@]}"}
  exit 0
fi

command -v curl >/dev/null 2>&1 || die "curl is required."
command -v tar  >/dev/null 2>&1 || die "tar is required."

mkdir -p "$(dirname "$SHARE")" "$BINDIR"
tmp="$(mktemp -d "$(dirname "$SHARE")/.claude-accounts.XXXXXX")"
trap 'rm -rf "$tmp"' EXIT

say "downloading claude-accounts"
curl -fsSL "$URL" -o "$tmp/pkg.tgz" || die "download failed: $URL"
mkdir "$tmp/new"
tar -xzf "$tmp/pkg.tgz" -C "$tmp/new" --strip-components=1 || die "could not unpack the download"
{ [ -f "$tmp/new/setup.js" ] && [ -f "$tmp/new/acctinfo.js" ]; } || die "the download does not look like claude-accounts"
chmod +x "$tmp/new/setup.js"

# Swap in the new copy: two renames, so there is never a half-written install.
if [ -e "$SHARE" ]; then
  mv "$SHARE" "$tmp/old"
  mv "$tmp/new" "$SHARE" || { mv "$tmp/old" "$SHARE"; die "could not replace $SHARE"; }
else
  mv "$tmp/new" "$SHARE"
fi

ln -sfn "$SHARE/setup.js" "$BINDIR/claude-accounts"
say "installed to ${SHARE/#$HOME/~}"
case ":$PATH:" in
  *":$BINDIR:"*) ;;
  *) say "add ~/.local/bin to your PATH to use \`claude-accounts\` directly:"
     say "  export PATH=\"\$HOME/.local/bin:\$PATH\"" ;;
esac

run_setup "$SHARE/setup.js" ${args[@]+"${args[@]}"}
