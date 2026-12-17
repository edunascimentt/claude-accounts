const fs = require('fs');
const path = require('path');
const { assert, mkHome, fullHome, regPath, writeReg, rm } = require('./helpers');
const { createController } = require('../../lib/picker');
const { buildFrame, staticLines } = require('../../lib/views');
const { width, stripAnsi } = require('../../lib/text');

const SIZES = [[20, 6], [24, 8], [30, 10], [40, 15], [40, 12], [60, 20], [80, 24], [120, 40], [200, 60], [10, 3], [5, 2], [3, 1], [1, 1]];
const K = { up: { name: 'up' }, down: { name: 'down' }, enter: { name: 'enter' }, esc: { name: 'esc' }, ch: c => ({ name: 'char', ch: c }) };
const send = (ctl, ...keys) => keys.forEach(k => ctl.handleKey(typeof k === 'string' ? K.ch(k) : k));

// Every mode, built by driving the controller there with real keys.
const MODES = {
  list: () => {}, listLast: c => send(c, 'j', 'j', 'j', 'j'),
  add: c => send(c, 'a', '日', '本', 'x'), rename: c => send(c, 'r'),
  remove: c => send(c, 'd'), purge: c => send(c, 'd', K.down, K.enter, 'w', 'ö'),
  settings: c => send(c, 's'), join: c => { fs.writeFileSync(path.join(c.model().home, '.claude-accounts', 'config.json'), '{"shareMemory":true}'); c.reload(); send(c, 's', K.down, K.down, K.enter); }, setcmd: c => send(c, 's', K.enter, 'x'),
  restore: c => { send(c, 'd', K.enter, 'd', K.enter, 'd', K.enter, K.down, K.enter); }   // empties the list, opens restore
};

function check(name, lines, cols, rows) {
  assert.ok(lines.length <= rows, `${name}: ${lines.length} lines > ${rows} rows`);
  lines.forEach((l, i) => assert.ok(width(l) <= Math.max(1, cols - 1),
    `${name} line ${i} is ${width(l)} wide > ${cols - 1}: ${JSON.stringify(stripAnsi(l))}`));
  lines.forEach(l => assert.ok(!/[\r\n]/.test(l), `${name}: newline inside a line`));
}

for (const [mode, setup] of Object.entries(MODES)) {
  test(`frames fit at every size: ${mode}`, () => {
    for (const noColor of [false, true]) {
      if (noColor) process.env.NO_COLOR = '1'; else delete process.env.NO_COLOR;
      const h = fullHome();
      fs.symlinkSync(path.join(h, '.claude', 'x'), path.join(h, '.claude-work', 'lnk'));   // gives the remove views a warning line
      const ctl = createController({ regPath: regPath(h), home: h, logout: () => ({}) });
      setup(ctl);
      for (const [c, r] of SIZES) check(`${mode} ${c}x${r}${noColor ? ' NO_COLOR' : ''}`, buildFrame(ctl.model(), c, r), c, r);
      rm(h);
    }
    delete process.env.NO_COLOR;
  });
}
test('frames fit with wide/emoji labels and a long email, many accounts', () => {
  const h = mkHome();
  const profiles = [];
  for (let i = 0; i < 25; i++) {
    const dir = path.join(h, `.claude-a${i}`); fs.mkdirSync(dir);
    fs.writeFileSync(path.join(dir, '.claude.json'), JSON.stringify({ oauthAccount: { emailAddress: 'a-very-long-address-number-' + i + '@some-long-company-domain.example.com' } }));
    profiles.push({ key: 'a' + i, label: i % 2 ? '日本語のアカウント名前' + i : 'emoji 😀😀😀 label ' + i, dir });
  }
  writeReg(h, profiles);
  const ctl = createController({ regPath: regPath(h), home: h });
  for (let i = 0; i < 15; i++) ctl.handleKey(K.down);
  for (const [c, r] of SIZES) check(`many ${c}x${r}`, buildFrame(ctl.model(), c, r), c, r);
  rm(h);
});
test('selection stays visible when the list scrolls', () => {
  const h = fullHome(), ctl = createController({ regPath: regPath(h), home: h });
  for (let i = 0; i < 4; i++) {
    const lines = buildFrame(ctl.model(), 40, 5).map(stripAnsi);
    assert.ok(lines.some(l => l.includes('❯')), `no pointer at sel=${ctl.state.sel}:\n${lines.join('\n')}`);
    ctl.handleKey(K.down);
  }
  rm(h);
});
test('wide layout has the week column, narrower ones drop it then the email', () => {
  const h = fullHome(), ctl = createController({ regPath: regPath(h), home: h });
  const text = (c, r) => buildFrame(ctl.model(), c, r).map(stripAnsi).join('\n');
  assert.ok(/week\s+12%/.test(text(100, 24)));
  assert.ok(text(100, 24).includes('you@example.com'));
  assert.ok(!text(70, 24).includes('week') || !/week\s+12%/.test(text(70, 24)));
  assert.ok(text(70, 24).includes('you@example.com'));
  assert.ok(!text(50, 24).includes('you@example.com') && text(50, 24).includes('31%'));
  assert.ok(text(30, 24).includes('31%'));
  rm(h);
});
test('header appears once per frame', () => {
  const h = fullHome(), ctl = createController({ regPath: regPath(h), home: h });
  for (const [c, r] of SIZES) {
    const n = buildFrame(ctl.model(), c, r).map(stripAnsi).filter(l => l.includes('✻')).length;
    assert.ok(n <= 1, `${c}x${r}: ${n} headers`);
  }
  rm(h);
});
test('NO_COLOR gives plain text, colour gives escapes', () => {
  const h = fullHome(), ctl = createController({ regPath: regPath(h), home: h });
  process.env.NO_COLOR = '1';
  assert.ok(!buildFrame(ctl.model(), 80, 24).join('').includes('\x1b'));
  delete process.env.NO_COLOR;
  assert.ok(buildFrame(ctl.model(), 80, 24).join('').includes('\x1b['));
  rm(h);
});
test('static status/render lines fit and adapt', () => {
  const h = fullHome(), ctl = createController({ regPath: regPath(h), home: h });
  const m = ctl.model();
  for (const [c] of SIZES) for (const dirs of [true, false]) {
    for (const l of staticLines(m.infos, m.primaryKey, c, m.cfg, dirs, h)) assert.ok(width(l) <= Math.max(1, c - 1), `static ${c}`);
  }
  assert.ok(staticLines([], null, 80, m.cfg, true, h).map(stripAnsi).join('').includes('no accounts'));
  rm(h);
});
