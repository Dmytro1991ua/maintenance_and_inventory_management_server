import request from "supertest";

import app from "../../../src/app";
import { prisma } from "../../../src/config";
import { generateRecurringTasks } from "../../../src/jobs/cron/tasks/generateRecurringTasks";
import { MAX_METER_READING } from "../../../src/modules/meters/meters.constants";
import { changeLogRepository } from "../../../src/modules/change-log/change-log.repository";
import { sweepMeterSchedules } from "../../../src/modules/recurring-tasks/recurring-tasks.meter";
import {
  asUser,
  createAdminUser,
  createManagerUser,
  createTechnicianUser,
  createTestMeter,
  createTestMeterSchedule,
  createTestRecurringTask,
  createTestTask,
  onlyEntry,
} from "../helpers";

type TestUser = Awaited<ReturnType<typeof createAdminUser>>;

const logTime = (actor: TestUser, taskId: string, body: object) =>
  request(app).post(`/api/v1/tasks/${taskId}/time-entries`).set(asUser(actor)).send(body);

const deleteTime = (actor: TestUser, taskId: string, entryId: string) =>
  request(app).delete(`/api/v1/tasks/${taskId}/time-entries/${entryId}`).set(asUser(actor));

const scheduleCall = (method: "post" | "patch", actor: TestUser, path: string, body: object = {}) =>
  request(app)[method](`/api/v1/recurring-tasks${path}`).set(asUser(actor)).send(body);

afterEach(() => jest.restoreAllMocks());

describe("change log — time entries", () => {
  it("should record logged time under the worker, with the rate that applied", async () => {
    const tech = await createTechnicianUser();

    await prisma.user.update({ where: { id: tech.id }, data: { hourlyRate: "30" } });

    const task = await createTestTask({ title: "Fix belt", assignedTo: tech.id });

    const response = await logTime(tech, task.id, {
      minutes: 90,
      workedOn: "2026-01-05",
      note: "Replaced belt",
    });

    expect(response.status).toBe(201);

    const entry = await onlyEntry("TASK_TIME_ENTRY");

    expect(entry).toMatchObject({
      action: "CREATE",
      entityId: response.body.data.id,
      entityLabel: "Fix belt",
      userId: tech.id,
    });
    expect(entry.changes).toEqual([
      { field: "taskId", oldValue: null, newValue: task.id },
      { field: "userId", oldValue: null, newValue: tech.id },
      { field: "minutes", oldValue: null, newValue: 90 },
      { field: "workedOn", oldValue: null, newValue: "2026-01-05T00:00:00.000Z" },
      { field: "note", oldValue: null, newValue: "Replaced belt" },
      { field: "hourlyRate", oldValue: null, newValue: "30.00" },
    ]);
  });

  it("should record nothing when logging time is refused", async () => {
    const tech = await createTechnicianUser();
    const otherTech = await createTechnicianUser();
    const task = await createTestTask({ assignedTo: otherTech.id });

    const response = await logTime(tech, task.id, { minutes: 30 });

    expect(response.status).toBe(403);
    expect(await prisma.changeLog.count()).toBe(0);
  });

  it("should record a manager deleting a technician's entry, naming whose time it was", async () => {
    const manager = await createManagerUser();
    const tech = await createTechnicianUser();
    const task = await createTestTask({ title: "Fix belt", assignedTo: tech.id });
    const logged = await logTime(tech, task.id, { minutes: 45 });

    await prisma.changeLog.deleteMany();
    const response = await deleteTime(manager, task.id, logged.body.data.id);

    expect(response.status).toBe(204);

    const entry = await onlyEntry("TASK_TIME_ENTRY");

    expect(entry).toMatchObject({
      action: "DELETE",
      entityId: logged.body.data.id,
      entityLabel: "Fix belt",
      userId: manager.id,
    });
    expect(entry.changes).toEqual(
      expect.arrayContaining([
        { field: "userId", oldValue: tech.id, newValue: null },
        { field: "minutes", oldValue: 45, newValue: null },
      ]),
    );
  });

  it("should record nothing when another technician tries to delete an entry", async () => {
    const tech = await createTechnicianUser();
    const otherTech = await createTechnicianUser();
    const task = await createTestTask({ assignedTo: tech.id });
    const logged = await logTime(tech, task.id, { minutes: 45 });

    await prisma.changeLog.deleteMany();
    const response = await deleteTime(otherTech, task.id, logged.body.data.id);

    expect(response.status).toBe(403);
    expect(await prisma.changeLog.count()).toBe(0);
  });
});

