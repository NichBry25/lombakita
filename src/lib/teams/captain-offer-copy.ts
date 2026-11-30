// What a member or a captain reads when a captain offer is refused. Pure strings, shared by the
// server's error response and the inbox and team section copy maps.

export const CAPTAIN_OFFER_REFUSAL_MESSAGES = {
  captain_offer_not_found: "Tawaran tidak ditemukan.",
  captain_offer_not_open: "Tawaran ini sudah tidak berlaku.",
  captain_offer_registration_closed: "Pendaftaran sudah ditutup. Kapten tetap seperti semula.",
  captain_offer_lapsed: "Anda bukan lagi anggota aktif tim ini, jadi tawaran ini tidak berlaku.",
  captain_offer_superseded: "Kapten tim ini sudah berganti, jadi tawaran ini tidak berlaku.",
  captain_offer_target_invalid: "Pilih anggota aktif tim selain Anda.",
  captain_offer_team_closed: "Tim ini tidak dapat berganti kapten.",
  team_captain_offer_payment_open:
    "Peran kapten tidak dapat diserahkan selama pembayaran tim belum selesai.",
  team_captain_offer_open:
    "Tim ini masih punya tawaran kapten yang terbuka. Tarik tawaran itu dulu.",
} as const;

export type CaptainOfferRefusalCode = keyof typeof CAPTAIN_OFFER_REFUSAL_MESSAGES;
