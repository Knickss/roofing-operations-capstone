import { AlertTriangle, CheckCircle2, ChevronDown, Scissors } from "lucide-react";
import { RoofSheetDetails, RoofSheetQuantity } from "@/components/roof-sheet-requirement";
import { PanelDetails, PanelQuantity } from "@/components/panel-requirement";
import { buildQuotationItemPreview, commercialSourceLabel } from "@/lib/quotation-preview";
import { Badge } from "@/components/ui/badge";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Table,
  TableBody,
  TableCell,
  TableFooter,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  describeRunAssembly,
  formatCutListPattern,
  formatGutterCount,
  formatMetersFromMm,
  formatStockCutLabel,
  summarizeCutListByRun,
} from "@/lib/estimator/cutting-plan-copy";
import { summarizeProcessedRuns } from "@/lib/estimator/preprocess-runs";
import type {
  CommercialLine,
  CalculationSnapshot,
  EstimatorCalculationResult,
  EstimatorMaterial,
  GroupPlan,
  PanelTakeoffResult,
  SpandrelMouldingResult,
  StockPiece,
} from "@/lib/estimator/types";

const php = new Intl.NumberFormat("en-PH", {
  style: "currency",
  currency: "PHP",
});

const decimal = new Intl.NumberFormat("en-PH", {
  maximumFractionDigits: 3,
});

function GroupReview({ group }: { readonly group: GroupPlan }) {
  const cutList = summarizeCutListByRun(group.cuts);
  const copyCountByRunId = new Map(
    cutList.map((run) => [run.sourceRunId, run.copyCount] as const),
  );

  return (
    <article className="space-y-5 border-b pb-5 last:border-b-0 last:pb-0">
      <header>
        <h4 className="truncate font-semibold">{group.material.name}</h4>
        <div className="mt-1 flex flex-wrap gap-2 text-xs text-muted-foreground">
          {group.selectedColor ? <span>{group.selectedColor}</span> : null}
          <span>
            {group.finalPieceCount}{" "}
            {group.finalPieceCount === 1 ? "piece" : "pieces"} to purchase
          </span>
          <span>{decimal.format(group.utilization * 100)}% utilization</span>
        </div>
      </header>
      <RequiredRunsSection group={group} />
      <PurchaseSummary group={group} />
      <details className="group/plan overflow-visible rounded-xl border">
        <summary className="cursor-pointer list-none rounded-xl px-4 py-3 font-medium outline-none marker:content-none focus-visible:ring-3 focus-visible:ring-ring/50 [&::-webkit-details-marker]:hidden">
          <span className="flex items-center justify-between gap-3">
            <span>
              Detailed cutting plan
              <span className="ml-2 text-xs font-normal text-muted-foreground">
                Required cut segments and stock-piece details
              </span>
            </span>
            <ChevronDown
              className="size-4 shrink-0 text-muted-foreground transition-transform group-open/plan:rotate-180"
              aria-hidden
            />
          </span>
        </summary>
        <div className="space-y-5 overflow-visible border-t px-4 py-4">
          <CutListSection groupKey={group.key} cutList={cutList} />
          <StockPieceDetails
            groupKey={group.key}
            pieces={group.stockPieces}
            copyCountByRunId={copyCountByRunId}
          />
        </div>
      </details>
    </article>
  );
}

