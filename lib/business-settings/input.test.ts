import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { parseBusinessSettings, validateLogo } from "./input";
import { DEFAULT_BUSINESS_SETTINGS, createBusinessDocumentSnapshot, resolveBusinessDocument } from "./types";

const input = () => ({ addressLines: [], phone: "", email: "", quotationTerms: [], paymentInstructions: "", receiptFooter: "",
  operatingDefaults: structuredClone(DEFAULT_BUSINESS_SETTINGS.operatingDefaults), expectedVersion: 0 });
const logo = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=";

describe("business settings input", () => {
  it("normalizes contact details and preserves multiline document text", () => {
    const { values } = parseBusinessSettings({ ...input(), email: " SALES@EXAMPLE.COM ", phone: " 0917 000 0000 ", paymentInstructions: "Bank transfer\r\nAccount: 123" });
    expect(values.email).toBe("sales@example.com");
    expect(values.phone).toBe("0917 000 0000");
    expect(values.paymentInstructions).toBe("Bank transfer\nAccount: 123");
  });

  it.each([
    { legalName: " " }, { tradeName: 5 }, { email: "broken@" }, { phone: "line\nbreak" },
    { addressLines: Array(7).fill("address") }, { addressLines: ["a".repeat(101)] },
    { quotationTerms: Array(9).fill("term") }, { quotationTerms: ["a".repeat(601)] },
    { receiptFooter: "a".repeat(501) }, { paymentInstructions: "a".repeat(2001) },
    { expectedVersion: -1 }, { expectedVersion: "0" }, { id: 2 }, { paymentDueDays: 15 }, { taxId: "123" }, { logoDataUrl: logo },
  ])("rejects invalid or unsupported fields: %j", (changes) => {
    expect(() => parseBusinessSettings({ ...input(), ...changes })).toThrow();
  });

  it("allows optional fields and document sections to be cleared", () => {
    expect(parseBusinessSettings({ ...input(), quotationTerms: [], receiptFooter: "" }).values.quotationTerms).toEqual([]);
  });

  it.each(["https://example.com/logo.png", "data:image/svg+xml;base64,PHN2Zz4=", "data:image/png;base64,aGVsbG8=", `data:image/jpeg;base64,${logo.split(",")[1]}`])("rejects external, active, or mismatched images", (value) => {
    expect(() => validateLogo(value)).toThrow();
  });
});

describe("business document snapshots", () => {
  it("keeps issued terms separate from later edits and excludes settings metadata", () => {
    const settings = { ...structuredClone(DEFAULT_BUSINESS_SETTINGS), version: 9, updatedAt: "2026-10-04" };
    const snapshot = createBusinessDocumentSnapshot(settings);
    settings.quotationTerms[0] = "Changed terms";
    settings.addressLines.push("New address");
    expect(snapshot.quotationTerms[0]).not.toBe("Changed terms");
    expect(snapshot.addressLines).toEqual([]);
    expect(snapshot.version).toBe(1);
    expect(snapshot).not.toHaveProperty("updatedAt");
  });

  it("uses the original defaults for legacy documents and saved details for new documents", () => {
    const snapshot = createBusinessDocumentSnapshot({ ...DEFAULT_BUSINESS_SETTINGS, legalName: "Original issuer", quotationTerms: ["Original terms"] });
    expect(resolveBusinessDocument(snapshot)).toEqual(snapshot);
    expect(resolveBusinessDocument(null).legalName).toBe(DEFAULT_BUSINESS_SETTINGS.legalName);
    expect(resolveBusinessDocument({ version: 20 }).quotationTerms).toEqual(DEFAULT_BUSINESS_SETTINGS.quotationTerms);
  });
});
