import { randomUUID } from "node:crypto";

import { prisma } from "../../../src/config";
import type { InventoryItem } from "../../../src/generated/prisma/client";

type CreateTestInventoryItemOptions = Partial<
  Pick<
    InventoryItem,
    | "name"
    | "serialNumber"
    | "category"
    | "quantity"
    | "minStockLevel"
    | "reorderPoint"
    | "reorderQuantity"
    | "supplierId"
  >
> & {
  // A supplier name: finds or creates that supplier and links the item to it.
  supplier?: string;
  // Accept money as a string for ergonomics; Prisma coerces it to Decimal.
  unitCost?: string;
};

const findOrCreateSupplier = async (name: string): Promise<string> => {
  const existing = await prisma.supplier.findFirst({
    where: { name: { equals: name, mode: "insensitive" } },
  });

  return (existing ?? (await prisma.supplier.create({ data: { name } }))).id;
};

export const createTestInventoryItem = async (
  options: CreateTestInventoryItemOptions = {},
): Promise<InventoryItem> => {
  const supplierId =
    options.supplier === undefined
      ? options.supplierId
      : await findOrCreateSupplier(options.supplier);

  return prisma.inventoryItem.create({
    data: {
      name: options.name ?? "Cordless Drill",
      serialNumber: options.serialNumber ?? `SN-${randomUUID().slice(0, 8)}`,
      category: options.category ?? "TOOLS",
      quantity: options.quantity ?? 12,
      minStockLevel: options.minStockLevel ?? 5,
      ...(options.reorderPoint !== undefined && { reorderPoint: options.reorderPoint }),
      ...(options.reorderQuantity !== undefined && { reorderQuantity: options.reorderQuantity }),
      ...(supplierId !== undefined && { supplierId }),
      ...(options.unitCost !== undefined && { unitCost: options.unitCost }),
    },
  });
};
