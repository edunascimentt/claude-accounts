const fs = require('fs');
const path = require('path');
const { assert, mkHome, fullHome, regPath, readReg, writeReg, rm } = require('./helpers');
const { createController } = require('../../lib/picker');

const K = {
  up: { name: 'up' }, down: { name: 'down' }, enter: { name: 'enter' }, esc: { name: 'esc' }, bs: { name: 'backspace' },
  ch: c => ({ name: 'char', ch: c })
};
const typeText = (ctl, s) => { for (const c of s) ctl.handleKey(K.ch(c)); };
const make = (h, extra) => createController({ regPath: regPath(h), home: h, logout: () => ({ ran: false }), ...extra });

test('digit opens that account; enter opens the selected one; q quits', () => {
  const h = fullHome(), ctl = make(h);
  assert.deepStrictEqual(ctl.handleKey(K.ch('2')), { exit: 'select', dir: path.join(h, '.claude-work') });
  assert.strictEqual(ctl.handleKey(K.ch('7')), undefined);
  ctl.handleKey(K.down);
  assert.deepStrictEqual(ctl.handleKey(K.enter), { exit: 'select', dir: path.join(h, '.claude-work') });
  assert.deepStrictEqual(ctl.handleKey(K.ch('q')), { exit: 'quit' });
  rm(h);
});
test('j/k and arrows move, clamped', () => {
  const h = fullHome(), ctl = make(h);
  for (let i = 0; i < 10; i++) ctl.handleKey(K.ch('j'));
  assert.strictEqual(ctl.state.sel, 4);                           // 3 accounts + add + settings -> index 4
  for (let i = 0; i < 10; i++) ctl.handleKey(K.up);
  assert.strictEqual(ctl.state.sel, 0);
  rm(h);
});
test('p sets the primary', () => {
  const h = fullHome(), ctl = make(h);
  ctl.handleKey(K.down); ctl.handleKey(K.ch('p'));
  assert.strictEqual(readReg(h).primary, 'work');
  assert.strictEqual(ctl.model().primaryKey, 'work');
  rm(h);
});
test('remove DEFAULT, keep files: unregistered, files stay, restorable', () => {
  const h = fullHome(), ctl = make(h);
  ctl.handleKey(K.ch('d'));
  assert.strictEqual(ctl.state.mode, 'remove');
  assert.strictEqual(ctl.state.rmSel, 0);                         // safe choice first
  ctl.handleKey(K.enter);
  assert.strictEqual(ctl.state.mode, 'list');
  assert.deepStrictEqual(readReg(h).profiles.map(p => p.key), ['work', 'client']);
  assert.ok(fs.existsSync(path.join(h, '.claude')) && fs.existsSync(path.join(h, '.claude.json')));
  assert.strictEqual(ctl.model().primaryKey, 'work');
  assert.deepStrictEqual(ctl.model().restorable.map(r => r.key), ['DEFAULT']);
  rm(h);
});
test('delete everything needs the label typed; wrong text deletes nothing', () => {
  const h = fullHome(), ctl = make(h);
  ctl.handleKey(K.down); ctl.handleKey(K.ch('d'));
  ctl.handleKey(K.down); ctl.handleKey(K.enter);                  // "delete everything"
  assert.strictEqual(ctl.state.mode, 'purge');
  typeText(ctl, 'wor'); ctl.handleKey(K.enter);
  assert.ok(fs.existsSync(path.join(h, '.claude-work')));
  assert.strictEqual(ctl.state.mode, 'purge');
  typeText(ctl, 'k'); ctl.handleKey(K.enter);
  assert.ok(!fs.existsSync(path.join(h, '.claude-work')));
  assert.deepStrictEqual(readReg(h).profiles.map(p => p.key), ['personal', 'client']);
  rm(h);
});
test('delete everything on DEFAULT removes ~/.claude and ~/.claude.json, calls logout', () => {
  const h = fullHome(); const calls = [];
  const ctl = make(h, { logout: (pr, o) => calls.push([pr.dir, o.home]) });
  ctl.handleKey(K.ch('d')); ctl.handleKey(K.down); ctl.handleKey(K.enter);
  typeText(ctl, 'personal'); ctl.handleKey(K.enter);
  assert.ok(!fs.existsSync(path.join(h, '.claude')) && !fs.existsSync(path.join(h, '.claude.json')));
  assert.deepStrictEqual(calls, [['DEFAULT', h]]);
  assert.strictEqual(readReg(h).profiles.some(p => p.dir === 'DEFAULT'), false);
  rm(h);
});
test('failed delete keeps the account registered and says so', () => {
  const h = fullHome(), ctl = make(h);
  // an account whose dir is outside the allowed shape: purge refuses
  writeReg(h, [{ key: 'odd', label: 'odd', dir: path.join(h, 'Documents') }]); fs.mkdirSync(path.join(h, 'Documents'));
  ctl.reload();
  ctl.handleKey(K.ch('d')); ctl.handleKey(K.down); ctl.handleKey(K.enter); typeText(ctl, 'odd'); ctl.handleKey(K.enter);
  assert.ok(fs.existsSync(path.join(h, 'Documents')));
  assert.strictEqual(readReg(h).profiles.length, 1);
  assert.ok(/refusing/.test(ctl.state.msg), ctl.state.msg);
  rm(h);
});
test('remove warns about links from other accounts', () => {
  const h = fullHome();
  fs.symlinkSync(path.join(h, '.claude', 'skills'), path.join(h, '.claude-work', 'skills'));
  const ctl = make(h);
  ctl.handleKey(K.ch('d'));
  assert.strictEqual(ctl.model().links.length, 1);
  rm(h);
});
test('zero accounts: picker works, offers add and restore', () => {
  const h = fullHome(), ctl = make(h);
  for (const k of ['personal', 'work', 'client']) { ctl.handleKey(K.ch('d')); ctl.handleKey(K.enter); }
  assert.deepStrictEqual(readReg(h).profiles, []);
  const m = ctl.model();
  assert.deepStrictEqual(m.rows.map(r => r.kind), ['add', 'restore', 'settings']);
  ctl.handleKey(K.down); ctl.handleKey(K.enter);                  // restore
  assert.strictEqual(ctl.state.mode, 'restore');
  ctl.handleKey(K.enter);                                         // first candidate = DEFAULT
  assert.strictEqual(readReg(h).profiles[0].dir, 'DEFAULT');
  rm(h);
});
test('add creates a profile and selects it; rename changes the label', () => {
  const h = fullHome(), ctl = make(h);
  ctl.handleKey(K.ch('a')); typeText(ctl, 'Side Gig'); ctl.handleKey(K.enter);
  const reg = readReg(h);
  assert.strictEqual(reg.profiles[3].key, 'side-gig');
  assert.strictEqual(ctl.state.sel, 3);
  ctl.handleKey(K.ch('r')); for (let i = 0; i < 8; i++) ctl.handleKey(K.bs); typeText(ctl, 'gig'); ctl.handleKey(K.enter);
  assert.strictEqual(readReg(h).profiles[3].label, 'gig');
  rm(h);
});
test('settings: window toggle, command validation, memory handoff', () => {
  const h = fullHome(), ctl = make(h);
  ctl.handleKey(K.ch('s'));
  ctl.handleKey(K.down); ctl.handleKey(K.enter);
  assert.strictEqual(JSON.parse(fs.readFileSync(path.join(h, '.claude-accounts', 'config.json'), 'utf8')).window, '7d');
  ctl.handleKey(K.up); ctl.handleKey(K.enter); typeText(ctl, 'Bad Name!'); ctl.handleKey(K.enter);
  assert.ok(/invalid/.test(ctl.state.msg));
  for (let i = 0; i < 4; i++) ctl.handleKey(K.down);                                          // memory-os, no setup.js yet
  ctl.handleKey(K.enter);
  assert.ok(/setup.js not found/.test(ctl.state.msg));
  fs.writeFileSync(path.join(h, '.claude-accounts', 'setup.js'), '');
  const act = ctl.handleKey(K.enter);
  assert.deepStrictEqual(act.handoff, ['memory', 'install']);
  rm(h);
});
