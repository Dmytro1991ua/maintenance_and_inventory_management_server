import request from "supertest";

import app from "../../../src/app";
import { prisma } from "../../../src/config";
import { usersRepository } from "../../../src/modules/users/users.repository";
import {
  asUser,
  createAdminUser,
  createManagerUser,
  createTechnicianUser,
  createTestRecurringTask,
  createTestTask,
  createTestTaskComment,
  createTestUser,
  createTestWorkOrderRequest,
} from "../helpers";

const LAST_ADMIN_MESSAGE = "At least one active admin must remain";

const statuses = (responses: request.Response[]) => responses.map((r) => r.status).sort();

afterEach(() => {
  jest.restoreAllMocks();
});

describe("last active admin", () => {
  it("should decide on the locked rows, not an earlier read that missed a reactivation", async () => {
    const admin = await createAdminUser();
    // The service's first read still sees the admin as inactive (a reactivation
    // committed after it); the guard must still refuse the last admin's demotion.
    const stale = await usersRepository.findById(admin.id);
    jest
      .spyOn(usersRepository, "findById")
      .mockResolvedValueOnce(stale && { ...stale, status: "INACTIVE" });

    const response = await request(app)
      .patch(`/api/v1/users/${admin.id}/roles`)
      .set(asUser(admin))
      .send({ roles: ["MANAGER"] });

    expect(response.status).toBe(409);
  });

  it("should refuse the only admin removing their own admin role", async () => {
    const admin = await createAdminUser();

    const response = await request(app)
      .patch(`/api/v1/users/${admin.id}/roles`)
      .set(asUser(admin))
      .send({ roles: ["MANAGER"] });

    expect(response.status).toBe(409);
    expect(response.body.error.message).toBe(LAST_ADMIN_MESSAGE);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: admin.id } })).roles).toEqual([
      "ADMIN",
    ]);
  });

  it("should refuse the only admin deleting their own account", async () => {
    const admin = await createAdminUser();

    const response = await request(app).delete("/api/v1/users/me").set(asUser(admin));

    expect(response.status).toBe(409);
    expect(await prisma.user.count({ where: { id: admin.id } })).toBe(1);
  });

  it("should allow removing an admin while another active admin remains", async () => {
    const admin = await createAdminUser();
    const other = await createAdminUser();

    const response = await request(app)
      .patch(`/api/v1/users/${other.id}/roles`)
      .set(asUser(admin))
      .send({ roles: ["MANAGER"] });

    expect(response.status).toBe(200);
  });

  it("should not count an inactive admin as the one that remains", async () => {
    const admin = await createAdminUser();
    await createAdminUser({ status: "INACTIVE" });

    const response = await request(app).delete("/api/v1/users/me").set(asUser(admin));

    expect(response.status).toBe(409);
  });

  it("should let only one of two admins deactivate the other at the same moment", async () => {
    const first = await createAdminUser();
    const second = await createAdminUser();

    const responses = await Promise.all([
      request(app)
        .patch(`/api/v1/users/${second.id}/status`)
        .set(asUser(first))
        .send({ status: "INACTIVE" }),
      request(app)
        .patch(`/api/v1/users/${first.id}/status`)
        .set(asUser(second))
        .send({ status: "INACTIVE" }),
    ]);

    expect(statuses(responses)).toEqual([200, 409]);
    expect(await prisma.user.count({ where: { roles: { has: "ADMIN" }, status: "ACTIVE" } })).toBe(
      1,
    );
  });
});

