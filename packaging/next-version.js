#!/usr/bin/env node
// Picks the version for the next release. Used by the release workflow.
//
//   node packaging/next-version.js          reads package.json and the git tags
//
// Rules:
//   1. HEAD already carries a v<semver> tag      -> that version (a re-run changes nothing)
//   2. no v<semver> tags yet                     -> package.json's version
//   3. package.json's version > latest tag       -> package.json's version
//   4. otherwise                                 -> latest tag with the patch number + 1
// Only plain X.Y.Z tags count. Prints the bare version, e.g. 2.0.1.
'use strict';
const cp = require('child_process');
const fs = require('fs');
const path = require('path');

const SEMVER = /^v?(\d+)\.(\d+)\.(\d+)$/;
const parse = (s) => { const m = SEMVER.exec(String(s).trim()); return m ? [+m[1], +m[2], +m[3]] : null; };
const cmp = (a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2];

function pickVersion({ pkg, tags = [], headTags = [] }) {
  const p = parse(pkg);
  if (!p) throw new Error(`package.json version is not X.Y.Z: ${pkg}`);
  const head = headTags.map(parse).filter(Boolean).sort(cmp).pop();
  if (head) return head.join('.');
  const latest = tags.map(parse).filter(Boolean).sort(cmp).pop();
  if (!latest || cmp(p, latest) > 0) return p.join('.');
  return [latest[0], latest[1], latest[2] + 1].join('.');
}

function git(args) {
  const r = cp.spawnSync('git', args, { encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`git ${args.join(' ')} failed: ${r.stderr}`);
  return r.stdout.split('\n').map(s => s.trim()).filter(Boolean);
}

if (require.main === module) {
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'package.json'), 'utf8')).version;
    console.log(pickVersion({ pkg, tags: git(['tag', '--list', 'v*']), headTags: git(['tag', '--points-at', 'HEAD']) }));
  } catch (e) { console.error(e.message); process.exit(1); }
} else module.exports = { pickVersion };
