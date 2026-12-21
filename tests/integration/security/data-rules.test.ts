import request from "supertest";

import app from "../../../src/app";
import { prisma } from "../../../src/config";

jest.mock("../../../src/shared/email.service", () => ({
  emailService: { sendTaskAssignment: jest.fn().mockResolvedValue(undefined) },
}));

import { checkWarrantyExpiry } from "../../../src/jobs/cron/assets/checkWarrantyExpiry";
import { generateRecurringTasks } from "../../../src/jobs/cron/tasks/generateRecurringTasks";
import {
  asUser,
  createAdminUser,
  createManagerUser,
  createTechnicianUser,
  createTestAsset,
  createTestInventoryItem,
  createTestMeter,
  createTestMeterSchedule,
  createTestRecurringTask,
  createTestTask,
} from "../helpers";

const MAX_DB_INTEGER = 2_147_483_647;
const MS_PER_DAY = 24 * 60 * 60 * 1000;

const newItem = (overrides: object = {}) => ({
  name: "Air filter",
  serialNumber: `SN-${Math.random().toString(36).slice(2, 10)}`,
  category: "HVAC",
  quantity: 5,
  minStockLevel: 2,
  ...overrides,
});

describe("date inputs", () => {
  it.each([
    ["an impossible calendar date", "2026-02-30"],
    ["a year past 9999", "+275000-01-01"],
    ["a date before 1900", "1899-12-31"],
    ["an empty string", ""],
  ])("should refuse %s with 400", async (_label, value) => {
    const manager = await createManagerUser();

    const response = await request(app)
      .post("/api/v1/assets")
      .set(asUser(manager))
      .send({
        name: "Pump",
        serialNumber: `P-${Math.random()}`,
        category: "PLUMBING",
        location: "Basement",
        installDate: value,
      });

    expect(response.status).toBe(400);
  });

  it("should store null, not 1970, for an asset's cleared warranty date", async () => {
    const manager = await createManagerUser();
    const asset = await createTestAsset({ warrantyExpiresAt: new Date("2027-01-01") });

    const response = await request(app)
      .patch(`/api/v1/assets/${asset.id}`)
      .set(asUser(manager))
      .send({ warrantyExpiresAt: null });

    expect(response.status).toBe(200);
    expect(
      (await prisma.asset.findUniqueOrThrow({ where: { id: asset.id } })).warrantyExpiresAt,
    ).toBeNull();
  });
});

describe("report ranges", () => {
  it("should refuse a daily series longer than the bucket limit", async () => {
    const manager = await createManagerUser();

    const response = await request(app)
      .get("/api/v1/reports/throughput?from=2000-01-01&to=2026-01-01&groupBy=day")
      .set(asUser(manager));

    expect(response.status).toBe(400);
    expect(response.body.error.message).toMatch(/Range too long for groupBy=day/);
  });

  it("should allow the same range grouped by month", async () => {
    const manager = await createManagerUser();

    const response = await request(app)
      .get("/api/v1/reports/throughput?from=2000-01-01&to=2026-01-01&groupBy=month")
      .set(asUser(manager));

    expect(response.status).toBe(200);
  });

  it("should refuse a spend series that ends before it starts", async () => {
    const manager = await createManagerUser();

    const response = await request(app)
      .get("/api/v1/reports/spend?from=2026-06-01&to=2026-01-01")
      .set(asUser(manager));

    expect(response.status).toBe(400);
  });
});

