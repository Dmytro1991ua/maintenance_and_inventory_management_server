import { prisma } from "../../config";
import { Prisma } from "../../generated/prisma/client";
import { getSkipValue, normalizeSearch } from "../../utils";
import type {
  AssetReportQuery,
  AssetReportSortField,
  ComplianceGrouping,
  MaintenanceComplianceQuery,
  TechnicianWorkloadQuery,
  TechnicianWorkloadSortField,
  ThroughputGranularity,
} from "./reports.schemas";

// Spend = quantity x receivedUnitCost; unpriced orders are skipped, not counted as 0.
const SPENT = Prisma.sql`COALESCE(SUM(r.quantity * r."receivedUnitCost") FILTER (WHERE r."receivedUnitCost" IS NOT NULL), 0)`;

const receivedBetween = (from: Date, to: Date): Prisma.Sql =>
  Prisma.sql`r.status = 'RECEIVED' AND r."receivedAt" BETWEEN ${from} AND ${to}`;

// Labor cost: each entry rounded to the cent, as the task view does; unrated entries are skipped.
const LABOR_COST = Prisma.sql`COALESCE(SUM(ROUND(e.minutes * e."hourlyRate" / 60, 2)) FILTER (WHERE e."hourlyRate" IS NOT NULL), 0)`;

// workedOn is a date, so compare on the UTC dates of the range.
const workedBetween = (from: Date, to: Date): Prisma.Sql =>
  Prisma.sql`e."workedOn" BETWEEN (${from}::timestamptz AT TIME ZONE 'UTC')::date AND (${to}::timestamptz AT TIME ZONE 'UTC')::date`;

// Timestamps are stored as UTC without a zone, so "now" must be UTC too; a plain NOW() would be
// read in the connection's timezone and shift ongoing downtime and availability.
const UTC_NOW = Prisma.sql`(NOW() AT TIME ZONE 'UTC')`;

// Downtime per asset from its registration up to now: each event is clipped to that window, and
// breakdown figures count only breakdowns that started in it (as the per-asset summary does).
const DOWNTIME_PER_ASSET = Prisma.sql`
  SELECT
    d."assetId",
    SUM(GREATEST(0, EXTRACT(EPOCH FROM (COALESCE(d."endedAt", ${UTC_NOW}) - GREATEST(d."startedAt", x."createdAt"))) / 60)) AS minutes,
    COUNT(*) FILTER (WHERE d.reason = 'BREAKDOWN' AND d."startedAt" >= x."createdAt") AS breakdowns,
    COUNT(*) FILTER (
      WHERE d.reason = 'BREAKDOWN' AND d."startedAt" >= x."createdAt" AND d."endedAt" IS NOT NULL
    ) AS repaired,
    SUM(EXTRACT(EPOCH FROM (d."endedAt" - d."startedAt")) / 60) FILTER (
      WHERE d.reason = 'BREAKDOWN' AND d."startedAt" >= x."createdAt" AND d."endedAt" IS NOT NULL
    ) AS "repairMinutes"
  FROM asset_downtimes d
  JOIN assets x ON x.id = d."assetId"
  GROUP BY d."assetId"`;

// Whitelisted date_trunc unit and generate_series step per granularity; a pure
// lookup, bound as parameters.
const GRANULARITY: Record<ThroughputGranularity, { unit: string; step: string }> = {
  day: { unit: "day", step: "1 day" },
  week: { unit: "week", step: "1 week" },
  month: { unit: "month", step: "1 month" },
};

// Maps a validated sortBy to its SQL sort expression. Only this map supplies ORDER BY
// identifiers (the request value is just a key), so Prisma.raw is safe here.
const ASSET_SORT_EXPR: Record<AssetReportSortField, string> = {
  totalTasks: '"totalTasks"',
  openTasks: '"openTasks"',
  overdueTasks: '"overdueTasks"',
  completedTasks: '"completedTasks"',
  partsConsumed: '"partsConsumed"',
  laborMinutes: '"laborMinutes"',
  laborCost: '"laborCost"',
  downtimeMinutes: '"downtimeMinutes"',
  breakdowns: "breakdowns",
  availabilityPercent: '"availabilityPercent"',
  avgCompletionDays: '"avgCompletionDays"',
  name: "a.name",
};

