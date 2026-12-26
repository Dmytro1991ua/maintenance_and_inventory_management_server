import request from "supertest";

import app from "../../../src/app";
import { prisma } from "../../../src/config";

jest.mock("../../../src/shared/email.service", () => ({
  emailService: { sendInvite: jest.fn().mockResolvedValue(undefined) },
}));

jest.mock("../../../src/shared/storage.service", () => ({
  storageService: {
    uploadAvatar: jest.fn().mockResolvedValue("https://storage.example.com/avatars/a.jpg"),
    deleteAvatar: jest.fn().mockResolvedValue(undefined),
    uploadTaskPhoto: jest.fn().mockResolvedValue("https://storage.example.com/tasks/t/b.jpg"),
    deleteTaskPhoto: jest.fn().mockResolvedValue(undefined),
  },
}));

import { assetsRepository } from "../../../src/modules/assets/assets.repository";
import { emailService } from "../../../src/shared/email.service";
import {
  asUser,
  createAdminUser,
  createManagerUser,
  createTechnicianUser,
  createTestAsset,
  createTestTask,
} from "../helpers";
import { TEST_JPEG, TEST_PNG, TEST_WEBP } from "../helpers/image.helpers";

const sendInviteMock = emailService.sendInvite as jest.MockedFunction<
  typeof emailService.sendInvite
>;

afterEach(() => {
  jest.restoreAllMocks();
});

describe("POST /api/v1/users/invite when the email cannot be sent", () => {
  it("should return 503 and keep no invite, so it can be sent again", async () => {
    const admin = await createAdminUser();
    sendInviteMock.mockRejectedValueOnce(new Error("Resend is down"));

    const failed = await request(app)
      .post("/api/v1/users/invite")
      .set(asUser(admin))
      .send({ email: "retry@example.com", role: "TECHNICIAN" });

    expect(failed.status).toBe(503);
    expect(failed.body.error.code).toBe("SERVICE_UNAVAILABLE");
    expect(await prisma.userInvite.count()).toBe(0);

    const retried = await request(app)
      .post("/api/v1/users/invite")
      .set(asUser(admin))
      .send({ email: "retry@example.com", role: "TECHNICIAN" });

    expect(retried.status).toBe(201);
  });
});

describe("a malformed percent-encoding in the URL", () => {
  it("should return 400, not 500", async () => {
    const admin = await createAdminUser();

    const response = await request(app).get("/api/v1/assets/%E0%A4%A").set(asUser(admin));

    expect(response.status).toBe(400);
    expect(response.body.error.message).toBe("Malformed request");
  });
});

describe("a record deleted while a request is working on it", () => {
  it("should return 404, not 500", async () => {
    const manager = await createManagerUser();
    const asset = await createTestAsset();
    // The service reads the asset, then it is deleted before the write runs.
    const stale = await assetsRepository.findById(asset.id);
    await prisma.asset.delete({ where: { id: asset.id } });
    jest.spyOn(assetsRepository, "findById").mockResolvedValueOnce(stale);

    const response = await request(app)
      .patch(`/api/v1/assets/${asset.id}`)
      .set(asUser(manager))
      .send({ location: "Roof" });

    expect(response.status).toBe(404);
    expect(response.body.error.code).toBe("NOT_FOUND");
  });
});

describe("uploads must really be images", () => {
  const NOT_AN_IMAGE = Buffer.from("<html><script>alert(1)</script></html>");

  it("should refuse a non-image avatar sent as image/png", async () => {
    const tech = await createTechnicianUser();

    const response = await request(app)
      .patch("/api/v1/users/me/avatar")
      .set(asUser(tech))
      .attach("avatar", NOT_AN_IMAGE, { filename: "a.png", contentType: "image/png" });

    expect(response.status).toBe(400);
    expect(response.body.error.message).toBe("The file is not a valid JPEG, PNG, or WebP image");
  });

  it("should refuse a JPEG sent as image/png", async () => {
    const tech = await createTechnicianUser();

    const response = await request(app)
      .patch("/api/v1/users/me/avatar")
      .set(asUser(tech))
      .attach("avatar", TEST_JPEG, { filename: "a.png", contentType: "image/png" });

    expect(response.status).toBe(400);
  });

  it.each([
    ["JPEG", TEST_JPEG, "image/jpeg"],
    ["PNG", TEST_PNG, "image/png"],
    ["WebP", TEST_WEBP, "image/webp"],
  ])("should accept a real %s avatar", async (_name, file, contentType) => {
    const tech = await createTechnicianUser();

    const response = await request(app)
      .patch("/api/v1/users/me/avatar")
      .set(asUser(tech))
      .attach("avatar", file, { filename: "a", contentType });

    expect(response.status).toBe(200);
  });

  it("should refuse a non-image task photo", async () => {
    const tech = await createTechnicianUser();
    const task = await createTestTask({ assignedTo: tech.id });

    const response = await request(app)
      .post(`/api/v1/tasks/${task.id}/before-photo`)
      .set(asUser(tech))
      .attach("photo", NOT_AN_IMAGE, { filename: "b.jpg", contentType: "image/jpeg" });

    expect(response.status).toBe(400);
  });
});

describe("GET /docs.json", () => {
  it("should document 400 for operations with input and 401 for secured ones", async () => {
    const response = await request(app).get("/docs.json");
    const assetById = response.body.paths["/assets/{id}"];
    const login = response.body.paths["/auth/login"].post;

    expect(assetById.get.responses).toHaveProperty("400");
    expect(assetById.get.responses).toHaveProperty("401");
    expect(assetById.delete.responses).toHaveProperty("409");
    expect(login.responses).toHaveProperty("400");
    expect(login.responses).toHaveProperty("403");
  });
});
