import type { WordsByLanguage } from "../words";
import { HOST_CHECK_QUEUE_WORDS } from "./host-check-queue-words";
import { REPOST_REFUSAL_WORDS } from "./repost-refusal-words";
import { SIGN_IN_WORDS } from "./sign-in-words";
import { STAFF_INSTITUTION_WORDS } from "./staff-institution-words";

// The refusals of the lookups, the notes and the actions. The console lists them because the
// services that throw them load the database client and the console is a client component.
type OperatorRefusalCode =
  | "account_deactivated"
  | "institution_has_no_owner"
  | "user_not_found"
  | "note_required"
  | "note_not_found"
  | "invalid_note_target"
  | "tier_invalid_payload"
  | "tier_invalid_target"
  | "tier_account_not_found"
  | "tier_target_not_recruiter_verified"
  | "tier_target_email_not_verified"
  | "host_trust_reason_required"
  | "host_trust_account_not_found"
  | "host_trust_not_trusted"
  | "email_required"
  | "reason_required"
  | "cannot_suspend_platform_ops"
  | "user_already_suspended"
  | "user_not_suspended"
  | "slug_required"
  | "institution_not_found"
  | "competition_slugs_required"
  | "competition_not_found"
  | "institution_already_suspended"
  | "institution_not_suspended"
  | "operator_actor_not_found"
  | "operator_actor_not_platform_ops"
  | "operator_actor_suspended"
  | "operator_actor_is_target"
  | "operator_actor_conflicted";

// Every refusal of the de-identification action that has one fixed sentence.
type DeidentifyRefusalCode =
  | "deidentify_invalid_payload"
  | "deidentify_reason_required"
  | "deidentify_reason_too_long"
  | "deidentify_account_not_found"
  | "deidentify_commit_failed"
  | "operator_actor_not_found"
  | "operator_actor_not_platform_ops"
  | "operator_actor_suspended"
  | "deidentify_confirmation_mismatch"
  | "deidentify_already_done"
  | "deidentify_target_is_operator"
  | "operator_actor_is_target"
  | "deidentify_storage_unavailable"
  | "deidentify_storage_failed"
  | "deidentify_rehearsal_failed";

// The refusals whose sentence names the institutions standing in the way.
type DeidentifyInstitutionRefusalCode =
  | "deidentify_last_owner"
  | "deidentify_sole_institution_has_open_invitation"
  | "deidentify_sole_institution_has_transfer_awaiting_review"
  | "deidentify_sole_institution_has_open_payment"
  | "deidentify_institution_named_after_username";

type SuspensionActionWords = {
  button: string;
  // The spoken name of the reason field beside the button.
  reasonFieldName: string;
  reasonPlaceholder: string;
  done: string;
  fallback: string;
};

// What a suspension or a restore of an institution does to its competitions, said above the field.
type InstitutionSuspensionActionWords = SuspensionActionWords & { effectLine: string };

