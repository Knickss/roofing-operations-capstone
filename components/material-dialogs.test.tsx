import { isValidElement, type ReactElement, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AddMaterialDialog } from "./add-material-dialog";
import { EditMaterialDialog } from "./edit-material-dialog";
import { MaterialCoverageField, MaterialProfileField, MaterialMouldingLengthField } from "./material-panel-fields";
import { MaterialMinimumField } from "./material-minimum-field";
import { MaterialEstimatorFields } from "./material-estimator-fields";
import { NumberInput } from "./length-input";
import { Select } from "./ui/select";
import { Checkbox } from "./ui/checkbox";
import { STEEL_DECKING_VARIANTS } from "@/lib/catalog/panel-catalog";
import { isSpandrelPanelEligibleMaterial } from "@/lib/catalog/constants";

const hooks = vi.hoisted(() => ({ state: [] as unknown[], index: 0, error: vi.fn() }));
vi.mock("react", async (original) => ({
  ...await original<typeof import("react")>(),
  useState<T>(initial: T) {
    const index = hooks.index++;
    if (index >= hooks.state.length) hooks.state[index] = initial;
    return [hooks.state[index] as T, (next: T) => { hooks.state[index] = next; }];
  },
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: hooks.error } }));
vi.mock("./business-rules-provider", () => ({ useBusinessRules: () => ({ defaultLowStockLevel: 10 }) }));

type Element = ReactElement<Record<string, unknown>>;
function find(node: ReactNode, predicate: (element: Element) => boolean): Element | undefined {
  if (Array.isArray(node)) {
    for (const child of node) { const match = find(child, predicate); if (match) return match; }
  }
  if (!isValidElement<Record<string, unknown>>(node)) return undefined;
  return predicate(node) ? node : find(node.props.children as ReactNode, predicate);
}
function field(tree: ReactNode, type: unknown) { return find(tree, (element) => element.type === type)!; }
function select(tree: ReactNode, id: string) {
  return find(tree, (element) => element.type === Select && !!find(element.props.children as ReactNode, (child) => child.props.id === id))!;
}
function change(selection: Element, value: string) { (selection.props.onValueChange as (value: string) => void)(value); }
function coverage(tree: ReactNode) {
  return MaterialCoverageField(field(tree, MaterialCoverageField).props as Parameters<typeof MaterialCoverageField>[0]);
}
function mouldingLength(tree: ReactNode) {
  return MaterialMouldingLengthField(field(tree, MaterialMouldingLengthField).props as Parameters<typeof MaterialMouldingLengthField>[0]);
}
function profile(tree: ReactNode) { return field(tree, MaterialProfileField); }
function profileOptions(tree: ReactNode) {
  return MaterialProfileField(profile(tree).props as Parameters<typeof MaterialProfileField>[0]);
}
function settings(tree: ReactNode) {
  return MaterialEstimatorFields(field(tree, MaterialEstimatorFields).props as Parameters<typeof MaterialEstimatorFields>[0]);
}
function text(node: ReactNode): string {
  if (Array.isArray(node)) return node.map(text).join("");
  if (isValidElement<Record<string, unknown>>(node)) return text(node.props.children as ReactNode);
  return typeof node === "string" || typeof node === "number" ? String(node) : "";
}
function renderAdd() { hooks.index = 0; return AddMaterialDialog({ onMaterialAdded: vi.fn() }); }
const base = { id: "material", name: "Catalog product", pricePerMeter: 100, stockQuantity: 0, reorderLevel: 10, fulfillmentMode: "MADE_TO_ORDER" };
type Editable = Parameters<typeof EditMaterialDialog>[0]["material"];
function renderEdit(material: Editable) { hooks.index = 0; return EditMaterialDialog({ material, onUpdated: vi.fn() }); }
async function submit(tree: ReactNode, values: Record<string, string>) {
  vi.stubGlobal("FormData", class { [Symbol.iterator]() { return Object.entries(values)[Symbol.iterator](); } });
  const form = find(tree, (element) => element.type === "form")!;
  await (form.props.onSubmit as (event: unknown) => Promise<void>)({ preventDefault() {}, currentTarget: {} });
}
function sent() { return JSON.parse(vi.mocked(fetch).mock.calls.at(-1)![1]!.body as string) as Record<string, unknown>; }
function directSale(tree: ReactNode) {
  return find(tree, (element) => element.type === Checkbox && String(element.props.id).endsWith("canSellDirectly"))!;
}
beforeEach(() => {
  hooks.state = []; hooks.index = 0; hooks.error.mockReset();
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({})));
});
afterEach(() => vi.unstubAllGlobals());

