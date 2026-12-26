import { InventoryCategory, Prisma, TaskPriority, TaskStatus } from "../../generated/prisma/client";
import { normalizeSearch } from "../../utils";
import { ACTIVE_TASK_STATUSES } from "./tasks.constants";

type TasksWhereOptions = {
  search?: string;
  status?: TaskStatus;
  priority?: TaskPriority;
  category?: InventoryCategory;
  assignedTo?: string;
  overdue?: boolean;
  dueDateFrom?: Date;
  dueDateTo?: Date;
  recurringTaskId?: string;
  assetId?: string;
};

export const buildTasksWhere = ({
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
}: TasksWhereOptions): Prisma.TaskWhereInput => {
  const normalizedSearch = normalizeSearch(search);

  const hasDueDateCondition = dueDateFrom || dueDateTo || overdue;
  const dueDateFilter = hasDueDateCondition
    ? {
        ...(dueDateFrom && { gte: dueDateFrom }),
        ...(dueDateTo && { lte: dueDateTo }),
        ...(overdue && { lt: new Date() }),
      }
    : undefined;

  return {
    ...(normalizedSearch && {
      OR: [
        { title: { contains: normalizedSearch, mode: "insensitive" } },
        { description: { contains: normalizedSearch, mode: "insensitive" } },
      ],
    }),
    // Overdue means still open, so it narrows the status filter instead of replacing it.
    ...(overdue
      ? { status: { in: ACTIVE_TASK_STATUSES.filter((active) => !status || active === status) } }
      : status !== undefined && { status }),
    ...(priority !== undefined && { priority }),
    ...(category !== undefined && { category }),
    ...(assignedTo && { assignedTo }),
    ...(dueDateFilter && { dueDate: dueDateFilter }),
    ...(recurringTaskId && { recurringTaskId }),
    ...(assetId && { assetId }),
  };
};
