-- Coverage only applies to roofing sheets. Other catalog items stay null.
ALTER TABLE "Material" ALTER COLUMN "effectiveCoverage" DROP NOT NULL;
