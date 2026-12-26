import { NextFunction, Request, Response } from "express";
import { isHttpError } from "http-errors";
import { z, ZodError } from "zod";

import { env, logger } from "../config";
import { AppError } from "../errors";
import { Prisma } from "../generated/prisma/client";

/**
 * Global error handler
 *
 * Four categories:
 *   1. AppError   — our own operational errors (auth, 404, conflict)
 *   2. ZodError   — schema validation failures
 *   3. HttpError  — operational errors from Express/body-parser internals
 *                   (e.g. PayloadTooLargeError) — not ours, but still an
 *                   expected 4xx condition, not a bug; also the router's
 *                   URIError for a URL parameter it cannot decode
 *   4. Prisma     — known DB errors that map to a 4xx: P2002 unique violation
 *                   (409), P2025 record gone (404) — races that slip past a
 *                   service-level pre-check; a CHECK violation (409), e.g. an
 *                   edit to a row that was already negative
 *   5. Unknown    — unexpected crashes, bugs, third-party failures
 */
const BAD_REQUEST_STATUS = 400;

const CHECK_VIOLATION_CODE = "23514";
const CHECK_VIOLATION_MESSAGE =
  "This change breaks a data rule, such as negative stock. Correct the value and try again.";

const PostgresCauseSchema = z.object({ cause: z.object({ code: z.string() }) });
const RawQueryErrorSchema = z.object({
  meta: z.object({ driverAdapterError: PostgresCauseSchema }),
});

// An ORM write fails with a driver-adapter error carrying the Postgres code on
// `cause`; a raw query wraps the same error in Prisma's P2010 meta.
const isCheckViolation = (err: unknown): boolean => {
  const code =
    PostgresCauseSchema.safeParse(err).data?.cause.code ??
    RawQueryErrorSchema.safeParse(err).data?.meta.driverAdapterError.cause.code;

  return code === CHECK_VIOLATION_CODE;
};

const isUndecodableParamError = (err: unknown): boolean =>
  err instanceof URIError && "status" in err && err.status === BAD_REQUEST_STATUS;

export const errorHandler = (
  err: unknown,
  req: Request,
  res: Response,
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  _next: NextFunction,
): void => {
  // Operational AppError
  if (err instanceof AppError) {
    logger.warn(
      {
        code: err.code,
        statusCode: err.statusCode,
        message: err.message,
        method: req.method,
        path: req.path,
      },
      "Operational error",
    );

    res.status(err.statusCode).json({
      success: false,
      error: {
        code: err.code,
        message: err.message,
      },
    });
    return;
  }

  // Zod validation error
  if (err instanceof ZodError) {
    const { fieldErrors } = z.flattenError(err);

    logger.warn({ fieldErrors, method: req.method, path: req.path }, "Validation error");

    res.status(400).json({
      success: false,
      error: {
        code: "VALIDATION_ERROR",
        message: "Validation failed",
        fieldErrors,
      },
    });
    return;
  }

  // Operational error from Express/body-parser internals (e.g. a request
  // body over the size limit). These follow the http-errors convention —
  // a numeric statusCode plus an `expose` flag marking the message safe to
  // return to the client — so they get the same 4xx treatment AppError
  // gets, instead of falling through to "unexpected error" as a 500.
  if (isHttpError(err) && err.expose) {
    logger.warn(
      { statusCode: err.statusCode, message: err.message, method: req.method, path: req.path },
      "Operational error",
    );

    res.status(err.statusCode).json({
      success: false,
      error: {
        code: "REQUEST_ERROR",
        message: err.message,
      },
    });
    return;
  }

  // A bad "%" in a URL parameter: the router throws a URIError with status 400.
  if (isUndecodableParamError(err)) {
    logger.warn({ method: req.method, path: req.path }, "Malformed URL parameter");

    res.status(400).json({
      success: false,
      error: { code: "REQUEST_ERROR", message: "Malformed request" },
    });
    return;
  }

  // Known Prisma constraint error. The one we map today is P2002 (unique
  // constraint): services pre-check uniqueness for a clean 409, but two
  // concurrent creates can both pass that check and race to the INSERT — the
  // loser surfaces here. Map it to the same 409 rather than a misleading 500.
  if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
    logger.warn(
      { code: err.code, target: err.meta?.target, method: req.method, path: req.path },
      "Unique constraint violation",
    );

    res.status(409).json({
      success: false,
      error: {
        code: "CONFLICT",
        message: "A record with these details already exists",
      },
    });
    return;
  }

  if (isCheckViolation(err)) {
    logger.warn({ method: req.method, path: req.path }, "Check constraint violation");

    res.status(409).json({
      success: false,
      error: { code: "CONFLICT", message: CHECK_VIOLATION_MESSAGE },
    });
    return;
  }

  // Deleted by a concurrent request after the service read it.
  if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2025") {
    logger.warn({ code: err.code, method: req.method, path: req.path }, "Record no longer exists");

    res.status(404).json({
      success: false,
      error: { code: "NOT_FOUND", message: "The record no longer exists" },
    });
    return;
  }

  // Unexpected error
  // Log the full error — this is a bug or infrastructure failure
  logger.error({ err, method: req.method, path: req.path }, "Unexpected error");

  // Never expose internal details in production
  const message =
    env.NODE_ENV !== "production" && err instanceof Error ? err.message : "Something went wrong";

  res.status(500).json({
    success: false,
    error: {
      code: "INTERNAL_SERVER_ERROR",
      message,
    },
  });
};
