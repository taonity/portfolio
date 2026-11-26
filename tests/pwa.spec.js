import { expect, test } from "@playwright/test";
import sharp from "sharp";

const pages = ["", ...["sinair-llm-bot", "fullstack-starter", "gentool-data-viewer", "artist-insight"]
  .map((slug) => `projects/${slug}/`)];

for (const prefix of ["/", "/dist/"]) {
  test(`installation works from every page under ${prefix}`, async ({ page, context, request }, testInfo) => {
    test.skip(testInfo.project.name !== "desktop-light", "Shared manifest and built output");
    const cdp = await context.newCDPSession(page);
    const appRoot = new URL(prefix, testInfo.project.use.baseURL).href;

    for (const pathname of pages) {
      await page.goto(prefix + pathname);
      const manifestLink = page.locator('link[rel="manifest"]');
      const manifestUrl = await manifestLink.evaluate((link) => link.href);
      expect(manifestUrl).toBe(appRoot + "manifest.webmanifest");
      const parsed = await cdp.send("Page.getAppManifest");
      expect(parsed.errors).toEqual([]);
      expect(parsed.manifest.startUrl).toBe(appRoot);
      expect(parsed.manifest.scope).toBe(appRoot);
      expect(parsed.manifest.id).toBe(appRoot);
      expect(parsed.manifest.display).toBe("kStandalone");
      expect(await cdp.send("Page.getInstallabilityErrors")).toEqual({ installabilityErrors: [] });

      const appleIconUrl = await page.locator('link[rel="apple-touch-icon"]').evaluate((link) => link.href);
      expect(appleIconUrl).toBe(appRoot + "assets/icons/apple-touch-icon.png");
      await expect(page.locator('meta[name="apple-mobile-web-app-capable"]')).toHaveAttribute("content", "yes");
    }

    const response = await request.get(appRoot + "manifest.webmanifest");
    expect(response.ok()).toBeTruthy();
    expect(response.headers()["content-type"]).toContain("application/manifest+json");
    const manifest = await response.json();
    expect(manifest.name).toBe("Artiom Diulgher — Portfolio");
    expect(manifest.prefer_related_applications).toBe(false);
    expect(manifest.icons).toEqual(expect.arrayContaining([
      expect.objectContaining({ sizes: "192x192", purpose: "any" }),
      expect.objectContaining({ sizes: "512x512", purpose: "any" }),
      expect.objectContaining({ sizes: "512x512", purpose: "maskable" }),
    ]));
    for (const icon of [...manifest.icons, { src: "assets/icons/apple-touch-icon.png", sizes: "180x180" }]) {
      const response = await request.get(new URL(icon.src, appRoot).href);
      expect(response.ok()).toBeTruthy();
      expect(response.headers()["content-type"]).toBe("image/png");
      const image = sharp(await response.body());
      const metadata = await image.metadata();
      const [width, height] = icon.sizes.split("x").map(Number);
      expect(metadata).toMatchObject({ width, height });
      expect((await image.stats()).isOpaque).toBe(true);
    }
  });
}

test("app window color follows the selected theme across navigation", async ({ page }, testInfo) => {
  const initial = testInfo.project.use.colorScheme;
  const next = initial === "dark" ? "light" : "dark";
  const colors = { dark: "#172233", light: "#f8f7f3" };
  await page.goto("/");
  const tint = page.locator('meta[name="theme-color"]');
  await expect(tint).toHaveAttribute("content", colors[initial]);
  await page.locator("#theme-toggle").click();
  await expect(tint).toHaveAttribute("content", colors[next]);
  await page.goto("/projects/sinair-llm-bot/");
  await expect(tint).toHaveAttribute("content", colors[next]);
});
