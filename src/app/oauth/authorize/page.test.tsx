// @vitest-environment jsdom

import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { LanguageProvider } from "@/components/language/language-context";
import { PageTransitionProvider } from "@/components/ui/page-transition";
import { UIPrimitivesProvider } from "@/components/ui/primitives";
import type { AppLanguage } from "@/lib/language/app-languages";
import { wordsIn } from "@/lib/language/words";
import { CONNECTED_APP_WORDS } from "@/lib/language/words/connected-app-words";
import { logger } from "@/lib/logger";
import { CONNECTED_APP_CLIENTS } from "@/server/connected-apps/connected-app-clients";
import { readRequestLanguage } from "@/server/language/request-language";

const {
  getCurrentSession,
  managesAnInstitution,
  readConnectionEndedByReuse,
  signIn,
  signOut,
  redirect,
  assign,
} = vi.hoisted(() => ({
  getCurrentSession: vi.fn(),
  readConnectionEndedByReuse: vi.fn(),
  managesAnInstitution: vi.fn(),
  signIn: vi.fn(),
  signOut: vi.fn(),
  redirect: vi.fn((address: string): never => {
    throw Object.assign(new Error("NEXT_REDIRECT"), { address });
  }),
  assign: vi.fn(),
}));

vi.mock("@/server/institution-workspace/managed-institution-check", () => ({
  managesAnInstitution,
}));

vi.mock("@/server/connected-apps/connected-app-list-service", () => ({
  readConnectionEndedByReuse,
}));

vi.mock("next/navigation", () => ({
  redirect,
  usePathname: () => "/oauth/authorize",
  useRouter: () => ({ refresh: vi.fn() }),
}));
vi.mock("next-auth/react", () => ({ signIn, signOut }));
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
// The pages render in jsdom, which the server-only guard reads as a browser.
vi.mock("@/server/runtime/assert-server-only", () => ({ assertServerOnly: vi.fn() }));
vi.mock("@/server/auth/session", () => ({ getCurrentSession }));
vi.mock("@/server/auth/auth.config", () => ({
  isEmailAuthConfigured: true,
  isGoogleAuthConfigured: true,
}));
vi.mock("@/server/auth/oauth-identity-carrier", () => ({
  verifyGoogleIdentityCarrier: () => null,
}));
vi.mock("@/server/invitations/invite-resolution", () => ({
  resolveClaimInviteEmailByToken: vi.fn(),
}));
vi.mock("@/server/db/client", () => ({ getDb: () => ({}) }));
vi.mock("@/config/env.server", () => ({
  serverEnv: { authUrl: "https://lombakita.local", appBaseUrl: "https://lombakita.local" },
}));

import LoginPage from "@/app/auth/login/page";
import { OAuthRolePicker } from "@/components/auth/oauth-role-picker";
import AuthorizePage, { generateMetadata } from "./page";

const CLIENT = CONNECTED_APP_CLIENTS[0]!;
const CHALLENGE = "c".repeat(43);
const EMAIL = "andi.saputra@example.test";
// Longer than the 512 characters a return address was once cut at.
const STATE = `state&#+ é 漢 ${"s".repeat(700)}`;

const REQUEST = {
  response_type: "code",
  client_id: CLIENT.clientId,
  redirect_uri: CLIENT.redirectUri,
  code_challenge: CHALLENGE,
  code_challenge_method: "S256",
  state: STATE,
};

type Query = Record<string, string | string[] | undefined>;

const propsOf = (query: Query) => ({ searchParams: Promise.resolve(query) });

const pathOf = (query: Record<string, string>): string =>
  `/oauth/authorize?${new URLSearchParams(query).toString()}`;

const signedIn = (user: Record<string, unknown> = {}) => ({
  user: { id: "user-1", role: "candidate", email: EMAIL, signedInAtMs: 1_700_000_000_000, ...user },
});

const redirectedTo = async (query: Query): Promise<string> => {
  const thrown = await AuthorizePage(propsOf(query)).then(
    () => null,
    (error: { address: string }) => error.address,
  );
  if (thrown === null) throw new Error("The page did not redirect");
  return thrown;
};

const inProviders = (page: React.ReactNode, language: AppLanguage = "id") => (
  <LanguageProvider language={language}>
    <UIPrimitivesProvider>
      <PageTransitionProvider>{page}</PageTransitionProvider>
    </UIPrimitivesProvider>
  </LanguageProvider>
);

