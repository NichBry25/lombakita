import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/instagram-worker/instagram-promo-post");

import { randomUUID } from "node:crypto";
import { DrizzleQueryError } from "drizzle-orm";
import { logger } from "@/lib/logger";
import { UNNAMED_GUIDEBOOK } from "@/lib/reposts/repost-field-labels";
import { REPOST_IMAGE_EXTENSIONS } from "@/lib/reposts/repost-image-rules";
import { withoutUnseenNameCharacters } from "@/lib/reposts/repost-prize-text";
import { normalizeSearchText } from "@/lib/text/search-match";
import {
  attachCompetitionImage,
  competitionImageKeyPrefix,
  deleteObjectAfterCommit,
} from "@/server/competitions/competition-image-service";
import type { Database } from "@/server/db/client";
import {
  downloadInstagramImage,
  type DownloadedImage,
  type InstagramGraphCredentials,
  type InstagramMedia,
} from "@/server/instagram-worker/instagram-graph-client";
import { captionPartsNotInDraft } from "@/server/instagram-worker/instagram-caption-comparison";
import {
  decidingReadingOf,
  isDropVerdict,
  verdictNameOf,
  type DropVerdict,
  type JudgedReading,
} from "@/server/instagram-worker/instagram-drop-agreement";
import { organiserWebsiteOf } from "@/server/instagram-worker/instagram-organiser-website";
import { logClosedByCompletedYear } from "@/server/instagram-worker/instagram-open-cabang";
import { isPriceWithoutAmount } from "@/server/instagram-worker/instagram-post-checks";
import {
  draftWithSecondReading,
  verdictOfReading,
  type DraftReading,
  type PostKeys,
  type PostReading,
  type PostVerdict,
  type UnsettledVerdictCause,
} from "@/server/instagram-worker/instagram-post-verdict";
import {
  isPromoName,
  organiserHandleOf,
  type PromoInstagramAccount,
} from "@/server/instagram-worker/instagram-promo-accounts";
import { leadsToPromoAccount } from "@/server/instagram-worker/instagram-promo-site";
import {
  CABANG_LINK_FIELDS,
  promoGuidebookNotesOf,
  promoWebsiteNotesOf,
  withPromoLinkNotes,
  withVisibleLinks,
} from "@/server/instagram-worker/instagram-promo-link-notes";
import {
  qrLinksOfImages,
  unfilledQrNotesOf,
  withQrGuidebook,
  type QrLinks,
} from "@/server/instagram-worker/instagram-qr-links";
import {
  buildWorkerReviewNotes,
  captionNotInDraftNote,
  contradictionNotesOf,
  decidedValueNotesOf,
  leftOutNotesAt,
  namedCabangNote,
  NO_REGISTRATION_WAY_NOTE,
  NUMBER_LINK_NOTE,
  pricesOverNote,
  PROMO_LINK_REMOVED_NOTE,
  promoNamedNotesOf,
  QR_LINK_NOTE,
  QR_UNREAD_NOTE,
  ranksNotInPrizesNote,
  SEVERAL_REGISTRATION_WAYS_NOTE,
  unclearRegistrationNote,
  UNREAD_FEE_AMOUNT_NOTE,
  withDraftNotes,
  type WorkerReviewNotes,
} from "@/server/instagram-worker/instagram-review-notes";
import {
  claimInstagramPost,
  finishInstagramPost,
  instagramPostDatabaseError,
  instagramPostLinkOf,
  instagramPostMarkError,
  markInstagramPostReadingFailed,
  releaseInstagramPostClaim,
  type SeenPostFinish,
} from "@/server/instagram-worker/instagram-seen-post-store";
import { INSTAGRAM_WORKER_USER_ID } from "@/server/instagram-worker/instagram-worker-account";
import { reserveWorkerModelCall } from "@/server/instagram-worker/instagram-worker-call-cap";
import { OperatorActorError } from "@/server/platform-ops/operator-actor";
import { type RepostCabangInput } from "@/server/reposts/repost-category-fields";
import { RepostError } from "@/server/reposts/repost-error";
import type { RepostInput, RepostRow } from "@/server/reposts/repost-fields";
import type { RepostGuidebookInput } from "@/server/reposts/repost-guidebook-list";
import { repostLinkKey } from "@/server/reposts/repost-link-key";
import { findRepostLinkHolderId } from "@/server/reposts/repost-link-guard";
import type { CheckedRepostReading, ReadingCheck } from "@/server/reposts/repost-reading-checks";
import { ReadingServiceFailure } from "@/server/reposts/repost-reading-error";
import {
  leftOutUnlessPosterFilled,
  readingLeftOutOf,
  type LeftOutEntry,
} from "@/server/reposts/repost-reading-left-out";
import {
  withPlainLinkHosts,
  yearReferenceOfPost,
  type CalendarMonth,
  type JsonObject,
} from "@/server/reposts/repost-reading-proposal";
import { ReadingCapReached, readPromoPostInMemory } from "@/server/reposts/repost-reading-service";
import { pricesOverSince, ranksNotInPrizes } from "@/server/reposts/repost-reading-warnings";
import {
  withoutSettledQrChecks,
  withRegistrationWays,
  type RegisteredRepostReading,
  type RegistrationLinkOrigin,
  type RegistrationWay,
} from "@/server/reposts/repost-registration-way";
import {
  clearWorkerMissingImages,
  createStaffRepostDraft,
  type WorkerDraftColumns,
} from "@/server/reposts/repost-staff-service";
import { putObject } from "@/server/storage/r2.client";

export const PROMO_POST_MAX_AGE_DAYS = 30;

