import { prisma } from "../../config";
import type { ChangeLogAction, Prisma } from "../../generated/prisma/client";
import { changeLogRepository } from "../change-log/change-log.repository";
import { TIME_ENTRY_SELECT } from "./task-time-entries.constants";

const recordEntry = async (
  tx: Prisma.TransactionClient,
  action: ChangeLogAction,
  entry: { id: string; taskId: string },
  rows: { before?: Record<string, unknown>; after?: Record<string, unknown> },
) => {
  const task = await tx.task.findUnique({ where: { id: entry.taskId }, select: { title: true } });

  await changeLogRepository.record(tx, {
    action,
    entityType: "TASK_TIME_ENTRY",
    entityId: entry.id,
    entityLabel: task?.title,
    ...rows,
  });
};

export const taskTimeEntriesRepository = {
  findAllByTaskId: (taskId: string) =>
    prisma.taskTimeEntry.findMany({
      where: { taskId },
      select: TIME_ENTRY_SELECT,
      orderBy: [{ workedOn: "asc" }, { createdAt: "asc" }],
    }),

  findById: (id: string) =>
    prisma.taskTimeEntry.findUnique({ where: { id }, select: TIME_ENTRY_SELECT }),

  create: (data: {
    taskId: string;
    userId: string;
    minutes: number;
    workedOn: Date;
    note?: string;
    hourlyRate: Prisma.Decimal | null;
  }) =>
    prisma.$transaction(async (tx) => {
      const entry = await tx.taskTimeEntry.create({ data, select: TIME_ENTRY_SELECT });

      await recordEntry(tx, "CREATE", entry, { after: { ...entry, userId: data.userId } });

      return entry;
    }),

  delete: (id: string): Promise<void> =>
    prisma.$transaction(async (tx) => {
      const deleted = await tx.taskTimeEntry.delete({ where: { id } });

      await recordEntry(tx, "DELETE", deleted, { before: deleted });
    }),
};
