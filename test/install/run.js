#!/usr/bin/env node
// Install, memory-os and release-script tests. No dependencies.
//   node test/install/run.js
//
// Every run of the code under test uses a throwaway HOME. A stub `claude` is first on PATH
// (the macOS Keychain is not scoped by HOME, so the real binary must never run).
'use strict';
// Keep git from running background maintenance in the fixtures: it would change files mid-test.
Object.assign(process.env, { GIT_CONFIG_COUNT: '2', GIT_CONFIG_KEY_0: 'maintenance.auto', GIT_CONFIG_VALUE_0: 'false',
  GIT_CONFIG_KEY_1: 'gc.auto', GIT_CONFIG_VALUE_1: '0' });
const fs = require('fs');
const os = require('os');
const path = require('path');
const cp = require('child_process');
const crypto = require('crypto');
const assert = require('assert');

const ROOT = path.join(__dirname, '..', '..');
const SETUP = path.join(ROOT, 'setup.js');
const WIN = process.platform === 'win32';
const have = (c) => { try { return cp.spawnSync(c, ['--version'], { stdio: 'ignore' }).status === 0; } catch (_) { return false; } };
const HAVE_BASH = !WIN && have('bash');
const HAVE_PY = have('python3');

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'ca-install-test-'));
const stubDir = path.join(scratch, 'stub');
fs.mkdirSync(stubDir);
const MARK = path.join(scratch, 'claude-was-run');
if (!WIN) {
  fs.writeFileSync(path.join(stubDir, 'claude'), `#!/bin/sh\necho ran >> "${MARK}"\nexit 99\n`, { mode: 0o755 });
}

let n = 0;
function newHome() {
  const h = path.join(scratch, 'home' + (++n));
  fs.mkdirSync(h, { recursive: true });
  return fs.realpathSync(h);
}
function envFor(home, extra) {
  const e = Object.assign({}, process.env, {
    HOME: home, USERPROFILE: home, SHELL: '/bin/bash', NO_COLOR: '1',
    PATH: stubDir + path.delimiter + process.env.PATH,
    GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: path.join(home, '.gitconfig-none'),
    GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@example.com', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@example.com',
    npm_config_cache: path.join(scratch, 'npm-cache'),
  }, extra || {});
  delete e.CLAUDE_CONFIG_DIR;
  delete e.CA_COLUMNS;
  if (extra && extra.CA_COLUMNS) e.CA_COLUMNS = extra.CA_COLUMNS;
  return e;
}
function setup(home, args, extra) {
  const r = cp.spawnSync(process.execPath, [SETUP, ...args], { env: envFor(home, extra), input: '', encoding: 'utf8' });
  return { code: r.status, out: (r.stdout || '') + (r.stderr || ''), stdout: r.stdout || '' };
}
const installedSetup = (home, args, extra) => {
  const r = cp.spawnSync(process.execPath, [path.join(home, '.claude-accounts', 'setup.js'), ...args], { env: envFor(home, extra), input: '', encoding: 'utf8' });
  return { code: r.status, out: (r.stdout || '') + (r.stderr || '') };
};

// A fingerprint of a directory tree (files, symlink targets, empty dirs), .git included.
function tree(dir) {
  const res = [];
  (function walk(d, rel) {
    for (const e of fs.readdirSync(d, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
      const p = path.join(d, e.name), r = rel + '/' + e.name;
      if (r === '/AppData') continue;   // PowerShell keeps its own startup cache there
      if (e.isSymbolicLink()) res.push(`L ${r} ${fs.readlinkSync(p)}`);
      else if (e.isDirectory()) { res.push(`D ${r}`); walk(p, r); }
      else res.push(`F ${r} ${crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex')}`);
    }
  })(dir, '');
  return res.join('\n');
}
const read = (p) => fs.readFileSync(p, 'utf8');
const exists = (p) => { try { fs.lstatSync(p); return true; } catch (_) { return false; } };
const jread = (p) => JSON.parse(read(p));
const HOOK = '"$HOME/.memory-os/bin/memory-os" session 2>/dev/null || true';
const hasHook = (settings) => JSON.stringify(settings).includes('memory-os/bin/memory-os');

function write(p, s) { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, s); }
function makeAccount(home, name, settings) {
  const d = path.join(home, name);
  fs.mkdirSync(d, { recursive: true });
  if (settings) write(path.join(d, 'settings.json'), JSON.stringify(settings, null, 2));
  return d;
}
const USER_HOOK = { hooks: { SessionStart: [{ hooks: [{ type: 'command', command: 'echo mine' }] }] }, theme: 'dark' };

const tests = [];
const test = (name, fn, skip) => tests.push({ name, fn, skip });

// ── tests ───────────────────────────────────────────────────────