const DAY_MS = 24 * 60 * 60 * 1000;
const HTTP_BAD_REQUEST = 400;
const HTTP_UNAUTHORIZED = 401;
const HTTP_PAYMENT_REQUIRED = 402;
const HTTP_FORBIDDEN = 403;
const NOTHING_TO_READ_CODE = "repost_reading_nothing_to_read";

export type PromoPostContext = {
  db: Database;
  now: Date;
  credentials: InstagramGraphCredentials;
};

export type RunStopReason =
  | "key_refused"
  | "model_refused"
  | "reading_unavailable"
  | "token_refused"
  | "actor_refused";

export type PromoPostResult =
  | { kind: "too_old" }
  | { kind: "already_claimed" }
  | { kind: "cap_reached" }
  | { kind: "run_stopped"; reason: RunStopReason }
  | {
      kind: "recorded";
      outcome: SeenPostFinish["outcome"] | "reading_failed";
      draftId: string | null;
    };

type PostRun = {
  post: InstagramMedia;
  account: PromoInstagramAccount;
  context: PromoPostContext;
  // The month a date of the post without a year is completed from.
  yearReference: CalendarMonth;
  // Requests the post has sent. One the service refused by status, or that was never made, is not counted.
  modelCallsSent: number;
};

type ReadStep = { kind: "read"; value: PostReading } | { kind: "ended"; result: PromoPostResult };

const endedWith = (result: PromoPostResult): ReadStep => ({ kind: "ended", result });

type FinishDetails = Omit<SeenPostFinish, "modelCalls">;

type SkippedOutcome = "video" | "watermark" | "not_lomba" | "no_title" | "closed";

const isTooOld = (post: InstagramMedia, now: Date): boolean =>
  post.timestamp.getTime() < now.getTime() - PROMO_POST_MAX_AGE_DAYS * DAY_MS;

const markReadingFailed = (run: PostRun, spendAttempt: boolean): Promise<void> =>
  markInstagramPostReadingFailed(run.context.db, run.post.id, {
    spendAttempt,
    modelCalls: run.modelCallsSent,
  });

const finishPost = async (run: PostRun, details: FinishDetails): Promise<PromoPostResult> => {
  const finish = { ...details, modelCalls: run.modelCallsSent };
  const finished = await finishInstagramPost(run.context.db, run.post.id, finish);
  if (!finished) logger.warn("instagram.worker.claim-lost", { postId: run.post.id });
  return { kind: "recorded", outcome: details.outcome, draftId: details.draftId };
};

const finishSkipped = (run: PostRun, outcome: SkippedOutcome): Promise<PromoPostResult> =>
  finishPost(run, {
    outcome,
    draftId: null,
    duplicateOfId: null,
    judulKey: null,
    organizerKey: null,
    latestCloseAt: null,
  });

const finishAsDuplicate = (
  run: PostRun,
  keys: PostKeys,
  duplicateOfId: string | null,
): Promise<PromoPostResult> =>
  finishPost(run, { outcome: "duplicate", draftId: null, duplicateOfId, ...keys });

// A carousel whose answer carried no children list at all is not a video: it is read again later.
const isUnreadableMedia = (post: InstagramMedia): boolean => {
  if (post.mediaType === "IMAGE") return false;
  if (post.mediaType !== "CAROUSEL_ALBUM") return true;
  return post.hasChildrenList && post.imageUrls.length === 0;
};

const isCarouselWithoutChildrenList = (post: InstagramMedia): boolean =>
  post.mediaType === "CAROUSEL_ALBUM" && !post.hasChildrenList;

const runStopReasonOf = (error: RepostError): RunStopReason | null => {
  if (error instanceof ReadingServiceFailure) {
    const status = error.serviceStatus;
    if (status === HTTP_UNAUTHORIZED || status === HTTP_FORBIDDEN) return "key_refused";
    if (status === HTTP_BAD_REQUEST || status === HTTP_PAYMENT_REQUIRED) return "model_refused";
  }
  if (error.code === "repost_reading_unavailable") return "reading_unavailable";
  return null;
};

// A request the service refused by status, or that was never made, is not counted.
const wasRequestSent = (error: RepostError): boolean =>
  runStopReasonOf(error) === null && error.code !== NOTHING_TO_READ_CODE;

// A request refused as malformed fails the same way on every run, so it spends one of the post's
// tries. A refused key, a billing refusal or a missing reader is not the post's fault.
const spendsAttemptOnStop = (error: RepostError): boolean =>
  error instanceof ReadingServiceFailure && error.serviceStatus === HTTP_BAD_REQUEST;

const endAfterRefusedReading = async (run: PostRun, error: RepostError): Promise<ReadStep> => {
  if (wasRequestSent(error)) run.modelCallsSent += 1;
  const reason = runStopReasonOf(error);
  if (reason !== null) {
    await markReadingFailed(run, spendsAttemptOnStop(error));
    return endedWith({ kind: "run_stopped", reason });
  }
  await markReadingFailed(run, true);
  return endedWith({ kind: "recorded", outcome: "reading_failed", draftId: null });
};

const endAtCeiling = async (run: PostRun): Promise<ReadStep> => {
  await releaseInstagramPostClaim(run.context.db, run.post.id, run.modelCallsSent);
  return endedWith({ kind: "cap_reached" });
};

const reserveCallFor = ({ context }: PostRun): Promise<boolean> =>
  reserveWorkerModelCall(context.db, context.now);

// reserveCall counts the one request just before it is sent, and ReadingCapReached is thrown when it
// refuses at the day's ceiling.
const sendForReading = async (
  run: PostRun,
  images: DownloadedImage[],
  reserveCall: () => Promise<boolean>,
): Promise<PostReading> => {
  const { post, account, yearReference } = run;
  const input = {
    postId: post.id,
    account,
    caption: post.caption,
    imageBytes: images.map((image) => image.bytes),
    reserveCall,
  };
  const read = await readPromoPostInMemory(input, yearReference);
  run.modelCallsSent += 1;
  const sentImages = read.sentImageIndexes.flatMap((index) => images[index] ?? []);
  const { answer, reading, sentSources } = read;
  return { answer, reading, sentSources, downloadedImages: images, sentImages, yearReference };
};

