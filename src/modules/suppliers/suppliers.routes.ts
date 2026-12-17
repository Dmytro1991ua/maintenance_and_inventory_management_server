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

router.get(
  "/",
  authenticate,
  validateQuery(SuppliersQuerySchema),
  asyncHandler(suppliersController.findAll),
);

router.get(
  "/:id",
  authenticate,
  validateParams(SupplierIdParamSchema),
  asyncHandler(suppliersController.findById),
);

router.post(
  "/",
  authenticate,
  authorize([Role.ADMIN, Role.MANAGER]),
  validateBody(CreateSupplierSchema),
  asyncHandler(suppliersController.create),
);

router.patch(
  "/:id",
  authenticate,
  authorize([Role.ADMIN, Role.MANAGER]),
  validateParams(SupplierIdParamSchema),
  validateBody(UpdateSupplierSchema),
  asyncHandler(suppliersController.update),
);

router.delete(
  "/:id",
  authenticate,
  authorize([Role.ADMIN]),
  validateParams(SupplierIdParamSchema),
  asyncHandler(suppliersController.delete),
);

export default router;
