// The body the repost form sends. A page opened before the form held stages and price names leaves
// their keys out, and saving its body would drop what is stored under them.

import { outdatedPageError } from "@/server/reposts/repost-error";
import { parseRepostInput, type RepostInput } from "@/server/reposts/repost-fields";

type Body = Record<string, unknown>;

const isBody = (value: unknown): value is Body =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const rowsOf = (value: unknown): Body[] => (Array.isArray(value) ? value.filter(isBody) : []);

const holdsUnnamablePriceRow = (body: Body): boolean =>
  rowsOf(body.categories).some((cabang) =>
    rowsOf(cabang.feeWaves).some((wave) => !("name" in wave)),
  );

const isFromOutdatedForm = (body: Body): boolean => {
  const sendsCabangWithoutStages = "categories" in body && !("stages" in body);
  return sendsCabangWithoutStages || holdsUnnamablePriceRow(body);
};

/**
 * The number of finished contact removals the page of a staff save was built with, 0 for a body
 * that names none.
 */
export const finishedContactRemovalsOf = (body: unknown): number => {
  if (!isBody(body)) return 0;
  const { finishedContactRemovals } = body;
  return typeof finishedContactRemovals === "number" ? finishedContactRemovals : 0;
};

/** The input of a body the form sent. A single field the reading proposes has no such body. */
export const parseRepostFormBody = (value: unknown): RepostInput => {
  if (isBody(value) && isFromOutdatedForm(value)) throw outdatedPageError();
  return parseRepostInput(value);
};
