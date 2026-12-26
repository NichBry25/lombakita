// @vitest-environment node

import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

const {
  mockGetCurrentSession,
  mockIsInstitutionAdminBySlug,
  mockIsInstitutionOwnerBySlug,
  mockChargingPanel,
  mockGetPublicInstitution,
  mockRedirect,
  mockLoadVerificationSummary,
  mockResolveChargingReadiness,
  mockRequireRolePage,
  mockListPublicCompetitions,
  mockNotFound,
  mockResolveInstitutionMediaUrl,
  mockFilterBarListing,
  mockSearchFormListing,
} = vi.hoisted(() => ({
  mockGetCurrentSession: vi.fn(),
  mockIsInstitutionAdminBySlug: vi.fn(),
  mockIsInstitutionOwnerBySlug: vi.fn(),
  mockChargingPanel: vi.fn(),
  mockGetPublicInstitution: vi.fn(),
  mockRedirect: vi.fn(),
  mockLoadVerificationSummary: vi.fn(),
  mockResolveChargingReadiness: vi.fn(),
  mockRequireRolePage: vi.fn(),
  mockListPublicCompetitions: vi.fn(),
  mockNotFound: vi.fn(),
  mockResolveInstitutionMediaUrl: vi.fn(),
  mockFilterBarListing: vi.fn(),
  mockSearchFormListing: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  notFound: mockNotFound,
  redirect: mockRedirect,
  useRouter: () => ({ push: vi.fn() }),
}));
// Render a real <a> so renderToStaticMarkup does not need a router context.
vi.mock("next/link", () => ({
  default: ({ children, href }: { children: ReactNode; href: string }) => (
    <a href={href}>{children}</a>
  ),
  useLinkStatus: () => ({ pending: false }),
}));
vi.mock("@/app/competitions/competition-filter-bar", () => ({
  CompetitionFilterBar: ({
    listing,
    resultCount,
  }: {
    listing?: { path: string };
    resultCount: ReactNode;
  }) => {
    mockFilterBarListing(listing);
    return resultCount;
  },
}));
vi.mock("@/app/competitions/competition-search-form", () => ({
  CompetitionSearchForm: ({ listing }: { listing?: { path: string } }) => {
    mockSearchFormListing(listing);
    return null;
  },
}));
vi.mock("@/components/ui", async () => {
  const actual = await vi.importActual<typeof import("@/components/ui")>("@/components/ui");
  return {
    ...actual,
    ButtonLink: ({ children }: { children?: ReactNode }) => <a>{children}</a>,
    Icon: ({ name }: { name: string }) => <span data-icon={name} />,
    TileHeader: ({
      tile,
      title,
      endLink,
    }: {
      tile?: ReactNode;
      title?: ReactNode;
      endLink?: { href: string; label: string };
    }) => (
      <>
        {tile}
        <h1>{title}</h1>
        {endLink ? <a href={endLink.href}>{endLink.label}</a> : null}
      </>
    ),
  };
});
vi.mock("@/components/institution/institution-public-view", () => ({
  InstitutionPublicView: ({
    institution,
    clearFiltersHref,
    listingControls,
    listingPagination,
  }: {
    institution: { slug: string };
    clearFiltersHref?: string;
    listingControls: ReactNode;
    listingPagination: ReactNode;
  }) => (
    <div>
      PUBLIC_VIEW:{institution.slug} CLEAR:{clearFiltersHref ?? "none"} {listingControls}
      {listingPagination}
    </div>
  ),
}));
vi.mock("@/components/institution/charging-readiness-panel", () => ({
  ChargingReadinessPanel: (panelProps: unknown) => {
    mockChargingPanel(panelProps);
    return null;
  },
}));
vi.mock("@/server/auth/session", () => ({ getCurrentSession: mockGetCurrentSession }));
vi.mock("@/server/auth/page-guard", () => ({ requireRolePage: mockRequireRolePage }));
vi.mock("@/server/institution-members/member-service", () => ({
  isInstitutionAdminBySlug: mockIsInstitutionAdminBySlug,
  isInstitutionOwnerBySlug: mockIsInstitutionOwnerBySlug,
}));
vi.mock("@/server/institution-workspace/institution-service", () => ({
  loadInstitutionVerificationSummaryBySlug: mockLoadVerificationSummary,
}));
vi.mock("@/server/institution-workspace/institution-media-urls", () => ({
  resolveInstitutionMediaUrl: mockResolveInstitutionMediaUrl,
}));
vi.mock("@/server/institution-workspace/institution-public-service", () => ({
  getPublicInstitution: mockGetPublicInstitution,
}));
vi.mock("@/server/finance/charging-readiness", () => ({
  resolveChargingReadiness: mockResolveChargingReadiness,
}));
vi.mock("@/server/competitions/competition-public-service", () => ({
  listPublicCompetitions: mockListPublicCompetitions,
  PUBLIC_LISTING_PAGE_SIZE: 20,
}));

