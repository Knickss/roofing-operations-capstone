-- AlterTable
ALTER TABLE "Quotation" ADD COLUMN "archiveReason" TEXT,
ADD COLUMN "archivedAt" TIMESTAMP(3),
ADD COLUMN "archivedByUserId" UUID;

-- CreateTable
CREATE TABLE "QuotationDraft" (
    "id" TEXT NOT NULL,
    "clientName" TEXT NOT NULL DEFAULT '',
    "payload" JSONB NOT NULL,
    "createdByUserId" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "QuotationDraft_pkey" PRIMARY KEY ("id")
);

-- Backfill legacy issued Draft rows onto Pending. Existing quotations and sales are preserved.
UPDATE "Quotation"
SET status = 'Pending'
WHERE lower(btrim(status)) = 'draft';

-- CreateIndex
CREATE INDEX "QuotationDraft_createdAt_idx" ON "QuotationDraft"("createdAt");

-- CreateIndex
CREATE INDEX "QuotationDraft_updatedAt_idx" ON "QuotationDraft"("updatedAt");

-- CreateIndex
CREATE INDEX "QuotationDraft_createdByUserId_idx" ON "QuotationDraft"("createdByUserId");

-- CreateIndex
CREATE INDEX "Quotation_archivedAt_idx" ON "Quotation"("archivedAt");

-- CreateIndex
CREATE INDEX "Quotation_status_archivedAt_idx" ON "Quotation"("status", "archivedAt");

-- CreateIndex
CREATE INDEX "Quotation_archivedByUserId_idx" ON "Quotation"("archivedByUserId");

-- AddForeignKey
ALTER TABLE "QuotationDraft" ADD CONSTRAINT "QuotationDraft_createdByUserId_fkey" FOREIGN KEY ("createdByUserId") REFERENCES "UserProfile"("userId") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Quotation" ADD CONSTRAINT "Quotation_archivedByUserId_fkey" FOREIGN KEY ("archivedByUserId") REFERENCES "UserProfile"("userId") ON DELETE SET NULL ON UPDATE CASCADE;
