import { requirePageUser } from "@/lib/auth";
import { resolveManualGuide } from "@/lib/manual";
import { ManualClient } from "./manual-client";

export default async function ManualPage({ searchParams }: {
  searchParams: Promise<{ topic?: string | string[] }>;
}) {
  await requirePageUser();
  const { topic } = await searchParams;
  return <ManualClient guideId={resolveManualGuide(topic).id} />;
}
