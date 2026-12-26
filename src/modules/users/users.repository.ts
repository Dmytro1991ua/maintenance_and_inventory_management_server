import { prisma } from "../../config";
import { Prisma, Role, TaskStatus, UserStatus } from "../../generated/prisma/client";
import { getSkipValue, getTotalPages, resolveSortField } from "../../utils";
import { CASCADING_DELETE_TRANSACTION } from "../change-log/change-log.constants";
import { changeLogRepository } from "../change-log/change-log.repository";
import { ACTIVE_TASK_STATUSES } from "../tasks/tasks.constants";
import {
  ALLOWED_USERS_ENTITY_SORT_FIELDS,
  USER_ENTITY_DEFAULT_SORT_FIELD,
  USER_SELECT,
} from "./users.constants";
import type { UpdateRoles, UpdateUser, UpdateUserStatus, UsersQuery } from "./users.schemas";

const updateAndRecord = async <S extends Prisma.UserSelect>(
  tx: Prisma.TransactionClient,
  id: string,
  data: Prisma.UserUncheckedUpdateInput,
  select: S,
) => {
  await changeLogRepository.lock(tx, "USER", id, "update");
  const before = await tx.user.findUniqueOrThrow({ where: { id } });
  const user = await tx.user.update({ where: { id }, data, select });

  await changeLogRepository.record(tx, {
    action: "UPDATE",
    entityType: "USER",
    entityId: id,
    entityLabel: before.userName,
    before,
    after: data,
  });

  return user;
};

// Run inside the write's transaction, before it; throws to refuse the write.
type TransactionHook = (tx: Prisma.TransactionClient) => Promise<void>;

