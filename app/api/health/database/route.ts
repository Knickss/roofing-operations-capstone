import { NextResponse } from "next/server";
import { isAuthError, requireApiUser } from "@/lib/auth";
import { prisma } from "@/lib/prisma";

export async function GET() {
  const auth = await requireApiUser();
  if (isAuthError(auth)) return auth;

  const start = Date.now();

  try {
    await prisma.$queryRawUnsafe("SELECT 1");
    const latencyMs = Date.now() - start;

    return NextResponse.json({ ok: true, latencyMs }, { status: 200 });
  } catch {
    const latencyMs = Date.now() - start;

    return NextResponse.json(
      { ok: false, error: "Database connection failed.", latencyMs },
      { status: 503 },
    );
  }
}