type ModerationWords = {
  page: { title: string; description: string };
  stillFrozen: { heading: string; sentence: string };
  refusals: Record<OperatorRefusalCode, string>;
  networkFailed: string;
  search: { tabListName: string; button: string };
  userSearch: {
    tabName: string;
    fieldLabel: string;
    fieldPlaceholder: string;
    suggestionKind: string;
    fallback: string;
    opsAccountNotice: (roleLabel: string) => string;
    noName: string;
    trustedMark: string;
    statusHeading: string;
  };
  institutionSearch: {
    tabName: string;
    fieldLabel: string;
    fieldPlaceholder: string;
    fieldName: string;
    fallback: string;
    ownerLine: (ownerName: string, ownerEmail: string) => string;
    statusHeading: string;
  };
  competitionSearch: {
    tabName: string;
    institutionSlugLabel: string;
    institutionSlugPlaceholder: string;
    institutionSlugName: string;
    competitionSlugLabel: string;
    competitionSlugPlaceholder: string;
    competitionSlugName: string;
    fallback: string;
    removalsHeading: string;
  };
  suspension: {
    suspended: string;
    active: string;
    reasonLine: (reason: string) => string;
    noReason: string;
  };
  userActions: Record<"suspend" | "unsuspend", SuspensionActionWords>;
  institutionActions: Record<"suspend" | "reinstate", InstitutionSuspensionActionWords>;
  notes: {
    heading: string;
    newPlaceholder: string;
    newName: string;
    saveButton: string;
    cancelButton: string;
    editFieldName: string;
    editButtonName: string;
    empty: string;
    loadFailed: string;
    loadNetworkFailed: string;
    addFailed: string;
    addNetworkFailed: string;
    saveFailed: string;
    saveNetworkFailed: string;
  };
  levelRaise: {
    rowTitle: string;
    openButton: string;
    title: string;
    body: string;
    dismissButton: string;
    confirmButton: string;
    alreadyFull: string;
    done: string;
    fallback: string;
  };
  trustRemoval: {
    rowTitle: string;
    rowDescription: string;
    buttonName: string;
    button: string;
    title: (username: string) => string;
    sentence: string;
    reasonLabel: string;
    reasonHelp: string;
    dismissButton: string;
    confirmButton: string;
    done: string;
    fallback: string;
  };
  deidentify: {
    rowTitle: string;
    rowDescription: string;
    buttonName: string;
    button: string;
    title: (accountName: string) => string;
    warning: (username: string) => string;
    confirmUsernameLabel: string;
    reasonLabel: string;
    reasonPlaceholder: string;
    dismissButton: string;
    confirmButton: string;
    done: (deletedFiles: number) => string;
    fallback: string;
    refusals: Record<DeidentifyRefusalCode, string>;
    institutionRefusals: Record<DeidentifyInstitutionRefusalCode, (slugs: string[]) => string>;
    teamCaptainRefusal: (teamCount: number) => string;
    // A refusal whose answer carries no detail. The server writes its sentence in Indonesian only.
    undetailedRefusals: Record<
      DeidentifyInstitutionRefusalCode | "deidentify_team_captain" | "deidentify_retry",
      (serverSentence: string) => string
    >;
  };
};

const ACCOUNT_DATA_DELETE_ID = "Hapus data akun";
const ACCOUNT_DATA_DELETE_EN = "Delete account data";

const REMOVE_TRUST_ID = "Cabut status tepercaya";
const REMOVE_TRUST_EN = "Remove the trusted status";

const REQUEST_REFUSED_ID = "Permintaan tidak dapat diproses. Muat ulang halaman lalu coba lagi.";
const REQUEST_REFUSED_EN = "The request cannot be processed. Reload the page, then try again.";

const ACCOUNT_NOT_FOUND_ID = "Akun tidak ditemukan. Muat ulang halaman lalu coba lagi.";
const ACCOUNT_NOT_FOUND_EN = "The account was not found. Reload the page, then try again.";

const REASON_REQUIRED_ID = "Alasan wajib diisi.";
const REASON_REQUIRED_EN = "A reason is required.";

const actorRefusalsId = REPOST_REFUSAL_WORDS.id.refusals;
const actorRefusalsEn = REPOST_REFUSAL_WORDS.en.refusals;

