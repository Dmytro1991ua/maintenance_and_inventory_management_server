import type { InventoryCategory } from "../src/generated/prisma/client";

// Demo suppliers. Every company, person, number and address is invented: phones use the
// reserved 555-01xx range and emails use example.com, so nothing can reach a real person.
export type SeedSupplier = {
  name: string;
  // The kind of stock it supplies; items without a named supplier are spread across these.
  category: InventoryCategory;
  contactName: string;
  phone: string;
  email: string;
  notes?: string;
  // An inactive supplier keeps the items already linked to it.
  isActive?: boolean;
};

// Every seed supplier's email ends with this, so the seed can tell it has run before.
export const SEED_SUPPLIER_EMAIL_SUFFIX = ".example.com";

export const SEED_SUPPLIERS: SeedSupplier[] = [
  // Electrical
  {
    name: "Grainger Industrial Supply",
    category: "ELECTRICAL",
    contactName: "Dana Whitfield",
    phone: "+1 555 0101",
    email: "orders@grainger-demo.example.com",
    notes: "Next-day delivery on orders placed before 2 pm.",
  },
  {
    name: "Northside Electrical Wholesale",
    category: "ELECTRICAL",
    contactName: "Marcus Bell",
    phone: "+1 555 0102",
    email: "sales@northside-electrical.example.com",
    notes: "Trade counter open 7 am to 5 pm on weekdays.",
  },
  {
    name: "Bright Circuit Distributors",
    category: "ELECTRICAL",
    contactName: "Priya Raman",
    phone: "+1 555 0103",
    email: "orders@bright-circuit.example.com",
  },
  {
    name: "Voltline Supply Co.",
    category: "ELECTRICAL",
    contactName: "Tomas Eriksen",
    phone: "+1 555 0104",
    email: "accounts@voltline.example.com",
    notes: "Minimum order 150.",
  },
  {
    name: "Cascade Wire & Cable",
    category: "ELECTRICAL",
    contactName: "Helen Okoye",
    phone: "+1 555 0105",
    email: "info@cascade-wire.example.com",
    notes: "No longer used for new orders.",
    isActive: false,
  },
  // Plumbing
  {
    name: "Summit Plumbing Supply",
    category: "PLUMBING",
    contactName: "Rosa Delgado",
    phone: "+1 555 0106",
    email: "orders@summit-plumbing.example.com",
    notes: "Delivers Tuesdays and Thursdays.",
  },
  {
    name: "Riverbend Pipe & Fittings",
    category: "PLUMBING",
    contactName: "Ian Mackay",
    phone: "+1 555 0107",
    email: "sales@riverbend-pipe.example.com",
  },
  {
    name: "Clearwater Fixtures",
    category: "PLUMBING",
    contactName: "Naomi Fraser",
    phone: "+1 555 0108",
    email: "orders@clearwater-fixtures.example.com",
  },
  {
    name: "Ironclad Valve & Pump",
    category: "PLUMBING",
    contactName: "Viktor Holm",
    phone: "+1 555 0109",
    email: "support@ironclad-valve.example.com",
    notes: "Ask for the technical desk on pump orders.",
  },
  // HVAC
  {
    name: "HVAC Depot",
    category: "HVAC",
    contactName: "Grace Lindqvist",
    phone: "+1 555 0110",
    email: "orders@hvac-depot-demo.example.com",
    notes: "Filters ship in boxes of 12.",
  },
  {
    name: "Airflow Partners",
    category: "HVAC",
    contactName: "Samuel Obi",
    phone: "+1 555 0111",
    email: "sales@airflow-partners.example.com",
  },
  {
    name: "Coolbreeze Parts",
    category: "HVAC",
    contactName: "Mei Tanaka",
    phone: "+1 555 0112",
    email: "orders@coolbreeze.example.com",
    notes: "Refrigerant orders need a licence number.",
  },
  {
    name: "Thermal Edge Supply",
    category: "HVAC",
    contactName: "Oscar Valdez",
    phone: "+1 555 0113",
    email: "info@thermal-edge.example.com",
  },
  // Tools
  {
    name: "Forge & Anvil Tools",
    category: "TOOLS",
    contactName: "Beth Calloway",
    phone: "+1 555 0114",
    email: "orders@forge-anvil.example.com",
  },
  {
    name: "Redline Tool Wholesale",
    category: "TOOLS",
    contactName: "Jamal Reed",
    phone: "+1 555 0115",
    email: "sales@redline-tools.example.com",
    notes: "Two-year warranty on power tools.",
  },
  {
    name: "Keystone Hand Tools",
    category: "TOOLS",
    contactName: "Anya Petrova",
    phone: "+1 555 0116",
    email: "orders@keystone-tools.example.com",
  },
  {
    name: "Ridgeline Power Tools",
    category: "TOOLS",
    contactName: "Luis Moreno",
    phone: "+1 555 0117",
    email: "accounts@ridgeline.example.com",
  },
  // Fasteners
  {
    name: "Boltworks Direct",
    category: "FASTENERS",
    contactName: "Karen Shaw",
    phone: "+1 555 0118",
    email: "orders@boltworks.example.com",
    notes: "Sold by the box; bulk discount over 10 boxes.",
  },
  {
    name: "Anchor & Thread Supply",
    category: "FASTENERS",
    contactName: "Dmitri Sokolov",
    phone: "+1 555 0119",
    email: "sales@anchor-thread.example.com",
  },
  {
    name: "Precision Fastener Co.",
    category: "FASTENERS",
    contactName: "Alice Nakamura",
    phone: "+1 555 0120",
    email: "orders@precision-fastener.example.com",
  },
  // Chemicals
  {
    name: "CleanChem Industrial",
    category: "CHEMICALS",
    contactName: "Paul Whitaker",
    phone: "+1 555 0121",
    email: "orders@cleanchem.example.com",
    notes: "Safety data sheets sent with every delivery.",
  },
  {
    name: "Solvent & Seal Supply",
    category: "CHEMICALS",
    contactName: "Imani Joseph",
    phone: "+1 555 0122",
    email: "sales@solvent-seal.example.com",
  },
  {
    name: "Greenline Maintenance Chemicals",
    category: "CHEMICALS",
    contactName: "Felix Brandt",
    phone: "+1 555 0123",
    email: "orders@greenline-chem.example.com",
  },
  // Safety
  {
    name: "SafetyFirst Co.",
    category: "SAFETY",
    contactName: "Hannah Cole",
    phone: "+1 555 0124",
    email: "orders@safetyfirst-demo.example.com",
    notes: "Hi-vis and PPE kits stocked year-round.",
  },
  {
    name: "Guardian PPE Supply",
    category: "SAFETY",
    contactName: "Rafael Costa",
    phone: "+1 555 0125",
    email: "sales@guardian-ppe.example.com",
  },
  {
    name: "Beacon Safety Equipment",
    category: "SAFETY",
    contactName: "Yara Haddad",
    phone: "+1 555 0126",
    email: "orders@beacon-safety.example.com",
    notes: "Fire extinguisher servicing available.",
  },
  {
    name: "Hardhat Outfitters",
    category: "SAFETY",
    contactName: "Ben Kowalczyk",
    phone: "+1 555 0127",
    email: "info@hardhat-outfitters.example.com",
  },
  // Building materials
  {
    name: "Lakeside Building Supply",
    category: "BUILDING_MATERIALS",
    contactName: "Cora Winslow",
    phone: "+1 555 0128",
    email: "orders@lakeside-building.example.com",
    notes: "Delivery by flatbed; call ahead for site access.",
  },
  {
    name: "Granite State Lumber & Board",
    category: "BUILDING_MATERIALS",
    contactName: "Elliot Marsh",
    phone: "+1 555 0129",
    email: "sales@granite-lumber.example.com",
  },
  {
    name: "Mason & Reed Materials",
    category: "BUILDING_MATERIALS",
    contactName: "Sofia Brandt",
    phone: "+1 555 0130",
    email: "orders@mason-reed.example.com",
  },
];

type SeedItemRef = { category: InventoryCategory; serialNumber: string; supplier?: string };

/**
 * The supplier name for every item, by serial number. An item that names its supplier keeps
 * it; the rest are spread evenly over the suppliers of their category, in list order, so
 * the demo data is the same on every run.
 */
export const assignSeedSuppliers = (items: SeedItemRef[]): Map<string, string> => {
  const suppliersOf = (category: InventoryCategory): SeedSupplier[] =>
    SEED_SUPPLIERS.filter((supplier) => supplier.category === category);
  const knownNames = new Set(SEED_SUPPLIERS.map((supplier) => supplier.name));
  const nextIndex = new Map<InventoryCategory, number>();
  const assignments = new Map<string, string>();

  for (const item of items) {
    if (item.supplier) {
      if (!knownNames.has(item.supplier)) {
        throw new Error(
          `Seed item ${item.serialNumber} names an unknown supplier: ${item.supplier}`,
        );
      }

      assignments.set(item.serialNumber, item.supplier);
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