test('fresh install: engine, registry, manifest, memory-os, hook', () => {
  const home = newHome();
  makeAccount(home, '.claude', USER_HOOK);
  write(path.join(home, '.claude.json'), '{}');
  makeAccount(home, '.claude-work');
  makeAccount(home, '.claude-shared');                    // not an account
  const r = setup(home, ['install', '-y']);
  assert.strictEqual(r.code, 0, r.out);
  const ca = path.join(home, '.claude-accounts');
  for (const f of ['acctinfo.js', 'setup.js', 'switcher.sh', 'switcher.ps1', 'package.json', 'config.json', 'config.sh', 'profiles.json', 'manifest.json']) {
    assert.ok(exists(path.join(ca, f)), 'missing ' + f);
  }
  const reg = jread(path.join(ca, 'profiles.json'));
  assert.deepStrictEqual(reg.profiles.map(p => p.key).sort(), ['personal', 'work']);
  assert.ok(!reg.profiles.some(p => /shared|accounts/.test(p.key)), 'shared dir registered');
  const man = jread(path.join(ca, 'manifest.json'));
  assert.strictEqual(man.version, jread(path.join(ROOT, 'package.json')).version);
  assert.strictEqual(man.channel, 'source');
  assert.strictEqual(fs.realpathSync(man.source), fs.realpathSync(ROOT));
  assert.ok(/rc|\.zshrc|\.bashrc/.test(r.out) || exists(path.join(home, '.bashrc')));
  assert.ok(/SessionStart hook/.test(r.out) || WIN, 'must say plainly that a hook is added');
  assert.ok(/--no-memory/.test(r.out) || WIN, 'must mention the opt-out');
  if (WIN) { assert.ok(!exists(path.join(home, '.memory-os')), 'no memory-os on Windows'); return; }
  const mem = path.join(home, '.memory-os');
  assert.ok(exists(path.join(mem, 'bin', 'memory-os')));
  assert.ok(fs.statSync(path.join(mem, 'bin', 'memory-os')).mode & 0o100, 'memory-os not executable');
  for (const f of ['CLAUDE.md', 'README.md', 'LICENSE', 'install.sh', 'templates/global/me.md', 'templates/project/memory-os-check.sh']) assert.ok(exists(path.join(mem, f)), 'missing ' + f);
  assert.ok(exists(path.join(mem, 'memory', 'me.md')) && exists(path.join(mem, 'memory', 'journal', 'log.md')), 'memory not seeded');
  assert.strictEqual(fs.realpathSync(path.join(home, '.local', 'bin', 'memory-os')), fs.realpathSync(path.join(mem, 'bin', 'memory-os')));
  for (const d of ['.claude', '.claude-work']) {
    assert.strictEqual(fs.realpathSync(path.join(home, d, 'memory-os')), fs.realpathSync(mem), d + ' not linked');
  }
  const s = jread(path.join(home, '.claude', 'settings.json'));
  assert.strictEqual(s.theme, 'dark', 'user setting lost');
  assert.ok(JSON.stringify(s).includes('echo mine'), 'user hook lost');
  assert.ok(JSON.stringify(s).includes(JSON.stringify(HOOK).slice(1, -1)), 'hook command changed');
  assert.strictEqual(s.hooks.SessionStart.length, 2);
  assert.ok(!exists(path.join(home, '.claude-shared', 'memory-os')), 'linked the shared dir');
  // the hook command must run, as installed on users' machines
  if (HAVE_BASH) {
    const h = cp.spawnSync('bash', ['-c', HOOK], { env: envFor(home), encoding: 'utf8' });
    const j = JSON.parse(h.stdout);
    assert.ok(j.hookSpecificOutput.additionalContext.includes('.memory-os/memory'), 'hook payload');
  }
  assert.ok(!exists(MARK), 'the real claude ran');
});

test('re-running install changes nothing (idempotent)', () => {
  const home = newHome();
  makeAccount(home, '.claude', USER_HOOK);
  setup(home, ['install', '-y']);
  const before = tree(home);
  const r = setup(home, ['install', '-y']);
  assert.strictEqual(r.code, 0, r.out);
  assert.strictEqual(tree(home).replace(/F \/\.claude-accounts\/manifest\.json \w+\n?/, ''), before.replace(/F \/\.claude-accounts\/manifest\.json \w+\n?/, ''));
  if (!WIN) assert.strictEqual(jread(path.join(home, '.claude', 'settings.json')).hooks.SessionStart.length, 2);
});

test('--no-memory: nothing of memory-os, and sync/install respect it', () => {
  const home = newHome();
  makeAccount(home, '.claude', USER_HOOK);
  let r = setup(home, ['install', '--no-memory', '-y']);
  assert.strictEqual(r.code, 0, r.out);
  assert.ok(!exists(path.join(home, '.memory-os')));
  assert.ok(!exists(path.join(home, '.local', 'bin', 'memory-os')));
  assert.ok(!hasHook(jread(path.join(home, '.claude', 'settings.json'))));
  assert.ok(!exists(path.join(home, '.claude', 'memory-os')));
  assert.strictEqual(jread(path.join(home, '.claude-accounts', 'config.json')).memory, false);
  r = installedSetup(home, ['sync', '--quiet']);
  assert.strictEqual(r.code, 0, r.out);
  assert.strictEqual(r.out.trim(), '', '--quiet must print nothing');
  assert.ok(!exists(path.join(home, '.memory-os')), 'sync created memory-os');
  r = setup(home, ['install', '-y']);                       // plain re-install keeps the choice
  assert.ok(!exists(path.join(home, '.memory-os')), 'install forgot --no-memory');
  if (!WIN) {
    r = setup(home, ['memory', 'install']);                 // explicit opt-in
    assert.strictEqual(r.code, 0, r.out);
    assert.ok(exists(path.join(home, '.memory-os', 'bin', 'memory-os')));
    assert.ok(hasHook(jread(path.join(home, '.claude', 'settings.json'))));
  }
});

