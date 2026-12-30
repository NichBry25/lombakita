// @vitest-environment jsdom

import { useContext } from "react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { LanguageProvider } from "@/components/language/language-context";
import { PageTransitionProvider } from "@/components/ui/page-transition";
import { UIPrimitivesProvider } from "@/components/ui/primitives";
import { getCompetitionLocationLabel } from "@/lib/competitions/locations";
import { competitionLocationOptionsIn } from "@/lib/competitions/locations";
import type { AppLanguage } from "@/lib/language/app-languages";
import type { CompetitionPublishReadiness } from "@/server/competitions/competition-publish-readiness";
import type { HostedCategoryResponse } from "@/server/competitions/hosted-cabang-service";
import {
  CompetitionScheduleContext,
  describePartLoadFailure,
  useCompetitionEditorPart,
} from "./competition-editor-parts";
import type { CompetitionStep } from "./competition-steps";
import { InstitutionCompetitionEditShell } from "./institution-competition-edit-shell";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/institution/institusi-contoh/competitions/lomba-contoh-2026/edit",
}));

vi.mock("@/lib/competitions/locations", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/competitions/locations")>();
  return {
    ...actual,
    getCompetitionLocationLabel: vi.fn(actual.getCompetitionLocationLabel),
    competitionLocationOptionsIn: vi.fn(actual.competitionLocationOptionsIn),
  };
});

vi.mock("./competition-editor-parts", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./competition-editor-parts")>();
  return { ...actual, describePartLoadFailure: vi.fn(actual.describePartLoadFailure) };
});

beforeAll(() => {
  if (!Element.prototype.scrollIntoView) {
    Element.prototype.scrollIntoView = () => {};
  }
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

const DAY = 24 * 60 * 60 * 1000;
const inDays = (days: number) => new Date(Date.now() + days * DAY).toISOString();
const EDIT_URL = "/institution/institusi-contoh/competitions/lomba-contoh-2026/edit";

const DRAFT = {
  id: "comp_1",
  slug: "lomba-contoh-2026",
  title: "Lomba Contoh 2026",
  description: "Deskripsi lomba untuk pengujian.",
  mode: "individual",
  location: "online",
  status: "draft",
  allowCancellation: false,
  cancellationCutoffDays: null,
  registrationStartAt: inDays(7),
  eventStartAt: inDays(30),
  eventEndAt: inDays(31),
};
const PUBLISHED = {
  ...DRAFT,
  status: "published",
  allowCancellation: true,
  cancellationCutoffDays: 3,
};

const READY: CompetitionPublishReadiness = { canPublish: true, blockers: [] };

const CABANG: HostedCategoryResponse = {
  id: "cat_1",
  position: 0,
  title: "Cabang 1",
  registrationEnd: { date: "2027-03-10", time: null },
  submissionDeadline: { date: "2027-03-24", time: null },
  audience: ["umum"],
  mode: "individual",
  minTeamSize: null,
  maxTeamSize: null,
  feeState: "free",
  feeWaves: [],
  topics: ["hackathon"],
  description: null,
  minimumParticipantEntries: null,
  groupLinks: [],
  resultAnnouncement: { date: "2027-03-27", time: null },
};
const PAID_CABANG: HostedCategoryResponse = {
  ...CABANG,
  feeState: "stated",
  feeWaves: [{ amount: 50000, endsOn: null }],
};

const jsonResponse = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });

const refusal = (code: string, details?: unknown) =>
  jsonResponse(409, { error: { code, details } });

type Server = {
  competition?: Record<string, unknown>;
  readiness?: CompetitionPublishReadiness;
  load?: () => Response;
  cabang?: HostedCategoryResponse[] | null;
  patch?: () => Response | Promise<Response>;
  publish?: () => Response | Promise<Response>;
  feeRule?: () => Response;
};

const stubServer = (server: Server = {}) => {
  const answer = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = String(input);
    const method = init?.method ?? "GET";
    if (url.endsWith("/categories")) {
      if (server.cabang === null) return jsonResponse(500, {});
      return jsonResponse(200, { categories: server.cabang ?? [CABANG] });
    }
    if (url.endsWith("/contacts")) return jsonResponse(200, { contacts: [] });
    if (method === "PATCH") return server.patch?.() ?? jsonResponse(200, {});
    if (method === "POST") return server.publish?.() ?? jsonResponse(200, {});
    if (url === "/api/v1/competitions/comp_1") {
      return (
        server.load?.() ??
        jsonResponse(200, {
          competition: server.competition ?? DRAFT,
          publishReadiness: server.readiness ?? READY,
        })
      );
    }
    return server.feeRule?.() ?? jsonResponse(500, {});
  };
  const fetchMock = vi.fn(answer);
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
};

// Draws the dates the shell hands to the Linimasa, with their lock sentences.
const ScheduleProbe = () => {
  const schedule = useContext(CompetitionScheduleContext);
  return (
    <>
      {schedule?.mainPoints.map((point) => (
        <div key={point.key} data-testid={point.key}>
          <span>{point.label}</span>
          {point.lockHint}
          {point.lockError}
          <span>{point.error}</span>
        </div>
      ))}
    </>
  );
};

const RefusedPart = () => {
  useCompetitionEditorPart("topics", true, async () => ({ ok: false, errorMessage: "Ditolak." }));
  return null;
};

type Page = {
  language?: AppLanguage;
  step?: CompetitionStep;
  readiness?: CompetitionPublishReadiness;
  part?: React.ReactNode;
};

const pageOf = ({ language = "en", step, readiness = READY, part }: Page) => (
  <LanguageProvider language={language}>
    <UIPrimitivesProvider>
      <PageTransitionProvider>
        <InstitutionCompetitionEditShell
          institutionSlug="institusi-contoh"
          competitionId="comp_1"
          expectedUserId="org_1"
          initialPublishReadiness={readiness}
          initialImages={[]}
          step={step}
          stepChildren={{ 3: <ScheduleProbe /> }}
          contactEditor={<p>contacts</p>}
        >
          {part ?? <ScheduleProbe />}
        </InstitutionCompetitionEditShell>
      </PageTransitionProvider>
    </UIPrimitivesProvider>
  </LanguageProvider>
);

const loaded = () => waitFor(() => expect(document.querySelector("h1")).not.toBeNull());

const open = async (page: Page = {}, server: Server = {}) => {
  const fetchMock = stubServer(server);
  const view = render(pageOf(page));
  await loaded();
  return { view, fetchMock };
};

const textOf = (element: Element | null | undefined): string =>
  (element?.textContent ?? "").replace(/\s+/g, " ").trim();
