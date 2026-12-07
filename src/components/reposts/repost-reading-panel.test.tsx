// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { RepostReadingPanel } from "@/components/reposts/repost-reading-panel";
import { proposalToFormValues } from "@/components/reposts/repost-reading-fill";
import {
  EMPTY_REPOST_FORM_VALUES,
  emptyCategory,
  type RepostFormValues,
} from "@/components/reposts/repost-form-values";
import type { RepostInput } from "@/server/reposts/repost-fields";
import type { WebsiteSkipReason } from "@/server/reposts/repost-reading-website";

afterEach(cleanup);

const currentValuesOf = (values: Partial<RepostFormValues> = {}): RepostFormValues => ({
  ...EMPTY_REPOST_FORM_VALUES,
  categories: [emptyCategory()],
  ...values,
});

const renderPanel = ({
  proposal,
  current = currentValuesOf(),
  leftOutImagePositions = [],
  websiteSkipReason = null,
}: {
  proposal: RepostInput;
  current?: RepostFormValues;
  leftOutImagePositions?: number[];
  websiteSkipReason?: WebsiteSkipReason | null;
}) => {
  const onUse = vi.fn();
  const onDismiss = vi.fn();
  render(
    <RepostReadingPanel
      proposed={proposalToFormValues(proposal)}
      currentValues={current}
      leftOutImagePositions={leftOutImagePositions}
      websiteSkipReason={websiteSkipReason}
      onUse={onUse}
      onDismiss={onDismiss}
    />,
  );
  return { onUse, onDismiss };
};

const rowCheckbox = (name: string | RegExp) => screen.getByRole("checkbox", { name });

describe("the website line of the reading panel", () => {
  it("says why the page was not read, in the words of its reason", () => {
    renderPanel({
      proposal: { title: "Lomba Esai Nasional" },
      websiteSkipReason: "website_not_html",
    });

    expect(screen.getByText("Situs tidak terbaca: tautan ini bukan halaman web.")).toBeTruthy();
  });

  it("says nothing about the website when it was read or none was given", () => {
    renderPanel({ proposal: { title: "Lomba Esai Nasional" } });

    expect(screen.queryByText(/Situs tidak terbaca/)).toBeNull();
  });
});

