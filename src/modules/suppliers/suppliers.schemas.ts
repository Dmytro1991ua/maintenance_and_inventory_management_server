import { z } from "zod";

import {
  SUPPLIER_CONTACT_NAME_MAX_LENGTH,
  SUPPLIER_EMAIL_MAX_LENGTH,
  SUPPLIER_NAME_MAX_LENGTH,
  SUPPLIER_NOTES_MAX_LENGTH,
  SUPPLIER_PHONE_MAX_LENGTH,
} from "./suppliers.constants";

const nameField = z
  .string()
  .trim()
  .min(1, { error: "Name is required" })
  .max(SUPPLIER_NAME_MAX_LENGTH)
  // Same spacing the migration and the seed use, so one name is never stored two ways.
  .transform((name) => name.replace(/\s+/g, " "));

const contactFields = {
  contactName: z
    .string()
    .trim()
    .min(1)
    .max(SUPPLIER_CONTACT_NAME_MAX_LENGTH)
    .openapi({ example: "Dana Whitfield" }),
  phone: z
    .string()
    .trim()
    .min(1)
    .max(SUPPLIER_PHONE_MAX_LENGTH)
    .openapi({ example: "+1 555 0100" }),
  email: z
    .email({ error: "Invalid email address" })
    .max(SUPPLIER_EMAIL_MAX_LENGTH)
    .openapi({ example: "orders@grainger-demo.example.com" }),
  notes: z
    .string()
    .trim()
    .min(1)
    .max(SUPPLIER_NOTES_MAX_LENGTH)
    .openapi({ example: "Delivers Tuesdays and Thursdays" }),
};

export const SuppliersQuerySchema = z
  .object({
    page: z.coerce.number().int().min(1).default(1).openapi({ example: 1 }),
    limit: z.coerce.number().int().min(1).max(100).default(20).openapi({ example: 20 }),
    sortBy: z.enum(["name", "createdAt"]).default("name"),
    sortOrder: z.enum(["asc", "desc"]).default("asc"),
    search: z.string().optional().openapi({ example: "grainger" }),
    isActive: z.stringbool().optional().openapi({ example: true }),
  })
  .openapi("SuppliersQuery");

export const CreateSupplierSchema = z
  .object({
    name: nameField.openapi({ example: "Grainger Industrial Supply" }),
    contactName: contactFields.contactName.optional(),
    phone: contactFields.phone.optional(),
    email: contactFields.email.optional(),
    notes: contactFields.notes.optional(),
  })
  .openapi("CreateSupplierInput");

// Contact fields are nullable so a manager can clear one.
export const UpdateSupplierSchema = z
  .object({
    name: nameField.optional().openapi({ example: "Grainger Industrial Supply" }),
    contactName: contactFields.contactName.nullable().optional(),
    phone: contactFields.phone.nullable().optional(),
    email: contactFields.email.nullable().optional(),
    notes: contactFields.notes.nullable().optional(),
    // false hides the supplier from new stock items; items already linked keep it.
    isActive: z.boolean().optional().openapi({ example: false }),
  })
  .strict()
  .openapi("UpdateSupplierInput");

export const SupplierIdParamSchema = z.object({
  id: z.uuid({ error: "Invalid supplier ID" }),
});

// — Response schemas — documentation only ——————————————————————————————————

export const SupplierSchema = z
  .object({
    id: z.uuid(),
    name: z.string(),
    contactName: z.string().nullable(),
    phone: z.string().nullable(),
    email: z.string().nullable(),
    notes: z.string().nullable(),
    isActive: z.boolean(),
    itemCount: z.number().int().openapi({ description: "Stock items that use this supplier" }),
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
  })
  .openapi("Supplier");

export const SupplierResponseSchema = z
  .object({
    success: z.literal(true),
    data: SupplierSchema,
  })
  .openapi("SupplierResponse");

export const SupplierListResponseSchema = z
  .object({
    success: z.literal(true),
    data: z.array(SupplierSchema),
    meta: z.object({
      total: z.number(),
      page: z.number(),
      limit: z.number(),
      pages: z.number(),
    }),
  })
  .openapi("SupplierListResponse");

export type SuppliersQuery = z.infer<typeof SuppliersQuerySchema>;
export type CreateSupplier = z.infer<typeof CreateSupplierSchema>;
export type UpdateSupplier = z.infer<typeof UpdateSupplierSchema>;
export type SupplierIdParam = z.infer<typeof SupplierIdParamSchema>;