const subLine = () => textOf(document.querySelector(".tile-header-sub-line"));
const link = (name: string) => screen.getByRole("link", { name });
const summaryTerms = () => [...document.querySelectorAll(".edit-summary-rows dt")].map(textOf);
const reasonItems = () => [...document.querySelectorAll(".publish-reasons-list li")].map(textOf);
const button = (name: string) => screen.getByRole("button", { name });
const press = (name: string) => fireEvent.click(button(name));
// Step 5 opens the publish button only once the reads that follow the load have answered.
const pressOnceOpen = async (name: string) => {
  await waitFor(() => expect(button(name).hasAttribute("disabled")).toBe(false));
  press(name);
};

// A save sends the main fields only when one of them changed.
const editDescription = () => {
  const field = screen.getByLabelText(/^(Deskripsi|Description)/);
  fireEvent.change(field, { target: { value: "Deskripsi baru" } });
};
const typeInto = (label: RegExp | string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });

const STEP_NAMES = [
  "Basic information",
  "Details and participants",
  "Schedule",
  "Payment and cancellation",
  "Review and publish",
];

describe("the page that edits a draft in English", () => {
  it("reads in English at step 1", async () => {
    await open({ step: 1 });

    expect(subLine()).toBe("Step 1 of 5 · Basic information · * required");
    expect(screen.getByRole("heading", { level: 2, name: "Main information" })).toBeTruthy();
    expect(screen.getByLabelText(/^Title/)).toBeTruthy();
    expect(screen.getByLabelText(/^Description/)).toBeTruthy();
    expect(screen.getByLabelText("Slug")).toBeTruthy();
    expect(screen.getByLabelText("Guidebook link")).toBeTruthy();
    expect(screen.getByText("Use lowercase letters, numbers and hyphens.")).toBeTruthy();
    expect(
      screen.getByText("A link to the competition guidebook. Lombakita does not store the file."),
    ).toBeTruthy();
    expect(screen.getByRole("heading", { level: 3, name: "Competition posters" })).toBeTruthy();
    expect(
      screen.getByText(
        "Up to 10 images in one of these formats: JPEG, PNG or WebP, each up to 8 MB. The first image becomes the card cover and the link preview image.",
      ),
    ).toBeTruthy();
    expect(screen.getByRole("navigation", { name: "Competition steps" })).toBeTruthy();
    for (const name of [...STEP_NAMES.slice(1), "Main information", "Competition documents"]) {
      expect(link(name)).toBeTruthy();
    }
    expect(link("Committee contacts")).toBeTruthy();
    expect(button("Exit")).toBeTruthy();
    expect(button("Continue")).toBeTruthy();
  });

  it("reads in English at step 2", async () => {
    await open({ step: 2 }, { competition: { ...DRAFT, location: "offline" } });

    expect(subLine()).toContain("Step 2 of 5 · Details and participants · * required");
    expect(screen.getByRole("heading", { level: 2, name: /^Location/ }).textContent).toBe(
      "Location * (required)",
    );
    expect(screen.getByLabelText(/^City/)).toBeTruthy();
    for (const name of ["Location", "Competition branches", "Eligibility"]) {
      expect(link(name)).toBeTruthy();
    }
    expect(link("Participant documents")).toBeTruthy();
    expect(button("Save and exit")).toBeTruthy();
    expect(button("Back")).toBeTruthy();
  });

  it("asks for a location in English", async () => {
    await open({ step: 2 }, { competition: { ...DRAFT, location: null } });

    expect(screen.getByText("Choose a location")).toBeTruthy();
    expect(screen.getByText("1", { selector: "strong" }).parentElement?.textContent).toBe(
      "1 required field is not filled in",
    );
  });

  it("reads in English at step 3", async () => {
    await open({ step: 3 });

    expect(subLine()).toBe("Step 3 of 5 · Schedule · * required");
    expect(textOf(screen.getByTestId("registrationStart"))).toBe("Registration opens");
    expect(textOf(screen.getByTestId("eventStart"))).toBe("Event start");
    expect(textOf(screen.getByTestId("eventEnd"))).toBe("Event end");
  });

  it("reads in English at step 4", async () => {
    await open({ step: 4 }, { competition: { ...DRAFT, allowCancellation: true } });

    expect(subLine()).toBe("Step 4 of 5 · Payment and cancellation");
    expect(
      screen.getByRole("heading", { level: 2, name: "Participant cancellation policy" }),
    ).toBeTruthy();
    expect(screen.getByLabelText("Let participants cancel their own registration")).toBeTruthy();
    expect(screen.getByLabelText(/^Cancellation deadline/)).toBeTruthy();
    expect(screen.getByText("days before the event starts")).toBeTruthy();
    expect(link("Cancellation")).toBeTruthy();
    expect(link("Registration fee")).toBeTruthy();
  });

  it("counts one day before the event in the singular", async () => {
    await open({ step: 4 }, { competition: { ...DRAFT, allowCancellation: true } });

    typeInto(/^Cancellation deadline/, "1");

    expect(screen.getByText("day before the event starts")).toBeTruthy();
  });

  it("reads in English at step 5", async () => {
    const competition = {
      ...DRAFT,
      location: "offline",
      allowCancellation: true,
      cancellationCutoffDays: 3,
    };
    await open({ step: 5 }, { competition, cabang: [] });

    expect(subLine()).toBe("Step 5 of 5 · Review and publish");
    for (const name of STEP_NAMES.slice(0, 4)) {
      expect(screen.getByRole("heading", { level: 2, name })).toBeTruthy();
      expect(link(`Edit ${name.toLowerCase()}`)).toBeTruthy();
    }
    await waitFor(() => expect(summaryTerms()).toContain("Committee contacts"));
    expect(summaryTerms()).toEqual([
      "Title",
      "Description",
      "Slug",
      "Guidebook",
      "Committee contacts",
      "Competition branches",
      "Location",
      "City",
      "Registration opens",
      "Event start",
      "Event end",
      "Cancellation by participants",
      "Cancellation deadline",
    ]);
    expect(screen.getByText("Allowed")).toBeTruthy();
    expect(screen.getByText("3 days before the event starts")).toBeTruthy();
    expect(link("Summary")).toBeTruthy();
    expect(link("Competition guidelines")).toBeTruthy();
    expect(link("Exit")).toBeTruthy();
    expect(button("Publish")).toBeTruthy();
  });

  it("shows every value of the cabang on step 5 in English, in the order of their positions", async () => {
    const teamCabang: HostedCategoryResponse = {
      ...PAID_CABANG,
      title: "Biology",
      mode: "team",
      minTeamSize: 2,
      maxTeamSize: 5,
      description: "About the branch",
      groupLinks: [{ url: "https://t.me/B", description: null }],
    };
    const secondCabang: HostedCategoryResponse = {
      ...CABANG,
      id: "cat_2",
      position: 1,
      title: "",
    };
    await open({ step: 5 }, { cabang: [secondCabang, teamCabang] });

    const blocks = () => [...document.querySelectorAll(".cabang-summary")];
    await waitFor(() => expect(blocks()).toHaveLength(2));
    expect(blocks().map((block) => textOf(block.querySelector("h3")))).toEqual([
      "Biology",
      "Branch 2",
    ]);
    const rows = [...(blocks()[0]?.querySelectorAll("dt") ?? [])].map((term) => [
      textOf(term),
      textOf(term.nextElementSibling),
    ]);
    expect(rows).toEqual([
      ["Description", "About the branch"],
      ["Registration closes", "10 Mar 2027, 23:59 WIB"],
      ["Submission deadline", "24 Mar 2027, 23:59 WIB"],
      ["Results announcement", "27 Mar 2027, 23:59 WIB"],
      ["Individual or team", "Team"],
      ["Minimum team members", "2"],
      ["Maximum team members", "5"],
      ["Audience", "Everyone"],
      ["Topics", "Hackathon"],
      ["Minimum participants", "No minimum"],
      ["Registration fee", "Rp 50,000 until registration closes"],
      ["Group links", "https://t.me/B"],
    ]);
  });

  it.each([
    {
      language: "id",
      terms: ["Pendaftaran mulai", "Acara mulai", "Acara berakhir"],
      dates: ["10 Mar 2027, 17.00 WIB", "1 Apr 2027, 09.30 WIB", "2 Apr 2027, 00.05 WIB"],
    },
    {
      language: "en",
      terms: ["Registration opens", "Event start", "Event end"],
      dates: ["10 Mar 2027, 17:00 WIB", "1 Apr 2027, 09:30 WIB", "2 Apr 2027, 00:05 WIB"],
    },
  ] as const)(
    "gives the dates of the schedule on step 5 in WIB in $language, in any time zone",
    async ({ language, terms, dates }) => {
      const competition = {
        ...DRAFT,
        registrationStartAt: "2027-03-10T10:00:00.000Z",
        eventStartAt: "2027-04-01T02:30:00.000Z",
        eventEndAt: "2027-04-01T17:05:00.000Z",
      };
      const valueOf = (term: string) =>
        [...document.querySelectorAll(".edit-summary-rows dt")].find(
          (element) => textOf(element) === term,
        )?.nextElementSibling?.textContent;
      const zoneBefore = process.env.TZ;

      try {
        for (const [zone, minutesBehindUtc] of [
          ["Asia/Makassar", -480],
          ["Asia/Jakarta", -420],
        ] as const) {
          process.env.TZ = zone;
          // Without this a zone that did not take effect would let both rounds pass.
          expect(new Date(competition.registrationStartAt).getTimezoneOffset()).toBe(
            minutesBehindUtc,
          );
          await open({ step: 5, language }, { competition });

          expect(terms.map(valueOf), zone).toEqual(dates);
          cleanup();
        }
      } finally {
        if (zoneBefore === undefined) delete process.env.TZ;
        else process.env.TZ = zoneBefore;
      }
    },
  );

  it("links the parts step 5 does not show in English", async () => {
    await open({ step: 5 });

    const heading = screen.getByRole("heading", { level: 2, name: "Other parts that go live too" });
    const section = heading.closest("section") as HTMLElement;
    expect(textOf(section.querySelector("p"))).toBe(
      "Open each part to check it before you publish.",
    );
    const links = within(section)
      .getAllByRole("link")
      .map((partLink) => [textOf(partLink), partLink.getAttribute("href")]);
    expect(links).toEqual([
      ["Competition posters", `${EDIT_URL}?langkah=1#dokumen-kompetisi`],
      ["Prizes", `${EDIT_URL}?langkah=2#cabang-lomba`],
      ["Eligibility", `${EDIT_URL}?langkah=2#kelayakan`],
      ["Participant documents", `${EDIT_URL}?langkah=2#dokumen-peserta`],
      ["Timeline", `${EDIT_URL}?langkah=3#tahapan`],
      ["Registration fee", `${EDIT_URL}?langkah=4#biaya-pendaftaran`],
    ]);
  });

  it("marks the empty rows a draft needs in English", async () => {
    const competition = { ...DRAFT, location: "offline" };
    await open({ step: 5 }, { competition });

    const requiredRows = () =>
      [...document.querySelectorAll(".summary-missing[data-required]")].map((mark) =>
        textOf(mark.closest("div")?.querySelector("dt")),
      );

    await waitFor(() => expect(requiredRows()).toEqual(["Committee contacts", "City"]));
    expect(screen.getAllByText("Not filled in").length).toBeGreaterThan(0);
    expect(screen.getByText("Not allowed")).toBeTruthy();
  });

  it("folds a long description with English words", async () => {
    const heights = vi.spyOn(Element.prototype, "scrollHeight", "get").mockReturnValue(100);
    await open({ step: 5 });

    press("Show more");

    expect(button("Show less")).toBeTruthy();
    heights.mockRestore();
  });

  it("names the loading state and the competition that is not there", async () => {
    stubServer({ load: () => refusal("competition_not_found") });
    render(pageOf({}));

    expect(screen.getByLabelText("Loading competition form")).toBeTruthy();
    expect(
      await screen.findByRole("heading", { level: 1, name: "Competition not found" }),
    ).toBeTruthy();
    expect(screen.getByText("The competition form could not be loaded.")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Back to the list" })).toBeTruthy();
  });

  it("offers to load a competition again after a load that failed", async () => {
    stubServer({ load: () => jsonResponse(500, {}) });
    render(pageOf({ step: 5 }));

    const again = await screen.findByRole("button", { name: "Try again" });
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Something went wrong");
    const sentence = document.getElementById(again.getAttribute("aria-describedby") ?? "");
    expect(sentence?.textContent).toBe(
      "Could not load the competition details. Reload the page, then try again.",
    );
    expect(screen.queryByText("Competition not found")).toBeNull();
  });

  it("says on the whole page that everything is saved and ready", async () => {
    await open();

    expect(screen.getByText("All changes are saved and ready to publish")).toBeTruthy();
    expect(button("Save")).toBeTruthy();
    expect(button("Publish")).toBeTruthy();
    expect(button("Back to Lomba Contoh 2026")).toBeTruthy();
  });

  it("asks to save a change before publishing", async () => {
    await open();

    typeInto(/^Title/, "Judul yang diketik");

    expect(screen.getByText("Save your changes before you publish")).toBeTruthy();
  });

  it("names a schedule that is out of order", async () => {
    await open({}, { competition: { ...DRAFT, eventEndAt: inDays(29) } });

    expect(
      screen.getByText("Fix the schedule order: The event must end after it starts."),
    ).toBeTruthy();
  });

  it("names the fields still needed beside the publish button", async () => {
    await open({}, { competition: { ...DRAFT, location: null } });

    expect(screen.getByText("Fill in to publish: Location")).toBeTruthy();
  });

  it("says why a server check holds the publish button", async () => {
    const readiness: CompetitionPublishReadiness = {
      canPublish: true,
      blockers: [],
      hostCheck: { state: "needed" },
    };
    await open({ step: 5, readiness }, { readiness });

    expect(button("Send for a check")).toBeTruthy();
    expect(
      screen.getByText(
        "Staff check your first competition before it goes live. This takes about 24 hours on a working day.",
      ),
    ).toBeTruthy();
  });

  it("says that a pending check locks the draft", async () => {
    const readiness: CompetitionPublishReadiness = {
      canPublish: true,
      blockers: [],
      hostCheck: { state: "pending" },
    };
    await open({ step: 5, readiness }, { readiness });

    expect(
      screen.getByText("The draft is locked until the check request is withdrawn."),
    ).toBeTruthy();
  });
});

describe("the reasons a draft cannot be published", () => {
  const blockers = [
    "forbidden",
    "competition_invalid_transition",
    "institution_suspended",
    "competition_publish_validation_failed",
    "competition_organizer_contact_missing",
    "competition_audience_missing",
    "competition_institution_not_verified",
    "competition_institution_name_check_pending",
    "fee_rule_not_in_force",
  ] as const;

  it("reads every server reason in English", async () => {
    const readiness = { canPublish: false, blockers: [...blockers] };
    await open({ step: 5, readiness }, { readiness });

    expect(screen.getByText("The draft cannot be published yet.")).toBeTruthy();
    expect(screen.getByText("Cannot be published yet")).toBeTruthy();
    expect(reasonItems()).toEqual([
      "Only an owner or staff member of the institution can publish competitions.",
      "Only a draft competition can be published.",
      "This institution is suspended by Lombakita staff. The competition cannot be published.",
      "The competition details are incomplete or not valid.",
      "Add at least one committee contact before you publish. Add committee contacts",
      "Who this competition is for is not filled in yet. Choose at least one option under “For” in the “Eligibility” section.",
      "Only a verified institution can publish a paid competition. Request verification",
      "Staff are checking the institution name before its first paid competition goes live. This takes about 24 hours on a working day.",
      "The Lombakita service fee rate is not set up yet, so paid registration cannot be turned on yet. Contact Lombakita staff.",
    ]);
  });

  it("adds the schedule and the unsaved change after the server reasons", async () => {
    await open({ step: 5 }, { competition: { ...DRAFT, eventEndAt: inDays(29) } });

    expect(reasonItems()).toEqual(["Fix the schedule order: The event must end after it starts."]);
  });

  const EDIT = (step: number, card: string) => `${EDIT_URL}?langkah=${step}#${card}`;
  const LOCATION_HREF = EDIT(2, "lokasi");
  const SCHEDULE_HREF = EDIT(3, "tahapan");

  it.each([
    {
      count: 1,
      missing: { location: null },
      id: "Lengkapi Lokasi.",
      en: "Fill in Location.",
      hrefs: [LOCATION_HREF],
    },
    {
      count: 2,
      missing: { location: null, eventStartAt: null },
      id: "Lengkapi Lokasi dan Acara mulai.",
      en: "Fill in Location and Event start.",
      hrefs: [LOCATION_HREF, SCHEDULE_HREF],
    },
    {
      count: 3,
      missing: { location: null, eventStartAt: null, eventEndAt: null },
      id: "Lengkapi Lokasi, Acara mulai, dan Acara berakhir.",
      en: "Fill in Location, Event start and Event end.",
      hrefs: [LOCATION_HREF, SCHEDULE_HREF, SCHEDULE_HREF],
    },
  ])(
    "lists $count missing fields in both languages with the same steps",
    async ({ count, missing, id, en, hrefs }) => {
      for (const [language, sentence] of [
        ["id", id],
        ["en", en],
      ] as const) {
        await open({ step: 5, language }, { competition: { ...DRAFT, ...missing } });

        expect(reasonItems()).toEqual([sentence]);
        const fieldHrefs = [...document.querySelectorAll(".publish-reasons-list li a")].map(
          (link) => link.getAttribute("href"),
        );
        expect(fieldHrefs).toEqual(hrefs);
        cleanup();
      }

      await open({ step: 5 }, { competition: { ...DRAFT, ...missing } });
      const note = count === 1 ? "required field is" : "required fields are";
      expect(
        screen.getByText(String(count), { selector: "strong" }).parentElement?.textContent,
      ).toBe(`${count} ${note} not filled in`);
    },
  );
});

describe("the page of a published competition in English", () => {
  const openPublished = (step: CompetitionStep) => open({ step }, { competition: PUBLISHED });
  const textOfId = (id: string) => textOf(document.getElementById(id));

  it("reads its sections, its bar and the reason beside the slug", async () => {
    await openPublished(1);

    expect(screen.getByRole("navigation", { name: "Competition sections" })).toBeTruthy();
    expect(subLine()).toBe(
      "Participants are notified of most changes, such as a new schedule, location or description.",
    );
    expect(screen.getByText("Published")).toBeTruthy();
    expect(button("Save")).toBeTruthy();
    expect(button("Back to Lomba Contoh 2026")).toBeTruthy();
    expect(textOfId("slug-lock")).toBe(
      "The slug cannot be changed after the competition is published, so that links already shared keep working.",
    );
  });

  it("reads the reason beside the location", async () => {
    await openPublished(2);

    expect(textOfId("location-lock")).toBe(
      "After the competition is published, the location cannot be emptied or narrowed. Choosing Hybrid is always allowed.",
    );
  });

  it("reads the reasons beside the event dates", async () => {
    await openPublished(3);

    expect(textOfId("event-start-lock")).toBe(
      "After the competition is published, the event start date can only be moved later, as long as the event has not started.",
    );
    expect(textOfId("event-end-lock")).toBe(
      "After the event starts, the event end date can only be moved later.",
    );
  });

  it("reads the reason of the cancellation card and refuses a longer deadline", async () => {
    await openPublished(4);

    expect(textOfId("allow-cancellation-lock")).toBe(
      "After publishing, the permission to cancel cannot be taken away and its deadline can only be moved closer to the event.",
    );

    typeInto(/^Cancellation deadline/, "5");
    const reason =
      "After the competition is published, the cancellation deadline can only be moved closer to the event.";
    expect(textOfId("cancellation-cutoff-lock")).toBe(reason);

    press("Save");

    await waitFor(() => expect(screen.getByText("Check 1 entry")).toBeTruthy());
    expect(screen.getAllByText(reason)).toHaveLength(2);
  });

  it("says that staff hold a frozen competition", async () => {
    await open({ step: 1 }, { competition: { ...PUBLISHED, frozenAt: inDays(-1) } });

    expect(
      screen.getByText(
        "Staff are checking this competition. Changes can be made after the check is finished.",
      ),
    ).toBeTruthy();
  });

  it("marks a canceled competition", async () => {
    await open({ step: 1 }, { competition: { ...PUBLISHED, cancelledAt: inDays(-1) } });

    expect(screen.getByText("Canceled")).toBeTruthy();
  });
});

describe("the messages of the page in English", () => {
  it("says that a draft was saved", async () => {
    await open();

    press("Save");

    expect(await screen.findByText("Changes saved.")).toBeTruthy();
  });

  it("says that the competition is being saved", async () => {
    await open({ step: 1 }, { patch: () => new Promise<Response>(() => {}) });

    press("Continue");

    expect(await screen.findByText("Saving the competition…")).toBeTruthy();
  });

  it.each([
    ["saved", () => jsonResponse(200, {}), "Saved"],
    ["refused", () => refusal("competition_invalid_value"), "Could not save"],
    ["waiting", () => new Promise<Response>(() => {}), "Saving…"],
  ] as const)("reads an autosave that is %s", async (_name, patch, status) => {
    await open({ step: 1 }, { patch });

    typeInto(/^Title/, "Judul yang diketik");
    fireEvent.blur(screen.getByLabelText(/^Title/));

    await waitFor(() =>
      expect(document.querySelector(".edit-bar-autosave")?.textContent).toBe(status),
    );
  });

  const rejected = [
    {
      code: "competition_post_publish_blocked",
      title: "Changes rejected",
      lead: "These changes cannot be saved after the competition is published:",
    },
    {
      code: "competition_field_immutable",
      title: "Fields cannot be changed",
      lead: "These fields cannot be changed after the competition is published:",
    },
  ];

  it.each(rejected)("opens the pop-up of $code", async ({ code, title, lead }) => {
    const patch = () => refusal(code, { fields: ["title", "location"] });
    await open({ step: 1 }, { competition: PUBLISHED, patch });
    typeInto(/^Title/, "Judul yang diketik");

    press("Save");

    const dialog = await screen.findByRole("alertdialog", { name: title });
    expect(within(dialog).getByText(lead)).toBeTruthy();
    expect(within(dialog).getAllByRole("listitem").map(textOf)).toEqual(["Title", "Location"]);
    expect(
      within(dialog).getByText(
        "To change these fields, unpublish the competition first (this will cancel all existing registrations).",
      ),
    ).toBeTruthy();
    expect(within(dialog).getByRole("button", { name: "Got it" })).toBeTruthy();
  });

  it("opens the pop-up of a close that waits for a transfer", async () => {
    const patch = () => refusal("competition_close_waits_for_transfer_review");
    await open({}, { patch });

    editDescription();
    press("Save");

    const dialog = await screen.findByRole("alertdialog", {
      name: "The changes cannot be saved yet",
    });
    expect(within(dialog).getByRole("button", { name: "Got it" })).toBeTruthy();
  });

  it("opens the pop-up of a draft locked by a check", async () => {
    const patch = () => refusal("competition_host_check_pending");
    await open({}, { patch });

    editDescription();
    press("Save");

    const dialog = await screen.findByRole("alertdialog", { name: "Draft locked" });
    expect(
      within(dialog).getByText(
        "The draft is locked while the check runs. Withdraw the check request to change it.",
      ),
    ).toBeTruthy();
    expect(within(dialog).getByRole("button", { name: "Got it" })).toBeTruthy();
  });

  it("says a lost connection on save", async () => {
    const patch = () => Promise.reject(new TypeError("Failed to fetch"));
    await open({}, { patch });

    editDescription();
    press("Save");

    expect(
      await screen.findByText("Could not send the request because of a connection problem."),
    ).toBeTruthy();
  });

  it.each([
    ["en", "Save your changes before you publish", "Save", "Topics could not be saved. Ditolak."],
    ["id", "Simpan perubahan sebelum menerbitkan", "Simpan", "Topik belum tersimpan. Ditolak."],
  ] as const)(
    "names in %s the part that was not saved",
    async (language, unsaved, save, sentence) => {
      await open({ language, part: <RefusedPart /> });
      // The part reports itself after the page shows, and Save reaches it only from then on.
      await screen.findByText(unsaved);

      press(save);

      expect(await screen.findByText(sentence)).toBeTruthy();
    },
  );

  it("says that the branches could not be loaded", async () => {
    await open({ step: 3 }, { cabang: null });

    expect(
      await screen.findByText(
        "Could not load the competition branches. Reload the page, then try again.",
      ),
    ).toBeTruthy();
    expect(describePartLoadFailure).toHaveBeenCalledWith("cabang", "en");
  });

  it("asks before it leaves a change that is not saved", async () => {
    await open();
    typeInto(/^Title/, "Judul yang diketik");

    press("Back to Lomba Contoh 2026");

    const dialog = await screen.findByRole("alertdialog", { name: "Leave without saving?" });
    expect(
      within(dialog).getByText("Changes on this page are not saved and will be lost if you leave."),
    ).toBeTruthy();
    expect(within(dialog).getByRole("button", { name: "Stay here" })).toBeTruthy();
    expect(within(dialog).getByRole("button", { name: "Discard changes" })).toBeTruthy();
  });

  it("says that another section is opening", async () => {
    await open({ step: 1 }, { competition: PUBLISHED });
    typeInto(/^Title/, "Judul yang diketik");

    fireEvent.click(screen.getByRole("link", { name: "Schedule" }));
    press("Discard changes");

    expect(await screen.findByText("Opening the competition section…")).toBeTruthy();
  });

  it("says that the previous step is opening", async () => {
    await open({ step: 2 });

    press("Back");

    expect(await screen.findByText("Opening the previous step…")).toBeTruthy();
  });

  it("says that the competition was published", async () => {
    await open();

    press("Publish");

    expect(await screen.findByText("Competition published.")).toBeTruthy();
  });

  it("says that the competition is being published", async () => {
    await open({ step: 5 }, { publish: () => new Promise<Response>(() => {}) });

    await pressOnceOpen("Publish");

    expect(await screen.findByText("Publishing the competition…")).toBeTruthy();
  });

  it("says a lost connection on publish", async () => {
    await open({}, { publish: () => Promise.reject(new TypeError("Failed to fetch")) });

    press("Publish");

    expect(
      await screen.findByText("Could not send the request because of a connection problem."),
    ).toBeTruthy();
  });

  it.each([
    ["competition_invalid_transition", undefined],
    ["competition_publish_validation_failed", { failures: [{ field: "title" }] }],
    ["no_such_code", undefined],
  ] as const)("reads a refused publish: %s", async (code, details) => {
    const sentences = {
      competition_invalid_transition:
        "The competition status has changed. Reload the page, then try again.",
      competition_publish_validation_failed: "The competition details are incomplete: Title.",
      no_such_code: "Could not publish the competition. Try again or contact Lombakita support.",
    };
    await open({}, { publish: () => refusal(code, details) });

    press("Publish");

    expect(await screen.findByText(sentences[code])).toBeTruthy();
  });

  it("asks for the fee approval, then says what a check that lacks it needs", async () => {
    const readiness: CompetitionPublishReadiness = {
      canPublish: true,
      blockers: [],
      hostCheck: { state: "needed" },
    };
    const feeRule = () =>
      jsonResponse(200, {
        feeRule: {
          id: "rule_1",
          basisPoints: 250,
          flatAmount: 0,
          minimumFeeAmount: null,
          maximumFeeAmount: null,
          currency: "IDR",
        },
        scheduledFeeRule: null,
      });
    const publish = () => jsonResponse(202, { consentCarried: false });
    await open({ step: 5, readiness }, { readiness, cabang: [PAID_CABANG], feeRule, publish });

    expect(await screen.findByRole("heading", { level: 2, name: "Fee approval" })).toBeTruthy();
    expect(link("Fee approval a required field is empty")).toBeTruthy();
    expect(reasonItems()).toEqual([
      "Approve the Lombakita service fee details before you publish a paid competition.",
    ]);

    fireEvent.click(
      await screen.findByRole("checkbox", { name: "I approve the service fee details above." }),
    );
    await pressOnceOpen("Send for a check");

    expect(
      await screen.findByText(
        "Competition sent for a check. This takes about 24 hours on a working day.",
      ),
    ).toBeTruthy();
    expect(
      screen.getByText(
        "The fee approval was not saved, because the check was already open. After the check is approved, publish this competition once more.",
      ),
    ).toBeTruthy();
  });
});

describe("a change of language while the page is open", () => {
  it("keeps what was typed and reads nothing again", async () => {
    const { view, fetchMock } = await open({ language: "id" });
    typeInto(/^Judul/, "Judul yang diketik");
    await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
    const readsBefore = fetchMock.mock.calls.length;

    view.rerender(pageOf({ language: "en" }));
    await act(() => new Promise((resolve) => setTimeout(resolve, 0)));

    expect((screen.getByLabelText(/^Title/) as HTMLInputElement).value).toBe("Judul yang diketik");
    expect(screen.getByRole("heading", { level: 2, name: "Main information" })).toBeTruthy();
    expect(fetchMock.mock.calls).toHaveLength(readsBefore);
  });
});

describe("the language handed outside the page's own file", () => {
  it("names the location of the summary in the page's language", async () => {
    await open({ step: 5 });

    expect(getCompetitionLocationLabel).toHaveBeenCalledWith("online", "en");
  });

  it("lists the locations to choose from in the page's language", async () => {
    await open({ step: 2 });

    expect(competitionLocationOptionsIn).toHaveBeenLastCalledWith("en");
  });

  it("names a status that cannot be edited in the page's language", async () => {
    await open({}, { competition: { ...DRAFT, status: "archived" } });

    expect(
      await screen.findByText("A competition with the status Archived cannot be changed."),
    ).toBeTruthy();
  });

  it("hands the language of the page to the sentence of the fee that did not load", async () => {
    await open({ step: 5 }, { cabang: [PAID_CABANG] });

    await waitFor(() => expect(describePartLoadFailure).toHaveBeenCalledWith("fee", "en"));
  });
});

describe("every refusal in both languages", () => {
  const LOAD: [string, string, string][] = [
    ["competition_not_found", "Lomba tidak ditemukan.", "Competition not found."],
    [
      "forbidden",
      "Anda tidak memiliki akses ke lomba institusi ini.",
      "You do not have access to the competitions of this institution.",
    ],
    [
      "no_such_code",
      "Data lomba gagal dimuat. Muat ulang halaman lalu coba lagi.",
      "Could not load the competition details. Reload the page, then try again.",
    ],
  ];

  // A lomba that cannot be read says why in a toast. Any other first failure is on the page itself.
  it.each(LOAD)("reads the load refusal %s", async (code, id, en) => {
    const selector = code === "no_such_code" ? `#competition-load-failure` : ".toast-message";
    for (const [language, sentence] of [
      ["id", id],
      ["en", en],
    ] as const) {
      stubServer({ load: () => refusal(code) });
      render(pageOf({ language }));

      expect(await screen.findByText(sentence, { selector })).toBeTruthy();
      cleanup();
    }
  });

  const SAVE: [string, string, string][] = [
    ["competition_not_found", "Lomba tidak ditemukan.", "Competition not found."],
    [
      "forbidden",
      "Anda tidak memiliki akses ke lomba institusi ini.",
      "You do not have access to the competitions of this institution.",
    ],
    [
      "competition_invalid_payload",
      "Permintaan tidak dapat diproses. Muat ulang halaman lalu coba lagi.",
      "The request cannot be processed. Reload the page, then try again.",
    ],
    [
      "competition_invalid_value",
      "Periksa isian formulir lalu coba lagi.",
      "Check the form entries, then try again.",
    ],
    [
      "competition_field_immutable",
      "Beberapa bidang tidak dapat diubah setelah lomba diterbitkan.",
      "Some fields cannot be changed after the competition is published.",
    ],
    [
      "competition_post_publish_blocked",
      "Perubahan ini tidak dapat disimpan setelah lomba terbit.",
      "This change cannot be saved after the competition is published.",
    ],
    [
      "competition_close_waits_for_transfer_review",
      "Pendaftaran belum dapat diperpanjang karena masih ada bukti transfer yang menunggu verifikasi. Verifikasi atau tolak bukti transfer itu terlebih dahulu, lalu simpan lagi.",
      "Registration cannot be extended yet, because a proof of transfer is still waiting for verification. First verify or reject that proof of transfer, then save again.",
    ],
    [
      "competition_changed_during_edit",
      "Lomba ini baru saja diubah atau diterbitkan. Muat ulang halaman lalu coba lagi.",
      "This competition was just changed or published. Reload the page, then try again.",
    ],
    [
      "competition_publish_validation_failed",
      "Bidang wajib pada lomba yang sudah terbit tidak dapat dikosongkan.",
      "Required fields of a published competition cannot be emptied.",
    ],
    [
      "competition_slug_taken",
      "Slug ini sudah dipakai lomba lain di institusi ini. Pilih slug lain.",
      "Another competition in this institution already uses this slug. Choose another slug.",
    ],
    [
      "competition_public_edit_blocked_trust_removed",
      "Status tepercaya akun Anda dicabut staf, jadi isi lomba yang sudah terbit tidak dapat Anda ubah. Kontak, pengumuman, bukti transfer, dan hasil tetap dapat Anda kelola.",
      "Staff removed the trusted status of your account, so you cannot change the content of a published competition. You can still manage contacts, announcements, proofs of transfer and results.",
    ],
    [
      "competition_frozen",
      "Lomba sedang diperiksa staf. Perubahan dapat dilakukan setelah pemeriksaan selesai.",
      "Staff are checking this competition. Changes can be made after the check is finished.",
    ],
    [
      "competition_organizer_contact_missing",
      "Tambahkan minimal satu kontak panitia sebelum menyimpan.",
      "Add at least one committee contact before you save.",
    ],
    [
      "competition_city_missing",
      "Isi kota lokasi lomba.",
      "Fill in the city of the competition location.",
    ],
    [
      "no_such_code",
      "Perubahan gagal disimpan. Coba lagi.",
      "Could not save the changes. Try again.",
    ],
  ];

  const saveIsRefused = async (patch: () => Response, id: string, en: string): Promise<void> => {
    for (const [language, save, sentence] of [
      ["id", "Simpan", id],
      ["en", "Save", en],
    ] as const) {
      await open({ language }, { patch });

      editDescription();
      press(save);

      expect(await screen.findByText(sentence)).toBeTruthy();
      cleanup();
    }
  };

  it.each(SAVE)("reads the save refusal %s", async (code, id, en) => {
    await saveIsRefused(() => refusal(code), id, en);
  });

  it.each([
    [
      "locationCity",
      "Kota terlalu panjang. Maksimal 200 karakter.",
      "The city is too long. Use 200 characters at most.",
    ],
    [
      "guidebookUrl",
      "Tautan buku panduan harus berupa alamat lengkap yang diawali http:// atau https://, tanpa spasi.",
      "The guidebook link must be a full address that starts with http:// or https://, without spaces.",
    ],
  ])("reads the refused value of %s", async (field, id, en) => {
    const patch = () => refusal("competition_invalid_value", { fields: [field] });

    await saveIsRefused(patch, id, en);
  });
});

describe("the reasons beside a locked publish button in both languages", () => {
  const isLocked = (name: string) => button(name).hasAttribute("disabled");

  it.each([
    { language: "id", publish: "Terbitkan", reason: "Lengkapi untuk menerbitkan: Lokasi" },
    { language: "en", publish: "Publish", reason: "Fill in to publish: Location" },
  ] as const)("names a missing field in $language", async ({ language, publish, reason }) => {
    await open({ language }, { competition: { ...DRAFT, location: null } });

    expect(screen.getByText(reason)).toBeTruthy();
    expect(isLocked(publish)).toBe(true);
  });

  it.each([
    {
      language: "id",
      publish: "Terbitkan",
      title: /^Judul/,
      reason: "Simpan perubahan sebelum menerbitkan",
    },
    {
      language: "en",
      publish: "Publish",
      title: /^Title/,
      reason: "Save your changes before you publish",
    },
  ] as const)(
    "asks in $language for a save of a changed title",
    async ({ language, publish, title, reason }) => {
      await open({ language });

      typeInto(title, "Judul yang diketik");

      expect(screen.getByText(reason)).toBeTruthy();
      expect(isLocked(publish)).toBe(true);
    },
  );
});

describe("a sentence any route can send, on the edit page in English", () => {
  it("reads in English when the competition cannot load", async () => {
    stubServer({ load: () => refusal("unauthenticated") });

    render(pageOf({}));

    expect(
      await screen.findByText("Your session has ended. Sign in again, then try again."),
    ).toBeTruthy();
  });

  it("reads in English when the save is refused", async () => {
    await open({}, { patch: () => refusal("unauthenticated") });

    editDescription();
    press("Save");

    expect(
      await screen.findByText("Your session has ended. Sign in again, then try again."),
    ).toBeTruthy();
  });

  it("says a changed session in English when publishing is refused", async () => {
    await open({}, { publish: () => refusal("session_user_mismatch") });

    press("Publish");

    expect(
      await screen.findByText(
        "The session has changed to another account. Reload the page and try again.",
      ),
    ).toBeTruthy();
  });
});

const openStepFive = async (server: Server = {}, language: AppLanguage = "en") => {
  const page = { step: 5 as const, language, readiness: server.readiness };
  return open(page, server);
};
const publishName = (language: AppLanguage) => (language === "id" ? "Terbitkan" : "Publish");

// A press answers some codes with a sentence about that attempt and not the standing reason.
const PRESS_REFUSALS: [string, string, string][] = [
  [
    "forbidden",
    "Hanya pemilik dan staf institusi yang dapat menerbitkan lomba.",
    "Only an owner or staff member of the institution can publish competitions.",
  ],
  [
    "competition_invalid_transition",
    "Status lomba sudah berubah. Muat ulang halaman lalu coba lagi.",
    "The competition status has changed. Reload the page, then try again.",
  ],
  [
    "institution_suspended",
    "Institusi ini sedang ditangguhkan oleh tim Lombakita. Lomba tidak dapat diterbitkan.",
    "This institution is suspended by Lombakita staff. The competition cannot be published.",
  ],
  [
    "competition_publish_validation_failed",
    "Data lomba belum lengkap.",
    "The competition details are incomplete.",
  ],
  [
    "competition_organizer_contact_missing",
    "Tambahkan minimal satu kontak panitia sebelum menerbitkan.",
    "Add at least one committee contact before you publish.",
  ],
  [
    "competition_audience_missing",
    "Untuk siapa lomba ini belum diisi. Pilih minimal satu pilihan Untuk di bagian Kelayakan.",
    "Who this competition is for is not filled in yet. Choose at least one option under “For” in the “Eligibility” section.",
  ],
  [
    "competition_institution_not_verified",
    "Lomba berbayar hanya dapat diterbitkan oleh institusi yang sudah terverifikasi.",
    "Only a verified institution can publish a paid competition.",
  ],
  [
    "competition_institution_name_check_pending",
    "Nama institusi sedang diperiksa staf sebelum lomba berbayar pertama tayang. Perkiraan 1x24 jam pada hari kerja.",
    "Staff are checking the institution name before its first paid competition goes live. This takes about 24 hours on a working day.",
  ],
  [
    "fee_rule_not_in_force",
    "Tarif layanan Lombakita belum dikonfigurasi, sehingga pendaftaran berbayar belum dapat diaktifkan. Hubungi tim Lombakita.",
    "The Lombakita service fee rate is not set up yet, so paid registration cannot be turned on yet. Contact Lombakita staff.",
  ],
  ["competition_not_found", "Lomba tidak ditemukan.", "Competition not found."],
  [
    "competition_changed_during_edit",
    "Biaya pendaftaran atau tarif layanan berubah. Muat ulang halaman, periksa rinciannya, lalu setujui lagi.",
    "The registration fee or the service fee rate has changed. Reload the page, check the details, then approve again.",
  ],
  [
    "host_check_pending_other_draft",
    "Lomba lain Anda masih diperiksa staf. Tunggu hasilnya sebelum mengirim lomba lain.",
    "Staff are still checking another competition of yours. Wait for the result before you send another competition.",
  ],
  [
    "host_check_contact_missing",
    "Lengkapi nama dan nomor ponsel di profil Anda sebelum mengirim lomba.",
    "Add your name and mobile number to your profile before you send the competition.",
  ],
  [
    "session_user_mismatch",
    "Sesi telah berubah ke akun lain. Muat ulang halaman dan coba lagi.",
    "The session has changed to another account. Reload the page and try again.",
  ],
  [
    "a_code_without_a_sentence",
    "Lomba gagal diterbitkan. Coba lagi atau hubungi dukungan Lombakita.",
    "Could not publish the competition. Try again or contact Lombakita support.",
  ],
];

describe("publishing from step 5", () => {
  it("says that the competition was published", async () => {
    await openStepFive();

    await pressOnceOpen("Publish");

    expect(await screen.findByText("Competition published.")).toBeTruthy();
  });

  it.each(
    PRESS_REFUSALS.flatMap(([code, indonesian, english]) => [
      { code, language: "id" as const, sentence: indonesian },
      { code, language: "en" as const, sentence: english },
    ]),
  )("reads a refused publish: $code in $language", async ({ code, language, sentence }) => {
    await openStepFive({ publish: () => refusal(code) }, language);

    await pressOnceOpen(publishName(language));

    expect(await screen.findByText(sentence)).toBeTruthy();
  });
});

describe("the host check on step 5", () => {
  const readinessWith = (
    hostCheck: CompetitionPublishReadiness["hostCheck"],
  ): CompetitionPublishReadiness => ({ canPublish: true, blockers: [], hostCheck });

  it.each([
    {
      language: "id",
      send: "Kirim untuk diperiksa",
      sent: "Lomba dikirim untuk diperiksa. Perkiraan 1x24 jam pada hari kerja.",
      published: "Lomba diterbitkan.",
    },
    {
      language: "en",
      send: "Send for a check",
      sent: "Competition sent for a check. This takes about 24 hours on a working day.",
      published: "Competition published.",
    },
  ] as const)(
    "says in $language that a press sent the draft to be checked",
    async ({ language, send, sent, published }) => {
      const readiness = readinessWith({ state: "needed" });
      const publish = () => jsonResponse(202, {});
      await openStepFive({ readiness, publish }, language);

      await pressOnceOpen(send);

      expect(await screen.findByText(sent)).toBeTruthy();
      expect(screen.queryByText(published)).toBeNull();
    },
  );

  it("shows a waiting draft as Sedang diperiksa and sends nothing when it is pressed", async () => {
    const readiness = readinessWith({ state: "pending" });
    const { fetchMock } = await openStepFive({ readiness }, "id");

    const waitingButton = button("Sedang diperiksa");
    fireEvent.click(waitingButton);

    expect(waitingButton.hasAttribute("disabled")).toBe(true);
    expect(waitingButton.getAttribute("aria-describedby")).toBe("publish-host-check-note");
    expect(
      screen.getByText(
        "Staf Lombakita sedang memeriksa lomba ini. Perkiraan 1x24 jam pada hari kerja.",
      ),
    ).toBeTruthy();
    expect(fetchMock.mock.calls.filter(([, init]) => init?.method === "POST")).toEqual([]);
  });

  it("keeps the button shut while another draft holds the check", async () => {
    const readiness = readinessWith({
      state: "pending_other_draft",
      competitionTitle: "Lomba Poster Digital",
    });
    await openStepFive({ readiness }, "id");

    expect(button("Kirim untuk diperiksa").hasAttribute("disabled")).toBe(true);
    expect(
      screen.getByText(
        'Lomba "Lomba Poster Digital" masih diperiksa staf. Tunggu hasilnya sebelum mengirim lomba lain.',
      ),
    ).toBeTruthy();
  });

  it("lets a turned-down draft be sent again", async () => {
    const readiness = readinessWith({
      state: "turned_down",
      guidelineItem: "kontak-nyata",
      note: "Nomor kontak tidak aktif",
    });
    const publish = () => jsonResponse(202, {});
    await openStepFive({ readiness, publish }, "id");

    await pressOnceOpen("Kirim untuk diperiksa");

    expect(
      await screen.findByText("Lomba dikirim untuk diperiksa. Perkiraan 1x24 jam pada hari kerja."),
    ).toBeTruthy();
  });

  it("names the waiting draft when the press is refused for another draft's host check", async () => {
    const readiness = readinessWith({ state: "needed" });
    const publish = () =>
      refusal("host_check_pending_other_draft", {
        pendingCompetitionTitle: "Lomba Poster Digital",
      });
    await openStepFive({ readiness, publish }, "id");

    await pressOnceOpen("Kirim untuk diperiksa");

    expect(
      await screen.findByText(
        'Lomba "Lomba Poster Digital" masih diperiksa staf. Tunggu hasilnya sebelum mengirim lomba lain.',
      ),
    ).toBeTruthy();
  });
});

describe("the fee consent on step 5", () => {
  const TWO_WAVE_CABANG: HostedCategoryResponse = {
    ...CABANG,
    feeState: "stated",
    feeWaves: [
      { amount: 50000, endsOn: "2027-02-02" },
      { amount: 75000, endsOn: null },
    ],
  };
  const feeRule = () =>
    jsonResponse(200, {
      feeRule: {
        id: "rule_1",
        basisPoints: 250,
        flatAmount: 0,
        minimumFeeAmount: null,
        maximumFeeAmount: null,
        currency: "IDR",
      },
      scheduledFeeRule: null,
    });
  const approvalNamed = (name: string) =>
    screen.getByRole("checkbox", { name }) as HTMLInputElement;
  const openWithTickedApproval = async () => {
    const server: Server = { cabang: [TWO_WAVE_CABANG], feeRule };
    const opened = await openStepFive(server, "id");
    fireEvent.click(
      await screen.findByRole("checkbox", {
        name: "Saya menyetujui rincian biaya layanan di atas.",
      }),
    );
    return opened;
  };

  it("shows every wave of a paid cabang and sends each one the account agreed to", async () => {
    const { fetchMock } = await openWithTickedApproval();

    expect(screen.getByText("Gelombang 1")).toBeTruthy();
    expect(screen.getByText("Gelombang 2")).toBeTruthy();
    expect(screen.getByText("sampai pendaftaran ditutup")).toBeTruthy();
    await pressOnceOpen("Terbitkan");

    const posts = () => fetchMock.mock.calls.filter(([, init]) => init?.method === "POST");
    await waitFor(() => expect(posts()).toHaveLength(1));
    expect(JSON.parse(String(posts()[0]?.[1]?.body))).toEqual({
      feeDisclosureAcknowledged: true,
      feeRuleId: "rule_1",
      shownWaves: [
        { categoryId: "cat_1", wavePosition: 0, amount: 50000, endsOn: "2027-02-02" },
        { categoryId: "cat_1", wavePosition: 1, amount: 75000, endsOn: null },
      ],
      shownLanguage: "id",
      seenLastEditedAt: null,
    });
  });

  it("reads nothing again and keeps the ticked approval through a change of language", async () => {
    const { view, fetchMock } = await openWithTickedApproval();
    await waitFor(() => expect(button("Terbitkan").hasAttribute("disabled")).toBe(false));
    const requestsBefore = fetchMock.mock.calls.length;

    view.rerender(pageOf({ step: 5, language: "en" }));
    await act(async () => {});

    expect(fetchMock.mock.calls.length).toBe(requestsBefore);
    expect(approvalNamed("I approve the service fee details above.").checked).toBe(true);
    expect(button("Publish").hasAttribute("disabled")).toBe(false);
  });
});
