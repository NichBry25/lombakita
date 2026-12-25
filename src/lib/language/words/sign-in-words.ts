import type { WordsByLanguage } from "../words";

// The two halves of a sentence that shows the person's email address in its own element.
type SentenceAroundEmail = {
  beforeEmail: string;
  afterEmail: string;
};

type SignInWords = {
  reasonLine: string;
  googleLinkDenied: string;
  googleSessionMismatch: string;
  googleEmailUnverified: string;
  googleSignUpSessionUsed: string;
  emailNotVerifiedRefusal: string;
  credentialsMismatch: string;
  accessDenied: string;
  signInNotConfigured: string;
  signInFailed: string;
  invalidSignUpSessionHeading: string;
  backToSignInButton: string;

  heading: string;
  changeMethodButton: string;
  inAppBrowserNote: string;
  googleButton: string;
  googleButtonHint: string;
  emailMethodButton: string;
  emailMethodHint: string;
  emailPlaceholder: string;
  forgotPasswordLink: string;
  passwordPlaceholder: string;
  passwordRule: string;
  continueButton: string;
  noAccountHint: string;
  backButton: string;
  sendCodeButton: string;
  completeButton: string;
  verificationCodeLabel: string;
  resendCodeButton: string;
  verifyButton: string;
  confirmStepName: string;
  confirmPasswordLabel: string;
  confirmPasswordPlaceholder: string;
  profileStepName: string;
  publicNameHint: string;

  unverifiedSendCode: SentenceAroundEmail;
  unverifiedCompleteDetails: SentenceAroundEmail;
  codeSentNotice: SentenceAroundEmail;
  unverifiedRepeatPassword: SentenceAroundEmail;
  noAccountRepeatPassword: SentenceAroundEmail;

  emailVerified: string;
  passwordChanged: string;
  connectingToGoogle: string;
  redirecting: string;
  tooManyFailedSignIns: string;
  wrongPasswordWithGoogle: (changeMethodButtonName: string, googleButtonName: string) => string;
  wrongPassword: string;
  connectionProblem: string;
  tooManyCodeRequests: string;
  codeNotSent: string;
  codeSent: string;
  codeNotSentOffline: string;
  signUpFailedOffline: string;
  signUpDetailsRefused: string;
  verificationFailedOffline: string;
  signUpUnavailable: string;
  passwordMismatch: string;

  tooManyAttempts: string;
  signUpNameRequired: string;
  invalidEmail: string;
  passwordLength: string;
  candidateDetailsRefused: string;
  accountExists: string;
  verificationEmailFailed: (finishButtonName: string) => string;
  accountNotCreatedYet: string;
  signUpFailed: string;

  wrongCode: string;
  codeDailyLimit: string;
  codeAttemptsExceeded: string;
  tooManyNetworkRequests: string;
  emailAlreadyVerified: string;
  passwordLengthGoBack: string;
  verificationUnavailable: string;
  verificationFailed: string;
};

