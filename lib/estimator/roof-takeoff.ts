import {
  EstimatorValidationError,
  type EstimatorMaterial,
  type RoofInput,
  type RoofResult,
} from "./types";

const MAX_SAFE_PITCH_DEGREES = 89;
const ROOF_DECIMAL_PLACES = 3;

function roundRoofValue(value: number): number {
  const factor = 10 ** ROOF_DECIMAL_PLACES;
  return Math.round((value + Number.EPSILON) * factor) / factor;
}

function requirePositiveFinite(
  value: number,
  field: string,
  label: string,
): void {
  if (!Number.isFinite(value) || value <= 0) {
    throw new EstimatorValidationError({
      code: "INVALID_POSITIVE_NUMBER",
      field,
      message: `${label} must be a positive finite number.`,
    });
  }
}

/** The same unrounded length is used for calculation and input bounds. */
export function roofSlopeLengthM(input: RoofInput): number {
  return input.lengthMode === "HORIZONTAL_RUN"
    ? input.lengthM / Math.cos((input.pitchDegrees * Math.PI) / 180)
    : input.lengthM;
}

export function calculateRoofTakeoff(
  input: RoofInput,
  material: EstimatorMaterial,
): RoofResult {
  requirePositiveFinite(input.widthM, "roof.widthM", "Roof width");
  requirePositiveFinite(input.lengthM, "roof.lengthM", "Roof length");

  if (
    !Number.isFinite(input.pitchDegrees) ||
    input.pitchDegrees < 0 ||
    input.pitchDegrees >= MAX_SAFE_PITCH_DEGREES
  ) {
    throw new EstimatorValidationError({
      code: "UNSAFE_ROOF_PITCH",
      field: "roof.pitchDegrees",
      message: `Roof pitch must be at least 0 and less than ${MAX_SAFE_PITCH_DEGREES} degrees.`,
    });
  }

  if (
    input.lengthMode !== "HORIZONTAL_RUN" &&
    input.lengthMode !== "SLOPE_LENGTH"
  ) {
    throw new EstimatorValidationError({
      code: "INVALID_ROOF_LENGTH_MODE",
      field: "roof.lengthMode",
      message: "Roof length mode must be HORIZONTAL_RUN or SLOPE_LENGTH.",
    });
  }

  if (
    material.effectiveCoverage === null ||
    !Number.isFinite(material.effectiveCoverage) ||
    material.effectiveCoverage <= 0
  ) {
    throw new EstimatorValidationError({
      code: "MISSING_EFFECTIVE_COVERAGE",
      field: "material.effectiveCoverage",
      materialId: material.id,
      message: `${material.name} requires a stored positive effective coverage.`,
    });
  }

  const rows = Math.ceil(input.widthM / material.effectiveCoverage);
  const sheetLength = roofSlopeLengthM(input);
  const roundedSheetLength = roundRoofValue(sheetLength);

  return Object.freeze({
    id: input.id,
    label: input.label,
    materialId: material.id,
    selectedColor: input.selectedColor,
    widthM: roundRoofValue(input.widthM),
    inputLengthM: roundRoofValue(input.lengthM),
    pitchDegrees: roundRoofValue(input.pitchDegrees),
    lengthMode: input.lengthMode,
    effectiveCoverageM: roundRoofValue(material.effectiveCoverage),
    rows,
    sheetLengthM: roundedSheetLength,
    totalLinearMeters: roundRoofValue(rows * sheetLength),
  });
}
