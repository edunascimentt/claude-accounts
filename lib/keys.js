'use strict';
// Turn raw terminal input into key events. One data chunk can hold several keys
// (fast repeat, paste), so this parses a whole string into a list.
// A key is { name, ch? }; name is one of:
//   char (ch = the character) enter esc tab backspace delete up down left right
//   home end pageup pagedown ctrl-c ctrl-d ctrl-u
// parseKeys(input, final) -> { keys, rest }. `rest` is an incomplete escape
// sequence split across chunks: prepend it to the next chunk. With final=true
// (nothing more is coming) it is flushed as a plain Esc instead.

const CSI_LETTER = { A: 'up', B: 'down', C: 'right', D: 'left', H: 'home', F: 'end' };
const CSI_TILDE = { 1: 'home', 3: 'delete', 4: 'end', 5: 'pageup', 6: 'pagedown', 7: 'home', 8: 'end' };

function parseKeys(input, final) {
  const keys = [], n = input.length;
  let i = 0;
  while (i < n) {
    const ch = input[i];
    if (ch === '\x1b') {
      const nx = input[i + 1];
      if (nx === '[') {                                   // CSI: ESC [ params final
        let j = i + 2;
        while (j < n && input.charCodeAt(j) >= 0x30 && input.charCodeAt(j) <= 0x3f) j++;
        while (j < n && input.charCodeAt(j) >= 0x20 && input.charCodeAt(j) <= 0x2f) j++;
        if (j >= n) {                                     // sequence not finished yet
          if (final) { keys.push({ name: 'esc' }); i++; continue; }
          return { keys, rest: input.slice(i) };
        }
        const params = input.slice(i + 2, j), last = input[j];
        const name = last === '~' ? CSI_TILDE[params.split(';')[0]] : CSI_LETTER[last];
        if (name) keys.push({ name });
        i = j + 1; continue;                              // unknown sequences are swallowed whole
      }
      if (nx === 'O') {                                   // SS3: ESC O letter (application cursor keys)
        if (i + 2 >= n) {
          if (final) { keys.push({ name: 'esc' }); i++; continue; }
          return { keys, rest: input.slice(i) };
        }
        const name = CSI_LETTER[input[i + 2]];
        if (name) keys.push({ name });
        i += 3; continue;
      }
      keys.push({ name: 'esc' }); i++; continue;          // lone Esc (or Esc + something else)
    }
    if (ch === '\r') { keys.push({ name: 'enter' }); i += input[i + 1] === '\n' ? 2 : 1; continue; }
    if (ch === '\n') { keys.push({ name: 'enter' }); i++; continue; }
    if (ch === '\t') { keys.push({ name: 'tab' }); i++; continue; }
    if (ch === '\x7f' || ch === '\b') { keys.push({ name: 'backspace' }); i++; continue; }
    if (ch === '\x03') { keys.push({ name: 'ctrl-c' }); i++; continue; }
    if (ch === '\x04') { keys.push({ name: 'ctrl-d' }); i++; continue; }
    if (ch === '\x15') { keys.push({ name: 'ctrl-u' }); i++; continue; }
    if (ch < ' ') { i++; continue; }                      // other control characters: ignore
    const cp = input.codePointAt(i), s = String.fromCodePoint(cp);
    keys.push({ name: 'char', ch: s }); i += s.length;
  }
  return { keys, rest: '' };
}

const isChar = (k, c) => k.name === 'char' && (c === undefined || k.ch === c);
module.exports = { parseKeys, isChar };
