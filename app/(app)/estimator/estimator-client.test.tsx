import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { isValidElement, type ReactElement, type ReactNode } from "react";
import { DEFAULT_USER_PREFERENCES } from "@/lib/user-preferences";
import { estimatorMaterial, spandrelMaterial, mouldingMaterial, deckingMaterial } from "@/lib/estimator/test-fixtures";
import { EstimatorClient } from "./estimator-client";
import { createEstimatorDraft, getEstimatorDraftSnapshot, saveEstimatorDraft, LEGACY_ESTIMATOR_DRAFT_STORAGE_KEY } from "./estimator-draft";
import { makeRoofDraft, makeSpandrelDraft, makeDeckingDraft, type RoofDraft, type SpandrelDraft, type DeckingDraft } from "./estimator-form";
import { toast } from "sonner";

const hooks = vi.hoisted(() => ({ state: [] as unknown[], index: 0, replace: vi.fn(), push: vi.fn(), redirectToDrafts: false, pitch: 15, lengthMode: "HORIZONTAL_RUN" as "HORIZONTAL_RUN" | "SLOPE_LENGTH" }));
vi.mock("react", async (importOriginal) => ({
  ...await importOriginal<typeof import("react")>(),
  useState<T>(initial: T) {
    const index = hooks.index++;
    if (index >= hooks.state.length) hooks.state[index] = initial;
    return [hooks.state[index] as T, (next: T | ((previous: T) => T)) => {
      hooks.state[index] = typeof next === "function" ? (next as (previous: T) => T)(hooks.state[index] as T) : next;
    }];
  },
  useMemo<T>(calculate: () => T) { return calculate(); },
  useRef<T>(initial: T) {
    const index = hooks.index++;
    if (index >= hooks.state.length) hooks.state[index] = { current: initial };
    return hooks.state[index] as { current: T };
  },
  useCallback<T>(callback: T) { return callback; },
  useEffect() {},
  useSyncExternalStore<T>(_subscribe: unknown, snapshot: () => T) { return snapshot(); },
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: hooks.replace, push: hooks.push }) }));
vi.mock("@/components/user-preferences-provider", () => ({ useUserPreferences: () => ({ ...DEFAULT_USER_PREFERENCES, estimatorRedirectToDrafts: hooks.redirectToDrafts, estimatorPitchDegrees: hooks.pitch, estimatorLengthMode: hooks.lengthMode }) }));
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }));

const material = estimatorMaterial({ id: "roof", unitType: "METER", category: "ROOFING", effectiveCoverage: 1, ffdEligible: false, allowedColors: [] });
const draft = createEstimatorDraft({ clientName: "Bob", clientPhone: "09123456789",
  roofTakeoffs: [{ ...makeRoofDraft(1, "roof-1"), materialId: "roof", widthM: "1", lengthM: "1" }],
  runs: [], addOns: [], contingencies: {}, nextRoofNumber: 2,
});
type Props = Parameters<typeof EstimatorClient>[0];
type Element = ReactElement<Record<string, unknown>>;
type SummaryProps = {
  onCalculate: () => Promise<void>;
  onSaveDraft: () => Promise<void>;
  isServerBound: boolean;
  canSaveDraft: boolean;
  preview: unknown;
  requestError: string;
  isPreviewCurrent: boolean;
};

