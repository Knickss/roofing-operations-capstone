import { requirePageUser } from "@/lib/auth";
import MaterialsPageClient from "./materials-client";

export default async function MaterialsPage({ searchParams }: { searchParams: Promise<{ q?: string; availability?: string }> }) {
  await requirePageUser();
  const params = await searchParams;
  const initialSearch = typeof params.q === "string" ? params.q.slice(0, 200) : "";
  const initialTab = params.availability === "UNAVAILABLE" ? "archived" : "active";
  return <MaterialsPageClient key={`${initialTab}:${initialSearch}`} initialSearch={initialSearch} initialTab={initialTab} />;
}
