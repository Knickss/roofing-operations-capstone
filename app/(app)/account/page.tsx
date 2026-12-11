import { requirePageUser } from "@/lib/auth";
import AccountPageClient from "./account-client";

export default async function AccountPage() {
  await requirePageUser();
  return <AccountPageClient />;
}
