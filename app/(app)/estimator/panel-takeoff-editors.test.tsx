import { expect, it, vi } from "vitest";
import { isValidElement, type ReactElement, type ReactNode } from "react";
import { spandrelMaterial, mouldingMaterial, deckingMaterial } from "@/lib/estimator/test-fixtures";
import { STEEL_DECKING_VARIANTS } from "@/lib/catalog/panel-catalog";
import { makeSpandrelDraft, makeDeckingDraft } from "./estimator-form";
import { SpandrelTakeoffEditor } from "./spandrel-takeoff-editor";
import { DeckingTakeoffEditor } from "./decking-takeoff-editor";
import { PanelTakeoffFields, panelEntryIssues } from "./panel-takeoff-fields";

type Element = ReactElement<Record<string, unknown>>;
function find(node: ReactNode, predicate: (element: Element) => boolean): Element | undefined {
  if (Array.isArray(node)) {
    for (const child of node) { const match = find(child, predicate); if (match) return match; }
  }
  if (!isValidElement<Record<string, unknown>>(node)) return undefined;
  return predicate(node) ? node : find(node.props.children as ReactNode, predicate);
}
function control(node: ReactNode, id: string) { return find(node, (element) => element.props.id === id)!; }
const spandrel = { ...makeSpandrelDraft(7, "ceiling"), materialId: "spandrel", selectedColor: "White", widthM: "72", panelLengthM: "0.6",
  moulding: { materialId: "moulding", selectedColor: "Brown" } };
const materials = [spandrelMaterial({ allowedColors: ["White"] }), spandrelMaterial({ id: "wood", allowedColors: [] })];
const mouldings = [mouldingMaterial({ allowedColors: ["Brown", "Gray"] }), mouldingMaterial({ id: "plain", allowedColors: [] })];

it("clears only the switched panel's color while retaining dimensions and independent moulding selection", () => {
  const onChange = vi.fn();
  const fields = PanelTakeoffFields({ panel: spandrel, prefix: "panel", materials, issues: [], onChange });
  (control(fields, "panel-material").props.onChange as (id: string) => void)("wood");
  expect(onChange).toHaveBeenCalledWith({ ...spandrel, materialId: "wood", selectedColor: "" });
  expect(control(fields, "panel-color").props.options).toEqual([{ value: "White", label: "White" }]);
  (control(fields, "panel-width").props.onValueChange as (value: string) => void)("0.421");
  expect(onChange).toHaveBeenLastCalledWith({ ...spandrel, widthM: "0.421" });
  expect(control(fields, "panel-width").props.required).toBe(true);
  expect(control(fields, "panel-length").props.max).toBe(100);
});

it("selects optional mouldings, clears incompatible colors on switch, and removes the whole selection for No moulding", () => {
  const onChange = vi.fn();
  const props = { materials, mouldingMaterials: mouldings, takeoffs: [spandrel], onAdd: vi.fn(), onRemove: vi.fn(), onChange };
  const tree = SpandrelTakeoffEditor(props);
  const prefix = "spandrel-takeoff-ceiling";
  expect(control(tree, `${prefix}-moulding`).props.options).toContainEqual({ value: "none", label: "No moulding" });
  (control(tree, `${prefix}-moulding-color`).props.onChange as (color: string) => void)("Gray");
  expect(onChange).toHaveBeenLastCalledWith({ ...spandrel, moulding: { materialId: "moulding", selectedColor: "Gray" } });
  (control(tree, `${prefix}-moulding`).props.onChange as (id: string) => void)("plain");
  expect(onChange).toHaveBeenLastCalledWith({ ...spandrel, moulding: { materialId: "plain", selectedColor: "" } });
  (control(tree, `${prefix}-moulding`).props.onChange as (id: string) => void)("none");
  const changed = onChange.mock.calls.at(-1)![0];
  expect(changed).not.toHaveProperty("moulding");
  expect(changed.selectedColor).toBe("White");
  expect(find(SpandrelTakeoffEditor({ ...props, takeoffs: [changed] }), (element) => element.props.id === `${prefix}-moulding-color`)).toBeUndefined();
});

