import { describe, expect, it } from "vitest";
import { TWO_STEP_WORDS } from "./two-step-words";

const words = TWO_STEP_WORDS.id;

describe("the Indonesian side", () => {
  it.each([
    [
      "the missing authenticator code",
      words.authenticatorCodeRequired,
      "Masukkan kode 6 digit dari aplikasi autentikator Anda.",
    ],
    [
      "the connection problem",
      words.connectionProblem,
      "Gangguan koneksi. Periksa jaringan Anda lalu coba lagi.",
    ],
    ["the finishing message", words.finishingSetup, "Menyelesaikan pengaktifan…"],
    ["the save codes heading", words.saveCodesHeading, "Simpan kode pemulihan Anda"],
    ["the setup heading", words.turnOnHeading, "Aktifkan 2FA"],
    [
      "the image text",
      words.qrImageDescription,
      "Kode QR untuk mendaftarkan akun ini di aplikasi autentikator Anda. Jika tidak bisa memindai, gunakan kunci manual di bawah.",
    ],
    ["the manual way", words.manualKeyWayHeading, "B. Kunci manual"],
    ["the resetting message", words.resettingMessage, "Mengatur ulang verifikasi dua langkah…"],
    ["the code heading", words.codeHeading, "Masukkan kode verifikasi"],
    ["the recovery link", words.noAuthenticatorLink, "Tidak bisa mengakses aplikasi autentikator?"],
    ["the wait in minutes", words.waitInMinutes(15), "sekitar 15 menit"],
    ["the wait in seconds", words.waitInSeconds(1), "1 detik"],
    [
      "the throttle sentence",
      words.throttleNotice("37 detik"),
      "Terlalu banyak permintaan verifikasi. Tunggu 37 detik lalu coba lagi.",
    ],
    [
      "the system problem",
      words.systemProblem,
      "Verifikasi dua langkah sedang tidak tersedia karena gangguan sistem. Ini bukan kesalahan Anda — hubungi tim platform Lombakita jika terus berlanjut.",
    ],
    [
      "the lockout sentence",
      words.lockoutNotice(words.waitOfOneMinute),
      "Terlalu banyak kode salah, jadi akun ini dikunci sementara. Coba lagi dalam sekitar satu menit. Jika Anda kehilangan akses ke aplikasi autentikator dan kode pemulihan, hubungi dukungan Lombakita untuk mengatur ulang verifikasi dua langkah.",
    ],
  ])("keeps %s", (_name, actualText, expectedText) => {
    expect(actualText).toBe(expectedText);
  });
});
