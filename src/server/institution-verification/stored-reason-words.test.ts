// @vitest-environment node

// Every reason the server stores on its own, in both languages. The Indonesian side of each word is
// compared with the constant that is stored.

import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { storedVerificationReasonIn } from "@/lib/language/stored-verification-reason";
import { INSTITUTION_VERIFICATION_WORDS } from "@/lib/language/words/institution-verification-words";
import {
  GONE_DRAFT_CLOSE_REASON,
  WITHDRAWN_BY_HOST_CLOSE_REASON,
} from "@/server/host-trust/host-check-drafts";
import {
  TICK_REMOVED_NAME_PROOF,
  TICK_REMOVED_RENAME,
  TICK_REMOVED_RENAME_DURING_PROOF,
  TICK_REMOVED_WEBSITE,
  TICK_REMOVED_WEBSITE_DURING_PROOF,
} from "@/server/institution-verification/tick-transition";
import {
  PATH_A_CLOSED_REQUEST_NOTE,
  PROOF_REQUESTED_CLOSES_PATH_B_NOTE,
  REMOVAL_CLOSES_PATH_B_NOTE,
  TICK_TAKEN_CLOSED_REQUEST_NOTE,
} from "@/server/institution-verification/verification-requirements";

// A constant its service does not export is read from the source of the service.
const constantOf = (file: string, name: string): string => {
  const source = readFileSync(path.join(process.cwd(), "src/server", file), "utf8");
  const value = new RegExp(`const ${name} =\\s*"([^"]+)"`).exec(source)?.[1];
  if (value === undefined) throw new Error(`${file} has no constant ${name}`);
  return value;
};

const SLUG_CHANGE = constantOf(
  "institution-workspace/institution-service.ts",
  "SLUG_CHANGE_AUDIT_REASON",
);
const PATH_A_CODE_WORD = constantOf(
  "institution-verification/tick-service.ts",
  "PATH_A_AUDIT_REASON",
);
const CHECK_PROCESS_CHANGED = constantOf(
  "host-trust/host-check-service.ts",
  "REQUEST_WITHOUT_DRAFT_CLOSE_REASON",
);

type Row = [stored: string, indonesian: string, english: string];

const unchanged = (stored: string, english: string): Row => [stored, stored, english];

const REASONS: Row[] = [
  unchanged(
    PATH_A_CLOSED_REQUEST_NOTE,
    "Closed because the checkmark was already earned through an organization email.",
  ),
  unchanged(
    PROOF_REQUESTED_CLOSES_PATH_B_NOTE,
    "Closed because staff asked for a name proof. A name proof can only be sent through documents.",
  ),
  unchanged(
    REMOVAL_CLOSES_PATH_B_NOTE,
    "Closed because the checkmark of the institution was removed automatically. The checkmark can only be earned again through documents.",
  ),
  unchanged(
    TICK_TAKEN_CLOSED_REQUEST_NOTE,
    "Closed because staff removed or turned down the checkmark of the institution. The checkmark can only be earned again through documents.",
  ),
  unchanged(TICK_REMOVED_WEBSITE, "The website was changed."),
  unchanged(TICK_REMOVED_RENAME, "The institution name was changed."),
  unchanged(
    TICK_REMOVED_WEBSITE_DURING_PROOF,
    "The website was changed while a name proof was running.",
  ),
  unchanged(
    TICK_REMOVED_RENAME_DURING_PROOF,
    "The institution name was changed while a name proof was running.",
  ),
  unchanged(TICK_REMOVED_NAME_PROOF, "The name proof was not sent within 28 days."),
  unchanged(SLUG_CHANGE, "The institution address was changed."),
  [
    PATH_A_CODE_WORD,
    "Centang didapat lewat email organisasi.",
    "The checkmark was earned through an organization email.",
  ],
  unchanged(GONE_DRAFT_CLOSE_REASON, "Closed because the draft is no longer available."),
  unchanged(WITHDRAWN_BY_HOST_CLOSE_REASON, "Withdrawn by the organizer."),
  unchanged(CHECK_PROCESS_CHANGED, "Closed because the process for organizers changed."),
];

describe("a reason the server stores on its own", () => {
  it("has a word for every constant", () => {
    expect(REASONS).toHaveLength(
      Object.keys(INSTITUTION_VERIFICATION_WORDS.id.systemReasons).length,
    );
  });

  it.each(REASONS)("%s is shown in both languages", (stored, indonesian, english) => {
    expect(storedVerificationReasonIn(stored, "id")).toBe(indonesian);
    expect(storedVerificationReasonIn(stored, "en")).toBe(english);
  });
});
