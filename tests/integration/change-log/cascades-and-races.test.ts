import request, { type Response } from "supertest";

import app from "../../../src/app";
import { prisma } from "../../../src/config";
import type { ChangeLogEntity, Prisma } from "../../../src/generated/prisma/client";
import {
  asUser,
  createAdminUser,
  createManagerUser,
  createTechnicianUser,
  createTestAsset,
  createTestInventoryItem,
  createTestRecurringTask,
  createTestTask,
  statusChange,
} from "../helpers";

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const entriesOf = (entityType: ChangeLogEntity) =>
  prisma.changeLog.findMany({ where: { entityType } });

const logTimeFor = (taskId: string, userId: string) =>
  prisma.taskTimeEntry.create({
    data: { taskId, userId, minutes: 30, workedOn: new Date("2026-01-05"), hourlyRate: "20" },
  });

const finishedDowntime = (assetId: string, taskId?: string) =>
  prisma.assetDowntime.create({
    data: {
      assetId,
      taskId,
      reason: "PLANNED",
      startedAt: new Date("2026-02-01T08:00:00Z"),
      endedAt: new Date("2026-02-01T10:00:00Z"),
    },
  });

// Sends a request while another write to the same row is still uncommitted.
const duringAnUncommittedWrite = async (
  write: (tx: Prisma.TransactionClient) => Promise<unknown>,
  send: () => Promise<Response>,
) => {
  let pending: Promise<Response> | undefined;

  await prisma.$transaction(async (tx) => {
    await write(tx);
    pending = send();
    await sleep(400);
  });

  return pending as Promise<Response>;
};

describe("change log — rows the database changes on a delete", () => {
  it("should record what deleting a user takes away from tasks, schedules and logged time", async () => {
    const admin = await createAdminUser();
    const tech = await createTechnicianUser();
    const task = await createTestTask({ title: "Done job", status: "DONE", assignedTo: tech.id });
    const schedule = await createTestRecurringTask({ title: "Weekly", assignedTo: tech.id });
    const time = await logTimeFor(task.id, tech.id);

    const response = await request(app).delete(`/api/v1/users/${tech.id}`).set(asUser(admin));

    expect(response.status).toBe(204);

    const unassigned = [{ field: "assignedTo", oldValue: tech.id, newValue: null }];

    expect(await entriesOf("TASK")).toMatchObject([
      { action: "UPDATE", entityId: task.id, userId: admin.id, changes: unassigned },
    ]);
    expect(await entriesOf("RECURRING_TASK")).toMatchObject([
      { action: "UPDATE", entityId: schedule.id, userId: admin.id, changes: unassigned },
    ]);
    expect(await entriesOf("TASK_TIME_ENTRY")).toMatchObject([
      {
        action: "UPDATE",
        entityId: time.id,
        entityLabel: "Done job",
        changes: [{ field: "userId", oldValue: tech.id, newValue: null }],
      },
    ]);
  });

  it("should record the logged time a deleted task erases and the downtime it unlinks", async () => {
    const admin = await createAdminUser();
    const tech = await createTechnicianUser();
    const asset = await createTestAsset({ name: "Boiler" });
    const task = await createTestTask({ title: "Old job", status: "DONE" });
    const time = await logTimeFor(task.id, tech.id);
    const downtime = await finishedDowntime(asset.id, task.id);

    const response = await request(app).delete(`/api/v1/tasks/${task.id}`).set(asUser(admin));

    expect(response.status).toBe(204);

    const [erased] = await entriesOf("TASK_TIME_ENTRY");

    expect(erased).toMatchObject({
      action: "DELETE",
      entityId: time.id,
      entityLabel: "Old job",
      userId: admin.id,
    });
    expect(erased.changes).toEqual(
      expect.arrayContaining([
        { field: "minutes", oldValue: 30, newValue: null },
        { field: "hourlyRate", oldValue: "20.00", newValue: null },
      ]),
    );
    expect(await entriesOf("ASSET_DOWNTIME")).toMatchObject([
      {
        action: "UPDATE",
        entityId: downtime.id,
        entityLabel: "Boiler",
        changes: [{ field: "taskId", oldValue: task.id, newValue: null }],
      },
    ]);
  });

  it("should record the downtime a deleted asset erases and the work it unlinks", async () => {
    const admin = await createAdminUser();
    const asset = await createTestAsset({ name: "Old Chiller" });
    const task = await createTestTask({ title: "Done job", status: "DONE", assetId: asset.id });
    const schedule = await createTestRecurringTask({ title: "Weekly" });

    await prisma.recurringTask.update({ where: { id: schedule.id }, data: { assetId: asset.id } });

    const downtime = await finishedDowntime(asset.id);

    const response = await request(app).delete(`/api/v1/assets/${asset.id}`).set(asUser(admin));

    expect(response.status).toBe(204);

    const [erased] = await entriesOf("ASSET_DOWNTIME");
    const unlinked = [{ field: "assetId", oldValue: asset.id, newValue: null }];

    expect(erased).toMatchObject({
      action: "DELETE",
      entityId: downtime.id,
      entityLabel: "Old Chiller",
      userId: admin.id,
    });
    expect(erased.changes).toEqual(
      expect.arrayContaining([{ field: "reason", oldValue: "PLANNED", newValue: null }]),
    );
    expect(await entriesOf("TASK")).toMatchObject([{ entityId: task.id, changes: unlinked }]);
    expect(await entriesOf("RECURRING_TASK")).toMatchObject([
      { entityId: schedule.id, changes: unlinked },
    ]);
  });
});

