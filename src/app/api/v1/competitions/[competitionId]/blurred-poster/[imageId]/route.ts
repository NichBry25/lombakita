import { readPublicBlurredPoster } from "@/server/competitions/competition-share-image";

type RouteParams = { params: Promise<{ competitionId: string; imageId: string }> };

// GET: the first poster of a publicly visible competition, blurred until nothing on it can be read.
// It is what the page of a repost shows a visitor who is not signed in. Public, with no session and
// no rate limit, and it answers 404 with no body in every case the share image route does,
// including an address that carries a query string, because the CDN caches per full address.
export async function GET(request: Request, { params }: RouteParams): Promise<Response> {
  if (new URL(request.url).search !== "") return new Response(null, { status: 404 });
  const { competitionId, imageId } = await params;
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
