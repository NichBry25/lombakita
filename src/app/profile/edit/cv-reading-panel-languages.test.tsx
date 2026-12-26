// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { LanguageProvider } from "@/components/language/language-context";
import { UIPrimitivesProvider } from "@/components/ui/primitives";
import type { CvProposal } from "@/server/user-profile/cv-reader-core";

const { refresh } = vi.hoisted(() => ({ refresh: vi.fn() }));

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));

import { CvReadingPanel } from "./cv-reading-panel";

const PROPOSAL: CvProposal = {
  bio: "Backend developer.",
  experiences: [
    {
      title: "Developer",
      organizationName: "Lombakita",
      location: null,
      startDate: null,
      endDate: null,
      isCurrent: false,
      description: null,
    },
  ],
  educations: [
    {
      school: "ITB",
      degree: null,
      fieldOfStudy: null,
      description: null,
      startYear: null,
      endYear: null,
    },
  ],
  skills: [{ name: "Python" }, { name: "Go" }],
  certifications: [
    {
      name: "AWS",
      issuer: "Amazon",
      issueDate: null,
      expiryDate: null,
      credentialId: null,
      credentialUrl: null,
    },
  ],
  socialLinks: [{ platform: "github", url: "https://github.test/dimas" }],
};

const INTRO =
  "The sections below will replace what is on your profile. Uncheck a section that you do not want to replace.";

const jsonResponse = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

const answerInTurn = (...answers: Response[]) => {
  const fetchMock = vi.fn();
  for (const answer of answers) fetchMock.mockResolvedValueOnce(answer);
  vi.stubGlobal("fetch", fetchMock);
};

const renderPanel = () =>
  render(
    <LanguageProvider language="en">
      <UIPrimitivesProvider>
        <CvReadingPanel
          expectedUserId="user-1"
          onImported={vi.fn()}
          onFinished={vi.fn()}
          hasOpenInput={() => false}
          onImportStarted={vi.fn()}
          onImportFailed={vi.fn()}
        />
      </UIPrimitivesProvider>
    </LanguageProvider>,
  );

const pressSave = () => fireEvent.click(screen.getByRole("button", { name: "Save" }));

const showProposal = async () => {
  await screen.findByRole("heading", { name: "CV" });
};

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("reading a CV in English", () => {
  it("says that the CV is being read", () => {
    vi.stubGlobal("fetch", vi.fn().mockReturnValue(new Promise(() => {})));

    renderPanel();

    expect(screen.getByRole("status").textContent).toContain("Reading the CV...");
  });

  it("names all six sections and adds the sentence about certificates", async () => {
    answerInTurn(jsonResponse({ proposal: PROPOSAL }));
    renderPanel();

    await showProposal();

    for (const name of [
      "Summary",
      "Experience (1)",
      "Education (1)",
      "Skills (2)",
      "Certifications (1)",
      "Links (1)",
    ]) {
      expect(screen.getByRole("checkbox", { name })).toBeTruthy();
    }
    expect(
      screen.getByText(`${INTRO} Certifications that already have a file are kept.`),
    ).toBeTruthy();
    expect(screen.getByRole("button", { name: "Dismiss" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Save" })).toBeTruthy();
  });

  it("asks for a section when none is checked", async () => {
    answerInTurn(jsonResponse({ proposal: { bio: "Backend developer." } }));
    renderPanel();
    await showProposal();
    expect(screen.getByText(INTRO)).toBeTruthy();

    fireEvent.click(screen.getByRole("checkbox", { name: "Summary" }));

    expect(screen.getByText("Check at least one section to save.")).toBeTruthy();
  });

  it("says that nothing was found", async () => {
    answerInTurn(jsonResponse({ proposal: {} }));

    renderPanel();

    expect(
      await screen.findByText(
        "This CV cannot be read automatically. Fill in your profile yourself.",
      ),
    ).toBeTruthy();
  });

  it("says that the profile is updated", async () => {
    answerInTurn(jsonResponse({ proposal: PROPOSAL }), jsonResponse({}));
    renderPanel();
    await showProposal();

    pressSave();

    expect(await screen.findByText("Profile updated from the CV.")).toBeTruthy();
  });

  it.each([
    [
      "a reading refused with a code",
      jsonResponse({ error: { code: "profile_resume_not_found" } }, 404),
      "The CV was not found. Upload your CV again.",
    ],
    [
      "a reading that failed with no code",
      jsonResponse({}, 500),
      "Could not read the CV. Fill in your profile yourself.",
    ],
  ])("names %s", async (_case, answer, sentence) => {
    answerInTurn(answer);

    renderPanel();

    expect(await screen.findByText(sentence)).toBeTruthy();
  });

  it.each([
    [
      "a save refused with a code",
      jsonResponse({ error: { code: "profile_collection_limit_reached" } }, 409),
      "One section holds 50 entries at most.",
    ],
    [
      "a save that failed with no code",
      jsonResponse({}, 500),
      "Could not save what was read from the CV. Try again.",
    ],
  ])("names %s", async (_case, answer, sentence) => {
    answerInTurn(jsonResponse({ proposal: PROPOSAL }), answer);
    renderPanel();
    await showProposal();

    pressSave();

    expect(await screen.findByText(sentence)).toBeTruthy();
  });
});
