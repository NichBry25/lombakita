// WHAT THE PUBLISH CONTROL SAYS, AND WHAT IT MUST NEVER SAY.
//
// Two shells render the publish control from one server answer, so the words live in one module and
// these tests are the copy of the copy: each refusal code is pinned to its exact Indonesian reason,
// its link, and its toast.
//
// The load-bearing test here is the last one. The server's refusal messages are English sentences
// written for a log, such as "Publishing requires a trusted host, or a trusted owner of the
// institution", and the endpoint returns them alongside the code. A shell that relayed
// `error.message` would look correct in every single-code assertion above and hand an Indonesian
// user an English log line. So the set of texts this module can produce is checked against the set
// the server can send, and the two must not intersect.

import { describe, expect, it } from "vitest";
import { getCompetitionFieldLabel } from "@/lib/competitions/fields";
import type { CompetitionPublishBlockerCode } from "@/server/competitions/competition-publish-readiness";
import { competitionPartEnum, type CompetitionPart } from "@/server/db/schema";
import {
  HOST_CHECK_SENT_TOAST_TEXT,
  HOST_CHECK_WITHDRAWN_TOAST_TEXT,
  PUBLISH_REFUSAL_FALLBACK_TEXT,
  describePublishControl,
  getPublishBlockerReason,
  resolvePublishReasonHref,
  resolvePublishRefusalToastText,
} from "@/components/institution/competition-publish-messages";

const BLOCKER_CODES: CompetitionPublishBlockerCode[] = [
  "forbidden",
  "competition_invalid_transition",
  "institution_suspended",
  "competition_publish_validation_failed",
  "competition_organizer_contact_missing",
  "competition_audience_missing",
  "competition_institution_not_verified",
  "competition_institution_name_check_pending",
  "fee_rule_not_in_force",
];

const TITLE_OTHER = "Lomba Poster Digital";
const WAIT_SENTENCE = "Perkiraan 1x24 jam pada hari kerja.";
const TITLED_OTHER_DRAFT_SENTENCE =
  'Lomba "Lomba Poster Digital" masih diperiksa staf. Tunggu hasilnya sebelum mengirim lomba lain.';
const UNTITLED_OTHER_DRAFT_SENTENCE =
  "Lomba lain Anda masih diperiksa staf. Tunggu hasilnya sebelum mengirim lomba lain.";
const KONTAK_TEXT = "Penyelenggara mencantumkan kontak yang benar-benar bisa dihubungi peserta.";

// The refusal messages the server actually sends, quoted from the functions the publish path calls:
// assertCompetitionAccess, assertPublishTrustSatisfied, assertInstitutionNotSuspended,
// transitionCompetitionStatus, assertInstitutionVerified, assertInstitutionNameChecked,
// assertCompetitionInInstitution, isAllowedStatusTransition,
// assertCompetitionHasOrganizerContact and requireFeeRuleInForce. The toast must never show one of
// these sentences.
const SERVER_REFUSAL_MESSAGES = [
  "Institution owner/staff access required",
  "institution_owner access required",
  "Publishing requires a trusted host, or a trusted owner of the institution",
  "This institution has been suspended by platform ops",
  "Cannot publish: 3 validation issue(s) — see details.failures",
  "Institusi harus terverifikasi sebelum dapat memungut biaya pendaftaran. Lomba gratis tetap dapat dipublikasikan.",
  "The institution name must be checked by staff before a paid competition can be published.",
  "Competition not found",
  "Cannot transition competition from 'draft' to 'published'",
  "Publishing requires an organizer contact",
  "Publishing requires an audience (Untuk)",
  "Another draft of this account is waiting for its host check",
  "A host check needs a name and a phone number, and this account has neither",
  "No platform fee rule is in force. Paid registration cannot be enabled until one is configured",
];

