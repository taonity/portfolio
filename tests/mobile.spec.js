import { expect, test } from "@playwright/test";

const projects = ["sinair-llm-bot", "fullstack-starter", "gentool-data-viewer", "artist-insight"];

test.beforeEach(async ({}, testInfo) => {
  test.skip(!testInfo.project.name.startsWith("phone"), "Phone and touch landscape layouts");
});

async function openProject(page, project = projects[0]) {
  await page.goto(`/projects/${project}/`);
  await expect(page.locator("#project-views")).toHaveAttribute("aria-busy", "false");
  await page.evaluate(() => document.fonts.ready);
}

for (const viewport of [
  { width: 320, height: 568 },
  { width: 390, height: 844 },
  { width: 430, height: 932 },
  { width: 844, height: 390 },
]) {
  test(`readable projects, one preview, and comfortable controls at ${viewport.width}x${viewport.height}`, async ({ page }) => {
    await page.setViewportSize(viewport);
    for (const project of projects) {
      await openProject(page, project);
      await expect(page.locator(".project-layout")).toHaveCSS("display", "flex");
      await expect(page.locator(".project-description")).toHaveCSS("font-size", "16px");
      await expect(page.locator(".project-availability")).toHaveCSS("font-size", "13px");
      await expect(page.locator(".device-view:visible")).toHaveCount(1);
      await expect(page.locator(".phone-view")).toBeVisible();
      await expect(page.getByRole("button", { name: "Phone", exact: true })).toHaveAttribute("aria-pressed", "true");
      const layout = await page.evaluate(() => {
        const box = (selector) => document.querySelector(selector).getBoundingClientRect().toJSON();
        return {
          width: innerWidth, overflow: document.documentElement.scrollWidth - innerWidth,
          title: box(".project-heading h1"), info: box(".project-info"), description: box(".project-description"),
          actions: box(".project-links"), preview: box(".phone-scroll"), main: box(".project-layout"),
          footer: box(".contact-footer"), scenes: box(".scene-navigation"), controls: box(".view-controls"),
        };
      });
      expect(layout.overflow).toBe(0);
      expect(layout.title.width).toBeGreaterThanOrEqual(layout.info.width - 1);
      expect(layout.actions.top).toBeGreaterThanOrEqual(layout.description.bottom);
      expect(layout.preview.width).toBeGreaterThanOrEqual(Math.min(viewport.width - 36, 438));
      expect(layout.controls.top).toBeGreaterThanOrEqual(layout.scenes.bottom);
      expect(layout.controls.left).toBeGreaterThanOrEqual(0);
      expect(layout.controls.right).toBeLessThanOrEqual(layout.width);
      expect(layout.footer.top).toBeGreaterThanOrEqual(layout.main.bottom - 1);
      const targets = await page.locator(".site-header a, .site-header button, .project-links a, .device-option, .preview-expand, .scene-button, .arrow-button, .slideshow-button")
        .evaluateAll((nodes) => nodes.map((node) => ({ name: node.getAttribute("aria-label") || node.textContent, width: node.getBoundingClientRect().width, height: node.getBoundingClientRect().height })));
      for (const target of targets) {
        expect(target.width, target.name).toBeGreaterThanOrEqual(44);
        expect(target.height, target.name).toBeGreaterThanOrEqual(44);
      }
    }
  });
}

test("device switching preserves scene selection and mobile playback starts paused", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await openProject(page);
  await expect(page.getByRole("button", { name: "Play slideshow", exact: true })).toBeVisible();
  await page.clock.install();
  await page.clock.fastForward(16000);
  await expect(page.locator(".phone-view")).toHaveAttribute("data-scene", "messages");
  await page.getByRole("button", { name: "Desktop", exact: true }).tap();
  await expect(page.locator(".desktop-view")).toBeVisible();
  await expect(page.locator(".phone-view")).toBeHidden();
  await page.getByRole("button", { name: "Next view", exact: true }).tap();
  await expect(page.locator(".desktop-view")).toHaveAttribute("data-scene", "pipelines");
  await page.getByRole("button", { name: "Phone", exact: true }).tap();
  await expect(page.locator(".phone-view")).toBeVisible();
  await expect(page.locator(".desktop-view")).toBeHidden();
  await expect(page.locator(".phone-view")).toHaveAttribute("data-scene", "pipelines");
});

