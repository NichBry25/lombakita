// @vitest-environment node

// The registration-detail page of a participant, with the notice and the paused panels of a
// competition under staff review. The page is rendered for real; the services it reads, the three
// panels and the page header are doubles, and each panel double prints the value the page handed it.

import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import {
  COMPETITION_UNDER_REVIEW_BODY,
  COMPETITION_UNDER_REVIEW_TITLE,
} from "@/lib/competitions/competition-freeze-copy";
import { logger } from "@/lib/logger";

const mocks = vi.hoisted(() => ({
  requireRolePage: vi.fn(),
  getView: vi.fn(),
  listDocumentRequests: vi.fn(),
  loadPayment: vi.fn(),
  findOpenRemovalReason: vi.fn(),
  getGroupLink: vi.fn(),
  markSeen: vi.fn(),
  notFound: vi.fn(),
}));

vi.mock("next/navigation", () => ({ notFound: mocks.notFound }));
vi.mock("@/server/candidate-registrations/registration-seen-service", () => ({
  markOwnRegistrationSeen: mocks.markSeen,
}));
vi.mock("@/server/registrations/group-link-service", () => ({
  getGroupLinkForRegistration: mocks.getGroupLink,
}));
vi.mock("@/server/db/client", () => ({ getDb: vi.fn(() => ({})) }));
vi.mock("@/server/participants/participant-removal-service", () => ({
  findOpenRemovalReason: mocks.findOpenRemovalReason,
}));
vi.mock("@/components/ui", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  PageHeader: ({ description }: { description?: string }) => <p>{`HEADER:${description}`}</p>,
}));
vi.mock("@/server/auth/page-guard", () => ({ requireRolePage: mocks.requireRolePage }));
vi.mock("@/server/submissions/submission-service", () => ({
  getSubmissionViewForRegistration: mocks.getView,
}));
vi.mock("@/server/registration-documents/registration-document-service", () => ({
  listDocumentRequestsForRegistration: mocks.listDocumentRequests,
}));
vi.mock("@/server/finance/candidate-payment-view", () => ({
  loadCandidatePaymentView: mocks.loadPayment,
}));
vi.mock("@/components/finance/candidate-payment-panel", () => ({
  CandidatePaymentPanel: ({ payment }: { payment: { competitionUnderReview: boolean } }) => (
    <div>{`PAY:${payment.competitionUnderReview}`}</div>
  ),
}));
vi.mock("@/components/registration-documents/candidate-document-request-panel", () => ({
  CandidateDocumentRequestPanel: ({ uploadsPaused }: { uploadsPaused: boolean }) => (
    <div>{`DOCS:${uploadsPaused}`}</div>
  ),
}));
vi.mock("@/components/submissions/submission-shell", () => ({
  SubmissionShell: ({ uploadsPaused }: { uploadsPaused: boolean }) => (
    <div>{`SHELL:${uploadsPaused}`}</div>
  ),
}));

import SubmissionPage from "./page";

const viewOf = (competitionUnderReview: boolean) => ({
  competitionId: "comp-1",
  competitionTitle: "Lomba Desain Poster",
  cabangTitle: null,
  registrationStatus: "confirmed",
  registrationType: "individual",
  eventStartAt: null,
  eventEndAt: null,
  windowOpen: true,
  competitionUnderReview,
  submission: null,
});

const paymentViewOf = (competitionUnderReview: boolean) => ({
  competitionId: "comp-1",
  currency: "IDR",
  owedAmount: 150_000,
  priceNow: null,
  dueAt: null,
  deadlineSuspended: false,
  competitionUnderReview,
  status: "pending",
  registrationStatus: "confirmed",
  registrationCancellationReason: null,
  instructions: null,
  proof: null,
  isPayer: true,
  canSubmitProof: false,
  canResubmitProof: false,
});

const renderPage = async (): Promise<string> => {
  const element = await SubmissionPage({ params: Promise.resolve({ registrationId: "reg-1" }) });
  return renderToStaticMarkup(element);
};

// The notice of one tone: from its data-tone attribute to the end of its body.
const noticesOfTone = (html: string, tone: string): string[] =>
  html
    .split(`data-tone="${tone}"`)
    .slice(1)
    .map((rest) => rest.slice(0, rest.indexOf("</div></div>")));

beforeEach(() => {
  mocks.requireRolePage.mockResolvedValue({ user: { id: "user-7" } });
  mocks.listDocumentRequests.mockResolvedValue([]);
  mocks.findOpenRemovalReason.mockResolvedValue(null);
  mocks.getGroupLink.mockReset();
  mocks.getGroupLink.mockResolvedValue(null);
  mocks.markSeen.mockReset();
  mocks.markSeen.mockResolvedValue(undefined);
  mocks.notFound.mockReset();
});

describe("the registration-detail page marks the registration seen", () => {
  it("marks the registration in the address seen for the signed-in user", async () => {
    mocks.getView.mockResolvedValue(viewOf(false));
    mocks.loadPayment.mockResolvedValue(null);

    await renderPage();

    expect(mocks.markSeen.mock.calls).toEqual([["reg-1", "user-7"]]);
  });

  it("renders the page when the seen mark fails", async () => {
    mocks.getView.mockResolvedValue(viewOf(false));
    mocks.loadPayment.mockResolvedValue(null);
    mocks.markSeen.mockRejectedValue(new Error("database down"));
    const warnSpy = vi.spyOn(logger, "warn").mockImplementation(() => undefined);

    try {
      const html = await renderPage();

      expect(html).toContain("SHELL:false");
      expect(mocks.markSeen).toHaveBeenCalledTimes(1);
      expect(warnSpy.mock.calls).toEqual([
        [
          "registration.seen_mark.failed",
          { registrationId: "reg-1", userId: "user-7", error: "database down" },
        ],
      ]);
    } finally {
      warnSpy.mockRestore();
    }
  });

  it("marks nothing when the caller cannot open the registration", async () => {
    mocks.getView.mockResolvedValue(null);
    mocks.notFound.mockImplementation(() => {
      throw new Error("NEXT_NOT_FOUND");
    });

    const rendered = await renderPage().then(
      () => null,
      (error: unknown) => error,
    );

    expect(mocks.markSeen).not.toHaveBeenCalled();
    expect((rendered as Error).message).toBe("NEXT_NOT_FOUND");
  });
});