import { MotifTile } from "@/components/brand/motif-tile";
import type { AppLanguage } from "@/lib/language/app-languages";
import InstitutionHubPage, { generateMetadata } from "@/app/institution/[institutionSlug]/page";
import { readRequestLanguage } from "@/server/language/request-language";

// `@/server/institution-workspace/institution-core` is deliberately NOT mocked: `parseInstitutionSlugParam`
// is the production normaliser these tests exist to hold the page to. Nothing here restates what it
// does; the raw string goes in and the assertions read what came out the other side.

const TYPED_SLUG = "SEED-ACADEMY";
const NORMALISED_SLUG = "seed-academy";

// The membership lookup as the database answers it: the column stores slugs lowercase, so a request
// naming the slug in any other casing is a request about a different string and matches nothing. Both
// roles the hub is for are members here — `isInstitutionAdminBySlug` answers true for an owner and for
// staff alike, which is why one membership set stands in for both without the page seeing a difference.
const MEMBER_USER_IDS = new Set(["user_owner", "user_staff"]);
const NON_MEMBER_USER_ID = "user_outsider";

const INSTITUTION = {
  slug: NORMALISED_SLUG,
  name: "Seed Academy",
  description: null,
  logoUrl: null,
  institutionType: "university",
};

const UNIVERSITY_VERIFICATION_SUMMARY = {
  institutionId: "institution_seed",
  institutionType: "university",
  verificationStatus: "verified",
  displayName: "Seed Academy",
  logoR2Key: "institutions/seed-academy/logo.png",
};

const props = (searchParams: Record<string, string> = {}) => ({
  params: Promise.resolve({ institutionSlug: TYPED_SLUG }),
  searchParams: Promise.resolve(searchParams),
});

const metadataProps = (slug: string = TYPED_SLUG) => ({
  params: Promise.resolve({ institutionSlug: slug }),
  searchParams: Promise.resolve({}),
});

type RenderPageReads = {
  publicInstitution?: unknown;
  verificationSummary?: unknown;
  chargingReadiness?: unknown;
  logoUrl?: string | null;
  searchParams?: Record<string, string>;
  listing?: { shown: number; total: number; limit: number };
};

const READY_CHARGING = { ready: true, blockers: [] };
const PAYMENT_BLOCKED_CHARGING = { ready: false, blockers: ["payment_instructions_missing"] };

const renderPage = async (
  userId: string | null,
  {
    publicInstitution = INSTITUTION,
    verificationSummary = UNIVERSITY_VERIFICATION_SUMMARY,
    chargingReadiness = READY_CHARGING,
    logoUrl = null,
    searchParams = {},
    listing = { shown: 0, total: 0, limit: 20 },
  }: RenderPageReads = {},
) => {
  mockGetCurrentSession.mockResolvedValue(
    userId === null ? null : { user: { id: userId, role: "recruiter" } },
  );
  mockIsInstitutionAdminBySlug.mockImplementation(
    async (cookieUserId: string, slug: string) =>
      slug === NORMALISED_SLUG && MEMBER_USER_IDS.has(cookieUserId),
  );
  mockIsInstitutionOwnerBySlug.mockImplementation(
    async (cookieUserId: string, slug: string) =>
      slug === NORMALISED_SLUG && cookieUserId === "user_owner",
  );
  mockGetPublicInstitution.mockResolvedValue(publicInstitution);
  mockLoadVerificationSummary.mockResolvedValue(verificationSummary);
  mockResolveChargingReadiness.mockResolvedValue(chargingReadiness);
  mockResolveInstitutionMediaUrl.mockResolvedValue(logoUrl);
  mockListPublicCompetitions.mockResolvedValue({
    data: Array.from({ length: listing.shown }, () => ({})),
    meta: {
      total: listing.total,
      page: Number(searchParams.page ?? 1),
      limit: listing.limit,
      totalPages: Math.ceil(listing.total / listing.limit),
    },
  });

  const element = await InstitutionHubPage(props(searchParams));
  return renderToStaticMarkup(element);
};

