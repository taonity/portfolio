import { test, expect, chromium } from "@playwright/test";
import { createServer } from "node:http";
import { mkdir } from "node:fs/promises";
import { spawn } from "node:child_process";

// Attaching DevTools disables Chromium prerendering, including in Playwright.
// A standalone browser reports readiness and activation through this local proxy.
test("hovered project activates with its first screenshot pair already in the layout", async ({ baseURL }, testInfo) => {
  test.skip(testInfo.project.name !== "desktop-light", "Native Chromium activation");
  const reports = [];
  const network = [];
  const projectImages = [];
  let activated;
  const activation = new Promise((resolve) => { activated = resolve; });
  const probe = `
    (() => {
      const report = (data) => fetch('/__prerender_probe', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data)
      });
      window.addEventListener('error', event => report({stage:'error', message:event.message}));
      window.addEventListener('unhandledrejection', event => report({stage:'rejection', message:String(event.reason)}));
      const snapshot = () => ({
        scene: document.querySelector('.desktop-view')?.dataset.scene,
        waiting: document.querySelector('#toggle-autoplay')?.dataset.waiting,
        images: [...document.querySelectorAll('.device-scroll > img')].map(image => ({
          ready: image.complete && image.naturalWidth > 0,
          decoding: image.decoding,
          width: image.getBoundingClientRect().width,
          frameWidth: image.parentElement.clientWidth
        }))
      });
      if (location.pathname.includes('/projects/')) {
        report({stage:'project-start', prerendering:!!document.prerendering});
        let preparedAt;
        new MutationObserver(() => {
          if (preparedAt || !document.querySelector('#project-views[aria-busy="false"] .device-view')) return;
          preparedAt = performance.now();
          report({ stage: 'ready', prerendering: !!document.prerendering, ...snapshot() });
        }).observe(document, { subtree: true, attributes: true, attributeFilter: ['aria-busy'] });
        document.addEventListener('prerenderingchange', () => {
          requestAnimationFrame(() => report({
            stage: 'activated', preparedAt,
            activationStart: performance.getEntriesByType('navigation')[0].activationStart,
            afterActivationMs: performance.now() - performance.getEntriesByType('navigation')[0].activationStart,
            ...snapshot()
          }));
        });
      } else {
        window.addEventListener('load', async () => {
          const link = () => document.querySelector('a[href$="/projects/sinair-llm-bot/"]');
          while (!link() || [...document.querySelectorAll('.project-cover')].some(cover => cover.dataset.status !== 'ready'))
            await new Promise(resolve => setTimeout(resolve, 50));
          link().dispatchEvent(new PointerEvent('pointerenter', { pointerType: 'mouse' }));
          for (let attempt = 0; attempt < 150; attempt++) {
            const state = await (await fetch('/__prerender_probe')).json();
            if (state.ready) { link().click(); return; }
            await new Promise(resolve => setTimeout(resolve, 50));
          }
          report({ stage: 'timeout', visibility: document.visibilityState,
            connection: navigator.connection?.effectiveType,
            rules: document.querySelector('script[type="speculationrules"]')?.textContent });
        });
      }
    })();
  `;
  const server = createServer(async (request, response) => {
    try {
      if (request.url.includes("/projects/") || request.url.includes("screenshots/"))
        network.push({ url: request.url, purpose: request.headers["sec-purpose"], referrer: request.headers.referer });
      if (request.url === "/__prerender_probe") {
        response.setHeader("Cache-Control", "no-store");
        response.setHeader("Content-Type", "application/json");
        if (request.method === "POST") {
          let body = "";
          for await (const chunk of request) body += chunk;
          const report = JSON.parse(body);
          if (report.stage === "ready") report.requests = [...projectImages];
          reports.push(report);
          if (report.stage === "activated" || report.stage === "timeout") activated(report);
          response.end("{}");
        } else {
          response.end(JSON.stringify({ ready: reports.some((report) => report.stage === "ready") }));
        }
        return;
      }
      if (request.url.endsWith(".png") && request.headers.referer?.includes("/projects/"))
        projectImages.push(request.url);
      const upstream = await fetch(new URL(request.url, baseURL));
      const headers = Object.fromEntries(upstream.headers);
      delete headers["content-length"];
      delete headers["transfer-encoding"];
      response.writeHead(upstream.status, headers);
      if (headers["content-type"]?.includes("text/html")) {
        const html = await upstream.text();
        response.end(html.replace("<head>", "<head><script>" + probe + "</script>"));
      } else response.end(Buffer.from(await upstream.arrayBuffer()));
    } catch (error) {
      response.writeHead(500).end(String(error));
    }
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const profile = testInfo.outputPath("chromium-profile");
  await mkdir(profile, { recursive: true });
  let browserLog = "";
  const child = spawn(chromium.executablePath(), [
    "--headless=new", "--no-sandbox", "--no-first-run", "--no-default-browser-check",
    "--force-effective-connection-type=4G",
    "--window-size=1440,1100", "--force-device-scale-factor=2",
    "--user-data-dir=" + profile, `http://127.0.0.1:${server.address().port}/`,
  ], { windowsHide: true, stdio: ["ignore", "ignore", "pipe"] });
  child.stderr.on("data", (chunk) => { browserLog += chunk; });
  let timeout;
  try {
    const result = await Promise.race([
      activation,
      new Promise((_, reject) => { timeout = setTimeout(() => reject(new Error(JSON.stringify(reports))), 20_000); }),
    ]);
    expect(result.stage, JSON.stringify({ reports, network, browserLog })).toBe("activated");
    const prepared = reports.find((report) => report.stage === "ready");
    expect(prepared.prerendering).toBe(true);
    expect(prepared.waiting).toBe("true");
    expect(prepared.scene).toBe("messages");
    expect(prepared.images).toHaveLength(2);
    expect(result.preparedAt).toBeLessThan(result.activationStart);
    expect(result.activationStart).toBeGreaterThan(0);
    expect(result.waiting).toBe("false");
    for (const image of result.images) {
      expect(image.ready).toBe(true);
      expect(image.decoding).toBe("sync");
      expect(Math.abs(image.width - image.frameWidth)).toBeLessThan(1);
    }
    expect(prepared.requests.every((url) => /\/messages(?:@\d+)?\.png$/.test(url))).toBe(true);
    await testInfo.attach("activation.json", { body: JSON.stringify({ prepared, result }, null, 2), contentType: "application/json" });
  } finally {
    clearTimeout(timeout);
    await testInfo.attach("native-browser.json", { body: JSON.stringify({ reports, network, browserLog }, null, 2), contentType: "application/json" });
    child.kill();
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
});
