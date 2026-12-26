import request from "supertest";

import app from "../../../src/app";
import { prisma } from "../../../src/config";

jest.mock("../../../src/shared/email.service", () => ({
  emailService: { sendTaskAssignment: jest.fn().mockResolvedValue(undefined) },
}));

import {
  authHeader,
  createAdminUser,
  createManagerUser,
  createTechnicianUser,
  createTestInventoryItem,
  createTestTask,
  signTestAccessToken,
} from "../helpers";

const AFTER_PHOTO = "https://storage.example.com/tasks/t/after.jpg";

const completeTask = (token: string, taskId: string, partsUsed: object[] = []) =>
  request(app).post(`/api/v1/tasks/${taskId}/complete`).set(authHeader(token)).send({ partsUsed });

const statuses = (responses: request.Response[]) => responses.map((r) => r.status).sort();

describe("Task completion under concurrency", () => {
  it("completes a task once when the request is sent several times at once", async () => {
    const admin = signTestAccessToken(await createAdminUser());
    const item = await createTestInventoryItem({ quantity: 10 });
    const task = await createTestTask({ afterPhotoUrl: AFTER_PHOTO });
    const parts = [{ inventoryItemId: item.id, quantity: 2 }];

    const responses = await Promise.all(
      Array.from({ length: 5 }, () => completeTask(admin, task.id, parts)),
    );

    expect(statuses(responses)).toEqual([200, 409, 409, 409, 409]);
    expect(
      (await prisma.inventoryItem.findUniqueOrThrow({ where: { id: item.id } })).quantity,
    ).toBe(8);
    expect(await prisma.taskPartUsage.count({ where: { taskId: task.id } })).toBe(1);
  });

  it("never takes stock below zero when tasks sharing a part complete at once", async () => {
    const admin = signTestAccessToken(await createAdminUser());
    const item = await createTestInventoryItem({ quantity: 5 });
    const tasks = await Promise.all(
      Array.from({ length: 4 }, () => createTestTask({ afterPhotoUrl: AFTER_PHOTO })),
    );

    const responses = await Promise.all(
      tasks.map((task) =>
        completeTask(admin, task.id, [{ inventoryItemId: item.id, quantity: 2 }]),
      ),
    );

    const completed = responses.filter((r) => r.status === 200).length;
    const refused = responses.filter((r) => r.status === 409);
    const { quantity } = await prisma.inventoryItem.findUniqueOrThrow({ where: { id: item.id } });

    expect(completed).toBe(2);
    expect(refused).toHaveLength(2);
    expect(refused[0].body.error.message).toMatch(/Insufficient stock/);
    expect(quantity).toBe(1);
  });

  it("refuses the same item listed twice in partsUsed", async () => {
    const admin = signTestAccessToken(await createAdminUser());
    const item = await createTestInventoryItem({ quantity: 5 });
    const task = await createTestTask({ afterPhotoUrl: AFTER_PHOTO });

    const response = await completeTask(admin, task.id, [
      { inventoryItemId: item.id, quantity: 3 },
      { inventoryItemId: item.id, quantity: 3 },
    ]);

    expect(response.status).toBe(400);
    expect(
      (await prisma.inventoryItem.findUniqueOrThrow({ where: { id: item.id } })).quantity,
    ).toBe(5);
  });

  it("refuses to complete a cancelled task and leaves stock untouched", async () => {
    const admin = signTestAccessToken(await createAdminUser());
    const item = await createTestInventoryItem({ quantity: 4 });
    const task = await createTestTask({ status: "CANCELLED", afterPhotoUrl: AFTER_PHOTO });

    const response = await completeTask(admin, task.id, [
      { inventoryItemId: item.id, quantity: 2 },
    ]);

    expect(response.status).toBe(409);
    expect(response.body.error.message).toBe("Cannot complete a cancelled task");
    expect(
      (await prisma.inventoryItem.findUniqueOrThrow({ where: { id: item.id } })).quantity,
    ).toBe(4);
  });

  it("lets only one of a cancel and a complete sent together win", async () => {
    const admin = signTestAccessToken(await createAdminUser());
    const item = await createTestInventoryItem({ quantity: 4 });
    const task = await createTestTask({ afterPhotoUrl: AFTER_PHOTO });

    const responses = await Promise.all([
      completeTask(admin, task.id, [{ inventoryItemId: item.id, quantity: 2 }]),
      request(app)
        .post(`/api/v1/tasks/${task.id}/cancel`)
        .set(authHeader(admin))
        .send({ reason: "No longer needed" }),
    ]);

    expect(statuses(responses)).toEqual([200, 409]);

    const { status } = await prisma.task.findUniqueOrThrow({ where: { id: task.id } });
    const { quantity } = await prisma.inventoryItem.findUniqueOrThrow({ where: { id: item.id } });

    expect(quantity).toBe(status === "DONE" ? 2 : 4);
  });

  it("returns 404, not 500, when a part no longer exists", async () => {
    const admin = signTestAccessToken(await createAdminUser());
    const task = await createTestTask({ afterPhotoUrl: AFTER_PHOTO });

    const response = await completeTask(admin, task.id, [
      { inventoryItemId: "00000000-0000-4000-8000-000000000000", quantity: 1 },
    ]);

    expect(response.status).toBe(404);
    expect((await prisma.task.findUniqueOrThrow({ where: { id: task.id } })).status).toBe("OPEN");
  });

  it("records the stock each completion takes in the change log", async () => {
    const admin = signTestAccessToken(await createAdminUser());
    const item = await createTestInventoryItem({ name: "Filter", quantity: 7 });
    const task = await createTestTask({ afterPhotoUrl: AFTER_PHOTO });

    await completeTask(admin, task.id, [{ inventoryItemId: item.id, quantity: 3 }]).expect(200);

    const entries = await prisma.changeLog.findMany({
      where: { entityType: "INVENTORY_ITEM", entityId: item.id },
    });

    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ action: "UPDATE", entityLabel: "Filter" });
    expect(entries[0].changes).toEqual([{ field: "quantity", oldValue: 7, newValue: 4 }]);
  });
});

