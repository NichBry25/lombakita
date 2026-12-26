import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/instagram-worker/instagram-graph-client");

import { suppressTracing } from "@sentry/node";
import { REPOST_IMAGE_RULES } from "@/lib/reposts/repost-image-rules";
import { MAX_REPOST_IMAGES } from "@/lib/reposts/repost-limits";
import type { StoredPosterType } from "@/server/reposts/repost-stored-image";
import { detectFileType } from "@/server/storage/file-signature";

export const INSTAGRAM_GRAPH_VERSION = "v27.0";
export const INSTAGRAM_GRAPH_ORIGIN = "https://graph.facebook.com";
export const INSTAGRAM_MEDIA_LIMIT = 25;
export const INSTAGRAM_REQUEST_TIMEOUT_MS = 20_000;

const INSTAGRAM_IMAGE_HOST_SUFFIXES = [".cdninstagram.com", ".fbcdn.net"];
const INSTAGRAM_USERNAME_PATTERN = /^[a-z0-9._]{1,30}$/;
const TOKEN_REFUSED_GRAPH_CODE = 190;
const RATE_LIMITED_GRAPH_CODES = [4, 17, 32, 613];
const HTTP_UNAUTHORIZED = 401;
const HTTP_FORBIDDEN = 403;

export type InstagramGraphCredentials = { token: string; businessAccountId: string };

export type InstagramMedia = {
  id: string;
  caption: string;
  mediaType: string;
  mediaUrl: string | null;
  // The image links of the post in slide order: its own for a single image, one per image slide of a carousel.
  imageUrls: string[];
  // How many images of the post a reading should hold: the links in imageUrls, plus each of the first
  // MAX_REPOST_IMAGES images the answer gave no link for. It can be higher than MAX_REPOST_IMAGES.
  imageCount: number;
  // False when a carousel answer carried no children list at all.
  hasChildrenList: boolean;
  permalink: string | null;
  timestamp: Date;
};

export type InstagramGraphErrorKind = "token_refused" | "rate_limited" | "failed";

/** Carries the kind and the two numbers of the answer only: never its text, the address or the token. */
export class InstagramGraphError extends Error {
  constructor(
    public readonly kind: InstagramGraphErrorKind,
    public readonly httpStatus: number | null,
    public readonly graphCode: number | null,
  ) {
    super(`instagram_graph_${kind}`);
    this.name = "InstagramGraphError";
  }
}

const failedWithNoAnswer = (): InstagramGraphError => new InstagramGraphError("failed", null, null);

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const withinTimeout = async <Result>(
  run: (signal: AbortSignal) => Promise<Result>,
): Promise<Result> => {
  const timeout = new AbortController();
  const timer = setTimeout(() => timeout.abort(), INSTAGRAM_REQUEST_TIMEOUT_MS);
  try {
    return await suppressTracing(() => run(timeout.signal));
  } finally {
    clearTimeout(timer);
  }
};

const mediaRequestUrl = (username: string, businessAccountId: string): URL => {
  const path = `/${INSTAGRAM_GRAPH_VERSION}/${encodeURIComponent(businessAccountId)}`;
  const url = new URL(path, INSTAGRAM_GRAPH_ORIGIN);
  const mediaFields =
    "id,caption,media_type,media_url,permalink,timestamp,children{media_type,media_url}";
  const media = `media.limit(${INSTAGRAM_MEDIA_LIMIT}){${mediaFields}}`;
  url.searchParams.set("fields", `business_discovery.username(${username}){${media}}`);
  return url;
};

type GraphAnswer = { status: number; isOk: boolean; body: unknown };

const readJsonBody = async (response: Response): Promise<unknown> => {
  try {
    return await response.json();
  } catch {
    return undefined;
  }
};

const askGraph = (url: URL, token: string, fetchImpl: typeof fetch): Promise<GraphAnswer> =>
  withinTimeout(async (signal) => {
    let response: Response;
    try {
      response = await fetchImpl(url, {
        method: "GET",
        headers: { Authorization: `Bearer ${token}` },
        redirect: "error",
        signal,
      });
    } catch {
      throw failedWithNoAnswer();
    }
    return { status: response.status, isOk: response.ok, body: await readJsonBody(response) };
  });

const graphCodeOf = (body: unknown): number | null => {
  if (!isRecord(body) || !isRecord(body.error)) return null;
  return typeof body.error.code === "number" ? body.error.code : null;
};

const refusalKindOf = (
  status: number,
  graphCode: number | null,
): InstagramGraphErrorKind | null => {
  const isTokenRefused =
    status === HTTP_UNAUTHORIZED ||
    status === HTTP_FORBIDDEN ||
    graphCode === TOKEN_REFUSED_GRAPH_CODE;
  if (isTokenRefused) return "token_refused";
  if (graphCode !== null && RATE_LIMITED_GRAPH_CODES.includes(graphCode)) return "rate_limited";
  return null;
};

const assertGraphAnswerIsOk = (answer: GraphAnswer): void => {
  const graphCode = graphCodeOf(answer.body);
  const refusalKind = refusalKindOf(answer.status, graphCode);
  if (refusalKind !== null) throw new InstagramGraphError(refusalKind, answer.status, graphCode);
  if (!answer.isOk) throw new InstagramGraphError("failed", answer.status, graphCode);
};

