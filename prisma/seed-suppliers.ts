import type { InventoryCategory } from "../src/generated/prisma/client";

// All invented: 555-01xx phones and example.com emails reach no real person.
export type SeedSupplier = {
  name: string;
  suppliesCategory: InventoryCategory;
  contactName: string;
  phone: string;
  email: string;
  notes?: string;
  isActive?: boolean;
};

// Also how the seed knows it already ran.
export const SEED_SUPPLIER_EMAIL_SUFFIX = ".example.com";

export const SEED_SUPPLIERS: SeedSupplier[] = [
  {
    name: "Grainger Industrial Supply",
    suppliesCategory: "ELECTRICAL",
    contactName: "Dana Whitfield",
    phone: "+1 555 0101",
    email: "orders@grainger-demo.example.com",
    notes: "Next-day delivery on orders placed before 2 pm.",
  },
  {
    name: "Northside Electrical Wholesale",
    suppliesCategory: "ELECTRICAL",
    contactName: "Marcus Bell",
    phone: "+1 555 0102",
    email: "sales@northside-electrical.example.com",
    notes: "Trade counter open 7 am to 5 pm on weekdays.",
  },
  {
    name: "Bright Circuit Distributors",
    suppliesCategory: "ELECTRICAL",
    contactName: "Priya Raman",
    phone: "+1 555 0103",
    email: "orders@bright-circuit.example.com",
  },
  {
    name: "Voltline Supply Co.",
    suppliesCategory: "ELECTRICAL",
    contactName: "Tomas Eriksen",
    phone: "+1 555 0104",
    email: "accounts@voltline.example.com",
    notes: "Minimum order 150.",
  },
  {
    name: "Cascade Wire & Cable",
    suppliesCategory: "ELECTRICAL",
    contactName: "Helen Okoye",
    phone: "+1 555 0105",
    email: "info@cascade-wire.example.com",
    notes: "No longer used for new orders.",
    isActive: false,
  },
  {
    name: "Summit Plumbing Supply",
    suppliesCategory: "PLUMBING",
    contactName: "Rosa Delgado",
    phone: "+1 555 0106",
    email: "orders@summit-plumbing.example.com",
    notes: "Delivers Tuesdays and Thursdays.",
  },
  {
    name: "Riverbend Pipe & Fittings",
    suppliesCategory: "PLUMBING",
    contactName: "Ian Mackay",
    phone: "+1 555 0107",
    email: "sales@riverbend-pipe.example.com",
  },
  {
    name: "Clearwater Fixtures",
    suppliesCategory: "PLUMBING",
    contactName: "Naomi Fraser",
    phone: "+1 555 0108",
    email: "orders@clearwater-fixtures.example.com",
  },
  {
    name: "Ironclad Valve & Pump",
    suppliesCategory: "PLUMBING",
    contactName: "Viktor Holm",
    phone: "+1 555 0109",
    email: "support@ironclad-valve.example.com",
    notes: "Ask for the technical desk on pump orders.",
  },
  {
    name: "HVAC Depot",
    suppliesCategory: "HVAC",
    contactName: "Grace Lindqvist",
    phone: "+1 555 0110",
    email: "orders@hvac-depot-demo.example.com",
    notes: "Filters ship in boxes of 12.",
  },
  {
    name: "Airflow Partners",
    suppliesCategory: "HVAC",
    contactName: "Samuel Obi",
    phone: "+1 555 0111",
    email: "sales@airflow-partners.example.com",
  },
  {
    name: "Coolbreeze Parts",
    suppliesCategory: "HVAC",
    contactName: "Mei Tanaka",
    phone: "+1 555 0112",
    email: "orders@coolbreeze.example.com",
    notes: "Refrigerant orders need a licence number.",
  },
  {
    name: "Thermal Edge Supply",
    suppliesCategory: "HVAC",
    contactName: "Oscar Valdez",
    phone: "+1 555 0113",
    email: "info@thermal-edge.example.com",
  },
  {
    name: "Forge & Anvil Tools",
    suppliesCategory: "TOOLS",
    contactName: "Beth Calloway",
    phone: "+1 555 0114",
    email: "orders@forge-anvil.example.com",
  },
  {
    name: "Redline Tool Wholesale",
    suppliesCategory: "TOOLS",
    contactName: "Jamal Reed",
    phone: "+1 555 0115",
    email: "sales@redline-tools.example.com",
    notes: "Two-year warranty on power tools.",
  },
  {
    name: "Keystone Hand Tools",
    suppliesCategory: "TOOLS",
    contactName: "Anya Petrova",
    phone: "+1 555 0116",
    email: "orders@keystone-tools.example.com",
  },
  {
    name: "Ridgeline Power Tools",
    suppliesCategory: "TOOLS",
    contactName: "Luis Moreno",
    phone: "+1 555 0117",
    email: "accounts@ridgeline.example.com",
  },
  {
    name: "Boltworks Direct",
    suppliesCategory: "FASTENERS",
    contactName: "Karen Shaw",
    phone: "+1 555 0118",
    email: "orders@boltworks.example.com",
    notes: "Sold by the box; bulk discount over 10 boxes.",
  },
  {
    name: "Anchor & Thread Supply",
    suppliesCategory: "FASTENERS",
    contactName: "Dmitri Sokolov",
    phone: "+1 555 0119",
    email: "sales@anchor-thread.example.com",
  },
  {
    name: "Precision Fastener Co.",
    suppliesCategory: "FASTENERS",
    contactName: "Alice Nakamura",
    phone: "+1 555 0120",
    email: "orders@precision-fastener.example.com",
  },
  {
    name: "CleanChem Industrial",
    suppliesCategory: "CHEMICALS",
    contactName: "Paul Whitaker",
    phone: "+1 555 0121",
    email: "orders@cleanchem.example.com",
    notes: "Safety data sheets sent with every delivery.",
  },
  {
    name: "Solvent & Seal Supply",
    suppliesCategory: "CHEMICALS",
    contactName: "Imani Joseph",
    phone: "+1 555 0122",
    email: "sales@solvent-seal.example.com",
  },
  {
    name: "Greenline Maintenance Chemicals",
    suppliesCategory: "CHEMICALS",
    contactName: "Felix Brandt",
    phone: "+1 555 0123",
    email: "orders@greenline-chem.example.com",
  },
  {
    name: "SafetyFirst Co.",
    suppliesCategory: "SAFETY",
    contactName: "Hannah Cole",
    phone: "+1 555 0124",
    email: "orders@safetyfirst-demo.example.com",
    notes: "Hi-vis and PPE kits stocked year-round.",
  },
  {
    name: "Guardian PPE Supply",
    suppliesCategory: "SAFETY",
    contactName: "Rafael Costa",
    phone: "+1 555 0125",
    email: "sales@guardian-ppe.example.com",
  },
  {
    name: "Beacon Safety Equipment",
    suppliesCategory: "SAFETY",
    contactName: "Yara Haddad",
    phone: "+1 555 0126",
    email: "orders@beacon-safety.example.com",
    notes: "Fire extinguisher servicing available.",
  },
  {
    name: "Hardhat Outfitters",
    suppliesCategory: "SAFETY",
    contactName: "Ben Kowalczyk",
    phone: "+1 555 0127",
    email: "info@hardhat-outfitters.example.com",
  },
  {
    name: "Lakeside Building Supply",
    suppliesCategory: "BUILDING_MATERIALS",
    contactName: "Cora Winslow",
    phone: "+1 555 0128",
    email: "orders@lakeside-building.example.com",
    notes: "Delivery by flatbed; call ahead for site access.",
  },
  {
    name: "Granite State Lumber & Board",
    suppliesCategory: "BUILDING_MATERIALS",
    contactName: "Elliot Marsh",
    phone: "+1 555 0129",
    email: "sales@granite-lumber.example.com",
  },
  {
    name: "Mason & Reed Materials",
    suppliesCategory: "BUILDING_MATERIALS",
    contactName: "Sofia Brandt",
    phone: "+1 555 0130",
    email: "orders@mason-reed.example.com",
  },
];