describe("inventory numbers", () => {
  it.each([
    ["null", { quantity: null }],
    ["an empty string", { quantity: "" }],
    ["a value past the database limit", { quantity: MAX_DB_INTEGER + 1 }],
    ["a fraction", { minStockLevel: 1.5 }],
  ])("should refuse %s with 400, not store 0 or crash", async (_label, overrides) => {
    const manager = await createManagerUser();

    const response = await request(app)
      .post("/api/v1/inventory")
      .set(asUser(manager))
      .send(newItem(overrides));

    expect(response.status).toBe(400);
    expect(await prisma.inventoryItem.count()).toBe(0);
  });

  it("should accept a numeric string", async () => {
    const manager = await createManagerUser();

    const response = await request(app)
      .post("/api/v1/inventory")
      .set(asUser(manager))
      .send(newItem({ quantity: "7" }));

    expect(response.status).toBe(201);
    expect(response.body.data.quantity).toBe(7);
  });

  it("should refuse a restock that would pass the database limit", async () => {
    const manager = await createManagerUser();
    const item = await createTestInventoryItem({ quantity: MAX_DB_INTEGER - 5 });

    const response = await request(app)
      .patch(`/api/v1/inventory/${item.id}/restock`)
      .set(asUser(manager))
      .send({ quantityToAdd: 10 });

    expect(response.status).toBe(409);
    expect(
      (await prisma.inventoryItem.findUniqueOrThrow({ where: { id: item.id } })).quantity,
    ).toBe(MAX_DB_INTEGER - 5);
  });

  it("should refuse task parts with a quantity past the database limit", async () => {
    const admin = await createAdminUser();
    const item = await createTestInventoryItem({ quantity: 5 });
    const task = await createTestTask({ afterPhotoUrl: "https://storage.example.com/a.jpg" });

    const response = await request(app)
      .post(`/api/v1/tasks/${task.id}/complete`)
      .set(asUser(admin))
      .send({ partsUsed: [{ inventoryItemId: item.id, quantity: MAX_DB_INTEGER + 1 }] });

    expect(response.status).toBe(400);
  });

  it("should never store negative stock, even written directly", async () => {
    const item = await createTestInventoryItem({ quantity: 1 });

    await expect(
      prisma.inventoryItem.update({ where: { id: item.id }, data: { quantity: -1 } }),
    ).rejects.toThrow();
  });
});

describe("inventory names", () => {
  it("should trim spaces from a name and serial number, and refuse a blank name", async () => {
    const manager = await createManagerUser();

    const trimmed = await request(app)
      .post("/api/v1/inventory")
      .set(asUser(manager))
      .send(newItem({ name: "  Air filter  ", serialNumber: "  SN-TRIM  " }));
    const blank = await request(app)
      .post("/api/v1/inventory")
      .set(asUser(manager))
      .send(newItem({ name: "   " }));

    expect(trimmed.status).toBe(201);
    expect(trimmed.body.data).toMatchObject({ name: "Air filter", serialNumber: "SN-TRIM" });
    expect(blank.status).toBe(400);
  });
});

describe("inventory stock status", () => {
  it("should count each item in exactly one bucket, with an empty item out of stock", async () => {
    const tech = await createTechnicianUser();
    await createTestInventoryItem({ quantity: 0, minStockLevel: 0 }); // out of stock
    await createTestInventoryItem({ quantity: 3, minStockLevel: 3 }); // in stock
    await createTestInventoryItem({ quantity: 2, minStockLevel: 3 }); // low

    const stats = await request(app).get("/api/v1/inventory/stats").set(asUser(tech));
    const dashboard = await request(app).get("/api/v1/dashboard/stats").set(asUser(tech));

    expect(stats.body.data).toMatchObject({ total: 3, inStock: 1, lowStock: 1, outOfStock: 1 });
    expect(dashboard.status).toBe(200);
  });

  it("should list an empty item with a minimum of 0 under OUT_OF_STOCK only", async () => {
    const tech = await createTechnicianUser();
    const empty = await createTestInventoryItem({ quantity: 0, minStockLevel: 0 });

    const ids = async (status: string) =>
      (
        await request(app).get(`/api/v1/inventory?status=${status}`).set(asUser(tech))
      ).body.data.map((item: { id: string }) => item.id);

    expect(await ids("OUT_OF_STOCK")).toEqual([empty.id]);
    expect(await ids("IN_STOCK")).toEqual([]);
  });
});

