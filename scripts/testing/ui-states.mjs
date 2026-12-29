/*
 * DOM state assertions: what each surface must SAY, and what it must NOT OFFER.
 *
 * This exists because nothing else in the pipeline could answer that question. `contrast-audit`
 * measures colour, `mobile-audit` measures overflow, and both report a page that rendered NOTHING
 * as perfectly clean. `flows` and `gallery` take screenshots and never fail. So a panel that
 * silently stopped rendering, or a control that was supposed to be WITHHELD and came back, would
 * pass every automated check the repo had.
 *
 * Two kinds of assertion, and the second is the reason this file is worth its weight:
 *
 *   present:   the surface renders this text. Catches a panel that vanished.
 *   absent:    the surface does NOT render this control. Catches a withheld affordance that came
 *              back, which is the failure that cannot be seen in a screenshot of the state where
 *              it is CORRECTLY absent.
 *
 * presentButtons and absentButtons do the same for a button's accessible name, which page text
 * cannot see on an icon button.
 * disabledFieldValues does the same for the value of a disabled fee wave amount input, which page text
 * also cannot see.
 * presentTables and absentTables do the same for a table's accessible name, which a table states only
 * to assistive technology.
 *
 * An `absent` assertion is only meaningful next to a `present` one on another case: "candB has no
 * upload button" passes trivially on a blank page. Every absent case here is paired.
 *
 * PAIRED IS NOT ENOUGH WHEN THE PAIR IS A DIFFERENT CASE. The pairing above is a sibling case, so an
 * absent-only case still passes if its fixture is simply not in the database — a page that renders
 * no verdict controls because there is no payment renders exactly like a page that withholds them
 * from the wrong role. Worse, the sibling that would have caught it is excluded by the id filter, so
 * `ui-states.mjs organiser-queue-outsider` reported a green tenant boundary over an unseeded lane.
 *
 * A case with nothing in `present` therefore also declares `fixtures`: the seeded rows that have to
 * exist for its absence to mean anything. They are resolved against the database before the browser
 * starts, and a case whose fixture is missing is a MISS naming the control, not a pass. It is not
 * enough that the sibling case would have failed too — this case has to be able to fail on its own.
 *
 * Usage:  node scripts/testing/ui-states.mjs [idFilterRegex]
 * Exits non-zero on any miss, so it can gate a change the way the other audits do.
 */
import { launch, contextFor, DESKTOP } from "./lib-browser.mjs";
import { preflightOrRefuse } from "./lib-css-fingerprint.mjs";
import {
  assertAppReachable,
  assertSeedLanesPresent,
  missingFixtures,
} from "./lib-preconditions.mjs";
import { BASE, COMP, INST, USERS } from "./seeds.mjs";

/**
 * @typedef {object} UiStateCase
 * @property {string} id       stable identifier, also the filter key
 * @property {string} as       key into USERS
 * @property {string} path     path under BASE
 * @property {string[]} present  text that MUST appear in <main>
 * @property {string[]} absent   text that must NOT appear in <main>
 * @property {string[]} [presentButtons] accessible names of buttons that MUST be inside <main>
 * @property {string[]} [absentButtons]  accessible names of buttons that must NOT be inside <main>
 * @property {string[]} [disabledFieldValues] values that MUST each be the value of a disabled fee wave amount input inside <main>
 * @property {string[]} [presentTables] accessible names of tables that MUST be inside <main>
 * @property {string[]} [absentTables]  accessible names of tables that must NOT be inside <main>
 * @property {string} why     one line: what breaking this would mean
 * @property {string[]} [fixtures] seeded row ids that must exist for an absent-only case to mean
 *                                 anything. Required whenever `present` is empty.
 */

