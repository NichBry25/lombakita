// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { UIPrimitivesProvider } from "@/components/ui/primitives";
import { LanguageProvider } from "@/components/language/language-context";
import { NETWORK_ERROR_MESSAGE } from "@/lib/errors/error-copy";
import {
  CODE_CHECK_UNAVAILABLE_MESSAGE,
  CODE_EXPIRED_MESSAGE,
  CODE_LOCKED_MESSAGE,
  codeInvalidMessage,
  DAILY_LIMIT_MESSAGE,
  DOMAIN_TRY_LIMIT_MESSAGE,
  EMAIL_TAKEN_MESSAGE,
  FREE_DOMAIN_MESSAGE,
  INVALID_EMAIL_MESSAGE,
  NO_CODE_MESSAGE,
  resendTooSoonMessage,
} from "@/lib/host-trust/organization-email-messages";
import { SESSION_MISMATCH_MESSAGE } from "@/lib/session/session-fetch";
import { OrganizationEmailField } from "./organization-email-field";

vi.mock("next/navigation", () => ({ usePathname: () => "/auth/verify-role" }));

const CODE_URL = "/api/v1/me/organization-email/code";
const CONFIRM_URL = "/api/v1/me/organization-email/confirm";
const ADDRESS = "sekretaris@kampus.example";
const CODE_BOX_LABEL = /^Kode 6 angka(?: \* \(wajib\)| \(opsional\))?$/;

const fetchMock = vi.fn();
let answerFor: Record<string, () => Response | Promise<Response>> = {};

const neverAnswers = () => new Promise<Response>(() => {});

const jsonResponse = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

const sentCode = () =>
  jsonResponse(200, {
    organizationEmailCode: { email: ADDRESS, expiresAt: "2026-11-25T10:10:00.000Z" },
  });

const refusal =
  (status: number, code: string, message: string, details?: Record<string, number | string>) =>
  () =>
    jsonResponse(status, { error: { code, message, details } });

const requestTo = (url: string): RequestInit | undefined => {
  const call = fetchMock.mock.calls.find(([input]) => String(input) === url);
  return call?.[1] as RequestInit | undefined;
};

const renderField = (onConfirmed?: (hostTrusted: boolean) => void) =>
  render(
    <UIPrimitivesProvider>
      <OrganizationEmailField expectedUserId="user-42" onConfirmed={onConfirmed} />
    </UIPrimitivesProvider>,
  );

const confirmAnswering = (trustSource: string | null) => () =>
  jsonResponse(200, { organizationEmail: { email: ADDRESS, trustSource } });

const sendCodeTo = (address: string) => {
  fireEvent.change(screen.getByLabelText(/^Email organisasi(?: \(opsional\))?$/), {
    target: { value: address },
  });
  fireEvent.click(screen.getByRole("button", { name: /^Kirim/ }));
};

const confirmCode = async (code: string) => {
  fireEvent.change(await screen.findByLabelText(CODE_BOX_LABEL), { target: { value: code } });
  fireEvent.click(screen.getByRole("button", { name: "Cocokkan" }));
};

