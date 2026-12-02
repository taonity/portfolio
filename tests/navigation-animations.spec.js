import { createServer, request } from "node:http";
import { expect, test } from "@playwright/test";

// Full Chromium supports the real back/forward cache; headless shell does not.
test.use({
  reducedMotion: "no-preference",
  launchOptions: { channel: "chromium", ignoreDefaultArgs: ["--disable-back-forward-cache"] },
});

let proxy;
let origin;
test.beforeEach(({}, testInfo) => {
  test.skip(testInfo.project.name !== "desktop-dark", "Exercise real cached navigation once");
});
test.beforeAll(async ({ baseURL }, testInfo) => {
  if (testInfo.project.name !== "desktop-dark") return;
  // The dev server's no-store responses prevent caching. Match static hosting
  // without changing production headers or intercepting browser requests.
  proxy = createServer((incoming, outgoing) => {
    const upstream = request(baseURL + incoming.url, (response) => {
      outgoing.writeHead(response.statusCode, { ...response.headers, "cache-control": "public, max-age=0" });
      response.pipe(outgoing);
    });
    incoming.pipe(upstream);
  });
  await new Promise((resolve) => proxy.listen(0, "127.0.0.1", resolve));
  origin = "http://127.0.0.1:" + proxy.address().port;
});
test.afterAll(async () => {
  if (!proxy) return;
  proxy.closeAllConnections();
  await new Promise((resolve) => proxy.close(resolve));
});

test("card previews resume after Back without stale hover or click focus", async ({ page }) => {
  await page.addInitScript(() => {
    addEventListener("pageshow", (event) => { window.cachedRestore = event.persisted; });
  });
  await page.goto(origin + "/");
  const card = page.locator(".project-card").first();
  const image = card.locator("img");
  const link = card.locator(".project-card-link");
  await expect(card.locator(".project-cover")).toHaveAttribute("data-status", "ready");
  await link.hover();
  await expect(image).toHaveCSS("animation-play-state", "paused");
  await link.click();
  await expect(page).toHaveURL(/\/projects\/sinair-llm-bot\/$/);
  await page.mouse.move(1, 1);
  await page.goBack({ waitUntil: "commit" });
  await expect.poll(() => page.evaluate(() => window.cachedRestore)).toBe(true);
  await expect(image).toHaveCSS("animation-play-state", "running");
  const speed = await image.evaluate(async (node) => {
    const start = new DOMMatrixReadOnly(getComputedStyle(node).transform).m42;
    const time = performance.now();
    await new Promise((resolve) => setTimeout(resolve, 600));
    return Math.abs(new DOMMatrixReadOnly(getComputedStyle(node).transform).m42 - start) /
      ((performance.now() - time) / 1000);
  });
  expect(speed).toBeGreaterThan(5.5);
  expect(speed).toBeLessThan(6.5);
  // Fresh hover still pauses, and leaving it starts playback again.
  await link.hover();
  await expect(image).toHaveCSS("animation-play-state", "paused");
  await page.mouse.move(1, 1);
  await expect(image).toHaveCSS("animation-play-state", "running");
  // Keep the useful pause for people navigating with a keyboard.
  await page.keyboard.press("Tab");
  await link.focus();
  await expect(link).toBeFocused();
  await expect(image).toHaveCSS("animation-play-state", "paused");
});

test("cached navigation never reveals the old star frame", async ({ page }) => {
  await page.addInitScript(() => {
    Date.now = () => Number(sessionStorage.getItem("sky-test-time") || 1796169600000);
  });
  await page.goto(origin + "/");
  await expect(page.locator(".project-cover").first()).toHaveAttribute("data-status", "ready");
  const oldFrame = await page.locator(".night-sky canvas").evaluate((canvas) => canvas.toDataURL());
  await page.evaluate(() => {
    const sky = document.querySelector(".night-sky");
    const canvas = sky.querySelector("canvas");
    window.homeDocument = true;
    addEventListener("pagehide", () => {
      window.savedSky = {
        visibility: getComputedStyle(sky).visibility,
        empty: !canvas.getContext("2d").getImageData(0, 0, canvas.width, canvas.height).data.some(Boolean),
      };
    });
    addEventListener("pageshow", (event) => {
      window.returnedSky = { persisted: event.persisted, visibility: getComputedStyle(sky).visibility, frame: canvas.toDataURL() };
    });
  });
  await page.locator(".project-card-link").first().click();
  await expect(page).toHaveURL(/\/projects\/sinair-llm-bot\/$/);
  await page.evaluate(() => sessionStorage.setItem("sky-test-time", "1796169605000"));
  await page.goBack({ waitUntil: "commit" });
  await expect.poll(() => page.evaluate(() => window.returnedSky?.persisted)).toBe(true);
  const restored = await page.evaluate(() => ({ saved: window.savedSky, returned: window.returnedSky }));
  expect(restored.saved).toEqual({ visibility: "hidden", empty: true });
  expect(restored.returned.visibility).toBe("visible");
  expect(restored.returned.frame).not.toBe(oldFrame);
  // The first restored frame must match a fresh document at the same time.
  await page.reload();
  await expect(page.locator(".project-cover").first()).toHaveAttribute("data-status", "ready");
  const freshFrame = await page.locator(".night-sky canvas").evaluate((canvas) => canvas.toDataURL());
  expect(restored.returned.frame).toBe(freshFrame);
});