const renderPage = async (query: Query, language: AppLanguage = "id") => {
  vi.mocked(readRequestLanguage).mockResolvedValue(language);
  const page = await AuthorizePage(propsOf(query));
  return render(inProviders(page, language));
};

const headingText = (): string | null => screen.getByRole("heading", { level: 1 }).textContent;

beforeEach(() => {
  vi.clearAllMocks();
  window.sessionStorage.clear();
  vi.mocked(readRequestLanguage).mockResolvedValue("id");
  vi.spyOn(logger, "warn").mockImplementation(() => {});
  getCurrentSession.mockResolvedValue(signedIn());
  managesAnInstitution.mockResolvedValue(false);
  readConnectionEndedByReuse.mockResolvedValue(null);
});

describe("a refused client or redirect address", () => {
  it.each([
    ["another client", { client_id: "https://evil.example/app" }, "client_id", null],
    ["another redirect address", { redirect_uri: "https://evil.example/cb" }, "redirect_uri", null],
    [
      "the client given twice",
      { client_id: [CLIENT.clientId, CLIENT.clientId] },
      "client_id",
      new URL(CLIENT.clientId).pathname,
    ],
    [
      "the redirect address given twice",
      { redirect_uri: [CLIENT.redirectUri, CLIENT.redirectUri] },
      "redirect_uri",
      null,
    ],
  ])("shows the error page for %s and sends nothing back", async (_case, change, ...logged) => {
    const [failedCheck, clientDocument] = logged;
    await renderPage({ ...REQUEST, ...change });

    expect(headingText()).toBe("Aplikasi ini tidak dapat dihubungkan");
    expect(
      screen.getByText(
        "Permintaan ini tidak berasal dari aplikasi yang didukung Lombakita. Tidak ada akses yang diberikan.",
      ),
    ).toBeTruthy();
    expect(screen.queryByRole("link")).toBeNull();
    expect(redirect).not.toHaveBeenCalled();
    expect(getCurrentSession).not.toHaveBeenCalled();
    expect(logger.warn).toHaveBeenCalledWith("connected_apps.authorize_address_refused", {
      failedCheck,
      host: expect.any(String),
      clientDocument,
    });
  });

  it("logs the host of the refused address and nothing else of the request", async () => {
    await renderPage({ ...REQUEST, client_id: "https://evil.example:8443/app/secret-path?k=v" });

    expect(vi.mocked(logger.warn).mock.calls).toEqual([
      [
        "connected_apps.authorize_address_refused",
        { failedCheck: "client_id", host: "evil.example:8443", clientDocument: null },
      ],
    ]);
  });
});

describe("a request that fails another check", () => {
  it("goes back to the fixed redirect address before sign-in", async () => {
    getCurrentSession.mockResolvedValue(null);

    const address = new URL(await redirectedTo({ ...REQUEST, response_type: "token" }));

    expect(`${address.origin}${address.pathname}`).toBe(CLIENT.redirectUri);
    expect(Object.fromEntries(address.searchParams)).toEqual({
      error: "unsupported_response_type",
      state: STATE,
      iss: "https://lombakita.local",
    });
    expect(getCurrentSession).not.toHaveBeenCalled();
  });
});

describe("who is asked to consent", () => {
  it("fails, and sends nothing anywhere, when the account cannot be read", async () => {
    getCurrentSession.mockResolvedValue(
      signedIn({ role: undefined, accountStateUnavailable: true }),
    );

    await expect(AuthorizePage(propsOf(REQUEST))).rejects.toMatchObject({
      code: "account_state_unavailable",
    });
    expect(redirect).not.toHaveBeenCalled();
  });

  it("sends a signed-out person to sign in with the whole request", async () => {
    getCurrentSession.mockResolvedValue(null);

    const address = await redirectedTo(REQUEST);

    expect(address).toBe(`/auth/login?callbackUrl=${encodeURIComponent(pathOf(REQUEST))}`);
  });

  it.each([
    ["a session without its sign-in time", { signedInAtMs: undefined }],
    ["an account with no role", { role: undefined }],
  ])("sends %s to sign in again", async (_case, user) => {
    getCurrentSession.mockResolvedValue(signedIn(user));

    const address = await redirectedTo(REQUEST);

    expect(address).toBe(`/auth/login?callbackUrl=${encodeURIComponent(pathOf(REQUEST))}`);
  });

  it("sends a suspended account to the suspended page", async () => {
    getCurrentSession.mockResolvedValue(signedIn({ suspendedAt: "2026-01-01T00:00:00Z" }));

    expect(await redirectedTo(REQUEST)).toBe("/suspended");
  });

  it.each(["platform_ops", "finance_ops", "reviewer_or_judge"])(
    "tells a %s account that it cannot connect an app",
    async (role) => {
      getCurrentSession.mockResolvedValue(signedIn({ role }));

      await renderPage(REQUEST);

      expect(headingText()).toBe("Akun tim Lombakita tidak dapat dihubungkan ke aplikasi luar.");
      expect(screen.queryByRole("button", { name: "Izinkan" })).toBeNull();
      fireEvent.click(screen.getByRole("button", { name: "Ganti akun" }));
      expect(signOut).toHaveBeenCalledWith({ callbackUrl: pathOf(REQUEST) });
    },
  );
});

