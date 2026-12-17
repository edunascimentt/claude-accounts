// Engine verbs and the bash switcher, run for real in a throwaway HOME with a stub `claude`.
const fs = require('fs');
const path = require('path');
const cp = require('child_process');
const { assert, ROOT, fullHome, regPath, readReg, rm } = require('./helpers');

// The bash switcher and its sh stub are tested on macOS and Linux; CI loads switcher.ps1 on Windows.
const unixTest = (name, fn) => { if (process.platform !== 'win32') test(name, fn); };

// Copy the engine into <home>/.claude-accounts like the installer does, add a stub claude.
function install(h) {
  const d = path.join(h, '.claude-accounts');
  fs.copyFileSync(path.join(ROOT, 'acctinfo.js'), path.join(d, 'acctinfo.js'));
  fs.copyFileSync(path.join(ROOT, 'switcher.sh'), path.join(d, 'switcher.sh'));
  fs.cpSync(path.join(ROOT, 'lib'), path.join(d, 'lib'), { recursive: true });
  const bin = path.join(h, 'stubbin'); fs.mkdirSync(bin);
  fs.writeFileSync(path.join(bin, 'claude'), `#!/bin/sh\necho "cfg=\${CLAUDE_CONFIG_DIR:-UNSET} args=$*" >> "${h}/calls"\n`, { mode: 0o755 });
  return bin;
}
const env = (h, bin) => ({ ...process.env, HOME: h, USERPROFILE: h, PATH: bin + path.delimiter + process.env.PATH, NO_COLOR: '1' });
const node = (h, bin, ...a) => cp.spawnSync(process.execPath, [path.join(h, '.claude-accounts', 'acctinfo.js'), ...a], { env: env(h, bin), encoding: 'utf8' });
const sh = (h, bin, script) => cp.spawnSync('bash', ['-c', `. "$HOME/.claude-accounts/switcher.sh"; ${script}`], { env: env(h, bin), encoding: 'utf8' });
const calls = h => fs.existsSync(path.join(h, 'calls')) ? fs.readFileSync(path.join(h, 'calls'), 'utf8').trim().split('\n') : [];

test('verbs: primary, set-primary, remove, restorable, restore', () => {
  const h = fullHome(), bin = install(h), reg = regPath(h);
  assert.strictEqual(node(h, bin, 'primary', reg).stdout, 'DEFAULT');
  assert.strictEqual(node(h, bin, 'set-primary', reg, 'work').status, 0);
  assert.strictEqual(node(h, bin, 'primary', reg).stdout, path.join(h, '.claude-work'));
  assert.strictEqual(node(h, bin, 'set-primary', reg, 'zzz').status, 1);
  assert.strictEqual(node(h, bin, 'remove', reg, 'personal').stdout, path.join(h, '.claude'));      // DEFAULT removable, real path printed
  assert.strictEqual(node(h, bin, 'remove', reg, 'nope').stdout, '');
  assert.strictEqual(node(h, bin, 'restorable', reg).stdout, `DEFAULT\t${path.join(h, '.claude')}\n`);
  assert.strictEqual(node(h, bin, 'restore', reg, 'DEFAULT').stdout, path.join(h, '.claude'));
  assert.strictEqual(node(h, bin, 'list', reg).stdout.split('\n')[2], 'DEFAULT');
  rm(h);
});
test('verb remove --purge deletes through the engine, refuses bad dirs, keeps registry on failure', () => {
  const h = fullHome(), bin = install(h), reg = regPath(h);
  const r = node(h, bin, 'remove', reg, 'work', '--purge');
  assert.strictEqual(r.stdout, path.join(h, '.claude-work'));
  assert.ok(!fs.existsSync(path.join(h, '.claude-work')));
  const j = readReg(h); j.profiles.push({ key: 'bad', label: 'bad', dir: path.join(h, '.claude-accounts') });
  fs.writeFileSync(reg, JSON.stringify(j));
  const bad = node(h, bin, 'remove', reg, 'bad', '--purge');
  assert.strictEqual(bad.status, 1); assert.ok(/refusing/.test(bad.stderr));
  assert.ok(readReg(h).profiles.some(p => p.key === 'bad') && fs.existsSync(path.join(h, '.claude-accounts', 'acctinfo.js')));
  assert.deepStrictEqual(calls(h), []);                                                            // no logout against a fake HOME
  rm(h);
});
test('status/render adapt to COLUMNS-less pipes and stay readable', () => {
  const h = fullHome(), bin = install(h), reg = regPath(h);
  const out = node(h, bin, 'status', reg).stdout;
  assert.ok(out.includes('personal ★') && out.includes('you@company.com') && out.includes('not logged in'));
  assert.ok(node(h, bin, 'render', reg).stdout.includes('add') === false);
  const usage = JSON.parse(node(h, bin, 'usage', reg).stdout);
  assert.strictEqual(usage[0].fiveHourPct, 31);
  rm(h);
});
unixTest('switcher: `claude <args>` uses the primary account; DEFAULT without node', () => {
  const h = fullHome(), bin = install(h), reg = regPath(h);
  sh(h, bin, 'claude --version');
  node(h, bin, 'set-primary', reg, 'work');
  sh(h, bin, 'claude --version');
  node(h, bin, 'remove', reg, 'work');                                  // primary removed -> falls back to DEFAULT
  sh(h, bin, 'claude x');
  assert.deepStrictEqual(calls(h), ['cfg=UNSET args=--version', `cfg=${path.join(h, '.claude-work')} args=--version`, 'cfg=UNSET args=x']);
  rm(h);
});
unixTest('switcher: claude-personal explains itself when DEFAULT was removed; claude-rm delegates', () => {
  const h = fullHome(), bin = install(h), reg = regPath(h);
  const ok = sh(h, bin, 'claude-personal hi');
  assert.deepStrictEqual(calls(h), ['cfg=UNSET args=hi']);
  const rmDefault = sh(h, bin, 'claude-rm personal');
  assert.ok(/removed 'personal'/.test(rmDefault.stdout), rmDefault.stdout + rmDefault.stderr);
  assert.ok(fs.existsSync(path.join(h, '.claude')));
  const msg = sh(h, bin, 'claude-personal again');
  assert.ok(/not in your list/.test(msg.stdout) && calls(h).length === 1);
  const purge = sh(h, bin, 'claude-rm client --purge');
  assert.ok(/config dir deleted/.test(purge.stdout) && !fs.existsSync(path.join(h, '.claude-client')), purge.stdout);
  assert.ok(/no account/.test(sh(h, bin, 'claude-rm ghost').stdout));
  rm(h);
});
