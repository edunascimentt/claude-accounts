// English ships in the HTML. This module remembers it, then swaps to Portuguese on request.
import { pt } from "./strings-pt.js";

const KEY = "ca-lang";
const original = new Map(); // element -> English text, captured once
let current = "en";

function pick() {
  try {
    const saved = localStorage.getItem(KEY);
    if (saved === "en" || saved === "pt") return saved;
  } catch (e) { /* storage blocked */ }
  return /^pt/i.test(navigator.language || "") ? "pt" : "en";
}

/** Look up a string in the current language. Falls back to English, then the key. */
export function t(key) {
  if (current === "pt" && pt[key] !== undefined) return pt[key];
  return enStrings[key] !== undefined ? enStrings[key] : key;
}

// English copies of the strings used from JS (the HTML holds the rest)
const enStrings = {
  copy: "Copy", copied: "Copied", copyFail: "Press Ctrl+C",
  "ver.line": "Version {v}", "ver.lineDate": "Version {v}, released {d}",
  "ver.latest": "Latest release",
  "picker.logout": "not logged in",
  "picker.used": "{n}% used, resets in {r}",
  "picker.week": "week",
  "picker.noaccounts": "No accounts left. Press u to bring the demo accounts back.",
  "picker.open": "Enter would launch claude with the {n} login.",
  "picker.opened": "Enter launches claude with the {n} login.",
  "picker.removed": "{n} removed. Its files would stay on disk. Press u to undo.",
  "picker.primary": "{n} is now the primary account. Plain claude opens it.",
  "picker.rename": "r renames {n} in the real picker.",
  "picker.add": "Adds a fresh account with its own login.",
  "picker.settings": "Command name, usage window, join memories, update, uninstall.",
  "picker.restored": "Demo accounts are back.",
  "picker.addLabel": "add account", "picker.settingsLabel": "settings",
  "picker.move": "move", "picker.openKey": "open", "picker.remove": "remove",
  "picker.primaryKey": "primary", "picker.undo": "undo",
  "date.locale": "en-US",
};

function apply(lang) {
  current = lang;
  document.documentElement.lang = lang === "pt" ? "pt-BR" : "en";
  document.querySelectorAll("[data-i18n], [data-i18n-html]").forEach((el) => {
    const html = el.hasAttribute("data-i18n-html");
    const key = el.getAttribute(html ? "data-i18n-html" : "data-i18n");
    if (!original.has(el)) original.set(el, html ? el.innerHTML : el.textContent);
    const value = lang === "pt" && pt[key] !== undefined ? pt[key] : original.get(el);
    if (html) el.innerHTML = value; else el.textContent = value;
  });
  document.title = lang === "pt" ? pt["meta.title"] : "claude-accounts: several Claude Code accounts, one memory";
  const desc = document.querySelector('meta[name="description"]');
  if (desc && !desc.dataset.en) desc.dataset.en = desc.content;
  if (desc) desc.content = lang === "pt" ? pt["meta.desc"] : desc.dataset.en;
  document.querySelectorAll("[data-lang]").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.lang === lang)));
  document.dispatchEvent(new CustomEvent("ca:lang", { detail: lang }));
}

export function getLang() { return current; }

export function initI18n() {
  apply(pick());
  document.querySelectorAll("[data-lang]").forEach((btn) =>
    btn.addEventListener("click", () => {
      try { localStorage.setItem(KEY, btn.dataset.lang); } catch (e) { /* ignore */ }
      apply(btn.dataset.lang);
    })
  );
}