describe("the registration-detail page group row", () => {
  const LINK = "https://chat.whatsapp.com/ABC123";

  it("shows the group row with the link and the words Buka grup", async () => {
    mocks.getView.mockResolvedValue(viewOf(false));
    mocks.loadPayment.mockResolvedValue(null);
    mocks.getGroupLink.mockResolvedValue(LINK);

    const html = await renderPage();

    expect(html).toContain("Grup peserta");
    expect(html).toContain("Buka grup");
    expect(html).toContain(`href="${LINK}"`);
    expect(html).toContain('target="_blank"');
    expect(html).toContain('rel="noopener noreferrer"');
  });

  it("shows no group row when there is no link", async () => {
    mocks.getView.mockResolvedValue(viewOf(false));
    mocks.loadPayment.mockResolvedValue(null);

    const html = await renderPage();

    expect(html).not.toContain("Grup peserta");
    expect(html).not.toContain("Buka grup");
  });

  it("reads the link for the registration in the address and the signed-in user", async () => {
    mocks.getView.mockResolvedValue(viewOf(false));
    mocks.loadPayment.mockResolvedValue(null);

    await renderPage();

    expect(mocks.getGroupLink.mock.calls).toEqual([["reg-1", "user-7"]]);
  });

  it("keeps the group row while the competition is under review", async () => {
    mocks.getView.mockResolvedValue(viewOf(true));
    mocks.loadPayment.mockResolvedValue(null);
    mocks.getGroupLink.mockResolvedValue(LINK);

    const html = await renderPage();

    expect(html).toContain(COMPETITION_UNDER_REVIEW_TITLE);
    expect(html).toContain("Buka grup");
  });
});

describe("the registration-detail page of a participant the host removed", () => {
  it("says the host removed them, with the reason word for word", async () => {
    mocks.getView.mockResolvedValue({ ...viewOf(false), registrationStatus: "cancelled" });
    mocks.loadPayment.mockResolvedValue(null);
    mocks.findOpenRemovalReason.mockResolvedValue("Karya bukan buatan sendiri");

    const html = await renderPage();

    expect(noticesOfTone(html, "warning").join(" ")).toContain(
      "Anda dihapus dari kompetisi ini oleh penyelenggara. Alasan: Karya bukan buatan sendiri",
    );
    expect(mocks.findOpenRemovalReason).toHaveBeenCalledWith({}, "user-7", "comp-1");
  });

  it("says nothing about a removal when the host removed no one", async () => {
    mocks.getView.mockResolvedValue(viewOf(false));
    mocks.loadPayment.mockResolvedValue(null);

    const html = await renderPage();

    expect(html).not.toContain("Anda dihapus dari kompetisi ini");
  });
});

describe("the registration-detail page of a competition under staff review", () => {
  it("shows the under-review banner and pauses the panels of a frozen competition", async () => {
    mocks.getView.mockResolvedValue(viewOf(true));
    mocks.loadPayment.mockResolvedValue(paymentViewOf(true));

    const html = await renderPage();

    const warnings = noticesOfTone(html, "warning").join(" ");
    expect(warnings).toContain(COMPETITION_UNDER_REVIEW_TITLE);
    expect(warnings).toContain(COMPETITION_UNDER_REVIEW_BODY);
    expect(html).toContain("PAY:true");
    expect(html).toContain("DOCS:true");
    expect(html).toContain("SHELL:true");
  });

  it("shows no banner and pauses nothing on a live competition", async () => {
    mocks.getView.mockResolvedValue(viewOf(false));
    mocks.loadPayment.mockResolvedValue(paymentViewOf(false));

    const html = await renderPage();

    expect(html).not.toContain(COMPETITION_UNDER_REVIEW_TITLE);
    expect(html).toContain("PAY:false");
    expect(html).toContain("DOCS:false");
    expect(html).toContain("SHELL:false");
  });

  it("names the cabang in the header", async () => {
    const sentence =
      "Unggah karya Anda selama pengumpulan masih dibuka. Karya terakhir yang Anda unggah adalah yang dinilai.";
    mocks.loadPayment.mockResolvedValue(null);

    mocks.getView.mockResolvedValue({ ...viewOf(false), cabangTitle: "Fisika" });
    expect(await renderPage()).toContain(`HEADER:Cabang Fisika. ${sentence}`);

    mocks.getView.mockResolvedValue(viewOf(false));
    expect(await renderPage()).toContain(`HEADER:${sentence}`);
  });

  it("shows the banner on a free competition, which has no payment panel", async () => {
    mocks.getView.mockResolvedValue(viewOf(true));
    mocks.loadPayment.mockResolvedValue(null);

    const html = await renderPage();

    expect(html).toContain(COMPETITION_UNDER_REVIEW_TITLE);
    expect(html).not.toContain("PAY:");
    expect(html).toContain("DOCS:true");
    expect(html).toContain("SHELL:true");
  });
});
