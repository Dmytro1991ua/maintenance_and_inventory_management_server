import { logger } from "../../config";
import { BadRequestError, ConflictError, ForbiddenError, NotFoundError } from "../../errors";
import {
  NotificationType,
  type Prisma,
  Role,
  type Task,
  TaskStatus,
  UserStatus,
} from "../../generated/prisma/client";
import { emailService } from "../../shared/email.service";
import { storageService } from "../../shared/storage.service";
import { ensureOwner, findOrThrow, isAdminOrManager } from "../../utils";
import { assetsRepository } from "../assets/assets.repository";
import { changeLogRepository } from "../change-log/change-log.repository";
import { checklistTemplatesRepository } from "../checklist-templates/checklist-templates.repository";
import { notificationsService } from "../notifications/notifications.service";
import { usersRepository } from "../users/users.repository";
import {
  ASSET_NOT_FOUND_MESSAGE,
  ASSIGNEE_INACTIVE_MESSAGE,
  ASSIGNEE_NOT_FOUND_MESSAGE,
} from "./tasks.constants";
import { type AssertStockAvailable, tasksRepository } from "./tasks.repository";
import type { CancelTask, CompleteTask, CreateTask, TasksQuery, UpdateTask } from "./tasks.schemas";

const ASSIGNEE_BUSY_MESSAGE = "Technician already has an active task and is not available";

const assertAssigneeAvailable = async (
  userId: string,
  excludeTaskId?: string,
  db?: Prisma.TransactionClient,
): Promise<void> => {
  const activeTask = await tasksRepository.findActiveForUser(userId, excludeTaskId, db);

  if (activeTask) throw new ConflictError(ASSIGNEE_BUSY_MESSAGE);
};

const lockAssignee = (tx: Prisma.TransactionClient, userId: string): Promise<void> =>
  changeLogRepository.lock(tx, "USER", userId, "update");

// Re-checked with the user row locked, so a concurrent assign or deactivate can't slip in.
const lockAssigneeAndAssertAvailable = async (
  tx: Prisma.TransactionClient,
  userId: string,
  excludeTaskId?: string,
): Promise<void> => {
  await lockAssignee(tx, userId);

  const assignee = await usersRepository.findStatus(userId, tx);

  if (!assignee) throw new NotFoundError(ASSIGNEE_NOT_FOUND_MESSAGE);
  if (assignee.status === UserStatus.INACTIVE) throw new ConflictError(ASSIGNEE_INACTIVE_MESSAGE);

  await assertAssigneeAvailable(userId, excludeTaskId, tx);
};

// Run on the locked row, so a concurrent complete or cancel can't slip past.
const assertCanComplete = (task: Pick<Task, "status">): void => {
  if (task.status === TaskStatus.DONE) throw new ConflictError("Task is already completed");
  if (task.status === TaskStatus.CANCELLED) {
    throw new ConflictError("Cannot complete a cancelled task");
  }
};

const assertCanCancel = (task: Pick<Task, "status">): void => {
  if (task.status === TaskStatus.DONE) {
    throw new ConflictError("Cannot cancel a task that is already completed");
  }
  if (task.status === TaskStatus.CANCELLED) throw new ConflictError("Task is already cancelled");
};

const assertStatusCanChange = (task: Pick<Task, "status">): void => {
  if (task.status === TaskStatus.DONE || task.status === TaskStatus.CANCELLED) {
    throw new ConflictError("A completed or cancelled task cannot change status");
  }
};

const assertStockAvailable: AssertStockAvailable = (item, quantity) => {
  if (!item) throw new NotFoundError("An inventory item used on this task no longer exists");

  if (item.quantity < quantity) {
    throw new ConflictError(
      `Insufficient stock for "${item.name}": requested ${quantity}, available ${item.quantity}`,
    );
  }
};

const sendAssignmentEmail = (task: {
  id: string;
  title: string;
  dueDate: Date | null;
  assignee: { email: string } | null;
}): void => {
  if (!task.assignee) return;

  emailService
    .sendTaskAssignment(task.assignee.email, {
      id: task.id,
      title: task.title,
      dueDate: task.dueDate,
    })
    .catch((err) => logger.warn({ err }, "Failed to send task assignment email"));
};