describe("publish blocker reasons", () => {
  it("names every blocker code with the reason the shell shows", () => {
    const reasons: Record<CompetitionPublishBlockerCode, string> = {
      forbidden: "Hanya pemilik dan staf institusi yang dapat menerbitkan lomba.",
      competition_invalid_transition: "Hanya lomba berstatus draf yang dapat diterbitkan.",
      institution_suspended:
        "Institusi ini sedang ditangguhkan oleh tim Lombakita. Lomba tidak dapat diterbitkan.",
      competition_publish_validation_failed: "Data lomba belum lengkap atau belum valid.",
      competition_organizer_contact_missing:
        "Tambahkan minimal satu kontak panitia sebelum menerbitkan.",
      competition_audience_missing:
        "Untuk siapa lomba ini belum diisi. Pilih minimal satu pilihan Untuk di bagian Kelayakan.",
      competition_institution_not_verified:
        "Lomba berbayar hanya dapat diterbitkan oleh institusi yang sudah terverifikasi.",
      competition_institution_name_check_pending:
        "Nama institusi sedang diperiksa staf sebelum lomba berbayar pertama tayang. Perkiraan 1x24 jam pada hari kerja.",
      fee_rule_not_in_force:
        "Tarif layanan Lombakita belum dikonfigurasi, sehingga pendaftaran berbayar belum dapat diaktifkan. Hubungi tim Lombakita.",
    };

    for (const code of BLOCKER_CODES) {
      expect(getPublishBlockerReason(code, "id").text, code).toBe(reasons[code]);
      expect(getPublishBlockerReason(code, "id").code, code).toBe(code);
    }
  });

  it("links only the reasons that name a next step, and labels each one", () => {
    const links: Record<CompetitionPublishBlockerCode, string | null> = {
      forbidden: null,
      competition_invalid_transition: null,
      institution_suspended: null,
      competition_publish_validation_failed: null,
      competition_organizer_contact_missing: "Isi kontak panitia",
      competition_audience_missing: "Isi Untuk",
      competition_institution_not_verified: "Ajukan verifikasi",
      competition_institution_name_check_pending: null,
      fee_rule_not_in_force: null,
    };

    for (const code of BLOCKER_CODES) {
      const { link } = getPublishBlockerReason(code, "id");
      expect(link?.label ?? null, code).toBe(links[code]);
    }
  });

  it("points the missing-contact reason at the editor", () => {
    expect(getPublishBlockerReason("competition_organizer_contact_missing", "id").link).toEqual({
      kind: "edit",
      label: "Isi kontak panitia",
    });
  });

  it("resolves each link kind to a path, encoding the slugs it carries", () => {
    const context = { institutionSlug: "pt contoh", competitionSlug: "lomba/a" };
    expect(resolvePublishReasonHref("verification", context)).toBe(
      "/institution/pt%20contoh/verification",
    );
    expect(resolvePublishReasonHref("edit", context)).toBe(
      "/institution/pt%20contoh/competitions/lomba%2Fa/edit",
    );
  });
});

