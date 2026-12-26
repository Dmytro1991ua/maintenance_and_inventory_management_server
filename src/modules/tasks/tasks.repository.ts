import { prisma } from "../../config";
import { type InventoryItem, Prisma, type Task, TaskStatus } from "../../generated/prisma/client";
import { addDays, getSkipValue, getTotalPages, resolveSortField } from "../../utils";
import { CASCADING_DELETE_TRANSACTION } from "../change-log/change-log.constants";
import { changeLogRepository } from "../change-log/change-log.repository";
import {
  ACTIVE_TASK_STATUSES,
  TASK_ENTITY_ALLOWED_SORT_FIELDS,
  TASK_ENTITY_DEFAULT_SORT_FIELD,
  TASK_SELECT,
} from "./tasks.constants";
import type { CompleteTask, CreateTask, TasksQuery, UpdateTask } from "./tasks.schemas";
import { buildTasksWhere } from "./tasks.utils";

type CreateTaskInput = CreateTask & { recurringTaskId?: string };

// `prepare` runs before the task row is locked (user rows go first, so no
// deadlock with user delete/deactivate); `assertCanChange` runs on the locked row.
type TransactionHook = (tx: Prisma.TransactionClient) => Promise<void>;
type TaskGuards = {
  prepare?: TransactionHook;
  assertCanChange?: (task: Task) => void;
};

// Throws to refuse using `quantity` of `item` (null when it no longer exists).
export type AssertStockAvailable = (
  item: InventoryItem | null,
  quantity: number,
) => asserts item is InventoryItem;

const createAndRecord = async (tx: Prisma.TransactionClient, data: CreateTaskInput) => {
  const task = await tx.task.create({ data, select: TASK_SELECT });

  await changeLogRepository.record(tx, {
    action: "CREATE",
    entityType: "TASK",
    entityId: task.id,
    entityLabel: task.title,
    after: task,
  });

  return task;
};

// Locks the task so the guards see the state the write will change.
const lockForUpdate = async (
  tx: Prisma.TransactionClient,
  id: string,
  { prepare, assertCanChange }: TaskGuards = {},
): Promise<Task> => {
  await prepare?.(tx);
  await changeLogRepository.lock(tx, "TASK", id, "update");
  const before = await tx.task.findUniqueOrThrow({ where: { id } });

  assertCanChange?.(before);

  return before;
};

const writeAndRecord = async (
  tx: Prisma.TransactionClient,
  before: Task,
  data: Prisma.TaskUncheckedUpdateInput,
) => {
  const { id } = before;
  const task = await tx.task.update({ where: { id }, data, select: TASK_SELECT });

  await changeLogRepository.record(tx, {
    action: "UPDATE",
    entityType: "TASK",
    entityId: id,
    entityLabel: task.title,
    before,
    after: data,
  });

  return task;
};

const updateAndRecord = async (
  tx: Prisma.TransactionClient,
  id: string,
  data: Prisma.TaskUncheckedUpdateInput,
  guards?: TaskGuards,
) => writeAndRecord(tx, await lockForUpdate(tx, id, guards), data);

// Under the item's row lock, so concurrent completions can't go below zero.
const consumeStock = async (
  tx: Prisma.TransactionClient,
  { inventoryItemId, quantity }: CompleteTask["partsUsed"][number],
  assertStockAvailable: AssertStockAvailable,
): Promise<void> => {
  await changeLogRepository.lock(tx, "INVENTORY_ITEM", inventoryItemId, "update");
  const before = await tx.inventoryItem.findUnique({ where: { id: inventoryItemId } });

  assertStockAvailable(before, quantity);

  const after = await tx.inventoryItem.update({
    where: { id: inventoryItemId },
    data: { quantity: { decrement: quantity } },
    select: { quantity: true },
  });

  await changeLogRepository.record(tx, {
    action: "UPDATE",
    entityType: "INVENTORY_ITEM",
    entityId: inventoryItemId,
    entityLabel: before.name,
    before,
    after,
  });
};

