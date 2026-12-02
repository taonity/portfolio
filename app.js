import "./night-sky.js";
import { projectCardTags, renderProjectCard } from "./project-cards.js";

const icons =
  '<svg viewBox="0 0 12 10" aria-hidden="true"><path d="M1 8V6m3 2V4m3 4V2m3 6V0" stroke="currentColor" stroke-width="1.6"/></svg><svg viewBox="0 0 15 8" aria-hidden="true"><rect x=".5" y=".5" width="12" height="7" rx="1.2" fill="none" stroke="currentColor"/><rect x="2" y="2" width="9" height="4" rx=".4" fill="currentColor"/><path d="M14 2.5v3" stroke="currentColor"/></svg>';
const mobileViewport = matchMedia("(max-width: 760px), (max-width: 1100px) and (hover: none) and (pointer: coarse)");
const state = {
  project: null,
  screenshots: null,
  scene: null,
  devices: new Map(),
  cards: [],
  revision: 0,
  initialized: false,
  autoplay: !mobileViewport.matches && !matchMedia("(prefers-reduced-motion: reduce)").matches,
  holds: new Set(),
  timer: null,
  interactionTimer: null,
  navigation: null,
  requestedScene: null,
  renderedTheme: null,
  previews: new Map(),
  prefetchTimer: null,
  resizeTimer: null,
  expandedFormat: null,
  expandedRevision: 0,
  expandedImages: new Map(),
  mobileFormat: "phone",
  expandedZoom: null,
  expandedTrigger: null,
  projectWarmups: new Map(),
  warmImages: new Map(),
  warmedSources: readWarmedSources(),
  homepageReady: false,
  homepageWarmupRevision: 0,
  projectIntents: new Set(),
  prerenderIntent: null,
  prerenderTimer: null,
  prerenderRules: null,
};

const slideInterval = 8000;
const transitionDuration = 240;
const coverScrollPixelsPerSecond = 6;

function logicalSize(scene) {
  return {
    width: scene.cssWidth || scene.width,
    height: scene.cssHeight || scene.height,
  };
}

function setImage(image, scene, source = scene) {
  const size = logicalSize(scene);
  image.src = asset(source.src);
  image.dataset.source = source.src;
  image.width = size.width;
  image.height = size.height;
  image.style.maxWidth = Math.floor(source.width / devicePixelRatio) + "px";
}

function scheduleSlide() {
  clearTimeout(state.timer);
  state.timer = null;
  const button = document.querySelector("#toggle-autoplay");
  if (!button) return;
  button.textContent = state.autoplay ? "Pause" : "Play";
  button.setAttribute(
    "aria-label",
    state.autoplay ? "Pause slideshow" : "Play slideshow",
  );
  button.setAttribute("aria-pressed", String(!state.autoplay));
  const waiting = document.prerendering || state.holds.size > 0 || location.hash === "#contact";
  button.dataset.waiting = String(waiting);
  if (
    state.autoplay &&
    state.initialized &&
    !state.requestedScene &&
    !waiting
  ) {
    state.timer = setTimeout(() => {
      if (location.hash !== "#contact") move(1);
    }, slideInterval);
  }
}

function holdSlide(reason, active) {
  if (active) state.holds.add(reason);
  else state.holds.delete(reason);
  scheduleSlide();
}

function holdForInteraction() {
  clearTimeout(state.interactionTimer);
  holdSlide("scroll", true);
  state.interactionTimer = setTimeout(() => holdSlide("scroll", false), 2500);
}

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function asset(path) {
  return new URL(path, import.meta.url).href;
}

function theme() {
  return document.documentElement.dataset.theme === "dark" ? "dark" : "light";
}

function scenes(format) {
  return state.screenshots.scenes[theme()][format];
}

async function loadJson(path) {
  const response = await fetch(asset(path));
  if (!response.ok) throw new Error("Could not load " + path);
  return response.json();
}

function readWarmedSources() {
  try {
    return new Set(JSON.parse(sessionStorage.getItem("portfolio-warmed-images") || "[]"));
  } catch {
    return new Set();
  }
}

function rememberWarmSource(src) {
  state.warmedSources.add(asset(src));
  try {
    sessionStorage.setItem("portfolio-warmed-images", JSON.stringify([...state.warmedSources]));
  } catch {}
}

function choosePreviewSource(scene, physicalWidth) {
  const preferredWidth = Math.min(
    physicalWidth * 2,
    logicalSize(scene).width * 2,
  );
  const requiredWidth = Math.ceil(Math.max(physicalWidth, preferredWidth));
  const sources = [...(scene.previews || []), scene];
  return sources.find((source) => source.width >= requiredWidth && state.warmedSources.has(asset(source.src))) ||
    sources.find((source) => source.width >= requiredWidth) || scene;
}

function previewSource(scene, format) {
  const device = state.devices.get(format);
  return choosePreviewSource(
    scene,
    (device.scroll.clientWidth || device.previewWidth || 0) * devicePixelRatio,
  );
}

function readyPreview(image) {
  if (!document.prerendering) return image.decode();
  // A hidden prerender can defer decode() until activation. Put loaded images
  // into the prepared layout and let synchronous decoding complete its first paint.
  return new Promise((resolve, reject) => {
    const loaded = () => image.naturalWidth ? resolve() : reject(new Error("Image could not be loaded"));
    if (image.complete) loaded();
    else {
      image.addEventListener("load", loaded, { once: true });
      image.addEventListener("error", () => reject(new Error("Image could not be loaded")), { once: true });
    }
  });
}

function preparePreview(
  scene,
  format,
  priority = "high",
  source = previewSource(scene, format),
) {
  const existing = state.previews.get(source.src);
  if (existing) {
    if (priority === "high") existing.image.fetchPriority = "high";
    return existing.promise;
  }
  const image = new Image();
  image.draggable = false;
  image.decoding = document.prerendering ? "sync" : "async";
  image.fetchPriority = priority;
  setImage(image, scene, source);
  const entry = { image, promise: null };
  entry.promise = readyPreview(image)
    .then(() => image)
    .catch((error) => {
      if (state.previews.get(source.src) === entry)
        state.previews.delete(source.src);
      throw error;
    });
  state.previews.set(source.src, entry);
  return entry.promise;
}

