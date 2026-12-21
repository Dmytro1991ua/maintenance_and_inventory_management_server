import { Prisma } from "../../generated/prisma/client";
import { normalizeSearch } from "../../utils";

export const collapseWhitespace = (text: string): string => text.replace(/\s+/g, " ");

type SupplierWithCount<T> = T & { _count: { items: number } };

export const serializeSupplier = <T extends object>({
  _count,
  ...supplier
}: SupplierWithCount<T>): Omit<T, "_count"> & { itemCount: number } => ({
  ...supplier,
  itemCount: _count.items,
});

export const buildSuppliersWhere = (
  search?: string,
  isActive?: boolean,
): Prisma.SupplierWhereInput | undefined => {
  const normalizedSearch = normalizeSearch(search);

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

const FOREIGN_KEY_VIOLATION_CODE = "P2003";

export const isForeignKeyViolation = (error: unknown): boolean =>
  error instanceof Prisma.PrismaClientKnownRequestError &&
  error.code === FOREIGN_KEY_VIOLATION_CODE;
