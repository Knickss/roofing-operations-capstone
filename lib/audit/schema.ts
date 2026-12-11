// A small JSON schema vocabulary shared with the PostgreSQL insert validator.
// Objects are closed: unlisted fields are rejected, never copied into history.
export type AuditSchema =
  | { type: "string"; maxLength: number; values?: readonly string[]; format?: "uuid" }
  | { type: "number"; integer?: true; minimum?: number }
  | { type: "boolean" }
  | { type: "object"; properties: Readonly<Record<string, AuditSchema>> }
  | { type: "array"; items: AuditSchema; maxItems: number }
  | { type: "nullable"; inner: AuditSchema }
  | { type: "optional"; inner: AuditSchema };

export type InferAuditSchema<S> =
  S extends { type: "string"; values: readonly (infer V)[] } ? V :
  S extends { type: "string" } ? string :
  S extends { type: "number" } ? number :
  S extends { type: "boolean" } ? boolean :
  S extends { type: "nullable"; inner: infer I } ? InferAuditSchema<I> | null :
  S extends { type: "optional"; inner: infer I } ? InferAuditSchema<I> :
  S extends { type: "array"; items: infer I } ? InferAuditSchema<I>[] :
  S extends { type: "object"; properties: infer P } ?
    { [K in keyof P as P[K] extends { type: "optional" } ? never : K]: InferAuditSchema<P[K]> } &
    { [K in keyof P as P[K] extends { type: "optional" } ? K : never]?: InferAuditSchema<P[K]> } : never;

export const auditString = (maxLength: number) => ({ type: "string", maxLength } as const);
export const auditEnum = <const V extends readonly string[]>(values: V) => ({ type: "string", maxLength: 64, values } as const);
export const auditObject = <const P extends Readonly<Record<string, AuditSchema>>>(properties: P) => ({ type: "object", properties } as const);
export const auditNullable = <const S extends AuditSchema>(inner: S) => ({ type: "nullable", inner } as const);
export const auditOptional = <const S extends AuditSchema>(inner: S) => ({ type: "optional", inner } as const);
export const auditUuid = { type: "string", maxLength: 36, format: "uuid" } as const;
export const auditBoolean = { type: "boolean" } as const;

export class AuditValidationError extends Error {
  constructor() { super("Invalid audit event payload."); this.name = "AuditValidationError"; }
}

export function isAuditObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value) &&
    (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null);
}

export function validateAuditValue(value: unknown, schema: AuditSchema): void {
  if (schema.type === "optional") {
    if (value === undefined) return;
    return validateAuditValue(value, schema.inner);
  }
  if (schema.type === "nullable") {
    if (value === null) return;
    return validateAuditValue(value, schema.inner);
  }
  if (schema.type === "string") {
    if (typeof value !== "string" || !value.trim() ||
        Array.from(value).length > schema.maxLength || /[\u0000-\u001f\u007f]/u.test(value) ||
        (schema.values && !schema.values.includes(value)) ||
        (schema.format === "uuid" && !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value))) {
      throw new AuditValidationError();
    }
    return;
  }
  if (schema.type === "number") {
    if (typeof value !== "number" || !Number.isFinite(value) ||
        (schema.integer && !Number.isSafeInteger(value)) ||
        (schema.minimum !== undefined && value < schema.minimum)) throw new AuditValidationError();
    return;
  }
  if (schema.type === "boolean") {
    if (typeof value !== "boolean") throw new AuditValidationError();
    return;
  }
  if (schema.type === "array") {
    if (!Array.isArray(value) || value.length > schema.maxItems) throw new AuditValidationError();
    for (const item of value) validateAuditValue(item, schema.items);
    return;
  }
  if (!isAuditObject(value) || Object.keys(value).some((key) => !Object.hasOwn(schema.properties, key))) {
    throw new AuditValidationError();
  }
  for (const [key, property] of Object.entries(schema.properties)) {
    validateAuditValue(Object.hasOwn(value, key) ? value[key] : undefined, property);
  }
}
