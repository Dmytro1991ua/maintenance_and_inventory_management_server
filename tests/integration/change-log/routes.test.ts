import { randomUUID } from "node:crypto";

import request from "supertest";

import app from "../../../src/app";
import { prisma } from "../../../src/config";
import type { Prisma } from "../../../src/generated/prisma/client";
import {
  asUser,
  createAdminUser,
  createManagerUser,
  createTechnicianUser,
  createTestAsset,
  DEFAULT_TEST_PASSWORD,
} from "../helpers";

type TestUser = Awaited<ReturnType<typeof createAdminUser>>;

const getLog = (user: TestUser, query = "") =>
  request(app).get(`/api/v1/change-log${query}`).set(asUser(user));

const getFilters = (user: TestUser) =>
  request(app).get("/api/v1/change-log/filters").set(asUser(user));

const seed = (data: Partial<Prisma.ChangeLogUncheckedCreateInput> = {}) =>
  prisma.changeLog.create({
    data: { action: "UPDATE", entityType: "ASSET", entityId: randomUUID(), changes: [], ...data },
  });

const idsOf = (body: { data: { id: string }[] }) => body.data.map((entry) => entry.id);

describe("GET /api/v1/change-log — access", () => {
  it("should refuse a request with no token", async () => {
    expect((await request(app).get("/api/v1/change-log")).status).toBe(401);
    expect((await request(app).get("/api/v1/change-log/filters")).status).toBe(401);
  });

  it("should refuse a technician both the log and its filter options", async () => {
    const tech = await createTechnicianUser();

    expect((await getLog(tech)).status).toBe(403);
    expect((await getFilters(tech)).status).toBe(403);
  });

  it("should let an admin and a manager read the log", async () => {
    expect((await getLog(await createAdminUser())).status).toBe(200);
    expect((await getLog(await createManagerUser())).status).toBe(200);
  });
});

describe("GET /api/v1/change-log — entries", () => {
  it("should return an empty page when nothing has changed", async () => {
    const response = await getLog(await createAdminUser());

    expect(response.body).toEqual({
      success: true,
      data: [],
      meta: { total: 0, page: 1, limit: 20, pages: 0 },
    });
  });

  it("should show who changed what after a real change", async () => {
    const manager = await createManagerUser();
    const asset = await createTestAsset({ name: "Forklift 3", location: "Dock A" });

    await request(app)
      .patch(`/api/v1/assets/${asset.id}`)
      .set(asUser(manager))
      .send({ location: "Dock B" });

    const { body } = await getLog(manager);

    expect(body.data).toEqual([
      {
        id: expect.any(String),
        action: "UPDATE",
        entityType: "ASSET",
        entityId: asset.id,
        entityLabel: "Forklift 3",
        userId: manager.id,
        userName: manager.userName,
        changes: [{ field: "location", oldValue: "Dock A", newValue: "Dock B" }],
        createdAt: expect.any(String),
      },
    ]);
  });

  it("should never return a password or its hash", async () => {
    const admin = await createAdminUser();
    const tech = await createTechnicianUser();

    await request(app)
      .patch("/api/v1/users/me/password")
      .set(asUser(tech))
      .send({ currentPassword: DEFAULT_TEST_PASSWORD, newPassword: "BrandNewPass123" });

    const { body } = await getLog(admin);
    const text = JSON.stringify(body);

    expect(body.data).toHaveLength(1);
    expect(text).toContain("[hidden]");
    expect(text).not.toContain("$2b$");
    expect(text).not.toContain("BrandNewPass123");
  });

  it("should list the newest entry first", async () => {
    const older = await seed({ createdAt: new Date("2026-03-01T10:00:00Z") });
    const newer = await seed({ createdAt: new Date("2026-03-05T10:00:00Z") });

    expect(idsOf((await getLog(await createAdminUser())).body)).toEqual([newer.id, older.id]);
  });

  it("should page through entries saved in the same instant without repeating or skipping", async () => {
    const admin = await createAdminUser();
    const createdAt = new Date("2026-03-01T10:00:00Z");
    const seeded = await Promise.all(Array.from({ length: 7 }, () => seed({ createdAt })));

    const pages = await Promise.all(
      [1, 2, 3, 4].map(async (page) => (await getLog(admin, `?limit=2&page=${page}`)).body),
    );

    expect(pages[0].meta).toEqual({ total: 7, page: 1, limit: 2, pages: 4 });
    expect(pages.flatMap(idsOf)).toEqual(
      seeded
        .map((e) => e.id)
        .sort()
        .reverse(),
    );
  });
});