// At the day's ceiling the claim is given back, so the post is read again on a later day.
const askReader = async (run: PostRun, images: DownloadedImage[]): Promise<ReadStep> => {
  try {
    const value = await sendForReading(run, images, () => reserveCallFor(run));
    return { kind: "read", value };
  } catch (error) {
    if (error instanceof ReadingCapReached) return endAtCeiling(run);
    if (!(error instanceof RepostError)) throw error;
    return endAfterRefusedReading(run, error);
  }
};

// Throws when the second request is not made or fails, and counts one that was sent.
const askReaderAgain = async (run: PostRun, images: DownloadedImage[]): Promise<PostReading> => {
  let isReserved = false;
  const reserveCall = async (): Promise<boolean> => {
    isReserved = await reserveCallFor(run);
    return isReserved;
  };
  try {
    return await sendForReading(run, images, reserveCall);
  } catch (error) {
    const isRefusedUnsent = error instanceof RepostError && !wasRequestSent(error);
    if (isReserved && !isRefusedUnsent) run.modelCallsSent += 1;
    throw error;
  }
};

// The slides are held in memory for the reading, only the slides the reading saw are attached to the draft, and a slide that fails to download is left out.
const downloadSlides = async (post: InstagramMedia): Promise<DownloadedImage[]> => {
  const downloaded: DownloadedImage[] = [];
  for (const link of post.imageUrls) {
    const image = await downloadInstagramImage(link);
    if (image !== null) downloaded.push(image);
  }
  return downloaded;
};

// The post is read again on a later run, up to its last try.
const endAsReadingFailed = async (run: PostRun): Promise<PromoPostResult> => {
  await markReadingFailed(run, true);
  return { kind: "recorded", outcome: "reading_failed", draftId: null };
};

const readPost = async (run: PostRun): Promise<ReadStep> => {
  const images = await downloadSlides(run.post);
  if (run.post.imageUrls.length > 0 && images.length === 0) {
    return endedWith(await endAsReadingFailed(run));
  }
  return askReader(run, images);
};

const withoutCabangPromoLinks = (category: RepostCabangInput): RepostCabangInput => {
  const cabang = { ...category };
  for (const field of CABANG_LINK_FIELDS) {
    const link = cabang[field];
    if (link && leadsToPromoAccount(link)) cabang[field] = null;
  }
  return cabang;
};

const guidebooksWithoutPromoDetails = (
  guidebooks: RepostGuidebookInput[],
): RepostGuidebookInput[] =>
  guidebooks
    .filter((guidebook) => guidebook.url === null || !leadsToPromoAccount(guidebook.url))
    .map((guidebook) =>
      isPromoName(guidebook.name) ? { ...guidebook, name: UNNAMED_GUIDEBOOK } : guidebook,
    );

// A promo account or a promo link in these fields would show the promo account as the listing's own.
const withoutPromoDetails = (base: RepostInput): RepostInput => {
  const input: RepostInput = { ...base };
  const website = input.organizerWebsiteUrl;
  if (typeof website === "string" && leadsToPromoAccount(website)) delete input.organizerWebsiteUrl;
  if (input.categories !== undefined) {
    input.categories = input.categories.map(withoutCabangPromoLinks);
  }
  if (input.guidebooks !== undefined) {
    input.guidebooks = guidebooksWithoutPromoDetails(input.guidebooks);
  }
  const { organizerDisplayName } = input;
  if (typeof organizerDisplayName === "string" && isPromoName(organizerDisplayName)) {
    delete input.organizerDisplayName;
  }
  if (input.contacts !== undefined) {
    input.contacts = input.contacts.filter((contact) => !isPromoName(contact.name));
  }
  return input;
};

type InstagramSource = {
  organiserHandle: string | null;
  sourcePostLink: string | null;
};

// Only the organiser the post prints names the source account, because the reading's own is the
// promo account. The source post link is the address of the post that was read and nothing else.
const withInstagramSource = (base: RepostInput, source: InstagramSource): RepostInput => {
  const input: RepostInput = { ...base, sourcePlatform: "instagram" };
  delete input.sourceAccount;
  delete input.originalPostUrl;
  if (source.organiserHandle !== null) input.sourceAccount = `@${source.organiserHandle}`;
  if (source.sourcePostLink !== null) input.originalPostUrl = source.sourcePostLink;
  return input;
};

const workerDraftInputOf = (base: RepostInput, source: InstagramSource): RepostInput =>
  withInstagramSource(withoutPromoDetails(base), source);

type DraftPlan = InstagramSource & {
  // The answer the reading was built from.
  answer: unknown;
  yearReference: CalendarMonth;
  reading: CheckedRepostReading;
  withPosterDefaults: RepostInput;
  images: DownloadedImage[];
  // The codes of the images, read once for every part of the draft that asks for them.
  readQrLinks: () => Promise<QrLinks>;
  leftOutImageCount: number;
  possibleDuplicateOfId: string | null;
  answerNotes: string[];
  // What the answer holds that the reading of it does not.
  leftOut: LeftOutEntry[];
  // Held in memory only, for the website and the ranks the caption prints.
  caption: string;
  now: Date;
};

// One cabang on its way into the draft, with the ways the post gives to register for it, where its
// link comes from and what staff are told about the cabang.
type CabangRegistration = {
  cabang: RepostCabangInput;
  // The cabang of the answer it was read from.
  answerCabang: JsonObject;
  ways: RegistrationWay[];
  linkOrigin: RegistrationLinkOrigin | "qr_code" | null;
  isQrCodeFirst: boolean;
  isAnotherWayFirst: boolean;
  notes: string[];
};