/** @type {UiStateCase[]} */
export const CASES = [
  {
    id: "payment-awaiting-transfer",
    as: "candA",
    path: "/candidate-dashboard/registrations/seed-reg-a-paid?tab=pembayaran-dokumen",
    present: [
      "Pembayaran",
      "Rp 150.000",
      "1370012345678",
      "Yayasan Seed Academy",
      "Unggah bukti transfer",
      "Batas waktu",
    ],
    // The deadline is LIVE here, so the suspension sentence must not appear. Its countdown text is
    // time-dependent and is asserted in payment-deadline.test.ts rather than pinned to a seed date.
    absent: ["Tidak berlaku selama bukti transfer Anda ditinjau"],
    why: "the payer must be told the amount and the account, and offered the upload",
  },
  {
    id: "payment-awaiting-review",
    as: "candB",
    path: "/candidate-dashboard/registrations/seed-reg-b-paid?tab=pembayaran-dokumen",
    present: [
      "Menunggu verifikasi",
      "sedang ditinjau penyelenggara",
      // R5 ON THE PAGE. Evidence is with the organiser, so the deadline cannot end this
      // registration, and the candidate must be able to see that, not infer it.
      "Tidak berlaku selama bukti transfer Anda ditinjau",
    ],
    // THE WITHHELD AFFORDANCE. Paired with the case above, which proves the control renders when it
    // should. Without that pairing this assertion would pass on an empty page.
    absent: ["Unggah bukti transfer"],
    why: "evidence is with the organiser; offering another upload invites a duplicate that the server refuses",
  },
  {
    id: "payment-rejected-resubmittable",
    as: "candC",
    path: "/candidate-dashboard/registrations/seed-reg-c-paid?tab=pembayaran-dokumen",
    present: [
      // The state, in the notice rather than in the pill. The pill carries the countdown while
      // the clock is running, so the status label is not page text in this state; that the pill
      // switches between the two is asserted in `candidate-payment-panel.test.tsx`.
      "Bukti transfer ditolak",
      "Nominal transfer tidak sesuai",
      "Unggah bukti transfer baru",
      "Batas waktu",
    ],
    // RESUMED. A rejection puts the candidate back on a running clock, so the suspension sentence
    // must be gone. This is the half of the pairing that catches a suspension that never lifts.
    absent: ["Tidak berlaku selama bukti transfer Anda ditinjau"],
    why: "the organiser's reason is the instruction the candidate works from, so it must be page content that survives a reload",
  },

  // ── Surface 2: the organiser's verdict queue ──────────────────────────────────────────────────
  {
    id: "organiser-queue-own-competition",
    as: "recElev",
    path: `/institution/${INST.a.slug}/competitions/${COMP.paid.slug}/payments`,
    present: [
      "Verifikasi pembayaran",
      // The custody instruction is NOT asserted here any more. It moved out of a standing banner
      // and into the verify confirmation, where the decision is actually made, so no page-text
      // harness can reach it. `organiser-payment-queue.test.tsx` opens that dialog and asserts it.
    ],
    // Exact button names, because the page heading also says Verifikasi and a text needle is met by it.
    presentButtons: ["Lihat bukti", "Verifikasi", "Tolak pembayaran"],
    absent: [],
    why: "the reviewer must be able to act, and must be told the platform is not holding this money",
  },
  {
    id: "organiser-queue-shows-every-verdict-state",
    as: "recElev",
    path: `/institution/${INST.a.slug}/competitions/${COMP.paid.slug}/payments`,
    // All three settled/unsettled states on one page, which is also the only place the `paid` badge
    // tone renders, the gap that let a wrong tone value ship unnoticed through a full audit pass.
    present: ["Perlu ditinjau", "Diverifikasi", "Ditolak", "Dewi Anggraini"],
    // Nothing to assert as absent on a MIXED queue: a settled proof and a pending one share the
    // page, so "Verifikasi" is legitimately present for the pending row. The withholding is proven
    // instead in `src/components/finance/organiser-payment-queue.test.tsx`, which renders a queue
    // of settled proofs only, a state no seeded competition is in.
    absent: [],
    why: "the reviewer must be able to tell the three verdict states apart at a glance",
  },
  {
    id: "organiser-entry-point-on-paid-competition",
    as: "recElev",
    path: `/institution/${INST.a.slug}/competitions/${COMP.paid.slug}/participants`,
    present: ["Verifikasi pembayaran"],
    absent: [],
    why: "the queue is only reachable from here, so a missing link makes the whole surface unreachable",
  },
  {
    id: "organiser-entry-point-withheld-on-free-competition",
    as: "recElev",
    path: `/institution/${INST.a.slug}/competitions/${COMP.open.slug}/participants`,
    present: ["Peserta"],
    // Paired with the case above. A free competition has no bukti transfer and never will, so the
    // link would lead to a queue that is permanently empty by construction.
    absent: ["Verifikasi pembayaran"],
    why: "an organiser must not be sent to a surface that can never have anything on it",
  },
  {
    id: "organiser-queue-outsider-dual-into-d",
    // OUTSIDER ONE: staff at institution A only, reaching for institution D's competition.
    as: "dual",
    path: `/institution/${INST.d.slug}/competitions/${COMP.dPaid.slug}/payments`,
    present: [],
    // The queue the absence is about. Without a paid competition carrying a proof at D there is
    // nothing for D's owner to be sent to, and this case would pass over an empty lane.
    fixtures: [COMP.dPaid.id, "seed-proof-d"],
    // The membership gate redirects, so `main` never carries the queue. Asserting the ACTIONS are
    // absent rather than asserting a 403: the failure that matters is a verdict control reachable
    // by someone outside the tenant, whatever the status code says.
    absent: ["Verifikasi pembayaran", "Verifikasi", "Tolak", "Lihat bukti"],
    absentButtons: ["Lihat bukti", "Verifikasi", "Tolak pembayaran"],
    why: "a recruiter at another institution must not reach D's queue, let alone act on it",
  },
  {
    id: "organiser-queue-outsider-recmin-into-a",
    // OUTSIDER TWO, the other direction: owner of D and P, reaching for institution A's
    // competition. Not the same assertion as above: this one is an OWNER rather than staff, and
    // the institution they do administer has a paid competition of its own, so a scope keyed to
    // "has any paid competition" would let them through.
    as: "recMin",
    path: `/institution/${INST.a.slug}/competitions/${COMP.paid.slug}/payments`,
    present: [],
    fixtures: [COMP.paid.id, "seed-proof-b"],
    absent: ["Verifikasi pembayaran", "Verifikasi", "Tolak", "Lihat bukti"],
    absentButtons: ["Lihat bukti", "Verifikasi", "Tolak pembayaran"],
    why: "administering one institution's paid competition grants nothing at another's",
  },
  {
    id: "organiser-queue-owner-sees-own-tenant",
    // The pairing that makes the two outsider cases mean something: the SAME user, at the
    // institution they do administer, sees the queue. Without it both absent-assertions above would
    // pass against a page that renders nothing for anyone.
    as: "recMin",
    path: `/institution/${INST.d.slug}/competitions/${COMP.dPaid.slug}/payments`,
    present: ["Verifikasi pembayaran"],
    presentButtons: ["Lihat bukti", "Verifikasi", "Tolak pembayaran"],
    absent: [],
    why: "proves the outsider assertions are about the tenant boundary and not about a blank page",
  },

  // ── Surface 3: where the institution wants to be paid ─────────────────────────────────────────
  {
    id: "payment-instructions-owner",
    as: "recElev",
    path: `/institution/${INST.a.slug}/settings`,
    present: [
      "Informasi pembayaran",
      "Nomor rekening",
      "Nama pemilik rekening",
      // DEC-0130 stated to the person entering the digits, which is the only place it changes
      // anyone's behaviour.
      "Dana peserta masuk langsung ke rekening ini",
    ],
    absent: [],
    why: "the owner must be able to publish an account, and be told the platform never holds the money",
  },
  {
    id: "payment-instructions-withheld-from-staff",
    // OUTSIDER ONE, and the substantive access decision on this surface: staff at THIS institution.
    // Staff already rule on whether a transfer arrived; letting them also set where transfers go
    // puts both halves of "redirect the money and confirm it received" in one pair of hands.
    as: "dual",
    path: `/institution/${INST.a.slug}/settings`,
    present: [],
    fixtures: ["seed-payinstr-a"],
    absent: ["Informasi pembayaran", "Nomor rekening"],
    why: "a staff member must not be able to repoint the institution's bank account",
  },
  {
    id: "payment-instructions-withheld-from-other-owner",
    // OUTSIDER TWO, the other direction: an owner of D and P, at institution A. Not the same
    // assertion as above, because this one is an OWNER and would pass any check that asked only
    // whether the caller owns something.
    as: "recMin",
    path: `/institution/${INST.a.slug}/settings`,
    present: [],
    fixtures: ["seed-payinstr-a"],
    absent: ["Informasi pembayaran", "Nomor rekening"],
    why: "owning one institution grants nothing at another's banking settings",
  },
  {
    id: "payment-instructions-own-tenant",
    // The pairing that makes both absences meaningful: the SAME user, at the institution they own.
    as: "recMin",
    path: `/institution/${INST.d.slug}/settings`,
    present: ["Informasi pembayaran", "Nomor rekening"],
    absent: [],
    why: "proves the two absences are the tenant boundary, not a page that renders nothing",
  },

  // ── Surface 7: an institution that cannot charge (DEC-0170) ───────────────────────────────────
  {
    id: "charging-blocked-organiser-panel",
    as: "recElev",
    path: "/institution/seed-ventures",
    // The reasons fold closed under the title, so the case opens every fold before it reads.
    expandFolds: true,
    present: [
      "Pendaftaran berbayar belum dapat diaktifkan",
      // The line that keeps the panel from reading as a takedown. Verification gates CHARGING.
      "tetap tayang dan tidak diturunkan",
      "Institusi ini belum terverifikasi",
      "Informasi pembayaran belum diisi",
      "Tarif layanan Lombakita belum dikonfigurasi",
    ],
    absent: [],
    why: "the organiser is owed every blocker and what to do about each, at the point they can act",
  },
  {
    id: "charging-ready-no-panel",
    as: "recElev",
    path: "/institution/seed-academy",
    // THE PAIRING. A verified institution with an account and a fee rule must show nothing. Without
    // this, the panel could render unconditionally and the case above would still pass.
    present: [],
    // All three conditions the pairing names, so the absence is measured on the state it describes
    // rather than on a page that rendered nothing because A cannot charge for a different reason.
    fixtures: [INST.a.id, "seed-feerule-default", "seed-payinstr-a"],
    absent: ["Pendaftaran berbayar belum dapat diaktifkan"],
    why: "a panel that always renders is not a diagnosis",
  },
  {
    id: "charging-blocked-candidate",
    as: "candA",
    path: "/competitions/seed-ventures/seed-b-unpayable/registration",
    present: [
      "penyelenggaranya belum dapat menerima pembayaran",
      // Each card states its own absence. The banner above them was already asserted by the line
      // before this one, and it passed throughout the weeks both cards rendered as empty shells.
      "Pendaftaran individu belum dapat dibuka",
      "Pembuatan tim belum dapat dibuka",
    ],
    // The register control is WITHHELD, and the candidate is told nothing about WHY the organiser
    // cannot charge, because verification status is not theirs to see.
    //
    // "Buat tim" IS THE ENTRY PATH, not a second register button, and it is listed because the
    // register controls alone could all be absent while the form that creates the team still
    // rendered, which is what happened. This competition is mode `both`, so it is the one seeded
    // surface where individual and team can be checked as siblings on the same condition.
    absent: [
      "Daftar sebagai individu",
      "Buat tim",
      "Nama tim",
      "belum terverifikasi",
      "Tarif layanan",
    ],
    // The team register button reads "Daftarkan", checked by its accessible name.
    absentButtons: ["Daftarkan"],
    why: "explained before the click rather than discovered by it, in the candidate's terms only",
  },

  // ── Surface 5: the DEC-0131 cancel affordance ─────────────────────────────────────────────────
  {
    id: "cancel-offered-nothing-sent",
    as: "candA",
    path: "/competitions/seed-academy/seed-paid/registration",
    // THE PRESENT HALF. Without it the two absent-assertions below would pass on any page that
    // failed to render the registration state at all.
    // The policy sentence sits in the i icon beside the control, closed until opened, so the case
    // asserts the control itself; the sentence is checked by cancel-affordance.test.tsx.
    present: ["Batalkan pendaftaran"],
    absent: ["tidak dapat dibatalkan sendiri"],
    why: "a candidate who owes money and has sent none keeps the right to leave",
  },
  {
    id: "cancel-withheld-proof-under-review",
    as: "candB",
    path: "/competitions/seed-academy/seed-paid/registration",
    present: ["tidak dapat dibatalkan sendiri setelah bukti transfer dikirim"],
    // WITHHELD, not disabled. The control's words must be off the page entirely.
    absent: ["Batalkan pendaftaran"],
    why: "the candidate has asserted a transfer the platform cannot verify or reverse",
  },
  {
    id: "cancel-withheld-proof-rejected",
    as: "candC",
    path: "/competitions/seed-academy/seed-paid/registration",
    present: ["tidak dapat dibatalkan sendiri setelah bukti transfer dikirim"],
    absent: ["Batalkan pendaftaran"],
    why: "a rejection means the organiser was unconvinced, not that no money moved",
  },

  // ── Surface 4: the fee disclosure of a draft, and the price a published competition holds ─────
  {
    id: "fee-disclosure-on-paid-competition",
    as: "recElev",
    path: `/institution/${INST.a.slug}/competitions/${COMP.paidDraft.slug}/edit?langkah=5`,
    presentTables: ["Rincian per pendaftaran"],
    present: [
      "Dibayar peserta",
      "Biaya layanan Lombakita",
      "Sisa setelah biaya layanan",
      // The FIGURES, not just the labels. 250 bps on Rp 200.000 is Rp 5.000, leaving Rp 195.000,
      // asserting the arithmetic reached the screen, since a disclosure showing the wrong number
      // is worse than one showing none.
      "Rp\u00a0200.000",
      "Rp\u00a05.000",
      "Rp\u00a0195.000",
      "Saya menyetujui rincian biaya layanan di atas.",
    ],
    absent: [],
    why: "consent to a bill is worthless unless the amount being consented to is on the screen",
  },
  {
    id: "fee-price-fixed-after-publish",
    as: "recElev",
    path: `/institution/${INST.a.slug}/competitions/${COMP.paid.slug}/edit?langkah=2`,
    present: [],
    fixtures: [COMP.paid.id],
    // A published price sits in the disabled amount field of its fee wave, which page text cannot see.
    disabledFieldValues: ["150000"],
    absent: [],
    why: "a published price is fixed, so the organiser must see it fixed and must not be asked to agree to a new one",
  },
  {
    id: "fee-price-fixed-after-publish-review",
    as: "recElev",
    path: `/institution/${INST.a.slug}/competitions/${COMP.paid.slug}/edit?langkah=5`,
    present: [],
    fixtures: [COMP.paid.id],
    absentTables: ["Rincian per pendaftaran"],
    absent: ["Saya menyetujui rincian biaya layanan di atas."],
    why: "a published price is fixed, so the organiser is never asked to agree to it again",
  },
  {
    id: "fee-disclosure-withheld-on-free-competition",
    as: "recElev",
    path: `/institution/${INST.a.slug}/competitions/${COMP.draft.slug}/edit?langkah=5`,
    present: ["Pedoman lomba"],
    // Paired with fee-disclosure-on-paid-competition. A free competition has no amount, so there is
    // nothing to disclose and nothing to consent to, so the acknowledgement must not be reachable.
    absentTables: ["Rincian per pendaftaran"],
    absent: ["Saya menyetujui rincian biaya layanan di atas."],
    why: "an acknowledgement offered against a blank disclosure records consent to nothing",
  },
  {
    id: "inbox-expiry-notice-blames-nobody",
    as: "candA",
    path: "/inbox",
    present: [
      "Pendaftaran dibatalkan otomatis untuk Seed Coding League",
      "secara otomatis",
      "Ini bukan keputusan penyelenggara.",
    ],
    // The denial is the assertion. An expiry has no author, and a cancellation notice that reads
    // as a verdict sends the payer to appeal to an organiser who decided nothing.
    absent: ["ditolak oleh penyelenggara"],
    why: "a payer told their registration was cancelled must be told the deadline did it, not a person",
  },
  {
    id: "inbox-organiser-hears-about-a-transfer",
    as: "recElev",
    path: "/inbox",
    present: [
      "Bukti transfer baru untuk Seed Coding League",
      "Rp 150.000",
      "Tinjau dan beri keputusan.",
    ],
    // Paired with the case above: the organiser is told a proof arrived, and is NOT told the
    // payer's email. The review queue needs to know whose transfer it is, not how to reach them
    // off-platform.
    absent: ["seed.cand.a@seed.lombakita.local"],
    why: "a bukti transfer nobody is told about waits until the deadline cancels the payer",
  },
  {
    id: "ops-hatch-offers-the-void-and-no-cancellation",
    as: "finOps",
    path: "/finance/payments/tertahan",
    present: ["Pembayaran tertahan", "Batalkan bukti transfer"],
    // A closed proof is not in flight and never blocked anything, so it must not appear here as
    // though an operator had something to resolve. `seed-proof-c` is the rejected one. The
    // operator's competition cancellation has no control on this page.
    absent: ["bukti-transfer-cindy.jpg", "Batalkan lomba"],
    why: "the void is the only way to release a transfer no organiser will rule on, so unreachable means the hatch does not exist",
  },
  {
    id: "ops-hatch-withholds-void-on-a-verified-proof",
    as: "finOps",
    path: "/finance/payments/tertahan",
    // Paired with the case above: the void control is present on the page (asserted there) and the
    // verified row carries the sentence explaining why it has none, rather than a disabled button.
    present: ["Sudah diverifikasi penyelenggara. Pembatalan bukti tidak berlaku lagi."],
    absent: [],
    why: "a void offered on a verified proof would be refused by the CAS after the operator committed to it",
  },
  {
    id: "dispute-view-shows-the-attempt-nobody-else-keeps",
    as: "finOps",
    path: "/finance/payments/seed-pay-b",
    present: [
      "Riwayat percobaan",
      // Attempt one. The live row was overwritten by the resubmission and carries none of this.
      // migration 0059's history table is the only place it survives, and the dispute is ABOUT it.
      "Percobaan ke-1",
      "bukti-transfer-bela.jpg",
      "Tanggal transfer tidak terbaca pada bukti.",
      "Status pencatatan",
    ],
    // DEC-0162: the dispute page decides nothing. A held proof is voided only on Pembayaran Tertahan,
    // so the controls are ABSENT here, not disabled.
    absent: ["Verifikasi", "Tolak", "Batalkan bukti transfer"],
    absentButtons: ["Verifikasi", "Tolak pembayaran"],
    why: "a dispute is almost always about the attempt the live row overwrote",
  },
  {
    id: "dispute-list-crosses-tenants-and-decides-nothing",
    as: "finOps",
    path: "/finance/payments",
    present: [
      "Sengketa pembayaran",
      "Halaman ini tidak dapat memverifikasi atau menolak pembayaran mana pun",
      // Two institutions in one list. finance_ops is platform-scoped, so seeing across tenants is
      // the requirement here, not the leak. The boundary that exists is role, not tenancy.
      "seed-academy",
      "seed-kolektif",
    ],
    absent: ["Verifikasi", "Tolak"],
    absentButtons: ["Verifikasi", "Tolak pembayaran"],
    why: "a dispute arrives naming a person and a competition, never an institution",
  },
  {
    id: "fee-statement-shows-the-rate-each-line-was-priced-under",
    as: "recElev",
    path: `/institution/${INST.a.slug}/fees`,
    present: [
      "Biaya layanan tercatat",
      // BOTH RATES, on one page. The live rule is 2,5%; the older line was priced at 5% under a
      // rule that has since been retired. A statement that joined the rule table instead of reading
      // each accrual's own snapshot would render 2,5% twice: wrong, and wrong in the direction of
      // a billing dispute (DEC-0171).
      "2,5%",
      "5%",
      "Rp\u00a03.750",
      "Rp\u00a07.500",
      // DEC-0163's direction, stated where an organiser cannot miss it.
      "Biaya layanan tidak dipotong dari transfer peserta.",
      "bukan saldo yang kami simpan",
      // R2: what was agreed, and when.
      "Persetujuan tarif",
      // THE REVERSAL, which until now no fixture anywhere produced, so this case ran green over a
      // code path it had never rendered, and a double negation that overstated the receivable was
      // invisible to it. Each needle pins one consequence of getting the sign wrong:
      //   the correction shows at all, and shows as a subtraction ...
      "Koreksi\n\u2212Rp\u00a03.750",
      //   ... the receivable is 7.500 and not the 15.000 a re-negated reversal produces ...
      "Belum ditagihkan\nRp\u00a07.500",
      //   ... the line itself renders, carrying the reason a reversal may not be written without ...
      "Koreksi\n\nDana ditarik kembali oleh bank setelah verifikasi",
      //   ... and its amount prints ONE minus, against a row that is already stored negative.
      // Each table cell wraps its value in a block, so the browser puts a line break on each side of the tab.
      "2,5%\n\t\n\u2212Rp\u00a03.750",
    ],
    // R8: it records, it does not bill. Anything that reads as a demand for payment has left scope.
    absent: ["Bayar sekarang", "Jatuh tempo", "Tagih sekarang"],
    why: "a statement showing today's rate against a historical accrual is wrong toward a dispute",
  },
  {
    id: "fee-statement-withheld-from-a-recruiter-of-another-institution",
    // MANUAL-D6's second tenant. `rec-min` owns D and P and administers nothing at A, so this is a
    // real outsider rather than the same person wearing another hat. `rec-elev` administers both A
    // and B and could not express the violation at all.
    as: "recMin",
    path: `/institution/${INST.a.slug}/fees`,
    present: [],
    // A's three ledger entries, which are the reason there are figures on A's statement at all.
    fixtures: ["seed-accrual-d-settled", "seed-accrual-historic", "seed-accrual-d-reversed"],
    // A's OWN FIGURES, not the page heading: the heading also appears on this user's legitimate
    // statement below, so asserting its absence would confuse "refused" with "rendered elsewhere".
    // These two amounts exist nowhere but institution A's accruals.
    absent: ["Rp\u00a03.750", "Rp\u00a07.500", "Persetujuan tarif"],
    why: "a receivable is the most private figure an institution has, and the slug is guessable",
  },
  {
    id: "fee-statement-own-tenant-renders-for-the-same-user",
    // The pairing that makes the assertion above mean something. Without it the outsider case would
    // pass just as well against a page that renders nothing for anybody.
    as: "recMin",
    path: `/institution/${INST.d.slug}/fees`,
    present: ["Biaya layanan tercatat", "Belum ada biaya layanan", "Persetujuan tarif"],
    absent: ["Rp\u00a03.750", "Rp\u00a07.500"],
    why: "proves the refusal above is about the tenant boundary and not about a blank page",
  },
];

