import request from "supertest";

import { Prisma } from "../../../src/generated/prisma/client";
import { inventoryRepository } from "../../../src/modules/inventory/inventory.repository";

import app from "../../../src/app";
import { prisma } from "../../../src/config";
import {
  asUser,
  createManagerUser,
  createTechnicianUser,
  createTestInventoryItem,
  createTestSupplier,
  onlyEntry,
} from "../helpers";

const NONEXISTENT_ID = "00000000-0000-0000-0000-000000000000";

const newItem = (supplierId?: string | null) => ({
  name: "Cordless Drill",
  serialNumber: "SN-SUP-1",
  category: "TOOLS",
  quantity: 12,
  minStockLevel: 5,
  ...(supplierId !== undefined && { supplierId }),
});

describe("inventory items and suppliers", () => {
  describe("POST /api/v1/inventory", () => {
    it("should link the new item to a supplier and return the supplier's name", async () => {
      const manager = await createManagerUser();
      const supplier = await createTestSupplier({ name: "Grainger" });

      const response = await request(app)
        .post("/api/v1/inventory")
        .set(asUser(manager))
        .send(newItem(supplier.id));

      expect(response.status).toBe(201);
      expect(response.body.data).toMatchObject({ supplier: "Grainger", supplierId: supplier.id });

      const entry = await onlyEntry("INVENTORY_ITEM");

      expect(entry.changes).toContainEqual({
        field: "supplierId",
        oldValue: null,
        newValue: supplier.id,
      });
    });

    it("should create an item with no supplier", async () => {
      const manager = await createManagerUser();

      const response = await request(app)
        .post("/api/v1/inventory")
        .set(asUser(manager))
        .send(newItem());

      expect(response.status).toBe(201);
      expect(response.body.data).toMatchObject({ supplier: null, supplierId: null });
    });

    it.each([
      ["an unknown supplier", NONEXISTENT_ID, 404],
      ["a malformed supplier id", "not-a-uuid", 400],
    ])("should refuse %s and create nothing", async (_label, supplierId, status) => {
      const manager = await createManagerUser();

      const response = await request(app)
        .post("/api/v1/inventory")
        .set(asUser(manager))
        .send(newItem(supplierId));

      expect(response.status).toBe(status);
      expect(await prisma.inventoryItem.count()).toBe(0);
    });

    it("should refuse the old typed supplier field instead of dropping it silently", async () => {
      const manager = await createManagerUser();

      const response = await request(app)
        .post("/api/v1/inventory")
        .set(asUser(manager))
        .send({ ...newItem(), supplier: "Acme Supplies" });

      expect(response.status).toBe(400);
      expect(await prisma.inventoryItem.count()).toBe(0);
    });

    it("should refuse an inactive supplier", async () => {
      const manager = await createManagerUser();
      const supplier = await createTestSupplier({ isActive: false });

      const response = await request(app)
        .post("/api/v1/inventory")
        .set(asUser(manager))
        .send(newItem(supplier.id));

      expect(response.status).toBe(409);
      expect(await prisma.inventoryItem.count()).toBe(0);
    });
  });

  describe("PATCH /api/v1/inventory/:id", () => {
    it("should move an item to another supplier, then clear it, and record both changes", async () => {
      const manager = await createManagerUser();
      const first = await createTestSupplier({ name: "Acme" });
      const second = await createTestSupplier({ name: "Grainger" });
      const item = await createTestInventoryItem({ supplierId: first.id });
      const patch = (body: object) =>
        request(app).patch(`/api/v1/inventory/${item.id}`).set(asUser(manager)).send(body);

      const moved = await patch({ supplierId: second.id });
      const cleared = await patch({ supplierId: null });

      expect(moved.body.data).toMatchObject({ supplier: "Grainger", supplierId: second.id });
      expect(cleared.body.data).toMatchObject({ supplier: null, supplierId: null });

      const changes = await prisma.changeLog.findMany({
        where: { entityType: "INVENTORY_ITEM" },
        orderBy: { createdAt: "asc" },
      });

      expect(changes.map((entry) => entry.changes)).toEqual([
        [{ field: "supplierId", oldValue: first.id, newValue: second.id }],
        [{ field: "supplierId", oldValue: second.id, newValue: null }],
      ]);
    });

    it("should refuse an inactive or unknown supplier and keep the current one", async () => {
      const manager = await createManagerUser();
      const current = await createTestSupplier({ name: "Acme" });
      const inactive = await createTestSupplier({ name: "Dormant", isActive: false });
      const item = await createTestInventoryItem({ supplierId: current.id });
      const patch = (body: object) =>
        request(app).patch(`/api/v1/inventory/${item.id}`).set(asUser(manager)).send(body);

      const toInactive = await patch({ supplierId: inactive.id });
      const toUnknown = await patch({ supplierId: NONEXISTENT_ID });

      expect(toInactive.status).toBe(409);
      expect(toUnknown.status).toBe(404);
      expect(
        (await prisma.inventoryItem.findUniqueOrThrow({ where: { id: item.id } })).supplierId,
      ).toBe(current.id);
    });

    it("should let an item keep its supplier after it is deactivated, through an unrelated edit", async () => {
      const manager = await createManagerUser();
      const supplier = await createTestSupplier({ name: "Acme" });
      const item = await createTestInventoryItem({ supplierId: supplier.id });

      await prisma.supplier.update({ where: { id: supplier.id }, data: { isActive: false } });

      const response = await request(app)
        .patch(`/api/v1/inventory/${item.id}`)
        .set(asUser(manager))
        .send({ quantity: 3, supplierId: supplier.id });

      expect(response.status).toBe(200);
      expect(response.body.data).toMatchObject({ quantity: 3, supplier: "Acme" });
    });

    it("should refuse the old typed supplier field", async () => {
      const manager = await createManagerUser();
      const item = await createTestInventoryItem();

      const response = await request(app)
        .patch(`/api/v1/inventory/${item.id}`)
        .set(asUser(manager))
        .send({ supplier: "Acme Supplies" });

      expect(response.status).toBe(400);
    });

    it("should show a renamed supplier on the item at once", async () => {
      const manager = await createManagerUser();
      const supplier = await createTestSupplier({ name: "Acme" });
      const item = await createTestInventoryItem({ supplierId: supplier.id });

      await request(app)
        .patch(`/api/v1/suppliers/${supplier.id}`)
        .set(asUser(manager))
        .send({ name: "Acme Industrial" });

      const response = await request(app).get(`/api/v1/inventory/${item.id}`).set(asUser(manager));

      expect(response.body.data.supplier).toBe("Acme Industrial");
    });
  });

  describe("reading items", () => {
    it("should return the supplier's name on both list queries and the single item", async () => {
      const technician = await createTechnicianUser();
      const supplier = await createTestSupplier({ name: "Grainger" });
      const item = await createTestInventoryItem({
        supplierId: supplier.id,
        quantity: 1,
        minStockLevel: 5,
      });
      const supplierOf = (response: request.Response) =>
        response.body.data.map((row: { supplier: string | null }) => row.supplier);

      const plain = await request(app).get("/api/v1/inventory").set(asUser(technician));
      // The status filter takes the raw-SQL path.
      const filtered = await request(app)
        .get("/api/v1/inventory?status=LOW_STOCK")
        .set(asUser(technician));
      const single = await request(app).get(`/api/v1/inventory/${item.id}`).set(asUser(technician));

      expect(supplierOf(plain)).toEqual(["Grainger"]);
      expect(supplierOf(filtered)).toEqual(["Grainger"]);
      expect(filtered.body.data[0].supplierId).toBe(supplier.id);
      expect(single.body.data).toMatchObject({ supplier: "Grainger", supplierId: supplier.id });
    });

    it("should not show the old typed name once an item has no supplier record", async () => {
      const technician = await createTechnicianUser();
      const item = await createTestInventoryItem();

      await prisma.inventoryItem.update({
        where: { id: item.id },
        data: { supplier: "Typed Name" },
      });

      const response = await request(app)
        .get(`/api/v1/inventory/${item.id}`)
        .set(asUser(technician));

      expect(response.body.data).toMatchObject({ supplier: null, supplierId: null });
    });
  });
  describe("a supplier deleted while an item is being saved", () => {
    afterEach(() => jest.restoreAllMocks());

    const foreignKeyError = () =>
      new Prisma.PrismaClientKnownRequestError("foreign key", {
        code: "P2003",
        clientVersion: "x",
      });

    it("should answer 404 on create", async () => {
      const manager = await createManagerUser();
      const supplier = await createTestSupplier();
      jest.spyOn(inventoryRepository, "create").mockRejectedValueOnce(foreignKeyError());

      const response = await request(app)
        .post("/api/v1/inventory")
        .set(asUser(manager))
        .send(newItem(supplier.id));

      expect(response.status).toBe(404);
      expect(response.body.error.message).toBe("Supplier not found");
    });

    it("should answer 404 on update", async () => {
      const manager = await createManagerUser();
      const supplier = await createTestSupplier();
      const item = await createTestInventoryItem();
      jest.spyOn(inventoryRepository, "update").mockRejectedValueOnce(foreignKeyError());

      const response = await request(app)
        .patch(`/api/v1/inventory/${item.id}`)
        .set(asUser(manager))
        .send({ supplierId: supplier.id });

      expect(response.status).toBe(404);
      expect(response.body.error.message).toBe("Supplier not found");
    });
  });
});
