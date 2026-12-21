import { ErrorResponseSchema, registry } from "../../config/openapi";
import {
  AssetReliabilityResponseSchema,
  AssetReportQuerySchema,
  MaintenanceComplianceQuerySchema,
  MaintenanceComplianceResponseSchema,
  SpendQuerySchema,
  SpendResponseSchema,
  TechnicianWorkloadQuerySchema,
  TechnicianWorkloadResponseSchema,
  ThroughputQuerySchema,
  ThroughputResponseSchema,
} from "./reports.schemas";

const bearerAuth = [{ bearerAuth: [] }];

registry.registerPath({
  method: "get",
  path: "/reports/assets",
  description:
    "Lifetime reliability report, one row per asset: total/open/overdue/completed task counts, total parts consumed, logged labor (minutes, cost at the rates logged, and the unrated minutes that are not costed), downtime since the asset was registered (downtime minutes, breakdown count, availability %, and mean time to repair; a retired asset is measured up to now), and average completion time in days. Paginated; searchable by name/serial/location; filterable by category and status; sortable by any computed metric (defaults to most-worked first). ADMIN/MANAGER only.",
  tags: ["Reports"],
  security: bearerAuth,
  request: { query: AssetReportQuerySchema },
  responses: {
    200: {
      description: "Per-asset reliability rows",
      content: { "application/json": { schema: AssetReliabilityResponseSchema } },
    },
    403: {
      description: "ADMIN or MANAGER role required",
      content: { "application/json": { schema: ErrorResponseSchema } },
    },
  },
});

registry.registerPath({
  method: "get",
  path: "/reports/technicians",
  description:
    "Current workload per technician: open/in-progress/overdue/completed task counts and the next upcoming due date. One row per technician (idle ones show zeros). Paginated; searchable by userName/email; sortable by any count, nextDueAt, or userName (defaults to busiest first). ADMIN/MANAGER only.",
  tags: ["Reports"],
  security: bearerAuth,
  request: { query: TechnicianWorkloadQuerySchema },
  responses: {
    200: {
      description: "Per-technician workload rows",
      content: { "application/json": { schema: TechnicianWorkloadResponseSchema } },
    },
    403: {
      description: "ADMIN or MANAGER role required",
      content: { "application/json": { schema: ErrorResponseSchema } },
    },
  },
});

registry.registerPath({
  method: "get",
  path: "/reports/throughput",
  description:
    "Maintenance throughput over time: tasks created vs completed per bucket (day/week/month), zero-filled across the range, plus a summary with completion rate and average cycle time. A plain-date `to` (2026-07-31) includes that whole day. Defaults to the last 12 weeks. ADMIN/MANAGER only.",
  tags: ["Reports"],
  security: bearerAuth,
  request: { query: ThroughputQuerySchema },
  responses: {
    200: {
      description: "Throughput series and summary",
      content: { "application/json": { schema: ThroughputResponseSchema } },
    },
    400: {
      description: "Invalid range: `from` after `to`, or more than 1000 buckets for the groupBy",
      content: { "application/json": { schema: ErrorResponseSchema } },
    },
    403: {
      description: "ADMIN or MANAGER role required",
      content: { "application/json": { schema: ErrorResponseSchema } },
    },
  },
});

registry.registerPath({
  method: "get",
  path: "/reports/spend",
  description:
    "Purchasing spend: what was actually paid (quantity x received unit cost) for RECEIVED reorders whose receivedAt falls in the range. Returns a summary (spent, variance against the estimate, and how many received orders had no price recorded and are excluded from the totals), a zero-filled series per day/week/month, and breakdowns by supplier and by category (biggest first; supplier null = none set), using the supplier and category the item had when the order was received, so later edits to an item do not move past spend. Also returns `labor`: logged task labor over the same range by work date (summary and zero-filled series, with the minutes that have no rate and so are not costed). Labor is reported beside purchasing and is never added into `spent`. A plain-date `to` (2026-07-31) includes that whole day. Defaults to the last 12 months by month. Money is a 2-decimal string. ADMIN/MANAGER only.",
  tags: ["Reports"],
  security: bearerAuth,
  request: { query: SpendQuerySchema },
  responses: {
    200: {
      description: "Spend summary, series and breakdowns",
      content: { "application/json": { schema: SpendResponseSchema } },
    },
    400: {
      description: "Invalid range: `from` after `to`, or more than 1000 buckets for the groupBy",
      content: { "application/json": { schema: ErrorResponseSchema } },
    },
    403: {
      description: "ADMIN or MANAGER role required",
      content: { "application/json": { schema: ErrorResponseSchema } },
    },
  },
});

registry.registerPath({
  method: "get",
  path: "/reports/maintenance-compliance",
  description:
    "Was scheduled maintenance done on time? Counts the tasks created by maintenance schedules whose due day (the later of due date and creation) falls in the range. On time = completed by the end of the third day after the due day; late = completed after that; missed = not completed and that deadline has passed; stillOpen = deadline not reached, left out of onTimePercent. Cancelled tasks, tasks completed before completion times were recorded, and tasks whose schedule was deleted are not counted. Rows are per asset or technician (current assignee), worst first. Days are UTC; a plain-date 'to' includes that whole day. Defaults to the last 90 days. ADMIN/MANAGER only.",
  tags: ["Reports"],
  security: bearerAuth,
  request: { query: MaintenanceComplianceQuerySchema },
  responses: {
    200: {
      description: "Overall figures and one row per asset or technician",
      content: { "application/json": { schema: MaintenanceComplianceResponseSchema } },
    },
    400: {
      description: "Invalid query, e.g. 'from' after 'to'",
      content: { "application/json": { schema: ErrorResponseSchema } },
    },
    403: {
      description: "ADMIN or MANAGER role required",
      content: { "application/json": { schema: ErrorResponseSchema } },
    },
  },
});