test('upgrade over a v1 layout keeps registry and config', () => {
  const home = newHome();
  const ca = path.join(home, '.claude-accounts');
  makeAccount(home, '.claude');
  makeAccount(home, '.claude-work');
  write(path.join(ca, 'acctinfo.js'), '// v1 engine\n');
  write(path.join(ca, 'switcher.sh'), '# v1 switcher\n');
  const regText = JSON.stringify({ profiles: [{ key: 'personal', label: 'personal', dir: 'DEFAULT' }, { key: 'work', label: 'Work', dir: path.join(home, '.claude-work') }] }, null, 2);
  write(path.join(ca, 'profiles.json'), regText);
  write(path.join(ca, 'config.json'), JSON.stringify({ command: 'cc', overrideClaude: false, window: '7d' }));
  write(path.join(home, '.bashrc'), 'export A=1\n\n# ===== Claude account switcher (edunascimentt.dev) =====\nsource old\n# ===== end account switcher =====\n');
  const r = setup(home, ['install', '-y']);
  assert.strictEqual(r.code, 0, r.out);
  assert.strictEqual(read(path.join(ca, 'profiles.json')), regText, 'registry changed');
  const cfg = jread(path.join(ca, 'config.json'));
  assert.strictEqual(cfg.command, 'cc');
  assert.strictEqual(cfg.window, '7d');
  assert.strictEqual(read(path.join(ca, 'acctinfo.js')), read(path.join(ROOT, 'acctinfo.js')));
  assert.ok(/CA_CMD='cc'/.test(read(path.join(ca, 'config.sh'))));
  const rc = read(path.join(home, '.bashrc'));
  assert.ok(rc.includes('export A=1'));
  assert.strictEqual((rc.match(/Claude account switcher/g) || []).length, 1, 'rc block duplicated');
  assert.ok(!rc.includes('source old'));
  assert.ok(exists(path.join(ca, 'manifest.json')), 'manifest missing');
  assert.ok(!exists(MARK));
});

test('upgrade over a git-clone ~/.memory-os: memory/ and .git untouched, edits backed up', () => {
  const home = newHome();
  const mem = path.join(home, '.memory-os');
  const git = (cwd, ...a) => { const r = cp.spawnSync('git', ['-c', 'commit.gpgsign=false', ...a], { cwd, env: envFor(home), encoding: 'utf8' }); assert.strictEqual(r.status, 0, r.stderr); };
  write(path.join(mem, 'bin', 'memory-os'), '#!/usr/bin/env bash\necho old\n');
  write(path.join(mem, 'CLAUDE.md'), 'old spec\n');
  write(path.join(mem, 'README.md'), 'old readme\n');
  write(path.join(mem, 'install.sh'), '#!/bin/sh\necho old\n');
  write(path.join(mem, 'templates', 'global', 'me.md'), 'old template\n');
  write(path.join(mem, '.gitignore'), '/memory/\n');
  git(mem, 'init', '-q');
  git(mem, 'add', '-A');
  git(mem, 'commit', '-q', '-m', 'old');
  write(path.join(mem, 'README.md'), 'my own README edits\n');          // local modification
  // private memory, with a nested git repo and a binary file
  write(path.join(mem, 'memory', 'me.md'), 'I am private\n');
  write(path.join(mem, 'memory', 'journal', 'log.md'), '2026-01-01 a day\n');
  write(path.join(mem, 'memory', 'proj', 'notes.md'), 'nested repo\n');
  git(path.join(mem, 'memory', 'proj'), 'init', '-q');
  git(path.join(mem, 'memory', 'proj'), 'add', '-A');
  git(path.join(mem, 'memory', 'proj'), 'commit', '-q', '-m', 'n');
  fs.writeFileSync(path.join(mem, 'memory', 'blob.bin'), Buffer.from([0, 1, 2, 255, 254, 0]));
  makeAccount(home, '.claude', USER_HOOK);

  const memBefore = tree(path.join(mem, 'memory'));
  const gitBefore = tree(path.join(mem, '.git'));
  const r = setup(home, ['install', '-y']);
  assert.strictEqual(r.code, 0, r.out);
  if (WIN) return;
  assert.strictEqual(tree(path.join(mem, 'memory')), memBefore, 'memory/ changed');
  assert.strictEqual(tree(path.join(mem, '.git')), gitBefore, '.git changed');
  const bk = path.join(mem, '.backup');
  const stamps = fs.readdirSync(bk);
  assert.strictEqual(stamps.length, 1);
  assert.strictEqual(read(path.join(bk, stamps[0], 'README.md')), 'my own README edits\n');
  assert.deepStrictEqual(fs.readdirSync(path.join(bk, stamps[0])), ['README.md'], 'pristine files must not be backed up');
  assert.strictEqual(read(path.join(mem, 'README.md')), read(path.join(ROOT, 'memory-os', 'README.md')));
  assert.strictEqual(read(path.join(mem, 'bin', 'memory-os')), read(path.join(ROOT, 'memory-os', 'bin', 'memory-os')));
  assert.strictEqual(read(path.join(mem, 'CLAUDE.md')), read(path.join(ROOT, 'memory-os', 'CLAUDE.md')));
  assert.ok(hasHook(jread(path.join(home, '.claude', 'settings.json'))));
  // second run: nothing to back up, memory still identical
  setup(home, ['sync']);
  assert.strictEqual(fs.readdirSync(bk).length, 1);
  assert.strictEqual(tree(path.join(mem, 'memory')), memBefore);
});

