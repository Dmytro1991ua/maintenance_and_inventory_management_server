import { z } from "zod";

// The largest value a Postgres INTEGER column holds.
export const MAX_DB_INTEGER = 2_147_483_647;

// Not z.coerce.number(), which turns null and "" into 0.
const toNumberIfNumericString = (value: unknown): unknown =>
  typeof value === "string" && value.trim() !== "" ? Number(value) : value;

/** A whole number that fits an INTEGER column, accepting a JSON number or a numeric string. */
export const wholeNumberInput = (min: number, minMessage: string) =>
  z.preprocess(
    toNumberIfNumericString,
    z
      .number({ error: "Must be a whole number" })
      .int({ error: "Must be a whole number" })
      .min(min, { error: minMessage })
      .max(MAX_DB_INTEGER, { error: `Must be at most ${MAX_DB_INTEGER}` }),
  );
