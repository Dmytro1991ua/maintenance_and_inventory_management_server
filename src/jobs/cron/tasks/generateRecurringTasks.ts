import { logger, prisma } from "../../../config";
import {
  createScheduledTask,
  lockScheduleAssignee,
} from "../../../modules/recurring-tasks/recurring-tasks.generation";
import { recurringTasksRepository } from "../../../modules/recurring-tasks/recurring-tasks.repository";
import { getTimeScheduleSlots } from "../../../modules/recurring-tasks/recurring-tasks.utils";
import { assertNoFailures } from "../runJob";

type DueSchedule = Awaited<ReturnType<typeof recurringTasksRepository.findDue>>[number];

const generateTaskAndAdvance = async (schedule: DueSchedule): Promise<boolean> => {
  const { intervalDays, nextDueAt } = schedule;

  if (!intervalDays || !nextDueAt) return false;

  const { dueDate, followingDueAt } = getTimeScheduleSlots(nextDueAt, intervalDays, new Date());

  return prisma.$transaction(async (tx) => {
    await lockScheduleAssignee(tx, schedule);

    // A run that loses the guarded move creates nothing.
    const isAdvanced = await recurringTasksRepository.advanceNextDueAt(
      schedule.id,
      nextDueAt,
      followingDueAt,
      tx,
    );

    if (!isAdvanced) return false;

    await createScheduledTask(tx, schedule, { dueDate });

    return true;
  });
};

export const generateRecurringTasks = async (): Promise<void> => {
  const due = await recurringTasksRepository.findDue();

  if (!due.length) {
    logger.info({ job: "generateRecurringTasks" }, "no schedules due");
    return;
  }

  let generated = 0;
  let failed = 0;

  // Sequential: each schedule sees the previous one's task; a failure doesn't stop the rest.
  for (const schedule of due) {
    try {
      if (await generateTaskAndAdvance(schedule)) generated++;
    } catch (err) {
      failed++;
      logger.error({ err, scheduleId: schedule.id }, "Failed to generate recurring task");
    }
  }

  assertNoFailures(failed, due.length, "schedules failed to generate");

  logger.info({ job: "generateRecurringTasks", generated }, "completed");
};
