import { Router } from "express";

import { Role } from "../../generated/prisma/client";
import { asyncHandler, authenticate, authorize, validateQuery } from "../../middleware";
import { changeLogController } from "./change-log.controller";
import { ChangeLogQuerySchema } from "./change-log.schemas";

const router = Router();

// ADMIN/MANAGER only: entries hold money values and other users' account changes.
router.use(authenticate, authorize([Role.ADMIN, Role.MANAGER]));

router.get("/", validateQuery(ChangeLogQuerySchema), asyncHandler(changeLogController.findAll));

router.get("/filters", asyncHandler(changeLogController.findFilterOptions));

export default router;
