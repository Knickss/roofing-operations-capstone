import "server-only";
import { BUSINESS_SETTINGS_LIMITS as limits, type EditableBusinessSettings } from "./types";
import { BusinessRuleValidationError, parseBusinessRules } from "./rules";

export class BusinessSettingsError extends Error {
  constructor(message: string, readonly status = 400, readonly field?: string) { super(message); }
}

function plainText(value: unknown, field: string, maximum: number, required = false, multiline = false): string {
  if (typeof value !== "string") throw new BusinessSettingsError("Enter a text value.", 400, field);
  const text = value.replace(/\r\n?/g, "\n").trim();
  const forbidden = multiline ? /[\u0000-\u0009\u000b-\u001f\u007f]/u : /[\u0000-\u001f\u007f]/u;
  if (text.length > maximum || forbidden.test(text) || (required && !text)) {
    throw new BusinessSettingsError(`${required ? "Enter a value using" : "Use"} at most ${maximum} characters.`, 400, field);
  }
  return text;
}

function textLines(value: unknown, field: string, maximum: number, lineMaximum: number): string[] {
  if (!Array.isArray(value) || value.length > maximum) throw new BusinessSettingsError(`Use at most ${maximum} lines.`, 400, field);
  return value.map((line) => plainText(line, field, lineMaximum, true));
}

// Embedded raster images avoid remote image fetching and keep old logos printable.
export function validateLogo(value: unknown): string | null {
  if (value === null) return null;
  if (typeof value !== "string" || value.length > Math.ceil(limits.logoBytes / 3) * 4 + 30) {
    throw new BusinessSettingsError("Choose a PNG or JPEG logo up to 200 KB.", 400, "logoDataUrl");
  }
  const match = /^data:image\/(png|jpeg);base64,([A-Za-z0-9+/]+={0,2})$/.exec(value);
  if (!match) throw new BusinessSettingsError("Choose a PNG or JPEG logo.", 400, "logoDataUrl");
  const bytes = Buffer.from(match[2], "base64");
  const isPng = bytes.length >= 45 && bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])) &&
    bytes.toString("ascii", 12, 16) === "IHDR" && bytes.toString("ascii", bytes.length - 8, bytes.length - 4) === "IEND";
  const isJpeg = bytes.length >= 20 && bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255 &&
    bytes[bytes.length - 2] === 255 && bytes[bytes.length - 1] === 217;
  if (!bytes.length || bytes.length > limits.logoBytes || bytes.toString("base64") !== match[2] ||
      !(match[1] === "png" ? isPng : isJpeg)) {
    throw new BusinessSettingsError("Choose a valid PNG or JPEG logo up to 200 KB.", 400, "logoDataUrl");
  }
  return value;
}

export function parseBusinessSettings(input: unknown): { values: EditableBusinessSettings; expectedVersion: number } {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new BusinessSettingsError("Use a settings object.");
  const body = input as Record<string, unknown>;
  const fields = ["addressLines", "phone", "email", "quotationTerms", "paymentInstructions", "receiptFooter", "operatingDefaults", "expectedVersion"];
  if (Object.keys(body).some((key) => !fields.includes(key))) throw new BusinessSettingsError("Unsupported settings field.");
  if (!Number.isSafeInteger(body.expectedVersion) || typeof body.expectedVersion !== "number" || body.expectedVersion < 0) {
    throw new BusinessSettingsError("Reload settings before saving.", 400, "expectedVersion");
  }
  const email = plainText(body.email, "email", limits.email).toLowerCase();
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new BusinessSettingsError("Enter a valid email address.", 400, "email");
  let operatingDefaults;
  try { operatingDefaults = parseBusinessRules(body.operatingDefaults); }
  catch (error) {
    if (error instanceof BusinessRuleValidationError) throw new BusinessSettingsError(error.message, 400, error.field);
    throw error;
  }
  return { expectedVersion: body.expectedVersion, values: {
    addressLines: textLines(body.addressLines, "addressLines", limits.addressLines, limits.addressLine),
    phone: plainText(body.phone, "phone", limits.phone), email,
    operatingDefaults,
    quotationTerms: textLines(body.quotationTerms, "quotationTerms", limits.quotationTerms, limits.quotationTerm),
    paymentInstructions: plainText(body.paymentInstructions, "paymentInstructions", limits.paymentInstructions, false, true),
    receiptFooter: plainText(body.receiptFooter, "receiptFooter", limits.receiptFooter, false, true),
  } };
}
