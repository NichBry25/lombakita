// @vitest-environment node

import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { readRequestLanguage } from "@/server/language/request-language";

const { mockGetCurrentSession, mockIsInstitutionAdminBySlug, mockIsInstitutionOwnerBySlug, route } =
  vi.hoisted(() => ({
    mockGetCurrentSession: vi.fn(),
    mockIsInstitutionAdminBySlug: vi.fn(),
    mockIsInstitutionOwnerBySlug: vi.fn(),
    route: { pathname: "/institution/seed-academy/team" },
  }));

vi.mock("next/navigation", () => ({ usePathname: () => route.pathname }));
vi.mock("next/link", () => ({
  default: ({ children, href, ...rest }: { children: ReactNode; href: string }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
  useLinkStatus: () => ({ pending: false }),
}));
vi.mock("@/server/auth/session", () => ({ getCurrentSession: mockGetCurrentSession }));
vi.mock("@/server/institution-members/member-service", () => ({
  isInstitutionAdminBySlug: mockIsInstitutionAdminBySlug,
  isInstitutionOwnerBySlug: mockIsInstitutionOwnerBySlug,
}));

import InstitutionWorkspaceLayout from "@/app/institution/[institutionSlug]/(workspace)/layout";

// `@/server/institution-workspace/institution-core` is deliberately NOT mocked: the slug
// normaliser is the production one, so a typed slug reaches the member reads as the page's own
// guards see it.

const SLUG = "seed-academy";
const OWNER_ID = "user_owner";
const STAFF_ID = "user_staff";
const CANDIDATE_ID = "user_candidate";
const OTHER_INSTITUTION_STAFF_ID = "user_other_staff";
const PAGE_BODY = "WORKSPACE_PAGE_BODY";

const ADMIN_SLUGS_BY_USER: Record<string, string[]> = {
  [OWNER_ID]: [SLUG],
  [STAFF_ID]: [SLUG],
  [OTHER_INSTITUTION_STAFF_ID]: ["other-institution"],
};

async function renderLayout(userId: string | null, rawSlug: string = SLUG) {
  mockGetCurrentSession.mockResolvedValue(userId === null ? null : { user: { id: userId } });
  mockIsInstitutionAdminBySlug.mockImplementation(
    async (viewerId: string, slug: string) =>
      ADMIN_SLUGS_BY_USER[viewerId]?.includes(slug) ?? false,
  );
  mockIsInstitutionOwnerBySlug.mockImplementation(
    async (viewerId: string, slug: string) => viewerId === OWNER_ID && slug === SLUG,
  );

  const element = await InstitutionWorkspaceLayout({
    children: <p>{PAGE_BODY}</p>,
    params: Promise.resolve({ institutionSlug: rawSlug }),
  });
  return renderToStaticMarkup(<>{element}</>);
}

function linkLabelsOf(html: string): string[] {
  return [...html.matchAll(/<a [^>]*>(.*?)(?:<span|<\/a>)/g)].map((match) => match[1] ?? "");
}

describe("the workspace layout — who gets the bar", () => {
  afterEach(() => {
    vi.clearAllMocks();
    route.pathname = `/institution/${SLUG}/team`;
  });

  it("gives an owner the six sections, in the order the hub lists them", async () => {
    const html = await renderLayout(OWNER_ID);

    expect(html).toContain('aria-label="Navigasi institusi"');
    expect(linkLabelsOf(html)).toEqual([
      "Lomba",
      "Anggota",
      "Pengaturan",
      "Centang terverifikasi",
      "Biaya layanan tercatat",
      "Log audit",
    ]);
    expect(html).toContain(`href="/institution/${SLUG}/settings"`);
    expect(html).toContain(PAGE_BODY);
  });

  it("gives a staff member five sections and no Pengaturan", async () => {
    const html = await renderLayout(STAFF_ID);

    expect(linkLabelsOf(html)).toEqual([
      "Lomba",
      "Anggota",
      "Centang terverifikasi",
      "Biaya layanan tercatat",
      "Log audit",
    ]);
    expect(html).not.toContain("Pengaturan");
    expect(html).not.toContain(`/institution/${SLUG}/settings`);
  });

  it("gives a candidate the page and no bar", async () => {
    const html = await renderLayout(CANDIDATE_ID);

    expect(html).toBe(`<p>${PAGE_BODY}</p>`);
  });

  it("gives a signed out viewer the page and no bar, and asks the database nothing", async () => {
    const html = await renderLayout(null);

    expect(html).toBe(`<p>${PAGE_BODY}</p>`);
    expect(mockIsInstitutionAdminBySlug).not.toHaveBeenCalled();
  });

  it("gives a member of another institution the page and no bar", async () => {
    const html = await renderLayout(OTHER_INSTITUTION_STAFF_ID);

    expect(html).toBe(`<p>${PAGE_BODY}</p>`);
  });

  it("gives the page and no bar for a slug that is too short to be one", async () => {
    const html = await renderLayout(OWNER_ID, "ab");

    expect(html).toBe(`<p>${PAGE_BODY}</p>`);
    expect(mockIsInstitutionAdminBySlug).not.toHaveBeenCalled();
  });

  it("reads the member rows with the slug normalised and builds the links from it", async () => {
    const html = await renderLayout(OWNER_ID, "SEED-ACADEMY");

    expect(mockIsInstitutionAdminBySlug).toHaveBeenCalledWith(OWNER_ID, SLUG);
    expect(mockIsInstitutionOwnerBySlug).toHaveBeenCalledWith(OWNER_ID, SLUG);
    expect(html).toContain(`href="/institution/${SLUG}/competitions"`);
  });

  it("asks the owner question only of a viewer who is owner or staff", async () => {
    await renderLayout(CANDIDATE_ID);

    expect(mockIsInstitutionOwnerBySlug).not.toHaveBeenCalled();
  });
});

describe("the workspace bar — the open section", () => {
  afterEach(() => {
    vi.clearAllMocks();
    route.pathname = `/institution/${SLUG}/team`;
  });

  it("carries the class that keeps the bar from sticking", async () => {
    const html = await renderLayout(OWNER_ID);

    expect(html).toMatch(/<nav class="[^"]*\badmin-nav-unpinned\b[^"]*"/);
  });

  it("marks the section that is open with aria-current", async () => {
    route.pathname = `/institution/${SLUG}/team`;

    const html = await renderLayout(OWNER_ID);

    expect(html).toContain(`<a href="/institution/${SLUG}/team" aria-current="page">`);
    expect(html.match(/aria-current="page"/g)).toHaveLength(1);
  });

  it("marks the section above a page that sits below it", async () => {
    route.pathname = `/institution/${SLUG}/competitions/seed-open/participants`;

    const html = await renderLayout(OWNER_ID);

    expect(html).toContain(`<a href="/institution/${SLUG}/competitions" aria-current="page">`);
    expect(html.match(/aria-current="page"/g)).toHaveLength(1);
  });
});

describe("the workspace bar — the language of the page", () => {
  beforeEach(() => {
    vi.mocked(readRequestLanguage).mockResolvedValue("en");
  });

  afterEach(() => {
    vi.mocked(readRequestLanguage).mockResolvedValue("id");
    vi.clearAllMocks();
    route.pathname = `/institution/${SLUG}/team`;
  });

  it("reads in English for an owner, the spoken name and every label", async () => {
    const html = await renderLayout(OWNER_ID);

    expect(html).toContain('aria-label="Institution navigation"');
    expect(linkLabelsOf(html)).toEqual([
      "Competitions",
      "Members",
      "Settings",
      "Verified checkmark",
      "Recorded service fees",
      "Audit log",
    ]);
  });

  it("reads in English for a staff member, the spoken name and every label", async () => {
    const html = await renderLayout(STAFF_ID);

    expect(html).toContain('aria-label="Institution navigation"');
    expect(linkLabelsOf(html)).toEqual([
      "Competitions",
      "Members",
      "Verified checkmark",
      "Recorded service fees",
      "Audit log",
    ]);
  });

  it.each([
    ["a candidate", CANDIDATE_ID],
    ["a member of another institution", OTHER_INSTITUTION_STAFF_ID],
    ["a signed out viewer", null],
  ])("draws no bar on an English page for %s", async (_viewer, userId) => {
    const html = await renderLayout(userId);

    expect(html).toBe(`<p>${PAGE_BODY}</p>`);
    expect(readRequestLanguage).not.toHaveBeenCalled();
  });
});
