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
  │   personal  you@gmail.com              ●●●●●●  100% │
  │ ❯ work      you@company.com            ○○○○○○    8% │
  │   client    not logged in                           │
  │   + add account                                     │
  ╰─────────────────────────────────────────────────────╯
    ↑↓ move · ↵ select · r rename · d delete · a add · q quit
    usage last 5h · ● free  ● busy  ● wait
    tip: work has the most left
```

`↑↓`/`j``k` move · `↵` launch the selected account · `r` rename · `d` delete ·
`a` (or the **+ add account** row) add. Renaming and adding type **inside the
box** — no separate prompt line. Delete asks `y / n` in the footer.

### Which accounts can I use? — the usage gauge

Each logged-in account shows a 6-dot gauge and a **% used** of its 5h budget
(Claude's rolling limit window), coloured like a traffic light:

| colour | % used | meaning |
|--------|--------|---------|
| green  | under 50% | plenty of headroom — use it |
| amber  | 50–85%    | worked a fair bit — ease up |
| red    | over 85%  | recently maxed — pick another account |

The footer even names the account with the most left. Under the hood it sums
weighted tokens from that account's own transcripts (`<config-dir>/projects/**/*.jsonl`)
— Opus counts ~5×, cache reads ~0.1× — over the last 5h, against a budget matched
to your plan (chosen at install).

It's a *rested-vs-busy signal, not the real quota meter* — Anthropic doesn't
expose remaining quota locally. If the levels feel off, re-run `claude-accounts
config` and pick a different plan (or edit `budget` in `~/.claude-accounts/config.json`).
`node acctinfo.js usage <registry>` prints the raw numbers as JSON.

## Install

Needs **Node.js** (the whole thing runs on it). Pick whichever is easiest:

**A — straight from GitHub** (one command, any OS)
```bash
npx github:edunascimentt/claude-accounts
# or keep the manager command around:
npm install -g github:edunascimentt/claude-accounts
claude-accounts                # install + wire shells
```
(If published to npm, `npx claude-accounts` / `npm i -g claude-accounts` also work.)

**B — from the folder / a sent tarball** (no npm registry needed)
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
- **Your plan** (Pro / Max 5× / Max 20×) — sets the usage-tag budget.

Open a new terminal (or `. $PROFILE` / `source ~/.bashrc`).

### Manager commands
```
claude-accounts              install / re-wire
claude-accounts config       settings menu — command · plan · re-wire · uninstall
claude-accounts status       list installed accounts
claude-accounts uninstall    remove the switcher (unwire + delete engine)
claude-accounts uninstall --purge   …and also delete every isolated account dir
```

`config` opens a small menu:

```
  Settings  ~/.claude-accounts

    1  launch command   claude · overrides claude
    2  plan / budget    Max 20× · 240M tokens / 5h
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
| `claude` | open the interactive picker (↑↓ nav, in-box rename/add/delete) |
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
