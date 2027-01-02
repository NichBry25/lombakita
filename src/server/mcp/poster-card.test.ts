// @vitest-environment node
//
// The card page run in a window of its own with its script switched on. The test is the parent
// window: it reads what the page sends and hands the page the messages of a chat.

// @ts-expect-error jsdom ships no type declarations
import { JSDOM } from "jsdom";
import { describe, expect, it } from "vitest";
import { resolveSiteOrigin } from "@/config/site-url";
import { POSTER_CARD_URI, readPosterCardResource } from "@/server/mcp/poster-card";

const SENTENCE = "Poster tidak dapat ditampilkan di sini.";
const SITE = new URL(resolveSiteOrigin()).origin;
const PAGE_ADDRESS = `${SITE}/competitions/ruang/lomba`;
const PREVIEW_ADDRESS = `${SITE}/api/v1/competitions/lomba-id/share-image/gambar-id`;
const PICTURE_DATA = "R0FNQkFSUkFIQVNJQQ==";
const PICTURE_ADDRESS = `data:image/jpeg;base64,${PICTURE_DATA}`;

type Sent = { jsonrpc: string; id?: number; method?: string; params?: Record<string, unknown> };

const cardPage = (): string =>
  (readPosterCardResource(POSTER_CARD_URI).contents[0] as { text: string }).text;

const openCard = () => {
  const sent: Sent[] = [];
  const parent = { postMessage: (message: Sent) => sent.push(message) };
  const dom = new JSDOM(cardPage(), {
    runScripts: "dangerously",
    beforeParse(window: Record<string, unknown>) {
      Object.defineProperty(window, "parent", { value: parent, configurable: true });
      // jsdom measures nothing, so the stand-in reports one size when it is asked to watch.
      window.ResizeObserver = class {
        constructor(private report: () => void) {}
        observe() {
          this.report();
        }
      };
    },
  });
  const window = dom.window as Window & typeof globalThis & { injected?: boolean };
  const { document } = window;

  const receive = (data: unknown, source: unknown = parent) => {
    const event = new window.MessageEvent("message", { data });
    Object.defineProperty(event, "source", { value: source });
    window.dispatchEvent(event);
  };
  const giveResult = (params: Record<string, unknown>, source: unknown = parent) =>
    receive({ jsonrpc: "2.0", method: "ui/notifications/tool-result", params }, source);

  const poster = document.querySelector<HTMLImageElement>("#poster")!;
  const notice = document.querySelector<HTMLElement>("#notice")!;
  const button = document.querySelector<HTMLButtonElement>("#open-page")!;
  const firePosterEvent = (type: "load" | "error") => poster.dispatchEvent(new window.Event(type));
  const answerStart = (result: Record<string, unknown>) =>
    receive({ jsonrpc: "2.0", id: 1, result });
  const changeContext = (params: Record<string, unknown>) =>
    receive({ jsonrpc: "2.0", method: "ui/notifications/host-context-changed", params });
  const cancelCall = () =>
    receive({
      jsonrpc: "2.0",
      method: "ui/notifications/tool-cancelled",
      params: { reason: "user action" },
    });
  const colorScheme = () => document.documentElement.style.getPropertyValue("color-scheme");

  return {
    window,
    document,
    sent,
    receive,
    giveResult,
    poster,
    notice,
    button,
    firePosterEvent,
    answerStart,
    changeContext,
    cancelCall,
    colorScheme,
  };
};

const answerOf = (overrides: Record<string, unknown> = {}) => ({
  url: PAGE_ADDRESS,
  title: { listingText: "Lomba Uji" },
  position: 1,
  posterCount: 1,
  previewUrl: PREVIEW_ADDRESS,
  ...overrides,
});

const textBlock = { type: "text", text: "{}" };
const imageBlock = { type: "image", data: PICTURE_DATA, mimeType: "image/jpeg" };

const resultWith = (content: unknown[], overrides: Record<string, unknown> = {}) => ({
  content,
  structuredContent: answerOf(overrides),
  isError: false,
});

