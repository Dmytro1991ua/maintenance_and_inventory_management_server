import { prisma } from "../../config";
import { getSkipValue, getTotalPages, resolveSortField } from "../../utils";
import { changeLogRepository } from "../change-log/change-log.repository";
import {
  SUPPLIER_ENTITY_ALLOWED_SORT_FIELDS,
  SUPPLIER_ENTITY_DEFAULT_SORT_FIELD,
  SUPPLIER_SELECT,
} from "./suppliers.constants";
import type { CreateSupplier, SuppliersQuery, UpdateSupplier } from "./suppliers.schemas";
import { buildSuppliersWhere } from "./suppliers.utils";

export const suppliersRepository = {
  findAll: async ({ page, limit, sortBy, sortOrder, search, isActive }: SuppliersQuery) => {
    const field = resolveSortField(
      sortBy,
      SUPPLIER_ENTITY_ALLOWED_SORT_FIELDS,
      SUPPLIER_ENTITY_DEFAULT_SORT_FIELD,
    );
    const where = buildSuppliersWhere(search, isActive);

    const [total, suppliers] = await Promise.all([
      prisma.supplier.count({ where }),
      prisma.supplier.findMany({
        where,
        select: SUPPLIER_SELECT,
        // id breaks ties so a page boundary never repeats or skips a supplier.
        orderBy: [{ [field]: sortOrder }, { id: "asc" }],
        skip: getSkipValue(page, limit),
        take: limit,
      }),
    ]);

    return {
      data: suppliers,
      meta: { total, page, limit, pages: getTotalPages(total, limit) },
    };
  },
  findById: async (id: string) =>
    prisma.supplier.findUnique({ where: { id }, select: SUPPLIER_SELECT }),
  // Same expression as the unique index, so a name that passes here cannot hit it.
  findIdByName: async (name: string): Promise<string | undefined> => {
    const [match] = await prisma.$queryRaw<{ id: string }[]>`
      SELECT id FROM suppliers WHERE lower(name) = lower(${name}) LIMIT 1
    `;

    return match?.id;
  },
  create: (data: CreateSupplier) =>
    prisma.$transaction(async (tx) => {
      const supplier = await tx.supplier.create({ data, select: SUPPLIER_SELECT });

      await changeLogRepository.record(tx, {
        action: "CREATE",
        entityType: "SUPPLIER",
        entityId: supplier.id,
        entityLabel: supplier.name,
        after: supplier,
      });

      return supplier;
    }),
  update: (id: string, data: UpdateSupplier) =>
    prisma.$transaction(async (tx) => {
      await changeLogRepository.lock(tx, "SUPPLIER", id, "update");
      const before = await tx.supplier.findUniqueOrThrow({ where: { id } });
      const supplier = await tx.supplier.update({ where: { id }, data, select: SUPPLIER_SELECT });

      await changeLogRepository.record(tx, {
        action: "UPDATE",
        entityType: "SUPPLIER",
        entityId: id,
        entityLabel: supplier.name,
        before,
        after: supplier,
      });

      return supplier;
    }),
  delete: (id: string): Promise<void> =>
    prisma.$transaction(async (tx) => {
      await changeLogRepository.lock(tx, "SUPPLIER", id, "delete");
      const before = await tx.supplier.findUniqueOrThrow({ where: { id } });

      await tx.supplier.delete({ where: { id } });
      await changeLogRepository.record(tx, {
        action: "DELETE",
        entityType: "SUPPLIER",
        entityId: id,
        entityLabel: before.name,
        before,
      });
    }),
};
