import type { connectedAppScopeEnum } from "@/server/db/schema";
import type { WordsByLanguage } from "../words";

type ConnectedAppScope = (typeof connectedAppScopeEnum.enumValues)[number];

type ConnectedAppWords = {
  consent: {
    heading: string;
    accessLine: { beforeEmail: string; afterEmail: string };
    canHeading: string;
    cannotHeading: string;
    cannotDo: readonly string[];
    // Said when the permission to see one's own competitions is shown without the draft one.
    cannotChangeCompetitions: string;
    // Said in its place when the draft permission is shown.
    cannotPublishCompetitions: string;
    // Both said below the checkboxes when the draft permission is shown.
    draftStartsEmpty: string;
    needsView: string;
    // Said below the checkboxes when the permission to save competitions is shown.
    savesNote: string;
    // Said only where the permission to see one's own competitions is shown or held.
    ownersSeeConnection: string;
    // Both said when the candidate view permission is shown.
    cannotActForCandidate: string;
    candidateDataNote: string;
    chooseOne: string;
    processedLine: string;
    privacyLink: string;
    confirmLine: string;
    refusedPress: string;
    allowButton: string;
    declineButton: string;
    // Said in place of the decline button when there is no permission to give.
    backToClaudeButton: string;
    // Said in place of the form when this account can be offered none of the asked permissions.
    noPermissionForAccount: string;
    notYourAccount: string;
    switchAccount: string;
    // The date stands between the two parts.
    endedByReuse: { beforeDate: string; afterDate: string };
  };
  permissions: Record<ConnectedAppScope, string>;
  refusedAddress: { heading: string; text: string };
  staffText: string;
  list: {
    title: string;
    connectedSince: string;
    lastUsed: string;
    notUsedYet: string;
    disconnectButton: string;
    disconnectDialogTitle: string;
    disconnectDialogText: string;
    cancelButton: string;
    disconnectedToast: string;
    notDisconnected: string;
    emptyTitle: string;
    emptyText: string;
    lapseNote: string;
    // The date stands between the two parts.
    endedByReuse: { beforeDate: string; afterDate: string };
  };
};

