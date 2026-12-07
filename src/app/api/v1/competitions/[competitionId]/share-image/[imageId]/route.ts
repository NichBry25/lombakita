import { readPublicShareImage } from "@/server/competitions/competition-share-image";

type RouteParams = { params: Promise<{ competitionId: string; imageId: string }> };

// GET: the first poster of a publicly visible competition as a link-preview image. Public, with no
// session and no rate limit, because a preview crawler carries neither. The address names the image
// id, so it changes when the first poster changes and a removed or reordered poster stops answering.
// Every competition that is not public, every image that is not its first poster, and every
// competition without a readable poster answers 404 with no body. A query string also answers 404,
// because the CDN caches per full address and each variant would decode the poster again.
export async function GET(request: Request, { params }: RouteParams): Promise<Response> {
  if (new URL(request.url).search !== "") return new Response(null, { status: 404 });
  const { competitionId, imageId } = await params;
  const jpeg = await readPublicShareImage(competitionId, imageId);
  if (jpeg === null) return new Response(null, { status: 404 });
  return new Response(new Uint8Array(jpeg), {
    status: 200,
    headers: {
      "Content-Type": "image/jpeg",
      "Cache-Control": "public, max-age=3600, s-maxage=3600",
    },
  });
}
