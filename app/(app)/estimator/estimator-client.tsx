"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { useUserPreferences } from "@/components/user-preferences-provider";
import {
  Calculator,
  FileText,
  LoaderCircle,
  RefreshCcw,
  Save,
  Undo2,
} from "lucide-react";
import { toast } from "sonner";
import { CatalogConfirmDialog } from "@/components/catalog-confirm-dialog";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { NumberInput } from "@/components/length-input";
import { ESTIMATOR_LIMITS as limits } from "@/lib/estimator/limits";
import { Label } from "@/components/ui/label";
import type {
  EstimatorCalculationResult,
  EstimatorMaterial,
  EstimatorValidationIssue,
} from "@/lib/estimator/types";
import {
  isFixedRunEligibleMaterial,
  isManualAddOnMaterial,
  isSpandrelPanelEligibleMaterial,
  isSpandrelMouldingEligibleMaterial,
  isDeckingPanelEligibleMaterial,
} from "@/lib/catalog/constants";
import { formatCurrency } from "@/lib/formatters";
import { CUSTOMER_MOBILE_ERROR, isValidCustomerPhone } from "@/lib/sales/checkout";
import { CuttingPlanReview } from "./cutting-plan-review";
import {
  clearEstimatorDraft,
  createEstimatorDraft,
  EMPTY_ESTIMATOR_DRAFT,
  getEstimatorDraftServerSnapshot,
  getEstimatorDraftSnapshot,
  isEmptyEstimatorDraft,
  saveEstimatorDraft,
  subscribeEstimatorDraft,
  type EstimatorDraft,
} from "./estimator-draft";
import { canSaveEstimatorDraft, estimatorSummaryMessages } from "./estimator-actions";
import { estimatorDraftsEqual } from "@/lib/quotations/draft-payload";
import { quotationDraftPreviewHref } from "@/lib/quotations/draft-preview";
import {
  buildEstimatorRequest,
  draftMouldingQuantities,
  deriveRunGroups,
  makeAddOnDraft,
  makeRoofDraft,
  makeRunDraft,
  makeSpandrelDraft,
  makeDeckingDraft,
  type ContingencyDraft,
  type EstimatorRequestPayload,
  type FixedRunDraft,
  type ManualAddOnDraft,
  type RoofDraft,
  type SpandrelDraft,
  type DeckingDraft,
} from "./estimator-form";
import { FixedRunEditor } from "./fixed-run-editor";
import { ManualAddOnEditor } from "./manual-add-on-editor";
import { RoofTakeoffEditor } from "./roof-takeoff-editor";
import { SpandrelTakeoffEditor } from "./spandrel-takeoff-editor";
import { DeckingTakeoffEditor } from "./decking-takeoff-editor";
import { RevisionNotice } from "./revision-notice";

interface PreviewState {
  readonly revision: number;
  readonly result: EstimatorCalculationResult;
  readonly payload: EstimatorRequestPayload;
}

interface ApiErrorBody {
  readonly error?: unknown;
  readonly issues?: unknown;
}

function parseApiError(
  body: unknown,
  fallback: string,
): {
  readonly message: string;
  readonly issues: readonly EstimatorValidationIssue[];
} {
  if (typeof body !== "object" || body === null) {
    return { message: fallback, issues: [] };
  }

  const errorBody = body as ApiErrorBody;
  const message =
    typeof errorBody.error === "string" ? errorBody.error : fallback;
  const issues = Array.isArray(errorBody.issues)
    ? errorBody.issues.filter(
        (issue): issue is EstimatorValidationIssue =>
          typeof issue === "object" &&
          issue !== null &&
          "message" in issue &&
          typeof issue.message === "string",
      )
    : [];

  return { message, issues };
}

async function readJson(response: Response): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    return undefined;
  }
}

