import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";

const projects = JSON.parse(await readFile(new URL("../data/projects.json", import.meta.url), "utf8"));

test("homepage cards are present without JavaScript", async ({ browser, baseURL }, testInfo) => {
  const context = await browser.newContext({
    javaScriptEnabled: false,
    viewport: testInfo.project.use.viewport,
    colorScheme: testInfo.project.use.colorScheme,
  });
  try {
    const page = await context.newPage();
    await page.goto(baseURL + "/dist/");
    await expect(page.locator(".project-card h2")).toHaveText(projects.map((project) => project.title));
    await expect(page.locator("#project-grid")).toHaveAttribute("aria-busy", "false");
    await expect(page.locator(".project-cover img[src]")).toHaveCount(0);
    for (const project of projects) {
      const card = page.locator(`.project-card[data-project-id="${project.id}"]`);
      await expect(card.locator(".project-card-content > p")).toHaveText(project.description);
      await expect(card.locator(".project-card-link")).toHaveAttribute("href", `./projects/${project.id}/`);
    }
    await expect(page.locator(".project-card").first()).toBeVisible();
  } finally {
    await context.close();
  }
});

test("metadata and photos load without rebuilding or resizing the cards", async ({ page }) => {
  let releaseMetadata;
  let releasePhotos;
  const metadata = new Promise((resolve) => { releaseMetadata = resolve; });
  const photos = new Promise((resolve) => { releasePhotos = resolve; });
  await page.route("**/data/projects.json", async (route) => {
    await metadata;
    await route.continue();
  });
  await page.route(/\/assets\/projects\/.*\.png$/, async (route) => {
    await photos;
    await route.continue();
  });
  try {
    await page.goto("/", { waitUntil: "domcontentloaded" });
    await expect(page.locator(".project-card h2")).toHaveText(projects.map((project) => project.title));
    await expect(page.locator("#project-grid")).toHaveAttribute("aria-busy", "false");
    await page.evaluate(async () => {
      await document.fonts.ready;
      window.initialCards = [...document.querySelectorAll(".project-card")];
      window.initialBounds = window.initialCards.map((card) => card.getBoundingClientRect().toJSON());
    });
    releaseMetadata();
    await expect(page.locator(".project-cover img[src]")).toHaveCount(projects.length);
    await expect(page.locator('.project-cover[data-status="loading"]')).toHaveCount(projects.length);
    expect(await page.evaluate(() => window.initialCards.every((card, index) =>
      card === document.querySelectorAll(".project-card")[index]))).toBe(true);
    releasePhotos();
    await expect(page.locator('.project-cover[data-status="ready"]')).toHaveCount(projects.length);
    expect(await page.evaluate(() => window.initialCards.every((card, index) =>
      JSON.stringify(card.getBoundingClientRect().toJSON()) === JSON.stringify(window.initialBounds[index])))).toBe(true);
  } finally {
    releaseMetadata();
    releasePhotos();
  }
});

test("a metadata failure leaves the static cards usable", async ({ page }) => {
  await page.route("**/data/projects.json", (route) => route.abort());
  await page.goto("/");
  await expect(page.locator(".project-card h2")).toHaveText(projects.map((project) => project.title));
  await expect(page.locator('.project-cover[data-status="error"]')).toHaveCount(projects.length);
  await expect(page.getByRole("alert")).toHaveCount(0);
  await page.locator("#theme-toggle").click();
  await expect(page.locator(".project-card")).toHaveCount(projects.length);
});
