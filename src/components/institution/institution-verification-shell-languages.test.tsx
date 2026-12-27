// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { ComponentProps } from "react";
import { LanguageProvider } from "@/components/language/language-context";
import { UIPrimitivesProvider } from "@/components/ui/primitives";
import { formatDateIn } from "@/lib/dates/date-format";
import type { AppLanguage } from "@/lib/language/app-languages";
import type { TickPageState } from "@/server/institution-verification/tick-service";
import { stubStorageUploads } from "@/test/fake-storage-upload";
import { InstitutionVerificationShell } from "./institution-verification-shell";

type ShellProps = ComponentProps<typeof InstitutionVerificationShell>;

const { mockRefresh, mockSessionFetch } = vi.hoisted(() => ({
  mockRefresh: vi.fn(),
  mockSessionFetch: vi.fn(),
}));

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: mockRefresh }) }));

vi.mock("@/lib/session/session-fetch", async () => ({
  ...(await vi.importActual("@/lib/session/session-fetch")),
  sessionFetch: mockSessionFetch,
}));

const MATCHING_TICK_STATE: TickPageState = {
  workspaceClosure: null,
  otherWorkspaceClosure: null,
  hasPublishedPaidCompetition: false,
  organizationEmailDomain: "students.acme.example",
  websiteHost: "acme.example",
  domainsMatch: true,
};

const BASE_PROPS: ShellProps = {
  institutionSlug: "institusi-contoh",
  expectedUserId: "user-1",
  institutionId: "inst-1",
  institutionType: "university",
  displayName: "Institusi Contoh",
  logoUrl: null,
  pageUrl: "http://localhost:3000/institution/institusi-contoh",
  isVerified: false,
  rejectionReason: null,
  tickPath: null,
  verifiedAt: null,
  nameChecked: false,
  nameProofDueAt: null,
  tickState: MATCHING_TICK_STATE,
  isSuspended: false,
};

const SUBMISSION = {
  id: "sub-1",
  targetInstitutionType: "university",
  proposedDisplayName: null,
  status: "pending_review",
  submittedAt: "2026-11-01T00:00:00.000Z",
  reviewedAt: null,
  reviewerNotes: null,
  documentCount: 0,
};

const stubHistory = (submissions: unknown[] = []) => {
  vi.stubGlobal(
    "fetch",
    vi.fn().mockImplementation(async () => new Response(JSON.stringify({ submissions }))),
  );
};

const mountIn = (language: AppLanguage, overrides: Partial<ShellProps> = {}) =>
  render(
    <LanguageProvider language={language}>
      <UIPrimitivesProvider>
        <InstitutionVerificationShell {...BASE_PROPS} {...overrides} />
      </UIPrimitivesProvider>
    </LanguageProvider>,
  );

const mountEnglish = (overrides: Partial<ShellProps> = {}) => mountIn("en", overrides);

const tickStateWith = (change: Partial<TickPageState>): TickPageState => ({
  ...MATCHING_TICK_STATE,
  ...change,
});

const jsonAnswer = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status });

const shown = (text: string) => expect(screen.getAllByText(text).length).toBeGreaterThan(0);

const button = (name: string) => screen.getByRole("button", { name });

const heading = (name: string) => screen.getByRole("heading", { name });

type Path = "domain" | "instagram" | "documents";

const PATH_BUTTONS: Record<AppLanguage, Record<Path, string>> = {
  id: { domain: "Cocokkan domain", instagram: "Kirim untuk diperiksa", documents: "Kirim" },
  en: { domain: "Match domain", instagram: "Send for checking", documents: "Send" },
};

const attachEveryDocument = () => {
  for (const input of document.querySelectorAll<HTMLInputElement>("input[type='file']")) {
    const file = new File(["%PDF-1.4"], `${input.id}.pdf`, { type: "application/pdf" });
    fireEvent.change(input, { target: { files: [file] } });
  }
};

