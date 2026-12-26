// @vitest-environment node

import sharp from "sharp";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const tracing = vi.hoisted(() => ({
  suppressTracing: vi.fn(<Result>(callback: () => Result): Result => callback()),
}));

vi.mock("@sentry/node", () => ({ suppressTracing: tracing.suppressTracing }));

import {
  downloadInstagramImage,
  fetchRecentInstagramMedia,
  InstagramGraphError,
} from "@/server/instagram-worker/instagram-graph-client";

const SENTINEL = "SENTINEL-KETERANGAN-9154";
const TOKEN = "token-uji-5521";
const CREDENTIALS = { token: TOKEN, businessAccountId: "1784" };
const PNG_BYTES = new Uint8Array(
  await sharp({ create: { width: 1, height: 1, channels: 3, background: "#ffffff" } })
    .png()
    .toBuffer(),
);
const OVER_ONE_IMAGE_BYTES = 8 * 1024 * 1024 + 1;

type FetchDouble = ReturnType<typeof vi.fn<typeof fetch>>;

const doubleAnswering = (...answers: Array<() => Response>): FetchDouble => {
  const double = vi.fn<typeof fetch>();
  for (const answer of answers) double.mockImplementationOnce(async () => answer());
  return double;
};

const jsonAnswer = (status: number, body: unknown) => (): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });

const mediaListOf = (...data: unknown[]) => ({ business_discovery: { media: { data } } });

const POST_AT = "2026-12-02T03:00:00+0000";

const failureOf = async (run: () => Promise<unknown>): Promise<InstagramGraphError> => {
  try {
    await run();
  } catch (error) {
    if (error instanceof InstagramGraphError) return error;
    throw error;
  }
  throw new Error("Nothing was thrown");
};

const assertHoldsNoSecret = (error: unknown): void => {
  const text = `${String(error)} ${JSON.stringify(error)}`;
  expect(text).not.toContain(SENTINEL);
  expect(text).not.toContain(TOKEN);
};

