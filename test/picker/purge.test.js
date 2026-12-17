const fs = require('fs');
const path = require('path');
const { assert, mkHome, fullHome, rm } = require('./helpers');
const P = require('../../lib/purge');

test('plan: DEFAULT is ~/.claude, ~/.claude.json and its backup', () => {
  const h = mkHome();
  const plan = P.purgePlan({ key: 'p', dir: 'DEFAULT' }, h);
  assert.deepStrictEqual(plan.paths.map(p => path.relative(h, p)), ['.claude', '.claude.json', '.claude.json.backup']);
  rm(h);
});
test('plan guards: only ~/.claude-<name> directly under HOME', () => {
  const h = mkHome();
  const bad = [path.join(h, '.claude-accounts'), path.join(h, '.claude-shared'), h, path.join(h, 'Documents'),
    path.join(h, '.claude-x', 'deep'), '/', path.join(h, '.claude-'), path.join(h, '.claudeX'), path.join(path.dirname(h), '.claude-evil'),
    path.join(h, '.claude-a', '..', 'Documents')];
  for (const dir of bad) assert.ok(P.purgePlan({ key: 'k', dir }, h).error, `should refuse ${dir}`);
  assert.deepStrictEqual(P.purgePlan({ key: 'k', dir: path.join(h, '.claude-work') }, h).paths, [path.join(h, '.claude-work')]);
  assert.ok(P.purgePlan({ key: 'k', dir: 'DEFAULT' }, '/').error);
  rm(h);
});
test('purge deletes the dir but never follows symlinks (linked memory-os survives)', () => {
  const h = fullHome();
  const mem = path.join(h, '.memory-os', 'memory'); fs.mkdirSync(mem, { recursive: true });
  fs.writeFileSync(path.join(mem, 'keep.md'), 'precious');
  const dir = path.join(h, '.claude-work');
  fs.symlinkSync(mem, path.join(dir, 'memory'));
  fs.mkdirSync(path.join(dir, 'projects')); fs.writeFileSync(path.join(dir, 'projects', 'a.txt'), 'x');
  const res = P.purgeProfile({ key: 'work', dir }, h);
  assert.ok(res.ok, JSON.stringify(res));
  assert.ok(!fs.existsSync(dir));
  assert.strictEqual(fs.readFileSync(path.join(mem, 'keep.md'), 'utf8'), 'precious');
  rm(h);
});
test('purge of a config dir that is itself a symlink removes only the link', () => {
  const h = mkHome();
  const real = path.join(h, 'elsewhere'); fs.mkdirSync(real); fs.writeFileSync(path.join(real, 'f'), 'x');
  const link = path.join(h, '.claude-lnk'); fs.symlinkSync(real, link);
  assert.ok(P.purgeProfile({ key: 'l', dir: link }, h).ok);
  assert.ok(!fs.existsSync(link) && fs.existsSync(path.join(real, 'f')));
  rm(h);
});
test('purge DEFAULT removes ~/.claude, ~/.claude.json, backup; leaves the rest', () => {
  const h = fullHome();
  fs.writeFileSync(path.join(h, '.claude.json.backup'), '{}');
  fs.mkdirSync(path.join(h, '.memory-os'));
  const res = P.purgeProfile({ key: 'personal', dir: 'DEFAULT' }, h);
  assert.ok(res.ok);
  for (const f of ['.claude', '.claude.json', '.claude.json.backup']) assert.ok(!fs.existsSync(path.join(h, f)), f);
  assert.ok(fs.existsSync(path.join(h, '.claude-work')) && fs.existsSync(path.join(h, '.memory-os')));
  rm(h);
});
test('purge refusal reports failure and deletes nothing', () => {
  const h = fullHome();
  const res = P.purgeProfile({ key: 'x', dir: path.join(h, '.claude-accounts') }, h);
  assert.ok(!res.ok && res.deleted.length === 0);
  assert.ok(fs.existsSync(path.join(h, '.claude-accounts')));
  rm(h);
});
test('linksInto finds symlinks from other accounts into the target', () => {
  const h = fullHome();
  fs.symlinkSync(path.join(h, '.claude', 'skills'), path.join(h, '.claude-work', 'skills'));
  fs.mkdirSync(path.join(h, '.claude-client', 'sub'));
  fs.symlinkSync('../../.claude/agents', path.join(h, '.claude-client', 'sub', 'agents'));   // relative link
  fs.symlinkSync(path.join(h, 'elsewhere'), path.join(h, '.claude-client', 'other'));         // unrelated
  const others = [{ key: 'work', dir: path.join(h, '.claude-work') }, { key: 'client', dir: path.join(h, '.claude-client') }];
  const hits = P.linksInto(path.join(h, '.claude'), others, h);
  assert.deepStrictEqual(hits.map(x => path.relative(h, x.from).replace(/\\/g, '/')).sort(), ['.claude-client/sub/agents', '.claude-work/skills']);
  assert.deepStrictEqual(P.linksInto(path.join(h, '.claude-work'), others.slice(1), h), []);
  rm(h);
});
// The stub is a sh script, which Windows cannot spawn directly.
if (process.platform !== 'win32') test('logout only runs against the real HOME, with the right env', () => {
  const h = mkHome(), bin = path.join(h, 'claude'), log = path.join(h, 'log');
  fs.writeFileSync(bin, `#!/bin/sh\necho "$CLAUDE_CONFIG_DIR|$*" >> "${log}"\n`, { mode: 0o755 });
  assert.strictEqual(P.logout({ dir: '/x' }, { home: h, realHome: '/somewhere/else', bin }).ran, false);
  assert.ok(!fs.existsSync(log));
  const saved = process.env.CLAUDE_CONFIG_DIR; process.env.CLAUDE_CONFIG_DIR = '/leak';
  P.logout({ dir: path.join(h, '.claude-w') }, { home: h, realHome: h, bin });
  P.logout({ dir: 'DEFAULT' }, { home: h, realHome: h, bin });
  if (saved === undefined) delete process.env.CLAUDE_CONFIG_DIR; else process.env.CLAUDE_CONFIG_DIR = saved;
  assert.deepStrictEqual(fs.readFileSync(log, 'utf8').trim().split('\n'), [`${path.join(h, '.claude-w')}|auth logout`, '|auth logout']);
  rm(h);
});
