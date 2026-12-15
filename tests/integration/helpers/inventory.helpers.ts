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
    | "supplier"
    | "supplierId"
  >
> & {
  // Accept money as a string for ergonomics; Prisma coerces it to Decimal.
  unitCost?: string;
};

export const createTestInventoryItem = (
  options: CreateTestInventoryItemOptions = {},
): Promise<InventoryItem> =>
  prisma.inventoryItem.create({
    data: {
      name: options.name ?? "Cordless Drill",
      serialNumber: options.serialNumber ?? `SN-${randomUUID().slice(0, 8)}`,
      category: options.category ?? "TOOLS",
      quantity: options.quantity ?? 12,
      minStockLevel: options.minStockLevel ?? 5,
      ...(options.reorderPoint !== undefined && { reorderPoint: options.reorderPoint }),
      ...(options.reorderQuantity !== undefined && { reorderQuantity: options.reorderQuantity }),
      ...(options.supplier !== undefined && { supplier: options.supplier }),
      ...(options.supplierId !== undefined && { supplierId: options.supplierId }),
      ...(options.unitCost !== undefined && { unitCost: options.unitCost }),
    },
  });
