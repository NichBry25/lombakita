import type { WordsByLanguage } from "../words";

type TwoStepWords = {
  authenticatorCodeRequired: string;
  connectionProblem: string;

  keyCopied: string;
  keyCopyFailed: string;
  recoveryCodesCopied: string;
  recoveryCodesCopyFailed: string;
  finishingSetup: string;
  saveCodesStepName: string;
  saveCodesHeading: string;
  saveCodesWarning: string;
  recoveryCodesListName: string;
  copyCodesButton: string;
  codesSavedConfirmation: string;
  continueButton: string;
  connectStepName: string;
  turnOnHeading: string;
  authenticatorAppInstructions: string;
  qrWayHeading: string;
  qrImageDescription: string;
  openInAppLink: string;
  manualKeyWayHeading: string;
  copyKeyButton: string;
  currentCodeHint: string;
  turnOnButton: string;
  unfinishedSetupLanguageTitle: string;
  unfinishedSetupLanguageBody: string;
  unsavedCodesLanguageTitle: string;
  unsavedCodesLanguageBody: (continueButton: string) => string;

  recoveryCodeRequired: string;
  verifyingMessage: string;
  resettingMessage: string;
  codeHeading: string;
  recoveryModeName: string;
  recoveryCodeLabel: string;
  recoveryCodeConsequence: string;
  noAuthenticatorLink: string;

  waitOfOneMinute: string;
  waitInMinutes: (minutes: number) => string;
  waitInSeconds: (seconds: number) => string;
  lockoutNotice: (wait: string) => string;
  throttleNotice: (wait: string) => string;
  wrongCode: string;
  wrongRecoveryCode: string;
  alreadyTurnedOn: string;
  setupSessionNotFound: string;
  notTurnedOn: string;
  lockedOutWithoutWait: string;
  unknownRefusal: string;
  systemProblem: string;
};

