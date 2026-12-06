import request from "supertest";

import app from "../../../src/app";
import { prisma } from "../../../src/config";
import { changeLogRepository } from "../../../src/modules/change-log/change-log.repository";
import {
  asUser,
  createAdminUser,
  createManagerUser,
  createTechnicianUser,
  createTestRecurringTask,
  createTestTask,
  createTestUser,
  DEFAULT_TEST_PASSWORD,
  onlyEntry,
  statusChange,
} from "../helpers";

type TestUser = Awaited<ReturnType<typeof createAdminUser>>;

const patchUser = (actor: TestUser, path: string, body: object) =>
  request(app).patch(`/api/v1/users/${path}`).set(asUser(actor)).send(body);

const everyEntryAsText = async () => JSON.stringify(await prisma.changeLog.findMany());

afterEach(() => jest.restoreAllMocks());

describe("change log — users", () => {
  it("should record only the profile fields an admin changed", async () => {
    const admin = await createAdminUser();
    const target = await createTechnicianUser({ userName: "old_name", email: "same@example.com" });

    const response = await patchUser(admin, target.id, {
      userName: "new_name",
      email: "same@example.com",
    });

    expect(response.status).toBe(200);

    const entry = await onlyEntry("USER");

    expect(entry).toMatchObject({
      action: "UPDATE",
      entityId: target.id,
      entityLabel: "old_name",
      userId: admin.id,
      userName: admin.userName,
    });
    expect(entry.changes).toEqual([
      { field: "userName", oldValue: "old_name", newValue: "new_name" },
    ]);
  });

  it("should record nothing when a profile edit changes nothing", async () => {
    const admin = await createAdminUser();
    const target = await createTechnicianUser({ userName: "same_name" });

    const response = await patchUser(admin, target.id, { userName: "same_name" });

    expect(response.status).toBe(200);
    expect(await prisma.changeLog.count()).toBe(0);
  });

  it("should record a role change with the old and new roles", async () => {
    const admin = await createAdminUser();
    const target = await createTechnicianUser();

    const response = await patchUser(admin, `${target.id}/roles`, { roles: ["MANAGER"] });

    expect(response.status).toBe(200);
    expect((await onlyEntry("USER")).changes).toEqual([
      { field: "roles", oldValue: ["TECHNICIAN"], newValue: ["MANAGER"] },
    ]);
  });

  it("should record an account being reactivated", async () => {
    const admin = await createAdminUser();
    const target = await createTechnicianUser({ status: "INACTIVE" });

    const response = await patchUser(admin, `${target.id}/status`, { status: "ACTIVE" });

    expect(response.status).toBe(200);
    expect((await onlyEntry("USER")).changes).toEqual(statusChange("INACTIVE", "ACTIVE"));
  });

  it("should record an hourly rate being set and then changed", async () => {
    const manager = await createManagerUser();
    const target = await createTechnicianUser();

    await patchUser(manager, `${target.id}/hourly-rate`, { hourlyRate: "25" });

    const first = await onlyEntry("USER");

    expect(first).toMatchObject({ userId: manager.id, entityId: target.id });
    expect(first.changes).toEqual([{ field: "hourlyRate", oldValue: null, newValue: "25.00" }]);

    await prisma.changeLog.deleteMany();
    await patchUser(manager, `${target.id}/hourly-rate`, { hourlyRate: "30.5" });

    expect((await onlyEntry("USER")).changes).toEqual([
      { field: "hourlyRate", oldValue: "25.00", newValue: "30.50" },
    ]);
  });

  it("should record nothing when the rate is set to what it already is", async () => {
    const manager = await createManagerUser();
    const target = await createTechnicianUser();

    await patchUser(manager, `${target.id}/hourly-rate`, { hourlyRate: "25" });
    await prisma.changeLog.deleteMany();

    await patchUser(manager, `${target.id}/hourly-rate`, { hourlyRate: "25.00" });

    expect(await prisma.changeLog.count()).toBe(0);
  });

  it("should record a deactivation with every task and schedule it released, under the admin", async () => {
    const admin = await createAdminUser();
    const tech = await createTechnicianUser();

    await createTestTask({ title: "Job A", assignedTo: tech.id, status: "IN_PROGRESS" });
    await createTestTask({ title: "Job B", assignedTo: tech.id, status: "OPEN" });
    await createTestRecurringTask({ title: "Weekly check", assignedTo: tech.id });

    const response = await patchUser(admin, `${tech.id}/status`, { status: "INACTIVE" });

    expect(response.status).toBe(200);

    const entries = await prisma.changeLog.findMany();
    const find = (entityType: string, label: string) =>
      entries.find((e) => e.entityType === entityType && e.entityLabel === label);

    expect(entries).toHaveLength(4);
    expect(entries.every((e) => e.userId === admin.id)).toBe(true);
    expect(find("TASK", "Job A")?.changes).toEqual([
      ...statusChange("IN_PROGRESS", "OPEN"),
      { field: "assignedTo", oldValue: tech.id, newValue: null },
    ]);
    expect(find("TASK", "Job B")?.changes).toEqual([
      { field: "assignedTo", oldValue: tech.id, newValue: null },
    ]);
    expect(find("RECURRING_TASK", "Weekly check")?.changes).toEqual([
      { field: "assignedTo", oldValue: tech.id, newValue: null },
    ]);
    expect(find("USER", tech.userName)?.changes).toEqual(statusChange("ACTIVE", "INACTIVE"));
  });

  it("should record nothing when an admin tries to deactivate themselves", async () => {
    const admin = await createAdminUser();

    const response = await patchUser(admin, `${admin.id}/status`, { status: "INACTIVE" });

    expect(response.status).toBe(403);
    expect(await prisma.changeLog.count()).toBe(0);
  });

  it("should record a deleted user with their old values, never the password", async () => {
    const admin = await createAdminUser();
    const target = await createTechnicianUser({
      userName: "leaving",
      email: "leaving@example.com",
    });

    const response = await request(app).delete(`/api/v1/users/${target.id}`).set(asUser(admin));

    expect(response.status).toBe(204);

    const entry = await onlyEntry("USER");

    expect(entry).toMatchObject({
      action: "DELETE",
      entityId: target.id,
      entityLabel: "leaving",
      userId: admin.id,
    });
    expect(entry.changes).toEqual(
      expect.arrayContaining([
        { field: "userName", oldValue: "leaving", newValue: null },
        { field: "email", oldValue: "leaving@example.com", newValue: null },
        { field: "password", oldValue: "[hidden]", newValue: null },
      ]),
    );
    expect(await everyEntryAsText()).not.toContain(target.password);
  });

  it("should keep the entry, with the user's name, after they delete their own account", async () => {
    const tech = await createTechnicianUser({ userName: "self_deleter" });

    const response = await request(app).delete("/api/v1/users/me").set(asUser(tech));

    expect(response.status).toBe(204);

    const entry = await onlyEntry("USER");

    expect(entry).toMatchObject({
      action: "DELETE",
      entityId: tech.id,
      entityLabel: "self_deleter",
      userId: null,
      userName: "self_deleter",
    });
  });

  it("should record a password change as changed but never its value", async () => {
    const tech = await createTechnicianUser();
    const oldHash = tech.password;

    const response = await patchUser(tech, "me/password", {
      currentPassword: DEFAULT_TEST_PASSWORD,
      newPassword: "BrandNewPass123",
    });

    expect(response.status).toBe(204);

    const entry = await onlyEntry("USER");
    const newHash = (await prisma.user.findUniqueOrThrow({ where: { id: tech.id } })).password;
    const text = await everyEntryAsText();

    expect(entry).toMatchObject({ action: "UPDATE", entityId: tech.id, userId: tech.id });
    expect(entry.changes).toEqual([
      { field: "password", oldValue: "[hidden]", newValue: "[hidden]" },
    ]);
    expect(text).not.toContain(oldHash);
    expect(text).not.toContain(newHash);
    expect(text).not.toContain("BrandNewPass123");
  });

  it("should record nothing when the current password is wrong", async () => {
    const tech = await createTechnicianUser();

    const response = await patchUser(tech, "me/password", {
      currentPassword: "NotMyPassword1",
      newPassword: "BrandNewPass123",
    });

    expect(response.status).toBe(400);
    expect(await prisma.changeLog.count()).toBe(0);
  });

  it("should not apply a change whose entry cannot be written", async () => {
    const admin = await createAdminUser();
    const target = await createTestUser({ roles: ["TECHNICIAN"] });

    jest.spyOn(changeLogRepository, "record").mockRejectedValueOnce(new Error("log failed"));

    const response = await patchUser(admin, `${target.id}/roles`, { roles: ["MANAGER"] });

    expect(response.status).toBe(500);
    expect(await prisma.user.findUniqueOrThrow({ where: { id: target.id } })).toMatchObject({
      roles: ["TECHNICIAN"],
    });
    expect(await prisma.changeLog.count()).toBe(0);
  });
});
