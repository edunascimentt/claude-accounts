// Interactive replica of the terminal picker.
// Keyboard: Tab enters the list, arrows/j/k move, Enter opens, d removes, p sets primary, u undoes.
// Keys only act while focus is inside the picker, so the page keeps its own scrolling.
import { t } from "./i18n.js";

// Demo data. Percentages drive the colour like the real picker: <50 green, <=85 amber, above red.
const SEED = [
  { key: "personal", mail: "you@example.com", pct: 31, week: 12, reset: "4h" },
  { key: "work", mail: "you@company.com", pct: 82, week: 40, reset: "2h" },
  { key: "client", mail: null },
];

const tone = (p) => (p < 50 ? "green" : p <= 85 ? "amber" : "red");
const gauge = (p) => {
  const on = Math.round(p / 100 * 6);
  return "●".repeat(on) + "○".repeat(6 - on);
};

function el(tag, cls, text) {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text !== undefined) node.textContent = text;
  return node;
}

export function initPicker() {
  const root = document.querySelector("[data-picker]");
  if (!root) return;
  const list = root.querySelector("[data-picker-list]");
  const statusEl = root.querySelector("[data-picker-status]");
  const keysEl = root.querySelector("[data-picker-keys]");

  let accounts = SEED.map((a) => ({ ...a }));
  let primary = "personal";
  let index = 0;       // selected row, counting accounts then the two action rows
  let message = null;  // [key, vars] for the status line
  let focusAfter = false;

  const rowCount = () => accounts.length + 2;

  function say(key, vars) { message = [key, vars || {}]; }

  function statusText() {
    if (message) {
      let s = t(message[0]);
      for (const k in message[1]) s = s.replace("{" + k + "}", message[1][k]);
      return s;
    }
    if (index < accounts.length) {
      const a = accounts[index];
      if (a.pct === undefined) return a.key + "   " + t("picker.logout");
      return a.key + "   " + t("picker.used").replace("{n}", a.pct).replace("{r}", a.reset);
    }
    if (!accounts.length && index === 0) return t("picker.noaccounts");
    return t(index === accounts.length ? "picker.add" : "picker.settings");
  }

  function accountRow(a, i) {
    const row = el("button", "picker__row");
    row.type = "button";
    row.dataset.index = i;
    const parts = [
      el("span", "picker__caret", i === index ? "❯" : ""),
      el("span", "picker__num", String(i + 1)),
    ];
    const name = el("span", "picker__name", a.key);
    if (a.key === primary) name.append(" ", el("span", "picker__star", "★"));
    parts.push(name);
    if (a.pct === undefined) {
      parts.push(el("span", "picker__muted", t("picker.logout")));
    } else {
      parts.push(el("span", "picker__mail", a.mail));
      parts.push(el("span", "picker__gauge picker__tone--" + tone(a.pct), gauge(a.pct)));
      parts.push(el("span", "picker__pct picker__tone--" + tone(a.pct), a.pct + "%"));
      parts.push(el("span", "picker__week", t("picker.week") + "  " + a.week + "%"));
    }
    row.append(...parts);
    return row;
  }

  function actionRow(symbol, label, i) {
    const row = el("button", "picker__row picker__row--action");
    row.type = "button";
    row.dataset.index = i;
    row.append(el("span", "picker__caret", i === index ? "❯" : ""), el("span", "picker__num", symbol), el("span", "picker__name", label));
    return row;
  }

  function render() {
    list.textContent = "";
    accounts.forEach((a, i) => list.appendChild(accountRow(a, i)));
    list.appendChild(el("div", "picker__spacer"));
    list.appendChild(actionRow("+", t("picker.addLabel"), accounts.length));
    list.appendChild(actionRow("⚙", t("picker.settingsLabel"), accounts.length + 1));

    // Selected row styling and roving tabindex: only one row sits in the Tab order
    const rows = [...list.querySelectorAll(".picker__row")];
    rows.forEach((row, i) => {
      row.classList.toggle("picker__row--selected", i === index);
      row.tabIndex = i === index ? 0 : -1;
      if (i === index) row.setAttribute("aria-current", "true");
    });
    if (focusAfter) { rows[index].focus({ preventScroll: true }); focusAfter = false; }

    statusEl.textContent = statusText();
    renderKeys();
  }

  function renderKeys() {
    keysEl.textContent = "";
    const add = (key, label, action) => {
      const b = el("button", "picker__key");
      b.type = "button";
      const k = el("kbd", null, key);
      b.append(k, " " + label);
      b.addEventListener("click", action);
      keysEl.appendChild(b);
    };
    keysEl.appendChild(Object.assign(el("span", "picker__key", "↑↓ " + t("picker.move")), { style: "display:inline-flex;align-items:center" }));
    add("↵", t("picker.openKey"), () => act("open"));
    add("d", t("picker.remove"), () => act("remove"));
    add("p", t("picker.primaryKey"), () => act("primary"));
    add("u", t("picker.undo"), () => act("undo"));
  }

  function act(what) {
    const a = accounts[index];
    const onAccount = index < accounts.length;
    if (what === "undo") {
      accounts = SEED.map((s) => ({ ...s }));
      primary = "personal"; index = 0; say("picker.restored");
    } else if (what === "open") {
      if (onAccount) say("picker.open", { n: a.key });
      else say(index === accounts.length ? "picker.add" : "picker.settings");
    } else if (what === "remove" && onAccount) {
      accounts.splice(index, 1);
      say("picker.removed", { n: a.key });
      // Removing the primary hands the star to whoever is first, like the real engine
      if (a.key === primary && accounts.length) primary = accounts[0].key;
      index = Math.min(index, rowCount() - 1);
    } else if (what === "primary" && onAccount) {
      primary = a.key; say("picker.primary", { n: a.key });
    } else if (what === "rename" && onAccount) {
      say("picker.rename", { n: a.key });
    } else { return; }
    focusAfter = root.contains(document.activeElement);
    render();
  }

  function select(i, focus) {
    index = (i + rowCount()) % rowCount();
    message = null;
    focusAfter = focus;
    render();
  }

  // Clicks and taps on a row: select it, show its status. A second tap on the same row "opens" it.
  list.addEventListener("click", (event) => {
    const row = event.target.closest(".picker__row");
    if (!row) return;
    const i = Number(row.dataset.index);
    if (i === index && !message) { act("open"); return; }
    select(i, true);
  });

  list.addEventListener("keydown", (event) => {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const k = event.key;
    const moves = { ArrowDown: index + 1, j: index + 1, ArrowUp: index - 1, k: index - 1, Home: 0, End: rowCount() - 1 };
    if (k in moves) {
      event.preventDefault(); // only inside the picker; the page keeps its own arrows
      select(moves[k], true);
      return;
    }
    if (k === "d" || k === "p" || k === "u" || k === "r") {
      event.preventDefault();
      act(k === "d" ? "remove" : k === "p" ? "primary" : k === "u" ? "undo" : "rename");
    }
  });

  document.addEventListener("ca:lang", render);
  render();
}