const CANDIDATE_WORDS = {
  id: {
    permission:
      "melihat lomba yang Anda simpan, pendaftaran dan tim Anda, undangan dan tawaran menjadi kapten yang belum Anda jawab, nama dokumen yang diminta, serta status dan batas waktu karya, dokumen, dan pembayaran Anda",
    limit: "menjawab undangan, mengunggah berkas, atau membatalkan pendaftaran Anda",
    note:
      "Jika Anda mengizinkan Claude melihat lomba tersimpan dan pendaftaran Anda, data itu, " +
      "undangan dan tawaran menjadi kapten yang belum Anda jawab, nama dokumen yang diminta, " +
      "serta status karya, dokumen, dan pembayaran Anda dikirim ke Anthropic. Ini juga berlaku " +
      "jika Anda belum berusia 18 tahun.",
  },
  en: {
    permission:
      "see the competitions you saved, your registrations and teams, the invitations and offers to become captain you have not answered, the names of the documents asked for, and the status and last dates of your submissions, documents and payments",
    limit: "answer invitations, upload files or cancel your registration",
    note:
      "If you let Claude see your saved competitions and registrations, that data, the " +
      "invitations and offers to become captain you have not answered, the names of the " +
      "documents asked for and the status of your submissions, documents and payments are sent " +
      "to Anthropic. This also applies if you are under 18.",
  },
} as const;