// The assignee must exist, be active and be free.
const assertCanAssign = async (userId: string, excludeTaskId?: string): Promise<void> => {
  const user = await findOrThrow(
    () => usersRepository.findById(userId),
    ASSIGNEE_NOT_FOUND_MESSAGE,
  );

  if (user.status === UserStatus.INACTIVE) throw new ConflictError(ASSIGNEE_INACTIVE_MESSAGE);

  await assertAssigneeAvailable(userId, excludeTaskId);
};

const resolveTaskForCaller = async (
  id: string,
  requestingUser: { id: string; roles: Role[] },
  forbiddenMessage: string,
) => {
  const task = await findOrThrow(() => tasksRepository.findById(id), "Task not found");

  if (!isAdminOrManager(requestingUser.roles)) {
    ensureOwner(task.assignedTo ?? "", requestingUser.id, forbiddenMessage);
  }

  return task;
};

const makeUploadPhotoService =
  (type: "before" | "after") =>
  async (id: string, requestingUser: { id: string; roles: Role[] }, file: Express.Multer.File) => {
    await resolveTaskForCaller(
      id,
      requestingUser,
      "You can only upload photos for tasks assigned to you",
    );

    const url = await storageService.uploadTaskPhoto(id, type, file.buffer, file.mimetype);

    return type === "before"
      ? tasksRepository.setBeforePhoto(id, url)
      : tasksRepository.setAfterPhoto(id, url);
  };