const press = async (language: AppLanguage, path: Path) => {
  const pathButton = await screen.findByRole("button", { name: PATH_BUTTONS[language][path] });
  if (path === "documents") attachEveryDocument();
  fireEvent.click(pathButton);
};

const FAILURE_TITLES: Record<AppLanguage, string> = {
  id: "Pengajuan gagal",
  en: "Request failed",
};

const failureDialog = (language: AppLanguage) =>
  screen.findByRole("alertdialog", { name: FAILURE_TITLES[language] });

beforeEach(() => {
  stubHistory();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("the verification page in English", () => {
  it("shows the page of an unticked institution with its three ways", async () => {
    mountEnglish();
    await screen.findByRole("heading", { name: "Documents" });

    expect(heading("Verified checkmark")).toBeTruthy();
    shown("The checkmark shows that this institution really belongs to its organization.");
    expect(document.querySelector(".feedback-body")?.textContent).toBe(
      "Free competitions can still go live without a checkmark. Paid competitions need a checkmark. How to get the checkmark",
    );
    expect(
      screen.getByRole("link", { name: "How to get the checkmark" }).getAttribute("href"),
    ).toBe("/en/panduan#centang");
    expect(screen.getByRole("link", { name: "Back" }).getAttribute("href")).toBe(
      "/en/institution/institusi-contoh",
    );

    expect(heading("Organization email")).toBeTruthy();
    shown(
      "This works when the domain of your organization email is the same as the domain of this institution's website.",
    );
    shown("Your organization email: students.acme.example. Website: acme.example.");
    expect(button("Match domain")).toBeTruthy();

    expect(heading("Official social media")).toBeTruthy();
    expect(screen.getByLabelText(/^Social media profile link/)).toBeTruthy();
    shown(
      "Put this link in the bio of your organization's official social media account (Instagram, TikTok, X, Facebook, LinkedIn, YouTube or Threads), or on a link page such as Linktree or lynk.id that is in that bio. A link to the Lombakita home page does not count.",
    );
    expect(button("Copy link")).toBeTruthy();
    expect(button("Send for checking")).toBeTruthy();

    expect((screen.getByLabelText("Institution type") as HTMLInputElement).value).toBe(
      "University",
    );
    shown("Required documents");
    shown("No file yet");
    const picker = button("Choose file for SK pendirian (decree of establishment)");
    expect(picker.textContent).toBe("Choose file");
    expect(button("Send")).toBeTruthy();

    expect(heading("Verification history")).toBeTruthy();
    shown("No requests yet");
    shown("The review history of the institution's documents appears here.");
  });

  it("names both loading blocks", () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(() => new Promise<Response>(() => {})),
    );
    mountEnglish();

    expect(screen.getByLabelText("Loading verification status")).toBeTruthy();
    expect(screen.getByLabelText("Loading verification history")).toBeTruthy();
  });

  it("says that the institution is suspended", () => {
    mountEnglish({ isSuspended: true });

    shown("Institution suspended");
    shown(
      "Lombakita staff suspended this institution. Its public page and its competitions are not shown to the public during the suspension.",
    );
  });

  it.each([
    ["domain", "This institution is verified through an organization email."],
    ["instagram", "This institution is verified through social media."],
    ["documents", "This institution is verified through documents."],
    ["staff", "This institution is verified by a staff decision."],
  ] as const)("says that the checkmark came through %s", async (tickPath, line) => {
    mountEnglish({ isVerified: true, tickPath });

    expect(heading("Verified institution")).toBeTruthy();
    shown(line);
    await screen.findByText("No requests yet");
  });

  it("says that staff still check the name, and then until when a proof can be sent", async () => {
    mountEnglish({ isVerified: true, tickPath: "domain" });
    await screen.findByText("No requests yet");
    shown(
      "Staff check the name of the institution before its first paid competition goes live. Estimated time: 24 hours on working days.",
    );
    cleanup();

    const dueAt = "2026-12-31T00:00:00.000Z";
    mountEnglish({ isVerified: true, tickPath: "domain", nameProofDueAt: dueAt });
    await screen.findByRole("heading", { name: "Documents" });

    const dueDate = formatDateIn(new Date(dueAt), "longDate", undefined, "en");
    const proofLine = `Staff asked for proof that this institution has the right to use the name Institusi Contoh. Send documents as proof before ${dueDate}. Without proof, the checkmark is removed automatically.`;
    expect(
      screen.getByText(
        (_, element) => element?.tagName === "P" && element.textContent === proofLine,
      ),
    ).toBeTruthy();
    shown(
      "This institution already has the checkmark. Send documents if staff ask for a name proof.",
    );
  });

  it("shows the staff row, and the empty history of a staff tick without a date", async () => {
    mountEnglish({ isVerified: true, tickPath: "staff", verifiedAt: "2026-11-05T03:00:00.000Z" });
    expect(await screen.findByText("Verified by Lombakita staff")).toBeTruthy();
    cleanup();

    mountEnglish({ isVerified: true, tickPath: "staff" });
    expect(
      await screen.findByText(
        "Lombakita staff verified this institution directly, without a document request.",
      ),
    ).toBeTruthy();
  });

  it("shows a rejection with the typed reason as it stands", async () => {
    mountEnglish({ rejectionReason: "Berkas tidak terbaca." });
    await screen.findByText("No requests yet");

    expect(heading("Verification not accepted")).toBeTruthy();
    shown("Rejected");
    shown("Reason from Lombakita staff:");
    shown("Berkas tidak terbaca.");
    shown("Fix the point above, then send new documents to be reviewed again.");
  });

  it("says that a request waits for review", async () => {
    stubHistory([SUBMISSION]);
    mountEnglish();

    expect(await screen.findByRole("heading", { name: "Waiting for review" })).toBeTruthy();
    shown("Staff are checking your request. Estimated time: 24 hours on working days.");
    shown(
      "While the review is running, you cannot send a new request yet, because the reviewer assesses the same files that you sent.",
    );
  });

  it("shows that a personal institution sends no documents", async () => {
    mountEnglish({ institutionType: "personal" });

    expect(
      await screen.findByText(
        "A personal institution gets the checkmark through an organization email or social media.",
      ),
    ).toBeTruthy();
  });

  it("names the columns, each type and each status of the history", async () => {
    const types = ["personal", "company", "foundation", "university", "campus_organization"];
    const statuses = ["pending_review", "approved", "rejected", "approved", "rejected"];
    stubHistory(
      types.map((targetInstitutionType, index) => ({
        ...SUBMISSION,
        id: `sub-${index}`,
        targetInstitutionType,
        status: statuses[index],
      })),
    );
    mountEnglish({ isVerified: true, tickPath: "documents" });

    const history = await screen.findByRole("region", { name: "Verification history" });
    for (const header of ["Institution type", "Status", "Documents", "Sent", "Notes"]) {
      expect(within(history).getAllByText(header).length).toBeGreaterThan(0);
    }
    const cellTexts = [
      "Personal",
      "Company",
      "Foundation",
      "University",
      "Campus organization",
      "Waiting for review",
      "Approved",
      "Rejected",
    ];
    for (const text of cellTexts) {
      expect(within(history).getAllByText(text).length).toBeGreaterThan(0);
    }
  });

  it.each([
    ["company", ["NPWP (taxpayer number)", "NIB (business identification number)"]],
    ["foundation", ["NPWP (taxpayer number)", "Deed of establishment", "SK Kemenkumham"]],
    ["university", ["SK pendirian (decree of establishment)"]],
    ["campus_organization", ["Organization reference letter", "KTM (student card)"]],
  ] as const)("names the documents of the type %s", async (institutionType, names) => {
    mountEnglish({ institutionType });
    await screen.findByRole("heading", { name: "Documents" });

    for (const name of names) {
      expect(button(`Choose file for ${name}`)).toBeTruthy();
    }
  });

  it("names the document that is missing", async () => {
    mountEnglish();

    fireEvent.click(await screen.findByRole("button", { name: "Send" }));

    const dialog = await screen.findByRole("dialog", { name: "Documents incomplete" });
    expect(
      within(dialog).getByText(
        "Choose a file for SK pendirian (decree of establishment) before you continue.",
      ),
    ).toBeTruthy();
    expect(within(dialog).getByRole("button", { name: "Got it" })).toBeTruthy();
    expect(mockSessionFetch).not.toHaveBeenCalled();
  });

  const sendTwoCompanyDocuments = async () => {
    const documents = ["npwp", "nib"].map((documentType) => ({
      documentType,
      uploadUrl: `https://storage.example/${documentType}`,
      r2Key: documentType,
    }));
    mockSessionFetch.mockResolvedValue(jsonAnswer(201, { documents }));
    const uploads = stubStorageUploads();
    mountEnglish({ institutionType: "company" });
    await press("en", "documents");
    await waitFor(() => expect(uploads).toHaveLength(1));
    return uploads;
  };

  const answerUploads = async (
    uploads: ReturnType<typeof stubStorageUploads>,
    statuses: [number, number],
  ) => {
    act(() => uploads[0]!.answer(statuses[0]));
    await waitFor(() => expect(uploads).toHaveLength(2));
    act(() => uploads[1]!.answer(statuses[1]));
  };

  it("says that the documents were sent", async () => {
    const uploads = await sendTwoCompanyDocuments();

    await answerUploads(uploads, [200, 200]);

    expect(
      await screen.findByText("Documents sent. We will review them within 1 to 3 working days."),
    ).toBeTruthy();
  });

  it("names each document that could not be uploaded", async () => {
    const uploads = await sendTwoCompanyDocuments();

    await answerUploads(uploads, [403, 403]);

    expect(
      await screen.findByText(
        "The request was created, but these documents could not be uploaded: NPWP (taxpayer number), NIB (business identification number). Contact Lombakita support.",
      ),
    ).toBeTruthy();
  });

  it("says that the domain matched", async () => {
    mockSessionFetch.mockResolvedValue(jsonAnswer(200, {}));
    mountEnglish();

    await press("en", "domain");

    expect(
      await screen.findByText("Domain matched. This institution now has the checkmark."),
    ).toBeTruthy();
  });

  it("says that the social media link was sent", async () => {
    mockSessionFetch.mockResolvedValue(jsonAnswer(201, {}));
    mountEnglish();

    await press("en", "instagram");

    expect(
      await screen.findByText("Link sent. Staff will check it within 24 hours on working days."),
    ).toBeTruthy();
  });

  it.each(["domain", "instagram", "documents"] as const)(
    "names a broken connection on the way %s",
    async (path) => {
      mockSessionFetch.mockRejectedValue(new TypeError("Failed to fetch"));
      mountEnglish();

      await press("en", path);

      const dialog = await failureDialog("en");
      expect(
        within(dialog).getByText("Could not send the request because of a connection problem."),
      ).toBeTruthy();
      expect(within(dialog).getByRole("button", { name: "Got it" })).toBeTruthy();
    },
  );

  it.each([
    ["Link copied to the clipboard.", async () => {}],
    [
      "Could not copy the link. Try again.",
      async () => {
        throw new Error("denied");
      },
    ],
  ])("answers a copy of the page link with %s", async (sentence, writeText) => {
    vi.stubGlobal("navigator", { clipboard: { writeText } });
    mountEnglish();

    fireEvent.click(await screen.findByRole("button", { name: "Copy link" }));

    expect(await screen.findByText(sentence)).toBeTruthy();
  });
});

