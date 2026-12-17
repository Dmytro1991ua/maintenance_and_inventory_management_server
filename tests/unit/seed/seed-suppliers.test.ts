import {
  mapSerialNumbersToSupplierNames,
  SEED_SUPPLIER_EMAIL_SUFFIX,
  SEED_SUPPLIERS,
} from "../../../prisma/seed-suppliers";
import { INVENTORY_CATEGORIES } from "../../../src/modules/inventory/inventory.constants";

describe("seed suppliers", () => {
  it("should have a supplier for every stock category, so no seed item is left without one", () => {
    const covered = new Set(SEED_SUPPLIERS.map((supplier) => supplier.suppliesCategory));

    expect([...covered].sort()).toEqual([...INVENTORY_CATEGORIES].sort());
  });

  it("should not repeat a name, ignoring case", () => {
    const names = SEED_SUPPLIERS.map((supplier) => supplier.name.toLowerCase());

    expect(new Set(names).size).toBe(names.length);
  });

  it("should use only reserved demo contact details that cannot reach a real person", () => {
    for (const { phone, email } of SEED_SUPPLIERS) {
      expect(phone).toMatch(/^\+1 555 01\d\d$/);
      expect(email).toMatch(/@[\w-]+\.example\.com$/);
    }
  });

  it("should give every supplier the email ending the seed uses to know it has run", () => {
    for (const { email } of SEED_SUPPLIERS) {
      expect(email.endsWith(SEED_SUPPLIER_EMAIL_SUFFIX)).toBe(true);
    }
  });

  describe("mapSerialNumbersToSupplierNames", () => {
    const electrical = SEED_SUPPLIERS.filter(
      (supplier) => supplier.suppliesCategory === "ELECTRICAL",
    );
    const item = (serialNumber: string, supplierName?: string) => ({
      category: "ELECTRICAL" as const,
      serialNumber,
      ...(supplierName && { supplierName }),
    });

    it("should spread items over their category's suppliers in list order", () => {
      const serials = electrical.map((_supplier, index) => `E-${index}`);
      serials.push("E-extra");

      const assigned = mapSerialNumbersToSupplierNames(serials.map((serial) => item(serial)));

      expect(serials.map((serial) => assigned.get(serial))).toEqual([
        ...electrical.map((supplier) => supplier.name),
        electrical[0].name,
      ]);
    });

    it("should give the same answer on every run", () => {
      const items = ["A", "B", "C"].map((serial) => item(serial));

      expect([...mapSerialNumbersToSupplierNames(items)]).toEqual([
        ...mapSerialNumbersToSupplierNames(items),
      ]);
    });

    it("should keep the supplier an item names, without using up a place in the spread", () => {
      const assigned = mapSerialNumbersToSupplierNames([
        item("NAMED", electrical[2].name),
        item("FIRST"),
      ]);

      expect(assigned.get("NAMED")).toBe(electrical[2].name);
      expect(assigned.get("FIRST")).toBe(electrical[0].name);
    });

    it("should refuse an item that names a supplier that does not exist", () => {
      expect(() => mapSerialNumbersToSupplierNames([item("BAD", "Nobody Ltd")])).toThrow(
        "Seed item BAD names an unknown supplier: Nobody Ltd",
      );
    });
  });
});
