import request from "supertest";

import app from "../../../src/app";
import { prisma } from "../../../src/config";
import {
  asUser,
  createAdminUser,
  createManagerUser,
  createTestInventoryItem,
  createTestSupplier,
} from "../helpers";

describe("reorders and suppliers", () => {
  it("should show the supplier's name and contact details on the reorder row", async () => {
    const admin = await createAdminUser();
    const supplier = await createTestSupplier({
      name: "Grainger",
      contactName: "Dana Whitfield",
      phone: "555-0100",
      email: "orders@grainger.example.com",
    });
    const item = await createTestInventoryItem({ quantity: 1, supplierId: supplier.id });

    const response = await request(app)
      .post("/api/v1/reorders")
      .set(asUser(admin))
      .send({ inventoryItemId: item.id });

    expect(response.status).toBe(201);
    expect(response.body.data.inventoryItem).toMatchObject({
      supplier: "Grainger",
      supplierId: supplier.id,
      supplierContact: {
        contactName: "Dana Whitfield",
        phone: "555-0100",
        email: "orders@grainger.example.com",
      },
    });
  });

  it("should show no supplier and no contact for an item without one", async () => {
    const admin = await createAdminUser();
    const item = await createTestInventoryItem({ quantity: 1 });

    const response = await request(app)
      .post("/api/v1/reorders")
      .set(asUser(admin))
      .send({ inventoryItemId: item.id });

    expect(response.body.data.inventoryItem).toMatchObject({
      supplier: null,
      supplierId: null,
      supplierContact: null,
    });
  });

  it("should freeze the supplier's name on receipt, so a later rename leaves past orders alone", async () => {
    const manager = await createManagerUser();
    const supplier = await createTestSupplier({ name: "Acme" });
    const item = await createTestInventoryItem({ supplierId: supplier.id });
    const order = await prisma.reorder.create({
      data: { inventoryItemId: item.id, quantity: 2, status: "ORDERED", unitCostAtRaise: "5.00" },
    });

    const received = await request(app)
      .patch(`/api/v1/reorders/${order.id}/receive`)
      .set(asUser(manager))
      .send({ receivedUnitCost: "6.00" });

    expect(received.status).toBe(200);

    await request(app)
      .patch(`/api/v1/suppliers/${supplier.id}`)
      .set(asUser(manager))
      .send({ name: "Acme Industrial" });

    const stored = await prisma.reorder.findUniqueOrThrow({ where: { id: order.id } });

    expect(stored.receivedSupplier).toBe("Acme");
  });
});
