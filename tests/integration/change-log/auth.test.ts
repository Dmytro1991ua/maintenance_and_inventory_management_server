import request from "supertest";
import { v4 as uuid } from "uuid";

import app from "../../../src/app";
import { prisma, redis } from "../../../src/config";
import { getPasswordResetTokenKey } from "../../../src/modules/auth/auth.utils";
import { createTestInvite, createTestUser, onlyEntry } from "../helpers";

const PASSWORD = "Password123";

const everyEntryAsText = async () => JSON.stringify(await prisma.changeLog.findMany());

describe("change log — sign-up and password reset", () => {
  it("should record a registration under the new user, without the password", async () => {
    const response = await request(app)
      .post("/api/v1/auth/register")
      .send({ userName: "newuser", email: "newuser@example.com", password: PASSWORD });

    expect(response.status).toBe(201);

    const entry = await onlyEntry("USER");

    expect(entry).toMatchObject({
      action: "CREATE",
      entityId: response.body.data.id,
      entityLabel: "newuser",
      userId: response.body.data.id,
      userName: "newuser",
    });
    expect(entry.changes).toEqual([
      { field: "userName", oldValue: null, newValue: "newuser" },
      { field: "email", oldValue: null, newValue: "newuser@example.com" },
      { field: "roles", oldValue: null, newValue: ["TECHNICIAN"] },
      { field: "status", oldValue: null, newValue: "ACTIVE" },
      { field: "password", oldValue: null, newValue: "[hidden]" },
    ]);

    const stored = await prisma.user.findUniqueOrThrow({ where: { id: response.body.data.id } });
    const text = await everyEntryAsText();

    expect(text).not.toContain(stored.password);
    expect(text).not.toContain(PASSWORD);
  });

  it("should record nothing when a registration is rejected", async () => {
    await createTestUser({ email: "taken@example.com" });

    const response = await request(app)
      .post("/api/v1/auth/register")
      .send({ userName: "another", email: "taken@example.com", password: PASSWORD });

    expect(response.status).toBe(409);
    expect(await prisma.changeLog.count()).toBe(0);
  });

  it("should record an invite sign-up with the invited role", async () => {
    const invite = await createTestInvite({ email: "manager@example.com", role: "MANAGER" });

    const response = await request(app)
      .post("/api/v1/auth/accept-invite")
      .send({ token: invite.token, userName: "newmanager", password: PASSWORD });

    expect(response.status).toBe(201);

    const entry = await onlyEntry("USER");

    expect(entry).toMatchObject({
      action: "CREATE",
      entityId: response.body.data.id,
      userId: response.body.data.id,
      userName: "newmanager",
    });
    expect(entry.changes).toEqual(
      expect.arrayContaining([{ field: "roles", oldValue: null, newValue: ["MANAGER"] }]),
    );
    expect(await everyEntryAsText()).not.toContain(PASSWORD);
  });

  it("should record a password reset under the user, as changed but never its value", async () => {
    const user = await createTestUser({ email: "reset@example.com" });
    const oldHash = user.password;
    const token = uuid();

    await redis.set(getPasswordResetTokenKey(token), user.id, "EX", 3600);

    const response = await request(app)
      .post("/api/v1/auth/reset-password")
      .send({ token, newPassword: "NewPassword123" });

    expect(response.status).toBe(204);

    const entry = await onlyEntry("USER");
    const newHash = (await prisma.user.findUniqueOrThrow({ where: { id: user.id } })).password;
    const text = await everyEntryAsText();

    expect(entry).toMatchObject({
      action: "UPDATE",
      entityId: user.id,
      userId: user.id,
      userName: user.userName,
    });
    expect(entry.changes).toEqual([
      { field: "password", oldValue: "[hidden]", newValue: "[hidden]" },
    ]);
    expect(text).not.toContain(oldHash);
    expect(text).not.toContain(newHash);
    expect(text).not.toContain("NewPassword123");
  });

  it("should record nothing when a reset link is invalid", async () => {
    const response = await request(app)
      .post("/api/v1/auth/reset-password")
      .send({ token: uuid(), newPassword: "NewPassword123" });

    expect(response.status).toBe(400);
    expect(await prisma.changeLog.count()).toBe(0);
  });
});