export const usersRepository = {
  // Target and every active admin, in id order: two admins removing each other
  // can't both pass. NO KEY UPDATE still lets audit rows reference them.
  lockAdmins: async (tx: Prisma.TransactionClient, userId: string) => {
    const locked = await tx.$queryRaw<{ id: string; isActiveAdmin: boolean }[]>`
      SELECT id, ('ADMIN'::"Role" = ANY(roles) AND status = 'ACTIVE'::"UserStatus") AS "isActiveAdmin"
      FROM users
      WHERE id = ${userId} OR ('ADMIN'::"Role" = ANY(roles) AND status = 'ACTIVE'::"UserStatus")
      ORDER BY id
      FOR NO KEY UPDATE
    `;

    return {
      isTargetActiveAdmin: locked.some((row) => row.id === userId && row.isActiveAdmin),
      otherActiveAdmins: locked.filter((row) => row.id !== userId && row.isActiveAdmin).length,
    };
  },
  findAll: async (query: UsersQuery) => {
    const { page, limit, role, status, available, sortBy, sortOrder } = query;

    // "available" means a free technician, so it adds a role instead of replacing `role`.
    const requiredRoles = [
      ...(role ? [role] : []),
      ...(available === true ? [Role.TECHNICIAN] : []),
    ];
    const where: Prisma.UserWhereInput = {
      ...(requiredRoles.length > 0 ? { roles: { hasEvery: requiredRoles } } : {}),
      ...(status ? { status } : {}),
      ...(available === true ? { tasks: { none: { status: { in: ACTIVE_TASK_STATUSES } } } } : {}),
    };

    const field = resolveSortField(
      sortBy,
      ALLOWED_USERS_ENTITY_SORT_FIELDS,
      USER_ENTITY_DEFAULT_SORT_FIELD,
    );

    const [total, users] = await Promise.all([
      prisma.user.count({ where }),
      prisma.user.findMany({
        where,
        select: USER_SELECT,
        orderBy: { [field]: sortOrder },
        skip: getSkipValue(page, limit),
        take: limit,
      }),
    ]);

    return {
      data: users,
      meta: {
        total,
        page,
        limit,
        pages: getTotalPages(total, limit),
      },
    };
  },
  findById: (id: string) =>
    prisma.user.findUnique({
      where: { id },
      select: USER_SELECT,
    }),
  findStatus: (id: string, db: Prisma.TransactionClient = prisma) =>
    db.user.findUnique({ where: { id }, select: { status: true } }),
  findHourlyRate: async (id: string) =>
    (await prisma.user.findUnique({ where: { id }, select: { hourlyRate: true } }))?.hourlyRate ??
    null,
  updateHourlyRate: (id: string, hourlyRate: string | null) =>
    prisma.$transaction((tx) =>
      updateAndRecord(tx, id, { hourlyRate }, { id: true, userName: true, hourlyRate: true }),
    ),
  // What the auth middleware needs on every request.
  findAuthState: (id: string) =>
    prisma.user.findUnique({
      where: { id },
      select: { userName: true, roles: true, status: true },
    }),
  // Used by system jobs to find recipients for broadcast-style notifications
  // (e.g. notify every MANAGER/ADMIN about a low-stock item).
  findByRoles: (roles: Role[]) =>
    prisma.user.findMany({
      where: { roles: { hasSome: roles } },
      select: { id: true },
    }),
  // Single DB call instead of two sequential findUnique calls.
  // excludeId prevents false positives when the user updates their own fields.
  //
  // Note: service-level conflict checks are UX optimization only.
  // The real enforcement is the UNIQUE constraint in the DB schema —
  // that prevents race conditions where two requests pass the check simultaneously.
  findConflicts: async ({
    email,
    userName,
    excludeId,
  }: {
    email?: string;
    userName?: string;
    excludeId?: string;
  }) => {
    const [emailConflict, userNameConflict] = await Promise.all([
      email
        ? prisma.user.findFirst({
            where: { email, NOT: excludeId ? { id: excludeId } : undefined },
            select: { id: true },
          })
        : null,

      userName
        ? prisma.user.findFirst({
            where: { userName, NOT: excludeId ? { id: excludeId } : undefined },
            select: { id: true },
          })
        : null,
    ]);

    return {
      email: !!emailConflict,
      userName: !!userNameConflict,
    };
  },
  update: (id: string, data: UpdateUser) =>
    prisma.$transaction((tx) => updateAndRecord(tx, id, data, USER_SELECT)),
  updateRoles: (id: string, data: UpdateRoles, prepare?: TransactionHook) =>
    prisma.$transaction(async (tx) => {
      await prepare?.(tx);

      return updateAndRecord(tx, id, { roles: data.roles }, USER_SELECT);
    }),
  updateStatus: (id: string, data: UpdateUserStatus) =>
    prisma.$transaction((tx) => updateAndRecord(tx, id, { status: data.status }, USER_SELECT)),
  // Deactivates and releases their open tasks (in-progress ones reopen) and schedule assignments.
  deactivate: (id: string, prepare?: TransactionHook) =>
    prisma.$transaction(async (tx) => {
      await prepare?.(tx);
      // User first, then their tasks: the order a delete takes, so the two can't deadlock.
      await changeLogRepository.lock(tx, "USER", id, "update");

      const select = { id: true, title: true };
      const released = await tx.task.updateManyAndReturn({
        where: { assignedTo: id, status: TaskStatus.IN_PROGRESS },
        data: { assignedTo: null, status: TaskStatus.OPEN },
        select,
      });
      const unassigned = await tx.task.updateManyAndReturn({
        where: { assignedTo: id, status: TaskStatus.OPEN },
        data: { assignedTo: null },
        select,
      });
      const schedules = await tx.recurringTask.updateManyAndReturn({
        where: { assignedTo: id },
        data: { assignedTo: null },
        select,
      });

      await changeLogRepository.recordEach(tx, "TASK", released, {
        before: { assignedTo: id, status: TaskStatus.IN_PROGRESS },
        after: { assignedTo: null, status: TaskStatus.OPEN },
      });
      await changeLogRepository.recordEach(tx, "TASK", unassigned, {
        before: { assignedTo: id },
        after: { assignedTo: null },
      });
      await changeLogRepository.recordEach(tx, "RECURRING_TASK", schedules, {
        before: { assignedTo: id },
        after: { assignedTo: null },
      });

      return updateAndRecord(tx, id, { status: UserStatus.INACTIVE }, USER_SELECT);
    }),
  updateAvatar: (id: string, avatarUrl: string) =>
    prisma.user.update({
      where: { id },
      data: { avatarUrl },
      select: USER_SELECT,
    }),
  findByIdWithPassword: (id: string) =>
    prisma.user.findUnique({
      where: { id },
      select: { id: true, password: true },
    }),
  updatePassword: (id: string, hashedPassword: string) =>
    prisma.$transaction((tx) => updateAndRecord(tx, id, { password: hashedPassword }, USER_SELECT)),
  findNotificationPreferences: (id: string) =>
    prisma.user.findUnique({
      where: { id },
      select: { notificationPreferences: true },
    }),
  // Batch fetch for the recipient filter in notificationsService.createMany
  findPreferencesByIds: (ids: string[]) =>
    prisma.user.findMany({
      where: { id: { in: ids } },
      select: { id: true, status: true, notificationPreferences: true },
    }),
  updateNotificationPreferences: (id: string, preferences: Record<string, boolean>) =>
    prisma.user.update({
      where: { id },
      data: { notificationPreferences: preferences },
      select: { notificationPreferences: true },
    }),
  delete: (id: string, prepare?: TransactionHook): Promise<void> =>
    prisma.$transaction(async (tx) => {
      await prepare?.(tx);
      await changeLogRepository.lock(tx, "USER", id, "delete");
      const before = await tx.user.findUniqueOrThrow({ where: { id } });
      await changeLogRepository.lockReferencing(tx, "tasksAssignedTo", id);
      await changeLogRepository.lockReferencing(tx, "schedulesAssignedTo", id);
      await changeLogRepository.lockReferencing(tx, "timeEntriesOfUser", id);
      const select = { id: true, title: true };
      // Their in-progress work goes back to OPEN; nobody is working on it anymore.
      const reopened = await tx.task.updateManyAndReturn({
        where: { assignedTo: id, status: TaskStatus.IN_PROGRESS },
        data: { status: TaskStatus.OPEN },
        select,
      });

      await changeLogRepository.recordEach(tx, "TASK", reopened, {
        before: { status: TaskStatus.IN_PROGRESS },
        after: { status: TaskStatus.OPEN },
      });
      // The database clears these itself, so read them while they still point here.
      const tasks = await tx.task.findMany({ where: { assignedTo: id }, select });
      const schedules = await tx.recurringTask.findMany({ where: { assignedTo: id }, select });
      const timeEntries = await tx.taskTimeEntry.findMany({
        where: { userId: id },
        select: { id: true, task: { select: { title: true } } },
      });
      const unassigned = { before: { assignedTo: id }, after: { assignedTo: null } };

      await changeLogRepository.recordEach(tx, "TASK", tasks, unassigned);
      await changeLogRepository.recordEach(tx, "RECURRING_TASK", schedules, unassigned);
      await changeLogRepository.recordEach(
        tx,
        "TASK_TIME_ENTRY",
        timeEntries.map((entry) => ({ id: entry.id, title: entry.task.title })),
        { before: { userId: id }, after: { userId: null } },
      );
      await changeLogRepository.record(tx, {
        action: "DELETE",
        entityType: "USER",
        entityId: id,
        entityLabel: before.userName,
        before,
      });
      await tx.user.delete({ where: { id } });
    }, CASCADING_DELETE_TRANSACTION),
};
