import request from "supertest";

import app from "../../../src/app";
import { prisma } from "../../../src/config";
import {
  asUser,
  createAdminUser,
  createManagerUser,
  createTechnicianUser,
  createTestInventoryItem,
  createTestSupplier,
  onlyEntry,
} from "../helpers";

const NONEXISTENT_ID = "00000000-0000-0000-0000-000000000000";

const names = (response: request.Response): string[] =>
  response.body.data.map((supplier: { name: string }) => supplier.name);

describe("GET /api/v1/suppliers", () => {
  it("should return 401 without a token", async () => {
    const response = await request(app).get("/api/v1/suppliers");

    expect(response.status).toBe(401);
  });

  it("should let a technician read the list, A to Z, with each supplier's item count", async () => {
    const technician = await createTechnicianUser();
    const grainger = await createTestSupplier({ name: "Grainger", phone: "555-0100" });

    await createTestSupplier({ name: "Acme" });
    await createTestInventoryItem({ supplierId: grainger.id });
    await createTestInventoryItem({ supplierId: grainger.id });

    const response = await request(app).get("/api/v1/suppliers").set(asUser(technician));

    expect(response.status).toBe(200);
    expect(response.body.data.map((s: { name: string }) => s.name)).toEqual(["Acme", "Grainger"]);
    expect(response.body.data[1]).toMatchObject({
      id: grainger.id,
      phone: "555-0100",
      contactName: null,
      isActive: true,
      itemCount: 2,
    });
    expect(response.body.data[0].itemCount).toBe(0);
    expect(response.body.meta).toEqual({ total: 2, page: 1, limit: 20, pages: 1 });
  });

  it("should search by name, contact name and email, ignoring case", async () => {
    const manager = await createManagerUser();

    await createTestSupplier({ name: "Acme" });
    await createTestSupplier({ name: "Bolt Co", contactName: "Dana Whitfield" });
    await createTestSupplier({ name: "Cable Co", email: "orders@whitfield-cables.example.com" });

    const response = await request(app)
      .get("/api/v1/suppliers?search=WHITFIELD")
      .set(asUser(manager));

    expect(names(response)).toEqual(["Bolt Co", "Cable Co"]);
  });

  it("should filter by active state", async () => {
    const manager = await createManagerUser();

    await createTestSupplier({ name: "Active Co" });
    await createTestSupplier({ name: "Dormant Co", isActive: false });

    const active = await request(app).get("/api/v1/suppliers?isActive=true").set(asUser(manager));
    const dormant = await request(app).get("/api/v1/suppliers?isActive=false").set(asUser(manager));

    expect(names(active)).toEqual(["Active Co"]);
    expect(names(dormant)).toEqual(["Dormant Co"]);
  });

  it("should page the list and sort it in the requested order", async () => {
    const manager = await createManagerUser();

    await createTestSupplier({ name: "A" });
    await createTestSupplier({ name: "B" });
    await createTestSupplier({ name: "C" });

    const response = await request(app)
      .get("/api/v1/suppliers?sortOrder=desc&limit=2&page=2")
      .set(asUser(manager));

    expect(names(response)).toEqual(["A"]);
    expect(response.body.meta).toEqual({ total: 3, page: 2, limit: 2, pages: 2 });
  });

  it.each([["limit=0"], ["page=0"], ["sortBy=email"], ["isActive=maybe"]])(
    "should reject the invalid query %s",
    async (query) => {
      const manager = await createManagerUser();

      const response = await request(app).get(`/api/v1/suppliers?${query}`).set(asUser(manager));

      expect(response.status).toBe(400);
    },
  );
});

describe("GET /api/v1/suppliers/:id", () => {
  it("should return one supplier", async () => {
    const technician = await createTechnicianUser();
    const supplier = await createTestSupplier({ name: "Acme", email: "a@acme.example.com" });

    const response = await request(app)
      .get(`/api/v1/suppliers/${supplier.id}`)
      .set(asUser(technician));

    expect(response.status).toBe(200);
    expect(response.body.data).toMatchObject({
      id: supplier.id,
      name: "Acme",
      email: "a@acme.example.com",
      itemCount: 0,
    });
  });

  it("should return 404 for an unknown supplier and 400 for a malformed id", async () => {
    const technician = await createTechnicianUser();

    const missing = await request(app)
      .get(`/api/v1/suppliers/${NONEXISTENT_ID}`)
      .set(asUser(technician));
    const malformed = await request(app)
      .get("/api/v1/suppliers/not-a-uuid")
      .set(asUser(technician));

    expect(missing.status).toBe(404);
    expect(malformed.status).toBe(400);
  });
});

