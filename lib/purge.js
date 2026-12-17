'use strict';
// Deleting an account's files for real. This is the dangerous part, so it is
// deliberately narrow:
//  * only ~/.claude (+ ~/.claude.json and its .backup) or ~/.claude-<name>
//    directly under HOME is ever touched; never .claude-accounts / .claude-shared
//  * symlinks are never followed: a link is removed, what it points at survives
//    (a linked memory-os stays intact)
//  * `claude auth logout` (clears the Keychain token) only runs against the
//    real HOME, never a throwaway one, and with a timeout
const fs = require('fs');
const os = require('os');
const path = require('path');
const cp = require('child_process');
const { FORBIDDEN, realDir } = require('./registry');

// What would be deleted for this profile? -> { paths } or { error }.
function purgePlan(pr, home) {
  home = path.resolve(home);
  if (!home || home === path.parse(home).root) return { error: 'refusing: HOME is the filesystem root' };
  if (pr.dir === 'DEFAULT') {
    return { paths: [path.join(home, '.claude'), path.join(home, '.claude.json'), path.join(home, '.claude.json.backup')] };
  }
  const dir = path.resolve(pr.dir), name = path.basename(dir);
  if (path.dirname(dir) !== home) return { error: `refusing: ${dir} is not directly under ${home}` };
  if (!/^\.claude-[A-Za-z0-9._-]+$/.test(name)) return { error: `refusing: ${name} is not a .claude-<name> directory` };
  if (FORBIDDEN.has(name)) return { error: `refusing: ${name} is not an account directory` };
  return { paths: [dir] };
}

// Remove one path without following symlinks. Missing is fine.
function removePath(p) {
  let st;
  try { st = fs.lstatSync(p); } catch (e) { if (e.code === 'ENOENT') return; throw e; }
  if (st.isDirectory()) fs.rmSync(p, { recursive: true, force: true });   // rmSync unlinks links, never follows
  else fs.unlinkSync(p);                                                 // file or symlink
}

// Delete everything the plan lists. -> { ok, deleted: [path], failed: [{ path, error }] }
function purgeProfile(pr, home) {
  const plan = purgePlan(pr, home);
  if (plan.error) return { ok: false, deleted: [], failed: [{ path: pr.dir, error: plan.error }] };
  const deleted = [], failed = [];
  for (const p of plan.paths) {
    if (!fs.existsSync(p) && !isLink(p)) continue;
    try { removePath(p); deleted.push(p); } catch (e) { failed.push({ path: p, error: e.message }); }
  }
  return { ok: failed.length === 0, deleted, failed };
}
function isLink(p) { try { return fs.lstatSync(p).isSymbolicLink(); } catch (_) { return false; } }

// Symlinks held by OTHER registered accounts that point into `target`. Deleting
// would leave them dangling, so the UI warns first. Bounded depth and count.
// -> [{ from, to }]
function linksInto(target, others, home) {
  const hits = [];
  const roots = [path.resolve(target)];
  try { roots.push(fs.realpathSync(target)); } catch (_) {}
  const inside = p => roots.some(r => p === r || p.startsWith(r + path.sep));
  let seen = 0;
  function walk(dir, depth) {
    let ents;
    try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch (_) { return; }
    for (const e of ents) {
      if (++seen > 20000 || hits.length >= 20) return;
      const full = path.join(dir, e.name);
      if (e.isSymbolicLink()) {
        try {
          const to = path.resolve(dir, fs.readlinkSync(full));
          if (inside(to)) hits.push({ from: full, to });
        } catch (_) {}
      } else if (e.isDirectory() && depth < 4 && e.name !== 'node_modules' && e.name !== '.git') walk(full, depth + 1);
    }
  }
  for (const pr of others) {
    const d = realDir(pr, home);
    if (path.resolve(d) !== roots[0]) walk(d, 0);
  }
  return hits;
}

// Best effort: tell Claude to log out so the Keychain token goes too. Skipped
// unless `home` is the real home directory of this user (the Keychain is not
// scoped by HOME, so a throwaway HOME must never trigger it).
// -> { ran, status?, skipped? }
function logout(pr, opts) {
  opts = opts || {};
  const realHome = opts.realHome || os.userInfo().homedir;
  if (path.resolve(opts.home) !== path.resolve(realHome)) return { ran: false, skipped: 'not the real HOME' };
  const env = { ...process.env };
  if (pr.dir === 'DEFAULT') delete env.CLAUDE_CONFIG_DIR; else env.CLAUDE_CONFIG_DIR = pr.dir;
  const bin = opts.bin || (process.platform === 'win32' ? 'claude.exe' : 'claude');
  try {
    const r = cp.spawnSync(bin, ['auth', 'logout'], { env, stdio: 'ignore', timeout: opts.timeoutMs || 8000 });
    return { ran: !r.error, status: r.status };
  } catch (_) { return { ran: false, skipped: 'failed to start' }; }
}

module.exports = { purgePlan, purgeProfile, linksInto, logout };