describe("Closed tasks keep their status", () => {
  it("refuses a technician reopening their own completed task", async () => {
    const tech = await createTechnicianUser();
    const task = await createTestTask({ assignedTo: tech.id, status: "DONE" });

    const response = await request(app)
      .patch(`/api/v1/tasks/${task.id}`)
      .set(authHeader(signTestAccessToken(tech)))
      .send({ status: "OPEN" });

    expect(response.status).toBe(409);
    expect((await prisma.task.findUniqueOrThrow({ where: { id: task.id } })).status).toBe("DONE");
  });

  it("refuses a manager reopening a cancelled task", async () => {
    const manager = await createManagerUser();
    const task = await createTestTask({ status: "CANCELLED" });

    const response = await request(app)
      .patch(`/api/v1/tasks/${task.id}`)
      .set(authHeader(signTestAccessToken(manager)))
      .send({ status: "IN_PROGRESS" });

    expect(response.status).toBe(409);
  });

  it("still lets a manager fix the description of a completed task", async () => {
    const manager = await createManagerUser();
    const task = await createTestTask({ status: "DONE" });

    const response = await request(app)
      .patch(`/api/v1/tasks/${task.id}`)
      .set(authHeader(signTestAccessToken(manager)))
      .send({ description: "Typo fixed after close" });

    expect(response.status).toBe(200);
    expect(response.body.data.status).toBe("DONE");
  });

  it("cancels a task once when the request is sent several times at once", async () => {
    const manager = signTestAccessToken(await createManagerUser());
    const task = await createTestTask();

    const responses = await Promise.all(
      Array.from({ length: 4 }, () =>
        request(app)
          .post(`/api/v1/tasks/${task.id}/cancel`)
          .set(authHeader(manager))
          .send({ reason: "Duplicate" }),
      ),
    );

    expect(statuses(responses)).toEqual([200, 409, 409, 409]);
  });
});

describe("Task assignment under concurrency", () => {
  it("gives a free technician only one of several tasks created at once", async () => {
    const manager = signTestAccessToken(await createManagerUser());
    const tech = await createTechnicianUser();

    const responses = await Promise.all(
      Array.from({ length: 4 }, (_, index) =>
        request(app)
          .post("/api/v1/tasks")
          .set(authHeader(manager))
          .send({ title: `Parallel ${index}`, assignedTo: tech.id }),
      ),
    );

    expect(statuses(responses)).toEqual([201, 409, 409, 409]);
    expect(await prisma.task.count({ where: { assignedTo: tech.id } })).toBe(1);
  });
});

describe("Task due dates and the overdue filter", () => {
  it("stores no due date, not 1970, when dueDate is null", async () => {
    const manager = await createManagerUser();

    const response = await request(app)
      .post("/api/v1/tasks")
      .set(authHeader(signTestAccessToken(manager)))
      .send({ title: "No due date", dueDate: null });

    expect(response.status).toBe(201);
    expect(response.body.data.dueDate).toBeNull();
  });

  it.each([["2027-02-30"], ["20277-01-01"], [true], [0]])(
    "refuses %p as a due date",
    async (dueDate) => {
      const manager = await createManagerUser();

      const response = await request(app)
        .post("/api/v1/tasks")
        .set(authHeader(signTestAccessToken(manager)))
        .send({ title: "Bad date", dueDate });

      expect(response.status).toBe(400);
    },
  );

  it("leaves cancelled and done tasks out of overdue, and keeps the status filter", async () => {
    const manager = await createManagerUser();
    const past = new Date(Date.now() - 86_400_000);
    const open = await createTestTask({ dueDate: past, status: "OPEN" });
    const inProgress = await createTestTask({ dueDate: past, status: "IN_PROGRESS" });

    await createTestTask({ dueDate: past, status: "CANCELLED" });
    await createTestTask({ dueDate: past, status: "DONE" });

    const token = signTestAccessToken(manager);
    const all = await request(app).get("/api/v1/tasks?overdue=true").set(authHeader(token));
    const onlyOpen = await request(app)
      .get("/api/v1/tasks?overdue=true&status=OPEN")
      .set(authHeader(token));
    const done = await request(app)
      .get("/api/v1/tasks?overdue=true&status=DONE")
      .set(authHeader(token));

    expect(all.body.data.map((t: { id: string }) => t.id).sort()).toEqual(
      [open.id, inProgress.id].sort(),
    );
    expect(onlyOpen.body.data.map((t: { id: string }) => t.id)).toEqual([open.id]);
    expect(done.body.data).toEqual([]);
  });
});