export const CONNECTED_APP_WORDS: WordsByLanguage<ConnectedAppWords> = {
  id: {
    consent: {
      heading: "Hubungkan Claude ke Lombakita",
      accessLine: {
        beforeEmail: "Claude (claude.ai) meminta akses ke akun ",
        afterEmail: ".",
      },
      canHeading: "Claude dapat:",
      cannotHeading: "Claude tidak dapat:",
      cannotDo: ["melihat password Anda", "mendaftar lomba atau membayar atas nama Anda"],
      cannotChangeCompetitions: "menerbitkan, mengubah, atau membatalkan lomba Anda",
      cannotPublishCompetitions:
        "menerbitkan, membatalkan, atau menghapus lomba Anda, menentukan biaya pendaftaran, atau mengubah lomba yang sudah tayang",
      draftStartsEmpty:
        "Izin membuat dan mengubah draf tidak dicentang dari awal. Centang sendiri jika Anda ingin Claude menulis draf.",
      needsView:
        "Izin membuat dan mengubah draf hanya dapat diberikan bersama izin melihat lomba yang Anda kelola.",
      savesNote:
        "Izin menyimpan lomba tidak dicentang dari awal. Untuk lomba yang disimpan Claude, Anda mendapat pengingat lewat email dan kotak masuk sebelum batas waktu yang belum lewat, sama seperti saat Anda menyimpannya sendiri.",
      ownersSeeConnection:
        "Jika Claude boleh melihat lomba yang Anda kelola, pemilik setiap institusi yang Anda kelola, sekarang atau nanti, melihat bahwa Claude terhubung ke akun Anda, tetapi tidak melihat apa yang dibaca Claude.",
      cannotActForCandidate:
        "menjawab undangan, mengunggah berkas, atau membatalkan pendaftaran Anda",
      candidateDataNote:
        "Jika Anda mengizinkan Claude melihat lomba tersimpan dan pendaftaran Anda, data itu, undangan dan tawaran menjadi kapten yang belum Anda jawab, nama dokumen yang diminta, serta status karya, dokumen, dan pembayaran Anda dikirim ke Anthropic. Ini juga berlaku jika Anda belum berusia 18 tahun.",
      chooseOne: "Pilih paling sedikit satu izin.",
      processedLine:
        "Yang dibaca Claude diproses oleh Anthropic. Anda dapat memutuskan hubungan kapan saja di menu akun, Aplikasi terhubung.",
      privacyLink: "Kebijakan privasi",
      confirmLine: "Lanjutkan hanya jika Anda sendiri yang baru menekan Connect di Claude.",
      refusedPress: "Izin belum diberikan. Buka Claude dan tekan Connect lagi.",
      allowButton: "Izinkan",
      declineButton: "Tolak",
      backToClaudeButton: "Kembali ke Claude",
      noPermissionForAccount:
        "Hanya pemilik atau staf aktif sebuah institusi yang dapat memberi izin ini.",
      notYourAccount: "Bukan akun Anda?",
      switchAccount: "Ganti akun",
      endedByReuse: {
        beforeDate: "Kami memutuskan hubungan Claude pada ",
        afterDate:
          " karena kunci akses yang sama dipakai dua kali, jadi tekan Izinkan jika Anda ingin menghubungkannya lagi.",
      },
    },
    permissions: {
      repost_details:
        "membaca keterangan, cara mendaftar, link pendaftaran, kontak panitia, dan poster info lomba",
      competitions_view:
        "melihat lomba yang Anda kelola, termasuk draf, serta nama peserta dan tim, jumlah anggota tim, waktu dan status pendaftaran, dan status karya dan berkasnya",
      competitions_draft:
        "membuat draf lomba di institusi yang Anda kelola, serta mengisi dan mengubah lomba yang masih berupa draf",
      candidate_view:
        "melihat lomba yang Anda simpan, pendaftaran dan tim Anda, undangan dan tawaran menjadi kapten yang belum Anda jawab, nama dokumen yang diminta, serta status dan batas waktu karya, dokumen, dan pembayaran Anda",
      candidate_saves:
        "menyimpan lomba ke daftar lomba tersimpan Anda dan menghapusnya dari daftar itu",
    },
    refusedAddress: {
      heading: "Aplikasi ini tidak dapat dihubungkan",
      text: "Permintaan ini tidak berasal dari aplikasi yang didukung Lombakita. Tidak ada akses yang diberikan.",
    },
    staffText: "Akun tim Lombakita tidak dapat dihubungkan ke aplikasi luar.",
    list: {
      title: "Aplikasi terhubung",
      connectedSince: "Terhubung sejak",
      lastUsed: "Terakhir dipakai",
      notUsedYet: "Belum dipakai",
      disconnectButton: "Putuskan",
      disconnectDialogTitle: "Putuskan Claude dari akun Anda?",
      disconnectDialogText:
        "Claude langsung kehilangan akses. Anda dapat menghubungkannya lagi dari Claude.",
      cancelButton: "Batal",
      disconnectedToast: "Claude sudah diputuskan.",
      notDisconnected: "Claude belum diputuskan. Coba lagi.",
      emptyTitle: "Belum ada aplikasi yang terhubung",
      emptyText: "Aplikasi yang Anda izinkan memakai akun ini muncul di sini.",
      lapseNote: "Hubungan berakhir sendiri setelah 30 hari tidak dipakai.",
      endedByReuse: {
        beforeDate: "Kami memutuskan hubungan Claude pada ",
        afterDate:
          " karena kunci akses yang sama dipakai dua kali, jadi hubungkan lagi dari Claude jika Anda masih ingin memakainya.",
      },
    },
  },
  en: {
    consent: {
      heading: "Connect Claude to Lombakita",
      accessLine: {
        beforeEmail: "Claude (claude.ai) is asking for access to the account ",
        afterEmail: ".",
      },
      canHeading: "Claude can:",
      cannotHeading: "Claude cannot:",
      cannotDo: ["see your password", "register for a competition or pay for you"],
      cannotChangeCompetitions: "publish, change or cancel your competitions",
      cannotPublishCompetitions:
        "publish, cancel or delete your competitions, set a registration fee, or change a competition that is already published",
      draftStartsEmpty:
        "The permission to create and change drafts starts unticked. Tick it yourself if you want Claude to write drafts.",
      needsView:
        "The permission to create and change drafts can only be given together with the permission to see the competitions you manage.",
      savesNote:
        "The permission to save competitions starts unticked. For a competition Claude saves, you get reminders by email and in your inbox before the deadlines that are still ahead, the same as when you save it yourself.",
      ownersSeeConnection:
        "If Claude may see the competitions you manage, the owners of each institution you manage, now or later, see that Claude is connected to your account, but not what Claude reads.",
      cannotActForCandidate: "answer invitations, upload files or cancel your registration",
      candidateDataNote:
        "If you let Claude see your saved competitions and registrations, that data, the invitations and offers to become captain you have not answered, the names of the documents asked for and the status of your submissions, documents and payments are sent to Anthropic. This also applies if you are under 18.",
      chooseOne: "Choose at least one permission.",
      processedLine:
        "What Claude reads is processed by Anthropic. You can disconnect at any time in the account menu, under Connected apps.",
      privacyLink: "Privacy policy",
      confirmLine: "Continue only if you just pressed Connect in Claude yourself.",
      refusedPress: "Access was not given. Open Claude and press Connect again.",
      allowButton: "Allow",
      declineButton: "Decline",
      backToClaudeButton: "Back to Claude",
      noPermissionForAccount:
        "Only an active owner or staff member of an institution can give this permission.",
      notYourAccount: "Not your account?",
      switchAccount: "Switch account",
      endedByReuse: {
        beforeDate: "We ended Claude's connection on ",
        afterDate:
          " because the same access key was used twice, so press Allow if you want to connect it again.",
      },
    },
    permissions: {
      repost_details:
        "read the description, how to register, the registration link, the organizer's contacts and the posters of reposted competitions",
      competitions_view:
        "see the competitions you manage, drafts included, and the names of participants and teams, team sizes, the time and status of their registration, and the status of their submissions and files",
      competitions_draft:
        "create competition drafts in the institutions you manage, and fill in and change competitions that are still drafts",
      candidate_view:
        "see the competitions you saved, your registrations and teams, the invitations and offers to become captain you have not answered, the names of the documents asked for, and the status and last dates of your submissions, documents and payments",
      candidate_saves:
        "save competitions to your list of saved competitions and remove them from it",
    },
    refusedAddress: {
      heading: "This app cannot be connected",
      text: "This request does not come from an app that Lombakita supports. No access was given.",
    },
    staffText: "Lombakita team accounts cannot be connected to outside apps.",
    list: {
      title: "Connected apps",
      connectedSince: "Connected since",
      lastUsed: "Last used",
      notUsedYet: "Not used yet",
      disconnectButton: "Disconnect",
      disconnectDialogTitle: "Disconnect Claude from your account?",
      disconnectDialogText: "Claude loses access at once. You can connect it again from Claude.",
      cancelButton: "Cancel",
      disconnectedToast: "Claude is disconnected.",
      notDisconnected: "Claude was not disconnected. Try again.",
      emptyTitle: "No connected apps",
      emptyText: "Apps you allow to use this account appear here.",
      lapseNote: "A connection ends by itself after 30 days without use.",
      endedByReuse: {
        beforeDate: "We ended Claude's connection on ",
        afterDate:
          " because the same access key was used twice, so connect it again from Claude if you still want to use it.",
      },
    },
  },
};
