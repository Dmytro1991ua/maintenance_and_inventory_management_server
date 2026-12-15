import { randomUUID } from "node:crypto";

import { prisma } from "../../../src/config";
import type { Supplier } from "../../../src/generated/prisma/client";

type CreateTestSupplierOptions = Partial<
  Pick<Supplier, "name" | "contactName" | "phone" | "email" | "notes" | "isActive">
>;

export const createTestSupplier = (options: CreateTestSupplierOptions = {}): Promise<Supplier> =>
  prisma.supplier.create({
    data: { name: options.name ?? `Supplier ${randomUUID().slice(0, 8)}`, ...options },
  });
