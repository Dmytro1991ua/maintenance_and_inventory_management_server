import { Request, Response } from "express";

import type {
  AssetReportQuery,
  MaintenanceComplianceQuery,
  SpendQuery,
  TechnicianWorkloadQuery,
  ThroughputQuery,
} from "./reports.schemas";
import { reportsService } from "./reports.service";

/**
 * Reports controller — HTTP layer only.
 */
export const reportsController = {
  getAssetReliability: async (req: Request, res: Response): Promise<void> => {
    const query = req.query as unknown as AssetReportQuery;

    const result = await reportsService.getAssetReliability(query);

    res.json({ success: true, ...result });
  },
  getTechnicianWorkload: async (req: Request, res: Response): Promise<void> => {
    const query = req.query as unknown as TechnicianWorkloadQuery;

    const result = await reportsService.getTechnicianWorkload(query);

    res.json({ success: true, ...result });
  },
  getMaintenanceCompliance: async (req: Request, res: Response): Promise<void> => {
    const query = req.query as unknown as MaintenanceComplianceQuery;

    const result = await reportsService.getMaintenanceCompliance(query);

    res.json({ success: true, ...result });
  },
  getSpend: async (req: Request, res: Response): Promise<void> => {
    const query = req.query as unknown as SpendQuery;

    const data = await reportsService.getSpend(query);

    res.json({ success: true, data });
  },
  getThroughput: async (req: Request, res: Response): Promise<void> => {
    const query = req.query as unknown as ThroughputQuery;

    const data = await reportsService.getThroughput(query);

    res.json({ success: true, data });
  },
};
