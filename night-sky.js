// A repeatable star field flies outward through space; comets animate independently.
const sky = document.createElement("div");
sky.className = "night-sky";
sky.setAttribute("aria-hidden", "true");
const canvas = document.createElement("canvas");
sky.append(canvas);
document.body.prepend(sky);

const context = canvas.getContext("2d");
const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
const colors = [
  "238, 244, 255", "255, 249, 237", "255, 255, 255",
  "165, 198, 255", "190, 220, 255", "215, 230, 255",
  "255, 235, 166", "255, 210, 145", "255, 189, 151",
  "245, 162, 145", "255, 220, 195",
];
// Keep the same positions, sizes, colors, and twinkle rhythms on every visit.
let starSeed = 0x74616f6e;
function starRandom() {
  starSeed = (Math.imul(starSeed, 1664525) + 1013904223) >>> 0;
  return starSeed / 4294967296;
}

const stars = Array.from({ length: 1000 }, () => ({
  x: starRandom(),
  y: starRandom(),
  radius: 0.35 + Math.pow(starRandom(), 2) * 0.9,
  opacity: 0.45 + starRandom() * 0.5,
  period: 1400 + starRandom() * 3000,
  minimumBrightness: 0.12 + starRandom() * 0.22,
  phase: starRandom() * Math.PI * 2,
  color: colors[Math.floor(starRandom() * colors.length)],
  depth: 0.4 + starRandom() * 0.9,
}));
let renderedSize = "";
let cometTimer;
let resizeFrame;
let starFrame;
let lastDraw = 0;
// A fixed epoch keeps motion and twinkling continuous across reloads and pages.
const skyEpoch = Date.UTC(2026, 0, 1);
let stillSkyTime = Date.now() - skyEpoch;

function wrap(value, span) {
  return ((value % span) + span) % span;
}

function isVisible() {
  return document.documentElement.dataset.theme === "dark" &&
    !document.hidden && !document.prerendering;
}

function drawStars() {
  if (!context || !isVisible()) return;
  const skyTime = reducedMotion.matches ? stillSkyTime : Date.now() - skyEpoch;
  const width = sky.clientWidth;
  const height = sky.clientHeight;
  const scale = Math.min(devicePixelRatio || 1, 2);
  const size = `${width}:${height}:${scale}`;
  if (size !== renderedSize) {
    renderedSize = size;
    canvas.width = Math.round(width * scale);
    canvas.height = Math.round(height * scale);
    context.setTransform(scale, 0, 0, scale, 0, 0);
  }
  context.clearRect(0, 0, width, height);
  const count = Math.min(stars.length, Math.max(100, Math.round(width * height / 2400)));
  // Perspective sends nearby stars toward the edges faster than distant stars.
  const padding = 8;
  const fieldWidth = width + padding * 2;
  const fieldHeight = height + padding * 2;
  const farDepth = 1.6;
  for (const star of stars.slice(0, count)) {
    // Recycle each star only after it has passed the viewport, then fade it in
    // farther away along the same ray. Its position depends on wall-clock time.
    const edge = Math.max(Math.abs(star.x - 0.5), Math.abs(star.y - 0.5)) * 2;
    const nearDepth = Math.max(0.08, star.depth * edge);
    const depth = nearDepth + wrap(star.depth - nearDepth - skyTime * 0.000012, farDepth - nearDepth);
    const perspective = star.depth / depth;
    const x = width / 2 + (star.x - 0.5) * fieldWidth * perspective;
    const y = height / 2 + (star.y - 0.5) * fieldHeight * perspective;
    const distanceFade = Math.min(1, (farDepth - depth) / 0.12, (depth - 0.08) / 0.08);
    const phase = skyTime / star.period * Math.PI * 2 + star.phase;
    const shimmer = 0.7 * Math.sin(phase) + 0.3 * Math.sin(phase * 1.73 + star.phase);
    const twinkle = reducedMotion.matches ? 1 :
      star.minimumBrightness + (1 - star.minimumBrightness) * (shimmer + 1) / 2;
    const brightness = twinkle * distanceFade;
    // Approaching stars stay pinpoints. Dim stars shrink as they twinkle,
    // rather than becoming large translucent discs.
    // Give roughly one fifth of the stars a larger light profile.
    const sizeBoost = star.radius > 0.92 ? 1.5 : 1;
    const radius = sizeBoost * Math.min(1.05, star.radius * Math.max(0.45, perspective ** 0.35)) *
      (0.45 + 0.55 * Math.sqrt(brightness));
    const opacity = star.opacity * brightness;
    // One continuous light profile: a bright core, its star color, then a faint
    // falloff to transparency. Even the smallest stars have no hard border.
    const lightRadius = radius * 1.8;
    const point = context.createRadialGradient(x, y, 0, x, y, lightRadius);
    point.addColorStop(0, `rgba(255, 253, 248, ${Math.min(1, opacity * 1.6)})`);
    point.addColorStop(0.2, `rgba(${star.color}, ${opacity})`);
    point.addColorStop(0.45, `rgba(${star.color}, ${opacity * 0.35})`);
    point.addColorStop(0.75, `rgba(${star.color}, ${opacity * 0.06})`);
    point.addColorStop(1, `rgba(${star.color}, 0)`);
    context.fillStyle = point;
    context.beginPath();
    context.arc(x, y, lightRadius, 0, Math.PI * 2);
    context.fill();
  }
}

