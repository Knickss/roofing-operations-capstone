-- AlterTable
ALTER TABLE "QuotationItem" ADD COLUMN     "commercialSourceSnapshot" JSONB,
ADD COLUMN     "panelRequirementSnapshot" JSONB;

-- AlterTable
ALTER TABLE "SaleItem" ADD COLUMN     "commercialSourceSnapshot" JSONB,
ADD COLUMN     "panelRequirementSnapshot" JSONB;
