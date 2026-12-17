// Copy buttons. The button points at the element holding the command through data-copy-target.
import { t } from "./i18n.js";

async function writeClipboard(text) {
  if (navigator.clipboard && window.isSecureContext) {
    await navigator.clipboard.writeText(text);
    return;
  }
  // Fallback for plain http or old browsers
  const area = document.createElement("textarea");
  area.value = text;
  area.setAttribute("readonly", "");
  area.style.position = "fixed";
  area.style.opacity = "0";
  document.body.appendChild(area);
  area.select();
  document.execCommand("copy");
  area.remove();
}

export function initCopy() {
  document.addEventListener("click", async (event) => {
    const button = event.target.closest("[data-copy-target]");
    if (!button) return;
    const source = document.getElementById(button.dataset.copyTarget);
    if (!source) return;
    const label = button.querySelector("span");
    try {
      await writeClipboard(source.textContent.trim());
      label.textContent = t("copied");
      button.classList.add("code-box__copy--done");
    } catch (e) {
      label.textContent = t("copyFail");
    }
    setTimeout(() => {
      label.textContent = t("copy");
      button.classList.remove("code-box__copy--done");
    }, 1800);
  });
}
