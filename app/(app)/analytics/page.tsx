import { requireAdminPage } from "@/lib/auth";
import AnalyticsPageClient from "./analytics-client";

export default async function AnalyticsPage() {
  await requireAdminPage();
  return <AnalyticsPageClient />;
}
