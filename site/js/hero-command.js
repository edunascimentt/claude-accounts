// The hero shows one command. Windows has no brew, so it gets the npm one.
export function initHeroCommand() {
  const el = document.querySelector("[data-hero-cmd]");
  const npm = document.getElementById("cmd-npm");
  if (!el || !npm) return;
  const platform = (navigator.userAgentData && navigator.userAgentData.platform) || navigator.platform || navigator.userAgent;
  if (/win/i.test(platform)) el.textContent = npm.textContent;
}
