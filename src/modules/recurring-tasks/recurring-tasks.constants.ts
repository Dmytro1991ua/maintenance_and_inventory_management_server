import { AssetStatus, Prisma } from "../../generated/prisma/client";

const SCHEDULE_FIELDS = {
  id: true,
  title: true,
  description: true,
  priority: true,
  category: true,
  assignedTo: true,
  assetId: true,
} as const;

export const RECURRING_TASK_SELECT = {
  ...SCHEDULE_FIELDS,
  assignee: {
    select: {
      id: true,
      userName: true,
      email: true,
    },
  },
  asset: { select: { id: true, name: true, serialNumber: true } },
  triggerType: true,
  intervalDays: true,
  nextDueAt: true,
  meterId: true,
  meter: { select: { id: true, name: true, unit: true, currentReading: true } },
  intervalReading: true,
  firstDueReading: true,
  nextDueReading: true,
  isActive: true,
  createdBy: true,
  createdAt: true,
  updatedAt: true,
} satisfies Prisma.RecurringTaskSelect;

export const METER_SCHEDULE_SELECT = {
  ...SCHEDULE_FIELDS,
  intervalReading: true,
  firstDueReading: true,
  nextDueReading: true,
  meter: { select: { id: true, name: true, unit: true, currentReading: true } },
} satisfies Prisma.RecurringTaskSelect;

export const RECURRING_TASK_NOT_FOUND_MESSAGE = "Recurring task not found";

export const SCHEDULE_ASSIGNEE_INACTIVE_MESSAGE =
  "A schedule's default assignee can't be an inactive user";

export const METER_SCHEDULE_FIXED_MESSAGE =
  "A meter schedule's interval and asset come from its meter and can't be changed";

// A meter schedule is "due soon" within this share of its interval of the next threshold.
export const METER_DUE_SOON_PERCENT = 10;

// A retired asset gets no more scheduled work; schedules with no asset still run.
// Jobs and dashboard counts share this, so a schedule nobody runs is never counted as due.
export const NOT_ON_RETIRED_ASSET = {
  OR: [{ assetId: null }, { asset: { status: { not: AssetStatus.RETIRED } } }],
} satisfies Prisma.RecurringTaskWhereInput;

// The same rule for raw SQL on `recurring_tasks rt`.
export const NOT_ON_RETIRED_ASSET_SQL = Prisma.sql`NOT EXISTS (
  SELECT 1 FROM assets a WHERE a.id = rt."assetId" AND a.status = 'RETIRED'::"AssetStatus"
)`;
