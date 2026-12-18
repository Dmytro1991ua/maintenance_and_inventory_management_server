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
  ] satisfies Prisma.AssetScalarFieldEnum[],
  ASSET_DOWNTIME: [
    "assetId",
    "reason",
    "startedAt",
    "endedAt",
    "note",
    "taskId",
  ] satisfies Prisma.AssetDowntimeScalarFieldEnum[],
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
  ] satisfies Prisma.TaskScalarFieldEnum[],
  TASK_TIME_ENTRY: [
    "taskId",
    "userId",
    "minutes",
    "workedOn",
    "note",
    "hourlyRate",
  ] satisfies Prisma.TaskTimeEntryScalarFieldEnum[],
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
  ] satisfies Prisma.RecurringTaskScalarFieldEnum[],
  USER: [
    "userName",
    "email",
    "roles",
    "status",
    "hourlyRate",
    "password",
  ] satisfies Prisma.UserScalarFieldEnum[],
  INVENTORY_ITEM: [
    "name",
    "serialNumber",
    "category",
    "quantity",
    "minStockLevel",
    "reorderPoint",
    "reorderQuantity",
    "supplierId",
    "unitCost",
  ] satisfies Prisma.InventoryItemScalarFieldEnum[],
  SUPPLIER: [
    "name",
    "contactName",
    "phone",
    "email",
    "notes",
    "isActive",
  ] satisfies Prisma.SupplierScalarFieldEnum[],
};

// A delete records every row it erases or unlinks, so its time grows with the history.
export const CASCADING_DELETE_TRANSACTION = { timeout: 30_000 };

export const MONEY_FIELDS: ReadonlySet<string> = new Set(["unitCost", "hourlyRate"]);

export const REDACTED_FIELDS: ReadonlySet<string> = new Set(["password"]);
export const REDACTED_VALUE = "[hidden]";