describe("publish refusal toasts", () => {
  it("uses the reason's own sentence for every readiness code", () => {
    // The two codes whose TOAST differs from their REASON: `competition_publish_validation_failed`
    // names the fields the server rejected, and `competition_invalid_transition` reports that the
    // status moved underneath the caller. Both are asserted on their own below.
    const TOAST_DIFFERS_FROM_REASON = [
      "competition_publish_validation_failed",
      "competition_invalid_transition",
    ];
    for (const code of BLOCKER_CODES.filter((c) => !TOAST_DIFFERS_FROM_REASON.includes(c))) {
      expect(
        resolvePublishRefusalToastText(code, undefined, undefined, undefined, "id"),
        code,
      ).toBe(getPublishBlockerReason(code, "id").text);
    }
  });

  it("names the failing fields for a validation refusal, de-duplicated and comma-joined", () => {
    const text = resolvePublishRefusalToastText(
      "competition_publish_validation_failed",
      [{ field: "description" }, { field: "eventStartAt" }, { field: "description" }],
      undefined,
      undefined,
      "id",
    );

    expect(text).toBe(
      `Data lomba belum lengkap: ${getCompetitionFieldLabel("description")}, ${getCompetitionFieldLabel("eventStartAt")}.`,
    );
    // De-duplicated: the repeated field contributes one label, not two.
    expect(text.match(new RegExp(getCompetitionFieldLabel("description"), "g"))).toHaveLength(1);
  });

  it("names a missing city under the label Kota", () => {
    expect(
      resolvePublishRefusalToastText(
        "competition_publish_validation_failed",
        [{ field: "locationCity" }],
        undefined,
        undefined,
        "id",
      ),
    ).toBe("Data lomba belum lengkap: Kota.");
  });

  it("names a cabang field by its cabang and label", () => {
    expect(
      resolvePublishRefusalToastText(
        "competition_publish_validation_failed",
        [{ field: "categories.1.registrationEnd" }, { field: "categories.0.resultAnnouncement" }],
        undefined,
        undefined,
        "id",
      ),
    ).toBe(
      "Data lomba belum lengkap: Cabang 2: Pendaftaran ditutup, Cabang 1: Tanggal pengumuman hasil.",
    );
  });

  it("drops the Cabang 1 prefix for one cabang and keeps it for two", () => {
    const failures = [{ field: "categories.0.registrationEnd" }];

    const ofOne = resolvePublishRefusalToastText(
      "competition_publish_validation_failed",
      failures,
      undefined,
      1,
      "id",
    );
    const ofTwo = resolvePublishRefusalToastText(
      "competition_publish_validation_failed",
      failures,
      undefined,
      2,
      "id",
    );

    expect({ ofOne, ofTwo }).toEqual({
      ofOne: "Data lomba belum lengkap: Pendaftaran ditutup.",
      ofTwo: "Data lomba belum lengkap: Cabang 1: Pendaftaran ditutup.",
    });
    expect(ofOne).not.toContain("Cabang 1: ");
  });

  it("drops the clause when the envelope carried no field list", () => {
    expect(
      resolvePublishRefusalToastText(
        "competition_publish_validation_failed",
        [],
        undefined,
        undefined,
        "id",
      ),
    ).toBe("Data lomba belum lengkap.");
    expect(
      resolvePublishRefusalToastText(
        "competition_publish_validation_failed",
        undefined,
        undefined,
        undefined,
        "id",
      ),
    ).toBe("Data lomba belum lengkap.");
  });

  it("names the two non-readiness codes the endpoint can return", () => {
    expect(
      resolvePublishRefusalToastText(
        "competition_not_found",
        undefined,
        undefined,
        undefined,
        "id",
      ),
    ).toBe("Lomba tidak ditemukan.");
    expect(
      resolvePublishRefusalToastText(
        "competition_invalid_transition",
        undefined,
        undefined,
        undefined,
        "id",
      ),
    ).toBe("Status lomba sudah berubah. Muat ulang halaman lalu coba lagi.");
  });

  it("says the status moved underneath the caller, not the reason a disabled control carries", () => {
    // The CONTROL is disabled because the row is not a draft — a state. The TOAST fires because the
    // status changed between the readiness read and the click — an event. One sentence cannot carry
    // both, and the toast is the one the user sees after acting.
    expect(
      resolvePublishRefusalToastText(
        "competition_invalid_transition",
        undefined,
        undefined,
        undefined,
        "id",
      ),
    ).not.toBe(getPublishBlockerReason("competition_invalid_transition", "id").text);
  });

  it("falls back on an unrecognised code and on no code at all", () => {
    expect(
      resolvePublishRefusalToastText("some_future_code", undefined, undefined, undefined, "id"),
    ).toBe(PUBLISH_REFUSAL_FALLBACK_TEXT);
    expect(resolvePublishRefusalToastText(null, undefined, undefined, undefined, "id")).toBe(
      PUBLISH_REFUSAL_FALLBACK_TEXT,
    );
    expect(resolvePublishRefusalToastText(undefined, undefined, undefined, undefined, "id")).toBe(
      PUBLISH_REFUSAL_FALLBACK_TEXT,
    );
    expect(PUBLISH_REFUSAL_FALLBACK_TEXT).toBe(
      "Lomba gagal diterbitkan. Coba lagi atau hubungi dukungan Lombakita.",
    );
  });

  it("never produces a sentence the server itself would have sent", () => {
    const reachableTexts = [
      ...BLOCKER_CODES.map((code) =>
        resolvePublishRefusalToastText(code, undefined, undefined, undefined, "id"),
      ),
      resolvePublishRefusalToastText(
        "competition_publish_validation_failed",
        [{ field: "description" }],
        undefined,
        undefined,
        "id",
      ),
      resolvePublishRefusalToastText(
        "competition_not_found",
        undefined,
        undefined,
        undefined,
        "id",
      ),
      resolvePublishRefusalToastText(
        "competition_invalid_transition",
        undefined,
        undefined,
        undefined,
        "id",
      ),
      resolvePublishRefusalToastText(
        "host_check_pending_other_draft",
        undefined,
        TITLE_OTHER,
        undefined,
        "id",
      ),
      resolvePublishRefusalToastText(
        "host_check_pending_other_draft",
        undefined,
        undefined,
        undefined,
        "id",
      ),
      resolvePublishRefusalToastText(
        "host_check_contact_missing",
        undefined,
        undefined,
        undefined,
        "id",
      ),
      resolvePublishRefusalToastText("unrecognised", undefined, undefined, undefined, "id"),
      resolvePublishRefusalToastText(null, undefined, undefined, undefined, "id"),
    ];

    for (const text of reachableTexts) {
      expect(
        SERVER_REFUSAL_MESSAGES,
        `a toast relayed the server's own message: ${text}`,
      ).not.toContain(text);
    }
  });
});

