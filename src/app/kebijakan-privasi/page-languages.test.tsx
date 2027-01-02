// @vitest-environment node

import { afterEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

// Render a real <a> so renderToStaticMarkup can assert href attributes without a router context.
vi.mock("next/link", () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const React = require("react");
  return {
    default: ({ children, href, ...rest }: { children: unknown; href: string }) =>
      React.createElement("a", { href, ...rest }, children),
    useLinkStatus: () => ({ pending: false }),
  };
});

import PrivacyPage, { generateMetadata } from "@/app/kebijakan-privasi/page";
import type { AppLanguage } from "@/lib/language/app-languages";
import { toPlainAddress } from "@/lib/language/english-address";
import { wordsIn } from "@/lib/language/words";
import { DELETED_ACCOUNT_WORDS } from "@/lib/language/words/deleted-account-words";
import {
  PAYMENT_PROOF_PURGE_START,
  UNSENT_PAYMENT_PROOF_PURGE_AGE_MS,
} from "@/server/finance/payment-proof-age";
import { readRequestLanguage } from "@/server/language/request-language";
import {
  CLAIM_DOCUMENT_PURGE_START,
  UNATTACHED_CLAIM_DOCUMENT_PURGE_AGE_MS,
} from "@/server/reposts/claim-document-age";

const renderIn = async (language: AppLanguage): Promise<string> => {
  vi.mocked(readRequestLanguage).mockResolvedValueOnce(language);
  return renderToStaticMarkup(await PrivacyPage());
};

const anchorsOf = (markup: string): string[] =>
  [...markup.matchAll(/ id="([^"]+)"/g)].map(([, id]) => id ?? "");

const hrefsOf = (markup: string): string[] =>
  [...markup.matchAll(/<a [^>]*?href="([^"]*)"/g)].map(([, href]) => href ?? "");

const countOf = (markup: string, pattern: RegExp): number => (markup.match(pattern) ?? []).length;

// The hero, the contents and then each numbered section.
const partsOf = (markup: string): string[] => markup.split(/(?=<section |<nav )/).slice(1);

const shapeOf = (part: string) => ({
  paragraphs: countOf(part, /<p[ >]/g),
  listItems: countOf(part, /<li[ >]/g),
  linkTargets: hrefsOf(part).map(toPlainAddress),
});

