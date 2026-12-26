import { prisma } from "../../config";
import { type InventoryItem, Prisma } from "../../generated/prisma/client";
import { getSkipValue, getTotalPages, resolveSortField } from "../../utils";
import { changeLogRepository } from "../change-log/change-log.repository";
import {
  INVENTORY_ENTITY_ALLOWED_SORT_FIELDS,
  INVENTORY_ENTITY_DEFAULT_SORT_FIELD,
  INVENTORY_SELECT,
  INVENTORY_SQL_SELECT,
  INVENTORY_STATUS_SQL,
  LOW_STOCK_CONDITION,
} from "./inventory.constants";
import {
  CreateInventoryItem,
  InventoryQuery,
  RestockInventoryItem,
  UpdateInventoryItem,
} from "./inventory.schemas";
import type { InventoryItemDTO } from "./inventory.types";
import { buildInventoryWhere, buildRawWhere, withSupplierName } from "./inventory.utils";

const updateAndRecord = async (
  tx: Prisma.TransactionClient,
  id: string,
  data: Prisma.InventoryItemUncheckedUpdateInput,
  // Runs on the locked row; throws to refuse the write.
  assertCanChange?: (item: InventoryItem) => void,
) => {
  await changeLogRepository.lock(tx, "INVENTORY_ITEM", id, "update");
  const before = await tx.inventoryItem.findUniqueOrThrow({ where: { id } });

  assertCanChange?.(before);
  const item = await tx.inventoryItem.update({ where: { id }, data, select: INVENTORY_SELECT });

  await changeLogRepository.record(tx, {
    action: "UPDATE",
    entityType: "INVENTORY_ITEM",
    entityId: id,
    entityLabel: item.name,
    before,
    after: item,
  });

  return withSupplierName(item);
};

