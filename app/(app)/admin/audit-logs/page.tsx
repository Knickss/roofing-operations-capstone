import { requireAdminPage } from "@/lib/auth";
import AuditLogsClient from "./audit-logs-client";

export default async function AuditLogsPage() {
  await requireAdminPage();
  return <AuditLogsClient />;
}