function prunePreviews() {
  if (!state.scene) return;
  const list = scenes("desktop");
  const index = list.findIndex((scene) => scene.id === state.scene);
  const ids = new Set(
    [-1, 0, 1].map(
      (offset) => list[(index + offset + list.length) % list.length].id,
    ),
  );
  if (state.requestedScene) ids.add(state.requestedScene);
  const keep = new Set();
  for (const format of ["desktop", "phone"]) {
    for (const scene of scenes(format)) {
      if (ids.has(scene.id)) keep.add(previewSource(scene, format).src);
    }
  }
  for (const [src, entry] of state.previews) {
    if (!keep.has(src) && !entry.image.isConnected) state.previews.delete(src);
  }
}

function warmNearbyPreviews(delay) {
  clearTimeout(state.prefetchTimer);
  if (document.prerendering) return;
  const revision = state.revision;
  state.prefetchTimer = setTimeout(async () => {
    const list = scenes("desktop");
    const index = list.findIndex((scene) => scene.id === state.scene);
    for (const offset of [1, -1]) {
      if (revision !== state.revision) return;
      const id = list[(index + offset + list.length) % list.length].id;
      await Promise.allSettled(
        ["desktop", "phone"].map((format) =>
          preparePreview(
            scenes(format).find((scene) => scene.id === id),
            format,
            "low",
          ),
        ),
      );
      prunePreviews();
    }
  }, delay);
}

function clearTransition(device) {
  device.animation?.cancel();
  device.animation = null;
  device.outgoing?.remove();
  device.outgoing = null;
}

function displayPreview(device, image, scene, format, animate, resetScroll) {
  clearTransition(device);
  const oldImage = device.image;
  const scrollTop = device.scroll.scrollTop;
  let outgoing;
  if (animate && oldImage !== image && oldImage.hasAttribute("src")) {
    outgoing = element("div", "outgoing-image");
    outgoing.setAttribute("aria-hidden", "true");
    outgoing.style.width = device.scroll.clientWidth + "px";
    outgoing.style.height = device.scroll.clientHeight + "px";
    oldImage.style.position = "relative";
    oldImage.style.top = -scrollTop + "px";
    outgoing.append(oldImage);
  } else if (oldImage !== image) oldImage.remove();
  image.style.position = "";
  image.style.top = "";
  const size = logicalSize(scene);
  const viewport = state.screenshots.viewports[format];
  const fitsViewport =
    format === "desktop" &&
    size.height * viewport.width <= viewport.height * size.width;
  image.classList.toggle("fits-viewport", fitsViewport);
  device.scroll.classList.toggle("fits-viewport", fitsViewport);
  image.alt =
    state.project.title + " — " + scene.label + ", " + format + " view";
  if (image.parentElement !== device.scroll) device.scroll.append(image);
  device.image = image;
  device.root.setAttribute("aria-busy", "false");
  device.root.dataset.scene = scene.id;
  device.scroll.scrollTop = resetScroll ? 0 : scrollTop;
  if (outgoing) {
    device.scroll.append(outgoing);
    device.outgoing = outgoing;
    device.animation = outgoing.animate([{ opacity: 1 }, { opacity: 0 }], {
      duration: transitionDuration,
      easing: "ease-out",
      fill: "forwards",
    });
    device.animation.finished
      .then(() => {
        if (device.outgoing === outgoing) {
          outgoing.remove();
          device.outgoing = null;
          device.animation = null;
          prunePreviews();
        }
      })
      .catch(() => {});
  }
}

function makeDeviceShell(format) {
  const shell = element(
    "div",
    format === "desktop" ? "browser-shell" : "phone-shell",
  );
  const screen = format === "phone" ? element("div", "phone-screen") : shell;
  if (format === "desktop") {
    const bar = element("div", "browser-bar");
    bar.setAttribute("aria-hidden", "true");
    bar.innerHTML =
      '<span class="window-dots"><i></i><i></i><i></i></span><span class="browser-address"></span><span>⋮</span>';
    bar.querySelector(".browser-address").textContent = state.project.title;
    shell.append(bar);
  } else {
    const status = element("div", "phone-status");
    status.setAttribute("aria-hidden", "true");
    status.innerHTML =
      '<span>10:30</span><span class="phone-indicators">' + icons + "</span>";
    screen.append(status);
    shell.append(screen);
  }
  return { shell, screen };
}

function makeDevice(format) {
  const name = format === "desktop" ? "Desktop" : "Phone";
  const root = element("section", "device-view " + format + "-view");
  root.dataset.format = format;
  root.setAttribute("aria-label", name + " preview");
  root.setAttribute("aria-busy", "true");
  const { shell, screen } = makeDeviceShell(format);
  const scroll = element("div", "device-scroll " + format + "-scroll");
  scroll.tabIndex = 0;
  scroll.setAttribute("role", "button");
  scroll.setAttribute("aria-haspopup", "dialog");
  scroll.setAttribute(
    "aria-label",
    "Open " + format + " screenshot. Scroll to see the full page.",
  );
  const image = element("img");
  image.draggable = false;
  scroll.append(image);
  screen.append(scroll);
  if (format === "phone") screen.append(element("div", "phone-home"));
  let pointerStart;
  root.addEventListener("pointerdown", (event) => {
    pointerStart = { x: event.clientX, y: event.clientY };
  });
  root.addEventListener("click", (event) => {
    if (
      pointerStart &&
      Math.hypot(
        event.clientX - pointerStart.x,
        event.clientY - pointerStart.y,
      ) > 6
    )
      return;
    const bounds = scroll.getBoundingClientRect();
    if (
      event.target === scroll &&
      event.clientX >= bounds.left + scroll.clientWidth
    )
      return;
    openExpanded(format);
  });
  scroll.addEventListener("keydown", (event) => {
    if (event.key !== "Enter" && event.key !== " ") return;
    event.preventDefault();
    openExpanded(format);
  });
  scroll.addEventListener("keydown", navigateKeys);
  scroll.addEventListener("scroll", holdForInteraction, { passive: true });
  scroll.addEventListener("focus", () => holdSlide("focus-" + format, true));
  scroll.addEventListener("blur", () => holdSlide("focus-" + format, false));
  root.append(shell);
  state.devices.set(format, { root, scroll, image });
  return root;
}

