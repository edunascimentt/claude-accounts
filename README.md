# Claude account switcher

Run multiple Claude Code accounts from one terminal — a picker UI on `claude`
(or a command you pick), plus add/remove any number of accounts, and a per-account
**usage tag** so you can see at a glance which accounts still have headroom. Each
account is a fully isolated config dir (own login, history, projects) via
`CLAUDE_CONFIG_DIR`. Your default `~/.claude` is never touched.

Works in **PowerShell** and **bash/zsh** — **Windows, macOS, Linux** (smoke-tested
on all three in CI). Needs **Node.js 16+** (the picker engine).

## Privacy & safety

- **Fully local.** No network calls, no telemetry — the engine only reads your
  local `~/.claude.json` to show which account is signed in.
- **Never touches credentials.** New accounts are seeded with copies of your
  *settings/skills/agents* only — never your login token (`.credentials.json`)
  or history. A new account is logged-out until you run `/login`.
- **Your default `~/.claude` is left alone.** Switching only sets
  `CLAUDE_CONFIG_DIR` for the launched process; your shell environment stays clean.
- The account registry stays on your machine (`~/.claude-accounts/profiles.json`)
  — it is **not** part of this repo.

Interactive picker — arrow keys move, manage accounts in place:

```
  ╭─────────────────────────────────────────────────────╮
  │  ✻ claude  accounts                                 │
  │                                                     │
  │   personal  you@gmail.com              ······     — │
  │ ❯ work      you@company.com            ●●●●○○   66% │
  │   client    not logged in                           │
  │   + add account                                     │
  │   ⚙ settings                                        │
  ╰─────────────────────────────────────────────────────╯
    ↑↓ move · ↵ select · r rename · d delete · a add · s settings · q quit
    5-hour usage · ● free  ● busy  ● wait  · live from Claude
    work · 66% used · resets in 2h · week 17%
```

`↑↓`/`j``k` move · `↵` launch the selected account · `r` rename · `d` delete ·
`a` (or the **+ add account** row) add · `s` (or the **⚙ settings** row) open
settings. Renaming and adding type **inside the box**. Delete asks `y / n`.

### Which accounts can I use? — the usage gauge

Each logged-in account shows a 6-dot gauge and a **% used** — the **real**
utilization Claude reports for that account, read straight from its
`.claude.json` (`cachedUsageUtilization`). No estimation, no guessing:

| colour | % used | meaning |
|--------|--------|---------|
| green  | under 50% | plenty of headroom — use it |
| amber  | 50–85%    | worked a fair bit — ease up |
| red    | over 85%  | near the limit — pick another account |
| `—` (grey) | expired / none | Claude's cached figure is for a window that already reset |

The footer shows how fresh the number is, plus reset time and the weekly figure
(`Natasha · 66% used · read 46m ago · resets in 1h · week 17%`). Switch between
the **5-hour** and **7-day** limit in settings (`s`). `node acctinfo.js usage
<registry>` prints the raw numbers as JSON.

> **Where the number comes from — and why it can be stale.** This figure is
> **Claude's own**, cached in each account's `.claude.json` — we just read it, no
> estimating and no network calls. Claude refreshes that cache on its own schedule
> (typically when an account starts a fresh session), *not* on every message. So an
> account in a long-running session, or one you haven't opened in a while, can read
> `—` (its cached window has reset) until Claude next refetches it. There's no way
> for an outside tool to force that refresh — the picker always shows the freshest
> value Claude has written.

## Install

Needs **Node.js** (the whole thing runs on it). Pick whichever is easiest:

**A — Homebrew** (macOS / Linux) — pulls in Node automatically
```bash
brew install edunascimentt/tap/claude-accounts
claude-accounts                # one-time: install engine + wire your shell
```

**B — straight from GitHub** (one command, any OS)
```bash
npx github:edunascimentt/claude-accounts
# or keep the manager command around:
npm install -g github:edunascimentt/claude-accounts
claude-accounts                # install + wire shells
```
(If published to npm, `npx claude-accounts` / `npm i -g claude-accounts` also work.)

**C — from the folder / a sent tarball** (no npm registry needed)
```bash
# someone sent you claude-accounts-1.1.0.tgz:
npm install -g ./claude-accounts-1.1.0.tgz && claude-accounts
# …or just run the script for your OS, from the unzipped folder:
node setup.js          # any OS
pwsh -File install.ps1 # Windows double-click-friendly
bash install.sh        # macOS / Linux / git-bash
```

All paths run the same `setup.js`: copies the engine to `~/.claude-accounts/`,
builds a registry (auto-detecting existing `~/.claude-<name>` dirs), and wires
your shell rc files — **idempotent**, safe to re-run, replaces older blocks.

