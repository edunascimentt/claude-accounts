'use strict';
// Pure drawing: turn a view model + terminal size into an array of lines.
// Nothing here touches the terminal or the disk, so it is easy to test at any size.
//
// Layouts, by usable width (cols - 1):
//   full     >= 76   name, email, gauge, percentage, week column
//   noweek   >= 62   drops the week column
//   noemail  >= 46   drops the email too
//   narrow   <  46   name + percentage only, short hints
// Height: when rows run short, chrome goes first (detail line, blank lines, header),
// then the list scrolls so the selected row stays visible.
// Every returned line is clipped to the width, so nothing can ever wrap.
const { width, clip, truncate, fit, clean } = require('./text');
const { c } = require('./theme');
const { levelOf, resetsIn, agoText, windowLabel } = require('./usage');
const { tilde } = require('./paths');

const MAX_W = 92;
const layoutOf = w => w >= 76 ? 'full' : w >= 62 ? 'noweek' : w >= 46 ? 'noemail' : 'narrow';
const spaces = n => ' '.repeat(Math.max(0, n));

// ── building blocks ──────────────────────────────────────────────────────────
// 6-dot gauge from the real percentage; unknown -> faint dots, no fill.
function gauge(pct) {
  if (pct == null) return c.faint('······');
  const n = Math.round(pct / 100 * 6), col = c[levelOf(pct)];
  return col('●'.repeat(n)) + c.faint('○'.repeat(6 - n));
}
const pctText = pct => pct == null ? '—' : `${pct}%`;
const pctColor = pct => pct == null ? c.dim : c[levelOf(pct)];

// The right-hand block of an account row: gauge, %, and (full layout) the week.
function rightBlock(info, layout) {
  const u = info.usage, pct = pctText(u.pct).padStart(4);
  if (layout === 'narrow') return { w: 4, text: info.loggedIn ? pctColor(u.pct)(pct) : c.dim('   —') };
  if (!info.loggedIn) return { w: layout === 'full' ? 26 : 13, text: layout === 'noemail' ? c.dim(fit('not logged in', 13)) : spaces(layout === 'full' ? 26 : 13) };
  let text = `${gauge(u.pct)}   ${pctColor(u.pct)(pct)}`, w = 13;
  if (layout === 'full') {
    const wk = pctText(u.seven.pct).padStart(4);
    text += `    ${c.dim('week ')}${pctColor(u.seven.pct)(wk)}`; w = 26;
  }
  return { w, text };
}

// One row: pointer, number, name (+ star), email, right block.
function accountRow(info, o) {
  const { w, layout, sel, n, primary, nameW } = o;
  const ind = layout === 'narrow' ? 1 : 2, gap = layout === 'narrow' ? 1 : 2;
  const num = n >= 1 && n <= 9 ? String(n) : ' ';
  const prefix = spaces(ind) + (sel ? c.accent('❯') : ' ') + ' ' + (sel ? c.accent(num) : c.dim(num)) + spaces(gap);
  const prefixW = ind + 2 + 1 + gap;
  const right = rightBlock(info, layout);
  const inner = w - ind;                                   // columns we may use, right margin kept
  const room = inner - prefixW - right.w - 2;              // name + email columns
  const showEmail = (layout === 'full' || layout === 'noweek') && room >= 20;
  const nameCol = showEmail ? Math.max(8, Math.min(nameW, room - 12)) : Math.max(1, room);
  const label = truncate(clean(info.label), Math.max(1, nameCol - 2 - (primary ? 2 : 0)));
  const nameText = (sel ? c.strong : c.text)(label) + (primary ? ' ' + c.accent('★') : '');
  let mid = fit(nameText, nameCol);
  if (showEmail) {
    const emailCol = room - nameCol;
    mid += info.loggedIn ? c.dim(fit(truncate(clean(info.email), emailCol), emailCol)) : c.dim(fit('not logged in', emailCol));
  }
  return prefix + mid + spaces(2) + right.text;
}