const numbersOf = (part: string): string[] => {
  // A character reference such as &#x27; holds digits that the reader does not see.
  const text = part.replace(/<[^>]+>|&#?\w+;/g, " ");
  return (text.match(/\d+(?:[.,]\d+)*/g) ?? []).sort();
};

const headingsOf = (markup: string): string[] =>
  [...markup.matchAll(/class="section-title">([^<]*)<\/h2>/g)]
    .map(([, heading]) => heading ?? "")
    .slice(1)
    .map((heading) => heading.replace(/^\d+\. /, ""));

const contentsOf = (markup: string): string[] =>
  [...markup.matchAll(/<a href="#[^"]+">([^<]*)<\/a>/g)].map(([, entry]) => entry ?? "");

const indonesian = await renderIn("id");
const english = await renderIn("en");

describe("the privacy policy in both languages", () => {
  it("has the same anchors in the same order", () => {
    expect(anchorsOf(english)).toEqual(anchorsOf(indonesian));
    expect(anchorsOf(english)).toHaveLength(16);
  });

  it("has the same sections, each with the same paragraphs, list items and links", () => {
    expect(partsOf(english).map(shapeOf)).toEqual(partsOf(indonesian).map(shapeOf));
    expect(partsOf(english)).toHaveLength(17);
  });

  it("states the same numbers in the same section", () => {
    expect(partsOf(english).map(numbersOf)).toEqual(partsOf(indonesian).map(numbersOf));
  });

  it.each([
    ["id", indonesian],
    ["en", english],
  ])("copies each heading into the contents in %s", (_, markup) => {
    expect(contentsOf(markup)).toEqual(headingsOf(markup));
  });

  it.each([
    ["id", indonesian, ["/syarat-ketentuan", "/kontak"]],
    ["en", english, ["/en/syarat-ketentuan", "/en/kontak"]],
  ])("links the other pages in %s", (_, markup, pageAddresses) => {
    const linkedPages = hrefsOf(markup).filter((href) => href.startsWith("/"));

    expect(linkedPages).toEqual(pageAddresses);
  });
});

const DAY_MS = 24 * 60 * 60 * 1000;

const startDayOf = (start: Date): string =>
  new Intl.DateTimeFormat("en-GB", { dateStyle: "long", timeZone: "Asia/Jakarta" }).format(start);

const automaticallyDeleted = (): string[] => {
  const leadAt = english.indexOf("<strong>Deleted automatically.</strong>");
  expect(leadAt).toBeGreaterThanOrEqual(0);

  const listStart = english.indexOf('<ul class="document-list bullet-list">', leadAt);
  const listEnd = english.indexOf("</ul>", listStart);
  const list = english.slice(listStart, listEnd);

  return [...list.matchAll(/<li>([\s\S]*?)<\/li>/g)].map((match) => match[1] ?? "");
};

describe("the privacy policy in English", () => {
  it("states the version and both dates", () => {
    expect(english).toContain("<span>Version 2.22</span>");
    expect(english).toContain("<span>In effect since 16 December 2026</span>");
    expect(english).toContain("<span>Updated 2 January 2027</span>");
  });

  it("says that the Indonesian and the English text are equally binding", () => {
    expect(english).toContain(
      "The version and the date it took effect are at the top of this page. This document is " +
        "available in Indonesian and in English. Both texts are equally binding.",
    );
  });

  it("says how long the language cookie stays, when it is set and what else the browser keeps", () => {
    expect(english).toContain(
      "Besides the session cookie described in section 7, we use cookies that secure the " +
        "sign-in process and a cookie that remembers your language for up to one year after " +
        "your last visit. The language cookie is set when you choose a language, when you " +
        "sign in or when you first open an English page. If you choose a language while you " +
        "are signed in, your browser also keeps that choice together with your account " +
        "identifier until the choice is saved on the account or you sign out. When you change " +
        "between the light and the dark look, your browser keeps that choice until you clear its " +
        "data. While a tab is open, your browser also remembers the address of the last " +
        "competition list with its filters and the page you came from when you signed up with " +
        "Google. These notes serve only how pages look and how you move between them.</p>",
    );
  });

  it("says after the recipients what a connected app may write", () => {
    expect(english).toContain(
      "</ul><p>If you give permission for it, Claude can also create and change competition " +
        "drafts in the institutions you manage. Claude cannot publish a competition. What " +
        "Claude writes is stored in that draft.</p>",
    );
  });

  it("says after the drafts what Claude reads for a candidate", () => {
    expect(english).toContain(
      "Claude writes is stored in that draft.</p><p>If you let Claude see your saved " +
        "competitions and registrations, Claude can read the competitions you saved and when you " +
        "saved them, the competitions and branches you joined, the name of your team and whether " +
        "you are its captain, the team invitations and offers to become captain you have not " +
        "answered, the time and status of your registrations, why a registration ended, until when " +
        "a registration can be cancelled, the names of the documents the organizer asks for, and " +
        "the status and last dates of your submissions, documents and payments. That data is sent " +
        "to Anthropic. Claude does not receive the content of files, payment amounts, bank account " +
        "numbers, the reason written when a file or a payment is rejected, or the list of your " +
        "team&#x27;s members. This applies to every account, also to the account of a person under " +
        "18.</p>",
    );
  });

  it("says after what Claude reads for a candidate what Claude saves", () => {
    expect(english).toContain(
      "also to the account of a person under 18.</p><p>If you give permission for it, Claude can " +
        "also save competitions to your list of saved competitions and remove them from it. " +
        "Claude then learns whether that competition was already in your list. For a competition " +
        "Claude saved, you get the same reminders as when you save it yourself.</p>" +
        "<p>In a team registration,",
    );
  });

  it("says in its own section what a connected app stores, sends, keeps apart and ends", () => {
    const sectionOf = (id: string): string => {
      const start = english.indexOf(`id="${id}"`);
      return english.slice(start, english.indexOf("</section>", start));
    };

    expect(sectionOf("data-akun")).toContain(
      "<p>If you connect an app, we keep the name of the app, its permission, the time you " +
        "signed in, the time it was connected and the time it was last used. The codes and " +
        "tokens of the app are stored as hashes.</p>",
    );
    expect(sectionOf("penerima-data")).toContain(
      "when you use the AI Fill button,</li><li>Anthropic, if you connect Claude to your " +
        "account. What Claude reads with your permission is sent to Anthropic. This is the " +
        "description, how to register, the registration link, the committee contacts and the " +
        "posters of competition information, and, if you are an organizer, the competitions you manage " +
        "and, for each of them, the names of participants and teams, team sizes, the time and " +
        "status of registrations, and the status of submissions and files. If you allow it, " +
        "the data on your saved competitions and registrations is sent too, as described " +
        "below this list,</li>",
    );
    expect(sectionOf("penerima-data")).toContain(
      "<p>If the organizer of a competition you joined connects Claude, Claude can read your " +
        "name, or the name of your team and its number of members, the time and status of your " +
        "registration, and the status of your submission and files in that competition, and " +
        "they are sent to Anthropic.</p>" +
        "<p>If you manage an institution and let Claude see the competitions you manage, the " +
        "owners of each institution you manage, now or later, see on the team page that Claude " +
        "is connected to your account. They do not see what Claude reads. The mark goes away " +
        "when the connection ends, for example after 30 days without use.</p>",
    );
    expect(sectionOf("lama-penyimpanan-data")).toContain(
      "<p><strong>Count of contact lists.</strong> We count how often a list of committee " +
        "contacts is asked for through Claude for your account, because the limit is 50 a day. " +
        "The count does not name the competitions and lasts 24 hours.</p>" +
        "<p><strong>Count of posters.</strong> We also count how often a poster of competition " +
        "information is asked for through Claude for your account, because the limit is 50 a " +
        "day. The count does not name the competitions and lasts 24 hours.</p>" +
        "<p><strong>Backups.</strong>",
    );
    expect(sectionOf("sesi-masuk")).toContain(
      "<p>The apps you connect use a permission of their own, not your browser session. That " +
        "permission ends when you disconnect the app, after 30 days without use or when you " +
        "change your password. The records of use hold the feature that was used, the " +
        "competition that was made, changed, saved or removed from your saved list through the " +
        "app, its result and its time, not the content of your questions.</p>",
    );
    expect(sectionOf("info-lomba-pihak-lain")).toContain(
      "When a user has connected Claude to their account, Claude can read that contact and the " +
        "posters that show it, and their content is sent to Anthropic.",
    );
  });

  it("says when the bank QRIS image goes with the institution files of a deleted account", () => {
    expect(english).toContain(
      "If an institution is managed by one account only and that account is deleted, these " +
        "files are deleted with the data of that account. In that case, a bank QRIS image is " +
        "kept only if a payment record refers to it without a complete bank name, account " +
        "number and account holder name.</p>",
    );
  });

  it("names the language of the page among what a fee consent stores", () => {
    expect(english).toContain(
      "<li>the consent to the Lombakita service fee when you publish a paid competition, send it " +
        "for a check or approve a changed service fee, which is the account that gave it, its " +
        "role in the institution, the fee details, the time and the language of the page at " +
        "that moment,</li>",
    );
  });

  it("says what a payment record keeps after the deletion of an account", () => {
    expect(english).toContain(
      "Financial records, including proofs of transfer, are kept unchanged as payment records. " +
        "A payment record holds the bank name, the account number, the name of the account " +
        "holder and the note for participants of the receiving institution, as they were shown " +
        "when the payment was created. If only your account manages the receiving institution, " +
        "its bank QRIS image is deleted, unless a payment record refers to it without a complete " +
        "bank name, account number and account holder name.</p>",
    );
  });

  it("names how long a connected app and the records of its use are kept", () => {
    expect(automaticallyDeleted().at(-1)).toBe(
      "the permission of a connected app, at the latest 121 days after that app was last used, or " +
        "after it was connected if it was never used, and the records of its use, 90 days after " +
        "the use.",
    );
  });

  it("names the day the daily deletion of claim documents starts from", () => {
    const sentence = `Those uploaded before ${startDayOf(CLAIM_DOCUMENT_PURGE_START)} are kept until the account of the uploader is deleted,`;

    expect(automaticallyDeleted().filter((item) => item.endsWith(sentence))).toHaveLength(1);
    expect(english).toContain(sentence);
  });

  it("names the day the daily deletion of unsent transfer proofs starts from", () => {
    const sentence = `Those uploaded before ${startDayOf(PAYMENT_PROOF_PURGE_START)} are kept,`;

    expect(automaticallyDeleted().filter((item) => item.endsWith(sentence))).toHaveLength(1);
  });

  it("names the age at which an unsent transfer proof is deleted", () => {
    const days = UNSENT_PAYMENT_PROOF_PURGE_AGE_MS / DAY_MS;
    const sentence = `proofs of transfer that were uploaded but not sent, ${days} days after the upload.`;

    expect(automaticallyDeleted().filter((item) => item.startsWith(sentence))).toHaveLength(1);
  });

  it("names the age at which an unattached claim document is deleted", () => {
    const days = UNATTACHED_CLAIM_DOCUMENT_PURGE_AGE_MS / DAY_MS;
    const sentence = `documents for the claim of a listing that were uploaded but not attached, ${days} days after the upload.`;

    expect(automaticallyDeleted().filter((item) => item.startsWith(sentence))).toHaveLength(1);
  });

  it("names the text that replaces a deleted reporter's note as an English page shows it", () => {
    const { text } = wordsIn(DELETED_ACCOUNT_WORDS, "en");

    expect(english).toContain(`the note they wrote is replaced with ${text}, and the report`);
  });
});

describe("the privacy policy's addresses for search engines", () => {
  afterEach(() => vi.unstubAllEnvs());

  const metadataIn = async (language: AppLanguage) => {
    vi.mocked(readRequestLanguage).mockResolvedValueOnce(language);
    return generateMetadata();
  };

  const languages = {
    id: "/kebijakan-privasi",
    en: "/en/kebijakan-privasi",
    "x-default": "/kebijakan-privasi",
  };

  it.each([
    [
      "id",
      "/kebijakan-privasi",
      "Kebijakan Privasi · Lombakita",
      "Data apa yang Lombakita simpan, berapa lama disimpan, pihak mana yang menerimanya, dan bagaimana cara meminta penghapusan.",
    ],
    [
      "en",
      "/en/kebijakan-privasi",
      "Privacy Policy · Lombakita",
      "What data Lombakita keeps, how long it is kept, who receives it and how to ask for deletion.",
    ],
  ] as const)("names the page in %s", async (language, canonical, title, description) => {
    const metadata = await metadataIn(language);

    expect(metadata.title).toBe(title);
    expect(metadata.description).toBe(description);
    expect(metadata.robots).toMatchObject({ index: true, follow: true });
    expect(metadata.alternates).toStrictEqual({ canonical, languages });
    expect(metadata.openGraph).toMatchObject({ title, description, url: canonical });
  });

  it("names both addresses in production", async () => {
    vi.stubEnv("APP_ENV", "production");

    const metadata = await metadataIn("id");

    expect(metadata.alternates).toStrictEqual({ canonical: "/kebijakan-privasi", languages });
    expect(metadata.openGraph?.url).toBe("/kebijakan-privasi");
  });
});