export const tasksRepository = {
  findAll: async (query: TasksQuery) => {
    const {
      page,
      limit,
      sortBy,
      sortOrder,
      search,
      status,
      priority,
      category,
      assignedTo,
      overdue,
      dueDateFrom,
      dueDateTo,
      recurringTaskId,
      assetId,
    } = query;

    const field = resolveSortField(
      sortBy,
      TASK_ENTITY_ALLOWED_SORT_FIELDS,
      TASK_ENTITY_DEFAULT_SORT_FIELD,
    );
    const skip = getSkipValue(page, limit);
    const where = buildTasksWhere({
      search,
      status,
      priority,
      category,
      assignedTo,
      overdue,
      dueDateFrom,
      dueDateTo,
      recurringTaskId,
      assetId,
    });

    const [total, tasks] = await Promise.all([
      prisma.task.count({ where }),
      prisma.task.findMany({
        where,
        select: TASK_SELECT,
        orderBy: { [field]: sortOrder },
        skip,
        take: limit,
      }),
    ]);

    return {
      data: tasks,
      meta: { total, page, limit, pages: getTotalPages(total, limit) },
    };
  },
  findById: async (id: string) =>
    prisma.task.findUnique({
      where: { id },
      select: TASK_SELECT,
    }),
  findIdById: (id: string) => prisma.task.findUnique({ where: { id }, select: { id: true } }),
  findOverdue: async () =>
    prisma.task.findMany({
      where: {
        dueDate: { lt: new Date() },
        status: { notIn: [TaskStatus.DONE, TaskStatus.CANCELLED] },
      },
      select: TASK_SELECT,
    }),
  // Tasks coming due within the lead window that haven't been reminded yet.
  // "Due soon" = due between now and now+leadDays, still open, has an assignee,
  // and no reminder sent yet (reminderSentAt guards against daily re-sends).
  findDueSoon: async (leadDays: number) => {
    const now = new Date();
    const windowEnd = addDays(now, leadDays);

    return prisma.task.findMany({
      where: {
        dueDate: { gte: now, lte: windowEnd },
        status: { notIn: [TaskStatus.DONE, TaskStatus.CANCELLED] },
        assignedTo: { not: null },
        reminderSentAt: null,
      },
      select: TASK_SELECT,
    });
  },
  markReminded: async (ids: string[]): Promise<void> => {
    await prisma.task.updateMany({
      where: { id: { in: ids } },
      data: { reminderSentAt: new Date() },
    });
  },
  create: (data: CreateTask, prepare?: TransactionHook) =>
    prisma.$transaction(async (tx) => {
      await prepare?.(tx);

      return createAndRecord(tx, data);
    }),
  createInTransaction: (tx: Prisma.TransactionClient, data: CreateTaskInput) =>
    createAndRecord(tx, data),
  // `reminderSentAt` is an internal field (not part of UpdateTask): the service
  // resets it to null when a task is rescheduled, re-arming the due-soon reminder.
  update: (id: string, data: UpdateTask & { reminderSentAt?: Date | null }, guards?: TaskGuards) =>
    prisma.$transaction((tx) => updateAndRecord(tx, id, data, guards)),
  setBeforePhoto: async (id: string, beforePhotoUrl: string) =>
    prisma.task.update({
      where: { id },
      data: { beforePhotoUrl },
      select: TASK_SELECT,
    }),
  setAfterPhoto: async (id: string, afterPhotoUrl: string) =>
    prisma.task.update({
      where: { id },
      data: { afterPhotoUrl },
      select: TASK_SELECT,
    }),
  complete: async (
    id: string,
    { partsUsed }: CompleteTask,
    guards: { assertCanChange: (task: Task) => void; assertStockAvailable: AssertStockAvailable },
  ) =>
    prisma.$transaction(async (tx) => {
      const before = await lockForUpdate(tx, id, { assertCanChange: guards.assertCanChange });

      if (partsUsed.length > 0) {
        // Items are locked in id order, so two completions sharing parts can't deadlock.
        const partsInLockOrder = [...partsUsed].sort((a, b) =>
          a.inventoryItemId.localeCompare(b.inventoryItemId),
        );

        for (const part of partsInLockOrder) {
          await consumeStock(tx, part, guards.assertStockAvailable);
        }

        await tx.taskPartUsage.createMany({
          data: partsUsed.map(({ inventoryItemId, quantity }) => ({
            taskId: id,
            inventoryItemId,
            quantity,
          })),
        });
      }

      return writeAndRecord(tx, before, { status: TaskStatus.DONE, completedAt: new Date() });
    }),
  cancel: (
    id: string,
    { reason, cancelledBy }: { reason: string; cancelledBy: string },
    assertCanChange: (task: Task) => void,
  ) =>
    prisma.$transaction((tx) =>
      updateAndRecord(
        tx,
        id,
        {
          status: TaskStatus.CANCELLED,
          cancellationReason: reason,
          cancelledAt: new Date(),
          cancelledBy,
        },
        { assertCanChange },
      ),
    ),
  findActiveForUser: async (
    userId: string,
    excludeTaskId?: string,
    db: Prisma.TransactionClient = prisma,
  ) =>
    db.task.findFirst({
      where: {
        assignedTo: userId,
        status: { in: ACTIVE_TASK_STATUSES },
        ...(excludeTaskId ? { id: { not: excludeTaskId } } : {}),
      },
      select: { id: true },
    }),
  delete: (id: string): Promise<void> =>
    prisma.$transaction(async (tx) => {
      await changeLogRepository.lock(tx, "TASK", id, "delete");
      const before = await tx.task.findUniqueOrThrow({ where: { id } });
      await changeLogRepository.lockReferencing(tx, "timeEntriesOfTask", id);
      await changeLogRepository.lockReferencing(tx, "downtimesOfTask", id);
      // The database erases or unlinks these itself, so read them while they still point here.
      const timeEntries = await tx.taskTimeEntry.findMany({ where: { taskId: id } });
      const downtimes = await tx.assetDowntime.findMany({
        where: { taskId: id },
        select: { id: true, asset: { select: { name: true } } },
      });

      await tx.task.delete({ where: { id } });
      await changeLogRepository.record(tx, {
        action: "DELETE",
        entityType: "TASK",
        entityId: id,
        entityLabel: before.title,
        before,
      });

      await changeLogRepository.recordMany(
        tx,
        timeEntries.map((entry) => ({
          action: "DELETE",
          entityType: "TASK_TIME_ENTRY",
          entityId: entry.id,
          entityLabel: before.title,
          before: entry,
        })),
      );

      await changeLogRepository.recordEach(
        tx,
        "ASSET_DOWNTIME",
        downtimes.map((downtime) => ({ id: downtime.id, title: downtime.asset.name })),
        { before: { taskId: id }, after: { taskId: null } },
      );
    }, CASCADING_DELETE_TRANSACTION),
};
