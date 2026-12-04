import { readPublicRepostShareImage } from "@/server/reposts/repost-share-image";

type RouteParams = { params: Promise<{ competitionId: string }> };

// GET: the first poster of a published repost as a link-preview image. Public, with no session and
// no rate limit, because a preview crawler carries neither. Every repost that is not public, and
// every repost without a readable poster, answers 404 with no body.
export async function GET(_request: Request, { params }: RouteParams): Promise<Response> {
  const { competitionId } = await params;
  const jpeg = await readPublicRepostShareImage(competitionId);
  if (jpeg === null) return new Response(null, { status: 404 });
  return new Response(new Uint8Array(jpeg), {
    status: 200,
    headers: {
      "Content-Type": "image/jpeg",
      "Cache-Control": "public, max-age=3600, s-maxage=3600",
    },
  });
}
