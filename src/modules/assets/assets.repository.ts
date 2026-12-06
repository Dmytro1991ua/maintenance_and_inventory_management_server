import { prisma } from "../../config";
import { AssetStatus, TaskStatus } from "../../generated/prisma/client";
import { addDays, getSkipValue, getTotalPages, resolveSortField, startOfUtcDay } from "../../utils";
import { assetDowntimesRepository } from "../asset-downtimes/asset-downtimes.repository";
import { CASCADING_DELETE_TRANSACTION } from "../change-log/change-log.constants";
import { changeLogRepository } from "../change-log/change-log.repository";
import {
  ASSET_ENTITY_ALLOWED_SORT_FIELDS,
  ASSET_ENTITY_DEFAULT_SORT_FIELD,
  ASSET_SELECT,
} from "./assets.constants";
import type { AssetsQuery, CreateAsset, UpdateAsset } from "./assets.schemas";
import { buildAssetsWhere } from "./assets.utils";

export const assetsRepository = {
  findAll: async (query: AssetsQuery) => {
    const { page, limit, sortBy, sortOrder, search, category, status } = query;

    const field = resolveSortField(
      sortBy,
      ASSET_ENTITY_ALLOWED_SORT_FIELDS,
      ASSET_ENTITY_DEFAULT_SORT_FIELD,
    );
    const skip = getSkipValue(page, limit);
    const where = buildAssetsWhere(search, category, status);

    const [total, assets] = await Promise.all([
      prisma.asset.count({ where }),
      prisma.asset.findMany({
        where,
        select: ASSET_SELECT,
        orderBy: { [field]: sortOrder },
        skip,
        take: limit,
      }),
    ]);

    return {
      data: assets,
      meta: { total, page, limit, pages: getTotalPages(total, limit) },
    };
  },
  findById: async (id: string) =>
    prisma.asset.findUnique({
      where: { id },
      select: ASSET_SELECT,
    }),
  findBySerialNumber: async (serialNumber: string) =>
    prisma.asset.findUnique({
      where: { serialNumber },
      select: { id: true },
    }),
  getStats: async () => {
    type CategoryRow = {
      category: string;
      total: number;
      operational: number;
      down: number;
      retired: number;
    };

    const rows = await prisma.$queryRaw<CategoryRow[]>`
      SELECT
        category::text,
        (COUNT(*))::int                                             AS total,
        (COUNT(*) FILTER (WHERE status = 'OPERATIONAL'))::int       AS operational,
        (COUNT(*) FILTER (WHERE status = 'DOWN'))::int              AS down,
        (COUNT(*) FILTER (WHERE status = 'RETIRED'))::int           AS retired
      FROM assets
      GROUP BY category
    `;

    const byCategory = Object.fromEntries(
      rows.map(({ category, ...counts }) => [category, counts]),
    );

    return {
      total: rows.reduce((s, r) => s + r.total, 0),
      operational: rows.reduce((s, r) => s + r.operational, 0),
      down: rows.reduce((s, r) => s + r.down, 0),
      retired: rows.reduce((s, r) => s + r.retired, 0),
      byCategory,
    };
  },
  // Warranties ending from today to today + leadDays that haven't been reminded yet.
  // Bounds are whole UTC days. RETIRED assets are skipped; DOWN ones are kept.
  findWarrantyExpiring: async (leadDays: number) => {
    const windowStart = startOfUtcDay(new Date());
    const windowEnd = addDays(windowStart, leadDays);

    const assets = await prisma.asset.findMany({
      where: {
        warrantyExpiresAt: { gte: windowStart, lte: windowEnd },
        status: { not: AssetStatus.RETIRED },
        warrantyReminderSentAt: null,
      },
      select: { id: true, name: true, serialNumber: true, warrantyExpiresAt: true },
      orderBy: { warrantyExpiresAt: "asc" },
    });

    // Narrow the type: the WHERE guarantees a date.
    return assets.flatMap((asset) =>
      asset.warrantyExpiresAt ? [{ ...asset, warrantyExpiresAt: asset.warrantyExpiresAt }] : [],
    );
  },
  markWarrantyReminded: async (ids: string[]): Promise<void> => {
    await prisma.asset.updateMany({
      where: { id: { in: ids } },
      data: { warrantyReminderSentAt: new Date() },
    });
  },
  // An asset created DOWN is already down, so it gets its breakdown event too.
  create: async (data: CreateAsset) =>
    prisma.$transaction(async (tx) => {
      const asset = await tx.asset.create({ data, select: ASSET_SELECT });

      await changeLogRepository.record(tx, {
        action: "CREATE",
        entityType: "ASSET",
        entityId: asset.id,
        entityLabel: asset.name,
        after: asset,
      });
      await assetDowntimesRepository.syncWithStatus(
        tx,
        asset,
        AssetStatus.OPERATIONAL,
        asset.status,
      );

      return asset;
    }),
  // warrantyReminderSentAt is internal; the service clears it when the date changes.
  // A status change also opens or closes the asset's downtime event, in the same transaction.
  update: async (id: string, data: UpdateAsset & { warrantyReminderSentAt?: Date | null }) =>
    prisma.$transaction(async (tx) => {
      await changeLogRepository.lock(tx, "ASSET", id, "update");
      const before = await tx.asset.findUniqueOrThrow({ where: { id } });
      const asset = await tx.asset.update({ where: { id }, data, select: ASSET_SELECT });

      await changeLogRepository.record(tx, {
        action: "UPDATE",
        entityType: "ASSET",
        entityId: id,
        entityLabel: asset.name,
        before,
        // The stored row, not the input: a warranty date sent with a time keeps only the date.
        after: asset,
      });

      if (data.status) {
        await assetDowntimesRepository.syncWithStatus(tx, asset, before.status, data.status);
      }

      return asset;
    }),
  // Non-terminal tasks (OPEN / IN_PROGRESS) still represent live work on the
  // asset. Used to block deletion of an asset that's mid-maintenance.
  hasActiveTasks: async (id: string): Promise<boolean> => {
    const count = await prisma.task.count({
      where: { assetId: id, status: { in: [TaskStatus.OPEN, TaskStatus.IN_PROGRESS] } },
    });

    return count > 0;
  },
  // Deleting an asset cascades to its meters, which a meter-triggered schedule
  // restricts. Used to refuse the delete with a clear 409 instead of a DB error.
  hasMeterSchedules: async (id: string): Promise<boolean> => {
    const count = await prisma.recurringTask.count({ where: { meter: { assetId: id } } });

    return count > 0;
  },
  delete: (id: string): Promise<void> =>
    prisma.$transaction(async (tx) => {
      await changeLogRepository.lock(tx, "ASSET", id, "delete");
      const before = await tx.asset.findUniqueOrThrow({ where: { id } });
      await changeLogRepository.lockReferencing(tx, "tasksOfAsset", id);
      await changeLogRepository.lockReferencing(tx, "schedulesOfAsset", id);
      // The database erases or unlinks these itself, so read them while they still point here.
      const downtimes = await tx.assetDowntime.findMany({ where: { assetId: id } });
      const select = { id: true, title: true };
      const tasks = await tx.task.findMany({ where: { assetId: id }, select });
      const schedules = await tx.recurringTask.findMany({ where: { assetId: id }, select });

      await tx.asset.delete({ where: { id } });
      await changeLogRepository.record(tx, {
        action: "DELETE",
        entityType: "ASSET",
        entityId: id,
        entityLabel: before.name,
        before,
      });

      await changeLogRepository.recordMany(
        tx,
        downtimes.map((downtime) => ({
          action: "DELETE",
          entityType: "ASSET_DOWNTIME",
          entityId: downtime.id,
          entityLabel: before.name,
          before: downtime,
        })),
      );

      const unlinked = { before: { assetId: id }, after: { assetId: null } };

      await changeLogRepository.recordEach(tx, "TASK", tasks, unlinked);
      await changeLogRepository.recordEach(tx, "RECURRING_TASK", schedules, unlinked);
    }, CASCADING_DELETE_TRANSACTION),
};
