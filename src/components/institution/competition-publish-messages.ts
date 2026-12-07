import { getCompetitionFieldLabel } from "@/lib/competitions/fields";
import type { CompetitionPublishBlockerCode } from "@/server/competitions/competition-publish-readiness";
import { competitionGuidelineTextOf } from "@/lib/competitions/competition-guidelines";
import { asSentence } from "@/lib/finance/payment-display";
import { REPOST_CATEGORY_FIELD_LABELS } from "@/lib/reposts/repost-field-labels";
import type { HostCheckReadout } from "@/server/host-trust/host-check-service";

// Every Indonesian word the publish control says, in one place, because two shells say it.
//
// The detail shell and the edit shell are separate components that share one server answer
// (`resolveCompetitionPublishReadiness`) and one endpoint. The refusals arrive as CODES, and the
// server's own messages are English — they are written for a log and for an operator, not for the
// recruiter who pressed the button. So the translation happens here, and the English message never
// reaches a toast on this path. Two copies of this map would be two chances to translate one code
// two ways, which is the shape the shared-module rule exists to prevent.
//
// The code type is imported TYPE-ONLY: `@/server/competitions/competition-publish-readiness` is a
// server module and imports the Drizzle schema at its top, and this file is bundled into the
// browser. `import type` erases, so the union arrives without the module.

/** Where a reason's link goes. Resolved to an href by `resolvePublishReasonHref`. */
export type PublishReasonLinkKind = "verification" | "edit";

export type PublishBlockerReason = {
  code: CompetitionPublishBlockerCode;
  text: string;
  link: { kind: PublishReasonLinkKind; label: string } | null;
};

const REASONS: Record<CompetitionPublishBlockerCode, PublishBlockerReason> = {
  forbidden: {
    code: "forbidden",
    text: "Hanya pemilik dan staf institusi yang dapat menerbitkan kompetisi.",
    link: null,
  },
  paid_publish_owner_only: {
    code: "paid_publish_owner_only",
    text: "Lomba berbayar hanya dapat diterbitkan oleh pemilik institusi, karena pemilik yang menyetujui biaya layanan Lombakita.",
    link: null,
  },
  // No link: no surface this app renders can turn a published competition back into a draft, so the
  // sentence names the state rather than pointing at a next step that does not exist.
  competition_invalid_transition: {
    code: "competition_invalid_transition",
    text: "Hanya kompetisi berstatus draf yang dapat diterbitkan.",
    link: null,
  },
  institution_suspended: {
    code: "institution_suspended",
    text: "Institusi ini sedang ditangguhkan oleh tim Lombakita. Kompetisi tidak dapat diterbitkan.",
    link: null,
  },
  competition_publish_validation_failed: {
    code: "competition_publish_validation_failed",
    text: "Data kompetisi belum lengkap atau belum valid.",
    link: null,
  },
  competition_organizer_contact_missing: {
    code: "competition_organizer_contact_missing",
    text: "Tambahkan minimal satu kontak panitia sebelum menerbitkan.",
    link: { kind: "edit", label: "Isi kontak panitia" },
  },
  competition_audience_missing: {
    code: "competition_audience_missing",
    text: "Untuk siapa kompetisi ini belum diisi. Pilih minimal satu pilihan Untuk di bagian Kelayakan.",
    link: { kind: "edit", label: "Isi Untuk" },
  },
  competition_institution_not_verified: {
    code: "competition_institution_not_verified",
    text: "Kompetisi berbayar hanya dapat diterbitkan oleh institusi yang sudah terverifikasi.",
    link: { kind: "verification", label: "Ajukan verifikasi" },
  },
  competition_institution_name_check_pending: {
    code: "competition_institution_name_check_pending",
    text: "Nama ruang kerja sedang diperiksa staf sebelum kompetisi berbayar pertama tayang. Perkiraan 1x24 jam pada hari kerja.",
    link: null,
  },
  fee_rule_not_in_force: {
    code: "fee_rule_not_in_force",
    text: "Tarif layanan Lombakita belum dikonfigurasi, sehingga pendaftaran berbayar belum dapat diaktifkan. Hubungi tim Lombakita.",
    link: null,
  },
};

