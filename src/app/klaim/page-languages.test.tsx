// @vitest-environment node
//
// The claim page asked in English. The page runs with its guard, and only the services it reads are
// doubles.

import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { LanguageChangeQuestionProvider } from "@/components/language/language-change-question";
import { LanguageProvider } from "@/components/language/language-context";
import { PageTransitionProvider } from "@/components/ui/page-transition";
import { UIPrimitivesProvider } from "@/components/ui/primitives";
import type { AppLanguage } from "@/lib/language/app-languages";
import { loadingNamePairOf } from "@/lib/language/words/ui-words";
import { readRequestLanguage } from "@/server/language/request-language";
import { RepostError } from "@/server/reposts/repost-error";

const mocks = vi.hoisted(() => ({
  session: vi.fn(),
  assertAccountMayActOnReposts: vi.fn(),
  readClaimPageState: vi.fn(),
}));

vi.mock("@/server/auth/session", () => ({ getCurrentSession: mocks.session }));
vi.mock("next/navigation", () => ({
  redirect: vi.fn(),
  notFound: vi.fn(),
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
  usePathname: () => "/klaim/competition-1",
}));
vi.mock("@/server/db/client", () => ({ getDb: vi.fn(() => ({})) }));
vi.mock("@/config/site-url", () => ({
  absoluteSiteUrl: (path: string) => `https://lombakita.test${path}`,
}));
vi.mock("@/server/reposts/repost-manual-mutation", () => ({
  assertAccountMayActOnReposts: mocks.assertAccountMayActOnReposts,
}));
vi.mock("@/server/reposts/repost-claim-service", () => ({
  CLAIM_DOCUMENT_RULES: { maxDocuments: 3, maxBytes: 10 * 1024 * 1024, mimeTypes: [] },
  readClaimPageState: mocks.readClaimPageState,
}));

import RepostClaimPage from "./[competitionId]/page";
import RepostClaimLoading from "./[competitionId]/loading";

const COMPETITION_ID = "11111111-1111-4111-8111-111111111111";
const REFUSAL = "Konfirmasi email Anda dulu sebelum menambahkan lomba.";

const drawPage = async (language: AppLanguage): Promise<string> => {
  vi.mocked(readRequestLanguage).mockResolvedValue(language);
  const page = await RepostClaimPage({
    params: Promise.resolve({ competitionId: COMPETITION_ID }),
  });
  return renderToStaticMarkup(
    <LanguageProvider language={language}>
      <UIPrimitivesProvider>
        <LanguageChangeQuestionProvider>
          <PageTransitionProvider>{page}</PageTransitionProvider>
        </LanguageChangeQuestionProvider>
      </UIPrimitivesProvider>
    </LanguageProvider>,
  );
};

const refuseAccount = () =>
  mocks.assertAccountMayActOnReposts.mockRejectedValue(
    new RepostError("repost_email_not_confirmed", 403, REFUSAL),
  );

beforeEach(() => {
  vi.clearAllMocks();
  mocks.session.mockResolvedValue({ user: { id: "claimant-1", role: "candidate" } });
  mocks.assertAccountMayActOnReposts.mockResolvedValue(undefined);
  mocks.readClaimPageState.mockResolvedValue({
    title: "Lomba Uji Klaim",
    offersOrganizationEmail: false,
    offersInstagramBio: false,
    targets: [],
    repostPath: "/competitions/lombakita/lomba-uji",
    openClaim: null,
  });
});

describe("the claim page in English", () => {
  it("heads the form with its English name and the title as typed", async () => {
    const markup = await drawPage("en");

    expect(markup).toContain("<h1>This is my competition</h1>");
    expect(markup).toContain('<p class="page-heading-description">Lomba Uji Klaim</p>');
    expect(markup).toContain("What would you like to do?");
  });

  it("says the refusal in English and links the English competition list", async () => {
    refuseAccount();

    const markup = await drawPage("en");

    expect(markup).toContain("<h1>This is my competition</h1>");
    expect(markup).toContain("Confirm your email first before you add a competition.");
    expect(markup).toContain('href="/en/competitions"');
    expect(markup).toContain("See the competition list");
  });

  it("reads as before for a refused account in Indonesian", async () => {
    refuseAccount();

    const markup = await drawPage("id");

    expect(markup).toContain("<h1>Ini lomba saya</h1>");
    expect(markup).toContain('href="/competitions"');
    expect(markup).toContain("Lihat daftar lomba");
  });
});

describe("the loading name of the claim page", () => {
  it("holds both languages", () => {
    expect(RepostClaimLoading().props.label).toEqual(loadingNamePairOf("repostClaim"));
    expect(loadingNamePairOf("repostClaim")).toEqual({
      id: "Memuat klaim Anda",
      en: "Loading the claim page",
    });
  });
});

describe("every refusal in both languages", () => {
  // As [language, code, the server's sentence, the sentence shown].
  const EMAIL = "Konfirmasi email Anda dulu sebelum menambahkan lomba.";
  const TRUST = "Akun ini tidak bisa menambahkan lomba.";
  const UNKNOWN = "Kalimat dari server.";
  const CASES = [
    ["id", "repost_email_not_confirmed", EMAIL, EMAIL],
    [
      "en",
      "repost_email_not_confirmed",
      EMAIL,
      "Confirm your email first before you add a competition.",
    ],
    ["id", "host_trust_removed", TRUST, TRUST],
    ["en", "host_trust_removed", TRUST, "This account cannot add competitions."],
    ["id", "a_code_without_a_sentence", UNKNOWN, UNKNOWN],
    ["en", "a_code_without_a_sentence", UNKNOWN, UNKNOWN],
  ] as const;

  it.each(CASES)("says in %s why, for %s", async (language, code, serverSentence, shown) => {
    const refusal = new RepostError(code as RepostError["code"], 403, serverSentence);
    mocks.assertAccountMayActOnReposts.mockRejectedValue(refusal);

    const markup = await drawPage(language);

    expect(markup).toContain(shown);
  });
});