it("renders only catalog colors and offers all seven decking identities with nominal size and thickness", () => {
  const variants = STEEL_DECKING_VARIANTS.map((variant, index) => deckingMaterial({ ...variant, id: `variant-${index}` }));
  const panel = { ...makeDeckingDraft(1, "deck"), materialId: variants[0].id };
  const props = { panel, prefix: "deck", materials: variants, issues: [], onChange: vi.fn() };
  const tree = PanelTakeoffFields(props);
  const options = control(tree, "deck-material").props.options as { label: string }[];
  expect(options).toHaveLength(7);
  expect(options.map((option) => option.label)).toEqual(variants.map((variant) => `${variant.name} — ${variant.sku}`));
  expect(find(tree, (element) => element.props.id === "deck-color")).toBeUndefined();
  expect(find(PanelTakeoffFields({ ...props, materials: [{ ...variants[0], allowedColors: ["Blue"] }] }), (element) => element.props.id === "deck-color")).toBeDefined();
  const editor = DeckingTakeoffEditor({ materials: variants, takeoffs: [panel], onAdd: vi.fn(), onChange: vi.fn(), onRemove: vi.fn() });
  expect(find(editor, (element) => typeof element.props.id === "string" && /pitch|mode|moulding|count|extra/.test(element.props.id))).toBeUndefined();
});

it("routes indexed, payload-prefixed and material-based errors to the matching entry", () => {
  const errors = [
    { code: "INVALID_PANEL_DIMENSION", field: "spandrelTakeoffs[1].widthM", message: "Precision" },
    { code: "INVALID_PANEL_COLOR", field: "payload.spandrelTakeoffs[0].moulding.selectedColor", message: "Moulding color" },
    { code: "MATERIAL_UNAVAILABLE", field: "material", materialId: "moulding", message: "Unavailable" },
    { code: "INVALID_PANEL_COLOR", field: "deckingTakeoffs[0].selectedColor", message: "Deck color" },
  ];
  expect(panelEntryIssues(errors, spandrel, 0)).toEqual([errors[1], errors[2]]);
  expect(panelEntryIssues(errors, spandrel, 1)).toEqual([errors[0], errors[2]]);
  const tree = SpandrelTakeoffEditor({ materials, mouldingMaterials: mouldings, takeoffs: [spandrel], issues: errors, onAdd: vi.fn(), onChange: vi.fn(), onRemove: vi.fn() });
  expect(control(tree, "spandrel-takeoff-ceiling-moulding-color").props.feedback).toEqual({ "aria-invalid": true, "aria-describedby": "spandrel-takeoff-ceiling-errors" });
  const fields = find(tree, (element) => element.type === PanelTakeoffFields)!;
  const panelFields = PanelTakeoffFields(fields.props as unknown as Parameters<typeof PanelTakeoffFields>[0]);
  expect(control(panelFields, "spandrel-takeoff-ceiling-color").props.feedback).toMatchObject({ "aria-invalid": false });
});

it("exposes labeled removal and enforces the panel entry limit", () => {
  const onRemove = vi.fn();
  const tree = DeckingTakeoffEditor({ materials: [deckingMaterial()], takeoffs: Array.from({ length: 32 }, (_, i) => makeDeckingDraft(i + 1, `deck-${i}`)), onAdd: vi.fn(), onChange: vi.fn(), onRemove });
  const remove = find(tree, (element) => element.props["aria-label"] === "Remove Decking takeoff 2")!;
  (remove.props.onClick as (event: unknown) => void)({ currentTarget: { closest: () => null } });
  expect(onRemove).toHaveBeenCalledWith("deck-1");
  expect(find(tree, (element) => element.props.disabled === true)).toBeDefined();
});
