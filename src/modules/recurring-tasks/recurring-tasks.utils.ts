import { MS_PER_DAY } from "../../utils";

/**
 * The first threshold above `reading` on the grid `anchor + k × interval`.
 * Anchored, so it doesn't drift; overshoots skip ahead, with no backlog.
 * E.g. anchor 1250, interval 250: reading 1250 gives 1500, 1600 gives 1750.
 */
export const nextGridThreshold = (anchor: number, interval: number, reading: number): number =>
  reading < anchor ? anchor : anchor + (Math.floor((reading - anchor) / interval) + 1) * interval;

/**
 * The task's due date (latest grid slot not after `now`) and the next one. A
 * schedule that fell behind skips ahead instead of one stale task per night.
 * Fixed 24h days, so daylight saving doesn't shift the time.
 */
export const getTimeScheduleSlots = (
  nextDueAt: Date,
  intervalDays: number,
  now: Date,
): { dueDate: Date; followingDueAt: Date } => {
  const interval = intervalDays * MS_PER_DAY;
  const missedSlots = Math.max(0, Math.floor((now.getTime() - nextDueAt.getTime()) / interval));
  const dueDate = new Date(nextDueAt.getTime() + missedSlots * interval);

  return { dueDate, followingDueAt: new Date(dueDate.getTime() + interval) };
};

/** The task description for a meter-triggered task: the schedule's own text, plus what fired it. */
export const buildMeterTaskDescription = (
  description: string | null,
  meter: { name: string; unit: string },
  reading: number,
  threshold: number,
): string => {
  const trigger = `Triggered by meter: ${meter.name} reached ${reading} ${meter.unit} (due at ${threshold}).`;

  return description ? `${description}\n\n${trigger}` : trigger;
};

export const buildMeterServiceDueMessage = (
  title: string,
  meter: { name: string; unit: string },
  reading: number,
  threshold: number,
): string =>
  `Service due soon: "${title}" on ${meter.name} is due at ${threshold} ${meter.unit} (now ${reading}).`;
