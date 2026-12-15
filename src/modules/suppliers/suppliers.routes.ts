import { Router } from "express";

import { Role } from "../../generated/prisma/client";
import {
  asyncHandler,
  authenticate,
  authorize,
  validateBody,
  validateParams,
  validateQuery,
} from "../../middleware";
import { suppliersController } from "./suppliers.controller";
import {
  CreateSupplierSchema,
  SupplierIdParamSchema,
  SuppliersQuerySchema,
  UpdateSupplierSchema,
} from "./suppliers.schemas";

const router = Router();

/**
 * GET /api/v1/suppliers
 * All authenticated users — paginated, searchable, filterable by isActive.
 */
router.get(
  "/",
  authenticate,
  validateQuery(SuppliersQuerySchema),
  asyncHandler(suppliersController.findAll),
);

/**
 * GET /api/v1/suppliers/:id
 * All authenticated users — get one supplier by ID.
 */
router.get(
  "/:id",
  authenticate,
  validateParams(SupplierIdParamSchema),
  asyncHandler(suppliersController.findById),
);

/**
 * POST /api/v1/suppliers
 * ADMIN + MANAGER only — create a supplier. The name must be unique ignoring case.
 */
router.post(
  "/",
  authenticate,
  authorize([Role.ADMIN, Role.MANAGER]),
  validateBody(CreateSupplierSchema),
  asyncHandler(suppliersController.create),
);

/**
 * PATCH /api/v1/suppliers/:id
 * ADMIN + MANAGER only — edit a supplier, or deactivate it with isActive: false.
 */
router.patch(
  "/:id",
  authenticate,
  authorize([Role.ADMIN, Role.MANAGER]),
  validateParams(SupplierIdParamSchema),
  validateBody(UpdateSupplierSchema),
  asyncHandler(suppliersController.update),
);

/**
 * DELETE /api/v1/suppliers/:id
 * ADMIN only — remove a supplier no stock item uses.
 */
router.delete(
  "/:id",
  authenticate,
  authorize([Role.ADMIN]),
  validateParams(SupplierIdParamSchema),
  asyncHandler(suppliersController.delete),
);

export default router;
