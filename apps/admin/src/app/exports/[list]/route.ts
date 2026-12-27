import type { NextRequest } from "next/server";
import { ApiFailure, EXPORT_LISTS } from "@/lib/api/contract";
import { SignedOut } from "@/lib/api/http";
import { today } from "@/lib/format";
import { requireSession } from "@/lib/session";

/** Passes a CSV file through with the administrator's own token. The API writes it to the audit log. */
export async function GET(request: NextRequest, { params }: { params: Promise<{ list: string }> }) {
  const { api } = await requireSession();
  const wanted = (await params).list;
  const list = EXPORT_LISTS.find((l) => l === wanted);
  if (!list) return new Response("There is no such list.", { status: 404 });
  try {
    const file = await api.exportList(list, Object.fromEntries(request.nextUrl.searchParams));
    return new Response(file.body, {
      headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="ride2geda-${list}-${today()}.csv"`, "cache-control": "private, no-store" },
    });
  } catch (error) {
    if (error instanceof SignedOut) return new Response("Your sign-in has ended. Sign in again.", { status: 401 });
    if (error instanceof ApiFailure) return new Response(error.message, { status: error.status });
    throw error;
  }
}
