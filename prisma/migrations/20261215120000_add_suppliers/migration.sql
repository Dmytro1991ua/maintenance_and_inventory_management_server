-- AlterEnum
ALTER TYPE "ChangeLogEntity" ADD VALUE 'SUPPLIER';

-- CreateTable
CREATE TABLE "suppliers" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "contactName" TEXT,
    "phone" TEXT,
    "email" TEXT,
    "notes" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "suppliers_pkey" PRIMARY KEY ("id")
);

-- A name is unique ignoring case. Prisma cannot declare an expression index,
-- so it lives only here.
CREATE UNIQUE INDEX "suppliers_name_lower_key" ON "suppliers"(lower("name"));

-- AlterTable
ALTER TABLE "inventory_items" ADD COLUMN "supplierId" TEXT;

-- Turn each distinct typed supplier into a record. Names that differ only in case or
-- spacing are one supplier, spelled the way most items spell it (ties: alphabetical).
-- Timestamps are written as UTC, like every other timestamp column.
WITH typed AS (
    SELECT regexp_replace(btrim("supplier"), '\s+', ' ', 'g') AS "name"
    FROM "inventory_items"
    WHERE btrim("supplier") <> ''
),
spellings AS (
    SELECT "name", lower("name") AS "key", count(*) AS "uses"
    FROM typed
    GROUP BY "name"
),
chosen AS (
    SELECT DISTINCT ON ("key") "name"
    FROM spellings
    ORDER BY "key", "uses" DESC, "name"
)
INSERT INTO "suppliers" ("id", "name", "createdAt", "updatedAt")
SELECT gen_random_uuid()::text, "name", (NOW() AT TIME ZONE 'UTC'), (NOW() AT TIME ZONE 'UTC')
FROM chosen;

UPDATE "inventory_items" AS item
SET "supplierId" = supplier."id"
FROM "suppliers" AS supplier
WHERE lower(supplier."name") = lower(regexp_replace(btrim(item."supplier"), '\s+', ' ', 'g'));

-- CreateIndex
CREATE INDEX "inventory_items_supplierId_idx" ON "inventory_items"("supplierId");

-- AddForeignKey
ALTER TABLE "inventory_items" ADD CONSTRAINT "inventory_items_supplierId_fkey" FOREIGN KEY ("supplierId") REFERENCES "suppliers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