describe("POST /api/v1/suppliers", () => {
  it("should let a manager create a supplier, trimming the name and saving contact details", async () => {
    const manager = await createManagerUser();

    const response = await request(app).post("/api/v1/suppliers").set(asUser(manager)).send({
      name: "  Grainger Industrial Supply  ",
      contactName: "Dana Whitfield",
      phone: "+1 555 0100",
      email: "orders@grainger-demo.example.com",
      notes: "Delivers Tuesdays",
    });

    expect(response.status).toBe(201);
    expect(response.body.data).toMatchObject({
      name: "Grainger Industrial Supply",
      contactName: "Dana Whitfield",
      phone: "+1 555 0100",
      email: "orders@grainger-demo.example.com",
      notes: "Delivers Tuesdays",
      isActive: true,
      itemCount: 0,
    });
  });

  it("should collapse repeated spaces inside a name, so it matches the same name spelled once", async () => {
    const manager = await createManagerUser();

    const created = await request(app)
      .post("/api/v1/suppliers")
      .set(asUser(manager))
      .send({ name: "Acme    Industrial   Supply" });
    const duplicate = await request(app)
      .post("/api/v1/suppliers")
      .set(asUser(manager))
      .send({ name: "ACME INDUSTRIAL SUPPLY" });

    expect(created.status).toBe(201);
    expect(created.body.data.name).toBe("Acme Industrial Supply");
    expect(duplicate.status).toBe(409);
  });

  it("should refuse a technician", async () => {
    const technician = await createTechnicianUser();

    const response = await request(app)
      .post("/api/v1/suppliers")
      .set(asUser(technician))
      .send({ name: "Acme" });

    expect(response.status).toBe(403);
    expect(await prisma.supplier.count()).toBe(0);
  });

  it.each([["acme"], ["ACME"], ["  Acme  "]])(
    "should refuse the name %j when Acme exists, ignoring case and spaces",
    async (name) => {
      const manager = await createManagerUser();

      await createTestSupplier({ name: "Acme" });

      const response = await request(app)
        .post("/api/v1/suppliers")
        .set(asUser(manager))
        .send({ name });

      expect(response.status).toBe(409);
      expect(response.body.error.message).toBe("A supplier with this name already exists");
      expect(await prisma.supplier.count()).toBe(1);
    },
  );

  it("should let only one of two simultaneous creates with the same name through", async () => {
    const manager = await createManagerUser();

    const responses = await Promise.all(
      ["Acme", "ACME"].map((name) =>
        request(app).post("/api/v1/suppliers").set(asUser(manager)).send({ name }),
      ),
    );

    expect(responses.map((r) => r.status).sort()).toEqual([201, 409]);
    expect(await prisma.supplier.count()).toBe(1);
  });

  it.each([
    ["a missing name", {}],
    ["a blank name", { name: "   " }],
    ["a name over 200 characters", { name: "x".repeat(201) }],
    ["an invalid email", { name: "Acme", email: "not-an-email" }],
    ["a blank phone", { name: "Acme", phone: "" }],
  ])("should reject %s", async (_label, body) => {
    const manager = await createManagerUser();

    const response = await request(app).post("/api/v1/suppliers").set(asUser(manager)).send(body);

    expect(response.status).toBe(400);
    expect(await prisma.supplier.count()).toBe(0);
  });

  it("should record the creation in the change log", async () => {
    const manager = await createManagerUser();

    const response = await request(app)
      .post("/api/v1/suppliers")
      .set(asUser(manager))
      .send({ name: "Acme", phone: "555-0100" });

    const entry = await onlyEntry("SUPPLIER");

    expect(entry).toMatchObject({
      action: "CREATE",
      entityId: response.body.data.id,
      entityLabel: "Acme",
      userId: manager.id,
    });
    expect(entry.changes).toEqual([
      { field: "name", oldValue: null, newValue: "Acme" },
      { field: "phone", oldValue: null, newValue: "555-0100" },
      { field: "isActive", oldValue: null, newValue: true },
    ]);
  });
});

