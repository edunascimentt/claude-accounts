#!/usr/bin/env node
// Fills the Homebrew formula template.
//   node packaging/render-formula.js <template> <version> <sha256>   (prints the formula)
'use strict';
const fs = require('fs');

function render(template, version, sha256) {
  if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error(`bad version: ${version}`);
  if (!/^[0-9a-f]{64}$/.test(sha256)) throw new Error(`bad sha256: ${sha256}`);
  const text = template.split('__VERSION__').join(version).split('__SHA256__').join(sha256);
  if (/__[A-Z0-9]+__/.test(text)) throw new Error('template still has placeholders');
  return text;
}

if (require.main === module) {
  try {
    const [tpl, version, sha] = process.argv.slice(2);
    process.stdout.write(render(fs.readFileSync(tpl, 'utf8'), version, sha));
  } catch (e) { console.error(e.message); process.exit(1); }
} else module.exports = { render };
