import type {
  ContingencyDraft,
  FixedRunDraft,
  ManualAddOnDraft,
  RoofDraft,
  SpandrelDraft,
  DeckingDraft,
} from "./estimator-form";
import { ESTIMATOR_LIMITS as limits } from "@/lib/estimator/limits";

export const LEGACY_ESTIMATOR_DRAFT_STORAGE_KEY = "roofing.estimator.draft.v1";
export const ESTIMATOR_DRAFT_STORAGE_KEY = "roofing.estimator.draft.v2";
export const ESTIMATOR_DRAFT_VERSION = 2 as const;

export type EstimatorDraft = {
  readonly version: typeof ESTIMATOR_DRAFT_VERSION;
  readonly clientName: string;
  readonly clientPhone: string;
  readonly roofTakeoffs: readonly RoofDraft[];
  readonly spandrelTakeoffs: readonly SpandrelDraft[];
  readonly deckingTakeoffs: readonly DeckingDraft[];
  readonly runs: readonly FixedRunDraft[];
  readonly addOns: readonly ManualAddOnDraft[];
  readonly contingencies: Readonly<Record<string, ContingencyDraft>>;
  readonly nextRoofNumber: number;
  readonly nextSpandrelNumber: number;
  readonly nextDeckingNumber: number;
};