const cabangRegistrationsOf = ({
  reading,
  answerCabangOfCabang,
  waysOfCabang,
  linkSourceOfCabang,
  isAnotherWayFirstOfCabang,
}: RegisteredRepostReading): CabangRegistration[] =>
  (reading.proposal.categories ?? []).map((cabang, index) => {
    const { origin, isQrCodeFirst, isQrCodeSkipped } = linkSourceOfCabang[index]!;
    const ways = waysOfCabang[index] ?? [];
    const isAnotherWayFirst = isAnotherWayFirstOfCabang[index] ?? false;
    const notes = isQrCodeSkipped ? [QR_UNREAD_NOTE] : [];
    const answerCabang = answerCabangOfCabang[index] ?? {};
    const linkSource = { linkOrigin: origin, isQrCodeFirst, isAnotherWayFirst };
    return { cabang, answerCabang, ways, ...linkSource, notes };
  });

// The first call reads, and every later call answers what that one read.
const readOnce = <T>(read: () => Promise<T>): (() => Promise<T>) => {
  let reading: Promise<T> | null = null;
  return () => (reading ??= read());
};

// One link fills the cabang, also beside a promo account's code, which staff are told of. Of two or
// more, or when the time for the codes ran out, none is chosen, staff are told each, and the cabang
// keeps the link it holds. Staff are also told that a code could not be read, unless two or more
// addresses, or a promo account's code within the time, say what the codes hold.
const withQrLink = (registration: CabangRegistration, qrLinks: QrLinks): CabangRegistration => {
  if (!registration.isQrCodeFirst) return registration;
  const { links, isTimeOver, isPromoCodeLeftOut } = qrLinks;
  const [link, ...otherLinks] = links;
  if (link !== undefined && otherLinks.length === 0 && !isTimeOver) {
    const cabang = { ...registration.cabang, registrationUrl: link };
    const notes = [QR_LINK_NOTE, ...(isPromoCodeLeftOut ? [PROMO_LINK_REMOVED_NOTE] : [])];
    return { ...registration, cabang, linkOrigin: "qr_code", notes };
  }
  const isToldWithoutIt = links.length > 1 || (isPromoCodeLeftOut && !isTimeOver);
  const unreadNotes = isToldWithoutIt ? [] : [QR_UNREAD_NOTE];
  return { ...registration, notes: [...unfilledQrNotesOf(qrLinks), ...unreadNotes] };
};

const withQrLinks = async (
  registrations: CabangRegistration[],
  readQrLinks: () => Promise<QrLinks>,
): Promise<CabangRegistration[]> => {
  if (!registrations.some((registration) => registration.isQrCodeFirst)) return registrations;
  const qrLinks = await readQrLinks();
  return registrations.map((registration) => withQrLink(registration, qrLinks));
};

const DIGIT_SEPARATORS = /(?<=\d)[\s().-]+(?=\d)/g;
// An @ that follows a letter, a digit or a dot belongs to an email address and names no account.
const ACCOUNT_MENTION = /(?<![a-z0-9._])@[a-z0-9._]+/gi;
// A dot inside an account name ends no sentence, so a break needs a space or a new line after it.
const SENTENCE_BREAK = /(?<=[.!?])\s+|\n+/;
const WRITE_OR_BIO_WORD =
  /(?<![\p{L}\p{N}_])(?:dm|direct\s+message|pesan|chat|hubungi|message|contact|bio)(?![\p{L}\p{N}_])/iu;

const namesNumber = (text: string, number: string): boolean => {
  const digits = number.replace(/\D/g, "");
  return digits !== "" && text.replace(DIGIT_SEPARATORS, "").includes(digits);
};

const namesAccount = (text: string): boolean => {
  const mentions = text.match(ACCOUNT_MENTION) ?? [];
  return mentions.some((mention) => !isPromoName(mention));
};

// An account that is only to be followed or tagged is no way, so one sentence must name the account
// and say to write to it or to look at its bio. A word inside an account name says neither.
const tellsAccountWay = (text: string): boolean =>
  text.split(SENTENCE_BREAK).some((sentence) => {
    const wordsBesideAccounts = sentence.replace(ACCOUNT_MENTION, " ");
    return namesAccount(sentence) && WRITE_OR_BIO_WORD.test(wordsBesideAccounts);
  });

// For a cabang that got no link: true when this way has nothing to open and the text tells it.
const isToldByText = (way: RegistrationWay, text: string): boolean => {
  if (way.kind === "email" || way.kind === "other") return true;
  if (way.kind === "whatsapp") return namesNumber(text, way.number);
  const isAccountWay = way.kind === "organiser_post" || way.kind === "organiser_profile";
  return isAccountWay && tellsAccountWay(text);
};

// What staff are told of a cabang with no link whose text tells no way. A cabang whose ways name a QR
// code is not told that no way was found.
const untoldWayNotes = (ways: RegistrationWay[], text: string | null): string[] => {
  if (text !== null) return [unclearRegistrationNote(text)];
  const namesQrCode = ways.some((way) => way.kind === "qr_code");
  return namesQrCode ? [] : [NO_REGISTRATION_WAY_NOTE];
};

// A cabang with no link keeps its text only when the text tells a way. A text of conditions alone
// goes to staff, so that it never makes the draft ready.
const withTextOrNote = (registration: CabangRegistration): CabangRegistration => {
  const { cabang, ways, notes } = registration;
  if (cabang.registrationUrl) return registration;
  const text = cabang.registrationInstructions ?? null;
  if (text !== null && ways.some((way) => isToldByText(way, text))) return registration;
  return {
    ...registration,
    cabang: { ...cabang, registrationInstructions: null },
    notes: [...notes, ...untoldWayNotes(ways, text)],
  };
};