test('a removed DEFAULT is never resurrected; an empty list stays empty', () => {
  const home = newHome();
  makeAccount(home, '.claude', USER_HOOK);
  write(path.join(home, '.claude.json'), '{}');
  makeAccount(home, '.claude-work');
  const ca = path.join(home, '.claude-accounts');
  const regText = JSON.stringify({ primary: 'work', profiles: [{ key: 'work', label: 'work', dir: path.join(home, '.claude-work') }] }, null, 2);
  write(path.join(ca, 'profiles.json'), regText);
  const settingsBefore = read(path.join(home, '.claude', 'settings.json'));
  for (const args of [['install', '-y'], ['install', '-y'], ['sync'], ['sync', '--quiet']]) {
    const r = (args[0] === 'sync' ? installedSetup : setup)(home, args);
    assert.strictEqual(r.code, 0, r.out);
    assert.strictEqual(read(path.join(ca, 'profiles.json')), regText, `${args.join(' ')} changed the registry`);
  }
  if (!WIN) {
    assert.strictEqual(read(path.join(home, '.claude', 'settings.json')), settingsBefore, 'touched the unregistered default account');
    assert.ok(!exists(path.join(home, '.claude', 'memory-os')));
    assert.ok(hasHook(jread(path.join(home, '.claude-work', 'settings.json'))), 'registered account not wired');
  }
  // empty list
  const h2 = newHome();
  makeAccount(h2, '.claude');
  write(path.join(h2, '.claude-accounts', 'profiles.json'), '{"profiles":[]}');
  setup(h2, ['install', '-y']);
  installedSetup(h2, ['sync']);
  assert.deepStrictEqual(jread(path.join(h2, '.claude-accounts', 'profiles.json')), { profiles: [] });
  const st = installedSetup(h2, ['status']);
  assert.strictEqual(st.code, 0, st.out);
  assert.ok(/0 accounts/.test(st.out), st.out);
});

test('uninstall keeps memory, removes hooks, links, command link, rc blocks', () => {
  const home = newHome();
  makeAccount(home, '.claude', USER_HOOK);
  makeAccount(home, '.claude-work');
  setup(home, ['install', '-y']);
  const mem = path.join(home, '.memory-os');
  if (!WIN) write(path.join(mem, 'memory', 'me.md'), 'precious\n');
  const memBefore = WIN ? '' : tree(path.join(mem, 'memory'));
  const r = installedSetup(home, ['uninstall', '-y']);
  assert.strictEqual(r.code, 0, r.out);
  assert.ok(!exists(path.join(home, '.claude-accounts')), 'engine dir left');
  for (const rc of ['.bashrc', '.zshrc']) if (exists(path.join(home, rc))) assert.ok(!/Claude account switcher/.test(read(path.join(home, rc))), rc);
  assert.ok(exists(path.join(home, '.claude-work')), 'account dir deleted without --purge');
  if (WIN) return;
  const s = jread(path.join(home, '.claude', 'settings.json'));
  assert.ok(!hasHook(s), 'hook left behind');
  assert.ok(JSON.stringify(s).includes('echo mine') && s.theme === 'dark', 'user settings damaged');
  assert.ok(!exists(path.join(home, '.claude', 'memory-os')) && !exists(path.join(home, '.claude-work', 'memory-os')));
  assert.ok(!exists(path.join(home, '.local', 'bin', 'memory-os')));
  assert.strictEqual(tree(path.join(mem, 'memory')), memBefore, 'memory changed');
  assert.ok(r.out.includes(path.join(mem, 'memory').replace(home, '~')), 'must say where memory is: ' + r.out);
  assert.ok(!exists(path.join(mem, 'bin')), 'system files of our own copy should go');
});

test('uninstall --purge deletes account dirs but never the default non-interactively', () => {
  const home = newHome();
  makeAccount(home, '.claude', USER_HOOK);
  write(path.join(home, '.claude.json'), '{"keep":1}');
  makeAccount(home, '.claude-work', { x: 1 });
  setup(home, ['install', '-y']);
  const r = installedSetup(home, ['uninstall', '--purge']);
  assert.strictEqual(r.code, 0, r.out);
  assert.ok(!exists(path.join(home, '.claude-work')), 'work dir should be purged');
  assert.ok(exists(path.join(home, '.claude', 'settings.json')) && exists(path.join(home, '.claude.json')), 'DEFAULT deleted without confirmation');
  assert.ok(/default account/.test(r.out), r.out);
  assert.ok(!exists(path.join(home, '.claude-accounts')));
});

test('output fits a 40-column terminal', () => {
  const home = newHome();
  makeAccount(home, '.claude', USER_HOOK);
  makeAccount(home, '.claude-a-rather-long-account-name');
  const outs = [];
  outs.push(setup(home, ['install', '-y'], { CA_COLUMNS: '40' }).out);
  outs.push(setup(home, ['status'], { CA_COLUMNS: '40' }).out);
  outs.push(installedSetup(home, ['sync'], { CA_COLUMNS: '40' }).out);
  outs.push(installedSetup(home, ['uninstall', '-y'], { CA_COLUMNS: '40' }).out);
  for (const o of outs) for (const l of o.split('\n')) assert.ok([...l].length <= 40, `line too wide (${[...l].length}): ${l}`);
  // and a wide terminal still draws the box
  const h2 = newHome();
  assert.ok(/╭/.test(setup(h2, ['install', '-y'], { CA_COLUMNS: '100' }).out));
});

test('restore wraps the engine verbs', () => {
  const home = newHome();
  makeAccount(home, '.claude');
  setup(home, ['install', '-y']);
  const engine = read(path.join(ROOT, 'acctinfo.js'));
  makeAccount(home, '.claude-gone');
  write(path.join(home, '.claude-gone', '.claude.json'), '{}');
  let r = installedSetup(home, ['restore']);
  assert.strictEqual(r.code, 0, r.out);
  assert.ok(/gone/.test(r.out), r.out);
  r = installedSetup(home, ['restore', 'gone']);
  assert.strictEqual(r.code, 0, r.out);
  assert.ok(jread(path.join(home, '.claude-accounts', 'profiles.json')).profiles.some(p => p.key === 'gone'));
});