// Inspect the component's JSX without executing third-party UI components.
function find(node: ReactNode, predicate: (element: Element) => boolean): Element | undefined {
  if (Array.isArray(node)) {
    for (const child of node) {
      const match = find(child, predicate);
      if (match) return match;
    }
  }
  if (!isValidElement<Record<string, unknown>>(node)) return undefined;
  return predicate(node) ? node : find(node.props.children as ReactNode, predicate);
}
function render(props: Partial<Props> = {}) {
  hooks.index = 0;
  return EstimatorClient({ materials: [material], ...props });
}
function summary(tree: ReactNode) {
  const element = find(tree, (element) => typeof element.type === "function" && element.type.name === "EstimateSummary")!;
  return {
    props: element.props as unknown as SummaryProps,
    tree: (element.type as (props: typeof element.props) => ReactNode)(element.props),
  };
}
function inputValue(tree: ReactNode, id: string) {
  return find(tree, (element) => element.props.id === id)?.props.value;
}
function editName(tree: ReactNode, name: string) {
  const input = find(tree, (element) => element.props.id === "client-name")!;
  (input.props.onChange as (event: { target: { value: string } }) => void)({ target: { value: name } });
}
function buttonText(node: ReactNode): string {
  if (typeof node === "string") return node;
  if (Array.isArray(node)) return node.map(buttonText).join("");
  return isValidElement<{ children?: ReactNode }>(node) ? buttonText(node.props.children) : "";
}
function discardButton(tree: ReactNode) {
  return find(summary(tree).tree, (element) => buttonText(element.props.children as ReactNode) === "Discard changes");
}
function discardDialog(tree: ReactNode) {
  return find(tree, (element) => element.props.title === "Discard unsaved changes?")!;
}

beforeEach(() => {
  hooks.state = []; hooks.index = 0; hooks.replace.mockReset(); hooks.push.mockReset(); vi.mocked(toast.success).mockClear();
  hooks.redirectToDrafts = false; hooks.pitch = 15; hooks.lengthMode = "HORIZONTAL_RUN";
  const values = new Map<string, string>();
  vi.stubGlobal("window", { addEventListener: vi.fn(), localStorage: {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
    removeItem: (key: string) => values.delete(key),
  } });
});
afterEach(() => vi.unstubAllGlobals());

it.each([false, true])("opens the persisted draft from the save toast after clearing the estimator (redirect: %s)", async (redirect) => {
  hooks.redirectToDrafts = redirect;
  saveEstimatorDraft(draft);
  vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(Response.json({ totals: { totalAmount: 100 } }))
    .mockResolvedValueOnce(Response.json({ id: "specific-saved-draft", updatedAt: "2026-11-06T00:00:00Z" })));
  await summary(render()).props.onCalculate();
  await summary(render()).props.onSaveDraft();
  expect(getEstimatorDraftSnapshot()).toBeNull();
  expect(inputValue(render(), "client-name")).toBe("");
  const [message, options] = vi.mocked(toast.success).mock.calls.at(-1)!;
  expect(message).toBe("Draft saved.");
  const action = options?.action;
  expect(action).toMatchObject({ label: "Preview" });
  if (typeof action === "object" && action !== null && "onClick" in action) action.onClick({} as Parameters<typeof action.onClick>[0]);
  expect(hooks.push).toHaveBeenCalledWith("/quotations?view=drafts&draftId=specific-saved-draft");
  expect(hooks.replace).toHaveBeenCalledWith(redirect ? "/quotations?view=drafts" : "/estimator", { scroll: false });
});

it.each([false, true])("preserves restored panel arrays and numbering during client edits and recalculation (editing: %s)", async (editing) => {
  const panels = createEstimatorDraft({ ...draft, roofTakeoffs: [],
    spandrelTakeoffs: [{ ...makeSpandrelDraft(7, "ceiling"), materialId: "spandrel", widthM: "72", panelLengthM: "0.6",
      moulding: { materialId: "moulding", selectedColor: "" } }],
    deckingTakeoffs: [{ ...makeDeckingDraft(3, "deck"), materialId: "decking", widthM: "10", panelLengthM: "6" }],
  });
  const props = { materials: [spandrelMaterial(), mouldingMaterial(), deckingMaterial()],
    ...(editing ? { serverDraft: panels, serverDraftId: "panel-draft" } : {}) };
  if (!editing) saveEstimatorDraft(panels);
  editName(render(props), "Edited customer");
  if (!editing) expect(getEstimatorDraftSnapshot()).toEqual({ ...panels, clientName: "Edited customer" });
  const request = vi.fn().mockResolvedValueOnce(Response.json({ totals: { totalAmount: 100 } }))
    .mockResolvedValueOnce(Response.json({ error: "Retain draft" }, { status: 500 }));
  vi.stubGlobal("fetch", request);
  await summary(render(props)).props.onCalculate();
  await summary(render(props)).props.onSaveDraft();
  expect(JSON.parse(request.mock.calls[0][1].body)).toMatchObject({ roofTakeoffs: [],
    spandrelTakeoffs: [{ kind: "SPANDREL", id: "ceiling", widthM: 72, panelLengthM: 0.6, moulding: { materialId: "moulding" } }],
    deckingTakeoffs: [{ kind: "DECKING", id: "deck", widthM: 10, panelLengthM: 6 }],
  });
  expect(JSON.parse(request.mock.calls[1][1].body).payload).toEqual({ ...panels, clientName: "Edited customer" });
});

