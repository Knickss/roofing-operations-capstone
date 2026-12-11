import type { AuditReadEvent } from "./read";
import { formatAuditTimestamp } from "./format";
import { formatCategoryLabel, formatFulfillmentLabel } from "@/lib/catalog/constants";

export type AuditDetailRow = { label: string; value: string; before?: string };
export type AuditDetailSection = { title: string; rows: AuditDetailRow[] };
const labels: Record<string, string> = {
  clientPhone: "Client mobile number",
  canSellDirectly: "Can sell directly at POS", customerPhone: "Customer phone", requestedLength: "Requested length", requestedLengthUnit: "Requested length unit",
  totalSheetCount: "Roof sheets", totalLinearMeters: "Total linear meters billed", batchCount: "Length batches",
  sourceRoofId: "Roof takeoff ID", sourceRoofLabel: "Roof section", sheetCount: "Sheet quantity", sheetLengthM: "Sheet length (m)",
  legalName: "Legal business name", tradeName: "Trading name", tagline: "Tagline", addressLines: "Business address",
  phone: "Contact number", taxId: "TIN", quotationTerms: "Quotation terms",
  paymentInstructions: "Payment instructions", receiptFooter: "Receipt footer",
  displayName: "Display name", role: "Role", isActive: "Active", email: "Email", requestedEmail: "Requested email",
  changed: "Changed", confirmationRequired: "Confirmation required", resetByBootstrapCommand: "Reset by bootstrap command",
  name: "Product", sku: "SKU", category: "Category", stockQuantity: "Stock quantity", pricePerMeter: "Unit price",
  unitType: "Unit", fulfillmentMode: "Fulfillment", availability: "Catalog status", effectiveCoverage: "Effective coverage (m)",
  wasteFactor: "Waste factor", reorderLevel: "Reorder level", allowedColors: "Allowed colors", profile: "Profile",
  minimumSaleQuantity: "Minimum sale quantity",
  maximumSaleQuantity: "Maximum sale quantity",
  mouldingUsableLengthMm: "Usable moulding length (mm)",
  operatingDefaults: "Operating defaults", initialPaymentPercent: "Minimum down payment (%)", balanceDueDays: "Balance deadline (days)",
  acceptedPaymentMethods: "Accepted payment methods", defaultDeliveryFee: "Default delivery fee", quotationValidityDays: "Quotation validity (days)",
  defaultLowStockLevel: "Default low-stock level", estimatorPitchDegrees: "Default roof pitch (degrees)", estimatorLengthMode: "Default measurement mode",
  estimatorRedirectToDrafts: "Open Drafts after saving an estimate", quotationsDefaultTab: "Default Quotations tab", posQuotationsDefaultTab: "Default Quotes sales & balances tab",
  widthMm: "Width (mm)", thicknessMm: "Thickness (mm)", materialType: "Material type", finish: "Finish",
  stockLengthMm: "Stock length (mm)", overlapMm: "Overlap (mm)", minimumReusableOffcutMm: "Reusable offcut minimum (mm)", ffdEligible: "Cutting optimization eligible",
  oldQuantity: "Stock before", newQuantity: "Stock after", quantityDelta: "Stock change", reasonLabel: "Reason", otherReason: "Comment",
  selected: "Selected products", inserted: "Created products", updated: "Updated products", unchanged: "Unchanged products", coverageBackfilled: "Coverage defaults applied", unavailableOnly: "Unavailable products only",
  userId: "Account ID", id: "Record ID", reference: "Reference", clientName: "Client", customerName: "Customer", status: "Status",
  totalAmount: "Total", amountPaid: "Amount paid", remainingBalance: "Remaining balance", deliveryFee: "Delivery fee",
  fulfillment: "Fulfillment", paymentDueAt: "Payment due", paymentCount: "Payment count", itemCount: "Item count",
  roofTakeoffCount: "Roof sections", runCount: "Fixed runs", addOnCount: "Add-ons", contingencyCount: "Contingencies",
  roofLength: "Roof length (m)", roofWidth: "Roof width (m)", pitchDegrees: "Pitch (degrees)", gutterRun: "Gutter run (m)", roofLengthMode: "Roof measurement",
  archivedAt: "Archived at", archivedByUserId: "Archived by account", archivedByName: "Archived by", reason: "Reason",
  purpose: "Purpose", reasonCode: "Result explanation", requestedAction: "Requested action", verificationRequired: "Email verification required",
  resend: "Resend", remainingAttempts: "Remaining attempts", failures: "Failed code attempts", windowStartedAt: "Window started", retryAt: "Try again after",
  scope: "Scope", banned: "Provider ban active", exists: "Account exists", requested: "Requested", verified: "Verified",
  sourceId: "Provider evidence ID", recordedAt: "Provider recorded at", ip: "Trusted IP address", browser: "Browser", platform: "Platform",
  method: "Payment method", sequence: "Payment sequence", amountApplied: "Amount applied", amountTendered: "Amount tendered", changeDue: "Change", paidAt: "Paid at",
  statusBefore: "Quotation status before", statusAfter: "Quotation status after",
  materialId: "Material ID", materialName: "Product", quantity: "Quantity", subtotal: "Subtotal", priceSold: "Unit price", unitPrice: "Unit price", selectedColor: "Color",
  kind: "Type", label: "Label", widthM: "Width (m)", lengthM: "Length (m)",
  dataset: "Dataset", filename: "Filename", rowCount: "Data rows", from: "From (Manila)", to: "Through (Manila)", view: "Quotation view",
  group: "Security group", actor: "Performed by filter", affectedAccount: "Affected account filter", action: "Action filter", outcome: "Result filter", q: "Search", source: "Source filter", paymentMethod: "Payment method",
};
const words: Record<string, string> = {
  OWNER: "Owner", ADMIN: "Admin", EMPLOYEE: "Employee", METER: "Meter", PIECE: "Piece", BOX: "Box",
  AVAILABLE: "Active", UNAVAILABLE: "Archived", COMPLETED: "Completed", VOIDED: "Voided", CASH: "Cash", GCASH: "GCash", BANK_TRANSFER: "Bank transfer",
  BUSINESS: "Business Activity", SECURITY: "Security", ALL: "All Activity", SIGN_IN_VERIFICATION: "Sign-in & Verification", ACCOUNTS_PERMISSIONS: "Accounts & Permissions",
  SUCCESS: "Success", FAILED: "Failed", BLOCKED: "Blocked", UNKNOWN: "Outcome unknown", NOT_RECORDED: "Not recorded",
};
const money = new Set(["pricePerMeter", "totalAmount", "amountPaid", "remainingBalance", "deliveryFee", "amountApplied", "amountTendered", "changeDue", "subtotal", "priceSold", "unitPrice"]);
function object(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}
function text(key: string, value: unknown): string {
  if (value === undefined) return "Not recorded";
  if (value === null) return ["reason", "otherReason"].includes(key) ? "Not provided" : "None";
  if (typeof value === "boolean") return value ? "Yes" : "No";
  if (typeof value === "number") return money.has(key) ? new Intl.NumberFormat("en-PH", { style: "currency", currency: "PHP" }).format(value) : String(value);
  if (key === "allowedColors" && Array.isArray(value)) return value.filter((item) => typeof item === "string").join(", ") || "None";
  if (["addressLines", "quotationTerms", "paymentInstructions", "receiptFooter"].includes(key) && Array.isArray(value)) return value.filter((item) => typeof item === "string").join("\n") || "None";
  if (typeof value !== "string") return "Not recorded";
  if (["archivedAt", "paidAt", "paymentDueAt", "recordedAt", "windowStartedAt", "retryAt"].includes(key)) return `${formatAuditTimestamp(value)} (Manila)`;
  if (key === "fulfillmentMode") return formatFulfillmentLabel(value);
  if (key === "view") return ({ active: "Active", sold: "Sold", rejected: "Rejected", archived: "Archived" } as Record<string, string>)[value] ?? value;
  if (key === "quotationsDefaultTab") return ({ drafts: "Drafts", active: "Active", sold: "Sold", rejected: "Rejected", archived: "Archived" } as Record<string, string>)[value] ?? value;
  if (key === "posQuotationsDefaultTab") return ({ approved: "Accepted quotations", outstanding: "Outstanding balances" } as Record<string, string>)[value] ?? value;
  if (key === "category" && value !== "BUSINESS" && value !== "SECURITY" && value !== "ALL") return formatCategoryLabel(value);
  return words[value] ?? (["reasonCode", "requestedAction", "scope", "purpose", "kind", "platform", "browser", "fulfillment", "source", "dataset", "roofLengthMode"].includes(key)
    ? value.toLowerCase().replaceAll("_", " ").replace(/^./, (letter) => letter.toUpperCase()) : value);
}