function navigateKeys(event) {
  if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
  event.preventDefault();
  move(event.key === "ArrowRight" ? 1 : -1);
}

function makeMobileGalleryControls() {
  const toolbar = element("div", "mobile-gallery-toolbar");
  const selector = element("div", "device-selector");
  selector.setAttribute("role", "group");
  selector.setAttribute("aria-label", "Screenshot device");
  for (const format of ["phone", "desktop"]) {
    const button = element("button", "device-option", format === "phone" ? "Phone" : "Desktop");
    button.type = "button";
    button.dataset.device = format;
    button.setAttribute("aria-pressed", String(format === state.mobileFormat));
    button.addEventListener("click", () => {
      state.mobileFormat = format;
      document.querySelector("#project-views").dataset.device = format;
      selector.querySelectorAll("button").forEach((option) =>
        option.setAttribute("aria-pressed", String(option.dataset.device === format)));
      sizeDevices();
    });
    selector.append(button);
  }
  const expand = element("button", "preview-expand", "Expand ↗");
  expand.type = "button";
  expand.setAttribute("aria-haspopup", "dialog");
  expand.addEventListener("click", () => openExpanded(state.mobileFormat, expand));
  toolbar.append(selector, expand);
  return toolbar;
}

function makeMobileZoomControls() {
  const controls = element("div", "mobile-zoom-controls");
  controls.setAttribute("role", "group");
  controls.setAttribute("aria-label", "Image zoom");
  const output = element("span", "zoom-level");
  output.setAttribute("aria-live", "polite");
  for (const [label, text, delta] of [["Zoom out", "−", -0.5], ["Zoom in", "+", 0.5], ["Fit image", "Fit", 0]]) {
    const button = element("button", "zoom-button", text);
    button.type = "button";
    button.setAttribute("aria-label", label);
    button.dataset.zoom = String(delta);
    button.addEventListener("click", () => {
      state.expandedZoom = delta ? Math.max(1, Math.min(4, state.expandedZoom + delta)) : 1;
      sizeMobileExpanded(true);
    });
    controls.append(button);
    if (delta === -0.5) controls.append(output);
  }
  return controls;
}

function sizeMobileExpanded(preserveCenter = false) {
  const dialog = document.querySelector("#expanded-view");
  const region = dialog.querySelector(".expanded-image-region");
  const image = region?.querySelector("img");
  if (!image || !dialog.open) return;
  const previousWidth = image.getBoundingClientRect().width;
  const fitWidth = region.clientWidth;
  const scene = scenes(state.expandedFormat).find((item) => item.id === state.scene);
  state.expandedZoom ??= state.expandedFormat === "desktop" ? Math.max(1, Math.min(3, logicalSize(scene).width / fitWidth)) : 1;
  const width = fitWidth * state.expandedZoom;
  const centerX = (region.scrollLeft + region.clientWidth / 2) / previousWidth;
  const centerY = (region.scrollTop + region.clientHeight / 2) / previousWidth;
  image.style.width = width + "px";
  image.style.maxWidth = "none";
  if (preserveCenter && previousWidth) {
    region.scrollLeft = centerX * width - region.clientWidth / 2;
    region.scrollTop = centerY * width - region.clientHeight / 2;
  }
  dialog.querySelector(".zoom-level").textContent = Math.round(state.expandedZoom * 100) + "%";
  dialog.querySelector('[data-zoom="-0.5"]').disabled = state.expandedZoom <= 1;
  dialog.querySelector('[data-zoom="0.5"]').disabled = state.expandedZoom >= 4;
}

function updateSceneIndicator(animate = true) {
  const list = document.querySelector(".scene-options");
  const indicator = list?.querySelector(".scene-indicator");
  const selected = list?.querySelector('.scene-button[aria-pressed="true"]');
  if (!indicator || !selected) return;
  const bounds = selected.getBoundingClientRect();
  const left = bounds.left - list.getBoundingClientRect().left;
  const shouldAnimate = animate && indicator.dataset.ready === "true";
  indicator.style.transition = shouldAnimate ? "" : "none";
  indicator.hidden = false;
  indicator.style.width = bounds.width + "px";
  indicator.style.transform = `translateX(${left}px)`;
  if (!shouldAnimate) {
    // Commit the initial/resized position before enabling future transitions.
    indicator.getBoundingClientRect();
    indicator.style.transition = "";
  }
  indicator.dataset.ready = "true";
}

