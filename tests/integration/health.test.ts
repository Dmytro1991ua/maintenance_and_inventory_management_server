import request from "supertest";

const DEPLOYED_COMMIT = "9637614f1f3a4c8e9c2f6d7b1a5e0c3d8b2a4f60";

describe("GET /health", () => {
  afterEach(() => {
    delete process.env.RAILWAY_GIT_COMMIT_SHA;
  });

  // The env is parsed when the module loads, so load a fresh app after setting it.
  const loadApp = async () => {
    jest.resetModules();

    return (await import("../../src/app")).default;
  };

  it("should report the deployed commit so a deploy check can tell which release answered", async () => {
    process.env.RAILWAY_GIT_COMMIT_SHA = DEPLOYED_COMMIT;

    const response = await request(await loadApp()).get("/health");

    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      success: true,
      data: { status: "ok", commit: DEPLOYED_COMMIT },
    });
  });

  it("should report no commit when the host does not provide one", async () => {
    const response = await request(await loadApp()).get("/health");

    expect(response.body.data).toEqual({ status: "ok", commit: null });
  });
});
