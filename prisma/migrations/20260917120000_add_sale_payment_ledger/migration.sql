-- Additive ledger for quotation installment payments.
-- Apply only after explicit approval, against a confirmed target, with a current
-- backup or point-in-time recovery plan. Prefer `npx prisma migrate deploy`
-- after reviewing this file. Restart the Next.js process so the Prisma client
-- singleton reloads.
--
-- This migration:
--   1. Adds nullable Sale.paymentDueAt.
--   2. Creates SalePayment with FKs, unique paymentNumber/sequence/idempotencyKey,
--      and paidAt indexes for collection reporting.
--   3. Backfills one sequence-1 payment per existing sale.
--   4. Rewrites Sale.amountPaid from cash tender to cumulative applied amount
--      (invoice coverage, capped at totalAmount). Original tendered cash is kept
--      on the synthetic payment's amountTendered.
--
-- Rollback: restore the pre-migration backup. Do not DROP SalePayment / paymentDueAt
-- as a substitute rollback. The amountPaid rewrite cannot reconstruct original
-- tendered cash from this file alone. If apply fails partway through, restore
-- the backup rather than completing a partial migration.

-- AlterTable
ALTER TABLE "Sale" ADD COLUMN     "paymentDueAt" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "SalePayment" (
    "id" TEXT NOT NULL,
    "saleId" TEXT NOT NULL,
    "paymentNumber" TEXT NOT NULL,
    "sequence" INTEGER NOT NULL,
    "paymentMethod" TEXT NOT NULL,
    "amountApplied" DOUBLE PRECISION NOT NULL,
    "amountTendered" DOUBLE PRECISION NOT NULL,
    "changeDue" DOUBLE PRECISION NOT NULL,
    "paidAt" TIMESTAMP(3) NOT NULL,
    "idempotencyKey" TEXT,
    "recordedByUserId" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SalePayment_pkey" PRIMARY KEY ("id")
);

-- Browser clients use Supabase Auth only. Application data stays behind
-- authenticated Next.js route handlers and the server-side Prisma connection.
ALTER TABLE "SalePayment" ENABLE ROW LEVEL SECURITY;

-- CreateIndex
CREATE UNIQUE INDEX "SalePayment_paymentNumber_key" ON "SalePayment"("paymentNumber");

-- CreateIndex
CREATE UNIQUE INDEX "SalePayment_idempotencyKey_key" ON "SalePayment"("idempotencyKey");

-- CreateIndex
CREATE INDEX "SalePayment_saleId_paidAt_idx" ON "SalePayment"("saleId", "paidAt");

-- CreateIndex
CREATE INDEX "SalePayment_paidAt_idx" ON "SalePayment"("paidAt");

-- CreateIndex
CREATE INDEX "SalePayment_paymentMethod_paidAt_idx" ON "SalePayment"("paymentMethod", "paidAt");

-- CreateIndex
CREATE INDEX "SalePayment_recordedByUserId_idx" ON "SalePayment"("recordedByUserId");

-- CreateIndex
CREATE UNIQUE INDEX "SalePayment_saleId_sequence_key" ON "SalePayment"("saleId", "sequence");

-- AddForeignKey
ALTER TABLE "SalePayment" ADD CONSTRAINT "SalePayment_saleId_fkey" FOREIGN KEY ("saleId") REFERENCES "Sale"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SalePayment" ADD CONSTRAINT "SalePayment_recordedByUserId_fkey" FOREIGN KEY ("recordedByUserId") REFERENCES "UserProfile"("userId") ON DELETE SET NULL ON UPDATE CASCADE;

-- Backfill one synthetic sequence-1 payment for every existing sale.
-- Preserve the original tender and change on the payment row. Apply only the
-- amount that covered the invoice, capped at totalAmount. Do not delete or
-- reset existing sale, quotation, or inventory data.
INSERT INTO "SalePayment" (
    "id",
    "saleId",
    "paymentNumber",
    "sequence",
    "paymentMethod",
    "amountApplied",
    "amountTendered",
    "changeDue",
    "paidAt",
    "idempotencyKey",
    "recordedByUserId",
    "createdAt",
    "updatedAt"
)
SELECT
    'sp1_' || s.id,
    s.id,
    'PAY-' || s."invoiceNumber" || '-01',
    1,
    s."paymentMethod",
    ROUND(
        GREATEST(
            0::numeric,
            LEAST(
                ROUND(s."totalAmount"::numeric, 2),
                ROUND((s."amountPaid" - s."changeDue")::numeric, 2)
            )
        ),
        2
    )::double precision,
    s."amountPaid",
    s."changeDue",
    s."createdAt",
    NULL,
    s."createdByUserId",
    s."createdAt",
    s."updatedAt"
FROM "Sale" AS s;

-- Normalize Sale.amountPaid to the cumulative applied amount.
UPDATE "Sale" AS s
SET "amountPaid" = p."amountApplied"
FROM "SalePayment" AS p
WHERE p."saleId" = s.id
  AND p."sequence" = 1;
