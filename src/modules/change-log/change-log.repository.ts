import { prisma } from "../../config";
import type { ChangeLogAction, ChangeLogEntity, Prisma } from "../../generated/prisma/client";
import { getSkipValue, getTotalPages } from "../../utils";
import { CHANGE_LOG_SELECT } from "./change-log.constants";
import { type CurrentUser, currentUser } from "./change-log.context";
import type { ChangeLogQuery } from "./change-log.schemas";
import { buildChanges } from "./change-log.utils";

type Row = Record<string, unknown>;

type RecordInput = {
  action: ChangeLogAction;
  entityType: ChangeLogEntity;
  entityId: string;
  // Name when changed; survives rename and delete.
  entityLabel?: string | null;
  before?: Row | null;
  after?: Row | null;
  user?: CurrentUser;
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
  record: async (
    tx: Prisma.TransactionClient,
    { before = null, after = null, user: explicitUser, ...entry }: RecordInput,
  ): Promise<void> => {
    const changes = buildChanges(entry.entityType, entry.action, before, after);

    if (changes.length === 0) return;

    const user = explicitUser ?? currentUser();

    await tx.changeLog.create({
      data: { ...entry, changes, userId: user?.id ?? null, userName: user?.userName ?? null },
    });
  },
  recordEach: async (
    tx: Prisma.TransactionClient,
    entityType: ChangeLogEntity,
    rows: { id: string; title: string }[],
    { before, after }: { before: Row; after: Row },
  ): Promise<void> => {
    await Promise.all(
      rows.map((row) =>
        changeLogRepository.record(tx, {
          action: "UPDATE",
          entityType,
          entityId: row.id,
          entityLabel: row.title,
          before,
          after,
        }),
      ),
    );
  },
};