// Builds the raw WHERE clause over asset columns (applied before GROUP BY).
// Returns Prisma.empty when no filters are active.
const buildAssetReportWhere = (query: AssetReportQuery): Prisma.Sql => {
  const conditions: Prisma.Sql[] = [];

  const search = normalizeSearch(query.search);

  if (search) {
    const like = `%${search}%`;

    conditions.push(
      Prisma.sql`(a.name ILIKE ${like} OR a."serialNumber" ILIKE ${like} OR a.location ILIKE ${like})`,
    );
  }

  if (query.category) {
    conditions.push(Prisma.sql`a.category = ${query.category}::"AssetCategory"`);
  }

  if (query.status) {
    conditions.push(Prisma.sql`a.status = ${query.status}::"AssetStatus"`);
  }

  return conditions.length ? Prisma.sql`WHERE ${Prisma.join(conditions, " AND ")}` : Prisma.empty;
};

const TECHNICIAN_WORKLOAD_SORT_COLUMNS: Record<TechnicianWorkloadSortField, string> = {
  openTasks: '"openTasks"',
  inProgressTasks: '"inProgressTasks"',
  overdueTasks: '"overdueTasks"',
  completedTasks: '"completedTasks"',
  nextDueAt: '"nextDueAt"',
  userName: 'u."userName"',
};

const buildTechnicianWorkloadWhere = (query: TechnicianWorkloadQuery): Prisma.Sql => {
  // Active technicians only — a deactivated user can't take work, so including
  // them in a "current workload" view would read as spare capacity.
  const conditions: Prisma.Sql[] = [
    Prisma.sql`'TECHNICIAN'::"Role" = ANY(u.roles)`,
    Prisma.sql`u.status = 'ACTIVE'::"UserStatus"`,
  ];

  const search = normalizeSearch(query.search);

  if (search) {
    const like = `%${search}%`;
    conditions.push(Prisma.sql`(u."userName" ILIKE ${like} OR u.email ILIKE ${like})`);
  }

  return Prisma.sql`WHERE ${Prisma.join(conditions, " AND ")}`;
};

type ComplianceRange = { from: Date; to: Date; allowedDelayDays: number };

// The daily job creates calendar tasks after their due time, so none is due before it exists.
const selectScheduledTaskOutcomes = ({ from, to, allowedDelayDays }: ComplianceRange): Prisma.Sql =>
  Prisma.sql`
    SELECT
      t."assetId",
      t."assignedTo",
      CASE
        WHEN t.status = 'DONE' AND t."completedAt" < d.deadline THEN 'onTime'
        WHEN t.status = 'DONE' THEN 'late'
        WHEN ${UTC_NOW} < d.deadline THEN 'stillOpen'
        ELSE 'missed'
      END AS outcome
    FROM tasks t
    CROSS JOIN LATERAL (SELECT GREATEST(t."dueDate", t."createdAt") AS "dueAt") b
    CROSS JOIN LATERAL (
      SELECT date_trunc('day', b."dueAt") + make_interval(days => ${allowedDelayDays}::int + 1) AS deadline
    ) d
    WHERE t."recurringTaskId" IS NOT NULL
      AND t.status <> 'CANCELLED'
      -- Finished before completion times were recorded: on time or late is unknown.
      AND NOT (t.status = 'DONE' AND t."completedAt" IS NULL)
      -- Bound as-is: a ::timestamptz cast would shift the range by the session's UTC offset.
      AND b."dueAt" BETWEEN ${from} AND ${to}`;

const COMPLIANCE_FIGURES = Prisma.sql`
  COUNT(*) FILTER (WHERE s.outcome = 'onTime')::int    AS "onTime",
  COUNT(*) FILTER (WHERE s.outcome = 'late')::int      AS late,
  COUNT(*) FILTER (WHERE s.outcome = 'missed')::int    AS missed,
  COUNT(*) FILTER (WHERE s.outcome = 'stillOpen')::int AS "stillOpen",
  ROUND(
    100.0 * COUNT(*) FILTER (WHERE s.outcome = 'onTime')
      / NULLIF(COUNT(*) FILTER (WHERE s.outcome <> 'stillOpen'), 0),
    1
  )::float                                             AS "onTimePercent"`;

const COMPLIANCE_GROUPS: Record<
  ComplianceGrouping,
  { key: Prisma.Sql; join: Prisma.Sql; name: Prisma.Sql }
> = {
  asset: {
    key: Prisma.sql`s."assetId"`,
    join: Prisma.sql`LEFT JOIN assets g ON g.id = s."assetId"`,
    name: Prisma.sql`g.name`,
  },
  technician: {
    key: Prisma.sql`s."assignedTo"`,
    join: Prisma.sql`LEFT JOIN users g ON g.id = s."assignedTo"`,
    name: Prisma.sql`g."userName"`,
  },
};

