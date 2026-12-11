"use client";
import { customerQuotationLabel } from "@/lib/quotations/customer-decision";
import type { ReactNode } from "react";
import type { QuotationDraftPreview } from "@/lib/quotations/draft-preview";
import { RoofSheetDetails, RoofSheetQuantity } from "@/components/roof-sheet-requirement";
import { PanelDetails, PanelQuantity } from "@/components/panel-requirement";
import { formatBillingUnit } from "@/lib/roof-sheet-requirements";
import { statusClasses } from "@/lib/ui-tones";
import { isQuotationExpired } from "@/lib/business-settings/rules";

import {
  AlertTriangle,
  Boxes,
  CalendarDays,
  ChevronDown,
  FileText,
  Package,
  Phone,
  Ruler,
  Scissors,
  UserRound,
} from "lucide-react";
import {
  splitQuotationItems,
  isQuotationLocked,
  type Quotation,
  type QuotationItem,
} from "@/lib/quotation-types";
import { summarizeProcessedRuns } from "@/lib/estimator/preprocess-runs";
import {
  formatStockCutLabel,
  summarizeCutListByRun,
} from "@/lib/estimator/cutting-plan-copy";
import type { CalculationSnapshot } from "@/lib/estimator/types";
import {
  formatCompactNumber,
  formatCurrency,
  formatDateShort,
  formatDateTime,
  formatEstimatorDecimal,
} from "@/lib/formatters";
import { formatQuotationNumber, formatQuotationPaymentTerms } from "@/lib/quotations/document";
import {
  buildPreviewRoofAudits,
  buildPreviewPanelAudits,
  buildQuotationItemPreview,
  buildQuotationPreviewMeasurements,
  type QuotationPreviewPanelMeasurement,
} from "@/lib/quotation-preview";
import { Badge } from "@/components/ui/badge";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

type PreviewProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  footer?: ReactNode;
  reviewNotice?: ReactNode;
} & ({ quotation: Quotation; draft?: never } | { draft: QuotationDraftPreview; quotation?: never });

