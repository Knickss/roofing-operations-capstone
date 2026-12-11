import { roundMoney } from "../sales/money";
import { ESTIMATOR_LIMITS as limits } from "./limits";
import { CUSTOMER_MOBILE_ERROR, isValidCustomerPhone } from "@/lib/sales/checkout";
import {
  EstimatorValidationError,
  type ContingencyInput,
  type FixedRunInput,
  type ManualAddOnInput,
  type RoofInput,
  type SpandrelInput,
  type DeckingInput,
} from "./types";
import {
  canonicalizeEditableQuotationStatus,
  isConvertedQuotationStatus,
  QUOTATION_STATUS,
} from "@/lib/quotation-types";

export interface RequestValidationIssue {
  readonly field?: string;
  readonly message: string;
}

export class RequestValidationError extends Error {
  readonly issues: readonly RequestValidationIssue[];

  constructor(
    message: string,
    issues: RequestValidationIssue | readonly RequestValidationIssue[] = {
      message,
    },
  ) {
    super(message);
    this.name = "RequestValidationError";
    this.issues = Object.freeze(Array.isArray(issues) ? [...issues] : [issues]);
  }
}

export interface EstimatorRequestInput {
  readonly roofTakeoffs?: readonly RoofInput[];
  readonly spandrelTakeoffs?: readonly SpandrelInput[];
  readonly deckingTakeoffs?: readonly DeckingInput[];
  readonly fixedRuns?: readonly FixedRunInput[];
  readonly contingencies?: readonly ContingencyInput[];
  readonly manualAddOns?: readonly ManualAddOnInput[];
}

export interface ManualQuotationItemInput {
  readonly materialId: string;
  readonly quantity: number;
  readonly selectedColor?: string;
}

export interface QuotationMetadataInput {
  readonly clientName?: string;
  readonly status?: string;
}

export type QuotationCreateInput = {
  readonly mode: "ESTIMATOR";
  readonly clientName: string;
  readonly clientPhone: string;
  readonly status: typeof QUOTATION_STATUS.PENDING;
  readonly estimator: EstimatorRequestInput;
};

export interface ManualCatalogMaterial {
  readonly id: string;
  readonly name: string;
  readonly pricePerMeter: number;
  readonly unitType: string;
  readonly availability: string;
  readonly allowedColors: readonly string[];
}

export interface RepricedManualItem {
  readonly materialId: string;
  readonly quantity: number;
  readonly subtotal: number;
  readonly unitPriceSnapshot: number;
  readonly unitTypeSnapshot: string;
  readonly selectedColor?: string;
}

export interface RepricedManualQuotation {
  readonly items: readonly RepricedManualItem[];
  readonly totalAmount: number;
}

type JsonObject = Record<string, unknown>;

export function assertBoundedText(value: unknown, field: string, maximum: number): void {
  if (typeof value === "string" && value.length > maximum) {
    throw new RequestValidationError(`"${field}" must contain at most ${maximum} UTF-16 code units.`, {
      field, message: `Use at most ${maximum} UTF-16 code units.`,
    });
  }
}

export function assertBoundedArray(value: unknown, field: string, maximum: number): void {
  if (Array.isArray(value) && value.length > maximum) {
    throw new RequestValidationError(`"${field}" must contain at most ${maximum} entries.`, {
      field, message: `Use at most ${maximum} entries.`,
    });
  }
}

// Scan raw counts/text before mapping or trimming. Type/domain errors continue
// through the existing parsers, with their existing response conventions.
export function assertEstimatorRequestBounds(value: unknown): void {
  const body = requireRequestObject(value);
  const arrays = ["roofTakeoffs", "spandrelTakeoffs", "deckingTakeoffs", "fixedRuns", "manualAddOns", "contingencies"] as const;
  for (const key of arrays) {
    assertBoundedArray(body[key], key, key === "spandrelTakeoffs" || key === "deckingTakeoffs" ? limits.panelTakeoffs : limits[key]);
  }
  function rowBounds(value: unknown, field: string): void {
    if (typeof value !== "object" || value === null || Array.isArray(value)) return;
    const row = value as JsonObject;
    assertBoundedText(row.id, `${field}.id`, limits.id);
    assertBoundedText(row.materialId, `${field}.materialId`, limits.id);
    assertBoundedText(row.label, `${field}.label`, limits.label);
    assertBoundedText(row.selectedColor, `${field}.selectedColor`, limits.selectedColor);
    assertBoundedText(row.reason, `${field}.reason`, limits.reason);
  }
  for (const key of arrays) {
    const rows = body[key];
    if (Array.isArray(rows)) {
      for (let index = 0; index < rows.length; index += 1) {
        rowBounds(rows[index], `${key}[${index}]`);
        if (key === "spandrelTakeoffs") {
          const row = rows[index];
          if (row && typeof row === "object" && !Array.isArray(row)) {
            rowBounds(row.moulding, `${key}[${index}].moulding`);
          }
        }
      }
    }
  }
  if (body.roof !== undefined) rowBounds(body.roof, "roof");
}

