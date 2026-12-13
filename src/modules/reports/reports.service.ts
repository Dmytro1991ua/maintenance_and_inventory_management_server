import { BadRequestError } from "../../errors";
import { getTotalPages, MS_PER_DAY } from "../../utils";
import { reportsRepository } from "./reports.repository";
import type {
  AssetReportQuery,
  MaintenanceComplianceQuery,
  SpendQuery,
  TechnicianWorkloadQuery,
  ThroughputGranularity,
  ThroughputQuery,
} from "./reports.schemas";

const DEFAULT_RANGE_DAYS = 84; // 12 weeks
const DEFAULT_SPEND_RANGE_DAYS = 365;

const DEFAULT_COMPLIANCE_RANGE_DAYS = 90;
const ALLOWED_DAYS_AFTER_DUE_DAY = 3;

const round1 = (n: number | null): number | null => (n == null ? null : Math.round(n * 10) / 10);

export const reportsService = {
  getAssetReliability: async (query: AssetReportQuery) => {
    const [rows, total] = await Promise.all([
      reportsRepository.getAssetReliability(query),
      reportsRepository.countAssetReliability(query),
    ]);

    return {
      data: rows.map((row) => ({
        ...row,
        laborCost: row.laborCost.toFixed(2),
        avgCompletionDays: round1(row.avgCompletionDays),
      })),
      meta: {
        total,
        page: query.page,
        limit: query.limit,
        pages: getTotalPages(total, query.limit),
      },
    };
  },

  getTechnicianWorkload: async (query: TechnicianWorkloadQuery) => {
    const [data, total] = await Promise.all([
      reportsRepository.getTechnicianWorkload(query),
      reportsRepository.countTechnicianWorkload(query),
    ]);

    return {
      data,
      meta: {
        total,
        page: query.page,
        limit: query.limit,
        pages: getTotalPages(total, query.limit),
      },
    };
  },

  getSpend: async (query: SpendQuery) => {
    const to = query.to ?? new Date();
    const from = query.from ?? new Date(to.getTime() - DEFAULT_SPEND_RANGE_DAYS * MS_PER_DAY);

    if (from > to) {
      throw new BadRequestError("`from` must be on or before `to`");
    }

    const [summary, series, bySupplier, byCategory, laborSummary, laborSeries] = await Promise.all([
      reportsRepository.getSpendSummary(from, to),
      reportsRepository.getSpendSeries(from, to, query.groupBy),
      reportsRepository.getSpendBySupplier(from, to),
      reportsRepository.getSpendByCategory(from, to),
      reportsRepository.getLaborSummary(from, to),
      reportsRepository.getLaborSeries(from, to, query.groupBy),
    ]);

    // Labor sits beside purchasing, not inside `spent`.
    const labor = { summary: laborSummary, series: laborSeries };

    return { from, to, groupBy: query.groupBy, summary, series, bySupplier, byCategory, labor };
  },

  getMaintenanceCompliance: async (query: MaintenanceComplianceQuery) => {
    const { groupBy, page, limit } = query;
    const to = query.to ?? new Date();
    const from = query.from ?? new Date(to.getTime() - DEFAULT_COMPLIANCE_RANGE_DAYS * MS_PER_DAY);

    if (from > to) {
      throw new BadRequestError("`from` must be on or before `to`");
    }

    const range = { from, to, allowedDelayDays: ALLOWED_DAYS_AFTER_DUE_DAY };

    const [summary, rows, total] = await Promise.all([
      reportsRepository.getComplianceSummary(range),
      reportsRepository.getComplianceRows(range, query),
      reportsRepository.countComplianceRows(range, groupBy),
    ]);

    return {
      data: { from, to, groupBy, allowedDelayDays: ALLOWED_DAYS_AFTER_DUE_DAY, summary, rows },
      meta: { total, page, limit, pages: getTotalPages(total, limit) },
    };
  },

  getThroughput: async (query: ThroughputQuery) => {
    const groupBy: ThroughputGranularity = query.groupBy;

    // Default to the last 12 weeks ending now when no range is given.
    const to = query.to ?? new Date();
    const from = query.from ?? new Date(to.getTime() - DEFAULT_RANGE_DAYS * MS_PER_DAY);

    if (from > to) {
      throw new BadRequestError("`from` must be on or before `to`");
    }

    const [series, summary] = await Promise.all([
      reportsRepository.getThroughputSeries(from, to, groupBy),
      reportsRepository.getThroughputSummary(from, to),
    ]);

    const completionRate =
      summary.totalCreated > 0
        ? Math.round((summary.totalCompleted / summary.totalCreated) * 1000) / 1000
        : null;

    return {
      from,
      to,
      groupBy,
      summary: {
        totalCreated: summary.totalCreated,
        totalCompleted: summary.totalCompleted,
        completionRate,
        avgCompletionDays: round1(summary.avgCompletionDays),
      },
      series,
    };
  },
};
