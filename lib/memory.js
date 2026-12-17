'use strict';
// Joining the automatic memory of every account into one central store, so that
// accounts can be deleted without losing what Claude learned ("accounts are
// disposable, memory is not").
//
// Claude Code keeps automatic memory in <config dir>/projects/<slug>/memory/:
// MEMORY.md (an index, only its first 200 lines / 25KB load) plus topic files,
// possibly in subfolders. A symlinked memory folder makes Claude ask permission
// for every read and write, so every account must hold REAL files. Hence a
// central store, ~/.memory-os/memory/projects/<slug>/..., and a three-way sync
// between each account and the store.
//
// Per file, per account: `a` = hash in the account, `s` = hash in the store,
// `b` = hash recorded at the last sync (the base manifest, ~/.memory-os/.sync/).
//   a == s                  nothing
//   only one side changed   copy it over
//   no base (first contact) copy what is missing, delete nothing
//   both changed            MEMORY.md: union of lines; other files: newest mtime
//                           keeps the name, the older one becomes <name>--from-<who>.md
//   deleted in one account  (a == b, s gone / s == b, a gone) deleted elsewhere too,
//                           after a copy in ~/.memory-os/.backup/
// A missing account, projects folder, memory folder or store is NOT a deletion:
// nothing is ever propagated from an absence we cannot attribute to a deliberate delete.
// The run gathers every account into the store first, then writes the store out
// to every registered account, so one run converges and a second changes nothing.
// Nothing here reads or writes credentials; only files under projects/*/memory/.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { FORBIDDEN, readReg, realDir } = require('./registry');
const { loadConfig } = require('./config');

const INDEX = 'MEMORY.md';
const INDEX_MAX_LINES = 200, INDEX_MAX_BYTES = 25 * 1024;   // what Claude loads at session start
const MAX_FILE = 8 * 1024 * 1024;                           // a memory file this big is not memory
const LOCK_STALE_MS = 5 * 60 * 1000;
const TMP = '.casync-tmp';                                  // suffix of in-flight writes (never synced)

const memRoot = home => path.join(home, '.memory-os');
const storeRoot = home => path.join(memRoot(home), 'memory', 'projects');
const syncDir = home => path.join(memRoot(home), '.sync');
const sha = buf => crypto.createHash('sha256').update(buf).digest('hex');
const msg = e => (e && e.message) || String(e);

// ── discovering accounts ─────────────────────────────────────────────────────
// Id of an account in the base manifests and the backups; stable across renames.
function idOf(dir, home) {
  const name = path.basename(dir);
  if (path.dirname(dir) === home && (name === '.claude' || name.startsWith('.claude-'))) return name.replace(/^\./, '');
  return 'ext-' + sha(dir).slice(0, 8);
}
// Short name used in conflict file names.
function labelOf(dir, home) {
  const id = idOf(dir, home);
  return id === 'claude' ? 'default' : id.replace(/^claude-/, '').replace(/[^A-Za-z0-9._-]/g, '_');
}
const isRealDir = p => { try { const st = fs.lstatSync(p); return st.isDirectory() && !st.isSymbolicLink(); } catch (_) { return false; } };

// Every config dir on disk, registered or not, and which of them we may write to
// (registered ones that exist). Never .claude-accounts or .claude-shared.
function discover(home, regPath) {
  const reg = readReg(regPath);
  const registered = new Set(reg.profiles.map(p => path.resolve(realDir(p, home))));
  const all = new Set();
  let names = [];
  try { names = fs.readdirSync(home); } catch (_) {}
  for (const n of names) {
    if (n !== '.claude' && !(n.startsWith('.claude-') && n.length > 8)) continue;
    if (FORBIDDEN.has(n)) continue;
    const d = path.join(home, n);
    if (isRealDir(d)) all.add(d);
  }
  for (const d of registered) if (!FORBIDDEN.has(path.basename(d)) && fs.existsSync(d)) all.add(d);
  return [...all].sort().map(dir => ({ dir, id: idOf(dir, home), label: labelOf(dir, home), writable: registered.has(dir) }));
}

