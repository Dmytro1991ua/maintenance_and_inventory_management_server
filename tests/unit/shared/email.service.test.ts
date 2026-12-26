const sendMock = jest.fn();

jest.mock("resend", () => ({
  Resend: jest.fn().mockImplementation(() => ({ emails: { send: sendMock } })),
}));
jest.mock("../../../src/config", () => ({
  env: { RESEND_API_KEY: "test-key", APP_URL: "https://app.test" },
}));

import { emailService } from "../../../src/shared/email.service";

const task = { id: "task-1", title: "Fix boiler", dueDate: null };

// The real Resend client returns { error } on a failed send; it does not throw.
const sendersByName = {
  sendPasswordReset: () => emailService.sendPasswordReset("a@test.com", "https://app.test/reset"),
  sendTaskAssignment: () => emailService.sendTaskAssignment("a@test.com", task),
  sendTaskDueReminder: () => emailService.sendTaskDueReminder("a@test.com", task),
  sendInvite: () => emailService.sendInvite("a@test.com", "https://app.test/invite", "MANAGER"),
};

describe("emailService", () => {
  afterEach(() => jest.clearAllMocks());

  describe.each(Object.entries(sendersByName))("%s", (_name, send) => {
    it("should reject when Resend answers with an error", async () => {
      sendMock.mockResolvedValueOnce({
        data: null,
        error: { name: "rate_limit_exceeded", message: "Too many requests" },
      });

      await expect(send()).rejects.toThrow("Too many requests");
    });

    it("should resolve when Resend accepts the email", async () => {
      sendMock.mockResolvedValueOnce({ data: { id: "email-1" }, error: null });

      await expect(send()).resolves.toBeUndefined();
      expect(sendMock).toHaveBeenCalledTimes(1);
    });
  });
});