const withNumberLinkNote = (registration: CabangRegistration): CabangRegistration => {
  if (registration.linkOrigin !== "printed_number") return registration;
  return { ...registration, notes: [...registration.notes, NUMBER_LINK_NOTE] };
};

const withSeveralWaysNote = (registration: CabangRegistration): CabangRegistration => {
  if (!registration.isAnotherWayFirst) return registration;
  return { ...registration, notes: [...registration.notes, SEVERAL_REGISTRATION_WAYS_NOTE] };
};

const withDecidedValueNotes = (registration: CabangRegistration): CabangRegistration => {
  const { answerCabang, cabang, notes } = registration;
  return { ...registration, notes: [...notes, ...decidedValueNotesOf(answerCabang, cabang)] };
};

const withUnreadFeeNote = (registration: CabangRegistration): CabangRegistration => {
  if (!isPriceWithoutAmount(registration.answerCabang)) return registration;
  return { ...registration, notes: [...registration.notes, UNREAD_FEE_AMOUNT_NOTE] };
};

const withContradictionNotes = (registration: CabangRegistration): CabangRegistration => {
  const { cabang, notes } = registration;
  return { ...registration, notes: [...notes, ...contradictionNotesOf(cabang)] };
};

const withPricesOverNote = (registration: CabangRegistration, now: Date): CabangRegistration => {
  const lastDay = pricesOverSince(registration.cabang, now);
  if (lastDay === null) return registration;
  return { ...registration, notes: [...registration.notes, pricesOverNote(lastDay)] };
};

const rankNotesOf = (caption: string, categories: RepostCabangInput[]): string[] => {
  const ranks = ranksNotInPrizes(caption, categories);
  return ranks.length === 0 ? [] : [ranksNotInPrizesNote(ranks)];
};

const withLeftOutNotes = (
  registration: CabangRegistration,
  leftOut: LeftOutEntry[],
  position: number,
): CabangRegistration => ({
  ...registration,
  notes: [...registration.notes, ...leftOutNotesAt(leftOut, position)],
});

const numberedCabangNameOf = (title: string, number: number): string =>
  title.trim() === "" ? `Cabang ${number}` : `Cabang "${title}"`;

// The names are given while every cabang is still in, so they stay right when one is left out.
const namedCabangNotesOf = (registrations: CabangRegistration[]): string[][] =>
  registrations.map(({ cabang, notes }, index) => {
    if (registrations.length < 2) return notes;
    const name = numberedCabangNameOf(cabang.title, index + 1);
    return notes.map((note) => namedCabangNote(name, note));
  });

// What one insert is made from. cabangNotes holds the notes of each cabang of the input, in the
// same order, draftNotes those of the whole lomba, and leftOutCabang names the cabang taken out of
// the input so far.
type DraftRequest = {
  input: RepostInput;
  checks: ReadingCheck[];
  cabangNotes: string[][];
  draftNotes: string[];
  leftOutCabang: string[];
};

const withOrganiserWebsite = (input: RepostInput, website: string | null): RepostInput => {
  const filled = { ...input };
  delete filled.organizerWebsiteUrl;
  if (website !== null) filled.organizerWebsiteUrl = website;
  return filled;
};

// The answer and the reading pair their cabang by order, so the ways are read while the reading
// still holds every cabang of the answer.
const draftRequestOf = async (plan: DraftPlan, base: RepostInput): Promise<DraftRequest> => {
  const visible = withVisibleLinks(base);
  const filtered = workerDraftInputOf(visible, plan);
  const reading = { ...plan.reading, proposal: filtered };
  const sources = { sourcePostUrl: plan.sourcePostLink, yearReference: plan.yearReference };
  const registered = withRegistrationWays(reading, plan.answer, sources);
  const ofWays = cabangRegistrationsOf(registered);
  const ofCodes = await withQrLinks(ofWays, plan.readQrLinks);
  const readCabang = plan.reading.proposal.categories ?? [];
  const leftOut = leftOutUnlessPosterFilled(plan.leftOut, filtered.categories ?? [], readCabang);
  // The promo notes are read before a cabang can lose its text on how to register.
  const settled = withPromoLinkNotes(ofCodes, visible, filtered)
    .map(withTextOrNote)
    .map(withNumberLinkNote)
    .map(withSeveralWaysNote)
    .map(withDecidedValueNotes)
    .map(withUnreadFeeNote)
    .map(withContradictionNotes)
    .map((registration) => withPricesOverNote(registration, plan.now))
    .map((registration, position) => withLeftOutNotes(registration, leftOut, position));
  const categories = settled.map((registration) => registration.cabang);
  const isFilledCabang = settled.map(
    ({ linkOrigin }) => linkOrigin === "printed" || linkOrigin === "qr_code",
  );
  const { proposal, checks } = registered.reading;
  const uncheckedOfCabang = withoutSettledQrChecks(checks, isFilledCabang);
  const listed = proposal.guidebooks ?? [];
  const fill = await withQrGuidebook(listed, uncheckedOfCabang, plan.readQrLinks);
  const withCabang = categories.length > 0 ? { ...proposal, categories } : proposal;
  const withLinks =
    fill.guidebooks.length > 0 ? { ...withCabang, guidebooks: fill.guidebooks } : withCabang;
  const { website, note, heldWebsiteNote } = organiserWebsiteOf(withLinks, plan.caption);
  const websiteNotes = [heldWebsiteNote, note].filter((text): text is string => Boolean(text));
  const guidebookLinkNotes = promoGuidebookNotesOf(visible, filtered, fill.guidebooks);
  const linkNotes = [...guidebookLinkNotes, ...promoWebsiteNotesOf(plan.answer)];
  const lombaNotes = [...fill.notes, ...leftOutNotesAt(leftOut, null)];
  const rankNotes = rankNotesOf(plan.caption, categories);
  const draftNotes = [...lombaNotes, ...linkNotes, ...rankNotes, ...plan.answerNotes];
  // Rewritten after the website is chosen, so that a link not written plainly still gives none.
  return {
    input: withPlainLinkHosts(withOrganiserWebsite(withLinks, website)),
    checks: fill.checks,
    cabangNotes: namedCabangNotesOf(settled),
    // A code and the answer can both give the same promo link, which is told once.
    draftNotes: [...new Set([...draftNotes, ...websiteNotes])],
    leftOutCabang: [],
  };
};

