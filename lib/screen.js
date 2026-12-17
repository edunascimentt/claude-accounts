'use strict';
// The terminal session. Draws on stderr (stdout carries only the chosen dir)
// on the ALTERNATE screen: the user's scrollback is untouched and nothing can
// be left behind. Every frame is painted with absolute cursor positioning from
// the top-left, one row at a time, with no trailing newline, so the screen can
// never scroll and a redraw can never duplicate itself. The terminal is always
// restored: on select, quit, Ctrl-C, SIGTERM, SIGHUP and uncaught exceptions.
const { clip } = require('./text');

const ENTER = '\x1b[?1049h\x1b[?25l\x1b[?7l';      // alt screen, hide cursor, no autowrap
const LEAVE = '\x1b[0m\x1b[?7h\x1b[?25h\x1b[?1049l';

class Screen {
  constructor(opts) {
    opts = opts || {};
    this.out = opts.out || process.stderr;
    this.alt = opts.alt || process.stdout;          // fallback for the size
    this.input = opts.input || process.stdin;
    this.active = false;
    this.handlers = [];
  }
  // Terminal size: stderr, then stdout, then 80x24.
  size() {
    const cols = this.out.columns || this.alt.columns || 80;
    const rows = this.out.rows || this.alt.rows || 24;
    return { cols: Math.max(1, cols), rows: Math.max(1, rows) };
  }
  enter() {
    if (this.active) return;
    this.active = true;
    try { this.input.setRawMode(true); } catch (_) {}
    this.input.resume();
    this.input.setEncoding('utf8');
    this.out.write(ENTER);
    const die = (code) => () => { this.leave(); process.exit(code); };
    this.on(process, 'SIGINT', die(130));
    this.on(process, 'SIGTERM', die(143));
    this.on(process, 'SIGHUP', die(129));
    this.on(process, 'exit', () => this.leave());
    this.on(process, 'uncaughtException', e => {
      this.leave();
      try { process.stderr.write(`claude-accounts: ${e && e.stack || e}\n`); } catch (_) {}
      process.exit(1);
    });
    this.on(this.input, 'end', die(0));              // terminal went away
  }
  on(emitter, ev, fn) { emitter.on(ev, fn); this.handlers.push([emitter, ev, fn]); }
  onResize(fn) { this.on(this.out, 'resize', fn); }
  // Restore screen, cursor, wrap and raw mode. Safe to call twice.
  leave() {
    if (!this.active) return;
    this.active = false;
    try { this.input.setRawMode(false); } catch (_) {}
    try { this.input.pause(); } catch (_) {}
    try { this.out.write(LEAVE); } catch (_) {}
    for (const [e, ev, fn] of this.handlers) if (ev !== 'exit') e.removeListener(ev, fn);
    this.handlers = [];
  }
  // Paint a whole frame. Lines beyond the terminal are dropped, each line is clipped
  // one cell short of the width (a full last column leaves some terminals in a
  // pending-wrap state), and anything below the frame is cleared.
  paint(lines) {
    const { cols, rows } = this.size();
    const n = Math.min(lines.length, rows);
    let s = '';
    for (let i = 0; i < n; i++) s += `\x1b[${i + 1};1H${clip(lines[i], cols - 1)}\x1b[0m\x1b[K`;
    s += n < rows ? `\x1b[${n + 1};1H\x1b[J` : '';
    this.out.write(s);
  }
}
module.exports = { Screen, ENTER, LEAVE };
