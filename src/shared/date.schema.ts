import { z } from "zod";

// Prisma reads years of 10000+ back as Invalid Date.
const MIN_DATE = new Date("1900-01-01T00:00:00.000Z");
const MAX_DATE = new Date("9999-12-31T23:59:59.999Z");

const DATE_PART = /^(\d{4})-(\d{2})-(\d{2})/;

// new Date("2026-02-30") silently rolls over to March 2; refuse it instead.
const isRealCalendarDate = (value: string): boolean => {
  const match = DATE_PART.exec(value);

  if (!match) return true;

  const [year, month, day] = match.slice(1).map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));

  return date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
};

/** An ISO date or date-time string; null, numbers and booleans are refused, not turned into 1970. */
export const DateInput = z
  .string()
  .refine(isRealCalendarDate, { error: "Not a real calendar date" })
  .pipe(
    z.coerce
      .date<string>({ error: "Invalid date" })
      .min(MIN_DATE, { error: "Date must be in 1900 or later" })
      .max(MAX_DATE, { error: "Date must be before the year 10000" }),
  );