describe("InstitutionHubPage — which surface the URL segment selects", () => {
  afterEach(() => {
    vi.clearAllMocks();
  });

  it("gives an institution owner the hub on the uppercased URL", async () => {
    const html = await renderPage("user_owner");

    expect(html).toContain("institution-hub-page");
    expect(html).not.toContain("PUBLIC_VIEW");
    expect(mockIsInstitutionAdminBySlug).toHaveBeenCalledWith("user_owner", NORMALISED_SLUG);
  });

  it("gives an institution staff member the hub on the uppercased URL", async () => {
    const html = await renderPage("user_staff");

    expect(html).toContain("institution-hub-page");
    expect(html).not.toContain("PUBLIC_VIEW");
    expect(mockIsInstitutionAdminBySlug).toHaveBeenCalledWith("user_staff", NORMALISED_SLUG);
  });

  it("shows the institution's logo in the header when it has one", async () => {
    const html = await renderPage("user_owner", { logoUrl: "https://files.test/logo.png" });

    expect(html).toContain('class="header-picture-tile"');
    expect(html).toContain('<img src="https://files.test/logo.png"');
    expect(html).not.toContain("motif-tile");
  });

  it("shows the motif tile in the header when the institution has no logo", async () => {
    const html = await renderPage("user_owner", { logoUrl: null });

    expect(html).toContain('class="motif-tile"');
    expect(html).not.toContain("<img");
  });

  it("turns the logo key of its summary into the address", async () => {
    await renderPage("user_owner");

    expect(mockResolveInstitutionMediaUrl).toHaveBeenCalledTimes(1);
    expect(mockResolveInstitutionMediaUrl).toHaveBeenCalledWith(
      "institutions/seed-academy/logo.png",
    );
  });

  it("seeds the motif tile with the institution's name", async () => {
    const html = await renderPage("user_owner", { logoUrl: null });

    expect(html).toContain(renderToStaticMarkup(<MotifTile seedText="Seed Academy" />));
    expect(html).not.toContain(renderToStaticMarkup(<MotifTile seedText={NORMALISED_SLUG} />));
  });

  it("reads no logo for a visitor who gets the public view", async () => {
    await renderPage(NON_MEMBER_USER_ID);

    expect(mockResolveInstitutionMediaUrl).not.toHaveBeenCalled();
  });

  it("gives a non-member the public view on the uppercased URL", async () => {
    const html = await renderPage(NON_MEMBER_USER_ID);

    expect(html).toContain(`PUBLIC_VIEW:${NORMALISED_SLUG}`);
    expect(html).not.toContain("institution-hub-page");
  });

  it("a personal workspace's public page renders and does not redirect", async () => {
    const html = await renderPage(NON_MEMBER_USER_ID, {
      publicInstitution: { ...INSTITUTION, institutionType: "personal", name: "Lomba Budi" },
    });

    expect(html).toContain(`PUBLIC_VIEW:${NORMALISED_SLUG}`);
    expect(mockRedirect).not.toHaveBeenCalled();
    expect(mockNotFound).not.toHaveBeenCalled();
    expect(mockListPublicCompetitions).toHaveBeenCalledWith(
      expect.objectContaining({ institutionSlug: NORMALISED_SLUG, page: 1 }),
    );
  });

  it("asks for the page, search term and filters its address names, for this organizer only", async () => {
    const html = await renderPage(NON_MEMBER_USER_ID, {
      searchParams: { q: "sains", status: "closed", page: "3" },
      listing: { shown: 20, total: 90, limit: 20 },
    });

    expect(mockListPublicCompetitions).toHaveBeenCalledWith(
      expect.objectContaining({
        institutionSlug: NORMALISED_SLUG,
        q: "sains",
        status: "closed",
        page: 3,
      }),
    );
    expect(html).toContain(`CLEAR:/institution/${NORMALISED_SLUG} `);
    expect(html).toContain(`/institution/${NORMALISED_SLUG}?q=sains&amp;status=closed&amp;page=2`);
  });

  it("keeps the owner's preview on its page links and offers no clear link with no filter", async () => {
    const html = await renderPage("user_owner", {
      searchParams: { tampilan: "publik" },
      listing: { shown: 20, total: 90, limit: 20 },
    });

    expect(html).toContain("CLEAR:none");
    expect(html).toContain(`/institution/${NORMALISED_SLUG}?tampilan=publik&amp;page=2`);
  });

  it("shows the range pill, the arrows and the rows choice, and the next page keeps the rows", async () => {
    const html = await renderPage(NON_MEMBER_USER_ID, {
      searchParams: { q: "sains", baris: "10" },
      listing: { shown: 10, total: 25, limit: 10 },
    });

    expect(html).toContain("1–10 dari 25");
    expect(html).toContain("Halaman 1 dari 3");
    expect(html).toContain("10 baris");
    expect(html).toContain(`/institution/${NORMALISED_SLUG}?q=sains&amp;baris=10&amp;page=2`);
    expect(mockListPublicCompetitions).toHaveBeenCalledWith(expect.objectContaining({ limit: 10 }));
  });

  it("reads 20 rows when the address names a number that is not one of the four choices", async () => {
    await renderPage(NON_MEMBER_USER_ID, { searchParams: { baris: "100000" } });

    expect(mockListPublicCompetitions).toHaveBeenCalledWith(expect.objectContaining({ limit: 20 }));
  });

  it("shows no paging when the organizer has no competitions", async () => {
    const html = await renderPage(NON_MEMBER_USER_ID);

    expect(html).not.toContain("Baris per halaman");
    expect(html).not.toContain(" dari ");
  });

  it("takes a rows choice for no filter, so it offers no clear link", async () => {
    const html = await renderPage(NON_MEMBER_USER_ID, {
      searchParams: { baris: "5", page: "2" },
      listing: { shown: 5, total: 25, limit: 5 },
    });

    expect(html).toContain("CLEAR:none");
  });

  it("offers a clear link that keeps the rows and the preview and drops the page and the filters", async () => {
    const html = await renderPage("user_owner", {
      searchParams: { tampilan: "publik", q: "sains", status: "closed", baris: "5", page: "2" },
      listing: { shown: 5, total: 25, limit: 5 },
    });

    expect(html).toContain(`CLEAR:/institution/${NORMALISED_SLUG}?tampilan=publik&amp;baris=5 `);
  });

  it("sends a page past the end to the last page with the filters, the preview and the rows kept", async () => {
    await renderPage("user_owner", {
      searchParams: { tampilan: "publik", q: "sains", baris: "5", page: "9" },
      listing: { shown: 0, total: 12, limit: 5 },
    });

    expect(mockRedirect).toHaveBeenCalledWith(
      `/institution/${NORMALISED_SLUG}?tampilan=publik&q=sains&baris=5&page=3`,
    );
  });

  it("does not redirect the last page, nor an organizer with no competitions", async () => {
    await renderPage(NON_MEMBER_USER_ID, {
      searchParams: { baris: "5", page: "3" },
      listing: { shown: 2, total: 12, limit: 5 },
    });
    await renderPage(NON_MEMBER_USER_ID, {
      searchParams: { page: "4" },
      listing: { shown: 0, total: 0, limit: 20 },
    });

    expect(mockRedirect).not.toHaveBeenCalled();
  });

  it("the hub shows team and the public view link for a personal workspace", async () => {
    const html = await renderPage("user_owner", {
      verificationSummary: {
        institutionId: "institution_seed",
        institutionType: "personal",
        verificationStatus: "pending_verification",
        displayName: "Lomba Budi",
      },
    });

    expect(html).toContain(`href="/institution/${NORMALISED_SLUG}/team"`);
    expect(html).toContain("<h2>Anggota</h2>");
    expect(html).toContain(
      `<a href="/institution/${NORMALISED_SLUG}?tampilan=publik">Lihat halaman publik</a>`,
    );
    expect(html).not.toContain("Tingkatkan level institusi");
    expect(html).toContain(`href="/institution/${NORMALISED_SLUG}/verification"`);
    expect(html).toContain("<h2>Centang terverifikasi</h2>");
  });

  it("lists the six sections for an owner, in order, each linking to its page", async () => {
    const html = await renderPage("user_owner");

    const listed = [
      ...html.matchAll(/<a href="([^"]+)"><span class="hub-card-icon">.*?<h2>(.*?)<\/h2>/g),
    ];
    const listedSections = listed.map(([, href, label]) => [href, label]);
    expect(listedSections).toEqual([
      [`/institution/${NORMALISED_SLUG}/competitions`, "Lomba"],
      [`/institution/${NORMALISED_SLUG}/team`, "Anggota"],
      [`/institution/${NORMALISED_SLUG}/settings`, "Pengaturan"],
      [`/institution/${NORMALISED_SLUG}/verification`, "Centang terverifikasi"],
      [`/institution/${NORMALISED_SLUG}/fees`, "Biaya layanan tercatat"],
      [`/institution/${NORMALISED_SLUG}/audit-log`, "Log audit"],
    ]);
  });

  it("lists five sections for a staff member, with no Pengaturan", async () => {
    const html = await renderPage("user_staff");

    const labels = [...html.matchAll(/<h2>(.*?)<\/h2>/g)].map(([, label]) => label);
    expect(labels).toEqual([
      "Lomba",
      "Anggota",
      "Centang terverifikasi",
      "Biaya layanan tercatat",
      "Log audit",
    ]);
  });

  it("keeps the verification card on the hub of a university workspace", async () => {
    const html = await renderPage("user_owner");

    expect(html).toContain(`href="/institution/${NORMALISED_SLUG}/verification"`);
    expect(html).toContain("<h2>Centang terverifikasi</h2>");
    expect(html).toContain(
      "Institusi ini sudah terverifikasi. Lihat jalur centang dan riwayatnya.",
    );
    expect(html).toContain(`href="/institution/${NORMALISED_SLUG}/team"`);
    expect(html).toContain(
      `<a href="/institution/${NORMALISED_SLUG}?tampilan=publik">Lihat halaman publik</a>`,
    );
  });

  it("the hub of a workspace that is not ticked describes the tick card so", async () => {
    const html = await renderPage("user_owner", {
      verificationSummary: {
        ...UNIVERSITY_VERIFICATION_SUMMARY,
        verificationStatus: "pending_verification",
      },
    });

    expect(html).toContain("Dapatkan centang lewat email organisasi, media sosial, atau dokumen.");
    expect(html).not.toContain(
      "Institusi ini sudah terverifikasi. Lihat jalur centang dan riwayatnya.",
    );
  });

  it("gives the charging panel viewerIsOwner true for an owner", async () => {
    await renderPage("user_owner", { chargingReadiness: PAYMENT_BLOCKED_CHARGING });

    expect(mockChargingPanel).toHaveBeenCalledTimes(1);
    expect(mockChargingPanel).toHaveBeenCalledWith({
      blockers: ["payment_instructions_missing"],
      institutionSlug: NORMALISED_SLUG,
      viewerIsOwner: true,
    });
    expect(mockIsInstitutionOwnerBySlug).toHaveBeenCalledWith("user_owner", NORMALISED_SLUG);
  });

  it("gives the charging panel viewerIsOwner false for a staff member", async () => {
    await renderPage("user_staff", { chargingReadiness: PAYMENT_BLOCKED_CHARGING });

    expect(mockChargingPanel).toHaveBeenCalledTimes(1);
    expect(mockChargingPanel).toHaveBeenCalledWith({
      blockers: ["payment_instructions_missing"],
      institutionSlug: NORMALISED_SLUG,
      viewerIsOwner: false,
    });
  });

  it("shows the owner the Pengaturan card", async () => {
    const html = await renderPage("user_owner");

    expect(html).toContain(`href="/institution/${NORMALISED_SLUG}/settings"`);
    expect(html).toContain("<h2>Pengaturan</h2>");
  });

  it("gives every hub card its own matching icon", async () => {
    const html = await renderPage("user_owner");

    const iconByLabel = new Map<string, string>();
    for (const card of html.split("<li>").slice(1)) {
      const label = /<h2>([^<]+)<\/h2>/.exec(card)?.[1];
      const icon = /data-icon="([^"]+)"/.exec(card)?.[1];
      if (label && icon) iconByLabel.set(label, icon);
    }

    expect(Object.fromEntries(iconByLabel)).toEqual({
      Lomba: "trophy",
      Anggota: "users",
      Pengaturan: "settings",
      "Centang terverifikasi": "check",
      "Biaya layanan tercatat": "file",
      "Log audit": "clock",
    });
  });

  it("hides the Pengaturan card from staff and keeps the other cards", async () => {
    const html = await renderPage("user_staff");

    expect(html).not.toContain(`href="/institution/${NORMALISED_SLUG}/settings"`);
    expect(html).not.toContain("Pengaturan");
    for (const section of ["competitions", "team", "verification", "fees", "audit-log"]) {
      expect(html).toContain(`href="/institution/${NORMALISED_SLUG}/${section}"`);
    }
    expect(html).toContain(
      `<a href="/institution/${NORMALISED_SLUG}?tampilan=publik">Lihat halaman publik</a>`,
    );
  });

  it("asks the owner question once on a management load and renders no panel when charging is ready", async () => {
    await renderPage("user_owner");

    expect(mockIsInstitutionOwnerBySlug).toHaveBeenCalledTimes(1);
    expect(mockIsInstitutionOwnerBySlug).toHaveBeenCalledWith("user_owner", NORMALISED_SLUG);
    expect(mockChargingPanel).not.toHaveBeenCalled();
  });

  it("asks no owner question for a visitor who does not run the institution", async () => {
    const html = await renderPage(NON_MEMBER_USER_ID);

    expect(mockIsInstitutionOwnerBySlug).not.toHaveBeenCalled();
    expect(html).toContain(`PUBLIC_VIEW:${NORMALISED_SLUG}`);
  });

  it.each(["ab", "!!!"])("is not found for %o, which is not a usable slug", async (slug) => {
    mockNotFound.mockImplementation(() => {
      throw new Error("NEXT_NOT_FOUND");
    });

    const element = InstitutionHubPage({
      params: Promise.resolve({ institutionSlug: slug }),
      searchParams: Promise.resolve({}),
    });

    await expect(element).rejects.toThrow("NEXT_NOT_FOUND");
    expect(mockIsInstitutionAdminBySlug).not.toHaveBeenCalled();
    expect(mockGetPublicInstitution).not.toHaveBeenCalled();
  });
});

