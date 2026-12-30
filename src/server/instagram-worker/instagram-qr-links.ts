import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/instagram-worker/instagram-qr-links");

import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import sharp from "sharp";
import { logger } from "@/lib/logger";
import { UNNAMED_GUIDEBOOK } from "@/lib/reposts/repost-field-labels";
import { MAX_REPOST_GUIDEBOOKS } from "@/lib/reposts/repost-limits";
import {
  leadsToPromoAccount,
  namesPromoAccount,
} from "@/server/instagram-worker/instagram-promo-site";
import {
  PROMO_LINK_REMOVED_NOTE,
  PROMO_NAME_IN_LINK_NOTE,
  qrAddressNote,
  QR_LINK_NOTE,
} from "@/server/instagram-worker/instagram-review-notes";
import { acceptedLinkOf } from "@/server/reposts/repost-body-readers";
import {
  guidebookIdentityOf,
  readRepostGuidebooks,
  type RepostGuidebookInput,
} from "@/server/reposts/repost-guidebook-list";
import { repostLinkKey } from "@/server/reposts/repost-link-key";
import { isPersonLink } from "@/server/reposts/repost-person-link";
import { withoutInvisibleCharacters } from "@/server/reposts/repost-printed-links";
import type { ReadingCheck } from "@/server/reposts/repost-reading-checks";
import { MAX_STORED_IMAGE_INPUT_PIXELS } from "@/server/reposts/repost-stored-image";

const MAX_QR_IMAGE_SIDE_PX = 2048;
const QR_TIME_LIMIT_PER_POST_MS = 15_000;

type QrReader = typeof import("zxing-wasm/reader");

// The library fetches its wasm file from a CDN unless it is handed the bytes of the file.
const loadQrReader = async (): Promise<QrReader> => {
  const reader = await import("zxing-wasm/reader");
  const wasmPath = createRequire(import.meta.url).resolve("zxing-wasm/reader/zxing_reader.wasm");
  const wasmFile = await readFile(wasmPath);
  const wasmBinary = new Uint8Array(wasmFile).buffer;
  reader.prepareZXingModule({ overrides: { wasmBinary } });
  return reader;
};

// A transparent pixel is laid on white, so a code on a transparent ground stays readable.
const rgbaPixelsOf = async (bytes: Uint8Array): Promise<ImageData> => {
  const { data, info } = await sharp(bytes, { limitInputPixels: MAX_STORED_IMAGE_INPUT_PIXELS })
    .rotate()
    .resize(MAX_QR_IMAGE_SIDE_PX, MAX_QR_IMAGE_SIDE_PX, {
      fit: "inside",
      withoutEnlargement: true,
    })
    .flatten({ background: "#ffffff" })
    .toColourspace("srgb")
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const pixels = new Uint8ClampedArray(data);
  return { data: pixels, width: info.width, height: info.height, colorSpace: "srgb" };
};

// Only the name of the error is logged, because its message can hold what the code says.
const logUnreadQrCode = (postId: string, error: unknown): void => {
  const errorName = error instanceof Error ? error.name : "unknown";
  logger.warn("instagram.worker.qr-read-failed", { postId, error: errorName });
};

const qrTextsOfImage = async (
  reader: QrReader,
  bytes: Uint8Array,
  postId: string,
): Promise<string[]> => {
  try {
    const pixels = await rgbaPixelsOf(bytes);
    const codes = await reader.readBarcodes(pixels, { formats: ["QRCode"] });
    return codes.map((code) => code.text.trim());
  } catch (error) {
    logUnreadQrCode(postId, error);
    return [];
  }
};

type QrTexts = { texts: string[]; isTimeOver: boolean };

// The time is asked before each image, so an image already started is read to its end.
const qrTextsOfImages = async (images: readonly Uint8Array[], postId: string): Promise<QrTexts> => {
  const texts: string[] = [];
  try {
    const reader = await loadQrReader();
    const deadline = performance.now() + QR_TIME_LIMIT_PER_POST_MS;
    for (const bytes of images) {
      if (performance.now() >= deadline) {
        logger.warn("instagram.worker.qr-read-timed-out", { postId });
        return { texts, isTimeOver: true };
      }
      texts.push(...(await qrTextsOfImage(reader, bytes, postId)));
    }
  } catch (error) {
    logUnreadQrCode(postId, error);
  }
  return { texts, isTimeOver: false };
};

export type QrWebAddresses = {
  addresses: string[];
  // True when the time for the post ran out before every image was read.
  isTimeOver: boolean;
};

/**
 * The distinct http and https addresses of the QR codes in the images of one post, as the codes say
 * them. An image or a library that fails counts as no code, and it and the end of the time limit are
 * logged with the post id. No address is opened.
 */
