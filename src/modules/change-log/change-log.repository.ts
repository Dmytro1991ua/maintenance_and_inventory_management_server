import { prisma } from "../../config";
import { type ChangeLogAction, type ChangeLogEntity, Prisma } from "../../generated/prisma/client";
import { getSkipValue, getTotalPages } from "../../utils";
import { CHANGE_LOG_SELECT } from "./change-log.constants";
import { type CurrentUser, currentUser } from "./change-log.context";
import type { ChangeLogQuery } from "./change-log.schemas";
import { buildChanges } from "./change-log.utils";

type Row = Record<string, unknown>;

const LOCKABLE_TABLES = {
  ASSET: Prisma.sql`assets`,
  TASK: Prisma.sql`tasks`,
  RECURRING_TASK: Prisma.sql`recurring_tasks`,
  USER: Prisma.sql`users`,
  INVENTORY_ITEM: Prisma.sql`inventory_items`,
  SUPPLIER: Prisma.sql`suppliers`,
};

// Rows that point at a record, by the column that does the pointing.
const REFERENCES = {
  tasksAssignedTo: Prisma.sql`tasks WHERE "assignedTo"`,
  schedulesAssignedTo: Prisma.sql`recurring_tasks WHERE "assignedTo"`,
  timeEntriesOfUser: Prisma.sql`task_time_entries WHERE "userId"`,
  tasksOfAsset: Prisma.sql`tasks WHERE "assetId"`,
  schedulesOfAsset: Prisma.sql`recurring_tasks WHERE "assetId"`,
  timeEntriesOfTask: Prisma.sql`task_time_entries WHERE "taskId"`,
  downtimesOfTask: Prisma.sql`asset_downtimes WHERE "taskId"`,
};

type RecordInput = {
  action: ChangeLogAction;
  entityType: ChangeLogEntity;
  entityId: string;
  // Name when changed; survives rename and delete.
  entityLabel?: string | null;
  before?: Row | null;
  after?: Row | null;
  user?: CurrentUser | null;
};

export const changeLogRepository = {
  findAll: async ({ page, limit, from, to, ...filters }: ChangeLogQuery) => {
    const where: Prisma.ChangeLogWhereInput = { ...filters, createdAt: { gte: from, lte: to } };

    const [total, data] = await Promise.all([
      prisma.changeLog.count({ where }),
      prisma.changeLog.findMany({
        where,
        select: CHANGE_LOG_SELECT,
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        skip: getSkipValue(page, limit),
        take: limit,
      }),
    ]);

    return { data, meta: { total, page, limit, pages: getTotalPages(total, limit) } };
  },
  findFilterOptions: async () => {
    const [actions, entityTypes, users] = await Promise.all([
      prisma.changeLog.groupBy({ by: ["action"], orderBy: { action: "asc" } }),
      prisma.changeLog.groupBy({ by: ["entityType"], orderBy: { entityType: "asc" } }),
      prisma.user.findMany({
        where: { changeLogs: { some: {} } },
        select: { id: true, userName: true },
        orderBy: { userName: "asc" },
      }),
    ]);

    return {
      actions: actions.map(({ action }) => action),
      entityTypes: entityTypes.map(({ entityType }) => entityType),
      users,
    };
  },
  // Holds the row until the transaction ends, so the "before" read can't go stale.
  // A delete takes the stronger lock, which also stops new rows from pointing at it.
  lock: async (
    tx: Prisma.TransactionClient,
    entity: keyof typeof LOCKABLE_TABLES,
    id: string,
    purpose: "update" | "delete",
  ): Promise<void> => {
    const strength = purpose === "delete" ? Prisma.sql`FOR UPDATE` : Prisma.sql`FOR NO KEY UPDATE`;

    await tx.$queryRaw`SELECT 1 FROM ${LOCKABLE_TABLES[entity]} WHERE id = ${id} ${strength}`;
  },
  // Locks the rows a delete is about to erase or unlink. One that another write has
  // moved away by the time the lock is granted drops out of the read that follows.
  lockReferencing: async (
    tx: Prisma.TransactionClient,
    reference: keyof typeof REFERENCES,
    id: string,
  ): Promise<void> => {
    await tx.$queryRaw`SELECT 1 FROM ${REFERENCES[reference]} = ${id} FOR UPDATE`;
  },
  record: (tx: Prisma.TransactionClient, input: RecordInput): Promise<void> =>
    changeLogRepository.recordMany(tx, [input]),
  // One batched insert: a delete can touch thousands of rows, and writing them
  // one at a time outlasts the transaction timeout.
  recordMany: async (tx: Prisma.TransactionClient, inputs: RecordInput[]): Promise<void> => {
    const data = inputs.flatMap(({ before = null, after = null, user: explicitUser, ...entry }) => {
      const changes = buildChanges(entry.entityType, entry.action, before, after);

      if (changes.length === 0) return [];

      const user = explicitUser === undefined ? currentUser() : explicitUser;

      return [{ ...entry, changes, userId: user?.id ?? null, userName: user?.userName ?? null }];
    });

    if (data.length > 0) await tx.changeLog.createMany({ data });
  },
  recordEach: (
    tx: Prisma.TransactionClient,
    entityType: ChangeLogEntity,
    rows: { id: string; title: string }[],
    { before, after }: { before: Row; after: Row },
  ): Promise<void> =>
    changeLogRepository.recordMany(
      tx,
      rows.map((row) => ({
        action: "UPDATE",
        entityType,
        entityId: row.id,
        entityLabel: row.title,
        before,
        after,
      })),
    ),
};
