import { ErrorResponseSchema, registry } from "../../config/openapi";
import {
  CreateSupplierSchema,
  SupplierIdParamSchema,
  SupplierListResponseSchema,
  SupplierResponseSchema,
  SuppliersQuerySchema,
  UpdateSupplierSchema,
} from "./suppliers.schemas";

const bearerAuth = [{ bearerAuth: [] }];

registry.registerPath({
  method: "get",
  path: "/suppliers",
  description:
    "List suppliers with the number of stock items that use each. Supports pagination, search (name, contact, email), sorting, and an `isActive` filter. Defaults to name A–Z.",
  tags: ["Suppliers"],
  security: bearerAuth,
  request: { query: SuppliersQuerySchema },
  responses: {
    200: {
      description: "Paginated list of suppliers",
      content: { "application/json": { schema: SupplierListResponseSchema } },
    },
  },
});

registry.registerPath({
  method: "get",
  path: "/suppliers/{id}",
  description: "Get a single supplier by ID.",
  tags: ["Suppliers"],
  security: bearerAuth,
  request: { params: SupplierIdParamSchema },
  responses: {
    200: {
      description: "Supplier found",
      content: { "application/json": { schema: SupplierResponseSchema } },
    },
    404: {
      description: "Supplier not found",
      content: { "application/json": { schema: ErrorResponseSchema } },
    },
  },
});

registry.registerPath({
  method: "post",
  path: "/suppliers",
  description:
    "Create a supplier. Requires ADMIN or MANAGER role. The name must be unique, ignoring case.",
  tags: ["Suppliers"],
  security: bearerAuth,
  request: {
    body: { content: { "application/json": { schema: CreateSupplierSchema } } },
  },
  responses: {
    201: {
      description: "Supplier created",
      content: { "application/json": { schema: SupplierResponseSchema } },
    },
    403: {
      description: "Insufficient permissions",
      content: { "application/json": { schema: ErrorResponseSchema } },
    },
    409: {
      description: "A supplier with this name already exists",
      content: { "application/json": { schema: ErrorResponseSchema } },
    },
  },
});

registry.registerPath({
  method: "patch",
  path: "/suppliers/{id}",
  description:
    "Edit a supplier. Requires ADMIN or MANAGER role. Send `isActive: false` to deactivate: the supplier can no longer be picked for stock items, and items already linked keep it. Contact fields accept null to clear them.",
  tags: ["Suppliers"],
  security: bearerAuth,
  request: {
    params: SupplierIdParamSchema,
    body: { content: { "application/json": { schema: UpdateSupplierSchema } } },
  },
  responses: {
    200: {
      description: "Supplier updated",
      content: { "application/json": { schema: SupplierResponseSchema } },
    },
    403: {
      description: "Insufficient permissions",
      content: { "application/json": { schema: ErrorResponseSchema } },
    },
    404: {
      description: "Supplier not found",
      content: { "application/json": { schema: ErrorResponseSchema } },
    },
    409: {
      description: "A supplier with this name already exists",
      content: { "application/json": { schema: ErrorResponseSchema } },
    },
  },
});

registry.registerPath({
  method: "delete",
  path: "/suppliers/{id}",
  description:
    "Delete a supplier. ADMIN only. Refused while any stock item uses it: move those items, or deactivate the supplier instead.",
  tags: ["Suppliers"],
  security: bearerAuth,
  request: { params: SupplierIdParamSchema },
  responses: {
    204: { description: "Supplier deleted" },
    403: {
      description: "ADMIN role required",
      content: { "application/json": { schema: ErrorResponseSchema } },
    },
    404: {
      description: "Supplier not found",
      content: { "application/json": { schema: ErrorResponseSchema } },
    },
    409: {
      description: "Stock items still use this supplier",
      content: { "application/json": { schema: ErrorResponseSchema } },
    },
  },
});
