// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { signIn, type SignInResponse } from "next-auth/react";
import { UIPrimitivesProvider } from "@/components/ui/primitives";
import { PageTransitionProvider } from "@/components/ui/page-transition";
import { LanguageProvider } from "@/components/language/language-context";
import type { AppLanguage } from "@/lib/language/app-languages";
import { CANDIDATE_ONBOARDING_WORDS } from "@/lib/language/words/candidate-onboarding-words";
import { SIGN_IN_WORDS } from "@/lib/language/words/sign-in-words";
import { AuthEntry } from "./auth-entry";

vi.mock("next-auth/react", () => ({ signIn: vi.fn() }));

vi.mock("next/navigation", () => ({
  usePathname: () => "/auth/login",
}));

const fetchMock = vi.fn();

const IDENTIFY_URL = "/api/v1/auth/identify";
const REGISTER_URL = "/api/v1/auth/register";
const EMAIL = "andi.saputra@example.test";
const PASSWORD = "rahasia-123";
const PHONE = "081234567890";
const HELP_SENTENCE =
  "Nama ini juga tampil di profil publik Anda dan dapat diubah di halaman profil.";

const jsonResponse = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });

const answerByUrl = async (url: string) => {
  if (url === IDENTIFY_URL) {
    return jsonResponse(200, { state: "none" });
  }
  if (url.startsWith(REGISTER_URL)) {
    return jsonResponse(200, {});
  }
  throw new Error(`unexpected fetch to ${url}`);
};

const renderEntry = (callbackUrl?: string, reasonLine?: string) =>
  render(
    <UIPrimitivesProvider>
      <PageTransitionProvider>
        <AuthEntry
          googleEnabled={false}
          verificationEnabled
          callbackUrl={callbackUrl}
          reasonLine={reasonLine}
        />
      </PageTransitionProvider>
    </UIPrimitivesProvider>,
  );

const reachPasswordConfirm = async (callbackUrl?: string) => {
  renderEntry(callbackUrl);
  fireEvent.click(screen.getByRole("button", { name: /Lanjut dengan email/ }));
  fireEvent.change(screen.getByLabelText(/^Email(?: \* \(wajib\)| \(opsional\))?$/), {
    target: { value: EMAIL },
  });
  fireEvent.change(screen.getByLabelText(/^Password(?: \* \(wajib\)| \(opsional\))?$/), {
    target: { value: PASSWORD },
  });
  fireEvent.click(screen.getByRole("button", { name: "Lanjut" }));
  const confirmPassword = await screen.findByLabelText(
    /^Konfirmasi password(?: \* \(wajib\)| \(opsional\))?$/,
  );
  fireEvent.change(confirmPassword, { target: { value: PASSWORD } });
};

const reachDetailsStage = async (callbackUrl?: string) => {
  await reachPasswordConfirm(callbackUrl);
  fireEvent.click(screen.getByRole("button", { name: "Lanjut" }));
  await screen.findByLabelText(/^Nomor telepon(?: \* \(wajib\)| \(opsional\))?$/);
};

const fillCandidateProfile = (fullName: string) => {
  fireEvent.change(screen.getByLabelText(/^Nama lengkap(?: \* \(wajib\)| \(opsional\))?$/), {
    target: { value: fullName },
  });
  fireEvent.change(screen.getByLabelText(/^Nomor telepon(?: \* \(wajib\)| \(opsional\))?$/), {
    target: { value: PHONE },
  });
  fireEvent.click(screen.getByRole("combobox", { name: "Status saat ini (wajib)" }));
  fireEvent.click(screen.getByRole("option", { name: "Mahasiswa" }));
  fireEvent.change(screen.getByLabelText(/^Tanggal lahir(?: \* \(wajib\)| \(opsional\))?$/), {
    target: { value: "2000-01-31" },
  });
};

const submitProfile = () => {
  fireEvent.click(screen.getByRole("button", { name: "Selesai" }));
};

