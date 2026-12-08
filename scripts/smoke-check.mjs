// Post-deploy smoke check: health, login, then two read-only change-log calls.
// Reads SMOKE_BASE_URL, SMOKE_EMAIL and SMOKE_PASSWORD from the environment.
// SMOKE_EXPECTED_SHA (optional) is the deployed commit: /health must report it, so the check
// can't pass against the previous release while it is still serving traffic.
// Prints only step names and status codes, never tokens or response bodies.

const REQUEST_TIMEOUT_MS = 15_000;
const HEALTH_ATTEMPTS = 6;
const HEALTH_RETRY_DELAY_MS = 10_000;

const requireEnv = (name) => {
  const value = process.env[name];

  if (!value) {
    console.error(`FAIL: ${name} is not set (add it as a GitHub repository secret)`);
    process.exit(1);
  }

  return value;
};

const baseUrl = requireEnv("SMOKE_BASE_URL").replace(/\/+$/, "");
const email = requireEnv("SMOKE_EMAIL");
const password = requireEnv("SMOKE_PASSWORD");
const expectedSha = process.env.SMOKE_EXPECTED_SHA;

const fail = (message) => {
  console.error(`FAIL: ${message}`);
  process.exit(1);
};

// The password is sent in the login call, so never over plain HTTP (except to this machine).
const { protocol, hostname } = new URL(baseUrl);

if (protocol !== "https:" && hostname !== "localhost") {
  fail("SMOKE_BASE_URL must use https://");
}

const request = (path, { method = "GET", headers = {}, body } = {}) =>
  fetch(`${baseUrl}${path}`, {
    method,
    headers: { ...(body && { "Content-Type": "application/json" }), ...headers },
    body: body && JSON.stringify(body),
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });

const readJson = async (response) => {
  try {
    return await response.json();
  } catch {
    return null;
  }
};

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// Retries until the new release answers: the old one may still be serving at first.
const checkHealth = async () => {
  for (let attempt = 1; attempt <= HEALTH_ATTEMPTS; attempt++) {
    try {
      const response = await request("/health");
      const json = await readJson(response);

      const isHealthy = response.status === 200 && json?.data?.status === "ok";
      const isExpectedRelease = !expectedSha || json?.data?.commit === expectedSha;

      if (isHealthy && isExpectedRelease) {
        console.log(`PASS: GET /health -> 200${expectedSha ? " (expected commit)" : ""}`);
        return;
      }

      console.log(
        `attempt ${attempt}: GET /health -> ${response.status}${isHealthy ? " (a different commit)" : ""}`,
      );
    } catch (error) {
      console.log(`attempt ${attempt}: GET /health -> ${error.name}`);
    }

    if (attempt < HEALTH_ATTEMPTS) await sleep(HEALTH_RETRY_DELAY_MS);
  }

  fail("GET /health never returned 200 with status ok and the expected commit");
};

const login = async () => {
  const response = await request("/api/v1/auth/login", {
    method: "POST",
    body: { email, password },
  });
  const json = await readJson(response);

  if (response.status !== 200 || typeof json?.data?.accessToken !== "string") {
    fail(`POST /api/v1/auth/login -> ${response.status} (expected 200 with an access token)`);
  }

  console.log("PASS: POST /api/v1/auth/login -> 200");

  return json.data.accessToken;
};

const checkChangeLog = async (accessToken) => {
  const headers = { Authorization: `Bearer ${accessToken}` };

  const list = await request("/api/v1/change-log?limit=1", { headers });
  const listJson = await readJson(list);

  if (
    list.status !== 200 ||
    !Array.isArray(listJson?.data) ||
    typeof listJson?.meta?.total !== "number"
  ) {
    fail(`GET /api/v1/change-log -> ${list.status} (expected 200 with data[] and meta.total)`);
  }

  console.log("PASS: GET /api/v1/change-log -> 200");

  const filters = await request("/api/v1/change-log/filters", { headers });
  const filtersJson = await readJson(filters);
  const hasFilterLists =
    Array.isArray(filtersJson?.data?.actions) &&
    Array.isArray(filtersJson?.data?.entityTypes) &&
    Array.isArray(filtersJson?.data?.users);

  if (filters.status !== 200 || !hasFilterLists) {
    fail(`GET /api/v1/change-log/filters -> ${filters.status} (expected 200 with the three lists)`);
  }

  console.log("PASS: GET /api/v1/change-log/filters -> 200");
};

await checkHealth();
await checkChangeLog(await login());
console.log("Smoke check passed");