const examples = [
  { name: "Spandrel panel", category: "SPANDREL", unitType: "METER", profile: "SPANDREL_PANEL", effectiveCoverage: 0.14, widthMm: 152.4, thicknessMm: 0.4, pricePerMeter: 120 },
  { name: "Spandrel moulding", category: "SPANDREL", unitType: "PIECE", profile: "SPANDREL_MOULDING", mouldingUsableLengthMm: 2250, effectiveCoverage: null, widthMm: 152.4, thicknessMm: 0.4, pricePerMeter: 90 },
  ...STEEL_DECKING_VARIANTS.map((variant) => ({ ...variant, pricePerMeter: variant.unitPrice })),
];
describe("material dialog catalog configuration", () => {
  it("offers an optional whole-count maximum in both dialogs, supports clearing it and rejects inverted ranges", async () => {
    change(select(renderAdd(), "add-unitType"), "PIECE");
    const limits = MaterialMinimumField(field(renderAdd(), MaterialMinimumField).props as Parameters<typeof MaterialMinimumField>[0]);
    expect(find(limits, (element) => element.props.name === "maximumSaleQuantity")?.props).toMatchObject({ defaultValue: "", min: 1, step: 1, placeholder: "No maximum" });
    await submit(renderAdd(), { pricePerMeter: "100", minimumSaleQuantity: "100", maximumSaleQuantity: "5000" });
    expect(sent()).toMatchObject({ minimumSaleQuantity: 100, maximumSaleQuantity: 5000 });
    hooks.state = [];
    const material = { ...base, category: "HARDWARE", unitType: "BOX", minimumSaleQuantity: 2, maximumSaleQuantity: 10 };
    const edit = renderEdit(material);
    const saved = MaterialMinimumField(field(edit, MaterialMinimumField).props as Parameters<typeof MaterialMinimumField>[0]);
    expect(find(saved, (element) => element.props.name === "maximumSaleQuantity")?.props.defaultValue).toBe(10);
    await submit(edit, { pricePerMeter: "100", minimumSaleQuantity: "2", maximumSaleQuantity: "" });
    expect(sent().maximumSaleQuantity).toBeNull();
    vi.mocked(fetch).mockClear();
    await submit(renderEdit(material), { pricePerMeter: "100", minimumSaleQuantity: "11", maximumSaleQuantity: "10" });
    expect(fetch).not.toHaveBeenCalled();
    expect(hooks.error).toHaveBeenCalledWith(expect.stringContaining("at least the minimum"));
    hooks.state = [];
    await submit(renderAdd(), { pricePerMeter: "100", effectiveCoverage: "1", maximumSaleQuantity: "5000" });
    expect(sent().maximumSaleQuantity).toBeNull();
  });
  it("offers a whole-count minimum only for pieces/boxes and sends the configured value", async () => {
    const renderMinimum = (tree: ReactNode) => MaterialMinimumField(field(tree, MaterialMinimumField).props as Parameters<typeof MaterialMinimumField>[0]);
    expect(renderMinimum(renderAdd())).toBeNull();
    change(select(renderAdd(), "add-unitType"), "PIECE");
    expect(field(renderMinimum(renderAdd()), NumberInput).props).toMatchObject({ defaultValue: 1, min: 1, step: 1, name: "minimumSaleQuantity" });
    await submit(renderAdd(), { pricePerMeter: "100", minimumSaleQuantity: "75" });
    expect(sent().minimumSaleQuantity).toBe(75);
    hooks.state = [];
    const edit = renderEdit({ ...base, category: "HARDWARE", unitType: "BOX", minimumSaleQuantity: 25 });
    expect(field(renderMinimum(edit), NumberInput).props.defaultValue).toBe(25);
    await submit(edit, { pricePerMeter: "100", minimumSaleQuantity: "37" });
    expect(sent().minimumSaleQuantity).toBe(37);
  });

  it("keeps the empty moulding field visible and disabled until the moulding role is selected", () => {
    expect(field(mouldingLength(renderAdd()), NumberInput).props).toMatchObject({ defaultValue: "", disabled: true, required: false });
    change(select(renderAdd(), "add-category"), "SPANDREL");
    change(select(renderAdd(), "add-unitType"), "PIECE");
    expect(field(mouldingLength(renderAdd()), NumberInput).props.disabled).toBe(true);
    (profile(renderAdd()).props.onChange as (value: string) => void)("SPANDREL_MOULDING");
    expect(field(mouldingLength(renderAdd()), NumberInput).props).toMatchObject({ defaultValue: "", disabled: false, required: true, step: "0.001" });
  });

  it.each(["", "0", "-1", "2.2501", "Infinity"])("blocks invalid moulding length in both dialogs: %s", async (mouldingUsableLengthM) => {
    change(select(renderAdd(), "add-category"), "SPANDREL");
    (profile(renderAdd()).props.onChange as (value: string) => void)("SPANDREL_MOULDING");
    await submit(renderAdd(), { pricePerMeter: "100", mouldingUsableLengthM });
    hooks.state = [];
    await submit(renderEdit({ ...base, category: "SPANDREL", unitType: "PIECE", profile: "SPANDREL_MOULDING", mouldingUsableLengthMm: 2250 }),
      { pricePerMeter: "100", mouldingUsableLengthM });
    expect(fetch).not.toHaveBeenCalled();
    expect(hooks.error).toHaveBeenCalledWith(expect.stringContaining("usable moulding length"));
  });

  it("loads editable lengths in meters and submits exact millimeters without touching disabled fields", async () => {
    const material = { ...base, category: "SPANDREL", unitType: "PIECE", profile: "SPANDREL_MOULDING", mouldingUsableLengthMm: 2251 };
    expect(field(mouldingLength(renderEdit(material)), NumberInput).props.defaultValue).toBe(2.251);
    await submit(renderEdit(material), { pricePerMeter: "100", mouldingUsableLengthM: "2.123" });
    expect(sent().mouldingUsableLengthMm).toBe(2123);
    (profile(renderEdit(material)).props.onChange as (value: string) => void)("");
    expect(field(mouldingLength(renderEdit(material)), NumberInput).props).toMatchObject({ disabled: true, required: false });
    await submit(renderEdit(material), { pricePerMeter: "100" });
    expect(sent()).not.toHaveProperty("mouldingUsableLengthMm");
  });
  it.each(["SPANDREL", "STEEL_DECKING"])("defaults new %s panels to enabled and retains an explicit choice across product switches", async (category) => {
    change(select(renderAdd(), "add-category"), category);
    expect(directSale(renderAdd()).props.checked).toBe(true);
    (directSale(renderAdd()).props.onCheckedChange as (checked: boolean) => void)(false);
    change(select(renderAdd(), "add-category"), "ACCESSORIES");
    change(select(renderAdd(), "add-category"), category);
    expect(directSale(renderAdd()).props.checked).toBe(false);
    await submit(renderAdd(), { name: "Panel", pricePerMeter: "100", effectiveCoverage: "0.14" });
    expect(sent()).toMatchObject({ category, unitType: "METER", canSellDirectly: false });
    (directSale(renderAdd()).props.onCheckedChange as (checked: boolean) => void)(true);
    await submit(renderAdd(), { name: "Panel", pricePerMeter: "100", effectiveCoverage: "0.14" });
    expect(sent().canSellDirectly).toBe(true);
  });

  it.each(["SPANDREL", "STEEL_DECKING"])("preserves saved %s eligibility on edits and honors explicit toggles", async (category) => {
    for (const canSellDirectly of [false, true]) {
      hooks.state = [];
      const material = { ...base, category, unitType: "METER", canSellDirectly, effectiveCoverage: 0.14 };
      expect(directSale(renderEdit(material)).props.checked).toBe(canSellDirectly);
      await submit(renderEdit(material), { name: "Panel", pricePerMeter: "125", effectiveCoverage: "0.14" });
      expect(sent().canSellDirectly).toBe(canSellDirectly);
      (directSale(renderEdit(material)).props.onCheckedChange as (checked: boolean) => void)(!canSellDirectly);
      await submit(renderEdit(material), { name: "Panel", pricePerMeter: "125", effectiveCoverage: "0.14" });
      expect(sent().canSellDirectly).toBe(!canSellDirectly);
    }
  });

  it.each(["SPANDREL", "STEEL_DECKING"])("explains direct %s counts, meter lengths and per-meter prices in both dialogs", (category) => {
    change(select(renderAdd(), "add-category"), category);
    const add = renderAdd();
    hooks.state = [];
    const edit = renderEdit({ ...base, category, unitType: "METER" });
    for (const tree of [add, edit]) {
      expect(text(tree)).toContain("At POS, enter panel counts and lengths in meters. The unit price applies per meter.");
      expect(text(tree)).toContain("Unit price (₱ per meter)");
      expect(find(tree, (element) => element.props.id === directSale(tree).props["aria-describedby"])).toBeDefined();
      expect(text(tree).includes("Add mouldings separately by piece.")).toBe(category === "SPANDREL");
    }
  });

  it.each(["PIECE", "BOX"])("keeps %s spandrel accessories eligible without panel entry wording", (unitType) => {
    change(select(renderAdd(), "add-category"), "SPANDREL");
    change(select(renderAdd(), "add-unitType"), unitType);
    const add = renderAdd();
    hooks.state = [];
    const edit = renderEdit({ ...base, category: "SPANDREL", unitType, canSellDirectly: true });
    for (const tree of [add, edit]) {
      expect(directSale(tree).props.checked).toBe(true);
      expect(text(tree)).not.toContain("At POS, enter panel counts");
    }
  });

  it.each(examples)("sends and reloads matching add/edit values for $name", async (example) => {
    change(select(renderAdd(), "add-category"), example.category);
    change(select(renderAdd(), "add-unitType"), example.unitType);
    (profile(renderAdd()).props.onChange as (value: string) => void)(example.profile!);
    const values = { name: example.name, pricePerMeter: String(example.pricePerMeter), effectiveCoverage: example.effectiveCoverage == null ? "" : String(example.effectiveCoverage),
      widthMm: String(example.widthMm), thicknessMm: String(example.thicknessMm), allowedColors: "White, Gray", mouldingUsableLengthM: "2.25" };
    await submit(renderAdd(), values);
    expect(fetch).toHaveBeenCalledOnce();
    const created = sent();
    expect(created).toMatchObject({ category: example.category, unitType: example.unitType, profile: example.profile,
      effectiveCoverage: example.effectiveCoverage, widthMm: example.widthMm, thicknessMm: example.thicknessMm, pricePerMeter: example.pricePerMeter, ffdEligible: false });
    hooks.state = []; vi.mocked(fetch).mockClear();
    const saved = { ...base, ...example, allowedColors: ["White", "Gray"], stockLengthMm: 2440, overlapMm: 190 };
    const edit = renderEdit(saved);
    expect(profile(edit).props.profile).toBe(example.profile);
    if (example.unitType === "METER") {
      expect(field(coverage(edit), NumberInput).props).toMatchObject({ defaultValue: example.effectiveCoverage, required: true });
    } else {
      expect(find(coverage(edit), (element) => element.type === NumberInput)).toBeUndefined();
      expect(field(mouldingLength(edit), NumberInput).props).toMatchObject({ defaultValue: 2.25, disabled: false, required: true });
    }
    await submit(edit, values);
    expect(sent()).toMatchObject({ id: "material", name: created.name, category: created.category, unitType: created.unitType,
      profile: created.profile, effectiveCoverage: created.effectiveCoverage, widthMm: created.widthMm, thicknessMm: created.thicknessMm,
      pricePerMeter: created.pricePerMeter, allowedColors: created.allowedColors, ffdEligible: false, fulfillmentMode: "MADE_TO_ORDER", reorderLevel: 0 });
    expect(sent()).not.toHaveProperty("stockLengthMm");
    expect(sent()).not.toHaveProperty("overlapMm");
  });

  it.each(["", "0", "-1", "Infinity", "NaN"])("blocks invalid panel coverage before fetching: %s", async (effectiveCoverage) => {
    await submit(renderAdd(), { name: "Roof", pricePerMeter: "100", effectiveCoverage });
    expect(fetch).not.toHaveBeenCalled();
    hooks.state = [];
    await submit(renderEdit({ ...base, category: "SPANDREL", unitType: "METER" }), { pricePerMeter: "100", effectiveCoverage });
    expect(fetch).not.toHaveBeenCalled();
    expect(hooks.error).toHaveBeenCalledWith(expect.stringContaining("effective coverage"));
  });

  it.each(["SPANDREL", "STEEL_DECKING"])("blocks unsupported %s coverage in both dialogs", async (category) => {
    for (const effectiveCoverage of ["0.1401", "0.0001", "10.001"]) {
      hooks.state = []; vi.mocked(fetch).mockClear();
      change(select(renderAdd(), "add-category"), category);
      await submit(renderAdd(), { name: "Panel", pricePerMeter: "100", effectiveCoverage });
      expect(fetch).not.toHaveBeenCalled();
      hooks.state = [];
      await submit(renderEdit({ ...base, category, unitType: "METER", profile: null }), { pricePerMeter: "100", effectiveCoverage });
      expect(fetch).not.toHaveBeenCalled();
      expect(hooks.error).toHaveBeenCalledWith(expect.stringContaining("at most three decimal places"));
    }
  });

  it.each(["SPANDREL", "STEEL_DECKING"])("explains %s coverage precision and limits", (category) => {
    const tree = coverage(renderEdit({ ...base, category, unitType: "METER", profile: null }));
    expect(field(tree, NumberInput).props).toMatchObject({ max: 10, step: "0.001" });
    expect(text(tree)).toContain("Estimator maximum: 10 m, with at most three decimal places.");
  });

  it("leaves legacy missing coverage blank and requires confirmation", () => {
    const tree = renderEdit({ ...base, category: "ROOFING", unitType: "METER", effectiveCoverage: null });
    expect(field(coverage(tree), NumberInput).props).toMatchObject({ defaultValue: "", required: true });
    expect(field(tree, MaterialCoverageField).props.legacyMissing).toBe(true);
  });

  it.each([{ stockQuantity: 1 }, { quotationItemCount: 1 }, { saleItemCount: 1 }])("preserves unit locks across profile changes: %j", (usage) => {
    const material = { ...base, category: "SPANDREL", unitType: "PIECE", profile: "SPANDREL_MOULDING", ...usage };
    const tree = renderEdit(material);
    expect(select(tree, "edit-material-unitType").props.disabled).toBe(true);
    expect(profile(tree).props.unitLocked).toBe(true);
    (profile(tree).props.onChange as (value: string) => void)("SPANDREL_PANEL");
    expect(profile(renderEdit(material)).props.profile).toBe("SPANDREL_MOULDING");
  });

  it("keeps cutting controls visible, enables them only for piece gutters/flashings, and clears optimization on a category switch", () => {
    const tree = () => renderAdd();
    const cutting = () => settings(tree());
    expect(find(cutting(), (element) => element.props.id === "add-ffdEligible")?.props.disabled).toBe(true);
    expect(text(cutting())).toContain("Available for gutters / flashings sold by the piece");
    change(select(tree(), "add-category"), "ACCESSORIES");
    expect(find(cutting(), (element) => element.props.id === "add-ffdEligible")?.props.disabled).toBe(true);
    change(select(tree(), "add-unitType"), "PIECE");
    const checkbox = find(cutting(), (element) => element.props.id === "add-ffdEligible")!;
    expect(checkbox.props.disabled).toBe(false);
    expect(find(cutting(), (element) => element.props.id === "add-stockLengthMm")?.props.required).toBe(false);
    (checkbox.props.onCheckedChange as (value: boolean) => void)(true);
    expect(find(cutting(), (element) => element.props.id === "add-stockLengthMm")?.props.required).toBe(true);
    change(select(tree(), "add-category"), "SPANDREL");
    expect(find(cutting(), (element) => element.props.id === "add-ffdEligible")?.props).toMatchObject({ disabled: true, checked: false });
    change(select(tree(), "add-category"), "ACCESSORIES");
    expect(find(cutting(), (element) => element.props.id === "add-ffdEligible")?.props.checked).toBe(false);
  });

  it.each([
    ["ROOFING", "METER"], ["ACCESSORIES", "METER"], ["ACCESSORIES", "PIECE"], ["ACCESSORIES", "BOX"],
    ["SPANDREL", "METER"], ["SPANDREL", "PIECE"], ["SPANDREL", "BOX"], ["STEEL_DECKING", "METER"],
    ["HARDWARE", "PIECE"], ["INSULATION", "BOX"], ["STRUCTURAL", "PIECE"],
  ])("shows equivalent cutting availability in both dialogs for %s/%s", (category, unitType) => {
    const material = { ...base, category, unitType, stockLengthMm: 2440, overlapMm: 190, minimumReusableOffcutMm: 200 };
    const edit = settings(renderEdit(material));
    hooks.state = [];
    change(select(renderAdd(), "add-category"), category);
    change(select(renderAdd(), "add-unitType"), unitType);
    const add = settings(renderAdd());
    for (const [tree, prefix] of [[add, "add"], [edit, "edit-material"]] as const) {
      const disabled = category !== "ACCESSORIES" || unitType !== "PIECE";
      for (const name of ["ffdEligible", "stockLengthMm", "overlapMm", "minimumReusableOffcutMm"]) {
        expect(find(tree, (element) => element.props.id === `${prefix}-${name}`)?.props.disabled).toBe(disabled);
      }
      expect(find(tree, (element) => element.props.id === `${prefix}-widthMm`)?.props.disabled).toBeUndefined();
      expect(find(tree, (element) => element.props.id === `${prefix}-thicknessMm`)?.props.disabled).toBeUndefined();
    }
    expect(find(edit, (element) => element.props.id === "edit-material-stockLengthMm")?.props.defaultValue).toBe(2440);
  });

  it.each(["METER", "BOX"])("turns off optimization when a gutter's unit changes to %s and preserves saved cutting metadata", async (nextUnit) => {
    const material = { ...base, category: "ACCESSORIES", unitType: "PIECE", ffdEligible: true,
      stockLengthMm: 2440, overlapMm: 190, minimumReusableOffcutMm: 200 };
    expect(find(settings(renderEdit(material)), (element) => element.props.id === "edit-material-stockLengthMm")?.props.required).toBe(true);
    change(select(renderEdit(material), "edit-material-unitType"), nextUnit);
    const cutting = settings(renderEdit(material));
    expect(find(cutting, (element) => element.props.id === "edit-material-stockLengthMm")?.props).toMatchObject({
      disabled: true, required: false, defaultValue: 2440,
    });
    await submit(renderEdit(material), { name: material.name, pricePerMeter: "100" });
    expect(sent()).toMatchObject({ unitType: nextUnit, ffdEligible: false });
    for (const name of ["stockLengthMm", "overlapMm", "minimumReusableOffcutMm"]) expect(sent()).not.toHaveProperty(name);
  });

  it("saves active cutting values, including zero overlap, and requires them only when optimization is enabled", async () => {
    change(select(renderAdd(), "add-category"), "ACCESSORIES");
    change(select(renderAdd(), "add-unitType"), "PIECE");
    const checkbox = find(settings(renderAdd()), (element) => element.props.id === "add-ffdEligible")!;
    (checkbox.props.onCheckedChange as (value: boolean) => void)(true);
    await submit(renderAdd(), { name: "Gutter", pricePerMeter: "100" });
    expect(fetch).not.toHaveBeenCalled();
    await submit(renderAdd(), { name: "Gutter", pricePerMeter: "100", stockLengthMm: "2440", overlapMm: "0", minimumReusableOffcutMm: "200" });
    expect(sent()).toMatchObject({ ffdEligible: true, stockLengthMm: 2440, overlapMm: 0, minimumReusableOffcutMm: 200 });
  });

  it("shows a panel classification for meter spandrel without changing legacy metadata or eligibility", async () => {
    const material = { ...base, category: "SPANDREL", unitType: "METER", profile: null, effectiveCoverage: 0.14 };
    const options = profileOptions(renderEdit(material));
    expect(find(options, (element) => element.props.id === "edit-material-profile")?.props).toMatchObject({ value: "Spandrel panel", readOnly: true });
    expect(text(options)).not.toContain("Other spandrel");
    expect(isSpandrelPanelEligibleMaterial(material)).toBe(true);
    await submit(renderEdit(material), { name: material.name, pricePerMeter: "100", effectiveCoverage: "0.14" });
    expect(sent()).toMatchObject({ profile: null, unitType: "METER", effectiveCoverage: 0.14 });
  });

  it("limits piece spandrel choices to moulding and other accessories without changing the unit", async () => {
    const material = { ...base, category: "SPANDREL", unitType: "PIECE", profile: "SPANDREL_MOULDING", saleItemCount: 1 };
    const options = profileOptions(renderEdit(material));
    expect(text(options)).toContain("Other spandrel accessory");
    expect(text(options)).toContain("Only Spandrel moulding enables automatic perimeter estimation");
    expect(text(options)).toContain("The unit is locked");
    expect(find(options, (element) => element.props.value === "SPANDREL_PANEL")).toBeUndefined();
    (profile(renderEdit(material)).props.onChange as (value: string) => void)("");
    await submit(renderEdit(material), { name: material.name, pricePerMeter: "100" });
    expect(sent()).toMatchObject({ profile: null, unitType: "PIECE", ffdEligible: false });
  });

  it("describes box spandrel as a manual accessory and identifies each billing unit", () => {
    for (const [unitType, priceUnit] of [["METER", "meter"], ["PIECE", "piece"], ["BOX", "box"]]) {
      hooks.state = [];
      const tree = renderEdit({ ...base, category: "SPANDREL", unitType });
      expect(text(tree)).toContain(`Unit price (₱ per ${priceUnit})`);
      if (unitType === "BOX") {
        expect(find(profileOptions(tree), (element) => element.props.id === "edit-material-profile")?.props.value).toBe("Other spandrel accessory");
        expect(text(profileOptions(tree))).toContain("Box-priced spandrel accessories are entered manually");
      }
    }
  });
});