function RequiredRunsSection({ group }: { readonly group: GroupPlan }) {
  return (
    <section aria-labelledby={`${group.key}-runs`}>
      <h4 id={`${group.key}-runs`} className="mb-2 font-medium">
        Required runs
      </h4>
      <ul className="space-y-3">
        {group.inputRuns.map((run) => {
          const joinSummary = summarizeProcessedRuns(
            run.id,
            group.processedRuns,
          );
          return (
            <li key={run.id} className="rounded-xl border p-4">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <div className="font-medium">{run.label}</div>
                <div className="tabular-nums text-sm">
                  {run.quantity} × {formatMetersFromMm(run.lengthMm)}
                </div>
              </div>
              {joinSummary ? (
                <div className="mt-1 text-sm text-muted-foreground">
                  {describeRunAssembly({
                    lengthMm: run.lengthMm,
                    quantity: run.quantity,
                    segmentCount: joinSummary.segmentCount,
                    stockLengthMm: group.stockLengthMm,
                    overlapMm: group.overlapMm,
                  })}
                </div>
              ) : null}
              {run.selectedColor ? (
                <div className="mt-1 text-xs text-muted-foreground">
                  {run.selectedColor}
                </div>
              ) : null}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function PurchaseSummary({ group }: { readonly group: GroupPlan }) {
  return (
    <section aria-labelledby={`${group.key}-purchase`}>
      <h4 id={`${group.key}-purchase`} className="mb-2 font-medium">
        Purchase summary
      </h4>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <Metric
          label="Stock length"
          value={`${formatMetersFromMm(group.stockLengthMm)} per piece`}
        />
        <Metric
          label="Calculated pieces required"
          value={`${group.algorithmicPieceCount} pcs`}
        />
        <Metric
          label="Extra pieces added"
          value={`${group.extraStockPieces} pcs`}
        />
        <Metric
          label="Total pieces to purchase"
          value={`${group.finalPieceCount} pcs`}
        />
        <Metric
          label="Reusable offcuts"
          value={formatMetersFromMm(group.reusableOffcutMm)}
        />
        <Metric label="Scrap" value={formatMetersFromMm(group.scrapMm)} />
      </div>
      {group.extraStockPieces > 0 && group.contingencyReason ? (
        <div className="mt-3 rounded-lg border border-warning-line bg-warning-soft p-3 text-sm text-warning-strong">
          <span className="font-medium">Saved note:</span>{" "}
          {group.contingencyReason}
        </div>
      ) : null}
    </section>
  );
}

function CutListSection({
  groupKey,
  cutList,
}: {
  readonly groupKey: string;
  readonly cutList: ReturnType<typeof summarizeCutListByRun>;
}) {
  const totalCuts = cutList.reduce(
    (total, run) => total + run.copyCount * run.segmentLengthsMm.length,
    0,
  );

  return (
    <section aria-labelledby={`${groupKey}-cuts`}>
      <div className="mb-2 flex items-center justify-between gap-3">
        <h4 id={`${groupKey}-cuts`} className="font-medium">
          Required cut segments
        </h4>
        <Badge variant="secondary">
          {totalCuts} {totalCuts === 1 ? "cut" : "cuts"}
        </Badge>
      </div>
      <ul className="space-y-2">
        {cutList.map((run) => (
          <li
            key={run.sourceRunId}
            className="flex flex-wrap items-baseline justify-between gap-2 rounded-lg border px-3 py-2"
          >
            <span className="font-medium">{run.label}</span>
            <span className="text-sm tabular-nums text-muted-foreground">
              {formatGutterCount(run.copyCount)} ·{" "}
              {formatCutListPattern(run.segmentLengthsMm)}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

function StockPieceDetails({
  groupKey,
  pieces,
  copyCountByRunId,
}: {
  readonly groupKey: string;
  readonly pieces: readonly StockPiece[];
  readonly copyCountByRunId: ReadonlyMap<string, number>;
}) {
  return (
    <section aria-labelledby={`${groupKey}-pieces`}>
      <div className="mb-2 flex items-center justify-between gap-3">
        <h4 id={`${groupKey}-pieces`} className="font-medium">
          Stock-piece cutting details
        </h4>
        <Badge variant="secondary">{pieces.length} opened</Badge>
      </div>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Piece</TableHead>
            <TableHead>Cuts</TableHead>
            <TableHead>Used</TableHead>
            <TableHead>Remaining</TableHead>
            <TableHead>Offcut</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {pieces.map((piece) => (
            <TableRow key={piece.index}>
              <TableCell className="font-medium">#{piece.index}</TableCell>
              <TableCell>
                <ul className="space-y-1">
                  {piece.cuts.map((item) => (
                    <li key={item.id} className="tabular-nums">
                      {formatStockCutLabel({
                        sourceRunLabel: item.sourceRunLabel,
                        copyIndex: item.copyIndex,
                        copyCount: copyCountByRunId.get(item.sourceRunId) ?? 1,
                        lengthMm: item.lengthMm,
                      })}
                    </li>
                  ))}
                </ul>
              </TableCell>
              <TableCell className="tabular-nums">
                {formatMetersFromMm(piece.usedLengthMm)}
              </TableCell>
              <TableCell className="tabular-nums">
                {formatMetersFromMm(piece.remainingLengthMm)}
              </TableCell>
              <TableCell className="capitalize">
                {piece.remainingClassification === "REUSABLE"
                  ? "Reusable"
                  : "Scrap"}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </section>
  );
}

function Metric({ label, value }: { readonly label: string; readonly value: string }) {
  return (
    <div className="rounded-lg border bg-muted/30 p-3">
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className="mt-1 font-semibold tabular-nums">{value}</div>
    </div>
  );
}

function PanelResultSection({ panels, mouldings, materials, kind }: {
  readonly panels: readonly PanelTakeoffResult[];
  readonly mouldings: readonly SpandrelMouldingResult[];
  readonly materials: readonly EstimatorMaterial[];
  readonly kind: "SPANDREL" | "DECKING";
}) {
  if (!panels.length) return null;
  const title = kind === "SPANDREL" ? "Spandrel" : "Steel decking";
  return (
    <section aria-labelledby={`${kind}-preview-title`}>
      <h3 id={`${kind}-preview-title`} className="mb-3 font-semibold">{title}</h3>
      <div className="space-y-4">
        {panels.map((panel) => {
          const material = materials.find((entry) => entry.id === panel.materialId);
          const moulding = mouldings.find((entry) => entry.sourceTakeoffId === panel.id);
          const mouldingMaterial = moulding ? materials.find((entry) => entry.id === moulding.materialId) : undefined;
          return (
            <article key={panel.id} className="min-w-0 rounded-xl border p-4">
              <header className="mb-4 flex flex-wrap items-center gap-2">
                <p className="break-words font-medium">{panel.label}</p>
                <Badge variant="outline" className="h-auto min-h-5 max-w-full whitespace-normal break-words">{material?.name ?? "Unknown material"}</Badge>
                {panel.selectedColor ? <Badge variant="secondary">{panel.selectedColor}</Badge> : null}
              </header>
              <div className="mb-4 grid gap-3 sm:grid-cols-2">
                <div className="rounded-lg border bg-muted/30 p-4">
                  <p className="text-sm font-medium text-muted-foreground">Required {kind === "SPANDREL" ? "spandrel" : "decking"} panels</p>
                  <p className="mt-1 text-xl font-semibold tabular-nums">{panel.panelCount} panels × {decimal.format(panel.panelLengthM)} m each</p>
                  <p className="mt-1 text-xs text-muted-foreground">Estimated full-length requirement</p>
                </div>
                <div className="rounded-lg border bg-muted/30 p-4">
                  <p className="text-sm font-medium text-muted-foreground">Linear meters</p>
                  <p className="mt-1 text-xl font-semibold tabular-nums">{decimal.format(panel.totalLinearMeters)} m</p>
                  <p className="mt-1 text-xs text-muted-foreground">Billing quantity</p>
                </div>
              </div>
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                <Metric label={kind === "SPANDREL" ? "Combined width" : "Total deck width"} value={`${decimal.format(panel.widthM)} m`} />
                <Metric label="Panel length" value={`${decimal.format(panel.panelLengthM)} m`} />
                <Metric label="Effective coverage" value={`${decimal.format(panel.effectiveCoverageM)} m`} />
              </div>
              {moulding ? (
                <section className="mt-4 space-y-2 rounded-lg border bg-muted/30 p-4" aria-label={`Moulding for ${panel.label}`}>
                  <p className="break-words text-sm font-medium">Moulding · {mouldingMaterial?.name ?? "Unknown material"}{moulding.selectedColor ? ` · ${moulding.selectedColor}` : ""}</p>
                  <p className="font-semibold tabular-nums">{moulding.pieceCount} pieces to purchase</p>
                  <p className="text-xs text-muted-foreground">Calculated perimeter: {decimal.format(moulding.perimeterM)} m · Usable length: {decimal.format(moulding.usableLengthM)} m per piece</p>
                  <p className="text-xs text-muted-foreground">The {decimal.format(moulding.usableLengthM)} m usable length includes the lapping allowance.</p>
                </section>
              ) : null}
            </article>
          );
        })}
      </div>
    </section>
  );
}

function CommercialLineRows({
  lines,
  snapshot,
}: {
  readonly lines: readonly CommercialLine[];
  readonly snapshot: CalculationSnapshot;
}) {
  return (
    <>
      {lines.map((line) => {
        const preview = buildQuotationItemPreview({ ...line, id: line.key, unitTypeSnapshot: line.unitType,
          unitPriceSnapshot: line.unitPrice, material: { id: line.materialId, name: line.materialName,
            sku: line.sku, pricePerMeter: line.unitPrice, unitType: line.unitType } }, snapshot);
        return (
        <TableRow key={`${line.key}-${line.source}`}>
          <TableCell className="max-w-72 whitespace-normal break-words align-top">
            <div className="font-medium">{line.materialName}</div>
            <div className="text-xs text-muted-foreground">
              {[line.sku, line.selectedColor].filter(Boolean).join(" · ") ||
                "Catalog item"}
            </div>
            {preview.panelRequirement ? <PanelDetails requirement={preview.panelRequirement} /> : <RoofSheetDetails requirement={preview.roofRequirement} quantity={line.quantity} calculationDetails />}
            {preview.panelDetailsMissing ? <p className="mt-1 text-xs text-muted-foreground">Panel details not recorded</p> : null}
            {preview.mouldingLabels.length ? <p className="mt-1 text-xs text-muted-foreground">For {preview.mouldingLabels.join("; ")}</p> : null}
          </TableCell>
          <TableCell className="align-top">{commercialSourceLabel(line.source)}</TableCell>
          <TableCell className="align-top">
            {preview.panelRequirement || (preview.panelDetailsMissing && line.unitType === "METER") ? <PanelQuantity requirement={preview.panelRequirement} quantity={line.quantity} /> : <RoofSheetQuantity requirement={preview.roofRequirement} quantity={line.quantity} unit={line.unitType} />}
            {line.source === "FFD" ? (
              <div className="text-xs text-muted-foreground">
                {line.algorithmicQuantity ?? 0} minimum +{" "}
                {line.contingencyQuantity ?? 0} spare
              </div>
            ) : null}
          </TableCell>
          <TableCell className="align-top">{php.format(line.unitPrice)} / {line.unitType === "METER" ? "linear meter" : line.unitType.toLowerCase()}</TableCell>
          <TableCell className="text-right align-top font-medium">
            {php.format(line.subtotal)}
          </TableCell>
        </TableRow>
      ); })}
    </>
  );
}

export function CuttingPlanReview({
  result,
}: {
  readonly result: EstimatorCalculationResult;
}) {
  return (
    <div className="space-y-6">
      <Card className="overflow-visible">
        <CardHeader>
          <div className="flex items-start gap-3">
            <CheckCircle2 className="mt-0.5 size-5 text-success" aria-hidden />
            <div>
              <CardTitle>Current calculation preview</CardTitle>
              <CardDescription>
                Panel quantities, billing meters, moulding pieces, and gutter cutting plans.
              </CardDescription>
            </div>
          </div>
        </CardHeader>
        <CardContent className="space-y-5">
          {result.roofTakeoffs.length > 0 ? (
            <section aria-labelledby="roof-preview-title">
              <div className="mb-3 flex flex-wrap items-center gap-2">
                <h3 id="roof-preview-title" className="font-semibold">
                  Roof takeoffs
                </h3>
              </div>
              <div className="space-y-4">
                {result.roofTakeoffs.map((roofTakeoff) => {
                  const material = result.snapshot.materials.find(
                    (item) => item.id === roofTakeoff.materialId,
                  );
                  return (
                    <article key={roofTakeoff.id} className="rounded-xl border p-4">
                      <div className="mb-4 flex flex-wrap items-center gap-2">
                        <p className="font-medium">{roofTakeoff.label}</p>
                        <Badge variant="outline">{material?.name}</Badge>
                        {roofTakeoff.selectedColor ? (
                          <Badge variant="secondary">{roofTakeoff.selectedColor}</Badge>
                        ) : null}
                      </div>
                      <div className="mb-4 grid gap-3 sm:grid-cols-2">
                        <div className="rounded-lg border bg-muted/30 p-4">
                          <p className="text-sm font-medium text-muted-foreground">Required roof sheets</p>
                          <p className="mt-1 text-xl font-semibold tabular-nums">
                            {roofTakeoff.rows} sheets × {decimal.format(roofTakeoff.sheetLengthM)} m each
                          </p>
                          <p className="mt-1 text-xs text-muted-foreground">Estimated full-length requirement</p>
                        </div>
                        <div className="rounded-lg border bg-muted/30 p-4">
                          <p className="text-sm font-medium text-muted-foreground">Linear meters</p>
                          <p className="mt-1 text-xl font-semibold tabular-nums">
                            {decimal.format(roofTakeoff.totalLinearMeters)} m
                          </p>
                          <p className="mt-1 text-xs text-muted-foreground">Billing quantity</p>
                        </div>
                      </div>
                      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">
                        <Metric label="Roof width" value={`${decimal.format(roofTakeoff.widthM)} m`} />
                        <Metric
                          label={roofTakeoff.lengthMode === "HORIZONTAL_RUN" ? "Horizontal run" : "Measured slope length"}
                          value={`${decimal.format(roofTakeoff.inputLengthM)} m`}
                        />
                        <Metric label="Effective coverage" value={`${decimal.format(roofTakeoff.effectiveCoverageM)} m`} />
                        <Metric
                          label="Roof pitch"
                          value={roofTakeoff.lengthMode === "HORIZONTAL_RUN" ? `${decimal.format(roofTakeoff.pitchDegrees)}°` : "Not reapplied"}
                        />
                        <Metric
                          label="Length mode"
                          value={roofTakeoff.lengthMode === "HORIZONTAL_RUN" ? "Horizontal run" : "Slope length"}
                        />
                      </div>
                    </article>
                  );
                })}
              </div>
            </section>
          ) : null}

          <PanelResultSection panels={result.spandrelResults} mouldings={result.mouldingResults} materials={result.snapshot.materials} kind="SPANDREL" />
          <PanelResultSection panels={result.deckingResults} mouldings={[]} materials={result.snapshot.materials} kind="DECKING" />

          {result.groupPlans.length > 0 ? (
            <section aria-labelledby="cutting-plans-title">
              <div className="mb-2 flex items-center gap-2">
                <Scissors className="size-4" aria-hidden />
                <h3 id="cutting-plans-title" className="font-semibold">
                  Gutter / flashing
                </h3>
              </div>
              <div className="space-y-6">
                {result.groupPlans.map((group) => (
                  <GroupReview key={group.key} group={group} />
                ))}
              </div>
            </section>
          ) : null}
        </CardContent>
      </Card>

      {result.warnings.length > 0 ? (
        <Card className="border-warning-line bg-warning-soft/60">
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-warning-strong">
              <AlertTriangle className="size-4" aria-hidden />
              Review warnings
            </CardTitle>
          </CardHeader>
          <CardContent>
            <ul className="space-y-2 text-sm text-warning-strong">
              {result.warnings.map((warning, index) => (
                <li key={`${warning.code}-${index}`} className="flex gap-2">
                  <span aria-hidden>•</span>
                  <span>{warning.message}</span>
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      ) : null}

      <Card>
        <CardHeader>
          <CardTitle>Commercial summary</CardTitle>
          <CardDescription>
            Current server-authoritative unit prices and quantities.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Material</TableHead>
                <TableHead>Source</TableHead>
                <TableHead>Quantity</TableHead>
                <TableHead>Unit price</TableHead>
                <TableHead className="text-right">Subtotal</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              <CommercialLineRows
                snapshot={result.snapshot}
                lines={result.commercialLines.filter(
                  (line) => line.source !== "MANUAL_ADD_ON",
                )}
              />
              {result.commercialLines.some(
                (line) => line.source === "MANUAL_ADD_ON",
              ) ? (
                <>
                  <TableRow>
                    <TableCell
                      colSpan={5}
                      className="bg-muted/40 text-xs font-semibold uppercase tracking-wide text-muted-foreground"
                    >
                      Manual add-ons
                    </TableCell>
                  </TableRow>
                  <CommercialLineRows
                    snapshot={result.snapshot}
                    lines={result.commercialLines.filter(
                      (line) => line.source === "MANUAL_ADD_ON",
                    )}
                  />
                </>
              ) : null}
            </TableBody>
            <TableFooter>
              <TableRow>
                <TableCell colSpan={3}>Grand total</TableCell>
                <TableCell colSpan={2} className="text-right text-base">
                  {php.format(result.totals.totalAmount)}
                </TableCell>
              </TableRow>
            </TableFooter>
          </Table>
          <div className="mt-4 flex flex-wrap justify-end gap-4 text-sm text-muted-foreground">
            <span>Roof: {php.format(result.totals.roofSubtotal)}</span>
            {result.spandrelResults.length ? <span>Spandrel panels: {php.format(result.totals.spandrelSubtotal)}</span> : null}
            {result.mouldingResults.length ? <span>Spandrel mouldings: {php.format(result.totals.mouldingSubtotal)}</span> : null}
            {result.deckingResults.length ? <span>Steel decking: {php.format(result.totals.deckingSubtotal)}</span> : null}
            <span>
              Gutter / flashing: {php.format(result.totals.fixedRunSubtotal)}
            </span>
            {result.totals.manualAddOnSubtotal ? (
              <span>
                Manual add-ons: {php.format(result.totals.manualAddOnSubtotal)}
              </span>
            ) : null}
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
