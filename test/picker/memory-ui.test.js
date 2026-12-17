const fs = require('fs');
const path = require('path');
const cp = require('child_process');
const { assert, ROOT, fullHome, regPath, readReg, rm } = require('./helpers');
const { createController } = require('../../lib/picker');
const { buildFrame } = require('../../lib/views');
const { stripAnsi } = require('../../lib/text');

const K = { up: { name: 'up' }, down: { name: 'down' }, enter: { name: 'enter' }, esc: { name: 'esc' }, ch: c => ({ name: 'char', ch: c }) };
const typeText = (ctl, s) => { for (const c of s) ctl.handleKey(K.ch(c)); };
const make = h => createController({ regPath: regPath(h), home: h, logout: () => ({ ran: false }) });
const withSetup = h => fs.writeFileSync(path.join(h, '.claude-accounts', 'setup.js'), '');
const cfgOf = h => JSON.parse(fs.readFileSync(path.join(h, '.claude-accounts', 'config.json'), 'utf8'));
const memFile = (h, n, rel) => path.join(h, '.claude-' + n, 'projects', 'p', 'memory', rel);
const mkMem = (h, n, rel, text) => { const f = memFile(h, n, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text); };
const frame = (ctl, c, r) => buildFrame(ctl.model(), c, r).map(stripAnsi);
const toSettings = ctl => ctl.handleKey(K.ch('s'));
const goto = (ctl, key) => { const i = ctl.model().settings.findIndex(s => s.key === key); for (let n = 0; n < i; n++) ctl.handleKey(K.down); };

test('settings menu: the requested order, with values and a help line each', () => {
  const h = fullHome(); fs.writeFileSync(path.join(h, '.claude-accounts', 'manifest.json'), '{"version":"2.0.4"}');
  const ctl = make(h); toSettings(ctl);
  const items = ctl.model().settings;
  assert.deepStrictEqual(items.map(i => i.key), ['command', 'window', 'join', 'restore', 'memory', 'update', 'rewire', 'uninstall', 'back']);
  assert.strictEqual(items.find(i => i.key === 'join').value, 'off');
  assert.strictEqual(items.find(i => i.key === 'update').value, 'v2.0.4');
  for (const i of items.filter(i => i.key !== 'back')) assert.ok(i.help, i.key + ' has no help');
  rm(h);
});
test('settings menu frames at 100x24 and 40x12 show every row and the help line', () => {
  const h = fullHome(), ctl = make(h); toSettings(ctl);
  for (const [c, r] of [[100, 24], [40, 12]]) {
    const text = frame(ctl, c, r).join('\n');
    for (const w of ['launch command', 'usage window', 'join memories', 'restore account', 'memory-os', 'update', 're-wire shells', 'uninstall', 'back'])
      assert.ok(text.includes(w), `${c}x${r} lacks ${w}\n${text}`);
    assert.ok(text.includes('the command that opens this picker'.slice(0, 30)), `${c}x${r} lacks the help line\n${text}`);
  }
  rm(h);
});
test('update: from settings and from the list with u; picker comes back afterwards', () => {
  const h = fullHome(), ctl = make(h);
  assert.strictEqual(ctl.handleKey(K.ch('u')), undefined);                                   // no setup.js yet
  assert.ok(/setup.js not found/.test(ctl.state.msg));
  withSetup(h);
  const a = ctl.handleKey(K.ch('u'));
  assert.deepStrictEqual([a.handoff, a.back], [['update'], true]);
  toSettings(ctl); goto(ctl, 'update');
  assert.deepStrictEqual(ctl.handleKey(K.enter).handoff, ['update']);
  rm(h);
});
test('uninstall hands off without coming back; the others come back', () => {
  const h = fullHome(), ctl = make(h); withSetup(h);
  toSettings(ctl); goto(ctl, 'uninstall');
  const u = ctl.handleKey(K.enter);
  assert.deepStrictEqual([u.handoff, u.back], [['uninstall'], false]);
  ctl.state.setSel = 0; goto(ctl, 'rewire');
  assert.strictEqual(ctl.handleKey(K.enter).back, true);
  rm(h);
});
test('join memories: off hands off to `memory join`; on opens sync now / stop sharing', () => {
  const h = fullHome(), ctl = make(h); withSetup(h);
  toSettings(ctl); goto(ctl, 'join');
  assert.deepStrictEqual(ctl.handleKey(K.enter).handoff, ['memory', 'join']);
  fs.writeFileSync(path.join(h, '.claude-accounts', 'config.json'), JSON.stringify({ shareMemory: true }));
  ctl.reload();
  assert.ok(/^on/.test(ctl.model().settings.find(i => i.key === 'join').value));
  ctl.handleKey(K.enter);
  assert.strictEqual(ctl.state.mode, 'join');
  assert.deepStrictEqual(ctl.handleKey(K.enter).handoff, ['memory', 'sync']);
  ctl.handleKey(K.down); ctl.handleKey(K.enter);                                              // stop sharing
  assert.strictEqual(cfgOf(h).shareMemory, false); assert.strictEqual(ctl.state.mode, 'settings');
  assert.ok(/no longer merged/.test(ctl.state.msg));
  rm(h);
});
test('delete everything saves the memory into the store first; the store survives', () => {
  const h = fullHome(), ctl = make(h);
  mkMem(h, 'work', 'a.md', 'precious'); mkMem(h, 'work', 'sub/b.md', 'deep');
  ctl.handleKey(K.down); ctl.handleKey(K.ch('d'));
  assert.strictEqual(ctl.model().memFiles, 2);
  const shown = frame(ctl, 80, 24).join('\n');
  assert.ok(/2 memory files kept/.test(shown) && /history is deleted/.test(shown), shown);
  ctl.handleKey(K.down); ctl.handleKey(K.enter); typeText(ctl, 'work'); ctl.handleKey(K.enter);
  assert.ok(!fs.existsSync(path.join(h, '.claude-work')));
  const st = path.join(h, '.memory-os', 'memory', 'projects', 'p');
  assert.strictEqual(fs.readFileSync(path.join(st, 'a.md'), 'utf8'), 'precious'); assert.strictEqual(fs.readFileSync(path.join(st, 'sub', 'b.md'), 'utf8'), 'deep');
  assert.ok(/2 memory files kept/.test(ctl.state.msg), ctl.state.msg);
  assert.ok(!fs.existsSync(memFile(h, 'personal', 'a.md')), 'nothing is shared without opt-in');
  rm(h);
});
test('delete everything aborts, deleting nothing, when the memory cannot be saved', () => {
  const h = fullHome(), ctl = make(h);
  mkMem(h, 'work', 'a.md', 'precious');
  fs.mkdirSync(path.join(h, '.memory-os')); fs.writeFileSync(path.join(h, '.memory-os', 'memory'), 'a file where the store should be');
  ctl.handleKey(K.down); ctl.handleKey(K.ch('d')); ctl.handleKey(K.down); ctl.handleKey(K.enter); typeText(ctl, 'work'); ctl.handleKey(K.enter);
  assert.ok(fs.existsSync(memFile(h, 'work', 'a.md')), 'account must survive');
  assert.ok(readReg(h).profiles.some(p => p.key === 'work'));
  assert.ok(/memory could not be saved/.test(ctl.state.msg) && /nothing deleted/.test(ctl.state.msg), ctl.state.msg);
  rm(h);
});

