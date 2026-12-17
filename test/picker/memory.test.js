const fs = require('fs');
const path = require('path');
const { assert, mkHome, fullHome, regPath, writeReg, rm } = require('./helpers');
const M = require('../../lib/memory');

// <home>/<dir>/projects/<slug>/memory/<rel>; mtime in seconds since epoch
const accDir = (h, n) => path.join(h, n === 'default' ? '.claude' : '.claude-' + n);
const mfile = (h, n, slug, rel) => path.join(accDir(h, n), 'projects', slug, 'memory', ...rel.split('/'));
const sfile = (h, slug, rel) => path.join(h, '.memory-os', 'memory', 'projects', slug, ...rel.split('/'));
function put(h, n, slug, rel, text, mtime) {
  const f = mfile(h, n, slug, rel);
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, text);
  if (mtime) fs.utimesSync(f, mtime, mtime);
}
const get = f => { try { return fs.readFileSync(f, 'utf8'); } catch (_) { return null; } };
const sync = h => M.syncAll({ home: h, regPath: regPath(h) });
const tree = dir => { const o = []; (function w(d) { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); e.isDirectory() ? w(p) : o.push(path.relative(dir, p) + '=' + fs.readFileSync(p, 'utf8')); } })(dir); return o.sort(); };
const allBackups = h => { const d = path.join(h, '.memory-os', '.backup'); return fs.existsSync(d) ? tree(d) : []; };
const T = 1700000000;