const STORED_NOTES = [
  [
    "Ditutup karena centang institusi dicabut atau ditolak staf. Centang hanya dapat didapat lagi lewat dokumen.",
    "Closed because staff removed or turned down the checkmark of the institution. The checkmark can only be earned again through documents.",
  ],
  [
    "Ditutup karena centang sudah didapat lewat email organisasi.",
    "Closed because the checkmark was already earned through an organization email.",
  ],
  [
    "Ditutup karena staf meminta bukti nama. Bukti nama hanya dapat dikirim lewat dokumen.",
    "Closed because staff asked for a name proof. A name proof can only be sent through documents.",
  ],
  [
    "Ditutup karena centang institusi dicabut otomatis. Centang hanya dapat didapat lagi lewat dokumen.",
    "Closed because the checkmark of the institution was removed automatically. The checkmark can only be earned again through documents.",
  ],
  ["Dokumen buram, unggah ulang.", "Dokumen buram, unggah ulang."],
] as const;

describe.each(["id", "en"] as const)("a stored reason with the language %s", (language) => {
  it.each(STORED_NOTES)("shows the history note %s", async (indonesian, english) => {
    stubHistory([{ ...SUBMISSION, status: "rejected", reviewerNotes: indonesian }]);
    mountIn(language);

    const table = await screen.findByRole("table");
    const sentence = language === "en" ? english : indonesian;
    expect(within(table).getByText(sentence)).toBeTruthy();
  });

  it.each(STORED_NOTES)(
    "shows the note of an approved request and the rejection reason %s",
    async (indonesian, english) => {
      const sentence = language === "en" ? english : indonesian;

      stubHistory([{ ...SUBMISSION, status: "approved", reviewerNotes: indonesian }]);
      mountIn(language, { isVerified: true, tickPath: "documents" });
      await screen.findByRole("table");
      const statusBlock = document.querySelector(".verification-status-block") as HTMLElement;
      expect(statusBlock.textContent).toContain(sentence);
      cleanup();

      stubHistory();
      mountIn(language, { rejectionReason: indonesian });
      expect(screen.getByText(sentence)).toBeTruthy();
    },
  );
});