// The note on the caption is worked out from every other note, so it stands last.
const reviewNotesOf = (
  plan: DraftPlan,
  request: DraftRequest,
  caption: string,
): WorkerReviewNotes => {
  const { checks, notes } = buildWorkerReviewNotes(
    request.input,
    request.checks,
    plan.leftOutImageCount,
    request.leftOutCabang,
    withDraftNotes(request.cabangNotes.flat(), [
      ...request.draftNotes,
      ...promoNamedNotesOf(request.input),
    ]),
  );
  const parts = captionPartsNotInDraft(caption, request.input, notes);
  if (parts.length === 0) return { checks, notes };
  return { checks, notes: [...notes, captionNotInDraftNote(parts)] };
};

const workerColumnsOf = (
  plan: DraftPlan,
  request: DraftRequest,
  caption: string,
): WorkerDraftColumns => ({
  repostOrigin: "instagram_worker",
  possibleDuplicateOfId: plan.possibleDuplicateOfId,
  workerReviewNotes: reviewNotesOf(plan, request, caption),
  organizerInstagramHandle: plan.organiserHandle,
});

type DraftTry =
  | { kind: "made"; draft: RepostRow }
  | { kind: "refused"; error: unknown; input: RepostInput };

const tryInsertDraft = async (
  run: PostRun,
  plan: DraftPlan,
  request: DraftRequest,
): Promise<DraftTry> => {
  const { db, now } = run.context;
  const { input } = request;
  const workerColumns = workerColumnsOf(plan, request, run.post.caption);
  try {
    const draft = await createStaffRepostDraft(
      INSTAGRAM_WORKER_USER_ID,
      input,
      db,
      now,
      workerColumns,
    );
    return { kind: "made", draft };
  } catch (error) {
    return { kind: "refused", error, input };
  }
};

const REMOVED_CABANG_FIELD = /^categories\.(\d+)\.registrationUrl$/;

/** The position of the cabang whose sign-up link a removed listing holds, or null. */
const removedCabangPositionOf = (error: unknown): number | null => {
  if (!(error instanceof RepostError) || error.code !== "repost_link_removed") return null;
  const [field = ""] = error.details?.fields ?? [];
  const position = REMOVED_CABANG_FIELD.exec(field)?.[1];
  return position === undefined ? null : Number(position);
};

const checksWithoutCabangAt = (checks: ReadingCheck[], position: number): ReadingCheck[] =>
  checks.flatMap((check) => {
    const { cabangIndex } = check;
    if (cabangIndex === null || cabangIndex < position) return [check];
    if (cabangIndex === position) return [];
    return [{ ...check, cabangIndex: cabangIndex - 1 }];
  });

const comparedTitleOf = (title: string): string =>
  normalizeSearchText(withoutUnseenNameCharacters(title));

// A stage of one cabang carries the title of that cabang and a colon in front. Two cabang of one
// title share their stages, which then stay with the one that is left.
const withoutStagesOfCabang = (input: RepostInput, title: string): RepostInput => {
  const removed = comparedTitleOf(title);
  const staying = (input.categories ?? []).map((cabang) => comparedTitleOf(cabang.title));
  if (input.stages === undefined || removed === "" || staying.includes(removed)) return input;
  // The title of a cabang that stays can begin with the removed one and a colon.
  const longer = staying.filter((other) => other.startsWith(`${removed}:`));
  const isOfRemovedCabang = (stageTitle: string): boolean => {
    const compared = comparedTitleOf(stageTitle);
    if (!compared.startsWith(`${removed}:`)) return false;
    return !longer.some((other) => compared.startsWith(`${other}:`));
  };
  const stages = input.stages.filter((stage) => !isOfRemovedCabang(stage.title));
  return { ...input, stages };
};

const withoutCabangAt = (request: DraftRequest, position: number): DraftRequest => {
  const cabang = request.input.categories ?? [];
  const title = cabang[position]?.title ?? "";
  // The link check names the lowest position first, so every cabang left out before stood above.
  const numberInFullList = position + 1 + request.leftOutCabang.length;
  const categories = cabang.filter((_, index) => index !== position);
  return {
    input: withoutStagesOfCabang({ ...request.input, categories }, title),
    checks: checksWithoutCabangAt(request.checks, position),
    cabangNotes: request.cabangNotes.filter((_, index) => index !== position),
    draftNotes: request.draftNotes,
    leftOutCabang: [...request.leftOutCabang, numberedCabangNameOf(title, numberInFullList)],
  };
};

// Each round takes one cabang out and the last one is never taken, so the rounds end.
const tryInsertWithoutRemovedCabang = async (
  run: PostRun,
  plan: DraftPlan,
  request: DraftRequest,
): Promise<DraftTry> => {
  const attempt = await tryInsertDraft(run, plan, request);
  if (attempt.kind === "made") return attempt;
  const position = removedCabangPositionOf(attempt.error);
  const cabangCount = request.input.categories?.length ?? 0;
  if (position === null || cabangCount < 2) return attempt;
  return tryInsertWithoutRemovedCabang(run, plan, withoutCabangAt(request, position));
};

