import request from "supertest";

import app from "../../../src/app";
import { prisma } from "../../../src/config";
import { generateRecurringTasks } from "../../../src/jobs/cron/tasks/generateRecurringTasks";
import {
  authHeader,
  createManagerUser,
  createTechnicianUser,
  createTestAsset,
  createTestRecurringTask,
  createTestTask,
  signTestAccessToken,
} from "../helpers";

const URL = "/api/v1/reports/maintenance-compliance";
const MARCH = { from: "2026-03-01", to: "2026-03-31" };

const getReport = async (query: Record<string, string | number> = MARCH) => {
  const manager = await createManagerUser();

  return request(app)
    .get(URL)
    .query(query)
    .set(authHeader(signTestAccessToken(manager)));
};

type ScheduledTaskOptions = Parameters<typeof createTestTask>[0];

const createTaskFromSchedule = async (options: ScheduledTaskOptions = {}) => {
  const schedule = await createTestRecurringTask();
  const task = await createTestTask({
    dueDate: new Date("2026-03-10T09:00:00.000Z"),
    createdAt: new Date("2026-03-01T00:00:00.000Z"),
    ...options,
  });

  return prisma.task.update({ where: { id: task.id }, data: { recurringTaskId: schedule.id } });
};

const done = (completedAt: string): ScheduledTaskOptions => ({
  status: "DONE",
  completedAt: new Date(completedAt),
});

// A second app on its own connections: the driver reads PGOPTIONS when it connects, and the
// client is cached on globalThis, so the shared one is set aside until close().
const loadAppInTimeZone = async (timeZone: string) => {
  const clientCache = globalThis as { prisma?: unknown };
  const sharedClient = clientCache.prisma;
  delete clientCache.prisma;
  process.env.PGOPTIONS = `-c timezone=${timeZone}`;
  jest.resetModules();

  const { default: zonedApp } = await import("../../../src/app");
  const { prisma: zonedPrisma } = await import("../../../src/config");

  return {
    app: zonedApp,
    prisma: zonedPrisma,
    close: async () => {
      delete process.env.PGOPTIONS;
      await zonedPrisma.$disconnect();
      clientCache.prisma = sharedClient;
    },
  };
};