async function selectScene(id, updateUrl = true, options = {}) {
  const selected =
    scenes("desktop").find((scene) => scene.id === id) || scenes("desktop")[0];
  const selectedTheme = theme();
  state.requestedScene = selected.id;
  if (updateUrl) history.replaceState(null, "", "#" + selected.id);
  const revision = ++state.revision;
  document.querySelector("#project-views").setAttribute("aria-busy", "true");
  clearTimeout(state.timer);
  clearTimeout(state.prefetchTimer);
  const pending = ["desktop", "phone"].map((format) => ({
    format,
    scene: scenes(format).find((item) => item.id === selected.id),
  }));
  if (!state.initialized) {
    document.querySelector(".loading-message").textContent = "Loading screenshots…";
    for (const { root } of state.devices.values()) {
      root.setAttribute("aria-busy", "true");
    }
  }
  let images;
  try {
    images = await Promise.all(
      pending.map(({ scene, format }) => {
        const source = previewSource(scene, format);
        return preparePreview(scene, format, "high", source).catch((error) => {
          const fallback = scene.previews?.[0];
          if (
            !state.initialized &&
            revision === state.revision &&
            fallback &&
            fallback.src !== source.src
          )
            return preparePreview(scene, format, "high", fallback);
          throw error;
        });
      }),
    );
  } catch {
    if (revision === state.revision) {
      state.requestedScene = null;
      if (state.scene && location.hash !== "#contact")
        history.replaceState(null, "", "#" + state.scene);
      document
        .querySelector("#project-views")
        .setAttribute("aria-busy", "false");
      const status = document.querySelector("#gallery-status");
      status.textContent = "This view could not be loaded.";
      status.hidden = false;
      document.querySelector(".loading-message").textContent = "";
      for (const { root } of state.devices.values())
        root.setAttribute("aria-busy", "false");
      scheduleSlide();
    }
    return;
  }
  if (revision !== state.revision) {
    prunePreviews();
    return;
  }
  const changed =
    selected.id !== state.scene || selectedTheme !== state.renderedTheme;
  const animate =
    options.animate !== false &&
    state.initialized &&
    changed &&
    !matchMedia("(prefers-reduced-motion: reduce)").matches;
  state.scene = selected.id;
  state.requestedScene = null;
  state.renderedTheme = selectedTheme;
  for (const [index, { format, scene }] of pending.entries()) {
    displayPreview(
      state.devices.get(format),
      images[index],
      scene,
      format,
      animate,
      changed,
    );
  }
  const index = scenes("desktop").findIndex(
    (scene) => scene.id === state.scene,
  );
  document.querySelector("#gallery-status").hidden = true;
  document.querySelector("#scene-counter").textContent =
    String(index + 1).padStart(2, "0") +
    " / " +
    String(scenes("desktop").length).padStart(2, "0");
  document
    .querySelectorAll(".scene-button")
    .forEach((button) =>
      button.setAttribute(
        "aria-pressed",
        String(button.dataset.scene === state.scene),
      ),
    );
  updateSceneIndicator(animate);
  if (state.navigation && state.navigation.index !== index)
    state.navigation.go(index);
  if (state.expandedFormat) updateExpanded();
  state.initialized = true;
  document.querySelector(".loading-message").textContent = "Screenshots loaded.";
  document.querySelector("#project-views").setAttribute("aria-busy", "false");
  scheduleSlide();
  prunePreviews();
  pruneExpandedImages();
  warmNearbyPreviews(animate ? transitionDuration + 32 : 0);
}

function move(delta) {
  const list = scenes("desktop");
  const current = list.findIndex(
    (scene) => scene.id === (state.requestedScene || state.scene),
  );
  selectScene(list[(current + delta + list.length) % list.length].id);
}

function prepareExpandedImage(scene) {
  const existing = state.expandedImages.get(scene.src);
  if (existing) return existing.promise;
  const image = new Image();
  image.id = "expanded-image";
  image.draggable = false;
  image.decoding = "async";
  setImage(image, scene);
  const entry = { image, promise: null };
  entry.promise = image
    .decode()
    .then(() => image)
    .catch((error) => {
      if (state.expandedImages.get(scene.src) === entry)
        state.expandedImages.delete(scene.src);
      throw error;
    });
  state.expandedImages.set(scene.src, entry);
  return entry.promise;
}

function pruneExpandedImages() {
  const keep = new Set(
    ["desktop", "phone"].map(
      (format) => scenes(format).find((scene) => scene.id === state.scene)?.src,
    ),
  );
  for (const [src, entry] of state.expandedImages) {
    if (!keep.has(src) && !entry.image.isConnected)
      state.expandedImages.delete(src);
  }
}

async function updateExpanded() {
  const format = state.expandedFormat;
  if (!format) return;
  const revision = ++state.expandedRevision;
  const scene = scenes(format).find((item) => item.id === state.scene);
  let image;
  try {
    image = await prepareExpandedImage(scene);
  } catch {
    if (revision === state.expandedRevision) {
      closeExpanded();
      const status = document.querySelector("#gallery-status");
      status.textContent = "This image could not be loaded.";
      status.hidden = false;
    }
    return;
  }
  if (revision !== state.expandedRevision || format !== state.expandedFormat) {
    pruneExpandedImages();
    return;
  }
  const dialog = document.querySelector("#expanded-view");
  const stage = dialog.querySelector(".expanded-stage");
  let region = stage.querySelector(".expanded-image-region");
  if (!region) {
    region = element("div", "expanded-image-region");
    region.tabIndex = 0;
    region.setAttribute("role", "region");
    region.setAttribute("aria-label", "Screenshot content. Scroll to see the full page.");
    stage.replaceChildren(region);
  }
  // Expand for reading: viewport height limits scrolling, never image width.
  const width = Math.floor(
    Math.min(
      innerWidth * 0.94 - 2,
      innerWidth - 70, // 8px margins, a 44px side rail, an 8px gap, and borders.
      format === "phone" ? 560 : 1280,
      scene.width / devicePixelRatio,
    ),
  );
  image.alt =
    state.project.title + " — " + scene.label + ", " + format + " view";
  image.style.maxWidth = Math.floor(scene.width / devicePixelRatio) + "px";
  if (region.firstElementChild !== image) {
    region.replaceChildren(image);
    region.scrollTop = 0;
    region.scrollLeft = 0;
  }
  image.style.width = "";
  dialog.style.width = width + 2 + "px";
  dialog.dataset.format = format;
  dialog.dataset.scene = scene.id;
  dialog.querySelector("#expanded-title").textContent = scene.label;
  const index = scenes(format).findIndex((item) => item.id === scene.id);
  dialog.querySelector("#expanded-context").textContent =
    state.project.title + " · " + (format === "phone" ? "Phone" : "Desktop") +
    " · " + (index + 1) + " / " + scenes(format).length;
  if (!dialog.open) {
    dialog.showModal();
    dialog.querySelector("#close-expanded").focus({ preventScroll: true });
  }
  if (mobileViewport.matches) sizeMobileExpanded();
  pruneExpandedImages();
}

function closeExpanded() {
  const format = state.expandedFormat;
  state.expandedRevision++;
  state.expandedFormat = null;
  const dialog = document.querySelector("#expanded-view");
  if (dialog.open) dialog.close();
  document.querySelector(".expanded-stage").replaceChildren();
  if (format) (mobileViewport.matches && state.expandedTrigger || state.devices.get(format).scroll).focus({ preventScroll: true });
  holdSlide("expanded", false);
  pruneExpandedImages();
}