type SeedItemRef = { category: InventoryCategory; serialNumber: string; supplierName?: string };

// Named suppliers are kept; the rest rotate through their category's suppliers in list order.
export const mapSerialNumbersToSupplierNames = (items: SeedItemRef[]): Map<string, string> => {
  const suppliersOf = (category: InventoryCategory): SeedSupplier[] =>
    SEED_SUPPLIERS.filter((supplier) => supplier.suppliesCategory === category);
  const knownNames = new Set(SEED_SUPPLIERS.map((supplier) => supplier.name));
  const nextIndex = new Map<InventoryCategory, number>();
  const assignments = new Map<string, string>();

  for (const item of items) {
    if (item.supplierName) {
      if (!knownNames.has(item.supplierName)) {
        throw new Error(
          `Seed item ${item.serialNumber} names an unknown supplier: ${item.supplierName}`,
        );
      }

      assignments.set(item.serialNumber, item.supplierName);
      continue;
    }

    const candidates = suppliersOf(item.category);

    if (candidates.length === 0) {
      throw new Error(`No seed supplier for the ${item.category} category`);
    }

    const index = nextIndex.get(item.category) ?? 0;

    assignments.set(item.serialNumber, candidates[index % candidates.length].name);
    nextIndex.set(item.category, index + 1);
  }

  return assignments;
};