// A non-account row (add, settings, choices): pointer, symbol in the number slot, text.
function plainRow(layout, sel, sym, text, hint, danger) {
  const ind = layout === 'narrow' ? 1 : 2, gap = layout === 'narrow' ? 1 : 2;
  const style = danger ? c.red : sel ? c.strong : c.text;
  return spaces(ind) + (sel ? c.accent('❯') : ' ') + ' ' + (sel ? c.accent(sym) : c.dim(sym)) + spaces(gap)
       + style(text) + (hint ? '  ' + c.dim(hint) : '');
}

// ── hints ────────────────────────────────────────────────────────────────────
// items: [{ k: key, d: description, p: priority }] (low p = keep longest). Tries
// the longest wording first, then tighter separators, then drops items, then
// keys only, so it always ends up fitting.
function hintLine(items, avail) {
  const render = (list, sep, withDesc) => list.map(i => c.text(i.k) + (withDesc ? ' ' + c.dim(i.d) : '')).join(sep);
  const cutoffs = [...new Set(items.map(i => i.p))].sort((a, b) => b - a);
  for (const cut of cutoffs) {
    const list = items.filter(i => i.p <= cut);
    for (const sep of ['   ', '  ', ' ']) {
      const s = render(list, sep, true);
      if (width(s) <= avail) return s;
    }
  }
  for (const cut of cutoffs) {
    const s = render(items.filter(i => i.p <= cut), ' ', false);
    if (width(s) <= avail) return s;
  }
  return clip(render(items.filter(i => i.p === cutoffs[cutoffs.length - 1]), ' ', false), avail);
}

// ── the composer ─────────────────────────────────────────────────────────────
// o: { layout, title, sub, right, items: [{ text, sel, gap }], detail, keepDetail, hints }
// Decides which chrome survives at this height and scrolls the items.
function compose(o, w, h) {
  h = Math.max(1, h);
  const layout = o.layout, ind = layout === 'narrow' ? 1 : 2;
  const options = [
    { head: 1, hgap: 1, gaps: 1, sep: 1, det: 1, hint: 1 },
    { head: 1, hgap: 1, gaps: 1, sep: 1, det: o.keepDetail ? 1 : 0, hint: 1 },
    { head: 1, hgap: 0, gaps: 0, sep: 1, det: 1, hint: 1 },
    { head: 0, hgap: 0, gaps: 0, sep: 1, det: 1, hint: 1 },     // small screens: the help line matters more than the title
    { head: 0, hgap: 0, gaps: 0, sep: 0, det: o.keepDetail ? 1 : 0, hint: 1 },
    { head: 0, hgap: 0, gaps: 0, sep: 0, det: 0, hint: 1 },
    { head: 0, hgap: 0, gaps: 0, sep: 0, det: 0, hint: 0 }
  ];
  const flat = gaps => {
    const out = [];
    o.items.forEach((it, i) => { if (gaps && it.gap && i > 0) out.push({ text: '', sel: false }); out.push(it); });
    return out;
  };
  const chrome = p => p.head + p.hgap + p.sep + (p.det && o.detail ? 1 : 0) + p.hint;
  let opt = options.find(p => flat(p.gaps).length + chrome(p) <= h);
  if (!opt) opt = h >= 2 ? options[5] : options[6];

  // scroll the item lines so the selected one stays visible
  const lines = flat(opt.gaps), avail = Math.max(1, h - chrome(opt));
  let start = 0;
  if (lines.length > avail) {
    const at = Math.max(0, lines.findIndex(l => l.sel));
    start = Math.min(Math.max(0, at - Math.floor(avail / 2)), lines.length - avail);
  }
  const out = [];
  if (opt.head) {
    let head = spaces(ind) + c.accent('✻') + ' ' + c.strong('claude') + (o.sub ? ' ' + c.dim(o.sub) : '');
    if (o.right && w >= 62) head = fit(head, w - ind - width(o.right)) + c.dim(o.right);
    out.push(head);
    if (opt.hgap) out.push('');
  }
  for (const l of lines.slice(start, start + avail)) out.push(l.text);
  if (opt.sep) out.push(spaces(ind) + c.faint('─'.repeat(Math.max(0, w - ind * 2))));
  if (opt.det && o.detail) out.push(spaces(ind) + o.detail);
  if (opt.hint) out.push(spaces(ind) + hintLine(o.hints, w - ind));
  return out.slice(0, h).map(l => clip(l, w));
}