test('piped install.sh against a local tarball, then upgrade in place', () => {
  const home = newHome();
  makeAccount(home, '.claude', USER_HOOK);
  const dest = path.join(scratch, 'pack');
  fs.mkdirSync(dest, { recursive: true });
  const pk = cp.spawnSync('npm', ['pack', '--ignore-scripts', '--pack-destination', dest], { cwd: ROOT, env: envFor(home), encoding: 'utf8' });
  assert.strictEqual(pk.status, 0, pk.stderr);
  const tgz = path.join(dest, fs.readdirSync(dest).find(f => f.endsWith('.tgz')));
  const sh = fs.readFileSync(path.join(ROOT, 'install.sh'));
  const share = path.join(home, '.local', 'share', 'claude-accounts');
  for (let i = 0; i < 2; i++) {
    const r = cp.spawnSync('bash', ['-s', '--', '-y'], {
      env: envFor(home, { CLAUDE_ACCOUNTS_TARBALL_URL: 'file://' + tgz, CLAUDE_ACCOUNTS_NO_TTY: '1' }),
      input: sh, encoding: 'utf8', detached: true,
    });
    assert.strictEqual(r.status, 0, r.stdout + r.stderr);
    assert.ok(exists(path.join(share, 'setup.js')) && exists(path.join(share, 'memory-os', 'bin', 'memory-os')));
    assert.strictEqual(fs.realpathSync(path.join(home, '.local', 'bin', 'claude-accounts')), fs.realpathSync(path.join(share, 'setup.js')));
    const man = jread(path.join(home, '.claude-accounts', 'manifest.json'));
    assert.strictEqual(man.channel, 'script');
    assert.strictEqual(fs.realpathSync(man.source), fs.realpathSync(share));
    assert.ok(exists(path.join(home, '.memory-os', 'bin', 'memory-os')));
    assert.deepStrictEqual(fs.readdirSync(path.join(home, '.local', 'share')), ['claude-accounts'], 'temp dirs left behind');
  }
  // `update` for the script channel goes through install.sh --sync; check the sync mode directly
  const r = cp.spawnSync('bash', ['-s', '--', '--sync'], {
    env: envFor(home, { CLAUDE_ACCOUNTS_TARBALL_URL: 'file://' + tgz }), input: sh, encoding: 'utf8', detached: true,
  });
  assert.strictEqual(r.status, 0, r.stdout + r.stderr);
  // a bad download must leave the working copy alone
  const before = tree(share);
  fs.writeFileSync(path.join(scratch, 'bad.tgz'), 'not a tarball');
  const bad = cp.spawnSync('bash', ['-s', '--', '-y'], {
    env: envFor(home, { CLAUDE_ACCOUNTS_TARBALL_URL: 'file://' + path.join(scratch, 'bad.tgz'), CLAUDE_ACCOUNTS_NO_TTY: '1' }), input: sh, encoding: 'utf8', detached: true,
  });
  assert.notStrictEqual(bad.status, 0);
  assert.strictEqual(tree(share), before, 'a failed download damaged the install');
  const un = installedSetup(home, ['uninstall', '-y']);
  assert.strictEqual(un.code, 0, un.out);
  assert.ok(!exists(share) && !exists(path.join(home, '.local', 'bin', 'claude-accounts')), 'script channel not cleaned up');
}, !HAVE_BASH || !have('npm') || !have('curl'));

test('install.sh from a checkout does not download', () => {
  const home = newHome();
  const r = cp.spawnSync('bash', [path.join(ROOT, 'install.sh'), '-y'], {
    env: envFor(home, { CLAUDE_ACCOUNTS_TARBALL_URL: 'file:///nonexistent.tgz' }), encoding: 'utf8', detached: true,
  });
  assert.strictEqual(r.status, 0, r.stdout + r.stderr);
  assert.strictEqual(jread(path.join(home, '.claude-accounts', 'manifest.json')).channel, 'source');
}, !HAVE_BASH);

test('channel detection', () => {
  const { detectChannel } = require(SETUP);
  const home = newHome();
  const mk = (p) => { fs.mkdirSync(p, { recursive: true }); return p; };
  assert.deepStrictEqual(detectChannel(mk(path.join(scratch, 'brew', 'Cellar', 'claude-accounts', '2.0.0', 'libexec')), home),
    { channel: 'brew', source: path.join(fs.realpathSync(scratch), 'brew', 'opt', 'claude-accounts', 'libexec') });
  assert.deepStrictEqual(detectChannel(mk(path.join(scratch, 'g', 'lib', 'node_modules', 'claude-accounts')), home).channel, 'npm');
  assert.strictEqual(detectChannel(mk(path.join(scratch, '.npm', '_npx', 'abc', 'node_modules', 'claude-accounts')), home).source, null);
  assert.strictEqual(detectChannel(mk(path.join(home, '.local', 'share', 'claude-accounts')), home).channel, 'script');
  assert.strictEqual(detectChannel(mk(path.join(home, '.claude-accounts')), home), null);
  assert.strictEqual(detectChannel(mk(path.join(scratch, 'checkout')), home).channel, 'source');
});

test('hook merge helpers keep other hooks', () => {
  const { wireHook, unwireHook } = require(SETUP);
  const d = path.join(scratch, 'hookdir');
  write(path.join(d, 'settings.json'), JSON.stringify({ hooks: { SessionStart: [{ hooks: [{ type: 'command', command: 'echo a' }] }], Stop: [] } }));
  assert.strictEqual(wireHook(d), 'added');
  assert.strictEqual(wireHook(d), 'present');
  assert.strictEqual(unwireHook(d), 'removed');
  assert.deepStrictEqual(jread(path.join(d, 'settings.json')).hooks.SessionStart, [{ hooks: [{ type: 'command', command: 'echo a' }] }]);
  write(path.join(d, 'settings.json'), '{ nope');
  assert.strictEqual(wireHook(d), 'invalid');
  assert.strictEqual(read(path.join(d, 'settings.json')), '{ nope');
});