describe("change log — recurring schedules", () => {
  it("should record a created time-based schedule", async () => {
    const manager = await createManagerUser();

    const response = await scheduleCall("post", manager, "", {
      title: "Replace filter",
      intervalDays: 90,
      firstDueAt: "2030-01-15T00:00:00.000Z",
    });

    expect(response.status).toBe(201);

    const entry = await onlyEntry("RECURRING_TASK");

    expect(entry).toMatchObject({
      action: "CREATE",
      entityId: response.body.data.id,
      entityLabel: "Replace filter",
      userId: manager.id,
    });
    expect(entry.changes).toEqual([
      { field: "title", oldValue: null, newValue: "Replace filter" },
      { field: "priority", oldValue: null, newValue: "MEDIUM" },
      { field: "triggerType", oldValue: null, newValue: "TIME" },
      { field: "intervalDays", oldValue: null, newValue: 90 },
      { field: "nextDueAt", oldValue: null, newValue: "2030-01-15T00:00:00.000Z" },
      { field: "isActive", oldValue: null, newValue: true },
    ]);
  });

  it("should record a created meter-based schedule with its meter and interval", async () => {
    const manager = await createManagerUser();
    const meter = await createTestMeter({ currentReading: 1240 });

    const response = await scheduleCall("post", manager, "", {
      title: "Change engine oil",
      meterId: meter.id,
      intervalReading: 250,
    });

    expect(response.status).toBe(201);
    expect((await onlyEntry("RECURRING_TASK")).changes).toEqual(
      expect.arrayContaining([
        { field: "triggerType", oldValue: null, newValue: "METER" },
        { field: "meterId", oldValue: null, newValue: meter.id },
        { field: "intervalReading", oldValue: null, newValue: 250 },
      ]),
    );
  });

  it("should record only the fields an edit changed", async () => {
    const manager = await createManagerUser();
    const schedule = await createTestRecurringTask({ title: "Weekly check", intervalDays: 7 });

    const response = await scheduleCall("patch", manager, `/${schedule.id}`, {
      title: "Weekly check",
      intervalDays: 30,
    });

    expect(response.status).toBe(200);

    const entry = await onlyEntry("RECURRING_TASK");

    expect(entry).toMatchObject({ action: "UPDATE", entityId: schedule.id, userId: manager.id });
    expect(entry.changes).toEqual([{ field: "intervalDays", oldValue: 7, newValue: 30 }]);
  });

  it("should record nothing when an edit changes nothing", async () => {
    const manager = await createManagerUser();
    const schedule = await createTestRecurringTask({ title: "Weekly check", intervalDays: 7 });

    const response = await scheduleCall("patch", manager, `/${schedule.id}`, {
      title: "Weekly check",
    });

    expect(response.status).toBe(200);
    expect(await prisma.changeLog.count()).toBe(0);
  });

  it("should record pausing and resuming a schedule", async () => {
    const manager = await createManagerUser();
    const schedule = await createTestRecurringTask();

    await scheduleCall("post", manager, `/${schedule.id}/pause`);

    expect((await onlyEntry("RECURRING_TASK")).changes).toEqual([
      { field: "isActive", oldValue: true, newValue: false },
    ]);

    await prisma.changeLog.deleteMany();
    await scheduleCall("post", manager, `/${schedule.id}/resume`);

    expect((await onlyEntry("RECURRING_TASK")).changes).toEqual([
      { field: "isActive", oldValue: false, newValue: true },
    ]);
  });

  it("should record a deleted schedule with its old values", async () => {
    const admin = await createAdminUser();
    const schedule = await createTestRecurringTask({ title: "Old schedule", intervalDays: 14 });

    const response = await request(app)
      .delete(`/api/v1/recurring-tasks/${schedule.id}`)
      .set(asUser(admin));

    expect(response.status).toBe(204);

    const entry = await onlyEntry("RECURRING_TASK");

    expect(entry).toMatchObject({
      action: "DELETE",
      entityId: schedule.id,
      entityLabel: "Old schedule",
      userId: admin.id,
    });
    expect(entry.changes).toEqual(
      expect.arrayContaining([
        { field: "title", oldValue: "Old schedule", newValue: null },
        { field: "intervalDays", oldValue: 14, newValue: null },
      ]),
    );
  });

  it("should record the task a schedule generates, but not the schedule's own next-due advance", async () => {
    const schedule = await createTestRecurringTask({ title: "Replace filter", intervalDays: 7 });

    await generateRecurringTasks();

    const advanced = await prisma.recurringTask.findUniqueOrThrow({ where: { id: schedule.id } });

    expect(advanced.nextDueAt?.getTime()).toBeGreaterThan(schedule.nextDueAt?.getTime() ?? 0);
    expect(await prisma.changeLog.count({ where: { entityType: "TASK" } })).toBe(1);
    expect(await prisma.changeLog.count({ where: { entityType: "RECURRING_TASK" } })).toBe(0);
  });

  it("should not apply a change whose entry cannot be written", async () => {
    const manager = await createManagerUser();
    const schedule = await createTestRecurringTask();

    jest.spyOn(changeLogRepository, "record").mockRejectedValueOnce(new Error("log failed"));

    const response = await scheduleCall("post", manager, `/${schedule.id}/pause`);

    expect(response.status).toBe(500);
    expect(
      (await prisma.recurringTask.findUniqueOrThrow({ where: { id: schedule.id } })).isActive,
    ).toBe(true);
    expect(await prisma.changeLog.count()).toBe(0);
  });
});