export function EstimatorClient({
  materials,
  serverDraft = null,
  serverDraftId = null,
  serverDraftUpdatedAt = null,
  draftMissing = false,
  revisionNote = null,
  revisionOfId = null,
  revisionOriginalReference = null,
  revisionOriginalUpdatedAt,
  revisionRecovered = false,
}: {
  readonly materials: readonly EstimatorMaterial[];
  readonly serverDraft?: EstimatorDraft | null;
  readonly serverDraftId?: string | null;
  readonly serverDraftUpdatedAt?: string | null;
  readonly draftMissing?: boolean;
  readonly revisionNote?: string | null;
  readonly revisionOfId?: string | null;
  readonly revisionOriginalReference?: string | null;
  readonly revisionOriginalUpdatedAt?: string;
  readonly revisionRecovered?: boolean;
}) {
  const router = useRouter();
  const [revisionInputsConfirmed, setRevisionInputsConfirmed] = useState(false);
  const [activeRevisionNote, setActiveRevisionNote] = useState(revisionNote);
  const [recoveryPending, setRecoveryPending] = useState(revisionRecovered);
  const preferences = useUserPreferences();
  const storedDraft = useSyncExternalStore(
    subscribeEstimatorDraft,
    getEstimatorDraftSnapshot,
    getEstimatorDraftServerSnapshot,
  );
  const [draftId, setDraftId] = useState<string | null>(serverDraftId);
  const [draftUpdatedAt, setDraftUpdatedAt] = useState<string | null>(serverDraftUpdatedAt);
  const [sessionDraft, setSessionDraft] = useState<EstimatorDraft | null>(
    serverDraft,
  );
  const [lastSavedDraft, setLastSavedDraft] = useState<EstimatorDraft | null>(
    serverDraft,
  );
  const [revision, setRevision] = useState(0);
  const revisionRef = useRef(0);
  const [preview, setPreview] = useState<PreviewState | null>(null);
  const [issues, setIssues] = useState<readonly EstimatorValidationIssue[]>([]);
  const [requestError, setRequestError] = useState("");
  const [isCalculating, setIsCalculating] = useState(false);
  const [isSavingDraft, setIsSavingDraft] = useState(false);
  const [resetConfirmOpen, setResetConfirmOpen] = useState(false);
  const [discardChangesConfirmOpen, setDiscardChangesConfirmOpen] = useState(false);

  const isServerBound = Boolean(draftId);
  const activeRevisionOfId = isServerBound ? revisionOfId : null;
  const draft = isServerBound
    ? (sessionDraft ?? serverDraft ?? EMPTY_ESTIMATOR_DRAFT)
    : (storedDraft ?? EMPTY_ESTIMATOR_DRAFT);
  const clientName = draft.clientName;
  const clientPhone = draft.clientPhone;
  const roofTakeoffs = draft.roofTakeoffs;
  const spandrelTakeoffs = draft.spandrelTakeoffs;
  const deckingTakeoffs = draft.deckingTakeoffs;
  const runs = draft.runs;
  const addOns = draft.addOns;
  const contingencies = draft.contingencies;
  const isSaved = !recoveryPending && lastSavedDraft
    ? estimatorDraftsEqual(draft, lastSavedDraft)
    : false;

  const roofMaterials = useMemo(
    () =>
      materials.filter(
        (material) =>
          material.category === "ROOFING" &&
          material.unitType === "METER" &&
          material.effectiveCoverage !== null &&
          material.effectiveCoverage > 0,
      ),
    [materials],
  );
  const fixedRunMaterials = useMemo(
    () => materials.filter((material) => isFixedRunEligibleMaterial(material)),
    [materials],
  );
  const spandrelMaterials = useMemo(
    () => materials.filter((material) => material.availability !== "UNAVAILABLE" && isSpandrelPanelEligibleMaterial(material)), [materials],
  );
  const mouldingMaterials = useMemo(
    () => materials.filter((material) => material.availability !== "UNAVAILABLE" && isSpandrelMouldingEligibleMaterial(material)), [materials],
  );
  const deckingMaterials = useMemo(
    () => materials.filter((material) => material.availability !== "UNAVAILABLE" && isDeckingPanelEligibleMaterial(material)), [materials],
  );
  const addOnMaterials = useMemo(
    () => materials.filter((material) => isManualAddOnMaterial(material)),
    [materials],
  );
  const materialById = useMemo(
    () =>
      new Map(
        materials.map((material) => [material.id, material] as const),
      ),
    [materials],
  );
  const groups = useMemo(
    () => deriveRunGroups(runs, materialById),
    [runs, materialById],
  );
  const isPreviewCurrent = preview?.revision === revision;
  const canReset = Boolean(preview) || !isEmptyEstimatorDraft(draft);
  const isBusy = isCalculating || isSavingDraft;
  const canSaveDraft = canSaveEstimatorDraft({
    hasPreview: Boolean(preview),
    isPreviewCurrent,
    isSaved: isSaved && !(activeRevisionNote && revisionInputsConfirmed),
    isBusy,
  });
  const clientNameIssue = issues.find(
    (issue) => issue.field === "clientName",
  );
  const clientPhoneIssue = issues.find((issue) => issue.field === "clientPhone");

  const invalidate = useCallback(() => {
    revisionRef.current += 1;
    setRevision((value) => value + 1);
    setIssues([]);
    setRequestError("");
  }, []);

  const persistDraft = useCallback(
    (
      patch: Partial<
        Pick<
          typeof EMPTY_ESTIMATOR_DRAFT,
          | "clientName"
          | "clientPhone"
          | "roofTakeoffs"
          | "spandrelTakeoffs"
          | "deckingTakeoffs"
          | "runs"
          | "addOns"
          | "contingencies"
          | "nextRoofNumber"
          | "nextSpandrelNumber"
          | "nextDeckingNumber"
        >
      >,
    ) => {
      const applyPatch = (current: EstimatorDraft): EstimatorDraft =>
        createEstimatorDraft({
          clientName: current.clientName,
          clientPhone: current.clientPhone,
          roofTakeoffs: current.roofTakeoffs,
          spandrelTakeoffs: current.spandrelTakeoffs,
          deckingTakeoffs: current.deckingTakeoffs,
          runs: current.runs,
          addOns: current.addOns,
          contingencies: current.contingencies,
          nextRoofNumber: current.nextRoofNumber,
          nextSpandrelNumber: current.nextSpandrelNumber,
          nextDeckingNumber: current.nextDeckingNumber,
          ...patch,
        });

      if (isServerBound) {
        setSessionDraft((current) =>
          applyPatch(current ?? EMPTY_ESTIMATOR_DRAFT),
        );
      } else {
        saveEstimatorDraft(
          applyPatch(getEstimatorDraftSnapshot() ?? EMPTY_ESTIMATOR_DRAFT),
        );
      }
    },
    [isServerBound],
  );

  useEffect(() => {
    if (draftMissing) {
      toast.error("That draft was issued or discarded. You can start a new estimate from the Estimator menu.");
    }
  }, [draftMissing]);

  const changeClientName = (value: string) => {
    persistDraft({ clientName: value });
    invalidate();
  };

  const changeRoofTakeoff = (nextRoof: RoofDraft) => {
    persistDraft({
      roofTakeoffs: roofTakeoffs.map((roof) =>
        roof.id === nextRoof.id ? nextRoof : roof,
      ),
    });
    invalidate();
  };

  const addRoofTakeoff = () => {
    const index = draft.nextRoofNumber;
    persistDraft({
      roofTakeoffs: [...roofTakeoffs, makeRoofDraft(index, crypto.randomUUID(), preferences)],
      nextRoofNumber: index + 1,
    });
    invalidate();
  };

  const removeRoofTakeoff = (roofId: string) => {
    persistDraft({
      roofTakeoffs: roofTakeoffs.filter((roof) => roof.id !== roofId),
    });
    invalidate();
  };

  const changeSpandrelTakeoff = (nextPanel: SpandrelDraft) => {
    persistDraft({ spandrelTakeoffs: spandrelTakeoffs.map((panel) => panel.id === nextPanel.id ? nextPanel : panel) });
    invalidate();
  };

  const addSpandrelTakeoff = () => {
    if (spandrelTakeoffs.length >= limits.panelTakeoffs) return;
    const index = draft.nextSpandrelNumber;
    persistDraft({ spandrelTakeoffs: [...spandrelTakeoffs, makeSpandrelDraft(index, crypto.randomUUID())], nextSpandrelNumber: index + 1 });
    invalidate();
  };

  const removeSpandrelTakeoff = (id: string) => {
    persistDraft({ spandrelTakeoffs: spandrelTakeoffs.filter((panel) => panel.id !== id) });
    invalidate();
  };

  const changeDeckingTakeoff = (nextPanel: DeckingDraft) => {
    persistDraft({ deckingTakeoffs: deckingTakeoffs.map((panel) => panel.id === nextPanel.id ? nextPanel : panel) });
    invalidate();
  };

  const addDeckingTakeoff = () => {
    if (deckingTakeoffs.length >= limits.panelTakeoffs) return;
    const index = draft.nextDeckingNumber;
    persistDraft({ deckingTakeoffs: [...deckingTakeoffs, makeDeckingDraft(index, crypto.randomUUID())], nextDeckingNumber: index + 1 });
    invalidate();
  };

  const removeDeckingTakeoff = (id: string) => {
    persistDraft({ deckingTakeoffs: deckingTakeoffs.filter((panel) => panel.id !== id) });
    invalidate();
  };

  const changeRun = (nextRun: FixedRunDraft) => {
    persistDraft({
      runs: runs.map((run) => (run.id === nextRun.id ? nextRun : run)),
    });
    invalidate();
  };

  const addRun = () => {
    const id =
      typeof crypto !== "undefined" && "randomUUID" in crypto
        ? crypto.randomUUID()
        : `run-${Date.now()}`;
    persistDraft({ runs: [...runs, makeRunDraft(id)] });
    invalidate();
  };

  const removeRun = (runId: string) => {
    persistDraft({ runs: runs.filter((run) => run.id !== runId) });
    invalidate();
  };

  const changeAddOn = (nextAddOn: ManualAddOnDraft) => {
    persistDraft({
      addOns: addOns.map((addOn) =>
        addOn.id === nextAddOn.id ? nextAddOn : addOn,
      ),
    });
    invalidate();
  };

  const addAddOn = () => {
    const id =
      typeof crypto !== "undefined" && "randomUUID" in crypto
        ? crypto.randomUUID()
        : `add-on-${Date.now()}`;
    persistDraft({ addOns: [...addOns, makeAddOnDraft(id)] });
    invalidate();
  };

  const removeAddOn = (addOnId: string) => {
    persistDraft({ addOns: addOns.filter((addOn) => addOn.id !== addOnId) });
    invalidate();
  };

  const changeContingency = (
    key: string,
    value: Partial<ContingencyDraft>,
  ) => {
    persistDraft({
      contingencies: {
        ...contingencies,
        [key]: {
          extraStockPieces: contingencies[key]?.extraStockPieces ?? "0",
          ...value,
        },
      },
    });
    invalidate();
  };

  const resetForm = () => {
    if (isServerBound) {
      setSessionDraft(EMPTY_ESTIMATOR_DRAFT);
    } else {
      clearEstimatorDraft();
    }
    setPreview(null);
    setIssues([]);
    setRequestError("");
    revisionRef.current += 1;
    setRevision((value) => value + 1);
  };

  const persistDraftToServer = async (
    nextDraft: EstimatorDraft,
  ): Promise<string | null> => {
    const response = await fetch(
      draftId
        ? `/api/quotation-drafts/${encodeURIComponent(draftId)}`
        : "/api/quotation-drafts",
      {
        method: draftId ? "PUT" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ payload: nextDraft, revisionInputsConfirmed, ...(draftUpdatedAt ? { expectedUpdatedAt: draftUpdatedAt } : {}) }),
      },
    );
    const body = await readJson(response);
    if (!response.ok) {
      const error = parseApiError(body, "Unable to save this draft.");
      setRequestError(error.message);
      setIssues(error.issues);
      return null;
    }

    const savedId =
      typeof body === "object" &&
      body !== null &&
      "id" in body &&
      typeof body.id === "string"
        ? body.id
        : draftId;
    if (!savedId) {
      setRequestError("Unable to save this draft.");
      return null;
    }
    if (typeof body === "object" && body !== null && "updatedAt" in body && typeof body.updatedAt === "string") setDraftUpdatedAt(body.updatedAt);
    setActiveRevisionNote(null); setRecoveryPending(false);
    return savedId;
  };

  const validate = () => {
    const result = buildEstimatorRequest({
      allowManualOnlyRevision: Boolean(activeRevisionOfId),
      roofTakeoffs,
      spandrelTakeoffs: draft.spandrelTakeoffs,
      deckingTakeoffs: draft.deckingTakeoffs,
      runs,
      groups,
      contingencies,
      addOns,
      materialById,
    });
    const nextIssues = [...(result.ok ? [] : result.issues)];

    if (!isValidCustomerPhone(clientPhone)) {
      nextIssues.unshift({
        code: "INVALID_CLIENT_PHONE",
        field: "clientPhone",
        message: CUSTOMER_MOBILE_ERROR,
      });
    }

    if (!clientName.trim()) {
      nextIssues.unshift({
        code: "MISSING_CLIENT_NAME",
        field: "clientName",
        message: "Enter the client name.",
      });
    }

    if (nextIssues.length > 0) {
      setIssues(nextIssues);
      setRequestError("");
      return undefined;
    }
    return result.ok ? result.payload : undefined;
  };

  const calculate = async () => {
    const payload = validate();
    if (!payload) return;

    const requestRevision = revision;
    setIsCalculating(true);
    setRequestError("");
    setIssues([]);

    try {
      const response = await fetch("/api/estimator/calculate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...payload, clientPhone, ...(activeRevisionOfId && draftId ? { revisionDraftId: draftId } : {}) }),
      });
      const body = await readJson(response);
      if (!response.ok) {
        // Row indices may now refer to different entries after an in-flight edit.
        if (revisionRef.current !== requestRevision) return;
        const error = parseApiError(body, "Unable to calculate this estimate.");
        setRequestError(error.message);
        setIssues(error.issues);
        return;
      }

      setPreview({
        revision: requestRevision,
        result: body as EstimatorCalculationResult,
        payload,
      });
    } catch {
      if (revisionRef.current !== requestRevision) return;
      setRequestError(
        "Could not reach the estimator service. Check your connection and try again.",
      );
    } finally {
      setIsCalculating(false);
    }
  };

  const saveDraft = async () => {
    if (!canSaveDraft) return;
    const payload = validate();
    if (!payload) return;

    setIsSavingDraft(true);
    setRequestError("");
    setIssues([]);
    try {
      const savedId = await persistDraftToServer(draft);
      if (savedId) {
        clearEstimatorDraft();
        setDraftId(null);
        setDraftUpdatedAt(null);
        setSessionDraft(null);
        setLastSavedDraft(null);
        setPreview(null);
        revisionRef.current += 1;
        setRevision((value) => value + 1);
        router.replace(preferences.estimatorRedirectToDrafts ? "/quotations?view=drafts" : "/estimator", { scroll: false });
        toast.success("Draft saved.", {
          action: { label: "Preview", onClick: () => router.push(quotationDraftPreviewHref(savedId)) },
        });
      }
    } catch {
      setRequestError(
        "Could not reach the draft service. Check your connection and try again.",
      );
    } finally {
      setIsSavingDraft(false);
    }
  };

  if (!activeRevisionOfId && roofMaterials.length === 0 && fixedRunMaterials.length === 0 &&
      spandrelMaterials.length === 0 && deckingMaterials.length === 0 &&
      spandrelTakeoffs.length === 0 && deckingTakeoffs.length === 0) {
    return (
      <div className="space-y-8">
        <header className="mb-8 flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <h1 className="text-3xl font-semibold tracking-tight">
              Project Estimator
            </h1>
            <p className="mt-2 text-muted-foreground">
              Estimate roof, spandrel, and decking panels and gutter / flashing orders.
            </p>
          </div>
          <Button asChild variant="outline" className="h-10 shrink-0 border-line bg-surface px-4 text-ink-emphasis shadow-sm">
            <Link href="/quotations">
              <FileText className="size-4" />
              Quotes
            </Link>
          </Button>
        </header>
        <Card>
          <CardHeader>
            <CardTitle>No eligible estimator materials</CardTitle>
            <CardDescription>
              No available roof, spandrel, or decking panels with positive coverage,
              or eligible gutter / flashing products were found.
            </CardDescription>
          </CardHeader>
        </Card>
      </div>
    );
  }

  return (
    <div className="space-y-8">
      <header className="mb-8 flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-3xl font-semibold tracking-tight">
            Project Estimator
          </h1>
          <p className="mt-2 text-muted-foreground">
            Estimate roof, spandrel, and decking panels, review gutter cutting plans, then save a quotation draft.
          </p>
        </div>
        <Button asChild variant="outline" className="h-10 shrink-0 border-line bg-surface px-4 text-ink-emphasis shadow-sm">
          <Link href="/quotations">
            <FileText className="size-4" />
            Quotes
          </Link>
        </Button>
      </header>

      {activeRevisionOfId && draftId ? <RevisionNotice originalId={activeRevisionOfId} originalReference={revisionOriginalReference} originalUpdatedAt={revisionOriginalUpdatedAt} draftId={draftId} draftUpdatedAt={draftUpdatedAt ?? undefined}
        note={activeRevisionNote} recovered={recoveryPending} confirmed={revisionInputsConfirmed} disabled={isSavingDraft || isCalculating} onConfirmedChange={setRevisionInputsConfirmed}
        onCanceled={() => router.replace("/quotations?view=active")} /> : null}
      <div className="grid grid-cols-1 items-start gap-6 xl:grid-cols-[minmax(0,1fr)_280px]">
        <fieldset disabled={isSavingDraft} className="min-w-0 space-y-6">
          <Card>
            <CardHeader>
              <CardTitle>Client</CardTitle>
              <CardDescription>
                Required to calculate and save a draft.
              </CardDescription>
            </CardHeader>
            <CardContent className="grid gap-4 sm:grid-cols-2">
              <div className="max-w-xl space-y-2">
                <Label htmlFor="client-name">
                  Client name <span aria-hidden>*</span>
                </Label>
                <Input
                  id="client-name"
                  value={clientName}
                  onChange={(event) => changeClientName(event.target.value)}
                  required
                  aria-invalid={Boolean(clientNameIssue)}
                  aria-describedby={
                    clientNameIssue ? "client-name-error" : undefined
                  }
                />
                {clientNameIssue ? (
                  <p
                    id="client-name-error"
                    className="text-sm text-destructive"
                  >
                    {clientNameIssue.message}
                  </p>
                ) : null}
              </div>
              <div className="space-y-2">
                <Label htmlFor="client-phone">
                  Client mobile number <span aria-hidden>*</span>
                </Label>
                <Input
                  id="client-phone"
                  type="tel"
                  inputMode="numeric"
                  autoComplete="tel-national"
                  maxLength={11}
                  pattern="09[0-9]{9}"
                  required
                  value={clientPhone}
                  onChange={(event) => {
                    persistDraft({ clientPhone: event.target.value });
                    invalidate();
                  }}
                  aria-invalid={Boolean(clientPhoneIssue)}
                  aria-describedby="client-phone-help"
                />
                <p id="client-phone-help" className={clientPhoneIssue ? "text-sm text-destructive" : "text-sm text-muted-foreground"}>
                  {clientPhoneIssue?.message ?? "11 digits starting with 09."}
                </p>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Roof takeoffs</CardTitle>
              <CardDescription>
                Roofing products are selected using structured catalog fields
                and positive effective coverage.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-5">
              <RoofTakeoffEditor
                materials={roofMaterials}
                roofTakeoffs={roofTakeoffs}
                onAdd={addRoofTakeoff}
                onChange={changeRoofTakeoff}
                onRemove={removeRoofTakeoff}
              />
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Spandrel takeoffs</CardTitle>
              <CardDescription>
                Combine widths for panels of the same length. Choose a moulding when needed.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <SpandrelTakeoffEditor
                materials={spandrelMaterials}
                mouldingMaterials={mouldingMaterials}
                takeoffs={spandrelTakeoffs}
                issues={issues}
                onAdd={addSpandrelTakeoff}
                onChange={changeSpandrelTakeoff}
                onRemove={removeSpandrelTakeoff}
              />
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Steel decking takeoffs</CardTitle>
              <CardDescription>
                Choose one variant and panel length per entry. Coverage comes from the selected product.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <DeckingTakeoffEditor
                materials={deckingMaterials}
                takeoffs={deckingTakeoffs}
                issues={issues}
                onAdd={addDeckingTakeoff}
                onChange={changeDeckingTakeoff}
                onRemove={removeDeckingTakeoff}
              />
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Gutter / flashing runs</CardTitle>
              <CardDescription>
                Enter installed lengths in meters. Lengths are rounded to
                whole millimeters when calculating the cutting plan.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <FixedRunEditor
                materials={fixedRunMaterials}
                runs={runs}
                onAdd={addRun}
                onChange={changeRun}
                onRemove={removeRun}
              />
            </CardContent>
          </Card>

          {groups.length > 0 ? (
            <Card>
              <CardHeader>
                <CardTitle>Extra pieces for unexpected needs</CardTitle>
                <CardDescription>
                  Add whole pieces to the order when the job may need more than
                  the calculated minimum.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                {groups.map((group) => {
                  const draft = contingencies[group.key] ?? {
                    extraStockPieces: "0",
                  };
                  return (
                    <fieldset
                      key={group.key}
                      className="grid gap-4 rounded-xl border p-4 md:grid-cols-[minmax(0,1fr)_160px]"
                    >
                      <legend className="sr-only">
                        Spare pieces for {group.material.name}
                      </legend>
                      <div>
                        <p className="font-medium">{group.material.name}</p>
                        <p className="mt-1 text-sm text-muted-foreground">
                          {group.selectedColor || "Color not selected"} ·{" "}
                          {group.runCount} run{group.runCount === 1 ? "" : "s"}
                        </p>
                      </div>
                      <div className="space-y-2">
                        <Label htmlFor={`extra-${group.key}`}>
                          Extra whole pieces
                        </Label>
                        <NumberInput
                          id={`extra-${group.key}`}
                          numberLabel="extra whole pieces"
                          inputMode="numeric"
                          min="0"
                          max={limits.extraStockPieces}
                          title={`Maximum ${limits.extraStockPieces} spare pieces per material/color group.`}
                          step="1"
                          value={draft.extraStockPieces}
                          onValueChange={(value) =>
                            changeContingency(group.key, {
                              extraStockPieces: value,
                            })
                          }
                        />
                      </div>
                    </fieldset>
                  );
                })}
              </CardContent>
            </Card>
          ) : null}

          <Card>
            <CardHeader>
              <CardTitle>Manual add-ons</CardTitle>
              <CardDescription>
                Optional hardware, insulation, structural steel, and
                spandrel products priced per piece or box. They appear in
                the commercial summary, not the calculation preview.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <ManualAddOnEditor
                materials={addOnMaterials}
                addOns={addOns}
                additionalLines={draftMouldingQuantities(draft.spandrelTakeoffs, materialById)}
                onAdd={addAddOn}
                onChange={changeAddOn}
                onRemove={removeAddOn}
              />
            </CardContent>
          </Card>

          {!isPreviewCurrent && preview ? (
            <Card className="border-warning-line bg-warning-soft/60">
              <CardHeader>
                <CardTitle className="text-warning-strong">
                  Preview needs recalculation
                </CardTitle>
                <CardDescription className="text-warning-strong/80">
                  Inputs changed after the last successful calculation. Recalculate
                  before saving a draft.
                </CardDescription>
              </CardHeader>
            </Card>
          ) : null}

          {isPreviewCurrent && preview ? (
            <CuttingPlanReview result={preview.result} />
          ) : null}
        </fieldset>

        <aside className="space-y-4 xl:sticky xl:top-24">
          <EstimateSummary
            clientName={clientName}
            preview={preview}
            isPreviewCurrent={isPreviewCurrent}
            isCalculating={isCalculating}
            isSavingDraft={isSavingDraft}
            isSaved={isSaved}
            isServerBound={isServerBound}
            canReset={canReset}
            canSaveDraft={canSaveDraft}
            issues={issues}
            requestError={requestError}
            onCalculate={calculate}
            onSaveDraft={saveDraft}
            onReset={() => setResetConfirmOpen(true)}
            onDiscardChanges={() => setDiscardChangesConfirmOpen(true)}
          />
        </aside>
      </div>
      <CatalogConfirmDialog
        open={resetConfirmOpen}
        pending={false}
        title="Reset this estimate?"
        description="This clears the current client, takeoffs, runs, add-ons, and preview. It cannot be undone."
        confirmLabel="Reset estimate"
        pendingLabel="Reset estimate"
        confirmClassName="bg-brand text-brand-foreground hover:bg-brand-hover"
        onOpenChange={setResetConfirmOpen}
        onConfirm={() => {
          resetForm();
          setResetConfirmOpen(false);
        }}
      />
      <CatalogConfirmDialog
        open={discardChangesConfirmOpen}
        pending={isBusy}
        title="Discard unsaved changes?"
        description="Discard your unsaved edits and return to Drafts? Your saved estimate will be kept."
        confirmLabel="Discard changes"
        pendingLabel="Discard changes"
        confirmClassName="bg-brand text-brand-foreground hover:bg-brand-hover"
        onOpenChange={setDiscardChangesConfirmOpen}
        onConfirm={() => {
          if (isBusy || !isServerBound || isSaved) return;
          setSessionDraft(lastSavedDraft);
          setPreview(null);
          invalidate();
          setDiscardChangesConfirmOpen(false);
          router.replace("/quotations?view=drafts");
        }}
      />
    </div>
  );
}