function own(object: JsonObject, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(object, key);
}

export function requireRequestObject(
  value: unknown,
  field = "body",
): JsonObject {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new RequestValidationError("Request body must be a JSON object.", {
      field,
      message: "Expected an object.",
    });
  }
  return value as JsonObject;
}

function requiredString(
  object: JsonObject,
  key: string,
  field: string,
): string {
  const value = object[key];
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new RequestValidationError(`"${field}" must be a nonblank string.`, {
      field,
      message: "Expected a nonblank string.",
    });
  }
  return value.trim();
}

function optionalString(
  object: JsonObject,
  key: string,
  field: string,
): string | undefined {
  if (!own(object, key) || object[key] === undefined) return undefined;
  return requiredString(object, key, field);
}

function optionalText(
  object: JsonObject,
  key: string,
  field: string,
): string | undefined {
  if (!own(object, key) || object[key] === undefined) return undefined;
  const value = object[key];
  if (typeof value !== "string") {
    throw new RequestValidationError(`"${field}" must be a string.`, {
      field,
      message: "Expected a string.",
    });
  }
  return value.trim() || undefined;
}

function requiredFiniteNumber(
  object: JsonObject,
  key: string,
  field: string,
): number {
  const value = object[key];
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new RequestValidationError(`"${field}" must be a finite number.`, {
      field,
      message: "Expected a finite number.",
    });
  }
  return value;
}

function parseRoofTakeoff(value: unknown, index: number): RoofInput {
  const field = `roofTakeoffs[${index}]`;
  const roof = requireRequestObject(value, field);
  const lengthMode = requiredString(roof, "lengthMode", `${field}.lengthMode`);
  if (lengthMode !== "HORIZONTAL_RUN" && lengthMode !== "SLOPE_LENGTH") {
    throw new RequestValidationError(
      `"${field}.lengthMode" must be HORIZONTAL_RUN or SLOPE_LENGTH.`,
      {
        field: `${field}.lengthMode`,
        message: "Expected HORIZONTAL_RUN or SLOPE_LENGTH.",
      },
    );
  }

  return {
    id: requiredString(roof, "id", `${field}.id`),
    label: requiredString(roof, "label", `${field}.label`),
    materialId: requiredString(roof, "materialId", `${field}.materialId`),
    widthM: requiredFiniteNumber(roof, "widthM", `${field}.widthM`),
    lengthM: requiredFiniteNumber(roof, "lengthM", `${field}.lengthM`),
    pitchDegrees: requiredFiniteNumber(
      roof,
      "pitchDegrees",
      `${field}.pitchDegrees`,
    ),
    lengthMode,
    selectedColor: optionalText(roof, "selectedColor", `${field}.selectedColor`),
  };
}

function parseFixedRun(value: unknown, index: number): FixedRunInput {
  const field = `fixedRuns[${index}]`;
  const run = requireRequestObject(value, field);
  return {
    id: requiredString(run, "id", `${field}.id`),
    label: requiredString(run, "label", `${field}.label`),
    materialId: requiredString(run, "materialId", `${field}.materialId`),
    lengthMm: requiredFiniteNumber(run, "lengthMm", `${field}.lengthMm`),
    quantity: requiredFiniteNumber(run, "quantity", `${field}.quantity`),
    selectedColor: optionalText(
      run,
      "selectedColor",
      `${field}.selectedColor`,
    ),
  };
}

