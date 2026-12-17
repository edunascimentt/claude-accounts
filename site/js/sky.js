// Fills the fixed background SVG with stars. Positions come from a seeded generator,
// so the sky looks the same on every visit.
const NS = "http://www.w3.org/2000/svg";

function seeded(seed) {
  let s = seed;
  return () => ((s = (s * 1664525 + 1013904223) % 4294967296) / 4294967296);
}

export function initSky(svg) {
  if (!svg) return;
  const rand = seeded(7);
  for (let i = 0; i < 110; i++) {
    const star = document.createElementNS(NS, "circle");
    star.setAttribute("cx", (rand() * 100).toFixed(2) + "%");
    star.setAttribute("cy", (rand() * 100).toFixed(2) + "%");
    star.setAttribute("r", (0.5 + rand() * 1.2).toFixed(2));
    star.setAttribute("opacity", (0.25 + rand() * 0.55).toFixed(2));
    star.classList.add("sky__star");
    // About one star in five twinkles, slowly and smoothly (it eases back and forth, no restart)
    if (i % 5 === 0) {
      star.classList.add("sky__star--twinkle");
      star.style.setProperty("--d", (4 + rand() * 5).toFixed(1) + "s");
      star.style.setProperty("--delay", (-rand() * 6).toFixed(1) + "s");
    }
    svg.appendChild(star);
  }
}
