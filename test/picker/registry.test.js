const fs = require('fs');
const path = require('path');
const { assert, mkHome, fullHome, regPath, writeReg, readReg, rm } = require('./helpers');
const R = require('../../lib/registry');

test('missing file -> lone DEFAULT, nothing written', () => {
  const h = mkHome();
  const reg = R.readReg(regPath(h));
  assert.deepStrictEqual(reg.profiles.map(p => p.dir), ['DEFAULT']);
  assert.ok(!fs.existsSync(regPath(h)));
  rm(h);
});
test('empty list stays empty', () => {
  const h = mkHome(); writeReg(h, []);
  assert.deepStrictEqual(R.readReg(regPath(h)).profiles, []);
  assert.strictEqual(R.primaryOf(R.readReg(regPath(h))), null);
  rm(h);
});
test('primary falls back: DEFAULT, then first', () => {
  const reg = { profiles: [{ key: 'a', label: 'a', dir: '/x' }, { key: 'b', label: 'b', dir: 'DEFAULT' }] };
  assert.strictEqual(R.primaryOf(reg).key, 'b');
  assert.strictEqual(R.primaryOf({ ...reg, primary: 'a' }).key, 'a');
  assert.strictEqual(R.primaryOf({ ...reg, primary: 'gone' }).key, 'b');
  assert.strictEqual(R.primaryOf({ profiles: [reg.profiles[0]], primary: 'gone' }).key, 'a');
});
test('DEFAULT can be removed; it is not re-added; primary falls back', () => {
  const h = fullHome();
  R.setPrimary(regPath(h), 'personal');
  const pr = R.unregister(regPath(h), 'personal');
  assert.strictEqual(pr.dir, 'DEFAULT');
  const reg = readReg(h);
  assert.deepStrictEqual(reg.profiles.map(p => p.key), ['work', 'client']);
  assert.strictEqual(reg.primary, undefined);
  assert.strictEqual(R.primaryOf(R.readReg(regPath(h))).key, 'work');
  R.createProfile(regPath(h), 'new one', h);                     // adding must not bring DEFAULT back
  assert.ok(!R.readReg(regPath(h)).profiles.some(p => p.dir === 'DEFAULT'));
  rm(h);
});
test('removing the last account leaves an empty list', () => {
  const h = mkHome(); writeReg(h, [{ key: 'only', label: 'only', dir: 'DEFAULT' }]);
  R.unregister(regPath(h), 'only');
  assert.deepStrictEqual(R.readReg(regPath(h)).profiles, []);
  rm(h);
});
test('set-primary and rename', () => {
  const h = fullHome();
  assert.ok(R.setPrimary(regPath(h), 'work'));
  assert.ok(!R.setPrimary(regPath(h), 'nope'));
  assert.strictEqual(R.primaryOf(R.readReg(regPath(h))).key, 'work');
  R.renameProfile(regPath(h), 'work', 'job');
  assert.strictEqual(readReg(h).profiles[1].label, 'job');
  rm(h);
});
test('restorable lists unregistered dirs with .claude.json, never accounts/shared', () => {
  const h = fullHome();
  fs.mkdirSync(path.join(h, '.claude-accounts', 'x'), { recursive: true });
  fs.writeFileSync(path.join(h, '.claude-accounts', '.claude.json'), '{}');
  fs.mkdirSync(path.join(h, '.claude-shared')); fs.writeFileSync(path.join(h, '.claude-shared', '.claude.json'), '{}');
  fs.mkdirSync(path.join(h, '.claude-nojson'));
  assert.deepStrictEqual(R.restorable(regPath(h), h), []);
  R.unregister(regPath(h), 'personal'); R.unregister(regPath(h), 'work');
  const r = R.restorable(regPath(h), h);
  assert.deepStrictEqual(r.map(x => x.key), ['DEFAULT', 'work']);
  assert.strictEqual(r[0].dir, path.join(h, '.claude'));
  const back = R.restore(regPath(h), 'DEFAULT', h);
  assert.strictEqual(back.dir, 'DEFAULT');
  assert.ok(R.restore(regPath(h), 'work', h));
  assert.strictEqual(R.restore(regPath(h), 'nope', h), null);
  assert.deepStrictEqual(R.restorable(regPath(h), h), []);
  rm(h);
});
test('createProfile seeds tooling, never CLAUDE.md or credentials', () => {
  const h = fullHome();
  fs.writeFileSync(path.join(h, '.claude', 'settings.json'), '{"a":1}');
  fs.writeFileSync(path.join(h, '.claude', 'CLAUDE.md'), 'secret memory');
  fs.writeFileSync(path.join(h, '.claude', '.credentials.json'), 'token');
  fs.mkdirSync(path.join(h, '.claude', 'skills', 's'), { recursive: true });
  const dir = R.createProfile(regPath(h), 'Fresh Acct', h);
  assert.strictEqual(path.basename(dir), '.claude-fresh-acct');
  assert.ok(fs.existsSync(path.join(dir, 'settings.json')));
  assert.ok(fs.existsSync(path.join(dir, 'skills', 's')));
  assert.ok(!fs.existsSync(path.join(dir, 'CLAUDE.md')));
  assert.ok(!fs.existsSync(path.join(dir, '.credentials.json')));
  rm(h);
});
test('createProfile seeds from the primary when ~/.claude is gone', () => {
  const h = fullHome();
  fs.writeFileSync(path.join(h, '.claude-work', 'settings.json'), '{"w":1}');
  fs.writeFileSync(path.join(h, '.claude-work', 'CLAUDE.md'), 'private');
  R.unregister(regPath(h), 'personal'); rm(path.join(h, '.claude'));
  R.setPrimary(regPath(h), 'work');
  const dir = R.createProfile(regPath(h), 'next', h);
  assert.strictEqual(fs.readFileSync(path.join(dir, 'settings.json'), 'utf8'), '{"w":1}');
  assert.ok(!fs.existsSync(path.join(dir, 'CLAUDE.md')));
  rm(h);
});