describe(`GET ${URL}`, () => {
  it("should reject a caller without a token", async () => {
    const response = await request(app).get(URL);

    expect(response.status).toBe(401);
  });

  it("should reject a technician", async () => {
    const technician = await createTechnicianUser();

    const response = await request(app)
      .get(URL)
      .set(authHeader(signTestAccessToken(technician)));

    expect(response.status).toBe(403);
  });

  it("should count each scheduled task as on time, late, missed or still open", async () => {
    await createTaskFromSchedule(done("2026-03-09T12:00:00.000Z"));
    await createTaskFromSchedule(done("2026-03-20T12:00:00.000Z"));
    await createTaskFromSchedule({ status: "IN_PROGRESS" });
    await createTaskFromSchedule({ dueDate: new Date("2999-01-01T00:00:00.000Z") });

    const response = await getReport({ from: "2026-03-01", to: "2999-12-31" });

    expect(response.status).toBe(200);
    expect(response.body.data.summary).toEqual({
      onTime: 1,
      late: 1,
      missed: 1,
      stillOpen: 1,
      onTimePercent: 33.3,
    });
    expect(response.body.data.allowedDelayDays).toBe(3);
  });

  it("should leave out cancelled, unscheduled and untimed completed tasks", async () => {
    await createTaskFromSchedule({ status: "CANCELLED" });
    await createTaskFromSchedule({ status: "DONE" });
    await createTestTask({ dueDate: new Date("2026-03-10T09:00:00.000Z") });

    const response = await getReport();

    expect(response.body.data.summary).toEqual({
      onTime: 0,
      late: 0,
      missed: 0,
      stillOpen: 0,
      onTimePercent: null,
    });
    expect(response.body.data.rows).toEqual([]);
    expect(response.body.meta.total).toBe(0);
  });

  it("should allow until the end of the third day after the due day", async () => {
    await createTaskFromSchedule(done("2026-03-13T23:59:59.999Z"));
    await createTaskFromSchedule(done("2026-03-14T00:00:00.000Z"));

    const response = await getReport();

    expect(response.body.data.summary).toMatchObject({ onTime: 1, late: 1 });
  });

  it("should count the delay from creation when the job made the task after its due date", async () => {
    await createTaskFromSchedule({
      dueDate: new Date("2026-03-01T10:00:00.000Z"),
      createdAt: new Date("2026-03-09T00:00:00.000Z"),
      ...done("2026-03-12T23:00:00.000Z"),
    });

    const response = await getReport();

    expect(response.body.data.summary).toMatchObject({ onTime: 1, late: 0 });
  });

  it("should fall back to the creation day when the due date was removed", async () => {
    const task = await createTaskFromSchedule(done("2026-03-02T12:00:00.000Z"));
    await prisma.task.update({ where: { id: task.id }, data: { dueDate: null } });

    const response = await getReport();

    expect(response.body.data.summary).toMatchObject({ onTime: 1 });
  });

  it("should only include tasks due inside the range, the whole last day counted", async () => {
    await createTaskFromSchedule({ dueDate: new Date("2026-03-31T23:00:00.000Z") });
    await createTaskFromSchedule({ dueDate: new Date("2026-04-01T00:00:00.000Z") });

    const response = await getReport();

    expect(response.body.data.summary).toMatchObject({ missed: 1 });
  });

  it("should keep the range in UTC when the database session is in another zone", async () => {
    for (const dueAt of ["2026-03-10T01:00:00.000Z", "2026-03-10T23:00:00.000Z"]) {
      await createTaskFromSchedule({ dueDate: new Date(dueAt), ...done(dueAt) });
    }
    await createTaskFromSchedule({ dueDate: new Date("2026-03-09T23:00:00.000Z") });
    await createTaskFromSchedule({ dueDate: new Date("2026-03-11T01:00:00.000Z") });
    const manager = await createManagerUser();

    const zoned = await loadAppInTimeZone("America/New_York");

    try {
      const [{ TimeZone }] = await zoned.prisma.$queryRaw<[{ TimeZone: string }]>`SHOW timezone`;
      const response = await request(zoned.app)
        .get(URL)
        .query({ from: "2026-03-10", to: "2026-03-10" })
        .set(authHeader(signTestAccessToken(manager)));

      expect(TimeZone).toBe("America/New_York");
      expect(response.body.data.summary).toMatchObject({ onTime: 2, missed: 0 });
      expect(response.body.data.rows).toEqual([expect.objectContaining({ onTime: 2, missed: 0 })]);
    } finally {
      await zoned.close();
    }
  });

  it("should list assets worst first, with tasks without an asset on their own row", async () => {
    const good = await createTestAsset({ name: "Boiler" });
    const bad = await createTestAsset({ name: "Pump" });
    await createTaskFromSchedule({ assetId: good.id, ...done("2026-03-10T10:00:00.000Z") });
    await createTaskFromSchedule({ assetId: bad.id });
    await createTaskFromSchedule(done("2026-03-20T10:00:00.000Z"));
    await createTaskFromSchedule(done("2026-03-10T10:00:00.000Z"));

    const response = await getReport();

    expect(response.body.data.groupBy).toBe("asset");
    expect(response.body.data.rows).toEqual([
      expect.objectContaining({ id: bad.id, name: "Pump", missed: 1, onTimePercent: 0 }),
      expect.objectContaining({ id: null, name: null, onTime: 1, late: 1, onTimePercent: 50 }),
      expect.objectContaining({ id: good.id, name: "Boiler", onTime: 1, onTimePercent: 100 }),
    ]);
    expect(response.body.meta).toEqual({ total: 3, page: 1, limit: 20, pages: 1 });
  });

  it("should group by technician, with unassigned tasks on their own row", async () => {
    const technician = await createTechnicianUser();
    await createTaskFromSchedule({
      assignedTo: technician.id,
      ...done("2026-03-10T10:00:00.000Z"),
    });
    await createTaskFromSchedule();

    const response = await getReport({ ...MARCH, groupBy: "technician" });

    expect(response.body.data.rows).toEqual([
      expect.objectContaining({ id: null, name: null, missed: 1 }),
      expect.objectContaining({ id: technician.id, name: technician.userName, onTime: 1 }),
    ]);
  });

  it("should page the rows while the summary covers all of them", async () => {
    const first = await createTestAsset({ name: "Alpha" });
    const second = await createTestAsset({ name: "Bravo" });
    await createTaskFromSchedule({ assetId: first.id });
    await createTaskFromSchedule({ assetId: second.id });

    const response = await getReport({ ...MARCH, page: 2, limit: 1 });

    expect(response.body.data.rows).toEqual([expect.objectContaining({ id: second.id })]);
    expect(response.body.data.summary).toMatchObject({ missed: 2 });
    expect(response.body.meta).toEqual({ total: 2, page: 2, limit: 1, pages: 2 });
  });

  it("should default to the last 90 days", async () => {
    const response = await getReport({});

    const { from, to } = response.body.data;
    expect(Date.parse(to) - Date.parse(from)).toBe(90 * 24 * 60 * 60 * 1000);
  });

  it("should count a task the daily job really creates as on time when finished at once", async () => {
    const dueAt = new Date(Date.now() - 20 * 24 * 60 * 60 * 1000);
    await createTestRecurringTask({ nextDueAt: dueAt });

    await generateRecurringTasks();
    await prisma.task.updateMany({ data: { status: "DONE", completedAt: new Date() } });
    const response = await getReport({});

    expect(response.body.data.summary).toMatchObject({ onTime: 1, late: 0 });
  });

  it.each<Record<string, string | number>>([
    { from: "2026-04-01", to: "2026-03-01" },
    { groupBy: "priority" },
    { limit: 101 },
    { from: "not-a-date" },
  ])("should reject %o", async (query) => {
    const response = await getReport(query);

    expect(response.status).toBe(400);
  });
});
