import { prisma } from "../../config";
import { AssetStatus, Prisma, ScheduleTrigger } from "../../generated/prisma/client";
import { getSkipValue, getTotalPages } from "../../utils";
import { changeLogRepository } from "../change-log/change-log.repository";
import {
  METER_DUE_SOON_PERCENT,
  METER_SCHEDULE_SELECT,
  RECURRING_TASK_SELECT,
} from "./recurring-tasks.constants";
import type {
  CreateMeterRecurringTask,
  CreateTimeRecurringTask,
  RecurringTasksQuery,
  UpdateRecurringTask,
} from "./recurring-tasks.schemas";

type ScheduleOwner = { createdBy: string };

// A retired asset gets no more scheduled work; schedules with no asset still run.
const NOT_ON_RETIRED_ASSET = {
  OR: [{ assetId: null }, { asset: { status: { not: AssetStatus.RETIRED } } }],
} satisfies Prisma.RecurringTaskWhereInput;

const createAndRecord = (data: Prisma.RecurringTaskUncheckedCreateInput) =>
  prisma.$transaction(async (tx) => {
    const schedule = await tx.recurringTask.create({ data, select: RECURRING_TASK_SELECT });

    await changeLogRepository.record(tx, {
      action: "CREATE",
      entityType: "RECURRING_TASK",
      entityId: schedule.id,
      entityLabel: schedule.title,
      after: schedule,
    });

    return schedule;
  });

const updateAndRecord = (id: string, data: Prisma.RecurringTaskUncheckedUpdateInput) =>
  prisma.$transaction(async (tx) => {
    await changeLogRepository.lock(tx, "RECURRING_TASK", id, "update");
    const before = await tx.recurringTask.findUniqueOrThrow({ where: { id } });
    const schedule = await tx.recurringTask.update({
      where: { id },
      data,
      select: RECURRING_TASK_SELECT,
    });

    await changeLogRepository.record(tx, {
      action: "UPDATE",
      entityType: "RECURRING_TASK",
      entityId: id,
      entityLabel: schedule.title,
      before,
      after: schedule,
    });

    return schedule;
  });

export const recurringTasksRepository = {
  findAll: async ({ page, limit, isActive }: RecurringTasksQuery) => {
    const skip = getSkipValue(page, limit);

    const where = isActive !== undefined ? { isActive } : {};

    const [total, items] = await Promise.all([
      prisma.recurringTask.count({ where }),
      prisma.recurringTask.findMany({
        where,
        select: RECURRING_TASK_SELECT,
        orderBy: { createdAt: "desc" },
        skip,
        take: limit,
      }),
    ]);

    return { data: items, meta: { total, page, limit, pages: getTotalPages(total, limit) } };
  },
  findById: async (id: string) =>
    prisma.recurringTask.findUnique({ where: { id }, select: RECURRING_TASK_SELECT }),
  findDue: async () =>
    prisma.recurringTask.findMany({
      where: {
        isActive: true,
        triggerType: ScheduleTrigger.TIME,
        nextDueAt: { lte: new Date() },
        ...NOT_ON_RETIRED_ASSET,
      },
      select: RECURRING_TASK_SELECT,
    }),
  findActiveMeterSchedules: async (meterId?: string) =>
    prisma.recurringTask.findMany({
      where: {
        isActive: true,
        triggerType: ScheduleTrigger.METER,
        ...(meterId && { meterId }),
        ...NOT_ON_RETIRED_ASSET,
      },
      select: METER_SCHEDULE_SELECT,
    }),
  // Active meter schedules inside the due-soon window but not yet at the threshold,
  // not yet reminded for this threshold. bigint: readings times 100 overflow a 32-bit int.
  findMeterSchedulesDueSoon: async () =>
    prisma.$queryRaw<
      {
        id: string;
        title: string;
        nextDueReading: number;
        meterName: string;
        unit: string;
        currentReading: number;
      }[]
    >`
      SELECT rt.id, rt.title, rt."nextDueReading", m.name AS "meterName", m.unit, m."currentReading"
      FROM recurring_tasks rt
      JOIN meters m ON m.id = rt."meterId"
      WHERE rt."isActive"
        AND rt."triggerType" = 'METER'
        AND rt."nextDueReading" > m."currentReading"
        AND (rt."nextDueReading" - m."currentReading")::bigint * 100
            <= rt."intervalReading"::bigint * ${METER_DUE_SOON_PERCENT}
        AND rt."reminderSentForReading" IS DISTINCT FROM rt."nextDueReading"
        AND NOT EXISTS (
          SELECT 1 FROM assets a WHERE a.id = rt."assetId" AND a.status = 'RETIRED'::"AssetStatus"
        )
      ORDER BY rt.title
    `,
  // Guarded on the threshold, so a firing in between doesn't mark the new one.
  markMeterReminded: async (id: string, threshold: number): Promise<void> => {
    await prisma.recurringTask.updateMany({
      where: { id, nextDueReading: threshold },
      data: { reminderSentForReading: threshold },
    });
  },
  countByMeter: async (meterId: string): Promise<number> =>
    prisma.recurringTask.count({ where: { meterId } }),
  create: (data: CreateTimeRecurringTask & ScheduleOwner) =>
    createAndRecord({
      title: data.title,
      description: data.description,
      priority: data.priority,
      category: data.category,
      assignedTo: data.assignedTo,
      assetId: data.assetId,
      triggerType: ScheduleTrigger.TIME,
      intervalDays: data.intervalDays,
      nextDueAt: data.firstDueAt,
      createdBy: data.createdBy,
    }),
  createMeterBased: (
    data: Omit<CreateMeterRecurringTask, "firstDueReading"> &
      ScheduleOwner & { assetId: string; firstDueReading: number },
  ) =>
    createAndRecord({
      title: data.title,
      description: data.description,
      priority: data.priority,
      category: data.category,
      assignedTo: data.assignedTo,
      assetId: data.assetId,
      triggerType: ScheduleTrigger.METER,
      meterId: data.meterId,
      intervalReading: data.intervalReading,
      firstDueReading: data.firstDueReading,
      nextDueReading: data.firstDueReading,
      createdBy: data.createdBy,
    }),
  update: (id: string, data: UpdateRecurringTask) => updateAndRecord(id, data),
  setActive: (id: string, isActive: boolean) => updateAndRecord(id, { isActive }),
  // Guarded on the due date it read: of two overlapping runs only one wins.
  advanceNextDueAt: async (
    id: string,
    currentNextDueAt: Date,
    nextDueAt: Date,
    db: Prisma.TransactionClient = prisma,
  ): Promise<boolean> => {
    const { count } = await db.recurringTask.updateMany({
      where: { id, isActive: true, nextDueAt: currentNextDueAt },
      data: { nextDueAt },
    });

    return count > 0;
  },
  delete: (id: string): Promise<void> =>
    prisma.$transaction(async (tx) => {
      await changeLogRepository.lock(tx, "RECURRING_TASK", id, "delete");
      const before = await tx.recurringTask.findUniqueOrThrow({ where: { id } });

      await tx.recurringTask.delete({ where: { id } });
      await changeLogRepository.record(tx, {
        action: "DELETE",
        entityType: "RECURRING_TASK",
        entityId: id,
        entityLabel: before.title,
        before,
      });
    }),
};
