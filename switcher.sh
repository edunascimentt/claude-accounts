# Claude account switcher (bash/zsh) — edunascimentt.dev
# Thin wrapper; all logic lives in acctinfo.js (Node).
CA_DIR="$HOME/.claude-accounts"
CA_REG="$CA_DIR/profiles.json"
CA_INFO="$CA_DIR/acctinfo.js"
# Which command opens the picker. "claude" (default) overrides the bare `claude`
# command; anything else (e.g. "cc") leaves `claude` native. Set by the installer.
CA_CMD="claude"
[ -f "$CA_DIR/config.sh" ] && . "$CA_DIR/config.sh"

# Resolve the claude binary (PATH name differs by platform).
_ca_bin() { command -v claude.exe >/dev/null 2>&1 && echo claude.exe || echo claude; }

_ca_launch() {
    local dir="$1"; shift
    local bin; bin="$(_ca_bin)"
    # `command` bypasses the claude() wrapper function below — without it the
    # lookup resolves to the function again and recurses forever.
    if [ "$dir" = "DEFAULT" ]; then ( unset CLAUDE_CONFIG_DIR; command "$bin" "$@" )
    else ( export CLAUDE_CONFIG_DIR="$dir"; command "$bin" "$@" ); fi
}

_ca_pick() {
    if ! command -v node >/dev/null 2>&1; then
        printf '  Node.js required for the account picker. Install: https://nodejs.org\n'; return
    fi
    local dir; dir="$(node "$CA_INFO" ui "$CA_REG")"
    if [ -n "$dir" ]; then _ca_launch "$dir"; else printf '    \033[38;2;138;138;138mcancelled\033[0m\n'; fi
}

# The primary account's launch dir ("DEFAULT" when there is none, or without node).
_ca_primary() {
    local d=""
    command -v node >/dev/null 2>&1 && d="$(node "$CA_INFO" primary "$CA_REG" 2>/dev/null)"
    printf '%s' "${d:-DEFAULT}"
}

# Bare command -> picker; command + args -> the primary account (native claude).
_ca_entry() {
    if [ "$#" -gt 0 ]; then _ca_launch "$(_ca_primary)" "$@"; return; fi
    _ca_pick
}

# Bind the entry to the configured name. CA_CMD is installer-sanitised
# (^[a-z][a-z0-9_-]*$), so this eval is safe.
eval "${CA_CMD}() { _ca_entry \"\$@\"; }"

claude-add() {
    if ! command -v node >/dev/null 2>&1; then printf '  Node.js required.\n'; return; fi
    local name="$1"
    # zsh's read has no -p prompt flag — print the prompt separately
    [ -z "$name" ] && { printf '  new account name: '; read -r name; }
    [ -z "$name" ] && { printf '  cancelled\n'; return; }
    printf '  creating account…\n'
    local dir; dir="$(node "$CA_INFO" add "$CA_REG" "$name" "$HOME")"
    [ -z "$dir" ] && { printf '  \033[31mfailed to create account\033[0m\n'; return; }
    printf "  \033[32madded '%s'  ->  %s\033[0m\n" "$name" "$dir"
    printf '  launching (log in with this account)…\n'
    _ca_launch "$dir"
}

claude-acct() { command -v node >/dev/null 2>&1 && node "$CA_INFO" status "$CA_REG"; }

claude-use() {
    local key="$1"; shift 2>/dev/null
    local dir; dir="$(node "$CA_INFO" dir "$CA_REG" "$key")"
    [ -n "$dir" ] && _ca_launch "$dir" "$@" || printf "  \033[31mno account: %s\033[0m\n" "$key"
}

# Remove an account from the list. Any account, the default one included.
# --purge also deletes its files (the engine does that, with safety checks).
claude-rm() {
    local key="$1" purge="$2"
    command -v node >/dev/null 2>&1 || { printf '  Node.js required.\n'; return 1; }
    [ -z "$key" ] && { printf '  usage: claude-rm <account> [--purge]\n'; return 1; }
    local dir
    dir="$(node "$CA_INFO" remove "$CA_REG" "$key" $purge)" || return 1
    [ -z "$dir" ] && { printf "  \033[33mno account: %s\033[0m\n" "$key"; return 1; }
    if [ "$purge" = "--purge" ]; then printf "  \033[32mremoved '%s' (config dir deleted, its memory is kept in ~/.memory-os)\033[0m\n" "$key"
    else printf "  \033[32mremoved '%s' (files kept at %s)\033[0m\n" "$key" "$dir"; fi
}

# The account in ~/.claude. It may have been removed from the list.
claude-personal() {
    if command -v node >/dev/null 2>&1 && ! node "$CA_INFO" list "$CA_REG" 2>/dev/null | grep -qx DEFAULT; then
        printf "  \033[33mthe default account (~/.claude) is not in your list any more.\033[0m\n"
        printf '  Use claude-use <name>, or bring it back: run the picker, press s, then restore account.\n'
        return 1
    fi
    _ca_launch DEFAULT "$@"
}
claude-work() { claude-use work "$@"; }
alias cpers='claude-personal'
alias cwork='claude-work'
