#!/usr/bin/env node
// claude-accounts — installer and manager (macOS, Linux, Windows).
//
//   claude-accounts [install] [--no-memory] [--memory-only] [-y]
//                              install the engine, wire shells, set up memory-os
//   claude-accounts sync [--quiet]   refresh engine + memory-os files; no prompts,
//                                    never touches config or the account list
//   claude-accounts update           update through the channel you installed with
//   claude-accounts config           settings menu
//   claude-accounts status           what is installed
//   claude-accounts wire             re-source the switcher from your shell rc files
//   claude-accounts memory [install|off|status|<memory-os verb>]
//   claude-accounts memory join      merge the memories of every account into one (and keep doing it)
//   claude-accounts memory sync      merge them again now
//   claude-accounts memory unjoin    stop merging; every copy stays where it is
//   claude-accounts restore [key]    bring back an account removed from the list
//   claude-accounts uninstall [--purge] [-y]
//
// Zero dependencies. Never makes a network call except `update`.
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const cp = require('child_process');
const crypto = require('crypto');
const readline = require('readline');
const Mem = require('./lib/memory');

const HOME = os.homedir();
const SRC = __dirname;
const DST = path.join(HOME, '.claude-accounts');
const MEM = path.join(HOME, '.memory-os');
const BINDIR = path.join(HOME, '.local', 'bin');
const SHARE = path.join(HOME, '.local', 'share', 'claude-accounts');
const REG = path.join(DST, 'profiles.json');
const CFG = path.join(DST, 'config.json');
const MANIFEST = path.join(DST, 'manifest.json');
const WIN = process.platform === 'win32';
const REPO = 'edunascimentt/claude-accounts';
const TARBALL_URL = process.env.CLAUDE_ACCOUNTS_TARBALL_URL ||
  `https://github.com/${REPO}/releases/latest/download/claude-accounts.tgz`;
const INSTALL_SH_URL = `https://raw.githubusercontent.com/${REPO}/main/install.sh`;
const HOOK_CMD = '"$HOME/.memory-os/bin/memory-os" session 2>/dev/null || true';

const ARGV = process.argv.slice(3);
const hasFlag = (...f) => ARGV.some(a => f.includes(a.toLowerCase()));
const QUIET = hasFlag('--quiet', '-q');
const ASSUME_YES = hasFlag('-y', '--yes');

// ── terminal helpers ────────────────────────────────────────────
// Colour only on a real terminal; width follows the terminal (CA_COLUMNS overrides it).
const COLOR = !process.env.NO_COLOR && (process.stdout.isTTY || !!process.env.FORCE_COLOR);
const esc = (c) => (COLOR ? `\x1b[${c}m` : '');
const OR = esc('38;2;217;119;87'), DIM = esc('38;2;138;138;138'), OFF = esc('38;2;236;231;221'),
      GR = esc('38;2;126;186;120'), FT = esc('38;2;82;80;76'), YEL = esc('38;2;209;154;90'),
      RED = esc('38;2;224;88;75'), RS = esc('0');

