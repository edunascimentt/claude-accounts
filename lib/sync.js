'use strict';
// Self-sync: when the install was upgraded from outside (brew upgrade, npm -g
// update), the copy in ~/.claude-accounts is older than its source. At picker
// start, notice that, run the source's `setup.js sync --quiet` (its output goes
// to stderr) and re-run this engine once from the refreshed files. Any failure
// just means we carry on with what we have. No network is ever used here.
const fs = require('fs');
const path = require('path');
const cp = require('child_process');
const { accountsDir } = require('./paths');

const readJson = p => { try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch (_) { return null; } };

// -> source dir to sync from, or '' when nothing to do.
function needsSync(home, selfDir) {
  const man = readJson(path.join(accountsDir(home), 'manifest.json'));
  if (!man || !man.source || !man.version) return '';
  if (path.resolve(man.source) === path.resolve(selfDir)) return '';        // running from the source itself
  const pkg = readJson(path.join(man.source, 'package.json'));
  if (!pkg || !pkg.version || pkg.version === man.version) return '';
  return fs.existsSync(path.join(man.source, 'setup.js')) ? man.source : '';
}

// Returns true when the process was replaced by a re-run (caller should stop).
function selfSync(home, selfDir, entry, argv) {
  if (process.env.CA_SYNCED === '1') return false;
  try {
    const src = needsSync(home, selfDir);
    if (!src) return false;
    const r = cp.spawnSync(process.execPath, [path.join(src, 'setup.js'), 'sync', '--quiet'],
      { stdio: ['ignore', 2, 2], timeout: 120000 });
    if (r.status !== 0) return false;
    const again = cp.spawnSync(process.execPath, [entry, ...argv],
      { stdio: 'inherit', env: { ...process.env, CA_SYNCED: '1' } });
    process.exit(again.status == null ? 1 : again.status);
  } catch (_) { return false; }
}
module.exports = { needsSync, selfSync };