function openExpanded(format, trigger = state.devices.get(format).scroll) {
  if (!state.initialized) return;
  state.expandedTrigger = trigger;
  state.expandedZoom = null;
  state.devices.get(format).scroll.focus({ preventScroll: true });
  if (state.requestedScene) {
    state.revision++;
    state.requestedScene = null;
    if (location.hash !== "#contact")
      history.replaceState(null, "", "#" + state.scene);
    document.querySelector("#project-views").setAttribute("aria-busy", "false");
  }
  state.expandedFormat = format;
  holdSlide("expanded", true);
  updateExpanded();
}

function projectTagItems(project, projects, { linkBase = false } = {}) {
  const tags = project.tags.map((tag) => element("li", "", tag));
  const base = projects.find((item) => item.id === project.basedOn);
  if (!base) return tags;

  const label = `Built on ${base.title}`;
  const baseTag = element("li");
  if (linkBase) {
    const link = element("a", "", label);
    link.href = asset(`projects/${base.id}/`);
    baseTag.append(link);
  } else {
    baseTag.textContent = label;
  }
  return [baseTag, ...tags];
}

function showProject(project, screenshotData, projects) {
  state.project = project;
  state.screenshots = screenshotData;
  document.querySelector("#project-title").textContent = project.title;
  document.querySelector("#project-description").textContent = project.description;
  document.querySelector('meta[name="description"]').content = project.description;
  document.querySelector(".project-tags").replaceChildren(
    ...projectTagItems(project, projects, { linkBase: true }),
  );
  document.querySelector("#project-source").href = project.repository;
  document.querySelector("#project-live").href = project.liveUrl;
  document.querySelector("#project-availability").textContent = project.availability;
  const gallery = document.querySelector("#project-views");
  gallery.dataset.device = state.mobileFormat;
  gallery.prepend(makeDevice("desktop"), makeDevice("phone"));
  gallery.prepend(makeMobileGalleryControls());
  const navigation = document.querySelector("#scene-navigation");
  const options = element("ul", "scene-options splide__list");
  options.replaceChildren(
    ...scenes("desktop").map((scene) => {
      const slide = element("li", "splide__slide");
      const button = element("button", "scene-button", scene.label);
      button.dataset.scene = scene.id;
      button.setAttribute("aria-pressed", "false");
      button.addEventListener("click", () => selectScene(scene.id));
      slide.append(button);
      return slide;
    }),
  );
  const indicator = element("li", "scene-indicator");
  indicator.setAttribute("aria-hidden", "true");
  indicator.style.setProperty("--scene-transition-duration", transitionDuration + "ms");
  indicator.hidden = true;
  options.prepend(indicator);
  navigation.replaceChildren(options);
  state.navigation = new Splide(document.querySelector(".gallery-navigation"), {
    role: "group",
    label: "Screenshot views",
    autoWidth: true,
    focus: "center",
    trimSpace: true,
    perMove: 1,
    gap: 4,
    padding: 8,
    rewind: true,
    pagination: false,
    arrows: false,
    keyboard: false,
    speed: transitionDuration,
    waitForTransition: false,
    start: Math.max(
      0,
      scenes("desktop").findIndex(
        (scene) => scene.id === location.hash.slice(1),
      ),
    ),
    reducedMotion: { speed: 0, rewindSpeed: 0 },
    i18n: {
      prev: "Previous view",
      next: "Next view",
      first: "Next view",
      last: "Previous view",
      slideLabel: "%s of %s",
    },
  });
  state.navigation.on("move", (index) => {
    const scene = scenes("desktop")[index];
    if (scene && scene.id !== state.scene) selectScene(scene.id);
  });
  state.navigation.on("overflow", (isOverflow) => {
    state.navigation.options = { drag: isOverflow };
  });
  state.navigation.on("drag", () => holdSlide("navigation-drag", true));
  state.navigation.on("dragged", () => holdSlide("navigation-drag", false));
  state.navigation.on(["mounted", "resized"], () => updateSceneIndicator(false));
  state.navigation.mount();
  new ResizeObserver(() => state.navigation.emit("resize", true)).observe(
    navigation,
  );
  document.fonts.ready.then(() => state.navigation.emit("resize", true));
  document
    .querySelector("#previous-scene")
    .addEventListener("click", () => move(-1));
  document
    .querySelector("#next-scene")
    .addEventListener("click", () => move(1));
  document
    .querySelector(".gallery-navigation")
    .addEventListener("keydown", navigateKeys);
  const dialog = document.querySelector("#expanded-view");
  dialog.insertBefore(makeMobileZoomControls(), dialog.querySelector(".expanded-stage"));
  dialog.querySelector("#close-expanded").addEventListener("click", closeExpanded);
  dialog.addEventListener("click", (event) => {
    if (!dialog.open) return;
    const bounds = dialog.getBoundingClientRect();
    if (
      event.clientX < bounds.left ||
      event.clientX > bounds.right ||
      event.clientY < bounds.top ||
      event.clientY > bounds.bottom
    )
      closeExpanded();
  });
  dialog.addEventListener("keydown", (event) => {
    if (mobileViewport.matches && event.target.closest(".expanded-image-region")) return;
    navigateKeys(event);
  });
  dialog.addEventListener("keydown", (event) => {
    if (event.key !== "Tab") return;
    if (mobileViewport.matches) {
      const targets = [...dialog.querySelectorAll('button:not(:disabled), [tabindex="0"]')]
        .filter((node) => node.getClientRects().length);
      const first = targets[0];
      const last = targets.at(-1);
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus({ preventScroll: true });
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus({ preventScroll: true });
      }
      return;
    }
    const close = dialog.querySelector("#close-expanded");
    const content = dialog.querySelector(".expanded-image-region");
    if (event.shiftKey && document.activeElement === close) {
      event.preventDefault();
      content.focus({ preventScroll: true });
    } else if (!event.shiftKey && document.activeElement === content) {
      event.preventDefault();
      close.focus({ preventScroll: true });
    }
  });
  dialog.addEventListener("cancel", (event) => {
    event.preventDefault();
    closeExpanded();
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && state.expandedFormat) {
      event.preventDefault();
      closeExpanded();
    }
  });
  document.addEventListener("pointerdown", () => {
    if (state.expandedFormat && !dialog.open) closeExpanded();
  });
  document.querySelector("#toggle-autoplay").addEventListener("click", () => {
    state.autoplay = !state.autoplay;
    scheduleSlide();
  });
  for (const { root } of state.devices.values()) {
    root.addEventListener("pointerenter", (event) => {
      if (event.pointerType !== "touch") holdSlide("hover", true);
    });
    root.addEventListener("pointerleave", () => holdSlide("hover", false));
    root.addEventListener("pointerdown", (event) => {
      if (event.pointerType === "touch") holdForInteraction();
    });
  }
  document.addEventListener("visibilitychange", () =>
    holdSlide("hidden", document.hidden),
  );
  window.addEventListener("hashchange", scheduleSlide);
  document.addEventListener("prerenderingchange", () => {
    sizeDevices();
    scheduleSlide();
    warmNearbyPreviews(0);
  }, { once: true });
  new ResizeObserver(sizeDevices).observe(document.querySelector("main"));
  window.addEventListener("resize", () => {
    sizeDevices();
    if (state.expandedFormat) updateExpanded();
  });
  mobileViewport.addEventListener("change", (event) => {
    if (event.matches) state.autoplay = false;
    sizeDevices();
    scheduleSlide();
    if (state.expandedFormat) updateExpanded();
  });
  matchMedia("(prefers-reduced-motion: reduce)").addEventListener(
    "change",
    (event) => {
      if (event.matches) state.autoplay = false;
      scheduleSlide();
    },
  );
  sizeDevices();
  selectScene(location.hash.slice(1) || scenes("desktop")[0].id, false);
}