beforeEach(() => {
  answerFor = {};
  fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
    const answer = answerFor[String(input)];
    if (!answer) throw new Error(`unexpected request: ${String(input)}`);
    return answer();
  });
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("the Email organisasi field", () => {
  it("sends the typed address with the expected user id and opens the code box", async () => {
    answerFor[CODE_URL] = sentCode;
    renderField();

    sendCodeTo(ADDRESS);

    const codeBox = await screen.findByLabelText(CODE_BOX_LABEL);
    const init = requestTo(CODE_URL);
    expect(new Headers(init?.headers).get("X-Expected-User-Id")).toBe("user-42");
    expect(JSON.parse(String(init?.body))).toEqual({ email: ADDRESS });
    expect(document.getElementById("organization-email-code-help")?.textContent).toBe(
      "Kode dikirim ke sekretaris@kampus.example dan berlaku 10 menit.",
    );
    await waitFor(() => expect(document.activeElement).toBe(codeBox));
  });

  it("holds the resend for 60 seconds after a send, and not a second longer", async () => {
    // shouldAdvanceTime lets testing-library's own zero-delay waits resolve under a faked setTimeout.
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"], shouldAdvanceTime: true });
    vi.setSystemTime(new Date("2026-11-25T10:00:00.000Z"));
    answerFor[CODE_URL] = sentCode;
    renderField();

    sendCodeTo(ADDRESS);
    await screen.findByLabelText(CODE_BOX_LABEL);
    // The countdown tick is registered by an effect that may still be pending when the state appears.
    await act(async () => {});
    const sendButton = () =>
      screen.getByRole("button", { name: /^Kirim ulang/ }) as HTMLButtonElement;
    expect(sendButton().getAttribute("aria-label")).toBe("Kirim ulang dalam 60 detik");

    for (let second = 0; second < 59; second += 1) {
      act(() => {
        vi.advanceTimersByTime(1_000);
      });
    }
    expect(sendButton().disabled).toBe(true);
    expect(sendButton().getAttribute("aria-label")).toBe("Kirim ulang dalam 1 detik");

    act(() => {
      vi.advanceTimersByTime(1_000);
    });
    expect(sendButton().disabled).toBe(false);
    expect(sendButton().getAttribute("aria-label")).toBe("Kirim ulang kode");
  });

  it("confirms the code with the expected user id and shows the confirmed address", async () => {
    answerFor[CODE_URL] = sentCode;
    answerFor[CONFIRM_URL] = () =>
      jsonResponse(200, { organizationEmail: { email: ADDRESS, trustSource: null } });
    renderField();

    sendCodeTo(ADDRESS);
    await confirmCode("123456");

    expect(
      await screen.findByText("Email organisasi sekretaris@kampus.example sudah terkonfirmasi."),
    ).toBeTruthy();
    const init = requestTo(CONFIRM_URL);
    expect(new Headers(init?.headers).get("X-Expected-User-Id")).toBe("user-42");
    expect(JSON.parse(String(init?.body))).toEqual({ code: "123456" });
    expect(screen.queryByLabelText(CODE_BOX_LABEL)).toBeNull();
  });

  it("says how many tries are left after a wrong code", async () => {
    answerFor[CODE_URL] = sentCode;
    answerFor[CONFIRM_URL] = refusal(422, "organization_email_code_invalid", "raw server text", {
      attemptsLeft: 3,
    });
    renderField();

    sendCodeTo(ADDRESS);
    await confirmCode("000000");

    expect(await screen.findByText("Kode tidak cocok. Sisa percobaan: 3.")).toBeTruthy();
  });

  it("opens the code box for the live code when a code was sent too recently", async () => {
    answerFor[CODE_URL] = refusal(429, "organization_email_resend_too_soon", "raw server text", {
      retryAfterSeconds: 42,
    });
    renderField();

    sendCodeTo(ADDRESS);

    expect(await screen.findByText("Tunggu 42 detik sebelum meminta kode baru.")).toBeTruthy();
    expect(await screen.findByLabelText(CODE_BOX_LABEL)).toBeTruthy();
    expect(document.getElementById("organization-email-code-help")?.textContent).toBe(
      "Kode dikirim ke sekretaris@kampus.example dan berlaku 10 menit.",
    );
    const sendButton = screen.getByRole("button", { name: /^Kirim/ }) as HTMLButtonElement;
    expect(sendButton.disabled).toBe(true);
    expect(sendButton.getAttribute("aria-label")).toBe("Kirim ulang dalam 42 detik");
  });

  it("holds the resend only for the address the code went to", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"], shouldAdvanceTime: true });
    vi.setSystemTime(new Date("2026-11-25T10:00:00.000Z"));
    answerFor[CODE_URL] = sentCode;
    renderField();
    const emailBox = () => screen.getByLabelText(/^Email organisasi(?: \(opsional\))?$/);
    const sendButton = () => screen.getByRole("button", { name: /^Kirim/ }) as HTMLButtonElement;

    sendCodeTo(ADDRESS);
    await screen.findByLabelText(CODE_BOX_LABEL);
    await act(async () => {});
    fireEvent.change(emailBox(), { target: { value: "humas@kampus.example" } });

    expect(sendButton().disabled).toBe(false);
    expect(sendButton().getAttribute("aria-label")).toBe("Kirim kode");

    fireEvent.change(emailBox(), { target: { value: "  Sekretaris@Kampus.EXAMPLE " } });

    expect(sendButton().disabled).toBe(true);
    expect(sendButton().getAttribute("aria-label")?.startsWith("Kirim ulang dalam")).toBe(true);
  });

  it("shows the send busy while the code is being sent", async () => {
    answerFor[CODE_URL] = neverAnswers;
    renderField();

    sendCodeTo(ADDRESS);

    const sendButton = await screen.findByRole("button", { name: /^Kirim/ });
    await waitFor(() => expect(sendButton.getAttribute("aria-busy")).toBe("true"));
  });

  it("shows Cocokkan kode busy while the code is being checked", async () => {
    answerFor[CODE_URL] = sentCode;
    answerFor[CONFIRM_URL] = neverAnswers;
    renderField();

    sendCodeTo(ADDRESS);
    await confirmCode("123456");

    const confirmButton = screen.getByRole("button", { name: "Cocokkan" });
    await waitFor(() => expect(confirmButton.getAttribute("aria-busy")).toBe("true"));
  });

  it("tells the page whether the confirmed Email organisasi trusts the account", async () => {
    answerFor[CODE_URL] = sentCode;
    answerFor[CONFIRM_URL] = confirmAnswering("sign_in_email");
    const trustedCallback = vi.fn();
    const trustedView = renderField(trustedCallback);
    sendCodeTo(ADDRESS);
    await confirmCode("123456");
    await screen.findByText("Email organisasi sekretaris@kampus.example sudah terkonfirmasi.");

    expect(trustedCallback).toHaveBeenCalledExactlyOnceWith(true);
    trustedView.unmount();

    answerFor[CONFIRM_URL] = confirmAnswering(null);
    const untrustedCallback = vi.fn();
    const untrustedView = renderField(untrustedCallback);
    sendCodeTo(ADDRESS);
    await confirmCode("123456");
    await screen.findByText("Email organisasi sekretaris@kampus.example sudah terkonfirmasi.");

    expect(untrustedCallback).toHaveBeenCalledExactlyOnceWith(false);
    untrustedView.unmount();

    answerFor[CONFIRM_URL] = refusal(422, "organization_email_code_expired", "raw server text");
    const refusedCallback = vi.fn();
    renderField(refusedCallback);
    sendCodeTo(ADDRESS);
    await confirmCode("123456");
    await screen.findByText(CODE_EXPIRED_MESSAGE);

    expect(refusedCallback).not.toHaveBeenCalled();
  });

  it("shows every refusal in the sentence the server sends for it", async () => {
    type SendRow = [number, string, Record<string, number | string> | undefined, string];
    const sendRows: SendRow[] = [
      [400, "organization_email_invalid", undefined, INVALID_EMAIL_MESSAGE],
      [422, "organization_email_free_domain", undefined, FREE_DOMAIN_MESSAGE],
      [429, "organization_email_daily_limit", undefined, DAILY_LIMIT_MESSAGE],
      [
        429,
        "organization_email_resend_too_soon",
        { retryAfterSeconds: 42 },
        resendTooSoonMessage(42),
      ],
    ];
    for (const [status, code, details, expected] of sendRows) {
      answerFor[CODE_URL] = refusal(status, code, expected, details);
      const view = renderField();
      sendCodeTo(ADDRESS);
      expect(await screen.findByText(expected)).toBeTruthy();
      view.unmount();
    }

    const confirmRows: SendRow[] = [
      [422, "organization_email_code_invalid", { attemptsLeft: 3 }, codeInvalidMessage(3)],
      [422, "organization_email_code_expired", undefined, CODE_EXPIRED_MESSAGE],
      [404, "organization_email_no_code", undefined, NO_CODE_MESSAGE],
      [409, "organization_email_taken", undefined, EMAIL_TAKEN_MESSAGE],
      [
        422,
        "organization_email_code_locked",
        { reason: "too_many_wrong_codes" },
        CODE_LOCKED_MESSAGE,
      ],
      [422, "organization_email_code_locked", { reason: "domain_limit" }, DOMAIN_TRY_LIMIT_MESSAGE],
      [
        422,
        "organization_email_code_locked",
        { reason: "check_unavailable" },
        CODE_CHECK_UNAVAILABLE_MESSAGE,
      ],
    ];
    for (const [status, code, details, expected] of confirmRows) {
      answerFor[CODE_URL] = sentCode;
      answerFor[CONFIRM_URL] = refusal(status, code, expected, details);
      const view = renderField();
      sendCodeTo(ADDRESS);
      await confirmCode("123456");
      expect(await screen.findByText(expected)).toBeTruthy();
      view.unmount();
    }
  });

  it("shows the domain-limit sentence the server sends for a locked code", async () => {
    answerFor[CODE_URL] = sentCode;
    answerFor[CONFIRM_URL] = refusal(
      422,
      "organization_email_code_locked",
      "Terlalu banyak percobaan kode untuk domain email ini hari ini. Coba lagi besok.",
      { reason: "domain_limit" },
    );
    renderField();

    sendCodeTo(ADDRESS);
    await confirmCode("123456");

    expect(
      await screen.findByText(
        "Terlalu banyak percobaan kode untuk domain email ini hari ini. Coba lagi besok.",
      ),
    ).toBeTruthy();
  });

  it("shows the wait-and-request sentence the server sends when the code cannot be checked", async () => {
    answerFor[CODE_URL] = sentCode;
    answerFor[CONFIRM_URL] = refusal(
      422,
      "organization_email_code_locked",
      "Kode belum dapat diperiksa saat ini. Tunggu beberapa menit sebelum mencoba lagi, atau minta kode baru.",
      { reason: "check_unavailable" },
    );
    renderField();

    sendCodeTo(ADDRESS);
    await confirmCode("123456");

    expect(
      await screen.findByText(
        "Kode belum dapat diperiksa saat ini. Tunggu beberapa menit sebelum mencoba lagi, atau minta kode baru.",
      ),
    ).toBeTruthy();
  });

  it("shows the five-tries sentence for a locked code whose server text it does not hold", async () => {
    answerFor[CODE_URL] = sentCode;
    answerFor[CONFIRM_URL] = refusal(422, "organization_email_code_locked", "raw server text");
    renderField();

    sendCodeTo(ADDRESS);
    await confirmCode("123456");

    expect(await screen.findByText("Kode salah 5 kali. Minta kode baru.")).toBeTruthy();
    expect(screen.queryByText("raw server text")).toBeNull();
  });

  it("names each refusal of a send in its own words", async () => {
    renderField();
    const rows = [
      [400, "organization_email_invalid", "Alamat email belum benar. Periksa lagi penulisannya."],
      [
        422,
        "organization_email_free_domain",
        "Pakai email dengan domain organisasi Anda, bukan email pribadi seperti Gmail atau email sementara.",
      ],
      [
        429,
        "organization_email_daily_limit",
        "Batas pengiriman kode hari ini sudah tercapai. Coba lagi besok.",
      ],
    ] as const;

    for (const [status, code, sentence] of rows) {
      answerFor[CODE_URL] = refusal(status, code, "raw server text");
      sendCodeTo(ADDRESS);
      expect(await screen.findByText(sentence)).toBeTruthy();
    }

    expect(screen.queryByText("raw server text")).toBeNull();
  });

  it("names each refusal of a confirm in its own words", async () => {
    answerFor[CODE_URL] = sentCode;
    renderField();
    sendCodeTo(ADDRESS);
    const rows = [
      [422, "organization_email_code_expired", "Kode sudah kedaluwarsa. Minta kode baru."],
      [404, "organization_email_no_code", "Belum ada kode yang aktif. Minta kode terlebih dahulu."],
      [
        409,
        "organization_email_taken",
        "Email ini sudah dipakai akun lain. Satu email organisasi hanya untuk satu akun.",
      ],
    ] as const;

    for (const [status, code, sentence] of rows) {
      answerFor[CONFIRM_URL] = refusal(status, code, "raw server text");
      await confirmCode("123456");
      expect(await screen.findByText(sentence)).toBeTruthy();
    }

    expect(screen.queryByText("raw server text")).toBeNull();
  });

  it("shows the session-changed sentence when the account changed in another tab", async () => {
    answerFor[CODE_URL] = refusal(409, "session_user_mismatch", "raw server text");
    renderField();

    sendCodeTo(ADDRESS);

    expect(await screen.findByText(SESSION_MISMATCH_MESSAGE)).toBeTruthy();
  });

  it("says the connection failed only when the request itself fails", async () => {
    answerFor[CODE_URL] = () => {
      throw new TypeError("network down");
    };
    renderField();

    sendCodeTo(ADDRESS);

    expect(await screen.findByText(NETWORK_ERROR_MESSAGE)).toBeTruthy();
  });

  it("shows its own sentence for a send refusal it does not name", async () => {
    answerFor[CODE_URL] = refusal(500, "unmapped_refusal_code", "raw server text");
    renderField();

    sendCodeTo(ADDRESS);

    expect(
      await screen.findByText("Kode belum dapat dikirim. Coba lagi beberapa saat."),
    ).toBeTruthy();
    expect(screen.queryByText("raw server text")).toBeNull();
  });
});