it.each([false, true])("opens Drafts after a successful save when enabled (editing: %s)", async (editing) => {
  hooks.redirectToDrafts = true;
  const props = editing ? { serverDraft: draft, serverDraftId: "saved-draft", serverDraftUpdatedAt: "2026-10-06T00:00:00Z" } : {};
  if (!editing) saveEstimatorDraft(draft);
  else editName(render(props), "Updated client");
  vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(Response.json({ totals: { totalAmount: 100 } }))
    .mockResolvedValueOnce(Response.json({ id: "saved-draft", updatedAt: "2026-10-07T00:00:00Z" })));
  await summary(render(props)).props.onCalculate();
  await summary(render(props)).props.onSaveDraft();
  expect(hooks.replace).toHaveBeenCalledWith("/quotations?view=drafts", { scroll: false });
  expect(getEstimatorDraftSnapshot()).toBeNull();
  expect(inputValue(render(props), "client-name")).toBe("");
});

it("keeps inputs and does not redirect when saving fails with redirection enabled", async () => {
  hooks.redirectToDrafts = true;
  saveEstimatorDraft(draft);
  vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(Response.json({ totals: { totalAmount: 100 } }))
    .mockResolvedValueOnce(Response.json({ error: "Unable to save" }, { status: 500 })));
  await summary(render()).props.onCalculate();
  await summary(render()).props.onSaveDraft();
  expect(hooks.replace).not.toHaveBeenCalled();
  expect(inputValue(render(), "client-name")).toBe("Bob");
});

it("clears a new estimate only after a successful save and makes the next estimate a new draft", async () => {
  saveEstimatorDraft(draft);
  const request = vi.fn().mockResolvedValueOnce(Response.json({ totals: { totalAmount: 100 } }))
    .mockResolvedValueOnce(Response.json({ id: "saved-draft", updatedAt: "2026-10-06T00:00:00Z" }));
  vi.stubGlobal("fetch", request);
  await summary(render()).props.onCalculate();
  await summary(render()).props.onSaveDraft();
  expect(request.mock.calls[1][0]).toBe("/api/quotation-drafts");
  expect(request.mock.calls[1][1].method).toBe("POST");
  expect(JSON.parse(request.mock.calls[1][1].body).payload.clientPhone).toBe("09123456789");
  expect(getEstimatorDraftSnapshot()).toBeNull();
  expect(inputValue(render(), "client-name")).toBe("");
  expect(inputValue(render(), "client-phone")).toBe("");
  expect(summary(render()).props).toMatchObject({ preview: null, isServerBound: false, canSaveDraft: false });
  expect(hooks.replace).toHaveBeenCalledWith("/estimator", { scroll: false });

  saveEstimatorDraft({ ...draft, clientName: "Next customer" });
  request.mockResolvedValueOnce(Response.json({ totals: { totalAmount: 100 } }))
    .mockResolvedValueOnce(Response.json({ id: "next-draft" }));
  await summary(render()).props.onCalculate();
  await summary(render()).props.onSaveDraft();
  expect(request.mock.calls[3][1].method).toBe("POST");
});

