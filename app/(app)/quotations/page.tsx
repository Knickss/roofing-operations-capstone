import { requirePageUser } from "@/lib/auth";
import QuotationsPageClient from "./quotations-client";

export default async function QuotationsPage({ searchParams }: { searchParams: Promise<{ q?: string }> }) {
  await requirePageUser();
  const { q } = await searchParams;
  return <QuotationsPageClient key={typeof q === "string" ? q : ""} />;
}