// ── reading ──────────────────────────────────────────────────────────────────
// Regular files only: a symlink is skipped, never followed.
// -> { files: Map(rel -> { abs, mtimeMs, size }), ok }
function walk(root) {
  const files = new Map();
  let ok = true;
  (function go(dir, rel) {
    let ents;
    try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch (_) { ok = false; return; }
    for (const e of ents) {
      const r = rel ? rel + '/' + e.name : e.name, abs = path.join(dir, e.name);
      if (e.isDirectory()) go(abs, r);
      else if (e.isFile() && !e.name.endsWith(TMP)) {
        try { const st = fs.statSync(abs); files.set(r, { abs, mtimeMs: st.mtimeMs, size: st.size }); } catch (_) { ok = false; }
      }
    }
  })(root, '');
  return { files, ok };
}
// An account (or the store): slug -> { exists, files }. `exists` false = nothing
// we can vouch for (missing, symlinked or unreadable), so no deletion is derived from it.
function readProjects(projectsDir, memSub) {
  const out = new Map();
  let ents = [];
  try { ents = fs.readdirSync(projectsDir, { withFileTypes: true }); }
  catch (e) { if (e.code !== 'ENOENT' && e.code !== 'ENOTDIR') out.set('', { exists: false, unreadable: true, files: new Map(), root: projectsDir }); }
  for (const e of ents) {
    if (!e.isDirectory()) continue;                       // a linked project folder is skipped
    const mem = memSub ? path.join(projectsDir, e.name, 'memory') : path.join(projectsDir, e.name);
    if (!isRealDir(mem)) { out.set(e.name, { exists: false, files: new Map() }); continue; }
    const w = walk(mem);
    out.set(e.name, { exists: w.ok, unreadable: !w.ok, files: w.files, root: mem });
  }
  return out;
}
const readAccount = dir => readProjects(path.join(dir, 'projects'), true);

// Number of memory files an account holds (for the delete confirmation).
function countFiles(dir) {
  let n = 0;
  for (const p of readAccount(dir).values()) n += p.files.size;
  return n;
}
// Files in the central store (for the menu).
function storeCount(home) {
  let n = 0;
  for (const p of readProjects(storeRoot(home), false).values()) n += p.files.size;
  return n;
}

// ── writing ──────────────────────────────────────────────────────────────────
// mkdir -p below `base`, refusing to pass through a symlink (so a write can never
// land outside the folder it is meant for).
function ensureDir(base, parts) {
  let cur = base;
  for (const part of parts) {
    cur = path.join(cur, part);
    let st = null;
    try { st = fs.lstatSync(cur); } catch (e) { if (e.code !== 'ENOENT') throw e; }
    if (!st) fs.mkdirSync(cur);
    else if (st.isSymbolicLink() || !st.isDirectory()) throw new Error(`${cur} is not a plain folder`);
  }
  return cur;
}
// Write atomically (temp file + rename) and keep the source's mtime.
function writeFileAt(base, parts, buf, mtimeMs) {
  const dir = ensureDir(base, parts.slice(0, -1)), dest = path.join(dir, parts[parts.length - 1]);
  try { if (fs.lstatSync(dest).isSymbolicLink()) throw new Error(`${dest} is a symlink`); } catch (e) { if (e.code !== 'ENOENT') throw e; }
  const tmp = dest + TMP;
  fs.writeFileSync(tmp, buf);
  const t = mtimeMs / 1000;
  try { fs.utimesSync(tmp, t, t); } catch (_) {}
  fs.renameSync(tmp, dest);
  return dest;
}

