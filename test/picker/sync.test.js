const fs = require('fs');
const path = require('path');
const cp = require('child_process');
const { assert, ROOT, mkHome, rm } = require('./helpers');
const { needsSync } = require('../../lib/sync');

function setup(manifestVersion, sourceVersion) {
  const h = mkHome(), src = path.join(h, 'src');
  fs.mkdirSync(path.join(h, '.claude-accounts')); fs.mkdirSync(src);
  fs.writeFileSync(path.join(h, '.claude-accounts', 'manifest.json'), JSON.stringify({ version: manifestVersion, channel: 'brew', source: src }));
  fs.writeFileSync(path.join(src, 'package.json'), JSON.stringify({ version: sourceVersion }));
  fs.writeFileSync(path.join(src, 'setup.js'), `require('fs').writeFileSync(${JSON.stringify(path.join(h, 'synced'))}, process.argv.slice(2).join(' '));`);
  return { h, src };
}
test('needsSync: only when the source version differs', () => {
  const a = setup('1.0.0', '2.0.0'), b = setup('2.0.0', '2.0.0');
  assert.strictEqual(needsSync(a.h, '/elsewhere'), a.src);
  assert.strictEqual(needsSync(b.h, '/elsewhere'), '');
  assert.strictEqual(needsSync(a.h, a.src), '');                       // running from the source itself
  assert.strictEqual(needsSync(mkHome(), '/x'), '');                   // no manifest
  rm(a.h); rm(b.h);
});
test('selfSync runs `setup.js sync --quiet` once, then re-runs the engine with CA_SYNCED=1', () => {
  const { h } = setup('1.0.0', '2.0.0');
  const entry = path.join(h, 'entry.js');
  fs.writeFileSync(entry, `console.log('reexec', process.env.CA_SYNCED, process.argv.slice(2).join(' '));`);
  const script = `require(${JSON.stringify(path.join(ROOT, 'lib/sync.js'))}).selfSync(${JSON.stringify(h)}, '/elsewhere', ${JSON.stringify(entry)}, ['ui', 'reg']); console.log('not reached');`;
  const r = cp.spawnSync(process.execPath, ['-e', script], { encoding: 'utf8', env: { ...process.env, CA_SYNCED: '' } });
  assert.strictEqual(r.stdout.trim(), 'reexec 1 ui reg');
  assert.strictEqual(fs.readFileSync(path.join(h, 'synced'), 'utf8'), 'sync --quiet');
  const again = cp.spawnSync(process.execPath, ['-e', script], { encoding: 'utf8', env: { ...process.env, CA_SYNCED: '1' } });
  assert.strictEqual(again.stdout.trim(), 'not reached');              // guard: never loops
  rm(h);
});
test('selfSync survives a failing setup.js', () => {
  const { h, src } = setup('1.0.0', '2.0.0');
  fs.writeFileSync(path.join(src, 'setup.js'), 'process.exit(3)');
  const script = `console.log(require(${JSON.stringify(path.join(ROOT, 'lib/sync.js'))}).selfSync(${JSON.stringify(h)}, '/elsewhere', '/nope', []));`;
  assert.strictEqual(cp.spawnSync(process.execPath, ['-e', script], { encoding: 'utf8', env: { ...process.env, CA_SYNCED: '' } }).stdout.trim(), 'false');
  rm(h);
});