it("loads saved inputs for editing, removes discard/reset controls, and clears after saving the edit", async () => {
  const props = { serverDraft: draft, serverDraftId: "saved-draft", serverDraftUpdatedAt: "2026-10-06T00:00:00Z" };
  expect(inputValue(render(props), "client-name")).toBe("Bob");
  const controls = buttonText(summary(render(props)).tree);
  expect(controls).not.toContain("Discard draft");
  expect(controls).not.toContain("Reset");
  editName(render(props), "Updated Bob");
  const request = vi.fn().mockResolvedValueOnce(Response.json({ totals: { totalAmount: 100 } }))
    .mockResolvedValueOnce(Response.json({ id: "saved-draft", updatedAt: "2026-10-06T01:00:00Z" }));
  vi.stubGlobal("fetch", request);
  await summary(render(props)).props.onCalculate();
  await summary(render(props)).props.onSaveDraft();
  expect(request.mock.calls[1][0]).toBe("/api/quotation-drafts/saved-draft");
  expect(request.mock.calls[1][1].method).toBe("PUT");
  expect(JSON.parse(request.mock.calls[1][1].body)).toMatchObject({ payload: { clientName: "Updated Bob" }, expectedUpdatedAt: props.serverDraftUpdatedAt });
  expect(inputValue(render(props), "client-name")).toBe("");
  expect(summary(render(props)).props.preview).toBeNull();
  expect(hooks.replace).toHaveBeenCalledWith("/estimator", { scroll: false });
});

it.each([false, true])("retains inputs and the preview after a failed save (editing: %s)", async (editing) => {
  const props = editing ? { serverDraft: draft, serverDraftId: "saved-draft" } : {};
  if (editing) editName(render(props), "Updated Bob");
  else saveEstimatorDraft(draft);
  const request = vi.fn().mockResolvedValueOnce(Response.json({ totals: { totalAmount: 100 } }))
    .mockResolvedValueOnce(Response.json({ error: "Unable to save draft." }, { status: 500 }));
  vi.stubGlobal("fetch", request);
  await summary(render(props)).props.onCalculate();
  await summary(render(props)).props.onSaveDraft();
  expect(inputValue(render(props), "client-name")).toBe(editing ? "Updated Bob" : "Bob");
  expect(summary(render(props)).props.preview).not.toBeNull();
  expect(summary(render(props)).props.requestError).toBe("Unable to save draft.");
  expect(hooks.replace).not.toHaveBeenCalled();
});

it("locks the estimate inputs while saving so later changes are not silently cleared", async () => {
  saveEstimatorDraft(draft);
  let completeSave!: (response: Response) => void;
  const request = vi.fn().mockResolvedValueOnce(Response.json({ totals: { totalAmount: 100 } }))
    .mockReturnValueOnce(new Promise<Response>((resolve) => { completeSave = resolve; }));
  vi.stubGlobal("fetch", request);
  await summary(render()).props.onCalculate();
  const pending = summary(render()).props.onSaveDraft();
  expect(find(render(), (element) => element.type === "fieldset" && element.props.disabled === true)).toBeDefined();
  completeSave(Response.json({ id: "saved-draft" }));
  await pending;
  expect(find(render(), (element) => element.type === "fieldset" && element.props.disabled === true)).toBeUndefined();
});

it("shows discard immediately after editing and hides it again when the saved value is restored", () => {
  const props = { serverDraft: draft, serverDraftId: "saved-draft" };
  expect(discardButton(render(props))).toBeUndefined();
  editName(render(props), "Updated Bob");
  expect(summary(render(props)).props.preview).toBeNull();
  expect(discardButton(render(props))).toBeDefined();
  expect(discardButton(render(props))!.props.disabled).toBe(false);
  editName(render(props), "Bob");
  expect(discardButton(render(props))).toBeUndefined();
});

it.each(["mobile", "measurement", "removed roof"])("allows discarding %s changes before calculation, even if inputs are incomplete", (field) => {
  const props = { serverDraft: draft, serverDraftId: "saved-draft" };
  const tree = render(props);
  if (field === "mobile") {
    const input = find(tree, (element) => element.props.id === "client-phone")!;
    (input.props.onChange as (event: { target: { value: string } }) => void)({ target: { value: "" } });
  } else {
    const editor = find(tree, (element) => typeof element.type === "function" && element.type.name === "RoofTakeoffEditor")!;
    if (field === "measurement") {
      (editor.props.onChange as (roof: RoofDraft) => void)({ ...draft.roofTakeoffs[0], widthM: "" });
    } else {
      (editor.props.onRemove as (id: string) => void)(draft.roofTakeoffs[0].id);
    }
  }
  expect(summary(render(props)).props.preview).toBeNull();
  expect(discardButton(render(props))!.props.disabled).toBe(false);
});

