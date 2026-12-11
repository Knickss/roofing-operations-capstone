import type { RoofSheetSnapshot } from "../roof-sheet-requirements";
import type { PanelRequirementSnapshot } from "../panel-requirements";
import type { CommercialSourceSnapshot } from "./commercial-source";
import type { EstimatorSnapshotVersion, NEXT_ESTIMATOR_SNAPSHOT_VERSION } from "./snapshot-versions";

export { ESTIMATOR_SNAPSHOT_VERSION, NEXT_ESTIMATOR_SNAPSHOT_VERSION } from "./snapshot-versions";

export const ESTIMATOR_ALGORITHM = "FIRST_FIT_DECREASING" as const;
export const ESTIMATOR_ALGORITHM_VERSION = "1.0.0" as const;

export type RoofLengthMode = "HORIZONTAL_RUN" | "SLOPE_LENGTH";

export interface EstimatorMaterial {
  readonly id: string;
  readonly name: string;
  readonly sku: string | null;
  readonly unitPrice: number;
  readonly unitType: string;
  readonly category: string;
  readonly availability: string;
  readonly effectiveCoverage: number | null;
  readonly allowedColors: readonly string[];
  readonly profile: string | null;
  readonly widthMm: number | null;
  readonly thicknessMm: number | null;
  readonly materialType: string | null;
  readonly finish: string | null;
  readonly stockLengthMm: number | null;
  readonly overlapMm: number | null;
  readonly minimumReusableOffcutMm: number | null;
  /** Absent on historical snapshots created before configurable mouldings. */
  readonly mouldingUsableLengthMm?: number | null;
  readonly minimumSaleQuantity?: number | null;
  readonly maximumSaleQuantity?: number | null;
  readonly ffdEligible: boolean;
}

export interface RoofInput {
  readonly id: string;
  readonly label: string;
  readonly materialId: string;
  readonly widthM: number;
  readonly lengthM: number;
  readonly pitchDegrees: number;
  readonly lengthMode: RoofLengthMode;
  readonly selectedColor?: string;
}

export type PanelKind = "SPANDREL" | "DECKING";

interface PanelInput {
  readonly id: string;
  readonly label: string;
  readonly materialId: string;
  readonly selectedColor?: string;
  readonly widthM: number;
  readonly panelLengthM: number;
}

export interface SpandrelMouldingSelection {
  readonly materialId: string;
  readonly selectedColor?: string;
}

export interface SpandrelInput extends PanelInput {
  readonly kind: "SPANDREL";
  readonly moulding?: SpandrelMouldingSelection;
}

export interface DeckingInput extends PanelInput {
  readonly kind: "DECKING";
}

interface PanelResult extends PanelInput {
  readonly calculationMethod: "PANEL_COVERAGE_CEILING";
  readonly effectiveCoverageM: number;
  readonly panelCount: number;
  /** Authoritative meter billing quantity, distinct from physical panel count. */
  readonly totalLinearMeters: number;
}

export interface SpandrelResult extends PanelResult {
  readonly kind: "SPANDREL";
}

export interface DeckingResult extends PanelResult {
  readonly kind: "DECKING";
}

export type PanelTakeoffResult = SpandrelResult | DeckingResult;

export interface SpandrelMouldingResult {
  readonly calculationMethod: "PERIMETER_PIECE_CEILING";
  readonly sourceTakeoffId: string;
  readonly sourceTakeoffLabel: string;
  readonly materialId: string;
  readonly selectedColor?: string;
  readonly widthM: number;
  readonly panelLengthM: number;
  readonly perimeterM: number;
  readonly usableLengthM: number;
  readonly pieceCount: number;
}

export interface FixedRunInput {
  readonly id: string;
  readonly label: string;
  readonly materialId: string;
  readonly lengthMm: number;
  readonly quantity: number;
  readonly selectedColor?: string;
}

export interface ContingencyInput {
  readonly materialId: string;
  readonly selectedColor?: string;
  readonly extraStockPieces: number;
  readonly reason?: string;
}

export interface ManualAddOnInput {
  readonly id: string;
  readonly materialId: string;
  readonly quantity: number;
  readonly selectedColor?: string;
}