const mediaItemsOf = (body: unknown): unknown[] | null => {
  if (!isRecord(body) || !isRecord(body.business_discovery)) return null;
  const { media } = body.business_discovery;
  if (!isRecord(media)) return null;
  return Array.isArray(media.data) ? media.data : null;
};

const textOrNull = (value: unknown): string | null => (typeof value === "string" ? value : null);

const childItemsOf = (item: Record<string, unknown>): unknown[] | null => {
  if (!isRecord(item.children)) return null;
  return Array.isArray(item.children.data) ? item.children.data : null;
};

const imageLinkOf = (child: unknown): string | null => {
  if (!isRecord(child) || child.media_type !== "IMAGE") return null;
  return textOrNull(child.media_url);
};

const imageUrlsOf = (item: Record<string, unknown>, children: unknown[] | null): string[] => {
  if (item.media_type === "IMAGE") {
    const ownLink = textOrNull(item.media_url);
    return ownLink === null ? [] : [ownLink];
  }
  if (item.media_type !== "CAROUSEL_ALBUM" || children === null) return [];
  const links = children.map(imageLinkOf).filter((link): link is string => link !== null);
  return links.slice(0, MAX_REPOST_IMAGES);
};

const isImageChild = (child: unknown): boolean => isRecord(child) && child.media_type === "IMAGE";

const imageCountOf = (
  item: Record<string, unknown>,
  children: unknown[] | null,
  imageUrls: string[],
): number => {
  if (item.media_type === "IMAGE") return 1;
  if (item.media_type !== "CAROUSEL_ALBUM" || children === null) return 0;
  const firstImageChildren = children.filter(isImageChild).slice(0, MAX_REPOST_IMAGES);
  const unlinkedChildren = firstImageChildren.filter((child) => imageLinkOf(child) === null);
  return imageUrls.length + unlinkedChildren.length;
};

const toInstagramMedia = (item: unknown): InstagramMedia | null => {
  if (!isRecord(item)) return null;
  if (typeof item.id !== "string" || item.id === "") return null;
  if (typeof item.timestamp !== "string") return null;
  const timestamp = new Date(item.timestamp);
  if (Number.isNaN(timestamp.getTime())) return null;
  const children = childItemsOf(item);
  const imageUrls = imageUrlsOf(item, children);
  return {
    id: item.id,
    caption: textOrNull(item.caption) ?? "",
    mediaType: textOrNull(item.media_type) ?? "",
    mediaUrl: textOrNull(item.media_url),
    imageUrls,
    imageCount: imageCountOf(item, children, imageUrls),
    hasChildrenList: children !== null,
    permalink: textOrNull(item.permalink),
    timestamp,
  };
};

/**
 * The newest posts of one public Business or Creator account, read through Business Discovery. The
 * token travels only in the Authorization header. Every failure is an InstagramGraphError.
 */
export const fetchRecentInstagramMedia = async (
  username: string,
  credentials: InstagramGraphCredentials,
  fetchImpl: typeof fetch = fetch,
): Promise<InstagramMedia[]> => {
  if (!INSTAGRAM_USERNAME_PATTERN.test(username)) throw failedWithNoAnswer();
  const url = mediaRequestUrl(username, credentials.businessAccountId);
  const answer = await askGraph(url, credentials.token, fetchImpl);
  assertGraphAnswerIsOk(answer);
  const items = mediaItemsOf(answer.body);
  if (items === null) throw new InstagramGraphError("failed", answer.status, null);
  const media: InstagramMedia[] = [];
  for (const item of items) {
    const post = toInstagramMedia(item);
    if (post !== null) media.push(post);
  }
  return media;
};

export type DownloadedImage = { bytes: Uint8Array; contentType: StoredPosterType };

const instagramImageUrlOf = (mediaUrl: string): URL | null => {
  let url: URL;
  try {
    url = new URL(mediaUrl);
  } catch {
    return null;
  }
  if (url.protocol !== "https:") return null;
  const isInstagramHost = INSTAGRAM_IMAGE_HOST_SUFFIXES.some((suffix) =>
    url.hostname.endsWith(suffix),
  );
  return isInstagramHost ? url : null;
};

const posterTypeOf = (bytes: Uint8Array): StoredPosterType | null => {
  const type = detectFileType(bytes);
  if (type === "image/jpeg" || type === "image/png" || type === "image/webp") return type;
  return null;
};

const declaredSizeIsOverLimit = (response: Response): boolean =>
  Number(response.headers.get("content-length")) > REPOST_IMAGE_RULES.maxBytes;

const readImage = async (url: URL, fetchImpl: typeof fetch): Promise<DownloadedImage | null> =>
  withinTimeout(async (signal) => {
    const response = await fetchImpl(url, { method: "GET", redirect: "error", signal });
    if (!response.ok || declaredSizeIsOverLimit(response)) return null;
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (bytes.length > REPOST_IMAGE_RULES.maxBytes) return null;
    const contentType = posterTypeOf(bytes);
    return contentType === null ? null : { bytes, contentType };
  });

/**
 * The image behind a media link, only from an Instagram CDN host over https, never redirected and
 * never larger than one poster may be. It returns null for everything else and never the link.
 */
export const downloadInstagramImage = async (
  mediaUrl: string,
  fetchImpl: typeof fetch = fetch,
): Promise<DownloadedImage | null> => {
  const url = instagramImageUrlOf(mediaUrl);
  if (url === null) return null;
  try {
    return await readImage(url, fetchImpl);
  } catch {
    return null;
  }
};