describe("change log — a delete that touches very many rows", () => {
  // Writing the entries one by one outlasts the transaction timeout at this size.
  it("should delete an asset with a long downtime history and record every event", async () => {
    const admin = await createAdminUser();
    const asset = await createTestAsset();

    await prisma.assetDowntime.createMany({
      data: Array.from({ length: 12000 }, (_, i) => ({
        assetId: asset.id,
        reason: "PLANNED" as const,
        startedAt: new Date(Date.UTC(2020, 0, 1, 0, i * 2)),
        endedAt: new Date(Date.UTC(2020, 0, 1, 0, i * 2 + 1)),
      })),
    });

    const response = await request(app).delete(`/api/v1/assets/${asset.id}`).set(asUser(admin));

    expect(response.status).toBe(204);
    expect(await prisma.changeLog.count({ where: { entityType: "ASSET_DOWNTIME" } })).toBe(12000);
  }, 60000);
});

describe("change log — a delete that outlasts a 5 second transaction", () => {
  const HUGE = 40000;
  const TEST_TIMEOUT = 120000;

  const logHugeTimeFor = (taskId: string, userId: string) =>
    prisma.taskTimeEntry.createMany({
      data: Array.from({ length: HUGE }, (_, i) => ({
        taskId,
        userId,
        minutes: 30,
        workedOn: new Date(Date.UTC(2020, 0, 1) + i * 86_400_000),
      })),
    });

  it(
    "should delete an asset with a huge downtime history",
    async () => {
      const admin = await createAdminUser();
      const asset = await createTestAsset();

      await prisma.assetDowntime.createMany({
        data: Array.from({ length: HUGE }, (_, i) => ({
          assetId: asset.id,
          reason: "PLANNED" as const,
          startedAt: new Date(Date.UTC(2020, 0, 1, 0, i * 2)),
          endedAt: new Date(Date.UTC(2020, 0, 1, 0, i * 2 + 1)),
        })),
      });

      const response = await request(app).delete(`/api/v1/assets/${asset.id}`).set(asUser(admin));

      expect(response.status).toBe(204);
      expect(await entriesOf("ASSET_DOWNTIME")).toHaveLength(HUGE);
    },
    TEST_TIMEOUT,
  );

  it(
    "should delete a task with a huge logged-time history",
    async () => {
      const admin = await createAdminUser();
      const tech = await createTechnicianUser();
      const task = await createTestTask({ status: "DONE" });

      await logHugeTimeFor(task.id, tech.id);

      const response = await request(app).delete(`/api/v1/tasks/${task.id}`).set(asUser(admin));

      expect(response.status).toBe(204);
      expect(await entriesOf("TASK_TIME_ENTRY")).toHaveLength(HUGE);
    },
    TEST_TIMEOUT,
  );

  it(
    "should delete a user with a huge logged-time history",
    async () => {
      const admin = await createAdminUser();
      const tech = await createTechnicianUser();
      const task = await createTestTask({ status: "DONE" });

      await logHugeTimeFor(task.id, tech.id);

      const response = await request(app).delete(`/api/v1/users/${tech.id}`).set(asUser(admin));

      expect(response.status).toBe(204);
      expect(await entriesOf("TASK_TIME_ENTRY")).toHaveLength(HUGE);
    },
    TEST_TIMEOUT,
  );
});

describe("change log — deactivating and deleting the same user at once", () => {
  // Both take the user's lock and their tasks' locks; in opposite orders they deadlock.
  it("should always let the delete finish and leave the task unassigned once", async () => {
    const admin = await createAdminUser();

    for (let round = 0; round < 10; round++) {
      const tech = await createTechnicianUser();
      const task = await createTestTask({ title: `Round ${round}`, assignedTo: tech.id });

      const [, deleted] = await Promise.all([
        request(app)
          .patch(`/api/v1/users/${tech.id}/status`)
          .set(asUser(admin))
          .send({ status: "INACTIVE" }),
        request(app).delete(`/api/v1/users/${tech.id}`).set(asUser(admin)),
      ]);

      expect(deleted.status).toBe(204);
      expect(
        (await prisma.task.findUniqueOrThrow({ where: { id: task.id } })).assignedTo,
      ).toBeNull();

      expect(await prisma.changeLog.count({ where: { entityId: task.id } })).toBe(1);
    }
  }, 60000);
});

