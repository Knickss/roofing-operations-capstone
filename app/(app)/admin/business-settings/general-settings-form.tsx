"use client";

import { useEffect, useState, type FormEvent } from "react";
import { useScreenRefresh } from "@/components/screen-refresh";
import { Loader2, Save } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { NumberInput } from "@/components/length-input";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { usePreferenceSettings } from "@/components/user-preferences-provider";
import { LANDING_PAGES, TABLE_PAGE_SIZES, parsePreferencePatch, PreferenceValidationError, type UserPreferences } from "@/lib/user-preferences";
import { parseQuotationLifecycleView } from "@/lib/quotation-types";
import { Field } from "./settings-field";

export function GeneralSettingsForm() {
  const { preferences, saving, savePreferences, refreshPreferences } = usePreferenceSettings();
  useScreenRefresh(refreshPreferences);
  const [draft, setDraft] = useState<Partial<UserPreferences>>({});
  const [saveError, setSaveError] = useState<string | null>(null);
  const [fieldError, setFieldError] = useState<{ field?: string; message: string } | null>(null);
  const form = { ...preferences, ...draft };
  const patch = Object.fromEntries(Object.entries(draft).filter(([key, value]) => value !== preferences[key as keyof UserPreferences]));
  const dirty = Object.keys(patch).length > 0;

  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  function change<K extends keyof UserPreferences>(key: K, value: UserPreferences[K]) {
    setDraft((current) => ({ ...current, [key]: value }));
    setSaveError(null); setFieldError(null);
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    if (!dirty || saving) return;
    try {
      await savePreferences(parsePreferencePatch(patch));
      setDraft({}); setSaveError(null); setFieldError(null);
      toast.success("General settings saved for your account.");
    } catch (error) {
      const message = error instanceof Error ? error.message : "Unable to save your preferences.";
      setSaveError(message);
      if (error instanceof PreferenceValidationError) setFieldError({ field: error.field, message });
    }
  }

  const errorFor = (key: string) => fieldError?.field === key ? fieldError.message : undefined;
  const describedBy = (key: string, help = false) => [help ? `${key}-help` : "", errorFor(key) ? `${key}-error` : ""].filter(Boolean).join(" ") || undefined;

  return <form id="general-settings-form" onSubmit={save} noValidate className="max-w-5xl space-y-8">
    <header className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
      <div><h2 className="text-2xl font-semibold tracking-tight">General settings</h2><p className="mt-2 text-sm text-ink-muted">These preferences apply only to your account and follow you across devices.</p></div>
      <Button type="submit" variant="brand" disabled={!dirty || saving} className="shrink-0 self-start sm:self-auto">{saving ? <Loader2 className="size-4 animate-spin" /> : <Save className="size-4" />}{saving ? "Saving…" : "Save changes"}</Button>
    </header>
    <fieldset disabled={saving} className="min-w-0 space-y-10">
      <section aria-labelledby="display-preferences-heading" className="space-y-5">
        <div><h2 id="display-preferences-heading" className="text-2xl font-semibold tracking-tight">Appearance and workspace</h2><p className="mt-1 text-sm text-ink-muted">Choose how the app looks and where you begin work.</p></div>
        <div className="grid gap-5 sm:grid-cols-2">
          <Field id="appearance" label="Appearance" description="System follows the device’s light or dark appearance. You can also change this in the sidebar.">
            <Select value={form.appearance} onValueChange={(value) => { if (value === "light" || value === "dark" || value === "system") change("appearance", value); }}><SelectTrigger id="appearance" className="w-full" aria-describedby="appearance-help"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="light">Light</SelectItem><SelectItem value="dark">Dark</SelectItem><SelectItem value="system">System</SelectItem></SelectContent></Select>
          </Field>
          <Field id="landingPage" label="Default landing page" description="Opens after signing in. Links to a specific page take priority.">
            <Select value={form.landingPage} onValueChange={(value) => { const page = LANDING_PAGES.find((item) => item.value === value); if (page) change("landingPage", page.value); }}><SelectTrigger id="landingPage" className="w-full" aria-describedby="landingPage-help"><SelectValue /></SelectTrigger><SelectContent>{LANDING_PAGES.map((page) => <SelectItem key={page.value} value={page.value}>{page.label}</SelectItem>)}</SelectContent></Select>
          </Field>
          <Field id="tablePageSize" label="Rows per page" description="Applies to Inventory, Quotations, and POS sales history.">
            <Select value={String(form.tablePageSize)} onValueChange={(value) => { const size = TABLE_PAGE_SIZES.find((item) => String(item) === value); if (size) change("tablePageSize", size); }}><SelectTrigger id="tablePageSize" className="w-full" aria-describedby="tablePageSize-help"><SelectValue /></SelectTrigger><SelectContent>{TABLE_PAGE_SIZES.map((size) => <SelectItem key={size} value={String(size)}>{size} rows</SelectItem>)}</SelectContent></Select>
          </Field>
        </div>
      </section>
      <section aria-labelledby="estimator-defaults-heading" className="space-y-5"><div><h2 id="estimator-defaults-heading" className="text-2xl font-semibold tracking-tight">Estimator starting defaults</h2><p className="mt-1 text-sm text-ink-muted">Prefills newly added roof entries. You can change each entry for the actual roof.</p></div><div className="grid gap-5 sm:grid-cols-2">
        <Field id="estimatorPitchDegrees" label="Default roof pitch (degrees)" description="Used for horizontal-run measurements. Actual slope-length measurements do not require a pitch calculation." error={errorFor("estimatorPitchDegrees")}><NumberInput id="estimatorPitchDegrees" numberLabel="Default roof pitch" increment={0.1} min={0} max={88.99} step="any" value={Number.isFinite(form.estimatorPitchDegrees) ? form.estimatorPitchDegrees : ""} onValueChange={(value) => change("estimatorPitchDegrees", value === "" ? NaN : Number(value))} aria-invalid={Boolean(errorFor("estimatorPitchDegrees"))} aria-describedby={describedBy("estimatorPitchDegrees", true)} /></Field>
        <Field id="estimatorLengthMode" label="Default length measurement" description="Choose the type of roof length you usually measure." error={errorFor("estimatorLengthMode")}><Select value={form.estimatorLengthMode} onValueChange={(value) => { if (value === "HORIZONTAL_RUN" || value === "SLOPE_LENGTH") change("estimatorLengthMode", value); }}><SelectTrigger id="estimatorLengthMode" className="w-full" aria-describedby={describedBy("estimatorLengthMode", true)}><SelectValue /></SelectTrigger><SelectContent><SelectItem value="HORIZONTAL_RUN">Horizontal run</SelectItem><SelectItem value="SLOPE_LENGTH">Slope length</SelectItem></SelectContent></Select></Field>
      </div></section>
      <section aria-labelledby="navigation-defaults-heading" className="space-y-5">
        <div><h2 id="navigation-defaults-heading" className="text-2xl font-semibold tracking-tight">Estimator and quotation navigation</h2><p className="mt-1 text-sm text-ink-muted">Choose where you go after saving an estimate and which tabs open by default.</p></div>
        <div className="space-y-2">
          <div className="flex items-center gap-2"><Checkbox id="estimatorRedirectToDrafts" checked={form.estimatorRedirectToDrafts} onCheckedChange={(checked) => change("estimatorRedirectToDrafts", checked === true)} aria-invalid={Boolean(errorFor("estimatorRedirectToDrafts"))} aria-describedby={describedBy("estimatorRedirectToDrafts", true)} /><Label htmlFor="estimatorRedirectToDrafts">Open Drafts after saving an estimate</Label></div>
          <p id="estimatorRedirectToDrafts-help" className="text-sm text-ink-muted">When enabled, saving a new or edited estimate opens Quotations in the Drafts tab. Otherwise, the estimator clears its inputs and stays open.</p>
          {errorFor("estimatorRedirectToDrafts") ? <p id="estimatorRedirectToDrafts-error" role="alert" className="text-sm text-danger">{errorFor("estimatorRedirectToDrafts")}</p> : null}
        </div>
        <div className="grid gap-5 sm:grid-cols-2">
          <Field id="quotationsDefaultTab" label="Default Quotations tab" description="Used when opening Quotations. Links to a specific tab take priority." error={errorFor("quotationsDefaultTab")}>
            <Select value={form.quotationsDefaultTab} onValueChange={(value) => { const parsed = parseQuotationLifecycleView(value); if (parsed) change("quotationsDefaultTab", parsed); }}>
              <SelectTrigger id="quotationsDefaultTab" className="w-full" aria-invalid={Boolean(errorFor("quotationsDefaultTab"))} aria-describedby={describedBy("quotationsDefaultTab", true)}><SelectValue /></SelectTrigger>
              <SelectContent><SelectItem value="drafts">Drafts</SelectItem><SelectItem value="active">Active</SelectItem><SelectItem value="sold">Sold</SelectItem><SelectItem value="rejected">Rejected</SelectItem><SelectItem value="archived">Archived</SelectItem></SelectContent>
            </Select>
          </Field>
          <Field id="posQuotationsDefaultTab" label="Default Quotes sales & balances tab" description="Used when opening the POS quotation page. Checkout and balance collection links take priority." error={errorFor("posQuotationsDefaultTab")}>
            <Select value={form.posQuotationsDefaultTab} onValueChange={(value) => { if (value === "approved" || value === "outstanding") change("posQuotationsDefaultTab", value); }}>
              <SelectTrigger id="posQuotationsDefaultTab" className="w-full" aria-invalid={Boolean(errorFor("posQuotationsDefaultTab"))} aria-describedby={describedBy("posQuotationsDefaultTab", true)}><SelectValue /></SelectTrigger>
              <SelectContent><SelectItem value="approved">Accepted quotations</SelectItem><SelectItem value="outstanding">Outstanding balances</SelectItem></SelectContent>
            </Select>
          </Field>
        </div>
      </section>

    </fieldset>
    {saveError ? <p role="alert" className="text-sm text-danger">{saveError}</p> : null}
    <footer className="flex flex-col gap-4 border-t border-line pt-5 sm:flex-row sm:items-center sm:justify-between">
      <p role="status" className="text-sm text-ink-muted">{dirty ? "You have unsaved changes." : "Your account preferences are up to date."}</p>
      <div className="flex shrink-0 gap-2"><Button type="button" variant="outline" disabled={!dirty || saving} onClick={() => { setDraft({}); setSaveError(null); setFieldError(null); }}>Discard changes</Button><Button type="submit" variant="brand" disabled={!dirty || saving}>{saving ? "Saving…" : "Save changes"}</Button></div>
    </footer>
  </form>;
}