describe("generateMetadata — the address it declares", () => {
  afterEach(() => {
    vi.clearAllMocks();
  });

  it("declares the normalised slug as canonical for the uppercased URL, and gives Open Graph the same address", async () => {
    mockGetPublicInstitution.mockResolvedValue(INSTITUTION);

    const metadata = await generateMetadata(metadataProps());

    expect(metadata.alternates?.canonical).toBe(`/institution/${NORMALISED_SLUG}`);
    expect(metadata.openGraph?.url).toBe(`/institution/${NORMALISED_SLUG}`);
  });

  it("declares no canonical and no Open Graph for a slug that is not usable", async () => {
    mockGetPublicInstitution.mockResolvedValue(INSTITUTION);

    const metadata = await generateMetadata(metadataProps("!!!"));

    expect(metadata.title).toBe("Halaman tidak ditemukan · Lombakita");
    expect(metadata.alternates).toBeUndefined();
    expect(metadata.openGraph).toBeUndefined();
    expect(mockGetPublicInstitution).not.toHaveBeenCalled();
  });

  it("an institution page is indexable for every rendered workspace", async () => {
    mockGetPublicInstitution.mockResolvedValue({
      ...INSTITUTION,
      institutionType: "personal",
      isVerified: false,
    });

    const metadata = await generateMetadata(metadataProps());

    expect(metadata.robots).toEqual({ index: true, follow: true });
    expect(metadata.alternates?.canonical).toBe(`/institution/${NORMALISED_SLUG}`);
    expect(metadata.openGraph?.url).toBe(`/institution/${NORMALISED_SLUG}`);
    expect(metadata.title).toBe("Seed Academy · Lombakita");
  });

  it("declares no robots for a workspace whose page does not render", async () => {
    mockGetPublicInstitution.mockResolvedValue(null);

    const metadata = await generateMetadata(metadataProps());

    expect(metadata.title).toBe("Halaman tidak ditemukan · Lombakita");
    expect(metadata.robots).toBeUndefined();
    expect(metadata.alternates).toBeUndefined();
  });
});