it.each([
  { widthM: "500.001" },
  { lengthM: "100.001", lengthMode: "SLOPE_LENGTH" as const },
  { lengthM: "100", pitchDegrees: "15", lengthMode: "HORIZONTAL_RUN" as const },
])("reports oversized roofing locally and preserves a saved draft's discard action: %j", async (override) => {
  const props = { serverDraft: draft, serverDraftId: "saved-draft" };
  const request = vi.fn();
  vi.stubGlobal("fetch", request);
  const editor = find(render(props), (element) => typeof element.type === "function" && element.type.name === "RoofTakeoffEditor")!;
  (editor.props.onChange as (roof: RoofDraft) => void)({ ...draft.roofTakeoffs[0], ...override });
  await summary(render(props)).props.onCalculate();
  expect(request).not.toHaveBeenCalled();
  const feedback = buttonText(summary(render(props)).tree);
  expect(feedback).toContain(override.widthM ? "500 m" : "100 m");
  expect(discardButton(render(props))!.props.disabled).toBe(false);
});

it("requires confirmation, keeps edits when cancelled, and returns to Drafts without a database request when confirmed", () => {
  const props = { serverDraft: draft, serverDraftId: "saved-draft" };
  const request = vi.fn();
  vi.stubGlobal("fetch", request);
  saveEstimatorDraft({ ...draft, clientName: "Separate new estimate" });
  editName(render(props), "Updated Bob");
  (discardButton(render(props))!.props.onClick as () => void)();
  expect(discardDialog(render(props)).props.open).toBe(true);
  expect(hooks.replace).not.toHaveBeenCalled();
  (discardDialog(render(props)).props.onOpenChange as (open: boolean) => void)(false);
  expect(discardDialog(render(props)).props.open).toBe(false);
  expect(inputValue(render(props), "client-name")).toBe("Updated Bob");
  expect(discardButton(render(props))).toBeDefined();

  (discardButton(render(props))!.props.onClick as () => void)();
  (discardDialog(render(props)).props.onConfirm as () => void)();
  expect(hooks.replace).toHaveBeenCalledWith("/quotations?view=drafts");
  expect(inputValue(render(props), "client-name")).toBe("Bob");
  expect(props.serverDraft).toEqual(draft);
  expect(getEstimatorDraftSnapshot()?.clientName).toBe("Separate new estimate");
  expect(request).not.toHaveBeenCalled();
});

it("keeps Reset for a new estimate without showing Discard changes", () => {
  saveEstimatorDraft(draft);
  expect(discardButton(render())).toBeUndefined();
  expect(buttonText(summary(render()).tree)).toContain("Reset");
});

it("uses personal defaults for new roofs while preserving the measurements already in a draft", () => {
  hooks.pitch = 22.5; hooks.lengthMode = "SLOPE_LENGTH";
  saveEstimatorDraft(draft);
  const editor = find(render(), (element) => typeof element.type === "function" && element.type.name === "RoofTakeoffEditor")!;
  (editor.props.onAdd as () => void)();
  const saved = getEstimatorDraftSnapshot()!;
  expect(saved.roofTakeoffs[0]).toEqual(draft.roofTakeoffs[0]);
  expect(saved.roofTakeoffs[1]).toMatchObject({ pitchDegrees: "22.5", lengthMode: "SLOPE_LENGTH" });
});