export interface Cut {
  readonly id: string;
  readonly sourceRunId: string;
  readonly sourceRunLabel: string;
  readonly sourceRunOrder: number;
  readonly copyIndex: number;
  readonly originalOrder: number;
  readonly segmentIndex: number;
  readonly lengthMm: number;
}

export interface ProcessedRun {
  readonly sourceRunId: string;
  readonly sourceRunLabel: string;
  readonly sourceRunOrder: number;
  readonly copyIndex: number;
  readonly originalOrder: number;
  readonly installedLengthMm: number;
  readonly segmentCount: number;
  readonly jointCount: number;
  readonly overlapAddedMm: number;
  readonly physicalLengthMm: number;
}

export type RemainingClassification = "REUSABLE" | "SCRAP";

export interface StockPiece {
  readonly index: number;
  readonly cuts: readonly Cut[];
  readonly usedLengthMm: number;
  readonly remainingLengthMm: number;
  readonly remainingClassification: RemainingClassification;
}

export interface GroupPlan {
  /** Required by 1.5.0; the global legacy algorithm applies only to these groups. */
  readonly calculationMethod?: typeof ESTIMATOR_ALGORITHM;
  readonly key: string;
  readonly materialId: string;
  readonly selectedColor?: string;
  readonly material: EstimatorMaterial;
  readonly inputRuns: readonly FixedRunInput[];
  /** Present on snapshot version 1.3.0 and later. */
  readonly processedRuns?: readonly ProcessedRun[];
  readonly cuts: readonly Cut[];
  readonly stockPieces: readonly StockPiece[];
  readonly stockLengthMm: number;
  readonly overlapMm: number;
  readonly minimumReusableOffcutMm: number;
  readonly algorithmicPieceCount: number;
  readonly extraStockPieces: number;
  readonly contingencyReason?: string;
  readonly finalPieceCount: number;
  readonly reusableOffcutMm: number;
  readonly scrapMm: number;
  readonly utilization: number;
}

export interface RoofResult {
  readonly id: string;
  readonly label: string;
  readonly materialId: string;
  readonly selectedColor?: string;
  readonly widthM: number;
  readonly inputLengthM: number;
  readonly pitchDegrees: number;
  readonly lengthMode: RoofLengthMode;
  readonly effectiveCoverageM: number;
  readonly rows: number;
  readonly sheetLengthM: number;
  readonly totalLinearMeters: number;
}

export type CommercialLineSource = "ROOF_TAKEOFF" | "FFD" | "MANUAL_ADD_ON"
  | "SPANDREL_TAKEOFF" | "SPANDREL_MOULDING" | "DECKING_TAKEOFF";

export interface CommercialLine {
  readonly roofSheetSnapshot?: RoofSheetSnapshot;
  readonly panelRequirementSnapshot?: PanelRequirementSnapshot;
  readonly commercialSourceSnapshot?: CommercialSourceSnapshot;
  readonly key: string;
  readonly materialId: string;
  readonly materialName: string;
  readonly sku: string | null;
  readonly selectedColor?: string;
  readonly source: CommercialLineSource;
  readonly unitType: string;
  readonly quantity: number;
  readonly unitPrice: number;
  readonly subtotal: number;
  readonly algorithmicQuantity?: number;
  readonly contingencyQuantity?: number;
}

export interface EstimatorWarning {
  readonly code:
    | "VERIFY_OVERLAP"
    | "SHORT_SEGMENT"
    | "MANUAL_CONTINGENCY";
  readonly message: string;
  readonly materialId?: string;
  readonly runId?: string;
  readonly groupKey?: string;
}

export interface EstimateTotals {
  readonly roofSubtotal: number;
  readonly fixedRunSubtotal: number;
  readonly manualAddOnSubtotal?: number;
  /** Absent on historical snapshots; read as zero. */
  readonly spandrelSubtotal?: number;
  readonly mouldingSubtotal?: number;
  readonly deckingSubtotal?: number;
  readonly totalAmount: number;
}

export interface EstimatorValidationIssue {
  readonly code: string;
  readonly message: string;
  readonly field?: string;
  readonly runId?: string;
  readonly materialId?: string;
}

