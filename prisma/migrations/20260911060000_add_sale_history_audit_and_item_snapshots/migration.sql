-- CreateEnum
CREATE TYPE "SaleStatus" AS ENUM ('COMPLETED', 'VOIDED');

-- AlterTable
ALTER TABLE "Sale"
ADD COLUMN "status" "SaleStatus" NOT NULL DEFAULT 'COMPLETED',
ADD COLUMN "createdByUserId" UUID,
ADD COLUMN "voidedAt" TIMESTAMP(3),
ADD COLUMN "voidedByUserId" UUID,
ADD COLUMN "voidReason" TEXT;

-- AlterTable
ALTER TABLE "SaleItem"
ADD COLUMN "nameSnapshot" TEXT,
ADD COLUMN "skuSnapshot" TEXT,
ADD COLUMN "unitTypeSnapshot" TEXT;

-- Backfill historical item display snapshots from the live catalog.
UPDATE "SaleItem" AS item
SET
  "nameSnapshot" = COALESCE(material.name, 'Unknown item'),
  "skuSnapshot" = material.sku,
  "unitTypeSnapshot" = COALESCE(material."unitType", 'METER')
FROM "Material" AS material
WHERE item."materialId" = material.id;

UPDATE "SaleItem"
SET
  "nameSnapshot" = COALESCE("nameSnapshot", 'Unknown item'),
  "unitTypeSnapshot" = COALESCE("unitTypeSnapshot", 'METER')
WHERE "nameSnapshot" IS NULL
   OR "unitTypeSnapshot" IS NULL;

ALTER TABLE "SaleItem"
ALTER COLUMN "nameSnapshot" SET NOT NULL,
ALTER COLUMN "unitTypeSnapshot" SET NOT NULL;

-- CreateIndex
CREATE INDEX "Sale_createdAt_idx" ON "Sale"("createdAt");
CREATE INDEX "Sale_status_createdAt_idx" ON "Sale"("status", "createdAt");
CREATE INDEX "Sale_paymentMethod_createdAt_idx" ON "Sale"("paymentMethod", "createdAt");
CREATE INDEX "Sale_fulfillment_createdAt_idx" ON "Sale"("fulfillment", "createdAt");
CREATE INDEX "Sale_createdByUserId_idx" ON "Sale"("createdByUserId");

-- AddForeignKey
ALTER TABLE "Sale"
ADD CONSTRAINT "Sale_createdByUserId_fkey"
FOREIGN KEY ("createdByUserId") REFERENCES "UserProfile"("userId")
ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "Sale"
ADD CONSTRAINT "Sale_voidedByUserId_fkey"
FOREIGN KEY ("voidedByUserId") REFERENCES "UserProfile"("userId")
ON DELETE SET NULL ON UPDATE CASCADE;
