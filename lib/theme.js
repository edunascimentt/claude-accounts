'use strict';
// Colours. Respects NO_COLOR (https://no-color.org): any non-empty value turns
// every style into a no-op, so frames come out as plain text.
const CODES = {
  accent: '38;2;217;119;87',   text: '38;2;236;231;221',  dim: '38;2;138;138;138',
  faint: '38;2;82;80;76',      green: '38;2;126;186;120', amber: '38;2;209;154;90',
  red: '38;2;224;88;75',       strong: '1;38;2;236;231;221'
};
const enabled = () => !process.env.NO_COLOR;
const style = code => s => enabled() ? `\x1b[${code}m${s}\x1b[0m` : String(s);
const c = {};
for (const k of Object.keys(CODES)) c[k] = style(CODES[k]);

module.exports = { c, enabled };
