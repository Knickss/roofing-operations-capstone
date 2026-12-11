-- AlterTable
ALTER TABLE "QuotationDraft" ADD COLUMN "updatedByUserId" UUID;

-- Backfill last editor from the original creator so existing drafts stay attributable.
UPDATE "QuotationDraft"
SET "updatedByUserId" = "createdByUserId"
WHERE "updatedByUserId" IS NULL
  AND "createdByUserId" IS NOT NULL;

-- CreateIndex
CREATE INDEX "QuotationDraft_updatedByUserId_idx" ON "QuotationDraft"("updatedByUserId");

-- AddForeignKey
ALTER TABLE "QuotationDraft" ADD CONSTRAINT "QuotationDraft_updatedByUserId_fkey" FOREIGN KEY ("updatedByUserId") REFERENCES "UserProfile"("userId") ON DELETE SET NULL ON UPDATE CASCADE;
