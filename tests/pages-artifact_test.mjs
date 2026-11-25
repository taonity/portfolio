import test from "node:test";
import assert from "node:assert/strict";
import { createArtifactLister, waitForPagesArtifact } from "../scripts/wait-for-pages-artifact.mjs";

const artifact = { name: "github-pages-100-2", databaseId: "123", size: "1024" };
function options(extra = {}) {
  return { name: artifact.name, id: "123", log() {}, delay: async () => {}, ...extra };
}

test("waits through empty listings and previous attempts for the exact uploaded artifact", async () => {
  const responses = [[], [{ ...artifact, name: "github-pages-100-1" }], [artifact]];
  const delays = [];
  const result = await waitForPagesArtifact(options({
    listArtifacts: async () => responses.shift(), delay: async (ms) => delays.push(ms),
  }));
  assert.equal(result, artifact);
  assert.deepEqual(delays, [5000, 5000]);
});

test("a visible artifact returns without waiting", async () => {
  await waitForPagesArtifact(options({ listArtifacts: async () => [artifact], delay: () => assert.fail("unexpected delay") }));
});

test("accepts the artifact service's protobuf JSON field names", async () => {
  const response = { name: artifact.name, database_id: "123" };
  assert.equal(await waitForPagesArtifact(options({ listArtifacts: async () => [response] })), response);
});

test("times out on a missing or mismatched artifact instead of deploying another upload", async () => {
  let calls = 0;
  await assert.rejects(waitForPagesArtifact(options({
    attempts: 3, listArtifacts: async () => { calls++; return [{ ...artifact, databaseId: "999" }]; },
  })), /not visible after 3 checks/);
  assert.equal(calls, 3);
});

test("rejects duplicate artifacts without retrying a deployment", async () => {
  await assert.rejects(waitForPagesArtifact(options({ listArtifacts: async () => [artifact, artifact] })), /Multiple artifacts/);
});

test("retries transient artifact-service failures", async () => {
  let calls = 0;
  await waitForPagesArtifact(options({ listArtifacts: async () => {
    if (++calls === 1) throw Object.assign(new Error("Unavailable"), { status: 503 });
    return [artifact];
  } }));
  assert.equal(calls, 2);
});

test("authentication errors fail immediately", async () => {
  const error = Object.assign(new Error("Forbidden"), { status: 403 });
  await assert.rejects(waitForPagesArtifact(options({ listArtifacts: async () => { throw error; },
    delay: () => assert.fail("unexpected retry"),
  })), error);
});

test("uses the same runtime token, backend scope, and artifact endpoint as deploy-pages", async () => {
  const token = `e30.${Buffer.from(JSON.stringify({ scp: "Other.Scope Actions.Results:run-id:job-id" })).toString("base64url")}.signature`;
  const list = createArtifactLister({ ACTIONS_RUNTIME_TOKEN: token, ACTIONS_RESULTS_URL: "https://results.example/" }, async (url, request) => {
    assert.equal(url.href, "https://results.example/twirp/github.actions.results.api.v1.ArtifactService/ListArtifacts");
    assert.equal(request.headers.Authorization, `Bearer ${token}`);
    assert.deepEqual(JSON.parse(request.body), { workflow_run_backend_id: "run-id", workflow_job_run_backend_id: "job-id" });
    return { ok: true, json: async () => ({ artifacts: [artifact] }) };
  });
  assert.deepEqual(await list(), [artifact]);
});

test("missing runtime credentials produce a clear error", () => {
  assert.throws(() => createArtifactLister({}), /artifact runtime is required/);
  assert.throws(() => createArtifactLister({ ACTIONS_RUNTIME_TOKEN: "invalid", ACTIONS_RESULTS_URL: "https://results.example/" }), /missing its artifact-service scope/);
});
