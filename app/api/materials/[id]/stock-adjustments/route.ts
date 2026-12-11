import { NextResponse } from "next/server";
import { isAuthError } from "@/lib/auth";
import { requireSameOrigin } from "@/lib/auth/http";
import { requireSecurityActor } from "@/lib/auth/security-audit";
import { writeAuditEvent } from "@/lib/audit/write";
import { materialAuditContext, stockChangeSnapshot } from "@/lib/catalog/audit";
import { catalogMutation, lockMaterial } from "@/lib/catalog/mutation";
import { parseStockAdjustmentInput } from "@/lib/catalog/stock-adjustment";

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const originDenied = requireSameOrigin(request);
  if (originDenied) return originDenied;
  const auth = await requireSecurityActor(undefined, "ADJUST_STOCK", request);
  if (isAuthError(auth)) return auth;

  const parsed = parseStockAdjustmentInput(await request.json().catch(() => null));
  if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 });

  try {
    const { id } = await params;
    return await catalogMutation(auth, "ADJUST_STOCK", request, async (tx, actor) => {
      const material = await lockMaterial(tx, id);
      if (!material) return NextResponse.json({ error: "Material not found." }, { status: 404 });
      if (material.availability !== "AVAILABLE") {
        return NextResponse.json({ error: "Archived products cannot be adjusted." }, { status: 409 });
      }
      if (material.fulfillmentMode !== "STOCKED") {
        return NextResponse.json({ error: "Made-to-order products do not have adjustable stock." }, { status: 409 });
      }
      const { quantityDelta, ...reason } = parsed.data;
      const stockQuantity = material.stockQuantity + quantityDelta;
      if (!Number.isFinite(stockQuantity) || stockQuantity === material.stockQuantity) {
        return NextResponse.json({ error: "The adjusted stock quantity is outside the supported range." }, { status: 400 });
      }
      if (stockQuantity < 0) {
        return NextResponse.json({ error: "Physical stock counts cannot drop below zero." }, { status: 409 });
      }
      // The row lock covers the read, write, snapshot and audit. Checkout/void
      // writes also acquire PostgreSQL row locks and cannot interleave here.
      const updated = await tx.material.update({ where: { id }, data: { stockQuantity } });
      await writeAuditEvent(tx, { ...materialAuditContext(actor, updated), action: "STOCK_ADJUSTED",
        details: stockChangeSnapshot(material, updated, reason) });
      return NextResponse.json({ stockQuantity: updated.stockQuantity });
    });
  } catch {
    console.error("[catalog] Stock adjustment failed.");
    return NextResponse.json({ error: "Failed to adjust material stock." }, { status: 500 });
  }
}
