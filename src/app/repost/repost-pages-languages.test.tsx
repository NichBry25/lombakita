// @vitest-environment node
//
// The pages that write and edit a repost, asked in English. Each page runs with its guard, and only
// the services it reads are doubles.

import { beforeEach, describe, expect, it, vi } from "vitest";
import { isValidElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { LanguageProvider } from "@/components/language/language-context";
import { RepostForm } from "@/components/reposts/repost-form";
import { PageHeader } from "@/components/ui";
import { loadingNamePairOf } from "@/lib/language/words/ui-words";
import { readRequestLanguage } from "@/server/language/request-language";
import { RepostError } from "@/server/reposts/repost-error";
import type { RepostRow } from "@/server/reposts/repost-fields";

const mocks = vi.hoisted(() => ({
  session: vi.fn(),
  roleGuard: vi.fn(),
  assertAccountMayActOnReposts: vi.fn(),
  listPostAsWorkspaces: vi.fn(),
  getManualRepostDetail: vi.fn(),
}));

vi.mock("@/server/auth/session", () => ({ getCurrentSession: mocks.session }));
vi.mock("next/navigation", () => ({
  redirect: vi.fn(),
  notFound: vi.fn(),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  usePathname: () => "/repost/baru",
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("@/server/auth/page-guard", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/auth/page-guard")>()),
  requireRolePage: mocks.roleGuard,
}));
vi.mock("@/server/db/client", () => ({ getDb: vi.fn(() => ({})) }));
vi.mock("@/server/reposts/repost-manual-mutation", () => ({
  assertAccountMayActOnReposts: mocks.assertAccountMayActOnReposts,
}));
vi.mock("@/server/reposts/repost-manual-service", () => ({
  listPostAsWorkspaces: mocks.listPostAsWorkspaces,
  getManualRepostDetail: mocks.getManualRepostDetail,
}));

import NewRepostPage from "./baru/page";
import EditManualRepostPage from "./[competitionId]/page";
import NewRepostLoading from "./baru/loading";
import EditPosterLoading from "./[competitionId]/loading";

const COMPETITION_ID = "11111111-1111-4111-8111-111111111111";

const collectElements = (node: ReactNode, found: ReactElement[] = []): ReactElement[] => {
  if (Array.isArray(node)) {
    node.forEach((child) => collectElements(child, found));
    return found;
  }
  if (!isValidElement(node)) return found;
  found.push(node);
  collectElements((node.props as { children?: ReactNode }).children, found);
  return found;
};

const propsOfType = (tree: ReactNode, type: unknown): Record<string, unknown> => {
  const element = collectElements(tree).find((candidate) => candidate.type === type);
  if (!element) throw new Error("The page holds no such element");
  return element.props as Record<string, unknown>;
};

const detailOf = (patch: Partial<RepostRow>) => ({
  repost: { id: COMPETITION_ID, title: "", status: "draft", ...patch } as unknown as RepostRow,
  categories: [],
  contacts: [],
  images: [],
  workspaceDisplayName: "Himpunan Uji",
  isHouseWorkspace: true,
  workerReview: null,
});

const newPageFrom = (cameFrom?: string) =>
  NewRepostPage({
    searchParams: Promise.resolve(cameFrom === undefined ? {} : { dari: cameFrom }),
  });

const editPage = () =>
  EditManualRepostPage({ params: Promise.resolve({ competitionId: COMPETITION_ID }) });

const drawInEnglish = async (page: Promise<ReactNode>): Promise<string> =>
  renderToStaticMarkup(<LanguageProvider language="en">{await page}</LanguageProvider>);

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(readRequestLanguage).mockResolvedValue("en");
  mocks.session.mockResolvedValue({ user: { id: "poster-1", role: "candidate" } });
  mocks.assertAccountMayActOnReposts.mockResolvedValue(undefined);
  mocks.listPostAsWorkspaces.mockResolvedValue([]);
  mocks.roleGuard.mockResolvedValue({ user: { id: "staff-1", role: "platform_ops" } });
});

describe("the new repost page in English", () => {
  it("heads the form New repost and goes back to the English chooser", async () => {
    const form = propsOfType(await newPageFrom(), RepostForm);

    expect(form.heading).toBe("New repost");
    expect(form.back).toEqual({
      href: "/en/tambah-lomba",
      label: "Back to Add a competition",
    });
  });

  it("goes back to the list it was opened from", async () => {
    const form = propsOfType(await newPageFrom("daftar"), RepostForm);

    expect(form.back).toEqual({ href: "/repost", label: "Back to the repost list" });
  });

  it("heads the form of platform staff in English", async () => {
    mocks.session.mockResolvedValue({
      user: { id: "staff-1", role: "platform_ops", verifiedRoles: ["platform_ops"] },
    });

    const form = propsOfType(await newPageFrom("daftar"), RepostForm);

    expect(form.heading).toBe("New repost");
    expect(form.back).toEqual({ href: "/admin/reposts", label: "Back to the repost list" });
  });

  it("offers the English competition list to an account that may not repost", async () => {
    mocks.assertAccountMayActOnReposts.mockRejectedValue(
      new RepostError("host_trust_removed", 403, "Akun ini tidak bisa menambahkan lomba."),
    );

    const html = await drawInEnglish(newPageFrom());

    expect(html).toContain("<h1>New repost</h1>");
    expect(html).toMatch(
      /<a [^>]*href="\/en\/competitions"[^>]*><span>See the competition list<\/span><\/a>/,
    );
    expect(html).toContain("Akun ini tidak bisa menambahkan lomba.");
  });
});

describe("a repost the poster may no longer change, in English", () => {
  it("says a claimed repost cannot be changed and leads back", async () => {
    mocks.getManualRepostDetail.mockRejectedValue(new RepostError("repost_claimed", 409, "x"));

    const html = await drawInEnglish(editPage());

    expect(html).toContain("<h1>My reposts</h1>");
    expect(html).toContain('aria-label="Back to My reposts"');
    expect(html).toContain(
      "This repost has been claimed by the organizer and cannot be changed from here.",
    );
    expect(html).toContain("<span>Back to the repost list</span></a>");
  });

  it("says a taken-down repost cannot be changed and leads back", async () => {
    mocks.getManualRepostDetail.mockResolvedValue(
      detailOf({ claimedAt: null, takenDownAt: new Date("2026-12-01T00:00:00Z") }),
    );

    const html = await drawInEnglish(editPage());

    expect(html).toContain("<h1>Untitled repost</h1>");
    expect(html).toContain('aria-label="Back to My reposts"');
    expect(html).toContain("This repost has been taken down and cannot be changed.");
    expect(html).toContain("<span>Back to the repost list</span></a>");
  });

  it("hands the page header the language of the request", async () => {
    mocks.getManualRepostDetail.mockRejectedValue(new RepostError("repost_claimed", 409, "x"));

    const header = propsOfType(await editPage(), PageHeader);

    expect(header.language).toBe("en");
  });
});

describe("the loading names of the repost form pages", () => {
  it("hold both languages", () => {
    expect(NewRepostLoading().props.label).toEqual(loadingNamePairOf("repostForm"));
    expect(EditPosterLoading().props.label).toEqual(loadingNamePairOf("repost"));
    expect(loadingNamePairOf("repostForm").en).toBe("Loading repost form");
    expect(loadingNamePairOf("repost").en).toBe("Loading repost");
  });
});
