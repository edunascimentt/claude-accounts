'use strict';
// The interactive picker: a small state machine (createController) that knows
// nothing about terminals, plus run() which wires it to the real screen.
// handleKey() returns undefined, or an action for run() to carry out:
//   { exit: 'select', dir }   print the chosen launch dir and stop
//   { exit: 'quit' }          stop without choosing
//   { handoff: [args], script, back }  leave the screen and run setup.js with args; with
//                             `back`, wait for enter and reopen the picker from the installed engine
const fs = require('fs');
const os = require('os');
const path = require('path');
const cp = require('child_process');
const R = require('./registry');
const U = require('./usage');
const P = require('./purge');
const M = require('./memory');
const K = require('./keys');
const { loadConfig, saveConfig } = require('./config');
const { accountsDir, tilde } = require('./paths');
const { buildFrame } = require('./views');
const { Screen } = require('./screen');
const { selfSync } = require('./sync');

const MAX_INPUT = 64;

// Version of the installed engine: the manifest first, then its package.json.
function installedVersion(home) {
  for (const f of ['manifest.json', 'package.json']) {
    try { const v = JSON.parse(fs.readFileSync(path.join(accountsDir(home), f), 'utf8')).version; if (v) return String(v); } catch (_) {}
  }
  return '';
}