it.each([false, true])("preserves unfinished inputs when refreshed server data changes (draft missing: %s)", (missing) => {
  const props = { serverDraft: draft, serverDraftId: "saved-draft", serverDraftUpdatedAt: "2026-10-06T00:00:00Z" };
  editName(render(props), "Unfinished customer");
  const editor = find(render(props), (element) => typeof element.type === "function" && element.type.name === "RoofTakeoffEditor")!;
  (editor.props.onChange as (roof: RoofDraft) => void)({ ...draft.roofTakeoffs[0], widthM: "2.5" });

  const refreshedMaterial = { ...material, unitPrice: material.unitPrice + 10 };
  const refreshed = render({
    materials: [refreshedMaterial],
    serverDraft: missing ? null : { ...draft, clientName: "Changed on the server" },
    serverDraftId: missing ? null : props.serverDraftId,
    serverDraftUpdatedAt: missing ? null : "2026-10-06T01:00:00Z",
    draftMissing: missing,
  });
  expect(inputValue(refreshed, "client-name")).toBe("Unfinished customer");
  expect(inputValue(refreshed, "client-phone")).toBe(draft.clientPhone);
  const refreshedEditor = find(refreshed, (element) => typeof element.type === "function" && element.type.name === "RoofTakeoffEditor")!;
  expect(refreshedEditor.props.roofTakeoffs).toEqual([{ ...draft.roofTakeoffs[0], widthM: "2.5" }]);
  expect(refreshedEditor.props.materials).toEqual([refreshedMaterial]);
  expect(hooks.replace).not.toHaveBeenCalled();
});

function panelEditor(tree: ReactNode, kind: "SPANDREL" | "DECKING") {
  return find(tree, (element) => typeof element.type === "function" && element.type.name === (kind === "SPANDREL" ? "SpandrelTakeoffEditor" : "DeckingTakeoffEditor"))!;
}
const panelMaterials = [spandrelMaterial(), mouldingMaterial(), deckingMaterial()];

it.each(["SPANDREL", "DECKING"] as const)("opens a fresh %s-only catalog and calculates/saves without adding a blank roof", async (kind) => {
  const props = { materials: [kind === "SPANDREL" ? spandrelMaterial() : deckingMaterial()] };
  saveEstimatorDraft(createEstimatorDraft({ ...draft, roofTakeoffs: [] }));
  const editor = panelEditor(render(props), kind);
  expect(editor).toBeDefined();
  (editor.props.onAdd as () => void)();
  const row = (panelEditor(render(props), kind).props.takeoffs as (SpandrelDraft | DeckingDraft)[])[0];
  (panelEditor(render(props), kind).props.onChange as (row: SpandrelDraft | DeckingDraft) => void)({ ...row,
    materialId: props.materials[0].id, widthM: kind === "SPANDREL" ? "72" : "10", panelLengthM: kind === "SPANDREL" ? "0.600" : "6" });
  const request = vi.fn().mockResolvedValueOnce(Response.json({ totals: { totalAmount: 100 } }))
    .mockResolvedValueOnce(Response.json({ id: "new-panel-draft" }));
  vi.stubGlobal("fetch", request);
  await summary(render(props)).props.onCalculate();
  expect(summary(render(props)).props.canSaveDraft).toBe(true);
  await summary(render(props)).props.onSaveDraft();
  const calculation = JSON.parse(request.mock.calls[0][1].body);
  expect(calculation.roofTakeoffs).toEqual([]);
  expect(calculation.fixedRuns).toEqual([]);
  const key = kind === "SPANDREL" ? "spandrelTakeoffs" : "deckingTakeoffs";
  expect(calculation[key][0]).toMatchObject({ kind, widthM: kind === "SPANDREL" ? 72 : 10 });
  expect(JSON.parse(request.mock.calls[1][1].body).payload[key][0].id).toBe(row.id);
  expect(getEstimatorDraftSnapshot()).toBeNull();
});

