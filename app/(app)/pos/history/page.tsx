import { requirePageUser } from "@/lib/auth";
import POSHistoryPageClient from "./history-client";

export default async function POSHistoryPage() {
  await requirePageUser();
  return <POSHistoryPageClient />;
}