function sizeDevices() {
  const gallery = document.querySelector("#project-views");
  if (!gallery || !state.screenshots) return;
  const main = document.querySelector("main");
  const mainStyles = getComputedStyle(main);
  const styles = getComputedStyle(gallery);
  const narrow = matchMedia("(max-width: 760px)").matches;
  const info = document.querySelector(".project-info");
  const mainWidth =
    main.clientWidth -
    parseFloat(mainStyles.paddingLeft) -
    parseFloat(mainStyles.paddingRight);
  if (mobileViewport.matches) {
    gallery.style.width = "";
    for (const [format, device] of state.devices) {
      const width = Math.min(mainWidth, format === "phone" ? 440 : mainWidth);
      const viewport = state.screenshots.viewports[format];
      device.previewWidth = width - 2;
      device.root.style.height = format === "desktop" ? (width - 2) * viewport.height / viewport.width + 32 + "px" : "";
      device.root.style.left = "0px";
      device.root.style.top = "0px";
    }
    refreshPreviewResolution();
    return;
  }
  const availableWidth = narrow
    ? mainWidth
    : mainWidth - info.offsetWidth - parseFloat(mainStyles.columnGap);
  const availableHeight =
    gallery.clientHeight -
    document.querySelector(".gallery-navigation").offsetHeight -
    parseFloat(styles.rowGap);
  const gap = parseFloat(styles.columnGap);
  const phone = state.devices.get("phone").root;
  const shell = phone.querySelector(".phone-shell");
  const shellStyles = getComputedStyle(shell);
  const horizontal =
    parseFloat(shellStyles.paddingLeft) +
    parseFloat(shellStyles.paddingRight) +
    2;
  const phoneChrome =
    parseFloat(shellStyles.paddingTop) +
    parseFloat(shellStyles.paddingBottom) +
    2 +
    phone.querySelector(".phone-status").offsetHeight +
    phone.querySelector(".phone-home").offsetHeight;
  const phoneRatio =
    state.screenshots.viewports.phone.width /
    state.screenshots.viewports.phone.height;
  const desktop = state.devices.get("desktop").root;
  const desktopScroll = state.devices.get("desktop").scroll;
  const desktopHorizontal =
    2 + desktopScroll.offsetWidth - desktopScroll.clientWidth;
  const viewport = state.screenshots.viewports.desktop;
  const desktopRatio = viewport.width / viewport.height;
  const desktopChrome = desktop.querySelector(".browser-bar").offsetHeight + 2;
  let phoneWidth;
  let desktopWidth;
  if (narrow) {
    phoneWidth = Math.floor(
      Math.min(
        availableWidth * 0.43,
        (availableHeight - phoneChrome) * phoneRatio + horizontal,
      ),
    );
    desktopWidth = Math.min(
      availableWidth - phoneWidth - gap,
      desktopHorizontal +
        Math.max(0, availableHeight - desktopChrome) * desktopRatio,
    );
  } else {
    const widthLimitedHeight =
      (availableWidth -
        gap -
        desktopHorizontal -
        horizontal +
        desktopChrome * desktopRatio +
        phoneChrome * phoneRatio) /
      (desktopRatio + phoneRatio);
    const deviceHeight = Math.min(availableHeight, widthLimitedHeight);
    desktopWidth = Math.floor(
      desktopHorizontal + (deviceHeight - desktopChrome) * desktopRatio,
    );
    phoneWidth = Math.floor(
      horizontal + (deviceHeight - phoneChrome) * phoneRatio,
    );
  }
  const desktopHeight =
    desktopChrome + (desktopWidth - desktopHorizontal) / desktopRatio;
  const phoneHeight = phoneChrome + (phoneWidth - horizontal) / phoneRatio;
  gallery.style.width = desktopWidth + phoneWidth + gap + "px";
  gallery.style.setProperty("--phone-width", phoneWidth + "px");
  gallery.style.setProperty(
    "--device-height",
    Math.max(desktopHeight, phoneHeight) + "px",
  );
  desktop.style.height = desktopHeight + "px";
  for (const { root, scroll } of state.devices.values()) {
    root.style.left = "0px";
    root.style.top = "0px";
    const bounds = scroll.getBoundingClientRect();
    root.style.left =
      Math.round(bounds.left * devicePixelRatio) / devicePixelRatio -
      bounds.left + "px";
    root.style.top =
      Math.round(bounds.top * devicePixelRatio) / devicePixelRatio -
      bounds.top + "px";
  }
  refreshPreviewResolution();
}