function parsePanelTakeoff(value: unknown, index: number, kind: "SPANDREL"): SpandrelInput;
function parsePanelTakeoff(value: unknown, index: number, kind: "DECKING"): DeckingInput;
function parsePanelTakeoff(value: unknown, index: number, kind: "SPANDREL" | "DECKING"): SpandrelInput | DeckingInput {
  const field = `${kind === "SPANDREL" ? "spandrelTakeoffs" : "deckingTakeoffs"}[${index}]`;
  const panel = requireRequestObject(value, field);
  if (panel.kind !== kind) {
    throw new RequestValidationError(`"${field}.kind" must be ${kind}.`, {
      field: `${field}.kind`, message: `Expected ${kind}.`,
    });
  }
  const dimensions = {
    id: requiredString(panel, "id", `${field}.id`),
    label: requiredString(panel, "label", `${field}.label`),
    materialId: requiredString(panel, "materialId", `${field}.materialId`),
    selectedColor: optionalText(panel, "selectedColor", `${field}.selectedColor`),
    widthM: requiredFiniteNumber(panel, "widthM", `${field}.widthM`),
    panelLengthM: requiredFiniteNumber(panel, "panelLengthM", `${field}.panelLengthM`),
  };
  if (kind === "DECKING") {
    if (own(panel, "moulding")) {
      throw new RequestValidationError("Mouldings must belong to a spandrel takeoff.", { field: `${field}.moulding`, message: "Remove the decking moulding selection." });
    }
    return { kind, ...dimensions };
  }
  const moulding = panel.moulding === undefined ? undefined : requireRequestObject(panel.moulding, `${field}.moulding`);
  return { kind, ...dimensions, ...(moulding ? { moulding: {
    materialId: requiredString(moulding, "materialId", `${field}.moulding.materialId`),
    selectedColor: optionalText(moulding, "selectedColor", `${field}.moulding.selectedColor`),
  } } : {}) };
}

function parseContingency(value: unknown, index: number): ContingencyInput {
  const field = `contingencies[${index}]`;
  const contingency = requireRequestObject(value, field);
  return {
    materialId: requiredString(
      contingency,
      "materialId",
      `${field}.materialId`,
    ),
    extraStockPieces: requiredFiniteNumber(
      contingency,
      "extraStockPieces",
      `${field}.extraStockPieces`,
    ),
    selectedColor: optionalText(
      contingency,
      "selectedColor",
      `${field}.selectedColor`,
    ),
    reason: optionalText(contingency, "reason", `${field}.reason`),
  };
}

function parseManualAddOn(value: unknown, index: number): ManualAddOnInput {
  const field = `manualAddOns[${index}]`;
  const addOn = requireRequestObject(value, field);
  const quantity = requiredFiniteNumber(
    addOn,
    "quantity",
    `${field}.quantity`,
  );
  if (!Number.isSafeInteger(quantity) || quantity <= 0) {
    throw new RequestValidationError(
      `"${field}.quantity" must be a positive whole number.`,
      {
        field: `${field}.quantity`,
        message: "Expected a positive integer.",
      },
    );
  }
  return {
    id: requiredString(addOn, "id", `${field}.id`),
    materialId: requiredString(addOn, "materialId", `${field}.materialId`),
    quantity,
    selectedColor: optionalText(
      addOn,
      "selectedColor",
      `${field}.selectedColor`,
    ),
  };
}

function optionalArray<T>(
  object: JsonObject,
  key: string,
  parser: (value: unknown, index: number) => T,
): readonly T[] | undefined {
  if (!own(object, key) || object[key] === undefined) return undefined;
  const value = object[key];
  if (!Array.isArray(value)) {
    throw new RequestValidationError(`"${key}" must be an array.`, {
      field: key,
      message: "Expected an array.",
    });
  }
  return value.map(parser);
}

