import { isRepostIdInStoredSpelling } from "@/lib/reposts/repost-id";
import { readPublicBlurredPoster } from "@/server/competitions/competition-share-image";

type RouteParams = { params: Promise<{ competitionId: string; imageId: string }> };

// The CDN caches per full address, so an address that carries a query string or spells an id
// another way would decode the poster again for each variant.
const isTheOneAddressOf = (request: Request, competitionId: string, imageId: string): boolean =>
  new URL(request.url).search === "" &&
  isRepostIdInStoredSpelling(competitionId) &&
  isRepostIdInStoredSpelling(imageId);

// GET: the first poster of a publicly visible competition, blurred until its print cannot be read.
// It is what the page of a repost shows a visitor who is not signed in. Public, with no session and
// no rate limit, and it answers 404 with no body in every case the share image route does.
export async function GET(request: Request, { params }: RouteParams): Promise<Response> {
  const { competitionId, imageId } = await params;
  if (!isTheOneAddressOf(request, competitionId, imageId))
    return new Response(null, { status: 404 });
  const jpeg = await readPublicBlurredPoster(competitionId, imageId);
  if (jpeg === null) return new Response(null, { status: 404 });
  return new Response(new Uint8Array(jpeg), {
    status: 200,
    headers: {
      "Content-Type": "image/jpeg",
      "Cache-Control": "public, max-age=3600, s-maxage=3600",
    },
  });
}