describe("the reading panel", () => {
  it("opens as a region named Hasil baca postingan and puts focus on its heading", () => {
    renderPanel({ proposal: { title: "Lomba Esai Nasional" } });

    const region = screen.getByRole("region", { name: "Hasil baca postingan" });
    const heading = screen.getByRole("heading", { name: "Hasil baca postingan" });

    expect(region).toBeTruthy();
    expect(document.activeElement).toBe(heading);
  });

  it("starts a row checked when its form field is empty and shows the value", () => {
    renderPanel({ proposal: { title: "Lomba Esai Nasional" } });

    expect((rowCheckbox("Judul") as HTMLInputElement).checked).toBe(true);
    expect(screen.getByText("Lomba Esai Nasional")).toBeTruthy();
    expect(screen.queryByText("Mengganti isian sekarang")).toBeNull();
  });

  it("starts a row unchecked and says it replaces when its form field already holds a value", () => {
    renderPanel({
      proposal: { title: "Lomba Esai Nasional", organizerDisplayName: "Himpunan Mahasiswa" },
      current: currentValuesOf({ title: "Judul yang sudah diketik" }),
    });

    expect((rowCheckbox("Judul") as HTMLInputElement).checked).toBe(false);
    expect((rowCheckbox("Nama penyelenggara") as HTMLInputElement).checked).toBe(true);
    expect(screen.getAllByText("Mengganti isian sekarang")).toHaveLength(1);
  });

  it("treats the blank first cabang as empty and a cabang with a typed value as holding input", () => {
    const proposal: RepostInput = {
      categories: [
        {
          title: "Esai",
          registrationEnd: null,
          submissionDeadline: null,
          audience: [],
          mode: null,
          minTeamSize: null,
          maxTeamSize: null,
          feeState: null,
          feeBasis: null,
          feeWaves: [],
          prizeTotalAmount: null,
          prizeFirstAmount: null,
          topics: [],
          description: null,
        },
      ],
    };
    const typedCabang = { ...emptyCategory("Judul"), titleEdited: true };

    renderPanel({ proposal });
    expect((rowCheckbox("Detail lomba") as HTMLInputElement).checked).toBe(true);
    cleanup();

    renderPanel({ proposal, current: currentValuesOf({ categories: [typedCabang] }) });
    expect((rowCheckbox("Detail lomba") as HTMLInputElement).checked).toBe(false);
    expect(screen.getByText("Mengganti isian sekarang")).toBeTruthy();
  });

  it("labels the categories row Detail lomba for one proposed cabang and counts several", () => {
    const cabang: NonNullable<RepostInput["categories"]>[number] = {
      title: "Esai",
      registrationEnd: null,
      submissionDeadline: null,
      audience: [],
      mode: null,
      minTeamSize: null,
      maxTeamSize: null,
      feeState: null,
      feeBasis: null,
      feeWaves: [],
      prizeTotalAmount: null,
      prizeFirstAmount: null,
      topics: [],
      description: null,
    };

    renderPanel({ proposal: { categories: [cabang] } });
    expect(rowCheckbox("Detail lomba")).toBeTruthy();
    expect(screen.queryByRole("checkbox", { name: /^Cabang lomba/ })).toBeNull();
    cleanup();

    renderPanel({ proposal: { categories: [cabang, { ...cabang, title: "Poster" }] } });
    expect(rowCheckbox("Cabang lomba (2)")).toBeTruthy();
    expect(screen.queryByRole("checkbox", { name: "Detail lomba" })).toBeNull();
  });

  it("applies only the checked rows when Pakai is pressed", () => {
    const { onUse, onDismiss } = renderPanel({
      proposal: { title: "Lomba Esai Nasional", organizerDisplayName: "Himpunan Mahasiswa" },
    });
    fireEvent.click(rowCheckbox("Nama penyelenggara"));

    fireEvent.click(screen.getByRole("button", { name: "Pakai" }));

    expect(onUse).toHaveBeenCalledTimes(1);
    expect(onUse).toHaveBeenCalledWith({ title: "Lomba Esai Nasional" });
    expect(onDismiss).not.toHaveBeenCalled();
  });

  it("applies a row left unchecked at the start once it is checked", () => {
    const { onUse } = renderPanel({
      proposal: { title: "Lomba Esai Nasional" },
      current: currentValuesOf({ title: "Judul yang sudah diketik" }),
    });
    fireEvent.click(rowCheckbox("Judul"));

    fireEvent.click(screen.getByRole("button", { name: "Pakai" }));

    expect(onUse).toHaveBeenCalledWith({ title: "Lomba Esai Nasional" });
  });

  it("closes without applying anything when Abaikan is pressed", () => {
    const { onUse, onDismiss } = renderPanel({ proposal: { title: "Lomba Esai Nasional" } });

    fireEvent.click(screen.getByRole("button", { name: "Abaikan" }));

    expect(onDismiss).toHaveBeenCalledTimes(1);
    expect(onUse).not.toHaveBeenCalled();
  });

  it("disables Pakai and says why while no row is checked", () => {
    renderPanel({ proposal: { title: "Lomba Esai Nasional" } });

    fireEvent.click(rowCheckbox("Judul"));

    const useButton = screen.getByRole("button", { name: "Pakai" }) as HTMLButtonElement;
    expect(useButton.disabled).toBe(true);
    expect(screen.getByText("Centang setidaknya satu isian untuk memakainya.")).toBeTruthy();
  });

  it("marks a link row Periksa and shows the link's domain", () => {
    renderPanel({ proposal: { registrationUrl: "https://daftar.example.org/esai?ref=ig" } });

    expect(screen.getByText("Periksa")).toBeTruthy();
    expect(screen.getByText("Domain daftar.example.org")).toBeTruthy();
    expect(screen.getByText("https://daftar.example.org/esai?ref=ig")).toBeTruthy();
  });

  it("marks the contacts row Periksa and shows each contact on a line", () => {
    renderPanel({
      proposal: {
        contacts: [
          { name: "Rani", phone: "6281234567890", roleLabel: "Panitia" },
          { name: "Dimas", phone: null, roleLabel: null },
        ],
      },
    });

    expect(screen.getByText("Periksa")).toBeTruthy();
    expect(rowCheckbox("Kontak (2)")).toBeTruthy();
    expect(screen.getByText("Rani · Panitia · 6281234567890")).toBeTruthy();
    expect(screen.getByText("Dimas")).toBeTruthy();
  });

  it("gives a row with neither a link nor a contact no Periksa mark", () => {
    renderPanel({ proposal: { title: "Lomba Esai Nasional", locationCity: "Bandung" } });

    expect(screen.queryByText("Periksa")).toBeNull();
  });

  it("shows a cabang with its close time and its fee waves", () => {
    renderPanel({
      proposal: {
        categories: [
          {
            title: "Esai tim",
            registrationEnd: { date: "2027-01-10", time: "23:59" },
            submissionDeadline: null,
            audience: [],
            mode: null,
            minTeamSize: null,
            maxTeamSize: null,
            feeState: "stated",
            feeBasis: "per_person",
            feeWaves: [
              { amount: 150000, endsOn: "2027-01-05" },
              { amount: 200000, endsOn: null },
            ],
            prizeTotalAmount: null,
            prizeFirstAmount: null,
            topics: [],
            description: null,
          },
        ],
      },
    });

    const line = screen.getByText(/^Esai tim/).textContent ?? "";

    expect(line).toContain("Ditutup 10 Januari 2027 pukul 23:59");
    expect(line).toContain("5 Januari 2027");
    expect(line).toContain("sampai pendaftaran ditutup");
  });

  it("adds a line per cabang for the submission deadline, the mode and the prizes when it has them", () => {
    renderPanel({
      proposal: {
        categories: [
          {
            title: "Esai tim",
            registrationEnd: null,
            submissionDeadline: { date: "2027-02-01", time: "17:00" },
            audience: [],
            mode: "team",
            minTeamSize: null,
            maxTeamSize: null,
            feeState: null,
            feeBasis: null,
            feeWaves: [],
            prizeTotalAmount: 5000000,
            prizeFirstAmount: 2000000,
            topics: [],
            description: null,
          },
          {
            title: "Esai individu",
            registrationEnd: null,
            submissionDeadline: null,
            audience: [],
            mode: null,
            minTeamSize: null,
            maxTeamSize: null,
            feeState: null,
            feeBasis: null,
            feeWaves: [],
            prizeTotalAmount: null,
            prizeFirstAmount: null,
            topics: [],
            description: null,
          },
        ],
      },
    });

    const detail = screen.getByText(/^Batas pengumpulan karya/).textContent ?? "";

    expect(detail).toContain("Batas pengumpulan karya 1 Februari 2027 pukul 17:00");
    expect(detail).toContain("Tim");
    expect(detail).toContain("Total hadiah");
    expect(detail).toContain("Hadiah juara 1");
    expect(screen.getAllByRole("listitem")).toHaveLength(3);
  });

  it("keeps a row the editor left alone unchecked once its field fills after the panel opened", () => {
    const proposal: RepostInput = { title: "Lomba Esai Nasional" };
    const { rerender } = render(
      <RepostReadingPanel
        proposed={proposalToFormValues(proposal)}
        currentValues={currentValuesOf()}
        leftOutImagePositions={[]}
        websiteSkipReason={null}
        onUse={vi.fn()}
        onDismiss={vi.fn()}
      />,
    );
    expect((rowCheckbox("Judul") as HTMLInputElement).checked).toBe(true);

    rerender(
      <RepostReadingPanel
        proposed={proposalToFormValues(proposal)}
        currentValues={currentValuesOf({ title: "Diketik" })}
        leftOutImagePositions={[]}
        websiteSkipReason={null}
        onUse={vi.fn()}
        onDismiss={vi.fn()}
      />,
    );

    expect((rowCheckbox("Judul") as HTMLInputElement).checked).toBe(false);
    expect(screen.getByText("Mengganti isian sekarang")).toBeTruthy();
  });

  it("names each image the reading left out by the number the form shows", () => {
    renderPanel({
      proposal: { title: "Lomba Esai Nasional" },
      leftOutImagePositions: [0, 2],
    });

    expect(
      screen.getByText("Gambar ke-1 tidak dibaca karena ukurannya terlalu besar."),
    ).toBeTruthy();
    expect(
      screen.getByText("Gambar ke-3 tidak dibaca karena ukurannya terlalu besar."),
    ).toBeTruthy();
    expect(screen.queryByText(/Gambar ke-2/)).toBeNull();
  });

  it("names no left-out image when the reading left none out", () => {
    renderPanel({ proposal: { title: "Lomba Esai Nasional" } });

    expect(screen.queryByText(/tidak dibaca karena ukurannya/)).toBeNull();
  });
});
