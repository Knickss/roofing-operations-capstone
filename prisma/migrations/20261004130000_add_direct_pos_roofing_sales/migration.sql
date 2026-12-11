-- AlterTable
ALTER TABLE "Material" ADD COLUMN     "canSellDirectly" BOOLEAN NOT NULL DEFAULT false;

-- Initial eligibility only populates the new column. Historical sales and
-- catalog lifecycle are untouched; subsequent imports preserve manual overrides.
UPDATE "Material" SET "canSellDirectly" = true
WHERE (category = 'ROOFING' AND "unitType" = 'METER')
   OR (category = 'ACCESSORIES' AND "unitType" = 'PIECE')
   OR category IN ('HARDWARE', 'INSULATION', 'STRUCTURAL', 'SPANDREL');

-- AlterTable
ALTER TABLE "Sale" ADD COLUMN     "checkoutFingerprint" CHAR(64),
ADD COLUMN     "checkoutKey" VARCHAR(128),
ADD COLUMN     "customerPhone" VARCHAR(30),
ADD COLUMN     "paymentTermsSnapshot" JSONB;

-- AlterTable
ALTER TABLE "SaleItem" ADD COLUMN     "fulfillmentModeSnapshot" "FulfillmentMode";

-- CreateIndex
CREATE UNIQUE INDEX "Sale_checkoutKey_key" ON "Sale"("checkoutKey");
