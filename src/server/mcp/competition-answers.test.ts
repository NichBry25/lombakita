// @vitest-environment node

import { describe, expect, it } from "vitest";
import {
  REPOST_SIGN_IN_NOTE,
  toHostedCompetitionAnswer,
  toRepostCompetitionAnswer,
  toSearchItemAnswer,
} from "@/server/mcp/competition-answers";
import type {
  OpenHostedCompetition,
  OpenRepostCompetition,
  OpenSearchItem,
} from "@/server/open-api/open-competitions";

// Collects a distinct text for every field that another person wrote.
const writtenBy = (texts: string[]) => (field: string) => {
  const text = `tulisan-${field}`;
  texts.push(text);
  return text;
};

const price = {
  state: "free" as const,
  lowestAmount: 0,
  currency: "IDR" as const,
  samePriceInEveryCabang: true,
};

const shared = {
  url: "https://lombakita.example/competitions/ruang/lomba",
  institutionSlug: "ruang",
  slug: "lomba",
  location: "online" as const,
  registrationStartAt: new Date("2027-01-01T00:00:00.000Z"),
  registrationEndAt: new Date("2027-02-01T00:00:00.000Z"),
  eventStartAt: null,
  eventEndAt: null,
  phase: "registration_open" as const,
  cancelledAt: null,
};

const cabangFields = {
  registrationEndAt: null,
  registrationEndHasTime: null,
  audience: ["umum" as const],
  mode: "team" as const,
  prizeTotalAmount: null,
  topics: ["essay" as const],
};

const searchItem = (texts: string[]): OpenSearchItem => {
  const written = writtenBy(texts);
  return {
    ...shared,
    channel: "hosted",
    title: written("title"),
    organizerName: written("organizerName"),
    cabangCount: 1,
    mode: "team",
    primaryTopic: "essay",
    price,
    description: written("description"),
    descriptionNeedsSignIn: false,
  };
};

const repostCompetition = (texts: string[]): OpenRepostCompetition => {
  const written = writtenBy(texts);
  return {
    ...shared,
    channel: "repost",
    title: written("title"),
    organizerName: written("organizerName"),
    city: written("city"),
    price,
    description: null,
    descriptionNeedsSignIn: true,
    cabang: [
      {
        ...cabangFields,
        title: written("cabang-title"),
        price: { state: "free", basis: null, amountToday: 0, currency: "IDR" },
        prizes: [
          {
            rankLabel: written("prize-rankLabel"),
            title: written("prize-title"),
            description: written("prize-description"),
            cashAmount: written("prize-cashAmount"),
            isCertificate: false,
          },
        ],
      },
    ],
  };
};

const hostedCompetition = (texts: string[]): OpenHostedCompetition => {
  const written = writtenBy(texts);
  return {
    ...shared,
    channel: "hosted",
    title: written("title"),
    organizerName: written("organizerName"),
    city: written("city"),
    price,
    description: written("description"),
    descriptionNeedsSignIn: false,
    resultAnnouncementAt: null,
    guidebookUrl: written("guidebookUrl"),
    eligibilityNote: written("eligibilityNote"),
    registrationState: "open",
    underReview: false,
    registrationPaused: false,
    organizer: {
      slug: "ruang",
      about: written("organizer-about"),
      websiteUrl: written("organizer-websiteUrl"),
      socialLinks: [{ platform: "instagram", url: written("social-url") }],
    },
    rounds: [
      {
        title: written("round-title"),
        description: written("round-description"),
        startsAt: null,
        endsAt: null,
        platformLabel: written("round-platformLabel"),
      },
    ],
    cabang: [
      {
        ...cabangFields,
        title: written("cabang-title"),
        price: {
          state: "stated",
          basis: "per_team",
          amountToday: 50000,
          currency: "IDR",
          waves: [{ amount: 50000, endsOn: "2027-01-15", isCurrent: true }],
        },
        submissionDeadlineAt: null,
        submissionDeadlineHasTime: null,
        minTeamSize: 2,
        maxTeamSize: 3,
        prizeFirstAmount: null,
        prizes: [
          {
            rankLabel: written("prize-rankLabel"),
            title: written("prize-title"),
            description: written("prize-description"),
            cashAmount: written("prize-cashAmount"),
            isCertificate: false,
          },
        ],
        description: written("cabang-description"),
        minimumParticipantEntries: null,
        resultAnnouncementAt: null,
        cancelledAt: null,
      },
    ],
  };
};

type Walked = { marked: string[]; unmarked: string[] };

const walk = (value: unknown, found: Walked, isMarked = false): Walked => {
  if (typeof value === "string") {
    (isMarked ? found.marked : found.unmarked).push(value);
    return found;
  }
  if (typeof value !== "object" || value === null) return found;
  for (const [key, child] of Object.entries(value)) {
    walk(child, found, isMarked || key === "listingText");
  }
  return found;
};

describe("the texts of another person in an answer", () => {
  it("every text of another person is marked", () => {
    const answers: [string, (texts: string[]) => unknown][] = [
      ["search item", (texts) => toSearchItemAnswer(searchItem(texts))],
      ["repost", (texts) => toRepostCompetitionAnswer(repostCompetition(texts))],
      ["hosted", (texts) => toHostedCompetitionAnswer(hostedCompetition(texts))],
    ];

    for (const [kind, build] of answers) {
      const texts: string[] = [];
      const answer = build(texts);

      const found = walk(answer, { marked: [], unmarked: [] });

      expect([...found.marked].sort(), kind).toEqual([...texts].sort());
      for (const text of texts) expect(found.unmarked.join("\n"), kind).not.toContain(text);
    }
  });
});

describe("the sign-in address of a repost answer", () => {
  it("a repost's sign-in address leads back to the repost", () => {
    const answer = toRepostCompetitionAnswer(repostCompetition([]));

    expect(answer.signInUrl).toBe(
      "https://lombakita.example/auth/login?callbackUrl=%2Fcompetitions%2Fruang%2Flomba&sendiri=1",
    );
    expect(answer.signInNote).toBe(REPOST_SIGN_IN_NOTE);
  });
});
