import { requireAdminPage } from "@/lib/auth";
import UserManagementPageClient from "./user-management-client";

export default async function UserManagementPage({ searchParams }: { searchParams: Promise<{ q?: string }> }) {
  await requireAdminPage();
  const { q } = await searchParams;
  const initialSearch = typeof q === "string" ? q.slice(0, 200) : "";
  return <UserManagementPageClient key={initialSearch} initialSearch={initialSearch} />;
}
