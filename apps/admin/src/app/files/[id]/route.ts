import { ApiFailure } from "@/lib/api/contract";
import { SignedOut } from "@/lib/api/http";
import { requireSession } from "@/lib/session";

// Only these open in the browser; anything else downloads instead of running.
const INLINE = new Set(["image/jpeg", "image/png", "image/webp", "image/svg+xml", "application/pdf"]);

/** Passes a stored document through with the administrator's own token. */
export async function GET(_: Request, { params }: { params: Promise<{ id: string }> }) {
  const { api } = await requireSession();
  try {
    const file = await api.file((await params).id);
    const type = file.headers.get("content-type")?.split(";")[0] ?? "application/octet-stream";
    return new Response(file.body, {
      headers: {
        "content-type": INLINE.has(type) ? type : "application/octet-stream",
        "content-disposition": INLINE.has(type) ? "inline" : "attachment",
        "cache-control": "private, no-store",
        "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; sandbox",
      },
    });
  } catch (error) {
    if (error instanceof SignedOut) return new Response("Your sign-in has ended. Sign in again.", { status: 401 });
    if (error instanceof ApiFailure) return new Response(error.message, { status: error.status });
    throw error;
  }
}
