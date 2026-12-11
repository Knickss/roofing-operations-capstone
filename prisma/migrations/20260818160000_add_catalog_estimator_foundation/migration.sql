-- CreateEnum
CREATE TYPE "MaterialAvailability" AS ENUM ('AVAILABLE', 'UNAVAILABLE');

-- CreateEnum
CREATE TYPE "RoofLengthMode" AS ENUM ('HORIZONTAL_RUN', 'SLOPE_LENGTH');

-- AlterTable
ALTER TABLE "Material"
ADD COLUMN "availability" "MaterialAvailability" NOT NULL DEFAULT 'AVAILABLE',
ADD COLUMN "profile" TEXT,
ADD COLUMN "widthMm" DOUBLE PRECISION,
ADD COLUMN "thicknessMm" DOUBLE PRECISION,
ADD COLUMN "materialType" TEXT,
ADD COLUMN "finish" TEXT,
ADD COLUMN "stockLengthMm" INTEGER,
ADD COLUMN "overlapMm" INTEGER,
ADD COLUMN "minimumReusableOffcutMm" INTEGER,
ADD COLUMN "ffdEligible" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN "cuttable" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "Quotation"
ADD COLUMN "roofLengthMode" "RoofLengthMode",
ADD COLUMN "calculationSnapshot" JSONB;

-- AlterTable
ALTER TABLE "QuotationItem"
ADD COLUMN "unitPriceSnapshot" DOUBLE PRECISION,
ADD COLUMN "unitTypeSnapshot" TEXT,
ADD COLUMN "selectedColor" TEXT;

-- CreateIndex
CREATE INDEX "Material_availability_idx" ON "Material"("availability");

-- CreateIndex
CREATE INDEX "Material_availability_ffdEligible_idx" ON "Material"("availability", "ffdEligible");
