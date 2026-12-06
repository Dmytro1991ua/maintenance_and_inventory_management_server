import request from "supertest";

import app from "../../../src/app";
import { prisma } from "../../../src/config";
import { changeLogRepository } from "../../../src/modules/change-log/change-log.repository";
import {
  asUser,
  createAdminUser,
  createManagerUser,
  createTechnicianUser,
  createTestInventoryItem,
  createTestTask,
  onlyEntry,
} from "../helpers";

type TestUser = Awaited<ReturnType<typeof createAdminUser>>;

const patchItem = (actor: TestUser, path: string, body: object) =>
  request(app).patch(`/api/v1/inventory/${path}`).set(asUser(actor)).send(body);

afterEach(() => jest.restoreAllMocks());

describe("change log — inventory", () => {
  it("should record who created an item and its filled-in fields, including the cost", async () => {
    const manager = await createManagerUser();

    const response = await request(app).post("/api/v1/inventory").set(asUser(manager)).send({
      name: "Priced Item",
      serialNumber: "PRICED-001",
      category: "TOOLS",
      quantity: 5,
      minStockLevel: 2,
      unitCost: "8.5",
    });

    expect(response.status).toBe(201);

    const entry = await onlyEntry("INVENTORY_ITEM");

    expect(entry).toMatchObject({
      action: "CREATE",
      entityId: response.body.data.id,
      entityLabel: "Priced Item",
      userId: manager.id,
    });
    expect(entry.changes).toEqual([
      { field: "name", oldValue: null, newValue: "Priced Item" },
      { field: "serialNumber", oldValue: null, newValue: "PRICED-001" },
      { field: "category", oldValue: null, newValue: "TOOLS" },
      { field: "quantity", oldValue: null, newValue: 5 },
      { field: "minStockLevel", oldValue: null, newValue: 2 },
      { field: "unitCost", oldValue: null, newValue: "8.50" },
    ]);
  });

  it("should record a cost change as old and new amounts", async () => {
    const manager = await createManagerUser();
    const item = await createTestInventoryItem({ unitCost: "8.5" });

    const response = await patchItem(manager, item.id, { unitCost: "9.75" });

    expect(response.status).toBe(200);

    const entry = await onlyEntry("INVENTORY_ITEM");

    expect(entry).toMatchObject({ action: "UPDATE", entityId: item.id, userId: manager.id });
    expect(entry.changes).toEqual([{ field: "unitCost", oldValue: "8.50", newValue: "9.75" }]);
  });

  it("should record only the fields an edit changed, under the new name", async () => {
    const manager = await createManagerUser();
    const item = await createTestInventoryItem({ name: "Drill", minStockLevel: 5 });

    await patchItem(manager, item.id, { name: "Cordless Drill", minStockLevel: 5 });

    const entry = await onlyEntry("INVENTORY_ITEM");

    expect(entry.entityLabel).toBe("Cordless Drill");
    expect(entry.changes).toEqual([
      { field: "name", oldValue: "Drill", newValue: "Cordless Drill" },
    ]);
  });

  it("should record nothing when an edit changes nothing, even a cost written differently", async () => {
    const manager = await createManagerUser();
    const item = await createTestInventoryItem({ name: "Drill", unitCost: "8.5" });

    const response = await patchItem(manager, item.id, { name: "Drill", unitCost: "8.50" });

    expect(response.status).toBe(200);
    expect(await prisma.changeLog.count()).toBe(0);
  });

  it("should record nothing for a rejected edit", async () => {
    const manager = await createManagerUser();
    const item = await createTestInventoryItem();

    const response = await patchItem(manager, item.id, { quantity: -1 });

    expect(response.status).toBe(400);
    expect(await prisma.changeLog.count()).toBe(0);
  });

  it("should record a manual restock with the quantity before and after", async () => {
    const manager = await createManagerUser();
    const item = await createTestInventoryItem({ quantity: 12 });

    const response = await patchItem(manager, `${item.id}/restock`, { quantityToAdd: 5 });

    expect(response.status).toBe(200);

    const entry = await onlyEntry("INVENTORY_ITEM");

    expect(entry).toMatchObject({ action: "UPDATE", entityId: item.id, userId: manager.id });
    expect(entry.changes).toEqual([{ field: "quantity", oldValue: 12, newValue: 17 }]);
  });

  it("should record nothing when a technician is refused a restock", async () => {
    const tech = await createTechnicianUser();
    const item = await createTestInventoryItem({ quantity: 12 });

    const response = await patchItem(tech, `${item.id}/restock`, { quantityToAdd: 5 });

    expect(response.status).toBe(403);
    expect(await prisma.changeLog.count()).toBe(0);
  });

  it("should not record stock added when a reorder is received", async () => {
    const admin = await createAdminUser();
    const item = await createTestInventoryItem({ quantity: 2, reorderQuantity: 10 });
    const raised = await request(app)
      .post("/api/v1/reorders")
      .set(asUser(admin))
      .send({ inventoryItemId: item.id });

    await request(app).patch(`/api/v1/reorders/${raised.body.data.id}/order`).set(asUser(admin));
    await request(app).patch(`/api/v1/reorders/${raised.body.data.id}/receive`).set(asUser(admin));

    expect(
      (await prisma.inventoryItem.findUniqueOrThrow({ where: { id: item.id } })).quantity,
    ).toBe(12);
    expect(await prisma.changeLog.count({ where: { entityType: "INVENTORY_ITEM" } })).toBe(0);
  });

  it("should record a deleted item with its old values", async () => {
    const admin = await createAdminUser();
    const item = await createTestInventoryItem({ name: "Old Drill", quantity: 3 });

    const response = await request(app).delete(`/api/v1/inventory/${item.id}`).set(asUser(admin));

    expect(response.status).toBe(204);

    const entry = await onlyEntry("INVENTORY_ITEM");

    expect(entry).toMatchObject({
      action: "DELETE",
      entityId: item.id,
      entityLabel: "Old Drill",
      userId: admin.id,
    });
    expect(entry.changes).toEqual(
      expect.arrayContaining([
        { field: "name", oldValue: "Old Drill", newValue: null },
        { field: "quantity", oldValue: 3, newValue: null },
      ]),
    );
  });

  it("should record nothing when deleting an item that tasks have used", async () => {
    const admin = await createAdminUser();
    const item = await createTestInventoryItem();
    const task = await createTestTask();

    await prisma.taskPartUsage.create({
      data: { taskId: task.id, inventoryItemId: item.id, quantity: 1 },
    });

    const response = await request(app).delete(`/api/v1/inventory/${item.id}`).set(asUser(admin));

    expect(response.status).toBe(409);
    expect(await prisma.changeLog.count()).toBe(0);
  });

  it("should not apply a change whose entry cannot be written", async () => {
    const manager = await createManagerUser();
    const item = await createTestInventoryItem({ quantity: 12 });

    jest.spyOn(changeLogRepository, "record").mockRejectedValueOnce(new Error("log failed"));

    const response = await patchItem(manager, `${item.id}/restock`, { quantityToAdd: 5 });

    expect(response.status).toBe(500);
    expect(
      (await prisma.inventoryItem.findUniqueOrThrow({ where: { id: item.id } })).quantity,
    ).toBe(12);
    expect(await prisma.changeLog.count()).toBe(0);
  });
});