test('memory: first contact copies what is missing everywhere, deletes nothing', () => {
  const h = fullHome();
  put(h, 'default', 'p', 'MEMORY.md', '- [a](a.md) one\n'); put(h, 'default', 'p', 'a.md', 'A');
  put(h, 'work', 'p', 'b.md', 'B'); put(h, 'work', 'q', 'x/deep.md', 'D');
  const r = sync(h);
  assert.deepStrictEqual(r.errors, []);
  assert.strictEqual(r.accounts, 3); assert.strictEqual(r.projects, 2); assert.strictEqual(r.files, 4);
  for (const n of ['default', 'work', 'client']) {
    assert.strictEqual(get(mfile(h, n, 'p', 'a.md')), 'A', n); assert.strictEqual(get(mfile(h, n, 'p', 'b.md')), 'B', n);
    assert.strictEqual(get(mfile(h, n, 'q', 'x/deep.md')), 'D', n);
  }
  assert.strictEqual(get(sfile(h, 'p', 'a.md')), 'A');
  rm(h);
});
test('memory: mtimes survive copies and a second run changes nothing', () => {
  const h = fullHome();
  put(h, 'default', 'p', 'a.md', 'A', T);
  const r1 = sync(h); assert.ok(r1.changes > 0);
  assert.strictEqual(Math.round(fs.statSync(mfile(h, 'work', 'p', 'a.md')).mtimeMs / 1000), T);
  const before = tree(h);
  const r2 = sync(h);
  assert.strictEqual(r2.changes, 0); assert.strictEqual(r2.conflicts, 0);
  assert.deepStrictEqual(tree(h), before);
  rm(h);
});
test('memory: one side changed is copied over, in both directions', () => {
  const h = fullHome();
  put(h, 'default', 'p', 'a.md', 'v1', T); put(h, 'work', 'p', 'z.md', 'z', T); sync(h);
  put(h, 'work', 'p', 'a.md', 'v2', T + 100);                       // work edits
  put(h, 'default', 'p', 'z.md', 'z2', T + 200);                    // default edits another file
  const r = sync(h);
  assert.strictEqual(r.conflicts, 0);
  for (const n of ['default', 'work', 'client']) { assert.strictEqual(get(mfile(h, n, 'p', 'a.md')), 'v2'); assert.strictEqual(get(mfile(h, n, 'p', 'z.md')), 'z2'); }
  assert.ok(allBackups(h).some(x => x.endsWith('=v1')), 'old version is backed up');
  rm(h);
});
test('memory: both changed, newest keeps the name, the older one is kept and indexed once', () => {
  const h = fullHome();
  put(h, 'default', 'p', 'MEMORY.md', '- [a](a.md) topic\n', T); put(h, 'default', 'p', 'a.md', 'base', T); sync(h);
  put(h, 'default', 'p', 'a.md', 'from default', T + 100);
  put(h, 'work', 'p', 'a.md', 'from work', T + 500);
  const r = sync(h);
  assert.strictEqual(r.conflicts, 1);
  for (const n of ['default', 'work', 'client']) {
    assert.strictEqual(get(mfile(h, n, 'p', 'a.md')), 'from work', n);
    assert.strictEqual(get(mfile(h, n, 'p', 'a--from-default.md')), 'from default', n);
    assert.ok(/a--from-default\.md/.test(get(mfile(h, n, 'p', 'MEMORY.md'))), n);
  }
  const snap = tree(h), r2 = sync(h), r3 = sync(h);
  assert.strictEqual(r2.changes + r3.changes, 0); assert.strictEqual(r2.conflicts, 0);
  assert.deepStrictEqual(tree(h), snap, 'conflict copies must not multiply');
  const idx = get(mfile(h, 'work', 'p', 'MEMORY.md'));
  assert.strictEqual(idx.split('\n').filter(l => /--from-default/.test(l)).length, 1);
  rm(h);
});
test('memory: first-contact files that differ become a conflict, nothing is lost', () => {
  const h = fullHome();
  put(h, 'default', 'p', 'a.md', 'old one', T); put(h, 'work', 'p', 'a.md', 'new one', T + 9);
  const r = sync(h);
  assert.strictEqual(r.conflicts, 1);
  assert.strictEqual(get(sfile(h, 'p', 'a.md')), 'new one');
  assert.strictEqual(get(sfile(h, 'p', 'a--from-default.md')), 'old one');
  rm(h);
});
test('memory: MEMORY.md becomes a union without duplicates; same link keeps the newer file line', () => {
  const h = fullHome();
  put(h, 'default', 'p', 'MEMORY.md', '# Index\n- [a](a.md) shared\n- [b](b.md) b old\n', T);
  put(h, 'default', 'p', 'b.md', 'b1', T); put(h, 'default', 'p', 'a.md', 'a', T); sync(h);
  put(h, 'default', 'p', 'MEMORY.md', '# Index\n- [a](a.md) shared\n- [b](b.md) b old\n- [c](c.md) only default\n', T + 10);
  put(h, 'default', 'p', 'c.md', 'c', T + 10);
  put(h, 'work', 'p', 'MEMORY.md', '# Index\n- [a](a.md) shared\n- [b](b.md) b NEW\n- [d](d.md) only work\n', T + 20);
  put(h, 'work', 'p', 'b.md', 'b2', T + 20); put(h, 'work', 'p', 'd.md', 'd', T + 20);
  sync(h);
  const idx = get(sfile(h, 'p', 'MEMORY.md')).split('\n');
  assert.strictEqual(idx.filter(l => l.includes('(a.md)')).length, 1);
  assert.ok(idx.includes('- [b](b.md) b NEW') && !idx.includes('- [b](b.md) b old'), idx.join('|'));
  assert.ok(idx.some(l => l.includes('only default')) && idx.some(l => l.includes('only work')));
  assert.strictEqual(get(mfile(h, 'client', 'p', 'MEMORY.md')), get(sfile(h, 'p', 'MEMORY.md')));
  rm(h);
});
test('memory: a file deleted in one account is deleted in the others, after a backup', () => {
  const h = fullHome();
  put(h, 'default', 'p', 'a.md', 'precious', T); put(h, 'default', 'p', 'keep.md', 'k', T); sync(h);
  fs.unlinkSync(mfile(h, 'client', 'p', 'a.md'));
  const r = sync(h);
  assert.deepStrictEqual(r.errors, []);
  for (const n of ['default', 'work', 'client']) { assert.strictEqual(get(mfile(h, n, 'p', 'a.md')), null, n); assert.strictEqual(get(mfile(h, n, 'p', 'keep.md')), 'k'); }
  assert.strictEqual(get(sfile(h, 'p', 'a.md')), null);
  assert.ok(allBackups(h).some(x => x.endsWith('=precious')), 'deleted file is saved first');
  assert.strictEqual(sync(h).changes, 0);
  rm(h);
});
test('memory: an index line to a deliberately deleted file is dropped from the union', () => {
  const h = fullHome();
  put(h, 'default', 'p', 'MEMORY.md', '- [a](a.md) a\n- [b](b.md) b\n', T); put(h, 'default', 'p', 'a.md', 'a', T); put(h, 'default', 'p', 'b.md', 'b', T); sync(h);
  fs.unlinkSync(mfile(h, 'work', 'p', 'a.md'));                                    // work drops a.md ...
  put(h, 'work', 'p', 'MEMORY.md', '- [a](a.md) a\n- [b](b.md) b\n- [n](n.md) new\n', T + 5); put(h, 'work', 'p', 'n.md', 'n', T + 5);
  put(h, 'default', 'p', 'MEMORY.md', '- [a](a.md) a\n- [b](b.md) b\n- [m](m.md) mine\n', T + 6); put(h, 'default', 'p', 'm.md', 'm', T + 6);
  sync(h);
  const idx = get(sfile(h, 'p', 'MEMORY.md'));
  assert.ok(!idx.includes('(a.md)'), idx); assert.ok(idx.includes('(n.md)') && idx.includes('(m.md)'));
  rm(h);
});
test('memory: a missing account, projects folder or memory folder is NOT a deletion', () => {
  const h = fullHome();
  put(h, 'default', 'p', 'a.md', 'A', T); put(h, 'default', 'q', 'b.md', 'B', T); put(h, 'default', 'r', 'c.md', 'C', T); sync(h);
  rm(path.join(h, '.claude-client'));                                              // account gone
  rm(path.join(accDir(h, 'work'), 'projects'));                                    // projects folder gone
  rm(path.join(accDir(h, 'default'), 'projects', 'q', 'memory'));                  // one memory folder gone
  const r = sync(h);
  assert.strictEqual(get(sfile(h, 'p', 'a.md')), 'A'); assert.strictEqual(get(sfile(h, 'q', 'b.md')), 'B'); assert.strictEqual(get(sfile(h, 'r', 'c.md')), 'C');
  assert.strictEqual(get(mfile(h, 'work', 'p', 'a.md')), 'A', 'restored into the account that lost it');
  assert.strictEqual(get(mfile(h, 'default', 'q', 'b.md')), 'B');
  assert.deepStrictEqual(r.errors, []);
  rm(h);
});
test('memory: a missing store is not a deletion: it is rebuilt from the accounts', () => {
  const h = fullHome();
  put(h, 'default', 'p', 'a.md', 'A', T); sync(h);
  rm(path.join(h, '.memory-os', 'memory'));
  sync(h);
  assert.strictEqual(get(sfile(h, 'p', 'a.md')), 'A');
  for (const n of ['default', 'work', 'client']) assert.strictEqual(get(mfile(h, n, 'p', 'a.md')), 'A');
  rm(h);
});
test('memory: unregistered accounts on disk are read but never written, and never resurrect deleted files', () => {
  const h = fullHome();
  fs.mkdirSync(path.join(h, '.claude-old'));                                       // on disk, not in profiles.json
  put(h, 'old', 'p', 'old.md', 'from the old one', T); put(h, 'old', 'p', 'gone.md', 'will be deleted', T);
  put(h, 'default', 'p', 'a.md', 'A', T);
  const r = sync(h);
  assert.strictEqual(r.accounts, 4);
  assert.strictEqual(get(sfile(h, 'p', 'old.md')), 'from the old one');
  assert.strictEqual(get(mfile(h, 'work', 'p', 'old.md')), 'from the old one');
  assert.strictEqual(get(mfile(h, 'old', 'p', 'a.md')), null, 'unregistered account is not written');
  fs.unlinkSync(mfile(h, 'work', 'p', 'gone.md'));
  sync(h);
  assert.strictEqual(get(sfile(h, 'p', 'gone.md')), null, 'deleted in a registered account');
  assert.strictEqual(get(mfile(h, 'old', 'p', 'gone.md')), 'will be deleted', 'the old account keeps its file');
  assert.strictEqual(sync(h).changes, 0);
  assert.strictEqual(get(sfile(h, 'p', 'gone.md')), null, 'and it does not come back');
  fs.mkdirSync(path.join(h, '.claude-accounts', 'x'), { recursive: true });         // never a source
  fs.mkdirSync(path.join(h, '.claude-shared', 'projects', 'z', 'memory'), { recursive: true }); fs.writeFileSync(path.join(h, '.claude-shared', 'projects', 'z', 'memory', 'z.md'), 'z');
  sync(h); assert.strictEqual(get(sfile(h, 'z', 'z.md')), null);
  rm(h);
});
test('memory: an index only an unregistered account holds is unioned and its exact text is backed up', () => {
  const h = fullHome();
  fs.mkdirSync(path.join(h, '.claude-old'));
  put(h, 'default', 'p', 'MEMORY.md', '- [a](a.md) mine\n', T); put(h, 'old', 'p', 'MEMORY.md', '- [o](o.md) theirs\n', T + 5);
  sync(h);
  const idx = get(sfile(h, 'p', 'MEMORY.md'));
  assert.ok(idx.includes('(a.md)') && idx.includes('(o.md)'));
  assert.ok(allBackups(h).includes('MEMORY.md'.length ? allBackups(h).find(x => x.endsWith('=- [o](o.md) theirs\n')) : ''), 'exact text kept');
  assert.strictEqual(get(mfile(h, 'old', 'p', 'MEMORY.md')), '- [o](o.md) theirs\n', 'the old account is untouched');
  rm(h);
});
test('memory: symlinks are skipped, never followed, never written through', () => {
  if (process.platform === 'win32') return;
  const h = fullHome();
  const outside = path.join(h, 'outside'); fs.mkdirSync(outside); fs.writeFileSync(path.join(outside, 'secret.md'), 'secret');
  put(h, 'default', 'p', 'a.md', 'A', T);
  fs.mkdirSync(path.join(accDir(h, 'work'), 'projects', 'p'), { recursive: true });
  fs.symlinkSync(outside, path.join(accDir(h, 'work'), 'projects', 'p', 'memory'));       // linked memory folder
  fs.symlinkSync(path.join(outside, 'secret.md'), mfile(h, 'default', 'p', 'link.md'));   // linked file
  const r = sync(h);
  assert.deepStrictEqual(fs.readdirSync(outside), ['secret.md'], 'nothing written outside');
  assert.strictEqual(get(sfile(h, 'p', 'secret.md')), null); assert.strictEqual(get(sfile(h, 'p', 'link.md')), null);
  assert.ok(r.errors.length >= 1, 'writing through the linked folder is refused and reported');
  assert.strictEqual(get(mfile(h, 'client', 'p', 'a.md')), 'A', 'the rest still synced');
  rm(h);
});
test('memory: one unreadable file does not abort the rest, and is reported', () => {
  if (process.platform === 'win32' || (process.getuid && process.getuid() === 0)) return;
  const h = fullHome();
  put(h, 'default', 'p', 'bad.md', 'x', T); put(h, 'default', 'p', 'ok.md', 'ok', T);
  fs.chmodSync(mfile(h, 'default', 'p', 'bad.md'), 0);
  const r = sync(h);
  fs.chmodSync(mfile(h, 'default', 'p', 'bad.md'), 0o644);
  assert.strictEqual(r.errors.length, 1); assert.ok(/bad\.md/.test(r.errors[0].path));
  assert.strictEqual(get(mfile(h, 'work', 'p', 'ok.md')), 'ok');
  rm(h);
});
test('memory: the lock stops a concurrent run; a stale lock expires', () => {
  const h = fullHome();
  put(h, 'default', 'p', 'a.md', 'A', T);
  const lock = path.join(h, '.memory-os', '.sync', 'lock');
  fs.mkdirSync(path.dirname(lock), { recursive: true }); fs.writeFileSync(lock, '');
  const r = sync(h);
  assert.strictEqual(r.locked, true); assert.strictEqual(get(sfile(h, 'p', 'a.md')), null);
  const old = Date.now() / 1000 - 3600; fs.utimesSync(lock, old, old);
  const r2 = sync(h);
  assert.ok(!r2.locked && r2.files === 1);
  assert.ok(!fs.existsSync(lock), 'lock is released');
  rm(h);
});
test('memory: reports projects whose MEMORY.md is over 200 lines or 25KB', () => {
  const h = fullHome();
  put(h, 'default', 'big', 'MEMORY.md', Array.from({ length: 230 }, (_, i) => `- [f${i}](f${i}.md) x`).join('\n') + '\n');
  put(h, 'default', 'fat', 'MEMORY.md', 'x'.repeat(26 * 1024) + '\n');
  put(h, 'default', 'ok', 'MEMORY.md', '- fine\n');
  const r = sync(h);
  assert.deepStrictEqual(r.oversize.map(o => o.slug).sort(), ['big', 'fat']);
  rm(h);
});
test('memory: saveAccount keeps the store, deletes nothing, and the store survives a purge', () => {
  const h = fullHome();
  put(h, 'work', 'p', 'a.md', 'W', T);
  assert.strictEqual(M.countFiles(accDir(h, 'work')), 1);
  const r = M.saveAccount({ home: h, dir: accDir(h, 'work') });
  assert.ok(r.ok, JSON.stringify(r)); assert.strictEqual(r.saved, 1);
  assert.strictEqual(get(sfile(h, 'p', 'a.md')), 'W'); assert.strictEqual(get(mfile(h, 'default', 'p', 'a.md')), null, 'nothing is shared without opt-in');
  rm(accDir(h, 'work'));
  assert.strictEqual(get(sfile(h, 'p', 'a.md')), 'W');
  // nothing to save: the store is not even created
  const h2 = fullHome(); assert.ok(M.saveAccount({ home: h2, dir: accDir(h2, 'work') }).ok); assert.ok(!fs.existsSync(path.join(h2, '.memory-os')));
  rm(h); rm(h2);
});
test('memory: saveAccount fails (so deletion must abort) when the store cannot be written', () => {
  const h = fullHome();
  put(h, 'work', 'p', 'a.md', 'W', T);
  fs.mkdirSync(path.join(h, '.memory-os')); fs.writeFileSync(path.join(h, '.memory-os', 'memory'), 'in the way');
  const r = M.saveAccount({ home: h, dir: accDir(h, 'work') });
  assert.strictEqual(r.ok, false); assert.ok(r.errors.length);
  rm(h);
});
test('memory: a new account that reuses a purged account\'s folder name is not read as deletions', () => {
  const h = fullHome();
  put(h, 'work', 'p', 'a.md', 'W', T); sync(h);
  M.forgetAccount(h, accDir(h, 'work')); rm(accDir(h, 'work'));
  fs.mkdirSync(path.join(h, '.claude-work', 'projects', 'p', 'memory'), { recursive: true });   // fresh, empty
  sync(h);
  assert.strictEqual(get(sfile(h, 'p', 'a.md')), 'W');
  rm(h);
});
test('memory: a deletion of the account that stops halfway is not read as deleted memories', () => {
  const h = fullHome();
  put(h, 'default', 'p', 'a.md', 'A', T); put(h, 'default', 'p', 'b.md', 'B', T); sync(h);
  assert.ok(M.saveAccount({ home: h, dir: accDir(h, 'work') }).ok);
  fs.unlinkSync(mfile(h, 'work', 'p', 'a.md'));                      // the purge got this far, then failed
  sync(h);
  for (const n of ['default', 'work', 'client']) assert.strictEqual(get(mfile(h, n, 'p', 'a.md')), 'A', n);
  assert.strictEqual(get(sfile(h, 'p', 'a.md')), 'A');
  rm(h);
});
test('memory: a file written by a live session during the sync is never overwritten', () => {
  const h = fullHome();
  put(h, 'default', 'p', 'a.md', 'v1', T); sync(h);
  put(h, 'default', 'p', 'a.md', 'v2', T + 100);
  const rename = fs.renameSync; let done = false;
  fs.renameSync = (from, to) => {                                    // while "client" gets v2, "work" saves its own
    rename(from, to);
    if (!done && to === mfile(h, 'client', 'p', 'a.md')) { done = true; fs.writeFileSync(mfile(h, 'work', 'p', 'a.md'), 'live'); }
  };
  try { sync(h); } finally { fs.renameSync = rename; }
  assert.ok(done); assert.strictEqual(get(mfile(h, 'work', 'p', 'a.md')), 'live');
  sync(h);
  const kept = tree(path.join(h, '.memory-os', 'memory')).map(x => x.split('=')[1]);
  assert.ok(kept.includes('live') && kept.includes('v2'), 'both versions survive');
  rm(h);
});
if (process.platform !== 'win32' && process.getuid() !== 0) test('memory: an unreadable folder stops the deletion of its account', () => {
  const h = fullHome();
  put(h, 'work', 'p', 'a.md', 'A'); put(h, 'work', 'p', 'sub/b.md', 'B');
  const sub = path.dirname(mfile(h, 'work', 'p', 'sub/b.md'));
  fs.chmodSync(sub, 0);
  try { assert.strictEqual(M.saveAccount({ home: h, dir: accDir(h, 'work') }).ok, false); } finally { fs.chmodSync(sub, 0o755); }
  rm(h);
});
