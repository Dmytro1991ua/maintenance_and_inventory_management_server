import { AppError } from "./AppError";

// 503 — a service this request needs (e.g. email) failed; a retry may work
export class ServiceUnavailableError extends AppError {
  constructor(message = "Service temporarily unavailable") {
    super(message, 503, "SERVICE_UNAVAILABLE");
  }
}
