"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { useScreenRefresh } from "@/components/screen-refresh";
import { useRouter } from "next/navigation";
import { Loader2, Save } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NumberInput } from "@/components/length-input";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { getApiErrorMessage } from "@/lib/fetch-json";
import { formatDateTime } from "@/lib/formatters";
import { BUSINESS_SETTINGS_LIMITS as limits, type BusinessSettingsDto } from "@/lib/business-settings/types";
import { SUPPORTED_PAYMENT_METHODS, type BusinessRules } from "@/lib/business-settings/rules";
import { formatSalePaymentMethod } from "@/lib/sales/types";
import { Field } from "./settings-field";
import { GeneralSettingsForm } from "./general-settings-form";

const textareaClass = "min-h-24 w-full rounded-lg border border-input bg-transparent px-2.5 py-2 text-sm text-ink-strong outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50 aria-invalid:border-destructive";


function BusinessSettingsForm({ initialSettings, initialError = null }: { initialSettings: BusinessSettingsDto | null; initialError?: string | null }) {
  const router = useRouter();
  const [saved, setSaved] = useState<BusinessSettingsDto | null>(initialSettings);
  const [form, setForm] = useState<BusinessSettingsDto | null>(initialSettings);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(initialError);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [fieldError, setFieldError] = useState<{ field: string; message: string } | null>(null);
  const [conflict, setConflict] = useState(false);
  const [tab, setTab] = useState("business");
  const [address, setAddress] = useState(initialSettings?.addressLines.join("\n") ?? "");
  const [terms, setTerms] = useState(initialSettings?.quotationTerms.join("\n") ?? "");

  const editRevision = useRef(0);
  const loadRevision = useRef(0);
  const load = useCallback(async (signal?: AbortSignal, preserveDraft = false, background = false) => {
    const requestedEditRevision = editRevision.current;
    const requestedLoadRevision = ++loadRevision.current;
    try {
      const response = await fetch("/api/admin/business-settings", { cache: "no-store", signal });
      const data = await response.json();
      if (!response.ok || !data.settings) throw new Error(getApiErrorMessage(data, "Unable to load business settings."));
      if (signal?.aborted || requestedLoadRevision !== loadRevision.current) return;
      const settings = data.settings as BusinessSettingsDto;
      setLoadError(null);
      setSaved(settings);
      if (!preserveDraft && requestedEditRevision === editRevision.current) {
        setForm(settings);
        setAddress(settings.addressLines.join("\n")); setTerms(settings.quotationTerms.join("\n"));
        setSaveError(null); setFieldError(null); setConflict(false);
      }
      if (!background) router.refresh();
    } catch (error) {
      if (signal?.aborted || requestedLoadRevision !== loadRevision.current) return;
      if (background) throw error;
      if (!signal?.aborted) setLoadError(error instanceof Error ? error.message : "Unable to load business settings.");
    } finally { if (!signal?.aborted && requestedLoadRevision === loadRevision.current) setLoading(false); }
  }, [router]);

  function reload() {
    setLoading(true);
    setLoadError(null);
    void load();
  }

  const dirty = Boolean(form && saved && (JSON.stringify(form) !== JSON.stringify(saved) ||
    address !== saved.addressLines.join("\n") || terms !== saved.quotationTerms.join("\n")));

  useScreenRefresh(async () => {
    if (saving) throw new Error("Settings are still saving.");
    await load(undefined, dirty, true);
  });

  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  function change<K extends keyof BusinessSettingsDto>(key: K, value: BusinessSettingsDto[K]) {
    editRevision.current += 1;
    setForm((current) => current ? { ...current, [key]: value } : current);
    setFieldError(null); setSaveError(null);
  }

  function changeRule<K extends keyof BusinessRules>(key: K, value: BusinessRules[K]) {
    if (form) change("operatingDefaults", { ...form.operatingDefaults, [key]: value });
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    if (!form || saving || conflict) return;
    loadRevision.current += 1;
    setSaving(true); setSaveError(null); setFieldError(null);
    try {
      const response = await fetch("/api/admin/business-settings", {
        method: "PUT", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          addressLines: address.split("\n").map((line) => line.trim()).filter(Boolean),
          phone: form.phone, email: form.email, operatingDefaults: form.operatingDefaults,
          quotationTerms: terms.split("\n").map((line) => line.trim()).filter(Boolean),
          paymentInstructions: form.paymentInstructions, receiptFooter: form.receiptFooter,
          expectedVersion: form.version,
        }),
      });
      const data = await response.json();
      if (!response.ok || !data.settings) {
        const message = getApiErrorMessage(data, "Unable to save business settings.");
        setSaveError(message);
        if (typeof data.field === "string") {
          setFieldError({ field: data.field, message });
          setTab(["quotationTerms", "paymentInstructions", "receiptFooter"].includes(data.field) ? "documents" : data.field === "operatingDefaults" || Object.hasOwn(form.operatingDefaults, data.field) ? "operations" : "business");
        }
        if (response.status === 409) setConflict(true);
        return;
      }
      const settings = data.settings as BusinessSettingsDto;
      setSaved(settings); setForm(settings);
      setAddress(settings.addressLines.join("\n")); setTerms(settings.quotationTerms.join("\n"));
      toast.success("Business settings saved.");
      router.refresh();
    } catch { setSaveError("The save result could not be confirmed. Your changes are still here; reload settings to check the saved version."); }
    finally { setSaving(false); }
  }

  const errorFor = (key: string) => fieldError?.field === key ? fieldError.message : undefined;
  const describedBy = (key: string, help = false) => [help ? `${key}-help` : "", errorFor(key) ? `${key}-error` : ""].filter(Boolean).join(" ") || undefined;
  const numberField = (key: Exclude<keyof BusinessRules, "acceptedPaymentMethods" | "estimatorLengthMode" | "estimatorRedirectToDrafts" | "quotationsDefaultTab" | "posQuotationsDefaultTab">, label: string, help: string, min: number, max: number, step: string) =>
    <Field id={key} label={label} description={help} error={errorFor(key)}><NumberInput id={key} numberLabel={label} increment={step === "any" ? 1 : Number(step)} min={min} max={max} step={step}
      value={Number.isFinite(form?.operatingDefaults[key]) ? form?.operatingDefaults[key] : ""} onValueChange={(value) => changeRule(key, value === "" ? NaN : Number(value))}
      aria-invalid={Boolean(errorFor(key))} aria-describedby={describedBy(key, true)} /></Field>;

  return <div className="space-y-8 text-ink-strong">
    <header className="flex max-w-5xl flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
      <div className="max-w-2xl">
        <h2 className="text-2xl font-semibold tracking-tight">Business settings</h2>
        <p className="mt-2 text-muted-foreground">Manage contact details and the defaults used throughout the business.</p>
      </div>
      <Button type="submit" form="business-settings-form" variant="brand" disabled={!dirty || loading || saving || conflict} className="shrink-0 self-start sm:self-auto">
        {saving ? <Loader2 className="size-4 animate-spin" /> : <Save className="size-4" />}
        {saving ? "Saving…" : "Save changes"}
      </Button>
    </header>

    {loading ? <p role="status" className="flex items-center gap-2 text-sm text-ink-muted"><Loader2 className="size-4 animate-spin" />Loading business settings…</p> : loadError ?
      <div className="space-y-3"><p role="alert" className="text-sm text-danger">{loadError}</p><Button variant="outline" onClick={reload}>Try again</Button></div> : form ?
      <form id="business-settings-form" onSubmit={save} noValidate className="max-w-5xl space-y-8">
        <Tabs value={tab} onValueChange={setTab}>
          <TabsList className="h-auto flex-wrap justify-start gap-1"><TabsTrigger value="business">Business details</TabsTrigger><TabsTrigger value="operations">Operating defaults</TabsTrigger><TabsTrigger value="documents">Document defaults</TabsTrigger></TabsList>
          <fieldset disabled={saving} className="min-w-0">
            <TabsContent value="business" forceMount className="mt-6 space-y-8 data-[state=inactive]:hidden">
              <section aria-labelledby="business-contact-heading" className="space-y-5">
                <div><h2 id="business-contact-heading" className="text-2xl font-semibold tracking-tight">Contact details</h2><p className="mt-1 text-sm text-ink-muted">These details appear beneath the company name on new documents.</p></div>
                <div className="grid gap-5 sm:grid-cols-2">
                  <Field id="phone" label="Contact number" error={errorFor("phone")}><Input id="phone" type="tel" value={form.phone} onChange={(event) => change("phone", event.target.value)} maxLength={limits.phone} aria-invalid={Boolean(errorFor("phone"))} aria-describedby={describedBy("phone")} /></Field>
                  <Field id="email" label="Business email" error={errorFor("email")}><Input id="email" type="email" value={form.email} onChange={(event) => change("email", event.target.value)} maxLength={limits.email} aria-invalid={Boolean(errorFor("email"))} aria-describedby={describedBy("email")} /></Field>
                </div>
                <Field id="addressLines" label="Business address" description="One line per address line, up to 6 lines of 100 characters each." error={errorFor("addressLines")}><textarea id="addressLines" className={textareaClass} rows={3} maxLength={605} value={address} onChange={(event) => { editRevision.current += 1; setAddress(event.target.value); setFieldError(null); }} aria-invalid={Boolean(errorFor("addressLines"))} aria-describedby={describedBy("addressLines", true)} /></Field>
              </section>
            </TabsContent>
            <TabsContent value="operations" forceMount className="mt-6 space-y-10 data-[state=inactive]:hidden">
              <section aria-labelledby="payment-rules-heading" className="space-y-5"><div><h2 id="payment-rules-heading" className="text-2xl font-semibold tracking-tight">Payments and delivery</h2><p className="mt-1 text-sm text-ink-muted">New quotations keep a copy of their payment rules. Pickup orders have no delivery fee.</p></div>
                <div className="grid gap-5 sm:grid-cols-2">{numberField("initialPaymentPercent", "Minimum down payment (%)", "Required when converting a quotation to an invoice. Staff can collect more or settle in full.", 0.01, 100, "0.01")}
                  {numberField("balanceDueDays", "Balance payment deadline (days)", "Counted from the first payment. Late invoices are marked overdue and can still receive payments.", 1, 3650, "1")}</div>
                <fieldset className="space-y-3"><legend className="text-sm font-medium">Accepted payment methods</legend><div className="flex flex-wrap gap-x-6 gap-y-3">{SUPPORTED_PAYMENT_METHODS.map((method) => <div key={method} className="flex items-center gap-2"><Checkbox id={`method-${method}`} checked={form.operatingDefaults.acceptedPaymentMethods.includes(method)} onCheckedChange={(checked) => changeRule("acceptedPaymentMethods", SUPPORTED_PAYMENT_METHODS.filter((item) => item === method ? checked === true : form.operatingDefaults.acceptedPaymentMethods.includes(item)))} aria-invalid={Boolean(errorFor("acceptedPaymentMethods"))} aria-describedby={describedBy("acceptedPaymentMethods", true)} /><Label htmlFor={`method-${method}`}>{formatSalePaymentMethod(method)}</Label></div>)}</div><p id="acceptedPaymentMethods-help" className="text-sm text-ink-muted">Choose at least one. Applies to new sales and installments; historical payments keep their methods.</p>{errorFor("acceptedPaymentMethods") ? <p id="acceptedPaymentMethods-error" role="alert" className="text-sm text-danger">{errorFor("acceptedPaymentMethods")}</p> : null}</fieldset>
                <div className="max-w-lg">{numberField("defaultDeliveryFee", "Default delivery fee (PHP)", "Prefills delivery orders and can be changed per order. Set 0 to leave the fee blank; delivery still requires a positive fee.", 0, 1000000, "0.01")}</div>
              </section>
              <section aria-labelledby="quotation-validity-heading" className="space-y-5"><div><h2 id="quotation-validity-heading" className="text-2xl font-semibold tracking-tight">Quotation validity</h2><p className="mt-1 text-sm text-ink-muted">Applies to newly issued quotations. Existing quotations keep their expiry.</p></div><div className="max-w-lg">{numberField("quotationValidityDays", "Valid for (days)", "0 means no expiration. Use 14 for two weeks. Expired quotations must be replaced before acceptance or checkout.", 0, 3650, "1")}</div></section>
              <section aria-labelledby="inventory-defaults-heading" className="space-y-5"><div><h2 id="inventory-defaults-heading" className="text-2xl font-semibold tracking-tight">Inventory defaults</h2><p className="mt-1 text-sm text-ink-muted">Starting values for new stocked products. Each product keeps its own threshold.</p></div><div className="max-w-lg">{numberField("defaultLowStockLevel", "Default low-stock level", "Prefills the level when adding a product. Existing products are unchanged.", 0, 1000000, "any")}</div></section>
            </TabsContent>
            <TabsContent value="documents" forceMount className="mt-6 space-y-8 data-[state=inactive]:hidden">
              <section aria-labelledby="quotation-defaults-heading" className="space-y-5">
                <div><h2 id="quotation-defaults-heading" className="text-2xl font-semibold tracking-tight">Quotation defaults</h2><p className="mt-1 text-sm text-ink-muted">Standard terms and instructions included in newly issued quotation PDFs.</p></div>
                <Field id="quotationTerms" label="Terms and conditions" description="One term per line, up to 8 terms of 600 characters each. Leave empty to omit this section." error={errorFor("quotationTerms")}><textarea id="quotationTerms" className={textareaClass} rows={7} maxLength={4807} value={terms} onChange={(event) => { editRevision.current += 1; setTerms(event.target.value); setFieldError(null); }} aria-invalid={Boolean(errorFor("quotationTerms"))} aria-describedby={describedBy("quotationTerms", true)} /></Field>
                <Field id="paymentInstructions" label="Payment instructions" description="Optional instructions for paying an invoice. Up to 2,000 characters." error={errorFor("paymentInstructions")}><textarea id="paymentInstructions" className={textareaClass} rows={4} maxLength={limits.paymentInstructions} value={form.paymentInstructions} onChange={(event) => change("paymentInstructions", event.target.value)} aria-invalid={Boolean(errorFor("paymentInstructions"))} aria-describedby={describedBy("paymentInstructions", true)} /></Field>
              </section>
              <section aria-labelledby="receipt-defaults-heading" className="space-y-5">
                <div><h2 id="receipt-defaults-heading" className="text-2xl font-semibold tracking-tight">Receipt defaults</h2><p className="mt-1 text-sm text-ink-muted">A closing message on sales and installment payment receipts.</p></div>
                <Field id="receiptFooter" label="Receipt footer" description="Optional thank-you message or contact instructions. Up to 500 characters." error={errorFor("receiptFooter")}><textarea id="receiptFooter" className={textareaClass} rows={3} maxLength={limits.receiptFooter} value={form.receiptFooter} onChange={(event) => change("receiptFooter", event.target.value)} aria-invalid={Boolean(errorFor("receiptFooter"))} aria-describedby={describedBy("receiptFooter", true)} /></Field>
              </section>
            </TabsContent>
          </fieldset>
        </Tabs>
        {saveError ? <div role="alert" className="space-y-2 text-sm text-danger"><p>{saveError}</p>{conflict ? <Button type="button" variant="outline" disabled={loading} onClick={reload}>Discard changes and reload latest</Button> : null}</div> : null}
        <footer className="flex flex-col gap-4 border-t border-line pt-5 sm:flex-row sm:items-center sm:justify-between">
          <div className="space-y-1 text-sm text-ink-muted"><p>Changes apply to new work. Issued documents and invoice due dates keep their original values.</p><p role="status">{dirty ? "You have unsaved changes." : saved?.updatedAt ? `Last saved ${formatDateTime(saved.updatedAt)}.` : "Using the original business defaults."}</p></div>
          <div className="flex shrink-0 gap-2"><Button type="button" variant="outline" disabled={!dirty || saving} onClick={() => { if (saved) { setForm(saved); setAddress(saved.addressLines.join("\n")); setTerms(saved.quotationTerms.join("\n")); setFieldError(null); setSaveError(null); } }}>Discard changes</Button><Button type="submit" variant="brand" disabled={!dirty || saving || conflict}>{saving ? "Saving…" : "Save changes"}</Button></div>
        </footer>
      </form> : null}
  </div>;
}

export default function BusinessSettingsPage({ canManageBusiness, initialSettings, initialError = null }: { canManageBusiness: boolean; initialSettings: BusinessSettingsDto | null; initialError?: string | null }) {
  return <div className="space-y-8 text-ink-strong">
    <header><h1 className="text-3xl font-semibold tracking-tight">Settings</h1><p className="mt-2 text-muted-foreground">Manage your preferences{canManageBusiness ? " and the settings used throughout the business" : ""}.</p></header>
    {canManageBusiness ? <Tabs defaultValue="general">
      <TabsList className="h-auto flex-wrap justify-start gap-1"><TabsTrigger value="general">General settings</TabsTrigger><TabsTrigger value="business-settings">Business settings</TabsTrigger></TabsList>
      <TabsContent value="general" forceMount className="mt-6 data-[state=inactive]:hidden"><GeneralSettingsForm /></TabsContent>
      <TabsContent value="business-settings" forceMount className="mt-6 data-[state=inactive]:hidden"><BusinessSettingsForm initialSettings={initialSettings} initialError={initialError} /></TabsContent>
    </Tabs> : <GeneralSettingsForm />}
  </div>;
}
