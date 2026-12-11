import { ROOFING_RIBTYPE_EFFECTIVE_COVERAGE_M, ROOFING_SPANDREL_EFFECTIVE_COVERAGE_M } from "./coverage";
import {
  SPANDREL_PANEL_PROFILE,
  SPANDREL_MOULDING_PROFILE,
  type CatalogCategory,
  type CatalogUnitType,
  type FulfillmentMode,
  type MaterialAvailability,
} from "./constants";

export type CatalogVariant = {
  name: string;
  sku: string;
  unitType: CatalogUnitType;
  category: CatalogCategory;
  unitPrice: number;
  fulfillmentMode: FulfillmentMode;
  allowedColors: string[];
  effectiveCoverage: number | null;
  availability: MaterialAvailability;
  profile: string | null;
  widthMm: number | null;
  thicknessMm: number | null;
  materialType: string | null;
  finish: string | null;
  stockLengthMm: number | null;
  overlapMm: number | null;
  minimumReusableOffcutMm: number | null;
  mouldingUsableLengthMm?: number | null;
  ffdEligible: boolean;
};

/** Placeholder unit price for pricelist rows with no listed price (archived). */
export const UNAVAILABLE_PLACEHOLDER_PRICE = 1;

type CatalogSection =
  | "none"
  | "metal_roof"
  | "skylight"
  | "gutter_colored"
  | "gutter_st304"
  | "teckscrew"
  | "woodscrew"
  | "types"
  | "rivets"
  | "insulation"
  | "tubular"
  | "purlin"
  | "spandrel"
  | "spandrel_bended"
  | "spandrel_wood"
  | "spandrel_wood_bended";

const COLOR_CODES: Record<string, string> = {
  Green: "GRN",
  Blue: "BLU",
  Maroon: "MAR",
  Beige: "BEG",
  Brown: "BRN",
  Terracotta: "TER",
  Gray: "GRY",
  White: "WHT",
};

function parseCsvFields(line: string): string[] {
  const fields: string[] = [];
  let current = "";
  let inQuotes = false;

  for (let index = 0; index < line.length; index += 1) {
    const char = line[index];
    if (char === '"') {
      if (inQuotes && line[index + 1] === '"') {
        current += '"';
        index += 1;
      } else {
        inQuotes = !inQuotes;
      }
      continue;
    }
    if (char === "," && !inQuotes) {
      fields.push(current);
      current = "";
      continue;
    }
    current += char;
  }
  fields.push(current);
  return fields.map((field) => field.trim());
}

export function parsePrice(
  raw: string | undefined,
): { amount: number; unitType: CatalogUnitType } | null {
  if (!raw) return null;
  const cleaned = raw.trim();
  if (!cleaned) return null;

  const numericMatch = cleaned.replace(/,/g, "").match(/(\d+(?:\.\d+)?)/);
  if (!numericMatch) return null;

  const amount = Number(numericMatch[1]);
  if (!Number.isFinite(amount) || amount <= 0) return null;

  let unitType: CatalogUnitType = "PIECE";
  if (/\/\s*box\b/i.test(cleaned)) {
    unitType = "BOX";
  } else if (/per\s*meter|\/\s*meter|\b\/m\b/i.test(cleaned)) {
    unitType = "METER";
  } else if (/\/\s*pc\b/i.test(cleaned)) {
    unitType = "PIECE";
  }

  return { amount, unitType };
}

function defaultUnitTypeForSection(section: CatalogSection): CatalogUnitType {
  if (
    section === "metal_roof" ||
    section === "spandrel" ||
    section === "spandrel_wood"
  ) {
    return "METER";
  }
  if (section === "rivets") {
    return "BOX";
  }
  return "PIECE";
}

function normalizeColor(raw: string): string {
  const trimmed = raw.trim();
  if (/^terracota$/i.test(trimmed)) return "Terracotta";
  return trimmed.replace(/^[a-z]/, (letter) => letter.toUpperCase());
}

function parseColorList(raw: string): string[] {
  return raw
    .replace(/^METAL ROOF\s*-\s*/i, "")
    .replace(/\s+BENDED ACCESSORIES$/i, "")
    .split(/,|\band\b/i)
    .map(normalizeColor)
    .filter((color) => COLOR_CODES[color]);
}

