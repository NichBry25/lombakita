/*
 * English page audit. Opens every page of the inventory in English at the narrowest phone width of
 * MOBILE_VIEWPORTS and reports:
 *
 *   leftover        — an Indonesian text of the word files stands on the English page
 *   wrong-language  — the document does not say that it is English
 *   overflow, wide, target — the phone faults of lib-phone-layout, because an English text can be
 *                     longer than the Indonesian one
 *
 * A page that has no English is left out. A page that could not be measured fails the run, and so
 * does a page that the reader does not get, as lib-page-answer judges it.
 *
 * Dialogs, closed menus and messages that appear after a press are not read.
 *
 *   node scripts/testing/language-audit.mjs [regex over page ids]
 */
import { execFileSync } from "node:child_process";
import {
  launch,
  contextFor,
  MOBILE_VIEWPORTS,
  settle,
  expandCollapsibles,
  orGiveUp,
  CLOSE_PAGE_BUDGET_MS,
  CLOSE_BROWSER_BUDGET_MS,
} from "./lib-browser.mjs";
import { preflightOrRefuse } from "./lib-css-fingerprint.mjs";
import { finishAudit } from "./lib-audit-baseline.mjs";
import { finding } from "./finding-classes.mjs";
import { faultOfPageAnswer } from "./lib-page-answer.mjs";
import {
  readPhoneLayoutInPage,
  collapseByKey,
  hasPhoneFault,
  reportPhoneFaults,
} from "./lib-phone-layout.mjs";
import {
  VALUE_MARK,
  indonesianPairFinder,
  leftoversOf,
  withoutSeedTexts,
  markedPairsTooShortToCompare,
  readShownTextsInPage,
} from "./lib-language-leftovers.mjs";
import { PAGES } from "./pages.mjs";
import { BASE, USERS } from "./seeds.mjs";

const VIEWPORT = MOBILE_VIEWPORTS[0];

// Stored texts, typed by a person or written by the seeds as one, so they are not the site's text
// although the word files hold the same words. Each counts on its page alone.
const SEED_TEXTS = [
  {
    page: "06-detail-open",
    text: "Sertifikat",
    reason: "the title of a prize of the seeded competition, typed by its organizer",
  },
  {
    page: "85b-admin-host-checks",
    text: "Kartu pelajar",
    reason: "the title of a required document, typed by the organizer of the seeded draft",
  },
  {
    page: "37-inbox",
    text: "Pendaftaran dikonfirmasi",
    reason: "the title of a notice that the seeds store as written",
  },
  {
    page: "37-inbox",
    text: "Pendaftaran dibatalkan otomatis untuk Seed Coding League",
    reason: "the title of a notice that the seeds store as written",
  },
  {
    page: "37-inbox",
    text: "Batas waktu pembayaran telah lewat, sehingga pendaftaran Anda dibatalkan secara otomatis. Ini bukan keputusan penyelenggara. Jika Anda sudah melakukan transfer, hubungi penyelenggara.",
    reason: "the body of a notice that the seeds store as written",
  },
];

// Pages of the inventory whose address answers with an error on purpose.
const ERROR_ANSWERS_ON_PURPOSE = [
  { page: "26-detail-404", status: 404, reason: "no competition has this address" },
  {
    page: "27-dev-primitives",
    status: 404,
    reason: "a production build closes this developer page",
  },
];

// Pages of the inventory that send their reader on by intention, and the path at which each ends.
const HOLDS_A_REGISTRATION = "a held registration lives on its own page";
const OLDER_QUEUE_LINK = "an older link with ?tab= opens that tab's first section";
const REDIRECTS_ON_PURPOSE = [
  {
    page: "19-auth-register-redirect",
    to: "/auth/login",
    reason: "the register address only forwards to sign-in",
  },
  { page: "25-registration-anon", to: "/auth/login", reason: "registering needs a session" },
  {
    page: "35-result-detail",
    to: "/candidate-dashboard/registrations/seed-reg-a-done",
    reason: "a result shows in a tab of its registration",
  },
  {
    page: "40-registration-both-mode",
    to: "/candidate-dashboard/registrations/seed-reg-a-open",
    reason: HOLDS_A_REGISTRATION,
  },
  {
    page: "42a-registration-paid-cancellable",
    to: "/candidate-dashboard/registrations/seed-reg-a-paid",
    reason: HOLDS_A_REGISTRATION,
  },
  {
    page: "42b-registration-paid-withheld",
    to: "/candidate-dashboard/registrations/seed-reg-b-paid",
    reason: HOLDS_A_REGISTRATION,
  },
  {
    page: "42c-registration-paid-withheld-rejected",
    to: "/candidate-dashboard/registrations/seed-reg-c-paid",
    reason: HOLDS_A_REGISTRATION,
  },
  {
    page: "46-post-login",
    to: "/",
    reason: "the old landing address only forwards to the home page",
  },
  {
    page: "47-candidate-on-institution",
    to: "/",
    reason: "a candidate may not open an institution workspace",
  },
  {
    page: "85b-admin-host-checks",
    to: "/admin/host-checks/pemeriksaan/antrean",
    reason: "the queue opens on its first section",
  },
  {
    page: "86-admin-host-checks-centang",
    to: "/admin/host-checks/centang/permintaan",
    reason: OLDER_QUEUE_LINK,
  },
  {
    page: "86a-admin-host-checks-laporan",
    to: "/admin/host-checks/laporan/baru",
    reason: OLDER_QUEUE_LINK,
  },
  {
    page: "87-ops-on-candidate-surface",
    to: "/admin",
    reason: "an operator account is sent to its own workspace",
  },
  {
    page: "92-mfa-gate-redirect",
    to: "/auth/mfa/enroll",
    reason: "an operator without a second factor enrols one first",
  },
];