const renderEnglishField = () =>
  render(
    <LanguageProvider language="en">
      <UIPrimitivesProvider>
        <OrganizationEmailField expectedUserId="user-42" />
      </UIPrimitivesProvider>
    </LanguageProvider>,
  );

const englishEmailBox = () => screen.getByLabelText(/^Organization email(?: \(optional\))?$/);

const sendEnglishCode = () => {
  fireEvent.change(englishEmailBox(), { target: { value: ADDRESS } });
  fireEvent.click(screen.getByRole("button", { name: "Send code" }));
};

const confirmEnglishCode = async () => {
  fireEvent.change(await screen.findByLabelText(/^6-digit code/), { target: { value: "123456" } });
  fireEvent.click(screen.getByRole("button", { name: "Confirm" }));
};

describe("the organization email field in English", () => {
  it("names the field, the send button, the code line and the confirmation in English", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"], shouldAdvanceTime: true });
    vi.setSystemTime(new Date("2026-11-25T10:00:00.000Z"));
    answerFor[CODE_URL] = refusal(429, "organization_email_resend_too_soon", "raw server text", {
      retryAfterSeconds: 42,
    });
    answerFor[CONFIRM_URL] = confirmAnswering(null);
    renderEnglishField();
    expect(englishEmailBox()).toBeTruthy();
    expect(screen.getByRole("button", { name: "Send code" })).toBeTruthy();

    sendEnglishCode();
    await screen.findByLabelText(/^6-digit code/);
    await act(async () => {});

    const sendButton = () => screen.getByRole("button", { name: /^Resend/ });
    expect(sendButton().getAttribute("aria-label")).toBe("Resend in 42 seconds");
    expect(document.getElementById("organization-email-code-help")?.textContent).toBe(
      "The code was sent to sekretaris@kampus.example and is valid for 10 minutes.",
    );
    for (let second = 0; second < 41; second += 1) {
      act(() => {
        vi.advanceTimersByTime(1_000);
      });
    }
    expect(sendButton().getAttribute("aria-label")).toBe("Resend in 1 second");

    await confirmEnglishCode();

    expect(
      await screen.findByText("The organization email sekretaris@kampus.example is confirmed."),
    ).toBeTruthy();
  });

  it("a locked code shows the English sentence of its cause on an English page", async () => {
    answerFor[CODE_URL] = sentCode;
    answerFor[CONFIRM_URL] = refusal(
      422,
      "organization_email_code_locked",
      DOMAIN_TRY_LIMIT_MESSAGE,
      { reason: "domain_limit" },
    );
    renderEnglishField();
    sendEnglishCode();
    await confirmEnglishCode();

    expect(
      await screen.findByText(
        "Too many code attempts for this email domain today. Try again tomorrow.",
      ),
    ).toBeTruthy();

    answerFor[CONFIRM_URL] = refusal(422, "organization_email_code_locked", "raw server text");
    await confirmEnglishCode();

    expect(await screen.findByText("The code was wrong 5 times. Request a new code.")).toBeTruthy();

    answerFor[CONFIRM_URL] = refusal(
      422,
      "organization_email_code_locked",
      CODE_CHECK_UNAVAILABLE_MESSAGE,
      { reason: "check_unavailable" },
    );
    await confirmEnglishCode();

    expect(
      await screen.findByText(
        "The code cannot be checked right now. Wait a few minutes before you try again, or request a new code.",
      ),
    ).toBeTruthy();
    expect(screen.queryByText("raw server text")).toBeNull();
  });

  it("links the guide in English and names a broken connection", async () => {
    answerFor[CODE_URL] = () => {
      throw new TypeError("network down");
    };
    renderEnglishField();

    const guideLink = document.querySelector("#organization-email-help a");
    expect(guideLink?.getAttribute("href")).toBe("/en/panduan#tepercaya");

    sendEnglishCode();

    expect(
      await screen.findByText("Could not send the request because of a connection problem."),
    ).toBeTruthy();
  });
});

