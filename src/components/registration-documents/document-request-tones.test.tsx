// @vitest-environment jsdom

// The same document request through the two real panels: the candidate waits on the organiser's
// verdict while the organiser's turn has come.

import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { UIPrimitivesProvider } from "@/components/ui/primitives";
import { documentRequestStatusLabelsOf } from "@/lib/registration-documents/request-status";
import {
  CandidateDocumentRequestPanel,
  type CandidateDocumentRequest,
} from "./candidate-document-request-panel";
import {
  OrganiserDocumentRequestPanel,
  type OrganiserDocumentRequest,
} from "./organiser-document-request-panel";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }) }));

afterEach(() => {
  cleanup();
});

const FILE_WAITING = {
  id: "file-1",
  originalFileName: "kartu.pdf",
  fileSizeBytes: 1024,
  createdAt: "2026-11-20T03:00:00.000Z",
};

const DUE_AT = "2030-01-01T00:00:00.000Z";

const candidateRequestWithFileWaiting: CandidateDocumentRequest = {
  id: "req-1",
  title: "Kartu pelajar",
  instructions: null,
  dueAt: DUE_AT,
  status: "submitted",
  scope: "each_member",
  displayStatus: "submitted",
  isOverdue: false,
  isLate: false,
  uploadsClosedAtStart: false,
  reviewNote: null,
  files: [FILE_WAITING],
};

const organiserRequestWithFileWaiting: OrganiserDocumentRequest = {
  id: "req-1",
  title: "Kartu pelajar",
  instructions: null,
  dueAt: DUE_AT,
  status: "submitted",
  displayStatus: "submitted",
  isOverdue: false,
  isLate: false,
  reviewNote: null,
  revisionCount: 0,
  files: [{ ...FILE_WAITING, uploaderName: "Sari" }],
};

const statusToneShown = (status: "submitted" | "requested" = "submitted"): string | null => {
  const label = documentRequestStatusLabelsOf("id")[status];
  const badge = screen
    .getAllByText(label)
    .find((element) => element.classList.contains("status-badge"));
  return badge?.getAttribute("data-status") ?? null;
};

describe("the tone of a request with a file waiting for the organiser", () => {
  it("is awaiting in the candidate's panel", () => {
    render(
      <UIPrimitivesProvider>
        <CandidateDocumentRequestPanel
          step={1}
          expectedUserId="user-1"
          uploadsPaused={false}
          requests={[candidateRequestWithFileWaiting]}
        />
      </UIPrimitivesProvider>,
    );

    expect(statusToneShown()).toBe("awaiting");
  });

  it("is open in the organiser's panel", () => {
    render(
      <UIPrimitivesProvider>
        <OrganiserDocumentRequestPanel
          expectedUserId="user_1"
          institutionSlug="inst-1"
          competitionId="comp-1"
          registrationId="reg-1"
          requests={[organiserRequestWithFileWaiting]}
        />
      </UIPrimitivesProvider>,
    );

    expect(statusToneShown()).toBe("open");
  });
});

const DAY_MS = 24 * 60 * 60 * 1000;

const renderCandidatePanelDueInDays = (days: number) => {
  const waitingForUpload: CandidateDocumentRequest = {
    ...candidateRequestWithFileWaiting,
    dueAt: new Date(Date.now() + days * DAY_MS).toISOString(),
    status: "requested",
    displayStatus: "requested",
    files: [],
  };
  render(
    <UIPrimitivesProvider>
      <CandidateDocumentRequestPanel
        step={1}
        expectedUserId="user-1"
        uploadsPaused={false}
        requests={[waitingForUpload]}
      />
    </UIPrimitivesProvider>,
  );
};

describe("the tone of a request that waits for the candidate's upload", () => {
  it("is closing with six days left", () => {
    renderCandidatePanelDueInDays(6);

    expect(statusToneShown("requested")).toBe("closing");
  });

  it("is open with eight days left", () => {
    renderCandidatePanelDueInDays(8);

    expect(statusToneShown("requested")).toBe("open");
  });
});