test("mobile viewer has a fixed horizontal header, usable zoom, panning, and focus return", async ({ page }) => {
  await openProject(page);
  for (const format of ["Phone", "Desktop"]) {
    await page.getByRole("button", { name: format, exact: true }).tap();
    const expand = page.getByRole("button", { name: "Expand ↗", exact: true });
    await expand.tap();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    await expect(dialog.locator("#expanded-title")).toHaveCSS("writing-mode", "horizontal-tb");
    await expect(dialog.locator(".mobile-zoom-controls")).toBeVisible();
    const bounds = await dialog.boundingBox();
    expect(bounds.x).toBe(0);
    expect(bounds.y).toBe(0);
    expect(bounds.width).toBe(390);
    expect(bounds.height).toBe(844);
    const image = dialog.locator("#expanded-image");
    const initialWidth = await image.evaluate((node) => node.getBoundingClientRect().width);
    await page.getByRole("button", { name: "Zoom in", exact: true }).tap();
    expect(await image.evaluate((node) => node.getBoundingClientRect().width)).toBeGreaterThan(initialWidth);
    const region = dialog.locator(".expanded-image-region");
    const close = page.getByRole("button", { name: "Close expanded view", exact: true });
    const closeBefore = await close.boundingBox();
    await region.evaluate((node) => { node.scrollLeft = 100; node.scrollTop = 200; });
    expect(await region.evaluate((node) => node.scrollLeft)).toBeGreaterThan(0);
    expect(await region.evaluate((node) => node.scrollTop)).toBeGreaterThan(0);
    expect(await close.boundingBox()).toEqual(closeBefore);
    await dialog.locator("#expanded-title").tap();
    await expect(dialog).toBeVisible();
    await page.getByRole("button", { name: "Fit image", exact: true }).tap();
    expect(await image.evaluate((node) => node.getBoundingClientRect().width)).toBe(await region.evaluate((node) => node.clientWidth));
    await close.tap();
    await expect(dialog).toBeHidden();
    await expect(expand).toBeFocused();
  }
});

test("rotation keeps a single preview and wide desktop layouts regain the paired view", async ({ page }) => {
  await openProject(page, "gentool-data-viewer");
  await page.getByRole("button", { name: "Desktop", exact: true }).tap();
  await page.setViewportSize({ width: 844, height: 390 });
  await expect(page.locator(".project-layout")).toHaveCSS("display", "flex");
  await expect(page.locator(".device-view:visible")).toHaveCount(1);
  await expect(page.locator(".desktop-view")).toBeVisible();
  await page.setViewportSize({ width: 1440, height: 1100 });
  await expect(page.locator(".project-layout")).toHaveCSS("display", "grid");
  await expect(page.locator(".device-view:visible")).toHaveCount(2);
  await expect(page.locator(".mobile-gallery-toolbar")).toBeHidden();
});

test("homepage remains readable with touch-sized header and contact links", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await page.goto("/");
  await expect(page.locator("#project-grid")).toHaveAttribute("aria-busy", "false");
  await expect(page.locator(".project-card p").first()).toHaveCSS("font-size", "16px");
  await expect(page.locator(".contact-footer")).not.toBeInViewport();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
  const heights = await page.locator(".site-header a, .site-header button, .contact-footer a").evaluateAll((nodes) => nodes.map((node) => node.getBoundingClientRect().height));
  for (const height of heights) expect(height).toBeGreaterThanOrEqual(44);
});