// ── mode views ───────────────────────────────────────────────────────────────
function detailFor(m, w) {
  const row = m.rows[m.sel];
  if (!row) return '';
  if (row.kind === 'acct') {
    const info = m.infos[row.i], u = info.usage, name = c.strong(truncate(clean(info.label), 16));
    const star = info.key === m.primaryKey ? ' ' + c.dim('· primary') : '';
    if (!info.loggedIn) return name + star + '  ' + c.dim('not logged in, /login on first open');
    let d;
    if (w < 46) d = u.valid ? `${u.pct}% used` : 'no reading';
    else if (u.valid) d = `${u.pct}% used, resets ${resetsIn(u.resetsAt)}` + (w >= 76 && u.seven.valid ? `, week ${u.seven.pct}%` : '');
    else if (u.hasData) d = `reading from ${agoText(u.fetchedAt)} has expired, refreshed on next start`;
    else d = 'no reading yet, Claude fills it in as you use it';
    return name + star + '  ' + c.dim(d);
  }
  if (row.kind === 'add') return c.dim('create a new account and log in to it');
  if (row.kind === 'restore') return c.dim(`bring back ${m.restorable.length} removed account${m.restorable.length === 1 ? '' : 's'}`);
  return c.dim('launch command, usage window, join memories, update');
}

const LIST_HINTS = [
  { k: '↑↓', d: 'move', p: 1 }, { k: '↵', d: 'open', p: 1 }, { k: 'r', d: 'rename', p: 4 },
  { k: 'd', d: 'remove', p: 3 }, { k: 'p', d: 'primary', p: 4 }, { k: 's', d: 'settings', p: 3 }, { k: 'u', d: 'update', p: 4 }, { k: 'q', d: 'quit', p: 2 }
];

function listFrame(m, w, h) {
  const layout = layoutOf(w);
  const nameW = Math.min(20, Math.max(8, ...m.infos.map(i => width(clean(i.label)) + 3 + (i.key === m.primaryKey ? 2 : 0))));
  const items = [];
  m.rows.forEach((r, idx) => {
    const sel = idx === m.sel;
    if (r.kind === 'acct') {
      items.push({ sel, text: accountRow(m.infos[r.i], { w, layout, sel, n: r.i + 1, primary: m.infos[r.i].key === m.primaryKey, nameW }) });
    } else if (r.kind === 'add') items.push({ sel, gap: true, text: plainRow(layout, sel, '+', 'add account') });
    else if (r.kind === 'restore') items.push({ sel, text: plainRow(layout, sel, '↺', 'restore removed account', `(${m.restorable.length})`) });
    else items.push({ sel, text: plainRow(layout, sel, '⚙', 'settings') });
  });
  if (!m.infos.length) {
    items.unshift({ sel: false, text: spaces(layout === 'narrow' ? 1 : 2) + c.dim('no accounts yet') });
  }
  return compose({
    layout, sub: 'accounts', right: `${windowLabel(m.cfg)} usage`, items,
    detail: m.msg ? c.amber(clean(m.msg)) : detailFor(m, w), keepDetail: !!m.msg, hints: LIST_HINTS
  }, w, h);
}

// A text field row: label, typed text, block cursor.
const fieldRow = (layout, label, buf) => spaces(layout === 'narrow' ? 1 : 2) + '  ' + c.dim(label) + ' ' + c.text(clean(buf)) + c.accent('▌');
const noteRow = (layout, text) => spaces(layout === 'narrow' ? 1 : 2) + '  ' + text;

function inputFrame(m, w, h, sub, label, detail, hints) {
  const layout = layoutOf(w);
  return compose({ layout, sub, items: [{ sel: true, text: fieldRow(layout, label, m.buffer) }],
    detail: m.msg ? c.amber(clean(m.msg)) : detail, keepDetail: true, hints }, w, h);
}

// What survives and what does not when an account's files are deleted.
function memoryNotes(m, narrow) {
  const n = m.memFiles || 0;
  const kept = n ? `${n} memory file${n === 1 ? '' : 's'} kept in ~/.memory-os` : 'no memory files to keep';
  return [c.green(narrow ? kept : `✓ ${kept}, never deleted`), c.dim(narrow ? 'history is deleted' : 'conversation history is deleted')];
}