type ComplianceFigures = {
  onTime: number;
  late: number;
  missed: number;
  stillOpen: number;
  onTimePercent: number | null;
};

type ComplianceRow = ComplianceFigures & { id: string | null; name: string | null };

type AssetReliabilityRow = {
  id: string;
  name: string;
  serialNumber: string;
  category: string;
  status: string;
  totalTasks: number;
  openTasks: number;
  overdueTasks: number;
  completedTasks: number;
  partsConsumed: number;
  laborMinutes: number;
  laborCost: Prisma.Decimal;
  laborUnratedMinutes: number;
  downtimeMinutes: number;
  breakdowns: number;
  availabilityPercent: number | null;
  mttrMinutes: number | null;
  avgCompletionDays: number | null;
};

type LaborFigures = { minutes: number; cost: string };

type ThroughputBucketRow = { bucket: Date; created: number; completed: number };

type ThroughputSummaryRow = {
  totalCreated: number;
  totalCompleted: number;
  avgCompletionDays: number | null;
};

type SpendFigures = { spent: string; receivedOrders: number };

type SpendSummaryRow = SpendFigures & {
  unrecordedReceived: number;
  variance: string;
  comparableOrders: number;
};

type TechnicianWorkloadRow = {
  id: string;
  userName: string;
  email: string;
  openTasks: number;
  inProgressTasks: number;
  overdueTasks: number;
  completedTasks: number;
  nextDueAt: Date | null;
};

