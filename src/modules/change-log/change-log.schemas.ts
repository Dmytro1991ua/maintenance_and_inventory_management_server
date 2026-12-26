import { z } from "zod";

import { ChangeLogAction, ChangeLogEntity } from "../../generated/prisma/client";
import { DateInput } from "../../shared/date.schema";
import { endOfDayIfDateOnly } from "../../utils";

const ActionEnum = z.enum(ChangeLogAction);
const EntityEnum = z.enum(ChangeLogEntity);

export const ChangeLogQuerySchema = z
  .object({
    page: z.coerce.number().int().min(1).default(1).openapi({ example: 1 }),
    limit: z.coerce.number().int().min(1).max(100).default(20).openapi({ example: 20 }),
    action: ActionEnum.optional(),
    entityType: EntityEnum.optional(),
    entityId: z.uuid({ error: "Invalid entity ID" }).optional(),
    userId: z.uuid({ error: "Invalid user ID" }).optional(),
    from: DateInput.optional().openapi({ example: "2026-12-01" }),
    // A plain date includes that whole day.
    to: z.preprocess(endOfDayIfDateOnly, DateInput.optional().openapi({ example: "2026-12-31" })),
  })
  .openapi("ChangeLogQuery");

const FieldChangeSchema = z.object({
  field: z.string().openapi({ example: "status" }),
  oldValue: z.unknown().openapi({ example: "OPERATIONAL" }),
  newValue: z.unknown().openapi({ example: "DOWN" }),
});

export const ChangeLogEntrySchema = z
  .object({
    id: z.uuid(),
    action: ActionEnum,
    entityType: EntityEnum,
    entityId: z.string(),
    entityLabel: z.string().nullable().openapi({ example: "Forklift 3" }),
    userId: z.uuid().nullable().openapi({ description: "null = system change or deleted user" }),
    userName: z.string().nullable().openapi({ description: "Name when the change was made" }),
    changes: z.array(FieldChangeSchema),
    createdAt: z.iso.datetime(),
  })
  .openapi("ChangeLogEntry");

export const ChangeLogListResponseSchema = z
  .object({
    success: z.literal(true),
    data: z.array(ChangeLogEntrySchema),
    meta: z.object({
      total: z.number(),
      page: z.number(),
      limit: z.number(),
      pages: z.number(),
    }),
  })
  .openapi("ChangeLogListResponse");

export const ChangeLogFiltersResponseSchema = z
  .object({
    success: z.literal(true),
    data: z.object({
      actions: z.array(ActionEnum),
      entityTypes: z.array(EntityEnum),
      users: z.array(z.object({ id: z.uuid(), userName: z.string() })),
    }),
  })
  .openapi("ChangeLogFiltersResponse");

export type ChangeLogQuery = z.infer<typeof ChangeLogQuerySchema>;