const createWorkerDraft = async (run: PostRun, plan: DraftPlan): Promise<DraftTry> => {
  const request = await draftRequestOf(plan, plan.withPosterDefaults);
  return tryInsertWithoutRemovedCabang(run, plan, request);
};

const linkKeyOf = (link: string | null | undefined): string | null =>
  link ? repostLinkKey(link) : null;

const signUpLinkKeysOf = (input: RepostInput): (string | null)[] =>
  (input.categories ?? []).map((cabang) => linkKeyOf(cabang.registrationUrl));

const finishAsLinkDuplicate = async (
  run: PostRun,
  keys: PostKeys,
  input: RepostInput,
): Promise<PromoPostResult> => {
  const postKey = linkKeyOf(instagramPostLinkOf(run.post.permalink));
  const linkKeys = [...signUpLinkKeysOf(input), postKey];
  const holderId = await findRepostLinkHolderId(run.context.db, linkKeys);
  return finishAsDuplicate(run, keys, holderId);
};

const isLinkRefusal = (error: RepostError): boolean =>
  error.code === "repost_link_exists" || error.code === "repost_link_removed";

const endAfterRefusedDraft = async (
  run: PostRun,
  keys: PostKeys,
  refused: Extract<DraftTry, { kind: "refused" }>,
): Promise<PromoPostResult> => {
  const { error, input } = refused;
  if (error instanceof OperatorActorError) {
    await markReadingFailed(run, false);
    return { kind: "run_stopped", reason: "actor_refused" };
  }
  if (!(error instanceof RepostError)) throw error;
  if (isLinkRefusal(error)) return finishAsLinkDuplicate(run, keys, input);
  await markReadingFailed(run, true);
  return { kind: "recorded", outcome: "reading_failed", draftId: null };
};

const attachPromoImage = async (
  run: PostRun,
  draftId: string,
  image: DownloadedImage,
): Promise<boolean> => {
  const extension = REPOST_IMAGE_EXTENSIONS[image.contentType];
  const fileKey = `${competitionImageKeyPrefix(draftId)}${randomUUID()}.${extension}`;
  const actor = { kind: "staff", userId: INSTAGRAM_WORKER_USER_ID } as const;
  let isStored = false;
  try {
    await putObject(fileKey, image.bytes, image.contentType);
    isStored = true;
    await attachCompetitionImage(actor, draftId, fileKey, run.context.db);
    return true;
  } catch (error) {
    // A stored object whose attach failed has no image row, so nothing else would ever delete it.
    if (isStored) await deleteObjectAfterCommit(draftId, fileKey);
    const errorName = error instanceof Error ? error.name : "unknown";
    logger.warn("instagram.worker.poster-attach-failed", {
      postId: run.post.id,
      draftId,
      error: errorName,
    });
    return false;
  }
};

const draftOutcomeOf = (
  possibleDuplicateOfId: string | null,
  missingFields: string[] | null,
): "borderline_draft" | "below_bar_draft" | "draft_created" => {
  if (possibleDuplicateOfId !== null) return "borderline_draft";
  return missingFields === null ? "draft_created" : "below_bar_draft";
};

const missingKeysOf = (stored: unknown): string[] | null =>
  Array.isArray(stored) ? stored.filter((key) => typeof key === "string") : null;

// A draft staff deleted meanwhile keeps the list the insert wrote, which still holds "images".
const clearMissingImagesKey = async (
  run: PostRun,
  draftId: string,
  current: string[] | null,
): Promise<string[] | null> => {
  try {
    return await clearWorkerMissingImages(INSTAGRAM_WORKER_USER_ID, draftId, run.context.db);
  } catch (error) {
    if (!(error instanceof RepostError) || error.code !== "repost_not_found") throw error;
    logger.warn("instagram.worker.missing-images-clear-failed", { postId: run.post.id, draftId });
    return current;
  }
};

// Returns the draft's missing fields after the attaches. The first image that attaches takes
// "images" off the list, so a crash before it leaves the draft among the incomplete ones.
const attachPromoImages = async (
  run: PostRun,
  draft: RepostRow,
  images: DownloadedImage[],
): Promise<string[] | null> => {
  let missingFields = missingKeysOf(draft.workerMissingFields);
  let hasAttached = false;
  for (const image of images) {
    const isAttached = await attachPromoImage(run, draft.id, image);
    if (!isAttached || hasAttached) continue;
    hasAttached = true;
    missingFields = await clearMissingImagesKey(run, draft.id, missingFields);
  }
  return missingFields;
};

const logLeftOutImages = (postId: string, plan: DraftPlan): void => {
  if (plan.leftOutImageCount === 0) return;
  logger.info("instagram.worker.promo_images_left_out", {
    postId,
    leftOut: plan.leftOutImageCount,
    kept: plan.images.length,
  });
};

const makeDraftAndFinish = async (
  run: PostRun,
  keys: PostKeys,
  plan: DraftPlan,
): Promise<PromoPostResult> => {
  const attempt = await createWorkerDraft(run, plan);
  if (attempt.kind === "refused") return endAfterRefusedDraft(run, keys, attempt);
  const { draft } = attempt;
  logLeftOutImages(run.post.id, plan);
  const missingFields = await attachPromoImages(run, draft, plan.images);
  return finishPost(run, {
    outcome: draftOutcomeOf(plan.possibleDuplicateOfId, missingFields),
    draftId: draft.id,
    duplicateOfId: null,
    ...keys,
  });
};