export const reportsRepository = {
  // Assets matching the filters, for pagination meta (same WHERE, no join or grouping).
  countAssetReliability: async (query: AssetReportQuery): Promise<number> => {
    const where = buildAssetReportWhere(query);

    const rows = await prisma.$queryRaw<[{ count: number }]>`
      SELECT COUNT(*)::int AS count FROM assets a ${where}
    `;

    return rows[0].count;
  },

  // Lifetime reliability, one row per asset (including those with no tasks).
  // partsConsumed is a correlated subquery to avoid the join's row fan-out.
  // The a.name, a.id tiebreak keeps paging stable; NULLS LAST puts assets with no
  // completed work at the end when sorting by avgCompletionDays.
  getAssetReliability: (query: AssetReportQuery): Promise<AssetReliabilityRow[]> => {
    const where = buildAssetReportWhere(query);
    const skip = getSkipValue(query.page, query.limit);
    const orderExpr = Prisma.raw(ASSET_SORT_EXPR[query.sortBy]);
    const orderDir = Prisma.raw(query.sortOrder === "asc" ? "ASC" : "DESC");

    return prisma.$queryRaw<AssetReliabilityRow[]>`
      WITH downtime AS (${DOWNTIME_PER_ASSET})
      SELECT
        a.id,
        a.name,
        a."serialNumber",
        a.category::text                                                                  AS category,
        a.status::text                                                                    AS status,
        COUNT(t.id)::int                                                                  AS "totalTasks",
        COUNT(t.id) FILTER (WHERE t.status IN ('OPEN', 'IN_PROGRESS'))::int               AS "openTasks",
        COUNT(t.id) FILTER (
          WHERE t."dueDate" < NOW() AND t.status NOT IN ('DONE', 'CANCELLED')
        )::int                                                                            AS "overdueTasks",
        COUNT(t.id) FILTER (WHERE t.status = 'DONE')::int                                 AS "completedTasks",
        COALESCE((
          SELECT SUM(tpu.quantity)
          FROM task_part_usages tpu
          JOIN tasks t2 ON t2.id = tpu."taskId"
          WHERE t2."assetId" = a.id
        ), 0)::int                                                                        AS "partsConsumed",
        COALESCE((
          SELECT SUM(e.minutes)
          FROM task_time_entries e
          JOIN tasks t3 ON t3.id = e."taskId"
          WHERE t3."assetId" = a.id
        ), 0)::int                                                                        AS "laborMinutes",
        COALESCE((
          SELECT SUM(ROUND(e.minutes * e."hourlyRate" / 60, 2))
          FROM task_time_entries e
          JOIN tasks t3 ON t3.id = e."taskId"
          WHERE t3."assetId" = a.id AND e."hourlyRate" IS NOT NULL
        ), 0)                                                                             AS "laborCost",
        COALESCE((
          SELECT SUM(e.minutes)
          FROM task_time_entries e
          JOIN tasks t3 ON t3.id = e."taskId"
          WHERE t3."assetId" = a.id AND e."hourlyRate" IS NULL
        ), 0)::int                                                                        AS "laborUnratedMinutes",
        COALESCE(ROUND(MAX(dd.minutes)), 0)::int                                          AS "downtimeMinutes",
        COALESCE(MAX(dd.breakdowns), 0)::int                                              AS breakdowns,
        ROUND((100 * (1 - COALESCE(MAX(dd.minutes), 0)
          / NULLIF(EXTRACT(EPOCH FROM (${UTC_NOW} - a."createdAt")) / 60, 0)))::numeric, 2)::float AS "availabilityPercent",
        ROUND(MAX(dd."repairMinutes") / NULLIF(MAX(dd.repaired), 0))::int                 AS "mttrMinutes",
        AVG(
          EXTRACT(EPOCH FROM (t."completedAt" - t."createdAt")) / 86400.0
        ) FILTER (WHERE t.status = 'DONE' AND t."completedAt" IS NOT NULL)::float         AS "avgCompletionDays"
      FROM assets a
      LEFT JOIN tasks t ON t."assetId" = a.id
      LEFT JOIN downtime dd ON dd."assetId" = a.id
      ${where}
      GROUP BY a.id
      ORDER BY ${orderExpr} ${orderDir} NULLS LAST, a.name ASC, a.id ASC
      LIMIT ${query.limit}
      OFFSET ${skip}
    `;
  },

  getThroughputSeries: (
    from: Date,
    to: Date,
    groupBy: ThroughputGranularity,
  ): Promise<ThroughputBucketRow[]> => {
    const { unit, step } = GRANULARITY[groupBy];

    return prisma.$queryRaw<ThroughputBucketRow[]>`
      WITH buckets AS (
        SELECT generate_series(
          date_trunc(${unit}, ${from}::timestamptz),
          date_trunc(${unit}, ${to}::timestamptz),
          ${step}::interval
        ) AS bucket
      ),
      created AS (
        SELECT date_trunc(${unit}, "createdAt") AS bucket, COUNT(*)::int AS c
        FROM tasks
        WHERE "createdAt" BETWEEN ${from} AND ${to}
        GROUP BY 1
      ),
      completed AS (
        SELECT date_trunc(${unit}, "completedAt") AS bucket, COUNT(*)::int AS c
        FROM tasks
        WHERE status = 'DONE' AND "completedAt" BETWEEN ${from} AND ${to}
        GROUP BY 1
      )
      SELECT
        b.bucket                        AS bucket,
        COALESCE(cr.c, 0)::int          AS created,
        COALESCE(cp.c, 0)::int          AS completed
      FROM buckets b
      LEFT JOIN created cr ON cr.bucket = b.bucket
      LEFT JOIN completed cp ON cp.bucket = b.bucket
      ORDER BY b.bucket
    `;
  },

  getThroughputSummary: async (from: Date, to: Date): Promise<ThroughputSummaryRow> => {
    const rows = await prisma.$queryRaw<ThroughputSummaryRow[]>`
      SELECT
        COUNT(*) FILTER (WHERE "createdAt" BETWEEN ${from} AND ${to})::int          AS "totalCreated",
        COUNT(*) FILTER (
          WHERE status = 'DONE' AND "completedAt" BETWEEN ${from} AND ${to}
        )::int                                                                       AS "totalCompleted",
        AVG(
          EXTRACT(EPOCH FROM ("completedAt" - "createdAt")) / 86400.0
        ) FILTER (WHERE status = 'DONE' AND "completedAt" BETWEEN ${from} AND ${to})::float
                                                                                     AS "avgCompletionDays"
      FROM tasks
    `;

    return rows[0];
  },

  getSpendSummary: async (from: Date, to: Date): Promise<SpendSummaryRow> => {
    const rows = await prisma.$queryRaw<SpendSummaryRow[]>`
      SELECT
        ROUND(${SPENT}, 2)::text                                                AS spent,
        COUNT(*)::int                                                                  AS "receivedOrders",
        COUNT(*) FILTER (WHERE r."receivedUnitCost" IS NULL)::int                      AS "unrecordedReceived",
        ROUND(COALESCE(SUM(r.quantity * (r."receivedUnitCost" - r."unitCostAtRaise")) FILTER (
          WHERE r."receivedUnitCost" IS NOT NULL AND r."unitCostAtRaise" IS NOT NULL
        ), 0), 2)::text                                                    AS variance,
        COUNT(*) FILTER (
          WHERE r."receivedUnitCost" IS NOT NULL AND r."unitCostAtRaise" IS NOT NULL
        )::int                                                                         AS "comparableOrders"
      FROM reorders r
      WHERE ${receivedBetween(from, to)}
    `;

    return rows[0];
  },

  // Zero-filled, like throughput.
  getSpendSeries: (
    from: Date,
    to: Date,
    groupBy: ThroughputGranularity,
  ): Promise<(SpendFigures & { bucket: Date })[]> => {
    const { unit, step } = GRANULARITY[groupBy];

    return prisma.$queryRaw<(SpendFigures & { bucket: Date })[]>`
      WITH buckets AS (
        SELECT generate_series(
          date_trunc(${unit}, ${from}::timestamptz),
          date_trunc(${unit}, ${to}::timestamptz),
          ${step}::interval
        ) AS bucket
      ),
      received AS (
        SELECT date_trunc(${unit}, r."receivedAt") AS bucket, ${SPENT} AS spent, COUNT(*)::int AS c
        FROM reorders r
        WHERE ${receivedBetween(from, to)}
        GROUP BY 1
      )
      SELECT
        b.bucket                                        AS bucket,
        ROUND(COALESCE(rc.spent, 0), 2)::text     AS spent,
        COALESCE(rc.c, 0)::int                          AS "receivedOrders"
      FROM buckets b
      LEFT JOIN received rc ON rc.bucket = b.bucket
      ORDER BY b.bucket
    `;
  },

  // Logged labor over the range, by work date. Unrated minutes are counted, not costed.
  getLaborSummary: async (
    from: Date,
    to: Date,
  ): Promise<LaborFigures & { unratedMinutes: number }> => {
    const rows = await prisma.$queryRaw<(LaborFigures & { unratedMinutes: number })[]>`
      SELECT
        COALESCE(SUM(e.minutes), 0)::int                                                 AS minutes,
        ROUND(${LABOR_COST}, 2)::text                                                    AS cost,
        COALESCE(SUM(e.minutes) FILTER (WHERE e."hourlyRate" IS NULL), 0)::int           AS "unratedMinutes"
      FROM task_time_entries e
      WHERE ${workedBetween(from, to)}
    `;

    return rows[0];
  },

  // Zero-filled, like spend.
  getLaborSeries: (
    from: Date,
    to: Date,
    groupBy: ThroughputGranularity,
  ): Promise<(LaborFigures & { bucket: Date })[]> => {
    const { unit, step } = GRANULARITY[groupBy];

    return prisma.$queryRaw<(LaborFigures & { bucket: Date })[]>`
      WITH buckets AS (
        SELECT generate_series(
          date_trunc(${unit}, ${from}::timestamptz),
          date_trunc(${unit}, ${to}::timestamptz),
          ${step}::interval
        ) AS bucket
      ),
      logged AS (
        SELECT
          date_trunc(${unit}, e."workedOn"::timestamp AT TIME ZONE 'UTC') AS bucket,
          COALESCE(SUM(e.minutes), 0)::int AS minutes,
          ${LABOR_COST} AS cost
        FROM task_time_entries e
        WHERE ${workedBetween(from, to)}
        GROUP BY 1
      )
      SELECT
        b.bucket                                  AS bucket,
        COALESCE(l.minutes, 0)::int               AS minutes,
        ROUND(COALESCE(l.cost, 0), 2)::text       AS cost
      FROM buckets b
      LEFT JOIN logged l ON l.bucket = b.bucket
      ORDER BY b.bucket
    `;
  },

  // By supplier frozen at receive; a null supplier is its own group.
  getSpendBySupplier: (
    from: Date,
    to: Date,
  ): Promise<(SpendFigures & { supplier: string | null })[]> =>
    prisma.$queryRaw<(SpendFigures & { supplier: string | null })[]>`
      SELECT
        r."receivedSupplier"      AS supplier,
        ROUND(${SPENT}, 2)::text  AS spent,
        COUNT(*)::int             AS "receivedOrders"
      FROM reorders r
      WHERE ${receivedBetween(from, to)}
      GROUP BY r."receivedSupplier"
      ORDER BY ${SPENT} DESC, r."receivedSupplier" ASC NULLS LAST
    `,

  // By frozen category; the join is only a fallback.
  getSpendByCategory: (from: Date, to: Date): Promise<(SpendFigures & { category: string })[]> =>
    prisma.$queryRaw<(SpendFigures & { category: string })[]>`
      SELECT
        COALESCE(r."receivedCategory", i.category)::text  AS category,
        ROUND(${SPENT}, 2)::text                          AS spent,
        COUNT(*)::int                                     AS "receivedOrders"
      FROM reorders r
      JOIN inventory_items i ON i.id = r."inventoryItemId"
      WHERE ${receivedBetween(from, to)}
      GROUP BY COALESCE(r."receivedCategory", i.category)
      ORDER BY ${SPENT} DESC, COALESCE(r."receivedCategory", i.category) ASC
    `,

  // Number of technicians matching the report filter — for pagination meta.
  countTechnicianWorkload: async (query: TechnicianWorkloadQuery): Promise<number> => {
    const where = buildTechnicianWorkloadWhere(query);

    const rows = await prisma.$queryRaw<[{ count: number }]>`
      SELECT COUNT(*)::int AS count FROM users u ${where}
    `;

    return rows[0].count;
  },

  // Current workload, one row per technician. nextDueAt is the earliest upcoming due
  // date among non-terminal tasks; overdue work is counted in overdueTasks.
  getTechnicianWorkload: (query: TechnicianWorkloadQuery): Promise<TechnicianWorkloadRow[]> => {
    const where = buildTechnicianWorkloadWhere(query);
    const skip = getSkipValue(query.page, query.limit);
    const orderColumn = Prisma.raw(TECHNICIAN_WORKLOAD_SORT_COLUMNS[query.sortBy]);
    const orderDir = Prisma.raw(query.sortOrder === "asc" ? "ASC" : "DESC");

    return prisma.$queryRaw<TechnicianWorkloadRow[]>`
      SELECT
        u.id,
        u."userName",
        u.email,
        COUNT(t.id) FILTER (WHERE t.status = 'OPEN')::int                                 AS "openTasks",
        COUNT(t.id) FILTER (WHERE t.status = 'IN_PROGRESS')::int                          AS "inProgressTasks",
        COUNT(t.id) FILTER (
          WHERE t."dueDate" < NOW() AND t.status NOT IN ('DONE', 'CANCELLED')
        )::int                                                                            AS "overdueTasks",
        COUNT(t.id) FILTER (WHERE t.status = 'DONE')::int                                 AS "completedTasks",
        MIN(t."dueDate") FILTER (
          WHERE t.status NOT IN ('DONE', 'CANCELLED') AND t."dueDate" >= NOW()
        )                                                                                 AS "nextDueAt"
      FROM users u
      LEFT JOIN tasks t ON t."assignedTo" = u.id
      ${where}
      GROUP BY u.id
      ORDER BY ${orderColumn} ${orderDir} NULLS LAST, u."userName" ASC, u.id ASC
      LIMIT ${query.limit}
      OFFSET ${skip}
    `;
  },

  getComplianceSummary: async (range: ComplianceRange): Promise<ComplianceFigures> => {
    const rows = await prisma.$queryRaw<[ComplianceFigures]>`
      SELECT ${COMPLIANCE_FIGURES} FROM (${selectScheduledTaskOutcomes(range)}) s
    `;

    return rows[0];
  },

  countComplianceRows: async (range: ComplianceRange, groupBy: ComplianceGrouping) => {
    const { key } = COMPLIANCE_GROUPS[groupBy];

    const rows = await prisma.$queryRaw<[{ count: number }]>`
      SELECT COUNT(*)::int AS count
      FROM (SELECT 1 FROM (${selectScheduledTaskOutcomes(range)}) s GROUP BY ${key}) grouped
    `;

    return rows[0].count;
  },

  getComplianceRows: (
    range: ComplianceRange,
    { groupBy, page, limit }: Pick<MaintenanceComplianceQuery, "groupBy" | "page" | "limit">,
  ): Promise<ComplianceRow[]> => {
    const { key, join, name } = COMPLIANCE_GROUPS[groupBy];

    return prisma.$queryRaw<ComplianceRow[]>`
      SELECT ${key} AS id, ${name} AS name, ${COMPLIANCE_FIGURES}
      FROM (${selectScheduledTaskOutcomes(range)}) s
      ${join}
      GROUP BY ${key}, ${name}
      ORDER BY "onTimePercent" ASC NULLS LAST, ${name} ASC NULLS LAST, ${key}
      LIMIT ${limit}
      OFFSET ${getSkipValue(page, limit)}
    `;
  },
};