const registerCalls = () =>
  fetchMock.mock.calls.filter(([url]) => String(url).startsWith(REGISTER_URL));

const sentRegisterBody = async () => {
  await waitFor(() => expect(registerCalls()).toHaveLength(1));
  const init = registerCalls()[0]?.[1];
  return JSON.parse(init.body);
};

const helpLineFor = (inputId: string) => {
  const nameInput = screen.getByLabelText(/^Nama lengkap(?: \* \(wajib\)| \(opsional\))?$/);
  const describedBy = nameInput.getAttribute("aria-describedby");
  const helpText = document.getElementById(`${inputId}-help`)?.textContent?.trim();
  return { describedBy, helpText };
};

beforeEach(() => {
  fetchMock.mockImplementation(answerByUrl);
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("the email sign-up profile step", () => {
  it("sends the candidate's typed full name as the account name", async () => {
    await reachDetailsStage();
    fillCandidateProfile("Andi Saputra");

    submitProfile();

    const body = await sentRegisterBody();
    expect(body.name).toBe("Andi Saputra");
  });

  it("never sends a one-character full name", async () => {
    await reachDetailsStage();
    fillCandidateProfile("A");

    submitProfile();

    expect(await screen.findByText("Isi nama lengkap (minimal 2 karakter).")).toBeTruthy();
    expect(registerCalls()).toHaveLength(0);
  });

  it("tells a candidate the name is public", async () => {
    await reachDetailsStage();

    const { describedBy, helpText } = helpLineFor("candidate-full-name");

    expect(describedBy).toBe("candidate-full-name-help");
    expect(helpText).toBe(HELP_SENTENCE);
  });

  it("names the refused field when the server refuses the candidate's phone number", async () => {
    fetchMock.mockImplementation(async (url: string) => {
      if (url.startsWith(REGISTER_URL)) {
        return jsonResponse(400, {
          error: {
            code: "candidate_profile_invalid_value",
            message: "x",
            details: { fields: ["phoneNumber"] },
          },
        });
      }
      return answerByUrl(url);
    });
    await reachDetailsStage();
    fillCandidateProfile("Andi Saputra");

    submitProfile();

    expect(await screen.findByText("Isi nomor telepon yang valid (minimal 8 digit).")).toBeTruthy();
  });

  it("shows the verify notice when the server says the email is not yet verified", async () => {
    fetchMock.mockImplementation(async (url: string) => {
      if (url.startsWith(REGISTER_URL)) {
        return jsonResponse(409, { error: { code: "email_not_verified", message: "x" } });
      }
      return answerByUrl(url);
    });
    await reachDetailsStage();
    fillCandidateProfile("Andi Saputra");

    submitProfile();

    expect(await screen.findByText(/belum diverifikasi/)).toBeTruthy();
    await waitFor(() => expect(document.activeElement?.getAttribute("role")).toBe("status"));
  });
});

describe("the email sign-up without a role", () => {
  it("offers no role choice when an address has no account", async () => {
    await reachPasswordConfirm();
    expect(screen.queryAllByRole("radio")).toHaveLength(0);
    expect(screen.queryByText(/Daftar sebagai penyelenggara/)).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Lanjut" }));

    expect(
      await screen.findByLabelText(/^Nomor telepon(?: \* \(wajib\)| \(opsional\))?$/),
    ).toBeTruthy();
  });

  it("sends the participant details and no role to the register route", async () => {
    await reachDetailsStage();
    fillCandidateProfile("Andi Saputra");

    submitProfile();

    const body = await sentRegisterBody();
    expect(registerCalls()[0]?.[0]).toBe(REGISTER_URL);
    expect(body).toEqual({
      name: "Andi Saputra",
      email: EMAIL,
      password: PASSWORD,
      fullName: "Andi Saputra",
      phoneNumber: PHONE,
      occupation: "college_student",
      dateOfBirth: "2000-01-31",
    });
  });

  it("refuses a confirmation that does not match the password before the details", async () => {
    await reachPasswordConfirm();
    fireEvent.change(
      screen.getByLabelText(/^Konfirmasi password(?: \* \(wajib\)| \(opsional\))?$/),
      { target: { value: "rahasia-999" } },
    );

    fireEvent.click(screen.getByRole("button", { name: "Lanjut" }));

    expect(
      await screen.findByText("Password dan konfirmasi password tidak cocok. Coba lagi."),
    ).toBeTruthy();
    expect(screen.queryByLabelText(/^Nomor telepon(?: \* \(wajib\)| \(opsional\))?$/)).toBeNull();
  });

  it("keeps the host dashboard as the return address through the code, so the sign-up reaches the host step", async () => {
    await reachDetailsStage("/recruiter-dashboard");
    fillCandidateProfile("Andi Saputra");
    submitProfile();

    fireEvent.change(
      await screen.findByLabelText(/^Kode verifikasi(?: \* \(wajib\)| \(opsional\))?$/),
      { target: { value: "123456" } },
    );
    fireEvent.click(screen.getByRole("button", { name: "Verifikasi" }));

    await waitFor(() =>
      expect(signIn).toHaveBeenCalledWith(
        "credentials",
        expect.objectContaining({ callbackUrl: "/recruiter-dashboard" }),
      ),
    );
  });

  it("tells a new person the next step asks for their details", () => {
    renderEntry();
    fireEvent.click(screen.getByRole("button", { name: /Lanjut dengan email/ }));

    expect(
      screen.getByText(
        "Belum punya akun? Masukkan email & password, lalu lengkapi data Anda di langkah berikutnya.",
      ),
    ).toBeTruthy();
  });
});

const RESEND_URL = "/api/v1/auth/register/resend";
const RETURN_PATH = "/competitions/acme/lomba-1";

const resendCalls = () => fetchMock.mock.calls.filter(([url]) => url === RESEND_URL);

describe("the email sign-up return address and end stage", () => {
  it("returns to the page it started from once the code is verified", async () => {
    await reachDetailsStage(RETURN_PATH);
    fillCandidateProfile("Andi Saputra");
    submitProfile();

    fireEvent.change(
      await screen.findByLabelText(/^Kode verifikasi(?: \* \(wajib\)| \(opsional\))?$/),
      {
        target: { value: "123456" },
      },
    );
    fireEvent.click(screen.getByRole("button", { name: "Verifikasi" }));

    await waitFor(() =>
      expect(signIn).toHaveBeenCalledWith(
        "credentials",
        expect.objectContaining({ callbackUrl: RETURN_PATH }),
      ),
    );
    const registerBody = JSON.parse(registerCalls()[0]?.[1].body);
    expect(registerBody).not.toHaveProperty("callbackUrl");
  });

  it("keeps the return address out of the code request", async () => {
    fetchMock.mockImplementation(async (url: string) => {
      if (url === IDENTIFY_URL) {
        return jsonResponse(200, { state: "unverified" });
      }
      return answerByUrl(url);
    });
    renderEntry(RETURN_PATH);
    fireEvent.click(screen.getByRole("button", { name: /Lanjut dengan email/ }));
    fireEvent.change(screen.getByLabelText(/^Email(?: \* \(wajib\)| \(opsional\))?$/), {
      target: { value: EMAIL },
    });
    fireEvent.change(screen.getByLabelText(/^Password(?: \* \(wajib\)| \(opsional\))?$/), {
      target: { value: PASSWORD },
    });
    fireEvent.click(screen.getByRole("button", { name: "Lanjut" }));

    fireEvent.click(await screen.findByRole("button", { name: "Lengkapi" }));
    fireEvent.change(
      await screen.findByLabelText(/^Konfirmasi password(?: \* \(wajib\)| \(opsional\))?$/),
      {
        target: { value: PASSWORD },
      },
    );
    fireEvent.click(screen.getByRole("button", { name: "Lanjut" }));
    fillCandidateProfile("Andi Saputra");
    submitProfile();

    await waitFor(() => expect(resendCalls()).toHaveLength(1));
    const body = JSON.parse(resendCalls()[0]?.[1].body);
    expect(body).toEqual({ email: "andi.saputra@example.test" });
  });

  it("ends email sign-up on the code stage", async () => {
    await reachDetailsStage();
    fillCandidateProfile("Andi Saputra");

    submitProfile();

    const codeBox = await screen.findByLabelText(
      /^Kode verifikasi(?: \* \(wajib\)| \(opsional\))?$/,
    );
    await waitFor(() => expect(document.activeElement).toBe(codeBox));
    const description = document.getElementById(codeBox.getAttribute("aria-describedby") ?? "");
    expect(description?.textContent).toContain(EMAIL);
    expect(description?.textContent).toContain("Kode berlaku 10 menit");
    expect(screen.queryByText(/Pendaftaran berhasil/)).toBeNull();
  });

  it("returns the credential sign-in to the page it started from", async () => {
    fetchMock.mockImplementation(async (url: string) => {
      if (url === IDENTIFY_URL) {
        return jsonResponse(200, { state: "verified" });
      }
      return answerByUrl(url);
    });
    renderEntry(RETURN_PATH);
    fireEvent.click(screen.getByRole("button", { name: /Lanjut dengan email/ }));
    fireEvent.change(screen.getByLabelText(/^Email(?: \* \(wajib\)| \(opsional\))?$/), {
      target: { value: EMAIL },
    });
    fireEvent.change(screen.getByLabelText(/^Password(?: \* \(wajib\)| \(opsional\))?$/), {
      target: { value: PASSWORD },
    });
    fireEvent.click(screen.getByRole("button", { name: "Lanjut" }));

    await waitFor(() =>
      expect(signIn).toHaveBeenCalledWith(
        "credentials",
        expect.objectContaining({ callbackUrl: "/competitions/acme/lomba-1" }),
      ),
    );
  });

  it("shows the password rule before typing", () => {
    renderEntry();
    fireEvent.click(screen.getByRole("button", { name: /Lanjut dengan email/ }));

    expect(screen.getByText("Password minimal 8 karakter.")).toBeTruthy();
    expect(
      screen
        .getByLabelText(/^Password(?: \* \(wajib\)| \(opsional\))?$/)
        .getAttribute("aria-describedby"),
    ).toBe("auth-password-help");
  });
});

describe("after a sign-in", () => {
  it("leaves no flag for the role pop-up after a sign-in", async () => {
    window.sessionStorage.clear();
    const signedInUrl = "http://localhost:3000/competitions/acme/lomba-1";
    fetchMock.mockImplementation(async (url: string) => {
      if (url === IDENTIFY_URL) {
        return jsonResponse(200, { state: "verified" });
      }
      return answerByUrl(url);
    });
    vi.mocked(signIn).mockResolvedValueOnce({
      ok: true,
      url: signedInUrl,
      status: 200,
      error: undefined,
    } as unknown as SignInResponse);
    const assign = vi.fn();
    vi.stubGlobal("location", { ...window.location, assign });
    renderEntry(RETURN_PATH);
    fireEvent.click(screen.getByRole("button", { name: /Lanjut dengan email/ }));
    fireEvent.change(screen.getByLabelText(/^Email(?: \* \(wajib\)| \(opsional\))?$/), {
      target: { value: EMAIL },
    });
    fireEvent.change(screen.getByLabelText(/^Password(?: \* \(wajib\)| \(opsional\))?$/), {
      target: { value: PASSWORD },
    });
    fireEvent.click(screen.getByRole("button", { name: "Lanjut" }));

    await waitFor(() => expect(assign).toHaveBeenCalledWith(signedInUrl));
  });
});

describe("the email example on the sign-in page", () => {
  const INVALID_EMAIL_SENTENCE = "Format email tidak valid. Gunakan format seperti nama@email.com.";
  const EMAIL_LABEL = /^Email(?: \* \(wajib\)| \(opsional\))?$/;

  const openEmailStep = () => {
    renderEntry();
    fireEvent.click(screen.getByRole("button", { name: /Lanjut dengan email/ }));
  };

  it("shows an ordinary example address in the email field", () => {
    openEmailStep();

    const emailField = screen.getByLabelText(EMAIL_LABEL);

    expect(emailField.getAttribute("placeholder")).toBe("nama@email.com");
    expect(document.body.textContent).not.toContain("kampus.ac.id");
  });

  it("names the ordinary example when the identify call refuses the address", async () => {
    fetchMock.mockImplementation(async (url: string) => {
      if (url === IDENTIFY_URL) {
        return jsonResponse(400, { error: { code: "invalid_payload" } });
      }
      return answerByUrl(url);
    });
    openEmailStep();
    fireEvent.change(screen.getByLabelText(EMAIL_LABEL), { target: { value: EMAIL } });
    fireEvent.change(screen.getByLabelText(/^Password(?: \* \(wajib\)| \(opsional\))?$/), {
      target: { value: PASSWORD },
    });

    fireEvent.click(screen.getByRole("button", { name: "Lanjut" }));

    expect(await screen.findByText(INVALID_EMAIL_SENTENCE)).toBeTruthy();
  });

  it("names the ordinary example when the register route refuses the address", async () => {
    fetchMock.mockImplementation(async (url: string) => {
      if (url.startsWith(REGISTER_URL)) {
        return jsonResponse(400, { error: { code: "invalid_email", message: "x" } });
      }
      return answerByUrl(url);
    });
    await reachDetailsStage();
    fillCandidateProfile("Andi Saputra");

    submitProfile();

    expect(await screen.findByText(INVALID_EMAIL_SENTENCE)).toBeTruthy();
  });
});

describe("the reason line of the sign-in page", () => {
  const REASON_SENTENCE = "Masuk dulu untuk membuka halaman yang Anda tuju.";

  it("shows the reason line under the heading", () => {
    renderEntry("/saved", REASON_SENTENCE);

    const heading = screen.getByRole("heading", { level: 1, name: "Masuk atau daftar" });

    expect(heading.nextElementSibling?.tagName).toBe("P");
    expect(heading.nextElementSibling?.textContent).toBe(REASON_SENTENCE);
  });

  it("shows no reason line without the prop", () => {
    renderEntry("/saved");

    expect(screen.queryByText(REASON_SENTENCE)).toBeNull();
  });
});

describe("the in-app browser note of the sign-in page", () => {
  const IN_APP_NOTE =
    "Masuk dengan Google tidak bisa dipakai di dalam aplikasi ini. Masuk dengan email dan password, atau buka halaman ini di browser lewat menu aplikasi.";

  it("shows the in-app note under the heading when asked", () => {
    const { container } = render(
      <UIPrimitivesProvider>
        <PageTransitionProvider>
          <AuthEntry googleEnabled={false} verificationEnabled inAppBrowserNotice />
        </PageTransitionProvider>
      </UIPrimitivesProvider>,
    );

    const header = container.querySelector(".auth-entry-header");

    expect(header?.textContent).toContain(IN_APP_NOTE);
    expect(screen.queryByRole("button", { name: /Lanjut dengan Google/ })).toBeNull();
  });
});

const renderEntryIn = (language: AppLanguage, googleEnabled: boolean) =>
  render(
    <LanguageProvider language={language}>
      <UIPrimitivesProvider>
        <PageTransitionProvider>
          <AuthEntry googleEnabled={googleEnabled} verificationEnabled />
        </PageTransitionProvider>
      </UIPrimitivesProvider>
    </LanguageProvider>,
  );

const ENGLISH_EMAIL_LABEL = /^Email(?: \* \(required\))?$/;
const ENGLISH_PASSWORD_LABEL = /^Password(?: \* \(required\))?$/;

const submitEnglishEmailStep = () => {
  fireEvent.change(screen.getByLabelText(ENGLISH_EMAIL_LABEL), { target: { value: EMAIL } });
  fireEvent.change(screen.getByLabelText(ENGLISH_PASSWORD_LABEL), {
    target: { value: PASSWORD },
  });
  fireEvent.click(screen.getByRole("button", { name: "Continue" }));
};

describe("the entry in English, first screen", () => {
  it("names the heading, the two methods and the email step in English", () => {
    renderEntryIn("en", true);

    expect(screen.getByRole("heading", { level: 1, name: "Sign in or sign up" })).toBeTruthy();
    expect(screen.getByText("Continue with Google").closest("button")).toBeTruthy();
    const emailMethod = screen.getByText("Continue with email & password").closest("button");
    fireEvent.click(emailMethod as HTMLButtonElement);

    expect(screen.getByLabelText(ENGLISH_PASSWORD_LABEL)).toBeTruthy();
    expect(screen.getByRole("link", { name: "Forgot password?" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Continue" })).toBeTruthy();
    expect(
      screen.getByText(
        "No account yet? Enter an email & password, then complete your details in the next steps.",
      ),
    ).toBeTruthy();
  });
});

describe("a sign-up in English", () => {
  it("reads the candidate step and its refusal in English", async () => {
    const { container } = renderEntryIn("en", false);
    fireEvent.click(screen.getByRole("button", { name: /Continue with email/ }));
    submitEnglishEmailStep();
    const confirmPasswordInput = await screen.findByLabelText(/^Confirm password/);
    expect(container.querySelector(".step-indicator-text")?.textContent).toBe(
      "Step 2 of 3: Confirm",
    );
    fireEvent.change(confirmPasswordInput, { target: { value: PASSWORD } });
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));

    expect(await screen.findByLabelText(/^Full name(?: \* \(required\))?$/)).toBeTruthy();
    expect(screen.getByLabelText(/^Phone number(?: \* \(required\))?$/)).toBeTruthy();
    expect(screen.getByLabelText(/^Date of birth(?: \* \(required\))?$/)).toBeTruthy();
    expect(container.querySelector(".step-indicator-text")?.textContent).toBe(
      "Step 3 of 3: Profile",
    );
    fireEvent.click(screen.getByRole("combobox", { name: "Current status (required)" }));
    expect(screen.getByRole("option", { name: "University student" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Finish" }));

    expect(await screen.findByText("Enter your full name (at least 2 characters).")).toBeTruthy();
    expect(registerCalls()).toHaveLength(0);
  });
});

describe("the wrong password message names the buttons a reader sees", () => {
  it.each([
    [
      "id" as const,
      "Lanjut",
      "Login gagal karena email atau password salah. Apakah Anda pernah masuk dengan Google? Jika ya, klik 'Ganti metode' lalu pilih 'Lanjut dengan Google'.",
    ],
    [
      "en" as const,
      "Continue",
      "Sign-in failed because the email or password is wrong. Have you signed in with Google before? If so, click 'Change method', then choose 'Continue with Google'.",
    ],
  ])("in %s", async (language, continueName, expectedMessage) => {
    fetchMock.mockImplementation(async (url: string) => {
      if (url === IDENTIFY_URL) {
        return jsonResponse(200, { state: "verified" });
      }
      return answerByUrl(url);
    });
    vi.mocked(signIn).mockResolvedValueOnce({
      ok: false,
      url: null,
      status: 401,
      error: "CredentialsSignin",
    } as unknown as SignInResponse);
    const { container } = renderEntryIn(language, true);
    const methodButtons = container.querySelectorAll(".auth-method-button strong");
    const googleButtonName = methodButtons[0]?.textContent;
    fireEvent.click(methodButtons[1] as Element);
    const changeMethodButton = container.querySelector(".auth-entry-back");
    const changeMethodButtonName = changeMethodButton?.getAttribute("aria-label");
    fireEvent.change(container.querySelector("#auth-email") as Element, {
      target: { value: EMAIL },
    });
    fireEvent.change(container.querySelector("#auth-password") as Element, {
      target: { value: PASSWORD },
    });

    fireEvent.click(screen.getByRole("button", { name: continueName }));

    const message = await screen.findByText(expectedMessage);
    expect(message.textContent).toContain(`'${changeMethodButtonName}'`);
    expect(message.textContent).toContain(`'${googleButtonName}'`);
  });
});

describe("the message of an unsent verification email names the button", () => {
  it.each([
    [
      "id" as const,
      "Akun sudah dibuat, tetapi kode verifikasi belum terkirim. Tekan Selesai sekali lagi, lalu kirim kode verifikasi.",
    ],
    [
      "en" as const,
      "Your account was created, but the verification code was not sent. Press Finish once more, then send the verification code.",
    ],
  ])("in %s", async (language, expectedMessage) => {
    const { continueButton } = SIGN_IN_WORDS[language];
    const candidateWords = CANDIDATE_ONBOARDING_WORDS[language];
    fetchMock.mockImplementation(async (url: string) => {
      if (url.startsWith(REGISTER_URL)) {
        return jsonResponse(502, { error: { code: "verification_email_failed", message: "x" } });
      }
      return answerByUrl(url);
    });
    const { container } = renderEntryIn(language, false);
    const fill = (inputId: string, value: string) => {
      fireEvent.change(container.querySelector(`#${inputId}`) as Element, { target: { value } });
    };
    fireEvent.click(container.querySelector(".auth-method-button") as Element);
    fill("auth-email", EMAIL);
    fill("auth-password", PASSWORD);
    fireEvent.click(screen.getByRole("button", { name: continueButton }));
    await waitFor(() => expect(container.querySelector("#auth-confirm-password")).toBeTruthy());
    fill("auth-confirm-password", PASSWORD);
    fireEvent.click(screen.getByRole("button", { name: continueButton }));
    await waitFor(() => expect(container.querySelector("#candidate-phone")).toBeTruthy());
    fill("candidate-full-name", "Andi Saputra");
    fill("candidate-phone", PHONE);
    fireEvent.click(container.querySelector("#candidate-occupation") as Element);
    fireEvent.click(
      screen.getByRole("option", { name: candidateWords.occupationNames.college_student }),
    );
    fill("candidate-dob", "2000-01-31");

    fireEvent.click(screen.getByRole("button", { name: candidateWords.finishButton }));

    const message = await screen.findByText(expectedMessage);
    expect(message.textContent).toContain(candidateWords.finishButton);
  });
});

describe("a refusal that any route can send, on the sign-up", () => {
  it("is said in English", async () => {
    fetchMock.mockImplementation(async (url: string) => {
      if (url.startsWith(REGISTER_URL)) {
        return jsonResponse(401, { error: { code: "unauthenticated" } });
      }
      return answerByUrl(url);
    });
    renderEntryIn("en", false);
    fireEvent.click(screen.getByRole("button", { name: /Continue with email/ }));
    submitEnglishEmailStep();
    fireEvent.change(await screen.findByLabelText(/^Confirm password/), {
      target: { value: PASSWORD },
    });
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    fireEvent.change(await screen.findByLabelText(/^Full name/), {
      target: { value: "Andi Saputra" },
    });
    fireEvent.change(screen.getByLabelText(/^Phone number/), { target: { value: PHONE } });
    fireEvent.click(screen.getByRole("combobox", { name: "Current status (required)" }));
    fireEvent.click(screen.getByRole("option", { name: "University student" }));
    fireEvent.change(screen.getByLabelText(/^Date of birth/), { target: { value: "2000-01-31" } });

    fireEvent.click(screen.getByRole("button", { name: "Finish" }));

    expect(
      await screen.findByText("Your session has ended. Sign in again, then try again."),
    ).toBeTruthy();
  });
});