export function QuotationPreviewDialog(props: PreviewProps) {
  const { open, onOpenChange, footer, reviewNotice } = props;
  const quotation = props.quotation ?? props.draft;
  const issued = props.quotation;
  const snapshot = quotation.calculationSnapshot;
  const converted = issued ? isQuotationLocked(issued) : false;
  const paymentTerms = issued ? formatQuotationPaymentTerms(issued) : null;
  const sale = issued?.sale;
  const voided = sale?.status === "VOIDED" || sale?.collectionState === "VOIDED";
  const { calculatedItems, addOnItems } = splitQuotationItems(quotation);
  const measurements = buildQuotationPreviewMeasurements(quotation);
  const showMeasurements =
    measurements.roofTakeoffs.length > 0 ||
    measurements.spandrelTakeoffs.length > 0 ||
    measurements.deckingTakeoffs.length > 0 ||
    measurements.gutterRuns.length > 0 ||
    measurements.totalInstalledRunM !== null;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className="flex max-h-[90vh] flex-col gap-0 overflow-hidden p-0 sm:max-w-3xl"
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          const dialog = event.currentTarget;
          if (!(dialog instanceof HTMLElement)) {
            return;
          }
          const title = dialog.querySelector('[data-slot="dialog-title"]');
          if (title instanceof HTMLElement) {
            title.focus();
          }
        }}
      >
        <div className="shrink-0 bg-summary px-6 py-6 text-summary-foreground">
          <DialogHeader>
            <div className="mb-2 flex items-center gap-2 text-sm text-summary-muted">
              <FileText className="size-4" />
              {issued ? "Quotation details" : "Draft preview"}
            </div>
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <DialogTitle
                className="text-2xl font-semibold text-summary-foreground outline-none"
                tabIndex={-1}
              >
                {quotation.clientName}
              </DialogTitle>
              <StatusBadge status={issued ? customerQuotationLabel(issued) : "Draft"} />
            </div>
            <DialogDescription className="text-ink-faint">
              {issued ? formatQuotationNumber(issued) : "Draft — prices recalculated from the current catalog"}
            </DialogDescription>
          </DialogHeader>
        </div>

        <div className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto px-6 py-6">
          <div className="space-y-6">
            {reviewNotice}
            <section className="grid gap-3 sm:grid-cols-2">
              <DetailCard
                icon={<UserRound className="size-4" />}
                label="Prepared for"
                value={quotation.clientName}
              />
              <DetailCard
                icon={<Phone className="size-4" />}
                label="Client mobile number"
                value={quotation.clientPhone || "Not recorded"}
              />
              {issued ? <DetailCard
                icon={<CalendarDays className="size-4" />}
                label="Date issued"
                value={formatDateShort(issued.createdAt)}
              /> : null}
              <DetailCard
                icon={<CalendarDays className="size-4" />}
                label="Last updated"
                value={formatDateShort(quotation.updatedAt)}
              />
            </section>

            {converted ? (
              <section className="space-y-1 text-sm text-ink-body" aria-label="Invoice payment status">
                {sale ? <>
                  <p>Invoice: {sale.invoiceNumber}</p>
                  <p className="font-medium">{voided ? "Invoice voided" : sale.remainingBalance <= 0 ? "Paid in full" : sale.collectionState === "OVERDUE" ? "Payment overdue" : "Partially paid"}</p>
                  {!voided && sale.remainingBalance > 0 ? <>
                    <p>Remaining balance: {formatCurrency(sale.remainingBalance)}</p>
                    {sale.paymentDueAt ? <p>Balance due: {formatDateTime(sale.paymentDueAt)}</p> : null}
                  </> : null}
                </> : <p>Invoice payment details are unavailable.</p>}
              </section>
            ) : issued ? (
              <section className="space-y-1 text-sm text-ink-body" aria-label="Quotation validity and payment terms">
                <p>{issued.validUntil ? `${isQuotationExpired(issued) ? "Expired" : "Valid until"}: ${formatDateTime(issued.validUntil)}` : "No expiration"}</p>
                {paymentTerms ? <>
                  <p>{paymentTerms}</p>
                  <p className="text-xs text-ink-muted">The payment deadline has not started.</p>
                </> : null}
              </section>
            ) : <p className="text-sm text-ink-muted">Draft prices are recalculated each time you open this preview. Create a quotation to save prices for customer review. This preview records no customer decision or payment.</p>}

            <section>
              <div className="mb-3 flex items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <Package className="size-4 text-brand-text" />
                  <h3 className="text-sm font-semibold text-ink-strong">
                    Material take-off
                  </h3>
                </div>
                <span className="text-xs text-ink-muted">
                  {quotation.items.length} line item
                  {quotation.items.length === 1 ? "" : "s"}
                </span>
              </div>

              <div className="overflow-hidden rounded-2xl border border-line">
                <div className="hidden grid-cols-[minmax(0,2fr)_0.7fr_0.8fr_0.8fr] gap-4 bg-surface-subtle px-4 py-3 text-xs font-semibold text-ink-body sm:grid">
                  <span>Material</span>
                  <span className="text-right">Quantity</span>
                  <span className="text-right">Unit price</span>
                  <span className="text-right">Subtotal</span>
                </div>

                {calculatedItems.length > 0 || addOnItems.length > 0 ? (
                  <div className="divide-y divide-line-subtle">
                    {calculatedItems.map((item) => (
                      <QuotationItemRow key={item.id} item={item} snapshot={snapshot} items={quotation.items} />
                    ))}
                    {addOnItems.length > 0 ? (
                      <>
                        <div className="bg-surface-subtle px-4 py-2 text-xs font-semibold uppercase tracking-wide text-ink-muted">
                          Manual add-ons
                        </div>
                        {addOnItems.map((item) => (
                          <QuotationItemRow key={item.id} item={item} snapshot={snapshot} items={quotation.items} />
                        ))}
                      </>
                    ) : null}
                  </div>
                ) : (
                  <p className="px-4 py-10 text-center text-sm text-ink-muted">
                    No materials are attached to this quotation.
                  </p>
                )}
              </div>
            </section>

            <section className="flex flex-col gap-2 rounded-2xl bg-total px-5 py-5 text-total-foreground sm:flex-row sm:items-center sm:justify-between">
              <div>
                <p className="text-sm font-medium text-total-label">
                  {issued ? "Grand quotation total" : "Draft total"}
                </p>
                <p className="mt-1 text-xs text-total-muted">
                  Philippine Peso, inclusive of calculated material allowances
                </p>
              </div>
              <p className="text-3xl font-semibold tracking-tight tabular-nums">
                {formatCurrency(quotation.totalAmount)}
              </p>
            </section>

            {showMeasurements ? (
              <section>
                <div className="mb-3 flex items-center gap-2">
                  <Ruler className="size-4 text-brand-text" />
                  <h3 className="text-sm font-semibold text-ink-strong">
                    Project measurements
                  </h3>
                </div>
                <div className="space-y-3">
                  {measurements.roofTakeoffs.map((roofTakeoff) => (
                    <article
                      key={roofTakeoff.id}
                      className="rounded-xl border border-line p-3"
                    >
                      <div className="mb-3 flex flex-wrap items-center gap-2">
                        <p className="text-sm font-semibold text-ink">
                          {roofTakeoff.label}
                        </p>
                        <Badge variant="outline" className="h-auto min-h-5 max-w-full whitespace-normal break-words">{roofTakeoff.materialName}</Badge>
                        {roofTakeoff.selectedColor ? (
                          <Badge variant="secondary">
                            {roofTakeoff.selectedColor}
                          </Badge>
                        ) : null}
                      </div>
                      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                        <Measurement
                          label="Length mode"
                          value={roofTakeoff.lengthModeLabel}
                        />
                        <Measurement
                          label={roofTakeoff.lengthInputLabel}
                          value={`${formatCompactNumber(roofTakeoff.lengthM)} m`}
                        />
                        <Measurement
                          label="Roof width"
                          value={`${formatCompactNumber(roofTakeoff.widthM)} m`}
                        />
                        <Measurement
                          label={roofTakeoff.pitchLabel}
                          value={roofTakeoff.pitchValue}
                        />
                      </div>
                    </article>
                  ))}

                  {measurements.spandrelTakeoffs.map((panel) => <PanelMeasurement key={`spandrel-${panel.id}`} panel={panel} />)}
                  {measurements.deckingTakeoffs.map((panel) => <PanelMeasurement key={`decking-${panel.id}`} panel={panel} />)}

                  {measurements.gutterRuns.length > 0 ? (
                    <div className="space-y-2">
                      {measurements.gutterRuns.map((run) => (
                        <article
                          key={run.id}
                          className="rounded-xl border border-line p-3"
                        >
                          <div className="mb-3 min-w-0">
                            <p className="text-sm font-semibold text-ink">
                              {run.label}
                            </p>
                            <p className="mt-0.5 text-sm text-ink-label">
                              {run.materialName}
                            </p>
                            <p className="mt-0.5 text-xs text-ink-muted">
                              {run.sku ? `SKU ${run.sku}` : "No SKU"}
                              {run.selectedColor
                                ? ` · Color ${run.selectedColor}`
                                : ""}
                            </p>
                          </div>
                          <div className="grid grid-cols-3 gap-3">
                            <Measurement
                              label="Length"
                              value={`${formatCompactNumber(run.lengthM)} m`}
                            />
                            <Measurement
                              label="Quantity"
                              value={`${run.quantity}`}
                            />
                            <Measurement
                              label="Installed total"
                              value={`${formatCompactNumber(run.installedTotalM)} m`}
                            />
                          </div>
                        </article>
                      ))}
                    </div>
                  ) : null}

                  {measurements.totalInstalledRunM !== null ? (
                    <Measurement
                      label={
                        measurements.usesLegacyGutterAggregate
                          ? "Total installed run (saved total)"
                          : "Total installed run"
                      }
                      value={`${formatCompactNumber(measurements.totalInstalledRunM)} m`}
                    />
                  ) : null}
                </div>
              </section>
            ) : null}

            {snapshot ? <SavedCalculationAudit snapshot={snapshot} /> : null}
          </div>
        </div>

        <DialogFooter
          showCloseButton
          className="mx-0 mb-0 w-full shrink-0 flex-wrap px-6 py-4"
        >{footer}</DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function QuotationItemRow({ item, snapshot, items }: { item: QuotationItem; snapshot?: CalculationSnapshot | null; items: readonly QuotationItem[] }) {
  const quantity = Number(item.quantity);
  const subtotal = Number(item.subtotal);
  const preview = buildQuotationItemPreview(item, snapshot, items);

  return (
    <div className="grid gap-3 px-4 py-4 sm:grid-cols-[minmax(0,2fr)_0.7fr_0.8fr_0.8fr] sm:items-center sm:gap-4">
      <div className="min-w-0">
        <p className="break-words font-semibold text-ink">{preview.materialName}</p>
        <p className="mt-0.5 text-xs text-ink-muted">
          SKU: {preview.sku || "Not assigned"}
        </p>
        {item.selectedColor ? (
          <p className="mt-0.5 text-xs text-ink-muted">
            Color: {item.selectedColor}
          </p>
        ) : null}
        {preview.source ? <p className="mt-0.5 text-xs text-ink-muted">{preview.sourceLabel}</p> : null}
        {preview.panelRequirement ? <PanelDetails requirement={preview.panelRequirement} /> : <RoofSheetDetails requirement={preview.roofRequirement} quantity={quantity} calculationDetails />}
        {preview.panelDetailsMissing ? <p className="mt-1 text-xs text-ink-muted">Panel details not recorded</p> : null}
        {preview.mouldingLabels.length ? <p className="mt-1 break-words text-xs text-ink-muted">For {preview.mouldingLabels.join("; ")}</p> : null}
      </div>
      <div>
        {preview.panelRequirement || (preview.panelDetailsMissing && preview.unit === "METER") ? <PanelQuantity requirement={preview.panelRequirement} quantity={quantity} /> : <RoofSheetQuantity requirement={preview.roofRequirement} quantity={quantity} unit={preview.unit} />}
      </div>
      <LineValue
        label="Unit price"
        value={`${formatCurrency(preview.unitPrice)} / ${formatBillingUnit(preview.unit)}`}
      />
      <LineValue
        label="Subtotal"
        value={formatCurrency(subtotal)}
        emphasized
      />
    </div>
  );
}