const EMAIL_REFUSAL_ROWS: Array<{
  code: string;
  control: "send" | "confirm";
  details?: Record<string, number>;
  id: string;
  en: string;
}> = [
  {
    code: "organization_email_invalid",
    control: "send",
    id: "Alamat email belum benar. Periksa lagi penulisannya.",
    en: "The email address is not correct yet. Check the spelling again.",
  },
  {
    code: "organization_email_free_domain",
    control: "send",
    id: "Pakai email dengan domain organisasi Anda, bukan email pribadi seperti Gmail atau email sementara.",
    en: "Use an email with your organization's domain, not a personal email such as Gmail or a temporary email.",
  },
  {
    code: "organization_email_daily_limit",
    control: "send",
    id: "Batas pengiriman kode hari ini sudah tercapai. Coba lagi besok.",
    en: "Today's limit for sending codes has been reached. Try again tomorrow.",
  },
  {
    code: "organization_email_code_expired",
    control: "confirm",
    id: "Kode sudah kedaluwarsa. Minta kode baru.",
    en: "The code has expired. Request a new code.",
  },
  {
    code: "organization_email_code_locked",
    control: "confirm",
    id: "Kode salah 5 kali. Minta kode baru.",
    en: "The code was wrong 5 times. Request a new code.",
  },
  {
    code: "organization_email_no_code",
    control: "confirm",
    id: "Belum ada kode yang aktif. Minta kode terlebih dahulu.",
    en: "There is no active code yet. Request a code first.",
  },
  {
    code: "organization_email_taken",
    control: "confirm",
    id: "Email ini sudah dipakai akun lain. Satu email organisasi hanya untuk satu akun.",
    en: "This email is already used by another account. One organization email is for one account only.",
  },
  {
    code: "organization_email_resend_too_soon",
    control: "send",
    details: { retryAfterSeconds: 1 },
    id: "Tunggu 1 detik sebelum meminta kode baru.",
    en: "Wait 1 second before you request a new code.",
  },
  {
    code: "organization_email_resend_too_soon",
    control: "send",
    details: { retryAfterSeconds: 9 },
    id: "Tunggu 9 detik sebelum meminta kode baru.",
    en: "Wait 9 seconds before you request a new code.",
  },
  {
    code: "organization_email_code_invalid",
    control: "confirm",
    details: { attemptsLeft: 3 },
    id: "Kode tidak cocok. Sisa percobaan: 3.",
    en: "The code does not match. Attempts left: 3.",
  },
  {
    code: "unmapped_refusal_code",
    control: "confirm",
    id: "Kode belum dapat dicocokkan. Coba lagi beberapa saat.",
    en: "The code cannot be checked right now. Try again in a moment.",
  },
  {
    code: "unmapped_refusal_code",
    control: "send",
    id: "Kode belum dapat dikirim. Coba lagi beberapa saat.",
    en: "The code cannot be sent right now. Try again in a moment.",
  },
];

