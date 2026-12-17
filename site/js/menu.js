// Full-screen menu for small screens. Esc closes it, focus goes in and back out.
export function initMenu() {
  const menu = document.getElementById("menu");
  const opener = document.querySelector("[data-menu-open]");
  const closer = document.querySelector("[data-menu-close]");
  if (!menu || !opener || !closer) return;

  function open() {
    menu.hidden = false;
    document.body.classList.add("is-menu-open");
    opener.setAttribute("aria-expanded", "true");
    closer.focus();
  }
  function close(returnFocus) {
    menu.hidden = true;
    document.body.classList.remove("is-menu-open");
    opener.setAttribute("aria-expanded", "false");
    if (returnFocus) opener.focus();
  }

  opener.addEventListener("click", open);
  closer.addEventListener("click", () => close(true));
  // Following a link closes the menu, the browser handles the scroll
  menu.querySelectorAll(".menu__link").forEach((a) => a.addEventListener("click", () => close(false)));
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !menu.hidden) close(true);
  });

  // Keep Tab inside the open menu
  menu.addEventListener("keydown", (event) => {
    if (event.key !== "Tab") return;
    const items = [...menu.querySelectorAll("a, button")].filter((el) => el.offsetParent !== null);
    const first = items[0], last = items[items.length - 1];
    if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
    else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
  });

  // If the window grows past the breakpoint with the menu open, close it
  matchMedia("(min-width: 900px)").addEventListener("change", (m) => { if (m.matches) close(false); });
}