describe("the consent", () => {
  it.each([
    [
      "id" as const,
      "Hubungkan Claude ke Lombakita",
      `Claude (claude.ai) meminta akses ke akun ${EMAIL}.`,
      "Claude dapat:",
      "membaca keterangan, cara mendaftar, link pendaftaran, kontak panitia, dan poster info lomba",
      "Claude tidak dapat:",
      ["melihat password Anda", "mendaftar lomba atau membayar atas nama Anda"],
      "Kebijakan privasi",
      "Tolak",
      [
        "Yang dibaca Claude diproses oleh Anthropic. Anda dapat memutuskan hubungan kapan saja " +
          "di menu akun, Aplikasi terhubung. Kebijakan privasi",
        "Lanjutkan hanya jika Anda sendiri yang baru menekan Connect di Claude.",
        "Bukan akun Anda? Ganti akun",
      ],
    ],
    [
      "en" as const,
      "Connect Claude to Lombakita",
      `Claude (claude.ai) is asking for access to the account ${EMAIL}.`,
      "Claude can:",
      "read the description, how to register, the registration link, the organizer's contacts and the posters of reposted competitions",
      "Claude cannot:",
      ["see your password", "register for a competition or pay for you"],
      "Privacy policy",
      "Decline",
      [
        "What Claude reads is processed by Anthropic. You can disconnect at any time in the " +
          "account menu, under Connected apps. Privacy policy",
        "Continue only if you just pressed Connect in Claude yourself.",
        "Not your account? Switch account",
      ],
    ],
  ])(
    "reads in %s",
    async (language, heading, access, can, permission, cannot, limits, privacy, decline, notes) => {
      const { container } = await renderPage(REQUEST, language);

      expect(headingText()).toBe(heading);
      expect(container.querySelector(".consent-account")?.textContent).toBe(access);
      const listHeadings = screen.getAllByRole("heading", { level: 2 });
      expect(listHeadings.map((entry) => entry.textContent)).toEqual([can, cannot]);
      const candidate = CANDIDATE_WORDS[language];
      const boxes = screen.getAllByRole("checkbox") as HTMLInputElement[];
      expect(boxes.map((box) => box.closest("label")?.textContent)).toEqual([
        permission,
        candidate.permission,
      ]);
      expect(boxes.map((box) => box.checked)).toEqual([true, true]);
      const rows = screen.getAllByRole("listitem");
      expect(rows.map((row) => row.textContent)).toEqual([...limits, candidate.limit]);
      expect(screen.getByRole("link", { name: privacy }).getAttribute("href")).toBe(
        "/kebijakan-privasi",
      );
      expect(screen.getByRole("link", { name: decline })).toBeTruthy();
      const sentences = [...container.querySelectorAll(".consent-note, .consent-switch")];
      expect(sentences.map((sentence) => sentence.textContent)).toEqual([candidate.note, ...notes]);
    },
  );

  it.each([
    [
      "id" as const,
      "melihat lomba yang Anda kelola, termasuk draf, serta nama peserta dan tim, jumlah anggota tim, waktu dan status pendaftaran, dan status karya dan berkasnya",
      "menerbitkan, mengubah, atau membatalkan lomba Anda",
      "Jika Claude boleh melihat lomba yang Anda kelola, pemilik setiap institusi yang Anda kelola, sekarang atau nanti, melihat bahwa Claude terhubung ke akun Anda, tetapi tidak melihat apa yang dibaca Claude.",
    ],
    [
      "en" as const,
      "see the competitions you manage, drafts included, and the names of participants and teams, team sizes, the time and status of their registration, and the status of their submissions and files",
      "publish, change or cancel your competitions",
      "If Claude may see the competitions you manage, the owners of each institution you manage, now or later, see that Claude is connected to your account, but not what Claude reads.",
    ],
  ])(
    "offers the organizer box ticked to an institution account, in %s",
    async (language, permission, limit, ownersSee) => {
      managesAnInstitution.mockResolvedValue(true);

      const { container } = await renderPage(REQUEST, language);

      const boxes = screen.getAllByRole("checkbox") as HTMLInputElement[];
      expect(boxes).toHaveLength(3);
      expect(boxes[1]!.closest("label")?.textContent).toBe(permission);
      expect(boxes.map((box) => box.checked)).toEqual([true, true, true]);
      const rows = screen.getAllByRole("listitem");
      expect(rows.map((row) => row.textContent)).toContain(limit);
      expect(rows).toHaveLength(4);
      expect(managesAnInstitution).toHaveBeenCalledWith("user-1");
      const note = screen.getByText(ownersSee);
      expect(note.className).toBe("consent-note");
      expect(note.previousElementSibling).toBe(rows.at(-1)!.closest("section"));
      expect(container.querySelectorAll(".consent-note")[0]).toBe(note);
    },
  );

  describe.each(["id", "en"] as const)("the candidate view permission, in %s", (language) => {
    const words = CANDIDATE_WORDS[language];
    const shared = wordsIn(CONNECTED_APP_WORDS, language).consent;

    it("is one of two boxes of an account without an institution, with its limit and note", async () => {
      await renderPage(REQUEST, language);

      expect(screen.getAllByRole("checkbox")).toHaveLength(2);
      expect(screen.getAllByRole("listitem").at(-1)!.textContent).toBe(words.limit);
      const note = screen.getByText(words.note);
      expect(note.className).toBe("consent-note");
      expect(note.nextElementSibling?.textContent).toContain(shared.processedLine);
      expect(screen.queryByText(shared.ownersSeeConnection)).toBeNull();
      expect(screen.queryByText(shared.noPermissionForAccount)).toBeNull();
    });

    it("is not named for an app that asks for the reposts alone", async () => {
      await renderPage({ ...REQUEST, scope: "repost_details" }, language);

      expect(screen.getAllByRole("checkbox")).toHaveLength(1);
      expect(screen.queryByText(words.limit)).toBeNull();
      expect(screen.queryByText(words.note)).toBeNull();
    });
  });

  const SAVE_WORDS = {
    id: {
      permission: "menyimpan lomba ke daftar lomba tersimpan Anda dan menghapusnya dari daftar itu",
      note: "Izin menyimpan lomba tidak dicentang dari awal. Untuk lomba yang disimpan Claude, Anda mendapat pengingat lewat email dan kotak masuk sebelum batas waktu yang belum lewat, sama seperti saat Anda menyimpannya sendiri.",
      allow: "Izinkan",
    },
    en: {
      permission: "save competitions to your list of saved competitions and remove them from it",
      note: "The permission to save competitions starts unticked. For a competition Claude saves, you get reminders by email and in your inbox before the deadlines that are still ahead, the same as when you save it yourself.",
      allow: "Allow",
    },
  } as const;

  describe.each(["id", "en"] as const)("the save permission, in %s", (language) => {
    const words = SAVE_WORDS[language];

    it("is an empty box with its note, and a press without a tick leaves it out", async () => {
      const fetchMock = vi.fn(async () => Response.json({ redirectTo: CLIENT.redirectUri }));
      vi.stubGlobal("fetch", fetchMock);
      vi.stubGlobal("location", { ...window.location, assign });

      try {
        await renderPage({ ...REQUEST, scope: "repost_details candidate_saves" }, language);
        const boxes = screen.getAllByRole("checkbox") as HTMLInputElement[];
        const note = screen.getByText(words.note);

        expect(boxes.map((box) => box.checked)).toEqual([true, false]);
        expect(boxes[1]!.closest("label")?.textContent).toBe(words.permission);
        expect(boxes[1]!.getAttribute("aria-describedby")).toBe(note.id);

        fireEvent.click(screen.getByRole("button", { name: words.allow }));
        await vi.waitFor(() => expect(assign).toHaveBeenCalled());

        const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
        expect(JSON.parse(init.body as string).scopes).toEqual(["repost_details"]);
      } finally {
        vi.unstubAllGlobals();
      }
    });

    it("has no note in a request without it", async () => {
      await renderPage({ ...REQUEST, scope: "repost_details candidate_view" }, language);

      expect(screen.getAllByRole("checkbox")).toHaveLength(2);
      expect(screen.queryByText(words.note)).toBeNull();
      expect(screen.queryByText(words.permission)).toBeNull();
    });
  });

  const ALL_SCOPES = "repost_details competitions_view competitions_draft";

  const DRAFT_WORDS = {
    id: {
      permission:
        "membuat draf lomba di institusi yang Anda kelola, serta mengisi dan mengubah lomba yang masih berupa draf",
      note:
        "Izin membuat dan mengubah draf tidak dicentang dari awal. Centang sendiri jika Anda ingin Claude menulis draf. " +
        "Izin membuat dan mengubah draf hanya dapat diberikan bersama izin melihat lomba yang Anda kelola.",
      cannotPublish:
        "menerbitkan, membatalkan, atau menghapus lomba Anda, menentukan biaya pendaftaran, atau mengubah lomba yang sudah tayang",
      cannotChange: "menerbitkan, mengubah, atau membatalkan lomba Anda",
    },
    en: {
      permission:
        "create competition drafts in the institutions you manage, and fill in and change competitions that are still drafts",
      note:
        "The permission to create and change drafts starts unticked. Tick it yourself if you want Claude to write drafts. " +
        "The permission to create and change drafts can only be given together with the permission to see the competitions you manage.",
      cannotPublish:
        "publish, cancel or delete your competitions, set a registration fee, or change a competition that is already published",
      cannotChange: "publish, change or cancel your competitions",
    },
  } as const;

  const limitTexts = (): (string | null)[] =>
    screen.getAllByRole("listitem").map((row) => row.textContent);

  describe.each(["id", "en"] as const)("the draft permission, in %s", (language) => {
    const words = DRAFT_WORDS[language];

    it("is a third, empty box with its note and the longer limit", async () => {
      managesAnInstitution.mockResolvedValue(true);

      const { container } = await renderPage({ ...REQUEST, scope: ALL_SCOPES }, language);

      const boxes = screen.getAllByRole("checkbox") as HTMLInputElement[];
      expect(boxes.map((box) => box.checked)).toEqual([true, true, false]);
      expect(boxes[2]!.closest("label")?.textContent).toBe(words.permission);
      const note = container.querySelector(".consent-note")!;
      expect(note.textContent).toBe(words.note);
      expect(note.previousElementSibling?.contains(boxes[2]!)).toBe(true);
      expect(boxes[2]!.getAttribute("aria-describedby")).toBe(note.id);
      expect(limitTexts()).toContain(words.cannotPublish);
      expect(limitTexts()).not.toContain(words.cannotChange);
    });

    it("is not named for an app that asks to see competitions alone", async () => {
      managesAnInstitution.mockResolvedValue(true);

      await renderPage({ ...REQUEST, scope: "competitions_view" }, language);

      expect(screen.getAllByRole("checkbox")).toHaveLength(1);
      expect(limitTexts()).toContain(words.cannotChange);
      expect(screen.queryByText(words.note)).toBeNull();
    });

    it("is not offered to an account without an institution", async () => {
      await renderPage({ ...REQUEST, scope: ALL_SCOPES }, language);

      expect(screen.getAllByRole("checkbox")).toHaveLength(1);
      expect(limitTexts()).not.toContain(words.cannotPublish);
      expect(limitTexts()).not.toContain(words.cannotChange);
      expect(screen.queryByText(words.note)).toBeNull();
    });
  });

  it.each([
    [
      "id" as const,
      "Hanya pemilik atau staf aktif sebuah institusi yang dapat memberi izin ini.",
      "Kembali ke Claude",
      "Izinkan",
    ],
    [
      "en" as const,
      "Only an active owner or staff member of an institution can give this permission.",
      "Back to Claude",
      "Allow",
    ],
  ])(
    "shows the way back and no form when nothing can be offered, in %s",
    async (language, text, back, allow) => {
      await renderPage({ ...REQUEST, scope: "competitions_view" }, language);

      expect(screen.getByText(text)).toBeTruthy();
      const address = new URL(screen.getByRole("link", { name: back }).getAttribute("href")!);
      expect(address.searchParams.get("error")).toBe("access_denied");
      expect(screen.queryByRole("button", { name: allow })).toBeNull();
      expect(screen.queryAllByRole("checkbox")).toEqual([]);
      expect(screen.queryAllByRole("listitem")).toEqual([]);
    },
  );

  it("builds the refusal address on the server, with the state letter for letter", async () => {
    await renderPage(REQUEST);

    const link = screen.getByRole("link", { name: "Tolak" });
    const address = new URL(link.getAttribute("href")!);
    expect(`${address.origin}${address.pathname}`).toBe(CLIENT.redirectUri);
    expect(Object.fromEntries(address.searchParams)).toEqual({
      error: "access_denied",
      state: STATE,
      iss: "https://lombakita.local",
    });
  });

  it("is not indexed and sends no referrer", async () => {
    const metadata = await generateMetadata(propsOf(REQUEST));

    expect(metadata).toEqual({
      title: "Hubungkan Claude ke Lombakita",
      robots: { index: false, follow: false },
      referrer: "no-referrer",
    });
  });
});

