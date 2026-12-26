// @vitest-environment jsdom
//
// The fields of a repost and the choices they offer, on an English page.

import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { LanguageProvider } from "@/components/language/language-context";
import { UIPrimitivesProvider } from "@/components/ui/primitives";
import { competitionLocationOptionsIn } from "@/lib/competitions/locations";
import { BRANCH_EDITOR_WORDS } from "@/lib/language/words/branch-editor-words";
import { REPOST_FORM_WORDS } from "@/lib/language/words/repost-form-words";
import { RepostLombaSection } from "./repost-form-fields";
import {
  repostFeeBasisOptionsOf,
  repostFeeStateOptionsOf,
  repostSourcePlatformOptionsOf,
} from "./repost-form-options";
import { EMPTY_REPOST_FORM_VALUES, type RepostFormValues } from "./repost-form-values";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: vi.fn() }),
  usePathname: () => "/repost/baru",
  useSearchParams: () => new URLSearchParams(),
}));

type SectionProps = Partial<Parameters<typeof RepostLombaSection>[0]>;

const renderSection = (values: Partial<RepostFormValues> = {}, props: SectionProps = {}) =>
  render(
    <LanguageProvider language="en">
      <UIPrimitivesProvider>
        <RepostLombaSection
          values={{ ...EMPTY_REPOST_FORM_VALUES, ...values }}
          errors={{}}
          onChange={vi.fn()}
          caption=""
          onCaptionChange={vi.fn()}
          posterPart={null}
          readingControl={null}
          checkNotes={{}}
          {...props}
        />
      </UIPrimitivesProvider>
    </LanguageProvider>,
  );

const optionNames = (combobox: RegExp): string[] => {
  fireEvent.click(screen.getByRole("combobox", { name: combobox }));
  return screen.getAllByRole("option").map((option) => option.textContent ?? "");
};