function rows(value: Record<string, unknown>, before?: Record<string, unknown>): AuditDetailRow[] {
  return Object.keys(labels).filter((key) => Object.hasOwn(value, key) || Boolean(before && Object.hasOwn(before, key)))
    .filter((key) => (typeof value[key] !== "object" || value[key] === null || ["allowedColors", "addressLines", "quotationTerms", "paymentInstructions", "receiptFooter"].includes(key) || value[key] === undefined) &&
      (!before || JSON.stringify(before[key]) !== JSON.stringify(value[key])))
    .map((key) => ({ label: labels[key], value: text(key, value[key]), ...(before ? { before: text(key, before[key]) } : {}) }));
}

// Explicit readable sections from the sanitized API contract. Fingerprints and
// arbitrary nested objects are never rendered as JSON or implementation dumps.
export function presentAuditDetails(event: AuditReadEvent): AuditDetailSection[] {
  const details = object(event.details);
  const sections: AuditDetailSection[] = [];
  const add = (title: string, entries: AuditDetailRow[]) => { if (entries.length) sections.push({ title, rows: entries }); };
  const before = Object.hasOwn(details, "before") ? object(details.before) : undefined;
  const after = Object.hasOwn(details, "after") ? object(details.after) : undefined;
  if (before && after) {
    if (before.logoDigest !== after.logoDigest) add("Company logo", [{ label: "Logo", value: after.logoDigest ? "Updated" : "Removed" }]);
    add("Recorded changes", rows(after, before));
    if (event.action === "BUSINESS_SETTINGS_UPDATED" && (before.operatingDefaults || after.operatingDefaults)) {
      add("Operating default changes", rows(object(after.operatingDefaults), object(before.operatingDefaults)));
    }
    for (const [key, label] of [["itemsDigest", "Saved commercial items"], ["configurationDigest", "Saved draft configuration"], ["calculationDigest", "Saved calculation"]]) {
      if (before[key] !== after[key]) add("Saved content", [{ label, value: "Changed" }]);
    }
    if (before.archive || after.archive) add("Archive changes", rows(object(after.archive), object(before.archive)));
    if (event.action === "SALE_VOIDED") add("Retained sale totals", rows(after).filter((row) => ["Total", "Amount paid", "Remaining balance", "Payment count", "Item count", "Delivery fee", "Payment due", "Fulfillment"].includes(row.label)));
    if (event.action.startsWith("QUOTATION_")) add("Saved quotation summary", rows(after).filter((row) => ["Reference", "Client", "Client mobile number", "Total", "Item count", "Roof sections", "Fixed runs", "Add-ons", "Contingencies"].includes(row.label)));
  } else if (before || after) add(before ? "Before removal" : "Saved record", rows(before ?? after ?? {}));
  add("Event details", rows(details));
  for (const [key, title] of [
    ["profile", "Account created"], ["previousOwner", "Previous Owner after transfer"], ["newOwner", "New Owner after transfer"],
    ["stockChange", "Stock adjustment"], ["sale", "Sale"], ["invoice", "Invoice"], ["initialPayment", "Initial payment"],
    ["payment", "Installment payment"], ["quotation", "Source quotation"], ["sourceDraft", "Source shared draft"],
    ["filters", "Selected filters"], ["request", "Request context"], ["provider", "Provider evidence"],
  ]) {
    if (details[key]) add(title, rows(object(details[key])));
  }
  for (const [state, prefix] of [[before, "Before"], [after, "Saved"], [object(details.sale), "Sale"], [object(details.sourceDraft), "Source draft"]] as const) {
    if (!state) continue;
    if (state.paymentTerms) add(`${prefix} payment terms`, rows(object(state.paymentTerms)));
    if (state.archive && !(before && after)) add("Archive information", rows(object(state.archive)));
    for (const key of ["itemsPreview", "preview"]) {
      if (Array.isArray(state[key])) {
        const items = state[key];
        items.forEach((item, index) => {
          const savedItem = object(item);
          const itemRows = rows(savedItem);
          if (savedItem.roofSheets) {
            const roof = object(savedItem.roofSheets);
            const billed = itemRows.find((row) => row.label === "Quantity");
            if (billed) billed.label = "Billing quantity (linear meters)";
            for (const row of itemRows) if (row.label === "Unit price") row.label = "Rate / linear meter";
            add(`${prefix} item preview ${index + 1}`, [...itemRows, ...rows(roof)]);
            if (Array.isArray(roof.batchesPreview)) {
              roof.batchesPreview.forEach((batch, batchIndex) => add(`${prefix} item ${index + 1} length batch ${batchIndex + 1}`, rows(object(batch))));
              add(`${prefix} item ${index + 1} batch coverage`, [{ label: "Scope", value: `${roof.batchesPreview.length} of ${roof.batchCount} saved length batches shown. Batch labels and IDs are bounded previews; the collection fingerprint covers every complete batch.` }]);
            }
          } else add(`${prefix} item preview ${index + 1}`, itemRows);
        });
        if (items.length) add(`${prefix} preview coverage`, [{ label: "Scope", value: `Preview of ${items.length} saved items; the recorded counts cover the complete collection.` }]);
      }
    }
  }
  if (Array.isArray(details.stockEffects)) {
    details.stockEffects.forEach((effect, index) => add(`Stock effect ${index + 1}`, rows(object(effect))));
    if (!details.stockEffects.length) add("Stock effects", [{ label: "Stock movement", value: "No tracked stock changed." }]);
  }
  if (event.isLegacy) add("Historical record", [{ label: "Recorded scope", value: "Only originally recorded fields are shown. Missing names, roles and results were not recorded." },
    ...(event.legacyOwnershipDirection ? [{ label: "Ownership entry", value: event.legacyOwnershipDirection === "IN" ? "Ownership received (legacy)" : "Ownership relinquished (legacy)" }] : [])]);
  if (!sections.length) add("Event details", [{ label: "Details", value: "No additional details were recorded." }]);
  return sections;
}