function animateStars(time) {
  if (!isVisible() || reducedMotion.matches) return;
  // Keep the forward flight smooth while limiting canvas work to 30 FPS.
  if (time - lastDraw >= 1000 / 30) {
    drawStars();
    lastDraw = time;
  }
  starFrame = requestAnimationFrame(animateStars);
}

function scheduleComet() {
  clearTimeout(cometTimer);
  if (!isVisible() || reducedMotion.matches) return;
  // Fresh randomness is independent of the star seed and clock, even on reload.
  cometTimer = setTimeout(launchComet, 8000 + Math.random() * 20000);
}

function launchComet() {
  if (!isVisible() || reducedMotion.matches) return;
  const comet = document.createElement("div");
  comet.className = "night-sky-comet";
  const trail = document.createElement("div");
  trail.className = "night-sky-comet-trail";
  // Mirror some paths so streaks can cross the sky in either direction.
  const fromRight = Math.random() < 0.35;
  const x = sky.clientWidth * (0.05 + Math.random() * 0.65);
  const y = sky.clientHeight * (0.04 + Math.random() * 0.78);
  const angle = 24 + Math.random() * 18;
  comet.style.transform = `translate(${fromRight ? sky.clientWidth - x : x}px, ${y}px) rotate(${fromRight ? 180 - angle : angle}deg)`;
  comet.style.setProperty("--comet-length", `${Math.min(sky.clientWidth * 0.24, 100 + Math.random() * 75)}px`);
  comet.style.setProperty("--comet-distance", `${Math.min(sky.clientWidth * 0.65, 350 + Math.random() * 250)}px`);
  comet.style.setProperty("--comet-duration", `${1000 + Math.random() * 650}ms`);
  trail.addEventListener("animationend", () => comet.remove(), { once: true });
  comet.append(trail);
  sky.append(comet);
  scheduleComet();
}

function stopSky() {
  clearTimeout(cometTimer);
  cancelAnimationFrame(starFrame);
  cancelAnimationFrame(resizeFrame);
  sky.querySelectorAll(".night-sky-comet").forEach((comet) => comet.remove());
}

function updateSky() {
  stopSky();
  drawStars();
  if (context && isVisible() && !reducedMotion.matches)
    starFrame = requestAnimationFrame(animateStars);
  scheduleComet();
}

new MutationObserver(updateSky).observe(document.documentElement, {
  attributes: true,
  attributeFilter: ["data-theme"],
});
reducedMotion.addEventListener("change", () => {
  if (reducedMotion.matches) stillSkyTime = Date.now() - skyEpoch;
  updateSky();
});
document.addEventListener("visibilitychange", updateSky);
document.addEventListener("prerenderingchange", updateSky);
window.addEventListener("pagehide", () => {
  stopSky();
  // Do not save an old star frame in the back/forward cache. The next page
  // keeps advancing with wall-clock time while this document is frozen.
  sky.style.visibility = "hidden";
  context?.clearRect(0, 0, canvas.width, canvas.height);
});
window.addEventListener("pageshow", () => {
  // Paint the current time before exposing the restored canvas again.
  updateSky();
  sky.style.removeProperty("visibility");
});
window.addEventListener("resize", () => {
  cancelAnimationFrame(resizeFrame);
  if (isVisible()) resizeFrame = requestAnimationFrame(drawStars);
});
updateSky();