function refreshPreviewResolution() {
  clearTimeout(state.resizeTimer);
  if (state.initialized)
    state.resizeTimer = setTimeout(() => {
      if (
        !state.requestedScene &&
        [...state.devices].some(([format, device]) => {
          const scene = scenes(format).find((item) => item.id === state.scene);
          return (
            device.image.dataset.source !== previewSource(scene, format).src
          );
        })
      )
        selectScene(state.scene, false, { animate: false });
    }, 80);
}

function coverSource(project, colorScheme) {
  return asset(
    `assets/projects/${project.id}/${colorScheme}/${project.cover.format}/${project.cover.scene}.png`,
  );
}

function canWarmProjects() {
  const connection = navigator.connection;
  return document.visibilityState !== "hidden" && !connection?.saveData &&
    !/^(slow-2g|2g|3g)$/.test(connection?.effectiveType || "");
}

function cancelProjectPrerender() {
  clearTimeout(state.prerenderTimer);
  state.prerenderRules?.remove();
  state.prerenderRules = null;
}

function prepareProjectNavigation(project) {
  state.prerenderIntent = project;
  warmProject(project);
  if (!state.homepageReady || !canWarmProjects() ||
      !HTMLScriptElement.supports?.("speculationrules")) return;
  const url = asset(`projects/${project.id}/`);
  if (state.prerenderRules?.dataset.url === url) return;
  cancelProjectPrerender();
  state.prerenderTimer = setTimeout(() => {
    if (!canWarmProjects()) return;
    const rules = element("script");
    rules.type = "speculationrules";
    rules.dataset.url = url;
    rules.textContent = JSON.stringify({
      prerender: [{ source: "list", urls: [url], eagerness: "immediate" }],
    });
    state.prerenderRules = rules;
    document.head.append(rules);
  }, 60);
}

function warmImage(source) {
  if (state.warmedSources.has(asset(source.src))) return Promise.resolve();
  if (state.warmImages.has(source.src)) return state.warmImages.get(source.src);
  const pending = fetch(asset(source.src), { priority: "low" })
    .then(async (response) => {
      if (!response.ok) throw new Error("Image prefetch failed");
      await response.arrayBuffer();
      rememberWarmSource(source.src);
    })
    .catch((error) => {
      state.warmImages.delete(source.src);
      throw error;
    });
  state.warmImages.set(source.src, pending);
  return pending;
}

function warmProject(project, intent = true) {
  if (!canWarmProjects()) return Promise.resolve();
  if (!state.homepageReady) {
    if (intent) state.projectIntents.add(project.id);
    return Promise.resolve();
  }
  const colorScheme = theme();
  const key = project.id + ":" + colorScheme;
  if (state.projectWarmups.has(key)) return state.projectWarmups.get(key);
  const pending = loadJson("data/screenshots/" + project.id + ".json")
    .then(async (screenshots) => {
      if (colorScheme !== theme() || !canWarmProjects()) {
        state.projectWarmups.delete(key);
        return;
      }
      const narrow = mobileViewport.matches;
      await Promise.all(["desktop", "phone"].map((format) => {
        const scene = screenshots.scenes[colorScheme][format][0];
        // Prefetch display previews, reserving larger originals for the viewer.
        const width = narrow ? Math.min(innerWidth - 32, format === "phone" ? 440 : innerWidth - 32) :
          format === "phone" ? screenshots.viewports.phone.width : innerWidth;
        const physicalWidth = Math.min(width * devicePixelRatio, logicalSize(scene).width * 2);
        return warmImage(choosePreviewSource(scene, physicalWidth));
      }));
    })
    .catch(() => state.projectWarmups.delete(key));
  state.projectWarmups.set(key, pending);
  return pending;
}

async function warmHomepageProjects() {
  const revision = ++state.homepageWarmupRevision;
  state.homepageReady = false;
  await Promise.allSettled(state.cards.map((card) => card.ready));
  if (document.readyState !== "complete")
    await new Promise((resolve) => window.addEventListener("load", resolve, { once: true }));
  await new Promise((resolve) => {
    if ("requestIdleCallback" in window) requestIdleCallback(resolve, { timeout: 1500 });
    else setTimeout(resolve, 200);
  });
  if (revision !== state.homepageWarmupRevision || !canWarmProjects()) return;
  state.homepageReady = true;
  if (state.prerenderIntent) prepareProjectNavigation(state.prerenderIntent);
  const ordered = [...state.cards].sort((a, b) =>
    Number(state.projectIntents.has(b.project.id)) - Number(state.projectIntents.has(a.project.id)));
  for (const { project } of ordered) {
    if (revision !== state.homepageWarmupRevision || !canWarmProjects()) return;
    await warmProject(project, false);
  }
}

function sizeCoverScroll(card) {
  if (!card.image.naturalWidth) return;
  const content = card.cover.querySelector(".project-cover-content");
  const bounds = card.cover.getBoundingClientRect();
  const visibleHeight = Math.min(content.clientHeight, bounds.top + card.cover.clientHeight - content.getBoundingClientRect().top);
  const distance = Math.max(0, Math.floor(card.image.getBoundingClientRect().height - visibleHeight));
  const duration = Math.max(1, distance / coverScrollPixelsPerSecond * 1000);
  card.cover.style.setProperty("--cover-scroll-end", -distance + "px");
  card.cover.style.setProperty("--cover-scroll-duration", duration + "ms");
  card.cover.style.setProperty("--cover-scroll-delay", -duration * (0.2 + card.index * 0.1) + "ms");
  card.cover.style.setProperty("--cover-scroll-direction", card.index % 2 ? "alternate-reverse" : "alternate");
  card.cover.dataset.scroll = String(distance > 1);
}

function updateCoverPlayback(card) {
  card.cover.style.setProperty("--cover-play-state", !document.hidden && card.inView ? "running" : "paused");
}