describe("the poster card", () => {
  it("shows the picture of the answer", () => {
    const card = openCard();

    expect(card.notice.textContent).toBe("Memuat poster");
    expect(card.sent[0]).toMatchObject({
      id: 1,
      method: "ui/initialize",
      params: { protocolVersion: "2026-01-26" },
    });
    card.receive({ jsonrpc: "2.0", id: 1, result: {} });
    card.receive({ jsonrpc: "2.0", id: 7, method: "ping" });
    card.giveResult(resultWith([textBlock, imageBlock]));
    card.firePosterEvent("load");

    expect(card.sent.slice(1).map(({ method, id }) => method ?? id)).toEqual([
      "ui/notifications/initialized",
      "ui/notifications/size-changed",
      7,
    ]);
    expect(card.sent.at(-1)).toEqual({ jsonrpc: "2.0", id: 7, result: {} });
    expect(card.poster.getAttribute("src")).toBe(PICTURE_ADDRESS);
    expect(card.poster.alt).toBe("Poster Lomba Uji");
    expect(card.poster.hidden).toBe(false);
    expect(card.notice.hidden).toBe(true);
    expect(card.button.hidden).toBe(false);
  });

  it("shows the preview address when the answer holds no picture", () => {
    const card = openCard();

    card.giveResult(resultWith([textBlock]));
    const withoutPicture = card.poster.getAttribute("src");
    // A picture that does not load gives way to the preview address, once.
    card.giveResult(resultWith([textBlock, imageBlock]));
    card.firePosterEvent("error");
    const afterFailedPicture = card.poster.getAttribute("src");
    card.firePosterEvent("error");

    expect(withoutPicture).toBe(PREVIEW_ADDRESS);
    expect(afterFailedPicture).toBe(PREVIEW_ADDRESS);
    expect(card.notice.textContent).toBe(SENTENCE);
    expect(card.notice.hidden).toBe(false);
    expect(card.poster.hidden).toBe(true);
  });

  it("says so when there is neither", () => {
    const card = openCard();

    card.giveResult(resultWith([textBlock], { previewUrl: null }));

    expect(card.notice.textContent).toBe(SENTENCE);
    expect(card.notice.hidden).toBe(false);
    expect(card.poster.hidden).toBe(true);
    expect(card.poster.getAttribute("src")).toBeNull();
    expect(card.button.hidden).toBe(false);
  });

  it("says so for an error answer and shows no button", () => {
    const card = openCard();

    card.giveResult({ ...resultWith([textBlock, imageBlock]), isError: true });

    expect(card.notice.textContent).toBe(SENTENCE);
    expect(card.poster.hidden).toBe(true);
    expect(card.poster.getAttribute("src")).toBeNull();
    expect(card.button.hidden).toBe(true);
  });

  it("says so when the call was cancelled", () => {
    const card = openCard();

    card.cancelCall();

    expect(card.notice.textContent).toBe(SENTENCE);
    expect(card.notice.hidden).toBe(false);
    expect(card.poster.hidden).toBe(true);
    expect(card.poster.getAttribute("src")).toBeNull();
    expect(card.button.hidden).toBe(true);
  });

  it("a cancelled notice after a result changes nothing", () => {
    const card = openCard();
    card.giveResult(resultWith([textBlock, imageBlock]));
    card.firePosterEvent("load");

    card.cancelCall();

    expect(card.poster.getAttribute("src")).toBe(PICTURE_ADDRESS);
    expect(card.poster.hidden).toBe(false);
    expect(card.notice.hidden).toBe(true);
    expect(card.button.hidden).toBe(false);
  });

  it("follows the theme of the chat, at the start and after a change", () => {
    const card = openCard();

    card.answerStart({ hostContext: { theme: "dark" } });
    const atStart = card.colorScheme();
    card.changeContext({ theme: "light" });
    const afterChange = card.colorScheme();
    // A notice without a theme is about another part of the context.
    card.changeContext({ displayMode: "inline" });

    expect(atStart).toBe("dark");
    expect(afterChange).toBe("light");
    expect(card.colorScheme()).toBe("light");
  });

  it("ignores a theme that is neither light nor dark", () => {
    const card = openCard();

    card.answerStart({ hostContext: { theme: "sepia" } });
    const atStart = card.colorScheme();
    card.changeContext({ theme: "dark" });
    card.changeContext({ theme: "sepia" });

    expect(atStart).toBe("");
    expect(card.colorScheme()).toBe("dark");
  });

  it("a title with markup stays text", () => {
    const card = openCard();
    const title = 'x"><img src="x" onerror="window.injected = true">';

    card.giveResult(resultWith([textBlock, imageBlock], { title: { listingText: title } }));
    card.firePosterEvent("load");

    expect(card.document.querySelectorAll("img")).toHaveLength(1);
    expect(card.document.querySelector("[onerror]")).toBeNull();
    expect(card.document.querySelector<HTMLImageElement>("img")!.alt).toBe(`Poster ${title}`);
    expect(card.window.injected).toBeUndefined();
  });

  it("takes no message from another window", () => {
    const card = openCard();

    card.giveResult(resultWith([textBlock, imageBlock]), { postMessage: () => undefined });

    expect(card.notice.textContent).toBe("Memuat poster");
    expect(card.poster.getAttribute("src")).toBeNull();
    expect(card.button.hidden).toBe(true);
  });

  it("uses no address of another site", () => {
    const addresses = cardPage().match(/https?:\/\/[^"'\s)<]+/g) ?? [];
    expect(addresses.filter((address) => !address.startsWith(SITE))).toEqual([]);
    const card = openCard();

    card.giveResult(
      resultWith([textBlock], {
        url: "https://jahat.example/competitions/ruang/lomba",
        previewUrl: "https://jahat.example/poster.jpg",
      }),
    );

    expect(card.poster.getAttribute("src")).toBeNull();
    expect(card.notice.textContent).toBe(SENTENCE);
    expect(card.button.hidden).toBe(true);
  });

  it("asks the chat to open the page", () => {
    const card = openCard();
    card.giveResult(resultWith([textBlock, imageBlock]));

    card.button.click();

    expect(card.button.tagName).toBe("BUTTON");
    expect(card.button.textContent).toBe("Buka halaman lomba");
    expect(card.button.tabIndex).toBe(0);
    expect(card.sent.at(-1)).toEqual({
      jsonrpc: "2.0",
      id: 2,
      method: "ui/open-link",
      params: { url: PAGE_ADDRESS },
    });
  });
});
