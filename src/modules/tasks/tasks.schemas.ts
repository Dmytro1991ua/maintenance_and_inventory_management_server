import { z } from "zod";

import { DateInput } from "../../shared/date.schema";
import { MAX_DB_INTEGER } from "../../shared/number.schema";
import { INVENTORY_CATEGORIES } from "../inventory/inventory.constants";

export const TaskCategoryEnum = z.enum(INVENTORY_CATEGORIES);

export const TasksQuerySchema = z
  .object({
    page: z.coerce.number().int().min(1).default(1).openapi({ example: 1 }),
    limit: z.coerce.number().int().min(1).max(100).default(20).openapi({ example: 20 }),
    sortBy: z.enum(["createdAt", "priority", "status", "title"]).default("createdAt"),
    sortOrder: z.enum(["asc", "desc"]).default("desc"),
    search: z.string().optional().openapi({ example: "HVAC" }),
    status: z
      .enum(["OPEN", "IN_PROGRESS", "DONE", "CANCELLED"])
      .optional()
      .openapi({ example: "OPEN" }),
    priority: z.enum(["LOW", "MEDIUM", "HIGH"]).optional().openapi({ example: "HIGH" }),
    category: TaskCategoryEnum.optional().openapi({ example: "HVAC" }),
    assignedTo: z.uuid().optional().openapi({ example: "f47ac10b-58cc-4372-a567-0e02b2c3d479" }),
    overdue: z.stringbool().optional().openapi({ example: true }),
    dueDateFrom: DateInput.optional().openapi({ example: "2026-07-21T00:00:00.000Z" }),
    dueDateTo: DateInput.optional().openapi({ example: "2026-07-27T23:59:59.999Z" }),
    recurringTaskId: z
      .uuid()
      .optional()
      .openapi({ example: "f47ac10b-58cc-4372-a567-0e02b2c3d479" }),
    assetId: z.uuid().optional().openapi({ example: "f47ac10b-58cc-4372-a567-0e02b2c3d479" }),
  })
  .openapi("TasksQuery");

export const CreateTaskSchema = z
  .object({
    title: z
      .string()
      .min(1, { error: "Title is required" })
      .max(200)
      .openapi({ example: "Replace HVAC filter — Building A" }),
    description: z
      .string()
      .max(2000)
      .optional()
      .openapi({ example: "Filter is overdue for replacement." }),
    priority: z.enum(["LOW", "MEDIUM", "HIGH"]).default("MEDIUM").openapi({ example: "MEDIUM" }),
    category: TaskCategoryEnum.optional().openapi({ example: "HVAC" }),
    assignedTo: z
      .uuid({ error: "Invalid user ID" })
      .optional()
      .openapi({ example: "f47ac10b-58cc-4372-a567-0e02b2c3d479" }),
    assetId: z
      .uuid({ error: "Invalid asset ID" })
      .optional()
      .openapi({ example: "f47ac10b-58cc-4372-a567-0e02b2c3d479" }),
    // null means "no due date".
    dueDate: DateInput.nullable().optional().openapi({ example: "2026-07-01T00:00:00.000Z" }),
  })
  .strict()
  .openapi("CreateTaskInput");

export const UpdateTaskSchema = z
  .object({
    title: z.string().min(1).max(200).optional(),
    description: z.string().max(2000).optional(),
    status: z
      .enum(["OPEN", "IN_PROGRESS", "DONE", "CANCELLED"])
      .optional()
      .openapi({ example: "IN_PROGRESS" }),
    priority: z.enum(["LOW", "MEDIUM", "HIGH"]).optional().openapi({ example: "HIGH" }),
    category: TaskCategoryEnum.nullable().optional(),
    assignedTo: z.uuid({ error: "Invalid user ID" }).nullable().optional(),
    assetId: z.uuid({ error: "Invalid asset ID" }).nullable().optional(),
    dueDate: DateInput.nullable().optional(),
  })
  .strict()
  .openapi("UpdateTaskInput");

export const CancelTaskSchema = z
  .object({
    reason: z
      .string()
      .min(1, { error: "Cancellation reason is required" })
      .max(500)
      .openapi({ example: "Equipment was replaced — work no longer needed." }),
  })
  .strict()
  .openapi("CancelTaskInput");

export const CompleteTaskSchema = z
  .object({
    checklist: z
      .array(z.string().min(1))
      .default([])
      .openapi({
        example: ["Unit powered off before work?", "Filter/component replaced or repaired?"],
      }),
    partsUsed: z
      .array(
        z.object({
          inventoryItemId: z.uuid({ error: "Invalid inventory item ID" }),
          quantity: z
            .number()
            .int()
            .min(1, { error: "Quantity must be at least 1" })
            .max(MAX_DB_INTEGER),
        }),
      )
      // Lines are checked one by one, so a repeated item could exceed the stock.
      .refine((parts) => new Set(parts.map((part) => part.inventoryItemId)).size === parts.length, {
        error: "List each inventory item once, with its total quantity",
      })
      .default([])
      .openapi({
        example: [{ inventoryItemId: "f47ac10b-58cc-4372-a567-0e02b2c3d479", quantity: 2 }],
      }),
  })
  .strict()
  .openapi("CompleteTaskInput");

export const TaskIdParamSchema = z.object({
  id: z.uuid({ error: "Invalid task ID" }),
});

// — Response schemas — documentation only ——————————————————————————————————

const PartUsedSchema = z.object({
  id: z.uuid(),
  inventoryItemId: z.uuid(),
  quantity: z.number().int(),
  inventoryItem: z.object({ name: z.string(), serialNumber: z.string() }),
});

export const TaskSchema = z
  .object({
    id: z.uuid(),
    title: z.string(),
    description: z.string().nullable(),
    status: z.enum(["OPEN", "IN_PROGRESS", "DONE", "CANCELLED"]),
    priority: z.enum(["LOW", "MEDIUM", "HIGH"]),
    category: TaskCategoryEnum.nullable(),
    assignedTo: z.uuid().nullable(),
    assignee: z
      .object({
        id: z.uuid(),
        userName: z.string(),
        email: z.email(),
      })
      .nullable(),
    dueDate: z.iso.datetime().nullable(),
    beforePhotoUrl: z.url().nullable(),
    afterPhotoUrl: z.url().nullable(),
    cancellationReason: z.string().nullable(),
    cancelledAt: z.iso.datetime().nullable(),
    cancelledBy: z.uuid().nullable(),
    recurringTaskId: z.uuid().nullable(),
    assetId: z.uuid().nullable(),
    asset: z
      .object({
        id: z.uuid(),
        name: z.string(),
        serialNumber: z.string(),
      })
      .nullable(),
    partsUsed: z.array(PartUsedSchema),
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
  })
  .openapi("Task");

export const TaskResponseSchema = z
  .object({
    success: z.literal(true),
    data: TaskSchema,
  })
  .openapi("TaskResponse");

export const TasksListResponseSchema = z
  .object({
    success: z.literal(true),
    data: z.array(TaskSchema),
    meta: z.object({
      total: z.number(),
      page: z.number(),
      limit: z.number(),
      pages: z.number(),
    }),
  })
  .openapi("TasksListResponse");

export type TasksQuery = z.infer<typeof TasksQuerySchema>;
export type CreateTask = z.infer<typeof CreateTaskSchema>;
export type UpdateTask = z.infer<typeof UpdateTaskSchema>;
export type CompleteTask = z.infer<typeof CompleteTaskSchema>;
export type CancelTask = z.infer<typeof CancelTaskSchema>;
export type TaskIdParam = z.infer<typeof TaskIdParamSchema>;