const cols = () => Math.max(20, Number(process.env.CA_COLUMNS) || process.stdout.columns || 80);
const strip = (s) => s.replace(/\x1b\[[0-9;]*m/g, '');
const visW = (s) => [...strip(s)].length;
const tilde = (p) => (p && p.startsWith(HOME) ? '~' + p.slice(HOME.length) : p);
const out = (s = '') => { if (!QUIET) console.log(s); };

// Cut a string to `w` visible columns, keeping colour codes intact.
function clip(s, w) {
  if (visW(s) <= w) return s;
  let res = '', n = 0;
  const re = /\x1b\[[0-9;]*m|[\s\S]/gu;
  let m;
  while ((m = re.exec(s))) {
    if (m[0][0] === '\x1b') { res += m[0]; continue; }
    if (n >= w - 1) break;
    res += m[0]; n++;
  }
  return res + '…' + (COLOR ? RS : '');
}
const line = (s = '') => { for (const part of String(s).split('\n')) out(clip(part, cols())); };

// Box on a wide terminal; plain stacked lines when narrow (under 50 columns).
function box(lines, pad = 2) {
  const c = cols();
  if (c < 50) return lines.map(l => '  ' + clip(l, c - 2)).join('\n');
  const w = Math.min(Math.max(0, ...lines.map(visW)), c - 4 - pad * 2);
  const bar = '─'.repeat(w + pad * 2);
  const res = [`  ${OR}╭${bar}╮${RS}`];
  for (const l of lines) {
    const t = clip(l, w);
    res.push(`  ${OR}│${RS}${' '.repeat(pad)}${t}${' '.repeat(w - visW(t))}${' '.repeat(pad)}${OR}│${RS}`);
  }
  res.push(`  ${OR}╰${bar}╯${RS}`);
  return res.join('\n');
}

// One status row. On a narrow terminal the detail drops to its own line.
function step(label, detail, ok = true) {
  const mark = ok ? `${GR}✓${RS}` : `${YEL}!${RS}`;
  if (cols() < 50) {
    const head = clip(`    ${mark}  ${OFF}${label}${RS}`, cols());
    return detail ? head + '\n' + wrap(detail, cols() - 9).map(r => `       ${DIM}${r}${RS}`).join('\n') : head;
  }
  return clip(`    ${mark}  ${OFF}${label}${RS}${' '.repeat(Math.max(1, 12 - label.length))}${detail ? `${DIM}${detail}${RS}` : ''}`, cols());
}
// Word-wrap plain text to the terminal width (so nothing important is cut on a narrow screen).
function wrap(text, w) {
  const words = text.split(/\s+/).filter(Boolean), rows = [];
  let cur = '';
  for (let word of words) {
    while ([...word].length > w) { if (cur) { rows.push(cur); cur = ''; } rows.push([...word].slice(0, w).join('')); word = [...word].slice(w).join(''); }
    if (cur && [...cur].length + 1 + [...word].length > w) { rows.push(cur); cur = word; }
    else cur = cur ? cur + ' ' + word : word;
  }
  if (cur) rows.push(cur);
  return rows;
}
const note = (s) => {
  const lead = s.match(/^ */)[0].length + 2;
  for (const r of wrap(s.trim(), cols() - lead - 1)) line(`${' '.repeat(lead)}${DIM}${r}${RS}`);
};

function banner() {
  out('');
  line(`  ${OR}✻${RS}  ${OFF}claude-accounts${RS}${cols() < 60 ? '' : `  ${FT}· many Claude Code accounts, one terminal${RS}`}`);
  out('');
}

// ── small fs helpers ────────────────────────────────────────────
const exists = (p) => { try { fs.accessSync(p); return true; } catch (_) { return false; } };
const lexists = (p) => { try { fs.lstatSync(p); return true; } catch (_) { return false; } };
const real = (p) => { try { return fs.realpathSync(p); } catch (_) { return path.resolve(p); } };
const sha = (buf) => crypto.createHash('sha256').update(buf).digest('hex');
const readJson = (p) => { try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch (_) { return null; } };

function writeAtomic(file, data, mode) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp${process.pid}`;
  fs.writeFileSync(tmp, data);
  if (mode) fs.chmodSync(tmp, mode);
  fs.renameSync(tmp, file);
}

function copyTree(src, dst) {
  fs.mkdirSync(dst, { recursive: true });
  for (const e of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, e.name), d = path.join(dst, e.name);
    if (e.isDirectory()) copyTree(s, d);
    else if (e.isFile()) { fs.copyFileSync(s, d); fs.chmodSync(d, fs.statSync(s).mode & 0o777); }
  }
}

// Replace a directory with a fresh copy of another (copy first, swap after).
function replaceTree(src, dst) {
  const tmp = `${dst}.new${process.pid}`;
  fs.rmSync(tmp, { recursive: true, force: true });
  copyTree(src, tmp);
  fs.rmSync(dst, { recursive: true, force: true });
  fs.renameSync(tmp, dst);
}

function pkgVersion(dir = SRC) {
  const p = readJson(path.join(dir, 'package.json'));
  return p && p.version ? p.version : '0.0.0';
}

// ── channel detection ───────────────────────────────────────────
// How this copy of setup.js got here. `source` must survive upgrades (so for brew it is
// the opt path, not Cellar/<version>) or be null when it is temporary (the npx cache).
// Returns null when we are running from the installed copy: keep the manifest as is.
function detectChannel(src = SRC, home = HOME) {
  const r = real(src);
  if (r === real(path.join(home, '.claude-accounts'))) return null;
  const brew = r.match(/^(.*)[\\/]Cellar[\\/]claude-accounts[\\/][^\\/]+[\\/]libexec$/);
  if (brew) return { channel: 'brew', source: path.join(brew[1], 'opt', 'claude-accounts', 'libexec') };
  if (r === real(path.join(home, '.local', 'share', 'claude-accounts'))) {
    return { channel: 'script', source: path.join(home, '.local', 'share', 'claude-accounts') };
  }
  const parts = r.split(/[\\/]/);
  if (parts.includes('node_modules') && parts[parts.length - 1] === 'claude-accounts') {
    return { channel: 'npm', source: parts.includes('_npx') ? null : src };
  }
  return { channel: 'source', source: r };
}

function readManifest() { return readJson(MANIFEST); }

function writeManifest() {
  const det = detectChannel();
  const old = readManifest() || {};
  const m = det
    ? { version: pkgVersion(), channel: det.channel, source: det.source }
    : { version: old.version || pkgVersion(), channel: old.channel || 'source', source: old.source || null };
  writeAtomic(MANIFEST, JSON.stringify(m, null, 2) + '\n');
  return m;
}

// ── engine files ────────────────────────────────────────────────
const ENGINE_FILES = ['acctinfo.js', 'switcher.sh', 'switcher.ps1', 'setup.js', 'package.json'];

function copyEngine() {
  fs.mkdirSync(DST, { recursive: true });
  if (real(SRC) === real(DST)) return;     // running from the installed copy already
  for (const f of ENGINE_FILES) {
    const s = path.join(SRC, f);
    if (!exists(s)) {
      if (f === 'acctinfo.js' || f === 'setup.js') throw new Error(`missing ${f} in ${SRC}`);
      continue;
    }
    writeAtomic(path.join(DST, f), fs.readFileSync(s), fs.statSync(s).mode & 0o777);
  }
  for (const dir of ['lib', 'memory-os']) {
    if (exists(path.join(SRC, dir))) replaceTree(path.join(SRC, dir), path.join(DST, dir));
  }
}

// ── config ──────────────────────────────────────────────────────
const windowLabel = (cfg) => (cfg.window === '7d' ? '7-day' : '5-hour');

function ask(q, def) {
  if (!process.stdin.isTTY || ASSUME_YES) return Promise.resolve(def);
  return new Promise(res => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    rl.question(q, a => { rl.close(); res((a || '').trim() || def); });
  });
}
// Like ask(), but -y never answers for the caller: used for destructive confirmations.
function askStrict(q) {
  if (!process.stdin.isTTY) return Promise.resolve('');
  return new Promise(res => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    rl.question(q, a => { rl.close(); res((a || '').trim()); });
  });
}

const readConfig = () => readJson(CFG);

function writeConfig(cfg) {
  fs.mkdirSync(DST, { recursive: true });
  writeAtomic(CFG, JSON.stringify(cfg, null, 2) + '\n');
  // Shell-native snippets so the switchers need no Node call at shell startup.
  const cmd = String(cfg.command).replace(/[^a-z0-9_-]/gi, '') || 'claude';
  writeAtomic(path.join(DST, 'config.sh'), `# generated by claude-accounts — reconfigure with: claude-accounts config\nCA_CMD='${cmd}'\n`);
  writeAtomic(path.join(DST, 'config.ps1'), `# generated by claude-accounts — reconfigure with: claude-accounts config\n$CA_CMD = '${cmd}'\n`);
}

async function editCommand(cur) {
  cur = cur || {};
  const dOv = cur.overrideClaude === false ? 'n' : 'y';
  const ov = await ask(`    Use the picker as your default ${OFF}claude${RS} command? ${DIM}[${dOv === 'y' ? 'Y/n' : 'y/N'}]${RS} `, dOv);
  if (/^n/i.test(ov)) {
    const dCmd = cur.command && cur.command !== 'claude' ? cur.command : 'cc';
    const c = (await ask(`    Command name for the picker instead? ${DIM}[${dCmd}]${RS} `, dCmd)).toLowerCase();
    return /^[a-z][a-z0-9_-]*$/.test(c) ? c : 'cc';
  }
  return 'claude';
}

async function editWindow(cur) {
  cur = cur || {};
  const d = cur.window === '7d' ? '2' : '1';
  const w = await ask(`    Usage limit to show?  ${DIM}1) 5-hour   2) 7-day${RS}  ${DIM}[${d}]${RS} `, d);
  return w === '2' ? '7d' : '5h';
}

async function configFlow(cur) {
  line(`  ${OFF}Setup${RS}  ${FT}· Enter accepts the default${RS}`);
  out('');
  const command = await editCommand(cur);
  const window = await editWindow(cur);
  out('');
  return Object.assign({}, cur, { command, overrideClaude: command === 'claude', window });
}

// ── registry ────────────────────────────────────────────────────
const SKIP_DIRS = new Set(['.claude-accounts', '.claude-shared']);

// Profiles as the engine sees them: a missing or unparseable file is a lone DEFAULT;
// a valid file (even an empty list) is taken as is.
function registered() {
  const j = readJson(REG);
  if (!j || !Array.isArray(j.profiles)) return [{ key: 'personal', label: 'personal', dir: 'DEFAULT' }];
  return j.profiles;
}
const profileDir = (p) => (p.dir === 'DEFAULT' ? path.join(HOME, '.claude')
  : String(p.dir || '').replace(/^~(?=$|[\\/])/, HOME));

// Only ever creates a registry when none exists. Never touches an existing one.
function buildRegistry() {
  if (exists(REG)) return { created: false };
  const profiles = [];
  let names = [];
  try { names = fs.readdirSync(HOME); } catch (_) {}
  for (const n of names) {
    if (!n.startsWith('.claude-') || SKIP_DIRS.has(n)) continue;
    const dir = path.join(HOME, n);
    try { if (fs.statSync(dir).isDirectory()) profiles.push({ key: n.slice(8), label: n.slice(8), dir }); } catch (_) {}
  }
  // The default config dir is registered if it is there, or if nothing else was found
  // (a fresh machine starts with one account the user can rename or remove).
  if (exists(path.join(HOME, '.claude')) || exists(path.join(HOME, '.claude.json')) || !profiles.length) {
    profiles.unshift({ key: 'personal', label: 'personal', dir: 'DEFAULT' });
  }
  writeAtomic(REG, JSON.stringify({ profiles }, null, 2));
  return { created: true, count: profiles.length, keys: profiles.map(p => p.key) };
}

// ── shell wiring ────────────────────────────────────────────────
function stripBlocks(txt) {
  return txt
    .replace(/# ===== Claude account switcher[\s\S]*?# ===== end account switcher =====\r?\n?/g, '')
    .replace(/# ===== ArcOS :: Claude[\s\S]*?# ===== end ArcOS Claude switcher =====\r?\n?/g, '');
}

function patchRc(file, sourceLine) {
  let txt = exists(file) ? fs.readFileSync(file, 'utf8') : '';
  txt = stripBlocks(txt).replace(/\s+$/, '');
  const block = `# ===== Claude account switcher (edunascimentt.dev) =====\n${sourceLine}\n# ===== end account switcher =====\n`;
  txt = (txt ? txt + '\n\n' : '') + block;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, txt);
  return file;
}

function psProfilePath() {
  for (const sh of ['pwsh', 'powershell']) {
    const r = cp.spawnSync(sh, ['-NoProfile', '-Command', '$PROFILE'], { encoding: 'utf8' });
    if (r.status === 0 && r.stdout.trim()) return r.stdout.trim();
  }
  return path.join(HOME, 'Documents', 'PowerShell', 'Microsoft.PowerShell_profile.ps1');
}

function ensureBashProfile() {
  const bp = path.join(HOME, '.bash_profile');
  let txt = exists(bp) ? fs.readFileSync(bp, 'utf8') : '';
  if (!/bashrc/.test(txt)) {
    txt += (txt ? '\n' : '') + '\n[ -f ~/.bashrc ] && . ~/.bashrc\n';
    fs.writeFileSync(bp, txt);
  }
}

// (Re-)source the switcher from the shell rc files. Idempotent. Returns the files touched.
function wireShells() {
  const bashLine = '[ -f "$HOME/.claude-accounts/switcher.sh" ] && source "$HOME/.claude-accounts/switcher.sh"';
  const patched = [patchRc(path.join(HOME, '.bashrc'), bashLine)];
  ensureBashProfile();
  const shell = process.env.SHELL || '';
  if (/zsh/.test(shell) || process.platform === 'darwin') patched.push(patchRc(path.join(HOME, '.zshrc'), bashLine));
  if (WIN) patched.push(patchRc(psProfilePath(), '. "$HOME\\.claude-accounts\\switcher.ps1"'));
  return patched;
}

function unwireShells() {
  const files = [path.join(HOME, '.bashrc'), path.join(HOME, '.zshrc')];
  if (WIN) files.push(psProfilePath());
  const done = [];
  for (const f of files) {
    if (!exists(f)) continue;
    const before = fs.readFileSync(f, 'utf8'), after = stripBlocks(before);
    if (after !== before) { fs.writeFileSync(f, after); done.push(f); }
  }
  return done;
}

// ── memory-os ───────────────────────────────────────────────────
const hasCmd = (c, args = ['--version']) => { try { return cp.spawnSync(c, args, { stdio: 'ignore' }).status === 0; } catch (_) { return false; } };

// Config dirs of registered accounts that exist on disk.
function accountDirs() {
  return registered().map(profileDir).filter(d => d && exists(d));
}
// Every config dir we may have touched: registered, plus anything under ~/.claude*.
function allConfigDirs() {
  const set = new Set(accountDirs());
  const d0 = path.join(HOME, '.claude');
  if (exists(d0)) set.add(d0);
  let names = [];
  try { names = fs.readdirSync(HOME); } catch (_) {}
  for (const n of names) {
    if (n.startsWith('.claude-') && !SKIP_DIRS.has(n)) {
      const d = path.join(HOME, n);
      try { if (fs.statSync(d).isDirectory()) set.add(d); } catch (_) {}
    }
  }
  return [...set];
}

const isMemHook = (h) => h && typeof h.command === 'string' && /memory-os/.test(h.command) && /\bsession\b/.test(h.command);

function readSettings(dir) {
  const f = path.join(dir, 'settings.json');
  if (!exists(f)) return { file: f, cfg: {} };
  try {
    const cfg = JSON.parse(fs.readFileSync(f, 'utf8'));
    return cfg && typeof cfg === 'object' && !Array.isArray(cfg) ? { file: f, cfg } : { file: f, bad: true };
  } catch (_) { return { file: f, bad: true }; }
}
const writeSettings = (f, cfg) => fs.writeFileSync(f, JSON.stringify(cfg, null, 2) + '\n');

// Add the SessionStart hook to one account. → 'added' | 'present' | 'invalid'
function wireHook(dir) {
  const { file, cfg, bad } = readSettings(dir);
  if (bad) return 'invalid';
  if (!cfg.hooks || typeof cfg.hooks !== 'object') cfg.hooks = {};
  if (!Array.isArray(cfg.hooks.SessionStart)) cfg.hooks.SessionStart = [];
  const entries = cfg.hooks.SessionStart;
  if (entries.some(e => e && Array.isArray(e.hooks) && e.hooks.some(isMemHook))) return 'present';
  entries.push({ hooks: [{ type: 'command', command: HOOK_CMD, timeout: 10 }] });
  writeSettings(file, cfg);
  return 'added';
}

// Remove it again. → 'removed' | 'none' | 'invalid'
function unwireHook(dir) {
  const { file, cfg, bad } = readSettings(dir);
  if (bad) return 'invalid';
  const before = cfg.hooks && Array.isArray(cfg.hooks.SessionStart) ? cfg.hooks.SessionStart : null;
  if (!before) return 'none';
  const after = before.filter(e => !(e && Array.isArray(e.hooks) && e.hooks.some(isMemHook)));
  if (after.length === before.length) return 'none';
  if (after.length) cfg.hooks.SessionStart = after;
  else { delete cfg.hooks.SessionStart; if (!Object.keys(cfg.hooks).length) delete cfg.hooks; }
  writeSettings(file, cfg);
  return 'removed';
}

function linkAccount(dir) {
  const l = path.join(dir, 'memory-os');
  try {
    const st = fs.lstatSync(l);
    if (!st.isSymbolicLink()) return 'blocked';           // a real directory: leave it alone
    if (real(l) === real(MEM)) return 'ok';
    fs.unlinkSync(l);
  } catch (_) {}
  try { fs.symlinkSync(MEM, l, 'dir'); return 'linked'; } catch (_) { return 'failed'; }
}
function unlinkAccount(dir) {
  const l = path.join(dir, 'memory-os');
  try {
    if (fs.lstatSync(l).isSymbolicLink() && real(l) === real(MEM)) { fs.unlinkSync(l); return true; }
  } catch (_) {}
  return false;
}

// Files that belong to the memory-os system (everything but the private memory/ and dotfiles).
function memorySystemFiles(root) {
  const res = [];
  (function walk(dir, rel) {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      if (e.name.startsWith('.')) continue;
      if (!rel && e.name === 'memory') continue;
      const r = rel ? rel + '/' + e.name : e.name;
      if (e.isDirectory()) walk(path.join(dir, e.name), r);
      else if (e.isFile()) res.push(r);
    }
  })(root, '');
  return res.sort();
}

// The content the old git clone had at HEAD, read-only (never writes inside .git).
function gitHeadBlob(rel) {
  if (!exists(path.join(MEM, '.git'))) return null;
  const r = cp.spawnSync('git', ['-C', MEM, '--no-optional-locks', 'cat-file', 'blob', 'HEAD:' + rel], { maxBuffer: 1 << 26 });
  return r.status === 0 ? r.stdout : null;
}

// Copy the system files into ~/.memory-os. A file that differs from what we are about to
// write is only overwritten silently if it is pristine (what we installed last time, or
// what the old git clone had at HEAD); anything else is backed up first.
function syncMemoryFiles() {
  const from = path.join(SRC, 'memory-os');
  const recFile = path.join(MEM, '.installed.json');
  const rec = (readJson(recFile) || {}).files || {};
  const next = {};
  const res = { added: 0, updated: 0, backedUp: [], same: 0 };
  let backupDir = null;
  fs.mkdirSync(MEM, { recursive: true });
  for (const rel of memorySystemFiles(from)) {
    const s = path.join(from, rel), d = path.join(MEM, ...rel.split('/'));
    const buf = fs.readFileSync(s);
    next[rel] = sha(buf);
    if (exists(d)) {
      const cur = fs.readFileSync(d);
      if (cur.equals(buf)) { res.same++; chmodFor(d, s); continue; }
      const head = gitHeadBlob(rel);
      const pristine = rec[rel] === sha(cur) || (head && head.equals(cur));
      if (!pristine) {
        backupDir = backupDir || path.join(MEM, '.backup', new Date().toISOString().replace(/[:.]/g, '-'));
        const b = path.join(backupDir, ...rel.split('/'));
        fs.mkdirSync(path.dirname(b), { recursive: true });
        fs.copyFileSync(d, b);
        res.backedUp.push(rel);
      }
      res.updated++;
    } else res.added++;
    writeAtomic(d, buf);
    chmodFor(d, s);
  }
  writeAtomic(recFile, JSON.stringify({ version: pkgVersion(), files: next }, null, 2) + '\n');
  res.backupDir = backupDir;
  return res;
}
function chmodFor(dst, src) {
  try { fs.chmodSync(dst, fs.statSync(src).mode & 0o111 ? 0o755 : 0o644); } catch (_) {}
}

// Seed the private memory from the templates, only if there is none yet. A memory/
// that only holds projects/ (the joined account memories) counts as none: it was
// created by `memory join` before memory-os was installed.
function seedMemory() {
  const mem = path.join(MEM, 'memory');
  if (lexists(mem)) {
    try { if (fs.readdirSync(mem).some(n => n !== 'projects')) return false; } catch (_) { return false; }
  }
  const tpl = path.join(MEM, 'templates', 'global');
  if (!exists(tpl)) return false;
  fs.mkdirSync(path.join(mem, 'journal'), { recursive: true });
  for (const f of fs.readdirSync(tpl)) {
    if (!f.endsWith('.md')) continue;
    const dst = path.join(mem, f === 'log.md' ? path.join('journal', 'log.md') : f);
    if (!lexists(dst)) fs.copyFileSync(path.join(tpl, f), dst);
  }
  return true;
}

function linkMemoryBin() {
  const l = path.join(BINDIR, 'memory-os');
  const target = path.join(MEM, 'bin', 'memory-os');
  fs.mkdirSync(BINDIR, { recursive: true });
  if (lexists(l)) {
    try {
      if (!fs.lstatSync(l).isSymbolicLink()) return 'blocked';
      fs.unlinkSync(l);
    } catch (_) { return 'blocked'; }
  }
  fs.symlinkSync(target, l);
  return 'linked';
}

const onPath = (dir) => (process.env.PATH || '').split(path.delimiter).some(p => p && path.resolve(p) === path.resolve(dir));

// Install (or refresh) memory-os. `fresh` true = first install, print the full notes.
// Returns a short status string for the summary box.
function installMemory({ fresh }) {
  if (WIN) {
    line(step('memory-os', 'skipped on native Windows (needs bash + symlinks; use WSL)', false));
    return 'skipped (Windows)';
  }
  if (!exists(path.join(SRC, 'memory-os', 'bin', 'memory-os'))) {
    line(step('memory-os', 'files missing from this copy', false));
    return 'files missing';
  }
  if (!hasCmd('bash')) {
    line(step('memory-os', 'bash not found: skipped. Install bash, then: claude-accounts memory install', false));
    return 'skipped (no bash)';
  }
  const r = syncMemoryFiles();
  const seeded = seedMemory();
  line(step('memory-os', `${tilde(MEM)}  ${r.added + r.updated ? `${r.added} new, ${r.updated} updated` : 'up to date'}`));
  if (r.backedUp.length) {
    line(step('backup', `${r.backedUp.length} locally edited file(s) saved in ${tilde(r.backupDir)}`, false));
  }
  line(step('memory', seeded ? `${tilde(path.join(MEM, 'memory'))} created (private, yours)` : `${tilde(path.join(MEM, 'memory'))} left untouched`));
  const bl = linkMemoryBin();
  line(step('command', bl === 'blocked' ? `${tilde(path.join(BINDIR, 'memory-os'))} exists and is not ours: left alone` : tilde(path.join(BINDIR, 'memory-os')), bl !== 'blocked'));
  if (bl === 'linked' && !onPath(BINDIR)) note(`   ${tilde(BINDIR)} is not on your PATH; add it to your shell rc to use \`memory-os\` directly`);
  let hooks = 0, links = 0;
  for (const d of accountDirs()) {
    const h = wireHook(d);
    if (h === 'invalid') line(step('hook', `${tilde(d)}/settings.json is not valid JSON: left alone`, false));
    else hooks++;
    if (linkAccount(d) !== 'blocked') links++;
  }
  line(step('accounts', `${hooks} SessionStart hook(s), ${links} link(s)`));
  if (!hasCmd('python3')) {
    line(step('python3', 'not found: `memory-os init` and `memory-os accounts` need it; the rest works', false));
  }
  if (fresh) {
    out('');
    note('memory-os adds a SessionStart hook to each account\'s settings.json so Claude knows where your private memory lives. It only prints a pointer; it sends nothing.');
    note('Skip it: claude-accounts install --no-memory');
    note('Remove it: claude-accounts memory off');
  }
  return 'on';
}

// Undo the wiring (hooks, links, ~/.local/bin link). Never touches ~/.memory-os/memory.
function removeMemoryWiring() {
  let hooks = 0, links = 0;
  for (const d of allConfigDirs()) {
    if (unwireHook(d) === 'removed') hooks++;
    if (unlinkAccount(d)) links++;
  }
  let bin = false;
  const l = path.join(BINDIR, 'memory-os');
  try {
    if (fs.lstatSync(l).isSymbolicLink() && real(l) === real(path.join(MEM, 'bin', 'memory-os'))) { fs.unlinkSync(l); bin = true; }
  } catch (_) {}
  return { hooks, links, bin };
}

// Remove the memory-os system files, but only from a copy we own (no .git) and never memory/.
function removeMemorySystem() {
  if (!exists(MEM) || exists(path.join(MEM, '.git'))) return false;
  for (const n of ['bin', 'templates', 'CLAUDE.md', 'README.md', 'LICENSE', 'install.sh', '.installed.json']) {
    fs.rmSync(path.join(MEM, n), { recursive: true, force: true });
  }
  return true;
}

// ── install ─────────────────────────────────────────────────────
async function install() {
  banner();
  const memoryOnly = hasFlag('--memory-only');
  const wantMemory = !hasFlag('--no-memory');
  copyEngine();

  let cfg = readConfig();
  if (!memoryOnly) {
    if (process.stdin.isTTY && !ASSUME_YES) cfg = await configFlow(cfg);
    else if (!cfg) cfg = { command: 'claude', overrideClaude: true, window: '5h' };
  } else if (!cfg) cfg = { command: 'claude', overrideClaude: true, window: '5h' };
  // --no-memory is remembered; --memory-only turns memory-os back on.
  if (!wantMemory) cfg.memory = false;
  else if (memoryOnly) cfg.memory = true;
  writeConfig(cfg);

  const r = buildRegistry();
  const patched = memoryOnly ? [] : wireShells();
  const wasInstalled = exists(path.join(MEM, 'bin', 'memory-os'));
  const m = writeManifest();

  line(`  ${OFF}Installed${RS}  ${FT}v${m.version} · ${m.channel}${RS}`);
  line(step('engine', tilde(DST)));
  line(step('options', `${cfg.command} · ${windowLabel(cfg)} usage`));
  line(step('accounts', r.created ? `${r.count} found: ${r.keys.join(', ')}` : 'kept your existing list'));
  patched.forEach((f) => line(step('shell', tilde(f))));

  let mem = 'off';
  if (cfg.memory === false) {
    line(step('memory-os', 'off (you chose --no-memory). Turn on: claude-accounts memory install', false));
  } else mem = installMemory({ fresh: !wasInstalled });
  out('');

  const c = cfg.command;
  const narrow = cols() < 50;
  const row = (name, desc) => (narrow ? [`${OR}${name}${RS}`, `  ${DIM}${desc}${RS}`] : [`${OR}${name.padEnd(24)}${RS}${DIM}${desc}${RS}`]);
  const lines = [`${OFF}Done${RS} ${DIM}· open a new terminal, then:${RS}`, ''];
  lines.push(...row(c, 'pick an account'), ...row('claude-accounts config', 'settings'), ...row('claude-accounts update', 'get the latest version'));
  if (mem === 'on') lines.push(...row('claude-accounts memory join', 'one memory for all accounts'), ...row('memory-os', 'add memory to a repo'));
  if (c !== 'claude') lines.push('', `${FT}your normal 'claude' stays untouched${RS}`);
  out(box(lines));
  out('');
}

// ── sync ────────────────────────────────────────────────────────
// No prompts. Refreshes the engine and memory-os files; leaves config and the account
// list alone. Run by `update`, and by the picker after a package upgrade.
function sync() {
  if (!exists(DST)) { console.error('claude-accounts is not installed here: run `claude-accounts` first.'); process.exit(1); }
  copyEngine();
  const m = writeManifest();
  const cfg = readConfig() || {};
  let mem = 'off';
  if (cfg.memory !== false && !WIN && exists(path.join(MEM, 'bin', 'memory-os')) && hasCmd('bash')) {
    const r = syncMemoryFiles();
    seedMemory();
    linkMemoryBin();
    for (const d of accountDirs()) { wireHook(d); linkAccount(d); }
    mem = r.backedUp.length ? `on, ${r.backedUp.length} edited file(s) backed up in ${tilde(r.backupDir)}` : 'on';
  }
  if (!QUIET) {
    banner();
    line(step('synced', `v${m.version} · ${m.channel}`));
    line(step('memory-os', mem));
    out('');
  }
}

// ── update ──────────────────────────────────────────────────────
function run(cmd, args, opts = {}) {
  const r = cp.spawnSync(cmd, args, Object.assign({ stdio: 'inherit', shell: WIN && cmd === 'npm' }, opts));
  return r.status === 0;
}

function update() {
  banner();
  const m = readManifest();
  if (!m) { line(`  ${YEL}not installed${RS}: run ${OFF}claude-accounts${RS}\n`); process.exit(1); }
  const before = m.version;
  let ok = false;
  if (m.channel === 'brew') {
    line(`  ${DIM}brew update && brew upgrade claude-accounts${RS}`);
    // Refresh the taps first: `brew upgrade` alone can miss a release from the last day.
    ok = run('brew', ['update', '--quiet']) && run('brew', ['upgrade', 'edunascimentt/tap/claude-accounts']);
  } else if (m.channel === 'npm') {
    line(`  ${DIM}npm install -g ${TARBALL_URL}${RS}`);
    ok = run('npm', ['install', '-g', TARBALL_URL]);
  } else if (m.channel === 'script') {
    if (!hasCmd('curl') || !hasCmd('bash')) { console.error('  update needs curl and bash'); process.exit(1); }
    line(`  ${DIM}re-running install.sh${RS}`);
    ok = run('bash', ['-c', `curl -fsSL "$1" | bash -s -- --sync`, 'ca-update', INSTALL_SH_URL]);
    out('');
    return finishUpdate(ok, before, true);
  } else {
    const src = m.source;
    if (src && exists(path.join(src, '.git'))) {
      line(`  ${DIM}git pull in ${tilde(src)}${RS}`);
      ok = run('git', ['-C', src, 'pull', '--ff-only']);
    } else {
      line(`  ${YEL}!${RS} installed from a folder${src ? ' (' + tilde(src) + ')' : ''} with no git history.`);
      line(`    Download a new release and run its setup.js, or reinstall with brew or npm.`);
      process.exit(1);
    }
  }
  finishUpdate(ok, before, false);
}

function finishUpdate(ok, before, synced) {
  if (!ok) { line(`  ${RED}update failed${RS}: nothing changed on your accounts.`); process.exit(1); }
  if (!synced) {
    // The package manager replaced the files; copy them into ~/.claude-accounts.
    const m = readManifest();
    const src = m && m.source && exists(path.join(m.source, 'setup.js')) ? m.source : null;
    const r = src
      ? cp.spawnSync(process.execPath, [path.join(src, 'setup.js'), 'sync', '--quiet'], { stdio: 'inherit' })
      : { status: 1 };
    if (r.status !== 0) {
      line(`  ${YEL}!${RS} package updated; run ${OFF}claude-accounts${RS} once to finish.`);
      return;
    }
  }
  const after = (readManifest() || {}).version;
  out('');
  line(after && after !== before ? `  ${GR}✓${RS} updated ${before} → ${OFF}${after}${RS}` : `  ${GR}✓${RS} already on the latest (${OFF}${after || before}${RS})`);
  out('');
}

// ── config menu ─────────────────────────────────────────────────
async function configMenu() {
  banner();
  if (!exists(path.join(DST, 'acctinfo.js'))) { line(`  ${YEL}not installed${RS}: run ${OFF}claude-accounts${RS}\n`); return; }
  if (!process.stdin.isTTY) { status(); return; }
  const cfg = readConfig() || { command: 'claude', overrideClaude: true, window: '5h' };
  const memLabel = () => (WIN ? 'not on Windows' : cfg.memory === false ? 'off' : 'on');
  const joinLabel = () => (cfg.shareMemory === true ? `on, ${Mem.storeCount(HOME)} files` : 'off');
  for (;;) {
    line(`  ${OFF}Settings${RS}  ${FT}${tilde(DST)}${RS}`);
    out('');
    line(`    ${OR}1${RS}  launch command   ${OFF}${cfg.command}${RS} ${DIM}${cfg.overrideClaude === false ? '· claude stays native' : '· overrides claude'}${RS}`);
    line(`    ${OR}2${RS}  usage window     ${OFF}${windowLabel(cfg)}${RS}`);
    line(`    ${OR}3${RS}  join memories    ${OFF}${joinLabel()}${RS} ${DIM}· one memory for all accounts${RS}`);
    line(`    ${OR}4${RS}  memory-os        ${OFF}${memLabel()}${RS}`);
    line(`    ${OR}5${RS}  update           ${OFF}v${(readManifest() || {}).version || pkgVersion()}${RS} ${DIM}· goes online${RS}`);
    line(`    ${OR}6${RS}  re-wire shells   ${DIM}· repair rc files${RS}`);
    line(`    ${OR}7${RS}  uninstall`);
    line(`    ${OR}0${RS}  save & exit`);
    out('');
    const c = await ask(`  choose ${DIM}[0-7]${RS} `, '0');
    out('');
    if (c === '1') { cfg.command = await editCommand(cfg); cfg.overrideClaude = cfg.command === 'claude'; writeConfig(cfg); line(`  ${GR}✓${RS} saved\n`); }
    else if (c === '2') { cfg.window = await editWindow(cfg); writeConfig(cfg); line(`  ${GR}✓${RS} saved\n`); }
    else if (c === '3') {
      if (cfg.shareMemory === true) {
        const a = await ask(`    1) sync now   2) stop sharing   ${DIM}[1]${RS} `, '1');
        out('');
        if (a === '2') { memoryUnjoin(); cfg.shareMemory = false; } else memorySync();
      } else { memoryJoin(); cfg.shareMemory = true; cfg.memory = true; }
      out('');
    }
    else if (c === '4') {
      if (cfg.memory === false) { cfg.memory = true; writeConfig(cfg); installMemory({ fresh: true }); }
      else { cfg.memory = false; writeConfig(cfg); memoryOff(); }
      out('');
    }
    else if (c === '5') { update(); return; }
    else if (c === '6') { for (const f of wireShells()) line(`  ${GR}✓${RS} wired  ${FT}${tilde(f)}${RS}`); out(''); }
    else if (c === '7') { await uninstall(); return; }
    else { note('open a new terminal for changes to take effect.\n'); return; }
  }
}

// ── joined memory ───────────────────────────────────────────────
function printSync(r) {
  if (r.locked) { line(step('memory', 'another sync is running: try again in a moment', false)); return false; }
  line(step('accounts', `${r.accounts} read`));
  line(step('projects', `${r.projects}, ${r.files} file${r.files === 1 ? '' : 's'} in ${tilde(Mem.storeRoot(HOME))}`));
  line(step('conflicts', r.conflicts ? `${r.conflicts} older cop${r.conflicts === 1 ? 'y' : 'ies'} kept next to the newest (named --from-<account>)` : 'none'));
  if (r.partial) line(step('partial', 'ran out of time: the next sync finishes the job', false));
  for (const e of r.errors.slice(0, 5)) line(step('error', `${tilde(e.path)}: ${e.error}`, false));
  if (r.errors.length > 5) line(step('error', `${r.errors.length - 5} more`, false));
  for (const o of r.oversize) {
    line(step('too long', `${o.slug}: MEMORY.md has ${o.lines} lines, ${Math.round(o.bytes / 1024)}KB; Claude only loads 200 lines or 25KB of it`, false));
  }
  return r.errors.length === 0;
}
const shareOn = () => (readConfig() || {}).shareMemory === true;

// Turn sharing on (installing memory-os first when it is missing) and sync now.
function memoryJoin() {
  if (!exists(path.join(DST, 'acctinfo.js'))) { line(`  ${YEL}not installed${RS}: run ${OFF}claude-accounts${RS}\n`); process.exit(1); }
  const cfg = readConfig() || { command: 'claude', overrideClaude: true, window: '5h' };
  if (!exists(path.join(MEM, 'bin', 'memory-os'))) { cfg.memory = true; writeConfig(cfg); installMemory({ fresh: true }); out(''); }
  cfg.shareMemory = true;
  writeConfig(cfg);
  line(`  ${OFF}Joining memories${RS}  ${FT}every account, registered or not${RS}`);
  const ok = printSync(Mem.syncAll({ home: HOME, regPath: REG, waitMs: 15000 }));
  out('');
  line(`  ${GR}✓${RS} ${OFF}shared from now on${RS}  ${FT}synced when the picker opens, when you pick an account, and at session start${RS}`);
  note('Delete accounts freely: their memory stays in the store. Stop sharing with: claude-accounts memory unjoin');
  out('');
  return ok;
}
function memorySync() {
  if (!shareOn()) { line(`  ${YEL}!${RS} memories are not joined yet: run ${OFF}claude-accounts memory join${RS}\n`); process.exit(1); }
  const ok = printSync(Mem.syncAll({ home: HOME, regPath: REG, waitMs: 15000 }));
  out('');
  if (!ok) process.exit(1);
}
function memoryUnjoin() {
  const cfg = readConfig();
  if (cfg) { cfg.shareMemory = false; writeConfig(cfg); }
  line(`  ${GR}✓${RS} ${OFF}no longer sharing${RS}  ${FT}every account keeps the files it has; the store stays in ${tilde(Mem.storeRoot(HOME))}${RS}`);
  out('');
}

function memory() {
  const sub = (process.argv[3] || 'status').toLowerCase();
  const rest = process.argv.slice(4);
  if (sub === 'install') {
    banner();
    const cfg = readConfig();
    if (cfg) { cfg.memory = true; writeConfig(cfg); }
    installMemory({ fresh: true });
    out('');
    return;
  }
  if (sub === 'off' || sub === 'disable') {
    banner();
    const cfg = readConfig();
    if (cfg) { cfg.memory = false; writeConfig(cfg); }
    memoryOff();
    out('');
    return;
  }
  if (sub === 'join') { banner(); if (!memoryJoin()) process.exit(1); return; }
  if (sub === 'sync') { banner(); memorySync(); return; }
  if (sub === 'unjoin') { banner(); memoryUnjoin(); return; }
  const bin = path.join(MEM, 'bin', 'memory-os');
  if (!exists(bin)) {
    console.error('memory-os is not installed. Run: claude-accounts memory install');
    process.exit(1);
  }
  const r = cp.spawnSync('bash', [bin, sub, ...rest], { stdio: 'inherit' });
  if (sub === 'status') console.log(`\njoined memories: ${shareOn() ? `on (${Mem.storeCount(HOME)} files in ${tilde(Mem.storeRoot(HOME))})` : 'off (claude-accounts memory join)'}`);
  process.exit(r.status == null ? 1 : r.status);
}

// ── restore ─────────────────────────────────────────────────────
function engineFile() {
  return exists(path.join(DST, 'acctinfo.js')) ? path.join(DST, 'acctinfo.js') : path.join(SRC, 'acctinfo.js');
}
function engine(args) {
  return cp.spawnSync(process.execPath, [engineFile(), ...args], { encoding: 'utf8' });
}

function restore() {
  banner();
  const key = process.argv[3];
  if (!key) {
    const r = engine(['restorable', REG]);
    if (r.status !== 0) { console.error(r.stderr || '  this engine cannot list accounts to restore: run claude-accounts update'); process.exit(1); }
    const rows = r.stdout.split('\n').filter(Boolean).map(l => l.split('\t'));
    if (!rows.length) { line(`  ${DIM}nothing to restore: every account on disk is already in the list.${RS}\n`); return; }
    line(`  ${OFF}On disk, not in your list${RS}`);
    for (const [k, d] of rows) line(`    ${OR}•${RS} ${OFF}${k}${RS}  ${FT}${tilde(d)}${RS}`);
    out('');
    note('bring one back with:  claude-accounts restore <key>');
    out('');
    return;
  }
  const r = engine(['restore', REG, key]);
  if (r.status !== 0) { console.error((r.stderr || r.stdout || 'restore failed').trim()); process.exit(1); }
  line(`  ${GR}✓${RS} ${OFF}${key}${RS} is back in your account list`);
  out('');
}

// ── uninstall ───────────────────────────────────────────────────
// Removes the shell wiring, the memory-os wiring and ~/.claude-accounts. Never deletes
// ~/.memory-os/memory. Account dirs (logins + history) are deleted only with --purge or an
// explicit yes; a registered DEFAULT (~/.claude) needs its own separate confirmation.
async function uninstall() {
  banner();
  const purgeFlag = hasFlag('--purge', '--all');
  const assumeYes = purgeFlag || ASSUME_YES;

  if (process.stdin.isTTY && !assumeYes) {
    const go = await ask(`  Remove claude-accounts and its shell wiring from this system? ${DIM}[y/N]${RS} `, 'n');
    if (!/^y/i.test(go)) { line(`  ${DIM}cancelled: nothing changed.${RS}\n`); return; }
  }

  for (const f of unwireShells()) line(step('unwired', tilde(f)));

  const hadMemory = exists(MEM);
  const w = removeMemoryWiring();
  if (hadMemory || w.hooks || w.links) line(step('memory-os', `${w.hooks} hook(s), ${w.links} link(s)${w.bin ? ', command' : ''} removed`));

  // accounts: optional purge
  const prefix = path.join(HOME, '.claude-');
  const profiles = registered();
  const others = profiles.filter(p => p.dir && p.dir !== 'DEFAULT').map(p => ({ p, dir: profileDir(p) }))
    .filter(x => x.dir.startsWith(prefix) && x.dir !== DST && !SKIP_DIRS.has(path.basename(x.dir)) && exists(x.dir));
  const def = profiles.find(p => p.dir === 'DEFAULT');
  let purge = purgeFlag;
  if (others.length && process.stdin.isTTY && !purgeFlag) {
    line(`  ${DIM}isolated accounts (own login + history):${RS}`);
    for (const a of others) line(`     ${FT}${a.p.label}  ·  ${tilde(a.dir)}${RS}`);
    const ans = await ask(`  ${YEL}Also permanently delete these ${others.length} account dir(s)?${RS} ${DIM}logins and history cannot be undone, memory is kept [y/N]${RS} `, 'n');
    purge = /^y/i.test(ans);
  }
  if (purge) {
    for (const a of others) {
      // memory is not disposable: it goes into the central store first, and a failure keeps the account
      const saved = Mem.saveAccount({ home: HOME, dir: a.dir });
      if (!saved.ok) { line(step('kept', `${tilde(a.dir)}: its memory could not be saved (${saved.errors[0] ? saved.errors[0].error : 'unknown'})`, false)); continue; }
      if (saved.saved) line(step('memory', `${saved.saved} file${saved.saved === 1 ? '' : 's'} from ${a.p.label} kept in ${tilde(Mem.storeRoot(HOME))}`));
      try { fs.rmSync(a.dir, { recursive: true, force: true }); Mem.forgetAccount(HOME, a.dir); line(step('deleted', tilde(a.dir))); }
      catch (e) { line(step('failed', `${tilde(a.dir)}: ${e.message}`, false)); }
    }
  }
  if (def && (purge || purgeFlag)) {
    // Separate, explicit question; no flag, no -y, no pipe can answer it.
    line(`  ${YEL}Your default account (${tilde(path.join(HOME, '.claude'))} + ~/.claude.json) is registered.${RS}`);
    const ans = await askStrict(`  Type ${OFF}delete default${RS} to delete it permanently, anything else keeps it: `);
    if (ans.toLowerCase() === 'delete default') {
      const r = engine(['remove', REG, def.key, '--purge']);
      line(r.status === 0 ? step('deleted', 'default account') : step('failed', 'default account not deleted: ' + (r.stderr || '').trim().split('\n')[0], false));
    } else {
      line(step('kept', 'default account (needs an interactive "delete default")', false));
    }
  }

  // script channel: the download + the command link
  const m = readManifest();
  if (m && m.channel === 'script') {
    const l = path.join(BINDIR, 'claude-accounts');
    try { if (fs.lstatSync(l).isSymbolicLink()) fs.unlinkSync(l); } catch (_) {}
    if (real(SRC) !== real(SHARE)) fs.rmSync(SHARE, { recursive: true, force: true });
    else setTimeout(() => fs.rmSync(SHARE, { recursive: true, force: true }), 0);
  }
  if (exists(DST)) {
    try { fs.rmSync(DST, { recursive: true, force: true }); line(step('removed', tilde(DST))); }
    catch (e) { line(step('failed', `${tilde(DST)}: ${e.message}`, false)); }
  }
  const sysRemoved = removeMemorySystem();

  out('');
  line(`  ${OFF}claude-accounts removed.${RS}`);
  note('Open a new terminal so the shell forgets it.');
  if (exists(path.join(MEM, 'memory'))) {
    line(`  ${GR}✓${RS} ${OFF}your memory is kept:${RS}`);
    line(`    ${OFF}${tilde(path.join(MEM, 'memory'))}${RS}`);
    if (!sysRemoved) note(`  ${tilde(MEM)} is a git clone: its files were left alone.`);
  }
  if (!purge && others.length) note(`  kept ${others.length} account dir(s); delete ~/.claude-<name> by hand to remove those too.`);
  if (m && m.channel === 'brew') note('  to remove the package too: brew uninstall claude-accounts');
  if (m && m.channel === 'npm') note('  to remove the package too: npm rm -g claude-accounts');
  out('');
}

// ── wire, status ────────────────────────────────────────────────
function wire() {
  banner();
  for (const f of wireShells()) line(`  ${GR}✓${RS} wired  ${FT}${tilde(f)}${RS}`);
  note('reload your shell (new terminal) to pick up changes.\n');
}

function status() {
  banner();
  if (!exists(DST)) { line(`  ${YEL}not installed${RS}: run ${OFF}claude-accounts${RS}\n`); return; }
  const m = readManifest() || {};
  const cfg = readConfig();
  line(`  ${DIM}version ${OFF}${m.version || pkgVersion(DST)}${DIM} · via ${OFF}${m.channel || 'unknown'}${RS}`);
  if (cfg) line(`  ${DIM}command ${OFF}${cfg.command}${DIM} · usage ${OFF}${windowLabel(cfg)}${RS}`);
  const mem = WIN ? 'not on Windows' : cfg && cfg.memory === false ? 'off' : exists(path.join(MEM, 'bin', 'memory-os')) ? 'on' : 'not installed';
  line(`  ${DIM}memory-os ${OFF}${mem}${DIM} · joined memories ${OFF}${shareOn() ? 'on' : 'off'}${RS}`);
  out('');
  const j = readJson(REG);
  const profiles = j && Array.isArray(j.profiles) ? j.profiles : [];
  const primary = j && j.primary ? j.primary : (profiles.find(p => p.dir === 'DEFAULT') || profiles[0] || {}).key;
  line(`  ${profiles.length} account${profiles.length === 1 ? '' : 's'}${profiles.length ? ':' : ''}`);
  for (const p of profiles) line(`    ${OR}•${RS} ${OFF}${p.label || p.key}${RS}${p.key === primary ? ` ${OR}★${RS}` : ''}  ${FT}${p.dir === 'DEFAULT' ? '~/.claude (default)' : tilde(p.dir)}${RS}`);
  if (!profiles.length) note('   none: add one from the picker, or: claude-accounts restore');
  out('');
}

// ── main ────────────────────────────────────────────────────────
const USAGE = 'usage: claude-accounts [install | sync | update | config | status | wire | memory [join | sync | unjoin] | restore | uninstall [--purge]]';

async function main() {
  const cmd = (process.argv[2] || 'install').toLowerCase();
  if (cmd === 'install') await install();
  else if (cmd === 'sync') sync();
  else if (cmd === 'update' || cmd === 'upgrade') update();
  else if (cmd === 'config' || cmd === 'reconfigure' || cmd === 'settings') await configMenu();
  else if (cmd === 'wire' || cmd === 'rewire') wire();
  else if (cmd === 'memory') memory();
  else if (cmd === 'restore') restore();
  else if (cmd === 'uninstall' || cmd === 'remove') await uninstall();
  else if (cmd === 'status') status();
  else if (cmd === '--version' || cmd === '-v' || cmd === 'version') console.log(pkgVersion());
  else { console.log(USAGE); process.exit(cmd === '--help' || cmd === 'help' || cmd === '-h' ? 0 : 1); }
}

if (require.main === module) {
  main().catch(e => { console.error(`claude-accounts: ${e.message}`); process.exit(1); });
} else {
  module.exports = { detectChannel, clip, box, wireHook, unwireHook };
}