type RefusalRow = { code: string; path: Path; id: string; en: string };

const REFUSAL_ROWS: RefusalRow[] = [
  {
    code: "forbidden",
    path: "domain",
    id: "Hanya akun penyelenggara yang dapat mengajukan verifikasi institusi.",
    en: "Only an organizer account can request verification of an institution.",
  },
  {
    code: "rate_limited",
    path: "documents",
    id: "Terlalu banyak permintaan unggah. Coba lagi dalam beberapa menit.",
    en: "Too many upload requests. Try again in a few minutes.",
  },
  {
    code: "invalid_payload",
    path: "instagram",
    id: "Permintaan tidak dapat diproses. Muat ulang halaman lalu coba lagi.",
    en: "The request cannot be processed. Reload the page, then try again.",
  },
  {
    code: "verification_storage_unavailable",
    path: "documents",
    id: "Unggahan berkas sedang tidak tersedia. Coba lagi nanti.",
    en: "File uploads are not available right now. Try again later.",
  },
  {
    code: "institution_not_found",
    path: "domain",
    id: "Institusi tidak ditemukan, atau Anda bukan pemiliknya.",
    en: "The institution was not found, or you are not its owner.",
  },
  {
    code: "institution_verification_not_applicable",
    path: "documents",
    id: "Institusi pribadi mendapat centang lewat email organisasi atau media sosial.",
    en: "A personal institution gets the checkmark through an organization email or social media.",
  },
  {
    code: "institution_already_verified",
    path: "documents",
    id: "Institusi ini sudah terverifikasi.",
    en: "This institution is already verified.",
  },
  {
    code: "institution_tick_no_name_proof_asked",
    path: "documents",
    id: "Institusi ini sudah bercentang dan staf tidak meminta bukti nama, jadi tidak ada dokumen yang perlu dikirim.",
    en: "This institution already has the checkmark and staff have not asked for a name proof, so there is no document to send.",
  },
  {
    code: "missing_required_documents",
    path: "documents",
    id: "Lengkapi semua dokumen yang dibutuhkan lalu kirim lagi.",
    en: "Complete all the required documents, then send them again.",
  },
  {
    code: "verification_document_type_not_required",
    path: "documents",
    id: "Ada dokumen yang tidak dibutuhkan untuk tipe institusi ini. Muat ulang halaman lalu kirim lagi.",
    en: "A document was sent that this type of institution does not need. Reload the page, then send again.",
  },
  {
    code: "verification_document_type_repeated",
    path: "documents",
    id: "Satu jenis dokumen terkirim lebih dari sekali. Muat ulang halaman lalu kirim lagi.",
    en: "One kind of document was sent more than once. Reload the page, then send again.",
  },
  {
    code: "verification_document_file_type_not_allowed",
    path: "documents",
    id: "Format berkas tidak didukung. Gunakan PDF, JPG, JPEG, PNG, atau WEBP.",
    en: "This file format is not supported. Use a file in one of these formats: PDF, JPG, JPEG, PNG, WEBP.",
  },
  {
    code: "verification_document_too_large",
    path: "documents",
    id: "Ukuran berkas melebihi 50 MB.",
    en: "The file is larger than 50 MB.",
  },
  {
    code: "verification_submission_already_pending",
    path: "instagram",
    id: "Pengajuan verifikasi untuk institusi ini masih menunggu tinjauan.",
    en: "A verification request for this institution is still waiting for review.",
  },
  {
    code: "institution_tick_no_organization_email",
    path: "domain",
    id: "Konfirmasi email organisasi Anda dulu.",
    en: "Confirm your organization email first.",
  },
  {
    code: "institution_tick_no_website",
    path: "domain",
    id: "Isi situs web resmi institusi dulu.",
    en: "Enter the official website of the institution first.",
  },
  {
    code: "institution_tick_domain_mismatch",
    path: "domain",
    id: "Domain email organisasi Anda tidak sama dengan domain situs web institusi ini.",
    en: "The domain of your organization email is not the same as the domain of this institution's website.",
  },
  {
    code: "institution_tick_owner_trust_removed",
    path: "domain",
    id: "Status tepercaya akun Anda dicabut staf, jadi centang tidak dapat didapat lewat email organisasi.",
    en: "Staff removed the trusted status of your account, so the checkmark cannot be earned through an organization email.",
  },
  {
    code: "institution_tick_live_paid_competition",
    path: "domain",
    id: "Institusi ini punya lomba berbayar yang sedang tayang, jadi centang hanya bisa didapat lagi lewat dokumen agar staf memeriksa namanya.",
    en: "This institution has a published paid competition. The checkmark can only be earned again through documents, because staff need to check the name of the institution. A personal institution cannot send documents, so contact Lombakita staff through the Contact page instead.",
  },
  {
    code: "institution_name_proof_needs_documents",
    path: "instagram",
    id: "Selama bukti nama berjalan, nama institusi hanya dapat dibuktikan lewat dokumen. Kirim dokumen sebelum batas waktunya.",
    en: "While a name proof is running, the name of the institution can only be proven through documents. Send the documents before the deadline.",
  },
  {
    code: "institution_tick_instagram_invalid",
    path: "instagram",
    id: "Tautan belum benar. Gunakan tautan profil Instagram, TikTok, X, Facebook, LinkedIn, YouTube, atau Threads.",
    en: "The link is not correct yet. Use a profile link from Instagram, TikTok, X, Facebook, LinkedIn, YouTube or Threads.",
  },
  {
    code: "institution_tick_already_held",
    path: "instagram",
    id: "Institusi ini sudah memiliki centang. Kirim dokumen bila staf meminta bukti nama.",
    en: "This institution already has the checkmark. Send documents if staff ask for a name proof.",
  },
  {
    code: "unmapped_refusal_code",
    path: "domain",
    id: "Pengajuan gagal dikirim. Coba lagi.",
    en: "Could not send the request. Try again.",
  },
];

