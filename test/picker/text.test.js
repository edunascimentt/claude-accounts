const { assert } = require('./helpers');
const T = require('../../lib/text');

test('width: ascii, CJK, emoji, combining, ansi', () => {
  assert.strictEqual(T.width('abc'), 3);
  assert.strictEqual(T.width('日本語'), 6);
  assert.strictEqual(T.width('a😀b'), 4);
  assert.strictEqual(T.width('e\u0301'), 1);               // e + combining acute
  assert.strictEqual(T.width('\x1b[31mred\x1b[0m'), 3);
  assert.strictEqual(T.width('✻ ❯ ● ○ ★ ─'), 11);
});
test('clip: never exceeds the width, keeps wide chars whole', () => {
  for (const s of ['hello world', '日本語テキスト', 'a😀b😀c', '\x1b[38;2;1;2;3mcoloured text\x1b[0m', 'e\u0301e\u0301e\u0301']) {
    for (let w = 0; w <= 14; w++) assert.ok(T.width(T.clip(s, w)) <= w, `${JSON.stringify(s)} @${w}`);
  }
  assert.strictEqual(T.clip('日本語', 5), '日本');         // would split the third char: dropped
  assert.ok(T.clip('\x1b[31mabcdef\x1b[0m', 3).endsWith('\x1b[0m'));
});
test('truncate and fit', () => {
  assert.strictEqual(T.truncate('abcdef', 4), 'abc…');
  assert.strictEqual(T.truncate('abc', 4), 'abc');
  assert.strictEqual(T.truncate('日本語', 4), '日…');
  assert.strictEqual(T.width(T.fit('日本', 7)), 7);
  assert.strictEqual(T.width(T.fit('abcdefghij', 4)), 4);
  assert.strictEqual(T.fit('ab', 5, true), '   ab');
});
test('clean removes control characters', () => {
  assert.strictEqual(T.clean('a\nb\x1b[31mc\t'), 'a b [31mc ');
});
