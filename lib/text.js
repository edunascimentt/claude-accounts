'use strict';
// Text helpers that measure DISPLAY width (terminal cells), not code points.
// CJK and emoji take 2 cells, combining marks and joiners take 0. Every helper
// understands ANSI colour escapes (they take 0 cells), so styled strings can be
// measured, clipped and padded safely.

// One ANSI escape: CSI (colours, cursor), OSC (titles) or a two-char escape.
const ANSI_SRC = '\\x1b(?:\\[[0-?]*[ -\\/]*[@-~]|\\][^\\x07\\x1b]*(?:\\x07|\\x1b\\\\)|[@-Z\\\\-_])';
const ANSI_G = new RegExp(ANSI_SRC, 'g');
const ANSI_Y = new RegExp(ANSI_SRC, 'y');
const RESET = '\x1b[0m';

const ZERO = [   // [from, to] ranges that occupy no cell
  [0x0300, 0x036f], [0x0483, 0x0489], [0x0591, 0x05bd], [0x0610, 0x061a], [0x064b, 0x065f],
  [0x0e31, 0x0e31], [0x0e34, 0x0e3a], [0x0e47, 0x0e4e], [0x1ab0, 0x1aff], [0x1dc0, 0x1dff],
  [0x200b, 0x200f], [0x202a, 0x202e], [0x2060, 0x2064], [0x20d0, 0x20ff], [0xfe00, 0xfe0f],
  [0xfe20, 0xfe2f], [0xfeff, 0xfeff], [0xe0100, 0xe01ef], [0x1f3fb, 0x1f3ff]
];
const WIDE = [   // [from, to] ranges that occupy two cells
  [0x1100, 0x115f], [0x231a, 0x231b], [0x23e9, 0x23ec], [0x23f0, 0x23f0], [0x23f3, 0x23f3],
  [0x25fd, 0x25fe], [0x2614, 0x2615], [0x2648, 0x2653], [0x267f, 0x267f], [0x2693, 0x2693],
  [0x26a1, 0x26a1], [0x26aa, 0x26ab], [0x26bd, 0x26be], [0x26c4, 0x26c5], [0x26ce, 0x26ce],
  [0x26d4, 0x26d4], [0x26ea, 0x26ea], [0x26f2, 0x26f3], [0x26f5, 0x26f5], [0x26fa, 0x26fa],
  [0x26fd, 0x26fd], [0x2705, 0x2705], [0x270a, 0x270b], [0x2728, 0x2728], [0x274c, 0x274c],
  [0x274e, 0x274e], [0x2753, 0x2755], [0x2757, 0x2757], [0x2795, 0x2797], [0x27b0, 0x27b0],
  [0x27bf, 0x27bf], [0x2b1b, 0x2b1c], [0x2b50, 0x2b50], [0x2b55, 0x2b55],
  [0x2e80, 0x303e], [0x3041, 0x33ff], [0x3400, 0x4dbf], [0x4e00, 0xa4cf], [0xa960, 0xa97f],
  [0xac00, 0xd7a3], [0xf900, 0xfaff], [0xfe30, 0xfe6f], [0xff00, 0xff60], [0xffe0, 0xffe6],
  [0x1f004, 0x1f004], [0x1f0cf, 0x1f0cf], [0x1f18e, 0x1f18e], [0x1f191, 0x1f19a],
  [0x1f200, 0x1f2ff], [0x1f300, 0x1f320], [0x1f32d, 0x1f335], [0x1f337, 0x1f37c],
  [0x1f37e, 0x1f393], [0x1f3a0, 0x1f3ca], [0x1f3cf, 0x1f3d3], [0x1f3e0, 0x1f3f0],
  [0x1f3f4, 0x1f3f4], [0x1f3f8, 0x1f43e], [0x1f440, 0x1f440], [0x1f442, 0x1f4fc],
  [0x1f4ff, 0x1f53d], [0x1f54b, 0x1f54e], [0x1f550, 0x1f567], [0x1f57a, 0x1f57a],
  [0x1f595, 0x1f596], [0x1f5a4, 0x1f5a4], [0x1f5fb, 0x1f64f], [0x1f680, 0x1f6c5],
  [0x1f6cc, 0x1f6cc], [0x1f6d0, 0x1f6d2], [0x1f6d5, 0x1f6d7], [0x1f6eb, 0x1f6ec],
  [0x1f6f4, 0x1f6fc], [0x1f7e0, 0x1f7eb], [0x1f90c, 0x1f93a], [0x1f93c, 0x1f945],
  [0x1f947, 0x1f9ff], [0x1fa70, 0x1faff], [0x20000, 0x2fffd], [0x30000, 0x3fffd]
];
const inRanges = (cp, ranges) => {
  let lo = 0, hi = ranges.length - 1;           // binary search, ranges are sorted
  while (lo <= hi) {
    const mid = (lo + hi) >> 1, r = ranges[mid];
    if (cp < r[0]) hi = mid - 1; else if (cp > r[1]) lo = mid + 1; else return true;
  }
  return false;
};

// Cells one code point occupies: 0, 1 or 2.
function charWidth(cp) {
  if (cp < 32 || (cp >= 0x7f && cp < 0xa0)) return 0;   // control characters
  if (cp < 0x300) return 1;                              // fast path: Latin
  if (inRanges(cp, ZERO)) return 0;
  return inRanges(cp, WIDE) ? 2 : 1;
}

const stripAnsi = s => String(s).replace(ANSI_G, '');

// Display width of a (possibly coloured) string.
function width(s) {
  let w = 0;
  for (const ch of stripAnsi(s)) w += charWidth(ch.codePointAt(0));
  return w;
}

// Cut a (possibly coloured) string to at most `max` cells. Escapes are copied
// through, a wide character that would straddle the edge is dropped, and a
// reset is appended when anything was cut so colour never leaks to the next line.
function clip(s, max) {
  s = String(s);
  if (max <= 0) return '';
  let out = '', w = 0, i = 0, cut = false;
  while (i < s.length) {
    ANSI_Y.lastIndex = i;
    const m = ANSI_Y.exec(s);
    if (m) { out += m[0]; i += m[0].length; continue; }
    const cp = s.codePointAt(i), ch = String.fromCodePoint(cp), cw = charWidth(cp);
    if (w + cw > max) { cut = true; break; }
    out += ch; w += cw; i += ch.length;
  }
  return out.includes('\x1b') ? out + RESET : out;
}

// Plain text -> at most `max` cells, ending in an ellipsis when shortened.
function truncate(s, max) {
  s = String(s);
  if (max <= 0) return '';
  if (width(s) <= max) return s;
  return clip(s, max - 1).replace(RESET, '') + '…';
}

// Pad (or clip) to exactly `w` cells. `right` aligns the text to the right.
function fit(s, w, right) {
  s = clip(s, w);
  const pad = ' '.repeat(Math.max(0, w - width(s)));
  return right ? pad + s : s + pad;
}

// Replace control characters (tabs, newlines, escapes) so user text can never
// break a line or inject terminal commands.
const clean = s => String(s).replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ');

module.exports = { charWidth, width, clip, truncate, fit, clean, stripAnsi, RESET };