describe("the organizer's public page in English", () => {
  afterEach(() => {
    vi.clearAllMocks();
  });

  it("writes the count line and names the paging", async () => {
    vi.mocked(readRequestLanguage).mockResolvedValueOnce("en");

    const html = await renderPage(NON_MEMBER_USER_ID, {
      listing: { shown: 2, total: 3, limit: 2 },
    });

    expect(html).toContain('<span role="status">3 competitions found</span>');
    expect(html).toContain('aria-label="Pages of the organizer&#x27;s competitions"');
  });

  it("starts its paging link and its clear link with the English address of the page", async () => {
    vi.mocked(readRequestLanguage).mockResolvedValueOnce("en");

    const html = await renderPage(NON_MEMBER_USER_ID, {
      searchParams: { q: "sains" },
      listing: { shown: 20, total: 90, limit: 20 },
    });

    expect(html).toContain(`CLEAR:/en/institution/${NORMALISED_SLUG} `);
    expect(html).toContain(`href="/en/institution/${NORMALISED_SLUG}?q=sains&amp;page=2"`);
  });

  it("hands its filter bar and its search form the English address of the page", async () => {
    vi.mocked(readRequestLanguage).mockResolvedValueOnce("en");

    await renderPage(NON_MEMBER_USER_ID);

    const englishListing = { path: `/en/institution/${NORMALISED_SLUG}` };
    expect(mockFilterBarListing).toHaveBeenCalledWith(englishListing);
    expect(mockSearchFormListing).toHaveBeenCalledWith(englishListing);
  });
});

