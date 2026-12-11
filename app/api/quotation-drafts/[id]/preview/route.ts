import { NextResponse } from "next/server";
import { isAuthError, requireApiUser } from "@/lib/auth";
import { validationErrorResponse } from "@/lib/estimator/server-request";
import { previewQuotationDraft } from "@/lib/quotations/preview-draft";

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireApiUser();
  if (isAuthError(auth)) return auth;
  try {
    const { id } = await params;
    const preview = await previewQuotationDraft(id);
    if (!preview) return NextResponse.json({ error: "This draft is no longer available. It may have been used to create a quotation or deleted. Check Drafts and Active." }, { status: 404 });
    return NextResponse.json(preview, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    const validation = validationErrorResponse(error);
    if (validation) return validation;
    console.error("Draft preview could not be calculated.");
    return NextResponse.json({ error: "Unable to calculate this draft preview. Reopen the estimate to review its inputs and current products." }, { status: 500 });
  }
}
