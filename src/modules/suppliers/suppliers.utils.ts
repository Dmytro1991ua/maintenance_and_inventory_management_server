import type { Prisma } from "../../generated/prisma/client";

type SupplierWithCount<T> = T & { _count: { items: number } };

export const serializeSupplier = <T extends object>({
  _count,
  ...supplier
}: SupplierWithCount<T>): Omit<T, "_count"> & { itemCount: number } => ({
  ...supplier,
  itemCount: _count.items,
});

/** Undefined when no filter is active, so Prisma applies no WHERE. */
export const buildSuppliersWhere = (
  search?: string,
  isActive?: boolean,
): Prisma.SupplierWhereInput | undefined => {
  const normalizedSearch = search?.trim();

  if (!normalizedSearch && isActive === undefined) return undefined;

  return {
    ...(isActive !== undefined && { isActive }),
    ...(normalizedSearch && {
      OR: [
        { name: { contains: normalizedSearch, mode: "insensitive" } },
        { contactName: { contains: normalizedSearch, mode: "insensitive" } },
        { email: { contains: normalizedSearch, mode: "insensitive" } },
      ],
    }),
  };
};