function createController(o) {
  const home = o.home || os.homedir(), regPath = o.regPath;
  const realLogout = o.logout || P.logout;
  const st = { mode: 'list', sel: 0, setSel: 0, rmSel: 0, restSel: 0, joinSel: 0, buffer: '', msg: '', links: [], target: null, memFiles: 0 };
  let reg, cfg, rest, storeFiles = 0, version = '';

  function reload() {
    reg = R.readReg(regPath);
    cfg = loadConfig(home);
    rest = R.restorable(regPath, home);
    storeFiles = M.storeCount(home);
    version = installedVersion(home);
    U.clearCache();
    st.sel = Math.max(0, Math.min(st.sel, rows().length - 1));
  }
  // Selectable rows of the list: accounts, add, restore (only when empty), settings.
  function rows() {
    const r = reg.profiles.map((_, i) => ({ kind: 'acct', i }));
    r.push({ kind: 'add' });
    if (!reg.profiles.length && rest.length) r.push({ kind: 'restore' });
    r.push({ kind: 'settings' });
    return r;
  }
  const curAcct = () => { const r = rows()[st.sel]; return r && r.kind === 'acct' ? reg.profiles[r.i] : null; };
  const selectKey = key => { const i = reg.profiles.findIndex(p => p.key === key); if (i >= 0) st.sel = i; };
  const setupPath = () => path.join(accountsDir(home), 'setup.js');
  const memInstalled = () => fs.existsSync(path.join(home, '.memory-os', 'memory'));

  function settingsItems() {
    const joined = cfg.shareMemory === true;
    return [
      { key: 'command', label: 'launch command', sym: '·', value: cfg.command, help: 'the command that opens this picker' },
      { key: 'window', label: 'usage window', sym: '·', value: U.windowLabel(cfg), help: 'which usage figure the list shows' },
      { key: 'join', label: 'join memories', sym: '✦', value: joined ? `on · ${storeFiles} file${storeFiles === 1 ? '' : 's'}` : 'off',
        help: joined ? 'all accounts share one memory; enter to sync now or stop' : 'gather every account\'s memory into one, so deleting accounts loses nothing' },
      { key: 'restore', label: 'restore account', sym: '↺', value: rest.length ? `${rest.length} removed` : 'none', help: 'bring back a removed account whose files remain' },
      { key: 'memory', label: 'memory-os', sym: '✦', value: memInstalled() ? 'installed' : 'not installed', help: 'enter installs or updates memory-os' },
      { key: 'update', label: 'update', sym: '↑', value: version ? 'v' + version : '', help: 'download the latest release (goes online, then comes back here)' },
      { key: 'rewire', label: 're-wire shells', sym: '·', value: '', help: 'repair the shell rc files' },
      { key: 'uninstall', label: 'uninstall', sym: '✕', value: '', danger: true, help: 'remove claude accounts from this system (memory is kept)' },
      { key: 'back', label: 'back', sym: '←', value: '' }
    ];
  }
  const hand = (args, back) => fs.existsSync(setupPath()) ? { handoff: args, script: setupPath(), back: back !== false }
    : (st.msg = 'setup.js not found in ~/.claude-accounts, re-run the installer', undefined);
  const joinItems = () => [
    { label: 'sync now', sym: '↻', help: 'merge every account\'s memory again, right now' },
    { label: 'stop sharing', sym: '✕', help: 'accounts keep their own copies and are no longer merged' },
    { label: 'back', sym: '←' }
  ];

  // What the views need. Rebuilt on every draw.
  function model() {
    const infos = reg.profiles.map(p => U.infoOf(p, { home, cfg }));
    const pri = R.primaryOf(reg);
    return { ...st, home, cfg, infos, rows: rows(), restorable: rest, settings: settingsItems(), joinItems: joinItems(),
             primaryKey: pri ? pri.key : null, newDir: path.join(home, '.claude-' + (R.slugify(st.buffer) || '…')) };
  }

  // ── actions ──
  function finishUnregister(pr, text) {
    R.unregister(regPath, pr.key);
    reload();
    st.mode = 'list'; st.msg = text;
  }
  function doPurge(pr) {
    const plan = P.purgePlan(pr, home);
    if (plan.error) { st.mode = 'list'; st.msg = plan.error; return; }
    // memory is not disposable: save it first, and stop if that fails
    const dir = R.realDir(pr, home), saved = M.saveAccount({ home, dir });
    if (!saved.ok) {
      st.mode = 'list';
      st.msg = `memory could not be saved (${saved.errors[0] ? saved.errors[0].error : 'unknown error'}), nothing deleted`;
      return;
    }
    realLogout(pr, { home });                                  // best effort, real HOME only
    const res = P.purgeProfile(pr, home);
    if (!res.ok) {
      const f = res.failed[0];
      st.mode = 'list';
      st.msg = `delete failed partway (${f.error}). "${pr.label}" is still in the list`;
      reload();
      return;
    }
    M.forgetAccount(home, dir);
    finishUnregister(pr, `deleted "${pr.label}"` + (saved.saved ? `, ${saved.saved} memory file${saved.saved === 1 ? '' : 's'} kept in ~/.memory-os` : ''));
  }

  // Shared text editing for the input modes. Returns true when the key was text.
  function edit(k) {
    if (k.name === 'backspace') { st.buffer = [...st.buffer].slice(0, -1).join(''); return true; }
    if (k.name === 'ctrl-u') { st.buffer = ''; return true; }
    if (k.name === 'char' && [...st.buffer].length < MAX_INPUT) { st.buffer += k.ch; return true; }
    return k.name === 'char';
  }
  const vertical = (k, cur, max) =>
    k.name === 'up' || K.isChar(k, 'k') ? Math.max(0, cur - 1)
    : k.name === 'down' || K.isChar(k, 'j') ? Math.min(max, cur + 1)
    : k.name === 'home' ? 0 : k.name === 'end' ? max : cur;
  const digit = k => k.name === 'char' && /^[1-9]$/.test(k.ch) ? Number(k.ch) - 1 : -1;

  function listKey(k) {
    const r = rows(), row = r[st.sel], accts = reg.profiles.length;
    if (k.name === 'esc' || K.isChar(k, 'q')) return { exit: 'quit' };
    const d = digit(k);
    if (d >= 0) { if (d < accts) return { exit: 'select', dir: reg.profiles[d].dir }; return; }
    if (k.name === 'enter') {
      if (row.kind === 'acct') return { exit: 'select', dir: reg.profiles[row.i].dir };
      if (row.kind === 'add') { st.mode = 'add'; st.buffer = ''; }
      else if (row.kind === 'restore') { st.mode = 'restore'; st.restSel = 0; }
      else { st.mode = 'settings'; st.setSel = 0; }
      return;
    }
    if (K.isChar(k, 'a')) { st.mode = 'add'; st.buffer = ''; return; }
    if (K.isChar(k, 's')) { st.mode = 'settings'; st.setSel = 0; return; }
    if (K.isChar(k, 'u')) return hand(['update']);
    const pr = curAcct();
    if (K.isChar(k, 'r') || K.isChar(k, 'd') || K.isChar(k, 'p')) {
      if (!pr) { st.msg = 'move to an account first'; return; }
      if (K.isChar(k, 'r')) { st.mode = 'rename'; st.buffer = pr.label; }
      else if (K.isChar(k, 'p')) { R.setPrimary(regPath, pr.key); reload(); st.msg = `"${pr.label}" is now the primary account`; }
      else {                                                    // d: remove
        st.mode = 'remove'; st.rmSel = 0; st.target = pr; st.memFiles = M.countFiles(R.realDir(pr, home));
        const others = reg.profiles.filter(p => p.key !== pr.key);
        st.links = P.linksInto(R.realDir(pr, home), others, home);
      }
      return;
    }
    st.sel = vertical(k, st.sel, r.length - 1);
  }

  function removeKey(k) {
    const pr = st.target;
    if (k.name === 'esc' || K.isChar(k, 'q') || K.isChar(k, 'n')) { st.mode = 'list'; return; }
    const d = digit(k);
    if (d >= 0) { if (d <= 2) st.rmSel = d; return; }           // a digit only moves the cursor
    if (k.name !== 'enter') { st.rmSel = vertical(k, st.rmSel, 2); return; }
    if (st.rmSel === 0) finishUnregister(pr, `removed "${pr.label}" from the list, files kept in ${tilde(R.realDir(pr, home), home)}`);
    else if (st.rmSel === 1) { st.mode = 'purge'; st.buffer = ''; }
    else st.mode = 'list';
  }

  function purgeKey(k) {
    if (k.name === 'esc') { st.mode = 'remove'; st.buffer = ''; return; }
    if (k.name === 'enter') {
      if (st.buffer.trim() !== st.target.label) { st.msg = 'that is not the account name, nothing deleted'; return; }
      doPurge(st.target);
      return;
    }
    edit(k);
  }

  function settingsKey(k) {
    const items = settingsItems();
    if (k.name === 'esc' || K.isChar(k, 'q')) { st.mode = 'list'; return; }
    if (k.name !== 'enter') { st.setSel = vertical(k, st.setSel, items.length - 1); return; }
    const it = items[st.setSel];
    if (it.key === 'command') { st.mode = 'setcmd'; st.buffer = cfg.command; }
    else if (it.key === 'window') { cfg.window = cfg.window === '7d' ? '5h' : '7d'; saveConfig(home, cfg); st.msg = `usage window: ${U.windowLabel(cfg)}`; }
    else if (it.key === 'join') { if (cfg.shareMemory === true) { st.mode = 'join'; st.joinSel = 0; } else return hand(['memory', 'join']); }
    else if (it.key === 'update') return hand(['update']);
    else if (it.key === 'restore') { if (rest.length) { st.mode = 'restore'; st.restSel = 0; } else st.msg = 'nothing to restore'; }
    else if (it.key === 'memory') return hand(['memory', 'install']);
    else if (it.key === 'rewire') return hand(['wire']);
    else if (it.key === 'uninstall') return hand(['uninstall'], false);
    else st.mode = 'list';
  }

  function joinKey(k) {
    if (k.name === 'esc' || K.isChar(k, 'q')) { st.mode = 'settings'; return; }
    if (k.name !== 'enter') { st.joinSel = vertical(k, st.joinSel, 2); return; }
    if (st.joinSel === 0) return hand(['memory', 'sync']);
    if (st.joinSel === 1) { cfg.shareMemory = false; saveConfig(home, cfg); st.msg = 'memories are no longer merged; every copy stays where it is'; }
    st.mode = 'settings';
  }

  function setcmdKey(k) {
    if (k.name === 'esc') { st.mode = 'settings'; return; }
    if (k.name === 'enter') {
      const v = (st.buffer || '').trim().toLowerCase() || 'claude';
      if (/^[a-z][a-z0-9_-]*$/.test(v)) {
        cfg.command = v; cfg.overrideClaude = v === 'claude'; saveConfig(home, cfg);
        st.msg = v === 'claude' ? 'launch command: claude (overrides claude)' : `launch command: ${v}, open a new terminal`;
      } else st.msg = 'invalid name: use a-z, 0-9, - or _';
      st.mode = 'settings';
      return;
    }
    edit(k);
  }

  function restoreKey(k) {
    if (k.name === 'esc' || K.isChar(k, 'q')) { st.mode = rows().some(r => r.kind === 'restore') ? 'list' : 'settings'; return; }
    if (k.name !== 'enter') { st.restSel = vertical(k, st.restSel, rest.length); return; }
    const cand = rest[st.restSel];
    if (!cand) { st.mode = 'settings'; return; }
    const pr = R.restore(regPath, cand.key, home);
    reload();
    st.mode = 'list';
    if (pr) { selectKey(pr.key); st.msg = `restored "${pr.label}"`; } else st.msg = 'could not restore that account';
  }

  function inputKey(k) {
    if (k.name === 'esc') { st.mode = 'list'; return; }
    if (k.name === 'enter') {
      const val = st.buffer.trim();
      if (val && st.mode === 'rename') { const pr = curAcct(); if (pr) R.renameProfile(regPath, pr.key, val); reload(); }
      else if (val && st.mode === 'add') {
        const dir = R.createProfile(regPath, val, home); reload();
        const pr = reg.profiles.find(p => p.dir === dir); if (pr) { selectKey(pr.key); st.msg = `added "${val}", press enter to open it and log in`; }
      }
      st.mode = 'list';
      return;
    }
    edit(k);
  }

  function handleKey(k) {
    st.msg = '';
    if (k.name === 'ctrl-c' || k.name === 'ctrl-d') return { exit: 'quit' };
    switch (st.mode) {
      case 'list': return listKey(k);
      case 'remove': return removeKey(k);
      case 'purge': return purgeKey(k);
      case 'settings': return settingsKey(k);
      case 'setcmd': return setcmdKey(k);
      case 'join': return joinKey(k);
      case 'restore': return restoreKey(k);
      default: return inputKey(k);                              // add | rename
    }
  }
  reload();
  return { handleKey, model, state: st, reload };
}