export class EstimatorValidationError extends Error {
  readonly issues: readonly EstimatorValidationIssue[];

  constructor(issues: EstimatorValidationIssue | readonly EstimatorValidationIssue[]) {
    const normalized = Array.isArray(issues) ? [...issues] : [issues];
    super(normalized.map((issue) => issue.message).join("; "));
    this.name = "EstimatorValidationError";
    this.issues = Object.freeze(normalized);
  }
}

export interface EstimateInput {
  readonly materials: readonly EstimatorMaterial[];
  readonly roofTakeoffs?: readonly RoofInput[];
  readonly spandrelTakeoffs?: readonly SpandrelInput[];
  readonly deckingTakeoffs?: readonly DeckingInput[];
  readonly fixedRuns?: readonly FixedRunInput[];
  readonly contingencies?: readonly ContingencyInput[];
  readonly manualAddOns?: readonly ManualAddOnInput[];
}

export interface CalculationSnapshot {
  readonly snapshotVersion: EstimatorSnapshotVersion;
  readonly algorithm: {
    readonly name: typeof ESTIMATOR_ALGORITHM;
    readonly version: typeof ESTIMATOR_ALGORITHM_VERSION;
    readonly scope?: "GUTTER_GROUPS";
  };
  readonly materials: readonly EstimatorMaterial[];
  readonly roofTakeoffs: readonly RoofInput[];
  /** @deprecated Read-only compatibility for snapshots created before 1.1.0. */
  readonly roofInput?: RoofInput;
  readonly fixedRuns: readonly FixedRunInput[];
  readonly contingencies: readonly ContingencyInput[];
  readonly manualAddOns?: readonly ManualAddOnInput[];
  readonly roofResults: readonly RoofResult[];
  /** 1.5.0 sections. Legacy readers treat missing sections as empty. */
  readonly spandrelTakeoffs?: readonly SpandrelInput[];
  readonly deckingTakeoffs?: readonly DeckingInput[];
  readonly spandrelResults?: readonly SpandrelResult[];
  readonly mouldingResults?: readonly SpandrelMouldingResult[];
  readonly deckingResults?: readonly DeckingResult[];
  /** @deprecated Read-only compatibility for snapshots created before 1.1.0. */
  readonly roofResult?: RoofResult;
  readonly groupPlans: readonly GroupPlan[];
  readonly commercialLines: readonly CommercialLine[];
  readonly warnings: readonly EstimatorWarning[];
  readonly totals: EstimateTotals;
}

/** Current writer contract; CalculationSnapshot also represents historical data. */
export interface NextCalculationSnapshot extends CalculationSnapshot {
  readonly snapshotVersion: typeof NEXT_ESTIMATOR_SNAPSHOT_VERSION;
  readonly algorithm: CalculationSnapshot["algorithm"] & { readonly scope: "GUTTER_GROUPS" };
  readonly spandrelTakeoffs: readonly SpandrelInput[];
  readonly deckingTakeoffs: readonly DeckingInput[];
  readonly spandrelResults: readonly SpandrelResult[];
  readonly mouldingResults: readonly SpandrelMouldingResult[];
  readonly deckingResults: readonly DeckingResult[];
  readonly groupPlans: readonly (GroupPlan & { readonly calculationMethod: typeof ESTIMATOR_ALGORITHM })[];
  readonly totals: EstimateTotals & {
    readonly spandrelSubtotal: number;
    readonly mouldingSubtotal: number;
    readonly deckingSubtotal: number;
    readonly manualAddOnSubtotal: number;
  };
}

export interface EstimatorCalculationResult {
  readonly roofTakeoffs: readonly RoofResult[];
  readonly spandrelResults: readonly SpandrelResult[];
  readonly mouldingResults: readonly SpandrelMouldingResult[];
  readonly deckingResults: readonly DeckingResult[];
  readonly groupPlans: NextCalculationSnapshot["groupPlans"];
  readonly commercialLines: readonly CommercialLine[];
  readonly warnings: readonly EstimatorWarning[];
  readonly totals: NextCalculationSnapshot["totals"];
  readonly snapshot: NextCalculationSnapshot;
}