export const readQrWebAddresses = async (
  images: readonly Uint8Array[],
  postId: string,
): Promise<QrWebAddresses> => {
  const { texts, isTimeOver } = await qrTextsOfImages(images, postId);
  const addresses = texts.filter((text) => repostLinkKey(text) !== null);
  return { addresses: [...new Set(addresses)], isTimeOver };
};

// The addresses of the codes that may stand as a link of a listing. isPromoCodeLeftOut is true when
// a code that leads to a promo account, directly or through another address, is not among them.
export type QrLinks = { links: string[]; isTimeOver: boolean; isPromoCodeLeftOut: boolean };

/** The addresses in the QR codes of the images of one post that may stand as a link of a listing. */
export const qrLinksOfImages = async (
  images: readonly Uint8Array[],
  postId: string,
): Promise<QrLinks> => {
  const { addresses, isTimeOver } = await readQrWebAddresses(images, postId);
  const visibleAddresses = addresses.map(withoutInvisibleCharacters);
  const accepted = visibleAddresses.map(acceptedLinkOf).filter((link) => link !== null);
  const links = accepted.filter((link) => !leadsToPromoAccount(link));
  const isPromoCodeLeftOut = links.length < accepted.length;
  return { links: [...new Set(links)], isTimeOver, isPromoCodeLeftOut };
};

/**
 * What staff are told of codes that fill nothing: each address that may stand as a link, that one of
 * them names a promo account, and that a promo account's code was not used, without its address.
 */
export const unfilledQrNotesOf = ({ links, isPromoCodeLeftOut }: QrLinks): string[] => {
  const addressNotes = links.map(qrAddressNote);
  const namedNotes = links.some(namesPromoAccount) ? [PROMO_NAME_IN_LINK_NOTE] : [];
  const removedNotes = isPromoCodeLeftOut ? [PROMO_LINK_REMOVED_NOTE] : [];
  return [...addressNotes, ...namedNotes, ...removedNotes];
};

export type QrGuidebookFill = {
  guidebooks: RepostGuidebookInput[];
  checks: ReadingCheck[];
  // The notes of the whole draft.
  notes: string[];
};

const isQrOnlyGuidebookCheck = (check: ReadingCheck): boolean =>
  check.field === "guidebook_link" && check.reason === "qr_only";

// A full list keeps its check, so that staff still see that the post shows a guidebook as a code.
const withCodeLinkListed = (fill: QrGuidebookFill, link: string): QrGuidebookFill => {
  const { guidebooks, checks } = fill;
  const identity = guidebookIdentityOf({ url: link, fileId: null });
  const isListed = guidebooks.some((one) => guidebookIdentityOf(one) === identity);
  const settledChecks = checks.filter((check) => !isQrOnlyGuidebookCheck(check));
  if (isListed) return { ...fill, checks: settledChecks };
  if (guidebooks.length >= MAX_REPOST_GUIDEBOOKS) return fill;
  const added = readRepostGuidebooks([{ name: UNNAMED_GUIDEBOOK, url: link }]);
  return { guidebooks: [...guidebooks, ...added], checks: settledChecks, notes: [QR_LINK_NOTE] };
};

/**
 * The guidebook list, checks and notes of a draft whose post shows a guidebook only as a QR code.
 * The one link the codes give joins the list, unless it leads to a person, and staff are told of a
 * promo account's code beside it. Of two or more, or when the time for the codes ran out, none is
 * chosen and each is told. The codes are read only for such a draft, and nothing given is changed.
 */
export const withQrGuidebook = async (
  guidebooks: RepostGuidebookInput[],
  checks: ReadingCheck[],
  readQrLinks: () => Promise<QrLinks>,
): Promise<QrGuidebookFill> => {
  const unchanged: QrGuidebookFill = { guidebooks, checks, notes: [] };
  const guidebookChecks = checks.filter(isQrOnlyGuidebookCheck);
  if (guidebookChecks.length === 0) return unchanged;
  const qrLinks = await readQrLinks();
  const { links, isTimeOver, isPromoCodeLeftOut } = qrLinks;
  const told: QrGuidebookFill = { ...unchanged, notes: unfilledQrNotesOf(qrLinks) };
  if (links.length > 1 || isTimeOver) return told;
  const [link] = links;
  if (link === undefined || isPersonLink(link)) return isPromoCodeLeftOut ? told : unchanged;
  const filled = withCodeLinkListed(unchanged, link);
  if (!isPromoCodeLeftOut) return filled;
  return { ...filled, notes: [...filled.notes, PROMO_LINK_REMOVED_NOTE] };
};
