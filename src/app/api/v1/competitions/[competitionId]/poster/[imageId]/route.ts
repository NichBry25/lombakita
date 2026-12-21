import { toAccessDeniedResponse } from "@/server/auth/access-core";
import { getCurrentSession } from "@/server/auth/session";
import {
  findPublicPoster,
  signPosterViewAddress,
} from "@/server/competitions/competition-poster-view";
import { hasLineBreakOrControlCharacter } from "@/server/reposts/repost-link-key";
import { fullRepostViewerOf } from "@/server/reposts/repost-viewer";

type RouteParams = { params: Promise<{ competitionId: string; imageId: string }> };

// One text for every refusal, so a refusal never tells a hidden poster from a missing one.
const posterNotFound = (): Response =>
  new Response("Poster tidak ditemukan.", {
    status: 404,
    headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "private, no-store" },
  });

// GET: one poster of a publicly visible competition, whole, in the browser's own viewer, through
// a redirect to a short-lived signed address. A hosted poster is public as its page is. Every
// other channel needs the full repost viewer of fullRepostViewerOf (an account that still exists,
// is active and is not suspended), as the repost page does, so a channel added later stays
// closed. The session is read only for those, so a hosted poster keeps opening while the account
// read is down. Nothing caches the answer. Next answers HEAD with this handler too.
export async function GET(_request: Request, { params }: RouteParams): Promise<Response> {
  try {
    const { competitionId, imageId } = await params;
    // Postgres text cannot hold a NUL, so such an id would fail the read instead of finding
    // nothing. A real id holds no control character, uuid or not.
    if (hasLineBreakOrControlCharacter(competitionId) || hasLineBreakOrControlCharacter(imageId)) {
      return posterNotFound();
    }
    const poster = await findPublicPoster(competitionId, imageId);
    if (poster === null) return posterNotFound();
    if (poster.channel !== "hosted") {
      const viewer = fullRepostViewerOf(await getCurrentSession());
      if (viewer === null) return posterNotFound();
    }
    const address = await signPosterViewAddress(poster);
    if (address === null) return posterNotFound();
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
