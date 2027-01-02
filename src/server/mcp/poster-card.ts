import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/mcp/poster-card");

import {
  ResourceNotFoundError,
  type ListResourcesResult,
  type ReadResourceResult,
} from "@modelcontextprotocol/server";
import { resolveSiteOrigin } from "@/config/site-url";
import { CHAT_POSTER_MIME_TYPE } from "@/server/mcp/chat-poster-picture";

export const POSTER_CARD_URI = "ui://lombakita/repost-poster.html";
const POSTER_CARD_MIME_TYPE = "text/html;profile=mcp-app";
const POSTER_CARD_NAME = "repost-poster.html";

// The chat runs this page in a sandbox of its own and hands it the answer of the tool. Every value
// of that answer is written by someone else, so it enters the page as a property and never as HTML.
const toPosterCardPage = (siteOrigin: string): string => `<!doctype html>
<html lang="id">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<style>
:root{color-scheme:light dark}
*{box-sizing:border-box}
body{margin:0;padding:12px;display:flow-root;background:transparent;color:CanvasText;font-family:system-ui,sans-serif;font-size:14px}
p{margin:0}
img{display:block;max-width:100%;max-height:480px}
button{min-height:44px;margin-top:8px;padding:0 16px;border:1px solid currentColor;border-radius:999px;background:transparent;color:CanvasText;font:inherit;white-space:nowrap;cursor:pointer}
button:focus-visible{outline:2px solid CanvasText;outline-offset:2px}
[hidden]{display:none!important}
</style>
</head>
<body>
<p id="notice" role="status">Memuat poster</p>
<img id="poster" alt="" hidden>
<button id="open-page" type="button" hidden>Buka halaman lomba</button>
<script>
const SITE_ORIGIN = ${JSON.stringify(siteOrigin)};
const PICTURE_MIME_TYPE = ${JSON.stringify(CHAT_POSTER_MIME_TYPE)};
const notice = document.getElementById("notice");
const poster = document.getElementById("poster");
const pageButton = document.getElementById("open-page");
let lastRequestId = 1;
let hasResult = false;
let pageAddress = null;
let fallbackAddress = null;

const send = (message) => window.parent.postMessage({ jsonrpc: "2.0", ...message }, "*");

const tellSize = () => {
  const { scrollWidth: width, scrollHeight: height } = document.body;
  send({ method: "ui/notifications/size-changed", params: { width, height } });
};

const siteAddressOf = (address) => {
  try {
    return new URL(address).origin === SITE_ORIGIN ? address : null;
  } catch {
    return null;
  }
};

const pictureAddressOf = (content) => {
  const block = content.find((item) => item.type === "image" && item.mimeType === PICTURE_MIME_TYPE);
  return block ? "data:" + PICTURE_MIME_TYPE + ";base64," + block.data : null;
};

const showSentence = () => {
  poster.hidden = true;
  notice.textContent = "Poster tidak dapat ditampilkan di sini.";
  notice.hidden = false;
};

const showPicture = (address) => {
  if (address === null) return showSentence();
  poster.src = address;
};

const showResult = ({ content = [], structuredContent = {}, isError }) => {
  hasResult = true;
  const answer = isError ? {} : structuredContent;
  pageAddress = siteAddressOf(answer.url);
  pageButton.hidden = pageAddress === null;
  if (isError) return showSentence();
  const pictureAddress = pictureAddressOf(content);
  const previewAddress = siteAddressOf(answer.previewUrl);
  fallbackAddress = pictureAddress === null ? null : previewAddress;
  if (answer.title) poster.alt = "Poster " + answer.title.listingText;
  showPicture(pictureAddress ?? previewAddress);
};

// A chat whose theme differs from the computer's would otherwise get text of the computer's theme.
const followTheme = (theme) => {
  if (theme !== "light" && theme !== "dark") return;
  document.documentElement.style.setProperty("color-scheme", theme);
};

poster.addEventListener("load", () => {
  notice.hidden = true;
  poster.hidden = false;
});

poster.addEventListener("error", () => {
  const nextAddress = fallbackAddress;
  fallbackAddress = null;
  showPicture(nextAddress);
});

pageButton.addEventListener("click", () => {
  lastRequestId += 1;
  send({ id: lastRequestId, method: "ui/open-link", params: { url: pageAddress } });
});

window.addEventListener("message", (event) => {
  if (event.source !== window.parent) return;
  const message = event.data;
  if (!message || message.jsonrpc !== "2.0") return;
  if (message.id === 1 && message.result) {
    followTheme(message.result.hostContext?.theme);
    send({ method: "ui/notifications/initialized" });
    // Reports the size once at the start and again after each change of it.
    new ResizeObserver(tellSize).observe(document.body);
  }
  if (message.method === "ping") send({ id: message.id, result: {} });
  if (message.method === "ui/notifications/tool-result") showResult(message.params);
  if (message.method === "ui/notifications/tool-cancelled" && !hasResult) showSentence();
  if (message.method === "ui/notifications/host-context-changed") followTheme(message.params.theme);
});

send({
  id: 1,
  method: "ui/initialize",
  params: {
    protocolVersion: "2026-01-26",
    appInfo: { name: "poster-card", version: "1.0.0" },
    appCapabilities: { availableDisplayModes: ["inline"] },
  },
});
</script>
</body>
</html>
`;

export const listPosterCardResources = (): ListResourcesResult => ({
  resources: [{ uri: POSTER_CARD_URI, name: POSTER_CARD_NAME, mimeType: POSTER_CARD_MIME_TYPE }],
});

/**
 * The card page, which holds no data of anybody. Throws the package's not-found error for every
 * other address.
 */
export const readPosterCardResource = (uri: string): ReadResourceResult => {
  if (uri !== POSTER_CARD_URI) throw new ResourceNotFoundError(uri);
  const siteOrigin = new URL(resolveSiteOrigin()).origin;
  const ui = { csp: { resourceDomains: [siteOrigin] }, prefersBorder: true };
  return {
    contents: [
      {
        uri: POSTER_CARD_URI,
        mimeType: POSTER_CARD_MIME_TYPE,
        text: toPosterCardPage(siteOrigin),
        _meta: { ui },
      },
    ],
  };
};