describe("the publish control for a host check", () => {
  it("keeps Terbitkan when no host check is needed or the answer is unknown", () => {
    const publishNow = {
      label: "Terbitkan",
      pressable: true,
      note: null,
      tone: "info",
      withdrawable: false,
    };

    expect(describePublishControl(undefined, "id")).toEqual(publishNow);
    expect(describePublishControl({ state: "not_needed" }, "id")).toEqual(publishNow);
  });

  it("asks for the host check with Kirim untuk diperiksa and says the wait", () => {
    expect(describePublishControl({ state: "needed" }, "id")).toEqual({
      label: "Kirim untuk diperiksa",
      pressable: true,
      note: `Lomba pertama Anda diperiksa staf sebelum tayang. ${WAIT_SENTENCE}`,
      tone: "info",
      withdrawable: false,
    });
  });

  it("drops pertama from the needed sentence for an account whose trust staff removed", () => {
    expect(describePublishControl({ state: "needed", trustRemoved: true }, "id")).toEqual({
      label: "Kirim untuk diperiksa",
      pressable: true,
      note: "Lomba Anda diperiksa staf dulu sebelum tayang. Perkiraan 1x24 jam pada hari kerja.",
      tone: "info",
      withdrawable: false,
    });
  });

  it("shuts the control while this draft waits, and offers the withdraw", () => {
    expect(describePublishControl({ state: "pending" }, "id")).toEqual({
      label: "Sedang diperiksa",
      pressable: false,
      note: `Staf Lombakita sedang memeriksa lomba ini. ${WAIT_SENTENCE}`,
      tone: "info",
      withdrawable: true,
    });
  });

  it("shuts the control while another draft waits, naming it only when the server named it", () => {
    expect(
      describePublishControl({ state: "pending_other_draft", competitionTitle: TITLE_OTHER }, "id"),
    ).toEqual({
      label: "Kirim untuk diperiksa",
      pressable: false,
      note: TITLED_OTHER_DRAFT_SENTENCE,
      tone: "info",
      withdrawable: false,
    });
    expect(describePublishControl({ state: "pending_other_draft" }, "id")).toEqual({
      label: "Kirim untuk diperiksa",
      pressable: false,
      note: UNTITLED_OTHER_DRAFT_SENTENCE,
      tone: "info",
      withdrawable: false,
    });
  });

  it("gives the guideline text and the staff note of a turn-down, with one full stop after each", () => {
    const turnedDown = {
      label: "Kirim untuk diperiksa",
      pressable: true,
      note: `Belum dapat tayang. Pedoman: ${KONTAK_TEXT} Catatan staf: Nomor kontak tidak aktif. Perbaiki draf, lalu kirim lagi di langkah Tinjau dan terbitkan.`,
      tone: "warning",
      withdrawable: false,
    };

    expect(
      describePublishControl(
        {
          state: "turned_down",
          guidelineItem: "kontak-nyata",
          note: "Nomor kontak tidak aktif",
        },
        "id",
      ),
    ).toEqual(turnedDown);
    expect(
      describePublishControl(
        {
          state: "turned_down",
          guidelineItem: "kontak-nyata",
          note: "Nomor kontak tidak aktif.",
        },
        "id",
      ),
    ).toEqual(turnedDown);
  });

  it("names the press refusals of a host check", () => {
    expect(
      resolvePublishRefusalToastText(
        "host_check_pending_other_draft",
        undefined,
        TITLE_OTHER,
        undefined,
        "id",
      ),
    ).toBe(TITLED_OTHER_DRAFT_SENTENCE);
    expect(
      resolvePublishRefusalToastText(
        "host_check_pending_other_draft",
        undefined,
        undefined,
        undefined,
        "id",
      ),
    ).toBe(UNTITLED_OTHER_DRAFT_SENTENCE);
    expect(
      resolvePublishRefusalToastText(
        "host_check_contact_missing",
        undefined,
        undefined,
        undefined,
        "id",
      ),
    ).toBe("Lengkapi nama dan nomor ponsel di profil Anda sebelum mengirim lomba.");
  });

  it("says a press that opened a host check was sent for checking", () => {
    expect(HOST_CHECK_SENT_TOAST_TEXT).toBe(
      "Lomba dikirim untuk diperiksa. Perkiraan 1x24 jam pada hari kerja.",
    );
  });

  it("says a withdrawn host check frees the draft for editing", () => {
    expect(HOST_CHECK_WITHDRAWN_TOAST_TEXT).toBe("Permintaan ditarik. Draf bisa diubah lagi.");
  });
});

