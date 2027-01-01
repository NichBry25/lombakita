// @vitest-environment node

import { describe, expect, it } from "vitest";
import {
  REPOST_SIGN_IN_NOTE,
  toContactFreeListingText,
  toHostedCompetitionAnswer,
  toRepostCompetitionAnswer,
  toSearchItemAnswer,
} from "@/server/mcp/competition-answers";
import type {
  OpenHostedCompetition,
  OpenRepostCompetition,
  OpenSearchItem,
} from "@/server/open-api/open-competitions";

type TextOfField = (field: string) => string;

const plainTextOf: TextOfField = (field) => `tulisan-${field}`;

// Collects a distinct text for every field that another person wrote.
const writtenBy = (texts: string[], textOf: TextOfField) => (field: string) => {
  const text = textOf(field);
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

const searchItem = (texts: string[], textOf = plainTextOf): OpenSearchItem => {
  const written = writtenBy(texts, textOf);
  return {
    ...shared,
    registrationEndHasTime: null,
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

const repostCompetition = (texts: string[], textOf = plainTextOf): OpenRepostCompetition => {
  const written = writtenBy(texts, textOf);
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
        price: {
          state: "free",
          basis: null,
          amountToday: 0,
          currency: "IDR",
          hasOtherPricesToday: false,
        },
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
    stages: [{ title: written("stage-title"), startsOn: "2027-01-10", endsOn: null }],
  };
};

const hostedCompetition = (texts: string[], textOf = plainTextOf): OpenHostedCompetition => {
  const written = writtenBy(texts, textOf);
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

const LINK_FIELDS = new Set(["guidebookUrl", "organizer-websiteUrl", "social-url"]);

const textWithNumber: TextOfField = (field) =>
  LINK_FIELDS.has(field) ? `https://contoh.id/${field}` : `${field} 0812-3456-7890`;

describe("phone numbers in a public answer", () => {
  it("a phone number in any text of a public answer is left out", () => {
    const searchTexts: string[] = [];
    const repostTexts: string[] = [];
    const hostedTexts: string[] = [];
    const item = toSearchItemAnswer(searchItem(searchTexts, textWithNumber));
    const repost = toRepostCompetitionAnswer(repostCompetition(repostTexts, textWithNumber));
    const hosted = toHostedCompetitionAnswer(hostedCompetition(hostedTexts, textWithNumber));

    const about = hosted.organizer.about?.listingText;
    expect(about).toContain("[number on the page of the organizer]");

    const answers: [string, unknown, string[]][] = [
      ["search item", item, searchTexts],
      ["repost", repost, repostTexts],
      ["hosted", hosted, hostedTexts],
    ];
    for (const [kind, answer, texts] of answers) {
      const found = walk(answer, { marked: [], unmarked: [] });

      expect([...found.marked, ...found.unmarked].join("\n"), kind).not.toContain("3456-7890");
      expect(found.marked, kind).toHaveLength(texts.length);
      const noLinks = found.marked.filter((text) => text !== about && !text.startsWith("https://"));
      for (const text of noLinks) {
        expect(text, kind).toContain("[number on the page at url]");
      }
    }
  });

  it("a link that is a chat is left out", () => {
    const competition = hostedCompetition([]);

    const answer = toHostedCompetitionAnswer({
      ...competition,
      guidebookUrl: "https://wa.me/6281234567890",
      organizer: {
        ...competition.organizer,
        websiteUrl: "https://api.whatsapp.com/send?phone=6281234567890",
        socialLinks: [
          { platform: "website", url: "https://wa.me/6281234567890" },
          { platform: "instagram", url: "https://instagram.com/panitia" },
        ],
      },
    });

    expect(answer.guidebookUrl).toBeNull();
    expect(answer.organizer.websiteUrl).toBeNull();
    expect(answer.organizer.socialLinks).toEqual([
      { platform: "instagram", url: { listingText: "https://instagram.com/panitia" } },
    ]);
  });
});

describe("whether the close of a search result states an hour", () => {
  it.each([true, false, null])("is passed on as %s", (registrationEndHasTime) => {
    const item = { ...searchItem([]), registrationEndHasTime };

    const answer = toSearchItemAnswer(item);

    expect(answer.registrationEndHasTime).toBe(registrationEndHasTime);
  });
});

describe("the address where a person registers", () => {
  it.each([
    ["open", "https://lombakita.example/competitions/ruang/lomba/registration"],
    ["closed", null],
    ["not_yet_open", null],
  ] as const)("for the registration state %s is %s", (registrationState, address) => {
    const competition = { ...hostedCompetition([]), registrationState };

    const answer = toHostedCompetitionAnswer(competition);

    expect(answer.registrationUrl).toBe(address);
  });

  it("is not part of the answer of a repost", () => {
    const answer = toRepostCompetitionAnswer(repostCompetition([]));

    expect(answer).not.toHaveProperty("registrationUrl");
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

describe("the text of a person who does not know that an assistant reads it", () => {
  it.each([
    ["a plain name", "Tim Elang", { listingText: "Tim Elang" }],
    [
      "a name with a link and a phone number",
      "Tim Elang https://wa.me/6281234567890 081234567890",
      { listingText: "Tim Elang" },
    ],
    ["a name that is only a phone number", "081234567890", null],
    ["no text", null, null],
  ])("answers for %s", (_case, text, answered) => {
    expect(toContactFreeListingText(text)).toEqual(answered);
  });
});