// ── MEMORY.md union ──────────────────────────────────────────────────────────
const linkOf = line => { const m = /\]\(([^)\s]+)\)/.exec(line); return m ? m[1].replace(/^\.\//, '') : null; };
// Lines of the store's index first, then the lines only the account has. Two lines
// that link to the same file keep the one from the side holding the newer file; a
// line linking to a file that was deliberately deleted is dropped.
function mergeIndex(storeText, acctText, o) {
  const out = [], seen = new Set(), byLink = new Map();
  const add = (line, side) => {
    const t = linkOf(line);
    if (t && o.deleted.has(t)) return;
    if (line.trim() !== '' && seen.has(line)) return;
    if (t && byLink.has(t)) {
      const i = byLink.get(t);
      if (side === 'acct' && (o.acctMtime(t) || 0) >= (o.storeMtime(t) || 0)) { seen.delete(out[i]); out[i] = line; seen.add(line); }
      return;
    }
    if (line.trim() !== '') seen.add(line);
    if (t) byLink.set(t, out.length);
    out.push(line);
  };
  const trim = s => s.replace(/\n$/, '');
  trim(storeText).split('\n').forEach(l => add(l, 'store'));
  trim(acctText).split('\n').forEach(l => { if (l.trim() !== '') add(l, 'acct'); });
  return out.join('\n') + '\n';
}

// ── the sync ─────────────────────────────────────────────────────────────────
// o: { home, sources: [{dir,id,label,writable}], noDelete, updateBase, deadline }
function run(o) {
  const { home } = o;
  const store = readProjects(storeRoot(home), false);
  const storeBase = memRoot(home);
  const storeParts = (slug, rel) => ['memory', 'projects', slug, ...rel.split('/')];
  const existedAtStart = new Set([...store].filter(([, p]) => p.exists !== false).map(([k]) => k));
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const res = { accounts: o.sources.length, projects: 0, files: 0, conflicts: 0, changes: 0, errors: [], oversize: [], partial: false };
  const err = (p, e) => res.errors.push({ path: p, error: msg(e) });

  // hashes of everything the store holds: content already kept needs no backup
  const hashes = new Map();
  const hashOf = info => info.hash || (info.hash = sha(fs.readFileSync(info.abs)));
  const readBuf = info => fs.readFileSync(info.abs);
  const sget = (slug, rel) => { const p = store.get(slug); return p && p.files.get(rel); };
  const inStore = (slug, rel, info) => {
    if (!store.has(slug)) store.set(slug, { exists: true, files: new Map() });
    const p = store.get(slug); p.exists = true;
    const old = p.files.get(rel); if (old && old.hash) dec(old.hash);
    p.files.set(rel, info); if (info.hash) inc(info.hash);
  };
  const inc = h => hashes.set(h, (hashes.get(h) || 0) + 1);
  const dec = h => { const n = (hashes.get(h) || 0) - 1; if (n > 0) hashes.set(h, n); else hashes.delete(h); };
  const backedUp = new Set();
  const origin = new Map();                                   // slug/rel -> label of the account that put it in the store this run

  // Save a copy of `info` before it is overwritten or deleted, unless that content is
  // already kept (in the store, or backed up in this run).
  function backup(label, slug, rel, info, force) {
    const h = hashOf(info);
    if (!force && (hashes.has(h) || backedUp.has(h))) return;
    const dest = writeFileAt(memRoot(home), ['.backup', stamp, 'memory-sync', label, slug, ...rel.split('/')], readBuf(info), info.mtimeMs);
    backedUp.add(h);
    return dest;
  }
  function putStore(slug, rel, buf, mtimeMs, from) {
    origin.set(slug + '/' + rel, from || null);
    const old = sget(slug, rel);
    if (old) backup('store', slug, rel, old);
    const abs = writeFileAt(storeBase, storeParts(slug, rel), buf, mtimeMs);
    inStore(slug, rel, { abs, mtimeMs, hash: sha(buf), size: buf.length });
    res.changes++;
  }
  function dropStore(slug, rel) {
    const old = sget(slug, rel);
    if (!old) return;
    backup('store', slug, rel, old, true);
    fs.unlinkSync(old.abs);
    if (old.hash) dec(old.hash);
    store.get(slug).files.delete(rel);
    res.changes++;
  }
  for (const p of store.values()) for (const f of p.files.values()) { try { inc(hashOf(f)); } catch (e) { err(f.abs, e); } }

  const bases = new Map(), views = new Map(), fail = new Map();
  const deleted = new Map();                                  // slug -> Set(rel) deleted on purpose this run
  const wasDeleted = slug => deleted.get(slug) || deleted.set(slug, new Set()).get(slug);
  const baseFile = id => path.join(syncDir(home), id + '.json');

  // ── a conflict between an account's file and the store's ──
  function keepConflict(acct, slug, rel, a, s) {
    if (rel === INDEX) {
      const del = deleted.get(slug) || new Set();
      const merged = mergeIndex(readBuf(s).toString('utf8'), readBuf(a).toString('utf8'), {
        deleted: del,
        acctMtime: t => { const v = views.get(acct.id).get(slug); const x = v && v.files.get(t); return x && x.mtimeMs; },
        storeMtime: t => { const x = sget(slug, t); return x && x.mtimeMs; }
      });
      backup(acct.id, slug, rel, a);                           // its exact text is not in the union (an account we only read never gets it back)
      putStore(slug, rel, Buffer.from(merged), Math.max(a.mtimeMs, s.mtimeMs));
      return;
    }
    const accountWins = a.mtimeMs > s.mtimeMs;                // a tie keeps the store's version
    const loser = accountWins ? s : a;
    const loserBuf = readBuf(loser), loserHash = hashOf(loser);
    const who = accountWins ? (origin.get(slug + '/' + rel) || 'store') : acct.label;
    if (accountWins) putStore(slug, rel, readBuf(a), a.mtimeMs, acct.label);
    // Already kept as a conflict copy of this file? Then do not make another.
    const ext = path.extname(rel), stem = rel.slice(0, rel.length - ext.length), p = store.get(slug);
    for (const [r, f] of p.files) if (r.startsWith(stem + '--from-') && r.endsWith(ext) && hashOf(f) === loserHash) return;
    let copy = `${stem}--from-${who}${ext}`, n = 2;
    while (p.files.has(copy)) copy = `${stem}--from-${who}-${n++}${ext}`;
    putStore(slug, copy, loserBuf, loser.mtimeMs);
    res.conflicts++;
    // an index line for it, so Claude can see it exists
    const line = `- [${path.basename(copy)}](${copy}) - older copy kept when accounts differed (from ${who}); merge by hand, then delete it`;
    const idx = sget(slug, INDEX);
    const text = idx ? readBuf(idx).toString('utf8') : '';
    putStore(slug, INDEX, Buffer.from(text + (text && !text.endsWith('\n') ? '\n' : '') + line + '\n'), Date.now());
  }

  // ── phase 1: every account into the store ──
  function gather(acct) {
    const view = views.get(acct.id), base = bases.get(acct.id), keep = fail.get(acct.id);
    const slugs = new Set([...view.keys(), ...Object.keys(base).map(k => k.split('/')[0])]);
    for (const slug of slugs) {
      const v = view.get(slug), here = v && v.exists, rels = new Set(v ? v.files.keys() : []);
      for (const k of Object.keys(base)) if (k.startsWith(slug + '/')) rels.add(k.slice(slug.length + 1));
      for (const rel of [...rels].sort((x, y) => (x === INDEX) - (y === INDEX) || (x < y ? -1 : 1))) {   // MEMORY.md last
        const key = slug + '/' + rel;
        try {
          const a = v && v.files.get(rel), s = sget(slug, rel), b = base[key];
          if (a && a.size > MAX_FILE) { keep.add(key); err(a.abs, 'file too large to be memory, skipped'); continue; }
          if (a && s) {
            const ha = hashOf(a), hs = hashOf(s);
            if (ha === hs || b === ha) continue;              // same, or only the store changed
            if (b === hs) putStore(slug, rel, readBuf(a), a.mtimeMs, acct.label);
            else keepConflict(acct, slug, rel, a, s);
          } else if (a) {                                     // the store lacks it
            const ha = hashOf(a);
            // unchanged since the last sync and gone from the store: deleted elsewhere on purpose.
            // An account we only read never gets it back into the store.
            if (b === ha && existedAtStart.has(slug) && !o.noDelete) continue;
            putStore(slug, rel, readBuf(a), a.mtimeMs, acct.label);
          } else if (s && b !== undefined && here && acct.writable && !o.noDelete) {
            if (hashOf(s) === b) { wasDeleted(slug).add(rel); dropStore(slug, rel); }   // deleted in this account
          }
        } catch (e) { keep.add(key); err(path.join(acct.dir, 'projects', slug, 'memory', rel), e); }
      }
    }
  }

  // ── phase 2: the store out to one registered account ──
  // A running session may have written this file since we read it. Then leave it alone:
  // the next sync sees it as a change of this account.
  function moved(abs, a) {
    let now = null;
    try { now = sha(fs.readFileSync(abs)); } catch (e) { if (e.code !== 'ENOENT') throw e; }
    return now !== (a ? hashOf(a) : null);
  }
  function scatter(acct) {
    const view = views.get(acct.id), keep = fail.get(acct.id), base = bases.get(acct.id);
    for (const [slug, p] of store) {
      const v = view.get(slug), mine = v && v.files;
      for (const [rel, s] of p.files) {
        const key = slug + '/' + rel;
        if (keep.has(key)) continue;
        try {
          const a = mine && mine.get(rel);
          if (a && hashOf(a) === hashOf(s)) continue;
          if (moved(path.join(acct.dir, 'projects', slug, 'memory', ...rel.split('/')), a)) { keep.add(key); continue; }
          if (a) backup(acct.id, slug, rel, a);
          writeFileAt(acct.dir, ['projects', slug, 'memory', ...rel.split('/')], readBuf(s), s.mtimeMs);
          res.changes++;
        } catch (e) { keep.add(key); err(path.join(acct.dir, 'projects', slug, 'memory', rel), e); }
      }
    }
    // Files the store no longer has, untouched here since the last sync: deleted
    // elsewhere on purpose. Take our copy out, saved first.
    for (const [slug, v] of view) {
      for (const [rel, a] of v.files) {
        const key = slug + '/' + rel;
        if (keep.has(key) || sget(slug, rel) || base[key] === undefined || !existedAtStart.has(slug)) continue;
        try {
          if (hashOf(a) !== base[key]) continue;
          if (moved(a.abs, a)) { keep.add(key); continue; }
          backup(acct.id, slug, rel, a, true);
          fs.unlinkSync(a.abs);
          res.changes++;
        } catch (e) { keep.add(key); err(a.abs, e); }
      }
    }
  }

  // The base for next time: what the account holds now (== the store, for a writable
  // account), except files that failed, which keep their old entry.
  function nextBase(acct) {
    const keep = fail.get(acct.id), old = bases.get(acct.id), next = {};
    for (const k of keep) if (old[k] !== undefined) next[k] = old[k];
    if (acct.writable) {
      for (const [slug, p] of store) for (const [rel, s] of p.files) if (!keep.has(slug + '/' + rel)) next[slug + '/' + rel] = hashOf(s);
    } else {
      for (const [slug, p] of views.get(acct.id)) for (const [rel, a] of p.files) if (!keep.has(slug + '/' + rel)) next[slug + '/' + rel] = hashOf(a);
    }
    return Object.fromEntries(Object.entries(next).sort(([x], [y]) => (x < y ? -1 : x > y ? 1 : 0)));   // stable bytes: a no-change run rewrites nothing new
  }

  const late = () => o.deadline && Date.now() > o.deadline;
  for (const acct of o.sources) {
    views.set(acct.id, readAccount(acct.dir));
    let b = {}; try { b = JSON.parse(fs.readFileSync(baseFile(acct.id), 'utf8')).files || {}; } catch (_) {}
    bases.set(acct.id, b); fail.set(acct.id, new Set());
  }
  for (const acct of o.sources) { if (late()) { res.partial = true; break; } gather(acct); }
  if (!res.partial && !o.noWrite) {
    for (const acct of o.sources.filter(x => x.writable)) {
      if (late()) { res.partial = true; break; }
      scatter(acct);
    }
  }
  if (!res.partial && o.updateBase) {
    for (const acct of o.sources) {
      try { writeFileAt(memRoot(home), ['.sync', acct.id + '.json'], Buffer.from(JSON.stringify({ version: 1, files: nextBase(acct) }, null, 1) + '\n'), Date.now()); }
      catch (e) { err(baseFile(acct.id), e); }
    }
  }

  for (const [slug, p] of store) {
    if (!p.files.size) continue;
    res.projects++; res.files += p.files.size;
    const idx = p.files.get(INDEX);
    if (idx) {
      const lines = readBuf(idx).toString('utf8').split('\n').length - 1;
      if (lines > INDEX_MAX_LINES || idx.size > INDEX_MAX_BYTES) res.oversize.push({ slug, lines, bytes: idx.size });
    }
  }
  return res;
}

// ── lock ─────────────────────────────────────────────────────────────────────
// One run at a time. A lock older than LOCK_STALE_MS belongs to a run that died.
const sleep = ms => { try { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); } catch (_) {} };
function withLock(home, waitMs, fn) {
  const lock = path.join(syncDir(home), 'lock');
  fs.mkdirSync(syncDir(home), { recursive: true });
  const end = Date.now() + waitMs;
  for (;;) {
    try { fs.closeSync(fs.openSync(lock, 'wx')); break; }
    catch (e) {
      if (e.code !== 'EEXIST') throw e;
      let age = 0; try { age = Date.now() - fs.statSync(lock).mtimeMs; } catch (_) { continue; }
      if (age > LOCK_STALE_MS) { try { fs.unlinkSync(lock); } catch (_) {} continue; }
      if (Date.now() >= end) return { locked: true };
      sleep(50);
    }
  }
  try { return fn(); } finally { try { fs.unlinkSync(lock); } catch (_) {} }
}
const failed = (extra) => Object.assign({ accounts: 0, projects: 0, files: 0, conflicts: 0, changes: 0, errors: [], oversize: [], partial: false }, extra);
function guarded(home, waitMs, fn) {
  try { return withLock(home, waitMs, fn); }
  catch (e) { return failed({ errors: [{ path: memRoot(home), error: msg(e) }] }); }
}