export const getPublishBlockerReason = (
  code: CompetitionPublishBlockerCode,
): PublishBlockerReason => REASONS[code];

export const resolvePublishReasonHref = (
  kind: PublishReasonLinkKind,
  context: { institutionSlug: string; competitionSlug: string },
): string => {
  const institution = `/institution/${encodeURIComponent(context.institutionSlug)}`;
  switch (kind) {
    case "verification":
      return `${institution}/verification`;
    case "edit":
      return `${institution}/competitions/${encodeURIComponent(context.competitionSlug)}/edit`;
  }
};

/** Shown when the server refused for a reason this module does not recognise, or named no code. */
export const PUBLISH_REFUSAL_FALLBACK_TEXT =
  "Kompetisi gagal diterbitkan. Coba lagi atau hubungi dukungan Lombakita.";

const HOST_CHECK_WAIT = "Perkiraan 1x24 jam pada hari kerja.";
const SEND_FOR_CHECK_LABEL = "Kirim untuk diperiksa";

/** The toast after a press that opened a host check instead of publishing. */
export const HOST_CHECK_SENT_TOAST_TEXT = `Kompetisi dikirim untuk diperiksa. ${HOST_CHECK_WAIT}`;

/** The toast after a paid draft's press opened a host check that holds no fee consent. */
export const HOST_CHECK_SENT_WITHOUT_CONSENT_TEXT =
  "Persetujuan biaya belum ikut tersimpan karena pemeriksaan sudah dibuka sebelumnya. Setelah pemeriksaan disetujui, terbitkan lomba ini sekali lagi.";

/** Whether the 202 answer of a publish press says the owner's fee consent was stored with the check. */
export const readConsentCarried = async (response: Response): Promise<boolean> => {
  const body: unknown = await response.json().catch(() => null);
  if (typeof body !== "object" || body === null) return false;
  return (body as { consentCarried?: unknown }).consentCarried === true;
};

/** The toast when the fee terms the owner saw no longer match the stored ones. */
export const FEE_TERMS_CHANGED_TEXT =
  "Biaya pendaftaran atau tarif layanan berubah. Muat ulang halaman, periksa rinciannya, lalu setujui lagi.";

/** The toast after the host withdrew a pending host check. */
export const HOST_CHECK_WITHDRAWN_TOAST_TEXT = "Permintaan ditarik. Draf bisa diubah lagi.";

// The title of the other draft comes only from the server, which gives it only while the caller
// still runs that draft's institution.
const pendingOtherDraftSentence = (competitionTitle: string | undefined): string =>
  competitionTitle === undefined
    ? "Kompetisi lain Anda masih diperiksa staf. Tunggu hasilnya sebelum mengirim kompetisi lain."
    : `Kompetisi "${competitionTitle}" masih diperiksa staf. Tunggu hasilnya sebelum mengirim kompetisi lain.`;

// Every guideline text ends with its own full stop, and a staff note may not.
const turnedDownSentence = (guidelineItem: string, note: string): string => {
  const guidelineText = competitionGuidelineTextOf(guidelineItem) ?? guidelineItem;
  return `Belum dapat tayang. Pedoman: ${guidelineText} Catatan staf: ${asSentence(note)} Perbaiki draf lalu tekan Kirim untuk diperiksa lagi.`;
};

export type PublishControl = {
  label: string;
  pressable: boolean;
  note: string | null;
  tone: "info" | "warning";
  // True while the caller's own check on this draft waits for staff, so the request can be withdrawn.
  withdrawable: boolean;
};

const PUBLISH_NOW_CONTROL: PublishControl = {
  label: "Terbitkan",
  pressable: true,
  note: null,
  tone: "info",
  withdrawable: false,
};

