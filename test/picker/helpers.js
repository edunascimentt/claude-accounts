'use strict';
// Shared test helpers. Every test uses a throwaway HOME; the real one is never touched.
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');

const ROOT = path.resolve(__dirname, '..', '..');
function mkHome() { return fs.mkdtempSync(path.join(os.tmpdir(), 'ca-test-')); }
const regPath = home => path.join(home, '.claude-accounts', 'profiles.json');
function writeReg(home, profiles, extra) {
  fs.mkdirSync(path.join(home, '.claude-accounts'), { recursive: true });
  fs.writeFileSync(regPath(home), JSON.stringify({ ...extra, profiles }, null, 2));
}
const future = m => new Date(Date.now() + m * 60000).toISOString();
function claudeJson(email, five, seven) {
  return JSON.stringify({ oauthAccount: { emailAddress: email }, cachedUsageUtilization: { fetchedAtMs: Date.now() - 60000,
    utilization: { five_hour: { utilization: five, resets_at: future(120) }, seven_day: { utilization: seven, resets_at: future(3000) } } } });
}
// A home with ~/.claude (DEFAULT), ~/.claude-work, ~/.claude-client and a registry for all three.
function fullHome() {
  const h = mkHome();
  fs.mkdirSync(path.join(h, '.claude'));
  fs.writeFileSync(path.join(h, '.claude.json'), claudeJson('you@example.com', 31, 12));
  for (const [n, j] of [['work', claudeJson('you@company.com', 82, 40)], ['client', '{}']]) {
    fs.mkdirSync(path.join(h, '.claude-' + n));
    fs.writeFileSync(path.join(h, '.claude-' + n, '.claude.json'), j);
  }
  writeReg(h, [
    { key: 'personal', label: 'personal', dir: 'DEFAULT' },
    { key: 'work', label: 'work', dir: path.join(h, '.claude-work') },
    { key: 'client', label: 'client', dir: path.join(h, '.claude-client') }]);
  return h;
}
const readReg = h => JSON.parse(fs.readFileSync(regPath(h), 'utf8'));
const rm = d => fs.rmSync(d, { recursive: true, force: true });
module.exports = { assert, ROOT, mkHome, fullHome, regPath, writeReg, readReg, rm, claudeJson };
