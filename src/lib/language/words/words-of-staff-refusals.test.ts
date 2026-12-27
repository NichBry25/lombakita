// @vitest-environment node

import { describe, expect, it } from "vitest";
import { AUDIT_LOG_WORDS } from "./audit-log-words";
import { CLAIM_QUEUE_WORDS } from "./claim-queue-words";
import { FEE_RULE_WORDS } from "./fee-rule-words";
import { INSTITUTION_VERIFICATION_WORDS } from "./institution-verification-words";
import { MODERATION_WORDS } from "./moderation-words";
import { PAYMENT_HOLD_WORDS } from "./payment-hold-words";
import { REPOST_REFUSAL_WORDS } from "./repost-refusal-words";

const audit = AUDIT_LOG_WORDS.id;
const claim = CLAIM_QUEUE_WORDS.id.refusals;
const feeRule = FEE_RULE_WORDS.id;
const reasons = INSTITUTION_VERIFICATION_WORDS.id.systemReasons;
const moderation = MODERATION_WORDS.id;
const voiding = PAYMENT_HOLD_WORDS.id.voiding.refusals;
const removedLink = REPOST_REFUSAL_WORDS.id.removedLinkReasons;

describe("the Indonesian side", () => {
  it.each([
    [audit.eventNames["repost.claimed"], "Repost diklaim"],
    [audit.eventNames["host_check.withdrawn"], "Permintaan pemeriksaan ditarik"],
    [audit.repostClaimed, "Klaim penyelenggara atas repost ini disetujui."],
    [
      claim.repost_claim_restore_first,
      "Pulihkan repost ini dulu sebelum membatalkan klaim pertama.",
    ],
    [
      claim.repost_claim_takedown_final,
      "Repost ini diturunkan atas permintaan. Klaim pertama hanya bisa dipertahankan atau ditolak.",
    ],
    [
      feeRule.form.startTooEarly("3 Januari 2027 pukul 15.01 WIB"),
      "Aturan biaya baru berlaku paling cepat 14 hari setelah disimpan, agar penyelenggara sempat menyetujui. Paling cepat sekarang 3 Januari 2027 pukul 15.01 WIB.",
    ],
    [
      feeRule.cancel.exposesRule({ scope: "global", terms: "2,5%", start: "besok" }),
      "Membatalkan aturan ini membuat aturan global 2,5% yang mulai besok berlaku untuk institusi ini kurang dari 14 hari setelah pembatalan, sehingga institusi tidak sempat menyetujui.",
    ],
    [reasons.tickRemovedWebsite, "Situs web diubah."],
    [reasons.tickRemovedRenameDuringProof, "Nama ruang kerja diubah selama bukti nama berjalan."],
    [reasons.addressChanged, "Alamat institusi diubah."],
    [reasons.tickEarnedByOrganizationEmail, "Centang didapat lewat email organisasi."],
    [reasons.checkWithdrawnByOrganizer, "Ditarik oleh penyelenggara."],
    [
      moderation.refusals.tier_target_email_not_verified,
      "Akun ini belum memverifikasi emailnya, jadi tingkatnya tidak dapat dinaikkan.",
    ],
    [
      moderation.deidentify.institutionRefusals.deidentify_last_owner(["a", "b"]),
      "Akun ini pemilik terakhir institusi: a, b. Pindahkan kepemilikan terlebih dahulu.",
    ],
    [
      moderation.deidentify.institutionRefusals.deidentify_institution_named_after_username(["a"]),
      "Ganti nama dan alamat institusi a dulu.",
    ],
    [
      moderation.deidentify.teamCaptainRefusal(2),
      "Akun ini kapten dari 2 tim yang masih dibentuk. Tim itu harus didaftarkan atau dibubarkan dulu.",
    ],
    [
      voiding.payment_proof_own_place,
      "Anda tidak dapat membatalkan bukti transfer untuk pendaftaran Anda sendiri. Minta staf Lombakita lain untuk melakukannya.",
    ],
    [removedLink.organizer_request, "Tautan ini pernah diturunkan atas permintaan penyelenggara."],
    [
      removedLink.claimed,
      "Tautan ini sudah dipakai info lomba yang sudah diklaim penyelenggaranya.",
    ],
    [removedLink.staff, "Tautan ini sudah dipakai info lomba yang diturunkan tim Lombakita."],
  ])("keeps %s", (word, present) => {
    expect(word).toBe(present);
  });
});