describe("deleting a user keeps their history", () => {
  it("should keep their requests, comments and schedules, and reopen their work", async () => {
    const admin = await createAdminUser();
    const tech = await createTechnicianUser();
    const workOrder = await createTestWorkOrderRequest({ requestedBy: tech.id });
    const task = await createTestTask({ assignedTo: tech.id, status: "IN_PROGRESS" });
    const comment = await createTestTaskComment({ taskId: task.id, authorId: tech.id });
    const schedule = await createTestRecurringTask({ createdBy: tech.id });

    const response = await request(app).delete(`/api/v1/users/${tech.id}`).set(asUser(admin));

    expect(response.status).toBe(204);
    expect(
      await prisma.workOrderRequest.findUniqueOrThrow({ where: { id: workOrder.id } }),
    ).toMatchObject({ requestedBy: null });
    expect(await prisma.taskComment.findUniqueOrThrow({ where: { id: comment.id } })).toMatchObject(
      { authorId: null },
    );
    expect(
      await prisma.recurringTask.findUniqueOrThrow({ where: { id: schedule.id } }),
    ).toMatchObject({ createdBy: null });
    expect(await prisma.task.findUniqueOrThrow({ where: { id: task.id } })).toMatchObject({
      status: "OPEN",
      assignedTo: null,
    });
  });

  it("should still list a request and a comment whose author was deleted", async () => {
    const admin = await createAdminUser();
    const tech = await createTechnicianUser();
    await createTestWorkOrderRequest({ requestedBy: tech.id });
    const task = await createTestTask();
    await createTestTaskComment({ taskId: task.id, authorId: tech.id });
    await request(app).delete(`/api/v1/users/${tech.id}`).set(asUser(admin));

    const requests = await request(app).get("/api/v1/work-order-requests").set(asUser(admin));
    const comments = await request(app).get(`/api/v1/tasks/${task.id}/comments`).set(asUser(admin));

    expect(requests.status).toBe(200);
    expect(requests.body.data).toHaveLength(1);
    expect(comments.status).toBe(200);
    expect(comments.body.data).toHaveLength(1);
  });

  it("should let only an admin remove a comment whose author was deleted", async () => {
    const admin = await createAdminUser();
    const manager = await createManagerUser();
    const tech = await createTechnicianUser();
    const task = await createTestTask();
    const comment = await createTestTaskComment({ taskId: task.id, authorId: tech.id });
    await request(app).delete(`/api/v1/users/${tech.id}`).set(asUser(admin));

    const byManager = await request(app)
      .delete(`/api/v1/tasks/${task.id}/comments/${comment.id}`)
      .set(asUser(manager));
    const byAdmin = await request(app)
      .delete(`/api/v1/tasks/${task.id}/comments/${comment.id}`)
      .set(asUser(admin));

    expect(byManager.status).toBe(403);
    expect(byAdmin.status).toBe(204);
  });

  it("should reopen in-progress work when a technician deletes their own account", async () => {
    const tech = await createTechnicianUser();
    const task = await createTestTask({ assignedTo: tech.id, status: "IN_PROGRESS" });

    const response = await request(app).delete("/api/v1/users/me").set(asUser(tech));

    expect(response.status).toBe(204);
    expect(await prisma.task.findUniqueOrThrow({ where: { id: task.id } })).toMatchObject({
      status: "OPEN",
      assignedTo: null,
    });
  });
});

describe("assigning a technician deactivated a moment ago", () => {
  it("should refuse the assignment once the user row is locked", async () => {
    const manager = await createManagerUser();
    const tech = await createTechnicianUser({ status: "INACTIVE" });
    // The pre-check read the technician before the deactivation committed.
    const stale = await usersRepository.findById(tech.id);
    jest
      .spyOn(usersRepository, "findById")
      .mockResolvedValueOnce(stale && { ...stale, status: "ACTIVE" });

    const response = await request(app)
      .post("/api/v1/tasks")
      .set(asUser(manager))
      .send({ title: "Fix pump", priority: "HIGH", assignedTo: tech.id });

    expect(response.status).toBe(409);
    expect(await prisma.task.count()).toBe(0);
  });
});

describe("GET /api/v1/users?available=true with a role", () => {
  it("should return only free technicians who also hold that role", async () => {
    const admin = await createAdminUser();
    const managerOnly = await createManagerUser();
    const technicianOnly = await createTechnicianUser();
    const managerTech = await createTestUser({ roles: ["MANAGER", "TECHNICIAN"] });
    const busyManagerTech = await createTestUser({ roles: ["MANAGER", "TECHNICIAN"] });
    await createTestTask({ assignedTo: busyManagerTech.id, status: "OPEN" });

    const response = await request(app)
      .get("/api/v1/users?available=true&role=MANAGER")
      .set(asUser(admin));

    expect(response.status).toBe(200);
    const ids = response.body.data.map((user: { id: string }) => user.id);
    expect(ids).toEqual([managerTech.id]);
    expect(ids).not.toContain(managerOnly.id);
    expect(ids).not.toContain(technicianOnly.id);
  });
});

describe("PATCH /api/v1/users/:id/roles", () => {
  it("should store each role once when a role is repeated", async () => {
    const admin = await createAdminUser();
    const tech = await createTechnicianUser();

    const response = await request(app)
      .patch(`/api/v1/users/${tech.id}/roles`)
      .set(asUser(admin))
      .send({ roles: ["TECHNICIAN", "MANAGER", "TECHNICIAN"] });

    expect(response.status).toBe(200);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: tech.id } })).roles).toEqual([
      "TECHNICIAN",
      "MANAGER",
    ]);
  });
});
