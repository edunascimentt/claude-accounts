# claude-accounts

**Website:** https://edunascimentt.github.io/claude-accounts/

Run several [Claude Code](https://claude.com/claude-code) accounts from one terminal, and give
all of them one shared, private memory.

- **A picker** on `claude`: arrow keys, live usage per account, add / rename / remove in place.
- **Isolated accounts.** Each one has its own login, history and projects (its own `CLAUDE_CONFIG_DIR`).
  Your logins are never copied.
- **memory-os, included.** Two-tier memory (private for you, committed for the team) that follows
  you across accounts. Installing claude-accounts installs it; see [memory-os](#memory-os).
- **Memory outlives accounts.** `claude-accounts memory join` merges the notes Claude keeps in each
  account into one store, so deleting an account never costs you memory; see
  [Join the memories of all accounts](#join-the-memories-of-all-accounts).

Works on macOS, Linux and Windows (PowerShell). Needs Node.js 16 or newer. memory-os needs bash,
so on native Windows it is skipped (use WSL).

```
  ✻ claude accounts                                             5-hour usage

  ❯ 1  personal ★   you@example.com        ●●○○○○   31%    week  12%
    2  work         you@company.com        ●●●●●○   82%    week  40%
    3  client       not logged in

    +  add account
    ⚙  settings
  ────────────────────────────────────────────────────────────────────────
  work   82% used, resets in 2h
  ↑↓ move   ↵ open   r rename   d remove   p primary   s settings   u update   q quit
```

`★` marks the primary account: the one plain `claude <args>` (for example `claude -p "..."`) uses.

## Install

Pick one. Then run `claude-accounts` once (the Homebrew and npm routes need that step; the
script does it for you) and open a new terminal.

```bash
# Homebrew (macOS, Linux): brings Node with it
brew install edunascimentt/tap/claude-accounts

# npm (any OS)
npm i -g https://github.com/edunascimentt/claude-accounts/releases/latest/download/claude-accounts.tgz

# script (macOS, Linux, git-bash): downloads the latest release
curl -fsSL https://raw.githubusercontent.com/edunascimentt/claude-accounts/main/install.sh | bash
```

On Windows PowerShell: `irm https://raw.githubusercontent.com/edunascimentt/claude-accounts/main/install.ps1 | iex`.

> The name `claude-accounts` on the npm registry belongs to someone else. Do not run
> `npm i -g claude-accounts`; use the URL above.

The setup copies the engine to `~/.claude-accounts/`, finds your existing `~/.claude` and
`~/.claude-<name>` folders, adds one block to your shell rc files, and sets up memory-os. It asks
two questions (Enter accepts the default): whether the picker takes over the `claude` command or
gets its own name (such as `cc`), and which usage limit to show, 5-hour or 7-day. Re-running it is
safe. Coming from version 1? Run `claude-accounts` once after upgrading; your accounts and
settings are kept.

No network calls and no telemetry, ever, except when you run `claude-accounts update`.

## Commands

| command | does |
|---|---|
| `claude` | open the picker (or the name you chose at install) |
| `claude <args>` | pass through to the primary account |
| `claude-add [name]` | create an account from the shell, then log in |
| `claude-acct` | list accounts and who is signed in |
| `claude-use <key>` | launch one account by key |
| `claude-rm <key> [--purge]` | remove an account from the list (`--purge` also deletes its files) |
| `claude-accounts` | install or repair, same as `claude-accounts install` |
| `claude-accounts install [--no-memory] [-y]` | `-y` asks nothing; `--no-memory` skips memory-os and remembers that |
| `claude-accounts sync` | refresh the installed files from the package; no prompts, changes no settings or accounts |
| `claude-accounts update` | update through the channel you installed with (also `u` in the picker) |
| `claude-accounts config` | settings menu: launch command, usage window, join memories, memory-os, update, re-wire, uninstall (the picker has the same under `s`) |
| `claude-accounts status` | version, channel, accounts, memory-os |
| `claude-accounts restore [key]` | list accounts removed from the list but still on disk, or bring one back |
| `claude-accounts memory join` | install memory-os if needed, merge the memories of all accounts into one, and keep them merged |
| `claude-accounts memory sync` | merge them again now (needs `join` first) |
| `claude-accounts memory unjoin` | stop merging; every copy stays where it is |
| `claude-accounts memory [install\|off\|status\|...]` | manage memory-os; other words go to the `memory-os` command |
| `claude-accounts uninstall [--purge] [-y]` | remove everything we added |

## Accounts

Every account is a config folder. Launching one sets `CLAUDE_CONFIG_DIR` for that process only, so
your shell stays clean. A new account is seeded with your settings, skills and agents, never your
login, history or `CLAUDE.md`, so it starts logged out until you run `/login`.

The usage gauge shows what Claude itself reports for each account (read from its `.claude.json`,
nothing is estimated): green under 50%, amber 50 to 85%, red above. The figure can lag, because
Claude refreshes it on its own schedule.

### Removing accounts, including the primary one

Any account can be removed, the first one (`~/.claude`) included. Press `d` on it, or run
`claude-rm <key>`. By default only the entry in the list goes; its files stay on disk. `--purge`
(or the confirmation in the picker) also deletes the files, which holds its login and conversation
history and cannot be undone. The account's memory is the exception: it is **always saved first**
into `~/.memory-os/memory/projects/` (joined or not), the confirmation tells you how many files
that is, and if saving fails nothing is deleted. `uninstall --purge` does the same for every
account it deletes.

- Removing the primary hands the role to another account; press `p` to pick which.
- Nothing ever adds a removed account back by itself: not `install`, not `sync`, not `update`.
- Changed your mind? `claude-accounts restore` lists accounts that are still on disk but not in the
  list, and `claude-accounts restore <key>` registers one again.

## memory-os

Persistent memory for Claude Code, split by who may read it:

| | global tier | project tier |
|---|---|---|
| where | `~/.memory-os/memory/` | `<repo>/.claude/_memory/` |
| audience | you only, never committed | the whole team, committed with the repo |
| holds | who you are, how you work, your accounts | how this codebase works |

Claude reads both at the start of a session. Every account of yours shares the global tier, so
switching accounts does not mean starting over.

```bash
memory-os init       # add the project tier to the repo you are in
memory-os check      # scan it for personal data before you share the repo
memory-os status     # where things are
```

What installing does: copies the memory-os files to `~/.memory-os`, creates your private
`memory/` from templates only if you have none, puts `memory-os` in `~/.local/bin`, links the store
into each account, and **adds a SessionStart hook to each account's `settings.json`**. The hook
prints a short pointer that tells Claude where your memory is; it sends nothing anywhere. Opt out
with `claude-accounts install --no-memory` (remembered, so `sync` and `update` respect it), and
remove it later with `claude-accounts memory off`.

### Join the memories of all accounts

Besides memory-os, Claude Code keeps its own automatic memory per account and per project, in
`<config dir>/projects/<project>/memory/` (a `MEMORY.md` index plus topic files). Accounts are
disposable; that memory is not. `claude-accounts memory join` (or **join memories** in the settings
menu) gathers it from **every** config dir on disk, registered or not, into one store,
`~/.memory-os/memory/projects/<project>/`, and writes it back to every registered account.

- Every account keeps **real files**: a symlinked memory folder makes Claude ask permission for
  every read and write, so links are not used.
- It is a three-way merge against what each account looked like at the last sync. A change on one
  side is copied. If both sides changed a file, the newest keeps its name and the older one is kept
  next to it as `<name>--from-<account>.md` with a line in `MEMORY.md`; `MEMORY.md` itself becomes a
  union of both sets of lines. Nothing is overwritten without a copy in `~/.memory-os/.backup/`.
- A file you delete in one account is deleted in the others (after a backup). A whole account,
  projects folder or memory folder that is simply missing is never read as a deletion.
- Once joined, it syncs by itself when the picker opens, when you choose an account, and at the start
  of every Claude session (through the memory-os hook, silently). Without `join`, nothing is shared
  between accounts. `memory unjoin` stops it and keeps every copy.
- `memory join` and `memory sync` warn about projects whose `MEMORY.md` is over 200 lines or 25KB:
  Claude only loads that much of it at session start.
- Memory a session writes reaches the other accounts at the next sync, not instantly.

Your `~/.memory-os/memory/` is never overwritten or deleted by us, including by uninstall. A
memory-os file you edited by hand is saved under `~/.memory-os/.backup/` before it is replaced.
Details: [memory-os/README.md](memory-os/README.md).

## Privacy

- Local only: no network calls, no telemetry. `update` is the one command that goes online, and
  only when you run it.
- Credentials are never read or copied. The engine reads each account's `.claude.json` only to show
  who is signed in and its usage.
- The account list lives in `~/.claude-accounts/profiles.json` on your machine, not in any repo.
- The private memory tier stays on your machine; `memory-os check` helps keep the shared tier clean.

## Updating

```bash
claude-accounts update
```

This follows how you installed: `brew upgrade claude-accounts`, an `npm install -g` of the latest
release, or re-running the install script. Homebrew and npm users can also upgrade the usual way;
the next time you open the picker it notices the new version and refreshes its own files. In the
picker, press `u` (or choose **update** in settings): it runs the update, waits for enter, and
reopens the picker on the new version. Opening the picker never goes online by itself.

## Uninstalling

```bash
claude-accounts uninstall            # asks first
claude-accounts uninstall -y         # no questions
claude-accounts uninstall --purge    # also deletes the ~/.claude-<name> account folders
```

This removes the shell block, the memory-os hooks and links, the `~/.local/bin` links and
`~/.claude-accounts`. Account folders are kept unless you pass `--purge` or say yes. Your default
`~/.claude`, if it is still in the list, is deleted only if you ask for `--purge` **and** then type a
separate confirmation; it is never deleted by a script. Before deleting any account, its memory is
saved into `~/.memory-os/memory/projects/`. `~/.memory-os/memory` is always kept, and
the command tells you where it is. To drop the package too: `brew uninstall claude-accounts` or
`npm rm -g claude-accounts`.

## Repository layout

| path | what |
|---|---|
| `acctinfo.js`, `lib/` | the picker and account engine (Node) |
| `switcher.sh`, `switcher.ps1` | thin shell functions around the engine |
| `setup.js` | installer and manager (`claude-accounts`) |
| `install.sh`, `install.ps1` | one-line installers; they download the latest release |
| `memory-os/` | memory-os: CLI, templates, spec. Shipped inside this package |
| `packaging/` | the Homebrew formula template and the release helper scripts |
| `site/` | the download page (GitHub Pages) |
| `test/picker`, `test/install` | tests: `node test/picker/run.js`, `node test/install/run.js` |
| `.github/workflows/` | `ci`, `release`, `pages` |

## How releases work

Nothing to do by hand. Every push to `main` that changes shipped files runs CI on Linux, macOS and
Windows, and when it passes the `release` workflow:

1. picks the version: `package.json`'s if it is higher than the latest `v*` tag, otherwise the latest
   tag plus one patch (re-running on a released commit reuses its version);
2. packs the tarball with that version stamped in (nothing is committed back to `main`);
3. creates the tag and GitHub release with `claude-accounts.tgz` (what the npm and script
   installers fetch) and `claude-accounts-<version>.tgz` (what Homebrew pins by hash);
4. regenerates the formula from `packaging/homebrew/claude-accounts.rb.tmpl` and pushes it to the
   `edunascimentt/homebrew-tap` repo.

Then the `pages` workflow redeploys `site/` with the new version number. To release a bigger version,
raise `version` in `package.json`. One-time setup: a deploy key with write access on the tap repo
saved as the secret `TAP_DEPLOY_KEY`, and Settings > Pages > Source set to GitHub Actions.

## License

MIT
