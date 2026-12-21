import { prisma } from "../../../src/config";
import { generateRecurringTasks } from "../../../src/jobs/cron/tasks/generateRecurringTasks";
import {
  createManagerUser,
  createTechnicianUser,
  createTestRecurringTask,
  createTestTask,
} from "../helpers";

// PAST is many intervals behind; FUTURE is never due. JUST_DUE fell due an hour
// ago, so one run advances it by exactly one interval.
const PAST = new Date("2026-01-05T00:00:00.000Z");
const FUTURE = new Date("2999-01-01T00:00:00.000Z");
const MS_PER_DAY = 24 * 60 * 60 * 1000;
const JUST_DUE = new Date(Date.now() - 60 * 60 * 1000);
const afterOneWeek = (date: Date) => new Date(date.getTime() + 7 * MS_PER_DAY).toISOString();

const tasksFor = (recurringTaskId: string) =>
  prisma.task.findMany({ where: { recurringTaskId }, orderBy: { createdAt: "asc" } });

const nextDueAt = async (id: string) =>
  (await prisma.recurringTask.findUniqueOrThrow({ where: { id } })).nextDueAt?.toISOString();

describe("generateRecurringTasks", () => {
  it("should create an OPEN task copying the schedule, due on the schedule's date", async () => {
    const technician = await createTechnicianUser();
    const schedule = await createTestRecurringTask({
      title: "Replace HVAC filter",
      description: "Use a MERV-13 unit.",
      priority: "HIGH",
      category: "HVAC",
      assignedTo: technician.id,
      nextDueAt: JUST_DUE,
    });

    await generateRecurringTasks();

    const tasks = await tasksFor(schedule.id);
    expect(tasks).toHaveLength(1);
    expect(tasks[0]).toMatchObject({
      title: "Replace HVAC filter",
      description: "Use a MERV-13 unit.",
      priority: "HIGH",
      category: "HVAC",
      assignedTo: technician.id,
      status: "OPEN",
      recurringTaskId: schedule.id,
    });
    expect(tasks[0].dueDate?.toISOString()).toBe(JUST_DUE.toISOString());
  });

  it("should advance the schedule by its interval from the previous due date", async () => {
    const schedule = await createTestRecurringTask({ intervalDays: 7, nextDueAt: JUST_DUE });

    await generateRecurringTasks();

    expect(await nextDueAt(schedule.id)).toBe(afterOneWeek(JUST_DUE));
  });

  it("should skip schedules that aren't due yet, leaving them untouched", async () => {
    const schedule = await createTestRecurringTask({ nextDueAt: FUTURE });

    await generateRecurringTasks();

    expect(await tasksFor(schedule.id)).toHaveLength(0);
    expect(await nextDueAt(schedule.id)).toBe(FUTURE.toISOString());
  });

  it("should skip paused schedules even when they are overdue", async () => {
    const schedule = await createTestRecurringTask({ isActive: false, nextDueAt: PAST });

    await generateRecurringTasks();

    expect(await tasksFor(schedule.id)).toHaveLength(0);
    expect(await nextDueAt(schedule.id)).toBe(PAST.toISOString());
  });

  it("should generate for every due schedule in one run", async () => {
    const manager = await createManagerUser();
    const a = await createTestRecurringTask({ createdBy: manager.id, title: "A" });
    const b = await createTestRecurringTask({ createdBy: manager.id, title: "B" });
    const notDue = await createTestRecurringTask({ createdBy: manager.id, nextDueAt: FUTURE });

    await generateRecurringTasks();

    expect(await tasksFor(a.id)).toHaveLength(1);
    expect(await tasksFor(b.id)).toHaveLength(1);
    expect(await tasksFor(notDue.id)).toHaveLength(0);
  });

  it("should leave the task unassigned when the schedule has no default assignee", async () => {
    const schedule = await createTestRecurringTask({ assignedTo: null });

    await generateRecurringTasks();

    expect((await tasksFor(schedule.id))[0].assignedTo).toBeNull();
  });

  describe("inactive default assignee", () => {
    it("should create the task unassigned, and still advance the schedule", async () => {
      const technician = await createTechnicianUser({ status: "INACTIVE" });
      const schedule = await createTestRecurringTask({
        assignedTo: technician.id,
        nextDueAt: JUST_DUE,
      });

      await generateRecurringTasks();

      const tasks = await tasksFor(schedule.id);
      expect(tasks).toHaveLength(1);
      expect(tasks[0].assignedTo).toBeNull();
      expect(await nextDueAt(schedule.id)).toBe(afterOneWeek(JUST_DUE));
    });

    it("should assign it again once the assignee is reactivated", async () => {
      const technician = await createTechnicianUser({ status: "INACTIVE" });
      const schedule = await createTestRecurringTask({ assignedTo: technician.id });
      await prisma.user.update({ where: { id: technician.id }, data: { status: "ACTIVE" } });

      await generateRecurringTasks();

      expect((await tasksFor(schedule.id))[0].assignedTo).toBe(technician.id);
    });
  });

  describe("busy default assignee", () => {
    // A technician may only hold one active task, so a schedule whose assignee is
    // busy still generates its task, just unassigned for a manager to pick up.
    it.each(["OPEN", "IN_PROGRESS"] as const)(
      "should create the task unassigned when the assignee already has an %s task",
      async (status) => {
        const technician = await createTechnicianUser();
        await createTestTask({ assignedTo: technician.id, status });
        const schedule = await createTestRecurringTask({
          assignedTo: technician.id,
          nextDueAt: JUST_DUE,
        });

        await generateRecurringTasks();

        const tasks = await tasksFor(schedule.id);
        expect(tasks).toHaveLength(1);
        expect(tasks[0].assignedTo).toBeNull();
        // The schedule still advances: a PM task is never silently dropped.
        expect(await nextDueAt(schedule.id)).toBe(afterOneWeek(JUST_DUE));
      },
    );

    it.each(["DONE", "CANCELLED"] as const)(
      "should still assign the task when the assignee's other task is %s",
      async (status) => {
        const technician = await createTechnicianUser();
        await createTestTask({ assignedTo: technician.id, status });
        const schedule = await createTestRecurringTask({ assignedTo: technician.id });

        await generateRecurringTasks();

        expect((await tasksFor(schedule.id))[0].assignedTo).toBe(technician.id);
      },
    );
  });

  // A schedule that fell behind skips ahead: one task for the latest missed slot,
  // then the next slot after now, instead of one stale task per run.
  describe("catching up an overdue schedule", () => {
    const WEEK = 7 * MS_PER_DAY;

    const expectLatestMissedSlot = (dueDate: Date | null | undefined, now: number) => {
      const due = dueDate?.getTime() ?? Number.NaN;

      expect((due - PAST.getTime()) % WEEK).toBe(0);
      expect(due).toBeLessThanOrEqual(now);
      expect(due).toBeGreaterThan(now - WEEK);
    };

    it("should create one task for the latest missed slot and move the schedule past now", async () => {
      const schedule = await createTestRecurringTask({ intervalDays: 7, nextDueAt: PAST });
      const now = Date.now();

      await generateRecurringTasks();

      const tasks = await tasksFor(schedule.id);
      expect(tasks).toHaveLength(1);
      expectLatestMissedSlot(tasks[0].dueDate, now);

      const following = new Date((tasks[0].dueDate?.getTime() ?? 0) + WEEK).toISOString();
      expect(await nextDueAt(schedule.id)).toBe(following);
    });

    it("should create nothing more on the next run", async () => {
      const schedule = await createTestRecurringTask({ intervalDays: 7, nextDueAt: PAST });

      await generateRecurringTasks();
      await generateRecurringTasks();

      expect(await tasksFor(schedule.id)).toHaveLength(1);
    });

    it("should not create a stale task for a schedule resumed after a long pause", async () => {
      const schedule = await createTestRecurringTask({ isActive: false, nextDueAt: PAST });
      await prisma.recurringTask.update({ where: { id: schedule.id }, data: { isActive: true } });
      const now = Date.now();

      await generateRecurringTasks();

      const tasks = await tasksFor(schedule.id);
      expect(tasks).toHaveLength(1);
      expectLatestMissedSlot(tasks[0].dueDate, now);
    });
  });

  it("should do nothing, without error, when no schedule is due", async () => {
    await createTestRecurringTask({ nextDueAt: FUTURE });

    await expect(generateRecurringTasks()).resolves.toBeUndefined();
    expect(await prisma.task.count()).toBe(0);
  });
});