describe("the fields of a repost in English", () => {
  it("names the cards, the fields and the notes under them", () => {
    renderSection({ sourcePlatform: "whatsapp", location: "offline" });

    for (const heading of [
      "Original post",
      "About the competition",
      "Registration and schedule",
      "Contacts",
      "Competition documents",
    ]) {
      expect(screen.getByRole("heading", { name: heading })).toBeTruthy();
    }
    for (const label of [
      /^Source account/,
      /^Original post link/,
      /^Date the post was taken/,
      /^Title/,
      /^Organizer name/,
      /^Organizer website/,
      /^Competition description/,
      /^City/,
      /^Registration link/,
      /^Guidebook link/,
      /^Registration opens/,
      /^Event start/,
      /^Event end/,
      /^Results announcement/,
      /^Award ceremony/,
      /^Post caption/,
    ]) {
      expect(screen.getByLabelText(label)).toBeTruthy();
    }
    expect(document.body.textContent).toContain(
      "For WhatsApp, enter the name of the group or channel, not a personal number.",
    );
    expect(document.body.textContent).toContain("A WhatsApp broadcast has no public link.");
    expect(document.body.textContent).toContain(
      "Paste the caption of the post here. This text is not saved in the listing.",
    );
    expect(document.body.textContent).toContain("People who can be contacted, up to 10.");
    expect(document.body.textContent).toContain("Upload a poster, then add a guidebook");
  });

  it("names the field of another platform", () => {
    renderSection({ sourcePlatform: "other" });

    expect(screen.getByLabelText(/^Platform name/)).toBeTruthy();
  });

  it("names the choice of who to post as and the note of several branches", () => {
    renderSection(
      { categories: [{ key: "a" }, { key: "b" }] as RepostFormValues["categories"] },
      { postAs: { options: [{ value: "", label: "Saya" }], value: "", onChange: vi.fn() } },
    );

    expect(screen.getByRole("combobox", { name: /^Post as/ })).toBeTruthy();
    expect(document.body.textContent).toContain(
      "The registration closing date is filled in on each competition branch. The competition closes when the last branch closes.",
    );
  });

  it("says which fields a claim locks and names the locked platform", () => {
    renderSection({ sourcePlatform: "other" }, { areSourceFieldsLocked: true });

    expect(
      screen.getByText(
        "These fields are locked while there is a claim on this competition information.",
      ),
    ).toBeTruthy();
    expect((screen.getByLabelText(/^Platform \*/) as HTMLInputElement).value).toBe("Other");
  });

  it("offers the platforms and the places in English", () => {
    renderSection();

    expect(optionNames(/^Platform/)).toEqual([
      "Instagram",
      "TikTok",
      "X",
      "LinkedIn",
      "WhatsApp",
      "Facebook",
      "Other",
    ]);
    fireEvent.keyDown(screen.getByRole("listbox"), { key: "Escape" });
    expect(optionNames(/^Location/)).toEqual(["Online", "Offline", "Hybrid"]);
  });

  it("names the contact rows and the button that adds one", () => {
    renderSection({ contacts: [{ name: "", phone: "", roleLabel: "" }] });

    expect(screen.getByLabelText(/^Contact name 1/)).toBeTruthy();
    expect(screen.getByLabelText(/^Contact phone 1/)).toBeTruthy();
    expect(screen.getByLabelText(/^Contact role 1/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Add contact" })).toBeTruthy();
  });

  it("says that ten contacts are the limit", () => {
    const contacts = Array.from({ length: 10 }, () => ({ name: "", phone: "", roleLabel: "" }));
    renderSection({ contacts });

    const addButton = screen.getByRole("button", { name: "Add contact" });

    expect(addButton.getAttribute("data-tooltip")).toBe("Up to 10 contacts");
    expect(within(document.body).getByText("10/10")).toBeTruthy();
  });
});

const namesAndValues = (options: ReadonlyArray<{ value: string; label: string }>) => ({
  values: options.map((option) => option.value),
  labels: options.map((option) => option.label),
});

const PLATFORM_VALUES = ["instagram", "tiktok", "x", "linkedin", "whatsapp", "facebook", "other"];
const PLATFORM_NAMES = ["Instagram", "TikTok", "X", "LinkedIn", "WhatsApp", "Facebook"];

describe("every option list in both languages", () => {
  const idLabels = REPOST_FORM_WORDS.id.optionLabels;
  const enLabels = REPOST_FORM_WORDS.en.optionLabels;

  it.each([
    [
      "platform",
      repostSourcePlatformOptionsOf,
      BRANCH_EDITOR_WORDS.id.sourcePlatformOptions,
      BRANCH_EDITOR_WORDS.en.sourcePlatformOptions,
      PLATFORM_VALUES,
      [...PLATFORM_NAMES, "Lainnya"],
      [...PLATFORM_NAMES, "Other"],
    ],
    [
      "fee",
      repostFeeStateOptionsOf,
      BRANCH_EDITOR_WORDS.id.feeStateOptions,
      BRANCH_EDITOR_WORDS.en.feeStateOptions,
      ["free", "stated", "not_stated"],
      ["Gratis", "Berbayar", "Tidak disebutkan"],
      ["Free", "Paid", "Not stated"],
    ],
    [
      "fee basis",
      repostFeeBasisOptionsOf,
      BRANCH_EDITOR_WORDS.id.feeBasisOptions,
      BRANCH_EDITOR_WORDS.en.feeBasisOptions,
      ["per_person", "per_team"],
      ["Per orang", "Per tim"],
      ["Per person", "Per team"],
    ],
  ])(
    "the %s choices hold the same values in the same order",
    (_name, optionsOf, shownInId, shownInEn, values, indonesian, english) => {
      expect(namesAndValues(optionsOf(idLabels))).toEqual({ values, labels: indonesian });
      expect(namesAndValues(optionsOf(enLabels))).toEqual({ values, labels: english });
      expect(namesAndValues(shownInId)).toEqual({ values, labels: indonesian });
      expect(namesAndValues(shownInEn)).toEqual({ values, labels: english });
    },
  );

  it("the places hold the same values in the same order", () => {
    const values = ["online", "offline", "hybrid"];
    const labels = ["Online", "Offline", "Hybrid"];

    expect(namesAndValues(competitionLocationOptionsIn("id"))).toEqual({ values, labels });
    expect(namesAndValues(competitionLocationOptionsIn("en"))).toEqual({ values, labels });
  });
});
