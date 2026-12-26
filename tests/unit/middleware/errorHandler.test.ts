import { Request, Response, NextFunction } from "express";
import createHttpError from "http-errors";
import { mock } from "jest-mock-extended";
import { ZodError, z } from "zod";

import { NotFoundError } from "../../../src/errors";
import { Prisma } from "../../../src/generated/prisma/client";
import { loggerMock } from "../../mocks";
import { errorHandler } from "../../../src/middleware/errorHandler";

jest.mock("../../../src/config", () => ({
  env: { NODE_ENV: "test" },
  logger: loggerMock,
}));

import { env } from "../../../src/config";

describe("errorHandler", () => {
  const buildReq = (): Request => mock<Request>({ method: "GET", path: "/api/v1/test" });

  const buildRes = (): Response => {
    const res = mock<Response>();

    res.status.mockReturnThis();

    return res;
  };

  const next: jest.MockedFunction<NextFunction> = jest.fn();

  afterAll(() => {
    jest.clearAllMocks();
  });

  describe("when the error is an AppError", () => {
    it("should respond with the error's own status code", () => {
      const mockRes = buildRes();
      const mockErr = new NotFoundError("Task not found");

      errorHandler(mockErr, buildReq(), mockRes, next);

      expect(mockRes.status).toHaveBeenCalledWith(404);
    });

    it("should respond with the error's code and message in the body", () => {
      const mockRes = buildRes();
      const mockErr = new NotFoundError("Task not found");

      errorHandler(mockErr, buildReq(), mockRes, next);

      expect(mockRes.json).toHaveBeenCalledWith({
        success: false,
        error: { code: "NOT_FOUND", message: "Task not found" },
      });
    });

    it("should log the error as a warning, not an error", () => {
      const mockRes = buildRes();
      const mockErr = new NotFoundError("Task not found");

      errorHandler(mockErr, buildReq(), mockRes, next);

      expect(loggerMock.warn).toHaveBeenCalled();
      expect(loggerMock.error).not.toHaveBeenCalled();
    });
  });

  describe("when the error is a ZodError", () => {
    const buildZodError = (): ZodError => {
      const schema = z.object({ email: z.email() });

      const result = schema.safeParse({ email: "not-an-email" });

      if (result.success) {
        throw new Error("Expected schema validation to fail for this fixture");
      }

      return result.error;
    };

    it("should respond with status 400", () => {
      const mockRes = buildRes();

      errorHandler(buildZodError(), buildReq(), mockRes, next);

      expect(mockRes.status).toHaveBeenCalledWith(400);
    });

    it("should respond with VALIDATION_ERROR code and field-level errors", () => {
      const mockRes = buildRes();

      errorHandler(buildZodError(), buildReq(), mockRes, next);

      expect(mockRes.json).toHaveBeenCalledWith(
        expect.objectContaining({
          success: false,
          error: expect.objectContaining({ code: "VALIDATION_ERROR" }),
        }),
      );
    });
  });

  describe("when the error is an HttpError from Express/body-parser internals", () => {
    it("should respond with the error's own status code", () => {
      const mockRes = buildRes();
      const mockErr = createHttpError(413, "request entity too large");

      errorHandler(mockErr, buildReq(), mockRes, next);

      expect(mockRes.status).toHaveBeenCalledWith(413);
    });

    it("should respond with REQUEST_ERROR code and the error's message", () => {
      const mockRes = buildRes();
      const mockErr = createHttpError(413, "request entity too large");

      errorHandler(mockErr, buildReq(), mockRes, next);

      expect(mockRes.json).toHaveBeenCalledWith({
        success: false,
        error: { code: "REQUEST_ERROR", message: "request entity too large" },
      });
    });

    it("should log the error as a warning, not an error", () => {
      const mockRes = buildRes();
      const mockErr = createHttpError(413, "request entity too large");

      errorHandler(mockErr, buildReq(), mockRes, next);

      expect(loggerMock.warn).toHaveBeenCalled();
      expect(loggerMock.error).not.toHaveBeenCalled();
    });

    it("should fall through to the unexpected-error branch when expose is false", () => {
      const mockRes = buildRes();
      // expose:false marks the message unsafe to return verbatim — http-errors
      // sets this automatically for 5xx statuses, e.g. a raw 500 from a
      // misbehaving upstream middleware that isn't one of our own AppErrors.
      const mockErr = createHttpError(500, "internal body-parser failure", { expose: false });

      errorHandler(mockErr, buildReq(), mockRes, next);

      expect(mockRes.json).toHaveBeenCalledWith(
        expect.objectContaining({
          error: expect.objectContaining({ code: "INTERNAL_SERVER_ERROR" }),
        }),
      );
    });
  });

  describe("when the error is a Prisma unique-constraint violation (P2002)", () => {
    const buildP2002 = () =>
      new Prisma.PrismaClientKnownRequestError("Unique constraint failed", {
        code: "P2002",
        clientVersion: "7.8.0",
        meta: { target: ["serialNumber"] },
      });

    it("should respond with status 409", () => {
      const mockRes = buildRes();

      errorHandler(buildP2002(), buildReq(), mockRes, next);

      expect(mockRes.status).toHaveBeenCalledWith(409);
    });

    it("should respond with a CONFLICT code and not leak the raw Prisma message", () => {
      const mockRes = buildRes();

      errorHandler(buildP2002(), buildReq(), mockRes, next);

      expect(mockRes.json).toHaveBeenCalledWith({
        success: false,
        error: { code: "CONFLICT", message: "A record with these details already exists" },
      });
    });

    it("should log as a warning, not an error", () => {
      const mockRes = buildRes();

      errorHandler(buildP2002(), buildReq(), mockRes, next);

      expect(loggerMock.warn).toHaveBeenCalled();
      expect(loggerMock.error).not.toHaveBeenCalled();
    });

    it("should not map other Prisma error codes to 409", () => {
      const mockRes = buildRes();
      const foreignKey = new Prisma.PrismaClientKnownRequestError("Foreign key violation", {
        code: "P2003",
        clientVersion: "7.8.0",
      });

      errorHandler(foreignKey, buildReq(), mockRes, next);

      expect(mockRes.status).toHaveBeenCalledWith(500);
    });

    it("should map a record deleted mid-request (P2025) to 404 NOT_FOUND", () => {
      const mockRes = buildRes();
      const notFound = new Prisma.PrismaClientKnownRequestError("Record not found", {
        code: "P2025",
        clientVersion: "7.8.0",
      });

      errorHandler(notFound, buildReq(), mockRes, next);

      expect(mockRes.status).toHaveBeenCalledWith(404);
      expect(mockRes.json).toHaveBeenCalledWith({
        success: false,
        error: { code: "NOT_FOUND", message: "The record no longer exists" },
      });
    });
  });

  describe("when a database CHECK constraint refuses a write", () => {
    const CHECK_VIOLATION = { name: "DriverAdapterError", cause: { code: "23514" } };
    const expectedBody = {
      success: false,
      error: {
        code: "CONFLICT",
        message:
          "This change breaks a data rule, such as negative stock. Correct the value and try again.",
      },
    };

    it("should map an ORM write's driver-adapter error to 409 CONFLICT", () => {
      const mockRes = buildRes();

      errorHandler(Object.assign(new Error("check"), CHECK_VIOLATION), buildReq(), mockRes, next);

      expect(mockRes.status).toHaveBeenCalledWith(409);
      expect(mockRes.json).toHaveBeenCalledWith(expectedBody);
    });

    it("should map a raw query's P2010 error to 409 CONFLICT", () => {
      const mockRes = buildRes();
      const rawError = new Prisma.PrismaClientKnownRequestError("Raw query failed", {
        code: "P2010",
        clientVersion: "7.8.0",
        meta: { driverAdapterError: CHECK_VIOLATION },
      });

      errorHandler(rawError, buildReq(), mockRes, next);

      expect(mockRes.status).toHaveBeenCalledWith(409);
      expect(mockRes.json).toHaveBeenCalledWith(expectedBody);
    });

    it("should still answer 500 for a different Postgres error code", () => {
      const mockRes = buildRes();
      const other = Object.assign(new Error("other"), { cause: { code: "40P01" } });

      errorHandler(other, buildReq(), mockRes, next);

      expect(mockRes.status).toHaveBeenCalledWith(500);
    });
  });

  describe("when the router cannot decode a URL parameter", () => {
    const buildUndecodableParamError = () =>
      Object.assign(new URIError("Failed to decode param '%E0%A4%A'"), { status: 400 });

    it("should respond 400 with a generic message", () => {
      const mockRes = buildRes();

      errorHandler(buildUndecodableParamError(), buildReq(), mockRes, next);

      expect(mockRes.status).toHaveBeenCalledWith(400);
      expect(mockRes.json).toHaveBeenCalledWith({
        success: false,
        error: { code: "REQUEST_ERROR", message: "Malformed request" },
      });
    });

    it("should still treat a URIError without the 400 tag as unexpected", () => {
      const mockRes = buildRes();

      errorHandler(new URIError("URI malformed"), buildReq(), mockRes, next);

      expect(mockRes.status).toHaveBeenCalledWith(500);
    });
  });

  describe("when the error is unknown/unexpected", () => {
    it("should respond with status 500", () => {
      const mockRes = buildRes();
      const mockErr = new Error("Something exploded");

      errorHandler(mockErr, buildReq(), mockRes, next);

      expect(mockRes.status).toHaveBeenCalledWith(500);
    });

    it("should respond with INTERNAL_SERVER_ERROR code", () => {
      const mockRes = buildRes();
      const mockErr = new Error("Something exploded");

      errorHandler(mockErr, buildReq(), mockRes, next);

      expect(mockRes.json).toHaveBeenCalledWith(
        expect.objectContaining({
          error: expect.objectContaining({ code: "INTERNAL_SERVER_ERROR" }),
        }),
      );
    });

    it("should log the full error at error level", () => {
      const mockRes = buildRes();
      const mockErr = new Error("Something exploded");

      errorHandler(mockErr, buildReq(), mockRes, next);

      expect(loggerMock.error).toHaveBeenCalled();
    });

    describe("and NODE_ENV is production", () => {
      const originalNodeEnv = env.NODE_ENV;

      afterEach(() => {
        env.NODE_ENV = originalNodeEnv;
      });

      it("should hide the real error message from the response", () => {
        env.NODE_ENV = "production";
        const mockRes = buildRes();
        const mockErr = new Error("Sensitive: DB password is hunter2");

        errorHandler(mockErr, buildReq(), mockRes, next);

        expect(mockRes.json).toHaveBeenCalledWith(
          expect.objectContaining({
            error: expect.objectContaining({ message: "Something went wrong" }),
          }),
        );
      });
    });

    describe("and NODE_ENV is not production", () => {
      const originalNodeEnv = env.NODE_ENV;

      afterEach(() => {
        env.NODE_ENV = originalNodeEnv;
      });

      it("should include the real error message in the response", () => {
        env.NODE_ENV = "test";
        const mockRes = buildRes();
        const mockErr = new Error("Something exploded");

        errorHandler(mockErr, buildReq(), mockRes, next);

        expect(mockRes.json).toHaveBeenCalledWith(
          expect.objectContaining({
            error: expect.objectContaining({ message: "Something exploded" }),
          }),
        );
      });
    });
  });
});
