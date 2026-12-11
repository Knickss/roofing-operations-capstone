import { isValidElement, type ReactElement, type ReactNode } from "react";
import { expect, it, vi } from "vitest";
import { ManualAddOnEditor } from "./manual-add-on-editor";
import { estimatorMaterial } from "@/lib/estimator/test-fixtures";
import { Select } from "@/components/ui/select";
import { NumberInput } from "@/components/length-input";

type Element = ReactElement<Record<string, unknown>>;
function find(node: ReactNode, predicate: (element: Element) => boolean): Element | undefined {
  if (Array.isArray(node)) {
    for (const child of node) { const match = find(child, predicate); if (match) return match; }
  }
  if (!isValidElement<Record<string, unknown>>(node)) return undefined;
  return predicate(node) ? node : find(node.props.children as ReactNode, predicate);
}
function text(node: ReactNode): string {
  if (Array.isArray(node)) return node.map(text).join("");
  if (isValidElement<Record<string, unknown>>(node)) return text(node.props.children as ReactNode);
  return typeof node === "string" || typeof node === "number" ? String(node) : "";
}
const screw = estimatorMaterial({ id: "screw", name: "Screw", category: "HARDWARE", minimumSaleQuantity: 100 });
const box = estimatorMaterial({ id: "box", name: "Rivets", category: "HARDWARE", unitType: "BOX", minimumSaleQuantity: 25 });
const row = { id: "line", materialId: "", selectedColor: "", quantity: "1" };
const props = { materials: [screw, box], addOns: [row], onAdd: vi.fn(), onRemove: vi.fn(), onChange: vi.fn() };

it("initializes the first selection at its product minimum and switches products to their own minimum", () => {
  const onChange = vi.fn();
  const tree = ManualAddOnEditor({ ...props, onChange });
  const change = find(tree, (element) => element.type === Select)!.props.onValueChange as (value: string) => void;
  change("screw"); expect(onChange).toHaveBeenLastCalledWith({ ...row, materialId: "screw", quantity: "100" });
  change("box"); expect(onChange).toHaveBeenLastCalledWith({ ...row, materialId: "box", quantity: "25" });
});
it("allows a smaller new duplicate/color line when the product already exists", () => {
  const onChange = vi.fn();
  const tree = ManualAddOnEditor({ ...props, onChange, addOns: [row, { ...row, id: "existing", materialId: "screw", quantity: "100" }] });
  (find(tree, (element) => element.type === Select)!.props.onValueChange as (value: string) => void)("screw");
  expect(onChange).toHaveBeenCalledWith({ ...row, materialId: "screw", quantity: "1" });
});
it("opens invalid saved quantities unchanged, exposes the aggregate shortfall and keeps correction/removal available", () => {
  const onChange = vi.fn(), onRemove = vi.fn();
  const saved = { ...row, materialId: "screw", quantity: "2" };
  const tree = ManualAddOnEditor({ ...props, addOns: [saved], onChange, onRemove });
  expect(onChange).not.toHaveBeenCalled();
  expect(text(tree)).toContain("minimum 100 pieces; entered 2");
  const input = find(tree, (element) => element.type === NumberInput)!;
  expect(input.props).toMatchObject({ value: "2", min: "1", max: 10000 });
  (input.props.onValueChange as (value: string) => void)("101");
  expect(onChange).toHaveBeenCalledWith({ ...saved, quantity: "101" });
  (find(tree, (element) => element.props["aria-label"] === "Remove add-on 1")!.props.onClick as () => void)();
  expect(onRemove).toHaveBeenCalledWith("line");
});
it("includes calculated moulding pieces when showing aggregate requirements", () => {
  const tree = ManualAddOnEditor({ ...props, addOns: [{ ...row, materialId: "screw", quantity: "35" }], additionalLines: [{ materialId: "screw", quantity: 65 }] });
  expect(find(tree, (element) => element.props.role === "alert")).toBeUndefined();
});
