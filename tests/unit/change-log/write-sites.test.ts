import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

// Every write to an audited model is listed: audited, or skipped with a reason.
// A new unlisted write fails the test. It does not check that audited writes record.
type Site = { audited: number; skipped: string[] };

const site = (audited: number, ...skipped: string[]): Site => ({ audited, skipped });

const WRITE_SITES: Record<string, Site> = {
  "modules/asset-downtimes/asset-downtimes.repository.ts::asset.updateMany": site(1),
  "modules/asset-downtimes/asset-downtimes.repository.ts::assetDowntime.create": site(2),
  "modules/asset-downtimes/asset-downtimes.repository.ts::assetDowntime.updateMany": site(2),
  "modules/asset-downtimes/asset-downtimes.repository.ts::assetDowntime.delete": site(1),

  "modules/assets/assets.repository.ts::asset.updateMany": site(0, "warranty reminder flag"),
  "modules/assets/assets.repository.ts::asset.create": site(1),
  "modules/assets/assets.repository.ts::asset.update": site(1),
  "modules/assets/assets.repository.ts::asset.delete": site(1),

  "modules/auth/auth.repository.ts::user.update": site(1),
  "modules/auth/auth.repository.ts::user.create": site(1),

  "modules/inventory/inventory.repository.ts::inventoryItem.create": site(1),
  "modules/inventory/inventory.repository.ts::inventoryItem.update": site(1),
  "modules/inventory/inventory.repository.ts::inventoryItem.delete": site(1),

  // Records the switch-off after a last firing; the threshold move alone is not recorded.
  "modules/recurring-tasks/recurring-tasks.meter.ts::recurringTask.updateMany": site(1),
  "modules/recurring-tasks/recurring-tasks.repository.ts::recurringTask.updateMany": site(
    0,
    "reminder flag",
  ),
  "modules/recurring-tasks/recurring-tasks.repository.ts::recurringTask.create": site(1),
  "modules/recurring-tasks/recurring-tasks.repository.ts::recurringTask.update": site(
    1,
    "next due date advanced when a schedule generates a task",
  ),
  "modules/recurring-tasks/recurring-tasks.repository.ts::recurringTask.delete": site(1),

  "modules/reorders/reorders.repository.ts::inventoryItem.update": site(
    0,
    "stock added on receipt, recorded on the reorder",
  ),

  "modules/suppliers/suppliers.repository.ts::supplier.create": site(1),
  "modules/suppliers/suppliers.repository.ts::supplier.update": site(1),
  "modules/suppliers/suppliers.repository.ts::supplier.delete": site(1),

  "modules/task-time-entries/task-time-entries.repository.ts::taskTimeEntry.create": site(1),
  "modules/task-time-entries/task-time-entries.repository.ts::taskTimeEntry.delete": site(1),

  "modules/tasks/tasks.repository.ts::task.updateMany": site(0, "reminder flag"),
  "modules/tasks/tasks.repository.ts::task.updateManyAndReturn": site(1),
  "modules/tasks/tasks.repository.ts::task.create": site(1),
  "modules/tasks/tasks.repository.ts::task.update": site(
    1,
    "before-photo upload, photo URLs are not audited",
    "after-photo upload, photo URLs are not audited",
  ),
  "modules/tasks/tasks.repository.ts::task.delete": site(1),
  "modules/tasks/tasks.repository.ts::inventoryItem.update": site(
    0,
    "stock used by a completed task, recorded as part usage",
  ),

  "modules/users/users.repository.ts::user.update": site(
    1,
    "avatar upload, the avatar URL is not audited",
    "notification preferences are not audited",
  ),
  "modules/users/users.repository.ts::user.delete": site(1),
  "modules/users/users.repository.ts::task.updateManyAndReturn": site(2),
  "modules/users/users.repository.ts::recurringTask.updateManyAndReturn": site(1),
};

// Raw SQL writes to tables that are not audited, counted per file.
const RAW_WRITE_SITES: Record<string, number> = {
  // Meters are not audited.
  "modules/meters/meters.repository.ts": 1,
};