const metadataIn = async (language: AppLanguage, appEnv: string, slug?: string) => {
  vi.stubEnv("APP_ENV", appEnv);
  vi.mocked(readRequestLanguage).mockResolvedValueOnce(language);
  return generateMetadata(metadataProps(slug));
};

describe("the organizer page's addresses for search engines", () => {
  const plain = `/institution/${NORMALISED_SLUG}`;
  const english = `/en/institution/${NORMALISED_SLUG}`;
  const languages = { id: plain, en: english, "x-default": plain };

  afterEach(() => {
    vi.clearAllMocks();
    vi.unstubAllEnvs();
  });

  it("names its English address as canonical in English, with all three languages", async () => {
    mockGetPublicInstitution.mockResolvedValue(INSTITUTION);

    const metadata = await metadataIn("en", "preview");

    expect(metadata.alternates).toStrictEqual({ canonical: english, languages });
    expect(metadata.openGraph?.url).toBe(english);
  });

  it("names its plain address as canonical in Indonesian, with the same languages", async () => {
    mockGetPublicInstitution.mockResolvedValue(INSTITUTION);

    const metadata = await metadataIn("id", "preview");

    expect(metadata.alternates).toStrictEqual({ canonical: plain, languages });
    expect(metadata.openGraph?.url).toBe(plain);
  });

  it("names its plain address alone with English closed", async () => {
    mockGetPublicInstitution.mockResolvedValue(INSTITUTION);

    const metadata = await metadataIn("id", "production");

    expect(metadata.alternates).toStrictEqual({ canonical: plain });
    expect(metadata.openGraph?.url).toBe(plain);
  });
});

describe("the organizer page's titles and descriptions in English", () => {
  afterEach(() => {
    vi.clearAllMocks();
    vi.unstubAllEnvs();
  });

  it("describes an organizer that wrote no description", async () => {
    mockGetPublicInstitution.mockResolvedValue(INSTITUTION);

    const metadata = await metadataIn("en", "preview");

    expect(metadata.description).toBe("Competitions organized by Seed Academy on Lombakita.");
  });

  it("titles a slug that is not usable as not found", async () => {
    const metadata = await metadataIn("en", "preview", "!!!");

    expect(metadata).toStrictEqual({ title: "Page not found · Lombakita" });
  });

  it("titles a hidden workspace as not found for a visitor", async () => {
    mockGetPublicInstitution.mockResolvedValue(null);
    mockGetCurrentSession.mockResolvedValue(null);

    const metadata = await metadataIn("en", "preview");

    expect(metadata).toStrictEqual({ title: "Page not found · Lombakita" });
  });
});