describe("a connection that we ended", () => {
  it.each([
    [
      "id" as const,
      "Kami memutuskan hubungan Claude pada 20 Nov 2026 karena kunci akses yang sama dipakai " +
        "dua kali, jadi tekan Izinkan jika Anda ingin menghubungkannya lagi.",
    ],
    [
      "en" as const,
      "We ended Claude's connection on 20 Nov 2026 because the same access key was used twice, " +
        "so press Allow if you want to connect it again.",
    ],
  ])("says in %s that we ended the connection", async (language, sentence) => {
    readConnectionEndedByReuse.mockResolvedValue(new Date("2026-11-20T05:00:00.000Z"));

    await renderPage(REQUEST, language);

    expect(screen.getByRole("status").textContent).toBe(sentence);
    expect(readConnectionEndedByReuse).toHaveBeenCalledWith("user-1", CLIENT.clientId);
  });

  it("says nothing when there is nothing to say", async () => {
    await renderPage(REQUEST);

    expect(screen.queryByRole("status")).toBeNull();
  });

  it("says nothing when nothing can be offered", async () => {
    readConnectionEndedByReuse.mockResolvedValue(new Date("2026-11-20T05:00:00.000Z"));

    await renderPage({ ...REQUEST, scope: "competitions_view" });

    expect(screen.queryByRole("status")).toBeNull();
    expect(readConnectionEndedByReuse).not.toHaveBeenCalled();
  });
});

