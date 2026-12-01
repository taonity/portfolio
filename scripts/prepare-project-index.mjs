import { readFile, writeFile } from "node:fs/promises";
import { renderProjectCard } from "../project-cards.js";

const root = new URL("../", import.meta.url);
const projects = JSON.parse(await readFile(new URL("data/projects.json", root), "utf8"));
const file = new URL("index.html", root);
const html = await readFile(file, "utf8");
const region = /      <!-- project-cards:start -->[\s\S]*?<!-- project-cards:end -->/;
if (!region.test(html)) throw new Error("Missing generated project-card region in index.html");
const cards = projects.map((project) => renderProjectCard(project, projects)
  .split("\n").map((line) => "        " + line).join("\n")).join("\n");
const generated = `      <!-- project-cards:start -->
      <div class="project-grid" id="project-grid" aria-busy="false">
${cards}
      </div>
      <!-- project-cards:end -->`;
await writeFile(file, html.replace(region, () => generated));