describe("search treats % and _ as plain characters", () => {
  it("should match a literal % in inventory and task search", async () => {
    const tech = await createTechnicianUser();
    const literal = await createTestInventoryItem({ name: "Filter 100% cotton" });
    await createTestInventoryItem({ name: "Filter 1000 cotton" });
    const task = await createTestTask({ title: "Check unit_a" });
    await createTestTask({ title: "Check unitXa" });

    const items = await request(app)
      .get(`/api/v1/inventory?search=${encodeURIComponent("100%")}`)
      .set(asUser(tech));
    const tasks = await request(app)
      .get(`/api/v1/tasks?search=${encodeURIComponent("unit_a")}`)
      .set(asUser(await createAdminUser()));

    expect(items.body.data.map((item: { id: string }) => item.id)).toEqual([literal.id]);
    expect(tasks.body.data.map((found: { id: string }) => found.id)).toEqual([task.id]);
  });
});

describe("GET /api/v1/dashboard/stats completedThisMonth", () => {
  it("should count tasks by when they were completed, not when they were last edited", async () => {
    const admin = await createAdminUser();
    const longAgo = new Date(Date.now() - 90 * MS_PER_DAY);
    // Completed months ago, edited today: updatedAt is now, completedAt is not.
    await createTestTask({ status: "DONE", completedAt: longAgo });
    await createTestTask({ status: "DONE", completedAt: new Date() });

    const response = await request(app).get("/api/v1/dashboard/stats").set(asUser(admin));

    expect(response.body.data.tasks.completedThisMonth).toBe(1);
  });
});

describe("GET /api/v1/tasks?overdue=true", () => {
  it("should not list cancelled tasks as overdue", async () => {
    const admin = await createAdminUser();
    const yesterday = new Date(Date.now() - MS_PER_DAY);
    const open = await createTestTask({ dueDate: yesterday });
    await createTestTask({ dueDate: yesterday, status: "CANCELLED" });
    await createTestTask({ dueDate: yesterday, status: "DONE" });

    const response = await request(app).get("/api/v1/tasks?overdue=true").set(asUser(admin));

    expect(response.body.data.map((task: { id: string }) => task.id)).toEqual([open.id]);
  });
});

describe("warranty reminders after the date changes", () => {
  it("should send a new reminder when the warranty date is moved", async () => {
    const manager = await createManagerUser();
    const soon = new Date(Date.now() + 10 * MS_PER_DAY);
    const asset = await createTestAsset({ warrantyExpiresAt: soon });

    await checkWarrantyExpiry();
    await request(app)
      .patch(`/api/v1/assets/${asset.id}`)
      .set(asUser(manager))
      .send({ warrantyExpiresAt: new Date(soon.getTime() + 5 * MS_PER_DAY).toISOString() });
    await checkWarrantyExpiry();

    const notifications = await prisma.notification.findMany({
      where: { userId: manager.id, relatedEntityId: asset.id },
    });
    expect(notifications).toHaveLength(2);
    expect(notifications.filter((notification) => !notification.isRead)).toHaveLength(1);
  });
});

describe("retired assets get no new maintenance tasks", () => {
  it("should not generate a time-scheduled task for a retired asset", async () => {
    const asset = await createTestAsset({ status: "RETIRED" });
    const schedule = await createTestRecurringTask({
      nextDueAt: new Date(Date.now() - 60 * 60 * 1000),
    });
    await prisma.recurringTask.update({ where: { id: schedule.id }, data: { assetId: asset.id } });

    await generateRecurringTasks();

    expect(await prisma.task.count({ where: { recurringTaskId: schedule.id } })).toBe(0);
  });

  it("should not fire a meter schedule on a retired asset", async () => {
    const tech = await createTechnicianUser();
    const asset = await createTestAsset({ status: "RETIRED" });
    const meter = await createTestMeter({ assetId: asset.id });
    const schedule = await createTestMeterSchedule({
      meterId: meter.id,
      intervalReading: 250,
      firstDueReading: 250,
    });

    await request(app)
      .post(`/api/v1/meters/${meter.id}/readings`)
      .set(asUser(tech))
      .send({ value: 300 });

    expect(await prisma.task.count({ where: { recurringTaskId: schedule.id } })).toBe(0);
  });
});
