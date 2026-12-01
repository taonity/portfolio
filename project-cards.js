function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (character) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[character]);
}

export function projectCardTags(project, projects) {
  const base = projects.find((item) => item.id === project.basedOn);
  return base ? [`Built on ${base.title}`, ...project.tags] : project.tags;
}

export function renderProjectCard(project, projects) {
  const id = encodeURIComponent(project.id);
  const coverStyles = [];
  if (project.cover.technologies?.length)
    coverStyles.push(`--project-tech-pattern:url('assets/tech-patterns/${id}.svg')`);
  for (const scheme of ["light", "dark"]) {
    if (project.cover.background?.[scheme])
      coverStyles.push(`--project-cover-${scheme}:${project.cover.background[scheme]}`);
  }
  return `<article class="project-card" data-project-id="${escapeHtml(project.id)}">
  <a class="project-card-link" href="./projects/${id}/">
    <div class="project-cover" data-status="loading" aria-busy="true" style="${escapeHtml(coverStyles.join(";"))}">
      <div class="project-cover-screen">
        <div class="project-cover-content">
          <img alt="${escapeHtml(project.title + ", " + project.cover.format + " screenshot")}" loading="eager" decoding="async" />
        </div>
      </div>
    </div>
    <div class="project-card-content">
      <h2>${escapeHtml(project.title)}</h2>
      <ul class="project-tags" aria-label="Project tags">${projectCardTags(project, projects).map((tag) => `<li>${escapeHtml(tag)}</li>`).join("")}</ul>
      <p>${escapeHtml(project.description)}</p>
      <div class="project-card-bottom"><span class="project-open">View project ↗</span></div>
    </div>
  </a>
</article>`;
}
