'use strict';
// The account registry: ~/.claude-accounts/profiles.json
//   { "primary": "<key>", "profiles": [ { "key", "label", "dir" } ] }
// `dir` is "DEFAULT" (CLAUDE_CONFIG_DIR unset -> ~/.claude + ~/.claude.json) or an
// absolute path. Rules:
//  * `primary` is optional. Missing or dangling -> the DEFAULT profile if it is
//    registered, else the first profile, else nobody.
//  * An empty profile list is valid and stays empty. Only a missing or
//    unparseable file falls back to a lone DEFAULT profile (in memory, never
//    written by a read). Nothing re-adds a removed DEFAULT on its own.
const fs = require('fs');
const path = require('path');

const FORBIDDEN = new Set(['.claude-accounts', '.claude-shared']);   // never config dirs

const slugify = s => (s || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
const lone = () => ({ profiles: [{ key: 'personal', label: 'personal', dir: 'DEFAULT' }] });

function readReg(p) {
  let r;
  try { r = JSON.parse(fs.readFileSync(p, 'utf8')); } catch (_) { return lone(); }
  if (!r || !Array.isArray(r.profiles)) return lone();
  const profiles = r.profiles
    .filter(x => x && typeof x.key === 'string' && x.key && typeof x.dir === 'string' && x.dir)
    .map(x => ({ key: x.key, label: x.label || x.key, dir: x.dir }));
  return { ...r, profiles };
}
function writeReg(p, reg) {
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, JSON.stringify(reg, null, 2) + '\n');
}

// The account `claude <args>` uses.
function primaryOf(reg) {
  return reg.profiles.find(p => p.key === reg.primary)
      || reg.profiles.find(p => p.dir === 'DEFAULT')
      || reg.profiles[0] || null;
}
// Real filesystem path of a profile's config dir (DEFAULT -> ~/.claude).
const realDir = (pr, home) => pr.dir === 'DEFAULT' ? path.join(home, '.claude') : pr.dir;
// Path of the profile's .claude.json (DEFAULT keeps it beside, not inside, ~/.claude).
const jsonPath = (pr, home) => pr.dir === 'DEFAULT' ? path.join(home, '.claude.json') : path.join(pr.dir, '.claude.json');

function uniqueKey(reg, base) {
  const keys = new Set(reg.profiles.map(p => p.key));
  let key = base, n = 2;
  while (keys.has(key)) key = `${base}-${n++}`;
  return key;
}

// Seed a new account with TOOLING only, never personal instructions or memory.
// CLAUDE.md and credentials are intentionally NOT copied: CLAUDE.md carries your
// global instructions and memory pointers, so copying it would make the new
// account read your personal memory. Each account stays isolated.
function seed(src, dst) {
  if (!src || !fs.existsSync(src)) return;
  for (const f of ['settings.json', 'settings.local.json', 'statusline-command.ps1', 'statusline-command.sh']) {
    try { if (fs.existsSync(path.join(src, f))) fs.copyFileSync(path.join(src, f), path.join(dst, f)); } catch (_) {}
  }
  for (const d of ['skills', 'agents']) {
    try { if (fs.existsSync(path.join(src, d))) fs.cpSync(path.join(src, d), path.join(dst, d), { recursive: true }); } catch (_) {}
  }
}

// Create + seed + register a profile; returns the new config dir.
// Seeds from ~/.claude, or from the primary account's dir when ~/.claude is gone.
function createProfile(regPath, name, home) {
  const reg = readReg(regPath);
  const slug = slugify(name) || 'acct';
  const keys = new Set(reg.profiles.map(p => p.key));
  let key = slug, dir = path.join(home, '.claude-' + key), n = 2;
  while (keys.has(key) || fs.existsSync(dir)) { key = `${slug}-${n}`; dir = path.join(home, '.claude-' + key); n++; }
  let src = path.join(home, '.claude');
  if (!fs.existsSync(src)) { const pri = primaryOf(reg); src = pri ? realDir(pri, home) : null; }
  fs.mkdirSync(dir, { recursive: true });
  seed(src, dir);
  reg.profiles.push({ key, label: name || key, dir });
  writeReg(regPath, reg);
  return dir;
}

// Take a profile out of the list (any profile, DEFAULT included). Files stay.
// Returns the removed profile or null. A removed primary is simply forgotten;
// primaryOf() then falls back by the rules above.
function unregister(regPath, key) {
  const reg = readReg(regPath);
  const pr = reg.profiles.find(p => p.key === key);
  if (!pr) return null;
  reg.profiles = reg.profiles.filter(p => p.key !== key);
  if (reg.primary === key) delete reg.primary;
  writeReg(regPath, reg);
  return pr;
}
function renameProfile(regPath, key, label) {
  const reg = readReg(regPath);
  const pr = reg.profiles.find(p => p.key === key);
  if (pr) { pr.label = label; writeReg(regPath, reg); }
}
function setPrimary(regPath, key) {
  const reg = readReg(regPath);
  if (!reg.profiles.some(p => p.key === key)) return false;
  reg.primary = key;
  writeReg(regPath, reg);
  return true;
}

// Config dirs on disk that are not registered. Only dirs holding a .claude.json
// count (for ~/.claude: ~/.claude.json). Never .claude-accounts or .claude-shared.
// -> [{ key, dir }]  (key is "DEFAULT" for ~/.claude)
function restorable(regPath, home) {
  const reg = readReg(regPath);
  const known = new Set(reg.profiles.map(p => p.dir === 'DEFAULT' ? 'DEFAULT' : path.resolve(p.dir)));
  const out = [];
  if (!known.has('DEFAULT') && fs.existsSync(path.join(home, '.claude.json'))) {
    out.push({ key: 'DEFAULT', dir: path.join(home, '.claude') });
  }
  let names = [];
  try { names = fs.readdirSync(home); } catch (_) {}
  for (const name of names.sort()) {
    if (!name.startsWith('.claude-') || name.length <= 8 || FORBIDDEN.has(name)) continue;
    const dir = path.join(home, name);
    try {
      if (!fs.statSync(dir).isDirectory() || known.has(path.resolve(dir))) continue;
      if (fs.existsSync(path.join(dir, '.claude.json'))) out.push({ key: name.slice(8), dir });
    } catch (_) {}
  }
  return out;
}
// Register one of those again. Returns the new profile or null.
function restore(regPath, key, home) {
  const cand = restorable(regPath, home).find(r => r.key === key);
  if (!cand) return null;
  const reg = readReg(regPath);
  const isDefault = cand.key === 'DEFAULT';
  const base = isDefault ? 'personal' : cand.key;
  const pr = { key: uniqueKey(reg, base), label: base, dir: isDefault ? 'DEFAULT' : cand.dir };
  reg.profiles.push(pr);
  writeReg(regPath, reg);
  return pr;
}

module.exports = { FORBIDDEN, slugify, readReg, writeReg, primaryOf, realDir, jsonPath, createProfile,
                   unregister, renameProfile, setPrimary, restorable, restore, seed };
