import { requirePageUser } from "@/lib/auth";
import POSApprovedQuotationsPageClient from "./quotations-client";

export default async function POSApprovedQuotationsPage() {
  await requirePageUser();
  return <POSApprovedQuotationsPageClient />;
}