export const TWO_STEP_WORDS: WordsByLanguage<TwoStepWords> = {
  id: {
    authenticatorCodeRequired: "Masukkan kode 6 digit dari aplikasi autentikator Anda.",
    connectionProblem: "Gangguan koneksi. Periksa jaringan Anda lalu coba lagi.",

    keyCopied: "Kunci disalin ke clipboard.",
    keyCopyFailed: "Gagal menyalin. Salin kunci secara manual.",
    recoveryCodesCopied: "Kode pemulihan disalin.",
    recoveryCodesCopyFailed: "Gagal menyalin. Salin kode secara manual.",
    finishingSetup: "Menyelesaikan pengaktifan…",
    saveCodesStepName: "Simpan kode pemulihan",
    saveCodesHeading: "Simpan kode pemulihan Anda",
    saveCodesWarning:
      "Setiap kode hanya bisa dipakai satu kali dan tidak akan ditampilkan lagi setelah Anda melanjutkan.",
    recoveryCodesListName: "Kode pemulihan",
    copyCodesButton: "Salin",
    codesSavedConfirmation: "Saya sudah menyimpan kode pemulihan ini di tempat yang aman.",
    continueButton: "Lanjutkan",
    connectStepName: "Hubungkan aplikasi",
    turnOnHeading: "Aktifkan 2FA",
    authenticatorAppInstructions:
      "Buka aplikasi autentikator (Google Authenticator, Authy, 1Password, atau sejenisnya), lalu daftarkan akun ini dengan salah satu cara di bawah.",
    qrWayHeading: "A. Pindai kode QR",
    qrImageDescription:
      "Kode QR untuk mendaftarkan akun ini di aplikasi autentikator Anda. Jika tidak bisa memindai, gunakan kunci manual di bawah.",
    openInAppLink: "Membuka halaman ini di ponsel? Daftarkan langsung di aplikasi autentikator",
    manualKeyWayHeading: "B. Kunci manual",
    copyKeyButton: "Salin kunci",
    currentCodeHint: "Masukkan kode 6 digit yang ditampilkan aplikasi autentikator Anda saat ini.",
    turnOnButton: "Aktifkan",
    unfinishedSetupLanguageTitle: "Bahasa belum dapat diganti",
    unfinishedSetupLanguageBody:
      "Selesaikan verifikasi dua langkah dulu. Jika Anda perlu bahasa lain, buka halaman lain, ganti bahasanya, lalu kembali ke halaman ini.",
    unsavedCodesLanguageTitle: "Simpan kode pemulihan Anda dulu",
    unsavedCodesLanguageBody: (continueButton) =>
      `Kode pemulihan hanya ditampilkan sekali. Simpan kodenya, centang kotak konfirmasi, tekan ${continueButton}, lalu ganti bahasa.`,

    recoveryCodeRequired: "Masukkan salah satu kode pemulihan Anda.",
    verifyingMessage: "Memverifikasi…",
    resettingMessage: "Mengatur ulang verifikasi dua langkah…",
    codeHeading: "Masukkan kode verifikasi",
    recoveryModeName: "Gunakan kode pemulihan",
    recoveryCodeLabel: "Kode pemulihan",
    recoveryCodeConsequence:
      "Menggunakan kode pemulihan akan menghapus verifikasi dua langkah Anda saat ini dan meminta Anda mengaktifkannya kembali.",
    noAuthenticatorLink: "Tidak bisa mengakses aplikasi autentikator?",

    waitOfOneMinute: "sekitar satu menit",
    waitInMinutes: (minutes) => `sekitar ${minutes} menit`,
    waitInSeconds: (seconds) => `${seconds} detik`,
    lockoutNotice: (wait) =>
      `Terlalu banyak kode salah, jadi akun ini dikunci sementara. Coba lagi dalam ${wait}. Jika Anda kehilangan akses ke aplikasi autentikator dan kode pemulihan, hubungi dukungan Lombakita untuk mengatur ulang verifikasi dua langkah.`,
    throttleNotice: (wait) =>
      `Terlalu banyak permintaan verifikasi. Tunggu ${wait} lalu coba lagi.`,
    wrongCode: "Kode tidak valid. Coba lagi.",
    wrongRecoveryCode: "Kode pemulihan tidak valid atau sudah pernah dipakai. Coba kode lain.",
    alreadyTurnedOn: "Akun ini sudah mengaktifkan verifikasi dua langkah.",
    setupSessionNotFound:
      "Sesi pendaftaran tidak ditemukan. Muat ulang halaman ini lalu pindai ulang kode QR.",
    notTurnedOn: "Akun ini belum mengaktifkan verifikasi dua langkah.",
    lockedOutWithoutWait:
      "Terlalu banyak kode salah, jadi akun ini dikunci sementara. Coba lagi nanti.",
    unknownRefusal:
      "Verifikasi dua langkah gagal. Coba lagi, atau hubungi tim platform Lombakita jika terus berlanjut.",
    systemProblem:
      "Verifikasi dua langkah sedang tidak tersedia karena gangguan sistem. Ini bukan kesalahan Anda — hubungi tim platform Lombakita jika terus berlanjut.",
  },
  en: {
    authenticatorCodeRequired: "Enter the 6-digit code from your authenticator app.",
    connectionProblem: "Connection problem. Check your network, then try again.",

    keyCopied: "Key copied to the clipboard.",
    keyCopyFailed: "Copying failed. Copy the key by hand.",
    recoveryCodesCopied: "Recovery codes copied.",
    recoveryCodesCopyFailed: "Copying failed. Copy the codes by hand.",
    finishingSetup: "Finishing setup…",
    saveCodesStepName: "Save recovery codes",
    saveCodesHeading: "Save your recovery codes",
    saveCodesWarning:
      "Each code can be used only once and will not be shown again after you continue.",
    recoveryCodesListName: "Recovery codes",
    copyCodesButton: "Copy",
    codesSavedConfirmation: "I have saved these recovery codes in a safe place.",
    continueButton: "Continue",
    connectStepName: "Connect the app",
    turnOnHeading: "Turn on two-step verification",
    authenticatorAppInstructions:
      "Open an authenticator app (Google Authenticator, Authy, 1Password or similar), then add this account in one of the ways below.",
    qrWayHeading: "A. Scan the QR code",
    qrImageDescription:
      "QR code to add this account to your authenticator app. If you cannot scan it, use the manual key below.",
    openInAppLink:
      "Opening this page on a phone? Add the account directly in the authenticator app",
    manualKeyWayHeading: "B. Manual key",
    copyKeyButton: "Copy key",
    currentCodeHint: "Enter the 6-digit code your authenticator app shows right now.",
    turnOnButton: "Turn on",
    unfinishedSetupLanguageTitle: "You cannot change the language yet",
    unfinishedSetupLanguageBody:
      "Finish setting up two-step verification first. If you need the other language, open another page, change it there, then come back to this page.",
    unsavedCodesLanguageTitle: "Save your recovery codes first",
    unsavedCodesLanguageBody: (continueButton) =>
      `Recovery codes are shown only once. Save them, check the confirmation box, press ${continueButton}, then change the language.`,

    recoveryCodeRequired: "Enter one of your recovery codes.",
    verifyingMessage: "Verifying…",
    resettingMessage: "Resetting two-step verification…",
    codeHeading: "Enter the verification code",
    recoveryModeName: "Use a recovery code",
    recoveryCodeLabel: "Recovery code",
    recoveryCodeConsequence:
      "Using a recovery code removes your current two-step verification and asks you to turn it on again.",
    noAuthenticatorLink: "Can't access your authenticator app?",

    waitOfOneMinute: "about one minute",
    waitInMinutes: (minutes) => `about ${minutes} ${minutes === 1 ? "minute" : "minutes"}`,
    waitInSeconds: (seconds) => `${seconds} ${seconds === 1 ? "second" : "seconds"}`,
    lockoutNotice: (wait) =>
      `Too many wrong codes, so this account is locked for now. Try again in ${wait}. If you have lost access to both your authenticator app and your recovery codes, contact Lombakita support to reset two-step verification.`,
    throttleNotice: (wait) => `Too many verification requests. Wait ${wait}, then try again.`,
    wrongCode: "The code is not valid. Try again.",
    wrongRecoveryCode: "The recovery code is not valid or has already been used. Try another code.",
    alreadyTurnedOn: "Two-step verification is already on for this account.",
    setupSessionNotFound:
      "The setup session was not found. Reload this page, then scan the QR code again.",
    notTurnedOn: "Two-step verification is not on for this account yet.",
    lockedOutWithoutWait:
      "Too many wrong codes, so this account is locked for now. Try again later.",
    unknownRefusal:
      "Two-step verification failed. Try again, or contact the Lombakita platform team if it keeps happening.",
    systemProblem:
      "Two-step verification is unavailable because of a system problem. This is not your fault. Contact the Lombakita platform team if it keeps happening.",
  },
};