async function loadCover(card) {
  const revision = ++card.revision;
  const colorScheme = theme();
  card.cover.dataset.status = "loading";
  card.cover.dataset.scroll = "false";
  card.cover.setAttribute("aria-busy", "true");
  card.cover.style.setProperty("--project-cover-background", card.project.cover.background?.[colorScheme] ?? "");
  card.image.src = coverSource(card.project, colorScheme);
  try {
    await card.image.decode();
  } catch {
    if (revision !== card.revision) return;
    card.cover.dataset.status = "error";
    card.cover.setAttribute("aria-busy", "false");
    return;
  }
  if (revision !== card.revision) return;
  rememberWarmSource(`assets/projects/${card.project.id}/${colorScheme}/${card.project.cover.format}/${card.project.cover.scene}.png`);
  sizeCoverScroll(card);
  card.cover.dataset.status = "ready";
  card.cover.setAttribute("aria-busy", "false");
}

function showIndex(projects) {
  const grid = document.querySelector("#project-grid");
  const existing = new Map([...grid.querySelectorAll(".project-card")]
    .map((card) => [card.dataset.projectId, card]));
  const cards = projects.map((project, index) => {
    let card = existing.get(project.id);
    if (!card) {
      const template = document.createElement("template");
      template.innerHTML = renderProjectCard(project, projects);
      card = template.content.firstElementChild;
    }
    const link = card.querySelector(".project-card-link");
    link.addEventListener("pointerenter", () => prepareProjectNavigation(project));
    link.addEventListener("focusin", () => prepareProjectNavigation(project));
    link.addEventListener("pointerdown", () => prepareProjectNavigation(project), { passive: true });
    const cover = card.querySelector(".project-cover");
    const hoverPreview = (event) => {
      if (event.pointerType !== "touch") cover.dataset.hovered = "true";
    };
    card.addEventListener("pointerenter", hoverPreview);
    card.addEventListener("pointermove", hoverPreview);
    card.addEventListener("pointerleave", () => delete cover.dataset.hovered);
    const image = cover.querySelector("img");
    const heading = card.querySelector("h2");
    const description = card.querySelector(".project-card-content > p");
    const tags = card.querySelector(".project-tags");
    if (heading.textContent !== project.title) heading.textContent = project.title;
    if (description.textContent !== project.description) description.textContent = project.description;
    if (JSON.stringify([...tags.children].map((tag) => tag.textContent)) !== JSON.stringify(projectCardTags(project, projects)))
      tags.replaceChildren(...projectTagItems(project, projects));
    const cardState = { project, image, cover, index, inView: false, revision: 0 };
    state.cards.push(cardState);
    cardState.ready = loadCover(cardState);
    return card;
  });
  if (grid.children.length !== cards.length || cards.some((card, index) => grid.children[index] !== card))
    grid.replaceChildren(...cards);
  const coverResize = new ResizeObserver(() => state.cards.forEach(sizeCoverScroll));
  const coverVisibility = new IntersectionObserver((entries) => {
    for (const entry of entries) {
      const card = state.cards.find((item) => item.cover === entry.target);
      card.inView = entry.isIntersecting;
      updateCoverPlayback(card);
    }
  });
  for (const card of state.cards) {
    coverResize.observe(card.cover);
    coverVisibility.observe(card.cover);
  }
  document.querySelector("#project-grid").setAttribute("aria-busy", "false");
  warmHomepageProjects();
  document.addEventListener("visibilitychange", () => {
    state.cards.forEach(updateCoverPlayback);
    if (document.visibilityState === "visible") warmHomepageProjects();
  });
  window.addEventListener("pageshow", () => {
    // A restored page may not receive another intersection notification.
    for (const card of state.cards) {
      // Browsers can restore :hover and click focus from the outgoing page,
      // even when the pointer has since moved elsewhere. Wait for fresh input.
      delete card.cover.dataset.hovered;
      const bounds = card.cover.getBoundingClientRect();
      card.inView = bounds.bottom > 0 && bounds.top < innerHeight &&
        bounds.right > 0 && bounds.left < innerWidth;
      updateCoverPlayback(card);
    }
  });
  // The cards can push the contact heading out of view after fragment navigation.
  if (location.hash === "#contact") {
    document.querySelector("#contact").scrollIntoView({ behavior: "instant" });
  }
}

const toggle = document.querySelector("#theme-toggle");
function updateThemeLabel() {
  const label =
    "Switch to " + (theme() === "dark" ? "light" : "dark") + " theme";
  toggle.setAttribute("aria-label", label);
  toggle.title = label;
}
toggle.addEventListener("click", () => {
  cancelProjectPrerender();
  document.documentElement.dataset.theme =
    theme() === "dark" ? "light" : "dark";
  try {
    localStorage.setItem("portfolio-theme", theme());
  } catch {}
  updateThemeLabel();
  if (state.screenshots)
    selectScene(state.requestedScene || state.scene, false);
  for (const card of state.cards) card.ready = loadCover(card);
  if (state.cards.length) warmHomepageProjects();
});
updateThemeLabel();

async function start() {
  try {
    const projectId = document.body.dataset.project;
    const [projects, screenshotData] = await Promise.all([
      loadJson("data/projects.json"),
      projectId ? loadJson("data/screenshots/" + projectId + ".json") : null,
    ]);
    if (document.body.dataset.page === "index") {
      showIndex(projects);
      return;
    }
    const project = projects.find(
      (item) => item.id === document.body.dataset.project,
    );
    if (!project) throw new Error("This project could not be found.");
    showProject(project, screenshotData, projects);
  } catch (error) {
    const container =
      document.querySelector("#project-views") ||
      document.querySelector("#project-grid");
    // The static index stays useful even when metadata cannot be fetched.
    if (container.querySelector(".project-card")) {
      container.querySelectorAll(".project-cover").forEach((cover) => {
        cover.dataset.status = "error";
        cover.setAttribute("aria-busy", "false");
      });
      return;
    }
    const message = element("p", "loading-message", error.message);
    message.setAttribute("role", "alert");
    container.replaceChildren(message);
  }
}
start();