function EstimateSummary({
  clientName,
  preview,
  isPreviewCurrent,
  isCalculating,
  isSavingDraft,
  isSaved,
  isServerBound,
  canReset,
  canSaveDraft,
  issues,
  requestError,
  onCalculate,
  onSaveDraft,
  onReset,
  onDiscardChanges,
}: {
  readonly clientName: string;
  readonly preview: PreviewState | null;
  readonly isPreviewCurrent: boolean;
  readonly isCalculating: boolean;
  readonly isSavingDraft: boolean;
  readonly isSaved: boolean;
  readonly isServerBound: boolean;
  readonly canReset: boolean;
  readonly canSaveDraft: boolean;
  readonly issues: readonly EstimatorValidationIssue[];
  readonly requestError: string;
  readonly onCalculate: () => void;
  readonly onSaveDraft: () => void;
  readonly onReset: () => void;
  readonly onDiscardChanges: () => void;
}) {
  const isBusy = isCalculating || isSavingDraft;
  const hasCurrentPreview = Boolean(preview && isPreviewCurrent);
  const hasStalePreview = Boolean(preview && !isPreviewCurrent);
  const feedbackMessages = estimatorSummaryMessages(requestError, issues);
  const hasFeedback = feedbackMessages.length > 0;
  const description = hasCurrentPreview
    ? "Preview is current. Save this estimate as a shared draft."
    : hasStalePreview
      ? "Inputs changed after the last calculation. Recalculate before saving."
      : "Add a client name, mobile number, and at least one measurement, then calculate a preview.";
  const saveLabel = isSaved
    ? "All changes saved"
    : isServerBound
      ? "Unsaved changes"
      : null;

  return (
    <Card>
      <CardHeader>
        <CardTitle>Estimate summary</CardTitle>
        {hasFeedback ? null : (
          <CardDescription>{description}</CardDescription>
        )}
      </CardHeader>
      <CardContent className="space-y-4">
        {hasFeedback ? (
          <div
            className="space-y-1.5 text-sm text-destructive"
            role="alert"
            aria-live="polite"
          >
            <ul className="space-y-1">
              {feedbackMessages.map((message) => (
                <li key={message}>{message}</li>
              ))}
            </ul>
          </div>
        ) : null}
        {preview ? (
          <div>
            {clientName.trim() ? (
              <p className="truncate text-sm text-muted-foreground">
                Client: {clientName.trim()}
              </p>
            ) : null}
            <p className="text-xs text-muted-foreground">
              {hasStalePreview ? "Last calculated total" : "Total"}
            </p>
            <p className="text-2xl font-semibold tracking-tight">
              {formatCurrency(preview.result.totals.totalAmount)}
            </p>
          </div>
        ) : null}
        {saveLabel ? (
          <p className="text-xs text-muted-foreground">{saveLabel}</p>
        ) : null}
        {preview ? (
          <Button
            type="button"
            variant="brand"
            className="w-full disabled:bg-surface-muted disabled:text-ink-muted"
            onClick={onSaveDraft}
            disabled={!canSaveDraft}
          >
            {isSavingDraft ? (
              <LoaderCircle className="animate-spin" aria-hidden />
            ) : (
              <Save aria-hidden />
            )}
            {isSavingDraft
              ? "Saving draft…"
              : isSaved
                ? "All changes saved"
                : "Save draft"}
          </Button>
        ) : null}
        <Button
          type="button"
          variant={hasCurrentPreview ? "outline" : "default"}
          className="w-full"
          onClick={onCalculate}
          disabled={isBusy}
        >
          {isCalculating ? (
            <LoaderCircle className="animate-spin" aria-hidden />
          ) : (
            <Calculator aria-hidden />
          )}
          {isCalculating
            ? "Calculating…"
            : preview
              ? "Recalculate"
              : "Calculate"}
        </Button>
        {isServerBound && !isSaved ? (
          <Button
            type="button"
            variant="outline"
            className="w-full text-foreground"
            onClick={onDiscardChanges}
            disabled={isBusy}
          >
            <Undo2 aria-hidden />
            Discard changes
          </Button>
        ) : null}
        {canReset && !isServerBound ? (
          <Button
            type="button"
            variant="outline"
            className="w-full text-foreground"
            onClick={onReset}
            disabled={isBusy}
          >
            <RefreshCcw aria-hidden />
            Reset
          </Button>
        ) : null}
      </CardContent>
    </Card>
  );
}