export const tasksService = {
  findAll: async (query: TasksQuery) => {
    return tasksRepository.findAll(query);
  },
  findById: async (id: string) => {
    return findOrThrow(() => tasksRepository.findById(id), "Task not found");
  },
  // Clear 404/409s before any write: a nonexistent assignee or asset id would
  // otherwise reach Postgres as a raw foreign key violation.
  validateCreate: async ({ assignedTo, assetId }: CreateTask): Promise<void> => {
    if (assignedTo) {
      await assertCanAssign(assignedTo);
    }

    if (assetId) {
      await findOrThrow(() => assetsRepository.findById(assetId), ASSET_NOT_FOUND_MESSAGE);
    }
  },
  lockAssignee,
  // Inside the caller's transaction (work order approval); call validateCreate first.
  createInTransaction: async (tx: Prisma.TransactionClient, data: CreateTask) => {
    if (data.assignedTo) await lockAssigneeAndAssertAvailable(tx, data.assignedTo);

    return tasksRepository.createInTransaction(tx, data);
  },
  sendAssignmentEmail,
  // ADMIN + MANAGER only — enforced at route level
  create: async (data: CreateTask) => {
    await tasksService.validateCreate(data);

    const { assignedTo } = data;
    const task = await tasksRepository.create(
      data,
      assignedTo ? (tx) => lockAssigneeAndAssertAvailable(tx, assignedTo) : undefined,
    );

    sendAssignmentEmail(task);

    return task;
  },
  //   ADMIN + MANAGER → can update any field (title, description, status, assignee)
  //   TECHNICIAN      → can only update status on tasks assigned to them
  update: async (id: string, data: UpdateTask, requestingUser: { id: string; roles: Role[] }) => {
    const task = await findOrThrow(() => tasksRepository.findById(id), "Task not found");

    // DONE and CANCELLED are terminal states reachable only via their dedicated endpoints.
    if (data.status === "DONE") {
      throw new BadRequestError("Use POST /tasks/:id/complete to mark a task as done");
    }
    if (data.status === "CANCELLED") {
      throw new BadRequestError("Use POST /tasks/:id/cancel to cancel a task");
    }

    // ADMIN / MANAGER → full access
    if (isAdminOrManager(requestingUser.roles)) {
      const { assignedTo, assetId } = data;

      // Only a new assignee is checked: an inactive current owner doesn't block other edits.
      if (assignedTo) {
        if (assignedTo !== task.assignedTo) {
          await assertCanAssign(assignedTo, id);
        } else {
          await findOrThrow(() => usersRepository.findById(assignedTo), ASSIGNEE_NOT_FOUND_MESSAGE);
        }
      }

      // assetId may be a new link (verify it exists) or null to unlink (skip).
      if (assetId) {
        await findOrThrow(() => assetsRepository.findById(assetId), ASSET_NOT_FOUND_MESSAGE);
      }

      // A new due date or assignee re-arms the due-soon reminder.
      const dueDateChanged =
        data.dueDate !== undefined && data.dueDate?.getTime() !== task.dueDate?.getTime();
      const assigneeChanged = data.assignedTo !== undefined && data.assignedTo !== task.assignedTo;

      const newAssignee = assignedTo && assignedTo !== task.assignedTo ? assignedTo : undefined;
      const updatedTask = await tasksRepository.update(
        id,
        { ...data, ...((dueDateChanged || assigneeChanged) && { reminderSentAt: null }) },
        {
          prepare: newAssignee
            ? (tx) => lockAssigneeAndAssertAvailable(tx, newAssignee, id)
            : undefined,
          assertCanChange: data.status !== undefined ? assertStatusCanChange : undefined,
        },
      );

      if (newAssignee) sendAssignmentEmail(updatedTask);

      return updatedTask;
    }

    // Technician must own the task
    ensureOwner(
      task.assignedTo ?? "",
      requestingUser.id,
      "You can only update tasks assigned to you",
    );

    // Technician must only send status — nothing else
    const keys = Object.keys(data);

    const isOnlyStatusUpdate = keys.length === 1 && keys[0] === "status";

    if (!isOnlyStatusUpdate) {
      throw new ForbiddenError("Technicians can only update task status");
    }

    return tasksRepository.update(id, data, { assertCanChange: assertStatusCanChange });
  },
  uploadBeforePhoto: makeUploadPhotoService("before"),
  uploadAfterPhoto: makeUploadPhotoService("after"),
  complete: async (
    id: string,
    requestingUser: { id: string; roles: Role[] },
    data: CompleteTask,
  ) => {
    const task = await resolveTaskForCaller(
      id,
      requestingUser,
      "You can only complete tasks assigned to you",
    );

    assertCanComplete(task);

    if (!task.afterPhotoUrl) {
      throw new BadRequestError("After photo is required before completing the task");
    }

    // Validate checklist against template if task has a category
    if (task.category) {
      const template = await checklistTemplatesRepository.findByCategory(task.category);

      if (template && template.items.length > 0) {
        const checkedSet = new Set(data.checklist);

        const missing = template.items.filter((item) => !checkedSet.has(item));

        if (missing.length > 0) {
          throw new BadRequestError(`Checklist incomplete. Missing: ${missing.join(", ")}`);
        }
      }
    }

    // The status and each part's stock are checked again on the locked rows.
    return tasksRepository.complete(id, data, {
      assertCanChange: assertCanComplete,
      assertStockAvailable,
    });
  },
  // ADMIN + MANAGER only — enforced at route level
  cancel: async (id: string, requestingUser: { id: string; roles: Role[] }, data: CancelTask) => {
    const task = await findOrThrow(() => tasksRepository.findById(id), "Task not found");

    assertCanCancel(task);

    const cancelledTask = await tasksRepository.cancel(
      id,
      { reason: data.reason, cancelledBy: requestingUser.id },
      assertCanCancel,
    );

    if (task.assignedTo) {
      notificationsService
        .createMany(NotificationType.TASK_CANCELLED, [
          {
            type: NotificationType.TASK_CANCELLED,
            message: `Task "${task.title}" has been cancelled. Reason: ${data.reason}`,
            userId: task.assignedTo,
            relatedEntityId: id,
          },
        ])
        .catch((err) => logger.warn({ err }, "Failed to create task cancellation notification"));
    }

    return cancelledTask;
  },
  delete: async (id: string): Promise<void> => {
    const task = await findOrThrow(() => tasksRepository.findById(id), "Task not found");

    const photosToDelete = [task.beforePhotoUrl, task.afterPhotoUrl].filter(Boolean) as string[];

    await Promise.all(
      photosToDelete.map((url) =>
        storageService
          .deleteTaskPhoto(url)
          .catch((err) => logger.warn({ err }, "Failed to delete task photo from storage")),
      ),
    );

    await tasksRepository.delete(id);
  },
};
