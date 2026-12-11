import { NextResponse } from "next/server";
import { isAuthError, requireApiUser } from "@/lib/auth";
import { parseSearchQuery, SearchQueryError } from "@/lib/search";
import { searchRecords } from "@/lib/search-records";

export async function GET(request: Request) {
  const user = await requireApiUser();
  if (isAuthError(user)) return user;

  try {
    const query = parseSearchQuery(new URL(request.url).searchParams);
    const result = await searchRecords(query, user.role);
    return NextResponse.json(result, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    if (error instanceof SearchQueryError) {
      return NextResponse.json({ error: error.message }, { status: 400, headers: { "Cache-Control": "no-store" } });
    }
    return NextResponse.json({ error: "Unable to search records. Please try again." }, { status: 503, headers: { "Cache-Control": "no-store" } });
  }
}
