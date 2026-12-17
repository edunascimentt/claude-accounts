# memory-os

Two-tier persistent memory for [Claude Code](https://claude.com/claude-code), split by
**who is allowed to read it**.

|  | **Global tier** | **Project tier** |
|---|---|---|
| where | `~/.memory-os/memory/` | `<repo>/.claude/_memory/` |
| scope | you, everywhere | one repo |
| audience | private — you only | shared — the whole team |
| travels by | your machine (never committed) | the repo's own git |
| holds | who you are, how you work, your accounts | how this codebase works |

Claude reads both at the start of a session and answers like it already knows the context.
Because the project tier is committed, your teammates get the same memory when they clone —
without ever seeing anything personal about you.

## Install

memory-os is part of [claude-accounts](https://github.com/edunascimentt/claude-accounts).
Installing that installs this, by any of its channels:

```bash
brew install edunascimentt/tap/claude-accounts && claude-accounts
# or
npm i -g https://github.com/edunascimentt/claude-accounts/releases/latest/download/claude-accounts.tgz && claude-accounts
# or
curl -fsSL https://raw.githubusercontent.com/edunascimentt/claude-accounts/main/install.sh | bash
```

The `claude-accounts` step copies the memory-os files to `~/.memory-os/`, creates your
private `memory/` from the templates **only if it does not exist**, puts `memory-os` in
`~/.local/bin`, links the store into each Claude account's config dir, and adds a
`SessionStart` hook to each account's `settings.json`. That hook only prints a pointer to
your memory for Claude; it sends nothing anywhere. Re-running is safe: your `memory/` is never
overwritten, and a system file you edited is saved to `~/.memory-os/.backup/<time>/` before
it is replaced.

- Opt out: `claude-accounts install --no-memory` (remembered, so updates respect it).
  Turn it on later with `claude-accounts memory install`, off with `claude-accounts memory off`.
- Needs `bash`. `python3` is needed for `init` and `accounts`. Without bash the install carries
  on and says so. Native Windows is skipped (symlinks and bash); use WSL.
- Coming from the old standalone `memory-os` repo? `~/.memory-os` may be a git clone with
  your private `memory/` inside (even nested git repos). That is fine: `memory/` and `.git`
  are never touched, and from now on updates come through claude-accounts.

Then say who you are:

```bash
$EDITOR ~/.memory-os/memory/me.md
```

## Add it to a project

```bash
cd <repo>
memory-os init
```

Creates `.claude/_memory/` from the templates and appends a pointer block to the repo's
`CLAUDE.md` so every session picks it up. Existing files are never overwritten. Fill in
`project.md` first — it orients every other answer about that repo. Commit it like any
other file; your teammates just clone and have it.

## When a teammate opens the repo

`init` also commits a `SessionStart` hook. When someone clones the repo and starts a
Claude Code session, it checks whether *their* machine has memory-os and, if it doesn't,
prints a short notice with the install command — and tells Claude that only the project
tier exists here, so it doesn't go hunting for a global tier that isn't there.

Nothing is blocked and nothing is installed for them; the project memory works on its own.
Once they install, the notice stops appearing.

The check lives in `.claude/memory-os-check.sh` — about 30 lines that test for a file and
print a message. Worth knowing: a committed hook is code that runs on your teammates'
machines at session start, so keep that file readable and review it in PRs like any other
script. To opt out, run `memory-os init --no-hook`, or delete the script plus the
`SessionStart` entry in `.claude/settings.json`.

## Before you share a repo

```bash
memory-os check
```

Greps the shared tier for emails, absolute home paths, and credential-shaped strings.
It catches patterns, not judgment — org IDs, dashboard URLs and client names still need
your eyes on `facts.md` and `people.md`.

## Commands

| | |
|---|---|
| `memory-os init [dir]` | add the shared project tier to a repo (`--no-hook` to skip the notice) |
| `memory-os check [dir]` | scan the project tier for personal data |
| `memory-os accounts` | list your Claude accounts, sync `memory/accounts.md` |
| `memory-os link` | symlink the store into every Claude account config dir |
| `memory-os wire-accounts` | add the SessionStart hook to every account's settings |
| `memory-os unwire-accounts` | remove it again — run before deleting `~/.memory-os` |
| `memory-os status` | store location, active account, linked accounts, this repo's tier |
| `memory-os update` | update claude-accounts and memory-os together — never touches your memory |
| `memory-os session` | hook payload — self-heals the link, syncs joined memories, points the model at memory |

## Multiple accounts

If you run Claude Code from more than one account (different logins, one person),
each account gets its own `CLAUDE_CONFIG_DIR` and would otherwise get its own amnesia.
memory-os lives outside all of them at `~/.memory-os/` and is symlinked into each, so
every account reads and writes **one** memory and treats you as **one** person.

It integrates with [claude-accounts](https://github.com/edunascimentt/claude-accounts),
which switches accounts by exporting `CLAUDE_CONFIG_DIR`:

- **The registry is the source of truth.** No account has to be called `personal`, and the
  default one (`~/.claude`) may be removed from the list; it is recognised by its directory.
  `link`, `status` and `accounts` read
  `~/.claude-accounts/profiles.json` and report drift both ways — a profile whose directory
  is gone, a directory nobody registered. Without a registry it falls back to globbing
  `~/.claude*` (never `~/.claude-shared`), so memory-os still works standalone.
- **`memory-os accounts`** lists your accounts, marks the active one, and regenerates the
  registry table in `memory/accounts.md`. The `login` and `purpose` columns you fill by hand
  survive every sync.
- **New accounts wire themselves.** `install.sh` adds a `SessionStart` hook to each account's
  `settings.json`, and `claude-add` copies `settings.json` into every account it creates — so
  a new account inherits the hook, and its first session self-heals its own symlink. Nothing
  to remember after adding an account.
- **The hook also carries the memory pointer.** claude-accounts deliberately does *not* copy
  `CLAUDE.md` into a new account (it would drag your personal instructions along), so a fresh
  account has nothing telling Claude where your memory lives. The hook injects that as session
  context instead: where the global tier is, which account is active, and that every account
  is the same person.

Run `memory-os wire-accounts` to (re)install the hook, `memory-os link` to (re)create the
symlinks. Both are idempotent.

**Per-project memories from every account.** Claude Code also keeps its own automatic memory inside
each account (`projects/<project>/memory/`). `claude-accounts memory join` merges those, from every
account on disk, into `~/.memory-os/memory/projects/<project>/` and writes them back to all registered
accounts as real files (links would make Claude ask permission on every access). The session hook
tells Claude that folder holds them. Deleting an account first saves its memories there. Details and
the merge rules: the claude-accounts README.

Account-specific facts — which login, which plan — go in `memory/accounts.md`, never in
`me.md`, and never in a project tier.

## Layout

```
~/.memory-os/
├── CLAUDE.md              the spec Claude reads
├── install.sh             hands over to `claude-accounts memory install`
├── bin/memory-os
├── templates/
│   ├── global/            scaffold for the private tier
│   └── project/           scaffold for the shared tier + the CLAUDE.md pointer
└── memory/                YOUR private global memory, never pushed or overwritten
    └── projects/          per-project memories of every account (after `memory join`)
```

The `memory/` directory is private and never shipped: the package contains the system, not
somebody's memories. If you want your private tier backed up, put it in a **separate
private** repo.

## Uninstall

```bash
claude-accounts uninstall        # removes the hooks, links and ~/.local/bin/memory-os
claude-accounts memory off       # just memory-os, keep claude-accounts
```

Both always keep `~/.memory-os/memory/` (your private memory) and tell you where it is. Delete
that folder by hand if you really want the memory gone. The hook command is guarded
(`|| true`), so a leftover entry never breaks a session.

Project tiers live inside their own repos and are unaffected. To drop one, delete that
repo's `.claude/_memory/`, `.claude/memory-os-check.sh`, and the `SessionStart` entry in
its `.claude/settings.json`.

## License

MIT