beforeEach(() => {
  tracing.suppressTracing.mockClear();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("fetchRecentInstagramMedia", () => {
  it("asks Business Discovery at v27.0 for the newest 25 posts, with the token only in the Authorization header", async () => {
    const item = {
      id: "17900000000000101",
      caption: "Lomba",
      media_type: "IMAGE",
      media_url: "https://scontent.cdninstagram.com/a.jpg",
      permalink: "https://www.instagram.com/p/AAA/",
      timestamp: POST_AT,
    };
    const double = doubleAnswering(jsonAnswer(200, mediaListOf(item)));

    const media = await fetchRecentInstagramMedia("infolomba", CREDENTIALS, double);

    expect(double).toHaveBeenCalledTimes(1);
    const [address, init] = double.mock.calls[0] ?? [];
    const requested = new URL(String(address));
    expect(`${requested.origin}${requested.pathname}`).toBe(
      "https://graph.facebook.com/v27.0/1784",
    );
    expect([...requested.searchParams.keys()]).toEqual(["fields"]);
    expect(requested.searchParams.get("fields")).toBe(
      "business_discovery.username(infolomba){media.limit(25){id,caption,media_type,media_url,permalink,timestamp,children{media_type,media_url}}}",
    );
    expect(String(address)).not.toContain(TOKEN);
    expect(new Headers(init?.headers).get("Authorization")).toBe(`Bearer ${TOKEN}`);
    expect(tracing.suppressTracing).toHaveBeenCalledTimes(1);
    expect(media).toEqual([
      {
        id: "17900000000000101",
        caption: "Lomba",
        mediaType: "IMAGE",
        mediaUrl: "https://scontent.cdninstagram.com/a.jpg",
        imageUrls: ["https://scontent.cdninstagram.com/a.jpg"],
        imageCount: 1,
        hasChildrenList: false,
        permalink: "https://www.instagram.com/p/AAA/",
        timestamp: new Date("2026-12-02T03:00:00Z"),
      },
    ]);
  });

  it("reads a missing caption as empty text and a missing link as null, and leaves out an item with no id or no readable timestamp", async () => {
    const double = doubleAnswering(
      jsonAnswer(
        200,
        mediaListOf(
          { id: "1", media_type: "VIDEO", timestamp: POST_AT },
          { media_type: "IMAGE", timestamp: POST_AT },
          { id: "3", media_type: "IMAGE", timestamp: "kemarin" },
        ),
      ),
    );

    const media = await fetchRecentInstagramMedia("infolomba", CREDENTIALS, double);

    expect(media).toEqual([
      {
        id: "1",
        caption: "",
        mediaType: "VIDEO",
        mediaUrl: null,
        imageUrls: [],
        imageCount: 0,
        hasChildrenList: false,
        permalink: null,
        timestamp: new Date("2026-12-02T03:00:00Z"),
      },
    ]);
  });

  it("asks Business Discovery for the image slides of a carousel", async () => {
    const double = doubleAnswering(jsonAnswer(200, mediaListOf()));

    await fetchRecentInstagramMedia("infolomba", CREDENTIALS, double);

    const [address] = double.mock.calls[0] ?? [];
    const fields = new URL(String(address)).searchParams.get("fields");
    expect(fields).toContain("children{media_type,media_url}");
  });

  it("keeps the image slides of a carousel in order and leaves out a video slide", async () => {
    const carousel = {
      id: "10",
      media_type: "CAROUSEL_ALBUM",
      timestamp: POST_AT,
      children: {
        data: [
          { media_type: "IMAGE", media_url: "https://scontent.cdninstagram.com/a.jpg" },
          { media_type: "VIDEO", media_url: "https://scontent.cdninstagram.com/b.mp4" },
          { media_type: "IMAGE", media_url: "https://scontent.cdninstagram.com/c.jpg" },
        ],
      },
    };
    const double = doubleAnswering(jsonAnswer(200, mediaListOf(carousel)));

    const [media] = await fetchRecentInstagramMedia("infolomba", CREDENTIALS, double);

    expect(media?.imageUrls).toEqual([
      "https://scontent.cdninstagram.com/a.jpg",
      "https://scontent.cdninstagram.com/c.jpg",
    ]);
    expect(media?.imageCount).toBe(2);
    expect(media?.hasChildrenList).toBe(true);
  });

  it("keeps only the first 10 image slides", async () => {
    const links = Array.from(
      { length: 12 },
      (_, index) => `https://scontent.cdninstagram.com/slide-${index}.jpg`,
    );
    const carousel = {
      id: "11",
      media_type: "CAROUSEL_ALBUM",
      timestamp: POST_AT,
      children: { data: links.map((link) => ({ media_type: "IMAGE", media_url: link })) },
    };
    const double = doubleAnswering(jsonAnswer(200, mediaListOf(carousel)));

    const [media] = await fetchRecentInstagramMedia("infolomba", CREDENTIALS, double);

    expect(media?.imageUrls).toEqual(links.slice(0, 10));
    expect(media?.imageCount).toBe(10);
  });

  it("counts an image without a link among the first 10 slides of a longer carousel", async () => {
    const slides = Array.from({ length: 12 }, (_, index) =>
      index === 2
        ? { media_type: "IMAGE" }
        : {
            media_type: "IMAGE",
            media_url: `https://scontent.cdninstagram.com/slide-${index}.jpg`,
          },
    );
    const carousel = {
      id: "15",
      media_type: "CAROUSEL_ALBUM",
      timestamp: POST_AT,
      children: { data: slides },
    };
    const double = doubleAnswering(jsonAnswer(200, mediaListOf(carousel)));

    const [media] = await fetchRecentInstagramMedia("infolomba", CREDENTIALS, double);

    const otherLinks = slides.flatMap((slide) => (slide.media_url ? [slide.media_url] : []));
    expect(media?.imageUrls).toEqual(otherLinks.slice(0, 10));
    expect(media?.imageCount).toBe(11);
  });

  it("counts an image the answer gives no link for", async () => {
    const single = { id: "13", media_type: "IMAGE", timestamp: POST_AT };
    const carousel = {
      id: "14",
      media_type: "CAROUSEL_ALBUM",
      timestamp: POST_AT,
      children: {
        data: [
          { media_type: "IMAGE", media_url: "https://scontent.cdninstagram.com/a.jpg" },
          { media_type: "IMAGE" },
          { media_type: "VIDEO", media_url: "https://scontent.cdninstagram.com/b.mp4" },
        ],
      },
    };
    const double = doubleAnswering(jsonAnswer(200, mediaListOf(single, carousel)));

    const [singleMedia, carouselMedia] = await fetchRecentInstagramMedia(
      "infolomba",
      CREDENTIALS,
      double,
    );

    expect(singleMedia?.imageUrls).toEqual([]);
    expect(singleMedia?.imageCount).toBe(1);
    expect(carouselMedia?.imageUrls).toHaveLength(1);
    expect(carouselMedia?.imageCount).toBe(2);
  });

  it("gives a single image post its own link", async () => {
    const single = {
      id: "12",
      media_type: "IMAGE",
      media_url: "https://scontent.cdninstagram.com/x.jpg",
      timestamp: POST_AT,
    };
    const double = doubleAnswering(jsonAnswer(200, mediaListOf(single)));

    const [media] = await fetchRecentInstagramMedia("infolomba", CREDENTIALS, double);

    expect(media?.imageUrls).toEqual(["https://scontent.cdninstagram.com/x.jpg"]);
  });

  it("names a refused token, a rate limit and any other failure, and its message holds only the kind", async () => {
    const errorBody = (code: number) => ({ error: { code, message: SENTINEL } });
    const cases: Array<{
      answer: () => Response;
      kind: string;
      httpStatus: number;
      graphCode: number | null;
    }> = [
      {
        answer: jsonAnswer(400, errorBody(190)),
        kind: "token_refused",
        httpStatus: 400,
        graphCode: 190,
      },
      {
        answer: () => new Response(SENTINEL, { status: 401 }),
        kind: "token_refused",
        httpStatus: 401,
        graphCode: null,
      },
      {
        answer: () => new Response(SENTINEL, { status: 403 }),
        kind: "token_refused",
        httpStatus: 403,
        graphCode: null,
      },
      ...[4, 17, 32, 613].map((code) => ({
        answer: jsonAnswer(400, errorBody(code)),
        kind: "rate_limited",
        httpStatus: 400,
        graphCode: code,
      })),
      { answer: jsonAnswer(400, errorBody(100)), kind: "failed", httpStatus: 400, graphCode: 100 },
    ];

    for (const expected of cases) {
      const double = doubleAnswering(expected.answer);
      const error = await failureOf(() =>
        fetchRecentInstagramMedia("infolomba", CREDENTIALS, double),
      );
      expect(error).toMatchObject({
        name: "InstagramGraphError",
        kind: expected.kind,
        httpStatus: expected.httpStatus,
        graphCode: expected.graphCode,
        message: `instagram_graph_${expected.kind}`,
      });
      assertHoldsNoSecret(error);
    }
  });

  it("answers failed for a body that is not JSON, a body with no media list, a network failure and the timeout, with no text of the answer", async () => {
    const notJson = doubleAnswering(() => new Response(`${SENTINEL} bukan json`, { status: 200 }));
    const noMediaList = doubleAnswering(jsonAnswer(200, {}));
    const networkFailure = vi.fn<typeof fetch>().mockRejectedValue(new Error(SENTINEL));
    const neverAnswers = vi.fn<typeof fetch>(
      (_address, init) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => reject(new Error(SENTINEL)));
        }),
    );

    const errors = [
      await failureOf(() => fetchRecentInstagramMedia("infolomba", CREDENTIALS, notJson)),
      await failureOf(() => fetchRecentInstagramMedia("infolomba", CREDENTIALS, noMediaList)),
      await failureOf(() => fetchRecentInstagramMedia("infolomba", CREDENTIALS, networkFailure)),
    ];
    vi.useFakeTimers();
    const timedOut = failureOf(() =>
      fetchRecentInstagramMedia("infolomba", CREDENTIALS, neverAnswers),
    );
    await vi.advanceTimersByTimeAsync(20_000);
    errors.push(await timedOut);

    expect(errors.map((error) => error.kind)).toEqual(["failed", "failed", "failed", "failed"]);
    expect(errors.map((error) => error.message)).toEqual(
      Array.from({ length: 4 }, () => "instagram_graph_failed"),
    );
    expect(errors.map((error) => error.httpStatus)).toEqual([200, 200, null, null]);
    for (const error of errors) assertHoldsNoSecret(error);
  });

  it("refuses a username outside the handle pattern before any request", async () => {
    const double = doubleAnswering();

    for (const username of ["info lomba", "", "a".repeat(31), "InfoLomba"]) {
      const error = await failureOf(() => fetchRecentInstagramMedia(username, CREDENTIALS, double));
      expect(error.kind).toBe("failed");
    }

    expect(double).not.toHaveBeenCalled();
  });
});