function removeFrame(m, w, h) {
  const layout = layoutOf(w), pr = m.target, info = m.infos[m.rows[m.sel].i];
  const label = truncate(clean(info.label), 24), narrow = layout === 'narrow';
  const dirs = pr.dir === 'DEFAULT' ? '~/.claude and ~/.claude.json' : tilde(pr.dir, m.home);
  const choices = [
    ['remove from list', narrow ? '' : 'keep files on disk'],
    ['delete everything', narrow ? '' : dirs],
    ['cancel', '']
  ];
  const items = choices.map(([t, hint], i) => ({ sel: m.rmSel === i, text: plainRow(layout, m.rmSel === i, String(i + 1), t, hint, i === 1) }));
  const notes = [];
  if (m.target.key === m.primaryKey && m.infos.length > 1) notes.push(c.dim('primary moves to another account'));
  if (m.links.length) notes.push(c.amber(`⚠ ${m.links.length} link${m.links.length === 1 ? '' : 's'} from other accounts point here`));
  notes.push(...memoryNotes(m, narrow));
  notes.forEach((t, i) => items.push({ sel: false, gap: i === 0, text: noteRow(layout, t) }));
  return compose({ layout, sub: `remove ${label}`, items, detail: m.msg ? c.amber(clean(m.msg)) : '',
    keepDetail: true, hints: [{ k: '↑↓', d: 'move', p: 1 }, { k: '↵', d: 'choose', p: 1 }, { k: 'esc', d: 'cancel', p: 1 }] }, w, h);
}

function purgeFrame(m, w, h) {
  const layout = layoutOf(w), info = m.infos[m.rows[m.sel].i], pr = m.target;
  const items = [{ sel: true, text: fieldRow(layout, `type ${clean(info.label)} to confirm`, m.buffer) }];
  const dirs = pr.dir === 'DEFAULT' ? ['~/.claude', '~/.claude.json'] : [tilde(pr.dir, m.home)];
  items.push({ sel: false, gap: true, text: noteRow(layout, c.red('deletes for good:')) });
  items.push({ sel: false, text: noteRow(layout, c.text(dirs.join('  '))) });
  memoryNotes(m, layout === 'narrow').forEach(t => items.push({ sel: false, text: noteRow(layout, t) }));
  if (m.links.length) {
    items.push({ sel: false, text: noteRow(layout, c.amber(`⚠ ${m.links.length} link${m.links.length === 1 ? '' : 's'} from other accounts point here, e.g.`)) });
    items.push({ sel: false, text: noteRow(layout, c.dim(tilde(m.links[0].from, m.home))) });
  }
  return compose({ layout, sub: 'delete everything', items, detail: m.msg ? c.amber(clean(m.msg)) : '', keepDetail: true,
    hints: [{ k: '↵', d: 'delete', p: 1 }, { k: 'esc', d: 'back', p: 1 }] }, w, h);
}

function settingsFrame(m, w, h) {
  const layout = layoutOf(w), narrow = layout === 'narrow';
  const items = m.settings.map((it, i) => {
    const sel = m.setSel === i;
    if (m.mode === 'setcmd' && it.key === 'command') return { sel, text: plainRow(layout, sel, '›', it.label.padEnd(16) + clean(m.buffer) + '▌') };
    return { sel, text: plainRow(layout, sel, it.sym, it.label.padEnd(15), it.value || '', it.danger) };
  });
  const hints = m.mode === 'setcmd'
    ? [{ k: '↵', d: 'save', p: 1 }, { k: 'esc', d: 'cancel', p: 1 }]
    : [{ k: '↑↓', d: 'move', p: 1 }, { k: '↵', d: 'choose', p: 1 }, { k: 'esc', d: 'back', p: 1 }];
  const cur = m.settings[m.setSel];
  return compose({ layout, sub: 'settings', items, hints, keepDetail: !!m.msg,
    detail: m.msg ? c.amber(clean(m.msg)) : (cur && cur.help ? c.dim(cur.help) : '') }, w, h);
}