function thicknessCode(mm: string): string {
  return String(Math.round(Number(mm) * 100)).padStart(3, "0");
}

function parseThicknessMm(item: string): string | null {
  const match = item.match(/(\d+(?:\.\d+)?)\s*mm/i);
  return match ? match[1] : null;
}

function parseWidthInches(item: string): string | null {
  const match = item.match(/(\d+)\s*"?\s*[xX]/);
  return match ? match[1] : null;
}

function isEightFootPiece(item: string): boolean {
  return /[xX]\s*8\s*(?:'|ft)\s*$/i.test(item.trim());
}

function widthSku(width: string): string {
  return width.padStart(2, "0");
}

function formatDimensionPart(part: string): string {
  const trimmed = part.trim();
  const mixed = trimmed.match(/^(\d+)\s+(\d+)\/(\d+)$/);
  if (mixed) {
    return `${mixed[1]}-${mixed[2]}${mixed[3]}`;
  }
  return trimmed.replace(/\//g, "-");
}

function dimensionSku(item: string): string {
  const parts = item.split(/\s*[xX]\s*/);
  return parts.map(formatDimensionPart).join("X");
}

function formatMm(mm: string): string {
  const value = Number(mm);
  return Number.isInteger(value) ? `${value}mm` : `${value.toFixed(2)}mm`;
}

function kgLabel(priceRaw: string): string | null {
  const match = priceRaw.match(/(\d+(?:\.\d+)?)\s*kg/i);
  return match ? `${match[1]}kg` : null;
}

function roofGroupCode(colors: string[]): "STD" | "PREM" {
  return colors.some((color) => color === "Terracotta" || color === "Gray")
    ? "PREM"
    : "STD";
}

function roofGroupName(mm: string, colors: string[]): string {
  const spec = `Metal Roof Rib-Type ${formatMm(mm)}`;
  if (roofGroupCode(colors) === "PREM") {
    return `${spec} Terracotta / Gray`;
  }
  return spec;
}

function pushUnique(
  variants: CatalogVariant[],
  seen: Set<string>,
  variant: Omit<
    CatalogVariant,
    | "effectiveCoverage"
    | "availability"
    | "profile"
    | "widthMm"
    | "thicknessMm"
    | "materialType"
    | "finish"
    | "stockLengthMm"
    | "overlapMm"
    | "minimumReusableOffcutMm"
    | "ffdEligible"
  > & {
    effectiveCoverage?: number | null;
    availability?: MaterialAvailability;
    profile?: string | null;
    widthMm?: number | null;
    thicknessMm?: number | null;
    materialType?: string | null;
    finish?: string | null;
    stockLengthMm?: number | null;
    overlapMm?: number | null;
    minimumReusableOffcutMm?: number | null;
    ffdEligible?: boolean;
  },
) {
  if (seen.has(variant.sku)) {
    throw new Error(`Duplicate catalog SKU generated: ${variant.sku}`);
  }
  seen.add(variant.sku);
  variants.push({
    ...variant,
    effectiveCoverage: variant.effectiveCoverage ?? null,
    availability: variant.availability ?? "AVAILABLE",
    profile: variant.profile ?? null,
    widthMm: variant.widthMm ?? null,
    thicknessMm: variant.thicknessMm ?? null,
    materialType: variant.materialType ?? null,
    finish: variant.finish ?? null,
    stockLengthMm: variant.stockLengthMm ?? null,
    overlapMm: variant.overlapMm ?? null,
    minimumReusableOffcutMm: variant.minimumReusableOffcutMm ?? null,
    ffdEligible: variant.ffdEligible ?? false,
  });
}

export function parsePricelistCsv(csv: string): CatalogVariant[] {
  const variants: CatalogVariant[] = [];
  const seen = new Set<string>();
  let section: CatalogSection = "none";
  let colors: string[] = [];
  let thicknessMm: string | null = null;
  let sawSkylightSection = false;

  const lines = csv.split(/\r?\n/);

  for (const rawLine of lines) {
    if (!rawLine.trim()) continue;

    const [itemField = "", priceField = ""] = parseCsvFields(rawLine);
    const item = itemField.trim();
    const priceRaw = priceField.trim();
    if (!item) continue;

    const upper = item.toUpperCase();
    if (upper.includes("PRICELIST") || upper === "ITEM") continue;

    if (/^METAL ROOF\s*-/i.test(item)) {
      section = "metal_roof";
      colors = parseColorList(item);
      thicknessMm = null;
      continue;
    }

    if (/^SKYLIGHT ROOF/i.test(item)) {
      if (sawSkylightSection) continue;
      section = "skylight";
      sawSkylightSection = true;
      thicknessMm = null;
      continue;
    }

    if (/^BENDED ACCESSORIES$/i.test(item)) continue;

    if (/GUTTER\/?\s*FLASHING\s*-\s*COLORED/i.test(item)) {
      section = "gutter_colored";
      thicknessMm = null;
      continue;
    }

    if (/GUTTER\/?\s*FLASHING\s*ST304/i.test(item)) {
      section = "gutter_st304";
      thicknessMm = null;
      continue;
    }

    if (/^TECKSCREW/i.test(item)) {
      section = "teckscrew";
      continue;
    }

    if (/^WOODSCREW/i.test(item)) {
      section = "woodscrew";
      continue;
    }

    if (/^TYPE-S/i.test(item)) {
      section = "types";
      continue;
    }

    if (/^BLIND RIVETS/i.test(item)) {
      section = "rivets";
      continue;
    }

    if (/^INSULATION FOAM/i.test(item)) {
      section = "insulation";
      continue;
    }

    if (/^GALVANIZED TUBULAR/i.test(item)) {
      section = "tubular";
      thicknessMm = null;
      continue;
    }

    if (/^GALVANIZED C-PURLINS/i.test(item)) {
      section = "purlin";
      thicknessMm = null;
      continue;
    }

    if (/^SPANDREL FOR EAVES/i.test(item)) {
      section = "none";
      colors = [];
      continue;
    }

    if (/BENDED ACCESSORIES/i.test(item) && /white/i.test(item)) {
      section = "spandrel_bended";
      colors = parseColorList(item);
      continue;
    }

    if (/^WOODSERIES BENDED ACCESSORIES/i.test(item)) {
      section = "spandrel_wood_bended";
      continue;
    }

    if (/^WOODSERIES$/i.test(item)) {
      section = "spandrel_wood";
      continue;
    }

    if (/white/i.test(item) && /beige/i.test(item) && /brown/i.test(item)) {
      section = "spandrel";
      colors = parseColorList(item);
      continue;
    }

    if (/^THICKNESS\s+/i.test(item)) {
      thicknessMm = parseThicknessMm(item);
      continue;
    }

    const parsedPrice = parsePrice(priceRaw);
    const priced = parsedPrice ?? {
      amount: UNAVAILABLE_PLACEHOLDER_PRICE,
      unitType: defaultUnitTypeForSection(section),
    };
    const availability: MaterialAvailability = parsedPrice
      ? "AVAILABLE"
      : "UNAVAILABLE";

    if (/^FEDSEAL/i.test(item)) {
      pushUnique(variants, seen, {
        name: "Fedseal 1 liter",
        sku: "SEAL-FED-1L",
        unitType: priced.unitType,
        category: "HARDWARE",
        unitPrice: priced.amount,
        fulfillmentMode: "STOCKED",
        allowedColors: [],
        availability,
      });
      continue;
    }

    if (section === "metal_roof") {
      const mm = parseThicknessMm(item);
      if (!mm || colors.length === 0) continue;
      const group = roofGroupCode(colors);
      pushUnique(variants, seen, {
        name: roofGroupName(mm, colors),
        sku: `ROOF-${thicknessCode(mm)}-${group}`,
        unitType: priced.unitType,
        category: "ROOFING",
        unitPrice: priced.amount,
        fulfillmentMode: "MADE_TO_ORDER",
        allowedColors: [...colors],
        effectiveCoverage: ROOFING_RIBTYPE_EFFECTIVE_COVERAGE_M,
        profile: "RIBTYPE",
        thicknessMm: Number(mm),
        availability,
      });
      continue;
    }

    if (section === "skylight") {
      const mm = parseThicknessMm(item) ?? "1.20";
      const skuThickness = thicknessCode(mm);
      const displayMm = formatMm(mm);
      const shared = {
        unitType: priced.unitType,
        category: "ROOFING" as const,
        unitPrice: priced.amount,
        fulfillmentMode: "MADE_TO_ORDER" as const,
        allowedColors: [] as string[],
        availability,
      };
      pushUnique(variants, seen, {
        name: `Skylight Roof Rib-Type ${displayMm} × 8ft`,
        sku: `SKY-${skuThickness}-8FT`,
        ...shared,
        profile: "RIBTYPE",
      });
      pushUnique(variants, seen, {
        name: `Skylight Roof Corrugated ${displayMm} × 8ft`,
        sku: `SKY-CORR-${skuThickness}-8FT`,
        ...shared,
        profile: "CORRUGATED",
      });
      continue;
    }

    if (section === "gutter_colored" || section === "gutter_st304") {
      const width = parseWidthInches(item);
      if (!width || !thicknessMm || !isEightFootPiece(item)) continue;
      const finish = section === "gutter_colored" ? "Colored" : "ST304-Smoke";
      const skuFinish = section === "gutter_colored" ? "COL" : "ST304";
      pushUnique(variants, seen, {
        name: `Gutter/Flashing ${finish} ${formatMm(thicknessMm)} ${width}" × 8'`,
        sku: `GUT-${skuFinish}-${thicknessCode(thicknessMm)}-${widthSku(width)}`,
        unitType: priced.unitType,
        category: "ACCESSORIES",
        unitPrice: priced.amount,
        fulfillmentMode: "STOCKED",
        allowedColors: [],
        availability,
        profile: "GUTTER_FLASHING",
        widthMm: Number(width) * 25.4,
        thicknessMm: Number(thicknessMm),
        materialType:
          section === "gutter_colored"
            ? "PREPAINTED_GI"
            : "STAINLESS_STEEL_304",
        finish: section === "gutter_colored" ? "COLORED" : "SMOKE",
        stockLengthMm: 2440,
        overlapMm: 190,
        minimumReusableOffcutMm: 500,
        ffdEligible: true,
      });
      continue;
    }

    if (section === "teckscrew") {
      const mm = parseThicknessMm(item);
      if (!mm) continue;
      pushUnique(variants, seen, {
        name: `Teckscrew ${mm}mm`,
        sku: `SCR-TECK-${mm}`,
        unitType: priced.unitType,
        category: "HARDWARE",
        unitPrice: priced.amount,
        fulfillmentMode: "STOCKED",
        allowedColors: [],
        availability,
      });
      continue;
    }

    if (section === "woodscrew") {
      const mm = parseThicknessMm(item);
      if (!mm) continue;
      pushUnique(variants, seen, {
        name: `Woodscrew ${mm}mm`,
        sku: `SCR-WOOD-${mm}`,
        unitType: priced.unitType,
        category: "HARDWARE",
        unitPrice: priced.amount,
        fulfillmentMode: "STOCKED",
        allowedColors: [],
        availability,
      });
      continue;
    }

    if (section === "types") {
      pushUnique(variants, seen, {
        name: "Type-S 1' Wood",
        sku: "SCR-TYPES-1FT",
        unitType: priced.unitType,
        category: "HARDWARE",
        unitPrice: priced.amount,
        fulfillmentMode: "STOCKED",
        allowedColors: [],
        availability,
      });
      continue;
    }

    if (section === "rivets") {
      const brown = /brown/i.test(item);
      const size = item.replace(/size/i, "").replace(/brown/i, "").trim();
      const skuSize = size.replace(/\//g, "");
      pushUnique(variants, seen, {
        name: brown ? `Blind Rivets ${size} Brown` : `Blind Rivets ${size}`,
        sku: brown ? `RIV-${skuSize}-BRN` : `RIV-${skuSize}`,
        unitType: priced.unitType,
        category: "HARDWARE",
        unitPrice: priced.amount,
        fulfillmentMode: "STOCKED",
        allowedColors: [],
        availability,
      });
      continue;
    }

    if (section === "insulation") {
      const skuKey = item.replace(/\s+/g, "").replace(/\//g, "-").toUpperCase();
      pushUnique(variants, seen, {
        name: `Insulation Foam 48" × 50m ${item}`,
        sku: `INS-${skuKey}`,
        unitType: priced.unitType,
        category: "INSULATION",
        unitPrice: priced.amount,
        fulfillmentMode: "MADE_TO_ORDER",
        allowedColors: [],
        availability,
      });
      continue;
    }

    if (section === "tubular") {
      if (!thicknessMm) continue;
      pushUnique(variants, seen, {
        name: `Galvanized Tubular ${formatMm(thicknessMm)} ${item.trim()}`,
        sku: `TUB-${thicknessCode(thicknessMm)}-${dimensionSku(item)}`,
        unitType: priced.unitType,
        category: "STRUCTURAL",
        unitPrice: priced.amount,
        fulfillmentMode: "MADE_TO_ORDER",
        allowedColors: [],
        availability,
      });
      continue;
    }

    if (section === "purlin") {
      if (!thicknessMm) continue;
      const kg = kgLabel(priceRaw);
      const kgSuffix = kg ? ` (${kg})` : "";
      pushUnique(variants, seen, {
        name: `Galvanized C-Purlin ${formatMm(thicknessMm)} ${item.trim()}${kgSuffix}`,
        sku: `PUR-${thicknessCode(thicknessMm)}-${dimensionSku(item)}`,
        unitType: priced.unitType,
        category: "STRUCTURAL",
        unitPrice: priced.amount,
        fulfillmentMode: "MADE_TO_ORDER",
        allowedColors: [],
        availability,
      });
      continue;
    }

    if (section === "spandrel") {
      const mm = parseThicknessMm(item);
      if (!mm || colors.length === 0) continue;
      pushUnique(variants, seen, {
        name: `Spandrel for Eaves ${formatMm(mm)}`,
        sku: `SPAN-${thicknessCode(mm)}`,
        unitType: priced.unitType,
        category: "SPANDREL",
        unitPrice: priced.amount,
        fulfillmentMode: "MADE_TO_ORDER",
        allowedColors: [...colors],
        availability,
        effectiveCoverage: ROOFING_SPANDREL_EFFECTIVE_COVERAGE_M,
        profile: SPANDREL_PANEL_PROFILE,
        thicknessMm: Number(mm),
      });
      continue;
    }

    if (section === "spandrel_bended") {
      const width = parseWidthInches(item);
      if (!width || colors.length === 0) continue;
      pushUnique(variants, seen, {
        name: `Spandrel Bended Accessory ${width}" × 8'`,
        sku: `SPAN-ACC-${widthSku(width)}`,
        unitType: priced.unitType,
        category: "SPANDREL",
        unitPrice: priced.amount,
        fulfillmentMode: "MADE_TO_ORDER",
        allowedColors: [...colors],
        availability,
        profile: SPANDREL_MOULDING_PROFILE,
        widthMm: Number(width) * 25.4,
        stockLengthMm: 2440,
      });
      continue;
    }

    if (section === "spandrel_wood") {
      const mm = parseThicknessMm(item);
      if (!mm) continue;
      pushUnique(variants, seen, {
        name: `Spandrel Woodseries ${formatMm(mm)}`,
        sku: `SPAN-WOOD-${thicknessCode(mm)}`,
        unitType: priced.unitType,
        category: "SPANDREL",
        unitPrice: priced.amount,
        fulfillmentMode: "MADE_TO_ORDER",
        allowedColors: [],
        availability,
        effectiveCoverage: ROOFING_SPANDREL_EFFECTIVE_COVERAGE_M,
        profile: SPANDREL_PANEL_PROFILE,
        thicknessMm: Number(mm),
      });
      continue;
    }

    if (section === "spandrel_wood_bended") {
      const width = parseWidthInches(item);
      if (!width) continue;
      pushUnique(variants, seen, {
        name: `Spandrel Woodseries Bended Accessory ${width}" × 8'`,
        sku: `SPAN-WOOD-ACC-${widthSku(width)}`,
        unitType: priced.unitType,
        category: "SPANDREL",
        unitPrice: priced.amount,
        fulfillmentMode: "MADE_TO_ORDER",
        allowedColors: [],
        availability,
        profile: SPANDREL_MOULDING_PROFILE,
        widthMm: Number(width) * 25.4,
        stockLengthMm: 2440,
      });
    }
  }

  return variants;
}
