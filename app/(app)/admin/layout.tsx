import type { ReactNode } from "react";
import { requirePageUser } from "@/lib/auth";

export default async function AdminLayout({ children }: { children: ReactNode }) {
  // Settings includes employee preferences. Privileged sibling pages retain
  // their own requireAdminPage checks before loading any protected data.
  await requirePageUser();
  return children;
}