type ClosureRow = {
  cause: "staff" | "automatic";
  closedInstitutionId: "inst-1" | "inst-2";
  institutionType: "university" | "personal";
  id: string;
  en: string;
};

const CLOSURE_ROWS: ClosureRow[] = [
  {
    cause: "staff",
    closedInstitutionId: "inst-1",
    institutionType: "university",
    id: "Centang institusi ini dicabut atau ditolak staf, jadi centang hanya bisa didapat lagi lewat dokumen.",
    en: "The checkmark of this institution was removed or turned down by staff, so the checkmark can only be earned again through documents.",
  },
  {
    cause: "automatic",
    closedInstitutionId: "inst-1",
    institutionType: "university",
    id: "Centang institusi ini hilang karena nama atau situs webnya diubah saat bukti nama berjalan, atau karena bukti nama tidak dikirim tepat waktu, jadi centang hanya bisa didapat lagi lewat dokumen.",
    en: "The checkmark of this institution was lost because its name or website was changed while a name proof was running, or because the name proof was not sent in time, so the checkmark can only be earned again through documents.",
  },
  {
    cause: "staff",
    closedInstitutionId: "inst-2",
    institutionType: "university",
    id: "Centang institusi lain milik Anda dicabut atau ditolak staf, jadi centang hanya bisa didapat lagi lewat dokumen.",
    en: "The checkmark of another of your institutions was removed or turned down by staff, so the checkmark can only be earned again through documents.",
  },
  {
    cause: "automatic",
    closedInstitutionId: "inst-2",
    institutionType: "university",
    id: "Centang institusi lain milik Anda hilang karena nama atau situs webnya diubah saat bukti nama berjalan, atau karena bukti nama tidak dikirim tepat waktu, jadi centang hanya bisa didapat lagi lewat dokumen.",
    en: "The checkmark of another of your institutions was lost because its name or website was changed while a name proof was running, or because the name proof was not sent in time, so the checkmark can only be earned again through documents.",
  },
  {
    cause: "staff",
    closedInstitutionId: "inst-1",
    institutionType: "personal",
    id: "Centang institusi ini dicabut atau ditolak staf. Hubungi staf Lombakita lewat halaman kontak untuk memulihkannya.",
    en: "The checkmark of this institution was removed or turned down by staff. Contact Lombakita staff through the contact page to get it back.",
  },
  {
    cause: "automatic",
    closedInstitutionId: "inst-1",
    institutionType: "personal",
    id: "Centang institusi ini hilang karena nama atau situs webnya diubah saat bukti nama berjalan, atau karena bukti nama tidak dikirim tepat waktu. Hubungi staf Lombakita lewat halaman kontak untuk memulihkannya.",
    en: "The checkmark of this institution was lost because its name or website was changed while a name proof was running, or because the name proof was not sent in time. Contact Lombakita staff through the contact page to get it back.",
  },
  {
    cause: "staff",
    closedInstitutionId: "inst-2",
    institutionType: "personal",
    id: "Centang institusi lain milik Anda dicabut atau ditolak staf. Hubungi staf Lombakita lewat halaman kontak untuk memulihkannya.",
    en: "The checkmark of another of your institutions was removed or turned down by staff. Contact Lombakita staff through the contact page to get it back.",
  },
  {
    cause: "automatic",
    closedInstitutionId: "inst-2",
    institutionType: "personal",
    id: "Centang institusi lain milik Anda hilang karena nama atau situs webnya diubah saat bukti nama berjalan, atau karena bukti nama tidak dikirim tepat waktu. Hubungi staf Lombakita lewat halaman kontak untuk memulihkannya.",
    en: "The checkmark of another of your institutions was lost because its name or website was changed while a name proof was running, or because the name proof was not sent in time. Contact Lombakita staff through the contact page to get it back.",
  },
];