describe("change log — a warranty date sent with a time of day", () => {
  it("should record nothing, since only the date is stored", async () => {
    const manager = await createManagerUser();
    const asset = await createTestAsset({ warrantyExpiresAt: new Date("2027-06-15") });

    const response = await request(app)
      .patch(`/api/v1/assets/${asset.id}`)
      .set(asUser(manager))
      .send({ warrantyExpiresAt: "2027-06-15T10:00:00Z" });

    expect(response.status).toBe(200);
    expect(await prisma.changeLog.count()).toBe(0);
  });
});

describe("change log — old values when another write is in flight", () => {
  it("should log a restock from the quantity the other write committed", async () => {
    const manager = await createManagerUser();
    const item = await createTestInventoryItem({ quantity: 10 });

    await duringAnUncommittedWrite(
      (tx) => tx.inventoryItem.update({ where: { id: item.id }, data: { quantity: 15 } }),
      async () =>
        request(app)
          .patch(`/api/v1/inventory/${item.id}/restock`)
          .set(asUser(manager))
          .send({ quantityToAdd: 5 }),
    );

    expect(await entriesOf("INVENTORY_ITEM")).toMatchObject([
      { changes: [{ field: "quantity", oldValue: 15, newValue: 20 }] },
    ]);
  });

  it("should log an asset edit from the committed value", async () => {
    const manager = await createManagerUser();
    const asset = await createTestAsset({ location: "A" });

    await duringAnUncommittedWrite(
      (tx) => tx.asset.update({ where: { id: asset.id }, data: { location: "B" } }),
      async () =>
        request(app)
          .patch(`/api/v1/assets/${asset.id}`)
          .set(asUser(manager))
          .send({ location: "C" }),
    );

    expect(await entriesOf("ASSET")).toMatchObject([
      { changes: [{ field: "location", oldValue: "B", newValue: "C" }] },
    ]);
  });

  it("should log a task edit from the committed value", async () => {
    const manager = await createManagerUser();
    const task = await createTestTask({ title: "A" });

    await duringAnUncommittedWrite(
      (tx) => tx.task.update({ where: { id: task.id }, data: { title: "B" } }),
      async () =>
        request(app).patch(`/api/v1/tasks/${task.id}`).set(asUser(manager)).send({ title: "C" }),
    );

    expect(await entriesOf("TASK")).toMatchObject([
      { changes: [{ field: "title", oldValue: "B", newValue: "C" }] },
    ]);
  });

  it("should log a user edit from the committed value", async () => {
    const manager = await createManagerUser();
    const tech = await createTechnicianUser();

    await duringAnUncommittedWrite(
      (tx) => tx.user.update({ where: { id: tech.id }, data: { hourlyRate: "10" } }),
      async () =>
        request(app)
          .patch(`/api/v1/users/${tech.id}/hourly-rate`)
          .set(asUser(manager))
          .send({ hourlyRate: "20" }),
    );

    expect(await entriesOf("USER")).toMatchObject([
      { changes: [{ field: "hourlyRate", oldValue: "10.00", newValue: "20.00" }] },
    ]);
  });

  it("should log a schedule edit from the committed value", async () => {
    const manager = await createManagerUser();
    const schedule = await createTestRecurringTask({ intervalDays: 7 });

    await duringAnUncommittedWrite(
      (tx) => tx.recurringTask.update({ where: { id: schedule.id }, data: { intervalDays: 14 } }),
      async () =>
        request(app)
          .patch(`/api/v1/recurring-tasks/${schedule.id}`)
          .set(asUser(manager))
          .send({ intervalDays: 30 }),
    );

    expect(await entriesOf("RECURRING_TASK")).toMatchObject([
      { changes: [{ field: "intervalDays", oldValue: 14, newValue: 30 }] },
    ]);
  });

  it("should not log a status move that another write already made", async () => {
    const manager = await createManagerUser();
    const asset = await createTestAsset();

    const response = await duringAnUncommittedWrite(
      (tx) => tx.asset.update({ where: { id: asset.id }, data: { status: "DOWN" } }),
      async () =>
        request(app)
          .post(`/api/v1/assets/${asset.id}/downtime`)
          .set(asUser(manager))
          .send({ reason: "BREAKDOWN" }),
    );

    expect(response.status).toBe(201);

    const assetEntries = await entriesOf("ASSET");

    expect(assetEntries.flatMap((e) => e.changes)).not.toContainEqual(
      statusChange("OPERATIONAL", "DOWN")[0],
    );
  });

  it("should not claim to unassign a task another write already moved", async () => {
    const admin = await createAdminUser();
    const [leaving, taker] = [await createTechnicianUser(), await createTechnicianUser()];
    const task = await createTestTask({ assignedTo: leaving.id });

    const response = await duringAnUncommittedWrite(
      (tx) => tx.task.update({ where: { id: task.id }, data: { assignedTo: taker.id } }),
      async () => request(app).delete(`/api/v1/users/${leaving.id}`).set(asUser(admin)),
    );

    expect(response.status).toBe(204);
    expect(await entriesOf("TASK")).toEqual([]);
  });
});
