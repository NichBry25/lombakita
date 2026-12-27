import { toAccessDeniedResponse } from "@/server/auth/access-core";
import { getCurrentSession } from "@/server/auth/session";
import { findPublicGuidebook, signGuidebookAddress } from "@/server/reposts/repost-guidebook-view";
import { hasLineBreakOrControlCharacter } from "@/server/reposts/repost-link-key";
import { fullRepostViewerOf } from "@/server/reposts/repost-viewer";

type RouteParams = { params: Promise<{ competitionId: string; fileId: string }> };

// One text for every refusal, so a refusal never tells a hidden file from a missing one.
const guidebookNotFound = (): Response =>
  new Response("Buku panduan tidak ditemukan.", {
    status: 404,
    headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "private, no-store" },
  });

// GET: one guidebook file of a publicly visible repost, through a redirect to a short-lived signed
// address. Every request needs the full repost viewer of fullRepostViewerOf (an account that still
// exists, is active and is not suspended). Nothing caches the answer. Next answers HEAD with this
// handler too.
export async function GET(_request: Request, { params }: RouteParams): Promise<Response> {
  try {
    const { competitionId, fileId } = await params;
    // Postgres text cannot hold a NUL, so such an id would fail the read instead of finding
    // nothing. A real id holds no control character, uuid or not.
    if (hasLineBreakOrControlCharacter(competitionId) || hasLineBreakOrControlCharacter(fileId)) {
      return guidebookNotFound();
    }
    const viewer = fullRepostViewerOf(await getCurrentSession());
    if (viewer === null) return guidebookNotFound();
    const guidebook = await findPublicGuidebook(competitionId, fileId);
    if (guidebook === null) return guidebookNotFound();
    const address = await signGuidebookAddress(guidebook);
    if (address === null) return guidebookNotFound();
    return new Response(null, {
      status: 302,
      headers: { Location: address, "Cache-Control": "private, no-store" },
    });
  } catch (error) {
    const response = toAccessDeniedResponse(error);
    response.headers.set("Cache-Control", "private, no-store");
    return response;
  }
}