describe("downloadInstagramImage", () => {
  it("downloads an image from the Instagram CDN with its type", async () => {
    for (const address of [
      "https://scontent.cdninstagram.com/a.png",
      "https://scontent-sin6-1.xx.fbcdn.net/b.png",
    ]) {
      tracing.suppressTracing.mockClear();
      const double = doubleAnswering(() => new Response(PNG_BYTES, { status: 200 }));

      const image = await downloadInstagramImage(address, double);

      expect(image).toEqual({ bytes: PNG_BYTES, contentType: "image/png" });
      expect(double.mock.calls[0]?.[1]?.redirect).toBe("error");
      expect(tracing.suppressTracing).toHaveBeenCalledTimes(1);
    }
  });

  it("answers null for another host, a link that is not https, a refused answer, an image over 8 MB and bytes that are not an image", async () => {
    for (const address of [
      "https://evil.example/a.png",
      "http://scontent.cdninstagram.com/a.png",
    ]) {
      const double = doubleAnswering();
      expect(await downloadInstagramImage(address, double)).toBeNull();
      expect(double).not.toHaveBeenCalled();
    }

    const address = "https://scontent.cdninstagram.com/a.png";
    const refusedAnswers: Array<() => Response> = [
      () => new Response("tidak ada", { status: 404 }),
      () =>
        new Response(PNG_BYTES, {
          status: 200,
          headers: { "content-length": `${OVER_ONE_IMAGE_BYTES}` },
        }),
      () => new Response(new Uint8Array(OVER_ONE_IMAGE_BYTES), { status: 200 }),
      () => new Response("bukan gambar", { status: 200 }),
    ];
    for (const answer of refusedAnswers) {
      expect(await downloadInstagramImage(address, doubleAnswering(answer))).toBeNull();
    }
    const rejecting = vi.fn<typeof fetch>().mockRejectedValue(new Error(SENTINEL));
    expect(await downloadInstagramImage(address, rejecting)).toBeNull();
  });
});