test('memory-os works without a `personal` account and skips .claude-shared', () => {
  const home = newHome();
  makeAccount(home, '.claude');
  makeAccount(home, '.claude-work');
  makeAccount(home, '.claude-shared');
  setup(home, ['install', '-y']);
  const bin = path.join(home, '.memory-os', 'bin', 'memory-os');
  const run = (...a) => cp.spawnSync('bash', [bin, ...a], { env: envFor(home), encoding: 'utf8' });
  // registry: only `main`, which is the DEFAULT dir
  write(path.join(home, '.claude-accounts', 'profiles.json'), JSON.stringify({ profiles: [{ key: 'main', label: 'Main', dir: 'DEFAULT' }, { key: 'work', label: 'work', dir: path.join(home, '.claude-work') }] }));
  let r = run('accounts');
  assert.strictEqual(r.status, 0, r.stdout + r.stderr);
  assert.ok(!/claude-shared/.test(r.stdout), 'lists .claude-shared');
  if (HAVE_PY) {
    const md = read(path.join(home, '.memory-os', 'memory', 'accounts.md'));
    assert.ok(/`main`.*DEFAULT/.test(md), 'DEFAULT not marked by dir:\n' + md);
    assert.ok(!/`work`.*DEFAULT/.test(md));
  }
  // DEFAULT removed from the registry: still works, ~/.claude shows as unregistered only
  write(path.join(home, '.claude-accounts', 'profiles.json'), JSON.stringify({ profiles: [{ key: 'work', label: 'work', dir: path.join(home, '.claude-work') }] }));
  r = run('accounts');
  assert.strictEqual(r.status, 0, r.stdout + r.stderr);
  assert.ok(/work/.test(r.stdout));
  assert.ok(!/claude-shared/.test(r.stdout));
  r = run('session');
  assert.strictEqual(r.status, 0, r.stderr);
  JSON.parse(r.stdout);
  r = run('status');
  assert.strictEqual(r.status, 0, r.stderr);
  // `update` hands over to claude-accounts when that is installed. Point the manifest at a
  // folder without git history so nothing can touch the network or this repo.
  const plain = path.join(scratch, 'plain-src'); fs.mkdirSync(plain, { recursive: true });
  write(path.join(home, '.claude-accounts', 'manifest.json'), JSON.stringify({ version: '1.0.0', channel: 'source', source: plain }));
  const u = cp.spawnSync('bash', [bin, 'update'], { env: envFor(home), encoding: 'utf8' });
  assert.ok(/installed from a folder/.test(u.stdout + u.stderr), 'update did not go through claude-accounts: ' + u.stdout + u.stderr);
}, !HAVE_BASH);

test('memory-os template hook prints valid JSON with the new install hints', () => {
  const home = newHome();
  const r = cp.spawnSync('bash', [path.join(ROOT, 'memory-os', 'templates', 'project', 'memory-os-check.sh')], { env: envFor(home), encoding: 'utf8' });
  assert.strictEqual(r.status, 0);
  const j = JSON.parse(r.stdout);
  assert.ok(/brew install edunascimentt\/tap\/claude-accounts/.test(j.systemMessage));
  assert.ok(!/git clone/.test(r.stdout));
}, !HAVE_BASH);

// ── joined memories ─────────────────────────────────────────────
const accMem = (home, dir, rel) => path.join(home, dir, 'projects', 'p', 'memory', rel);
const storeMem = (home, rel) => path.join(home, '.memory-os', 'memory', 'projects', 'p', rel);
const sessionHook = (home, extra) => cp.spawnSync('bash', [path.join(home, '.memory-os', 'bin', 'memory-os'), 'session'], { env: envFor(home, extra), encoding: 'utf8' });

test('memory join installs memory-os when missing, merges every account, unjoin keeps every copy', () => {
  const home = newHome();
  makeAccount(home, '.claude', USER_HOOK); write(path.join(home, '.claude.json'), '{}');
  makeAccount(home, '.claude-work'); makeAccount(home, '.claude-old');                   // old: on disk, not registered below
  setup(home, ['install', '-y', '--no-memory']);
  assert.ok(!exists(path.join(home, '.memory-os', 'bin')), 'precondition: memory-os not installed');
  write(path.join(home, '.claude-accounts', 'profiles.json'), JSON.stringify({ profiles: [{ key: 'personal', label: 'personal', dir: 'DEFAULT' }, { key: 'work', label: 'work', dir: path.join(home, '.claude-work') }] }));
  write(accMem(home, '.claude-work', 'w.md'), 'from work'); write(accMem(home, '.claude-old', 'o.md'), 'from old');
  const r = setup(home, ['memory', 'join']);
  assert.strictEqual(r.code, 0, r.out);
  assert.ok(/2 files|projects/.test(r.out), r.out);
  assert.strictEqual(jread(path.join(home, '.claude-accounts', 'config.json')).shareMemory, true);
  assert.strictEqual(read(storeMem(home, 'o.md')), 'from old');
  assert.strictEqual(read(accMem(home, '.claude', 'w.md')), 'from work', 'registered account got it');
  assert.ok(!exists(accMem(home, '.claude-old', 'w.md')), 'unregistered account is only read');
  if (HAVE_BASH) {
    assert.ok(exists(path.join(home, '.memory-os', 'bin', 'memory-os')), 'join installs memory-os');
    assert.ok(exists(path.join(home, '.memory-os', 'memory', 'me.md')), 'templates seeded although memory/ already held projects/');
  }
  // sync is idempotent, unjoin stops it and keeps everything
  const before = tree(path.join(home, '.memory-os', 'memory'));
  assert.strictEqual(setup(home, ['memory', 'sync']).code, 0);
  assert.strictEqual(tree(path.join(home, '.memory-os', 'memory')), before);
  const u = setup(home, ['memory', 'unjoin']);
  assert.strictEqual(u.code, 0, u.out);
  assert.strictEqual(jread(path.join(home, '.claude-accounts', 'config.json')).shareMemory, false);
  write(accMem(home, '.claude-work', 'late.md'), 'after unjoin');
  assert.ok(!exists(accMem(home, '.claude', 'late.md')));
  assert.strictEqual(read(accMem(home, '.claude', 'w.md')), 'from work', 'every copy stays');
  assert.notStrictEqual(setup(home, ['memory', 'sync']).code, 0, 'sync refuses without opt-in');
});