export type EstimatorDraftStorage = {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function asString(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

function parseRoofDraft(value: unknown): RoofDraft | null {
  if (!isRecord(value)) return null;
  const id = asString(value.id);
  const label = asString(value.label);
  const materialId = asString(value.materialId);
  const selectedColor = asString(value.selectedColor);
  const widthM = asString(value.widthM);
  const lengthM = asString(value.lengthM);
  const pitchDegrees = asString(value.pitchDegrees);
  const lengthMode = value.lengthMode;
  if (
    !id ||
    label === null ||
    materialId === null ||
    selectedColor === null ||
    widthM === null ||
    lengthM === null ||
    pitchDegrees === null ||
    (lengthMode !== "HORIZONTAL_RUN" && lengthMode !== "SLOPE_LENGTH")
  ) {
    return null;
  }
  return {
    id,
    label,
    materialId,
    selectedColor,
    widthM,
    lengthM,
    pitchDegrees,
    lengthMode,
  };
}

function parseRunDraft(value: unknown): FixedRunDraft | null {
  if (!isRecord(value)) return null;
  const id = asString(value.id);
  const label = asString(value.label);
  const materialId = asString(value.materialId);
  const selectedColor = asString(value.selectedColor);
  const lengthM = asString(value.lengthM);
  const quantity = asString(value.quantity);
  if (
    !id ||
    label === null ||
    materialId === null ||
    selectedColor === null ||
    lengthM === null ||
    quantity === null
  ) {
    return null;
  }
  return { id, label, materialId, selectedColor, lengthM, quantity };
}

function parseAddOnDraft(value: unknown): ManualAddOnDraft | null {
  if (!isRecord(value)) return null;
  const id = asString(value.id);
  const materialId = asString(value.materialId);
  const selectedColor = asString(value.selectedColor);
  const quantity = asString(value.quantity);
  if (
    !id ||
    materialId === null ||
    selectedColor === null ||
    quantity === null
  ) {
    return null;
  }
  return { id, materialId, selectedColor, quantity };
}

function parseContingencyDraft(value: unknown): ContingencyDraft | null {
  if (!isRecord(value)) return null;
  const extraStockPieces = asString(value.extraStockPieces);
  const reason = asString(value.reason);
  if (extraStockPieces === null) return null;
  return reason === null ? { extraStockPieces } : { extraStockPieces, reason };
}

function parsePanelDraft(value: unknown, kind: "SPANDREL"): SpandrelDraft | null;
function parsePanelDraft(value: unknown, kind: "DECKING"): DeckingDraft | null;
function parsePanelDraft(value: unknown, kind: "SPANDREL" | "DECKING"): SpandrelDraft | DeckingDraft | null {
  if (!isRecord(value) || value.kind !== kind) return null;
  const text = (key: string, maximum: number): string | null => {
    const entry = asString(value[key]);
    return entry !== null && entry.length <= maximum && !/[\u0000-\u001f\u007f]/u.test(entry) ? entry : null;
  };
  const id = text("id", limits.id);
  const label = text("label", limits.label);
  const materialId = text("materialId", limits.id);
  const selectedColor = text("selectedColor", limits.selectedColor);
  const widthM = text("widthM", limits.numericText);
  const panelLengthM = text("panelLengthM", limits.numericText);
  if (!id?.trim() || label === null || materialId === null || selectedColor === null || widthM === null || panelLengthM === null) return null;
  const dimensions = { id, label, materialId, selectedColor, widthM, panelLengthM };
  if (kind === "DECKING") return Object.hasOwn(value, "moulding") ? null : { kind, ...dimensions };
  if (value.moulding === undefined) return { kind, ...dimensions };
  if (!isRecord(value.moulding)) return null;
  const moulding = value.moulding;
  if (typeof moulding.materialId !== "string" || moulding.materialId.length > limits.id ||
      typeof moulding.selectedColor !== "string" || moulding.selectedColor.length > limits.selectedColor ||
      /[\u0000-\u001f\u007f]/u.test(moulding.materialId + moulding.selectedColor)) return null;
  return { kind, ...dimensions, moulding: { materialId: moulding.materialId, selectedColor: moulding.selectedColor } };
}

function nextPanelNumber(value: unknown, entries: readonly { label: string }[], prefix: string): number | null {
  const used = entries.map((entry) => entry.label.match(new RegExp(`^${prefix} takeoff (\\d+)$`)))
    .map((match) => match ? Number(match[1]) : 0).filter(Number.isSafeInteger);
  const minimum = Math.max(entries.length, ...used) + 1;
  if (!Number.isSafeInteger(minimum)) return null;
  if (value === undefined) return minimum;
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 1 && value < Number.MAX_SAFE_INTEGER
    ? Math.max(value, minimum) : null;
}

function parseDraftList<T>(
  value: unknown,
  parseItem: (item: unknown) => T | null,
): T[] | null {
  if (!Array.isArray(value)) return null;
  const items: T[] = [];
  for (const item of value) {
    const parsed = parseItem(item);
    if (!parsed) return null;
    items.push(parsed);
  }
  return items;
}

export function parseEstimatorDraft(value: unknown): EstimatorDraft | null {
  if (!isRecord(value) || (value.version !== 1 && value.version !== ESTIMATOR_DRAFT_VERSION)) {
    return null;
  }

  const clientName = asString(value.clientName);
  // Preserve older drafts so their measurements can be completed with a phone.
  const clientPhone = value.clientPhone === undefined ? "" : asString(value.clientPhone);
  const roofTakeoffs = parseDraftList(value.roofTakeoffs, parseRoofDraft);
  const runs = parseDraftList(value.runs, parseRunDraft);
  const addOns = parseDraftList(value.addOns, parseAddOnDraft);
  const spandrelTakeoffs = parseDraftList(value.spandrelTakeoffs === undefined && value.version === 1 ? [] : value.spandrelTakeoffs, (row) => parsePanelDraft(row, "SPANDREL"));
  const deckingTakeoffs = parseDraftList(value.deckingTakeoffs === undefined && value.version === 1 ? [] : value.deckingTakeoffs, (row) => parsePanelDraft(row, "DECKING"));
  if (
    clientName === null ||
    clientPhone === null ||
    roofTakeoffs === null ||
    runs === null ||
    addOns === null ||
    spandrelTakeoffs === null || deckingTakeoffs === null ||
    spandrelTakeoffs.length > limits.panelTakeoffs || deckingTakeoffs.length > limits.panelTakeoffs ||
    [spandrelTakeoffs, deckingTakeoffs].some((entries) => new Set(entries.map((entry) => entry.id.trim())).size !== entries.length) ||
    !isRecord(value.contingencies)
  ) {
    return null;
  }

  const contingencies: Record<string, ContingencyDraft> = {};
  for (const [key, draft] of Object.entries(value.contingencies)) {
    const parsed = parseContingencyDraft(draft);
    if (!parsed) return null;
    contingencies[key] = parsed;
  }

  const nextRoofNumber =
    typeof value.nextRoofNumber === "number" &&
    Number.isInteger(value.nextRoofNumber) &&
    value.nextRoofNumber >= 1
      ? value.nextRoofNumber
      : Math.max(roofTakeoffs.length + 1, 1);
  const nextSpandrelNumber = nextPanelNumber(value.nextSpandrelNumber, spandrelTakeoffs, "Spandrel");
  const nextDeckingNumber = nextPanelNumber(value.nextDeckingNumber, deckingTakeoffs, "Decking");
  if (nextSpandrelNumber === null || nextDeckingNumber === null) return null;

  return {
    version: ESTIMATOR_DRAFT_VERSION,
    clientName,
    clientPhone,
    roofTakeoffs,
    spandrelTakeoffs,
    deckingTakeoffs,
    runs,
    addOns,
    contingencies,
    nextRoofNumber,
    nextSpandrelNumber,
    nextDeckingNumber,
  };
}

export function isEmptyEstimatorDraft(
  draft: Pick<
    EstimatorDraft,
    "clientName" | "clientPhone" | "roofTakeoffs" | "runs" | "addOns" | "contingencies"
  > & Partial<Pick<EstimatorDraft, "spandrelTakeoffs" | "deckingTakeoffs">>,
): boolean {
  return (
    !draft.clientName.trim() &&
    !draft.clientPhone.trim() &&
    draft.roofTakeoffs.length === 0 &&
    (draft.spandrelTakeoffs?.length ?? 0) === 0 &&
    (draft.deckingTakeoffs?.length ?? 0) === 0 &&
    draft.runs.length === 0 &&
    draft.addOns.length === 0 &&
    Object.keys(draft.contingencies).length === 0
  );
}

export function createEstimatorDraft(input: {
  readonly clientName: string;
  readonly clientPhone?: string;
  readonly roofTakeoffs: readonly RoofDraft[];
  readonly spandrelTakeoffs?: readonly SpandrelDraft[];
  readonly deckingTakeoffs?: readonly DeckingDraft[];
  readonly runs: readonly FixedRunDraft[];
  readonly addOns: readonly ManualAddOnDraft[];
  readonly contingencies: Readonly<Record<string, ContingencyDraft>>;
  readonly nextRoofNumber: number;
  readonly nextSpandrelNumber?: number;
  readonly nextDeckingNumber?: number;
}): EstimatorDraft {
  return {
    version: ESTIMATOR_DRAFT_VERSION,
    clientName: input.clientName,
    clientPhone: input.clientPhone ?? "",
    roofTakeoffs: input.roofTakeoffs,
    spandrelTakeoffs: input.spandrelTakeoffs ?? [],
    deckingTakeoffs: input.deckingTakeoffs ?? [],
    runs: input.runs,
    addOns: input.addOns,
    contingencies: input.contingencies,
    nextRoofNumber: input.nextRoofNumber,
    nextSpandrelNumber: nextPanelNumber(input.nextSpandrelNumber, input.spandrelTakeoffs ?? [], "Spandrel") ?? 1,
    nextDeckingNumber: nextPanelNumber(input.nextDeckingNumber, input.deckingTakeoffs ?? [], "Decking") ?? 1,
  };
}

export const EMPTY_ESTIMATOR_DRAFT: EstimatorDraft = {
  version: ESTIMATOR_DRAFT_VERSION,
  clientName: "",
  clientPhone: "",
  roofTakeoffs: [],
  spandrelTakeoffs: [],
  deckingTakeoffs: [],
  runs: [],
  addOns: [],
  contingencies: {},
  nextRoofNumber: 1,
  nextSpandrelNumber: 1,
  nextDeckingNumber: 1,
};

function getBrowserStorage(): EstimatorDraftStorage | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

const draftListeners = new Set<() => void>();
let cachedDraftRaw: string | null | undefined;
let cachedDraft: EstimatorDraft | null = null;
let listeningForStorage = false;

function invalidateDraftSnapshotCache() {
  cachedDraftRaw = undefined;
}

function notifyEstimatorDraftListeners() {
  invalidateDraftSnapshotCache();
  for (const listener of draftListeners) {
    listener();
  }
}

function ensureStorageEventListener() {
  if (listeningForStorage || typeof window === "undefined") return;
  listeningForStorage = true;
  window.addEventListener("storage", (event) => {
    if (event.key !== null && event.key !== ESTIMATOR_DRAFT_STORAGE_KEY && event.key !== LEGACY_ESTIMATOR_DRAFT_STORAGE_KEY) {
      return;
    }
    notifyEstimatorDraftListeners();
  });
}

export function subscribeEstimatorDraft(onStoreChange: () => void): () => void {
  draftListeners.add(onStoreChange);
  ensureStorageEventListener();
  return () => {
    draftListeners.delete(onStoreChange);
  };
}

export function getEstimatorDraftSnapshot(): EstimatorDraft | null {
  const storage = getBrowserStorage();
  if (!storage) return null;
  let raw: string | null;
  try {
    raw = storage.getItem(ESTIMATOR_DRAFT_STORAGE_KEY) ?? storage.getItem(LEGACY_ESTIMATOR_DRAFT_STORAGE_KEY);
  } catch {
    return null;
  }
  if (raw === cachedDraftRaw) return cachedDraft;
  cachedDraftRaw = raw;
  if (!raw) {
    cachedDraft = null;
    return null;
  }
  try {
    cachedDraft = parseEstimatorDraft(JSON.parse(raw));
  } catch {
    cachedDraft = null;
  }
  return cachedDraft;
}

export function getEstimatorDraftServerSnapshot(): EstimatorDraft | null {
  return null;
}

export function loadEstimatorDraft(
  storage: EstimatorDraftStorage | null = getBrowserStorage(),
): EstimatorDraft | null {
  if (!storage) return null;
  try {
    const raw = storage.getItem(ESTIMATOR_DRAFT_STORAGE_KEY) ?? storage.getItem(LEGACY_ESTIMATOR_DRAFT_STORAGE_KEY);
    if (!raw) return null;
    return parseEstimatorDraft(JSON.parse(raw));
  } catch {
    return null;
  }
}

export function saveEstimatorDraft(
  draft: EstimatorDraft,
  storage: EstimatorDraftStorage | null = getBrowserStorage(),
): void {
  if (!storage) return;
  try {
    if (isEmptyEstimatorDraft(draft)) {
      storage.removeItem(ESTIMATOR_DRAFT_STORAGE_KEY);
    } else {
      storage.setItem(ESTIMATOR_DRAFT_STORAGE_KEY, JSON.stringify(draft));
    }
    // Remove v1 only after a successful v2 write (or an explicit empty/reset save).
    storage.removeItem(LEGACY_ESTIMATOR_DRAFT_STORAGE_KEY);
  } catch {
    // Quota or private-mode failures should not break the estimator.
  }
  notifyEstimatorDraftListeners();
}

export function clearEstimatorDraft(
  storage: EstimatorDraftStorage | null = getBrowserStorage(),
): void {
  if (!storage) return;
  try {
    storage.removeItem(ESTIMATOR_DRAFT_STORAGE_KEY);
    storage.removeItem(LEGACY_ESTIMATOR_DRAFT_STORAGE_KEY);
  } catch {
    // Ignore storage access failures.
  }
  notifyEstimatorDraftListeners();
}