/** What the publish button says, whether it can be pressed, and the sentence beside it. */
export const describePublishControl = (hostCheck: HostCheckReadout | undefined): PublishControl => {
  if (hostCheck === undefined) return PUBLISH_NOW_CONTROL;
  switch (hostCheck.state) {
    case "not_needed":
      return PUBLISH_NOW_CONTROL;
    case "needed":
      return {
        label: SEND_FOR_CHECK_LABEL,
        pressable: true,
        // An account whose trust staff removed has published before, so its sentence has no "pertama".
        note: hostCheck.trustRemoved
          ? `Kompetisi Anda diperiksa staf dulu sebelum tayang. ${HOST_CHECK_WAIT}`
          : `Kompetisi pertama Anda diperiksa staf sebelum tayang. ${HOST_CHECK_WAIT}`,
        tone: "info",
        withdrawable: false,
      };
    case "pending":
      return {
        label: "Sedang diperiksa",
        pressable: false,
        note: `Staf Lombakita sedang memeriksa kompetisi ini. ${HOST_CHECK_WAIT}`,
        tone: "info",
        withdrawable: true,
      };
    case "pending_other_draft":
      return {
        label: SEND_FOR_CHECK_LABEL,
        pressable: false,
        note: pendingOtherDraftSentence(hostCheck.competitionTitle),
        tone: "info",
        withdrawable: false,
      };
    case "turned_down":
      return {
        label: SEND_FOR_CHECK_LABEL,
        pressable: true,
        note: turnedDownSentence(hostCheck.guidelineItem ?? "", hostCheck.note ?? ""),
        tone: "warning",
        withdrawable: false,
      };
  }
};

// Two codes have a TOAST that differs from their REASON, because in both the reason describes a
// state and the toast describes what the server just told this particular attempt:
// `competition_publish_validation_failed` names the failing fields, and
// `competition_invalid_transition` says the status changed underneath the caller. Every other code
// refuses for a reason that does not change between the control and the attempt.
const VALIDATION_FAILED_TOAST_PREFIX = "Data kompetisi belum lengkap";

const CABANG_FIELD_PATTERN = /^categories\.(\d+)\.(.+)$/;

const isCabangFieldKey = (key: string): key is keyof typeof REPOST_CATEGORY_FIELD_LABELS =>
  Object.prototype.hasOwnProperty.call(REPOST_CATEGORY_FIELD_LABELS, key);

// A cabang field is named by its cabang and its label, so a refusal on Cabang 2 is not read as one
// on the first. A competition with one cabang has nothing to tell apart, so the label stands alone.
const labelOfFailedField = (field: string, cabangCount: number | undefined): string => {
  const match = CABANG_FIELD_PATTERN.exec(field);
  const key = match?.[2];
  if (match === null || key === undefined || !isCabangFieldKey(key)) {
    return getCompetitionFieldLabel(field);
  }
  if (cabangCount === 1) return REPOST_CATEGORY_FIELD_LABELS[key];
  return `Cabang ${Number(match[1]) + 1}: ${REPOST_CATEGORY_FIELD_LABELS[key]}`;
};

export const resolvePublishRefusalToastText = (
  code: string | null | undefined,
  failures?: ReadonlyArray<{ field: string }>,
  pendingCompetitionTitle?: string,
  cabangCount?: number,
): string => {
  if (code === "competition_publish_validation_failed") {
    const labels = [
      ...new Set((failures ?? []).map((failure) => labelOfFailedField(failure.field, cabangCount))),
    ];
    // No field list to name — the envelope carried no `details.failures`. The sentence drops the
    // clause rather than trailing a colon with nothing after it.
    return labels.length > 0
      ? `${VALIDATION_FAILED_TOAST_PREFIX}: ${labels.join(", ")}.`
      : `${VALIDATION_FAILED_TOAST_PREFIX}.`;
  }

  if (code === "competition_not_found") return "Kompetisi tidak ditemukan.";
  if (code === "competition_invalid_transition") {
    return "Status kompetisi sudah berubah. Muat ulang halaman lalu coba lagi.";
  }
  if (code === "competition_changed_during_edit") return FEE_TERMS_CHANGED_TEXT;
  if (code === "host_check_pending_other_draft") {
    return pendingOtherDraftSentence(pendingCompetitionTitle);
  }
  if (code === "host_check_contact_missing") {
    return "Lengkapi nama dan nomor ponsel di profil Anda sebelum mengirim kompetisi.";
  }

  if (typeof code === "string" && Object.prototype.hasOwnProperty.call(REASONS, code)) {
    return REASONS[code as CompetitionPublishBlockerCode].text;
  }

  return PUBLISH_REFUSAL_FALLBACK_TEXT;
};