test('without opt-in nothing is shared between accounts', () => {
  const home = newHome();
  makeAccount(home, '.claude', USER_HOOK); makeAccount(home, '.claude-work');
  setup(home, ['install', '-y']);
  write(accMem(home, '.claude-work', 'w.md'), 'mine');
  if (HAVE_BASH) sessionHook(home);
  setup(home, ['sync']);
  assert.ok(!exists(accMem(home, '.claude', 'w.md')) && !exists(path.join(home, '.memory-os', 'memory', 'projects')));
});

test('the session hook syncs when joined, stays silent, prints only valid JSON and never fails', () => {
  const home = newHome();
  makeAccount(home, '.claude', USER_HOOK); makeAccount(home, '.claude-work');
  setup(home, ['install', '-y']);
  write(path.join(home, '.memory-os', 'memory', 'me.md'), 'me\n');
  let r = sessionHook(home);
  assert.strictEqual(r.status, 0, r.stderr); assert.strictEqual(r.stderr, '');
  let j = JSON.parse(r.stdout);
  assert.ok(!/projects\//.test(j.hookSpecificOutput.additionalContext), 'no projects folder yet');
  setup(home, ['memory', 'join']);
  write(accMem(home, '.claude-work', 'new.md'), 'learned in work');
  r = sessionHook(home);
  assert.strictEqual(r.status, 0); assert.strictEqual(r.stderr, '');
  j = JSON.parse(r.stdout);                                                              // exactly one JSON document
  assert.strictEqual(read(accMem(home, '.claude', 'new.md')), 'learned in work', 'the hook merged the memories');
  assert.ok(/memory\/projects\/ holds the per-project automatic memories gathered from every account/.test(j.hookSpecificOutput.additionalContext));
  // a broken engine or a held lock must not break the session
  fs.writeFileSync(path.join(home, '.claude-accounts', 'acctinfo.js'), 'throw new Error("boom")');
  r = sessionHook(home);
  assert.strictEqual(r.status, 0); JSON.parse(r.stdout); assert.strictEqual(r.stderr, '');
  write(path.join(home, '.claude-accounts', 'profiles.json'), '{ not json');
  r = sessionHook(home); assert.strictEqual(r.status, 0); JSON.parse(r.stdout);
}, !HAVE_BASH);

test('uninstall --purge saves each account\'s memory first and keeps the store; a failed save keeps the account', () => {
  const home = newHome();
  makeAccount(home, '.claude', USER_HOOK); makeAccount(home, '.claude-work'); makeAccount(home, '.claude-gone');
  setup(home, ['install', '-y']);
  write(accMem(home, '.claude-work', 'w.md'), 'work memory'); write(accMem(home, '.claude-gone', 'g.md'), 'gone memory');
  fs.rmSync(path.join(home, '.memory-os', 'memory'), { recursive: true, force: true });
  write(path.join(home, '.memory-os', 'memory'), 'blocks the store');                    // saving must fail
  const bad = installedSetup(home, ['uninstall', '--purge']);
  assert.ok(exists(accMem(home, '.claude-work', 'w.md')) && exists(accMem(home, '.claude-gone', 'g.md')), 'accounts must survive a failed save: ' + bad.out);
  assert.ok(/could not be saved/.test(bad.out), bad.out);
  // a fresh install, with a working store
  const h2 = newHome();
  makeAccount(h2, '.claude', USER_HOOK); makeAccount(h2, '.claude-work');
  setup(h2, ['install', '-y']);
  write(accMem(h2, '.claude-work', 'w.md'), 'work memory');
  const r = installedSetup(h2, ['uninstall', '--purge']);
  assert.strictEqual(r.code, 0, r.out);
  assert.ok(!exists(path.join(h2, '.claude-work')), 'purged');
  assert.strictEqual(read(storeMem(h2, 'w.md')), 'work memory', 'the store survives the purge');
});

test('the installer box and the config menu mention config, update and join', () => {
  const home = newHome();
  const r = setup(home, ['install', '-y'], { CA_COLUMNS: '100' });
  assert.ok(/claude-accounts config/.test(r.out) && /claude-accounts update/.test(r.out), r.out);
  const s = fs.readFileSync(SETUP, 'utf8');
  assert.ok(s.includes('join memories') && s.includes('5${RS}  update'));
});

test('bash scripts parse', () => {
  for (const f of ['install.sh', 'memory-os/install.sh', 'memory-os/bin/memory-os', 'memory-os/templates/project/memory-os-check.sh']) {
    const r = cp.spawnSync('bash', ['-n', path.join(ROOT, f)], { encoding: 'utf8' });
    assert.strictEqual(r.status, 0, f + ': ' + r.stderr);
  }
}, !HAVE_BASH);

test('version picking', () => {
  const { pickVersion } = require(path.join(ROOT, 'packaging', 'next-version.js'));
  const t = (o, want) => assert.strictEqual(pickVersion(o), want, JSON.stringify(o));
  t({ pkg: '2.0.0', tags: [] }, '2.0.0');
  t({ pkg: '2.0.0', tags: ['v1.1.0', 'v1.1.1'] }, '2.0.0');                 // package.json ahead
  t({ pkg: '2.0.0', tags: ['v2.0.0'] }, '2.0.1');                           // equal: bump patch
  t({ pkg: '2.0.0', tags: ['v2.0.0', 'v2.0.1', 'v2.0.9', 'v2.0.10'] }, '2.0.11');   // numeric, not lexical
  t({ pkg: '1.0.0', tags: ['v2.3.4'] }, '2.3.5');                           // package.json behind
  t({ pkg: '2.1.0', tags: ['v2.0.5', 'v2.1.0-rc1', 'vfoo', 'nightly'] }, '2.1.0');  // junk tags ignored
  t({ pkg: '2.0.0', tags: ['v2.0.0'], headTags: ['v2.0.0'] }, '2.0.0');     // re-run on a released commit
  t({ pkg: '2.0.0', tags: ['v2.0.3', 'v2.0.2'], headTags: ['v2.0.2'] }, '2.0.2');
  assert.throws(() => pickVersion({ pkg: 'x', tags: [] }));
  // the script itself, inside a scratch git repo
  const repo = path.join(scratch, 'verrepo');
  fs.mkdirSync(path.join(repo, 'packaging'), { recursive: true });
  fs.copyFileSync(path.join(ROOT, 'packaging', 'next-version.js'), path.join(repo, 'packaging', 'next-version.js'));
  write(path.join(repo, 'package.json'), '{"version":"2.0.0"}');
  const g = (...a) => assert.strictEqual(cp.spawnSync('git', ['-c', 'commit.gpgsign=false', ...a], { cwd: repo, env: envFor(repo), encoding: 'utf8' }).status, 0);
  const ver = () => cp.spawnSync(process.execPath, [path.join(repo, 'packaging', 'next-version.js')], { cwd: repo, encoding: 'utf8' }).stdout.trim();
  g('init', '-q'); g('add', '-A'); g('commit', '-q', '-m', 'a');
  assert.strictEqual(ver(), '2.0.0');
  g('tag', 'v2.0.0');
  assert.strictEqual(ver(), '2.0.0', 'HEAD is tagged: must reuse');
  write(path.join(repo, 'x'), 'x'); g('add', '-A'); g('commit', '-q', '-m', 'b');
  assert.strictEqual(ver(), '2.0.1');
});

test('formula rendering', () => {
  const { render } = require(path.join(ROOT, 'packaging', 'render-formula.js'));
  const tpl = read(path.join(ROOT, 'packaging', 'homebrew', 'claude-accounts.rb.tmpl'));
  const sha = 'a'.repeat(64);
  const f = render(tpl, '2.0.1', sha);
  assert.ok(f.includes('releases/download/v2.0.1/claude-accounts-2.0.1.tgz'));
  assert.ok(f.includes(`sha256 "${sha}"`));
  assert.ok(f.includes('depends_on "node"') && f.includes('libexec.install Dir["*"]'));
  assert.ok(!/__[A-Z0-9]+__/.test(f));
  assert.throws(() => render(tpl, '2.0', sha));
  assert.throws(() => render(tpl, '2.0.1', 'xyz'));
});

test('npm package contains everything and nothing private', () => {
  const r = cp.spawnSync('npm', ['pack', '--dry-run', '--ignore-scripts', '--json'], { cwd: ROOT, env: envFor(newHome()), encoding: 'utf8', shell: WIN });
  assert.strictEqual(r.status, 0, r.stderr);
  const files = JSON.parse(r.stdout)[0].files.map(f => f.path.replace(/\\/g, '/'));
  for (const need of ['setup.js', 'acctinfo.js', 'switcher.sh', 'switcher.ps1', 'install.sh', 'install.ps1', 'package.json', 'README.md', 'LICENSE',
    'memory-os/bin/memory-os', 'memory-os/CLAUDE.md', 'memory-os/README.md', 'memory-os/LICENSE', 'memory-os/install.sh',
    'memory-os/templates/global/me.md', 'memory-os/templates/project/memory-os-check.sh']) {
    assert.ok(files.includes(need), 'not packed: ' + need);
  }
  if (fs.existsSync(path.join(ROOT, 'lib'))) assert.ok(files.some(f => f.startsWith('lib/')), 'lib/ not packed');
  assert.ok(!files.some(f => /^(test|site|\.github|packaging)\//.test(f) || /\/memory\//.test(f)), 'unexpected files packed');
  // every file the installer copies is in the package
  const man = jread(path.join(ROOT, 'package.json'));
  assert.ok(man.files.includes('memory-os/'));
}, !have('npm'));

// ── run ─────────────────────────────────────────────────────────
let failed = 0, passed = 0, skipped = 0;
for (const t of tests) {
  if (t.skip) { console.log(`  - ${t.name} (skipped)`); skipped++; continue; }
  try { t.fn(); console.log(`  ✓ ${t.name}`); passed++; }
  catch (e) { console.log(`  ✗ ${t.name}\n${String(e.stack || e).split('\n').map(l => '      ' + l).join('\n')}`); failed++; }
}
fs.rmSync(scratch, { recursive: true, force: true });
console.log(`\n${passed} passed, ${failed} failed, ${skipped} skipped`);
process.exit(failed ? 1 : 0);