// ── public API ───────────────────────────────────────────────────────────────
// Join everything: all accounts into the store, the store back to registered ones.
// opts: { home, regPath, waitMs, budgetMs }
function syncAll(opts) {
  const home = opts.home, sources = discover(home, opts.regPath);
  const r = guarded(home, opts.waitMs || 0, () => run({ home, sources, updateBase: true, deadline: opts.budgetMs ? Date.now() + opts.budgetMs : 0 }));
  if (r.locked) return failed({ locked: true });
  return r;
}

// The opt-in syncs (picker open, account chosen, session start): only when the user
// joined, never throws, returns the result or null. A short wait for the lock: the
// next trigger will catch up if someone else is syncing.
function autoSync(home, regPath, budgetMs) {
  try {
    if (loadConfig(home).shareMemory !== true) return null;
    return syncAll({ home, regPath, waitMs: 2000, budgetMs: budgetMs || 8000 });
  } catch (_) { return null; }
}

// Save one account's memory into the store before its files are deleted. Always,
// opted in or not. Deletes nothing, writes nothing back. ok === false means do NOT delete.
function saveAccount(opts) {
  const { home, dir } = opts;
  // A folder we cannot read may hold memory we would not be saving: refuse.
  const blind = [...readAccount(dir).values()].find(p => p.unreadable);
  if (blind) return failed({ ok: false, saved: 0, errors: [{ path: blind.root, error: `cannot read all of ${blind.root}` }] });
  const n = countFiles(dir);
  if (!n) forgetAccount(home, dir);
  if (!n) return Object.assign(failed(), { ok: true, saved: 0 });
  const src = { dir, id: idOf(dir, home), label: labelOf(dir, home), writable: false };
  const r = guarded(home, opts.waitMs == null ? 15000 : opts.waitMs, () => run({ home, sources: [src], noDelete: true, noWrite: true }));
  if (r.locked) return failed({ ok: false, saved: 0, errors: [{ path: syncDir(home), error: 'another memory sync is running, try again' }] });
  // Forget the base before the files go: if the deletion stops halfway, the next sync
  // must see a first contact (copy back), not "these files were deleted on purpose".
  if (!r.errors.length) forgetAccount(home, dir);
  return Object.assign(r, { ok: r.errors.length === 0, saved: n });
}
// Forget what we knew about a deleted account, so a new one with the same folder
// name is not mistaken for "everything was deleted".
function forgetAccount(home, dir) {
  try { fs.unlinkSync(path.join(syncDir(home), idOf(dir, home) + '.json')); } catch (_) {}
}

module.exports = { syncAll, autoSync, saveAccount, forgetAccount, countFiles, storeCount, discover, storeRoot, mergeIndex, INDEX_MAX_LINES, INDEX_MAX_BYTES };