describe.each(["id", "en"] as const)("every refusal in both languages, %s", (language) => {
  it.each(REFUSAL_ROWS)("shows the sentence of $code", async (row) => {
    mockSessionFetch.mockResolvedValue(jsonAnswer(422, { error: { code: row.code } }));
    mountIn(language);

    await press(language, row.path);

    const dialog = await failureDialog(language);
    expect(within(dialog).getByText(row[language])).toBeTruthy();
  });

  it.each(CLOSURE_ROWS)(
    "shows the closure by $cause on $closedInstitutionId of a $institutionType institution",
    async (row) => {
      mockSessionFetch.mockResolvedValue(
        jsonAnswer(409, {
          error: {
            code: "institution_tick_path_a_closed",
            details: { cause: row.cause, closedInstitutionId: row.closedInstitutionId },
          },
        }),
      );
      mountIn(language, { institutionType: row.institutionType });

      await press(language, "domain");

      const dialog = await failureDialog(language);
      expect(within(dialog).getByText(row[language])).toBeTruthy();
    },
  );

  it.each(CLOSURE_ROWS)(
    "blocks the cards for a closure by $cause on $closedInstitutionId of a $institutionType institution",
    async (row) => {
      const key =
        row.closedInstitutionId === "inst-1" ? "workspaceClosure" : "otherWorkspaceClosure";
      mountIn(language, {
        institutionType: row.institutionType,
        tickState: tickStateWith({ [key]: row.cause }),
      });
      await screen.findByRole("heading", {
        name: language === "en" ? "Official social media" : "Media sosial resmi",
      });

      const blockedCards = key === "workspaceClosure" ? 2 : 1;
      expect(screen.getAllByText(row[language])).toHaveLength(blockedCards);
    },
  );
});