describe("PATCH /api/v1/suppliers/:id", () => {
  it("should edit fields, clear a contact field with null, and record each change", async () => {
    const manager = await createManagerUser();
    const supplier = await createTestSupplier({ name: "Acme", phone: "555-0100", notes: "old" });

    const response = await request(app)
      .patch(`/api/v1/suppliers/${supplier.id}`)
      .set(asUser(manager))
      .send({ phone: "555-0199", notes: null });

    expect(response.status).toBe(200);
    expect(response.body.data).toMatchObject({ name: "Acme", phone: "555-0199", notes: null });

    const entry = await onlyEntry("SUPPLIER");

    expect(entry.action).toBe("UPDATE");
    expect(entry.changes).toEqual([
      { field: "phone", oldValue: "555-0100", newValue: "555-0199" },
      { field: "notes", oldValue: "old", newValue: null },
    ]);
  });

  it("should deactivate a supplier and keep the stock items linked to it", async () => {
    const manager = await createManagerUser();
    const supplier = await createTestSupplier({ name: "Acme" });
    const item = await createTestInventoryItem({ supplierId: supplier.id });

    const response = await request(app)
      .patch(`/api/v1/suppliers/${supplier.id}`)
      .set(asUser(manager))
      .send({ isActive: false });

    expect(response.status).toBe(200);
    expect(response.body.data).toMatchObject({ isActive: false, itemCount: 1 });
    expect(
      (await prisma.inventoryItem.findUniqueOrThrow({ where: { id: item.id } })).supplierId,
    ).toBe(supplier.id);
  });

  it("should collapse repeated spaces when renaming", async () => {
    const manager = await createManagerUser();
    const supplier = await createTestSupplier({ name: "Acme" });

    const response = await request(app)
      .patch(`/api/v1/suppliers/${supplier.id}`)
      .set(asUser(manager))
      .send({ name: "Acme   Industrial" });

    expect(response.body.data.name).toBe("Acme Industrial");
  });

  it("should allow a rename that only changes the case of its own name", async () => {
    const manager = await createManagerUser();
    const supplier = await createTestSupplier({ name: "acme" });

    const response = await request(app)
      .patch(`/api/v1/suppliers/${supplier.id}`)
      .set(asUser(manager))
      .send({ name: "Acme" });

    expect(response.status).toBe(200);
    expect(response.body.data.name).toBe("Acme");
  });

  it("should refuse a rename to another supplier's name", async () => {
    const manager = await createManagerUser();
    const supplier = await createTestSupplier({ name: "Acme" });

    await createTestSupplier({ name: "Grainger" });

    const response = await request(app)
      .patch(`/api/v1/suppliers/${supplier.id}`)
      .set(asUser(manager))
      .send({ name: "GRAINGER" });

    expect(response.status).toBe(409);
    expect((await prisma.supplier.findUniqueOrThrow({ where: { id: supplier.id } })).name).toBe(
      "Acme",
    );
  });

  it("should refuse a technician, an unknown supplier and an unknown field", async () => {
    const manager = await createManagerUser();
    const technician = await createTechnicianUser();
    const supplier = await createTestSupplier({ name: "Acme" });

    const asTechnician = await request(app)
      .patch(`/api/v1/suppliers/${supplier.id}`)
      .set(asUser(technician))
      .send({ phone: "1" });
    const unknownSupplier = await request(app)
      .patch(`/api/v1/suppliers/${NONEXISTENT_ID}`)
      .set(asUser(manager))
      .send({ phone: "1" });
    const unknownField = await request(app)
      .patch(`/api/v1/suppliers/${supplier.id}`)
      .set(asUser(manager))
      .send({ itemCount: 5 });

    expect(asTechnician.status).toBe(403);
    expect(unknownSupplier.status).toBe(404);
    expect(unknownField.status).toBe(400);
  });
});

describe("DELETE /api/v1/suppliers/:id", () => {
  it("should let an admin delete an unused supplier and record the deletion", async () => {
    const admin = await createAdminUser();
    const supplier = await createTestSupplier({ name: "Acme", phone: "555-0100" });

    const response = await request(app)
      .delete(`/api/v1/suppliers/${supplier.id}`)
      .set(asUser(admin));

    expect(response.status).toBe(204);
    expect(await prisma.supplier.count()).toBe(0);

    const entry = await onlyEntry("SUPPLIER");

    expect(entry).toMatchObject({ action: "DELETE", entityId: supplier.id, entityLabel: "Acme" });
    expect(entry.changes).toContainEqual({ field: "name", oldValue: "Acme", newValue: null });
  });

  it("should refuse while a stock item uses the supplier, even an inactive one", async () => {
    const admin = await createAdminUser();
    const supplier = await createTestSupplier({ name: "Acme", isActive: false });

    await createTestInventoryItem({ supplierId: supplier.id });

    const response = await request(app)
      .delete(`/api/v1/suppliers/${supplier.id}`)
      .set(asUser(admin));

    expect(response.status).toBe(409);
    expect(await prisma.supplier.count()).toBe(1);
    expect(await prisma.changeLog.count()).toBe(0);
  });

  it("should refuse a manager and return 404 for an unknown supplier", async () => {
    const admin = await createAdminUser();
    const manager = await createManagerUser();
    const supplier = await createTestSupplier();

    const asManager = await request(app)
      .delete(`/api/v1/suppliers/${supplier.id}`)
      .set(asUser(manager));
    const unknown = await request(app)
      .delete(`/api/v1/suppliers/${NONEXISTENT_ID}`)
      .set(asUser(admin));

    expect(asManager.status).toBe(403);
    expect(unknown.status).toBe(404);
    expect(await prisma.supplier.count()).toBe(1);
  });
});