export function parseEstimatorRequest(value: unknown, allowManualOnlyRevision = false): EstimatorRequestInput {
  const body = requireRequestObject(value);
  if (own(body, "roof") && own(body, "roofTakeoffs")) {
    throw new RequestValidationError(
      'Provide either "roof" or "roofTakeoffs", not both.',
      { field: "body", message: "Use one roof request shape." },
    );
  }
  assertEstimatorRequestBounds(body);
  const roofTakeoffs =
    own(body, "roofTakeoffs") && body.roofTakeoffs !== undefined
      ? optionalArray(body, "roofTakeoffs", parseRoofTakeoff)
      : own(body, "roof") && body.roof !== undefined
        ? [
            parseRoofTakeoff(
              {
                ...requireRequestObject(body.roof, "roof"),
                id: "legacy-roof-1",
                label: "Roof takeoff 1",
              },
              0,
            ),
          ]
      : undefined;
  const fixedRuns = optionalArray(body, "fixedRuns", parseFixedRun);
  const contingencies = optionalArray(
    body,
    "contingencies",
    parseContingency,
  );
  const manualAddOns = optionalArray(body, "manualAddOns", parseManualAddOn);
  const spandrelTakeoffs = optionalArray(body, "spandrelTakeoffs", (value, index) => parsePanelTakeoff(value, index, "SPANDREL"));
  const deckingTakeoffs = optionalArray(body, "deckingTakeoffs", (value, index) => parsePanelTakeoff(value, index, "DECKING"));

  if (!roofTakeoffs?.length && !fixedRuns?.length && !spandrelTakeoffs?.length && !deckingTakeoffs?.length && !(allowManualOnlyRevision && manualAddOns?.length)) {
    throw new RequestValidationError(
      "Provide a roof, spandrel, or decking takeoff, or at least one gutter / flashing run.",
      {
        field: "body",
        message: "At least one of roofTakeoffs, spandrelTakeoffs, deckingTakeoffs, or fixedRuns is required.",
      },
    );
  }

  return { roofTakeoffs, fixedRuns, contingencies, manualAddOns, spandrelTakeoffs, deckingTakeoffs };
}

export function parseManualQuotationItems(
  value: unknown,
): readonly ManualQuotationItemInput[] {
  if (!Array.isArray(value) || value.length === 0) {
    throw new RequestValidationError(
      "Select at least one material for this quotation.",
      {
        field: "items",
        message: "Expected a nonempty array.",
      },
    );
  }

  return value.map((source, index) => {
    const field = `items[${index}]`;
    const item = requireRequestObject(source, field);
    const quantity = requiredFiniteNumber(item, "quantity", `${field}.quantity`);
    if (quantity <= 0) {
      throw new RequestValidationError(
        `"${field}.quantity" must be greater than zero.`,
        {
          field: `${field}.quantity`,
          message: "Expected a positive finite number.",
        },
      );
    }
    return {
      materialId: requiredString(item, "materialId", `${field}.materialId`),
      quantity,
      selectedColor: optionalText(
        item,
        "selectedColor",
        `${field}.selectedColor`,
      ),
    };
  });
}

export function parseQuotationMetadata(
  value: unknown,
): QuotationMetadataInput {
  const body = requireRequestObject(value);
  const statusRaw = optionalString(body, "status", "status");
  let status: string | undefined;
  if (statusRaw !== undefined) {
    if (isConvertedQuotationStatus(statusRaw)) {
      throw new RequestValidationError(
        "Converted quotations can only be created by completing checkout.",
        {
          field: "status",
          message: "Status Converted to Sale cannot be set manually.",
        },
      );
    }
    const canonical = canonicalizeEditableQuotationStatus(statusRaw);
    if (!canonical) {
      throw new RequestValidationError(
        `"status" must be Pending, Approved, or Rejected.`,
        {
          field: "status",
          message: "Expected Pending, Approved, or Rejected.",
        },
      );
    }
    status = canonical;
  }

  return {
    clientName: optionalString(body, "clientName", "clientName"),
    status,
  };
}

export function parseQuotationCreate(value: unknown, allowManualOnlyRevision = false): QuotationCreateInput {
  const body = requireRequestObject(value);
  const clientName = requiredString(body, "clientName", "clientName");
  const clientPhone = parseQuotationClientPhone(body.clientPhone);
  const hasEstimatorInput =
    own(body, "roof") ||
    own(body, "roofTakeoffs") ||
    own(body, "spandrelTakeoffs") ||
    own(body, "deckingTakeoffs") ||
    own(body, "fixedRuns") ||
    own(body, "contingencies") ||
    own(body, "manualAddOns");

  if (!hasEstimatorInput) {
    throw new RequestValidationError(
      "Quotations must be created from the estimator.",
      {
        field: "body",
        message: "Expected roof, spandrel, or decking takeoffs, or fixed runs.",
      },
    );
  }

  const metadata = parseQuotationMetadata(body);
  if (
    metadata.status !== undefined &&
    metadata.status !== QUOTATION_STATUS.PENDING
  ) {
    throw new RequestValidationError(
      "New quotations must be created with Pending status.",
      {
        field: "status",
        message: "Expected Pending.",
      },
    );
  }

  return {
    mode: "ESTIMATOR",
    clientName,
    clientPhone,
    status: QUOTATION_STATUS.PENDING,
    estimator: parseEstimatorRequest(body, allowManualOnlyRevision),
  };
}

