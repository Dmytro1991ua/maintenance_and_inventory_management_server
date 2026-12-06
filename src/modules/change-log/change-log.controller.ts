import { Request, Response } from "express";

import type { ChangeLogQuery } from "./change-log.schemas";
import { changeLogService } from "./change-log.service";

export const changeLogController = {
  findAll: async (req: Request, res: Response): Promise<void> => {
    const result = await changeLogService.findAll(req.query as unknown as ChangeLogQuery);

    res.json({ success: true, ...result });
  },
  findFilterOptions: async (_req: Request, res: Response): Promise<void> => {
    const data = await changeLogService.findFilterOptions();

    res.json({ success: true, data });
  },
};