const EMAIL_FIELD_NAMES = {
  id: { send: "Kirim kode", confirm: "Cocokkan" },
  en: { send: "Send code", confirm: "Confirm" },
} as const;

describe.each(["id", "en"] as const)("every refusal in both languages, %s", (language) => {
  it.each(EMAIL_REFUSAL_ROWS)("shows the sentence of $code after $control", async (row) => {
    const answer = refusal(422, row.code, "raw server text", row.details);
    answerFor[CODE_URL] = row.control === "send" ? answer : sentCode;
    answerFor[CONFIRM_URL] = answer;
    render(
      <LanguageProvider language={language}>
        <UIPrimitivesProvider>
          <OrganizationEmailField expectedUserId="user-42" />
        </UIPrimitivesProvider>
      </LanguageProvider>,
    );
    fireEvent.change(document.getElementById("organization-email")!, {
      target: { value: ADDRESS },
    });
    fireEvent.click(screen.getByRole("button", { name: EMAIL_FIELD_NAMES[language].send }));

    if (row.control === "confirm") {
      fireEvent.change(await screen.findByLabelText(/^(Kode 6 angka|6-digit code)/), {
        target: { value: "123456" },
      });
      fireEvent.click(screen.getByRole("button", { name: EMAIL_FIELD_NAMES[language].confirm }));
    }

    expect(await screen.findByText(row[language])).toBeTruthy();
    expect(screen.queryByText("raw server text")).toBeNull();
  });
});

describe("a refusal that any route can send, on the email field", () => {
  it("is said in English", async () => {
    answerFor[CODE_URL] = refusal(401, "unauthenticated", "raw server text");
    renderEnglishField();

    sendEnglishCode();

    expect(
      await screen.findByText("Your session has ended. Sign in again, then try again."),
    ).toBeTruthy();
  });
});