const RINA_ANSWERS: Record<string, unknown> = {
  "/api/v1/auth/register": { email: EMAIL },
  "/api/v1/auth/register/verify": {},
};

const stubAuthApi = (identifyState: "verified" | "none") => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) =>
      Response.json(url === "/api/v1/auth/identify" ? { state: identifyState } : RINA_ANSWERS[url]),
    ),
  );
  vi.stubGlobal("location", { ...window.location, assign });
  signIn.mockImplementation(async (_provider: string, options: { callbackUrl: string }) => ({
    ok: true,
    url: options.callbackUrl,
  }));
};

// The sign-in page, reached through the address the authorize page redirected to.
const openSignInFromConsent = async (language: AppLanguage) => {
  vi.mocked(readRequestLanguage).mockResolvedValue(language);
  getCurrentSession.mockResolvedValue(null);
  const loginAddress = new URL(await redirectedTo(REQUEST), "https://lombakita.local");
  const searchParams = Promise.resolve(Object.fromEntries(loginAddress.searchParams));
  const page = await LoginPage({ searchParams });
  return render(inProviders(page, language));
};

const typeInto = (label: RegExp, value: string) => {
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
};

const WORDS = {
  id: {
    email: /Lanjut dengan email/,
    google: /Lanjut dengan Google/,
    next: "Lanjut",
    confirm: /^Konfirmasi password/,
    name: /^Nama lengkap/,
    phone: /^Nomor telepon/,
    status: /^Status saat ini/,
    student: "Mahasiswa",
    birth: /^Tanggal lahir/,
    finish: "Selesai",
    code: /^Kode verifikasi/,
    verify: "Verifikasi",
  },
  en: {
    email: /Continue with email/,
    google: /Continue with Google/,
    next: "Continue",
    confirm: /^Confirm password/,
    name: /^Full name/,
    phone: /^Phone number/,
    status: /^Current status/,
    student: "University student",
    birth: /^Date of birth/,
    finish: "Finish",
    code: /^Verification code/,
    verify: "Verify",
  },
} as const;