export const MODERATION_WORDS: WordsByLanguage<ModerationWords> = {
  id: {
    page: {
      title: "Moderasi & dukungan",
      description:
        "Cari pengguna atau institusi untuk menangguhkan, memulihkan, dan menambah catatan internal. Cari lomba untuk membaca log penghapusan pesertanya.",
    },
    stillFrozen: {
      heading: "Lomba yang masih beku",
      sentence:
        "Institusinya sudah dipulihkan, tetapi lomba ini tetap beku sampai staf membukanya satu per satu.",
    },
    refusals: {
      account_deactivated: HOST_CHECK_QUEUE_WORDS.id.refusals.account_deactivated,
      institution_has_no_owner:
        "Institusi ini tidak memiliki pemilik aktif, sehingga tidak dapat dipulihkan.",
      user_not_found: "Tidak ada pengguna dengan email itu.",
      note_required: "Catatan wajib diisi.",
      note_not_found: "Catatan tidak ditemukan. Muat ulang halaman lalu coba lagi.",
      invalid_note_target: REQUEST_REFUSED_ID,
      tier_invalid_payload: REQUEST_REFUSED_ID,
      tier_invalid_target: REQUEST_REFUSED_ID,
      tier_account_not_found: ACCOUNT_NOT_FOUND_ID,
      tier_target_not_recruiter_verified:
        "Akun ini belum terverifikasi sebagai rekruter, jadi tingkatnya tidak dapat dinaikkan.",
      tier_target_email_not_verified:
        "Akun ini belum memverifikasi emailnya, jadi tingkatnya tidak dapat dinaikkan.",
      host_trust_reason_required: "Alasan wajib diisi, maksimal 1000 karakter.",
      host_trust_account_not_found: ACCOUNT_NOT_FOUND_ID,
      host_trust_not_trusted:
        "Akun ini sudah tidak tepercaya. Muat ulang halaman untuk melihat status terbaru.",
      email_required: "Masukkan email pengguna terlebih dahulu.",
      reason_required: REASON_REQUIRED_ID,
      cannot_suspend_platform_ops: "Akun tim internal Lombakita tidak dapat ditangguhkan.",
      user_already_suspended:
        "Pengguna ini sudah ditangguhkan. Muat ulang halaman untuk melihat status terbaru.",
      user_not_suspended:
        "Pengguna ini tidak sedang ditangguhkan. Muat ulang halaman untuk melihat status terbaru.",
      slug_required: "Masukkan nama institusi terlebih dahulu.",
      institution_not_found: "Tidak ada institusi yang cocok dengan pencarian itu.",
      competition_slugs_required: "Masukkan slug institusi dan slug lomba.",
      competition_not_found: "Tidak ada lomba dengan slug itu.",
      institution_already_suspended:
        "Institusi ini sudah ditangguhkan. Muat ulang halaman untuk melihat status terbaru.",
      institution_not_suspended:
        "Institusi ini tidak sedang ditangguhkan. Muat ulang halaman untuk melihat status terbaru.",
      operator_actor_not_found: actorRefusalsId.operator_actor_not_found,
      operator_actor_not_platform_ops: actorRefusalsId.operator_actor_not_platform_ops,
      operator_actor_suspended: actorRefusalsId.operator_actor_suspended,
      operator_actor_is_target: "Anda tidak dapat melakukan tindakan ini pada akun Anda sendiri.",
      operator_actor_conflicted:
        STAFF_INSTITUTION_WORDS.id.list.rename.refusals.operator_actor_conflicted,
    },
    networkFailed: "Kesalahan jaringan.",
    search: { tabListName: "Cari", button: "Cari" },
    userSearch: {
      tabName: "Pengguna",
      fieldLabel: "Email atau username",
      fieldPlaceholder: `${SIGN_IN_WORDS.id.emailPlaceholder} atau username`,
      suggestionKind: "Akun",
      fallback: "Pencarian pengguna gagal. Coba lagi.",
      opsAccountNotice: (roleLabel) => `Akun ops internal (${roleLabel}) tidak dapat ditangguhkan.`,
      noName: "(tanpa nama)",
      trustedMark: "Tepercaya",
      statusHeading: "Status akun",
    },
    institutionSearch: {
      tabName: "Institusi",
      fieldLabel: "Slug / Nama",
      fieldPlaceholder: "nama-institusi atau Nama Institusi",
      fieldName: "Cari institusi berdasarkan slug atau nama",
      fallback: "Pencarian institusi gagal. Coba lagi.",
      ownerLine: (ownerName, ownerEmail) => `Pemilik: ${ownerName} (${ownerEmail})`,
      statusHeading: "Status operasional",
    },
    competitionSearch: {
      tabName: "Lomba",
      institutionSlugLabel: "Slug institusi",
      institutionSlugPlaceholder: "nama-institusi",
      institutionSlugName: "Cari lomba berdasarkan slug institusi",
      competitionSlugLabel: "Slug lomba",
      competitionSlugPlaceholder: "nama-kompetisi",
      competitionSlugName: "Cari lomba berdasarkan slug lomba",
      fallback: "Pencarian lomba gagal. Coba lagi.",
      removalsHeading: STAFF_INSTITUTION_WORDS.id.removalLog.listName,
    },
    suspension: {
      suspended: STAFF_INSTITUTION_WORDS.id.list.badges.suspended,
      active: "Aktif",
      reasonLine: (reason) => `Alasan penangguhan: ${reason}`,
      noReason: "tanpa alasan",
    },
    userActions: {
      suspend: {
        button: "Tangguhkan",
        reasonFieldName: "Alasan Tangguhkan",
        reasonPlaceholder: "Alasan penangguhan…",
        done: "Pengguna ditangguhkan.",
        fallback: "Pengguna gagal ditangguhkan. Coba lagi.",
      },
      unsuspend: {
        button: "Cabut penangguhan",
        reasonFieldName: "Alasan Cabut penangguhan",
        reasonPlaceholder: "Alasan…",
        done: "Penangguhan dicabut.",
        fallback: "Penangguhan gagal dicabut. Coba lagi.",
      },
    },
    institutionActions: {
      suspend: {
        button: "Tangguhkan",
        reasonFieldName: "Alasan Tangguhkan",
        reasonPlaceholder: "Alasan penangguhan…",
        done: "Institusi ditangguhkan.",
        fallback: "Institusi gagal ditangguhkan. Coba lagi.",
        effectLine:
          "Semua lomba institusi ini yang masih berjalan ikut dibekukan. Peserta disarankan untuk tidak transfer terlebih dahulu.",
      },
      reinstate: {
        button: "Pulihkan",
        reasonFieldName: "Alasan Pulihkan",
        reasonPlaceholder: "Alasan…",
        done: "Institusi dipulihkan.",
        fallback: "Institusi gagal dipulihkan. Coba lagi.",
        effectLine: "Lomba yang dibekukan tetap beku sampai staf membukanya satu per satu.",
      },
    },
    notes: {
      heading: "Catatan internal",
      newPlaceholder: "Tambah catatan…",
      newName: "Tambah catatan internal",
      saveButton: "Simpan",
      cancelButton: "Batal",
      editFieldName: "Edit catatan",
      editButtonName: "Edit catatan ini",
      empty: "Belum ada catatan.",
      loadFailed: "Catatan gagal dimuat. Coba lagi.",
      loadNetworkFailed: "Kesalahan jaringan saat memuat catatan.",
      addFailed: "Catatan gagal ditambahkan. Coba lagi.",
      addNetworkFailed: "Kesalahan jaringan saat menambah catatan.",
      saveFailed: "Catatan gagal disimpan. Coba lagi.",
      saveNetworkFailed: "Kesalahan jaringan saat menyimpan.",
    },
    levelRaise: {
      rowTitle: "Tingkat rekruter",
      openButton: "Naikkan ke tingkat penuh",
      title: "Naikkan tingkat rekruter?",
      body: "Akun ini akan dapat membuat institusi dan menerbitkan lomba.",
      dismissButton: "Batal",
      confirmButton: "Naikkan",
      alreadyFull: "Akun ini sudah di tingkat penuh.",
      done: "Tingkat rekruter dinaikkan.",
      fallback: "Tingkat rekruter gagal dinaikkan. Coba lagi.",
    },
    trustRemoval: {
      rowTitle: "Status tepercaya",
      rowDescription: "Akun ini penyelenggara tepercaya.",
      buttonName: REMOVE_TRUST_ID,
      button: "Cabut",
      title: (username) => `${REMOVE_TRUST_ID} @${username}?`,
      sentence:
        "Lomba yang sudah tayang tetap tayang. Lomba berikutnya dari akun ini diperiksa staf sebelum tayang.",
      reasonLabel: "Alasan",
      reasonHelp: "Penyelenggara membaca alasan ini di kotak masuk dan email mereka.",
      dismissButton: "Batal",
      confirmButton: "Cabut",
      done: "Status tepercaya dicabut.",
      fallback: "Status tepercaya gagal dicabut. Coba lagi.",
    },
    deidentify: {
      rowTitle: ACCOUNT_DATA_DELETE_ID,
      rowDescription: "Perlu konfirmasi nama pengguna dan alasan permintaan.",
      buttonName: ACCOUNT_DATA_DELETE_ID,
      button: "Hapus",
      title: (accountName) => `${ACCOUNT_DATA_DELETE_ID} ${accountName}?`,
      warning: (username) =>
        `Akun @${username} akan dihapus. Nama, email, profil, dan berkas pribadi akun ini dihapus permanen, dan akun tidak dapat masuk lagi. Catatan pendaftaran, hasil lomba, keuangan, dan audit tetap disimpan. Bukti transfer dan rekening tujuan pada catatan pembayaran tetap disimpan apa adanya dan dapat memuat data pribadi. Institusi yang hanya dikelola akun ini dianonimkan dan ditangguhkan. Gambar QRIS institusi itu dihapus, kecuali jika ada catatan pembayaran yang memakainya tanpa rekening bank lengkap. Jika status tepercaya akun ini dicabut staf dan belum dipulihkan, catatan berkode dari email dan nomor ponselnya serta domain organisasinya disimpan selama 2 tahun sejak pencabutan. Tindakan ini tidak dapat dibatalkan.`,
      confirmUsernameLabel: "Ketik nama pengguna akun untuk konfirmasi:",
      reasonLabel: "Alasan",
      reasonPlaceholder: "contoh: permintaan melalui email tanggal 28 September 2026",
      dismissButton: "Batal",
      confirmButton: ACCOUNT_DATA_DELETE_ID,
      done: (deletedFiles) => `Data akun dihapus. ${deletedFiles} berkas dihapus.`,
      fallback: "Data akun gagal dihapus. Muat ulang halaman lalu periksa statusnya.",
      refusals: {
        deidentify_invalid_payload: REQUEST_REFUSED_ID,
        deidentify_reason_required: REASON_REQUIRED_ID,
        deidentify_reason_too_long: "Alasan terlalu panjang (maksimal 500 karakter).",
        deidentify_account_not_found: ACCOUNT_NOT_FOUND_ID,
        deidentify_commit_failed:
          "Berkas sudah dihapus tetapi data akun belum diubah. Jalankan lagi untuk menyelesaikan.",
        operator_actor_not_found: actorRefusalsId.operator_actor_not_found,
        operator_actor_not_platform_ops: actorRefusalsId.operator_actor_not_platform_ops,
        operator_actor_suspended: actorRefusalsId.operator_actor_suspended,
        deidentify_confirmation_mismatch: "Nama pengguna konfirmasi tidak cocok.",
        deidentify_already_done: "Data akun ini sudah dihapus sebelumnya.",
        deidentify_target_is_operator: "Akun operator tidak dapat dihapus lewat tindakan ini.",
        operator_actor_is_target: "Anda tidak dapat menghapus akun Anda sendiri.",
        deidentify_storage_unavailable: "Penyimpanan berkas tidak tersedia. Coba lagi nanti.",
        deidentify_storage_failed:
          "Sebagian berkas gagal dihapus. Jalankan lagi untuk menyelesaikan.",
        deidentify_rehearsal_failed:
          "Penghapusan tidak dapat diproses. Tidak ada data yang diubah. Laporkan ke tim teknis.",
      },
      institutionRefusals: {
        deidentify_last_owner: (slugs) =>
          `Akun ini pemilik terakhir institusi: ${slugs.join(", ")}. Pindahkan kepemilikan terlebih dahulu.`,
        deidentify_sole_institution_has_open_invitation: (slugs) =>
          `Institusi yang hanya dikelola akun ini masih punya undangan terbuka: ${slugs.join(", ")}. Batalkan undangannya dulu.`,
        deidentify_sole_institution_has_transfer_awaiting_review: (slugs) =>
          `Institusi yang hanya dikelola akun ini masih punya bukti transfer yang menunggu pemeriksaan: ${slugs.join(", ")}. Periksa buktinya dulu.`,
        deidentify_sole_institution_has_open_payment: (slugs) =>
          `Institusi yang hanya dikelola akun ini masih punya pembayaran peserta yang belum selesai: ${slugs.join(", ")}. Tunggu sampai batas waktunya lewat atau pembayarannya selesai.`,
        deidentify_institution_named_after_username: (slugs) =>
          `Ganti nama dan alamat institusi ${slugs.join(", ")} dulu.`,
      },
      teamCaptainRefusal: (teamCount) =>
        `Akun ini kapten dari ${teamCount} tim yang masih dibentuk. Tim itu harus didaftarkan atau dibubarkan dulu.`,
      undetailedRefusals: {
        deidentify_last_owner: (serverSentence) => serverSentence,
        deidentify_sole_institution_has_open_invitation: (serverSentence) => serverSentence,
        deidentify_sole_institution_has_transfer_awaiting_review: (serverSentence) =>
          serverSentence,
        deidentify_sole_institution_has_open_payment: (serverSentence) => serverSentence,
        deidentify_institution_named_after_username: (serverSentence) => serverSentence,
        deidentify_team_captain: (serverSentence) => serverSentence,
        deidentify_retry: (serverSentence) => serverSentence,
      },
    },
  },
  en: {
    page: {
      title: "Moderation & support",
      description:
        "Search for a user or an institution to suspend, restore and add internal notes. Search for a competition to read its participant removal log.",
    },
    stillFrozen: {
      heading: "Competitions still frozen",
      sentence:
        "Their institution is restored, but these competitions stay frozen until staff lift each one.",
    },
    refusals: {
      account_deactivated: HOST_CHECK_QUEUE_WORDS.en.refusals.account_deactivated,
      institution_has_no_owner: "This institution has no active owner, so it cannot be restored.",
      user_not_found: "There is no user with that email.",
      note_required: "A note is required.",
      note_not_found: "The note was not found. Reload the page, then try again.",
      invalid_note_target: REQUEST_REFUSED_EN,
      tier_invalid_payload: REQUEST_REFUSED_EN,
      tier_invalid_target: REQUEST_REFUSED_EN,
      tier_account_not_found: ACCOUNT_NOT_FOUND_EN,
      tier_target_not_recruiter_verified:
        "This account is not verified as a recruiter yet, so its level cannot be raised.",
      tier_target_email_not_verified:
        "This account has not verified its email yet, so its level cannot be raised.",
      host_trust_reason_required: "A reason is required, up to 1,000 characters.",
      host_trust_account_not_found: ACCOUNT_NOT_FOUND_EN,
      host_trust_not_trusted:
        "This account is no longer trusted. Reload the page to see the latest status.",
      email_required: "Enter the email of the user first.",
      reason_required: REASON_REQUIRED_EN,
      cannot_suspend_platform_ops: "Accounts of Lombakita staff cannot be suspended.",
      user_already_suspended:
        "This user is already suspended. Reload the page to see the latest status.",
      user_not_suspended: "This user is not suspended. Reload the page to see the latest status.",
      slug_required: "Enter the name of the institution first.",
      institution_not_found: "No institution matches that search.",
      competition_slugs_required: "Enter the institution slug and the competition slug.",
      competition_not_found: "There is no competition with that slug.",
      institution_already_suspended:
        "This institution is already suspended. Reload the page to see the latest status.",
      institution_not_suspended:
        "This institution is not suspended. Reload the page to see the latest status.",
      operator_actor_not_found: actorRefusalsEn.operator_actor_not_found,
      operator_actor_not_platform_ops: actorRefusalsEn.operator_actor_not_platform_ops,
      operator_actor_suspended: actorRefusalsEn.operator_actor_suspended,
      operator_actor_is_target: "You cannot take this action on your own account.",
      operator_actor_conflicted:
        STAFF_INSTITUTION_WORDS.en.list.rename.refusals.operator_actor_conflicted,
    },
    networkFailed: "Something went wrong with the network.",
    search: { tabListName: "Search", button: "Search" },
    userSearch: {
      tabName: "Users",
      fieldLabel: "Email or username",
      fieldPlaceholder: `${SIGN_IN_WORDS.en.emailPlaceholder} or username`,
      suggestionKind: "Account",
      fallback: "Could not search for the user. Try again.",
      opsAccountNotice: (roleLabel) =>
        `An account of Lombakita staff (${roleLabel}) cannot be suspended.`,
      noName: "(no name)",
      trustedMark: "Trusted",
      statusHeading: "Account status",
    },
    institutionSearch: {
      tabName: "Institutions",
      fieldLabel: "Slug / Name",
      fieldPlaceholder: "institution-name or Institution Name",
      fieldName: "Search institutions by slug or name",
      fallback: "Could not search for the institution. Try again.",
      ownerLine: (ownerName, ownerEmail) => `Owner: ${ownerName} (${ownerEmail})`,
      statusHeading: "Operating status",
    },
    competitionSearch: {
      tabName: "Competitions",
      institutionSlugLabel: "Institution slug",
      institutionSlugPlaceholder: "institution-name",
      institutionSlugName: "Search competitions by institution slug",
      competitionSlugLabel: "Competition slug",
      competitionSlugPlaceholder: "competition-name",
      competitionSlugName: "Search competitions by competition slug",
      fallback: "Could not search for the competition. Try again.",
      removalsHeading: STAFF_INSTITUTION_WORDS.en.removalLog.listName,
    },
    suspension: {
      suspended: STAFF_INSTITUTION_WORDS.en.list.badges.suspended,
      active: "Active",
      reasonLine: (reason) => `Reason for the suspension: ${reason}`,
      noReason: "no reason",
    },
    userActions: {
      suspend: {
        button: "Suspend",
        reasonFieldName: "Reason for suspending",
        reasonPlaceholder: "Reason for the suspension…",
        done: "User suspended.",
        fallback: "Could not suspend the user. Try again.",
      },
      unsuspend: {
        button: "Lift the suspension",
        reasonFieldName: "Reason for lifting the suspension",
        reasonPlaceholder: "Reason…",
        done: "Suspension lifted.",
        fallback: "Could not lift the suspension. Try again.",
      },
    },
    institutionActions: {
      suspend: {
        button: "Suspend",
        reasonFieldName: "Reason for suspending",
        reasonPlaceholder: "Reason for the suspension…",
        done: "Institution suspended.",
        fallback: "Could not suspend the institution. Try again.",
        effectLine:
          "All running competitions of this institution are frozen too. Participants are advised not to transfer yet.",
      },
      reinstate: {
        button: "Restore",
        reasonFieldName: "Reason for restoring",
        reasonPlaceholder: "Reason…",
        done: "Institution restored.",
        fallback: "Could not restore the institution. Try again.",
        effectLine: "Frozen competitions stay frozen until staff lift each one.",
      },
    },
    notes: {
      heading: "Internal notes",
      newPlaceholder: "Add a note…",
      newName: "Add an internal note",
      saveButton: "Save",
      cancelButton: "Cancel",
      editFieldName: "Edit note",
      editButtonName: "Edit this note",
      empty: "No notes yet.",
      loadFailed: "Could not load the notes. Try again.",
      loadNetworkFailed: "Something went wrong with the network while loading the notes.",
      addFailed: "Could not add the note. Try again.",
      addNetworkFailed: "Something went wrong with the network while adding the note.",
      saveFailed: "Could not save the note. Try again.",
      saveNetworkFailed: "Something went wrong with the network while saving.",
    },
    levelRaise: {
      rowTitle: "Recruiter level",
      openButton: "Raise to the full level",
      title: "Raise the recruiter level?",
      body: "This account becomes trusted and can publish competitions without a staff check.",
      dismissButton: "Go back",
      confirmButton: "Raise",
      alreadyFull: "This account is already at the full level.",
      done: "Recruiter level raised.",
      fallback: "Could not raise the recruiter level. Try again.",
    },
    trustRemoval: {
      rowTitle: "Trusted status",
      rowDescription: "This account is a trusted organizer.",
      buttonName: REMOVE_TRUST_EN,
      button: "Remove",
      title: (username) => `Remove the trusted status of @${username}?`,
      sentence:
        "Competitions that are live stay live. The next competition of this account is checked by staff before it goes live, and an approval makes the account trusted again.",
      reasonLabel: "Reason",
      reasonHelp: "The organizer reads this reason in their inbox and email.",
      dismissButton: "Go back",
      confirmButton: "Remove",
      done: "Trusted status removed.",
      fallback: "Could not remove the trusted status. Try again.",
    },
    deidentify: {
      rowTitle: ACCOUNT_DATA_DELETE_EN,
      rowDescription: "Confirm the username and give the reason for the request.",
      buttonName: ACCOUNT_DATA_DELETE_EN,
      button: "Delete",
      title: (accountName) => `Delete the account data of ${accountName}?`,
      warning: (username) =>
        `The account @${username} will be deleted. Its name, email, profile and personal files are deleted permanently, and the account can no longer sign in. Records of registrations, competition results, finance and audit are kept. Proofs of transfer and the receiving bank account in payment records are kept unchanged and can contain personal data. An institution that only this account manages is anonymized and suspended. The QRIS image of that institution is deleted, unless a payment record uses it without complete bank account details. If staff removed the trusted status of this account and it has not been restored, a coded record of its email and mobile number and the domain of its organization are kept for 2 years from that removal. This cannot be undone.`,
      confirmUsernameLabel: "Type the username of the account to confirm:",
      reasonLabel: "Reason",
      reasonPlaceholder: "for example: request by email on 28 September 2026",
      dismissButton: "Go back",
      confirmButton: ACCOUNT_DATA_DELETE_EN,
      done: (deletedFiles) =>
        `Account data deleted. ${deletedFiles} ${deletedFiles === 1 ? "file" : "files"} deleted.`,
      fallback: "Could not delete the account data. Reload the page, then check its status.",
      refusals: {
        deidentify_invalid_payload: REQUEST_REFUSED_EN,
        deidentify_reason_required: REASON_REQUIRED_EN,
        deidentify_reason_too_long: "The reason is too long (max. 500 characters).",
        deidentify_account_not_found: ACCOUNT_NOT_FOUND_EN,
        deidentify_commit_failed:
          "The files have been deleted, but the account data has not been changed yet. Run this again to finish.",
        operator_actor_not_found: actorRefusalsEn.operator_actor_not_found,
        operator_actor_not_platform_ops: actorRefusalsEn.operator_actor_not_platform_ops,
        operator_actor_suspended: actorRefusalsEn.operator_actor_suspended,
        deidentify_confirmation_mismatch: "The username you typed does not match.",
        deidentify_already_done: "The data of this account has already been deleted.",
        deidentify_target_is_operator:
          "An account of Lombakita staff cannot be deleted with this action.",
        operator_actor_is_target: "You cannot delete your own account.",
        deidentify_storage_unavailable: "File storage is not available. Try again later.",
        deidentify_storage_failed: "Some files could not be deleted. Run this again to finish.",
        deidentify_rehearsal_failed:
          "The deletion could not be processed. No data was changed. Report this to the technical team.",
      },
      institutionRefusals: {
        deidentify_last_owner: (slugs) =>
          `This account is the last owner of ${slugs.length === 1 ? "this institution" : "these institutions"}: ${slugs.join(", ")}. Transfer the ownership first.`,
        deidentify_sole_institution_has_open_invitation: (slugs) =>
          `${slugs.length === 1 ? "An institution that only this account runs still has" : "Institutions that only this account runs still have"} open invitations: ${slugs.join(", ")}. Ask the owner of this account to cancel the invitations first.`,
        deidentify_sole_institution_has_transfer_awaiting_review: (slugs) =>
          `${slugs.length === 1 ? "An institution that only this account runs still has" : "Institutions that only this account runs still have"} proofs of transfer that are waiting for a check: ${slugs.join(", ")}. Ask the owner of this account to check the proofs first.`,
        deidentify_sole_institution_has_open_payment: (slugs) =>
          `${slugs.length === 1 ? "An institution that only this account runs still has" : "Institutions that only this account runs still have"} participant payments that are not finished: ${slugs.join(", ")}. Wait until each payment is finished or its deadline passes.`,
        deidentify_institution_named_after_username: (slugs) =>
          `Change the name and address of ${slugs.length === 1 ? "this institution" : "these institutions"} first: ${slugs.join(", ")}.`,
      },
      teamCaptainRefusal: (teamCount) =>
        teamCount === 1
          ? "This account is the captain of 1 team that is still forming. The team must be registered or disbanded first."
          : `This account is the captain of ${teamCount} teams that are still forming. The teams must be registered or disbanded first.`,
      undetailedRefusals: {
        deidentify_last_owner: () =>
          "This account is the last owner of an institution. Transfer the ownership first.",
        deidentify_sole_institution_has_open_invitation: () =>
          "An institution that only this account runs still has open invitations. Ask the owner of this account to cancel the invitations first.",
        deidentify_sole_institution_has_transfer_awaiting_review: () =>
          "An institution that only this account runs still has proofs of transfer that are waiting for a check. Ask the owner of this account to check the proofs first.",
        deidentify_sole_institution_has_open_payment: () =>
          "An institution that only this account runs still has participant payments that are not finished. Wait until each payment is finished or its deadline passes.",
        deidentify_institution_named_after_username: () =>
          "Change the name and address of the institution that is named after this username first.",
        deidentify_team_captain: () =>
          "This account is the captain of a team that is still forming. The team must be registered or disbanded first.",
        deidentify_retry: () =>
          "Something else is changing this account or institution. Try again.",
      },
    },
  },
};