The installer asks two quick things (Enter accepts the default):

- **Make the picker your default `claude` command?** `Y` overrides bare `claude`;
  `n` lets you name it instead (e.g. `cc`) and leaves the real `claude` untouched.
- **Usage window** — show the **5-hour** or **7-day** limit in the gauge.

Open a new terminal (or `. $PROFILE` / `source ~/.bashrc`).

### Manager commands
```
claude-accounts              install / re-wire
claude-accounts config       settings menu — command · window · re-wire · uninstall
claude-accounts status       list installed accounts
claude-accounts uninstall    remove the switcher (unwire + delete engine)
claude-accounts uninstall --purge   …and also delete every isolated account dir
```

**All of it also lives inside the picker** — press `s` (or pick the **⚙ settings**
row) for the same options, no separate command needed:

```
  ╭─────────────────────────────────────────────────────╮
  │  ✻ claude  settings                                 │
  │                                                     │
  │ ❯ launch command  claude                            │
  │   usage window    5-hour                            │
  │   re-wire shells  repair shell rc files             │
  │   uninstall       remove from this system           │
  │   ← back                                            │
  ╰─────────────────────────────────────────────────────╯
    ↑↓ move · ↵ select · esc back
```

`launch command` and `usage window` save on the spot; `re-wire shells` and
`uninstall` hand off to the manager (same flow as the CLI below):

```
  Settings  ~/.claude-accounts        (claude-accounts config)

    1  launch command   claude · overrides claude
    2  usage window     5-hour · real limit shown
    3  re-wire shells   · repair rc files
    4  uninstall        · remove the switcher from this system
    0  save & exit
```

**Uninstall** always unwires your shells and deletes `~/.claude-accounts`
(engine + registry + config). Your default `~/.claude` is never touched. It then
asks before deleting the isolated `~/.claude-<name>` account dirs — those hold
real logins + history, so they're kept unless you confirm (or pass `--purge`).

## Use

| command | does |
|---------|------|
| `claude` | open the interactive picker (↑↓ nav, in-box rename/add/delete, `s` settings) |
| `claude <args>` | passthrough to your default account (`claude -p …` etc. unchanged) |
| `claude-add [name]` | create a new isolated account from the shell, then log in |
| `claude-acct` | list all accounts + who's signed in |
| `claude-use <key>` | launch a specific account by key |
| `claude-rm <key> [-Purge/--purge]` | unregister (optionally delete its dir) |
| `claude-personal` / `cpers` | default account |
| `claude-work` / `cwork` | the `work` account |

The picker (`claude`) is the easy path — everything (switch / rename / delete /
add) lives in the UI. The `claude-*` commands stay for scripting / muscle memory.
If you named the picker something else at install (e.g. `cc`), use that in place
of `claude` in the first two rows; the real `claude` stays native.

The TUI engine reads keys in raw mode and draws on stderr; it prints only the
chosen account's config dir to stdout, which the shell uses to launch Claude.

## How it works

- Each account = a config dir. `personal` is the default `~/.claude`
  (`dir: "DEFAULT"`); others live at `~/.claude-<key>`.
- Launching sets `CLAUDE_CONFIG_DIR` for that one process only (your shell env
  stays clean), so cookies/login/history are fully separated.
- New accounts are seeded with copies of your **tooling only** — `settings.json`,
  `skills/`, `agents/`, statusline — **not** your login, history, or `CLAUDE.md`.
  `CLAUDE.md` is deliberately excluded so a new account never inherits your global
  instructions/memory; each account stays **memory-isolated** and builds its own.
  Plugins aren't copied (large); copy `~/.claude/plugins` in manually if you want them.
- Registry: `~/.claude-accounts/profiles.json`. Engine: `acctinfo.js` (Node) —
  the single source of truth both shells call.

On a fresh machine, first `claude` shows just their default account;
`claude-add` (or `a` in the picker) builds the rest. Requires Node.js.

## Files

| file | role |
|------|------|
| `acctinfo.js` | Node engine — interactive UI / render / registry / usage / add / remove |
| `switcher.ps1` | PowerShell functions (thin) — binds the picker to your chosen command |
| `switcher.sh` | bash/zsh functions (thin) — binds the picker to your chosen command |
| `setup.js` | cross-platform installer / manager (`install` · `config` · `status` · `uninstall`) |
| `~/.claude-accounts/config.json` | your choices (launch command, plan/budget) — generated, not in repo |
| `install.ps1` / `install.sh` | one-line launchers → `setup.js` |
| `package.json` | npm package (`bin: claude-accounts`, `npm pack`) |
| `LICENSE` | MIT |