export const SIGN_IN_WORDS: WordsByLanguage<SignInWords> = {
  id: {
    reasonLine: "Masuk dulu untuk membuka halaman yang Anda tuju.",
    googleLinkDenied:
      "Masuk dengan Google tidak dapat diselesaikan untuk email ini. Jika Anda sudah punya akun, masuk dengan metode yang terdaftar (mis. email & password).",
    googleSessionMismatch:
      "Anda sudah masuk dengan akun lain. Keluar dulu lalu coba lagi masuk dengan Google.",
    googleEmailUnverified:
      "Google belum memverifikasi email ini, sehingga akun tidak dapat dibuat dengan Google. Daftar dengan email dan password, lalu masukkan kode verifikasi yang kami kirim ke email Anda.",
    googleSignUpSessionUsed:
      "Sesi pendaftaran Google ini tidak dapat digunakan lagi. Silakan mulai lagi masuk dengan Google.",
    emailNotVerifiedRefusal:
      "Login ditolak karena email belum diverifikasi. Masuk dengan email dan password Anda, lalu minta kode verifikasi.",
    credentialsMismatch:
      "Login gagal karena email atau password tidak cocok. Periksa kembali data login Anda.",
    accessDenied: "Akses ditolak karena sesi Anda tidak valid. Login ulang dengan akun yang benar.",
    signInNotConfigured:
      "Login gagal karena konfigurasi autentikasi belum lengkap. Hubungi admin sistem.",
    signInFailed: "Login gagal. Coba ulang atau hubungi admin jika masalah berlanjut.",
    invalidSignUpSessionHeading: "Sesi pendaftaran tidak valid",
    backToSignInButton: "Kembali ke halaman masuk",

    heading: "Masuk atau daftar",
    changeMethodButton: "Ganti metode",
    inAppBrowserNote:
      "Masuk dengan Google tidak bisa dipakai di dalam aplikasi ini. Masuk dengan email dan password, atau buka halaman ini di browser lewat menu aplikasi.",
    googleButton: "Lanjut dengan Google",
    googleButtonHint: "Gunakan akun Google yang terhubung dengan email Anda.",
    emailMethodButton: "Lanjut dengan email & password",
    emailMethodHint: "Masuk atau buat akun dengan alamat email Anda.",
    emailPlaceholder: "nama@email.com",
    forgotPasswordLink: "Lupa password?",
    passwordPlaceholder: "Masukkan password",
    passwordRule: "Password minimal 8 karakter.",
    continueButton: "Lanjut",
    noAccountHint:
      "Belum punya akun? Masukkan email & password, lalu lengkapi data Anda di langkah berikutnya.",
    backButton: "Kembali",
    sendCodeButton: "Kirim kode verifikasi",
    completeButton: "Lengkapi",
    verificationCodeLabel: "Kode verifikasi",
    resendCodeButton: "Kirim ulang kode",
    verifyButton: "Verifikasi",
    confirmStepName: "Konfirmasi",
    confirmPasswordLabel: "Konfirmasi password",
    confirmPasswordPlaceholder: "Ulangi password Anda",
    profileStepName: "Profil",
    publicNameHint:
      "Nama ini juga tampil di profil publik Anda dan dapat diubah di halaman profil.",

    unverifiedSendCode: {
      beforeEmail: "Email ",
      afterEmail:
        " belum diverifikasi. Kirim kode verifikasi ke email ini, lalu masukkan kodenya di langkah berikutnya.",
    },
    unverifiedCompleteDetails: {
      beforeEmail: "Email ",
      afterEmail:
        " belum diverifikasi. Lengkapi data pendaftaran Anda, lalu kami kirim kode verifikasi ke email ini.",
    },
    codeSentNotice: {
      beforeEmail: "Kami sudah mengirim kode 6 digit ke ",
      afterEmail: ". Masukkan kode tersebut untuk mengaktifkan akun Anda. Kode berlaku 10 menit.",
    },
    unverifiedRepeatPassword: {
      beforeEmail: "Email ",
      afterEmail:
        " belum diverifikasi. Ulangi password Anda. Setelah data Anda lengkap, kami kirim kode verifikasi ke email ini.",
    },
    noAccountRepeatPassword: {
      beforeEmail: "Belum ada akun untuk ",
      afterEmail: ". Ulangi password Anda untuk mendaftar.",
    },

    emailVerified: "Email berhasil diverifikasi. Silakan masuk dengan password Anda.",
    passwordChanged: "Password berhasil diubah. Silakan masuk dengan password baru.",
    connectingToGoogle: "Menghubungkan ke Google…",
    redirecting: "Mengalihkan…",
    tooManyFailedSignIns:
      "Terlalu banyak percobaan login gagal. Tunggu beberapa menit sebelum mencoba lagi.",
    wrongPasswordWithGoogle: (changeMethodButtonName, googleButtonName) =>
      `Login gagal karena email atau password salah. Apakah Anda pernah masuk dengan Google? Jika ya, klik '${changeMethodButtonName}' lalu pilih '${googleButtonName}'.`,
    wrongPassword: "Login gagal karena email atau password salah. Periksa kembali data Anda.",
    connectionProblem: "Terjadi gangguan koneksi. Coba lagi beberapa saat.",
    tooManyCodeRequests: "Terlalu banyak permintaan kode. Tunggu beberapa menit lalu coba lagi.",
    codeNotSent: "Gagal mengirim kode verifikasi. Coba lagi beberapa saat.",
    codeSent: "Kode verifikasi telah dikirim. Buka inbox/spam Anda.",
    codeNotSentOffline: "Gagal mengirim kode verifikasi karena gangguan koneksi.",
    signUpFailedOffline: "Pendaftaran gagal karena gangguan koneksi. Coba lagi beberapa saat.",
    signUpDetailsRefused:
      "Data pendaftaran belum sesuai. Periksa kembali isian Anda, lalu lanjutkan lagi.",
    verificationFailedOffline: "Verifikasi gagal karena gangguan koneksi. Coba lagi beberapa saat.",
    signUpUnavailable: "Pendaftaran email sedang tidak tersedia. Coba lagi nanti.",
    passwordMismatch: "Password dan konfirmasi password tidak cocok. Coba lagi.",

    tooManyAttempts: "Terlalu banyak percobaan. Tunggu beberapa saat lalu coba lagi.",
    signUpNameRequired: "Isi nama lengkap (minimal 2 karakter) untuk mendaftar.",
    invalidEmail: "Format email tidak valid. Gunakan format seperti nama@email.com.",
    passwordLength: "Password harus 8 sampai 72 karakter.",
    candidateDetailsRefused: "Periksa data kandidat Anda lalu coba lagi.",
    accountExists: "Akun untuk email ini sudah ada. Silakan masuk, bukan mendaftar.",
    verificationEmailFailed: (finishButtonName) =>
      `Akun sudah dibuat, tetapi kode verifikasi belum terkirim. Tekan ${finishButtonName} sekali lagi, lalu kirim kode verifikasi.`,
    accountNotCreatedYet: "Akun belum dapat dibuat saat ini. Coba lagi beberapa saat.",
    signUpFailed: "Pendaftaran gagal. Coba lagi beberapa saat.",

    wrongCode:
      "Kode salah atau sudah tidak berlaku. Periksa kode di email Anda, atau kirim ulang kode.",
    codeDailyLimit:
      "Terlalu banyak percobaan kode yang salah untuk email ini. Coba lagi dalam 24 jam.",
    codeAttemptsExceeded:
      "Terlalu banyak percobaan kode yang salah. Kirim ulang kode, atau coba lagi nanti.",
    tooManyNetworkRequests:
      "Terlalu banyak permintaan dari jaringan ini. Tunggu beberapa menit lalu coba lagi.",
    emailAlreadyVerified: "Email ini sudah terverifikasi. Silakan masuk dengan password Anda.",
    passwordLengthGoBack:
      "Password harus 8 sampai 72 karakter. Kembali, lalu masukkan password yang memenuhi syarat.",
    verificationUnavailable: "Verifikasi sedang tidak tersedia. Coba lagi beberapa saat.",
    verificationFailed: "Verifikasi gagal. Coba lagi beberapa saat.",
  },
  en: {
    reasonLine: "Sign in first to open the page you were heading to.",
    googleLinkDenied:
      "Sign-in with Google could not be completed for this email. If you already have an account, sign in with the method it was registered with (for example email & password).",
    googleSessionMismatch:
      "You are already signed in with another account. Sign out first, then try signing in with Google again.",
    googleEmailUnverified:
      "Google has not verified this email, so an account cannot be created with Google. Sign up with email and password, then enter the verification code we send to your email.",
    googleSignUpSessionUsed:
      "This Google sign-up session can no longer be used. Start signing in with Google again.",
    emailNotVerifiedRefusal:
      "Sign-in was refused because the email is not verified yet. Sign in with your email and password, then request a verification code.",
    credentialsMismatch:
      "Sign-in failed because the email or password does not match. Check your sign-in details again.",
    accessDenied:
      "Access was denied because your session is not valid. Sign in again with the right account.",
    signInNotConfigured:
      "Sign-in failed because the authentication setup is incomplete. Contact the system admin.",
    signInFailed: "Sign-in failed. Try again, or contact the admin if the problem continues.",
    invalidSignUpSessionHeading: "The sign-up session is not valid",
    backToSignInButton: "Back to the sign-in page",

    heading: "Sign in or sign up",
    changeMethodButton: "Change method",
    inAppBrowserNote:
      "Sign-in with Google does not work inside this app. Sign in with email and password, or open this page in a browser from the app's menu.",
    googleButton: "Continue with Google",
    googleButtonHint: "Use the Google account connected to your email.",
    emailMethodButton: "Continue with email & password",
    emailMethodHint: "Sign in or create an account with your email address.",
    emailPlaceholder: "name@email.com",
    forgotPasswordLink: "Forgot password?",
    passwordPlaceholder: "Enter your password",
    passwordRule: "The password must be at least 8 characters.",
    continueButton: "Continue",
    noAccountHint:
      "No account yet? Enter an email & password, then complete your details in the next steps.",
    backButton: "Back",
    sendCodeButton: "Send verification code",
    completeButton: "Complete details",
    verificationCodeLabel: "Verification code",
    resendCodeButton: "Resend code",
    verifyButton: "Verify",
    confirmStepName: "Confirm",
    confirmPasswordLabel: "Confirm password",
    confirmPasswordPlaceholder: "Repeat your password",
    profileStepName: "Profile",
    publicNameHint:
      "This name also appears on your public profile and can be changed on the profile page.",

    unverifiedSendCode: {
      beforeEmail: "The email ",
      afterEmail:
        " is not verified yet. Send a verification code to this email, then enter the code in the next step.",
    },
    unverifiedCompleteDetails: {
      beforeEmail: "The email ",
      afterEmail:
        " is not verified yet. Complete your sign-up details and we will send a verification code to this email.",
    },
    codeSentNotice: {
      beforeEmail: "We sent a 6-digit code to ",
      afterEmail: ". Enter that code to activate your account. The code is valid for 10 minutes.",
    },
    unverifiedRepeatPassword: {
      beforeEmail: "The email ",
      afterEmail:
        " is not verified yet. Repeat your password. Once your details are complete, we will send a verification code to this email.",
    },
    noAccountRepeatPassword: {
      beforeEmail: "There is no account for ",
      afterEmail: " yet. Repeat your password to sign up.",
    },

    emailVerified: "Your email is verified. Sign in with your password.",
    passwordChanged: "Your password was changed. Sign in with your new password.",
    connectingToGoogle: "Connecting to Google…",
    redirecting: "Redirecting…",
    tooManyFailedSignIns:
      "Too many failed sign-in attempts. Wait a few minutes before trying again.",
    wrongPasswordWithGoogle: (changeMethodButtonName, googleButtonName) =>
      `Sign-in failed because the email or password is wrong. Have you signed in with Google before? If so, click '${changeMethodButtonName}', then choose '${googleButtonName}'.`,
    wrongPassword:
      "Sign-in failed because the email or password is wrong. Check your details again.",
    connectionProblem: "There was a connection problem. Try again in a moment.",
    tooManyCodeRequests: "Too many code requests. Wait a few minutes, then try again.",
    codeNotSent: "The verification code could not be sent. Try again in a moment.",
    codeSent: "The verification code has been sent. Check your inbox or spam folder.",
    codeNotSentOffline: "The verification code could not be sent because of a connection problem.",
    signUpFailedOffline: "Sign-up failed because of a connection problem. Try again in a moment.",
    signUpDetailsRefused:
      "Your sign-up details are not valid yet. Check your entries, then continue.",
    verificationFailedOffline:
      "Verification failed because of a connection problem. Try again in a moment.",
    signUpUnavailable: "Sign-up by email is unavailable right now. Try again later.",
    passwordMismatch: "The password and its confirmation do not match. Try again.",

    tooManyAttempts: "Too many attempts. Wait a few minutes, then try again.",
    signUpNameRequired: "Enter your full name (at least 2 characters) to sign up.",
    invalidEmail: "The email format is not valid. Use a format like name@email.com.",
    passwordLength: "The password must be 8 to 72 characters.",
    candidateDetailsRefused: "Check your candidate details, then try again.",
    accountExists: "An account for this email already exists. Sign in instead of signing up.",
    verificationEmailFailed: (finishButtonName) =>
      `Your account was created, but the verification code was not sent. Press ${finishButtonName} once more, then send the verification code.`,
    accountNotCreatedYet: "The account cannot be created right now. Try again in a moment.",
    signUpFailed: "Sign-up failed. Try again in a moment.",

    wrongCode:
      "The code is wrong or no longer valid. Check the code in your email, or resend the code.",
    codeDailyLimit: "Too many wrong codes for this email. Try again in 24 hours.",
    codeAttemptsExceeded: "Too many wrong codes. Resend the code, or try again later.",
    tooManyNetworkRequests:
      "Too many requests from this network. Wait a few minutes, then try again.",
    emailAlreadyVerified: "This email is already verified. Sign in with your password.",
    passwordLengthGoBack:
      "The password must be 8 to 72 characters. Go back, then enter a password that meets the requirement.",
    verificationUnavailable: "Verification is unavailable right now. Try again in a moment.",
    verificationFailed: "Verification failed. Try again in a moment.",
  },
};
