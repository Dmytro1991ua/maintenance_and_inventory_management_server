import { ConflictError } from "../../errors";
import { Prisma } from "../../generated/prisma/client";
import { findOrThrow } from "../../utils";
import {
  SUPPLIER_IN_USE_MESSAGE,
  SUPPLIER_NAME_TAKEN_MESSAGE,
  SUPPLIER_NOT_FOUND_MESSAGE,
} from "./suppliers.constants";
import { suppliersRepository } from "./suppliers.repository";
import type { CreateSupplier, SuppliersQuery, UpdateSupplier } from "./suppliers.schemas";
import { serializeSupplier } from "./suppliers.utils";

const FOREIGN_KEY_VIOLATION_CODE = "P2003";

// The unique index also guards races; this gives the clear message.
const assertNameIsFree = async (name: string, ownId?: string): Promise<void> => {
  const takenBy = await suppliersRepository.findIdByNameIgnoringCase(name);

  if (takenBy && takenBy !== ownId) throw new ConflictError(SUPPLIER_NAME_TAKEN_MESSAGE);
};

const isForeignKeyViolation = (error: unknown): boolean =>
  error instanceof Prisma.PrismaClientKnownRequestError &&
  error.code === FOREIGN_KEY_VIOLATION_CODE;

export const suppliersService = {
  findAll: async (query: SuppliersQuery) => {
    const result = await suppliersRepository.findAll(query);

    return { ...result, data: result.data.map(serializeSupplier) };
  },
  findById: async (id: string) =>
    serializeSupplier(
      await findOrThrow(() => suppliersRepository.findById(id), SUPPLIER_NOT_FOUND_MESSAGE),
    ),
  create: async (data: CreateSupplier) => {
    await assertNameIsFree(data.name);

    return serializeSupplier(await suppliersRepository.create(data));
  },
  update: async (id: string, data: UpdateSupplier) => {
    await findOrThrow(() => suppliersRepository.findById(id), SUPPLIER_NOT_FOUND_MESSAGE);

    if (data.name !== undefined) await assertNameIsFree(data.name, id);

    return serializeSupplier(await suppliersRepository.update(id, data));
  },
  // An item linking in between trips the foreign key: the same refusal.
  delete: async (id: string): Promise<void> => {
    const supplier = await findOrThrow(
      () => suppliersRepository.findById(id),
      SUPPLIER_NOT_FOUND_MESSAGE,
    );

    if (supplier._count.items > 0) throw new ConflictError(SUPPLIER_IN_USE_MESSAGE);

    try {
      await suppliersRepository.delete(id);
    } catch (error) {
      if (isForeignKeyViolation(error)) throw new ConflictError(SUPPLIER_IN_USE_MESSAGE);

      throw error;
    }
  },
};