// ── real terminal ────────────────────────────────────────────────────────────
// Block until the user presses enter (the terminal is back in cooked mode here).
function waitEnter() {
  const buf = Buffer.alloc(64);
  for (;;) {
    let n = 0;
    try { n = fs.readSync(0, buf, 0, buf.length, null); } catch (e) { if (e.code === 'EAGAIN') { try { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20); } catch (_) {} continue; } return; }
    if (n === 0 || buf.subarray(0, n).includes(10)) return;
  }
}

function run(regPath, ctx) {
  if (!process.stdin.isTTY || !process.stderr.isTTY) process.exit(0);
  const home = os.homedir();
  if (selfSync(home, ctx.selfDir, ctx.entry, ctx.argv)) return;
  M.autoSync(home, regPath);                                 // only when joined; quiet; never fails
  const ctl = createController({ regPath, home });
  const scr = new Screen();
  scr.enter();
  const draw = () => { const { cols, rows } = scr.size(); scr.paint(buildFrame(ctl.model(), cols, rows)); };

  // After a hand-off the engine on disk may be newer than this process: reopen the
  // picker from the installed copy. Its stdout is ours, so it prints the chosen dir.
  function reopen() {
    const engine = path.join(accountsDir(home), 'acctinfo.js');
    if (!fs.existsSync(engine)) return process.exit(0);
    const r = cp.spawnSync(process.execPath, [engine, ...ctx.argv], { stdio: 'inherit', env: { ...process.env, CA_SYNCED: '1' } });
    process.exit(r.status == null ? 1 : r.status);
  }

  function finish(act) {
    scr.leave();
    if (act.exit === 'select') {
      M.autoSync(home, regPath);                             // so the account opens with everyone's memory
      return process.stdout.write(act.dir, () => process.exit(0));
    }
    if (act.handoff) {
      // setup.js talks to the user itself; its stdout goes to stderr so the shell never captures it
      const r = cp.spawnSync(process.execPath, [act.script, ...act.handoff], { stdio: ['inherit', 2, 2] });
      if (!act.back) return process.exit(r.status || 0);
      process.stderr.write('\n  \x1b[38;2;138;138;138m↵ back to the accounts\x1b[0m ');
      waitEnter();
      return reopen();
    }
    process.exit(0);
  }

  let pending = '', timer = null;
  function feed(final) {
    const { keys, rest } = K.parseKeys(pending, final);
    pending = rest;
    for (const k of keys) {
      const act = ctl.handleKey(k);
      if (act) return finish(act);
    }
    draw();
    clearTimeout(timer);
    if (pending) timer = setTimeout(() => feed(true), 40);   // a lone Esc: nothing else is coming
  }
  process.stdin.on('data', chunk => { pending += chunk; feed(false); });
  scr.onResize(draw);
  draw();
}

module.exports = { createController, run };