function PanelMeasurement({ panel }: { readonly panel: QuotationPreviewPanelMeasurement }) {
  return (
    <article className="min-w-0 space-y-3 rounded-xl border border-line p-3">
      <header className="flex flex-wrap items-center gap-2">
        <p className="break-words text-sm font-semibold text-ink">{panel.label}</p>
        <Badge variant="outline" className="h-auto min-h-5 max-w-full whitespace-normal break-words">{panel.materialName}</Badge>
        {panel.selectedColor ? <Badge variant="secondary">{panel.selectedColor}</Badge> : null}
      </header>
      <div className="grid gap-3 sm:grid-cols-3">
        <Measurement label={panel.kind === "SPANDREL" ? "Combined width" : "Total deck width"} value={`${formatEstimatorDecimal(panel.widthM)} m`} />
        <Measurement label="Panel length" value={`${formatEstimatorDecimal(panel.panelLengthM)} m`} />
        <Measurement label="Effective coverage" value={`${formatEstimatorDecimal(panel.effectiveCoverageM)} m`} />
      </div>
      {panel.moulding ? (
        <div className="space-y-1 bg-surface-subtle p-3 text-xs text-ink-muted">
          <p className="break-words font-medium text-ink">Moulding · {panel.moulding.materialName}{panel.moulding.selectedColor ? ` · ${panel.moulding.selectedColor}` : ""}</p>
          <p className="tabular-nums">Calculated perimeter: {formatEstimatorDecimal(panel.moulding.perimeterM)} m · {panel.moulding.pieceCount} pieces to purchase</p>
          <p>Usable length: {formatEstimatorDecimal(panel.moulding.usableLengthM)} m per piece, including the lapping allowance.</p>
        </div>
      ) : null}
    </article>
  );
}

