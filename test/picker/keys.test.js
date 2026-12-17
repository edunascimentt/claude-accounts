const { assert } = require('./helpers');
const { parseKeys } = require('../../lib/keys');
const names = s => parseKeys(s, true).keys.map(k => k.name === 'char' ? k.ch : k.name);

test('arrows in both CSI and SS3 form', () => {
  assert.deepStrictEqual(names('\x1b[A\x1b[B\x1b[C\x1b[D'), ['up', 'down', 'right', 'left']);
  assert.deepStrictEqual(names('\x1bOA\x1bOB'), ['up', 'down']);
});
test('several keys in one chunk (fast repeat)', () => {
  assert.deepStrictEqual(names('\x1b[B\x1b[B\x1b[Bj\r'), ['down', 'down', 'down', 'j', 'enter']);
});
test('pasted text and unicode', () => {
  assert.deepStrictEqual(names('héllo 日😀'), ['h', 'é', 'l', 'l', 'o', ' ', '日', '😀']);
  assert.deepStrictEqual(names('ab\r\ncd'), ['a', 'b', 'enter', 'c', 'd']);
});
test('lone esc, ctrl keys, backspace, delete', () => {
  assert.deepStrictEqual(names('\x1b'), ['esc']);
  assert.deepStrictEqual(names('\x03\x7f\x1b[3~'), ['ctrl-c', 'backspace', 'delete']);
});
test('split escape sequences wait for more input', () => {
  const a = parseKeys('x\x1b[', false);
  assert.deepStrictEqual(a.keys.map(k => k.ch), ['x']);
  assert.strictEqual(a.rest, '\x1b[');
  assert.deepStrictEqual(parseKeys(a.rest + 'A', false).keys.map(k => k.name), ['up']);
  assert.deepStrictEqual(parseKeys('\x1b[', true).keys.map(k => k.name), ['esc', 'char']);
});
test('modified arrows and unknown sequences are swallowed', () => {
  assert.deepStrictEqual(names('\x1b[1;5A\x1b[99Zq'), ['up', 'q']);
});
