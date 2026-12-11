import { requirePageUser } from "@/lib/auth";
import DashboardPageClient from "./dashboard-client";

export default async function DashboardPage() {
  await requirePageUser();
  return <DashboardPageClient />;
}
