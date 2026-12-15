import type { Prisma } from "../../generated/prisma/client";

export const SUPPLIER_NAME_MAX_LENGTH = 200;
export const SUPPLIER_CONTACT_NAME_MAX_LENGTH = 100;
export const SUPPLIER_PHONE_MAX_LENGTH = 50;
export const SUPPLIER_EMAIL_MAX_LENGTH = 254;
export const SUPPLIER_NOTES_MAX_LENGTH = 1000;

// Every audited field is selected, so the change log can read the saved row.
export const SUPPLIER_SELECT = {
  id: true,
  name: true,
  contactName: true,
  phone: true,
  email: true,
  notes: true,
  isActive: true,
  createdAt: true,
  updatedAt: true,
  _count: { select: { items: true } },
} satisfies Prisma.SupplierSelect;

export const SUPPLIER_ENTITY_ALLOWED_SORT_FIELDS = ["name", "createdAt"] as const;

export const SUPPLIER_ENTITY_DEFAULT_SORT_FIELD = "name" as const;

export const SUPPLIER_NOT_FOUND_MESSAGE = "Supplier not found";

export const SUPPLIER_NAME_TAKEN_MESSAGE = "A supplier with this name already exists";

export const SUPPLIER_INACTIVE_MESSAGE =
  "This supplier is inactive. Reactivate it or pick another supplier.";

export const SUPPLIER_IN_USE_MESSAGE =
  "Cannot delete: stock items still use this supplier. Move them to another supplier or deactivate this one instead.";