describe("change log — a meter schedule that switches itself off", () => {
  // The next threshold would be past the largest storable reading.
  const lastFiringSchedule = async () => {
    const meter = await createTestMeter({ currentReading: 300 });

    return createTestMeterSchedule({
      title: "Final service",
      meterId: meter.id,
      intervalReading: MAX_METER_READING,
    });
  };

  const switchedOff = [{ field: "isActive", oldValue: true, newValue: false }];

  it("should record it with no user when the nightly sweep fires it", async () => {
    const schedule = await lastFiringSchedule();

    await sweepMeterSchedules();

    expect(await onlyEntry("RECURRING_TASK")).toMatchObject({
      action: "UPDATE",
      entityId: schedule.id,
      entityLabel: "Final service",
      userId: null,
      userName: null,
      changes: switchedOff,
    });
  });

  it("should record it with no user when a reading fires it", async () => {
    const tech = await createTechnicianUser();
    const schedule = await lastFiringSchedule();

    const response = await request(app)
      .post(`/api/v1/meters/${schedule.meterId}/readings`)
      .set(asUser(tech))
      .send({ value: 400 });

    expect(response.status).toBe(201);
    expect(await onlyEntry("RECURRING_TASK")).toMatchObject({
      userId: null,
      changes: switchedOff,
    });
  });

  it("should record nothing when an open task holds the schedule back", async () => {
    const schedule = await lastFiringSchedule();

    const task = await createTestTask();

    await prisma.task.update({ where: { id: task.id }, data: { recurringTaskId: schedule.id } });
    await sweepMeterSchedules();

    expect(await prisma.changeLog.count()).toBe(0);
  });

  it("should record nothing for a firing that leaves the schedule on", async () => {
    const meter = await createTestMeter({ currentReading: 300 });

    await createTestMeterSchedule({ meterId: meter.id });
    await sweepMeterSchedules();

    expect(await prisma.changeLog.count({ where: { entityType: "TASK" } })).toBe(1);
    expect(await prisma.changeLog.count({ where: { entityType: "RECURRING_TASK" } })).toBe(0);
  });
});