const DOCUMENT_LIMIT_BYTES = 50 * 1024 * 1024;

const sendOneDocumentOfSize = async (language: AppLanguage, sizeBytes: number) => {
  mountIn(language);
  const sendButton = await screen.findByRole("button", {
    name: PATH_BUTTONS[language].documents,
  });
  const file = new File(["%PDF-1.4"], "sk-pendirian.pdf", { type: "application/pdf" });
  Object.defineProperty(file, "size", { value: sizeBytes });
  fireEvent.change(document.getElementById("doc-sk_pendirian")!, { target: { files: [file] } });
  fireEvent.click(sendButton);
  await act(async () => {});
};

describe("a verification document that the page does not send", () => {
  it.each([
    ["id", 0, "Berkas kosong. Pilih berkas lain."],
    ["en", 0, "The file is empty. Choose another file."],
    ["id", DOCUMENT_LIMIT_BYTES + 1, "Ukuran berkas melebihi 50 MB."],
    ["en", DOCUMENT_LIMIT_BYTES + 1, "The file is larger than 50 MB."],
  ] as const)(
    "sends no request in %s for a document of %i bytes",
    async (language, sizeBytes, sentence) => {
      mockSessionFetch.mockResolvedValue(jsonAnswer(400, {}));

      await sendOneDocumentOfSize(language, sizeBytes);

      expect(mockSessionFetch).not.toHaveBeenCalled();
      const dialog = await failureDialog(language);
      expect(within(dialog).getByText(sentence)).toBeTruthy();
    },
  );
});

describe("a submission of documents refused for its payload", () => {
  it.each([
    ["id", "Muat ulang halaman, lalu unggah berkas sekali lagi."],
    ["en", "Reload the page, then upload the file again."],
  ] as const)("says in %s to upload the file again", async (language, sentence) => {
    mockSessionFetch.mockResolvedValue(jsonAnswer(422, { error: { code: "invalid_payload" } }));
    mountIn(language);

    await press(language, "documents");

    const dialog = await failureDialog(language);
    expect(within(dialog).getByText(sentence)).toBeTruthy();
  });
});

describe("a sentence any route can send, on the verification page in English", () => {
  it("reads in English", async () => {
    mockSessionFetch.mockResolvedValue(jsonAnswer(401, { error: { code: "unauthenticated" } }));
    mountIn("en");

    await press("en", "domain");

    const dialog = await failureDialog("en");
    expect(
      within(dialog).getByText("Your session has ended. Sign in again, then try again."),
    ).toBeTruthy();
  });
});