function joinFrame(m, w, h) {
  const layout = layoutOf(w);
  const items = m.joinItems.map((it, i) => ({ sel: m.joinSel === i, gap: i === 2, text: plainRow(layout, m.joinSel === i, it.sym, it.label) }));
  const cur = m.joinItems[m.joinSel];
  return compose({ layout, sub: 'join memories', items, keepDetail: !!m.msg, detail: m.msg ? c.amber(clean(m.msg)) : c.dim(cur.help || ''),
    hints: [{ k: '↑↓', d: 'move', p: 1 }, { k: '↵', d: 'choose', p: 1 }, { k: 'esc', d: 'back', p: 1 }] }, w, h);
}

function restoreFrame(m, w, h) {
  const layout = layoutOf(w), narrow = layout === 'narrow';
  const items = m.restorable.map((r, i) => ({ sel: m.restSel === i,
    text: plainRow(layout, m.restSel === i, '↺', r.key === 'DEFAULT' ? 'personal' : r.key, narrow ? '' : tilde(r.dir, m.home) + (r.key === 'DEFAULT' ? ' (default)' : '')) }));
  items.push({ sel: m.restSel === m.restorable.length, gap: !!m.restorable.length, text: plainRow(layout, m.restSel === m.restorable.length, '←', 'back') });
  if (!m.restorable.length) items.unshift({ sel: false, text: noteRow(layout, c.dim('nothing to restore')) });
  return compose({ layout, sub: 'restore account', items, detail: m.msg ? c.amber(clean(m.msg)) : c.dim('a removed account whose files are still on disk'),
    keepDetail: !!m.msg, hints: [{ k: '↑↓', d: 'move', p: 1 }, { k: '↵', d: 'restore', p: 1 }, { k: 'esc', d: 'back', p: 1 }] }, w, h);
}

// Entry point: view model + terminal size -> lines (never wider than cols-1,
// never taller than rows).
function buildFrame(m, cols, rows) {
  const w = Math.min(MAX_W, Math.max(1, cols - 1)), h = Math.max(1, rows);   // wide terminals: keep the layout compact
  switch (m.mode) {
    case 'add':     return inputFrame(m, w, h, 'new account', 'name', c.dim(`creates ${tilde(m.newDir || '', m.home)}`), [{ k: '↵', d: 'create', p: 1 }, { k: 'esc', d: 'cancel', p: 1 }]);
    case 'rename':  return inputFrame(m, w, h, 'rename', 'name', '', [{ k: '↵', d: 'save', p: 1 }, { k: 'esc', d: 'cancel', p: 1 }]);
    case 'remove':  return removeFrame(m, w, h);
    case 'purge':   return purgeFrame(m, w, h);
    case 'settings':
    case 'setcmd':  return settingsFrame(m, w, h);
    case 'restore': return restoreFrame(m, w, h);
    case 'join':    return joinFrame(m, w, h);
    default:        return listFrame(m, w, h);
  }
}

// ── static output for `render` and `status` ──────────────────────────────────
function staticLines(infos, primaryKey, cols, cfg, withDirs, home) {
  const w = Math.min(MAX_W, Math.max(1, cols - 1)), layout = layoutOf(w), ind = layout === 'narrow' ? 1 : 2;
  const nameW = Math.min(20, Math.max(8, ...infos.map(i => width(clean(i.label)) + 3 + (i.key === primaryKey ? 2 : 0))));
  const out = [''];
  if (!infos.length) out.push(spaces(ind) + c.dim('no accounts yet. Run claude-add to create one.'));
  infos.forEach((info, i) => {
    out.push(accountRow(info, { w, layout, sel: false, n: i + 1, primary: info.key === primaryKey, nameW }));
    if (withDirs && w >= 50) out.push(spaces(ind + 5) + c.faint(info.dir === 'DEFAULT' ? '~/.claude' : tilde(info.dir, home)));
  });
  const legend = `${windowLabel(cfg)} usage: ${c.green('green')} ${c.dim('free,')} ${c.amber('amber')} ${c.dim('busy,')} ${c.red('red')} ${c.dim('wait.')} ${c.dim('★ primary')}`;
  out.push('', spaces(ind) + (w >= 62 ? legend : c.dim(`${windowLabel(cfg)} usage · ★ primary`)), '');
  return out.map(l => clip(l, w));
}

module.exports = { buildFrame, staticLines, layoutOf, hintLine, accountRow };
