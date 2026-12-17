#!/usr/bin/env node
'use strict';
// Zero-dependency test runner:  node test/picker/run.js
// Loads every *.test.js here; each calls test(name, fn). Exits nonzero on any failure.
// The pty test (pty_test.py) runs too when python3 + pyte are available
// (set CA_PYTHON to a python that has pyte); otherwise it is reported as skipped.
const fs = require('fs');
const path = require('path');
const cp = require('child_process');

const tests = [];
global.test = (name, fn) => tests.push({ name, fn, file: global.__file });

for (const f of fs.readdirSync(__dirname).filter(f => f.endsWith('.test.js')).sort()) {
  global.__file = f;
  require(path.join(__dirname, f));
}
let failed = 0;
for (const t of tests) {
  try { t.fn(); console.log(`  ok   ${t.file}: ${t.name}`); }
  catch (e) { failed++; console.log(`  FAIL ${t.file}: ${t.name}\n       ${String(e && e.stack || e).split('\n').slice(0, 4).join('\n       ')}`); }
}

// real terminal check
const py = process.env.CA_PYTHON || 'python3';
const probe = cp.spawnSync(py, ['-c', 'import pyte'], { stdio: 'ignore' });
if (probe.status === 0) {
  const r = cp.spawnSync(py, [path.join(__dirname, 'pty_test.py')], { encoding: 'utf8', timeout: 120000 });
  process.stdout.write(r.stdout || '');
  if (r.status !== 0) { failed++; console.log(`  FAIL pty_test.py\n${r.stderr || ''}`); }
} else console.log('  skip pty_test.py (python3 with pyte not found; set CA_PYTHON)');

console.log(failed ? `\n${failed} FAILED` : `\nall ${tests.length} tests passed`);
process.exit(failed ? 1 : 0);
