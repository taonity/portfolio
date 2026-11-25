import { setTimeout as sleep } from "node:timers/promises";

// Match deploy-pages' @actions/artifact lookup. The public REST listing can
// already contain an upload while this artifact-service listing is still empty.
export function createArtifactLister(env = process.env, request = fetch) {
  const token = env.ACTIONS_RUNTIME_TOKEN;
  if (!token || !env.ACTIONS_RESULTS_URL)
    throw new Error("The GitHub Actions artifact runtime is required");
  let scope;
  try {
    const claims = JSON.parse(Buffer.from(token.split(".")[1], "base64url"));
    scope = claims.scp.split(" ").find((value) => value.startsWith("Actions.Results:"))?.split(":");
  } catch {}
  if (scope?.length !== 3 || !scope[1] || !scope[2])
    throw new Error("The Actions runtime token is missing its artifact-service scope");
  const url = new URL("/twirp/github.actions.results.api.v1.ArtifactService/ListArtifacts", env.ACTIONS_RESULTS_URL);
  return async () => {
    const response = await request(url, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ workflow_run_backend_id: scope[1], workflow_job_run_backend_id: scope[2] }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok)
      throw Object.assign(new Error(`Artifact service returned HTTP ${response.status}`), { status: response.status });
    const data = await response.json();
    return data.artifacts || [];
  };
}

export async function waitForPagesArtifact({
  name, id, listArtifacts, attempts = 13, interval = 5000, delay = sleep, log = console.log,
}) {
  if (!name || !/^\d+$/.test(String(id || "")))
    throw new Error("The uploaded Pages artifact name and ID are required");
  listArtifacts ??= createArtifactLister();
  for (let attempt = 1; attempt <= attempts; attempt++) {
    try {
      const matching = (await listArtifacts()).filter((artifact) => artifact.name === name);
      if (matching.length > 1) throw new Error(`Multiple artifacts named "${name}" were found`);
      const artifact = matching[0];
      if (artifact && String(artifact.databaseId ?? artifact.database_id) === String(id)) {
        log(`Pages artifact "${name}" (${id}) is visible to the deployment service`);
        return artifact;
      }
    } catch (error) {
      if (!(error.status === 429 || error.status >= 500 || error instanceof TypeError || error.name === "TimeoutError")) throw error;
      if (attempt === attempts) throw error;
      log(`Artifact service temporarily unavailable; retrying (${attempt}/${attempts})`);
    }
    if (attempt < attempts) {
      log(`Waiting for Pages artifact "${name}" (${attempt}/${attempts})`);
      await delay(interval);
    }
  }
  throw new Error(`Uploaded Pages artifact "${name}" (${id}) was not visible after ${attempts} checks`);
}
