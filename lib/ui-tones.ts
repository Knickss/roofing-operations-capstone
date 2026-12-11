export type VisualTone = "neutral" | "success" | "warning" | "info" | "danger" | "violet";

const toneTextClasses: Record<VisualTone, string> = {
  neutral: "text-ink", success: "text-success", warning: "text-warning",
  info: "text-info", danger: "text-danger", violet: "text-violet",
};

export const toneClasses: Record<VisualTone, string> = {
  neutral: `bg-surface-muted ${toneTextClasses.neutral}`,
  success: `bg-success-soft ${toneTextClasses.success}`,
  warning: `bg-warning-soft ${toneTextClasses.warning}`,
  info: `bg-info-soft ${toneTextClasses.info}`,
  danger: `bg-danger-soft ${toneTextClasses.danger}`,
  violet: `bg-violet-soft ${toneTextClasses.violet}`,
};

const statusTones: Record<string, VisualTone> = {
  pending: "warning",
  "partially paid": "neutral",
  approved: "info",
  completed: "success",
  paid: "neutral",
  converted: "success",
  "converted to sale": "success",
  overdue: "danger",
  rejected: "danger",
  voided: "danger",
  draft: "neutral",
  "revision draft in progress": "warning",
  "revision awaiting acceptance": "warning",
  archived: "neutral",
};

function statusTone(status: string): VisualTone {
  const normalized = status.toLowerCase().replaceAll("_", " ");
  return statusTones[normalized] ?? "neutral";
}

export function statusClasses(status: string): string {
  return toneClasses[statusTone(status)];
}

export function statusTextClasses(status: string): string {
  return toneTextClasses[statusTone(status)];
}

const paymentTones: Record<string, VisualTone> = {
  CASH: "neutral",
  GCASH: "info",
  BANK_TRANSFER: "violet",
  MIXED: "warning",
};

export function paymentMethodClasses(method: string): string {
  return toneClasses[paymentTones[method] ?? "neutral"];
}
