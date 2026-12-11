import { requirePageUser } from "@/lib/auth";
import POSPageClient from "./pos-client";

export default async function POSPage() {
  await requirePageUser();
  return <POSPageClient />;
}