const fillDetails = (words: (typeof WORDS)[AppLanguage]) => {
  typeInto(words.phone, "081234567890");
  fireEvent.click(screen.getByRole("combobox", { name: words.status }));
  fireEvent.click(screen.getByRole("option", { name: words.student }));
  typeInto(words.birth, "2000-01-31");
  fireEvent.click(screen.getByRole("button", { name: words.finish }));
};

const submitEmail = (words: (typeof WORDS)[AppLanguage]) => {
  fireEvent.click(screen.getByRole("button", { name: words.email }));
  typeInto(/^Email/, EMAIL);
  typeInto(/^Password/, "owner-pass-2");
  fireEvent.click(screen.getByRole("button", { name: words.next }));
};

describe.each(["id", "en"] as const)("the way back to the consent in %s", (language) => {
  const words = WORDS[language];
  const consentPath = pathOf(REQUEST);

  it("comes back after a sign-in with a password", async () => {
    stubAuthApi("verified");
    await openSignInFromConsent(language);

    submitEmail(words);

    await vi.waitFor(() => expect(assign).toHaveBeenCalledWith(consentPath));
    expect(signIn).toHaveBeenCalledWith(
      "credentials",
      expect.objectContaining({ callbackUrl: consentPath }),
    );
    vi.unstubAllGlobals();
  });

  it("comes back after a sign-up by email", async () => {
    stubAuthApi("none");
    await openSignInFromConsent(language);

    submitEmail(words);
    await screen.findByLabelText(words.confirm);
    typeInto(words.confirm, "owner-pass-2");
    fireEvent.click(screen.getByRole("button", { name: words.next }));
    await screen.findByLabelText(words.phone);
    typeInto(words.name, "Andi Saputra");
    fillDetails(words);
    await screen.findByLabelText(words.code);
    typeInto(words.code, "123456");
    fireEvent.click(screen.getByRole("button", { name: words.verify }));

    await vi.waitFor(() => expect(assign).toHaveBeenCalledWith(consentPath));
    vi.unstubAllGlobals();
  });

  it("comes back after a sign-up by Google", async () => {
    stubAuthApi("none");
    const signInPage = await openSignInFromConsent(language);

    fireEvent.click(screen.getByRole("button", { name: words.google }));
    expect(signIn).toHaveBeenCalledWith("google", { callbackUrl: consentPath });
    signInPage.unmount();
    // Google sends the person back to the details form, in the same tab.
    render(
      inProviders(
        <OAuthRolePicker carrier="carrier.signature" email={EMAIL} name="Andi Saputra" />,
        language,
      ),
    );
    fillDetails(words);

    await vi.waitFor(() => expect(assign).toHaveBeenCalledWith(consentPath));
    vi.unstubAllGlobals();
  });
});