export const inventoryRepository = {
  findAll: async (query: InventoryQuery) => {
    const { page, limit, sortBy, sortOrder, search, category, status } = query;

    const field = resolveSortField(
      sortBy,
      INVENTORY_ENTITY_ALLOWED_SORT_FIELDS,
      INVENTORY_ENTITY_DEFAULT_SORT_FIELD,
    );
    const skip = getSkipValue(page, limit);

    // status requires raw SQL — Prisma can't compare two columns in the same
    // row (quantity vs minStockLevel).
    if (status) {
      const where = buildRawWhere(INVENTORY_STATUS_SQL[status], search, category);

      const [items, countResult] = await Promise.all([
        prisma.$queryRaw<InventoryItemDTO[]>`
          SELECT ${INVENTORY_SQL_SELECT}
          FROM inventory_items
          WHERE ${where}
          ORDER BY ${Prisma.raw(`"${field}"`)} ${Prisma.raw(sortOrder)}
          LIMIT ${limit}
          OFFSET ${skip}
        `,
        prisma.$queryRaw<[{ count: bigint }]>`
          SELECT COUNT(*) AS count
          FROM inventory_items
          WHERE ${where}
        `,
      ]);

      const total = Number(countResult[0].count);

      return {
        data: items,
        meta: { total, page, limit, pages: getTotalPages(total, limit) },
      };
    }

    const where = buildInventoryWhere(search, category);

    const [total, items] = await Promise.all([
      prisma.inventoryItem.count({ where }),
      prisma.inventoryItem.findMany({
        where,
        select: INVENTORY_SELECT,
        orderBy: { [field]: sortOrder },
        skip,
        take: limit,
      }),
    ]);

    return {
      data: items.map(withSupplierName),
      meta: { total, page, limit, pages: getTotalPages(total, limit) },
    };
  },
  findById: async (id: string) => {
    const item = await prisma.inventoryItem.findUnique({
      where: { id },
      select: INVENTORY_SELECT,
    });

    return item && withSupplierName(item);
  },
  findBySerialNumber: async (serialNumber: string) =>
    prisma.inventoryItem.findUnique({
      where: { serialNumber },
      select: { id: true },
    }),
  // Unpaginated — used by the low-stock notification job, which needs every
  // matching item in one pass rather than a UI page at a time.
  getStats: async () => {
    type CategoryRow = {
      category: string;
      total: number;
      inStock: number;
      lowStock: number;
      outOfStock: number;
      stockValue: string;
      unvaluedItems: number;
    };

    // stockValue: SUM(quantity × unitCost) over priced items only, kept exact in
    // NUMERIC and returned as a fixed 2-decimal string. The grand total is summed
    // in SQL (not JS) so money never passes through a float. unvaluedItems counts
    // items with no price, so the value is never silently understated.
    const [rows, [totals]] = await Promise.all([
      prisma.$queryRaw<CategoryRow[]>`
        SELECT
          category::text,
          (COUNT(*))::int                                                             AS total,
          (COUNT(*) FILTER (WHERE ${INVENTORY_STATUS_SQL.IN_STOCK}))::int             AS "inStock",
          (COUNT(*) FILTER (WHERE ${INVENTORY_STATUS_SQL.LOW_STOCK}))::int            AS "lowStock",
          (COUNT(*) FILTER (WHERE ${INVENTORY_STATUS_SQL.OUT_OF_STOCK}))::int         AS "outOfStock",
          (COALESCE(SUM(quantity * "unitCost") FILTER (WHERE "unitCost" IS NOT NULL), 0))::numeric(14, 2)::text AS "stockValue",
          (COUNT(*) FILTER (WHERE "unitCost" IS NULL))::int                           AS "unvaluedItems"
        FROM inventory_items
        GROUP BY category
      `,
      prisma.$queryRaw<[{ stockValue: string }]>`
        SELECT
          (COALESCE(SUM(quantity * "unitCost") FILTER (WHERE "unitCost" IS NOT NULL), 0))::numeric(14, 2)::text AS "stockValue"
        FROM inventory_items
      `,
    ]);

    const byCategory = Object.fromEntries(
      rows.map(({ category, ...counts }) => [category, counts]),
    );

    return {
      total: rows.reduce((s, r) => s + r.total, 0),
      inStock: rows.reduce((s, r) => s + r.inStock, 0),
      lowStock: rows.reduce((s, r) => s + r.lowStock, 0),
      outOfStock: rows.reduce((s, r) => s + r.outOfStock, 0),
      stockValue: totals.stockValue,
      unvaluedItems: rows.reduce((s, r) => s + r.unvaluedItems, 0),
      byCategory,
    };
  },
  findLowStock: async (): Promise<InventoryItemDTO[]> =>
    prisma.$queryRaw<InventoryItemDTO[]>`
      SELECT ${INVENTORY_SQL_SELECT}
      FROM inventory_items
      WHERE ${LOW_STOCK_CONDITION}
    `,
  create: (data: CreateInventoryItem) =>
    prisma.$transaction(async (tx) => {
      const item = await tx.inventoryItem.create({ data, select: INVENTORY_SELECT });

      await changeLogRepository.record(tx, {
        action: "CREATE",
        entityType: "INVENTORY_ITEM",
        entityId: item.id,
        entityLabel: item.name,
        after: item,
      });

      return withSupplierName(item);
    }),
  update: (id: string, data: UpdateInventoryItem) =>
    prisma.$transaction((tx) => updateAndRecord(tx, id, data)),
  restock: (
    id: string,
    { quantityToAdd }: RestockInventoryItem,
    assertCanChange: (item: InventoryItem) => void,
  ) =>
    prisma.$transaction((tx) =>
      updateAndRecord(tx, id, { quantity: { increment: quantityToAdd } }, assertCanChange),
    ),
  hasPartUsages: async (id: string): Promise<boolean> => {
    const count = await prisma.taskPartUsage.count({ where: { inventoryItemId: id } });
    return count > 0;
  },
  delete: (id: string): Promise<void> =>
    prisma.$transaction(async (tx) => {
      await changeLogRepository.lock(tx, "INVENTORY_ITEM", id, "delete");
      const before = await tx.inventoryItem.findUniqueOrThrow({ where: { id } });

      await tx.inventoryItem.delete({ where: { id } });
      await changeLogRepository.record(tx, {
        action: "DELETE",
        entityType: "INVENTORY_ITEM",
        entityId: id,
        entityLabel: before.name,
        before,
      });
    }),
};
