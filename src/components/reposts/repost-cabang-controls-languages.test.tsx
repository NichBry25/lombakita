// @vitest-environment jsdom
//
// The branch controls a repost and a hosted competition share, and the branch card of a repost,
// read the language of the page.

import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { LanguageProvider } from "@/components/language/language-context";
import { UIPrimitivesProvider } from "@/components/ui/primitives";
import { AudiencePicker, FeeWaveList } from "./repost-cabang-controls";
import { RepostLombaSection } from "./repost-form-fields";
import { RepostCategoriesSection } from "./repost-categories-section";
import {
  EMPTY_REPOST_FORM_VALUES,
  emptyFeeWave,
  emptyRepostCabang,
  type RepostCategoryValues,
} from "./repost-form-values";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: vi.fn() }),
  usePathname: () => "/repost/baru",
  useSearchParams: () => new URLSearchParams(),
}));

const inEnglish = (node: React.ReactNode) =>
  render(
    <LanguageProvider language="en">
      <UIPrimitivesProvider>{node}</UIPrimitivesProvider>
    </LanguageProvider>,
  );

const TWO_PERIODS: RepostCategoryValues = {
  ...emptyRepostCabang(),
  feeState: "stated",
  feeWaves: [
    { amount: "1000", endsOn: "2027-03-01", untilClose: false },
    { ...emptyFeeWave(), amount: "2000", untilClose: true },
  ],
};

describe("the audience of a branch in English", () => {
  it("names the field, the audiences and the choice that none is named", () => {
    inEnglish(
      <AudiencePicker
        position={0}
        category={emptyRepostCabang()}
        errors={{}}
        onChange={vi.fn()}
        notStated={{ checked: false, onChange: vi.fn() }}
      />,
    );

    expect(screen.getByRole("group", { name: /^Audience/ })).toBeTruthy();
    expect(screen.getByLabelText("Everyone")).toBeTruthy();
    expect(screen.getByLabelText("Not stated")).toBeTruthy();
    expect(screen.queryByText("Tidak disebut")).toBeNull();
  });
});

describe("the fee periods of a branch in English", () => {
  it("adds one with Add fee period and deletes one with Delete fee period", () => {
    const onChange = vi.fn();
    inEnglish(
      <FeeWaveList
        position={0}
        category={TWO_PERIODS}
        errors={{}}
        onChange={onChange}
        locked={false}
      />,
    );

    expect(screen.getByText("until registration closes")).toBeTruthy();
    expect(screen.getByLabelText(/^Fee \(rupiah\) 1/)).toBeTruthy();
    expect(screen.getByLabelText(/^Until date 1/)).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Add fee period" }));
    expect(onChange.mock.calls[0]?.[0].feeWaves).toHaveLength(3);

    fireEvent.click(screen.getByRole("button", { name: "Delete fee period 2" }));
    expect(onChange.mock.calls[1]?.[0].feeWaves).toHaveLength(1);
  });
});

describe("the contacts of a repost in English", () => {
  it("names the button that adds one as the button that deletes one is named", () => {
    inEnglish(
      <RepostLombaSection
        values={{ ...EMPTY_REPOST_FORM_VALUES, contacts: [{ name: "", phone: "", roleLabel: "" }] }}
        errors={{}}
        onChange={vi.fn()}
        headingRowOf={(heading) => heading}
        posterPart={null}
      />,
    );

    expect(screen.getByRole("button", { name: "Add contact" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Delete contact 1" })).toBeTruthy();
  });
});

describe("the branch card of a repost in English", () => {
  it("names the shared controls, the schedule, the modes and the fee choices", () => {
    inEnglish(
      <RepostCategoriesSection
        categories={[{ ...emptyRepostCabang(), mode: "individual", feeState: "stated" }]}
        errors={{}}
        checkNotes={{}}
        today="2027-01-01"
        isPublished={false}
        onStructureChange={vi.fn()}
        onCategoryChange={vi.fn()}
        guidebookUploadRoute={{
          apiBasePath: "/api/v1/reposts",
          expectedUserId: null,
          resolveCompetitionId: async () => null,
        }}
        onGuidebookFileChange={vi.fn()}
      />,
    );

    expect(screen.getByRole("heading", { name: "Competition details" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Add competition branch" })).toBeTruthy();
    expect(screen.getByLabelText("Closing time")).toBeTruthy();
    expect(screen.getByLabelText("Submission time")).toBeTruthy();
    expect(screen.getByRole("combobox", { name: /^Individual or team: Individual/ })).toBeTruthy();
    expect(screen.getByRole("radio", { name: "Paid" })).toBeTruthy();
    expect(screen.getByRole("radio", { name: "Not stated" })).toBeTruthy();
    expect(screen.getByText("Participants")).toBeTruthy();
    expect(screen.getByText("Prizes")).toBeTruthy();

    fireEvent.click(screen.getByRole("combobox", { name: /^Fee is charged/ }));
    expect(screen.getByRole("option", { name: "Per team" })).toBeTruthy();
  });
});