function SavedCalculationAudit({
  snapshot,
}: {
  snapshot: CalculationSnapshot;
}) {
  const roofAudits = buildPreviewRoofAudits(snapshot);
  const panelAudits = buildPreviewPanelAudits(snapshot);
  const takeoffAudits = [...roofAudits, ...panelAudits];

  return (
    <details className="group/audit rounded-2xl border border-line bg-surface-subtle/60">
      <summary className="cursor-pointer list-none px-4 py-4 outline-none marker:content-none focus-visible:ring-3 focus-visible:ring-ring/50 sm:px-5 [&::-webkit-details-marker]:hidden">
        <span className="flex items-start justify-between gap-3">
          <span>
            <span className="flex items-center gap-2">
              <Scissors className="size-4 text-brand-text" />
              <span className="text-sm font-semibold text-ink-strong">
                Saved calculation and cutting-plan audit
              </span>
            </span>
            <span className="mt-1 block text-xs leading-5 text-ink-muted">
              Internal snapshot retained with this quotation. It is not included
              in the customer PDF.
            </span>
          </span>
          <ChevronDown
            className="mt-0.5 size-4 shrink-0 text-ink-muted transition-transform group-open/audit:rotate-180"
            aria-hidden
          />
        </span>
      </summary>

      <div className="space-y-4 border-t border-line px-4 py-4 sm:px-5">
        {takeoffAudits.length > 0 ? (
          <div className="space-y-3">
            {takeoffAudits.map((roofAudit) => (
              <article
                key={roofAudit.id}
                className="rounded-xl border border-line bg-surface p-3"
              >
                <div className="mb-3 flex flex-wrap items-center gap-2">
                  <p className="text-sm font-semibold text-ink">
                    {roofAudit.label}
                  </p>
                  <Badge variant="outline" className="h-auto min-h-5 max-w-full whitespace-normal break-words">{roofAudit.materialName}</Badge>
                  {roofAudit.selectedColor ? (
                    <Badge variant="secondary">{roofAudit.selectedColor}</Badge>
                  ) : null}
                </div>
                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                  {roofAudit.metrics.map((metric) => (
                    <AuditMetric
                      key={`${roofAudit.id}-${metric.label}`}
                      label={metric.label}
                      value={metric.value}
                    />
                  ))}
                </div>
                {roofAudit.roundingNote ? (
                  <p className="mt-3 text-xs leading-5 text-ink-muted">
                    {roofAudit.roundingNote}
                  </p>
                ) : null}
              </article>
            ))}
          </div>
        ) : null}

        <div className="space-y-4">
          {snapshot.groupPlans.length > 0 ? (
            snapshot.groupPlans.map((group) => {
              const copyCountByRunId = new Map(
                summarizeCutListByRun(group.cuts).map(
                  (run) => [run.sourceRunId, run.copyCount] as const,
                ),
              );
              return (
                <article
                  key={group.key}
                  className="overflow-hidden rounded-2xl border border-line bg-surface"
                >
                  <div className="border-b border-line-subtle bg-surface-subtle px-4 py-3">
                    <div className="flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between">
                      <div>
                        <p className="font-semibold text-ink-strong">
                          {group.material.name}
                        </p>
                        <p className="text-xs text-ink-muted">
                          {group.material.sku
                            ? `SKU ${group.material.sku}`
                            : "No SKU"}
                          {group.selectedColor
                            ? ` · Color ${group.selectedColor}`
                            : ""}
                        </p>
                      </div>
                      <p className="text-xs text-ink-muted">Group {group.key}</p>
                    </div>
                  </div>

                  <div className="space-y-5 p-4">
                    <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                      <AuditMetric
                        label="Stock length"
                        value={formatMillimeters(group.stockLengthMm)}
                      />
                      <AuditMetric
                        label="Overlap"
                        value={formatMillimeters(group.overlapMm)}
                      />
                      <AuditMetric
                        label="Required cut segments"
                        value={`${group.cuts.length}`}
                      />
                      <AuditMetric
                        label="Reuse threshold"
                        value={formatMillimeters(group.minimumReusableOffcutMm)}
                      />
                    </div>

                    <div>
                      <h4 className="text-xs font-semibold uppercase tracking-wide text-ink-muted">
                        Piece counts
                      </h4>
                      <div className="mt-2 grid grid-cols-3 gap-2">
                        <AuditMetric
                          label="Minimum required"
                          value={`${group.algorithmicPieceCount}`}
                        />
                        <AuditMetric
                          label="Extra pieces"
                          value={`+${group.extraStockPieces}`}
                          note={group.contingencyReason}
                        />
                        <AuditMetric
                          label="Total to purchase"
                          value={`${group.finalPieceCount}`}
                        />
                      </div>
                    </div>

                    <div>
                      <h4 className="text-xs font-semibold uppercase tracking-wide text-ink-muted">
                        Required runs
                      </h4>
                      <div className="mt-2 space-y-2">
                        {group.inputRuns.map((run) => {
                          const joinSummary = summarizeProcessedRuns(
                            run.id,
                            group.processedRuns,
                          );
                          return (
                            <div
                              key={run.id}
                              className="flex flex-col gap-1 rounded-xl border border-line-subtle px-3 py-2 text-sm sm:flex-row sm:items-center sm:justify-between"
                            >
                              <span className="font-medium text-ink-emphasis">
                                {run.label}
                              </span>
                              <span className="tabular-nums text-ink-body">
                                {formatMillimeters(run.lengthMm)} × {run.quantity}
                                {joinSummary ? (
                                  <>
                                    {" "}
                                    · {joinSummary.jointCount} joint
                                    {joinSummary.jointCount === 1 ? "" : "s"} ·{" "}
                                    {formatMillimeters(
                                      joinSummary.overlapAddedMm,
                                    )}{" "}
                                    overlap ·{" "}
                                    {formatMillimeters(
                                      joinSummary.physicalLengthMm,
                                    )}{" "}
                                    physical
                                  </>
                                ) : null}
                              </span>
                            </div>
                          );
                        })}
                      </div>
                    </div>

                    <div>
                      <div className="flex items-center gap-2">
                        <Boxes className="size-4 text-ink-muted" />
                        <h4 className="text-xs font-semibold uppercase tracking-wide text-ink-muted">
                          Stock-piece cutting details
                        </h4>
                      </div>
                      <div className="mt-2 space-y-3">
                        {group.stockPieces.map((piece) => (
                          <div
                            key={piece.index}
                            className="rounded-xl border border-line p-3"
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <p className="text-sm font-semibold text-ink">
                                Stock piece #{piece.index}
                              </p>
                              <span
                                className={`rounded-full px-2 py-1 text-[11px] font-semibold ${
                                  piece.remainingClassification === "REUSABLE"
                                    ? "bg-success-soft text-success"
                                    : "bg-surface-muted text-ink-body"
                                }`}
                              >
                                {formatMillimeters(piece.remainingLengthMm)} remaining
                                ·{" "}
                                {formatClassification(
                                  piece.remainingClassification,
                                )}
                              </span>
                            </div>
                            <p className="mt-1 text-xs text-ink-muted">
                              Used {formatMillimeters(piece.usedLengthMm)} of{" "}
                              {formatMillimeters(group.stockLengthMm)}
                            </p>
                            <ol className="mt-3 space-y-1.5">
                              {piece.cuts.map((cut) => (
                                <li
                                  key={cut.id}
                                  className="flex gap-2 text-xs leading-5 text-ink-body"
                                >
                                  <span className="w-5 shrink-0 text-right font-semibold text-ink-faint">
                                    {cut.segmentIndex}.
                                  </span>
                                  <span>
                                    {formatStockCutLabel({
                                      sourceRunLabel: cut.sourceRunLabel,
                                      copyIndex: cut.copyIndex,
                                      copyCount:
                                        copyCountByRunId.get(cut.sourceRunId) ??
                                        1,
                                      lengthMm: cut.lengthMm,
                                    })}
                                  </span>
                                </li>
                              ))}
                            </ol>
                          </div>
                        ))}
                      </div>
                      {group.extraStockPieces > 0 ? (
                        <p className="mt-2 text-xs leading-5 text-ink-muted">
                          {group.extraStockPieces} extra stock piece
                          {group.extraStockPieces === 1 ? "" : "s"} added outside
                          the minimum pieces required.
                        </p>
                      ) : null}
                    </div>
                  </div>
                </article>
              );
            })
          ) : (
            <p className="rounded-xl border border-dashed border-line bg-surface px-4 py-5 text-center text-sm text-ink-muted">
              This snapshot has no gutter / flashing cutting groups.
            </p>
          )}
        </div>

        {snapshot.manualAddOns && snapshot.manualAddOns.length > 0 ? (
          <div>
            <h4 className="text-xs font-semibold uppercase tracking-wide text-ink-muted">
              Saved manual add-ons
            </h4>
            <div className="mt-2 space-y-2">
              {snapshot.manualAddOns.map((addOn) => {
                const material = snapshot.materials.find(
                  (item) => item.id === addOn.materialId,
                );
                return (
                  <div
                    key={addOn.id}
                    className="flex flex-col gap-1 rounded-xl border border-line-subtle bg-surface px-3 py-2 text-sm sm:flex-row sm:items-center sm:justify-between"
                  >
                    <span className="font-medium text-ink-emphasis">
                      {material?.name ?? addOn.materialId}
                      {addOn.selectedColor ? ` · ${addOn.selectedColor}` : ""}
                    </span>
                    <span className="tabular-nums text-ink-body">
                      {addOn.quantity}{" "}
                      {material?.unitType?.toLowerCase() ?? "units"}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>
        ) : null}

        <div>
          <div className="flex items-center gap-2">
            <AlertTriangle className="size-4 text-warning" />
            <h4 className="text-xs font-semibold uppercase tracking-wide text-ink-muted">
              Warnings
            </h4>
          </div>
          {snapshot.warnings.length > 0 ? (
            <ul className="mt-2 space-y-2">
              {snapshot.warnings.map((warning, index) => (
                <li
                  key={`${warning.code}-${index}`}
                  className="rounded-xl border border-warning-line bg-warning-soft px-3 py-2 text-xs leading-5 text-warning-strong"
                >
                  <span className="font-semibold">
                    {warning.code.replaceAll("_", " ")}:
                  </span>{" "}
                  {warning.message}
                </li>
              ))}
            </ul>
          ) : (
            <p className="mt-2 text-xs text-ink-muted">
              No estimator warnings were saved.
            </p>
          )}
        </div>
      </div>
    </details>
  );
}

function AuditMetric({
  label,
  value,
  note,
}: {
  label: string;
  value: string;
  note?: string;
}) {
  return (
    <div className="rounded-xl border border-line bg-surface px-3 py-2.5">
      <p className="text-[11px] text-ink-muted">{label}</p>
      <p className="mt-0.5 break-words text-sm font-semibold tabular-nums text-ink">
        {value}
      </p>
      {note ? (
        <p className="mt-1 line-clamp-2 text-[11px] leading-4 text-ink-muted">
          {note}
        </p>
      ) : null}
    </div>
  );
}

function StatusBadge({ status }: { status: string }) {
  return <Badge className={`${statusClasses(status)} font-semibold`}>{status}</Badge>;
}

function DetailCard({
  icon,
  label,
  value,
}: {
  icon: React.ReactNode;
  label: string;
  value: string;
}) {
  return (
    <div className="rounded-2xl border border-line bg-surface-subtle/60 p-4">
      <div className="flex items-center gap-2 text-ink-muted">
        {icon}
        <span className="text-xs font-medium">{label}</span>
      </div>
      <p className="mt-2 truncate text-sm font-semibold text-ink">{value}</p>
    </div>
  );
}

function Measurement({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-xl border border-line px-3 py-3">
      <p className="text-xs text-ink-muted">{label}</p>
      <p className="mt-1 font-semibold tabular-nums text-ink">{value}</p>
    </div>
  );
}

function LineValue({
  label,
  value,
  emphasized = false,
}: {
  label: string;
  value: string;
  emphasized?: boolean;
}) {
  return (
    <div className="flex items-center justify-between gap-3 sm:block sm:text-right">
      <span className="text-xs text-ink-muted sm:hidden">{label}</span>
      <span
        className={`text-sm tabular-nums ${
          emphasized ? "font-semibold text-ink-strong" : "text-ink-label"
        }`}
      >
        {value}
      </span>
    </div>
  );
}

function formatMillimeters(value: number) {
  return `${formatCompactNumber(value)} mm`;
}

function formatClassification(value: "REUSABLE" | "SCRAP") {
  return value === "REUSABLE" ? "Reusable offcut" : "Scrap";
}
