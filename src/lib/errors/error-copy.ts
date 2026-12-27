import type { AppLanguage } from "@/lib/language/app-languages";
import { wordsIn } from "@/lib/language/words";
import { SHARED_REFUSAL_WORDS } from "@/lib/language/words/shared-refusal-words";

export const RATE_LIMITED_MESSAGE = SHARED_REFUSAL_WORDS.id.refusals.rate_limited;

export const NETWORK_ERROR_MESSAGE = SHARED_REFUSAL_WORDS.id.requestNotSent;

export const EMPTY_FILE_MESSAGE = "Berkas kosong. Pilih berkas lain.";

// What a surface says when an upload request is refused for a payload its own page cannot send.
export const RELOAD_THEN_UPLOAD_MESSAGE = "Muat ulang halaman, lalu unggah berkas sekali lagi.";

// Staff can save a price, but only the owner can fill in the payment instructions, so the refusal
// names the owner. The price routes and the fee section say it in the same words.
export const PAYMENT_INSTRUCTIONS_MISSING_TEXT =
  "Informasi pembayaran institusi belum diisi. Pemilik institusi mengisinya di Pengaturan.";

// Both the competition page's note to its institution's owner and staff, and the refusal they get
// when they try to take a place in the competition.
export const COMPETITION_HOST_CANNOT_JOIN_MESSAGE =
  "Anda pemilik atau staf penyelenggara lomba ini, jadi tidak dapat ikut mendaftar.";

// The refusal of a new registration, a new team or a team join on a competition whose institution is
// suspended, by staff or by an account deletion that anonymised it. The server sends it and each
// registration surface maps the code to it.
export const INSTITUTION_SUSPENDED_REGISTRATION_MESSAGE =
  "Penyelenggara lomba ini sedang dinonaktifkan, jadi pendaftaran baru belum dapat diterima.";

// One refusal code, two sentences: the owner promoting someone and the invitee accepting are told
// the same fact from their own side, so each surface maps the code to its own sentence.
export const MEMBER_HOLDS_PLACE_MESSAGE =
  "Anggota ini masih terdaftar di lomba lembaga ini yang belum selesai, jadi belum dapat dijadikan pemilik atau staf.";

export const INVITEE_HOLDS_PLACE_MESSAGE =
  "Anda masih terdaftar di lomba lembaga ini yang belum selesai, jadi belum dapat menerima undangan sebagai pemilik atau staf.";

export const OWN_PROOF_VERDICT_MESSAGE =
  "Anda tidak dapat memeriksa bukti transfer untuk pendaftaran Anda sendiri. Minta pemilik atau staf lain untuk memeriksanya.";

export const OWN_RESULT_MESSAGE =
  "Anda tidak dapat mengubah atau menerbitkan hasil untuk pendaftaran Anda sendiri. Minta pemilik atau staf lain untuk melakukannya.";

export const ENTRANT_RESULT_MESSAGE =
  "Anda terdaftar di lomba ini, jadi tidak dapat mengubah atau menerbitkan hasil peserta lain. Minta pemilik atau staf lain untuk melakukannya.";

export const COMPETITIONS_CHANGING_RETRY_MESSAGE =
  "Sedang ada perubahan lain pada lomba lembaga ini. Coba lagi.";

// The server refuses a registration with this sentence, and both registration sections show it.
export const REGISTRATION_FEE_CHANGED_MESSAGE =
  "Biaya pendaftaran berubah. Muat ulang halaman untuk melihat biaya terbaru.";

export const MEMBER_OWNER_PROTECTED_MESSAGE =
  "Pemilik tidak dapat mengubah peran atau mengeluarkan pemilik lain. Pemilik tersebut dapat mundur sendiri.";

export const MEMBER_LAST_ACTING_OWNER_MESSAGE =
  "Tunjuk pemilik lain terlebih dahulu. Jika tidak bisa, hubungi tim Lombakita.";

// What a surface says when a request was refused. The server's own message is written for a log, so a
// surface shows its own copy for the codes it expects, the shared copy for the codes any route can
// send, and its own fallback sentence for everything else. repost_link_removed has no shared entry
// because its sentence depends on the reason in its details.
export const errorMessageFor = (
  code: string | null | undefined,
  surfaceCopy: Partial<Record<string, string>>,
  fallback: string,
  language: AppLanguage,
): string => {
  if (!code) return fallback;
  const sharedCopy: Partial<Record<string, string>> = wordsIn(
    SHARED_REFUSAL_WORDS,
    language,
  ).refusals;
  return surfaceCopy[code] ?? sharedCopy[code] ?? fallback;
};

// A key "<code>.<field>" holds the sentence for a refusal about one field.
export const refusalCopyKey = (
  code: string | undefined,
  field: string | undefined,
  surfaceCopy: Partial<Record<string, string>>,
): string | undefined => {
  const fieldKey = `${code}.${field}`;
  return field && surfaceCopy[fieldKey] ? fieldKey : code;
};