describe("a publish refused because content was saved after the page was read", () => {
  const toastFor = (changedParts: CompetitionPart[] | undefined, cabangCount = 2) =>
    resolvePublishRefusalToastText(
      "competition_changed_since_seen",
      undefined,
      undefined,
      cabangCount,
      "id",
      changedParts,
    );
  const sentenceWith = (names: string, nextStep: string) =>
    `${names} berubah setelah Anda membuka halaman ini. Lomba masih berupa draf. ${nextStep}`;
  const sentenceAbout = (names: string) =>
    sentenceWith(names, "Periksa isi terbaru di halaman ini, lalu tekan tombolnya lagi.");
  const linkedPartSentence = (names: string) =>
    sentenceWith(
      names,
      "Buka bagian itu di “Bagian lain yang ikut tayang”, lalu kembali ke halaman ini untuk menerbitkan.",
    );
  const bothPlacesSentence = (names: string) =>
    sentenceWith(
      names,
      "Periksa isi terbaru di halaman ini dan di “Bagian lain yang ikut tayang”, lalu tekan tombolnya lagi.",
    );

  it.each([[[]], [undefined]])("names no part when the server names %j", (changedParts) => {
    expect(toastFor(changedParts)).toBe(sentenceAbout("Isi lomba"));
  });

  it.each<[CompetitionPart[], string]>([
    [["main_fields"], "Data lomba"],
    [["main_fields", "contacts"], "Data lomba dan Kontak panitia"],
  ])("joins the names of the shown parts %j", (changedParts, names) => {
    expect(toastFor(changedParts)).toBe(sentenceAbout(names));
  });

  it("sends the reader to the links for parts that are only linked", () => {
    expect(toastFor(["eligibility", "stages", "payment_window"])).toBe(
      linkedPartSentence("Kelayakan, Linimasa, dan Biaya pendaftaran"),
    );
    expect(toastFor(["prizes"])).toBe(linkedPartSentence("Hadiah"));
  });

  it("names both places for a shown part and a linked part together", () => {
    expect(toastFor(["main_fields", "prizes"])).toBe(bothPlacesSentence("Data lomba dan Hadiah"));
  });

  it("calls the branch part by the name the editor of one cabang or of several gives it", () => {
    expect(toastFor(["cabang"], 1)).toBe(sentenceAbout("Detail lomba"));
    expect(toastFor(["cabang"], 2)).toBe(sentenceAbout("Cabang lomba"));
  });

  it("has a name for every part", () => {
    const names = competitionPartEnum.enumValues.map((part) => toastFor([part]));

    expect(names).toEqual([
      sentenceAbout("Data lomba"),
      linkedPartSentence("Kelayakan"),
      linkedPartSentence("Biaya pendaftaran"),
      sentenceAbout("Cabang lomba"),
      sentenceAbout("Kontak panitia"),
      linkedPartSentence("Hadiah"),
      linkedPartSentence("Linimasa"),
      linkedPartSentence("Dokumen peserta"),
    ]);
  });
});
