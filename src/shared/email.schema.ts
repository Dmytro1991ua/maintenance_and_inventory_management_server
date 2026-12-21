import { z } from "zod";

/** Stored lower case, so "Jane@x.com" and "jane@x.com" are one account. */
export const EmailInput = z
  .string()
  .trim()
  .toLowerCase()
  .pipe(z.email({ error: "Invalid email address" }));