it.each([false, true])("restores both panel editors, retains IDs and numbering after deletion/addition, and compares edits (server: %s)", (server) => {
  const panels = createEstimatorDraft({ ...draft, roofTakeoffs: [],
    spandrelTakeoffs: [{ ...makeSpandrelDraft(7, "ceiling"), materialId: "spandrel", widthM: "72.000", panelLengthM: "0.600", moulding: { materialId: "moulding", selectedColor: "" } }],
    deckingTakeoffs: [{ ...makeDeckingDraft(3, "deck"), materialId: "decking", widthM: "10", panelLengthM: "6" }],
  });
  const props = { materials: panelMaterials, ...(server ? { serverDraft: panels, serverDraftId: "panels" } : {}) };
  if (!server) saveEstimatorDraft(panels);
  expect(panelEditor(render(props), "SPANDREL").props.takeoffs).toEqual(panels.spandrelTakeoffs);
  expect(panelEditor(render(props), "DECKING").props.takeoffs).toEqual(panels.deckingTakeoffs);
  (panelEditor(render(props), "SPANDREL").props.onRemove as (id: string) => void)("ceiling");
  (panelEditor(render(props), "SPANDREL").props.onAdd as () => void)();
  const next = panelEditor(render(props), "SPANDREL").props.takeoffs as SpandrelDraft[];
  expect(next).toHaveLength(1);
  expect(next[0]).toMatchObject({ label: "Spandrel takeoff 8", materialId: "", selectedColor: "" });
  expect(next[0].id).not.toBe("ceiling");
  expect(panelEditor(render(props), "DECKING").props.takeoffs).toEqual(panels.deckingTakeoffs);
  if (server) expect(discardButton(render(props))).toBeDefined();
  else expect(getEstimatorDraftSnapshot()?.nextSpandrelNumber).toBe(9);
});

it.each(["panel", "color", "moulding", "moulding color", "remove spandrel", "deck", "remove deck"])("invalidates a current preview after %s edits", async (change) => {
  const panels = createEstimatorDraft({ ...draft, roofTakeoffs: [],
    spandrelTakeoffs: [{ ...makeSpandrelDraft(1, "ceiling"), materialId: "spandrel", widthM: "72", panelLengthM: "0.6" }],
    deckingTakeoffs: [{ ...makeDeckingDraft(1, "deck"), materialId: "decking", widthM: "10", panelLengthM: "6" }],
  });
  saveEstimatorDraft(panels);
  const props = { materials: panelMaterials };
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({ totals: { totalAmount: 100 } })));
  await summary(render(props)).props.onCalculate();
  expect(summary(render(props)).props.canSaveDraft).toBe(true);
  const editor = panelEditor(render(props), change.includes("deck") ? "DECKING" : "SPANDREL");
  if (change.startsWith("remove")) (editor.props.onRemove as (id: string) => void)(change.includes("deck") ? "deck" : "ceiling");
  else {
    const row = change === "deck" ? panels.deckingTakeoffs[0] : panels.spandrelTakeoffs[0];
    const patch = change === "panel" || change === "deck" ? { widthM: "73" }
      : change === "color" ? { selectedColor: "White" }
      : { moulding: { materialId: "moulding", selectedColor: change === "moulding color" ? "Brown" : "" } };
    (editor.props.onChange as (panel: SpandrelDraft | DeckingDraft) => void)({ ...row, ...patch });
  }
  expect(summary(render(props)).props).toMatchObject({ isPreviewCurrent: false, canSaveDraft: false });
});

it.each(["0.6001", "0", "100.001"])("shows panel precision/bounds validation at the entry and avoids a request: %s", async (panelLengthM) => {
  saveEstimatorDraft(createEstimatorDraft({ ...draft, roofTakeoffs: [], spandrelTakeoffs: [
    { ...makeSpandrelDraft(1, "ceiling"), materialId: "spandrel", widthM: "72", panelLengthM },
  ] }));
  const props = { materials: panelMaterials };
  const request = vi.fn(); vi.stubGlobal("fetch", request);
  await summary(render(props)).props.onCalculate();
  expect(request).not.toHaveBeenCalled();
  expect(panelEditor(render(props), "SPANDREL").props.issues).toContainEqual(expect.objectContaining({ field: "spandrelTakeoffs[0].panelLengthM" }));
});

it("forwards server validation to the panel editor after calculate or save fails", async () => {
  saveEstimatorDraft(createEstimatorDraft({ ...draft, roofTakeoffs: [], spandrelTakeoffs: [
    { ...makeSpandrelDraft(1, "ceiling"), materialId: "spandrel", widthM: "72", panelLengthM: "0.6" },
  ] }));
  const props = { materials: panelMaterials };
  const issue = { code: "INVALID_PANEL_COLOR", field: "spandrelTakeoffs[0].selectedColor", message: "Catalog color changed" };
  vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(Response.json({ error: "Recheck selection", issues: [issue] }, { status: 400 }))
    .mockResolvedValueOnce(Response.json({ totals: { totalAmount: 100 } }))
    .mockResolvedValueOnce(Response.json({ error: "Recheck selection", issues: [issue] }, { status: 400 })));
  await summary(render(props)).props.onCalculate();
  expect(panelEditor(render(props), "SPANDREL").props.issues).toEqual([issue]);
  await summary(render(props)).props.onCalculate();
  await summary(render(props)).props.onSaveDraft();
  expect(panelEditor(render(props), "SPANDREL").props.issues).toEqual([issue]);
  expect(getEstimatorDraftSnapshot()?.spandrelTakeoffs).toHaveLength(1);
});