// ── command line ─────────────────────────────────────────────────────────────
const engine = (h, args) => cp.spawnSync(process.execPath, [path.join(ROOT, 'acctinfo.js'), ...args], { env: { ...process.env, HOME: h, USERPROFILE: h }, encoding: 'utf8' });
test('remove --purge saves the memory first; it aborts when saving fails', () => {
  const h = fullHome();
  mkMem(h, 'work', 'a.md', 'precious');
  const ok = engine(h, ['remove', regPath(h), 'work', '--purge']);
  assert.strictEqual(ok.status, 0, ok.stderr);
  assert.ok(!fs.existsSync(path.join(h, '.claude-work')));
  assert.strictEqual(fs.readFileSync(path.join(h, '.memory-os', 'memory', 'projects', 'p', 'a.md'), 'utf8'), 'precious');
  const h2 = fullHome(); mkMem(h2, 'work', 'a.md', 'precious');
  fs.mkdirSync(path.join(h2, '.memory-os')); fs.writeFileSync(path.join(h2, '.memory-os', 'memory'), 'blocked');
  const bad = engine(h2, ['remove', regPath(h2), 'work', '--purge']);
  assert.strictEqual(bad.status, 1); assert.ok(/nothing deleted/.test(bad.stderr), bad.stderr);
  assert.ok(fs.existsSync(memFile(h2, 'work', 'a.md')) && readReg(h2).profiles.some(p => p.key === 'work'));
  rm(h); rm(h2);
});
test('memory-sync (the hook and picker path) does nothing without opt-in, merges with it, and prints nothing', () => {
  const h = fullHome();
  mkMem(h, 'work', 'a.md', 'W');
  const off = engine(h, ['memory-sync', regPath(h)]);
  assert.strictEqual(off.status, 0); assert.strictEqual(off.stdout + off.stderr, '');
  assert.ok(!fs.existsSync(memFile(h, 'client', 'a.md')) && !fs.existsSync(path.join(h, '.memory-os')), 'nothing shared without opt-in');
  fs.writeFileSync(path.join(h, '.claude-accounts', 'config.json'), JSON.stringify({ shareMemory: true }));
  const on = engine(h, ['memory-sync', regPath(h)]);
  assert.strictEqual(on.stdout + on.stderr, '');
  assert.strictEqual(fs.readFileSync(memFile(h, 'client', 'a.md'), 'utf8'), 'W');
  rm(h);
});
