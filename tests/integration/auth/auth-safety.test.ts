import request from "supertest";

import app from "../../../src/app";
import { prisma, redis } from "../../../src/config";

jest.mock("../../../src/shared/email.service", () => ({
  emailService: { sendPasswordReset: jest.fn().mockResolvedValue(undefined) },
}));

import { authRepository } from "../../../src/modules/auth/auth.repository";
import {
  replacePasswordReset,
  revokePasswordReset,
} from "../../../src/modules/auth/auth.password-reset";
import { emailService } from "../../../src/shared/email.service";
import { asUser, createTestUser, DEFAULT_TEST_PASSWORD } from "../helpers";

const sendPasswordResetMock = emailService.sendPasswordReset as jest.MockedFunction<
  typeof emailService.sendPasswordReset
>;

const NEW_PASSWORD = "NewPassword123";

// Asks for a reset link and returns the token from the emailed URL.
const requestResetToken = async (email: string): Promise<string> => {
  sendPasswordResetMock.mockClear();
  await request(app).post("/api/v1/auth/forgot-password").send({ email });

  const [, resetUrl] = sendPasswordResetMock.mock.calls[0];

  return new URL(resetUrl).searchParams.get("token") ?? "";
};

const resetPassword = (token: string) =>
  request(app).post("/api/v1/auth/reset-password").send({ token, newPassword: NEW_PASSWORD });

const getRefreshCookie = (response: request.Response): string => {
  const cookies = response.get("Set-Cookie") ?? [];

  return cookies.find((cookie) => cookie.startsWith("jwt=")) ?? "";
};

describe("email addresses are matched without regard to case", () => {
  it("should refuse registering an existing email in different case", async () => {
    await createTestUser({ email: "jane@example.com" });

    const response = await request(app).post("/api/v1/auth/register").send({
      userName: "jane_two",
      email: "  Jane@Example.COM ",
      password: DEFAULT_TEST_PASSWORD,
    });

    expect(response.status).toBe(409);
  });

  it("should store a registered email in lower case", async () => {
    const response = await request(app).post("/api/v1/auth/register").send({
      userName: "mixed_case",
      email: "Mixed.Case@Example.com",
      password: DEFAULT_TEST_PASSWORD,
    });

    expect(response.status).toBe(201);
    expect(await prisma.user.count({ where: { email: "mixed.case@example.com" } })).toBe(1);
  });

  it("should log in with the email typed in any case", async () => {
    await createTestUser({ email: "login@example.com" });

    const response = await request(app)
      .post("/api/v1/auth/login")
      .send({ email: "LOGIN@example.com", password: DEFAULT_TEST_PASSWORD });

    expect(response.status).toBe(200);
  });
});

describe("password reset links", () => {
  afterEach(() => {
    jest.clearAllMocks();
  });

  it("should stop the link working once the password is changed another way", async () => {
    const user = await createTestUser({ email: "change@example.com" });
    const token = await requestResetToken(user.email);

    const change = await request(app)
      .patch("/api/v1/users/me/password")
      .set(asUser(user))
      .send({ currentPassword: DEFAULT_TEST_PASSWORD, newPassword: "Changed12345" });

    expect(change.status).toBe(204);
    expect((await resetPassword(token)).status).toBe(400);
  });

  it("should accept only the newest link when several were requested", async () => {
    const user = await createTestUser({ email: "twice@example.com" });
    const older = await requestResetToken(user.email);
    const newer = await requestResetToken(user.email);

    expect((await resetPassword(older)).status).toBe(400);
    expect((await resetPassword(newer)).status).toBe(204);
  });

  it("should accept a link once, even when it is sent twice at the same moment", async () => {
    const user = await createTestUser({ email: "race@example.com" });
    const token = await requestResetToken(user.email);

    const responses = await Promise.all([resetPassword(token), resetPassword(token)]);

    expect(responses.map((r) => r.status).sort()).toEqual([204, 400]);
  });

  it("should leave no second live link when two links are stored at the same moment", async () => {
    const user = await createTestUser({ email: "overlap@example.com" });

    await Promise.all([
      replacePasswordReset(user.id, "token-one"),
      replacePasswordReset(user.id, "token-two"),
    ]);
    await revokePasswordReset(user.id);

    expect(
      await redis.exists("auth:password-reset:token-one", "auth:password-reset:token-two"),
    ).toBe(0);
  });

  it("should still cancel a newer link on password change after an older one was used", async () => {
    const user = await createTestUser({ email: "keep@example.com" });
    const older = await requestResetToken(user.email);
    const newer = await requestResetToken(user.email);
    // An older link still alive (sent just before the newer one, in a race).
    await redis.set(`auth:password-reset:${older}`, user.id, "EX", 3600);

    expect((await resetPassword(older)).status).toBe(204);

    await request(app)
      .patch("/api/v1/users/me/password")
      .set(asUser(user))
      .send({ currentPassword: NEW_PASSWORD, newPassword: "Changed12345" });

    expect((await resetPassword(newer)).status).toBe(400);
  });

  it("should refuse a link for an account deleted after it was sent", async () => {
    const user = await createTestUser({ email: "gone@example.com" });
    const token = await requestResetToken(user.email);
    await prisma.user.delete({ where: { id: user.id } });

    const response = await resetPassword(token);

    expect(response.status).toBe(400);
  });
});

describe("POST /api/v1/auth/refresh sent twice at the same moment", () => {
  it("should rotate the token once, never forking it into two sessions", async () => {
    const user = await createTestUser({ email: "tabs@example.com" });
    const login = await request(app)
      .post("/api/v1/auth/login")
      .send({ email: user.email, password: DEFAULT_TEST_PASSWORD });
    const cookie = getRefreshCookie(login);

    const responses = await Promise.all([
      request(app).post("/api/v1/auth/refresh").set("Cookie", cookie),
      request(app).post("/api/v1/auth/refresh").set("Cookie", cookie),
    ]);

    // One request wins the token; the other sees it already used and treats it
    // as a reuse. Whether its wipe lands before or after the winner stores the
    // new token depends on timing, so at most one session is left.
    expect(responses.map((r) => r.status).sort()).toEqual([200, 401]);
    expect(await redis.scard(`auth:sessions:${user.id}`)).toBeLessThanOrEqual(1);
  });
});

describe("POST /api/v1/auth/refresh when the database fails while the user is read", () => {
  afterEach(() => jest.restoreAllMocks());

  it("should keep the token usable, so the retry does not look like a replay", async () => {
    const user = await createTestUser({ email: "blip@example.com" });
    const login = await request(app)
      .post("/api/v1/auth/login")
      .send({ email: user.email, password: DEFAULT_TEST_PASSWORD });
    const cookie = getRefreshCookie(login);
    jest.spyOn(authRepository, "findById").mockRejectedValueOnce(new Error("database blip"));

    const failed = await request(app).post("/api/v1/auth/refresh").set("Cookie", cookie);
    const retried = await request(app).post("/api/v1/auth/refresh").set("Cookie", cookie);

    expect(failed.status).toBe(500);
    expect(retried.status).toBe(200);
    expect(await redis.scard(`auth:sessions:${user.id}`)).toBe(1);
  });
});