const endAsUnsettledVerdict = (
  run: PostRun,
  cause: UnsettledVerdictCause,
): Promise<PromoPostResult> => {
  logger.warn("instagram.worker.not_lomba_unsettled", { postId: run.post.id, cause });
  return endAsReadingFailed(run);
};

const endWithoutDraft = async (
  run: PostRun,
  verdict: Exclude<PostVerdict, { kind: "draft" }>,
  read: PostReading,
): Promise<PromoPostResult> => {
  const postId = run.post.id;
  switch (verdict.kind) {
    case "every_image_marked": {
      const details = { postId, reason: verdict.kind, sentImages: read.sentImages.length };
      logger.info("instagram.worker.post_dropped_for_marks", details);
      return finishSkipped(run, "watermark");
    }
    case "mark_without_image":
      logger.warn("instagram.worker.mark_unsettled", { postId });
      return endAsReadingFailed(run);
    case "unsettled":
      return endAsUnsettledVerdict(run, verdict.cause);
    case "not_lomba":
      logger.info("instagram.worker.not_lomba", { postId, reason: verdict.reason });
      return finishSkipped(run, "not_lomba");
    case "duplicate":
      return finishAsDuplicate(run, verdict.keys, verdict.targetId);
    case "skipped": {
      const { reason, answer, proposal } = verdict;
      const { yearReference } = read;
      if (reason === "closed") {
        logClosedByCompletedYear({ postId, answer, proposal, yearReference });
      }
      return finishSkipped(run, reason);
    }
  }
};

const draftPlanOf = (run: PostRun, read: PostReading, draft: DraftReading): DraftPlan => {
  const { answer, reading, withPosterDefaults, markedPositions, possibleDuplicateOfId } = draft;
  const { answerNotes } = draft;
  const images = read.sentImages.filter((_, position) => !markedPositions.has(position));
  const imageBytes = images.map((image) => image.bytes);
  return {
    answer,
    yearReference: read.yearReference,
    reading,
    withPosterDefaults,
    organiserHandle: organiserHandleOf(read.answer),
    sourcePostLink: instagramPostLinkOf(run.post.permalink),
    images,
    readQrLinks: readOnce(() => qrLinksOfImages(imageBytes, run.post.id)),
    leftOutImageCount: markedPositions.size,
    possibleDuplicateOfId,
    answerNotes,
    leftOut: readingLeftOutOf(answer, read.yearReference, reading),
    caption: run.post.caption,
    now: run.context.now,
  };
};

const judgeReading = (run: PostRun, read: PostReading): Promise<PostVerdict> => {
  const { db, now } = run.context;
  return verdictOfReading(read, { post: run.post, db, now });
};

// For a first reading that would drop the post.
const endAfterSecondReading = async (
  run: PostRun,
  first: JudgedReading<DropVerdict>,
): Promise<PromoPostResult> => {
  const step = await askReader(run, first.read.downloadedImages);
  if (step.kind === "ended") return step.result;

  const second = { read: step.value, verdict: await judgeReading(run, step.value) };
  logger.info("instagram.worker.drop_read_again", {
    postId: run.post.id,
    first: verdictNameOf(first.verdict),
    second: verdictNameOf(second.verdict),
  });
  const { read, verdict } = decidingReadingOf(first, second);
  if (verdict.kind !== "draft") return endWithoutDraft(run, verdict, read);
  const plan = draftPlanOf(run, read, verdict.draft);
  return makeDraftAndFinish(run, verdict.draft.keys, plan);
};

const endReadPost = async (run: PostRun, read: PostReading): Promise<PromoPostResult> => {
  const verdict = await judgeReading(run, read);
  if (isDropVerdict(verdict)) return endAfterSecondReading(run, { read, verdict });
  if (verdict.kind !== "draft") return endWithoutDraft(run, verdict, read);

  const first = { read, draft: verdict.draft };
  const readAgain = () => askReaderAgain(run, read.downloadedImages);
  const draft = await draftWithSecondReading(first, readAgain, run.post);
  const plan = draftPlanOf(run, read, draft);
  return makeDraftAndFinish(run, draft.keys, plan);
};

const endClaimedPost = async (run: PostRun): Promise<PromoPostResult> => {
  if (isCarouselWithoutChildrenList(run.post)) return endAsReadingFailed(run);
  if (isUnreadableMedia(run.post)) return finishSkipped(run, "video");
  const step = await readPost(run);
  if (step.kind === "ended") return step.result;
  return endReadPost(run, step.value);
};

// A query error prints the values of its statement. Every other error goes on as it is.
const withoutStatementValues = (postId: string, error: unknown): unknown =>
  error instanceof DrizzleQueryError ? instagramPostDatabaseError("reading", postId, error) : error;

/**
 * Claims one promo post, reads it in memory, checks it and ends it as a worker draft, a recorded
 * skip or a stop for the run. It stores no caption, and keeps a promo image only as a poster of the draft it makes.
 */
export const readAndRecordPromoPost = async (
  post: InstagramMedia,
  account: PromoInstagramAccount,
  context: PromoPostContext,
): Promise<PromoPostResult> => {
  const { db, now } = context;
  if (isTooOld(post, now)) return { kind: "too_old" };

  const claim = { postId: post.id, account, permalink: post.permalink };
  const claimed = await claimInstagramPost(db, claim, now);
  if (!claimed) return { kind: "already_claimed" };

  const yearReference = yearReferenceOfPost(post.timestamp, now);
  const run: PostRun = { post, account, context, yearReference, modelCallsSent: 0 };
  try {
    return await endClaimedPost(run);
  } catch (error) {
    try {
      await markReadingFailed(run, true);
    } catch (markError) {
      throw instagramPostMarkError(post.id, markError, error);
    }
    throw withoutStatementValues(post.id, error);
  }
};