export function parseQuotationClientPhone(value: unknown): string {
  if (typeof value !== "string" || !isValidCustomerPhone(value)) {
    throw new RequestValidationError(CUSTOMER_MOBILE_ERROR, {
      field: "clientPhone",
      message: CUSTOMER_MOBILE_ERROR,
    });
  }
  return value.trim();
}

export function collectEstimatorMaterialIds(
  input: EstimatorRequestInput,
): readonly string[] {
  const ids = new Set<string>();
  input.roofTakeoffs?.forEach((roofTakeoff) => ids.add(roofTakeoff.materialId));
  input.spandrelTakeoffs?.forEach((takeoff) => {
    ids.add(takeoff.materialId);
    if (takeoff.moulding) ids.add(takeoff.moulding.materialId);
  });
  input.deckingTakeoffs?.forEach((takeoff) => ids.add(takeoff.materialId));
  input.fixedRuns?.forEach((run) => ids.add(run.materialId));
  input.contingencies?.forEach((contingency) =>
    ids.add(contingency.materialId),
  );
  input.manualAddOns?.forEach((addOn) => ids.add(addOn.materialId));
  return [...ids];
}

export function collectManualMaterialIds(
  items: readonly ManualQuotationItemInput[],
): readonly string[] {
  return [...new Set(items.map((item) => item.materialId))];
}

function normalizeColor(value: string): string {
  return value.trim().replace(/\s+/g, " ").toLocaleLowerCase();
}

export function repriceManualQuotation(
  items: readonly ManualQuotationItemInput[],
  materials: readonly ManualCatalogMaterial[],
): RepricedManualQuotation {
  const materialById = new Map(
    materials.map((material) => [material.id, material] as const),
  );
  const repricedItems = items.map((item, index): RepricedManualItem => {
    const material = materialById.get(item.materialId);
    if (!material) {
      throw new EstimatorValidationError({
        code: "STALE_MATERIAL",
        field: `items[${index}].materialId`,
        materialId: item.materialId,
        message: `Material "${item.materialId}" no longer exists in the catalog.`,
      });
    }
    if (material.availability !== "AVAILABLE") {
      throw new EstimatorValidationError({
        code: "MATERIAL_UNAVAILABLE",
        field: `items[${index}].materialId`,
        materialId: material.id,
        message: `${material.name} is unavailable and cannot be quoted.`,
      });
    }
    if (
      !Number.isFinite(material.pricePerMeter) ||
      material.pricePerMeter <= 0
    ) {
      throw new EstimatorValidationError({
        code: "INVALID_UNIT_PRICE",
        field: `items[${index}].materialId`,
        materialId: material.id,
        message: `${material.name} requires a positive finite catalog unit price.`,
      });
    }

    if (!Number.isFinite(item.quantity) || item.quantity <= 0 ||
        (material.unitType !== "METER" && !Number.isSafeInteger(item.quantity))) {
      throw new RequestValidationError(`${material.name}: pieces and boxes require positive safe integers; meters require a positive finite quantity.`);
    }

    const allowedColors = material.allowedColors
      .map((color) => color.trim().replace(/\s+/g, " "))
      .filter(Boolean);
    const selectedColor = item.selectedColor?.trim().replace(/\s+/g, " ");
    let canonicalColor = selectedColor || undefined;
    if (allowedColors.length > 0) {
      canonicalColor = allowedColors.find(
        (color) =>
          normalizeColor(color) === normalizeColor(selectedColor ?? ""),
      );
      if (!canonicalColor) {
        throw new EstimatorValidationError({
          code: "COLOR_NOT_ALLOWED",
          field: `items[${index}].selectedColor`,
          materialId: material.id,
          message: `Select an allowed color for ${material.name}.`,
        });
      }
    }

    return {
      materialId: item.materialId,
      quantity: item.quantity,
      subtotal: roundMoney(item.quantity * material.pricePerMeter),
      unitPriceSnapshot: material.pricePerMeter,
      unitTypeSnapshot: material.unitType,
      selectedColor: canonicalColor,
    };
  });

  return {
    items: repricedItems,
    totalAmount: roundMoney(
      repricedItems.reduce((total, item) => total + item.subtotal, 0),
    ),
  };
}