const filter = process.argv[2] ? new RegExp(process.argv[2]) : null;
const targets = CASES.filter((c) => !filter || filter.test(c.id));

if (targets.length === 0) {
  console.error(`No UI state cases matched ${process.argv[2]}`);
  process.exit(1);
}

/**
 * One unasserted navigation, purely to make the dev server compile the route.
 *
 * Swallows everything: a warm-up that fails is not a result. If the route is genuinely broken the
 * measured navigation immediately after will say so, and it will say so about the real attempt.
 */
const warmRoute = async (page, path) => {
  try {
    await page.goto(`${BASE}${path}`, { waitUntil: "domcontentloaded", timeout: 60_000 });
  } catch {
    // Intentionally ignored.
  }
};

// Two refusals, both before a browser is launched and before a single case is measured.
//
// The reachability one has to come first: it is the only check that can tell "the app is down" from
// "the app is slow", and its refusal names `npm run dev`. The seeding one then asks the database,
// because the money-lane cases here describe fixtures that `npm run db:reset` does not write —
// without them 31 surfaces report missing text that reads as a product defect, and the answer is one
// command the reader never ran.
await assertAppReachable(BASE);
await assertSeedLanesPresent();

// Every fixture the SELECTED cases name, resolved in one pass before the browser opens.
//
// Resolved from `targets` rather than `CASES` on purpose: a filtered run still has to know whether
// the one case it is about to measure can be measured, and asking about the cases it is not running
// would refuse a run over fixtures it never reads.
const absentFixtures = new Set(
  await missingFixtures([...new Set(targets.flatMap((one) => one.fixtures ?? []))]),
);

