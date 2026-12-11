-- CreateEnum
CREATE TYPE "SaleFulfillment" AS ENUM ('PICKUP', 'DELIVERY');

-- AlterTable
ALTER TABLE "Sale"
ADD COLUMN "fulfillment" "SaleFulfillment" NOT NULL DEFAULT 'PICKUP',
ADD COLUMN "deliveryFee" DOUBLE PRECISION NOT NULL DEFAULT 0;
