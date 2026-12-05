import type { ChangeLogEntity, Prisma } from "../../generated/prisma/client";

export const CHANGE_LOG_SELECT = {
  id: true,
  action: true,
  entityType: true,
  entityId: true,
  entityLabel: true,
  userId: true,
  userName: true,
  changes: true,
  createdAt: true,
} satisfies Prisma.ChangeLogSelect;

export const CHANGE_LOG_RANGE_MESSAGE = "`from` must be on or before `to`";

export const AUDITED_FIELDS: Record<ChangeLogEntity, readonly string[]> = {
  ASSET: [
    "name",
    "serialNumber",
    "category",
    "location",
    "status",
    "manufacturer",
    "model",
    "installDate",
    "warrantyExpiresAt",
  ],
  ASSET_DOWNTIME: ["assetId", "reason", "startedAt", "endedAt", "note", "taskId"],
  TASK: [
    "title",
    "description",
    "status",
    "priority",
    "category",
    "assignedTo",
    "dueDate",
    "assetId",
    "cancellationReason",
  ],
  TASK_TIME_ENTRY: ["taskId", "userId", "minutes", "workedOn", "note", "hourlyRate"],
  RECURRING_TASK: [
    "title",
    "description",
    "priority",
    "category",
    "assignedTo",
    "triggerType",
    "intervalDays",
    "nextDueAt",
    "meterId",
    "intervalReading",
    "firstDueReading",
    "assetId",
    "isActive",
  ],
  USER: ["userName", "email", "roles", "status", "hourlyRate", "password"],
  INVENTORY_ITEM: [
    "name",
    "serialNumber",
    "category",
    "quantity",
    "minStockLevel",
    "reorderPoint",
    "reorderQuantity",
    "supplier",
    "unitCost",
  ],
};

export const MONEY_FIELDS: ReadonlySet<string> = new Set(["unitCost", "hourlyRate"]);

export const REDACTED_FIELDS: ReadonlySet<string> = new Set(["password"]);
export const REDACTED_VALUE = "[hidden]";