describe("GET /api/v1/change-log — filters", () => {
  it("should filter by action, entity type and entity", async () => {
    const admin = await createAdminUser();
    const assetId = randomUUID();
    const created = await seed({ action: "CREATE", entityType: "ASSET", entityId: assetId });
    const updated = await seed({ action: "UPDATE", entityType: "ASSET", entityId: assetId });
    const task = await seed({ action: "UPDATE", entityType: "TASK" });

    const ids = async (query: string) => idsOf((await getLog(admin, query)).body).sort();

    expect(await ids("?action=CREATE")).toEqual([created.id]);
    expect(await ids("?entityType=TASK")).toEqual([task.id]);
    expect(await ids(`?entityId=${assetId}`)).toEqual([created.id, updated.id].sort());
    expect(await ids(`?entityId=${assetId}&action=UPDATE`)).toEqual([updated.id]);
  });

  it("should filter by the user who made the change", async () => {
    const admin = await createAdminUser();
    const manager = await createManagerUser();
    const mine = await seed({ userId: manager.id });

    await seed({ userId: admin.id });
    await seed();

    expect(idsOf((await getLog(admin, `?userId=${manager.id}`)).body)).toEqual([mine.id]);
  });

  it("should filter by date range, including the whole of a plain `to` date", async () => {
    const admin = await createAdminUser();

    await seed({ createdAt: new Date("2026-03-01T23:59:59Z") });
    const start = await seed({ createdAt: new Date("2026-03-02T00:00:00Z") });
    const end = await seed({ createdAt: new Date("2026-03-02T23:30:00Z") });
    await seed({ createdAt: new Date("2026-03-03T00:00:00Z") });

    const { body } = await getLog(admin, "?from=2026-03-02&to=2026-03-02");

    expect(idsOf(body)).toEqual([end.id, start.id]);
    expect(body.meta.total).toBe(2);
  });

  it("should return an empty page when nothing matches", async () => {
    await seed({ entityType: "ASSET" });

    const response = await getLog(await createAdminUser(), "?entityType=USER");

    expect(response.status).toBe(200);
    expect(response.body.data).toEqual([]);
  });

  it.each([
    ["an unknown action", "?action=EXPLODE"],
    ["an unknown entity type", "?entityType=SPACESHIP"],
    ["a malformed user id", "?userId=nope"],
    ["a limit above 100", "?limit=101"],
    ["a malformed date", "?from=yesterday"],
    ["`from` after `to`", "?from=2026-03-05&to=2026-03-01"],
  ])("should reject %s with 400", async (_name, query) => {
    expect((await getLog(await createAdminUser(), query)).status).toBe(400);
  });
});

describe("GET /api/v1/change-log/filters", () => {
  it("should list only the actions, entity types and users present in the log", async () => {
    const admin = await createAdminUser({ userName: "zed_admin" });
    const manager = await createManagerUser({ userName: "amy_manager" });

    await createTechnicianUser({ userName: "never_changed_anything" });
    await seed({ action: "UPDATE", entityType: "TASK", userId: admin.id });
    await seed({ action: "CREATE", entityType: "ASSET", userId: manager.id });
    await seed({ action: "CREATE", entityType: "ASSET", userId: manager.id });

    expect((await getFilters(admin)).body.data).toEqual({
      actions: ["CREATE", "UPDATE"],
      entityTypes: ["ASSET", "TASK"],
      users: [
        { id: manager.id, userName: "amy_manager" },
        { id: admin.id, userName: "zed_admin" },
      ],
    });
  });

  it("should not offer a deleted user as a filter, though their entries remain", async () => {
    const admin = await createAdminUser();
    const gone = await createManagerUser();

    await seed({ userId: gone.id, userName: gone.userName });
    await prisma.user.delete({ where: { id: gone.id } });

    expect((await getFilters(admin)).body.data.users).toEqual([]);
    expect((await getLog(admin)).body.data[0]).toMatchObject({
      userId: null,
      userName: gone.userName,
    });
  });
});
