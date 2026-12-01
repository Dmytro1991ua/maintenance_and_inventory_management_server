import type { ChangeLogAction, ChangeLogEntity, Prisma } from "../../generated/prisma/client";
import { type CurrentUser, currentUser } from "./change-log.context";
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