it("ignores old row-index validation when a panel was removed during calculation", async () => {
  saveEstimatorDraft(createEstimatorDraft({ ...draft, roofTakeoffs: [], spandrelTakeoffs: [
    { ...makeSpandrelDraft(1, "ceiling"), materialId: "spandrel", widthM: "72", panelLengthM: "0.6" },
  ] }));
  const props = { materials: panelMaterials };
  let finish!: (response: Response) => void;
  vi.stubGlobal("fetch", vi.fn().mockReturnValue(new Promise<Response>((resolve) => { finish = resolve; })));
  const pending = summary(render(props)).props.onCalculate();
  (panelEditor(render(props), "SPANDREL").props.onRemove as (id: string) => void)("ceiling");
  finish(Response.json({ error: "Old selection", issues: [{ code: "INVALID_PANEL_COLOR", field: "spandrelTakeoffs[0].selectedColor", message: "Old color" }] }, { status: 400 }));
  await pending;
  expect(panelEditor(render(props), "SPANDREL").props.issues).toEqual([]);
  expect(summary(render(props)).props.requestError).toBe("");
});

it("resets all new entries, optional mouldings, preview and counters", async () => {
  saveEstimatorDraft(createEstimatorDraft({ ...draft, spandrelTakeoffs: [{ ...makeSpandrelDraft(9, "ceiling"), moulding: { materialId: "moulding", selectedColor: "White" } }], deckingTakeoffs: [makeDeckingDraft(5, "deck")] }));
  const props = { materials: panelMaterials };
  const dialog = find(render(props), (element) => element.props.title === "Reset this estimate?")!;
  (dialog.props.onConfirm as () => void)();
  expect(getEstimatorDraftSnapshot()).toBeNull();
  expect(panelEditor(render(props), "SPANDREL").props.takeoffs).toEqual([]);
  expect(panelEditor(render(props), "DECKING").props.takeoffs).toEqual([]);
  expect(summary(render(props)).props.preview).toBeNull();
  (panelEditor(render(props), "SPANDREL").props.onAdd as () => void)();
  (panelEditor(render(props), "DECKING").props.onAdd as () => void)();
  expect(getEstimatorDraftSnapshot()?.spandrelTakeoffs[0].label).toBe("Spandrel takeoff 1");
  expect(getEstimatorDraftSnapshot()?.deckingTakeoffs[0].label).toBe("Decking takeoff 1");
});

it("upgrades a legacy draft in the editor and retains its roofing fields when a panel is added", () => {
  const { spandrelTakeoffs, deckingTakeoffs, nextSpandrelNumber, nextDeckingNumber, ...legacy } = draft;
  void [spandrelTakeoffs, deckingTakeoffs, nextSpandrelNumber, nextDeckingNumber];
  window.localStorage.setItem(LEGACY_ESTIMATOR_DRAFT_STORAGE_KEY, JSON.stringify({ ...legacy, version: 1 }));
  const props = { materials: [material, ...panelMaterials] };
  expect(panelEditor(render(props), "SPANDREL").props.takeoffs).toEqual([]);
  (panelEditor(render(props), "SPANDREL").props.onAdd as () => void)();
  expect(getEstimatorDraftSnapshot()?.roofTakeoffs).toEqual(draft.roofTakeoffs);
  expect(getEstimatorDraftSnapshot()?.version).toBe(2);
  expect(window.localStorage.getItem(LEGACY_ESTIMATOR_DRAFT_STORAGE_KEY)).toBeNull();
});
