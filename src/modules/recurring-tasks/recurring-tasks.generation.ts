import {
  type InventoryCategory,
  type Prisma,
  type TaskPriority,
  UserStatus,
} from "../../generated/prisma/client";
import { changeLogRepository } from "../change-log/change-log.repository";
import { tasksRepository } from "../tasks/tasks.repository";
import { usersRepository } from "../users/users.repository";

type ScheduleTemplate = {
  id: string;
  title: string;
  description: string | null;
  priority: TaskPriority;
  category: InventoryCategory | null;
  assignedTo: string | null;
  assetId: string | null;
};

// Call before touching the schedule row: user rows go first, as in user
// deactivate and delete, so they can't deadlock.
export const lockScheduleAssignee = async (
  tx: Prisma.TransactionClient,
  schedule: Pick<ScheduleTemplate, "assignedTo">,
): Promise<void> => {
  if (schedule.assignedTo)
    await changeLogRepository.lock(tx, "USER", schedule.assignedTo, "update");
};

/**
 * Creates a schedule's task inside the caller's transaction (shared by the cron and
 * meter firing). If the default assignee is busy or inactive, the task is created
 * unassigned rather than dropped.
 */
export const createScheduledTask = async (
  tx: Prisma.TransactionClient,
  schedule: ScheduleTemplate,
  { dueDate, description }: { dueDate: Date; description?: string },
) => {
  let assignedTo: string | undefined;

  if (schedule.assignedTo) {
    // Locked so a concurrent assignment can't also take this technician.
    await lockScheduleAssignee(tx, schedule);
    const assignee = await usersRepository.findStatus(schedule.assignedTo, tx);
    const available =
      assignee?.status === UserStatus.ACTIVE &&
      !(await tasksRepository.findActiveForUser(schedule.assignedTo, undefined, tx));

    assignedTo = available ? schedule.assignedTo : undefined;
  }

  return tasksRepository.createInTransaction(tx, {
    title: schedule.title,
    description: description ?? schedule.description ?? undefined,
    priority: schedule.priority,
    category: schedule.category ?? undefined,
    assignedTo,
    assetId: schedule.assetId ?? undefined,
    dueDate,
    recurringTaskId: schedule.id,
  });
};