const browser = await launch();
const misses = [];
let preflightDone = false;

for (const testCase of targets) {
  // A case whose fixture is not in the database CANNOT fail on its own. No page renders a withheld
  // control for a row that is not there, so "the boundary held" and "the row was never seeded" are
  // the same blank page — and the case reports the first while having measured neither. The sibling
  // pairing does not save it: the sibling is a different case, and a filtered run does not run it.
  const absent = (testCase.fixtures ?? []).filter((id) => absentFixtures.has(id));

  if (absent.length > 0) {
    const named = absent.map((id) => `"${id}"`).join(", ");
    misses.push(
      `${testCase.id}: CONTROL MISSING ${named} — this case asserts that something is WITHHELD, and ` +
        `a fixture that was never seeded withholds it for everyone. Seed the lane ` +
        `(npm run db:seed:payments) or correct the id. ${testCase.why}`,
    );
    continue;
  }

  let context;
  try {
    // Inside the try because minting a session is itself a thing that fails, and a failure here
    // must be reported against the case rather than crashing the run.
    context = await contextFor(browser, USERS[testCase.as].email);
    const page = await context.newPage();
    await page.setViewportSize(DESKTOP);

    // WARM THE ROUTE FIRST. On a dev server the first request to a route it has not compiled can
    // exceed the navigation budget on its own, and that failure arrives looking exactly like a
    // surface that did not render, which is how a real signal gets dismissed as "just flaky".
    // The warm-up is unmeasured; only the second navigation is asserted against.
    await warmRoute(page, testCase.path);

    await page.goto(`${BASE}${testCase.path}`, { waitUntil: "networkidle" });

    // Once, on the first case that loads. `innerText` reports what is VISIBLE, so a control the
    // stylesheet hides is a control this harness reports as withheld — and the whole value of the
    // absent assertions is that they distinguish "withheld on purpose" from "gone by accident". A
    // stale stylesheet turns that distinction into a coin toss.
    if (!preflightDone) {
      await preflightOrRefuse(page, "ui-states");
      preflightDone = true;
    }

    if (testCase.expandFolds) {
      for (const summary of await page.locator("main details:not([open]) > summary").all()) {
        await summary.click();
      }
    }

    const text = await page.locator("main").innerText();

    for (const needle of testCase.present) {
      if (!text.includes(needle)) {
        misses.push(`${testCase.id}: MISSING "${needle}". ${testCase.why}`);
      }
    }
    for (const needle of testCase.absent) {
      if (text.includes(needle)) {
        misses.push(`${testCase.id}: OFFERED "${needle}" but it must be WITHHELD. ${testCase.why}`);
      }
    }
    const expectedDisabledValues = testCase.disabledFieldValues ?? [];
    if (expectedDisabledValues.length > 0) {
      const disabledValues = await page
        .locator("main input[data-fee-wave-amount]:disabled")
        .evaluateAll((inputs) => inputs.map((input) => input.value));
      for (const value of expectedDisabledValues) {
        if (!disabledValues.includes(value)) {
          misses.push(
            `${testCase.id}: MISSING disabled field value "${value}", found [${disabledValues
              .map((found) => `"${found}"`)
              .join(", ")}]. ${testCase.why}`,
          );
        }
      }
    }
    // A table names itself on its scroll region, or on the table when it is drawn flat.
    const countTablesNamed = async (name) => {
      const main = page.locator("main");
      const regions = await main.getByRole("region", { name, exact: true }).count();
      const tables = await main.getByRole("table", { name, exact: true }).count();
      return regions + tables;
    };
    for (const name of testCase.presentTables ?? []) {
      if ((await countTablesNamed(name)) === 0) {
        misses.push(`${testCase.id}: MISSING table "${name}". ${testCase.why}`);
      }
    }
    for (const name of testCase.absentTables ?? []) {
      if ((await countTablesNamed(name)) > 0) {
        misses.push(
          `${testCase.id}: OFFERED table "${name}" but it must be WITHHELD. ${testCase.why}`,
        );
      }
    }
    for (const name of testCase.presentButtons ?? []) {
      const count = await page.locator("main").getByRole("button", { name, exact: true }).count();
      if (count === 0) {
        misses.push(`${testCase.id}: MISSING button "${name}". ${testCase.why}`);
      }
    }
    for (const name of testCase.absentButtons ?? []) {
      const count = await page.locator("main").getByRole("button", { name, exact: true }).count();
      if (count > 0) {
        misses.push(
          `${testCase.id}: OFFERED button "${name}" but it must be WITHHELD. ${testCase.why}`,
        );
      }
    }
  } catch (error) {
    const detail = String(error).slice(0, 160);
    // A timeout that survives the warm-up is still more likely to be compilation than a defect, so
    // the message says so rather than leaving the reader to choose between two explanations.
    const hint = /Timeout/.test(detail)
      ? " (COLD COMPILE SUSPECTED, RE-RUN before treating this as a product defect)"
      : "";
    misses.push(`${testCase.id}: could not be checked: ${detail}${hint}`);
  } finally {
    await context?.close();
  }
}

await browser.close();

if (misses.length > 0) {
  for (const miss of misses) console.error(miss);
  console.error(`\n${misses.length} miss(es) across ${targets.length} surface(s).`);
  process.exit(1);
}

console.log(`${targets.length}/${targets.length} surfaces render and withhold correctly.`);