const SQL_START = /\$queryRaw\b|Prisma\.sql\b/g;
// `FOR UPDATE` and `FOR NO KEY UPDATE` are row locks, not writes. `?` stands for an interpolation.
const SQL_WRITE = /\b(?:INSERT\s+INTO|DELETE\s+FROM|(?<!\b(?:FOR|KEY)\s+)UPDATE\s+["\w?])/i;

// Reads the template literal opening at `open`, with each `${...}` replaced by `?`.
const readTemplate = (text: string, open: number): { sql: string; end: number } => {
  let sql = "";
  let index = open + 1;

  while (index < text.length) {
    if (text[index] === "`") return { sql, end: index };

    if (text.startsWith("${", index)) {
      index = skipInterpolation(text, index + 2);
      sql += "?";
    } else {
      sql += text[index++];
    }
  }

  throw new Error("Unterminated template literal");
};

const skipInterpolation = (text: string, start: number): number => {
  let depth = 1;
  let index = start;

  while (index < text.length) {
    if (text[index] === "`") index = readTemplate(text, index).end;
    else if (text[index] === "{") depth++;
    else if (text[index] === "}" && --depth === 0) return index + 1;

    index++;
  }

  throw new Error("Unterminated interpolation");
};

const skipGeneric = (text: string, start: number): number => {
  let depth = 0;
  let index = start;

  do {
    if (text[index] === "<") depth++;
    if (text[index] === ">") depth--;
    index++;
  } while (depth > 0 && index < text.length);

  return index;
};

// The SQL of every `$queryRaw` and `Prisma.sql` template in the text.
const findSqlTemplates = (text: string): string[] =>
  [...text.matchAll(SQL_START)].flatMap((match) => {
    let index = match.index + match[0].length;

    if (text[index] === "<") index = skipGeneric(text, index);

    while (/\s/.test(text[index] ?? "")) index++;

    return text[index] === "`" ? [readTemplate(text, index).sql] : [];
  });

const AUDITED_MODELS =
  "asset|assetDowntime|task|taskTimeEntry|recurringTask|user|inventoryItem|supplier";
const WRITE_CALL = new RegExp(
  `\\.(${AUDITED_MODELS})\\.(create|createMany|createManyAndReturn|update|updateMany|updateManyAndReturn|upsert|delete|deleteMany)\\b`,
  "g",
);

const SRC = path.resolve(__dirname, "../../../src");

const sourceFiles = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);

    if (entry.isDirectory()) return entry.name === "generated" ? [] : sourceFiles(full);

    return entry.name.endsWith(".ts") ? [full] : [];
  });

const toSourceKey = (file: string): string => path.relative(SRC, file).split(path.sep).join("/");

const countRawWrites = (): Record<string, number> =>
  Object.fromEntries(
    sourceFiles(SRC)
      .map((file) => {
        const writes = findSqlTemplates(readFileSync(file, "utf8")).filter((sql) =>
          SQL_WRITE.test(sql),
        );

        return [toSourceKey(file), writes.length] as const;
      })
      .filter(([, count]) => count > 0),
  );

const countWrites = (): Record<string, number> => {
  const counts: Record<string, number> = {};

  for (const file of sourceFiles(SRC)) {
    const relative = toSourceKey(file);

    for (const [, model, operation] of readFileSync(file, "utf8").matchAll(WRITE_CALL)) {
      const key = `${relative}::${model}.${operation}`;

      counts[key] = (counts[key] ?? 0) + 1;
    }
  }

  return counts;
};

describe("change log write sites", () => {
  it("should classify every write to an audited model as audited or skipped with a reason", () => {
    const expected = Object.fromEntries(
      Object.entries(WRITE_SITES).map(([key, { audited, skipped }]) => [
        key,
        audited + skipped.length,
      ]),
    );

    // Mismatch: a write was added, removed or moved. Audit it or list it as skipped.
    expect(countWrites()).toEqual(expected);
  });

  it("should not write to the database with raw SQL, which would bypass the change log", () => {
    const unchecked = sourceFiles(SRC).filter((file) =>
      /\$executeRaw(Unsafe)?\b|\$queryRawUnsafe\b/.test(readFileSync(file, "utf8")),
    );

    expect(unchecked).toEqual([]);
    expect(countRawWrites()).toEqual(RAW_WRITE_SITES);
  });

  it("should see raw SQL writes however the query is written", () => {
    const sources = [
      "tx.$queryRaw`UPDATE assets SET a = 1`",
      "tx.$queryRaw<{ id: string; value: number }[]>`UPDATE assets SET a = 1 RETURNING id`",
      "tx.$queryRaw<[\n  { id: string; value: number },\n]>`\n  DELETE FROM assets`",
      "tx.$queryRaw`UPDATE ${Prisma.raw(`${table}`)} SET a = 1`",
      "tx.$queryRaw`INSERT INTO assets ${Prisma.sql`(id)`} VALUES (1)`",
      "const WRITE = Prisma.sql`DELETE FROM assets`;",
    ];

    for (const source of sources) {
      expect(findSqlTemplates(source).some((sql) => SQL_WRITE.test(sql))).toBe(true);
    }
  });

  it("should not take reads and row locks for raw SQL writes", () => {
    const sources = [
      "tx.$queryRaw<{ id: string }[]>`SELECT id FROM assets WHERE name = ${'update me'}`",
      "tx.$queryRaw`SELECT 1 FROM assets WHERE id = ${id} FOR UPDATE`",
      "tx.$queryRaw`SELECT 1 FROM assets WHERE id = ${id} FOR NO KEY UPDATE`",
      "const LOCK = Prisma.sql`FOR UPDATE`;",
    ];

    for (const source of sources) {
      expect(findSqlTemplates(source).some((sql) => SQL_WRITE.test(sql))).toBe(false);
    }
  });

  it("should record through the caller's transaction, never the global client", () => {
    const outsideTransaction = sourceFiles(SRC).filter((file) =>
      /changeLogRepository\.record(Many|Each)?\(\s*prisma\b/.test(readFileSync(file, "utf8")),
    );

    expect(outsideTransaction).toEqual([]);
  });
});
