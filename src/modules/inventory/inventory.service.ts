import { ConflictError, NotFoundError } from "../../errors";
import { MAX_DB_INTEGER } from "../../shared/number.schema";
import { findOrThrow } from "../../utils";
import {
  SUPPLIER_INACTIVE_MESSAGE,
  SUPPLIER_NOT_FOUND_MESSAGE,
} from "../suppliers/suppliers.constants";
import { suppliersRepository } from "../suppliers/suppliers.repository";
import { isForeignKeyViolation } from "../suppliers/suppliers.utils";
import { INVENTORY_CATEGORIES, INVENTORY_ITEM_NOT_FOUND_MESSAGE } from "./inventory.constants";
import { inventoryRepository } from "./inventory.repository";
import type {
  CreateInventoryItem,
  InventoryQuery,
  RestockInventoryItem,
  UpdateInventoryItem,
} from "./inventory.schemas";
import { serializeInventoryItem } from "./inventory.utils";

// Keeping the item's current supplier is always allowed, even if it was deactivated.
const assertSupplierCanBePicked = async (
  supplierId: string | null | undefined,
  currentSupplierId: string | null = null,
): Promise<void> => {
  if (!supplierId || supplierId === currentSupplierId) return;

  const supplier = await findOrThrow(
    () => suppliersRepository.findById(supplierId),
    SUPPLIER_NOT_FOUND_MESSAGE,
  );

  if (!supplier.isActive) throw new ConflictError(SUPPLIER_INACTIVE_MESSAGE);
};

// The supplier can be deleted between the check above and the write.
const saveWithSupplier = async <T>(save: () => Promise<T>): Promise<T> => {
  try {
    return await save();
  } catch (error) {
    if (isForeignKeyViolation(error)) throw new NotFoundError(SUPPLIER_NOT_FOUND_MESSAGE);

    throw error;
  }
};

export const inventoryService = {
  getCategories: () => [...INVENTORY_CATEGORIES],

  getStats: async () => inventoryRepository.getStats(),

  // Supports pagination, search, sorting, lowStock, and category filters.
  findAll: async (query: InventoryQuery) => {
    const result = await inventoryRepository.findAll(query);

    return { ...result, data: result.data.map(serializeInventoryItem) };
  },
  findById: async (id: string) => {
    const item = await findOrThrow(
      () => inventoryRepository.findById(id),
      INVENTORY_ITEM_NOT_FOUND_MESSAGE,
    );

    return serializeInventoryItem(item);
  },
  // Serial numbers must be globally unique — enforced at service level (UX)
  // and by DB UNIQUE constraint (race condition safety).
  create: async (data: CreateInventoryItem) => {
    const existingInventoryItem = await inventoryRepository.findBySerialNumber(data.serialNumber);

    if (existingInventoryItem) throw new ConflictError("Serial number already exists");

    await assertSupplierCanBePicked(data.supplierId);

    return serializeInventoryItem(await saveWithSupplier(() => inventoryRepository.create(data)));
  },
  // serialNumber is intentionally not updatable —
  // it's a physical identifier that should never change after creation.
  update: async (id: string, data: UpdateInventoryItem) => {
    const item = await findOrThrow(
      () => inventoryRepository.findById(id),
      INVENTORY_ITEM_NOT_FOUND_MESSAGE,
    );

    await assertSupplierCanBePicked(data.supplierId, item.supplierId);

    return serializeInventoryItem(
      await saveWithSupplier(() => inventoryRepository.update(id, data)),
    );
  },
  restock: async (id: string, data: RestockInventoryItem) => {
    await findOrThrow(() => inventoryRepository.findById(id), INVENTORY_ITEM_NOT_FOUND_MESSAGE);

    return serializeInventoryItem(
      await inventoryRepository.restock(id, data, (item) => {
        if (item.quantity + data.quantityToAdd > MAX_DB_INTEGER) {
          throw new ConflictError(`Stock cannot exceed ${MAX_DB_INTEGER} units`);
        }
      }),
    );
  },
  delete: async (id: string): Promise<void> => {
    await findOrThrow(() => inventoryRepository.findById(id), INVENTORY_ITEM_NOT_FOUND_MESSAGE);

    if (await inventoryRepository.hasPartUsages(id)) {
      throw new ConflictError(
        "Cannot delete: this item has been recorded as used in completed tasks",
      );
    }

    await inventoryRepository.delete(id);
  },
};
