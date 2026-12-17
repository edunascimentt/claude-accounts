// Shows the release version. Order: the number CI wrote into the meta tag, then a fresh
// answer from the GitHub API. If both fail, a plain "Latest release" is shown.
import { t, getLang } from "./i18n.js";

const API = "https://api.github.com/repos/edunascimentt/claude-accounts/releases/latest";
const state = { version: null, date: null };

function fromMeta() {
  const meta = document.querySelector('meta[name="ca-version"]');
  const v = meta ? meta.content.trim().replace(/^v/, "") : "";
  // An unreplaced placeholder (or anything not starting with a digit) is ignored
  return /^\d/.test(v) ? v : null;
}

function format(date) {
  try {
    return new Intl.DateTimeFormat(t("date.locale"), { dateStyle: "medium" }).format(new Date(date));
  } catch (e) { return ""; }
}

function render() {
  let text;
  if (!state.version) text = t("ver.latest");
  else if (state.date) text = t("ver.lineDate").replace("{v}", state.version).replace("{d}", format(state.date));
  else text = t("ver.line").replace("{v}", state.version);
  document.querySelectorAll("[data-version-line]").forEach((el) => (el.textContent = text));
}

export function initVersion() {
  state.version = fromMeta();
  render();
  document.addEventListener("ca:lang", render);

  fetch(API, { headers: { Accept: "application/vnd.github+json" } })
    .then((r) => (r.ok ? r.json() : Promise.reject(new Error(r.status))))
    .then((rel) => {
      const v = String(rel.tag_name || "").replace(/^v/, "");
      if (/^\d/.test(v)) state.version = v;
      if (rel.published_at) state.date = rel.published_at;
      const tgz = (rel.assets || []).find((a) => /\.tgz$/.test(a.name));
      if (tgz) document.querySelectorAll("[data-tgz-link]").forEach((a) => (a.href = tgz.browser_download_url));
      render();
    })
    .catch(() => { /* offline or rate limited: keep what we have */ });
}