const filter = process.argv[2] ? new RegExp(process.argv[2]) : null;
const selected = PAGES.filter((p) => !filter || filter.test(p.id));

const readLanguagePairs = () => {
  const printed = execFileSync(
    "node",
    ["--import", "tsx", "scripts/testing/print-language-pairs.ts"],
    { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 },
  );
  return JSON.parse(printed);
};

const { pairs, placesWithoutText, pagesWithoutEnglish } = readLanguagePairs();

const firstAddressPartOf = (path) => path.split("?")[0].split("/")[1];
const targets = selected.filter((p) => !pagesWithoutEnglish.includes(firstAddressPartOf(p.path)));
console.log(`${selected.length - targets.length} page(s) without English left out.`);
console.log(
  `${placesWithoutText.length} word function(s) gave no text, so their words are not compared.`,
);
console.log(
  `${markedPairsTooShortToCompare(pairs).length} text(s) with marks are too short in their fixed ` +
    `pieces to be compared.`,
);

const browser = await launch();
const contexts = new Map();
const measured = [];
const unmeasurable = [];
let preflightDone = false;

for (const spec of targets) {
  const key = spec.as ?? "anon";
  if (!contexts.has(key)) {
    contexts.set(key, await contextFor(browser, spec.as ? USERS[spec.as].email : null, "en"));
  }
  const page = await contexts.get(key).newPage();
  await page.setViewportSize(VIEWPORT);
  try {
    const address = `${BASE}${spec.path}`;
    const response = await page.goto(address, { waitUntil: "domcontentloaded", timeout: 45000 });
    await settle(page);
    const errorOrNotFoundPages = await page.locator(".system-state-page").count();
    const answerFault = faultOfPageAnswer({
      openedPath: new URL(address).pathname,
      finalPath: new URL(page.url()).pathname,
      status: response.status(),
      showsErrorOrNotFoundPage: errorOrNotFoundPages > 0,
      errorOnPurpose: ERROR_ANSWERS_ON_PURPOSE.find((entry) => entry.page === spec.id),
      redirectOnPurpose: REDIRECTS_ON_PURPOSE.find((entry) => entry.page === spec.id),
    });
    if (answerFault) throw new Error(answerFault);
    if (!preflightDone) {
      await preflightOrRefuse(page, "language-audit");
      preflightDone = true;
    }
    await expandCollapsibles(page);
    const layout = await page.evaluate(readPhoneLayoutInPage);
    const shown = await page.evaluate(readShownTextsInPage);
    // A reading filed under a width it was not taken at is worse than no reading.
    if (layout.viewport !== VIEWPORT.width) {
      unmeasurable.push({
        id: spec.id,
        reason: `viewport set to ${VIEWPORT.width}px, document reports ${layout.viewport}px`,
      });
    } else {
      measured.push({
        id: spec.id,
        path: spec.path,
        width: VIEWPORT.width,
        ...layout,
        ...shown,
      });
    }
  } catch (error) {
    unmeasurable.push({ id: spec.id, reason: String(error).slice(0, 300) });
  }
  await orGiveUp(page.close(), CLOSE_PAGE_BUDGET_MS);
}

await orGiveUp(browser.close(), CLOSE_BROWSER_BUDGET_MS);

const reportWrongLanguage = (page, add) => {
  console.log(`  LANGUAGE  lang="${page.language}" on a page asked for in English`);
  add(
    finding(
      "wrong-language",
      `${page.id}|${page.width}|wrong-language`,
      { documents: 1 },
      { language: page.language },
    ),
  );
};

const reportLeftover = (page, leftover, add) => {
  const english = leftover.english.replaceAll(VALUE_MARK, "{…}");
  for (const text of leftover.texts) {
    console.log(`  LEFTOVER  ${leftover.place}: "${text}" (English: "${english}")`);
  }
  add(
    finding("leftover", `${page.id}|${page.width}|leftover|${leftover.place}`, {
      places: leftover.places,
    }),
  );
};

/** Prints the report and returns its findings. */
const measure = () => {
  const collected = collapseByKey();
  const findPair = indonesianPairFinder(pairs);
  const metSeedTexts = new Set();

  for (const page of measured) {
    const { kept, met } = withoutSeedTexts(page.id, page.texts, SEED_TEXTS);
    for (const entry of met) metSeedTexts.add(entry);
    const leftovers = leftoversOf(kept, findPair);
    const wrongLanguage = page.language !== "en";
    if (!wrongLanguage && leftovers.length === 0 && !hasPhoneFault(page)) continue;

    console.log(`\n${page.id} @ ${page.width}px  (${page.path})`);
    if (wrongLanguage) reportWrongLanguage(page, collected.add);
    for (const leftover of leftovers) reportLeftover(page, leftover, collected.add);
    reportPhoneFaults(page, collected.add);
  }

  // A filtered run leaves pages out, so an entry it did not meet says nothing.
  if (!filter) {
    for (const entry of SEED_TEXTS.filter((candidate) => !metSeedTexts.has(candidate))) {
      console.log(`\nNOT SEEN  the seed text "${entry.text}" on ${entry.page}`);
    }
  }

  const findings = collected.findings();
  const dirty = new Set(findings.map((f) => f.key.split("|")[0]));
  console.log(
    `\n${measured.length - dirty.size}/${measured.length} pages clean in English at ` +
      `${VIEWPORT.width}px.`,
  );
  return findings;
};

finishAudit({
  name: "language-audit",
  measure,
  unmeasurable,
  note: `${VIEWPORT.width}px viewport in English, ${targets.length} pages`,
});
