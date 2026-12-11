-- CreateEnum
CREATE TYPE "FulfillmentMode" AS ENUM ('STOCKED', 'MADE_TO_ORDER');

-- AlterTable
ALTER TABLE "Material"
ADD COLUMN "fulfillmentMode" "FulfillmentMode" NOT NULL DEFAULT 'STOCKED',
ADD COLUMN "allowedColors" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];

-- AlterTable
ALTER TABLE "SaleItem" ADD COLUMN "selectedColor" TEXT;
