import { isDeepStrictEqual } from "node:util";

import { ChangeLogAction, ChangeLogEntity, Prisma } from "../../generated/prisma/client";
import {
  AUDITED_FIELDS,
  MONEY_FIELDS,
  REDACTED_FIELDS,
  REDACTED_VALUE,
} from "./change-log.constants";

type Row = Record<string, unknown>;
type JsonValue = string | number | boolean | null | JsonValue[];

export type FieldChange = { field: string; oldValue: JsonValue; newValue: JsonValue };

const buildUnstorableError = (field: string, value: unknown): Error =>
  new Error(`Cannot record a ${typeof value} value for "${field}"`);

const normalizeMoney = (field: string, value: unknown): string => {
  if (typeof value === "string" || typeof value === "number" || value instanceof Prisma.Decimal) {
    return new Prisma.Decimal(value).toFixed(2);
  }

  throw buildUnstorableError(field, value);
};

const normalize = (field: string, value: unknown): JsonValue => {
  if (value === null || value === undefined) return null;
  if (MONEY_FIELDS.has(field)) return normalizeMoney(field, value);
  if (value instanceof Date) return value.toISOString();
  if (Array.isArray(value)) return value.map((item) => normalize(field, item));
  if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") {
    return value;
  }

  throw buildUnstorableError(field, value);
};

const redact = ({ field, oldValue, newValue }: FieldChange): FieldChange => ({
  field,
  oldValue: oldValue === null ? null : REDACTED_VALUE,
  newValue: newValue === null ? null : REDACTED_VALUE,
});

// `after` is the data being saved, or the saved row if its select has every audited field.
export const buildChanges = (
  entityType: ChangeLogEntity,
  action: ChangeLogAction,
  before: Row | null,
  after: Row | null,
): FieldChange[] => {
  const source = action === ChangeLogAction.DELETE ? before : after;

  return AUDITED_FIELDS[entityType]
    .filter((field) => source?.[field] !== undefined)
    .map((field) => ({
      field,
      oldValue: normalize(field, before?.[field]),
      newValue: normalize(field, after?.[field]),
    }))
    .filter(({ oldValue, newValue }) => !isDeepStrictEqual(oldValue, newValue))
    .map((change) => (REDACTED_FIELDS.has(change.field) ? redact(change) : change));
};
